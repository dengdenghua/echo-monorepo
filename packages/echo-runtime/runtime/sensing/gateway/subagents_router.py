"""Subagent FastAPI router.

This router exposes Claude-style subagent definitions and a direct dispatch
endpoint. It deliberately does not touch the SkillRegistry.
"""

from __future__ import annotations

import asyncio
import contextlib
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from uuid import uuid4

from pydantic import BaseModel, ConfigDict

try:
    from fastapi import APIRouter, HTTPException, Query, Request
    from fastapi.responses import StreamingResponse

    FASTAPI_AVAILABLE = True
except ImportError:  # pragma: no cover
    FASTAPI_AVAILABLE = False
    APIRouter = None  # type: ignore[assignment,misc]
    HTTPException = None  # type: ignore[assignment,misc]
    Query = None  # type: ignore[assignment,misc]
    Request = None  # type: ignore[assignment,misc]
    StreamingResponse = None  # type: ignore[assignment,misc]

from runtime.sensing._fastapi_guard import require_fastapi


class SubagentDispatchRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    subagent_type: str | None = None
    name: str | None = None
    prompt: str
    context: dict[str, Any] | None = None
    timeout_s: int = 300
    # Optional thread anchor for per-role memory continuity. When set,
    # the second call with the same (thread_id, subagent_type) sees the
    # first call's prompt + output rendered as a "Prior turns" prefix.
    # Leave empty for stateless calls (default).
    thread_id: str | None = None
    turn_id: str | None = None
    run_id: str | None = None
    trace_id: str | None = None
    parent_task_id: str | None = None
    source: str | None = None
    # When True (default), inject prior subagent turns for this thread.
    # Set to False to force a fresh single-shot call without history.
    share_history: bool = True
    # Per-call tool whitelist override. Each name is added to the role's
    # default tool_allowlist for THIS call only. Common use:
    #   {"extra_tools": ["read_file", "list_cwd"]} so a researcher can
    #   also read local docs in addition to its default web tools.
    # Use "tool_allowlist_mode": "all" to grant the full sub-agent
    # tool catalog (caller is asserting it trusts the role for this turn).
    extra_tools: list[str] | None = None
    # Capabilities the chosen subagent must declare before any runner
    # work starts; a missing one fails the dispatch loudly (dsh
    # fail-loud rule) instead of being accepted-then-ignored.
    requires_capabilities: list[str] | None = None
    # Durable subagent session to continue (dsh continuable). When set,
    # the prior transcript is injected and the new turn appends to the same
    # session; unknown session ids fail loudly before any runner work.
    continue_session_id: str | None = None
    # Explicit file contracts are resolved against the host-owned task scope.
    # ``isolate`` gives a writer a private Git worktree and returns a candidate
    # patch; the direct API never applies that patch implicitly.
    isolate: bool = False
    input_files: list[str] | None = None
    output_files: list[str] | None = None
    output_schema: dict[str, Any] | None = None
    schema_max_retries: int = 1


_MIN_DISPATCH_TIMEOUT_S = 1
_MAX_DISPATCH_TIMEOUT_S = 900
_SUBAGENT_BUS_QUEUE_MAX = 256
_SUBAGENT_BUS_REPLAY_MAX = 500


def _bounded_dispatch_timeout(value: Any) -> int:
    try:
        timeout = int(value)
    except (TypeError, ValueError):
        timeout = 300
    return max(_MIN_DISPATCH_TIMEOUT_S, min(_MAX_DISPATCH_TIMEOUT_S, timeout))


