"""Codex task and Responses hotspot. Loopback transport; remote access via SSH."""

from __future__ import annotations

import argparse
import asyncio
import contextlib
import logging
import os
from collections.abc import Callable
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse

from runtime.execution.codex_backend.hotspot import (
    CodexRemoteConfig,
    SubscriptionAuth,
    stream_codex,
)
from runtime.sensing.gateway._codex_hotspot_responses import (
    UPSTREAM as UPSTREAM,
)
from runtime.sensing.gateway._codex_hotspot_responses import (
    ModelListCache,
    SlotPool,
    build_shared_client,
    check_access_headers,
    handle_responses_request,
    has_file_reference,
    model_list_payload,
)
from runtime.sensing.gateway.hotspot_local import ROOT as ROOT
from runtime.sensing.gateway.hotspot_local import bounded_body as bounded_body
from runtime.sensing.gateway.hotspot_local import hotspot_port
from runtime.sensing.gateway.hotspot_local import owner_token as owner_token
from runtime.sensing.gateway.hotspot_store import HotspotStore
from runtime.sensing.gateway.workbuddy_bridge import RoleBridgeConfig, WorkBuddyExecutor
from runtime.sensing.gateway.workbuddy_bridge import create_app as role_app

_LOG = logging.getLogger(__name__)
_has_file_reference = has_file_reference
_model_list_payload = model_list_payload


def _opencode_role(root: Path, store: HotspotStore, member: str):
    from runtime.execution.opencode_hotspot import OpenCodeRemoteConfig, stream_opencode

    # Read per turn: the owner who opened the role answers with their Zen key.
    cfg = OpenCodeRemoteConfig(
        root / "members" / member, owner_scope=lambda: store.owner_scope(member)
    )
    return cfg, stream_opencode


def _record_owner(store: HotspotStore, member: str, owner: object, *, revoke: bool = True) -> None:
    try:
        store.set_owner(member, owner)
    except ValueError:
        if revoke:
            store.revoke(member)
        raise HTTPException(400, "邀请参数无效") from None


def _mount_owner_admin(app: FastAPI, store: HotspotStore) -> None:
    @app.put("/admin/members/{member}/owner")
    async def set_owner(member: str, request: Request):
        # A role opened before roles recorded their owner gets one here.
        _record_owner(store, member, await bounded_body(request), revoke=False)
        return {"ok": True}


def _build_role_subapp(
    *,
    app: FastAPI,
    root: Path,
    port: int,
    store: HotspotStore,
    auth: Any,
    task_runner: Any,
    slots: Any,
    roles: dict[str, tuple[Any, Any]],
    member: str,
) -> None:
    if member in roles:
        return
    engine = store.task_engine(member)
    label = "OpenCode" if engine == "opencode" else "Codex"
    runner = task_runner
    cfg: RoleBridgeConfig = CodexRemoteConfig(root / "members" / member, auth.home, auth)
    if engine == "opencode":
        cfg, runner = _opencode_role(root, store, member)

    class AuditedExecutor(WorkBuddyExecutor):
        async def _run(self, prompt, key, task, updater):
            store.audit(task.id, member, "task", "running")
            try:
                await super()._run(prompt, key, task, updater)
            except BaseException:
                store.audit(task.id, member, "task", "failed_or_cancelled")
                raise
            else:
                store.audit(task.id, member, "task", "completed")

    executor = AuditedExecutor(cfg, label=label, runner=runner)
    executor.slots = slots
    subapp = role_app(
        cfg,
        public_url=f"http://127.0.0.1:{port}",
        executor=executor,
        label=label,
        path_prefix=f"/members/{member}",
    )
    app.mount(f"/members/{member}", subapp)
    roles[member] = (subapp, executor)


def _cancel_member_tasks(
    member: str,
    active: set[tuple[str, asyncio.Task[Any] | None]],
    roles: dict[str, tuple[Any, Any]],
) -> None:
    for m_id, task in list(active):
        if m_id == member and task is not None and not task.cancelling():
            task.cancel()
    entry = roles.get(member)
    if entry is not None:
        _, executor = entry
        for task in list(executor.running.values()):
            if not task.cancelling():
                task.cancel()


async def _prune_revoked_role(
    app: FastAPI,
    roles: dict[str, tuple[Any, Any]],
    retired_handlers: list[Any],
    member: str,
) -> None:
    entry = roles.pop(member, None)
    if entry is None:
        return
    subapp, _ = entry
    mount_path = f"/members/{member}"
    app.router.routes[:] = [
        route for route in app.router.routes if getattr(route, "path", None) != mount_path
    ]
    handler = getattr(getattr(subapp, "state", None), "a2a_handler", None)
    if handler is not None:
        retired_handlers.append(handler)


