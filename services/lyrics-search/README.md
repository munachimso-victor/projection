# Lyrics Search Service (v1)

HTTP API for the projection tool:

1. **Identify** — lyric snippet → links from lyric websites (AZLyrics/Genius first)
2. **Fetch lyrics** — URL from identify → Gemini page extract (direct + reader proxy); Genius URLs optionally try lyricsgenius first

EasyWorship import stays in `tools/ew_song_writer/songimport.py` on Windows.

**Operator UI:** `tools/lyrics_operator/` — browser or Windows desktop app for identify + fetch + local EW import (see its README).

**Local testing:** see [INSTRUCTIONS.md](INSTRUCTIONS.md) for full copy-paste commands.

## Setup

```bash
cd services/lyrics-search
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
# Edit .env and set GEMINI_API_KEY
export $(grep -v '^#' .env | xargs)
```

## Run

```bash
cd services/lyrics-search
source .venv/bin/activate
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

OpenAPI docs: http://localhost:8000/docs

## Endpoints

| Method | Path | Purpose |
|--------|------|---------|
| `GET` | `/healthz` | Service up; shows if Gemini key is set |
| `POST` | `/v1/identify` | Snippet → search links |
| `POST` | `/v1/lyrics/fetch` | Lyric page URL → full lyrics |

### Identify

Returns links from lyric websites only (`search_parse.LYRIC_HOSTS`). Sorted with AZLyrics and Genius first. Each item: `id`, `rank`, `link`, `title`, `snippet` (full DDG excerpt, not cut).

```bash
curl -s -X POST http://localhost:8000/v1/identify \
  -H "Content-Type: application/json" \
  -d '{"lyrics_snippet": "amazing grace how sweet the sound that saved a wretch like me"}' | jq
```

### Fetch lyrics

```bash
curl -s -X POST http://localhost:8000/v1/lyrics/fetch \
  -H "Content-Type: application/json" \
  -d '{"url": "https://www.azlyrics.com/lyrics/josiahqueen/iambarabbas.html"}' | jq
```

On failure, the API returns **502** with `source` and `error`. Genius may fall back to `gemini_url_extract` on the same URL. AZLyrics and other sites use Gemini extract directly (no azapi).

## Project layout

```text
services/lyrics-search/
  app/
    main.py              # FastAPI routes
    config.py            # env settings
    models.py            # request/response schemas
    search_parse.py        # lyric host allowlist + sort order
    providers/
      identify_pipeline.py
      duckduckgo_identify.py
      fetch_pipeline.py
      genius_lyrics.py
      gemini_url_extract.py
  requirements.txt
  .env.example
```

## Notes

- `GENIUS_ACCESS_TOKEN` — optional; [Genius API client](https://genius.com/api-clients) for Genius links on fetch (often blocked from cloud servers).

## How lyrics are spaced into slides

All three sources (website fetch, find by title, pasted text) go through `app/lyrics_spacing.py`:

1. Split into stanzas at blank lines and section labels (`Chorus`, `[verse 1]`, `VERSE:`); labels are removed.
2. Split any stanza longer than 4 lines into the fewest blocks of at most 4, sized evenly (5 -> 3+2, 6 -> 3+3, 9 -> 3+3+3), so no slide is left with a single stray line.
3. One blank line between blocks; each block is a slide.

For website pages, Gemini is told to keep the page's own stanzas rather than regroup lines, and `_html_to_text` keeps
the page's paragraph breaks so those stanzas survive.

When a stretch of more than 8 lines has no break, the text has lost its verse structure. `app/structure.py` then asks
Gemini (`providers/gemini_structure.py`) where the stanza breaks go. Gemini returns line numbers only and the app
applies them, so the wording cannot change; the 4-line limit is applied afterwards as usual. If Gemini is unavailable
the lyrics are just split evenly. Responses say `breaks_added: true` when this happened. Find-by-title results skip
this step (a search returns many versions) and carry `lyrics_raw` instead; the UI sends that to
`/v1/lyrics/normalize` when a version is picked.

Every lyrics response also carries `lyrics_no_repeats`: the same slides with any slide that already appeared removed
(compared ignoring case and punctuation), so a chorus written out four times shows once. The UI's
"Remove repeated sections" checkbox (on by default) picks between the two.

## Find by title (LRCLIB)

`POST /v1/lyrics/by-title` with `{ "title": "Way Maker", "artist": "Sinach" }` (artist optional) looks the song up in
[LRCLIB](https://lrclib.net), a free community lyrics database: no key, no web page to scrape, no Gemini call.
It returns every distinct version that has lyrics, already formatted for projection, exact title matches first.
LRCLIB matches titles and artists only; it cannot search by a line of lyrics, so it does not replace identify.
Coverage is good for well-known worship songs and hymns, patchy for Nigerian gospel.

## Which sites show up, and in what order

Identify keeps only links from the sites listed in `app/search_parse.py`, in three groups:

- `FETCHABLE_HOSTS`: the server can download the lyrics; shown first.
- `UNPROVEN_HOSTS`: not confirmed either way; shown next.
- Unlisted sites: a result from any other site is kept only if its title or address contains "lyric"; marked `"untested": true` and shown after the listed sites. This is how a rare song on one small blog still shows up. Video, streaming and known-blocked sites are dropped (`_SKIP_HOSTS`).
- `BLOCKED_HOSTS` (Genius, AZLyrics, Musixmatch, ...): bot-walled, so fetch cannot work. Shown last with `"fetchable": false`; the UI greys them out and offers Open instead of Fetch.

DuckDuckGo's order is kept inside each group. When a site starts or stops blocking, move its name between the sets.
- `GEMINI_API_KEY` — required for fetch: page extract via direct fetch + reader proxy fallback.
- Always preview lyrics in the client before calling `songimport.py`.