def resolve_thread_dispatch_workspace(
    workspace_root: Any,
    *,
    thread_id: str,
    actor: str | None,
    tenant_id: str | None,
    thread_store: Any,
    require_auth: bool,
    allow_local_workspace_access: bool,
) -> Path | None:
    """Verify thread ownership and resolve the server-owned workspace path."""
    cleaned_thread = str(thread_id or "").strip()
    if not cleaned_thread:
        if require_auth:
            raise HTTPException(400, "thread_id is required")
        return Path(workspace_root) if workspace_root is not None else None
    try:
        from runtime.memory.threads.event_log import validate_thread_id

        cleaned_thread = validate_thread_id(cleaned_thread)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc

    if not require_auth:
        if thread_store is not None and hasattr(thread_store, "get"):
            thread = thread_store.get(cleaned_thread)
            raw_meta = thread.get("metadata") if isinstance(thread, dict) else None
            meta = raw_meta if isinstance(raw_meta, dict) else {}
            raw_ws = str(meta.get("workspace_path") or "").strip()
            if raw_ws:
                with contextlib.suppress(OSError, RuntimeError, ValueError):
                    candidate = Path(raw_ws).expanduser().resolve(strict=False)
                    if candidate.is_dir():
                        return candidate
        return Path(workspace_root) if workspace_root is not None else None

    if not actor or not tenant_id:
        raise HTTPException(401, "authentication required")
    if thread_store is None or not hasattr(thread_store, "get"):
        raise HTTPException(503, "thread ownership store unavailable")
    thread = thread_store.get(cleaned_thread)
    raw_metadata = thread.get("metadata") if isinstance(thread, dict) else None
    metadata = raw_metadata if isinstance(raw_metadata, dict) else {}
    if metadata.get("owner_actor_id") != actor or metadata.get("tenant_id") != tenant_id:
        raise HTTPException(404, f"thread not found: {cleaned_thread}")

    from runtime.sensing.gateway.thread_workspace import (
        ensure_managed_thread_workspace,
        verified_managed_workspace,
    )

    workspace = verified_managed_workspace(
        workspace_root,
        thread_id=cleaned_thread,
        metadata=metadata,
    )
    if workspace is None and allow_local_workspace_access:
        raw_ws = str(metadata.get("workspace_path") or "").strip()
        if raw_ws:
            with contextlib.suppress(OSError, RuntimeError, ValueError):
                candidate = Path(raw_ws).expanduser().resolve(strict=False)
                if candidate.is_dir():
                    workspace = candidate
        if workspace is None and workspace_root is not None:
            with contextlib.suppress(RuntimeError, PermissionError, OSError):
                workspace = ensure_managed_thread_workspace(
                    workspace_root,
                    thread_id=cleaned_thread,
                    actor_id=actor,
                    tenant_id=tenant_id,
                    store=thread_store,
                )
    if workspace is None:
        raise HTTPException(409, "verified managed thread workspace required")
    return workspace


def build_host_dispatch_session(
    *,
    thread_id: str,
    goal: str,
    timeout_s: int,
    actor: str | None,
    tenant_id: str | None,
    require_auth: bool,
    logs_root: Any = None,
    runtime_metadata: dict[str, Any] | None = None,
    source: str = "subagents_http_dispatch",
) -> tuple[Any, str]:
    """Create the immutable host execution Session shared across direct & session routes."""
    from runtime.execution.artifact_contracts import HandoffRecorder
    from runtime.execution.host_boundary import create_host_execution_boundary

    raw_thread_id = str(thread_id or "").strip()
    resolved_thread_id = raw_thread_id or f"direct-{uuid4().hex}"
    if raw_thread_id:
        try:
            from runtime.memory.threads.event_log import validate_thread_id

            resolved_thread_id = validate_thread_id(raw_thread_id)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc

    task_id = f"direct-{uuid4().hex}"
    metadata = dict(runtime_metadata) if isinstance(runtime_metadata, dict) else {}
    metadata["source"] = source
    if require_auth:
        metadata["mode"] = "code"

    recorder = None
    if logs_root is not None:
        from runtime.memory.threads.event_log import EventLog, thread_log_path

        log = EventLog(thread_log_path(logs_root, resolved_thread_id))

        def read_handoffs() -> tuple[dict[str, Any], ...]:
            return tuple(
                dict(event.payload)
                for event in log.iter_events()
                if event.event == "execution_handoff" and event.thread_id == resolved_thread_id
            )

        def write_handoff(receipt: dict[str, Any]) -> None:
            log.execution_handoff(resolved_thread_id, task_id, receipt)

        recorder = HandoffRecorder(write_handoff, read_handoffs)

    norm_actor = str(actor or "").strip() or None
    norm_tenant = str(tenant_id or "").strip() or None
    if norm_actor and not norm_tenant:
        norm_tenant = f"legacy:{norm_actor}"

    boundary = create_host_execution_boundary(
        task_id=task_id,
        thread_id=resolved_thread_id,
        goal=goal,
        timeout_s=float(timeout_s),
        actor_id=norm_actor,
        tenant_id=norm_tenant,
        metadata=metadata,
        handoff_recorder=recorder,
    )
    return boundary.session, task_id


