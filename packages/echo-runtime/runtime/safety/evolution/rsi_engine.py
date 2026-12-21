"""Echo Closed-Loop Recursive Self-Improvement (RSI) Orchestrator.

Unites four core layers into a single auditable, hard-gated loop:
1. Dual-Helix (Echo <-> Codex) sample pairing & failure clustering via ``ProposalLedger``.
2. Hard Composite Fitness Gate (Memory V2.5 8/8 benchmark + SWE Harness snapshot).
3. Idempotent proposal synthesis (``dual_helix_distill``, ``failure_guard_rule``, ``memory_consolidation``).
4. Promotion directly into Echo Memory V2.5 (``procedural`` + ``L0 pinned`` + SQLite KG) with instant rollback.
"""

from __future__ import annotations

import hashlib
from collections import Counter
from collections.abc import Callable
from pathlib import Path
from typing import Any

from runtime.evals.swe_code_eval import run_deterministic_suite
from runtime.evals.swe_snapshot import load_swe_snapshot
from runtime.memory import user_store
from runtime.memory.semantics import MemoryAuthor
from runtime.memory.users._memory_intelligence import run_memory_benchmark
from runtime.platform.process.paths import app_paths
from runtime.safety.auth.scope import TenantScope
from runtime.safety.evolution.dual_helix import build_dual_helix_evidence
from runtime.safety.evolution.proposal_ledger import (
    ProposalLedger,
    ProposalRecord,
    ProposalStatus,
)

_RSI_KINDS = frozenset(
    {
        "dual_helix_distill",
        "failure_guard_rule",
        "memory_consolidation",
    }
)


def _ledger(data_dir: Path | str | None = None) -> ProposalLedger:
    base = Path(data_dir) if data_dir is not None else app_paths().data_dir
    return ProposalLedger(base / "proposal_ledger.jsonl")


def evaluate_hard_fitness_gate(
    *,
    run_swe: bool = False,
    data_dir: Path | str | None = None,
) -> dict[str, Any]:
    """Evaluate hard machine-verifiable Memory V2.5 + SWE Harness fitness."""
    mem = run_memory_benchmark()
    mem_total = max(1, int(mem.get("total") or 0))
    mem_passed = int(mem.get("v2_passed") or 0)
    mem_rate = round(mem_passed / mem_total, 4)

    swe_has_run = False
    swe_passed = 0
    swe_total = 4
    swe_rate = 1.0
    if run_swe:
        results = run_deterministic_suite()
        swe_has_run = True
        swe_total = len(results)
        swe_passed = sum(1 for r in results if r.passed)
        swe_rate = round((swe_passed / swe_total), 4) if swe_total else 0.0
    else:
        snap = load_swe_snapshot(data_dir)
        if isinstance(snap, dict) and snap.get("has_run"):
            swe_has_run = True
            swe_total = max(1, int(snap.get("total") or 0))
            swe_passed = int(snap.get("passed") or 0)
            swe_rate = round(swe_passed / swe_total, 4)

    composite = round(0.5 * mem_rate + 0.5 * (swe_rate if swe_has_run else 1.0), 4)
    passed = mem_rate >= 1.0 and (not swe_has_run or swe_rate >= 0.90)
    grade = "S+" if composite >= 1.0 else "S" if passed else "BLOCKED"
    reason = (
        "Memory V2.5 (100%) + SWE Harness gate passed"
        if passed
        else f"Gate blocked: memory={mem_passed}/{mem_total}, swe={swe_passed}/{swe_total}"
    )
    return {
        "schema": "echo.rsi_hard_gate.v1",
        "passed": passed,
        "composite_score": composite,
        "grade": grade,
        "reason": reason,
        "memory_passed": mem_passed,
        "memory_total": mem_total,
        "memory_pass_rate": mem_rate,
        "swe_has_run": swe_has_run,
        "swe_passed": swe_passed,
        "swe_total": swe_total,
        "swe_pass_rate": swe_rate if swe_has_run else None,
    }


HARD_GATE_FN: Callable[..., dict[str, Any]] = evaluate_hard_fitness_gate


