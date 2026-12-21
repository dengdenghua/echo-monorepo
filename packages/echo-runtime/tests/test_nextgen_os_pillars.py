from __future__ import annotations

from collections.abc import Iterator
from typing import Any
from unittest.mock import patch

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.platform import assistant_voice, os_posture, proactive_context
from runtime.platform.models.llm import Message, ModelRequest, ModelResponse, ModelRouter
from runtime.sensing.gateway.assistant_companion_routes import register_companion_routes
from runtime.sensing.model_router.live_fallback import LiveCustomModelFallback


class _FakeRouter(ModelRouter):
    def __init__(
        self,
        *,
        name: str = "fake",
        default_model: str = "fake-model",
        error: Exception | None = None,
        response_text: str = "ok",
        stream_chunks: list[str] | None = None,
    ) -> None:
        self.provider_name = name
        self.default_model = default_model
        self._error = error
        self._response_text = response_text
        self._stream_chunks = stream_chunks or [response_text]
        self.calls: list[ModelRequest] = []

    def call(self, request: ModelRequest) -> ModelResponse:
        self.calls.append(request)
        if self._error is not None:
            raise self._error
        return ModelResponse(
            text=self._response_text,
            model=request.model or self.default_model,
            provider=self.provider_name,
        )

    def call_stream(self, request: ModelRequest) -> Iterator[Any]:
        self.calls.append(request)
        if self._error is not None:
            raise self._error
        yield from self._stream_chunks


def _sample_request() -> ModelRequest:
    return ModelRequest(
        model="gemini-3.5-flash-lite",
        messages=[Message(role="user", content="hi")],
    )


def test_live_fallback_skips_local_probe_when_cloud_healthy() -> None:
    cloud = _FakeRouter(name="cloud", response_text="cloud-ok")
    local_called = False

    def _local() -> ModelRouter:
        nonlocal local_called
        local_called = True
        return _FakeRouter(name="ollama", default_model="qwen2.5:7b", response_text="local-ok")

    fb = LiveCustomModelFallback(
        build=lambda _p: cloud,
        signature=lambda: (1, 1),
        local_fallback=_local,
    )
    resp = fb.call(_sample_request())
    assert resp.text == "cloud-ok"
    assert local_called is False


def test_live_fallback_fails_over_to_ollama_on_transient_cloud_outage() -> None:
    cloud = _FakeRouter(name="cloud", error=ConnectionError("proxy drop"))
    local = _FakeRouter(name="ollama", default_model="qwen2.5:7b", response_text="local-ok")
    fb = LiveCustomModelFallback(
        build=lambda _p: cloud,
        signature=lambda: (1, 1),
        local_fallback=lambda: local,
    )
    resp = fb.call(_sample_request())
    assert resp.text == "local-ok"
    assert resp.provider == "ollama:local_failover"
    assert local.calls[0].model == "qwen2.5:7b"

    stream_chunks = list(fb.call_stream(_sample_request()))
    assert stream_chunks == ["local-ok"]


def test_live_fallback_does_not_fail_over_on_non_network_error() -> None:
    cloud = _FakeRouter(name="cloud", error=ValueError("bad schema"))
    local = _FakeRouter(name="ollama", default_model="qwen2.5:7b", response_text="local-ok")
    fb = LiveCustomModelFallback(
        build=lambda _p: cloud,
        signature=lambda: (1, 1),
        local_fallback=lambda: local,
    )
    with pytest.raises(ValueError, match="bad schema"):
        fb.call(_sample_request())
    assert local.calls == []


