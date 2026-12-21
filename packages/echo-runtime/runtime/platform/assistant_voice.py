"""OpenAI-compatible neural TTS / STT bridge for Echo 小助理 Live Companion."""

from __future__ import annotations

import base64
import contextlib
import json
import os
import struct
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
DEFAULT_GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta"
DEFAULT_GEMINI_TTS_MODEL = "gemini-3.8-flash-lite-tts"
DEFAULT_GEMINI_STT_MODEL = "gemini-3.5-transcribe"
DEFAULT_GEMINI_LIVE_MODEL = "gemini-2.5-flash-native-audio-latest"
GEMINI_LIVE_WS_PATH = "/api/assistant/voice/gemini-live"
_GEMINI_VOICE_MAP: dict[str, str] = {
    "nova": "Aoede",
    "alloy": "Puck",
    "shimmer": "Leda",
    "echo": "Charon",
    "fable": "Fenrir",
    "onyx": "Orus",
}


def _pcm16_to_wav(pcm: bytes, *, sample_rate: int = 24000, channels: int = 1) -> bytes:
    """Wrap raw 16-bit little-endian PCM bytes in a standard RIFF WAV container."""
    byte_rate = sample_rate * channels * 2
    block_align = channels * 2
    header = struct.pack(
        "<4sI4s4sIHHIIHH4sI",
        b"RIFF",
        36 + len(pcm),
        b"WAVE",
        b"fmt ",
        16,
        1,
        channels,
        sample_rate,
        byte_rate,
        block_align,
        16,
        b"data",
        len(pcm),
    )
    return header + pcm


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


def _resolve_custom_models_gemini_entry() -> tuple[str, str] | None:
    """Inspect Echo's persisted custom_models.json for an enabled Gemini entry."""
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
            if entry.get("enabled") is False:
                continue
            provider = str(entry.get("provider") or "").strip().lower()
            if provider != "gemini":
                continue
            api_key = str(entry.get("api_key") or "").strip()
            if not api_key or api_key.lower() in _PLACEHOLDER_KEYS:
                continue
            base_url = (
                str(entry.get("base_url") or DEFAULT_GEMINI_API_BASE).strip().rstrip("/")
                or DEFAULT_GEMINI_API_BASE
            )
            return base_url, api_key
    return None


def resolve_gemini_voice_config() -> tuple[str, str, str, str, str]:
    """Return ``(base_url, api_key, tts_model, stt_model, source)`` for Gemini voice."""
    tts_model = (os.environ.get("ECHO_GEMINI_TTS_MODEL") or DEFAULT_GEMINI_TTS_MODEL).strip()
    stt_model = (os.environ.get("ECHO_GEMINI_STT_MODEL") or DEFAULT_GEMINI_STT_MODEL).strip()
    env_key = (
        os.environ.get("ECHO_GEMINI_VOICE_API_KEY")
        or os.environ.get("GEMINI_API_KEY")
        or os.environ.get("GOOGLE_API_KEY")
        or ""
    ).strip()
    if env_key:
        base_url = (
            os.environ.get("ECHO_GEMINI_VOICE_BASE_URL")
            or os.environ.get("GEMINI_BASE_URL")
            or DEFAULT_GEMINI_API_BASE
        ).strip().rstrip("/") or DEFAULT_GEMINI_API_BASE
        return base_url, env_key, tts_model, stt_model, "env"

    saved = _resolve_custom_models_gemini_entry()
    if saved is not None:
        saved_base, saved_key = saved
        return saved_base, saved_key, tts_model, stt_model, "custom_models"

    return DEFAULT_GEMINI_API_BASE, "", tts_model, stt_model, ""


def resolve_gemini_live_model() -> str:
    """Return the configured Gemini Live bidiGenerateContent model id."""
    return (os.environ.get("ECHO_GEMINI_LIVE_MODEL") or DEFAULT_GEMINI_LIVE_MODEL).strip()