def _dispatch_context_from_body(body: SubagentDispatchRequest) -> dict[str, Any]:
    ctx = dict(body.context or {})
    for field_name in (
        "thread_id",
        "turn_id",
        "run_id",
        "trace_id",
        "parent_task_id",
        "source",
    ):
        value = getattr(body, field_name, None)
        if isinstance(value, str) and value.strip():
            ctx.setdefault(field_name, value.strip())
    ctx.setdefault("share_history", body.share_history)
    if body.extra_tools:
        ctx.setdefault("extra_tools", body.extra_tools)
    return ctx


def _put_bounded_bus_event(queue: Any, event: dict[str, Any]) -> None:
    """Keep a slow SSE consumer bounded, retaining the newest lifecycle data."""
    if queue.full():
        with contextlib.suppress(Exception):
            queue.get_nowait()
    with contextlib.suppress(Exception):
        queue.put_nowait(event)


@dataclass(frozen=True, slots=True)
class _SubagentDeps:
    registry: Any = None
    thread_store: Any = None
    workspace_root: Any = None
    logs_root: Any = None
    identity_store: Any = None
    require_auth: bool = False
    allow_local_workspace_access: bool = False
    jwt_secret: str | None = None
    jwt_issuer: str | None = None
    jwt_audience: str | None = None


def _auth(deps: _SubagentDeps, request: Any) -> str | None:
    from .openai_gateway_router import _resolve_actor

    return _resolve_actor(
        request,
        deps.identity_store,
        deps.require_auth,
        jwt_secret=deps.jwt_secret,
        jwt_issuer=deps.jwt_issuer,
        jwt_audience=deps.jwt_audience,
    )


def _require_root_thread_access(
    deps: _SubagentDeps,
    request: Any,
    root_thread_id: str,
) -> None:
    actor = _auth(deps, request)
    if not deps.require_auth:
        return
    principal = getattr(getattr(request, "state", None), "principal", None)
    if not actor or principal is None:
        raise HTTPException(401, "authentication required")
    if deps.thread_store is None:
        raise HTTPException(503, "thread ownership store unavailable")
    thread = None
    if hasattr(deps.thread_store, "get"):
        thread = deps.thread_store.get(root_thread_id)
    if thread is None and hasattr(deps.thread_store, "get_state"):
        thread = deps.thread_store.get_state(root_thread_id)
    if not isinstance(thread, dict):
        raise HTTPException(404, f"thread not found: {root_thread_id}")
    raw_metadata = thread.get("metadata")
    metadata = raw_metadata if isinstance(raw_metadata, dict) else {}
    owner = metadata.get("owner_actor_id") or metadata.get("actor_id")
    privileged = bool(principal.roles.intersection({"admin", "operator"}))
    if owner != actor and not privileged:
        raise HTTPException(404, f"thread not found: {root_thread_id}")
    if privileged:
        return
    stored_tenant = str(metadata.get("tenant_id") or "").strip()
    principal_tenant = str(getattr(principal, "tenant_id", "") or "").strip()
    if (
        principal_tenant
        and not principal_tenant.startswith("legacy:")
        and stored_tenant != principal_tenant
    ):
        raise HTTPException(404, f"thread not found: {root_thread_id}")
    if principal_tenant and stored_tenant and stored_tenant != principal_tenant:
        raise HTTPException(404, f"thread not found: {root_thread_id}")


