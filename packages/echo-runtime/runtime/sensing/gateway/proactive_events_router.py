"""HTTP API for the A0-A4 Proactive Event Engine (``/api/proactive/*``)."""

from __future__ import annotations

from typing import Any

try:
    from fastapi import APIRouter, Depends, HTTPException, Query, Request
    from pydantic import BaseModel, ConfigDict

    FASTAPI_AVAILABLE = True
except ImportError:  # pragma: no cover
    FASTAPI_AVAILABLE = False
    APIRouter = None  # type: ignore[assignment,misc]
    Depends = None  # type: ignore[assignment,misc]
    HTTPException = None  # type: ignore[assignment,misc]
    Query = None  # type: ignore[assignment,misc]
    Request = None  # type: ignore[assignment,misc]
    BaseModel = object  # type: ignore[assignment,misc]
    ConfigDict = None  # type: ignore[assignment,misc]

from runtime.platform.proactive_events import PROACTIVE_EVENTS_SCHEMA, ProactiveEventEngine
from runtime.sensing._fastapi_guard import require_fastapi


class _RuleUpsertBody(BaseModel):
    if ConfigDict is not None:
        model_config = ConfigDict(extra="allow")
    rule_id: str | None = None
    title: str
    source: str
    autonomy_level: str = "A1"
    instruction: str = ""
    topic_pattern: str = "*"
    space_id: str = ""
    paused: bool = False
    cooldown_seconds: int = 300
    metadata: dict[str, Any] | None = None


class _RulePatchBody(BaseModel):
    if ConfigDict is not None:
        model_config = ConfigDict(extra="allow")
    title: str | None = None
    instruction: str | None = None
    topic_pattern: str | None = None
    autonomy_level: str | None = None
    paused: bool | None = None
    cooldown_seconds: int | None = None


class _EventEmitBody(BaseModel):
    if ConfigDict is not None:
        model_config = ConfigDict(extra="allow")
    source: str
    title: str
    topic: str = ""
    space_id: str = ""
    person_id: str = ""
    fingerprint: str = ""
    payload: dict[str, Any] | None = None


def create_proactive_events_router(
    *,
    engine: ProactiveEventEngine | None = None,
    identity_store: Any = None,
    require_auth: bool = False,
    jwt_secret: str | None = None,
    jwt_issuer: str | None = None,
    jwt_audience: str | None = None,
) -> Any:
    """Create ``/api/proactive/*`` routes matching gateway principal auth."""
    require_fastapi(__name__)

    from runtime.safety.auth.scope import scope_from_principal

    def _auth_dep(request: Request) -> None:
        from runtime.safety.auth.principal import resolve_principal

        principal = resolve_principal(
            request,
            identity_store,
            require_auth,
            jwt_secret=jwt_secret,
            jwt_issuer=jwt_issuer,
            jwt_audience=jwt_audience,
        )
        request.state.proactive_scope = scope_from_principal(principal)
        request.state.proactive_actor = principal.actor_id if principal is not None else "local-user"

    def _engine() -> ProactiveEventEngine:
        return engine if engine is not None else ProactiveEventEngine()

    def _actor(request: Request) -> str:
        return str(getattr(request.state, "proactive_actor", "local-user") or "local-user")

    router = APIRouter(
        prefix="/api/proactive",
        tags=["proactive-events"],
        dependencies=[Depends(_auth_dep)],
    )

    @router.get("/rules")
    def api_list_rules(
        request: Request,
        source: str | None = Query(default=None),
        include_paused: bool = Query(default=True),
    ) -> dict[str, Any]:
        owner = _actor(request) if require_auth else None
        items = _engine().list_rules(
            owner_id=owner, source=source, include_paused=include_paused
        )
        return {"schema": PROACTIVE_EVENTS_SCHEMA, "items": items, "count": len(items)}

    @router.post("/rules")
    def api_upsert_rule(request: Request, payload: _RuleUpsertBody) -> dict[str, Any]:
        try:
            rule = _engine().upsert_rule(
                rule_id=payload.rule_id,
                title=payload.title,
                source=payload.source,
                autonomy_level=payload.autonomy_level,
                instruction=payload.instruction,
                topic_pattern=payload.topic_pattern,
                owner_id=_actor(request),
                space_id=payload.space_id,
                paused=payload.paused,
                cooldown_seconds=payload.cooldown_seconds,
                metadata=payload.metadata,
            )
            return {"schema": PROACTIVE_EVENTS_SCHEMA, "rule": rule}
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc

    @router.patch("/rules/{rule_id}")
    def api_patch_rule(
        rule_id: str, request: Request, payload: _RulePatchBody
    ) -> dict[str, Any]:
        existing = _engine().get_rule(rule_id)
        if existing is None or (require_auth and existing.get("owner_id") != _actor(request)):
            raise HTTPException(404, "proactive rule not found")
        try:
            updated = _engine().patch_rule(rule_id, **payload.model_dump(exclude_unset=True))
            return {"schema": PROACTIVE_EVENTS_SCHEMA, "rule": updated}
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc

    @router.delete("/rules/{rule_id}")
    def api_delete_rule(rule_id: str, request: Request) -> dict[str, Any]:
        existing = _engine().get_rule(rule_id)
        if existing is None or (require_auth and existing.get("owner_id") != _actor(request)):
            raise HTTPException(404, "proactive rule not found")
        _engine().delete_rule(rule_id)
        return {"ok": True, "id": rule_id}

    @router.post("/events")
    def api_emit_event(payload: _EventEmitBody) -> dict[str, Any]:
        try:
            return _engine().emit_event(
                source=payload.source,
                title=payload.title,
                topic=payload.topic,
                space_id=payload.space_id,
                person_id=payload.person_id,
                fingerprint=payload.fingerprint,
                payload=payload.payload,
            )
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc

    @router.get("/events")
    def api_list_events(limit: int = Query(default=50, ge=1, le=200)) -> dict[str, Any]:
        items = _engine().list_events(limit=limit)
        return {"schema": PROACTIVE_EVENTS_SCHEMA, "items": items, "count": len(items)}

    return router


__all__ = ["create_proactive_events_router"]
