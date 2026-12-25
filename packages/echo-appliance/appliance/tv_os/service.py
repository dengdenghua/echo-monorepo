"""TV OS persistent state service for family profiles, parental PIN, smart-home scenes, HA integration, SSE bus, LAN remote, voice bridge, and frame snapshots."""

from __future__ import annotations

import asyncio
import importlib.util
import os
import secrets
import shutil
import threading
import time
from contextlib import suppress
from copy import deepcopy
from pathlib import Path
from typing import Annotated, Any, Self

import httpx
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from .android_tv_client import AndroidTVClientBridge
from .device_control_verify import verify_cec_action_with_readback
from .handoff_tracker import TVHandoffTracker
from .home_assistant import (
    _DEFAULT_AUTOMATIONS,
    build_default_tv_os_state,
    discover_home_assistant_hubs,
    execute_scene_webhooks_and_ha,
    fetch_home_assistant_entities,
    load_tv_os_state,
)
from .media_voice import (
    extract_frame_snapshot_with_ffmpeg,
    resolve_snapshot_path,
    save_frame_snapshot_file,
    synthesize_tts_audio_bytes,
    transcribe_audio_bytes_with_whisper,
)
from .security import (
    _PAIRED_DEVICE_TV_ACTIONS,
    _PIN_RE,
    _REMOTE_ACTION_ALLOWLIST,
    _atomic_write_json,
    _detect_lan_ipv4,
    _hash_pin,
    _sanitize_ha_actions,
    _sanitize_remote_action_payload,
    _sanitize_scene,
    validate_smart_home_webhook_url,
)

_MAX_COMMANDS = 50
_COMMAND_TTL_SECONDS = 60.0
WORKSPACE_HANDOFF = "workspace.handoff"
_REMOTE_SESSION_TTL_SECONDS = 1800.0
_MAX_REMOTE_SESSIONS_PER_ACTOR = 4
_MAX_SSE_SUBSCRIBERS = 16


class WorkspaceHandoff(BaseModel):
    """Only the dedicated authenticated handoff route accepts workspace context."""

    model_config = ConfigDict(extra="forbid", strict=True)

    handoff_id: str = Field(alias="handoffId", min_length=1, max_length=128)
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=160)]
    thread_id: str | None = Field(alias="threadId", min_length=1, max_length=256)
    prompt: str = Field(default="", max_length=2000)

    @model_validator(mode="after")
    def validate_destination(self) -> Self:
        if not self.handoff_id.strip():
            raise ValueError("handoffId must not be blank")
        if self.thread_id is not None and not self.thread_id.strip():
            raise ValueError("threadId must be nonblank or null")
        if self.thread_id is None and not self.prompt.strip():
            raise ValueError("a threadId or a prompt is required")
        return self


