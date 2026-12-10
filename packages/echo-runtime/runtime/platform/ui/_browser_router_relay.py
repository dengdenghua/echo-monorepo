"""Browser config, relay status/WebSocket/command, and artifact routes."""

from __future__ import annotations

import asyncio
import contextlib
import json
import math
import re
import time
import uuid
from typing import Any

from fastapi import (
    APIRouter,
    HTTPException,
    Query,
    Request,
    WebSocket,
    WebSocketDisconnect,
    WebSocketException,
)
from fastapi.responses import FileResponse, Response

from runtime.platform.ui._browser_artifact_path import resolve_browser_artifact_path
from runtime.platform.ui._browser_router_actions import _BrowserRouteContext
from runtime.safety.auth.websocket import accepted_auth_subprotocol

_RELAY_HEARTBEAT_FRESH_SECONDS = 6
_RELAY_OFFLINE_SECONDS = 8
_RELAY_PUSH_PING_SECONDS = 3


def _relay_status_payload_for(backend: Any) -> dict[str, Any]:
    extension_path = backend._resolve_browser_extension_path()
    manifest = extension_path / "manifest.json"
    last_seen = int(backend.browser_relay_state.get("last_seen") or 0)
    push_connected = int(backend.browser_relay_state.get("push_connections") or 0) > 0
    last_seen_age = max(0, backend._now_ts() - last_seen) if last_seen else None
    connected = bool(last_seen_age is not None and last_seen_age <= _RELAY_HEARTBEAT_FRESH_SECONDS)
    connection_state = (
        "online"
        if connected
        else (
            "reconnecting"
            if last_seen_age is not None and last_seen_age < _RELAY_OFFLINE_SECONDS
            else "offline"
        )
    )
    backend.browser_relay_state["connected"] = connected
    return {
        "connected": connected,
        "connection_state": connection_state,
        "extension_version": str(
            backend.browser_relay_state.get("extension_version")
            or ("local-dev" if manifest.exists() else "")
        ),
        "pending_commands": len(backend.browser_relay_state.get("pending_commands") or []),
        "push_connected": push_connected,
        "last_seen": last_seen,
        "active_tab": backend.browser_relay_state.get("active_tab"),
        "recent_human_activity": list(
            backend.browser_relay_state.get("recent_human_activity") or []
        ),
        "extension_path": str(extension_path),
        "manifest_exists": manifest.exists(),
        "site_policy": backend._relay_policy_snapshot(),
        "control": backend._relay_control_snapshot(),
    }


def _await_relay_command_result(
    backend: Any,
    command_id: str,
    deadline: float,
    site_policy: dict[str, Any],
    cancelled: Any,
) -> dict[str, Any]:
    results = backend.browser_relay_state.setdefault("command_results", {})
    while time.time() < deadline:
        if cancelled():
            break
        result = results.pop(command_id, None)
        if result is not None:
            if (backend.browser_relay_state.get("control_lease") or {}).get(
                "command_id"
            ) == command_id:
                backend.browser_relay_state["control_lease"] = None
            if result.get("ok") is False:
                raise HTTPException(500, str(result.get("error") or "relay command failed"))
            result.setdefault("site_policy", site_policy)
            result["control"] = backend._relay_control_snapshot()
            return result
        time.sleep(0.1)

    with backend.browser_relay_queue_lock:
        backend.browser_relay_state["pending_commands"] = [
            item
            for item in (backend.browser_relay_state.get("pending_commands") or [])
            if item.get("id") != command_id
        ]
    if (backend.browser_relay_state.get("control_lease") or {}).get("command_id") == command_id:
        backend.browser_relay_state["control_lease"] = None
    if cancelled():
        raise HTTPException(503, "browser relay command cancelled: plugin activation revoked")
    raise HTTPException(504, "browser relay command timed out")


