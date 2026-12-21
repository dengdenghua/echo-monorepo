"""Bidirectional Gemini Live (BidiGenerateContent) WebSocket relay for Echo."""

from __future__ import annotations

import asyncio
import base64
import contextlib
import json
import re
from typing import Any
from urllib.parse import urlparse

DEFAULT_GEMINI_LIVE_MODEL = "gemini-2.5-flash-native-audio-latest"
GEMINI_LIVE_WS_PATH = "/api/assistant/voice/gemini-live"
_SAFE_MODEL_RE = re.compile(r"^[A-Za-z0-9._:/-]{1,128}$")
_API_VERSION_RE = re.compile(r"^v[0-9]+[a-z0-9]*$")
_MAX_INSTRUCTIONS_CHARS = 2000
_MAX_TEXT_TURN_CHARS = 4000
_SETUP_TIMEOUT_SECONDS = 10.0
_INIT_WAIT_SECONDS = 3.0

_GEMINI_VOICE_MAP: dict[str, str] = {
    "nova": "Aoede",
    "alloy": "Puck",
    "shimmer": "Leda",
    "echo": "Charon",
    "fable": "Fenrir",
    "onyx": "Orus",
}


def gemini_voice_name(voice: str | None) -> str:
    """Map an Echo/OpenAI voice id to a Gemini prebuilt voice name."""
    safe = (voice or "nova").strip().lower()
    return _GEMINI_VOICE_MAP.get(safe, "Aoede")


def build_gemini_live_ws_url(base_url: str, api_key: str) -> str:
    """Convert an HTTP Gemini API base URL into its BidiGenerateContent WS URL."""
    parsed = urlparse((base_url or "https://generativelanguage.googleapis.com/v1beta").strip())
    scheme = "ws" if parsed.scheme == "http" else "wss"
    netloc = parsed.netloc or "generativelanguage.googleapis.com"
    path_parts = [seg for seg in parsed.path.split("/") if seg]
    version = next((seg for seg in path_parts if _API_VERSION_RE.match(seg)), "v1beta")
    return (
        f"{scheme}://{netloc}/ws/"
        f"google.ai.generativelanguage.{version}.GenerativeService.BidiGenerateContent"
        f"?key={api_key}"
    )


def _sanitize_tool_schema(schema: Any) -> Any:
    """Strip JSON Schema keywords rejected by Gemini functionDeclarations."""
    if isinstance(schema, dict):
        return {
            k: _sanitize_tool_schema(v)
            for k, v in schema.items()
            if k not in {"additionalProperties", "$schema"}
        }
    if isinstance(schema, list):
        return [_sanitize_tool_schema(item) for item in schema]
    return schema


