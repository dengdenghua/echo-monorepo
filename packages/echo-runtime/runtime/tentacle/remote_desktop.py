"""Paired-device remote desktop lifecycle, permissions and bounded input dispatch."""

from __future__ import annotations

import asyncio
import contextlib
import importlib.util
import json
import os
import re
import sys
import uuid
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from .remote_desktop_config import VIDEO_PROFILES, has_relay, ice_servers, servers_for_mode
from .remote_desktop_input import DesktopInput


@dataclass
class RemoteSession:
    device_id: str
    request_id: str
    permission: str
    socket: Any
    id: str = field(default_factory=lambda: uuid.uuid4().hex)
    peer: Any = None
    input: Any = None
    worker: Any = None
    task: Any = None
    consumer: Any = None
    watchdog: Any = None
    queue: asyncio.Queue = field(default_factory=lambda: asyncio.Queue(maxsize=64))
    state: str = "connecting"
    deadline: float = 0
    expires: float = 0
    sequence: int = 0
    transport: str = "webrtc"
    quality: str = "auto"
    audio: bool = False
    ice_mode: str = "auto"
    connection_path: str = "unknown"


class RemoteDesktopHost:
    def __init__(self, server, state_path: Path, *, peer_factory=None, input_factory=DesktopInput):
        self.server = server
        self.state_path = state_path
        self.peer_factory = peer_factory
        self.input_factory = input_factory
        self.permissions: dict[str, str] = {}
        self._permission_generations: dict[str, str | None] = {}
        self._bound_credentials: set[int] = set()
        self._background_tasks: set[asyncio.Task[Any]] = set()
        self.sessions: dict[str, RemoteSession] = {}
        self.lock = asyncio.Lock()
        try:
            stored = json.loads(state_path.read_text("utf-8"))
            if isinstance(stored, dict):
                for k, v in stored.items():
                    if not isinstance(k, str):
                        continue
                    if isinstance(v, str) and v in {"view", "control"}:
                        self.permissions[k] = v
                    elif isinstance(v, dict) and v.get("mode") in {"view", "control"}:
                        self.permissions[k] = str(v["mode"])
                        gen = v.get("generation")
                        if isinstance(gen, str) and gen:
                            self._permission_generations[k] = gen
        except (
            OSError,
            ValueError,
            AttributeError,
            TypeError,
        ):  # intentional: damaged file never grants remote access
            pass  # A missing or damaged file never grants remote access.
        creds = self._device_credentials()
        if creds is not None:
            self.bind_device_credentials(creds)

    def _device_credentials(self) -> Any:
        return getattr(self.server, "device_credentials", None)

    def bind_device_credentials(self, creds: Any) -> None:
        if creds is None or id(creds) in self._bound_credentials:
            return
        self._bound_credentials.add(id(creds))
        add_listener = getattr(creds, "add_revocation_listener", None)
        if callable(add_listener):
            add_listener(self._on_device_revoked)

    def _persist_permissions_sync(
        self, permissions: dict[str, str], generations: dict[str, str | None]
    ) -> None:
        payload: dict[str, Any] = {}
        for device_id, mode in permissions.items():
            gen = generations.get(device_id)
            payload[device_id] = {"mode": mode, "generation": gen} if gen else mode
        self.state_path.parent.mkdir(parents=True, exist_ok=True)
        temp = self.state_path.with_suffix(".tmp")
        temp.write_text(json.dumps(payload), encoding="utf-8")
        temp.replace(self.state_path)

    def _effective_permission(self, device_id: str, ws: Any = None) -> str:
        mode = self.permissions.get(device_id, "denied")
        if mode == "denied":
            return "denied"
        creds = self._device_credentials()
        if creds is None:
            return mode
        current_gen = creds.store.pairing_generation(device_id)
        if not current_gen or self._permission_generations.get(device_id) != current_gen:
            return "denied"
        sock = ws if ws is not None else self.server._connections.get(device_id)
        if sock is not None and creds.auth_mode(device_id, sock) != "per-device":
            return "denied"
        return mode

    def _schedule_stop(
        self, device_id: str, reason: str, *, expected: RemoteSession | None = None
    ) -> None:
        try:
            asyncio.get_running_loop()
        except RuntimeError:
            return
        task = asyncio.create_task(self.stop(device_id, reason, expected=expected))
        self._background_tasks.add(task)
        task.add_done_callback(self._background_tasks.discard)

    def _on_device_revoked(self, device_id: str) -> None:
        updated = dict(self.permissions)
        updated_gens = dict(self._permission_generations)
        updated.pop(device_id, None)
        updated_gens.pop(device_id, None)
        self.permissions = updated
        self._permission_generations = updated_gens
        with contextlib.suppress(OSError):
            self._persist_permissions_sync(updated, updated_gens)
        self._schedule_stop(device_id, "credential_revoked")

    def availability(self) -> str:
        if self.peer_factory is not None:
            return "ready"
        if any(
            importlib.util.find_spec(name) is None for name in ("aiortc", "av", "mss", "pyautogui")
        ):
            return "component_missing"
        if sys.platform == "linux" and not os.environ.get("DISPLAY"):
            return "display_unavailable"
        try:
            ice_servers("status")
        except (ValueError, TypeError):
            return "network_config_invalid"
        return "ready"

    def status(self, device_id: str | None = None) -> dict:
        from .remote_desktop_audio import system_audio_available

        available = self.availability()
        try:
            relay = has_relay(ice_servers("status"))
        except (ValueError, TypeError):
            relay = False
        result = {
            "state": available,
            "platform": sys.platform,
            "inputFocusHints": sys.platform == "win32"
            or (
                sys.platform.startswith("linux") and os.environ.get("XDG_SESSION_TYPE") != "wayland"
            ),
            "relayConfigured": relay,
            "connectionStages": ["direct", "turn", "wss"] if relay else ["direct", "wss"],
            "qualityProfiles": list(VIDEO_PROFILES),
            "systemAudio": system_audio_available(),
            "active": [
                {
                    "deviceId": s.device_id,
                    "state": s.state,
                    "permission": s.permission,
                    "connectionPath": "wss" if s.transport == "relay" else s.connection_path,
                }
                for s in self.sessions.values()
            ],
        }
        if device_id is None:
            result["permissions"] = {
                k: mode
                for k in list(self.permissions)
                if (mode := self._effective_permission(k)) != "denied"
            }
        else:
            result.pop("active")
            perm = self._effective_permission(device_id)
            result["permission"] = perm
            if perm == "denied":
                result["state"] = "authorization_required"
        return result

    async def grant(self, device_id: str, mode: str):
        if mode not in {"view", "control", "denied"}:
            raise ValueError("Invalid remote permission")
        if mode != "denied" and device_id not in self.server._connections:
            raise ValueError("Device must be connected before authorization")
        generation: str | None = None
        if mode != "denied":
            creds = self._device_credentials()
            if creds is not None:
                self.bind_device_credentials(creds)
                ws = self.server._connections.get(device_id)
                if creds.auth_mode(device_id, ws) != "per-device":
                    raise ValueError("Remote desktop authorization requires per-device credentials")
                generation = creds.store.pairing_generation(device_id)
                if not generation:
                    raise ValueError("Device is not paired with per-device credentials")
        closed: RemoteSession | None = None
        async with self.lock:
            updated = dict(self.permissions)
            updated_gens = dict(self._permission_generations)
            if mode == "denied":
                updated.pop(device_id, None)
                updated_gens.pop(device_id, None)
            else:
                updated[device_id] = mode
                if generation is not None:
                    updated_gens[device_id] = generation
                else:
                    updated_gens.pop(device_id, None)
            self._persist_permissions_sync(updated, updated_gens)
            self.permissions = updated
            self._permission_generations = updated_gens
            closed = self.sessions.pop(device_id, None)
        if closed is not None:
            await self._close_session(closed, "permission_changed")
        ws = self.server._connections.get(device_id)
        if ws is not None:
            await self._send(ws, "remote_desktop/status", self.status(device_id))

    async def _send(self, ws, method: str, params: dict):
        with contextlib.suppress(Exception):
            await asyncio.wait_for(
                ws.send(json.dumps({"jsonrpc": "2.0", "method": method, "params": params})), 5
            )

    async def handle(self, device_id: str | None, message: dict, ws):
        # Never trust an identity inside params, a stale socket or an unregistered client.
        if not device_id or self.server._connections.get(device_id) is not ws:
            return
        method, params = message.get("method"), message.get("params", {})
        if not isinstance(params, dict):
            return
        if method == "remote_desktop/status":
            await self._send(ws, method, self.status(device_id))
        elif method == "webrtc/request":
            request_id = params.get("requestId", "")
            quality = params.get("quality", "auto")
            audio = params.get("audio", False)
            ice_mode = params.get("iceMode", "auto")
            if (
                type(audio) is not bool
                or not isinstance(quality, str)
                or quality not in VIDEO_PROFILES
                or ice_mode not in ("auto", "direct", "relay")
            ):
                await self._send(ws, "remote_desktop/error", {"code": "invalid_settings"})
                return
            if not isinstance(request_id, str) or not re.fullmatch(
                r"[a-zA-Z0-9-]{1,80}", request_id
            ):
                await self._send(ws, "remote_desktop/error", {"code": "client_update_required"})
                return
            state = self.status(device_id)
            if state["state"] != "ready":
                await self._send(
                    ws, "remote_desktop/error", {"code": state["state"], "requestId": request_id}
                )
                return
            if (
                ice_mode == "relay"
                and params.get("transport") != "relay"
                and not state["relayConfigured"]
            ):
                await self._send(
                    ws,
                    "remote_desktop/error",
                    {
                        "code": "turn_unavailable",
                        "requestId": request_id,
                    },
                )
                return
            while True:
                previous: RemoteSession | None = None
                async with self.lock:
                    # A revoke can complete while this request waits for another session to close.
                    perm = self._effective_permission(device_id, ws)
                    if perm == "denied":
                        await self._send(
                            ws,
                            "remote_desktop/error",
                            {
                                "code": "authorization_required",
                                "requestId": request_id,
                            },
                        )
                        return
                    if any(k != device_id for k in self.sessions):
                        await self._send(
                            ws, "remote_desktop/error", {"code": "busy", "requestId": request_id}
                        )
                        return
                    previous = self.sessions.pop(device_id, None)
                    if previous is None:
                        session = RemoteSession(device_id, request_id, perm, ws)
                        session.quality = quality
                        session.audio = audio
                        session.ice_mode = ice_mode
                        session.transport = (
                            "relay" if params.get("transport") == "relay" else "webrtc"
                        )
                        self.sessions[device_id] = session
                        session.task = asyncio.create_task(self._start(session))
                        break
                await self._close_session(previous, "replaced")
        elif method in {
            "webrtc/answer",
            "webrtc/candidate",
            "remote_desktop/stop",
            "remote_desktop/input",
        }:
            session = self.sessions.get(device_id)
            if not session or session.request_id != params.get("requestId"):
                return
            if method != "remote_desktop/stop" and session.id != params.get("sessionId"):
                return
            if method == "remote_desktop/stop":
                await self.stop(device_id, "stopped")
            elif method == "remote_desktop/input":
                if session.transport == "relay":
                    self._input(session, params.get("data"))
            elif session.peer is not None:
                try:
                    if method == "webrtc/answer":
                        sdp = params.get("sdp")
                        if not isinstance(sdp, str) or len(sdp) > 128000:
                            raise ValueError("Invalid answer")
                        await session.peer.answer(sdp)
                    else:
                        candidate = params.get("candidate")
                        if not isinstance(candidate, dict) or len(str(candidate)) > 4096:
                            raise ValueError("Invalid candidate")
                        await session.peer.candidate(candidate)
                except Exception:
                    await self.stop(device_id, "negotiation_failed")
        else:
            await ws.send(
                json.dumps(
                    {
                        "jsonrpc": "2.0",
                        "id": message.get("id"),
                        "error": {"code": -32601, "message": "Method not found"},
                    }
                )
            )

    async def _start(self, session: RemoteSession):
        try:
            servers = servers_for_mode(ice_servers(session.device_id), session.ice_mode)
            factory = self.peer_factory
            if session.transport == "relay" and factory is None:
                from .remote_desktop_media import RelayedDesktopPeer

                async def emit(method, params):
                    if self.sessions.get(session.device_id) is session:
                        await self._send(
                            session.socket,
                            method,
                            {**params, "requestId": session.request_id, "sessionId": session.id},
                        )

                session.peer = RelayedDesktopPeer(emit)
            elif factory is None:
                from .remote_desktop_media import DesktopPeer

                factory = DesktopPeer
            if session.peer is None:
                session.peer = factory(
                    servers,
                    lambda data: self._input(session, data),
                    lambda state: self._state(session, state),
                )
            if hasattr(session.peer, "configure_video"):
                session.peer.configure_video(session.quality)
            if hasattr(session.peer, "configure_audio"):

                async def audio_status(state):
                    if self.sessions.get(session.device_id) is session:
                        await self._send(
                            session.socket,
                            "remote_desktop/audioStatus",
                            {
                                "requestId": session.request_id,
                                "sessionId": session.id,
                                "state": state,
                            },
                        )

                session.peer.configure_audio(session.audio, audio_status)
            geometry = await asyncio.wait_for(session.peer.prepare(), 10)
            if session.permission == "control":
                session.worker = ThreadPoolExecutor(
                    max_workers=1, thread_name_prefix="remote-input"
                )
                session.input = await asyncio.get_running_loop().run_in_executor(
                    session.worker, self.input_factory, geometry
                )
            session.consumer = asyncio.create_task(self._consume(session))
            now = asyncio.get_running_loop().time()
            session.deadline, session.expires = now + 45, now + 1800
            session.watchdog = asyncio.create_task(self._watch(session))
            offer = await asyncio.wait_for(session.peer.offer(), 30)
            method = "remote_desktop/relay" if session.transport == "relay" else "webrtc/offer"
            await self._send(
                session.socket,
                method,
                {
                    **offer,
                    "requestId": session.request_id,
                    "sessionId": session.id,
                    "iceServers": servers,
                    "iceMode": session.ice_mode,
                    "permission": session.permission,
                },
            )
            if session.transport == "relay":
                self._state(session, "connected")
        except asyncio.CancelledError:
            raise
        except Exception:
            # Native exception text may include SDP, credentials or local paths.
            await self._send(
                session.socket,
                "remote_desktop/error",
                {"requestId": session.request_id, "code": "capture_or_permission_failed"},
            )
            self._schedule_stop(session.device_id, "start_failed", expected=session)

    def _state(self, session: RemoteSession, state: str):
        if self.sessions.get(session.device_id) is not session:
            return
        session.state = state
        if state in {"failed", "closed"}:
            self._schedule_stop(session.device_id, "connection_lost", expected=session)

    def _input(self, session: RemoteSession, raw: Any):
        if (
            self.sessions.get(session.device_id) is not session
            or not isinstance(raw, str)
            or len(raw) > 20000
        ):
            return
        try:
            event = json.loads(raw)
            if not isinstance(event, dict) or event.get("sessionId") != session.id:
                return
            if event.get("action") == "ping":
                session.deadline = asyncio.get_running_loop().time() + 30
                session.peer.send(json.dumps({"type": "pong"}))
                return
            if event.get("action") == "connection_path":
                # Presentation telemetry from this authenticated peer, never an authority signal.
                path = event.get("path")
                if path in ("direct", "turn", "unknown") and session.transport == "webrtc":
                    session.connection_path = path
                return
            sequence = event.get("seq")
            if type(sequence) is not int or sequence <= session.sequence:
                return
            session.sequence = sequence
            if (
                session.permission != "control"
                or self._effective_permission(session.device_id, session.socket) != "control"
            ):
                session.peer.send(
                    json.dumps(
                        {"type": "inputAck", "seq": sequence, "ok": False, "code": "view_only"}
                    )
                )
                return
            session.queue.put_nowait(event)
        except asyncio.QueueFull:
            # End rather than dropping a mouse-up or replaying a delayed click.
            self._schedule_stop(session.device_id, "input_overflow", expected=session)
        except (ValueError, TypeError):
            return

    async def _consume(self, session: RemoteSession):
        while True:
            event = await session.queue.get()
            if self._effective_permission(session.device_id, session.socket) != "control":
                continue
            ok = True
            focus = None
            try:
                await asyncio.get_running_loop().run_in_executor(
                    session.worker, session.input.apply, event
                )
            except Exception:
                ok = False
            if ok and event.get("action") == "tap" and hasattr(session.input, "focus_hint"):
                try:
                    focus = await asyncio.get_running_loop().run_in_executor(
                        session.worker, session.input.focus_hint
                    )
                except Exception:
                    # A failed optional hint must never imply that the click failed.
                    focus = {"available": False, "editable": False, "secure": False}
            if isinstance(focus, dict):
                focus = {key: focus.get(key) is True for key in ("available", "editable", "secure")}
            session.peer.send(
                json.dumps(
                    {
                        "type": "inputAck",
                        "seq": event["seq"],
                        "ok": ok,
                        "code": "ok" if ok else "input_failed",
                        **({"inputFocus": focus} if isinstance(focus, dict) else {}),
                    }
                )
            )

    async def _watch(self, session: RemoteSession):
        while True:
            await asyncio.sleep(2)
            now = asyncio.get_running_loop().time()
            if now > min(session.deadline, session.expires):
                self._schedule_stop(session.device_id, "session_expired", expected=session)
                return

    async def _close_session(self, session: RemoteSession | None, reason: str):
        if session is None:
            return
        for task in (session.task, session.consumer, session.watchdog):
            if task is not None and task is not asyncio.current_task():
                task.cancel()
                with contextlib.suppress(asyncio.CancelledError, Exception):
                    await task
        if session.worker:
            if session.input:
                with contextlib.suppress(Exception):
                    await asyncio.get_running_loop().run_in_executor(
                        session.worker, session.input.release
                    )
            session.worker.shutdown(wait=False, cancel_futures=True)
        if session.peer:
            with contextlib.suppress(Exception):
                await session.peer.close()
        await self._send(
            session.socket,
            "remote_desktop/stopped",
            {"requestId": session.request_id, "sessionId": session.id, "reason": reason},
        )

    async def _close(self, device_id: str, reason: str):
        await self._close_session(self.sessions.pop(device_id, None), reason)

    async def stop(self, device_id: str, reason="stopped", *, expected=None):
        session: RemoteSession | None = None
        async with self.lock:
            if expected is None or self.sessions.get(device_id) is expected:
                session = self.sessions.pop(device_id, None)
        await self._close_session(session, reason)

    async def shutdown(self):
        async with self.lock:
            closing = [self.sessions.pop(device_id) for device_id in list(self.sessions)]
        for session in closing:
            await self._close_session(session, "host_stopped")
        pending = list(self._background_tasks)
        for task in pending:
            if not task.done():
                task.cancel()
        if pending:
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await asyncio.gather(*pending, return_exceptions=True)