def register_browser_relay_config_routes(router: APIRouter, ctx: _BrowserRouteContext) -> None:
    """Register search-suggest, config, relay status, heartbeat, and push WebSocket routes."""
    from runtime.platform.ui import browser_router as _br

    backend = ctx.backend

    @router.get("/api/browser/suggest")
    def api_browser_suggest(
        q: str = "", engine: str = "bing", lang: str = "zh-CN"
    ) -> dict[str, Any]:
        """Search-box suggestions; the typed text goes only to that engine."""
        query = q.strip()[:200]
        if not query:
            return {"suggestions": []}
        return {"suggestions": _br._search_suggestions(engine, query, lang)}

    @router.get("/api/browser/config")
    def api_browser_config() -> dict[str, Any]:
        return backend.browser_config_state

    @router.put("/api/browser/config")
    def api_browser_config_update(request: Request, body: dict[str, Any]) -> dict[str, Any]:
        ctx.require_operator(request)
        allowed_modes = {"playwright", "extension", "cdp"}
        persist_policy = False
        for key in (
            "max_open_tabs",
            "max_saved_tabs",
            "cdp_port",
            "viewport_width",
            "viewport_height",
        ):
            if key in body:
                try:
                    backend.browser_config_state[key] = int(body[key])
                except (TypeError, ValueError) as exc:
                    raise HTTPException(400, f"{key} must be an integer") from exc
        if "connection_mode" in body:
            mode = str(body["connection_mode"])
            if mode not in allowed_modes:
                raise HTTPException(
                    400, "connection_mode must be one of playwright, extension, cdp"
                )
            backend.browser_config_state["connection_mode"] = mode
        if "headless" in body:
            backend.browser_config_state["headless"] = bool(body["headless"])
        if "relay_allowed_hosts" in body:
            backend.browser_config_state["relay_allowed_hosts"] = (
                backend._normalize_relay_host_patterns(body.get("relay_allowed_hosts"))
            )
            persist_policy = True
        if "relay_blocked_hosts" in body:
            backend.browser_config_state["relay_blocked_hosts"] = (
                backend._normalize_relay_host_patterns(body.get("relay_blocked_hosts"))
            )
            persist_policy = True
        if "relay_require_allowlist" in body:
            backend.browser_config_state["relay_require_allowlist"] = bool(
                body.get("relay_require_allowlist"),
            )
            persist_policy = True
        if persist_policy:
            backend._persist_browser_policy()
        return backend.browser_config_state

    @router.get("/api/browser/relay/status")
    def api_browser_relay_status(request: Request) -> dict[str, Any]:
        ctx.require_relay_owner(request)
        return _relay_status_payload_for(backend)

    @router.websocket("/api/browser/relay/status/ws")
    async def api_browser_relay_status_ws(websocket: WebSocket) -> None:
        """Read-only status stream for settings and operator surfaces."""

        try:
            ctx.require_relay_owner(websocket)
        except HTTPException as exc:
            await websocket.close(code=4403 if exc.status_code == 404 else 4401)
            return
        await websocket.accept(subprotocol=accepted_auth_subprotocol(websocket))
        try:
            while True:
                await websocket.send_json(
                    {
                        "type": "browser_relay_status",
                        "status": _relay_status_payload_for(backend),
                    }
                )
                await asyncio.sleep(1)
        except WebSocketDisconnect:
            return
        except RuntimeError:
            return

    def _teach_recording_active() -> bool:
        with contextlib.suppress(Exception):
            from runtime.execution.suckers.teach_recorder import TeachRecorderStore

            return TeachRecorderStore().get_session().get("status") == "recording"
        return False


    @router.post("/api/browser/relay/heartbeat")
    def api_browser_relay_heartbeat(request: Request, body: dict[str, Any]) -> dict[str, Any]:
        ctx.require_relay_owner(request)
        pending = backend._apply_relay_heartbeat(body)
        return {
            "ok": True,
            "pending_commands": len(pending),
            "commands": pending,
            "control": backend._relay_control_snapshot(),
            "teach_recording": _teach_recording_active(),
        }

    @router.websocket("/api/browser/relay/ws")
    async def api_browser_relay_ws(websocket: WebSocket) -> None:
        from runtime.platform.plugins.automation import automation_cancellation_check

        cancelled = automation_cancellation_check(websocket, "browser_control")
        try:
            ctx.require_relay_owner(websocket)
        except HTTPException as exc:
            await websocket.close(code=4403 if exc.status_code == 404 else 4401)
            return
        await websocket.accept(subprotocol=accepted_auth_subprotocol(websocket))
        with backend.browser_relay_queue_lock:
            backend.browser_relay_state["push_connections"] = (
                int(backend.browser_relay_state.get("push_connections") or 0) + 1
            )
            backend.browser_relay_state["connected"] = True
            backend.browser_relay_state["last_seen"] = backend._now_ts()
        last_keepalive = time.monotonic()
        try:
            while True:
                if cancelled():
                    await websocket.close(code=4403, reason="browser plugin activation revoked")
                    return
                from runtime.platform.plugins.automation import require_automation_plugin

                try:
                    require_automation_plugin(websocket, "browser_control")
                except WebSocketException as exc:
                    await websocket.close(code=exc.code, reason=exc.reason)
                    return
                message: Any = None
                with contextlib.suppress(TimeoutError):
                    message = await asyncio.wait_for(websocket.receive_json(), timeout=0.1)
                if isinstance(message, dict):
                    message_type = str(message.get("type") or "")
                    if message_type == "heartbeat":
                        pending = backend._apply_relay_heartbeat(message)
                        if pending:
                            await websocket.send_json({"type": "commands", "commands": pending})
                    elif message_type == "result":
                        try:
                            backend._apply_relay_result(message)
                        except ValueError as exc:
                            await websocket.send_json({"type": "error", "error": str(exc)})
                pending = backend._drain_relay_commands()
                if pending:
                    await websocket.send_json({"type": "commands", "commands": pending})
                now = time.monotonic()
                if now - last_keepalive >= _RELAY_PUSH_PING_SECONDS:
                    await websocket.send_json(
                        {
                            "type": "ping",
                            "at": backend._now_ts(),
                            "teach_recording": _teach_recording_active(),
                        }
                    )
                    last_keepalive = now
        except WebSocketDisconnect:
            return
        finally:
            with backend.browser_relay_queue_lock:
                backend.browser_relay_state["push_connections"] = max(
                    0,
                    int(backend.browser_relay_state.get("push_connections") or 0) - 1,
                )


