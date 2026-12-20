from __future__ import annotations

import hashlib
import logging
from concurrent.futures import ThreadPoolExecutor

from ddgs import DDGS

from app.config import Settings
from app.models import SearchLink
from app.search_parse import (
    host_sort_key,
    is_fetchable,
    is_lyric_host,
    looks_like_lyrics_page,
    should_skip_url,
)


logger = logging.getLogger(__name__)

# The engines that return lyric pages (tested on 8 songs: Bing 8/8, Yandex 8/8,
# Yahoo 4/8, the rest 0/8). Each is asked in its own call: ddgs's combined "auto"
# search drops the other engines' results as soon as one engine fails.
_ENGINES = ("bing", "yandex", "yahoo")
_ATTEMPTS = 2


class SearchUnavailable(RuntimeError):
    """No search engine answered."""


def _ask_engine(engine: str, query: str, max_results: int) -> list[dict]:
    try:
        return list(DDGS().text(query, max_results=max_results, backend=engine))
    except Exception as exc:  # noqa: BLE001 - ddgs also raises when there are no results
        logger.info("search engine %s gave nothing: %s", engine, exc)
        return []


def _search_hits(query: str, max_results: int) -> list[dict]:
    """Results of all engines, interleaved so each engine's best come first."""
    for attempt in range(1, _ATTEMPTS + 1):
        with ThreadPoolExecutor(max_workers=len(_ENGINES)) as pool:
            per_engine = list(pool.map(lambda e: _ask_engine(e, query, max_results), _ENGINES))
        if any(per_engine):
            merged: list[dict] = []
            for i in range(max(len(hits) for hits in per_engine)):
                merged.extend(hits[i] for hits in per_engine if i < len(hits))
            return merged
        logger.warning("search attempt %d of %d returned nothing", attempt, _ATTEMPTS)
    raise SearchUnavailable("the search engines returned nothing; try again")


def _search_query(snippet: str) -> str:
    cleaned = " ".join(snippet.split())
    return f"{cleaned} lyrics song"


def _link_id(url: str) -> str:
    digest = hashlib.sha256(url.encode()).hexdigest()[:12]
    return f"lnk:{digest}"


def search_links_from_snippet(
    snippet: str,
    max_results: int,
    settings: Settings,
) -> list[SearchLink]:
    del settings
    snippet_clean = snippet.strip()
    if not snippet_clean:
        return []

    query = _search_query(snippet_clean)
    hits = _search_hits(query, max(max_results * 3, 20))

    collected: list[tuple[int, str, str, str]] = []
    seen_urls: set[str] = set()

    for search_rank, hit in enumerate(hits):
        url = (hit.get("href") or "").strip()
        if not url or url in seen_urls:
            continue
        if should_skip_url(url):
            continue
        page_title = (hit.get("title") or "").strip() or url
        if not is_lyric_host(url) and not looks_like_lyrics_page(url, page_title):
            continue
        seen_urls.add(url)
        body = (hit.get("body") or "").strip()
        collected.append((search_rank, url, page_title, body))

    collected.sort(key=lambda item: host_sort_key(item[1], item[0]))

    links: list[SearchLink] = []
    for rank, (_, url, page_title, body) in enumerate(collected[:max_results]):
        links.append(
            SearchLink(
                id=_link_id(url),
                rank=rank,
                link=url,
                title=page_title,
                snippet=body,
                fetchable=is_fetchable(url),
                untested=not is_lyric_host(url),
            )
        )

    return links
