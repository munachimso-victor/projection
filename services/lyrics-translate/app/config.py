from __future__ import annotations

import os
from dataclasses import dataclass, field
from typing import List


def _csv_env(name: str, default: List[str]) -> List[str]:
    raw = os.environ.get(name, "").strip()
    if not raw:
        return default
    return [item.strip() for item in raw.split(",") if item.strip()]


# Tried in order: best quality first, then fallbacks with bigger free daily limits.
DEFAULT_GEMINI_MODELS = ["gemini-4-helium", "gemini-3.8-flash", "gemini-3.1-flash-lite"]


def _gemini_models() -> List[str]:
    """GEMINI_MODELS (comma-separated chain) wins; a lone GEMINI_MODEL still works."""
    chain = _csv_env("GEMINI_MODELS", [])
    if chain:
        return chain
    single = os.environ.get("GEMINI_MODEL", "").strip()
    return [single] if single else list(DEFAULT_GEMINI_MODELS)


@dataclass(frozen=True)
class Settings:
    gemini_api_key: str
    gemini_models: List[str]
    target_lang: str
    translated_max_lines: int
    # Whole-request budget across all attempts; stays under Vercel's 60s function limit.
    time_budget_seconds: float = 55.0
    allowed_origins: List[str] = field(default_factory=list)

    @classmethod
    def from_env(cls) -> "Settings":
        return cls(
            gemini_api_key=os.environ.get("GEMINI_API_KEY", "").strip(),
            gemini_models=_gemini_models(),
            target_lang=os.environ.get("TRANSLATE_TARGET_LANG", "en").strip() or "en",
            translated_max_lines=int(os.environ.get("TRANSLATED_MAX_LINES", "6")),
            time_budget_seconds=float(os.environ.get("TRANSLATE_TIME_BUDGET_SECONDS", "55")),
            allowed_origins=_csv_env(
                "ALLOWED_ORIGINS",
                [
                    "http://localhost:3000",
                    "http://127.0.0.1:3000",
                    "http://localhost:3001",
                    "http://127.0.0.1:3001",
                ],
            ),
        )

    @property
    def gemini_model(self) -> str:
        """Primary (first-choice) model."""
        return self.gemini_models[0]

    @property
    def gemini_configured(self) -> bool:
        return bool(self.gemini_api_key)


settings = Settings.from_env()
