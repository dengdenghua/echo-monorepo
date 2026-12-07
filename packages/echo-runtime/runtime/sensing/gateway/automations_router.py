"""HTTP API for scheduled & on-demand Agent Automations and their Inbox."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel, ConfigDict, Field

from runtime.adapters.scheduler.cron import CronExpression, CronParseError
from runtime.safety.auth.principal import CurrentPrincipal, require_operator, resolve_principal
from runtime.safety.auth.scope import TenantScope, scope_from_principal
from runtime.sensing.gateway._fs_router_paths import _assert_within_allowed_roots
from runtime.sensing.gateway.automations_runner import AutomationExecutor
from runtime.sensing.gateway.automations_store import (
    ALLOWED_ENGINES,
    ALLOWED_INBOX_STATES,
    ALLOWED_SANDBOX_MODES,
    ALLOWED_SCHEDULE_KINDS,
    AutomationsStore,
)


class AutomationCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=120)
    prompt: str = Field(min_length=1, max_length=16000)
    cwd: str = Field(default="", max_length=4096)
    use_worktree: bool = False
    execution_engine: str = Field(default="auto", max_length=40)
    model: str = Field(default="", max_length=160)
    sandbox_mode: str = Field(default="workspaceWrite", max_length=40)
    schedule_kind: str = Field(default="daily", max_length=24)
    cron_expression: str = Field(default="0 9 * * *", min_length=5, max_length=120)
    timezone: str = Field(default="Asia/Shanghai", max_length=80)
    enabled: bool = True


class AutomationPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, min_length=1, max_length=120)
    prompt: str | None = Field(default=None, min_length=1, max_length=16000)
    cwd: str | None = Field(default=None, max_length=4096)
    use_worktree: bool | None = None
    execution_engine: str | None = Field(default=None, max_length=40)
    model: str | None = Field(default=None, max_length=160)
    sandbox_mode: str | None = Field(default=None, max_length=40)
    schedule_kind: str | None = Field(default=None, max_length=24)
    cron_expression: str | None = Field(default=None, min_length=5, max_length=120)
    timezone: str | None = Field(default=None, max_length=80)
    enabled: bool | None = None


class RunInboxPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    inbox_state: str = Field(min_length=1, max_length=24)


def _validate_cwd(raw_cwd: str) -> str:
    cleaned = raw_cwd.strip()
    if not cleaned:
        return ""
    resolved = _assert_within_allowed_roots(Path(cleaned).expanduser())
    if not resolved.is_dir():
        raise HTTPException(400, f"Working directory does not exist: {resolved}")
    return str(resolved)


def _validate_automation_fields(fields: dict[str, Any]) -> dict[str, Any]:
    validated = dict(fields)
    if "cwd" in validated and validated["cwd"] is not None:
        validated["cwd"] = _validate_cwd(str(validated["cwd"]))
    if (engine := validated.get("execution_engine")) is not None:
        engine_str = str(engine).strip() or "auto"
        if engine_str not in ALLOWED_ENGINES:
            raise HTTPException(400, f"Unsupported execution engine: {engine_str}")
        validated["execution_engine"] = engine_str
    if (sandbox := validated.get("sandbox_mode")) is not None:
        sandbox_str = str(sandbox).strip()
        if sandbox_str not in ALLOWED_SANDBOX_MODES:
            raise HTTPException(400, f"Unsupported sandbox mode: {sandbox_str}")
        validated["sandbox_mode"] = sandbox_str
    if (kind := validated.get("schedule_kind")) is not None:
        kind_str = str(kind).strip()
        if kind_str not in ALLOWED_SCHEDULE_KINDS:
            raise HTTPException(400, f"Unsupported schedule kind: {kind_str}")
        validated["schedule_kind"] = kind_str
    if (cron_expr := validated.get("cron_expression")) is not None:
        try:
            CronExpression.parse(str(cron_expr))
        except CronParseError as exc:
            raise HTTPException(400, f"Invalid cron expression: {exc}") from exc
    return validated


def _make_auth_helpers(
    *,
    identity_store: Any,
    require_auth: bool,
    jwt_secret: str | None,
    jwt_issuer: str | None,
    jwt_audience: str | None,
):
    def _principal(request: Request) -> CurrentPrincipal | None:
        return resolve_principal(
            request,
            identity_store,
            require_auth,
            jwt_secret=jwt_secret,
            jwt_issuer=jwt_issuer,
            jwt_audience=jwt_audience,
        )

    def _operator(request: Request) -> CurrentPrincipal | None:
        return require_operator(
            request,
            identity_store,
            require_auth,
            jwt_secret=jwt_secret,
            jwt_issuer=jwt_issuer,
            jwt_audience=jwt_audience,
        )

    def _read_scope(request: Request) -> TenantScope | None:
        principal = _principal(request)
        admin = bool(principal is not None and principal.roles.intersection({"admin", "root"}))
        return scope_from_principal(principal, allow_cross_tenant=admin)

    def _write_scope(request: Request) -> TenantScope | None:
        return scope_from_principal(_operator(request))

    return _read_scope, _write_scope


def _register_automation_routes(
    router: APIRouter,
    store: AutomationsStore,
    executor: AutomationExecutor,
    read_scope: Any,
    write_scope: Any,
) -> None:
    @router.get("/api/automations", tags=["automations"])
    def list_automations(request: Request) -> dict[str, Any]:
        scope = read_scope(request)
        return {
            "automations": store.list_automations(scope),
            "summary": store.summary_counts(scope),
        }

    @router.post("/api/automations", status_code=201, tags=["automations"])
    def create_automation(body: AutomationCreate, request: Request) -> dict[str, Any]:
        scope = write_scope(request)
        payload = _validate_automation_fields(body.model_dump())
        return {"automation": store.create_automation(payload, scope)}

    @router.patch("/api/automations/{automation_id}", tags=["automations"])
    def update_automation(
        automation_id: str, body: AutomationPatch, request: Request
    ) -> dict[str, Any]:
        scope = write_scope(request)
        patch = _validate_automation_fields(body.model_dump(exclude_unset=True))
        updated = store.update_automation(automation_id, patch, scope)
        if updated is None:
            raise HTTPException(404, "Automation not found")
        return {"automation": updated}

    @router.delete("/api/automations/{automation_id}", tags=["automations"])
    def delete_automation(automation_id: str, request: Request) -> dict[str, Any]:
        scope = write_scope(request)
        if not store.delete_automation(automation_id, scope):
            raise HTTPException(404, "Automation not found")
        return {"deleted": True, "id": automation_id}

    @router.post("/api/automations/{automation_id}/run", tags=["automations"])
    async def run_automation(automation_id: str, request: Request) -> dict[str, Any]:
        scope = write_scope(request)
        try:
            run = await executor.trigger_run(automation_id, trigger="manual", scope=scope)
        except KeyError:
            raise HTTPException(404, "Automation not found") from None
        except PermissionError as exc:
            raise HTTPException(403, str(exc)) from exc
        except OSError as exc:
            raise HTTPException(400, str(exc)) from exc
        except RuntimeError as exc:
            code = 409 if str(exc) == "already_running" else 503
            msg = (
                "Automation already has a running execution"
                if code == 409
                else "Realtime runtime is unavailable"
            )
            raise HTTPException(code, msg) from exc
        return {"run": run}


def _register_run_routes(
    router: APIRouter,
    store: AutomationsStore,
    executor: AutomationExecutor,
    read_scope: Any,
    write_scope: Any,
) -> None:
    @router.get("/api/automations/runs", tags=["automations"])
    def list_runs(
        request: Request,
        automation_id: str | None = Query(default=None, max_length=64),
        inbox_state: str | None = Query(default=None, max_length=24),
        limit: int = Query(default=50, ge=1, le=200),
    ) -> dict[str, Any]:
        if inbox_state is not None and inbox_state not in ALLOWED_INBOX_STATES:
            raise HTTPException(400, f"Invalid inbox_state: {inbox_state}")
        scope = read_scope(request)
        return {
            "runs": store.list_runs(
                scope,
                automation_id=automation_id,
                inbox_state=inbox_state,
                limit=limit,
            )
        }

    @router.patch("/api/automations/runs/{run_id}", tags=["automations"])
    def update_run_inbox(run_id: str, body: RunInboxPatch, request: Request) -> dict[str, Any]:
        state = body.inbox_state.strip()
        if state not in ALLOWED_INBOX_STATES:
            raise HTTPException(400, f"Invalid inbox_state: {state}")
        scope = write_scope(request)
        updated = store.update_run(run_id, {"inbox_state": state}, scope, internal=False)
        if updated is None:
            raise HTTPException(404, "Automation run not found")
        return {"run": updated}

    @router.post("/api/automations/runs/{run_id}/cancel", tags=["automations"])
    async def cancel_run(run_id: str, request: Request) -> dict[str, Any]:
        scope = write_scope(request)
        cancelled = await executor.cancel_run(run_id, scope)
        if cancelled is None:
            raise HTTPException(404, "Automation run not found")
        return {"run": cancelled}

    @router.delete("/api/automations/runs/{run_id}", tags=["automations"])
    def delete_run(run_id: str, request: Request) -> dict[str, Any]:
        scope = write_scope(request)
        if not store.delete_run(run_id, scope):
            raise HTTPException(404, "Automation run not found")
        return {"deleted": True, "id": run_id}


def create_automations_router(
    *,
    store: AutomationsStore,
    executor: AutomationExecutor,
    identity_store: Any = None,
    require_auth: bool = False,
    jwt_secret: str | None = None,
    jwt_issuer: str | None = None,
    jwt_audience: str | None = None,
) -> APIRouter:
    """Create the ``/api/automations`` FastAPI router."""
    router = APIRouter()
    read_scope, write_scope = _make_auth_helpers(
        identity_store=identity_store,
        require_auth=require_auth,
        jwt_secret=jwt_secret,
        jwt_issuer=jwt_issuer,
        jwt_audience=jwt_audience,
    )
    _register_automation_routes(router, store, executor, read_scope, write_scope)
    _register_run_routes(router, store, executor, read_scope, write_scope)
    return router