def _authenticated_dispatch_context(
    deps: _SubagentDeps,
    request: Any,
    body: SubagentDispatchRequest,
) -> tuple[dict[str, Any], str | None, Any]:
    """Resolve direct-dispatch execution authority from the owned thread.

    Anonymous local mode retains the legacy caller-selected context. In
    authenticated mode, the thread id is mandatory and the principal,
    workspace and tool policy are all server-owned.
    """
    actor = _auth(deps, request)
    if not deps.require_auth:
        return _dispatch_context_from_body(body), None, None
    principal = getattr(getattr(request, "state", None), "principal", None)
    if not actor or principal is None:
        raise HTTPException(401, "authentication required")
    tenant_id = str(getattr(principal, "tenant_id", "") or "").strip()
    thread_id = str(body.thread_id or "").strip()
    workspace = resolve_thread_dispatch_workspace(
        deps.workspace_root,
        thread_id=thread_id,
        actor=actor,
        tenant_id=tenant_id,
        thread_store=deps.thread_store,
        require_auth=True,
        allow_local_workspace_access=deps.allow_local_workspace_access,
    )
    assert workspace is not None

    from runtime.sensing.gateway.thread_workspace import (
        PROTECTED_WORKSPACE_METADATA_KEYS,
    )

    context = _dispatch_context_from_body(body)
    untrusted_keys = {
        *PROTECTED_WORKSPACE_METADATA_KEYS,
        "workspace",
        "sandbox_dir",
        "locked_write_root",
        "_locked_write_root",
        "allowed_paths",
        "tool_allowlist",
        "tool_allowlist_mode",
        "allowed_tools",
        "tools",
        "extra_tool_allowlist",
        "extra_tools",
        "extra_skills",
        "actor",
        "actor_id",
        "owner_actor_id",
        "tenant_id",
        "caller_thread_id",
    }
    for key in untrusted_keys:
        context.pop(key, None)
    raw_runtime_metadata = context.get("runtime_session_metadata")
    runtime_metadata = dict(raw_runtime_metadata) if isinstance(raw_runtime_metadata, dict) else {}
    for key in untrusted_keys:
        runtime_metadata.pop(key, None)
    workspace_str = str(workspace)
    runtime_metadata.update(
        {
            "thread_id": thread_id,
            "workspace_path": workspace_str,
            "_locked_write_root": workspace_str,
            "_artifact_output_root": str(workspace / "output" / "final"),
            "owner_actor_id": actor,
            "tenant_id": tenant_id,
        }
    )
    context.update(
        {
            "thread_id": thread_id,
            "caller_thread_id": thread_id,
            "actor": actor,
            "actor_id": actor,
            "owner_actor_id": actor,
            "tenant_id": tenant_id,
            "workspace_path": workspace_str,
            "_locked_write_root": workspace_str,
            # A client cannot promote a direct HTTP dispatch to the full
            # catalog. The selected role's server-defined allowlist is the
            # only positive tool grant.
            "tool_allowlist_mode": "role",
            "runtime_session_metadata": runtime_metadata,
        }
    )
    return context, workspace_str, principal


def _host_dispatch_session(
    deps: _SubagentDeps,
    context: dict[str, Any],
    body: SubagentDispatchRequest,
    *,
    timeout_s: int,
    principal: Any,
) -> Any:
    """Create the immutable host task used by both direct dispatch routes."""
    actor = str(getattr(principal, "actor_id", "") or "").strip() or None
    tenant = str(getattr(principal, "tenant_id", "") or "").strip() or None
    raw_thread_id = str(context.get("thread_id") or body.thread_id or "").strip()
    raw_metadata = context.get("runtime_session_metadata")
    runtime_meta = raw_metadata if isinstance(raw_metadata, dict) else None
    host_session, task_id = build_host_dispatch_session(
        thread_id=raw_thread_id,
        goal=body.prompt,
        timeout_s=timeout_s,
        actor=actor,
        tenant_id=tenant,
        require_auth=deps.require_auth,
        logs_root=deps.logs_root,
        runtime_metadata=runtime_meta,
        source="subagents_http_dispatch",
    )
    context["host_task_id"] = task_id
    return host_session


