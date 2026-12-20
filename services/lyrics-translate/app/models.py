from __future__ import annotations

from pydantic import BaseModel, Field


class TranslateRequest(BaseModel):
    lyrics_plain: str = Field(..., min_length=1, max_length=20000)
    target_lang: str = Field(default="en", min_length=2, max_length=5)


class TranslateResponse(BaseModel):
    lyrics_translated: str
    lines_translated: int = Field(
        description="Number of source lines that received a translation line."
    )
    target_lang: str
    model: str = Field(
        default="",
        description="Gemini model that produced the translation (a fallback if the first choice failed).",
    )


class HealthResponse(BaseModel):
    ok: bool
    gemini_configured: bool
    model: str
    models: list[str] = Field(default_factory=list, description="Fallback chain, in order.")
