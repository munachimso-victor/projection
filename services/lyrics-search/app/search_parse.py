from __future__ import annotations

from urllib.parse import urlparse

# Lyric sites, grouped by whether the server can actually download the page.
# Tested 2026-12-20 by fetching a real lyrics page from each site end to end.
# When a site starts or stops blocking, move its name between these three sets.

# Page downloads fine: shown first.
FETCHABLE_HOSTS = frozenset(
    {
        "zionlyrics.com",
        "sifalyrics.com",
        "letras.com",
        "lyrics.com",
        "hymnal.net",
        "hymnary.org",
        "celebnob.com",
        "gospellyricsng.com",
        "christsquare.com",
        "ceenaija.com",
        "notjustok.com",
        "afrikalyrics.com",
        "africangospellyrics.com",
        "sites.baylor.edu",  # Nigerian Christian Songs songbook
        "gospelhome.com.ng",
        "gospelsongs.com.ng",
        "lyricsondemand.com",
        "tooxclusive.com",
        "lyricsstreet.blogspot.com",
    }
)

# No lyrics page seen in testing yet, so not confirmed either way: shown in the middle.
UNPROVEN_HOSTS = frozenset(
    {
        "gospelrella.com",
        "gospelloop.com",
    }
)

# Bot-walled (403 or captcha) both directly and through the reader, so the app
# cannot fetch them. Still listed, last, because they help confirm which song it
# is and the user can open them in a browser.
BLOCKED_HOSTS = frozenset(
    {
        "genius.com",
        "azlyrics.com",
        "musixmatch.com",
        "lyricsify.com",
        "naijagospel.org",
    }
)

LYRIC_HOSTS = FETCHABLE_HOSTS | UNPROVEN_HOSTS | BLOCKED_HOSTS

_SKIP_HOSTS = frozenset(
    {
        "wikipedia.org",
        "medium.com",
        "facebook.com",
        "twitter.com",
        "x.com",
        "pinterest.com",
        "tiktok.com",
        "gsong.ai",
        "oldielyrics.com",
        "instagram.com",
        # Video, streaming and Q&A pages: "lyrics" in the title, but no lyrics text to fetch.
        "youtube.com",
        "youtu.be",
        "spotify.com",
        "music.apple.com",
        "music.amazon.com",
        "soundcloud.com",
        "audiomack.com",
        "boomplay.com",
        "shazam.com",
        "smule.com",
        "starmakerstudios.com",
        "reddit.com",
        "quora.com",
        # Pages download but no longer contain lyrics.
        "getmxu.com",
        # Unlisted lyric sites tested 2026-12-20 and found bot-walled.
        "songlyrics.com",
        "sonichits.com",
        "rerura.com",
    }
)


def _host(url: str) -> str:
    try:
        return urlparse(url).netloc.lower().removeprefix("www.")
    except Exception:
        return ""


def _in(host: str, hosts: frozenset[str]) -> bool:
    """True if host is one of hosts or a subdomain of one (e.g. b.azlyrics.com)."""
    return any(host == h or host.endswith("." + h) for h in hosts)


def is_lyric_host(url: str) -> bool:
    return _in(_host(url), LYRIC_HOSTS)


def looks_like_lyrics_page(url: str, title: str) -> bool:
    """
    A page on a site we do not list that still looks like song lyrics. Rare songs
    are often only on one small blog; these are shown as "untested" rather than dropped.
    """
    return "lyric" in title.lower() or "lyric" in url.lower()


def is_fetchable(url: str) -> bool:
    """False for sites known to block the server; the UI offers "open" instead."""
    return not _in(_host(url), BLOCKED_HOSTS)


def should_skip_url(url: str) -> bool:
    host = _host(url)
    if not host:
        return True
    if _in(host, _SKIP_HOSTS):
        return True
    if "/tag/" in urlparse(url).path.lower():
        return True
    return False


def host_sort_key(url: str, search_rank: int) -> tuple[int, int]:
    """
    Lower sort key = earlier in results: sites we can fetch, then listed but
    unconfirmed ones, then unlisted (untested) ones, then blocked ones, preserving
    DuckDuckGo order within each group.
    """
    host = _host(url)
    if _in(host, BLOCKED_HOSTS):
        tier = 3
    elif _in(host, FETCHABLE_HOSTS):
        tier = 0
    elif _in(host, UNPROVEN_HOSTS):
        tier = 1
    else:
        tier = 2
    return tier, search_rank
