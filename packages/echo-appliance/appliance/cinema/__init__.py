"""TV Cinema backend package: parser, sidecars, remote sources, metadata scraper, and FastAPI router."""

from .discovery import discover_cinema_environment
from .open_protocols import (
    parse_m3u_playlist,
    rewrite_m3u8_playlist,
)
from .parser import (
    IMAGE_EXTENSIONS,
    SUBTITLE_EXTENSIONS,
    VIDEO_EXTENSIONS,
    ParsedMediaInfo,
    convert_subtitle_to_webvtt,
    discover_local_sidecars,
    parse_media_filename,
    parse_nfo_xml,
)
from .plugins import (
    CINEMA_SOURCE_PLUGINS,
    STREAMING_CHANNEL_PLUGINS,
    get_open_cinema_items,
    get_streaming_channels,
)
from .router import create_cinema_router
from .service import CinemaLibraryService
from .sources import CinemaStateStore, validate_remote_url

__all__ = [
    "CINEMA_SOURCE_PLUGINS",
    "STREAMING_CHANNEL_PLUGINS",
    "CinemaLibraryService",
    "CinemaStateStore",
    "IMAGE_EXTENSIONS",
    "ParsedMediaInfo",
    "SUBTITLE_EXTENSIONS",
    "VIDEO_EXTENSIONS",
    "convert_subtitle_to_webvtt",
    "create_cinema_router",
    "discover_cinema_environment",
    "discover_local_sidecars",
    "get_open_cinema_items",
    "get_streaming_channels",
    "parse_m3u_playlist",
    "parse_media_filename",
    "parse_nfo_xml",
    "rewrite_m3u8_playlist",
    "validate_remote_url",
]
