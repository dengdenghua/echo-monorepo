"""FastAPI routes for Echo Pulse research/topics and Neural Voice companion."""

from __future__ import annotations

import contextlib
from collections.abc import Callable
from typing import Annotated, Any

from fastapi import APIRouter, File, Form, HTTPException, Request, Response, UploadFile, WebSocket
from pydantic import BaseModel, Field

from runtime.platform.assistant_pulse import (
    PulseTopicStore,
    run_pulse_web_research,
    sync_pulse_schedule_to_cron,
)
from runtime.platform.assistant_voice import (
    MAX_AUDIO_BYTES,
    create_realtime_voice_session,
    get_voice_status,
    resolve_gemini_live_model,
    resolve_gemini_voice_config,
    synthesize_speech,
    transcribe_audio,
)
from runtime.platform.gemini_live_bridge import relay_gemini_live_websocket
from runtime.platform.os_posture import build_os_posture
from runtime.platform.proactive_context import (
    build_proactive_context,
    set_proactive_context_paused,
)
from runtime.safety.auth.scope import TenantScope
from runtime.safety.auth.websocket_auth import authenticate_websocket


class PulseTopicBody(BaseModel):
    label: str = Field(min_length=1, max_length=80)
    query: str | None = Field(default=None, max_length=200)
    enabled: bool = True


class PulseScheduleBody(BaseModel):
    enabled: bool
    schedule: str | None = Field(default=None, max_length=64)


class PulseResearchBody(BaseModel):
    topics: list[str] | None = None


class VoiceSpeakBody(BaseModel):
    text: str = Field(min_length=1, max_length=1000)
    voice: str = Field(default="nova", max_length=32)
    speed: float = Field(default=1.0, ge=0.5, le=2.0)


class VoiceRealtimeSessionBody(BaseModel):
    voice: str = Field(default="nova", max_length=32)
    model: str | None = Field(default=None, max_length=96)
    instructions: str | None = Field(default=None, max_length=2000)


class ProactivePauseBody(BaseModel):
    paused: bool


def _register_os_intelligence_routes(
    router: APIRouter,
    _scope: Callable[[Request, Response], TenantScope | None],
) -> None:
    """Mount local-only proactive context and Next-Gen OS posture routes."""

    @router.get("/proactive-context")
    def assistant_proactive_context(
        request: Request,
        response: Response,
        locale: str = "zh-CN",
    ) -> dict[str, Any]:
        _scope(request, response)
        return build_proactive_context(locale=locale)

    @router.post("/proactive-context/pause")
    def assistant_proactive_context_pause(
        body: ProactivePauseBody,
        request: Request,
        response: Response,
    ) -> dict[str, Any]:
        _scope(request, response)
        return {"ok": True, "paused": set_proactive_context_paused(body.paused)}

    @router.get("/os-posture")
    def assistant_os_posture(request: Request, response: Response) -> dict[str, Any]:
        _scope(request, response)
        return build_os_posture()