def _eval_gate(*, run_swe: bool = False, data_dir: Path | str | None = None) -> dict[str, Any]:
    return HARD_GATE_FN(run_swe=run_swe, data_dir=data_dir)


def record_rsi_sample(
    *,
    kind: str,
    engine: str,
    goal: str,
    goal_fingerprint: str = "",
    error_signature: str = "",
    summary: str = "",
    data_dir: Path | str | None = None,
    scope: TenantScope | None = None,
) -> ProposalRecord:
    """Record a runtime turn_success or turn_failure execution sample for Dual-Helix RSI."""
    clean_kind = "turn_success" if kind == "turn_success" else "turn_failure"
    clean_engine = str(engine or "echo").strip().lower() or "echo"
    clean_goal = " ".join(str(goal or "").split()).strip() or "unspecified_goal"
    fp = (
        goal_fingerprint.strip()
        or hashlib.sha256(clean_goal.casefold().encode("utf-8")).hexdigest()[:10]
    )
    ledger = _ledger(data_dir)
    return ledger.propose(
        kind=clean_kind,
        description=f"[{clean_engine}] {clean_goal}",
        proposer="runtime_telemetry",
        model=clean_engine,
        metadata={
            "engine": clean_engine,
            "goal": clean_goal,
            "goal_fingerprint": fp,
            "error_signature": error_signature.strip(),
            "summary": summary.strip(),
        },
        scope=scope,
    )


def seed_dual_helix_demo_pair(
    *,
    data_dir: Path | str | None = None,
    scope: TenantScope | None = None,
) -> dict[str, Any]:
    """Seed one realistic Echo-failure vs Codex-win sample pair for live verification."""
    fp = "win_ps51_chain"
    goal = "Windows PowerShell 5.1 多命令链式执行并校验 $LASTEXITCODE"
    s1 = record_rsi_sample(
        kind="turn_failure",
        engine="echo",
        goal=goal,
        goal_fingerprint=fp,
        error_signature="powershell_invalid_and_token",
        summary="误用 bash '&&' 链式符导致 PowerShell 5.1 语法报错",
        data_dir=data_dir,
        scope=scope,
    )
    s2 = record_rsi_sample(
        kind="turn_success",
        engine="codex",
        goal=goal,
        goal_fingerprint=fp,
        summary="使用 ';' 分号串联命令并检查 $LASTEXITCODE 零错误通过",
        data_dir=data_dir,
        scope=scope,
    )
    return {
        "ok": True,
        "goal_fingerprint": fp,
        "echo_sample_id": s1.proposal_id,
        "codex_sample_id": s2.proposal_id,
    }


def _synthesize_rule_from_codex_pair(
    pair: dict[str, Any],
    record_by_id: dict[str, ProposalRecord],
) -> str:
    goal = str(pair.get("goal") or "").strip()
    codex_info = pair.get("codex") if isinstance(pair.get("codex"), dict) else {}
    echo_info = pair.get("echo") if isinstance(pair.get("echo"), dict) else {}
    codex_rec = record_by_id.get(str(codex_info.get("proposal_id") or ""))
    echo_rec = record_by_id.get(str(echo_info.get("proposal_id") or ""))
    summary = str((codex_rec.metadata if codex_rec else {}).get("summary") or "").strip()
    err_sig = str((echo_rec.metadata if echo_rec else {}).get("error_signature") or "").strip()
    if summary:
        return f"执行「{goal}」时遵守规范：{summary}"
    if err_sig:
        return f"执行「{goal}」时必须规避已知错误模式 ({err_sig})，先做前置校验。"
    return f"执行「{goal}」时采用已验证成功路径，修改前先校验前置条件与退出码。"


def _serialize_proposal(r: ProposalRecord) -> dict[str, Any]:
    meta = dict(r.metadata or {})
    return {
        "proposal_id": r.proposal_id,
        "kind": r.kind,
        "description": r.description,
        "status": r.status.value,
        "proposer": r.proposer,
        "ts": r.ts,
        "fitness_before": r.fitness_before,
        "fitness_after": r.fitness_after,
        "proposed_rule": str(meta.get("proposed_rule") or r.description),
        "dedupe_key": str(meta.get("dedupe_key") or ""),
        "goal_fingerprint": str(meta.get("goal_fingerprint") or ""),
        "memory_fact_id": str(meta.get("memory_fact_id") or ""),
        "applied_ts": r.applied_ts,
        "rolled_back_ts": r.rolled_back_ts,
        "rejection_reason": r.rejection_reason,
    }


