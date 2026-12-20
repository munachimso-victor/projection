"""Final formatting shared by every lyrics source (website, find by title, paste)."""

from __future__ import annotations

from dataclasses import dataclass

from app.config import Settings
from app.lyrics_spacing import (
    flatten_stanzas,
    join_with_breaks,
    needs_structure,
    normalize_slide_spacing,
)
from app.providers import gemini_structure


@dataclass(frozen=True)
class FormattedLyrics:
    lyrics_plain: str
    lyrics_no_repeats: str
    breaks_added: bool  # True when Gemini chose stanza breaks the text did not have


def format_lyrics(lyrics: str, settings: Settings, *, allow_gemini: bool = True) -> FormattedLyrics:
    """Slide-space the lyrics; if they have lost their verse breaks, ask Gemini where they go.

    Gemini failing (no key, quota, timeout) is not an error: the lyrics are then
    simply split evenly, as they would be without it.
    """
    breaks_added = False
    if allow_gemini and needs_structure(lyrics):
        lines, existing = flatten_stanzas(lyrics)
        breaks = gemini_structure.suggest_breaks(lines, existing, settings)
        if breaks is not None and breaks != existing:
            lyrics = join_with_breaks(lines, breaks)
            breaks_added = True
    return FormattedLyrics(
        lyrics_plain=normalize_slide_spacing(lyrics),
        lyrics_no_repeats=normalize_slide_spacing(lyrics, remove_repeats=True),
        breaks_added=breaks_added,
    )