def _subagent_registry(deps: _SubagentDeps) -> Any:
    if deps.registry is not None:
        return deps.registry
    from runtime.execution.subagents import get_subagent_registry

    return get_subagent_registry()


async def _stream_dispatch_response(
    deps: _SubagentDeps,
    request: Request,
    body: SubagentDispatchRequest,
) -> Any:
    stream_ctx, workspace_path, principal = _authenticated_dispatch_context(deps, request, body)
    target = (body.subagent_type or body.name or "").strip()
    if not target:
        raise HTTPException(400, "subagent_type is required")
    if not body.prompt.strip():
        raise HTTPException(400, "prompt is required")

    import json
    import threading

    from runtime.execution.subagents import call_subagent

    timeout_s = _bounded_dispatch_timeout(body.timeout_s)
    host_session = _host_dispatch_session(
        deps,
        stream_ctx,
        body,
        timeout_s=timeout_s,
        principal=principal,
    )

    loop = asyncio.get_running_loop()
    event_queue: asyncio.Queue[dict[str, Any] | None] = asyncio.Queue(
        maxsize=1024,
    )

    def _put_event(item: dict[str, Any] | None, priority: bool) -> None:
        if priority and event_queue.full():
            with contextlib.suppress(asyncio.QueueEmpty):
                event_queue.get_nowait()
        with contextlib.suppress(asyncio.QueueFull):
            event_queue.put_nowait(item)

    def _enqueue(item: dict[str, Any] | None, *, priority: bool = False) -> None:
        if loop.is_closed():
            return
        with contextlib.suppress(RuntimeError):
            loop.call_soon_threadsafe(_put_event, item, priority)

    def _emitter(event: dict[str, Any]) -> None:
        # Drop on flood — preserves liveness over completeness.
        _enqueue(event, priority=False)

    def _runner() -> None:
        try:
            result = call_subagent(
                target,
                body.prompt,
                context=stream_ctx,
                timeout_s=timeout_s,
                timeout_seconds=float(timeout_s),
                workspace_path=workspace_path or "",
                session=host_session,
                isolate=body.isolate,
                input_files=body.input_files,
                output_files=body.output_files,
                output_schema=body.output_schema,
                schema_max_retries=max(0, min(3, int(body.schema_max_retries))),
                event_emitter=_emitter,
                requires_capabilities=body.requires_capabilities,
                continue_session_id=body.continue_session_id,
            )
            _enqueue({"type": "result", **result}, priority=True)
        except Exception as exc:  # noqa: BLE001 — surface as terminal event
            _enqueue(
                {
                    "type": "result",
                    "success": False,
                    "error": f"{type(exc).__name__}: {exc}",
                    "agent_id": target,
                },
                priority=True,
            )
        finally:
            _enqueue(None, priority=True)  # sentinel: stream done

    worker = threading.Thread(
        target=_runner,
        name=f"subagent-stream-{target}",
        daemon=True,
    )
    worker.start()

    async def _sse_iter() -> Any:
        """SSE event generator. Each event is one ``data: <json>\\n\\n`` block."""
        while True:
            if await request.is_disconnected():
                return
            try:
                event = await asyncio.wait_for(event_queue.get(), timeout=15.0)
            except TimeoutError:
                if await request.is_disconnected():
                    return
                yield ": keepalive\n\n"
                continue
            if event is None:
                yield 'data: {"type":"done"}\n\n'
                return
            try:
                payload = json.dumps(event, ensure_ascii=False)
            except (TypeError, ValueError):
                # Non-serializable event → emit a marker rather than crash
                payload = json.dumps(
                    {
                        "type": "error",
                        "error": "event-not-serializable",
                        "event_type": str(event.get("type", "unknown")),
                    }
                )
            yield f"data: {payload}\n\n"

    return StreamingResponse(
        _sse_iter(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",  # disable nginx buffering if proxied
        },
    )


