# Lyrics Translate

Standalone microservice that adds an English translation line under each non-English lyric line, then re-blocks into projection-safe slides.

- **Engine:** Gemini (reuses the same `GEMINI_API_KEY` as `lyrics-search`; free tier is fine).
- **Port:** 8100 (separate from lyrics-search on 8000).
- **Contextual:** the whole song is sent for context; only lines with non-English words get a translation.

## How it works

1. Split lyrics into stanza segments (blank-line separated).
2. Ask Gemini, per line: is it non-English? if so, give a natural translation.
3. Rebuild on our side — each original line is kept exactly; a foreign line + its `(translation)` is one inseparable 2-line unit.
4. Pack units into slides of at most `TRANSLATED_MAX_LINES` (default 6), never splitting a unit, so a translation is never orphaned onto the next slide.

English lines and section labels (Chorus, Verse, ...) are left unchanged.

## Run

```bash
cd services/lyrics-translate
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env   # set GEMINI_API_KEY
set -a && source .env && set +a
uvicorn app.main:app --reload --host 0.0.0.0 --port 8100
```

## API

`POST /v1/translate`

```json
{ "lyrics_plain": "Olúwa mi\nYou are holy", "target_lang": "en" }
```

Response:

```json
{ "lyrics_translated": "Olúwa mi\n(My Lord)\nYou are holy", "lines_translated": 1, "target_lang": "en" }
```

The response also has `"model"`: the Gemini model that actually produced the translation.

`GET /healthz` → `{ "ok": true, "gemini_configured": true, "model": "gemini-4-helium", "models": ["gemini-4-helium", "gemini-3.8-flash", "gemini-3.1-flash-lite"] }`

## Model fallback

Models in `GEMINI_MODELS` are tried in order. A model that says it is overloaded (503) gets one retry
after 2s; any other failure (429 daily limit, timeout, unusable reply) moves straight to the next model,
because retrying would only spend more of the free daily quota (failed calls count against it).
Every model but the last gives up early enough to leave the next one 12s (Gemini rejects time limits under 10s), and all attempts
together stay within `TRANSLATE_TIME_BUDGET_SECONDS`.

Free-tier limits seen on our key (Dec 2026): Helium and 3.8 Flash 5/min and 20/day; 3.1 Flash-Lite 15/min and 500/day.

## Config (env)

| Var | Default | Notes |
|-----|---------|-------|
| `GEMINI_API_KEY` | — | required |
| `GEMINI_MODELS` | `gemini-4-helium,gemini-3.8-flash,gemini-3.1-flash-lite` | fallback chain, in order; a single `GEMINI_MODEL` still works |
| `TRANSLATE_TIME_BUDGET_SECONDS` | `55` | total time for all attempts |
| `TRANSLATE_TARGET_LANG` | `en` | |
| `TRANSLATED_MAX_LINES` | `6` | max lines per bilingual slide |
| `ALLOWED_ORIGINS` | localhost:3001 / 127.0.0.1:3001 | CORS; add your production UI origin |
