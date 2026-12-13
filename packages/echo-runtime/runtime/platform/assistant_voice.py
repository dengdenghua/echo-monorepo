"""OpenAI-compatible neural TTS / STT bridge for Echo 小助理 Live Companion."""

from __future__ import annotations

import contextlib
import json
import os
from typing import Any
from urllib.parse import urlparse

from runtime.platform.process.paths import app_paths

VOICE_STATUS_SCHEMA = "echo.assistant_voice.v1"

ALLOWED_VOICES: tuple[dict[str, str], ...] = (
    {"id": "nova", "label": "Nova（自然女声）", "language": "multi"},
    {"id": "alloy", "label": "Alloy（均衡中性）", "language": "multi"},
    {"id": "shimmer", "label": "Shimmer（清亮女声）", "language": "multi"},
    {"id": "echo", "label": "Echo（稳重男声）", "language": "multi"},
    {"id": "fable", "label": "Fable（叙事声线）", "language": "multi"},
    {"id": "onyx", "label": "Onyx（低沉男声）", "language": "multi"},
)
_ALLOWED_VOICE_IDS = frozenset(v["id"] for v in ALLOWED_VOICES)
_MAX_TTS_CHARS = 1000
MAX_AUDIO_BYTES = 12 * 1024 * 1024
_OPENAI_PROVIDERS = frozenset({"openai", "openai-compatible", "openai_compatible"})
_PLACEHOLDER_KEYS = frozenset(
    {"dummy", "none", "null", "placeholder", "sk-placeholder", "changeme"}
)
_AUDIO_MODEL_HINTS = ("tts-1", "gpt-4o-mini-tts", "whisper-1", "gpt-4o-transcribe")
DEFAULT_REALTIME_VOICE_MODEL = "gpt-4o-realtime-preview"


def _normalize_openai_base_url(raw: str) -> str:
    clean = (raw or "").strip().rstrip("/")
    if not clean:
        return "https://api.openai.com/v1"
    if clean.endswith("/chat/completions"):
        clean = clean[: -len("/chat/completions")].rstrip("/")
    return clean or "https://api.openai.com/v1"


def _entry_supports_openai_audio(entry: dict[str, Any], base_url: str) -> bool:
    if entry.get("supports_audio") is True or entry.get("voice_enabled") is True:
        return True
    parsed = urlparse(base_url)
    host = (parsed.hostname or "").strip().lower()
    if host == "api.openai.com":
        return True
    raw_models = entry.get("models")
    if isinstance(raw_models, list):
        for m in raw_models:
            text = str(m or "").strip().lower()
            if any(hint in text for hint in _AUDIO_MODEL_HINTS):
                return True
    return False


def _resolve_custom_models_voice_entry() -> tuple[str, str] | None:
    """Inspect Echo's persisted custom_models.json for an audio-capable OpenAI entry."""
    with contextlib.suppress(Exception):
        path = app_paths().custom_models_path
        if not path.is_file():
            return None
        data = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(data, dict):
            return None
        for entry in data.values():
            if not isinstance(entry, dict):
                continue
            provider = str(entry.get("provider") or "openai").strip().lower()
            if provider not in _OPENAI_PROVIDERS:
                continue
            api_key = str(entry.get("api_key") or "").strip()
            if not api_key or api_key.lower() in _PLACEHOLDER_KEYS:
                continue
            base_url = _normalize_openai_base_url(str(entry.get("base_url") or ""))
            if not _entry_supports_openai_audio(entry, base_url):
                continue
            return base_url, api_key
    return None


