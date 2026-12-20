from __future__ import annotations

import uuid

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

from app.config import settings
from app.lyrics_spacing import needs_structure, normalize_slide_spacing
from app.structure import format_lyrics
from app.models import (
    FetchLyricsRequest,
    FetchLyricsResponse,
    HealthResponse,
    IdentifyRequest,
    IdentifyResponse,
    NormalizeLyricsRequest,
    NormalizeLyricsResponse,
    TitleSearchRequest,
    TitleSearchResponse,
    TitleSearchResult,
)
from app.providers import identify_pipeline, lrclib
from app.providers.fetch_pipeline import fetch_lyrics as fetch_lyrics_pipeline

app = FastAPI(
    title="Lyrics Search",
    description="v1: identify links, fetch by URL (Gemini page extract; Genius optional)",
    version="0.3.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://localhost:3001",
        "http://127.0.0.1:3001",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/healthz", response_model=HealthResponse)
def healthz() -> HealthResponse:
    return HealthResponse(
        ok=True,
        gemini_configured=settings.gemini_configured,
        genius_configured=settings.genius_configured,
    )


@app.post("/v1/identify", response_model=IdentifyResponse)
def identify(body: IdentifyRequest) -> IdentifyResponse:
    try:
        links = identify_pipeline.identify_from_snippet(
            body.lyrics_snippet,
            body.max_results,
            settings,
        )
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"identify failed: {exc}") from exc

    return IdentifyResponse(
        session_id=str(uuid.uuid4()),
        links=links,
    )


@app.get("/v1/search-check")
def search_check(q: str = "amazing grace how sweet the sound") -> dict:
    """Diagnostic: what each search engine returns from wherever this is running."""
    from app.providers.duckduckgo_identify import engine_report  # noqa: PLC0415

    return {"query": q, "engines": engine_report(q)}


@app.post("/v1/lyrics/fetch", response_model=FetchLyricsResponse)
def fetch_lyrics(body: FetchLyricsRequest) -> FetchLyricsResponse:
    try:
        return fetch_lyrics_pipeline(body, settings)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"fetch failed: {exc}") from exc


@app.post("/v1/lyrics/by-title", response_model=TitleSearchResponse)
def lyrics_by_title(body: TitleSearchRequest) -> TitleSearchResponse:
    """Look a song up by title (artist optional) in LRCLIB; no web page or Gemini involved."""
    found = lrclib.search_songs(body.title, body.artist, settings)
    if isinstance(found, lrclib.LrclibFailure):
        raise HTTPException(status_code=502, detail=f"title search failed: {found.error}")
    results = []
    for song in found:
        # No Gemini here: a search can return 20 versions and only one gets used.
        # Versions that need verse breaks carry lyrics_raw and are fixed when picked.
        lyrics = normalize_slide_spacing(song.lyrics_plain)
        results.append(
            TitleSearchResult(
                id=song.id,
                title=song.title,
                artist=song.artist,
                album=song.album,
                line_count=sum(1 for line in lyrics.splitlines() if line.strip()),
                lyrics_plain=lyrics,
                lyrics_no_repeats=normalize_slide_spacing(song.lyrics_plain, remove_repeats=True),
                lyrics_raw=song.lyrics_plain if needs_structure(song.lyrics_plain) else "",
            )
        )
    return TitleSearchResponse(results=results)


@app.post("/v1/lyrics/normalize", response_model=NormalizeLyricsResponse)
def normalize_lyrics(body: NormalizeLyricsRequest) -> NormalizeLyricsResponse:
    formatted = format_lyrics(body.lyrics_plain, settings)
    return NormalizeLyricsResponse(
        lyrics_plain=formatted.lyrics_plain,
        lyrics_no_repeats=formatted.lyrics_no_repeats,
        breaks_added=formatted.breaks_added,
    )