def _install_access_middleware(
    app: FastAPI,
    *,
    secret: str,
    store: HotspotStore,
    check: Any,
    ensure_role: Callable[[str], None],
) -> None:
    @app.middleware("http")
    async def access(request: Request, call_next):
        # Browser requests and DNS rebinding are not a trusted local control plane.
        if request.headers.get("origin") or request.url.hostname not in {
            "127.0.0.1",
            "localhost",
            "::1",
        }:
            return JSONResponse({"detail": "Use a loopback SSH tunnel"}, status_code=403)
        try:
            path = request.url.path
            if path.startswith("/admin/"):
                if not check_access_headers(request, secret=secret):
                    raise HTTPException(401, "需要热点所有者凭证")
            elif path.startswith("/members/"):
                member = await check(request)
                parts = path.split("/")
                if len(parts) < 3 or member["id"] != parts[2]:
                    raise HTTPException(403, "不能访问其他成员的任务")
                if request.method == "POST":
                    body = await bounded_body(request)
                    if body.get("method") in {
                        "message/send",
                        "message/stream",
                        "SendMessage",
                        "SendStreamingMessage",
                    }:
                        await check(request, reserve=True)
                ensure_role(member["id"])
            elif path != "/health":
                await check(request)
            return await call_next(request)
        except HTTPException as exc:
            return JSONResponse({"detail": exc.detail}, status_code=exc.status_code)


def _register_admin_routes(
    *,
    app: FastAPI,
    store: HotspotStore,
    auth: Any,
    port: int,
    model_cache: ModelListCache,
    ensure_role: Callable[[str], None],
    cancel_member: Callable[[str], None],
    cancel_all: Callable[[], None],
    prune_role: Callable[[str], Any],
) -> None:
    @app.get("/admin/status")
    def status():
        return {
            "enabled": store.enabled(),
            "members": store.list(),
            "usage": store.usage(),
            "port": port,
            "modes": ["task", "responses"],
            "billing": "chatgpt_subscription",
            "task_engines": ["codex", "opencode"],
            "model_provider": "codex",
            "limit_unit": "requests",
            "max_concurrency": 2,
        }

    @app.get("/admin/models")
    async def admin_models():
        try:
            envelope = await model_cache.get_envelope(auth)
            rows = envelope.get("data")
            ids = (
                [str(row["id"]) for row in rows if isinstance(row, dict) and row.get("id")]
                if isinstance(rows, list)
                else []
            )
            return {"models": ids}
        except Exception as exc:  # noqa: BLE001 - admin discovery degrades cleanly
            _LOG.debug("Hotspot admin model discovery unavailable: %s", type(exc).__name__)
            return {"models": []}

    @app.post("/admin/enabled")
    async def enabled(request: Request):
        body = await bounded_body(request)
        value = body.get("enabled")
        if type(value) is not bool:
            raise HTTPException(400, "enabled 必须是布尔值")
        engine = body.get("task_engine", "codex")
        if engine not in {"codex", "opencode"}:
            raise HTTPException(400, "不支持的任务引擎")
        if value and engine == "opencode":
            from runtime.execution.opencode_backend import executable

            if not executable():
                raise HTTPException(409, "未找到本机 OpenCode 引擎")
        if value and engine == "codex":
            try:
                await auth.refresh(force=True)
                auth.headers()
            except Exception:
                raise HTTPException(409, "本机 Codex 套餐登录不可用，请重新登录。") from None
        store.set_enabled(value)
        if not value:
            cancel_all()
        return status()

    @app.post("/admin/members")
    async def invite(request: Request):
        body = await bounded_body(request)
        engine = body.get("task_engine", "codex")
        if engine not in {"codex", "opencode"}:
            raise HTTPException(400, "不支持的任务引擎")
        if engine == "opencode":
            from runtime.execution.opencode_backend import executable

            if not executable():
                raise HTTPException(409, "未找到本机 OpenCode 引擎")
        allowed_models = body.get("allowed_models")
        try:
            member = store.invite(
                str(body.get("label") or ""),
                int(body.get("hours", 8)),
                int(body.get("max_requests", 100)),
            )
            cleaned_models = store.set_allowed_models(member["id"], allowed_models)
        except (TypeError, ValueError):
            raise HTTPException(400, "邀请参数无效") from None
        store.set_task_engine(member["id"], engine)
        _record_owner(store, member["id"], body.get("owner"))
        ensure_role(member["id"])
        return {
            "task_engine": engine,
            "allowed_models": cleaned_models,
            **member,
            "task_url": f"http://127.0.0.1:{port}/members/{member['id']}",
            "base_url": f"http://127.0.0.1:{port}/v1",
        }

    @app.patch("/admin/members/{member}")
    async def update_member(member: str, request: Request):
        body = await bounded_body(request)
        updated: dict[str, object] | None = None
        add_hours = body.get("add_hours", 0)
        add_requests = body.get("add_requests", 0)
        if add_hours or add_requests:
            updated = store.extend(member, add_hours=add_hours, add_requests=add_requests)
        if "allowed_models" in body:
            try:
                allowed = store.set_allowed_models(member, body.get("allowed_models"))
            except ValueError:
                raise HTTPException(400, "允许模型列表无效") from None
            if updated is None:
                found = next((item for item in store.list() if item["id"] == member), None)
                if found is None:
                    raise HTTPException(404, "邀请不存在")
                updated = found
            updated["allowed_models"] = allowed
        if updated is None:
            raise HTTPException(400, "未提供有效的更新参数")
        return updated

    _mount_owner_admin(app, store)

    @app.delete("/admin/members/{member}")
    async def revoke(member: str):
        store.revoke(member)
        cancel_member(member)
        await prune_role(member)
        return {"ok": True}


