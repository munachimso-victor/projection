from __future__ import annotations

from typing import List, Optional

from pydantic import BaseModel, Field


class IdentifyRequest(BaseModel):
    lyrics_snippet: str = Field(..., min_length=2, max_length=4000)
    max_results: int = Field(default=25, ge=1, le=25)


class SearchLink(BaseModel):
    id: str
    rank: int = Field(ge=0)
    link: str
    title: str = Field(description="Page title from the search result.")
    snippet: str = Field(
        default="",
        description="Search-result excerpt (DuckDuckGo body); not truncated.",
    )
    untested: bool = Field(
        default=False,
        description="True for a lyrics-looking page on a site that is not on our list; fetch may or may not work.",
    )
    fetchable: bool = Field(
        default=True,
        description="False when the site is known to block the server; open it in a browser instead.",
    )


class IdentifyResponse(BaseModel):
    session_id: str
    links: List[SearchLink]


class FetchLyricsRequest(BaseModel):
    url: str = Field(..., min_length=8, description="Lyric page URL from identify.")


class NormalizeLyricsRequest(BaseModel):
    lyrics_plain: str = Field(..., min_length=1, max_length=20000)


class NormalizeLyricsResponse(BaseModel):
    lyrics_plain: str
    lyrics_no_repeats: str = Field(default="", description="Same lyrics with repeated stanzas (e.g. a chorus written out again) removed.")
    breaks_added: bool = Field(
        default=False,
        description="True when the text had no usable verse breaks and Gemini chose where they go.",
    )


class Provenance(BaseModel):
    source: str
    fallback_used: bool = False
    primary_error: Optional[str] = Field(
        default=None,
        description="Error from genius when fallback_used is true.",
    )


class FetchLyricsResponse(BaseModel):
    title: str
    author: str
    lyrics_plain: str
    lyrics_no_repeats: str = Field(default="", description="Same lyrics with repeated stanzas (e.g. a chorus written out again) removed.")
    breaks_added: bool = Field(
        default=False,
        description="True when the text had no usable verse breaks and Gemini chose where they go.",
    )
    provenance: Provenance


class TitleSearchRequest(BaseModel):
    title: str = Field(..., min_length=2, max_length=200)
    artist: str = Field(default="", max_length=200)


class TitleSearchResult(BaseModel):
    id: int
    title: str
    artist: str
    album: str
    line_count: int = Field(description="Lyric lines, not counting blank lines.")
    lyrics_plain: str = Field(description="Already formatted for projection.")
    lyrics_no_repeats: str = Field(default="", description="Same lyrics with repeated stanzas (e.g. a chorus written out again) removed.")


    lyrics_raw: str = Field(
        default="",
        description=(
            "Set only when the lyrics have no usable verse breaks: the original text, to send to "
            "/v1/lyrics/normalize when this version is picked so Gemini can choose the breaks."
        ),
    )


class TitleSearchResponse(BaseModel):
    results: List[TitleSearchResult]


class HealthResponse(BaseModel):
    ok: bool
    gemini_configured: bool
    genius_configured: bool
