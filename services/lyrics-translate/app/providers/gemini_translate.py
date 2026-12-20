from __future__ import annotations

import json
import logging
import time
from dataclasses import dataclass
from typing import List

from google import genai
from google.genai import errors as genai_errors
from google.genai import types

from app.config import Settings

logger = logging.getLogger(__name__)

_SCHEMA = types.Schema(
    type=types.Type.ARRAY,
    items=types.Schema(
        type=types.Type.OBJECT,
        required=["index", "needs_translation", "translation"],
        properties={
            "index": types.Schema(type=types.Type.INTEGER),
            "needs_translation": types.Schema(type=types.Type.BOOLEAN),
            "translation": types.Schema(type=types.Type.STRING),
        },
    ),
)

_SYSTEM = """You translate worship song lyrics for a church projection tool.

You receive a JSON array of lines, each with an "index" and "text".
For every line, return an object with the same "index" and:
- needs_translation: true only if the line contains words that are NOT in {target} .
- translation: a natural {target}-language translation of the whole line (concise, one line).

Rules:
- If the line is already entirely in {target}, set needs_translation=false and translation="".
- Section labels (Chorus, Verse, Bridge, Intro, Outro, Pre-Chorus, Tag, Refrain, with or without numbers) are NOT translated: needs_translation=false, translation="".
- If a line mixes {target} and another language, translate the WHOLE line into {target}.
- Preserve worship/biblical meaning; favor natural phrasing over word-for-word.
- Do not add quotes, parentheses, or labels around the translation; return plain text only.
- Return exactly one object per input line, with matching index. Do not add or drop lines.
"""


@dataclass(frozen=True)
class LineTranslation:
    needs_translation: bool
    translation: str


@dataclass(frozen=True)
class TranslateFailure:
    error: str


# A 503 ("model overloaded") is often momentary: retry the same model once.
_RETRY_SAME_MODEL_CODES = {503}
_RETRY_DELAY_SECONDS = 2.0
# Gemini rejects a request deadline under 10s (400 "Minimum allowed deadline is 10s"),
# so an attempt needs at least that long, and each model but the last holds back
# enough for the next one to still get a real try.
_MIN_ATTEMPT_SECONDS = 10.0
_FALLBACK_RESERVE_SECONDS = 12.0


@dataclass(frozen=True)
class TranslateLinesResult:
    lines: List[LineTranslation]
    model: str


class _BadResponse(Exception):
    """The model answered, but not with usable JSON."""


def _call_model(
    client: genai.Client,
    model: str,
    prompt: str,
    system: str,
    timeout_seconds: float,
) -> list:
    response = client.models.generate_content(
        model=model,
        contents=prompt,
        config=types.GenerateContentConfig(
            system_instruction=system,
            temperature=0.1,
            response_mime_type="application/json",
            response_schema=_SCHEMA,
            http_options=types.HttpOptions(timeout=int(timeout_seconds * 1000)),
        ),
    )
    text = (response.text or "").strip()
    if not text:
        raise _BadResponse("empty_gemini_response")
    try:
        data = json.loads(text)
    except json.JSONDecodeError as exc:
        raise _BadResponse("invalid_gemini_json") from exc
    if not isinstance(data, list):
        raise _BadResponse("gemini_response_not_a_list")
    return data


def _describe(exc: Exception) -> str:
    if isinstance(exc, genai_errors.APIError):
        return f"{exc.code} {exc.status or ''}".strip()
    return str(exc) or type(exc).__name__


def translate_lines(
    lines: List[str],
    settings: Settings,
    target_lang: str,
) -> TranslateLinesResult | TranslateFailure:
    """Per-line detect + translate, trying settings.gemini_models in order.

    Each model gets one attempt, plus one retry if Gemini says it is overloaded
    (503). Any other failure (daily limit 429, timeout, bad JSON) moves straight
    on to the next model, since retrying would only spend more of the quota.
    """
    if not settings.gemini_configured:
        return TranslateFailure(error="GEMINI_API_KEY is not set")
    if not lines:
        return TranslateLinesResult(lines=[], model="")

    payload = [{"index": i, "text": text} for i, text in enumerate(lines)]
    prompt = json.dumps(payload, ensure_ascii=False)
    system = _SYSTEM.replace("{target}", target_lang)

    client = genai.Client(api_key=settings.gemini_api_key)
    deadline = time.monotonic() + settings.time_budget_seconds
    models = settings.gemini_models
    errors: List[str] = []
    data: list | None = None
    used_model = ""

    for position, model in enumerate(models):
        reserve = _FALLBACK_RESERVE_SECONDS if position < len(models) - 1 else 0.0
        for attempt in (1, 2):
            timeout = deadline - time.monotonic() - reserve
            if timeout < _MIN_ATTEMPT_SECONDS:
                errors.append(f"{model}: skipped (out of time)")
                break
            try:
                data = _call_model(client, model, prompt, system, timeout)
                used_model = model
                break
            except Exception as exc:  # noqa: BLE001
                errors.append(f"{model}#{attempt}: {_describe(exc)}")
                logger.warning("translate: %s attempt %d failed: %s", model, attempt, _describe(exc))
                retryable = (
                    isinstance(exc, genai_errors.APIError)
                    and exc.code in _RETRY_SAME_MODEL_CODES
                )
                if attempt == 1 and retryable:
                    time.sleep(_RETRY_DELAY_SECONDS)
                    continue
                break
        if data is not None:
            break

    if data is None:
        return TranslateFailure(error="gemini_translate_failed: " + "; ".join(errors))
    if used_model != models[0]:
        logger.warning("translate: fell back to %s (%s)", used_model, "; ".join(errors))

    # Map by index defensively; default to no-translation for any missing line.
    by_index: dict[int, LineTranslation] = {}
    for item in data:
        if not isinstance(item, dict):
            continue
        try:
            idx = int(item.get("index"))
        except (TypeError, ValueError):
            continue
        needs = bool(item.get("needs_translation", False))
        translation = str(item.get("translation", "") or "").strip()
        if not translation:
            needs = False
        by_index[idx] = LineTranslation(needs_translation=needs, translation=translation)

    return TranslateLinesResult(
        lines=[by_index.get(i, LineTranslation(False, "")) for i in range(len(lines))],
        model=used_model,
    )
