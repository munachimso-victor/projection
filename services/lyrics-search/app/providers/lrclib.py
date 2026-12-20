"""LRCLIB (lrclib.net): free community lyrics database with a public API.

It is looked up by song title (and optionally artist), not by a line of lyrics,
and needs no key. Used by the "Find by title" tab as an alternative to websites.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

import httpx

from app.config import Settings

_SEARCH_URL = "https://lrclib.net/api/search"
_HEADERS = {"User-Agent": "LyricsOperator/0.3"}
_TIMEOUT_SECONDS = 15.0


@dataclass(frozen=True)
class LrclibSong:
    id: int
    title: str
    artist: str
    album: str
    lyrics_plain: str


@dataclass(frozen=True)
class LrclibFailure:
    error: str


def _search(client: httpx.Client, params: dict[str, str]) -> list[dict]:
    response = client.get(_SEARCH_URL, params=params)
    response.raise_for_status()
    data = response.json()
    return data if isinstance(data, list) else []


def _text(value: object) -> str:
    """Clean a field; some rows hold the literal text "null"."""
    text = str(value or "").strip()
    return "" if text.lower() == "null" else text


# Some "plain" lyrics were uploaded with karaoke timing left in: <00:01.44> or [00:01.44].
_TIMESTAMP_RE = re.compile(r"[<\[]\d{1,2}:\d{2}(?:[.:]\d{1,3})?[>\]]")


def _strip_timestamps(lyrics: str) -> str:
    if not _TIMESTAMP_RE.search(lyrics):
        return lyrics
    lines = [" ".join(_TIMESTAMP_RE.sub(" ", line).split()) for line in lyrics.splitlines()]
    return "\n".join(lines).strip()


def _same(a: str, b: str) -> bool:
    return " ".join(a.lower().split()) == " ".join(b.lower().split())


def search_songs(
    title: str,
    artist: str,
    settings: Settings,
) -> list[LrclibSong] | LrclibFailure:
    """Versions of a song that have lyrics; exact title matches first."""
    title = title.strip()
    artist = artist.strip()
    try:
        with httpx.Client(timeout=_TIMEOUT_SECONDS, headers=_HEADERS) as client:
            params = {"track_name": title}
            if artist:
                params["artist_name"] = artist
            hits = _search(client, params)
            if not hits and artist:
                # Artist credits vary ("Bethel Music & Jenn Johnson"); retry as free text.
                hits = _search(client, {"q": f"{title} {artist}"})
    except httpx.HTTPStatusError as exc:
        return LrclibFailure(error=f"lrclib_http_{exc.response.status_code}")
    except Exception as exc:  # noqa: BLE001
        return LrclibFailure(error=f"lrclib_unreachable: {exc}")

    songs: list[LrclibSong] = []
    seen_lyrics: set[str] = set()
    for hit in hits:
        if not isinstance(hit, dict) or hit.get("instrumental"):
            continue
        lyrics = _strip_timestamps((hit.get("plainLyrics") or "").strip())
        if len(lyrics) < settings.min_lyrics_chars:
            continue
        # The same lyrics are often stored once per album release; show them once.
        fingerprint = " ".join(lyrics.lower().split())
        if fingerprint in seen_lyrics:
            continue
        seen_lyrics.add(fingerprint)
        songs.append(
            LrclibSong(
                id=int(hit.get("id") or 0),
                title=_text(hit.get("trackName")) or title,
                artist=_text(hit.get("artistName")),
                album=_text(hit.get("albumName")),
                lyrics_plain=lyrics,
            )
        )

    # Stable sort: keeps LRCLIB's own order within each group.
    songs.sort(key=lambda s: 0 if _same(s.title, title) else 1)
    return songs
