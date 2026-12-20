from __future__ import annotations

import re

LINES_PER_SLIDE_BLOCK = 4

# A run of more lines than this with no break means the text has lost its verse
# structure (a real verse or chorus is rarely this long).
LONG_STANZA_LINES = 8

# Section labels (Verse, Chorus, …) split stanzas when blank lines are missing, then
# are removed from output. EasyWorship uses the first line of each slide as the
# label (tools/ew_song_writer/songimport.py); emit label slides once that workflow
# is defined. Keep split_stanzas in sync with lyrics-translate/app/slides.py.

_LABEL = (
    r"(?:verse|chorus|bridge|pre[- ]?chorus|post[- ]?chorus|tag|intro|outro|instrumental"
    r"|ending|refrain|hook|interlude)(?:\s*\d+)?"
)
_SECTION_HEADER_RE = re.compile(
    r"^(?:"
    # Bare label, optionally "x2" and/or a trailing colon: "Chorus", "Verse 2:", "Chorus x2"
    rf"{_LABEL}(?:\s*x\s*\d+)?\s*:?"
    r"|"
    # Bracketed label, optionally with a note: "[verse 1]", "(Chorus)", "[Verse 1: Sinach]", "[Chorus x2]"
    rf"[\[(]\s*{_LABEL}\s*(?:(?:x\s*\d+|[:\-–]).*)?[\])]\s*:?"
    r")\s*$",
    re.IGNORECASE,
)


def _is_section_header(line: str) -> bool:
    return bool(_SECTION_HEADER_RE.match(line.strip()))


def split_stanzas(text: str) -> list[list[str]]:
    """
    Split into lyric stanzas. Boundaries: blank lines or section labels.
    Labels are not included in the returned lines.
    """
    stanzas: list[list[str]] = []
    current: list[str] = []

    def flush() -> None:
        nonlocal current
        if current:
            stanzas.append(current)
            current = []

    for line in text.replace("\r\n", "\n").replace("\r", "\n").split("\n"):
        stripped = line.strip()
        if not stripped:
            flush()
            continue
        if _is_section_header(stripped):
            flush()
            continue
        current.append(line.rstrip())

    flush()
    return stanzas


def needs_structure(lyrics: str) -> bool:
    """True when some stretch of the lyrics is too long to be one real stanza."""
    return any(len(stanza) > LONG_STANZA_LINES for stanza in split_stanzas(lyrics))


def flatten_stanzas(lyrics: str) -> tuple[list[str], set[int]]:
    """All lyric lines in order, plus the indexes after which a stanza currently ends."""
    lines: list[str] = []
    breaks: set[int] = set()
    for stanza in split_stanzas(lyrics):
        lines.extend(stanza)
        breaks.add(len(lines) - 1)
    breaks.discard(len(lines) - 1)
    return lines, breaks


def join_with_breaks(lines: list[str], break_after: set[int]) -> str:
    """Rebuild lyrics text with a blank line after each index in break_after."""
    out: list[str] = []
    for i, line in enumerate(lines):
        out.append(line)
        if i in break_after and i < len(lines) - 1:
            out.append("")
    return "\n".join(out)


def _balanced_blocks(stanza: list[str], max_lines: int) -> list[list[str]]:
    """
    Split a stanza into the fewest blocks of at most max_lines, sized as evenly as
    possible so no block is left with a stray line: 5 -> 3+2, 6 -> 3+3, 9 -> 3+3+3.
    """
    count = len(stanza)
    blocks_needed = -(-count // max_lines)  # ceil
    base, extra = divmod(count, blocks_needed)
    blocks: list[list[str]] = []
    start = 0
    for i in range(blocks_needed):
        size = base + (1 if i < extra else 0)
        blocks.append(stanza[start : start + size])
        start += size
    return blocks


def _block_key(block: list[str]) -> str:
    """Slide text ignoring case, punctuation and spacing, to spot repeats."""
    text = re.sub(r"[^\w\s]", "", " ".join(block).lower())
    return " ".join(text.split())


def normalize_slide_spacing(
    lyrics: str,
    lines_per_block: int = LINES_PER_SLIDE_BLOCK,
    *,
    remove_repeats: bool = False,
) -> str:
    """One slide per block of up to N lines, blank line between slides.

    Stanzas (split at blank lines or section labels) are kept together where they
    fit and split evenly where they do not.
    """
    slides: list[str] = []
    seen: set[str] = set()
    for stanza in split_stanzas(lyrics):
        for block in _balanced_blocks(stanza, lines_per_block):
            if remove_repeats:
                # Keep the first time each slide appears (one chorus instead of four).
                # Compared per slide, not per stanza: many pages write a repeated
                # chorus inside a longer paragraph, so whole stanzas rarely match.
                key = _block_key(block)
                if key and key in seen:
                    continue
                seen.add(key)
            slides.append("\n".join(block))
    return "\n\n".join(slides)