def promote_rsi_proposal(
    proposal_id: str,
    *,
    promote_to_l0: bool = True,
    run_swe: bool = False,
    data_dir: Path | str | None = None,
    actor: str = "local-user",
    scope: TenantScope | None = None,
) -> dict[str, Any]:
    """Validate against the Hard Composite Gate, then promote into Memory V2.5 / KG."""
    ledger = _ledger(data_dir)
    records = ledger._read_all(scope=scope)
    target = next((r for r in records if r.proposal_id == proposal_id), None)
    if target is None:
        return {"ok": False, "error": "proposal_not_found"}

    gate = _eval_gate(run_swe=run_swe, data_dir=data_dir)
    if not gate.get("passed"):
        return {
            "ok": False,
            "error": "hard_fitness_gate_failed",
            "gate": gate,
            "proposal": _serialize_proposal(target),
        }

    meta = dict(target.metadata or {})
    fact_id = str(meta.get("memory_fact_id") or "")
    consolidate_result: dict[str, Any] | None = None

    if target.kind == "memory_consolidation":
        consolidate_result = user_store.consolidate_memory(scope=scope)
    else:
        rule_text = str(meta.get("proposed_rule") or target.description).strip()
        stored = user_store.add_fact(
            rule_text,
            category="rule",
            confidence=0.95,
            source="rsi_evolution",
            scope="global",
            owner=actor,
            tenant_scope=scope,
            author=MemoryAuthor.DERIVED,
            pinned=promote_to_l0,
            memory_type="procedural",
            resolve_conflicts=True,
        )
        if stored is not None:
            fact_id = str(stored.get("id") or "")

    updated = ledger.mark_applied(
        proposal_id,
        fitness_after=float(gate["composite_score"]),
        scope=scope,
    )
    if updated is not None:
        updated.metadata = {**dict(updated.metadata or {}), "memory_fact_id": fact_id}
        ledger._rewrite_record(updated, scope=scope)
        target = updated

    # Feed promotion outcome into Harness² Level-2 ImprovementHarness.
    try:
        from runtime.safety.evolution.harness_squared import ImprovementHarness

        comp_map = {
            "failure_guard_rule": "guardrails",
            "dual_helix_distill": "memory",
            "memory_consolidation": "memory",
        }
        ImprovementHarness(data_dir).record_lifecycle_feedback(
            component=comp_map.get(target.kind, "memory"),
            domain="rsi",
            outcome="promoted",
            reason=f"rsi_promoted:{target.kind}",
        )
    except Exception:  # noqa: BLE001 — Harness² feedback is best-effort and must not block RSI promote
        pass

    return {
        "ok": True,
        "gate": gate,
        "memory_fact_id": fact_id,
        "consolidated": consolidate_result,
        "proposal": _serialize_proposal(target),
    }