def register_browser_relay_command_routes(router: APIRouter, ctx: _BrowserRouteContext) -> None:
    """Register relay control/command/result, bookmarklet, extension, and artifact routes."""
    from runtime.platform.ui import browser_router as _br

    backend = ctx.backend

    @router.post("/api/browser/relay/control")
    def api_browser_relay_control(request: Request, body: dict[str, Any]) -> dict[str, Any]:
        ctx.require_relay_owner(request)
        action = str(body.get("action") or "").strip()
        if action in {"stop", "interrupt"}:
            interrupt = backend._record_relay_interrupt(
                reason=str(body.get("reason") or "operator_stop"),
                source=str(body.get("source") or "side_panel"),
                detail={"active_tab": backend._relay_active_tab_snapshot()},
            )
            return {
                "ok": True,
                "interrupt": interrupt,
                "control": backend._relay_control_snapshot(),
            }
        if action in {"resume", "clear_interrupt"}:
            backend._clear_relay_interrupt()
            return {"ok": True, "control": backend._relay_control_snapshot()}
        if action == "status":
            return {"ok": True, "control": backend._relay_control_snapshot()}
        raise HTTPException(400, "action must be one of stop, interrupt, resume, clear_interrupt")

    @router.post("/api/browser/relay/command")
    def api_browser_relay_command(request: Request, body: dict[str, Any]) -> dict[str, Any]:
        from runtime.platform.plugins.automation import automation_cancellation_check

        cancelled = automation_cancellation_check(request, "browser_control")
        ctx.require_relay_owner(request)
        last_seen = int(backend.browser_relay_state.get("last_seen") or 0)
        if not last_seen or (backend._now_ts() - last_seen) > 15:
            raise HTTPException(409, "browser relay extension is not connected")
        action = str(body.get("action") or "").strip()
        if not action:
            raise HTTPException(400, "action is required")
        control = backend._relay_control_snapshot()
        if control["blocked"]:
            raise HTTPException(
                status_code=409,
                detail={"error": "browser relay paused by human interrupt", "control": control},
            )
        if backend._relay_control_lease():
            raise HTTPException(
                status_code=409,
                detail={
                    "error": "browser relay tab lease is already active",
                    "control": backend._relay_control_snapshot(),
                },
            )
        site_policy = backend._relay_site_policy_decision(action, body)
        if site_policy["decision"] == "block":
            raise HTTPException(
                status_code=403,
                detail={
                    "error": "browser relay site policy blocked command",
                    "site_policy": site_policy,
                },
            )
        try:
            timeout_seconds = float(body.get("timeout_seconds") or 8)
        except (TypeError, ValueError) as exc:
            raise HTTPException(400, "timeout_seconds must be a number") from exc
        if not math.isfinite(timeout_seconds) or not 0 < timeout_seconds <= 300:
            raise HTTPException(400, "timeout_seconds must be between 0 and 300")
        deadline = time.time() + timeout_seconds
        command_id = str(uuid.uuid4())
        lease = backend._make_relay_lease(
            command_id=command_id, action=action, body=body, site_policy=site_policy
        )
        command = {
            "id": command_id,
            "action": action,
            "params": {k: v for k, v in body.items() if k not in {"id", "action"}},
            "site_policy": site_policy,
            "lease": lease,
            "created_at": backend._now_ts(),
            "deadline_at": deadline,
        }
        backend.browser_relay_state["control_lease"] = lease
        with backend.browser_relay_queue_lock:
            pending = list(backend.browser_relay_state.get("pending_commands") or [])
            pending.append(command)
            backend.browser_relay_state["pending_commands"] = pending
        return _await_relay_command_result(backend, command_id, deadline, site_policy, cancelled)

    @router.post("/api/browser/relay/result")
    def api_browser_relay_result(request: Request, body: dict[str, Any]) -> dict[str, Any]:
        ctx.require_relay_owner(request)
        try:
            backend._apply_relay_result(body)
        except ValueError:
            raise HTTPException(400, "id is required") from None
        return {"ok": True}

    @router.get("/api/browser/relay/bookmarklet.js")
    def api_browser_relay_bookmarklet_js() -> Any:
        script_path = backend._resolve_browser_extension_path() / "bookmarklet.js"
        if not script_path.exists():
            raise HTTPException(404, "bookmarklet relay script not found")
        return FileResponse(script_path, media_type="application/javascript")

    @router.get("/api/browser/relay/bookmarklet-poll")
    def api_browser_relay_bookmarklet_poll(
        request: Request,
        callback: str = Query(""),
        version: str = Query("bookmarklet"),
        url: str = Query(""),
        title: str = Query(""),
    ) -> Response:
        ctx.require_relay_owner(request)
        if not re.fullmatch(r"[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*", callback):
            raise HTTPException(400, "invalid callback")
        backend.browser_relay_state["connected"] = True
        backend.browser_relay_state["last_seen"] = backend._now_ts()
        backend.browser_relay_state["extension_version"] = version or "bookmarklet"
        backend.browser_relay_state["active_tab"] = {
            "id": "bookmarklet",
            "url": url,
            "title": title,
        }
        pending = list(backend.browser_relay_state.get("pending_commands") or [])
        backend.browser_relay_state["pending_commands"] = []
        payload = {"ok": True, "pending_commands": len(pending), "commands": pending}
        return Response(
            f"{callback}({json.dumps(payload, ensure_ascii=False)});",
            media_type="application/javascript",
        )

    @router.post("/api/browser/relay/bookmarklet-result")
    async def api_browser_relay_bookmarklet_result(request: Request) -> dict[str, Any]:
        raw = await request.body()
        try:
            body = json.loads(raw.decode("utf-8"))
        except (json.JSONDecodeError, UnicodeDecodeError, TypeError) as exc:
            raise HTTPException(400, "invalid relay result") from exc
        if not isinstance(body, dict):
            raise HTTPException(400, "invalid relay result")
        return api_browser_relay_result(request, body)

    @router.post("/api/browser/open-extension-folder")
    def api_browser_open_extension_folder(request: Request) -> dict[str, Any]:
        ctx.require_operator(request)
        extension_path = backend._resolve_browser_extension_path()
        return _br.open_extension_folder(extension_path)

    @router.get("/api/browser/extension-path")
    def api_browser_extension_path(request: Request) -> dict[str, Any]:
        ctx.require_operator(request)
        extension_path = backend._resolve_browser_extension_path()
        return {"path": str(extension_path), "exists": extension_path.exists()}

    @router.get("/api/browser-artifacts/{filename}")
    def serve_browser_artifact(request: Request, filename: str) -> Any:
        principal = ctx.principal(request)
        fpath = resolve_browser_artifact_path(
            filename,
            principal=principal,
            require_auth=ctx.require_auth,
            authorize_legacy=lambda: ctx.require_operator(request),
        )
        return FileResponse(str(fpath), media_type="image/png")