def _register_subagent_catalog_routes(router: Any, deps: _SubagentDeps) -> None:
    @router.get("/api/subagents")
    def list_subagents(request: Request) -> dict[str, Any]:
        _auth(deps, request)  # AUTH-OK: actor-agnostic — subagent definitions are global
        reg = _subagent_registry(deps)
        items: list[dict[str, Any]] = []
        if reg is not None:
            items.extend(_with_market_identity(d.to_wire()) for d in reg.all())
        from runtime.execution.suckers.ephemeral_agents import BUILTIN_ROLES

        for role in BUILTIN_ROLES.values():
            items.append(
                _with_market_identity(
                    {
                        "name": role.id,
                        "description": role.description,
                        "tools": list(role.tool_allowlist),
                        "model": None,
                        "source_path": "",
                        "scope": "builtin",
                    }
                )
            )
        items.sort(key=lambda item: (item["scope"] != "project", item["name"]))
        return {"subagents": items}

    @router.get("/api/subagents/sessions")
    def list_subagent_sessions(
        request: Request,
        query: str = "",
        target: str = "",
        limit: int = 50,
    ) -> dict[str, Any]:
        """List durable sub-agent sessions as mention-autocomplete candidates.

        Backs the host's ``@session:<id>`` / ``@subagent:<id>`` autocomplete
        (dsh host candidate seam): returns the store's ranked candidates
        (``sessionId`` / ``label`` / ``createdAt``) filtered by an optional
        substring ``query``, excluding ``target``. ``limit`` is clamped to
        [1, 200]. Best-effort — an unavailable store returns an empty list.
        """
        actor = _auth(deps, request)
        principal = getattr(getattr(request, "state", None), "principal", None)
        if deps.require_auth:
            if not target.strip():
                raise HTTPException(400, "target thread is required")
            if not actor or principal is None:
                raise HTTPException(401, "authentication required")
            if deps.thread_store is None or not hasattr(deps.thread_store, "get"):
                raise HTTPException(503, "thread ownership store unavailable")
            thread = deps.thread_store.get(target.strip())
            raw_metadata = thread.get("metadata") if isinstance(thread, dict) else None
            metadata = raw_metadata if isinstance(raw_metadata, dict) else {}
            if (
                metadata.get("owner_actor_id") != actor
                or metadata.get("tenant_id") != principal.tenant_id
            ):
                raise HTTPException(404, f"thread not found: {target.strip()}")
        from runtime.execution.subagents.sessions import get_subagent_session_store

        store = get_subagent_session_store()
        if store is None:
            return {"candidates": []}
        try:
            limit_int = max(1, min(int(limit), 200))
        except (TypeError, ValueError):
            limit_int = 50
        candidates = store.list_reference_candidates(
            target_id=target or "",
            query=query or "",
            limit=limit_int,
            owner_actor_id=(actor if deps.require_auth else None),
            tenant_id=(
                principal.tenant_id if deps.require_auth and principal is not None else None
            ),
        )
        return {"candidates": candidates}

    @router.get("/api/subagents/{name}")
    def get_subagent(request: Request, name: str) -> dict[str, Any]:
        _auth(deps, request)  # AUTH-OK: actor-agnostic — subagent definitions are global
        reg = _subagent_registry(deps)
        if reg is not None and reg.has(name):
            return _with_market_identity(reg.get(name).to_wire(include_prompt=True))
        from runtime.execution.suckers.ephemeral_agents import BUILTIN_ROLES

        role = BUILTIN_ROLES.get(name)
        if role is None:
            raise HTTPException(404, f"subagent not found: {name}")
        return {
            "name": role.id,
            "description": role.description,
            "tools": list(role.tool_allowlist),
            "model": None,
            "source_path": "",
            "scope": "builtin",
            "system_prompt": role.system_prompt,
        }