def create_hotspot(
    root: Path = ROOT,
    source_home: Path | None = None,
    port: int = 8322,
    *,
    auth=None,
    transport=None,
    task_runner=stream_codex,
):
    root = root.resolve()
    store = HotspotStore(root)
    secret = owner_token(root)
    auth = auth or SubscriptionAuth(
        source_home or Path(os.environ.get("CODEX_HOME", str(Path.home() / ".codex")))
    )
    roles: dict[str, tuple[Any, Any]] = {}
    retired_handlers: list[Any] = []
    active: set[tuple[str, asyncio.Task[Any] | None]] = set()
    slots = SlotPool(limit=2)
    model_cache = ModelListCache()

    @contextlib.asynccontextmanager
    async def lifespan(hotspot_app: FastAPI):
        async def watch():
            while True:
                has_inflight = bool(active) or any(
                    bool(executor.running) for _, executor in list(roles.values())
                )
                await asyncio.sleep(0.25 if has_inflight else 1.0)
                if not active and not any(executor.running for _, executor in roles.values()):
                    continue
                for member_id, task in list(active):
                    if task is not None and not store.active(member_id):
                        task.cancel()
                for member_id, (_, executor) in list(roles.items()):
                    if executor.running and not store.active(member_id):
                        for task in list(executor.running.values()):
                            if not task.cancelling():
                                task.cancel()

        hotspot_app.state.http_client = build_shared_client(transport)
        watch_task = asyncio.create_task(watch())
        hotspot_app.state.watch = watch_task
        try:
            yield
        finally:
            watch_task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await watch_task
            for _, task in list(active):
                if task is not None:
                    task.cancel()
            for subapp, executor in list(roles.values()):
                for task in list(executor.running.values()):
                    task.cancel()
                await subapp.state.a2a_handler.aclose()
            for handler in retired_handlers:
                with contextlib.suppress(Exception):
                    await handler.aclose()
            http_client = getattr(hotspot_app.state, "http_client", None)
            if http_client is not None:
                await http_client.aclose()

    app = FastAPI(title="Echo AI Hotspot", lifespan=lifespan)

    async def check(request: Request, *, reserve: bool = False, body_digest: str = ""):
        header = request.headers.get("authorization", "")
        token = header.removeprefix("Bearer ") if header.startswith("Bearer ") else ""
        request_key = request.headers.get("idempotency-key", "") if body_digest else ""
        if request_key and (
            len(request_key) > 200
            or not request_key.isascii()
            or any(not 33 <= ord(c) <= 126 for c in request_key)
        ):
            raise HTTPException(400, "Idempotency-Key 必须为 1 到 200 个可见 ASCII 字符")
        return store.authorize(
            token, reserve=reserve, request_key=request_key, body_digest=body_digest
        )

    def ensure_role(member: str) -> None:
        _build_role_subapp(
            app=app,
            root=root,
            port=port,
            store=store,
            auth=auth,
            task_runner=task_runner,
            slots=slots,
            roles=roles,
            member=member,
        )

    for member in store.list():
        if not member["revoked"]:
            ensure_role(str(member["id"]))

    _install_access_middleware(
        app,
        secret=secret,
        store=store,
        check=check,
        ensure_role=ensure_role,
    )

    @app.get("/health")
    def health():
        return {"service": "echo-codex-hotspot", "status": "ready"}

    def _cancel_all() -> None:
        for member_id in list(roles):
            _cancel_member_tasks(member_id, active, roles)

    _register_admin_routes(
        app=app,
        store=store,
        auth=auth,
        port=port,
        model_cache=model_cache,
        ensure_role=ensure_role,
        cancel_member=lambda member_id: _cancel_member_tasks(member_id, active, roles),
        cancel_all=_cancel_all,
        prune_role=lambda member_id: _prune_revoked_role(app, roles, retired_handlers, member_id),
    )

    @app.get("/v1/models")
    async def models():
        try:
            return await model_cache.get_envelope(auth)
        except Exception:
            raise HTTPException(502, "无法读取本机 Codex 模型列表") from None

    @app.post("/v1/responses")
    async def responses(request: Request):
        return await handle_responses_request(
            request=request,
            app=app,
            store=store,
            auth=auth,
            transport=transport,
            slots=slots,
            active=active,
            check=check,
            bounded_body=bounded_body,
        )

    app.state.store = store
    return app


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=hotspot_port())
    parser.add_argument("--data-dir", type=Path, default=ROOT)
    parser.add_argument("--codex-home", type=Path)
    args = parser.parse_args()
    import uvicorn

    uvicorn.run(
        create_hotspot(args.data_dir, args.codex_home, args.port),
        host="127.0.0.1",
        port=args.port,
        access_log=False,
    )


if __name__ == "__main__":
    main()
