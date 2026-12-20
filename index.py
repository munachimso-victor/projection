"""Vercel entrypoint: one FastAPI app that replaces Caddy.

    /            -> static UI (tools/lyrics_operator/ui)
    /api/*       -> lyrics-search    (prefix stripped, same as Caddy's handle_path)
    /translate/* -> lyrics-translate (prefix stripped)

Run locally:  uvicorn index:app --port 8080   (with GEMINI_API_KEY etc. in the environment)
"""

from __future__ import annotations

import sys
from pathlib import Path

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

ROOT = Path(__file__).resolve().parent


def _load_service(folder: str) -> FastAPI:
    """Import services/<folder>/app/main.py and return its FastAPI app.

    Both services name their package `app`, so each is imported with only its own
    folder on sys.path, and `app*` is cleared from sys.modules first so the second
    does not get the first one's modules. This is safe because neither service
    imports `app.*` lazily inside a function: everything is bound at import time.
    """
    service_dir = str(ROOT / "services" / folder)
    for name in [m for m in sys.modules if m == "app" or m.startswith("app.")]:
        del sys.modules[name]
    sys.path.insert(0, service_dir)
    try:
        from app.main import app as service_app  # noqa: PLC0415
    finally:
        sys.path.remove(service_dir)
    return service_app


search_app = _load_service("lyrics-search")
translate_app = _load_service("lyrics-translate")

app = FastAPI(title="Projection", docs_url=None, redoc_url=None, openapi_url=None)
app.mount("/api", search_app)
app.mount("/translate", translate_app)
# Last, so it only answers what the two APIs above did not.
app.mount(
    "/",
    StaticFiles(directory=str(ROOT / "tools" / "lyrics_operator" / "ui"), html=True),
    name="ui",
)
