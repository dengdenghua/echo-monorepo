"""Host-owned media configuration shared by the gateway and the media plugin."""

from __future__ import annotations

import os
from collections.abc import Callable
from pathlib import Path
from threading import Lock
from typing import Any
from urllib.parse import urlparse

from runtime.platform.io import atomic_write_json, read_json_with_backup
from runtime.platform.process.paths import app_paths

VALID_PROVIDERS = frozenset({"auto", "echo_account", "echo_gateway", "volcano", "agnes", "openai"})
DEFAULT_PROVIDER_MODELS: dict[str, dict[str, list[str]]] = {
    "echo_account": {
        "image": ["doubao-seedream-5.0-lite", "agnes-image-2.5-flash"],
        "video": ["doubao-seedance-1.5-pro", "agnes-video-2.5-flash"],
    },
    "echo_gateway": {
        "image": ["doubao-seedream-5.0-lite", "agnes-image-2.5-flash"],
        "video": ["doubao-seedance-1.5-pro", "agnes-video-2.5-flash"],
    },
    "volcano": {
        "image": ["doubao-seedream-5.0-lite"],
        "video": ["doubao-seedance-1.5-pro"],
    },
    "agnes": {
        "image": ["agnes-image-2.5-flash"],
        "video": ["agnes-video-2.5-flash"],
    },
    "openai": {
        "image": ["gpt-image-1"],
        "video": [],
    },
}
_MAX_MODEL_ID_CHARS = 128
_MAX_MODELS = 32


def default_data_dir() -> Path:
    """Return the default host-owned storage folder for ``echo_media``."""

    return app_paths().data_dir / "plugin-data" / "echo_media"


def _config_path(data_dir: Path | None = None) -> Path:
    return (data_dir or default_data_dir()) / "config.json"


def _clean_text(value: Any, *, limit: int = _MAX_MODEL_ID_CHARS) -> str:
    if value is None:
        return ""
    text = str(value).strip()
    if any(ord(ch) < 32 for ch in text):
        raise ValueError("configuration value must not contain control characters")
    return text[:limit]


def validate_base_url(url: Any) -> str:
    """Validate an optional HTTP(S) gateway base URL without query or credentials."""

    raw = _clean_text(url, limit=512).rstrip("/")
    if not raw:
        return ""
    parsed = urlparse(raw)
    if (
        parsed.scheme not in {"http", "https"}
        or not parsed.netloc
        or parsed.username
        or parsed.password
        or parsed.query
        or parsed.fragment
    ):
        raise ValueError("base_url must be a clean http(s) URL without credentials or query")
    return raw


def _normalize_models(raw: Any, default_model: str) -> list[str]:
    if isinstance(raw, str):
        items = [part.strip() for part in raw.split(",")]
    elif isinstance(raw, list):
        items = [_clean_text(item) for item in raw]
    elif raw is None:
        items = []
    else:
        raise ValueError("model list must be an array or comma-separated string")

    cleaned = [item for item in items if item]
    ordered = [default_model, *cleaned] if default_model else cleaned
    return list(dict.fromkeys(ordered))[:_MAX_MODELS]


def _default_raw_config() -> dict[str, Any]:
    return {
        "provider": "auto",
        "base_url": "",
        "api_key": "",
        "image_model": "",
        "image_models": [],
        "video_model": "",
        "video_models": [],
    }


def load_raw_config(data_dir: Path | None = None) -> dict[str, Any]:
    """Read stored configuration including server-only ``api_key``."""

    base = _default_raw_config()
    path = _config_path(data_dir)
    if not path.exists():
        return base
    try:
        stored = read_json_with_backup(path, default=None)
    except OSError:
        return base
    if not isinstance(stored, dict):
        return base
    provider = str(stored.get("provider") or "auto").strip().lower()
    if provider not in VALID_PROVIDERS:
        provider = "auto"
    image_model = _safe_clean(stored.get("image_model"))
    video_model = _safe_clean(stored.get("video_model"))
    return {
        "provider": provider,
        "base_url": _safe_url(stored.get("base_url")),
        "api_key": str(stored.get("api_key") or "").strip(),
        "image_model": image_model,
        "image_models": _safe_models(stored.get("image_models"), image_model),
        "video_model": video_model,
        "video_models": _safe_models(stored.get("video_models"), video_model),
    }


def _safe_clean(value: Any) -> str:
    try:
        return _clean_text(value)
    except ValueError:
        return ""


def _safe_url(value: Any) -> str:
    try:
        return validate_base_url(value)
    except ValueError:
        return ""


