"""Tests for Echo neural voice status, TTS synthesis, and STT transcription routes."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.platform.assistant_voice import (
    resolve_neural_voice_config,
    synthesize_speech,
    transcribe_audio,
)
from runtime.sensing.gateway.assistant_control_router import create_assistant_control_router


def _build_client() -> TestClient:
    app = FastAPI()
    app.include_router(create_assistant_control_router())
    return TestClient(app)


class _FakeResponse:
    def __init__(self, *, content: bytes = b"", json_data: Any = None) -> None:
        self.content = content
        self._json_data = json_data

    def raise_for_status(self) -> None:
        return None

    def json(self) -> Any:
        return self._json_data


class _FakeHttpxClient:
    def __init__(self, response: _FakeResponse) -> None:
        self.response = response
        self.calls: list[tuple[str, dict[str, Any]]] = []

    def post(self, url: str, **kwargs: Any) -> _FakeResponse:
        self.calls.append((url, kwargs))
        return self.response


def test_voice_status_and_unconfigured_503(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("ECHO_DATA_DIR", str(tmp_path))
    for var in ("ECHO_VOICE_API_KEY", "OPENAI_MEDIA_API_KEY", "OPENAI_API_KEY"):
        monkeypatch.delenv(var, raising=False)

    client = _build_client()
    status_resp = client.get("/api/assistant/voice/status")
    assert status_resp.status_code == 200
    data = status_resp.json()
    assert data["schema"] == "echo.assistant_voice.v1"
    assert data["neural_tts_available"] is False
    assert data["neural_stt_available"] is False
    assert data["provider"] == "browser"
    assert data["config_source"] is None

    speak_resp = client.post("/api/assistant/voice/speak", json={"text": "你好"})
    assert speak_resp.status_code == 503

    stt_resp = client.post(
        "/api/assistant/voice/transcribe",
        files={"file": ("clip.webm", b"fake-audio-bytes", "audio/webm")},
        data={"language": "zh"},
    )
    assert stt_resp.status_code == 503


def test_resolve_neural_voice_from_custom_models_store(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("ECHO_DATA_DIR", str(tmp_path))
    for var in (
        "ECHO_VOICE_API_KEY",
        "OPENAI_MEDIA_API_KEY",
        "OPENAI_API_KEY",
        "ECHO_VOICE_BASE_URL",
        "OPENAI_MEDIA_BASE_URL",
        "OPENAI_BASE_URL",
        "OPENAI_API_BASE",
    ):
        monkeypatch.delenv(var, raising=False)

    custom_path = tmp_path / "custom_models.json"
    # Chat-only third-party relay without supports_audio should NOT falsely enable voice
    custom_path.write_text(
        json.dumps(
            {
                "deepseek-chat": {
                    "id": "deepseek-chat",
                    "provider": "openai",
                    "base_url": "https://api.deepseek.com/v1",
                    "api_key": "sk-deepseek-only",
                    "models": ["deepseek-chat"],
                }
            }
        ),
        encoding="utf-8",
    )
    _, key_chat_only, _, _ = resolve_neural_voice_config()
    assert key_chat_only == ""

    # Official OpenAI entry or explicit supports_audio entry bridges cleanly without leaking keys
    custom_path.write_text(
        json.dumps(
            {
                "openai-main": {
                    "id": "openai-main",
                    "provider": "openai",
                    "base_url": "https://api.openai.com/v1/chat/completions",
                    "api_key": "sk-saved-openai-secret",
                    "models": ["gpt-4o"],
                }
            }
        ),
        encoding="utf-8",
    )
    base_url, key, tts_model, stt_model = resolve_neural_voice_config()
    assert base_url == "https://api.openai.com/v1"
    assert key == "sk-saved-openai-secret"
    assert tts_model == "tts-1"
    assert stt_model == "whisper-1"

    client = _build_client()
    status_resp = client.get("/api/assistant/voice/status")
    assert status_resp.status_code == 200
    body = status_resp.json()
    assert body["neural_tts_available"] is True
    assert body["neural_stt_available"] is True
    assert body["config_source"] == "custom_models"
    assert "sk-saved-openai-secret" not in status_resp.text


def test_neural_tts_and_stt_with_mocked_upstream(monkeypatch) -> None:
    monkeypatch.setenv("ECHO_VOICE_API_KEY", "sk-test-voice-key")
    monkeypatch.setenv("ECHO_VOICE_BASE_URL", "https://voice.example.com/v1")

    client = _build_client()
    status_resp = client.get("/api/assistant/voice/status")
    assert status_resp.status_code == 200
    assert status_resp.json()["neural_tts_available"] is True
    assert status_resp.json()["provider"] == "openai-compatible"

    fake_tts_client = _FakeHttpxClient(_FakeResponse(content=b"ID3-MP3-BYTES"))
    audio = synthesize_speech("早安简报已就绪", voice="nova", speed=1.1, client=fake_tts_client)
    assert audio == b"ID3-MP3-BYTES"
    assert fake_tts_client.calls[0][0] == "https://voice.example.com/v1/audio/speech"

    fake_stt_client = _FakeHttpxClient(_FakeResponse(json_data={"text": "帮我总结今天的邮件"}))
    transcript = transcribe_audio(b"webm-data", language="zh-CN", client=fake_stt_client)
    assert transcript == {"text": "帮我总结今天的邮件"}
    assert fake_stt_client.calls[0][0] == "https://voice.example.com/v1/audio/transcriptions"

    monkeypatch.setattr(
        "runtime.sensing.gateway.assistant_companion_routes.synthesize_speech",
        lambda text, voice="nova", speed=1.0: b"ROUTE-MP3",
    )
    speak_resp = client.post("/api/assistant/voice/speak", json={"text": "测试播报"})
    assert speak_resp.status_code == 200
    assert speak_resp.headers["content-type"] == "audio/mpeg"
    assert speak_resp.content == b"ROUTE-MP3"

    monkeypatch.setattr(
        "runtime.sensing.gateway.assistant_companion_routes.transcribe_audio",
        lambda raw, filename="speech.webm", content_type="audio/webm", language="zh": {
            "text": "打开日程"
        },
    )
    stt_resp = client.post(
        "/api/assistant/voice/transcribe",
        files={"file": ("speech.webm", b"abc", "audio/webm")},
        data={"language": "zh"},
    )
    assert stt_resp.status_code == 200
    assert stt_resp.json() == {"text": "打开日程"}


def test_voice_upload_is_bounded_and_provider_errors_are_private(monkeypatch) -> None:
    from runtime.sensing.gateway import assistant_companion_routes as routes

    calls = []

    def provider(raw, **kwargs):
        calls.append(raw)
        raise RuntimeError("private provider details")

    monkeypatch.setattr(routes, "MAX_AUDIO_BYTES", 3)
    monkeypatch.setattr(routes, "transcribe_audio", provider)
    with _build_client() as client:
        url = "/api/assistant/voice/transcribe"
        assert client.post(url, files={"file": ("test.webm", b"abcd")}).status_code == 413
        assert calls == []
        response = client.post(url, files={"file": ("test.webm", b"abc")})
        assert calls == [b"abc"]
        assert response.status_code == 502
        assert "private provider details" not in response.text


def test_realtime_voice_session_fallback_and_ephemeral_token(monkeypatch) -> None:
    from runtime.platform.assistant_voice import create_realtime_voice_session

    monkeypatch.delenv("ECHO_VOICE_API_KEY", raising=False)
    monkeypatch.delenv("OPENAI_MEDIA_API_KEY", raising=False)
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)

    with _build_client() as client:
        resp = client.post("/api/assistant/voice/realtime-session", json={"voice": "nova"})
        assert resp.status_code == 200
        data = resp.json()
        assert data["available"] is False
        assert data["transport"] == "fallback"
        assert data["fallback"] == "neural_tts_whisper"

    monkeypatch.setenv("ECHO_VOICE_API_KEY", "sk-test-rt-key")
    monkeypatch.setenv("ECHO_VOICE_BASE_URL", "https://voice.example.com/v1")
    fake_rt = _FakeHttpxClient(
        _FakeResponse(
            json_data={
                "client_secret": {"value": "ek_ephemeral_123", "expires_at": 1999999999}
            }
        )
    )
    session = create_realtime_voice_session(voice="echo", client=fake_rt)
    assert session["available"] is True
    assert session["transport"] == "webrtc"
    assert session["client_secret"] == "ek_ephemeral_123"
    assert session["voice"] == "echo"
    assert fake_rt.calls[0][0] == "https://voice.example.com/v1/realtime/sessions"
    assert "sk-test-rt-key" not in str(session)