class TVOSService:
    """Manages TV OS profiles, parental PIN, smart scenes, HA integration, SSE command bus, LAN remote, voice bridge, and frame snapshots."""

    def __init__(self, data_dir: str | Path) -> None:
        self.data_dir = Path(data_dir)
        self.state_path = self.data_dir / "tv_os_state.json"
        self.snapshots_dir = self.data_dir / "tv_snapshots"
        self.snapshots_dir.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._commands: list[dict[str, Any]] = []
        self._command_seq = 0
        self._remote_sessions: dict[str, dict[str, Any]] = {}
        self._sse_subscribers: list[
            tuple[str, asyncio.AbstractEventLoop, asyncio.Queue[dict[str, Any]]]
        ] = []
        self._whisper_model: Any = None
        self._last_scene_results: dict[str, dict[str, Any]] = {}
        self._handoff_tracker = TVHandoffTracker(self.data_dir / "tv_handoff_tasks.json")
        self._android_tv_clients = AndroidTVClientBridge(self.data_dir / "android_tv_clients.json")
        self._state = self._load_or_init_state()

    def _default_state(self) -> dict[str, Any]:
        return build_default_tv_os_state()

    def _load_or_init_state(self) -> dict[str, Any]:
        return load_tv_os_state(self.state_path)

    def _save_state(self) -> None:
        with self._lock:
            _atomic_write_json(self.state_path, self._state)

    def _publish_event(self, actor: str | None, event_type: str, data: dict[str, Any]) -> None:
        payload = {"event": event_type, "data": deepcopy(data)}
        with self._lock:
            subscribers = list(self._sse_subscribers)
        for sub_actor, loop, queue in subscribers:
            if actor is not None and sub_actor != actor:
                continue
            if loop.is_closed():
                continue

            def _push(
                q: asyncio.Queue[dict[str, Any]] = queue, item: dict[str, Any] = payload
            ) -> None:
                if q.full():
                    with suppress(asyncio.QueueEmpty):
                        q.get_nowait()
                with suppress(asyncio.QueueFull):
                    q.put_nowait(item)

            with suppress(RuntimeError):
                loop.call_soon_threadsafe(_push)

    def subscribe_events(
        self, *, actor: str, loop: asyncio.AbstractEventLoop
    ) -> asyncio.Queue[dict[str, Any]]:
        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=64)
        with self._lock:
            if len(self._sse_subscribers) >= _MAX_SSE_SUBSCRIBERS:
                self._sse_subscribers.pop(0)
            self._sse_subscribers.append((actor, loop, queue))
        return queue

    def unsubscribe_events(self, queue: asyncio.Queue[dict[str, Any]]) -> None:
        with self._lock:
            self._sse_subscribers = [
                entry for entry in self._sse_subscribers if entry[2] is not queue
            ]

    def probe_voice_runtime(self) -> dict[str, Any]:
        whisper_ready = importlib.util.find_spec("faster_whisper") is not None
        edge_tts_ready = importlib.util.find_spec("edge_tts") is not None
        piper_path = shutil.which("piper")
        return {
            "asr_backend": "faster-whisper" if whisper_ready else "browser-webspeech",
            "tts_backend": "edge-tts"
            if edge_tts_ready
            else ("piper" if piper_path else "browser-webspeech"),
            "backend_asr_available": whisper_ready,
            "backend_tts_available": bool(edge_tts_ready or piper_path),
            "edge_tts_available": edge_tts_ready,
            "piper_path": piper_path,
        }

    def probe_runtime(self) -> dict[str, Any]:
        mpv_override = (os.environ.get("ECHO_MPV_PATH") or "").strip()
        mpv_path: str | None = None
        if mpv_override and Path(mpv_override).is_file():
            mpv_path = mpv_override
        else:
            mpv_path = shutil.which("mpv")
        ffmpeg_path = shutil.which("ffmpeg")
        cec_path = shutil.which("cec-client")
        return {
            "mpv_path": mpv_path,
            "ffmpeg_path": ffmpeg_path,
            "cec_client_path": cec_path,
            "mpv_available": bool(mpv_path),
            "ffmpeg_available": bool(ffmpeg_path),
            "cec_available": bool(cec_path),
            "voice": self.probe_voice_runtime(),
        }

    def get_state(self) -> dict[str, Any]:
        with self._lock:
            sh = self._state.get("smart_home") or {}
            return {
                "schema": "echo.tv_os.v1",
                "active_profile": self._state["active_profile"],
                "active_scene": self._state["active_scene"],
                "has_parent_pin": bool(self._state.get("parent_pin_hash")),
                "automations": deepcopy(self._state.get("automations") or _DEFAULT_AUTOMATIONS),
                "smart_home": {
                    "ha_url": str(sh.get("ha_url") or ""),
                    "has_ha_token": bool(str(sh.get("ha_token") or "").strip()),
                },
                "profiles": list(deepcopy(self._state["profiles"]).values()),
                "scenes": [_sanitize_scene(s) for s in self._state["scenes"].values()],
                "runtime": self.probe_runtime(),
            }

    def update_profile(
        self,
        *,
        profile_id: str,
        large_text: bool | None = None,
        voice_tts: bool | None = None,
        voice_wake: bool | None = None,
    ) -> dict[str, Any]:
        with self._lock:
            if profile_id not in self._state["profiles"]:
                raise ValueError(f"未知家庭成员模式: {profile_id}")
            self._state["active_profile"] = profile_id
            profile = self._state["profiles"][profile_id]
            if large_text is not None:
                profile["large_text"] = bool(large_text)
            if voice_tts is not None:
                profile["voice_tts"] = bool(voice_tts)
            if voice_wake is not None:
                profile["voice_wake"] = bool(voice_wake)
            self._save_state()
            state = self.get_state()
        self._publish_event(None, "profile.updated", {"active_profile": profile_id})
        return state

    def set_parent_pin(self, pin: str | None) -> dict[str, Any]:
        with self._lock:
            cleaned = (pin or "").strip()
            if not cleaned:
                self._state["parent_pin_hash"] = ""
                self._state["parent_pin_salt"] = ""
            else:
                if not _PIN_RE.fullmatch(cleaned):
                    raise ValueError("家长 PIN 码需为 4 至 6 位数字")
                salt = secrets.token_hex(16)
                self._state["parent_pin_salt"] = salt
                self._state["parent_pin_hash"] = _hash_pin(cleaned, salt)
            self._save_state()
            return self.get_state()

    def verify_parent_pin(self, pin: str) -> bool:
        with self._lock:
            stored_hash = str(self._state.get("parent_pin_hash") or "")
            stored_salt = str(self._state.get("parent_pin_salt") or "")
        if not stored_hash or not stored_salt:
            return False
        candidate_hash = _hash_pin((pin or "").strip(), stored_salt)
        return secrets.compare_digest(stored_hash, candidate_hash)

    def update_automations(
        self,
        *,
        night_guard_enabled: bool | None = None,
        night_guard_hour: int | None = None,
        kids_watch_limit_minutes: int | None = None,
        pause_half_light_enabled: bool | None = None,
        screensaver_minutes: int | None = None,
    ) -> dict[str, Any]:
        with self._lock:
            auto = self._state.setdefault("automations", deepcopy(_DEFAULT_AUTOMATIONS))
            if night_guard_enabled is not None:
                auto["night_guard_enabled"] = bool(night_guard_enabled)
            if night_guard_hour is not None:
                auto["night_guard_hour"] = max(0, min(23, int(night_guard_hour)))
            if kids_watch_limit_minutes is not None:
                auto["kids_watch_limit_minutes"] = max(0, min(240, int(kids_watch_limit_minutes)))
            if pause_half_light_enabled is not None:
                auto["pause_half_light_enabled"] = bool(pause_half_light_enabled)
            if screensaver_minutes is not None:
                auto["screensaver_minutes"] = max(0, min(60, int(screensaver_minutes)))
            self._save_state()
            state = self.get_state()
        self._publish_event(None, "automations.updated", {"automations": state["automations"]})
        return state

    def update_ha_config(
        self,
        *,
        ha_url: str | None = None,
        ha_token: str | None = None,
        clear_token: bool = False,
    ) -> dict[str, Any]:
        with self._lock:
            sh = self._state.setdefault("smart_home", {"ha_url": "", "ha_token": ""})
            if ha_url is not None:
                cleaned = validate_smart_home_webhook_url(ha_url)
                sh["ha_url"] = cleaned.rstrip("/") if cleaned else ""
            if clear_token:
                sh["ha_token"] = ""
            elif ha_token is not None and ha_token.strip():
                sh["ha_token"] = ha_token.strip()[:512]
            self._save_state()
            return self.get_state()

    async def discover_home_assistant(
        self,
        *,
        candidates: list[str] | None = None,
        client: httpx.AsyncClient | None = None,
    ) -> list[dict[str, Any]]:
        with self._lock:
            configured = str((self._state.get("smart_home") or {}).get("ha_url") or "").strip()
            token = str((self._state.get("smart_home") or {}).get("ha_token") or "").strip()
        return await discover_home_assistant_hubs(
            configured_url=configured,
            token=token,
            candidates=candidates,
            client=client,
        )

    async def list_home_assistant_entities(
        self,
        *,
        ha_url: str | None = None,
        ha_token: str | None = None,
        client: httpx.AsyncClient | None = None,
    ) -> list[dict[str, Any]]:
        with self._lock:
            sh = self._state.get("smart_home") or {}
            target_url = (ha_url or sh.get("ha_url") or "").strip().rstrip("/")
            target_token = (ha_token or sh.get("ha_token") or "").strip()
        return await fetch_home_assistant_entities(
            target_url=target_url,
            target_token=target_token,
            client=client,
        )

    def update_scene(
        self,
        scene_id: str,
        *,
        name: str | None = None,
        ambience: str | None = None,
        display_brightness: int | None = None,
        auto_on_play: bool | None = None,
        webhook_url: str | None = None,
        webhook_method: str | None = None,
        webhook_token: str | None = None,
        clear_webhook_token: bool = False,
        webhook_body: dict[str, Any] | None = None,
        ha_actions: list[dict[str, Any]] | None = None,
    ) -> dict[str, Any]:
        with self._lock:
            scene = self._state["scenes"].get(scene_id)
            if not scene:
                raise KeyError(f"未知场景: {scene_id}")
            if name is not None and name.strip():
                scene["name"] = name.strip()[:60]
            if ambience is not None:
                if ambience not in {"normal", "cinema", "night"}:
                    raise ValueError("无效画面氛围模式")
                scene["ambience"] = ambience
            if display_brightness is not None:
                scene["display_brightness"] = max(0, min(100, int(display_brightness)))
            if auto_on_play is not None:
                scene["auto_on_play"] = bool(auto_on_play)
            if webhook_url is not None:
                scene["webhook_url"] = validate_smart_home_webhook_url(webhook_url)
            if webhook_method is not None:
                method_up = webhook_method.strip().upper()
                if method_up not in {"POST", "PUT"}:
                    raise ValueError("Webhook 请求方法仅支持 POST 或 PUT")
                scene["webhook_method"] = method_up
            if clear_webhook_token:
                scene["webhook_token"] = ""
            elif webhook_token is not None and webhook_token.strip():
                scene["webhook_token"] = webhook_token.strip()[:512]
            if webhook_body is not None:
                scene["webhook_body"] = dict(webhook_body)
            if ha_actions is not None:
                scene["ha_actions"] = _sanitize_ha_actions(ha_actions)
            self._save_state()
            return _sanitize_scene(scene)

    async def trigger_scene(
        self,
        scene_id: str,
        *,
        client: httpx.AsyncClient | None = None,
    ) -> dict[str, Any]:
        with self._lock:
            scene = self._state["scenes"].get(scene_id)
            if not scene:
                raise KeyError(f"未知场景: {scene_id}")
            self._state["active_scene"] = scene_id
            self._save_state()
            raw_url = str(scene.get("webhook_url") or "").strip()
            method = str(scene.get("webhook_method") or "POST").upper()
            token = str(scene.get("webhook_token") or "").strip()
            body = deepcopy(
                scene.get("webhook_body") if isinstance(scene.get("webhook_body"), dict) else {}
            )
            ha_actions = deepcopy(
                scene.get("ha_actions") if isinstance(scene.get("ha_actions"), list) else []
            )
            sh = self._state.get("smart_home") or {}
            ha_url = str(sh.get("ha_url") or "").strip().rstrip("/")
            ha_token = str(sh.get("ha_token") or "").strip()
            sanitized = _sanitize_scene(scene)

        self._publish_event(None, "scene.triggered", {"scene": sanitized})
        webhook_result, ha_result = await execute_scene_webhooks_and_ha(
            raw_url=raw_url,
            method=method,
            token=token,
            body=body,
            ha_actions=ha_actions,
            ha_url=ha_url,
            ha_token=ha_token,
            client=client,
        )
        overall_ok = bool(webhook_result.get("ok", True) and ha_result.get("ok", True))
        result = {
            "ok": overall_ok,
            "verified": overall_ok,
            "partial_failure": bool(ha_result.get("partial_failure")),
            "scene": sanitized,
            "webhook": webhook_result,
            "home_assistant": ha_result,
        }
        with self._lock:
            self._last_scene_results[scene_id] = deepcopy(result)
        return result

    async def retry_scene_failed_actions(
        self,
        scene_id: str,
        *,
        client: httpx.AsyncClient | None = None,
    ) -> dict[str, Any]:
        """Re-execute and readback-verify only the failed HA actions from the latest scene run."""
        with self._lock:
            scene = self._state["scenes"].get(scene_id)
            if not scene:
                raise KeyError(f"未知场景: {scene_id}")
            last_res = deepcopy(self._last_scene_results.get(scene_id) or {})
            failed_actions = list(
                (last_res.get("home_assistant") or {}).get("failed_actions")
                or (scene.get("ha_actions") if isinstance(scene.get("ha_actions"), list) else [])
            )
            sh = self._state.get("smart_home") or {}
            ha_url = str(sh.get("ha_url") or "").strip().rstrip("/")
            ha_token = str(sh.get("ha_token") or "").strip()
            sanitized = _sanitize_scene(scene)

        _, ha_result = await execute_scene_webhooks_and_ha(
            raw_url="",
            method="POST",
            token="",
            body={},
            ha_actions=failed_actions,
            ha_url=ha_url,
            ha_token=ha_token,
            client=client,
        )
        webhook_result = last_res.get("webhook") or {"configured": False, "ok": True}
        overall_ok = bool(webhook_result.get("ok", True) and ha_result.get("ok", True))
        result = {
            "ok": overall_ok,
            "verified": overall_ok,
            "partial_failure": bool(ha_result.get("partial_failure")),
            "retried": True,
            "scene": sanitized,
            "webhook": webhook_result,
            "home_assistant": ha_result,
        }
        with self._lock:
            self._last_scene_results[scene_id] = deepcopy(result)
        return result

    def execute_cec_action(
        self,
        action: str,
        *,
        run_fn: Any | None = None,
    ) -> dict[str, Any]:
        """Execute an allowlisted HDMI-CEC action with power-state readback when applicable."""
        cec_path = shutil.which("cec-client")
        if run_fn is not None:
            return verify_cec_action_with_readback(action, cec_client_path=cec_path, run_fn=run_fn)
        return verify_cec_action_with_readback(action, cec_client_path=cec_path)

    def _prune_commands_locked(self, now: float) -> None:
        self._commands = [
            cmd for cmd in self._commands if now - float(cmd["created_at"]) < _COMMAND_TTL_SECONDS
        ][-_MAX_COMMANDS:]

    def enqueue_command(
        self,
        *,
        actor: str,
        action_type: str,
        payload: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        if action_type == WORKSPACE_HANDOFF:
            raise ValueError("workspace handoffs require the dedicated endpoint")
        return self._queue_command(actor=actor, action_type=action_type, payload=payload)

    def enqueue_handoff(
        self,
        *,
        actor: str,
        handoff: WorkspaceHandoff,
        person_id: str = "",
        deadline_at: str = "",
    ) -> dict[str, Any]:
        if not actor.strip() or actor == "*":
            raise ValueError("workspace handoffs require an individual actor")
        existing = self._handoff_tracker.find_by_idempotency_key(actor, handoff.handoff_id)
        if existing is not None:
            with self._lock:
                for cmd in self._commands:
                    if cmd["id"] == existing["command_id"] and cmd["actor"] == actor:
                        return deepcopy(cmd)
            return {
                "seq": existing["seq"],
                "id": existing["command_id"],
                "actor": existing["actor"],
                "type": existing["type"],
                "payload": handoff.model_dump(by_alias=True, exclude_unset=True),
                "created_at": time.time(),
            }
        return self._queue_command(
            actor=actor,
            action_type=WORKSPACE_HANDOFF,
            payload=handoff.model_dump(by_alias=True, exclude_unset=True),
            idempotency_key=handoff.handoff_id,
            person_id=person_id,
            deadline_at=deadline_at,
        )

    def _queue_command(
        self,
        *,
        actor: str,
        action_type: str,
        payload: dict[str, Any] | None,
        idempotency_key: str = "",
        person_id: str = "",
        deadline_at: str = "",
    ) -> dict[str, Any]:
        with self._lock:
            now = time.time()
            self._prune_commands_locked(now)
            self._command_seq += 1
            entry = {
                "seq": self._command_seq,
                "id": f"cmd_{self._command_seq}_{secrets.token_hex(4)}",
                "actor": actor,
                "type": action_type,
                "payload": dict(payload or {}),
                "created_at": now,
            }
            self._commands.append(entry)
            self._commands = self._commands[-_MAX_COMMANDS:]
            result = deepcopy(entry)
        self._handoff_tracker.register_command(
            result,
            idempotency_key=idempotency_key,
            person_id=person_id,
            deadline_at=deadline_at,
        )
        target_actor = None if actor == "*" else actor
        self._publish_event(
            target_actor, "command", {"command": result, "latest_seq": result["seq"]}
        )
        return result

    def poll_commands(self, *, actor: str, since_seq: int = 0) -> dict[str, Any]:
        with self._lock:
            self._prune_commands_locked(time.time())
            matched = [
                deepcopy(cmd)
                for cmd in self._commands
                if cmd["actor"] in {actor, "*"}
                and int(cmd["seq"]) > since_seq
                and not cmd.get("received")
            ]
            latest_seq = self._command_seq
            return {"commands": matched, "latest_seq": latest_seq}

    def handoff_receipt(
        self, *, actor: str, command_id: str, acknowledge: bool = False
    ) -> bool | None:
        """Keep only a receipt after delivery, under the original queue TTL and capacity."""
        with self._lock:
            self._prune_commands_locked(time.time())
            for cmd in self._commands:
                if (
                    cmd["id"] == command_id
                    and cmd["actor"] == actor
                    and cmd["type"] == WORKSPACE_HANDOFF
                ):
                    if acknowledge:
                        cmd["received"] = True
                        cmd.pop("payload", None)
                        self._handoff_tracker.acknowledge(actor, command_id)
                    return bool(cmd.get("received"))
        return None

    def get_command_task(self, *, actor: str, command_id: str) -> dict[str, Any] | None:
        return self._handoff_tracker.get_task(actor, command_id)

    def list_command_tasks(self, *, actor: str, limit: int = 50) -> list[dict[str, Any]]:
        return self._handoff_tracker.list_tasks(actor, limit=limit)

    def update_command_status(
        self,
        *,
        actor: str,
        command_id: str,
        status: str,
        progress: float | None = None,
        verified: bool | None = None,
        result: dict[str, Any] | None = None,
        error: str = "",
        note: str = "",
    ) -> dict[str, Any] | None:
        updated = self._handoff_tracker.update_status(
            actor,
            command_id,
            status=status,
            progress=progress,
            verified=verified,
            result=result,
            error=error,
            note=note,
        )
        if updated is not None:
            self._publish_event(actor, "command_status", {"task": updated})
        return updated

    def recover_interrupted_commands(self) -> dict[str, Any]:
        return self._handoff_tracker.recover_interrupted()

    def create_android_tv_pair_code(
        self,
        *,
        host_url: str = "",
        space_id: str = "space_home",
        profile_id: str = "owner",
        actor: str = "local-user",
    ) -> dict[str, Any]:
        return self._android_tv_clients.create_pairing_code(
            host_url=host_url, space_id=space_id, profile_id=profile_id, actor=actor
        )

    def register_android_tv_client(
        self,
        *,
        code: str,
        device_name: str,
        model: str = "",
        vendor: str = "generic",
        android_version: str = "",
        capabilities: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        return self._android_tv_clients.register_client(
            code=code,
            device_name=device_name,
            model=model,
            vendor=vendor,
            android_version=android_version,
            capabilities=capabilities,
        )

    def list_android_tv_clients(self) -> list[dict[str, Any]]:
        return self._android_tv_clients.list_clients()

    def get_android_tv_bootstrap(self, client_id: str) -> dict[str, Any] | None:
        return self._android_tv_clients.get_client_bootstrap(client_id)

    def revoke_android_tv_client(self, client_id: str) -> bool:
        return self._android_tv_clients.revoke_client(client_id)

    def _prune_remote_sessions_locked(self, now: float) -> None:
        self._remote_sessions = {
            tok: sess
            for tok, sess in self._remote_sessions.items()
            if float(sess["expires_at"]) > now
        }

    def create_remote_session(
        self,
        *,
        actor: str,
        port: int = 13000,
        scheme: str = "http",
    ) -> dict[str, Any]:
        now = time.time()
        safe_scheme = "https" if scheme.lower() == "https" else "http"
        safe_port = max(1, min(65535, int(port)))
        lan_ip = _detect_lan_ipv4()
        token = secrets.token_urlsafe(24)
        expires_at = now + _REMOTE_SESSION_TTL_SECONDS
        with self._lock:
            self._prune_remote_sessions_locked(now)
            actor_tokens = [
                (tok, sess["created_at"])
                for tok, sess in self._remote_sessions.items()
                if sess["actor"] == actor
            ]
            actor_tokens.sort(key=lambda item: float(item[1]))
            while len(actor_tokens) >= _MAX_REMOTE_SESSIONS_PER_ACTOR:
                oldest_tok, _ = actor_tokens.pop(0)
                self._remote_sessions.pop(oldest_tok, None)
            self._remote_sessions[token] = {
                "actor": actor,
                "created_at": now,
                "expires_at": expires_at,
            }
        remote_path = f"/api/appliance/tv-os/remote/app?token={token}"
        lan_url = f"{safe_scheme}://{lan_ip}:{safe_port}{remote_path}"
        return {
            "token": token,
            "lan_ip": lan_ip,
            "port": safe_port,
            "remote_path": remote_path,
            "lan_url": lan_url,
            "expires_in_seconds": int(_REMOTE_SESSION_TTL_SECONDS),
            "expires_at": expires_at,
        }

    def validate_remote_token(self, token: str) -> str | None:
        cleaned = (token or "").strip()
        if not cleaned:
            return None
        now = time.time()
        with self._lock:
            self._prune_remote_sessions_locked(now)
            for candidate, sess in self._remote_sessions.items():
                if secrets.compare_digest(candidate, cleaned):
                    return str(sess["actor"])
        return None

    def revoke_remote_sessions(self, *, actor: str) -> int:
        with self._lock:
            to_delete = [
                tok for tok, sess in self._remote_sessions.items() if sess["actor"] == actor
            ]
            for tok in to_delete:
                del self._remote_sessions[tok]
            return len(to_delete)

    def dispatch_remote_action(
        self,
        *,
        token: str,
        action_type: str,
        payload: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        actor = self.validate_remote_token(token)
        if not actor:
            raise PermissionError("遥控会话无效或已过期，请在电视端重新扫码配对")
        if action_type not in _REMOTE_ACTION_ALLOWLIST:
            raise ValueError(f"不支持的手机遥控指令: {action_type}")

        clean_payload = _sanitize_remote_action_payload(action_type, payload)
        return self.enqueue_command(actor=actor, action_type=action_type, payload=clean_payload)

    def dispatch_paired_device_cast(
        self,
        *,
        device_id: str,
        device_name: str = "",
        action_type: str,
        payload: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        """Dispatch a TV cast/remote action from an authenticated paired mobile device."""
        if action_type not in _PAIRED_DEVICE_TV_ACTIONS:
            raise ValueError(f"不支持的跨端投屏指令: {action_type}")
        raw = dict(payload or {})
        if action_type == "cast.phone_mirror":
            mode = str(raw.get("mode") or "pip").strip().lower()
            if mode != "close":
                # Force caller device ID so a paired phone cannot cast another device's stream.
                raw["deviceId"] = device_id
                if not str(raw.get("deviceName") or "").strip():
                    raw["deviceName"] = device_name or device_id
        elif action_type == "cast.notice" and not str(raw.get("sourceDevice") or "").strip():
            raw["sourceDevice"] = device_name or device_id or "Echo Phone"
        clean_payload = _sanitize_remote_action_payload(action_type, raw)
        return self.enqueue_command(actor="*", action_type=action_type, payload=clean_payload)

    def save_frame_snapshot(
        self,
        *,
        actor: str,
        data_url: str,
        media_title: str = "",
        position_seconds: float = 0.0,
        subtitle_cue: str = "",
    ) -> dict[str, Any]:
        _ = actor
        return save_frame_snapshot_file(
            snapshots_dir=self.snapshots_dir,
            lock=self._lock,
            data_url=data_url,
            media_title=media_title,
            position_seconds=position_seconds,
            subtitle_cue=subtitle_cue,
        )

    def get_snapshot_path(self, snapshot_id: str) -> tuple[Path, str]:
        return resolve_snapshot_path(self.snapshots_dir, snapshot_id)

    async def extract_frame_snapshot_ffmpeg(
        self,
        *,
        actor: str,
        media_url: str,
        media_title: str = "",
        position_seconds: float = 0.0,
        subtitle_cue: str = "",
        auth_header: str | None = None,
    ) -> dict[str, Any]:
        _ = auth_header
        return await extract_frame_snapshot_with_ffmpeg(
            ffmpeg_path=shutil.which("ffmpeg"),
            create_subprocess_exec=asyncio.create_subprocess_exec,
            save_snapshot=self.save_frame_snapshot,
            actor=actor,
            media_url=media_url,
            media_title=media_title,
            position_seconds=position_seconds,
            subtitle_cue=subtitle_cue,
        )

    async def synthesize_tts_audio(
        self, text: str, *, voice: str = "zh-CN-XiaoxiaoNeural"
    ) -> bytes | None:
        return await synthesize_tts_audio_bytes(text, voice=voice)

    async def transcribe_audio_bytes(self, raw_bytes: bytes) -> dict[str, Any]:
        result, model_ref = await transcribe_audio_bytes_with_whisper(
            raw_bytes,
            cached_model=self._whisper_model,
        )
        self._whisper_model = model_ref
        return result


__all__ = [
    "TVOSService",
    "validate_smart_home_webhook_url",
]