def register_companion_routes(
    router: APIRouter,
    _scope: Callable[[Request, Response], TenantScope | None],
) -> None:
    """Mount Echo Pulse topics/research and Neural Voice routes on ``/api/assistant``."""

    @router.get("/pulse/topics")
    def list_pulse_topics(request: Request, response: Response) -> dict[str, Any]:
        scope = _scope(request, response)
        return PulseTopicStore(scope=scope).get_state()

    @router.post("/pulse/topics")
    def create_pulse_topic(
        body: PulseTopicBody, request: Request, response: Response
    ) -> dict[str, Any]:
        scope = _scope(request, response)
        store = PulseTopicStore(scope=scope)
        try:
            topic = store.add_topic(label=body.label, query=body.query, enabled=body.enabled)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from None
        state = store.get_state()
        if state.get("nightly_research_enabled"):
            with contextlib.suppress(Exception):
                sync_pulse_schedule_to_cron(state, scope=scope)
        return {"topic": topic, "state": state}

    @router.delete("/pulse/topics/{topic_id}")
    def remove_pulse_topic(topic_id: str, request: Request, response: Response) -> dict[str, Any]:
        scope = _scope(request, response)
        store = PulseTopicStore(scope=scope)
        if not store.delete_topic(topic_id):
            raise HTTPException(404, f"pulse topic not found: {topic_id}")
        state = store.get_state()
        if state.get("nightly_research_enabled"):
            with contextlib.suppress(Exception):
                sync_pulse_schedule_to_cron(state, scope=scope)
        return {"ok": True, "id": topic_id, "state": state}

    @router.post("/pulse/schedule")
    def configure_pulse_schedule(
        body: PulseScheduleBody, request: Request, response: Response
    ) -> dict[str, Any]:
        scope = _scope(request, response)
        store = PulseTopicStore(scope=scope)
        next_state = store.set_nightly_schedule(enabled=body.enabled, schedule=body.schedule)
        cron_result: dict[str, Any] = {}
        with contextlib.suppress(Exception):
            cron_result = sync_pulse_schedule_to_cron(next_state, scope=scope)
        return {"state": next_state, "cron": cron_result}

    @router.post("/pulse/research")
    def trigger_pulse_research(
        request: Request,
        response: Response,
        body: PulseResearchBody | None = None,
    ) -> dict[str, Any]:
        scope = _scope(request, response)
        return run_pulse_web_research(scope=scope, topics=body.topics if body else None)

    @router.get("/voice/status")
    def assistant_voice_status(request: Request, response: Response) -> dict[str, Any]:
        _scope(request, response)
        return get_voice_status()

    @router.post("/voice/speak")
    def assistant_voice_speak(
        body: VoiceSpeakBody, request: Request, response: Response
    ) -> Response:
        _scope(request, response)
        try:
            audio_bytes = synthesize_speech(body.text, voice=body.voice, speed=body.speed)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from None
        except RuntimeError as exc:
            if "unavailable" in str(exc):
                raise HTTPException(503, "neural TTS is not configured") from None
            raise HTTPException(502, "neural TTS request failed") from None
        except Exception:  # Transport exceptions can include private provider URLs.
            raise HTTPException(502, "neural TTS request failed") from None
        media_type = "audio/wav" if audio_bytes[:4] == b"RIFF" else "audio/mpeg"
        return Response(content=audio_bytes, media_type=media_type)

    @router.post("/voice/transcribe")
    def assistant_voice_transcribe(
        request: Request,
        response: Response,
        file: Annotated[UploadFile, File()],
        language: Annotated[str, Form()] = "zh",
    ) -> dict[str, Any]:
        _scope(request, response)
        # FastAPI dispatches this sync route to a worker. Both the spooled
        # upload and the blocking provider call stay off the event loop.
        raw = file.file.read(MAX_AUDIO_BYTES + 1)
        if len(raw) > MAX_AUDIO_BYTES:
            raise HTTPException(413, "audio payload exceeds 12MB limit")
        try:
            return transcribe_audio(
                raw,
                filename=file.filename or "speech.webm",
                content_type=file.content_type or "audio/webm",
                language=language,
            )
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from None
        except RuntimeError as exc:
            if "unavailable" in str(exc):
                raise HTTPException(503, "neural STT is not configured") from None
            raise HTTPException(502, "neural STT request failed") from None
        except Exception:  # Transport exceptions can include private provider URLs.
            raise HTTPException(502, "neural STT request failed") from None

    @router.post("/voice/realtime-session")
    def assistant_voice_realtime_session(
        request: Request,
        response: Response,
        body: VoiceRealtimeSessionBody | None = None,
    ) -> dict[str, Any]:
        _scope(request, response)
        try:
            return create_realtime_voice_session(
                voice=body.voice if body else "nova",
                model=body.model if body else None,
                instructions=body.instructions if body else None,
            )
        except Exception:
            # Degrade cleanly instead of hard-failing so clients fall back to Whisper+TTS.
            return {
                "available": False,
                "transport": "fallback",
                "fallback": "neural_tts_whisper",
                "reason": "realtime_session_upstream_error",
            }

    @router.websocket("/voice/gemini-live")
    async def assistant_voice_gemini_live(websocket: WebSocket) -> None:
        auth = await authenticate_websocket(websocket)
        if auth is None:
            return
        g_base, g_key, _, _, _ = resolve_gemini_voice_config()
        if not g_key:
            await websocket.close(code=1011, reason="gemini live unavailable")
            return
        await websocket.accept(subprotocol=auth.subprotocol)
        await relay_gemini_live_websocket(
            websocket,
            base_url=g_base,
            api_key=g_key,
            live_model=resolve_gemini_live_model(),
        )

    _register_os_intelligence_routes(router, _scope)


__all__ = ["register_companion_routes"]
