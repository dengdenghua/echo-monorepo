"""HTTP API for continuous personalization & feedback learning (``/api/personalization/*``)."""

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

from runtime.memory.users.personalization_engine import PersonalizationEngine
from runtime.sensing._fastapi_guard import require_fastapi


class _FeedbackBody(BaseModel):
    if ConfigDict is not None:
        model_config = ConfigDict(extra="allow")
    person_id: str = ""
    signal: str
    topic: str = ""
    category: str = ""
    value: str = ""
    hour: int | None = None


class _UnmuteBody(BaseModel):
    if ConfigDict is not None:
        model_config = ConfigDict(extra="allow")
    person_id: str = ""
    topic: str


class _ResetBody(BaseModel):
    if ConfigDict is not None:
        model_config = ConfigDict(extra="allow")
    person_id: str = ""


def create_personalization_router(
    *,
    engine: PersonalizationEngine | None = None,
    identity_store: Any = None,
    require_auth: bool = False,
    jwt_secret: str | None = None,
    jwt_issuer: str | None = None,
    jwt_audience: str | None = None,
) -> Any:
    """Create ``/api/personalization/*`` routes matching gateway auth."""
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
        request.state.pers_scope = scope_from_principal(principal)
        request.state.pers_actor = principal.actor_id if principal is not None else "local-user"

    def _engine() -> PersonalizationEngine:
        return engine if engine is not None else PersonalizationEngine()

    def _person_id(request: Request, requested: str = "") -> str:
        actor = str(getattr(request.state, "pers_actor", "local-user") or "local-user")
        if require_auth:
            return actor
        return (requested or actor).strip() or actor

    router = APIRouter(
        prefix="/api/personalization",
        tags=["personalization"],
        dependencies=[Depends(_auth_dep)],
    )

    @router.get("/profile")
    def api_get_profile(request: Request, person_id: str = Query(default="")) -> dict[str, Any]:
        return _engine().get_profile(_person_id(request, person_id))

    @router.post("/feedback")
    def api_record_feedback(request: Request, payload: _FeedbackBody) -> dict[str, Any]:
        try:
            return _engine().record_feedback(
                person_id=_person_id(request, payload.person_id),
                signal=payload.signal,
                topic=payload.topic,
                category=payload.category,
                value=payload.value,
                hour=payload.hour,
            )
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc

    @router.post("/unmute")
    def api_unmute(request: Request, payload: _UnmuteBody) -> dict[str, Any]:
        return _engine().unmute_topic(_person_id(request, payload.person_id), payload.topic)

    @router.get("/should-interrupt")
    def api_should_interrupt(
        request: Request,
        topic: str = Query(default=""),
        hour: int | None = Query(default=None, ge=0, le=23),
        person_id: str = Query(default=""),
    ) -> dict[str, Any]:
        return _engine().should_interrupt(
            _person_id(request, person_id), topic=topic, hour=hour
        )

    @router.post("/reset")
    def api_reset(request: Request, payload: _ResetBody | None = None) -> dict[str, Any]:
        req_pid = payload.person_id if payload is not None else ""
        return _engine().reset_profile(_person_id(request, req_pid))

    return router


__all__ = ["create_personalization_router"]