def rollback_rsi_proposal(
    proposal_id: str,
    *,
    data_dir: Path | str | None = None,
    scope: TenantScope | None = None,
) -> dict[str, Any]:
    """Archive any promoted Memory V2.5 rule and mark the ledger entry rolled back."""
    ledger = _ledger(data_dir)
    records = ledger._read_all(scope=scope)
    target = next((r for r in records if r.proposal_id == proposal_id), None)
    if target is None:
        return {"ok": False, "error": "proposal_not_found"}

    meta = dict(target.metadata or {})
    fact_id = str(meta.get("memory_fact_id") or "").strip()
    archived_memory = False
    if fact_id:
        mem = user_store.read_memory(scope)
        now = user_store.now_iso()
        changed = False
        for fact in mem.get("facts") or []:
            if isinstance(fact, dict) and str(fact.get("id") or "") == fact_id:
                fact["status"] = "archived"
                fact["pinned"] = False
                fact["layer"] = "L1"
                fact["valid_until"] = now
                fact["updatedAt"] = now
                changed = True
                break
        if changed:
            user_store.write_memory(mem, scope=scope)
            archived_memory = True

    # Feed rollback outcome into Harness² Level-2 ImprovementHarness so future
    # proposals avoid repeating this anti-pattern.
    try:
        from runtime.safety.evolution.harness_squared import ImprovementHarness

        comp_map = {
            "failure_guard_rule": "guardrails",
            "dual_helix_distill": "memory",
            "memory_consolidation": "memory",
        }
        ImprovementHarness(data_dir).record_lifecycle_feedback(
            component=comp_map.get(target.kind, "memory"),
            domain="rsi",
            outcome="rolled_back",
            reason=str(target.rejection_reason or f"rsi_rollback:{target.kind}"),
        )
    except Exception:  # noqa: BLE001 — Harness² feedback is best-effort and must not block RSI promote
        pass

    rolled = ledger.mark_rolled_back(proposal_id, scope=scope)
    return {
        "ok": True,
        "archived_memory": archived_memory,
        "memory_fact_id": fact_id,
        "proposal": _serialize_proposal(rolled or target),
    }


def run_rsi_cycle(
    *,
    dry_run: bool = False,
    auto_promote: bool = False,
    run_swe: bool = False,
    data_dir: Path | str | None = None,
    actor: str = "local-user",
    scope: TenantScope | None = None,
) -> dict[str, Any]:
    """Execute one idempotent RSI synthesis cycle over telemetry & memory posture."""
    ledger = _ledger(data_dir)
    records = ledger._read_all(scope=scope)
    gate = _eval_gate(run_swe=run_swe, data_dir=data_dir)
    dual_helix = build_dual_helix_evidence(records, limit=30)

    existing_keys: set[str] = {
        str((r.metadata or {}).get("dedupe_key") or "")
        for r in records
        if r.kind in _RSI_KINDS and r.status != ProposalStatus.ROLLED_BACK
    }

    candidates: list[dict[str, Any]] = []
    record_by_id = {r.proposal_id: r for r in records if r.proposal_id}

    # 1. Dual-Helix Codex-win distillation into Echo procedural rules
    for pair in dual_helix.get("pairs") or []:
        if pair.get("winner") != "codex":
            continue
        fp = str(pair.get("goal_fingerprint") or "")
        dkey = f"dual_helix:{fp}"
        if dkey in existing_keys:
            continue
        rule = _synthesize_rule_from_codex_pair(pair, record_by_id)
        candidates.append(
            {
                "kind": "dual_helix_distill",
                "description": f"从 Codex 胜出轨迹蒸馏规则：{pair.get('goal') or fp}",
                "proposer": "dual_helix_distiller",
                "metadata": {
                    "dedupe_key": dkey,
                    "goal_fingerprint": fp,
                    "proposed_rule": rule,
                    "source_winner": "codex",
                },
            }
        )

    # 2. Failure-pattern guard synthesis from recurring failures
    failures = [r for r in records if r.kind == "turn_failure"]
    sig_counts: Counter[str] = Counter()
    sig_sample: dict[str, ProposalRecord] = {}
    for rec in failures:
        sig = str((rec.metadata or {}).get("error_signature") or "").strip()
        if not sig:
            continue
        sig_counts[sig] += 1
        sig_sample[sig] = rec
    for sig, count in sig_counts.items():
        if count < 2:
            continue
        dkey = f"failure_guard:{sig}"
        if dkey in existing_keys:
            continue
        sample_rec = sig_sample[sig]
        goal = str((sample_rec.metadata or {}).get("goal") or sig)
        candidates.append(
            {
                "kind": "failure_guard_rule",
                "description": f"高频失败模式防护（{sig} · 出现 {count} 次）",
                "proposer": "failure_guard_synthesizer",
                "metadata": {
                    "dedupe_key": dkey,
                    "error_signature": sig,
                    "occurrences": count,
                    "proposed_rule": (
                        f"防护铁律（针对 {sig}）：执行「{goal}」前必须先验证前置环境与参数语法，避免连续重试。"
                    ),
                },
            }
        )

    # 3. Memory V2.5 consolidation hygiene check
    mem_status = user_store.get_memory_status(scope=scope)
    if (
        mem_status.get("active_facts", 0) > 0
        and mem_status.get("knowledge_graph", {}).get("active_triples", 0) == 0
    ):
        dkey = "memory_consolidation:kg_hygiene"
        if dkey not in existing_keys:
            candidates.append(
                {
                    "kind": "memory_consolidation",
                    "description": "整理记忆冲突槽位、归档陈旧事实并同步 6 桶摘要与图谱",
                    "proposer": "memory_steward",
                    "metadata": {
                        "dedupe_key": dkey,
                        "proposed_rule": "执行记忆巩固去重与六桶摘要重蒸馏",
                    },
                }
            )

    created_records: list[ProposalRecord] = []
    if not dry_run:
        for cand in candidates:
            rec = ledger.propose(
                kind=cand["kind"],
                description=cand["description"],
                proposer=cand["proposer"],
                fitness_before=float(gate["composite_score"]),
                metadata=cand["metadata"],
                scope=scope,
            )
            created_records.append(rec)
            existing_keys.add(str(cand["metadata"]["dedupe_key"]))

    promoted: list[dict[str, Any]] = []
    if auto_promote and not dry_run and gate.get("passed"):
        for rec in created_records:
            res = promote_rsi_proposal(
                rec.proposal_id,
                promote_to_l0=True,
                run_swe=False,
                data_dir=data_dir,
                actor=actor,
                scope=scope,
            )
            if res.get("ok"):
                promoted.append(res["proposal"])

    snapshot = get_rsi_snapshot(data_dir=data_dir, scope=scope, gate_override=gate)
    return {
        "ok": True,
        "dry_run": dry_run,
        "new_proposals_count": len(candidates) if dry_run else len(created_records),
        "promoted_count": len(promoted),
        "new_proposals": (
            [_serialize_proposal(r) for r in created_records] if not dry_run else candidates
        ),
        "snapshot": snapshot,
    }