def _register_subagent_dispatch_routes(router: Any, deps: _SubagentDeps) -> None:
    @router.post("/api/subagents/dispatch")
    def dispatch_subagent(request: Request, body: SubagentDispatchRequest) -> dict[str, Any]:
        ctx, workspace_path, principal = _authenticated_dispatch_context(deps, request, body)
        target = (body.subagent_type or body.name or "").strip()
        if not target:
            raise HTTPException(400, "subagent_type is required")
        if not body.prompt.strip():
            raise HTTPException(400, "prompt is required")
        from runtime.execution.subagents import call_subagent

        timeout_s = _bounded_dispatch_timeout(body.timeout_s)
        host_session = _host_dispatch_session(
            deps,
            ctx,
            body,
            timeout_s=timeout_s,
            principal=principal,
        )
        result = call_subagent(
            target,
            body.prompt,
            context=ctx,
            timeout_s=timeout_s,
            timeout_seconds=float(timeout_s),
            workspace_path=workspace_path or "",
            session=host_session,
            isolate=body.isolate,
            input_files=body.input_files,
            output_files=body.output_files,
            output_schema=body.output_schema,
            schema_max_retries=max(0, min(3, int(body.schema_max_retries))),
            requires_capabilities=body.requires_capabilities,
            continue_session_id=body.continue_session_id,
        )
        if not result.get("success"):
            raise HTTPException(400, result.get("error") or "subagent failed")
        return result

    @router.post("/api/subagents/dispatch/stream")
    async def dispatch_subagent_stream(
        request: Request,
        body: SubagentDispatchRequest,
    ) -> Any:
        """SSE-streaming variant of /api/subagents/dispatch.

        Emits events in real time so the caller (frontend cowork pane,
        CLI, or another agent) can render the subagent's progress
        instead of waiting for the final JSON. Event shape mirrors the
        in-memory event_emitter used by the team-runner path.

        Event types streamed:
          - subagent_spawned   : {agent_id, role, codename, avatar, ...}
          - sub_text_delta     : {agent_id, round, delta}
          - sub_tool_start     : {agent_id, round, skill, tool_call_id, args_preview}
          - sub_tool_end       : {agent_id, round, skill, status, duration_ms}
          - subagent_finished  : {agent_id, ok, duration_s, iteration_count, ...}
          - result             : {success, output, error, ...}  (terminal, with full payload)

        The terminal ``result`` event always fires last so consumers can
        treat it as the canonical end-of-stream marker.
        """
        return await _stream_dispatch_response(deps, request, body)

    @router.get("/api/subagents/stream/{root_thread_id}")
    async def _subagents_bus_stream(
        request: Request,
        root_thread_id: str,
        after_seq: int = Query(0, ge=0),
        limit: int | None = Query(None, ge=1, le=_SUBAGENT_BUS_REPLAY_MAX),
    ) -> Any:
        """Live SSE stream of the typed sub-agent event bus for a root thread.

        Replays events after ``after_seq`` (0 = whole buffer), then pushes new
        events as they land. The Workbench subscribes here for an independent,
        full-fidelity stream of a sub-agent run. Pass ``limit`` for a bounded
        snapshot instead of a long-lived subscription.
        """
        _require_root_thread_access(deps, request, root_thread_id)
        return _subagent_bus_endpoint(root_thread_id, after_seq, limit)


