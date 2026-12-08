"""HTTP router for Echo delegation routing preferences and guardrails (``/api/delegation/routing``)."""

from __future__ import annotations

from collections.abc import Callable
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from runtime.execution.agents.org_management import (
    delete_routing_rule,
    load_delegation_config,
    update_delegation_guardrails,
    upsert_routing_rule,
)


class _RoutingRuleIn(BaseModel):
    id: str | None = None
    topic: str = Field(min_length=1, max_length=80)
    keywords: list[str] | str = Field(default_factory=list)
    agent_id: str = Field(min_length=1, max_length=64)
    note: str = Field(default="", max_length=240)


class _GuardrailsPatchIn(BaseModel):
    max_parallel_delegations: int | None = Field(default=None, ge=1, le=16)
    max_turn_usd: float | None = Field(default=None, ge=0.1, le=100.0)
    require_approval_for_org_mutations: bool | None = None
    require_approval_for_high_risk_delegation: bool | None = None


def create_delegation_routing_router(
    config_path_getter: Callable[[], Path | None] | None = None,
    *,
    identity_store: object | None = None,
    require_auth: bool = False,
    jwt_secret: str | None = None,
    jwt_issuer: str | None = None,
    jwt_audience: str | None = None,
) -> APIRouter:
    resolve_path: Callable[[], Path | None] = (
        config_path_getter if config_path_getter is not None else (lambda: None)
    )

    def _auth_dep(request: Request) -> None:
        from runtime.adapters.web_auth import _resolve_actor

        _resolve_actor(  # AUTH-OK: actor-agnostic
            request,
            identity_store,
            require_auth,
            jwt_secret=jwt_secret,
            jwt_issuer=jwt_issuer,
            jwt_audience=jwt_audience,
        )

    router = APIRouter(
        prefix="/api/delegation/routing",
        tags=["delegation-routing"],
        dependencies=[Depends(_auth_dep)],
    )

    @router.get("")
    def get_delegation_routing() -> dict[str, object]:
        cfg = load_delegation_config(config_path=resolve_path())
        return {
            "rules": cfg.get("rules", []),
            "guardrails": cfg.get("guardrails", {}),
        }

    @router.post("/rules")
    def save_delegation_rule(body: _RoutingRuleIn) -> dict[str, object]:
        try:
            rule, cfg = upsert_routing_rule(
                topic=body.topic,
                agent_id=body.agent_id,
                keywords=body.keywords,
                note=body.note,
                rule_id=body.id,
                config_path=resolve_path(),
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        return {
            "rule": rule,
            "rules": cfg.get("rules", []),
        }

    @router.delete("/rules/{rule_id}")
    def remove_delegation_rule(rule_id: str) -> dict[str, object]:
        deleted, cfg = delete_routing_rule(rule_id, config_path=resolve_path())
        return {
            "deleted": deleted,
            "rules": cfg.get("rules", []),
        }

    @router.put("/guardrails")
    def put_delegation_guardrails(body: _GuardrailsPatchIn) -> dict[str, object]:
        patch = body.model_dump(exclude_none=True)
        guardrails = update_delegation_guardrails(patch, config_path=resolve_path())
        return {"guardrails": guardrails}

    return router
