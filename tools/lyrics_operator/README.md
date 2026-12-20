# Lyrics Operator

Paste a snippet -> identify songs -> fetch lyrics -> copy / download / import to EasyWorship.

Three ways to get lyrics in: **Know a line?** (find lyric pages from a line of the song; sites that block the app are
listed last and greyed out), **Have the lyrics?**, and **Check open database** (look the song up by title and optional artist in
the LRCLIB database, for when no link works).

## Components

| Component | Location | Role |
|-----------|----------|------|
| **Backend lyrics fetcher** | `services/lyrics-search` | API: identify + fetch (port 8000) |
| **Backend translator** | `services/lyrics-translate` | API: translate non-English lines (port 8100) |
| **UI** | `tools/lyrics_operator/ui` | Static web app (`index.html`, `app.js`, `app.css`) |
| **Desktop app** | `tools/lyrics_operator/desktop` | Windows window + local EasyWorship import (port 3000) |

```
tools/lyrics_operator/
  ui/        index.html, app.js, app.css        # served on :3001 / hosted on CDN
  desktop/   desktop.py, import_server.py, ...   # Windows import + window + build
```

The UI talks to the **backend** (`:8000`, set in the UI's API field) and, on Windows, to the **desktop import server** (`:3000`).

---

## One-time setup

Each backend has its own venv. If `services/lyrics-translate/.venv` doesn't exist yet:

```bash
cd ~/projection/services/lyrics-translate
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env   # set GEMINI_API_KEY (same key as lyrics-search is fine)
```

## Run locally (4 processes)

**Terminal 1 — Lyrics API (identify + fetch), port 8000 (WSL):**

```bash
cd ~/projection/services/lyrics-search
source .venv/bin/activate && set -a && source .env && set +a
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

**Terminal 2 — Translate API, port 8100 (WSL):**

```bash
cd ~/projection/services/lyrics-translate
source .venv/bin/activate && set -a && source .env && set +a
uvicorn app.main:app --reload --host 0.0.0.0 --port 8100
```

> `uvicorn` does NOT auto-load `.env`; the `set -a && source .env && set +a` step is required or Gemini calls fail with `API_KEY_INVALID`.

**Terminal 3 — UI, port 3001 (WSL):**

```bash
cd ~/projection/tools/lyrics_operator/desktop
python3 serve_ui.py
```

Open **http://127.0.0.1:3001/**. In the header, **API** = `http://localhost:8000`, **Translate** = `http://localhost:8100` (both badges should read `ok`).

> Use `python3`, not `python`: in WSL, `python` may resolve to a Windows pyenv shim and fail with "cannot execute: required file not found".

**Terminal 4 — Desktop app + import, port 3000 (Windows):** see below. Without it, copy/download/translate work but Import is hidden.

The **Translate** button inserts an English line under each non-English line and re-blocks into projection-safe slides (max 6 lines). Toggling shows original/translation; whatever is shown feeds Copy/Download/Import.

---

## Desktop app (Windows)

`desktop.py` opens the UI in a window and runs the import server on `:3000`.

**Production default:** cloud UI at `PRODUCTION_UI_URL` in `desktop/desktop.py` (currently `http://159.65.231.252/`). No env var needed. For local dev, set `LYRICS_OPERATOR_LOCAL=1` and `LYRICS_OPERATOR_UI_URL=http://127.0.0.1:3001/`.

### Do you need to rebuild the exe?

| Change | Rebuild needed? |
|--------|-----------------|
| Backend fetch/ranking fixes on the droplet | **No** — server-side only; restart `lyrics-search` on the droplet |
| UI changes served from the cloud (`http://159.65.231.252/`) | **No** — desktop loads the live UI from the server |
| Import server / `desktop.py` / bundled local UI | **Yes** — rebuild the exe |

If you already have an exe, rebuild once so it picks up `PRODUCTION_UI_URL` from code (no env var).

```powershell
& "$env:USERPROFILE\projection\tools\lyrics_operator\desktop\dist\LyricsOperator\LyricsOperator.exe"
```

After rebuilding once (below), double-clicking the exe uses the cloud URL by default — no env var.

**Run from source** (`run-desktop.ps1`). Cloud is the default; local dev only with `LYRICS_OPERATOR_LOCAL=1`:

```powershell
$env:LYRICS_OPERATOR_LOCAL = "1"
$env:LYRICS_OPERATOR_UI_URL = "http://127.0.0.1:3001/"
& "\\wsl$\Ubuntu\home\mvn27adm\projection\tools\lyrics_operator\desktop\run-desktop.ps1"
```

CMD (prompt shows `C:\...>`) — `&` is PowerShell-only, so call it via `powershell`:

```cmd
powershell -ExecutionPolicy Bypass -File "\\wsl$\Ubuntu\home\mvn27adm\projection\tools\lyrics_operator\desktop\run-desktop.ps1"
```

**Build the exe** (syncs to `%USERPROFILE%\projection`, builds there):

```powershell
& "\\wsl$\Ubuntu\home\mvn27adm\projection\tools\lyrics_operator\desktop\build-desktop.ps1"
```

Output: `%USERPROFILE%\projection\tools\lyrics_operator\desktop\dist\LyricsOperator\LyricsOperator.exe`

**Run the exe** (cloud UI + local import; no env var after rebuild):

```powershell
& "$env:USERPROFILE\projection\tools\lyrics_operator\desktop\dist\LyricsOperator\LyricsOperator.exe"
```

Use Python **3.10+** (`pyenv install 3.12.0; pyenv global 3.12.0`).

---

## Production (Vercel)

`index.py` at the repo root is one FastAPI app that does what Caddy did on the VM: it serves the UI at `/`,
lyrics-search at `/api/*` and lyrics-translate at `/translate/*`, all on one origin. Vercel detects it
automatically; `requirements.txt` (root) lists what both services need and `vercel.json` sets the time limit
and leaves the desktop tool, docs and virtualenvs out of the bundle.

- Environment variables to set in Vercel (Preview and Production): `GEMINI_API_KEY`, `GENIUS_ACCESS_TOKEN`.
  Do not set `GEMINI_MODEL`: both services would read it and the translator would lose its fallback chain.
- Run the same combined app locally: `uvicorn index:app --port 8080` with those variables in the environment.
  On `localhost` the UI still points at ports 8000/8100, so type `/api` and `/translate` in the header fields.

## Production (single VM, previous setup)

Single VM (e.g. OCI free tier) with **Caddy** serving the UI and proxying the APIs on one
origin (`/`, `/api`, `/translate`) — so no CORS and no per-PC URL config. The UI auto-uses
same-origin `/api` and `/translate` when not on localhost.

See **`deploy/README.md`** for full steps (reserved IP, OCI firewall, Caddy, systemd).

- **Desktop** -> each Windows PC. Default UI: `http://159.65.231.252/` (rebuild exe once, or set `LYRICS_OPERATOR_UI_URL`).

---

## After import

In EasyWorship: **Refresh**, then **Profiles > Utilities > Rebuild Search Keys** for lyric search.

---

## Troubleshooting

- **`Address already in use` (port 8000/8100/3001):** an old server is still running.
  `fuser -k 8100/tcp` (swap the port), or `pkill -f "uvicorn app.main:app"`, then restart.
- **`python: cannot execute: required file not found` (WSL):** `python` resolved to a Windows pyenv shim. Use `python3`, or set a Linux pyenv (`pyenv install 3.12.0 && pyenv global 3.12.0`). Inside an activated `.venv`, plain `python` is fine.
- **`translate failed: ... API_KEY_INVALID`:** the translate terminal didn't load `.env`, or the key is wrong/quoted. Run `set -a && source .env && set +a` before `uvicorn`; key line must be `GEMINI_API_KEY=AIza...` with no quotes. The same key as lyrics-search works.
- **`& was unexpected at this time` (Windows):** you're in CMD, not PowerShell. Use the `powershell -File ...` form above, or run `powershell` first.
- **UI shows a directory listing instead of the app:** an old `serve_ui.py` is serving the wrong folder. Restart it from `tools/lyrics_operator/desktop` (serves `../ui`).
- **Import button missing:** expected unless the Windows desktop/exe is running on `:3000`.
