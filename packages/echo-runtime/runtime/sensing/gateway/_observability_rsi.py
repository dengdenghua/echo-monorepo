"""Observability REST endpoints for Echo Closed-Loop RSI."""

from __future__ import annotations

import asyncio
from typing import Any

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict

from runtime.safety.evolution.rsi_engine import (
    get_rsi_snapshot,
    promote_rsi_proposal,
    rollback_rsi_proposal,
    run_rsi_cycle,
    seed_dual_helix_demo_pair,
)

from ._observability_helpers import APIRouter
from ._observability_state import ObservabilityContext


class _RsiCycleBody(BaseModel):
    model_config = ConfigDict(extra="allow")
    dry_run: bool = False
    auto_promote: bool = False
    run_swe: bool = False


class _RsiPromoteBody(BaseModel):
    model_config = ConfigDict(extra="allow")
    promote_to_l0: bool = True
    run_swe: bool = False


def register_rsi_endpoints(router: APIRouter, ctx: ObservabilityContext) -> None:
    del ctx

    @router.get("/api/observability/rsi")
    async def api_get_rsi() -> dict[str, Any]:
        return await asyncio.to_thread(get_rsi_snapshot)

    @router.post("/api/observability/rsi/seed-demo")
    async def api_seed_rsi_demo() -> dict[str, Any]:
        seeded = await asyncio.to_thread(seed_dual_helix_demo_pair)
        snapshot = await asyncio.to_thread(get_rsi_snapshot)
        return {**seeded, "snapshot": snapshot}

    @router.post("/api/observability/rsi/cycle")
    async def api_run_rsi_cycle(payload: _RsiCycleBody | None = None) -> dict[str, Any]:
        body = payload or _RsiCycleBody()
        return await asyncio.to_thread(
            run_rsi_cycle,
            dry_run=bool(body.dry_run),
            auto_promote=bool(body.auto_promote),
            run_swe=bool(body.run_swe),
        )

    @router.post("/api/observability/rsi/proposals/{proposal_id}/promote")
    async def api_promote_rsi_proposal(
        proposal_id: str,
        payload: _RsiPromoteBody | None = None,
    ) -> dict[str, Any]:
        body = payload or _RsiPromoteBody()
        res = await asyncio.to_thread(
            promote_rsi_proposal,
            proposal_id,
            promote_to_l0=bool(body.promote_to_l0),
            run_swe=bool(body.run_swe),
        )
        if not res.get("ok"):
            err = res.get("error")
            if err == "proposal_not_found":
                raise HTTPException(404, "RSI proposal not found")
            if err == "hard_fitness_gate_failed":
                raise HTTPException(409, res)
            raise HTTPException(400, str(err or "promote failed"))
        snapshot = await asyncio.to_thread(get_rsi_snapshot)
        return {**res, "snapshot": snapshot}

    @router.post("/api/observability/rsi/proposals/{proposal_id}/rollback")
    async def api_rollback_rsi_proposal(proposal_id: str) -> dict[str, Any]:
        res = await asyncio.to_thread(rollback_rsi_proposal, proposal_id)
        if not res.get("ok"):
            if res.get("error") == "proposal_not_found":
                raise HTTPException(404, "RSI proposal not found")
            raise HTTPException(400, str(res.get("error") or "rollback failed"))
        snapshot = await asyncio.to_thread(get_rsi_snapshot)
        return {**res, "snapshot": snapshot}


__all__ = ["register_rsi_endpoints"]
