"""HTTP router exposing Smart Team scenario presets and team-building planner."""

from __future__ import annotations

import logging
from typing import Any

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field

from runtime.safety.organization.smart_team_planner import (
    SMART_TEAM_SCENARIOS,
    plan_smart_team,
)
from runtime.sensing._fastapi_guard import require_fastapi

logger = logging.getLogger(__name__)


class SmartTeamPlanRequest(BaseModel):
    """Request payload for ``POST /api/smart-team/plan``."""

    task: str = ""
    limit: int = Field(default=4, ge=1, le=8)
    mode: str | None = None
    candidates: list[dict[str, Any]] | None = None


def _load_default_candidates() -> list[dict[str, Any]]:
    try:
        from runtime.sensing.gateway.agent_world_router import _list_local_agents

        return list(_list_local_agents())
    except Exception as exc:  # noqa: BLE001 - catalog fallback must never crash planner
        logger.debug("smart-team local agent catalog unavailable: %s", exc)
        return []


def _load_capabilities() -> list[dict[str, Any]]:
    try:
        from runtime.platform.capabilities.capability_registry import CapabilityRegistry

        return list(CapabilityRegistry().list())
    except Exception as exc:  # noqa: BLE001 - capability probe is advisory only
        logger.debug("smart-team capability registry unavailable: %s", exc)
        return []


def create_smart_team_router(
    *,
    identity_store: Any = None,
    require_auth: bool = False,
    jwt_secret: str | None = None,
    jwt_issuer: str | None = None,
    jwt_audience: str | None = None,
) -> APIRouter:
    """Create the ``/api/smart-team`` FastAPI router."""
    require_fastapi(__name__)

    def _auth_dep(request: Request) -> None:
        from runtime.adapters.web_auth import _resolve_actor

        _resolve_actor(
            request,
            identity_store,
            require_auth,
            jwt_secret=jwt_secret,
            jwt_issuer=jwt_issuer,
            jwt_audience=jwt_audience,
        )  # AUTH-OK: actor-agnostic read-only planning endpoints

    router = APIRouter(
        prefix="/api/smart-team",
        tags=["smart-team"],
        dependencies=[Depends(_auth_dep)],
    )

    @router.get("/scenarios")
    def get_smart_team_scenarios() -> dict[str, Any]:
        return {"scenarios": SMART_TEAM_SCENARIOS}

    @router.post("/plan")
    def post_smart_team_plan(payload: SmartTeamPlanRequest) -> dict[str, Any]:
        candidates = (
            payload.candidates
            if payload.candidates is not None
            else _load_default_candidates()
        )
        capabilities = _load_capabilities()
        return plan_smart_team(
            payload.task,
            candidates,
            limit=payload.limit,
            mode=payload.mode,
            capabilities=capabilities,
        )

    return router


__all__ = ["SmartTeamPlanRequest", "create_smart_team_router"]