def resolve_neural_voice_config() -> tuple[str, str, str, str]:
    """Return ``(base_url, api_key, tts_model, stt_model)`` from env or saved OpenAI config."""
    tts_model = (os.environ.get("ECHO_TTS_MODEL") or "tts-1").strip()
    stt_model = (os.environ.get("ECHO_STT_MODEL") or "whisper-1").strip()
    api_key = (
        os.environ.get("ECHO_VOICE_API_KEY")
        or os.environ.get("OPENAI_MEDIA_API_KEY")
        or os.environ.get("OPENAI_API_KEY")
        or ""
    ).strip()
    if api_key:
        base_url = _normalize_openai_base_url(
            os.environ.get("ECHO_VOICE_BASE_URL")
            or os.environ.get("OPENAI_MEDIA_BASE_URL")
            or os.environ.get("OPENAI_BASE_URL")
            or os.environ.get("OPENAI_API_BASE")
            or "https://api.openai.com/v1"
        )
        return base_url, api_key, tts_model, stt_model

    saved = _resolve_custom_models_voice_entry()
    if saved is not None:
        saved_base, saved_key = saved
        return saved_base, saved_key, tts_model, stt_model

    return "https://api.openai.com/v1", "", tts_model, stt_model


def get_voice_status() -> dict[str, Any]:
    """Report whether neural speech synthesis / transcription is configured."""
    _, api_key, tts_model, stt_model = resolve_neural_voice_config()
    configured = bool(api_key)
    env_configured = bool(
        (
            os.environ.get("ECHO_VOICE_API_KEY")
            or os.environ.get("OPENAI_MEDIA_API_KEY")
            or os.environ.get("OPENAI_API_KEY")
            or ""
        ).strip()
    )
    return {
        "schema": VOICE_STATUS_SCHEMA,
        "neural_tts_available": configured,
        "neural_stt_available": configured,
        "realtime_webrtc_available": configured,
        "realtime_model": (
            (os.environ.get("ECHO_REALTIME_VOICE_MODEL") or DEFAULT_REALTIME_VOICE_MODEL).strip()
            if configured
            else None
        ),
        "provider": "openai-compatible" if configured else "browser",
        "config_source": "env" if env_configured else ("custom_models" if configured else None),
        "tts_model": tts_model if configured else None,
        "stt_model": stt_model if configured else None,
        "default_voice": "nova",
        "voices": [dict(v) for v in ALLOWED_VOICES],
    }


def synthesize_speech(
    text: str,
    *,
    voice: str = "nova",
    speed: float = 1.0,
    client: Any = None,
) -> bytes:
    """Synthesize MP3 audio via an OpenAI-compatible ``/audio/speech`` endpoint."""
    clean_text = (text or "").strip()[:_MAX_TTS_CHARS]
    if not clean_text:
        raise ValueError("speech text must not be empty")
    base_url, api_key, tts_model, _ = resolve_neural_voice_config()
    if not api_key:
        raise RuntimeError("neural_tts_unavailable")

    safe_voice = (voice or "nova").strip().lower()
    if safe_voice not in _ALLOWED_VOICE_IDS:
        safe_voice = "nova"
    safe_speed = max(0.5, min(2.0, float(speed)))

    import httpx  # type: ignore[import-untyped]

    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    }
    payload = {
        "model": tts_model,
        "input": clean_text,
        "voice": safe_voice,
        "speed": safe_speed,
        "response_format": "mp3",
    }
    if client is not None:
        resp = client.post(f"{base_url}/audio/speech", json=payload, headers=headers)
        resp.raise_for_status()
        return bytes(resp.content)

    with httpx.Client(timeout=15.0) as http_client:
        resp = http_client.post(f"{base_url}/audio/speech", json=payload, headers=headers)
        resp.raise_for_status()
        return bytes(resp.content)