def create_subagents_router(
    *,
    registry: Any = None,
    thread_store: Any = None,
    workspace_root: Any = None,
    logs_root: Any = None,
    identity_store: Any = None,
    require_auth: bool = False,
    allow_local_workspace_access: bool = False,
    jwt_secret: str | None = None,
    jwt_issuer: str | None = None,
    jwt_audience: str | None = None,
) -> Any:
    require_fastapi(__name__)

    deps = _SubagentDeps(
        registry=registry,
        thread_store=thread_store,
        workspace_root=workspace_root,
        logs_root=logs_root,
        identity_store=identity_store,
        require_auth=require_auth,
        allow_local_workspace_access=allow_local_workspace_access,
        jwt_secret=jwt_secret,
        jwt_issuer=jwt_issuer,
        jwt_audience=jwt_audience,
    )
    router = APIRouter(tags=["subagents"])
    _register_subagent_catalog_routes(router, deps)
    _register_subagent_dispatch_routes(router, deps)
    return router


def _with_market_identity(item: dict[str, Any]) -> dict[str, Any]:
    """给子 agent 条目补上角色市场的职位与头像（不另造身份）。"""
    if item.get("display_name") and item.get("avatar_url"):
        item.setdefault("identity_source", "definition")
        return item
    try:
        from runtime.execution.subagents.market_bridge import (
            resolve_market_identity,
        )

        identity = resolve_market_identity(str(item.get("name") or ""))
    except Exception:  # noqa: BLE001 — identity is best-effort decoration
        return item
    if identity is None:
        item.setdefault("identity_source", "builtin")
        return item
    item.setdefault("display_name", identity.display_name)
    item.setdefault("avatar_url", identity.avatar_url)
    item["market_agent_id"] = identity.agent_id
    item["identity_source"] = "agent-market"
    return item


async def _subagent_bus_sse(
    root_thread_id: str,
    after_seq: int,
    limit: int | None,
) -> Any:
    """Generator: replay bus history, then live-stream new events.

    ``limit`` (when set) turns this into a snapshot: it yields at most
    ``limit`` replayed events then signals ``done`` and returns — no
    long-lived subscription. Useful for late UIs and for tests.
    """
    import asyncio
    import json

    from runtime.execution.subagents.event_bus import get_bus

    bus = get_bus(root_thread_id)
    if bus is None:
        yield 'data: {"type":"done"}\n\n'
        return

    for emitted, event in enumerate(bus.replay(after_seq=after_seq)):
        if limit is not None and emitted >= limit:
            break
        try:
            payload = json.dumps(event, ensure_ascii=False)
        except (TypeError, ValueError):
            payload = json.dumps({"type": "error", "error": "not-serializable"})
        yield f"data: {payload}\n\n"

    if limit is not None:
        yield 'data: {"type":"done"}\n\n'
        return

    loop = asyncio.get_running_loop()
    # ``None`` is the shutdown sentinel, so the live queue is widened relative to
    # the replay events above. Keep the streamed value in its own name: reusing
    # ``event`` from the replay loop would pin it to the narrower ``dict[str, Any]``.
    queue: asyncio.Queue[dict[str, Any] | None] = asyncio.Queue(maxsize=_SUBAGENT_BUS_QUEUE_MAX)

    def _on_event(event: dict[str, Any]) -> None:
        with contextlib.suppress(RuntimeError):
            loop.call_soon_threadsafe(_put_bounded_bus_event, queue, event)

    unsubscribe = bus.subscribe(_on_event)
    try:
        yield 'data: {"type":"subscribed"}\n\n'
        while True:
            try:
                live_event = await asyncio.wait_for(queue.get(), timeout=15.0)
            except TimeoutError:
                yield ": keepalive\n\n"
                continue
            if live_event is None:
                break
            try:
                payload = json.dumps(live_event, ensure_ascii=False)
            except (TypeError, ValueError):
                payload = json.dumps({"type": "error", "error": "not-serializable"})
            yield f"data: {payload}\n\n"
    finally:
        unsubscribe()


def _subagent_bus_endpoint(
    root_thread_id: str,
    after_seq: int,
    limit: int | None,
) -> Any:
    """SSE endpoint for the typed sub-agent event bus."""
    return StreamingResponse(
        _subagent_bus_sse(root_thread_id, after_seq, limit),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",  # disable nginx buffering if proxied
        },
    )


__all__ = ["SubagentDispatchRequest", "create_subagents_router"]