def is_local_os_tts_available() -> bool:
    """Return True when the host OS provides a built-in offline speech synthesizer."""
    import shutil
    import sys

    if sys.platform == "win32":
        return bool(shutil.which("powershell.exe") or shutil.which("powershell"))
    if sys.platform == "darwin":
        return bool(shutil.which("say"))
    return False


def synthesize_local_speech_wav(text: str, *, speed: float = 1.0) -> bytes:
    """Synthesize WAV audio offline via Windows System.Speech when cloud TTS drops."""
    import shutil
    import subprocess
    import sys
    import tempfile
    from pathlib import Path

    if sys.platform != "win32":
        raise RuntimeError("local_os_tts_unavailable")
    ps_bin = shutil.which("powershell.exe") or shutil.which("powershell")
    if not ps_bin:
        raise RuntimeError("local_os_tts_unavailable")

    safe_rate = max(-10, min(10, int(round((float(speed) - 1.0) * 10))))
    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
        out_path = Path(tmp.name)
    script = (
        "Add-Type -AssemblyName System.Speech; "
        "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer; "
        "$s.Rate = [int]$env:ECHO_LOCAL_TTS_RATE; "
        "$s.SetOutputToWaveFile($env:ECHO_LOCAL_TTS_OUT); "
        "$s.Speak($env:ECHO_LOCAL_TTS_TEXT); "
        "$s.Dispose()"
    )
    env = dict(os.environ)
    env["ECHO_LOCAL_TTS_TEXT"] = text
    env["ECHO_LOCAL_TTS_OUT"] = str(out_path)
    env["ECHO_LOCAL_TTS_RATE"] = str(safe_rate)
    try:
        subprocess.run(  # noqa: S603 — fixed PowerShell command, args passed via env vars
            [ps_bin, "-NoProfile", "-NonInteractive", "-Command", script],
            env=env,
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=12,
        )
        data = out_path.read_bytes()
        if data[:4] != b"RIFF":
            raise RuntimeError("local_os_tts_invalid_wav")
        return data
    except (subprocess.SubprocessError, OSError) as exc:
        raise RuntimeError("local_os_tts_unavailable") from exc
    finally:
        with contextlib.suppress(OSError):
            out_path.unlink(missing_ok=True)


def get_voice_status() -> dict[str, Any]:
    """Report whether neural speech synthesis / transcription is configured."""
    offline_tts = is_local_os_tts_available()
    _, api_key, tts_model, stt_model = resolve_neural_voice_config()
    if api_key:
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
            "neural_tts_available": True,
            "neural_stt_available": True,
            "offline_tts_fallback_available": offline_tts,
            "realtime_webrtc_available": True,
            "realtime_live_available": True,
            "realtime_transport": "webrtc",
            "realtime_ws_path": None,
            "realtime_model": (
                os.environ.get("ECHO_REALTIME_VOICE_MODEL") or DEFAULT_REALTIME_VOICE_MODEL
            ).strip(),
            "provider": "openai-compatible",
            "config_source": "env" if env_configured else "custom_models",
            "tts_model": tts_model,
            "stt_model": stt_model,
            "default_voice": "nova",
            "voices": [dict(v) for v in ALLOWED_VOICES],
        }

    _, g_key, g_tts_model, g_stt_model, g_source = resolve_gemini_voice_config()
    if g_key:
        return {
            "schema": VOICE_STATUS_SCHEMA,
            "neural_tts_available": True,
            "neural_stt_available": True,
            "offline_tts_fallback_available": offline_tts,
            "realtime_webrtc_available": False,
            "realtime_live_available": True,
            "realtime_transport": "gemini_live_ws",
            "realtime_ws_path": GEMINI_LIVE_WS_PATH,
            "realtime_model": resolve_gemini_live_model(),
            "provider": "gemini",
            "config_source": g_source,
            "tts_model": g_tts_model,
            "stt_model": g_stt_model,
            "default_voice": "nova",
            "voices": [dict(v) for v in ALLOWED_VOICES],
        }

    return {
        "schema": VOICE_STATUS_SCHEMA,
        "neural_tts_available": False,
        "neural_stt_available": False,
        "offline_tts_fallback_available": offline_tts,
        "realtime_webrtc_available": False,
        "realtime_live_available": False,
        "realtime_transport": "fallback",
        "realtime_ws_path": None,
        "realtime_model": None,
        "provider": "browser",
        "config_source": None,
        "tts_model": None,
        "stt_model": None,
        "default_voice": "nova",
        "voices": [dict(v) for v in ALLOWED_VOICES],
    }