def transcribe_audio(
    audio_bytes: bytes,
    *,
    filename: str = "speech.webm",
    content_type: str = "audio/webm",
    language: str = "zh",
    client: Any = None,
) -> dict[str, Any]:
    """Transcribe uploaded audio bytes via an OpenAI-compatible ``/audio/transcriptions`` endpoint."""
    if not audio_bytes:
        raise ValueError("audio payload is empty")
    if len(audio_bytes) > MAX_AUDIO_BYTES:
        raise ValueError("audio payload exceeds 12MB limit")
    base_url, api_key, _, stt_model = resolve_neural_voice_config()
    if not api_key:
        raise RuntimeError("neural_stt_unavailable")

    import httpx  # type: ignore[import-untyped]

    headers = {"Authorization": f"Bearer {api_key}"}
    files = {"file": (filename or "speech.webm", audio_bytes, content_type or "audio/webm")}
    data: dict[str, str] = {"model": stt_model}
    clean_lang = (language or "").strip()
    if clean_lang:
        data["language"] = clean_lang.split("-")[0]

    if client is not None:
        resp = client.post(
            f"{base_url}/audio/transcriptions",
            data=data,
            files=files,
            headers=headers,
        )
        resp.raise_for_status()
        parsed = resp.json()
        return {"text": str(parsed.get("text") or "").strip()}

    with httpx.Client(timeout=20.0) as http_client:
        resp = http_client.post(
            f"{base_url}/audio/transcriptions",
            data=data,
            files=files,
            headers=headers,
        )
        resp.raise_for_status()
        parsed = resp.json()
        return {"text": str(parsed.get("text") or "").strip()}


def create_realtime_voice_session(
    *,
    voice: str = "nova",
    model: str | None = None,
    instructions: str | None = None,
    client: Any = None,
) -> dict[str, Any]:
    """Mint an ephemeral OpenAI Realtime WebRTC session token for full-duplex voice.

    Falls back gracefully with ``available=False`` when no neural voice key is configured
    so desktop/web clients drop seamlessly to Whisper STT + Neural/Browser TTS.
    """
    base_url, api_key, _, _ = resolve_neural_voice_config()
    if not api_key:
        return {
            "available": False,
            "transport": "fallback",
            "fallback": "neural_tts_whisper",
            "reason": "realtime_voice_unconfigured",
        }

    safe_voice = (voice or "nova").strip().lower()
    if safe_voice not in _ALLOWED_VOICE_IDS:
        safe_voice = "nova"
    realtime_model = (
        (model or os.environ.get("ECHO_REALTIME_VOICE_MODEL") or DEFAULT_REALTIME_VOICE_MODEL)
        .strip()
    )
    payload: dict[str, Any] = {
        "model": realtime_model,
        "voice": safe_voice,
        "modalities": ["audio", "text"],
        "turn_detection": {"type": "server_vad"},
    }
    clean_instructions = (instructions or "").strip()
    if clean_instructions:
        payload["instructions"] = clean_instructions[:2000]

    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    }

    import httpx  # type: ignore[import-untyped]

    if client is not None:
        resp = client.post(f"{base_url}/realtime/sessions", json=payload, headers=headers)
        resp.raise_for_status()
        parsed = resp.json()
    else:
        with httpx.Client(timeout=15.0) as http_client:
            resp = http_client.post(f"{base_url}/realtime/sessions", json=payload, headers=headers)
            resp.raise_for_status()
            parsed = resp.json()

    secret = parsed.get("client_secret") if isinstance(parsed, dict) else None
    ephemeral_key = (
        str(secret.get("value") or "")
        if isinstance(secret, dict)
        else str(parsed.get("ephemeral_key") or "")
        if isinstance(parsed, dict)
        else ""
    )
    expires_at = secret.get("expires_at") if isinstance(secret, dict) else None
    return {
        "available": bool(ephemeral_key),
        "transport": "webrtc" if ephemeral_key else "fallback",
        "fallback": "neural_tts_whisper",
        "model": realtime_model,
        "voice": safe_voice,
        "webrtc_url": f"{base_url}/realtime?model={realtime_model}",
        "client_secret": ephemeral_key or None,
        "expires_at": expires_at,
    }


__all__ = [
    "ALLOWED_VOICES",
    "DEFAULT_REALTIME_VOICE_MODEL",
    "VOICE_STATUS_SCHEMA",
    "create_realtime_voice_session",
    "get_voice_status",
    "resolve_neural_voice_config",
    "synthesize_speech",
    "transcribe_audio",
]
