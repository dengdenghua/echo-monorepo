"""Subagent management FastAPI router (CRUD, session continuation & governance)."""

from __future__ import annotations

from collections.abc import Callable
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

try:
    from fastapi import APIRouter, HTTPException, Query, Request

    FASTAPI_AVAILABLE = True
except ImportError:  # pragma: no cover
    FASTAPI_AVAILABLE = False
    APIRouter = None  # type: ignore[assignment,misc]
    HTTPException = None  # type: ignore[assignment,misc]
    Query = None  # type: ignore[assignment,misc]
    Request = None  # type: ignore[assignment,misc]

from runtime.sensing._fastapi_guard import require_fastapi


class SubagentDefinitionUpsertRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    name: str
    description: str = ""
    system_prompt: str
    tools: list[str] = Field(default_factory=list)
    model: str | None = None
    backend: str | None = None
    capabilities: list[str] = Field(default_factory=list)
    display_name: str = ""
    scope: Literal["project", "user"] = "project"


class SubagentSessionMessageRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    prompt: str
    timeout_s: int = 300
    isolate: bool = False
    extra_tools: list[str] | None = None
    output_schema: dict[str, Any] | None = None


class ResetGovernanceBreakerRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    root_id: str


def _resolve_live_registry(registry: Any) -> Any:
    if registry is not None:
        return registry
    from runtime.execution.subagents import (
        SubagentRegistry,
        get_subagent_registry,
        set_subagent_registry,
    )

    live = get_subagent_registry()
    if live is None:
        live = SubagentRegistry()
        set_subagent_registry(live)
    return live


def _register_definition_routes(
    router: Any,
    registry: Any,
    project_root: Path | None,
    user_home: Path | None,
    auth_fn: Callable[[Request], str | None],
    require_auth: bool,
) -> None:
    def _save_definition(name: str, body: SubagentDefinitionUpsertRequest) -> dict[str, Any]:
        from runtime.execution.subagents import (
            SubagentDefinition,
            save_subagent_file,
            validate_subagent_name,
        )

        try:
            safe_name = validate_subagent_name(name)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        prompt_text = str(body.system_prompt or "").strip()
        if not prompt_text:
            raise HTTPException(400, "system_prompt is required")
        definition = SubagentDefinition(
            name=safe_name,
            description=str(body.description or "").strip(),
            system_prompt=prompt_text,
            tools=tuple(t.strip() for t in body.tools if str(t).strip()),
            model=body.model.strip() if body.model and body.model.strip() else None,
            backend=body.backend.strip() if body.backend and body.backend.strip() else None,
            scope=body.scope,
            capabilities=tuple(c.strip().lower() for c in body.capabilities if str(c).strip()),
            display_name=str(body.display_name or "").strip(),
        )
        saved = save_subagent_file(definition, project_root=project_root, user_home=user_home)
        _resolve_live_registry(registry).register(saved)
        return {"ok": True, "subagent": saved.to_wire(include_prompt=True)}

    @router.post("/api/subagents")
    def create_subagent_def(
        request: Request, body: SubagentDefinitionUpsertRequest
    ) -> dict[str, Any]:
        actor = auth_fn(request)
        if require_auth and not actor:
            raise HTTPException(401, "authentication required")
        return _save_definition(body.name, body)

    @router.put("/api/subagents/{name}")
    def update_subagent_def(
        request: Request, name: str, body: SubagentDefinitionUpsertRequest
    ) -> dict[str, Any]:
        actor = auth_fn(request)
        if require_auth and not actor:
            raise HTTPException(401, "authentication required")
        return _save_definition(name, body)

    @router.delete("/api/subagents/{name}")
    def delete_subagent_def(
        request: Request,
        name: str,
        scope: Literal["project", "user"] = Query("project"),
    ) -> dict[str, Any]:
        actor = auth_fn(request)
        if require_auth and not actor:
            raise HTTPException(401, "authentication required")
        from runtime.execution.subagents import delete_subagent_file, validate_subagent_name

        try:
            safe_name = validate_subagent_name(name)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        reg = _resolve_live_registry(registry)
        deleted_file = delete_subagent_file(
            safe_name, scope=scope, project_root=project_root, user_home=user_home
        )
        unregistered = reg.unregister(safe_name) if reg is not None else False
        if not deleted_file and not unregistered:
            raise HTTPException(404, f"subagent not found: {safe_name}")
        return {"ok": True, "name": safe_name, "scope": scope}