def _synthesize_gemini_tts(
    clean_text: str,
    safe_voice: str,
    g_base: str,
    g_key: str,
    g_tts_model: str,
    client: Any,
) -> bytes:
    import httpx  # type: ignore[import-untyped]

    gemini_voice = _GEMINI_VOICE_MAP.get(safe_voice, "Aoede")
    payload: dict[str, Any] = {
        "contents": [{"role": "user", "parts": [{"text": clean_text}]}],
        "generationConfig": {
            "responseModalities": ["AUDIO"],
            "speechConfig": {"voiceConfig": {"prebuiltVoiceConfig": {"voiceName": gemini_voice}}},
        },
    }
    url = f"{g_base}/models/{g_tts_model}:generateContent"
    if client is not None:
        resp = client.post(url, params={"key": g_key}, json=payload)
        resp.raise_for_status()
        parsed = resp.json()
    else:
        with httpx.Client(timeout=20.0) as http_client:
            resp = http_client.post(url, params={"key": g_key}, json=payload)
            resp.raise_for_status()
            parsed = resp.json()
    candidates = parsed.get("candidates") if isinstance(parsed, dict) else None
    parts = (
        candidates[0].get("content", {}).get("parts", [])
        if isinstance(candidates, list) and candidates
        else []
    )
    inline = parts[0].get("inlineData") if isinstance(parts, list) and parts else None
    raw_b64 = str(inline.get("data") or "") if isinstance(inline, dict) else ""
    if not raw_b64:
        raise RuntimeError("gemini_tts_empty_audio")
    audio_bytes = base64.b64decode(raw_b64)
    mime_type = str(inline.get("mimeType") or "").lower()
    if (mime_type.startswith("audio/l16") or mime_type.startswith("audio/pcm")) and (
        audio_bytes[:4] != b"RIFF"
    ):
        rate = 24000
        if "rate=" in mime_type:
            with contextlib.suppress(ValueError):
                rate = int(mime_type.split("rate=", 1)[1].split(";", 1)[0].strip())
        audio_bytes = _pcm16_to_wav(audio_bytes, sample_rate=rate)
    return audio_bytes


def synthesize_speech(
    text: str,
    *,
    voice: str = "nova",
    speed: float = 1.0,
    client: Any = None,
) -> bytes:
    """Synthesize speech via OpenAI/Gemini TTS with offline OS fallback on network outage."""
    import httpx  # type: ignore[import-untyped]

    clean_text = (text or "").strip()[:_MAX_TTS_CHARS]
    if not clean_text:
        raise ValueError("speech text must not be empty")
    safe_voice = (voice or "nova").strip().lower()
    if safe_voice not in _ALLOWED_VOICE_IDS:
        safe_voice = "nova"
    base_url, api_key, tts_model, _ = resolve_neural_voice_config()
    if not api_key:
        g_base, g_key, g_tts_model, _, _ = resolve_gemini_voice_config()
        if not g_key:
            raise RuntimeError("neural_tts_unavailable")
        try:
            return _synthesize_gemini_tts(
                clean_text, safe_voice, g_base, g_key, g_tts_model, client
            )
        except (OSError, TimeoutError, httpx.HTTPError):
            if client is None and is_local_os_tts_available():
                with contextlib.suppress(RuntimeError):
                    return synthesize_local_speech_wav(clean_text, speed=speed)
            raise

    safe_speed = max(0.5, min(2.0, float(speed)))
    headers = {"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"}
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

    try:
        with httpx.Client(timeout=15.0) as http_client:
            resp = http_client.post(f"{base_url}/audio/speech", json=payload, headers=headers)
            resp.raise_for_status()
            return bytes(resp.content)
    except (OSError, TimeoutError, httpx.HTTPError):
        if is_local_os_tts_available():
            with contextlib.suppress(RuntimeError):
                return synthesize_local_speech_wav(clean_text, speed=speed)
        raise