def _safe_models(value: Any, default_model: str) -> list[str]:
    try:
        return _normalize_models(value, default_model)
    except ValueError:
        return [default_model] if default_model else []


def _mask_api_key(api_key: str) -> str:
    if len(api_key) < 8:
        return ""
    return f"{api_key[:3]}…{api_key[-4:]}"


def public_config(data_dir: Path | None = None) -> dict[str, Any]:
    """Return user-visible configuration without ever returning raw ``api_key``."""

    raw = load_raw_config(data_dir)
    api_key = raw["api_key"]
    return {
        "provider": raw["provider"],
        "base_url": raw["base_url"],
        "image_model": raw["image_model"],
        "image_models": list(raw["image_models"]),
        "video_model": raw["video_model"],
        "video_models": list(raw["video_models"]),
        "api_key_configured": bool(api_key),
        "api_key_hint": _mask_api_key(api_key),
    }


def save_config(payload: dict[str, Any], *, data_dir: Path | None = None) -> dict[str, Any]:
    """Validate and persist updated configuration atomically, returning public view."""

    if not isinstance(payload, dict):
        raise ValueError("config payload must be an object")

    current = load_raw_config(data_dir)
    provider = (
        str(payload.get("provider")).strip().lower()
        if "provider" in payload and payload.get("provider") is not None
        else current["provider"]
    )
    if provider not in VALID_PROVIDERS:
        raise ValueError(f"unsupported provider: {provider}")

    base_url = (
        validate_base_url(payload.get("base_url")) if "base_url" in payload else current["base_url"]
    )
    image_model = (
        _clean_text(payload.get("image_model"))
        if "image_model" in payload
        else current["image_model"]
    )
    video_model = (
        _clean_text(payload.get("video_model"))
        if "video_model" in payload
        else current["video_model"]
    )
    image_models = (
        _normalize_models(payload.get("image_models"), image_model)
        if "image_models" in payload or "image_model" in payload
        else _normalize_models(current["image_models"], image_model)
    )
    video_models = (
        _normalize_models(payload.get("video_models"), video_model)
        if "video_models" in payload or "video_model" in payload
        else _normalize_models(current["video_models"], video_model)
    )

    api_key = current["api_key"]
    if payload.get("clear_api_key") is True:
        api_key = ""
    elif isinstance(payload.get("api_key"), str) and payload["api_key"].strip():
        candidate_key = payload["api_key"].strip()
        if any(ord(ch) < 32 for ch in candidate_key):
            raise ValueError("api_key must not contain control characters")
        api_key = candidate_key

    next_raw = {
        "provider": provider,
        "base_url": base_url,
        "api_key": api_key,
        "image_model": image_model,
        "image_models": image_models,
        "video_model": video_model,
        "video_models": video_models,
    }
    target = _config_path(data_dir)
    target.parent.mkdir(parents=True, exist_ok=True)
    atomic_write_json(target, next_raw, sort_keys=True)
    return public_config(data_dir)


def detected_env_providers() -> list[str]:
    """List media providers configured via server environment variables."""

    detected: list[str] = []
    if (
        os.environ.get("ECHO_MEDIA_BASE_URL", "").strip()
        and os.environ.get("ECHO_MEDIA_API_KEY", "").strip()
    ):
        detected.append("echo_gateway")
    if (
        os.environ.get("VOLCENGINE_API_KEY", "").strip()
        or os.environ.get("ARK_API_KEY", "").strip()
    ):
        detected.append("volcano")
    if os.environ.get("AGNES_API_KEY", "").strip():
        detected.append("agnes")
    if (
        os.environ.get("OPENAI_MEDIA_API_KEY", "").strip()
        or os.environ.get("OPENAI_API_KEY", "").strip()
    ):
        detected.append("openai")
    return detected


def load_runtime_media_config(data_dir: Path | None = None) -> dict[str, Any]:
    """Alias used by gateway adapters to load raw server-side media config."""

    return load_raw_config(data_dir)


# The newest installation supplies its live directory, never a cached copy of
# credentials. An older installation may finish unloading after its replacement.
_active_directory: Callable[[], Path] | None = None
_directory_lock = Lock()


def activate_media_config(directory: Callable[[], Path]) -> None:
    global _active_directory
    with _directory_lock:
        _active_directory = directory


def deactivate_media_config(directory: Callable[[], Path]) -> None:
    global _active_directory
    with _directory_lock:
        if _active_directory == directory:
            _active_directory = None


def active_echo_media_config() -> dict[str, Any] | None:
    """Read the current installation's raw config only while it is active."""
    with _directory_lock:
        directory = _active_directory
    return load_raw_config(directory()) if directory is not None else None
