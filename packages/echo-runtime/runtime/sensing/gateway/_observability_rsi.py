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


class _Harness2RunBody(BaseModel):
    model_config = ConfigDict(extra="allow")
    goal: str = "Verify multi-step task workflow"
    task_domain: str = "general"
    mode: str = "parallel"
    k: int = 2
    dry_run: bool = False
    use_shadow: bool = False
    use_llm_proposer: bool = False
    workspace_path: str | None = None
    primary_output: str = ""


def register_rsi_endpoints(router: APIRouter, ctx: ObservabilityContext) -> None:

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

    @router.get("/api/observability/rsi/harness2")
    async def api_get_harness2() -> dict[str, Any]:
        from runtime.safety.evolution.harness_squared import (
            HARNESS_COMPONENTS,
            ImprovementHarness,
        )

        snap = await asyncio.to_thread(lambda: ImprovementHarness().snapshot())
        return {
            "ok": True,
            "components": list(HARNESS_COMPONENTS.keys()),
            "improvement_harness": snap,
        }

    @router.post("/api/observability/rsi/harness2/run")
    async def api_run_harness2(payload: _Harness2RunBody | None = None) -> dict[str, Any]:
        from pathlib import Path

        from runtime.safety.evolution.harness_squared import (
            ImprovementHarness,
            build_llm_proposer,
            build_planner_shadow_runner,
            build_shadow_probe_runner,
            run_harness_squared,
        )

        body = payload or _Harness2RunBody()
        if body.mode not in {"parallel", "sequential"}:
            raise HTTPException(422, "mode must be 'parallel' or 'sequential'")
        if not str(body.goal or "").strip():
            raise HTTPException(422, "goal must not be empty")

        proposer_fn = None
        proposer_mode = "deterministic"
        if body.use_llm_proposer:
            proposer_fn = build_llm_proposer(ctx.get_planner())
            if proposer_fn is None:
                raise HTTPException(
                    503,
                    "LLM model router is unavailable for Harness² proposer",
                )
            proposer_mode = "llm"

        probe_runner = None
        probe_mode = "deterministic"
        if body.use_shadow:
            shadow_runner = build_planner_shadow_runner(ctx.get_planner())
            if shadow_runner is None:
                raise HTTPException(
                    503,
                    "shadow model router is unavailable for live Harness² probing",
                )
            allowed_root = Path.cwd().resolve()
            ws = Path(body.workspace_path) if body.workspace_path else allowed_root
            try:
                probe_runner = build_shadow_probe_runner(
                    workspace_path=ws,
                    allowed_workspace_root=allowed_root,
                    shadow_runner=shadow_runner,
                    primary_output=body.primary_output,
                )
            except (ValueError, FileNotFoundError) as exc:
                raise HTTPException(400, str(exc)) from None
            probe_mode = "shadow_snapshot"

        res = await asyncio.to_thread(
            run_harness_squared,
            body.goal,
            task_domain=body.task_domain,
            mode=body.mode,
            k=max(1, min(4, int(body.k))),
            dry_run=bool(body.dry_run),
            probe_runner=probe_runner,
            proposer_fn=proposer_fn,
        )
        snap = await asyncio.to_thread(lambda: ImprovementHarness().snapshot())
        return {
            **res.to_wire(),
            "probe_mode": probe_mode,
            "proposer_mode": proposer_mode,
            "improvement_harness": snap,
        }


__all__ = ["register_rsi_endpoints"]
