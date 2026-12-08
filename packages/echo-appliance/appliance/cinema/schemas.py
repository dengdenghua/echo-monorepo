"""Pydantic request payload schemas and shared URL/MIME helpers for ECHO TV Cinema router."""

from __future__ import annotations

import mimetypes
from typing import Any

from fastapi import Request
from pydantic import BaseModel, Field


class CinemaSourcePayload(BaseModel):
    """Create, update, or test an Emby/Jellyfin/WebDAV/IPTV/Stremio media source."""

    id: str | None = None
    name: str = Field(..., min_length=1, max_length=80)
    kind: str = Field(..., pattern="^(emby|jellyfin|webdav|iptv|stremio)$")
    url: str = Field(..., min_length=1, max_length=500)
    username: str = ""
    password: str = ""
    api_key: str = ""
    user_id: str = ""
    base_path: str = "/"
    enabled: bool = True
    verify: bool = True


class CinemaWatchlistPayload(BaseModel):
    """Bookmark a title/channel URL for official streaming platforms."""

    title: str = Field(..., min_length=1, max_length=160)
    channel_id: str = Field(..., min_length=1, max_length=60)
    channel_name: str = Field("", max_length=80)
    url: str = Field(..., min_length=1, max_length=500)
    note: str = Field("", max_length=240)


class CinemaScraperPayload(BaseModel):
    """Update scraper & TMDB settings."""

    enabled: bool | None = None
    auto_scrape: bool | None = None
    language: str | None = None
    tmdb_api_key: str | None = None
    clear_tmdb_api_key: bool = False


class CinemaTmdbTestPayload(BaseModel):
    """Test an incoming or stored TMDB v3 API Key or v4 Bearer Read Access Token."""

    tmdb_api_key: str = Field("", max_length=2048)


class CinemaScrapeTriggerPayload(BaseModel):
    """Trigger metadata scraping across library or single item."""

    item_id: str | None = None
    force: bool = False


class CinemaScrapeApplyPayload(BaseModel):
    """Apply a user-selected poster/metadata match candidate to an item."""

    item_id: str = Field(..., min_length=1, max_length=500)
    media_type: str = Field("movie", pattern="^(movie|series)$")
    provider: str = Field("manual", max_length=60)
    title: str = Field("", max_length=200)
    original_title: str | None = Field(None, max_length=200)
    overview: str = Field("", max_length=4000)
    year: int | None = None
    rating: float | None = None
    runtime_minutes: int | None = None
    genres: list[str] = Field(default_factory=list)
    directors: list[str] = Field(default_factory=list)
    cast: list[dict[str, Any]] = Field(default_factory=list)
    tmdb_id: str | None = None
    imdb_id: str | None = None
    poster_path: str | None = None
    backdrop_path: str | None = None


class CinemaProgressPayload(BaseModel):
    """Save watch progress for local or remote media."""

    media_id: str = Field(..., min_length=1, max_length=500)
    position: float = Field(..., ge=0.0)
    duration: float = Field(0.0, ge=0.0)
    completed: bool | None = None
    source_id: str | None = None
    remote_item_id: str | None = None


class CinemaItemStatePayload(BaseModel):
    """Toggle per-actor favorite or watched state on a cinema item."""

    item_id: str = Field(..., min_length=1, max_length=500)
    favorite: bool | None = None
    watched: bool | None = None


class CinemaPluginTogglePayload(BaseModel):
    """Toggle a zero-config plugin or one-click connect a preset/discovered source plugin."""

    enabled: bool = True
    url: str | None = None
    name: str | None = None
    username: str = ""
    password: str = ""
    api_key: str = ""
    base_path: str | None = None
    verify: bool = False


class CinemaQuickConnectInitiatePayload(BaseModel):
    """Initiate a 6-digit Jellyfin Quick Connect TV pairing session."""

    url: str = Field(..., min_length=1, max_length=500)
    name: str | None = None


class CinemaQuickConnectPollPayload(BaseModel):
    """Poll Jellyfin Quick Connect status and persist source once approved."""

    url: str = Field(..., min_length=1, max_length=500)
    secret: str = Field(..., min_length=1, max_length=500)
    name: str | None = None


class CinemaCustomPluginPayload(BaseModel):
    """Create or update a community/user-authored cinema plugin."""

    id: str | None = None
    name: str = Field(..., min_length=1, max_length=80)
    source_kind: str = Field("channel", pattern="^(channel|iptv|stremio|webdav|emby|jellyfin)$")
    region: str = Field("cn", pattern="^(cn|global)$")
    summary: str = Field("", max_length=300)
    author: str = Field("", max_length=48)
    version: str = Field("1.0.0", max_length=24)
    accent: str = Field("#38bdf8", max_length=16)
    badge: str = Field("", max_length=24)
    tags: list[str] = Field(default_factory=list)
    home_url: str = Field("", max_length=500)
    search_url_template: str = Field("", max_length=500)
    preset_url: str = Field("", max_length=500)
    preset_base_path: str = Field("/", max_length=200)
    auto_connect: bool = True


class CinemaPluginImportPayload(BaseModel):
    """Import a shared cinema plugin via share code or JSON manifest."""

    code: str | None = Field(None, max_length=20000)
    manifest: dict[str, Any] | None = None
    auto_connect: bool = True


def _media_type_for_image(path: str) -> str:
    guessed, _ = mimetypes.guess_type(path)
    return guessed or "image/jpeg"


def resolve_input_url(raw_url: str, request: Request) -> str:
    """Resolve app-relative preset URLs against the incoming request base URL."""
    cleaned = (raw_url or "").strip()
    if cleaned.startswith("/"):
        return f"{str(request.base_url).rstrip('/')}{cleaned}"
    return cleaned


__all__ = [
    "CinemaCustomPluginPayload",
    "CinemaItemStatePayload",
    "CinemaPluginImportPayload",
    "CinemaPluginTogglePayload",
    "CinemaProgressPayload",
    "CinemaQuickConnectInitiatePayload",
    "CinemaQuickConnectPollPayload",
    "CinemaScrapeApplyPayload",
    "CinemaScrapeTriggerPayload",
    "CinemaScraperPayload",
    "CinemaSourcePayload",
    "CinemaTmdbTestPayload",
    "CinemaWatchlistPayload",
    "_media_type_for_image",
    "resolve_input_url",
]