_GEMINI_AUDIO_MIME_ALIASES: dict[str, str] = {
    "audio/m4a": "audio/mp4",
    "audio/x-m4a": "audio/mp4",
    "audio/x-wav": "audio/wav",
    "audio/wave": "audio/wav",
    "audio/opus": "audio/ogg",
}


def _normalize_gemini_audio_mime(content_type: str | None) -> str:
    """Strip codec parameters and normalize browser audio MIME aliases for Gemini."""
    base = (content_type or "").split(";", 1)[0].strip().lower()
    if not base:
        return "audio/webm"
    return _GEMINI_AUDIO_MIME_ALIASES.get(base, base)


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
        g_base, g_key, _, g_stt_model, _ = resolve_gemini_voice_config()
        if not g_key:
            raise RuntimeError("neural_stt_unavailable")
        import httpx  # type: ignore[import-untyped]

        lang_hint = f" (expected language: {language.strip()})" if (language or "").strip() else ""
        prompt = (
            "Transcribe this audio verbatim in its original language"
            f"{lang_hint}. Output ONLY the transcript text, nothing else."
        )
        payload = {
            "contents": [
                {
                    "role": "user",
                    "parts": [
                        {"text": prompt},
                        {
                            "inlineData": {
                                "mimeType": _normalize_gemini_audio_mime(content_type),
                                "data": base64.b64encode(audio_bytes).decode("ascii"),
                            }
                        },
                    ],
                }
            ],
            "generationConfig": {"temperature": 0.0, "maxOutputTokens": 512},
        }
        url = f"{g_base}/models/{g_stt_model}:generateContent"
        if client is not None:
            resp = client.post(url, params={"key": g_key}, json=payload)
            resp.raise_for_status()
            parsed = resp.json()
        else:
            with httpx.Client(timeout=25.0) as http_client:
                resp = http_client.post(url, params={"key": g_key}, json=payload)
                resp.raise_for_status()
                parsed = resp.json()
        candidates = parsed.get("candidates") if isinstance(parsed, dict) else None
        parts = (
            candidates[0].get("content", {}).get("parts", [])
            if isinstance(candidates, list) and candidates
            else []
        )
        text = "".join(str(p.get("text") or "") for p in parts if isinstance(p, dict)).strip()
        return {"text": text}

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
        _, g_key, _, _, _ = resolve_gemini_voice_config()
        if g_key:
            safe_voice = (voice or "nova").strip().lower()
            if safe_voice not in _ALLOWED_VOICE_IDS:
                safe_voice = "nova"
            live_model = (model or resolve_gemini_live_model()).strip()
            return {
                "available": True,
                "transport": "gemini_live_ws",
                "ws_path": GEMINI_LIVE_WS_PATH,
                "fallback": "neural_tts_whisper",
                "model": live_model,
                "voice": safe_voice,
            }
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
        model or os.environ.get("ECHO_REALTIME_VOICE_MODEL") or DEFAULT_REALTIME_VOICE_MODEL
    ).strip()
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
    "resolve_gemini_voice_config",
    "resolve_neural_voice_config",
    "synthesize_speech",
    "transcribe_audio",
]