def test_voice_status_and_offline_tts_fallback(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(assistant_voice, "is_local_os_tts_available", lambda: True)
    monkeypatch.setattr(
        assistant_voice,
        "resolve_neural_voice_config",
        lambda: ("https://api.openai.com/v1", "", "tts-1", "whisper-1"),
    )
    monkeypatch.setattr(
        assistant_voice,
        "resolve_gemini_voice_config",
        lambda: ("https://generativelanguage.googleapis.com/v1beta", "", "g-tts", "g-stt", ""),
    )
    status = assistant_voice.get_voice_status()
    assert status["offline_tts_fallback_available"] is True
    with pytest.raises(RuntimeError, match="neural_tts_unavailable"):
        assistant_voice.synthesize_speech("hello")

    # Configured live Gemini call failing with network error triggers offline OS WAV fallback.
    monkeypatch.setattr(
        assistant_voice,
        "resolve_gemini_voice_config",
        lambda: ("https://example.invalid", "demo-key", "g-tts", "g-stt", "env"),
    )
    with (
        patch.object(
            assistant_voice,
            "_synthesize_gemini_tts",
            side_effect=httpx.ConnectTimeout("timeout"),
        ),
        patch.object(
            assistant_voice,
            "synthesize_local_speech_wav",
            return_value=b"RIFFdemo-wav",
        ) as local_tts,
    ):
        audio = assistant_voice.synthesize_speech("离线播报测试")
        assert audio == b"RIFFdemo-wav"
        local_tts.assert_called_once()


def test_proactive_context_privacy_and_classification() -> None:
    code_ctx = proactive_context.build_proactive_context(
        locale="zh-CN",
        window_probe=lambda: ("Code.exe", "main.py - echo-monorepo - Visual Studio Code"),
        paused=False,
    )
    assert code_ctx["privacy_redacted"] is False
    assert code_ctx["local_only"] is True
    assert code_ctx["suggestions"][0]["category"] == "code"

    excel_ctx = proactive_context.build_proactive_context(
        locale="en-US",
        window_probe=lambda: ("EXCEL.EXE", "Q4_Budget.xlsx"),
        paused=False,
    )
    assert excel_ctx["suggestions"][0]["category"] == "spreadsheet"

    # Fail-closed privacy blackout.
    for app, title in [
        ("1Password.exe", "Vault"),
        ("chrome.exe", "New Tab - Incognito"),
        ("msedge.exe", "招商银行 网银登录"),
    ]:
        blocked = proactive_context.build_proactive_context(
            window_probe=lambda a=app, t=title: (a, t),
            paused=False,
        )
        assert blocked["privacy_redacted"] is True
        assert blocked["active_app"] == ""
        assert blocked["active_title"] == ""
        assert blocked["suggestions"] == []

    # Self windows stay silent.
    self_ctx = proactive_context.build_proactive_context(
        window_probe=lambda: ("echo_shell.exe", "新对话 - ECHO AI"),
        paused=False,
    )
    assert self_ctx["suggestions"] == []

    # Paused mode skips probing.
    probed = False

    def _never() -> tuple[str, str]:
        nonlocal probed
        probed = True
        return ("Code.exe", "app.py")

    paused_ctx = proactive_context.build_proactive_context(window_probe=_never, paused=True)
    assert paused_ctx["paused"] is True
    assert paused_ctx["suggestions"] == []
    assert probed is False


def test_os_posture_scores_and_tiers() -> None:
    healthy = os_posture.build_os_posture(
        rss_probe=lambda: 182.4,
        capability_probe=lambda: 12,
        uia_probe=lambda: True,
        local_brain_probe=lambda: {
            "items": [{"id": "ollama", "ok": True}, {"id": "chat", "ok": True}]
        },
        voice_status_probe=lambda: {
            "offline_tts_fallback_available": True,
            "realtime_live_available": True,
        },
        proactive_paused_probe=lambda: False,
    )
    assert healthy["readiness_score"] == 100
    assert healthy["system_resources"]["memory_status"] == "healthy"
    assert healthy["next_actions"] == []

    degraded = os_posture.build_os_posture(
        rss_probe=lambda: 720.0,
        capability_probe=lambda: 0,
        uia_probe=lambda: False,
        local_brain_probe=lambda: {
            "items": [{"id": "ollama", "ok": False}, {"id": "chat", "ok": False}]
        },
        voice_status_probe=lambda: {
            "offline_tts_fallback_available": False,
            "realtime_live_available": False,
        },
        proactive_paused_probe=lambda: True,
    )
    assert degraded["readiness_score"] == 15
    assert degraded["system_resources"]["memory_status"] == "high"
    assert len(degraded["next_actions"]) >= 3


def test_companion_routes_proactive_context_and_os_posture() -> None:
    from fastapi import APIRouter

    app = FastAPI()
    router = APIRouter(prefix="/api/assistant")
    register_companion_routes(router, lambda _req, _res: None)
    app.include_router(router)
    client = TestClient(app)

    prev = proactive_context.is_proactive_context_paused()
    try:
        r_pause = client.post("/api/assistant/proactive-context/pause", json={"paused": True})
        assert r_pause.status_code == 200
        assert r_pause.json() == {"ok": True, "paused": True}

        r_ctx = client.get("/api/assistant/proactive-context?locale=zh-CN")
        assert r_ctx.status_code == 200
        body = r_ctx.json()
        assert body["schema"] == proactive_context.PROACTIVE_CONTEXT_SCHEMA
        assert body["paused"] is True
        assert body["suggestions"] == []

        r_posture = client.get("/api/assistant/os-posture")
        assert r_posture.status_code == 200
        posture = r_posture.json()
        assert posture["schema"] == os_posture.OS_POSTURE_SCHEMA
        assert 0 <= posture["readiness_score"] <= 100
    finally:
        proactive_context.set_proactive_context_paused(prev)
