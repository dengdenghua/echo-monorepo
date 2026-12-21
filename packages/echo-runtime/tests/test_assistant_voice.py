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
    for var in (
        "ECHO_VOICE_API_KEY",
        "OPENAI_MEDIA_API_KEY",
        "OPENAI_API_KEY",
        "ECHO_GEMINI_VOICE_API_KEY",
        "GEMINI_API_KEY",
        "GOOGLE_API_KEY",
    ):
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
            json_data={"client_secret": {"value": "ek_ephemeral_123", "expires_at": 1999999999}}
        )
    )
    session = create_realtime_voice_session(voice="echo", client=fake_rt)
    assert session["available"] is True
    assert session["transport"] == "webrtc"
    assert session["client_secret"] == "ek_ephemeral_123"
    assert session["voice"] == "echo"
    assert fake_rt.calls[0][0] == "https://voice.example.com/v1/realtime/sessions"
    assert "sk-test-rt-key" not in str(session)


def test_gemini_neural_voice_from_custom_models_and_wav_route(
    tmp_path: Path, monkeypatch
) -> None:
    import base64

    monkeypatch.setenv("ECHO_DATA_DIR", str(tmp_path))
    for var in (
        "ECHO_VOICE_API_KEY",
        "OPENAI_MEDIA_API_KEY",
        "OPENAI_API_KEY",
        "ECHO_GEMINI_VOICE_API_KEY",
        "GEMINI_API_KEY",
        "GOOGLE_API_KEY",
    ):
        monkeypatch.delenv(var, raising=False)

    (tmp_path / "custom_models.json").write_text(
        json.dumps(
            {
                "gemini-google": {
                    "id": "gemini-google",
                    "provider": "gemini",
                    "base_url": "https://generativelanguage.googleapis.com/v1beta",
                    "api_key": "AQ.saved-gemini-secret",
                    "enabled": True,
                }
            }
        ),
        encoding="utf-8",
    )

    client = _build_client()
    status_resp = client.get("/api/assistant/voice/status")
    assert status_resp.status_code == 200
    body = status_resp.json()
    assert body["provider"] == "gemini"
    assert body["neural_tts_available"] is True
    assert body["neural_stt_available"] is True
    assert body["realtime_webrtc_available"] is False
    assert body["config_source"] == "custom_models"
    assert "AQ.saved-gemini-secret" not in status_resp.text

    # 1. Gemini TTS returning WAV bytes
    wav_payload = b"RIFF\x24\x00\x00\x00WAVEfmt " + b"\x00" * 24
    fake_tts_wav = _FakeHttpxClient(
        _FakeResponse(
            json_data={
                "candidates": [
                    {
                        "content": {
                            "parts": [
                                {
                                    "inlineData": {
                                        "mimeType": "audio/wav",
                                        "data": base64.b64encode(wav_payload).decode("ascii"),
                                    }
                                }
                            ]
                        }
                    }
                ]
            }
        )
    )
    out_wav = synthesize_speech("测试 Gemini 语音", voice="nova", client=fake_tts_wav)
    assert out_wav == wav_payload
    assert fake_tts_wav.calls[0][0].endswith("/models/gemini-3.8-flash-lite-tts:generateContent")

    # 2. Gemini TTS returning raw PCM (audio/L16) gets wrapped in RIFF WAV
    fake_tts_pcm = _FakeHttpxClient(
        _FakeResponse(
            json_data={
                "candidates": [
                    {
                        "content": {
                            "parts": [
                                {
                                    "inlineData": {
                                        "mimeType": "audio/L16;rate=24000",
                                        "data": base64.b64encode(b"\x01\x00\x02\x00").decode("ascii"),
                                    }
                                }
                            ]
                        }
                    }
                ]
            }
        )
    )
    wrapped = synthesize_speech("PCM 封装测试", voice="echo", client=fake_tts_pcm)
    assert wrapped[:4] == b"RIFF"
    assert wrapped[8:12] == b"WAVE"

    # 3. /voice/speak returns audio/wav for RIFF bytes
    monkeypatch.setattr(
        "runtime.sensing.gateway.assistant_companion_routes.synthesize_speech",
        lambda text, voice="nova", speed=1.0: wav_payload,
    )
    route_resp = client.post("/api/assistant/voice/speak", json={"text": "播报"})
    assert route_resp.status_code == 200
    assert route_resp.headers["content-type"] == "audio/wav"

    # 4. Gemini STT returns exact transcript
    fake_stt = _FakeHttpxClient(
        _FakeResponse(
            json_data={
                "candidates": [
                    {"content": {"parts": [{"text": "打开设置并开启深色模式"}]}}
                ]
            }
        )
    )
    transcript = transcribe_audio(wav_payload, content_type="audio/wav", language="zh", client=fake_stt)
    assert transcript == {"text": "打开设置并开启深色模式"}
    assert fake_stt.calls[0][0].endswith("/models/gemini-3.5-transcribe:generateContent")


def test_gemini_stt_normalizes_codec_mime_types(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("ECHO_DATA_DIR", str(tmp_path))
    for var in (
        "ECHO_VOICE_API_KEY",
        "OPENAI_MEDIA_API_KEY",
        "OPENAI_API_KEY",
        "ECHO_GEMINI_VOICE_API_KEY",
        "GEMINI_API_KEY",
        "GOOGLE_API_KEY",
    ):
        monkeypatch.delenv(var, raising=False)
    (tmp_path / "custom_models.json").write_text(
        json.dumps(
            {
                "gemini-google": {
                    "id": "gemini-google",
                    "provider": "gemini",
                    "base_url": "https://generativelanguage.googleapis.com/v1beta",
                    "api_key": "AQ.saved-gemini-secret",
                    "enabled": True,
                }
            }
        ),
        encoding="utf-8",
    )

    fake_stt = _FakeHttpxClient(
        _FakeResponse(
            json_data={"candidates": [{"content": {"parts": [{"text": "你好"}]}}]}
        )
    )
    transcribe_audio(b"opus-bytes", content_type="audio/webm;codecs=opus", client=fake_stt)
    sent_mime_1 = fake_stt.calls[0][1]["json"]["contents"][0]["parts"][1]["inlineData"]["mimeType"]
    assert sent_mime_1 == "audio/webm"

    transcribe_audio(b"wav-bytes", content_type="audio/x-wav; charset=binary", client=fake_stt)
    sent_mime_2 = fake_stt.calls[1][1]["json"]["contents"][0]["parts"][1]["inlineData"]["mimeType"]
    assert sent_mime_2 == "audio/wav"

    transcribe_audio(b"m4a-bytes", content_type="audio/x-m4a", client=fake_stt)
    sent_mime_3 = fake_stt.calls[2][1]["json"]["contents"][0]["parts"][1]["inlineData"]["mimeType"]
    assert sent_mime_3 == "audio/mp4"
