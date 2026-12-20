"""Ask Gemini where the stanza breaks go in lyrics that arrive without any.

Gemini returns line numbers only, and the caller applies them, so the lyric text
itself can never be changed by the model.
"""

from __future__ import annotations

import json
import logging

from google import genai
from google.genai import types

from app.config import Settings

logger = logging.getLogger(__name__)

_SCHEMA = types.Schema(
    type=types.Type.OBJECT,
    required=["break_after"],
    properties={
        "break_after": types.Schema(
            type=types.Type.ARRAY,
            items=types.Schema(type=types.Type.INTEGER),
        ),
    },
)

_SYSTEM = """You mark stanza breaks in worship song lyrics for a church projection tool.

You receive a JSON array of lines, each with an index "i" and its "text", plus "existing_breaks":
the indexes after which a stanza break is already present. Some or all breaks are missing.

Return "break_after": every index after which a new stanza (verse, chorus, bridge, refrain) begins.

Rules:
- Break where the song's structure or thought changes. Keep lines that form one sentence or one thought together.
- A group of lines that is repeated (a chorus or refrain) is its own stanza each time it appears.
- Stanzas are usually 2 to 6 lines. Do not put a break after every line.
- Include every index from existing_breaks.
- Never include the last line's index.
"""

# Gemini rejects request deadlines under 10 seconds.
_TIMEOUT_MS = 10_000


def suggest_breaks(
    lines: list[str],
    existing_breaks: set[int],
    settings: Settings,
) -> set[int] | None:
    """Indexes after which a stanza ends, or None if Gemini could not be used."""
    if not settings.gemini_configured or len(lines) < 2:
        return None

    prompt = json.dumps(
        {
            "lines": [{"i": i, "text": text} for i, text in enumerate(lines)],
            "existing_breaks": sorted(existing_breaks),
        },
        ensure_ascii=False,
    )
    try:
        client = genai.Client(api_key=settings.gemini_api_key)
        response = client.models.generate_content(
            model=settings.gemini_model,
            contents=prompt,
            config=types.GenerateContentConfig(
                system_instruction=_SYSTEM,
                temperature=0.0,
                response_mime_type="application/json",
                response_schema=_SCHEMA,
                http_options=types.HttpOptions(timeout=_TIMEOUT_MS),
            ),
        )
        data = json.loads((response.text or "").strip())
        raw = data["break_after"]
    except Exception as exc:  # noqa: BLE001
        logger.warning("stanza breaks: Gemini unavailable, using even split: %s", exc)
        return None

    last = len(lines) - 1
    breaks = {int(i) for i in raw if isinstance(i, (int, float)) and 0 <= int(i) < last}
    return breaks | {i for i in existing_breaks if 0 <= i < last}