def build_gemini_live_setup(
    model: str,
    *,
    voice: str = "nova",
    instructions: str | None = None,
    tools: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Build the initial ``setup`` packet expected by Gemini BidiGenerateContent."""
    clean_model = (model or DEFAULT_GEMINI_LIVE_MODEL).strip()
    if not clean_model.startswith("models/"):
        clean_model = f"models/{clean_model}"
    setup: dict[str, Any] = {
        "model": clean_model,
        "generationConfig": {
            "responseModalities": ["AUDIO"],
            "speechConfig": {
                "voiceConfig": {
                    "prebuiltVoiceConfig": {
                        "voiceName": gemini_voice_name(voice),
                    }
                }
            },
        },
        "inputAudioTranscription": {},
        "outputAudioTranscription": {},
    }
    clean_instructions = (instructions or "").strip()
    if clean_instructions:
        setup["systemInstruction"] = {
            "parts": [{"text": clean_instructions[:_MAX_INSTRUCTIONS_CHARS]}]
        }
    if tools:
        decls: list[dict[str, Any]] = []
        for tool in tools:
            if not isinstance(tool, dict):
                continue
            name = str(tool.get("name") or "").strip()
            if not name:
                continue
            decl: dict[str, Any] = {
                "name": name,
                "description": str(tool.get("description") or "").strip(),
            }
            params = tool.get("parameters")
            if isinstance(params, dict):
                decl["parameters"] = _sanitize_tool_schema(params)
            decls.append(decl)
        if decls:
            setup["tools"] = [{"functionDeclarations": decls}]
    return {"setup": setup}


def parse_gemini_live_server_event(msg: dict[str, Any]) -> list[tuple[str, Any]]:
    """Translate a Gemini BidiGenerateContent server message into Echo WS frames."""
    events: list[tuple[str, Any]] = []
    if not isinstance(msg, dict):
        return events

    server_content = msg.get("serverContent")
    if isinstance(server_content, dict):
        model_turn = server_content.get("modelTurn")
        if isinstance(model_turn, dict):
            parts = model_turn.get("parts")
            if isinstance(parts, list):
                for part in parts:
                    if not isinstance(part, dict):
                        continue
                    inline = part.get("inlineData")
                    if not isinstance(inline, dict):
                        continue
                    mime = str(inline.get("mimeType") or "").strip().lower()
                    if mime and not mime.startswith("audio/"):
                        continue
                    raw_b64 = inline.get("data")
                    if isinstance(raw_b64, str) and raw_b64:
                        with contextlib.suppress(ValueError):
                            events.append(("audio_pcm", base64.b64decode(raw_b64)))

        input_tx = server_content.get("inputTranscription")
        if isinstance(input_tx, dict):
            text = str(input_tx.get("text") or "").strip()
            if text:
                events.append(("json", {"type": "user_transcript", "text": text}))

        output_tx = server_content.get("outputTranscription")
        if isinstance(output_tx, dict):
            text = str(output_tx.get("text") or "")
            if text:
                events.append(
                    (
                        "json",
                        {
                            "type": "assistant_transcript",
                            "delta": text,
                            "is_final": False,
                        },
                    )
                )

        if server_content.get("interrupted"):
            events.append(("json", {"type": "interrupted"}))
        if server_content.get("turnComplete"):
            events.append(("json", {"type": "turn_complete"}))

    tool_call = msg.get("toolCall")
    if isinstance(tool_call, dict):
        calls = tool_call.get("functionCalls")
        if isinstance(calls, list):
            for fc in calls:
                if not isinstance(fc, dict):
                    continue
                name = str(fc.get("name") or "").strip()
                if not name:
                    continue
                events.append(
                    (
                        "json",
                        {
                            "type": "tool_call",
                            "call_id": str(fc.get("id") or ""),
                            "name": name,
                            "arguments": json.dumps(fc.get("args") or {}, ensure_ascii=False),
                        },
                    )
                )
    return events


def encode_client_message_for_gemini(kind: str, payload: Any) -> dict[str, Any] | None:
    """Translate an Echo browser WS frame into a Gemini BidiGenerateContent packet."""
    if kind == "audio_pcm":
        if isinstance(payload, (bytes, bytearray)) and len(payload) > 0:
            return {
                "realtimeInput": {
                    "audio": {
                        "mimeType": "audio/pcm;rate=16000",
                        "data": base64.b64encode(bytes(payload)).decode("ascii"),
                    }
                }
            }
        return None

    if kind != "json" or not isinstance(payload, dict):
        return None

    msg_type = str(payload.get("type") or "").strip()
    if msg_type == "image":
        raw_b64 = str(payload.get("data_base64") or "").strip()
        mime_type = str(payload.get("mime_type") or "").strip().lower() or "image/jpeg"
        if not raw_b64:
            image_url = str(payload.get("image_url") or "").strip()
            if image_url.startswith("data:") and ";base64," in image_url:
                header, raw_b64 = image_url.split(";base64,", 1)
                parsed_mime = header[5:].split(";", 1)[0].strip().lower()
                if parsed_mime:
                    mime_type = parsed_mime
        if not raw_b64:
            return None
        return {
            "realtimeInput": {
                "video": {
                    "mimeType": mime_type,
                    "data": raw_b64,
                }
            }
        }

    if msg_type == "tool_response":
        name = str(payload.get("name") or "").strip()
        if not name:
            return None
        return {
            "toolResponse": {
                "functionResponses": [
                    {
                        "id": str(payload.get("call_id") or ""),
                        "name": name,
                        "response": {"result": payload.get("output")},
                    }
                ]
            }
        }

    if msg_type == "text":
        text = str(payload.get("text") or "").strip()
        if not text:
            return None
        return {
            "clientContent": {
                "turns": [
                    {
                        "role": "user",
                        "parts": [{"text": text[:_MAX_TEXT_TURN_CHARS]}],
                    }
                ],
                "turnComplete": True,
            }
        }

    if msg_type == "barge_in":
        return None

    return None


def _decode_incoming_ws_message(message: dict[str, Any]) -> tuple[str, Any] | None:
    if message.get("type") == "websocket.disconnect":
        return ("disconnect", None)
    raw_bytes = message.get("bytes")
    if isinstance(raw_bytes, (bytes, bytearray)):
        return ("audio_pcm", bytes(raw_bytes))
    raw_text = message.get("text")
    if isinstance(raw_text, str):
        with contextlib.suppress(ValueError, TypeError):
            parsed = json.loads(raw_text)
            if isinstance(parsed, dict):
                return ("json", parsed)
    return None


async def relay_gemini_live_websocket(
    websocket: Any,
    *,
    base_url: str,
    api_key: str,
    live_model: str,
    default_voice: str = "nova",
    upstream_connect: Any = None,
) -> None:
    """Relay an already-accepted client WebSocket to Gemini BidiGenerateContent."""
    selected_model = (live_model or DEFAULT_GEMINI_LIVE_MODEL).strip()
    safe_voice = (default_voice or "nova").strip().lower()
    instructions: str | None = None
    tools: list[dict[str, Any]] | None = None
    buffered_first: tuple[str, Any] | None = None

    with contextlib.suppress(asyncio.TimeoutError):
        raw_first = await asyncio.wait_for(websocket.receive(), timeout=_INIT_WAIT_SECONDS)
        decoded = _decode_incoming_ws_message(raw_first)
        if decoded is None:
            pass
        elif decoded[0] == "disconnect":
            return
        elif decoded[0] == "json" and decoded[1].get("type") == "init":
            init_payload = decoded[1]
            req_voice = str(init_payload.get("voice") or "").strip().lower()
            if req_voice:
                safe_voice = req_voice
            raw_inst = init_payload.get("instructions")
            if isinstance(raw_inst, str) and raw_inst.strip():
                instructions = raw_inst.strip()
            raw_tools = init_payload.get("tools")
            if isinstance(raw_tools, list):
                tools = [t for t in raw_tools if isinstance(t, dict)]
            req_model = str(init_payload.get("model") or "").strip()
            if req_model and _SAFE_MODEL_RE.match(req_model):
                selected_model = req_model
        else:
            buffered_first = decoded

    ws_url = build_gemini_live_ws_url(base_url, api_key)
    connect_cm: Any = None
    try:
        if upstream_connect is not None:
            connect_cm = upstream_connect(ws_url)
        else:
            import websockets

            connect_cm = websockets.connect(
                ws_url,
                open_timeout=12,
                close_timeout=3,
                max_size=8 * 1024 * 1024,
            )

        async with connect_cm as upstream:
            setup_packet = build_gemini_live_setup(
                selected_model,
                voice=safe_voice,
                instructions=instructions,
                tools=tools,
            )
            await upstream.send(json.dumps(setup_packet, ensure_ascii=False))

            # Wait for setupComplete from Gemini before signaling ready to the browser.
            setup_deadline = asyncio.get_running_loop().time() + _SETUP_TIMEOUT_SECONDS
            while True:
                remaining = setup_deadline - asyncio.get_running_loop().time()
                if remaining <= 0:
                    raise TimeoutError("gemini_live_setup_timeout")
                raw_setup = await asyncio.wait_for(upstream.recv(), timeout=remaining)
                parsed_setup = json.loads(raw_setup)
                if isinstance(parsed_setup, dict) and "setupComplete" in parsed_setup:
                    break

            await websocket.send_json(
                {
                    "type": "ready",
                    "model": selected_model,
                    "voice": safe_voice,
                    "input_sample_rate": 16000,
                    "output_sample_rate": 24000,
                }
            )

            if buffered_first is not None:
                encoded = encode_client_message_for_gemini(buffered_first[0], buffered_first[1])
                if encoded is not None:
                    await upstream.send(json.dumps(encoded, ensure_ascii=False))

            async def browser_to_gemini() -> None:
                while True:
                    raw = await websocket.receive()
                    decoded_msg = _decode_incoming_ws_message(raw)
                    if decoded_msg is None:
                        continue
                    kind, payload = decoded_msg
                    if kind == "disconnect":
                        return
                    if kind == "json" and payload.get("type") == "close":
                        return
                    encoded_msg = encode_client_message_for_gemini(kind, payload)
                    if encoded_msg is not None:
                        await upstream.send(json.dumps(encoded_msg, ensure_ascii=False))

            async def gemini_to_browser() -> None:
                async for raw_upstream in upstream:
                    if isinstance(raw_upstream, (bytes, bytearray)):
                        raw_text = raw_upstream.decode("utf-8", errors="ignore")
                    else:
                        raw_text = str(raw_upstream)
                    with contextlib.suppress(ValueError, TypeError):
                        msg = json.loads(raw_text)
                        for evt_kind, evt_payload in parse_gemini_live_server_event(msg):
                            if evt_kind == "audio_pcm":
                                await websocket.send_bytes(evt_payload)
                            else:
                                await websocket.send_json(evt_payload)

            tasks = [
                asyncio.create_task(browser_to_gemini()),
                asyncio.create_task(gemini_to_browser()),
            ]
            try:
                _done, pending = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
            finally:
                for task in tasks:
                    if not task.done():
                        task.cancel()
                        with contextlib.suppress(asyncio.CancelledError):
                            await task
    except Exception:
        # Never leak api_key or upstream signed URLs back to the browser.
        with contextlib.suppress(Exception):
            await websocket.send_json({"type": "error", "reason": "gemini_live_upstream_error"})
        with contextlib.suppress(Exception):
            await websocket.close(code=1011, reason="gemini live upstream error")


__all__ = [
    "DEFAULT_GEMINI_LIVE_MODEL",
    "GEMINI_LIVE_WS_PATH",
    "build_gemini_live_setup",
    "build_gemini_live_ws_url",
    "encode_client_message_for_gemini",
    "gemini_voice_name",
    "parse_gemini_live_server_event",
    "relay_gemini_live_websocket",
]