def _register_governance_routes(
    router: Any,
    auth_fn: Callable[[Request], str | None],
    require_auth: bool,
) -> None:
    @router.get("/api/subagents/governance")
    def get_subagent_governance(request: Request, limit: int = 50) -> dict[str, Any]:
        actor = auth_fn(request)
        if require_auth and not actor:
            raise HTTPException(401, "authentication required")
        from runtime.execution.subagents import runtime_slot_summary
        from runtime.execution.subagents.governance import (
            governance_store,
            root_cost_limit_usd,
            root_token_limit,
        )

        return {
            "slots": runtime_slot_summary(),
            "roots": governance_store().list_roots(limit=limit),
            "limits": {
                "token_limit": root_token_limit(),
                "cost_limit_usd": root_cost_limit_usd(),
            },
        }

    @router.post("/api/subagents/governance/reset")
    def reset_subagent_breaker(
        request: Request, body: ResetGovernanceBreakerRequest
    ) -> dict[str, Any]:
        actor = auth_fn(request)
        if require_auth and not actor:
            raise HTTPException(401, "authentication required")
        root_id = str(body.root_id or "").strip()
        if not root_id:
            raise HTTPException(400, "root_id is required")
        from runtime.execution.subagents.governance import governance_store

        return {"ok": True, "root": governance_store().reset_breaker(root_id)}


def _register_session_mgmt_routes(
    router: Any,
    workspace_root: Path | None,
    auth_fn: Callable[[Request], str | None],
    require_auth: bool,
    thread_store: Any = None,
    logs_root: Any = None,
    allow_local_workspace_access: bool = False,
) -> None:
    def _owner_scope(request: Request) -> tuple[str | None, str | None]:
        actor = auth_fn(request)
        principal = getattr(getattr(request, "state", None), "principal", None)
        if require_auth:
            if not actor or principal is None:
                raise HTTPException(401, "authentication required")
            return actor, str(getattr(principal, "tenant_id", "") or "")
        return None, None

    @router.get("/api/subagents/sessions/list")
    def list_subagent_session_summaries(
        request: Request,
        query: str = "",
        limit: int = 50,
    ) -> dict[str, Any]:
        owner_actor_id, tenant_id = _owner_scope(request)
        from runtime.execution.subagents.sessions import get_subagent_session_store

        store = get_subagent_session_store()
        if store is None:
            return {"sessions": []}
        return {
            "sessions": store.list_sessions(
                owner_actor_id=owner_actor_id,
                tenant_id=tenant_id,
                query=query,
                limit=limit,
            )
        }

    @router.get("/api/subagents/sessions/{session_id}")
    def get_subagent_session_detail(request: Request, session_id: str) -> dict[str, Any]:
        owner_actor_id, tenant_id = _owner_scope(request)
        from runtime.execution.subagents.sessions import get_subagent_session_store

        store = get_subagent_session_store()
        session = (
            store.get(session_id, owner_actor_id=owner_actor_id, tenant_id=tenant_id)
            if store is not None
            else None
        )
        if session is None:
            raise HTTPException(404, f"subagent session not found: {session_id}")
        return {
            "session": session.to_dict(),
            "compaction": store.compaction_stats(session) if store is not None else {},
        }

    @router.post("/api/subagents/sessions/{session_id}/message")
    def continue_subagent_session(
        request: Request,
        session_id: str,
        body: SubagentSessionMessageRequest,
    ) -> dict[str, Any]:
        owner_actor_id, tenant_id = _owner_scope(request)
        prompt_text = str(body.prompt or "").strip()
        if not prompt_text:
            raise HTTPException(400, "prompt is required")
        from runtime.execution.subagents import call_subagent
        from runtime.execution.subagents.sessions import get_subagent_session_store

        store = get_subagent_session_store()
        session = (
            store.get(session_id, owner_actor_id=owner_actor_id, tenant_id=tenant_id)
            if store is not None
            else None
        )
        if session is None:
            raise HTTPException(404, f"subagent session not found: {session_id}")
        from runtime.sensing.gateway.subagents_router import (
            build_host_dispatch_session,
            resolve_thread_dispatch_workspace,
        )

        timeout_s = max(1, min(int(body.timeout_s), 900))
        resolved_workspace = resolve_thread_dispatch_workspace(
            workspace_root,
            thread_id=session.thread_id,
            actor=owner_actor_id,
            tenant_id=tenant_id,
            thread_store=thread_store,
            require_auth=require_auth,
            allow_local_workspace_access=allow_local_workspace_access,
        )
        ws_str = str(resolved_workspace) if resolved_workspace is not None else ""
        runtime_metadata: dict[str, Any] = {
            **({"thread_id": session.thread_id} if session.thread_id else {}),
            **({"workspace_path": ws_str, "_locked_write_root": ws_str} if ws_str else {}),
            **(
                {"_artifact_output_root": str(resolved_workspace / "output" / "final")}
                if resolved_workspace is not None
                else {}
            ),
            **({"owner_actor_id": owner_actor_id} if owner_actor_id else {}),
            **({"tenant_id": tenant_id} if tenant_id else {}),
        }
        host_session, host_task_id = build_host_dispatch_session(
            thread_id=session.thread_id,
            goal=prompt_text,
            timeout_s=timeout_s,
            actor=owner_actor_id,
            tenant_id=tenant_id,
            require_auth=require_auth,
            logs_root=logs_root,
            runtime_metadata=runtime_metadata,
            source="subagents_session_message",
        )
        ctx: dict[str, Any] = {
            "share_history": True,
            "host_task_id": host_task_id,
            "runtime_session_metadata": runtime_metadata,
            **(
                {"thread_id": session.thread_id, "caller_thread_id": session.thread_id}
                if session.thread_id
                else {}
            ),
            **({"extra_tools": body.extra_tools} if body.extra_tools else {}),
            **(
                {
                    "owner_actor_id": owner_actor_id,
                    "actor": owner_actor_id,
                    "actor_id": owner_actor_id,
                }
                if owner_actor_id
                else {}
            ),
            **({"tenant_id": tenant_id} if tenant_id else {}),
            **({"workspace_path": ws_str, "_locked_write_root": ws_str} if ws_str else {}),
            **({"tool_allowlist_mode": "role"} if require_auth else {}),
        }
        outcome = call_subagent(
            agent_id=session.agent_id,
            prompt=prompt_text,
            context=ctx,
            timeout_s=timeout_s,
            workspace_path=ws_str,
            session=host_session,
            continue_session_id=session_id,
            isolate=bool(body.isolate),
            output_schema=body.output_schema,
        )
        if not outcome.get("success"):
            raise HTTPException(400, outcome.get("error") or "subagent failed")
        updated = store.get(session_id) if store is not None else None
        return {
            "result": outcome,
            "session": updated.to_dict() if updated is not None else session.to_dict(),
        }

    @router.delete("/api/subagents/sessions/{session_id}")
    def delete_subagent_session(request: Request, session_id: str) -> dict[str, Any]:
        owner_actor_id, tenant_id = _owner_scope(request)
        from runtime.execution.subagents.sessions import get_subagent_session_store

        store = get_subagent_session_store()
        deleted = (
            store.delete(session_id, owner_actor_id=owner_actor_id, tenant_id=tenant_id)
            if store is not None
            else False
        )
        if not deleted:
            raise HTTPException(404, f"subagent session not found: {session_id}")
        return {"ok": True, "session_id": session_id}