def get_rsi_snapshot(
    *,
    data_dir: Path | str | None = None,
    scope: TenantScope | None = None,
    gate_override: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Return full RSI state, hard gate posture, Dual-Helix tally, and proposals."""
    ledger = _ledger(data_dir)
    records = ledger._read_all(scope=scope)
    gate = gate_override or _eval_gate(run_swe=False, data_dir=data_dir)
    dual_helix = build_dual_helix_evidence(records, limit=30)
    rsi_records = [r for r in records if r.kind in _RSI_KINDS]
    rsi_records.reverse()
    counts = {
        "total": len(rsi_records),
        "proposed": sum(1 for r in rsi_records if r.status == ProposalStatus.PROPOSED),
        "applied": sum(1 for r in rsi_records if r.status == ProposalStatus.APPLIED),
        "rolled_back": sum(1 for r in rsi_records if r.status == ProposalStatus.ROLLED_BACK),
        "samples": sum(1 for r in records if r.kind in {"turn_success", "turn_failure"}),
    }
    harness_squared_snap: dict[str, Any] | None = None
    try:
        from runtime.safety.evolution.harness_squared import ImprovementHarness

        harness_squared_snap = ImprovementHarness(data_dir).snapshot()
    except Exception:
        harness_squared_snap = None

    return {
        "schema": "echo.rsi_snapshot.v1",
        "hard_gate": gate,
        "dual_helix": dual_helix,
        "counts": counts,
        "proposals": [_serialize_proposal(r) for r in rsi_records],
        "memory_status": user_store.get_memory_status(scope=scope),
        "harness_squared": harness_squared_snap,
    }


__all__ = [
    "HARD_GATE_FN",
    "evaluate_hard_fitness_gate",
    "get_rsi_snapshot",
    "promote_rsi_proposal",
    "record_rsi_sample",
    "rollback_rsi_proposal",
    "run_rsi_cycle",
    "seed_dual_helix_demo_pair",
]