def create_subagents_management_router(
    *,
    registry: Any = None,
    project_root: Path | None = None,
    user_home: Path | None = None,
    workspace_root: Path | None = None,
    thread_store: Any = None,
    logs_root: Any = None,
    identity_store: Any = None,
    require_auth: bool = False,
    allow_local_workspace_access: bool = False,
    jwt_secret: str | None = None,
    jwt_issuer: str | None = None,
    jwt_audience: str | None = None,
) -> Any:
    """Create the Subagent CRUD, session transcript & governance router."""
    require_fastapi(__name__)
    router = APIRouter(tags=["subagents-management"])

    def _auth(request: Request) -> str | None:
        from .openai_gateway_router import _resolve_actor

        return _resolve_actor(
            request,
            identity_store,
            require_auth,
            jwt_secret=jwt_secret,
            jwt_issuer=jwt_issuer,
            jwt_audience=jwt_audience,
        )

    _register_governance_routes(router, _auth, require_auth)
    _register_session_mgmt_routes(
        router,
        workspace_root,
        _auth,
        require_auth,
        thread_store=thread_store,
        logs_root=logs_root,
        allow_local_workspace_access=allow_local_workspace_access,
    )
    _register_definition_routes(router, registry, project_root, user_home, _auth, require_auth)
    return router


__all__ = [
    "ResetGovernanceBreakerRequest",
    "SubagentDefinitionUpsertRequest",
    "SubagentSessionMessageRequest",
    "create_subagents_management_router",
]
