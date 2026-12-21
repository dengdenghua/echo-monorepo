"""Google Harness² (arXiv:2610.14224) two-level recursive harnessing for Echo.

Connects two recursion loops while keeping model weights fixed and respecting
Echo's governed candidate registry, validation, and rollback safety chain:

1. **Level 1 — Task-level recursion (`Propose–Probe–Compose`)**:
   Refines the execution harness for a single task without requiring a
   ground-truth answer key. Each step proposes invariant (cross-task) and
   domain-specific harness edits, probes them against the task, contrasts the
   resulting execution traces on behavioral signals (errors eliminated,
   verifications gained, step efficiency, output substance, guard regressions),
   and composes non-conflicting winners. Supports both ``parallel`` (wider) and
   ``sequential`` (deeper) recursion.

2. **Level 2 — Harnessing-level recursion (`ImprovementHarness`)**:
   Persists adopted patterns, anti-patterns (from rejected/rolled-back edits),
   per-component effectiveness stats across all 8 Harness² components, and
   distilled meta-lessons to ``<data_dir>/harness_squared_improvement.json``.
   Future proposals read this state via ``build_proposer_context()`` so the
   improver itself improves over time.
"""

from __future__ import annotations

import argparse
import contextlib
import json
import os
import threading
import time
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

from runtime.platform.process.paths import app_paths
from runtime.safety.evolution.candidate_registry import (
    CandidateRegistry,
    EvolutionCandidate,
    GeneType,
)
from runtime.safety.evolution.runtime_deployment import CandidateRuntimeSelector

from ._harness_squared_probes import (
    ProbeRunnerFn,
    ProposerFn,
    _parse_llm_proposer_payload,  # noqa: F401
    _run_awaitable_sync,  # noqa: F401
    build_llm_proposer,
    build_planner_shadow_runner,
    build_shadow_probe_runner,
    compose_winning_patches,
    contrast_traces,
    default_deterministic_probe_runner,
    default_deterministic_proposer,
    render_harness_patch_context,
    shadow_review_to_probe_trace,
)

IMPROVEMENT_SCHEMA = "echo.harness_squared.improvement.v1"
RUN_RESULT_SCHEMA = "echo.harness_squared.run.v1"

_MAX_ADOPTED_PATTERNS = 64
_MAX_ANTI_PATTERNS = 64
_MAX_META_LESSONS = 24
_MAX_RECENT_RUNS = 20

# Canonical 8 Harness² editable components mapped to Echo's governed GeneType
# and materializable runtime patch operations.
HARNESS_COMPONENTS: dict[str, dict[str, Any]] = {
    "system_prompt": {
        "gene_type": GeneType.PROMPT,
        "scope_template": "prompt.{domain}",
        "default_op": "append_section",
        "kind": "invariant",
        "description": "High-level task framing and decomposition rules",
    },
    "guardrails": {
        "gene_type": GeneType.POLICY,
        "scope_template": "guardrails.{domain}",
        "default_op": "append_guardrail",
        "kind": "invariant",
        "description": "Pre-flight safety, verification, and retry constraints",
    },
    "memory": {
        "gene_type": GeneType.MEMORY,
        "scope_template": "memory.{domain}",
        "default_op": "inject_lesson",
        "kind": "domain",
        "description": "Procedural lessons injected into future similar tasks",
    },
    "tool_guidance": {
        "gene_type": GeneType.TOOL_GUIDANCE,
        "scope_template": "tool.{tool_name}",
        "default_op": "append_guidance",
        "kind": "domain",
        "description": "Targeted usage instructions for specific tools",
    },
    "subagents": {
        "gene_type": GeneType.ROUTING,
        "scope_template": "routing.{domain}",
        "default_op": "prefer_subagent",
        "kind": "domain",
        "description": "Delegation and specialist subagent routing hints",
    },
    "skills": {
        "gene_type": GeneType.SKILL,
        "scope_template": "skill.{domain}",
        "default_op": "register_forged_skill",
        "kind": "domain",
        "description": "Reusable forged multi-step skill definitions",
    },
    "scripts": {
        "gene_type": GeneType.SCRIPT,
        "scope_template": "scripts.{domain}",
        "default_op": "register_helper_spec",
        "kind": "domain",
        "description": "Deterministic helper script specifications",
    },
    "plugins": {
        "gene_type": GeneType.PLUGIN,
        "scope_template": "plugins.{domain}",
        "default_op": "enable_plugin_hint",
        "kind": "domain",
        "description": "Recommended plugin/connector hints for a domain",
    },
}


def _resolve_data_dir(data_dir: Path | str | None = None) -> Path:
    if data_dir is not None:
        return Path(data_dir)
    return app_paths().data_dir


def _sanitize_slug(raw: str, fallback: str = "general") -> str:
    cleaned = "".join(
        ch if ch.isalnum() or ch in ("_", "-") else "_" for ch in str(raw or "").strip().lower()
    )
    cleaned = "_".join(part for part in cleaned.split("_") if part)
    return cleaned[:48] or fallback


@dataclass(frozen=True)
class HarnessPatch:
    component: str
    gene_type: str
    scope: str
    patch: dict[str, Any]
    kind: str = "invariant"  # "invariant" | "domain" | "composed"
    rationale: str = ""
    target_signal: str = ""
    variant_id: str = ""

    def to_wire(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class ProbeTrace:
    variant_id: str
    output: str
    tool_calls: tuple[str, ...] = ()
    error_count: int = 0
    verification_passed: bool = False
    steps: int = 1
    latency_ms: float = 0.0
    guard_blocks: int = 0
    failure_signals: tuple[str, ...] = ()

    def to_wire(self) -> dict[str, Any]:
        data = asdict(self)
        data["tool_calls"] = list(self.tool_calls)
        data["failure_signals"] = list(self.failure_signals)
        return data


@dataclass(frozen=True)
class BehavioralContrast:
    candidate_id: str
    errors_eliminated: int
    verifications_gained: int
    step_delta: int
    guard_regression: bool
    output_delta: float
    score_delta: float
    adopted: bool
    evidence_notes: tuple[str, ...] = ()

    def to_wire(self) -> dict[str, Any]:
        data = asdict(self)
        data["evidence_notes"] = list(self.evidence_notes)
        return data


@dataclass(frozen=True)
class Harness2StepResult:
    step_index: int
    candidates: list[HarnessPatch]
    probes: list[ProbeTrace]
    contrasts: list[BehavioralContrast]
    winners: list[HarnessPatch]

    def to_wire(self) -> dict[str, Any]:
        return {
            "step_index": self.step_index,
            "candidates": [c.to_wire() for c in self.candidates],
            "probes": [p.to_wire() for p in self.probes],
            "contrasts": [c.to_wire() for c in self.contrasts],
            "winners": [w.to_wire() for w in self.winners],
        }


@dataclass(frozen=True)
class Harness2RunResult:
    ok: bool
    goal: str
    task_domain: str
    mode: str
    k: int
    dry_run: bool
    reference_trace: ProbeTrace
    final_trace: ProbeTrace
    steps: list[Harness2StepResult]
    composed_patches: list[HarnessPatch]
    registered_candidate_ids: list[str]
    improvement_version: int
    duration_ms: float
    schema: str = RUN_RESULT_SCHEMA

    def to_wire(self) -> dict[str, Any]:
        return {
            "ok": self.ok,
            "schema": self.schema,
            "goal": self.goal,
            "task_domain": self.task_domain,
            "mode": self.mode,
            "k": self.k,
            "dry_run": self.dry_run,
            "reference_trace": self.reference_trace.to_wire(),
            "final_trace": self.final_trace.to_wire(),
            "steps": [s.to_wire() for s in self.steps],
            "composed_patches": [p.to_wire() for p in self.composed_patches],
            "registered_candidate_ids": list(self.registered_candidate_ids),
            "improvement_version": self.improvement_version,
            "duration_ms": round(self.duration_ms, 2),
        }


# ---------------------------------------------------------------------------
# Level 2: Persistent ImprovementHarness (Meta-Recursion)
# ---------------------------------------------------------------------------


def _empty_improvement_state() -> dict[str, Any]:
    return {
        "schema": IMPROVEMENT_SCHEMA,
        "version": 0,
        "total_cycles": 0,
        "adopted_count": 0,
        "rejected_count": 0,
        "component_stats": {
            name: {"proposed": 0, "adopted": 0, "promoted": 0, "rolled_back": 0}
            for name in HARNESS_COMPONENTS
        },
        "adopted_patterns": [],
        "anti_patterns": [],
        "meta_lessons": [],
        "recent_runs": [],
    }


class ImprovementHarness:
    """Persistent meta-harness storing evidence-backed harnessing lessons."""

    def __init__(self, data_dir: Path | str | None = None) -> None:
        self._data_dir = _resolve_data_dir(data_dir)
        self._path = self._data_dir / "harness_squared_improvement.json"
        self._lock = threading.RLock()

    @property
    def path(self) -> Path:
        return self._path

    def _load(self) -> dict[str, Any]:
        if not self._path.is_file():
            return _empty_improvement_state()
        try:
            raw = json.loads(self._path.read_text(encoding="utf-8"))
        except (OSError, ValueError, UnicodeError):
            return _empty_improvement_state()
        if not isinstance(raw, dict):
            return _empty_improvement_state()
        state = _empty_improvement_state()
        state["version"] = int(raw.get("version") or 0)
        state["total_cycles"] = int(raw.get("total_cycles") or 0)
        state["adopted_count"] = int(raw.get("adopted_count") or 0)
        state["rejected_count"] = int(raw.get("rejected_count") or 0)
        raw_stats = raw.get("component_stats")
        if isinstance(raw_stats, dict):
            for name in HARNESS_COMPONENTS:
                entry = raw_stats.get(name)
                if isinstance(entry, dict):
                    state["component_stats"][name] = {
                        "proposed": int(entry.get("proposed") or 0),
                        "adopted": int(entry.get("adopted") or 0),
                        "promoted": int(entry.get("promoted") or 0),
                        "rolled_back": int(entry.get("rolled_back") or 0),
                    }
        for list_key in ("adopted_patterns", "anti_patterns", "meta_lessons", "recent_runs"):
            val = raw.get(list_key)
            if isinstance(val, list):
                state[list_key] = val
        return state

    def _save(self, state: dict[str, Any]) -> None:
        self._path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self._path.with_name(f"{self._path.name}.{os.getpid()}.tmp")
        try:
            tmp.write_text(json.dumps(state, ensure_ascii=False, indent=2), encoding="utf-8")
            os.replace(tmp, self._path)
        finally:
            with contextlib.suppress(OSError):
                tmp.unlink(missing_ok=True)

    def _append_meta_lesson(self, state: dict[str, Any], lesson: str) -> None:
        clean = " ".join(str(lesson or "").split()).strip()
        if not clean:
            return
        lessons: list[str] = [
            str(item) for item in state.get("meta_lessons") or [] if item != clean
        ]
        lessons.append(clean)
        state["meta_lessons"] = lessons[-_MAX_META_LESSONS:]

    def snapshot(self) -> dict[str, Any]:
        with self._lock:
            state = self._load()
            stats = state["component_stats"]
            ranked = sorted(
                (
                    (
                        name,
                        round(
                            (s["adopted"] + s["promoted"] * 1.5 - s["rolled_back"] * 2.0)
                            / max(1, s["proposed"]),
                            3,
                        ),
                    )
                    for name, s in stats.items()
                ),
                key=lambda item: item[1],
                reverse=True,
            )
            return {
                **state,
                "component_ranking": [{"component": n, "score": sc} for n, sc in ranked],
                "path": str(self._path),
            }

    def build_proposer_context(
        self,
        *,
        task_domain: str = "general",
        failure_signals: list[str] | None = None,
    ) -> dict[str, Any]:
        with self._lock:
            state = self._load()
        domain_key = _sanitize_slug(task_domain)
        sig_set = {str(s).strip().lower() for s in (failure_signals or []) if str(s).strip()}

        stats = state["component_stats"]
        scored: list[tuple[float, str]] = []
        for name in HARNESS_COMPONENTS:
            s = stats[name]
            net = (s["adopted"] + s["promoted"] * 2.0 - s["rolled_back"] * 2.5) / max(
                1.0, s["proposed"]
            )
            scored.append((round(net, 3), name))
        scored.sort(key=lambda item: item[0], reverse=True)
        preferred_components = [name for _, name in scored]

        anti_patterns = [
            ap
            for ap in state["anti_patterns"]
            if isinstance(ap, dict)
            and (ap.get("domain") in (domain_key, "general") or not ap.get("domain"))
        ]
        avoided_components = [
            str(ap.get("component"))
            for ap in anti_patterns
            if int(ap.get("count") or 0) >= 2 and ap.get("component") in HARNESS_COMPONENTS
        ]

        relevant_patterns = [
            pat
            for pat in state["adopted_patterns"]
            if isinstance(pat, dict)
            and (
                pat.get("domain") == domain_key
                or (sig_set and str(pat.get("failure_signal") or "").lower() in sig_set)
            )
        ][-6:]

        lessons = [str(item) for item in state["meta_lessons"][-6:]]
        lines: list[str] = []
        if lessons:
            lines.append("Evidence-backed Harness² meta-lessons:")
            for lesson in lessons:
                lines.append(f"- {lesson}")
        if avoided_components:
            lines.append(
                f"Avoid repeating rolled-back components in this domain: {', '.join(sorted(set(avoided_components)))}"
            )
        if relevant_patterns:
            lines.append("Previously adopted patterns:")
            for pat in relevant_patterns[-3:]:
                lines.append(
                    f"- [{pat.get('component')}] {pat.get('rationale')} (delta=+{pat.get('score_delta')})"
                )

        return {
            "domain": domain_key,
            "preferred_components": preferred_components,
            "avoided_components": sorted(set(avoided_components)),
            "relevant_patterns": relevant_patterns,
            "anti_patterns": anti_patterns[-6:],
            "meta_lessons": lessons,
            "prompt_block": "\n".join(lines),
        }

    def record_step_outcome(
        self,
        *,
        domain: str,
        mode: str,
        patches: list[HarnessPatch],
        contrasts: list[BehavioralContrast],
        composed_patches: list[HarnessPatch],
        registered_candidate_ids: list[str],
        final_score_delta: float,
    ) -> dict[str, Any]:
        domain_key = _sanitize_slug(domain)
        contrast_by_id = {c.candidate_id: c for c in contrasts}
        with self._lock:
            state = self._load()
            state["version"] += 1
            state["total_cycles"] += 1
            stats = state["component_stats"]

            for patch in patches:
                comp = patch.component if patch.component in stats else "system_prompt"
                stats[comp]["proposed"] += 1
                c = contrast_by_id.get(patch.variant_id)
                if c is not None and c.adopted:
                    stats[comp]["adopted"] += 1
                    state["adopted_count"] += 1
                elif c is not None:
                    state["rejected_count"] += 1
                    if c.guard_regression:
                        self._upsert_anti_pattern(
                            state,
                            domain=domain_key,
                            component=comp,
                            reason="guard_regression",
                        )

            for winner in composed_patches:
                c = contrast_by_id.get(winner.variant_id)
                delta = c.score_delta if c is not None else final_score_delta
                self._upsert_adopted_pattern(
                    state,
                    domain=domain_key,
                    failure_signal=winner.target_signal,
                    component=winner.component,
                    rationale=winner.rationale,
                    patch=winner.patch,
                    score_delta=delta,
                )
                self._append_meta_lesson(
                    state,
                    f"In '{domain_key}', editing '{winner.component}' ({winner.kind}) "
                    f"improved trace score by +{delta:.2f}: {winner.rationale}",
                )

            runs: list[dict[str, Any]] = list(state.get("recent_runs") or [])
            runs.append(
                {
                    "ts": time.time(),
                    "domain": domain_key,
                    "mode": mode,
                    "proposed": len(patches),
                    "adopted": len(composed_patches),
                    "registered_candidates": list(registered_candidate_ids),
                    "score_delta": round(final_score_delta, 3),
                }
            )
            state["recent_runs"] = runs[-_MAX_RECENT_RUNS:]
            self._save(state)
            return state

    def record_lifecycle_feedback(
        self,
        *,
        component: str,
        domain: str = "general",
        outcome: str,
        reason: str = "",
    ) -> dict[str, Any]:
        """Feed Shadow/Canary/RSI promotion or rollback results back into Level 2."""
        comp = component if component in HARNESS_COMPONENTS else "memory"
        domain_key = _sanitize_slug(domain)
        norm_outcome = str(outcome or "").strip().lower()
        with self._lock:
            state = self._load()
            state["version"] += 1
            stats = state["component_stats"]
            if norm_outcome == "promoted":
                stats[comp]["promoted"] += 1
                self._append_meta_lesson(
                    state,
                    f"Promoted '{comp}' patch passed hard gate in '{domain_key}'.",
                )
            elif norm_outcome in {"rolled_back", "rejected"}:
                stats[comp]["rolled_back"] += 1
                self._upsert_anti_pattern(
                    state,
                    domain=domain_key,
                    component=comp,
                    reason=reason or norm_outcome,
                )
                self._append_meta_lesson(
                    state,
                    f"Avoid naive '{comp}' edits in '{domain_key}' ({reason or norm_outcome}).",
                )
            self._save(state)
            return state

    def _upsert_adopted_pattern(
        self,
        state: dict[str, Any],
        *,
        domain: str,
        failure_signal: str,
        component: str,
        rationale: str,
        patch: dict[str, Any],
        score_delta: float,
    ) -> None:
        patterns: list[dict[str, Any]] = list(state.get("adopted_patterns") or [])
        for existing in patterns:
            if (
                existing.get("domain") == domain
                and existing.get("component") == component
                and existing.get("failure_signal") == failure_signal
                and existing.get("rationale") == rationale
            ):
                existing["wins"] = int(existing.get("wins") or 1) + 1
                existing["score_delta"] = round(
                    max(float(existing.get("score_delta") or 0), score_delta), 3
                )
                state["adopted_patterns"] = patterns[-_MAX_ADOPTED_PATTERNS:]
                return
        patterns.append(
            {
                "domain": domain,
                "failure_signal": failure_signal,
                "component": component,
                "rationale": rationale,
                "patch": patch,
                "score_delta": round(score_delta, 3),
                "wins": 1,
            }
        )
        state["adopted_patterns"] = patterns[-_MAX_ADOPTED_PATTERNS:]

    def _upsert_anti_pattern(
        self,
        state: dict[str, Any],
        *,
        domain: str,
        component: str,
        reason: str,
    ) -> None:
        antis: list[dict[str, Any]] = list(state.get("anti_patterns") or [])
        clean_reason = str(reason or "regression")[:120]
        for existing in antis:
            if (
                existing.get("domain") == domain
                and existing.get("component") == component
                and existing.get("reason") == clean_reason
            ):
                existing["count"] = int(existing.get("count") or 1) + 1
                state["anti_patterns"] = antis[-_MAX_ANTI_PATTERNS:]
                return
        antis.append(
            {
                "domain": domain,
                "component": component,
                "reason": clean_reason,
                "count": 1,
            }
        )
        state["anti_patterns"] = antis[-_MAX_ANTI_PATTERNS:]


class HarnessSquaredEngine:
    """Two-level Harness² orchestrator backed by Echo's CandidateRegistry."""

    def __init__(
        self,
        *,
        data_dir: Path | str | None = None,
        registry: CandidateRegistry | None = None,
        improvement_harness: ImprovementHarness | None = None,
    ) -> None:
        self._data_dir = _resolve_data_dir(data_dir)
        self._registry = registry or CandidateRegistry(
            self._data_dir / "evolution_candidates.jsonl"
        )
        self._improvement = improvement_harness or ImprovementHarness(self._data_dir)

    @property
    def registry(self) -> CandidateRegistry:
        return self._registry

    @property
    def improvement_harness(self) -> ImprovementHarness:
        return self._improvement

    def _register_composed_patch(
        self,
        patch: HarnessPatch,
        *,
        domain: str,
        mode: str,
        contrast: BehavioralContrast | None,
    ) -> str:
        # Validate materializability strictly before persisting to registry.
        probe_candidate = EvolutionCandidate(
            candidate_id="cand_preview",
            gene_type=GeneType(patch.gene_type),
            scope=patch.scope,
            patch=dict(patch.patch),
            proposer="harness_squared",
        )
        CandidateRuntimeSelector.validate_materializable(probe_candidate)
        record = self._registry.propose(
            gene_type=GeneType(patch.gene_type),
            scope=patch.scope,
            patch=dict(patch.patch),
            proposer="harness_squared",
            task_domain=domain,
            risk_level="low" if patch.kind == "invariant" else "medium",
            source_failures=[patch.target_signal] if patch.target_signal else [],
            metadata={
                "harness2_component": patch.component,
                "harness2_kind": patch.kind,
                "harness2_mode": mode,
                "rationale": patch.rationale,
                "contrast_score_delta": contrast.score_delta if contrast else 0.0,
                "evidence_notes": list(contrast.evidence_notes) if contrast else [],
            },
        )
        return record.candidate_id

    def run(
        self,
        goal: str,
        *,
        task_domain: str = "general",
        mode: str = "parallel",
        k: int = 2,
        dry_run: bool = False,
        probe_runner: ProbeRunnerFn | None = None,
        proposer_fn: ProposerFn | None = None,
    ) -> Harness2RunResult:
        t0 = time.perf_counter()
        if mode not in {"parallel", "sequential"}:
            raise ValueError(f"mode must be 'parallel' or 'sequential', got {mode!r}")
        budget_k = max(1, min(4, int(k)))
        domain_key = _sanitize_slug(task_domain)
        runner = probe_runner or default_deterministic_probe_runner
        proposer = proposer_fn or default_deterministic_proposer

        reference_trace = runner(goal, [], 0)
        improvement_ctx = self._improvement.build_proposer_context(
            task_domain=domain_key,
            failure_signals=list(reference_trace.failure_signals),
        )

        steps: list[Harness2StepResult] = []
        all_candidates: list[HarnessPatch] = []
        all_contrasts: list[BehavioralContrast] = []
        composed_patches: list[HarnessPatch] = []
        current_trace = reference_trace

        if mode == "parallel":
            candidates = proposer(
                goal, reference_trace, domain_key, max(2, budget_k), improvement_ctx, 0
            )
            probes: list[ProbeTrace] = []
            contrasts: list[BehavioralContrast] = []
            for cand in candidates:
                raw_probe = runner(goal, [cand], 0)
                trace = ProbeTrace(
                    variant_id=cand.variant_id,
                    output=raw_probe.output,
                    tool_calls=raw_probe.tool_calls,
                    error_count=raw_probe.error_count,
                    verification_passed=raw_probe.verification_passed,
                    steps=raw_probe.steps,
                    latency_ms=raw_probe.latency_ms,
                    guard_blocks=raw_probe.guard_blocks,
                    failure_signals=raw_probe.failure_signals,
                )
                probes.append(trace)
                contrasts.append(contrast_traces(reference_trace, trace))
            winners = compose_winning_patches(candidates, contrasts)
            composed_patches = list(winners)
            if composed_patches:
                current_trace = runner(goal, composed_patches, 0)
            steps.append(
                Harness2StepResult(
                    step_index=0,
                    candidates=candidates,
                    probes=probes,
                    contrasts=contrasts,
                    winners=winners,
                )
            )
            all_candidates.extend(candidates)
            all_contrasts.extend(contrasts)
        else:
            # Sequential recursion: carry composed harness & best trace forward.
            for step_idx in range(budget_k):
                candidates = proposer(goal, current_trace, domain_key, 2, improvement_ctx, step_idx)
                probes = []
                contrasts = []
                for cand in candidates:
                    trial_harness = [*composed_patches, cand]
                    raw_probe = runner(goal, trial_harness, step_idx)
                    trace = ProbeTrace(
                        variant_id=cand.variant_id,
                        output=raw_probe.output,
                        tool_calls=raw_probe.tool_calls,
                        error_count=raw_probe.error_count,
                        verification_passed=raw_probe.verification_passed,
                        steps=raw_probe.steps,
                        latency_ms=raw_probe.latency_ms,
                        guard_blocks=raw_probe.guard_blocks,
                        failure_signals=raw_probe.failure_signals,
                    )
                    probes.append(trace)
                    contrasts.append(contrast_traces(current_trace, trace))
                winners = compose_winning_patches(candidates, contrasts)
                if winners:
                    by_slot = {(p.gene_type, p.scope): p for p in composed_patches}
                    for w in winners:
                        by_slot[(w.gene_type, w.scope)] = w
                    composed_patches = list(by_slot.values())
                    current_trace = runner(goal, composed_patches, step_idx)
                steps.append(
                    Harness2StepResult(
                        step_index=step_idx,
                        candidates=candidates,
                        probes=probes,
                        contrasts=contrasts,
                        winners=winners,
                    )
                )
                all_candidates.extend(candidates)
                all_contrasts.extend(contrasts)

        contrast_by_id = {c.candidate_id: c for c in all_contrasts}
        registered_ids: list[str] = []
        if not dry_run:
            for patch in composed_patches:
                cid = self._register_composed_patch(
                    patch,
                    domain=domain_key,
                    mode=mode,
                    contrast=contrast_by_id.get(patch.variant_id),
                )
                registered_ids.append(cid)
            final_contrast = contrast_traces(reference_trace, current_trace)
            updated_state = self._improvement.record_step_outcome(
                domain=domain_key,
                mode=mode,
                patches=all_candidates,
                contrasts=all_contrasts,
                composed_patches=composed_patches,
                registered_candidate_ids=registered_ids,
                final_score_delta=final_contrast.score_delta,
            )
            imp_version = int(updated_state["version"])
        else:
            imp_version = int(self._improvement.snapshot()["version"])

        return Harness2RunResult(
            ok=True,
            goal=goal,
            task_domain=domain_key,
            mode=mode,
            k=budget_k,
            dry_run=dry_run,
            reference_trace=reference_trace,
            final_trace=current_trace,
            steps=steps,
            composed_patches=composed_patches,
            registered_candidate_ids=registered_ids,
            improvement_version=imp_version,
            duration_ms=(time.perf_counter() - t0) * 1000.0,
        )


def run_harness_squared(
    goal: str,
    *,
    task_domain: str = "general",
    mode: str = "parallel",
    k: int = 2,
    dry_run: bool = False,
    data_dir: Path | str | None = None,
    probe_runner: ProbeRunnerFn | None = None,
    proposer_fn: ProposerFn | None = None,
) -> Harness2RunResult:
    """Run one Harness² recursive harnessing cycle against Echo's data directory."""
    engine = HarnessSquaredEngine(data_dir=data_dir)
    return engine.run(
        goal,
        task_domain=task_domain,
        mode=mode,
        k=k,
        dry_run=dry_run,
        probe_runner=probe_runner,
        proposer_fn=proposer_fn,
    )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Echo Harness² recursive agent harnessing demo")
    parser.add_argument(
        "--goal", default="Verify multi-step desktop workflow output", help="Task goal"
    )
    parser.add_argument("--domain", default="general", help="Task domain slug")
    parser.add_argument("--mode", choices=("parallel", "sequential"), default="parallel")
    parser.add_argument("--k", type=int, default=2, help="Task-level recursion budget (1-4)")
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--json", action="store_true", dest="as_json")
    args = parser.parse_args(argv)

    result = run_harness_squared(
        args.goal,
        task_domain=args.domain,
        mode=args.mode,
        k=args.k,
        dry_run=args.dry_run,
    )
    if args.as_json:
        print(json.dumps(result.to_wire(), ensure_ascii=False, indent=2))
    else:
        print(
            f"Harness² ({result.mode}, k={result.k}, domain={result.task_domain}) "
            f"ref_errors={result.reference_trace.error_count} -> final_errors={result.final_trace.error_count}, "
            f"verified={result.reference_trace.verification_passed} -> {result.final_trace.verification_passed}, "
            f"composed={len(result.composed_patches)}, registered={len(result.registered_candidate_ids)}, "
            f"improvement_v={result.improvement_version}, {result.duration_ms:.1f}ms"
        )
        for p in result.composed_patches:
            print(f"  + [{p.component}/{p.kind}] {p.scope}: {p.rationale}")
    return 0


__all__ = [
    "HARNESS_COMPONENTS",
    "IMPROVEMENT_SCHEMA",
    "RUN_RESULT_SCHEMA",
    "BehavioralContrast",
    "Harness2RunResult",
    "Harness2StepResult",
    "HarnessPatch",
    "HarnessSquaredEngine",
    "ImprovementHarness",
    "ProbeTrace",
    "build_llm_proposer",
    "build_planner_shadow_runner",
    "build_shadow_probe_runner",
    "compose_winning_patches",
    "contrast_traces",
    "default_deterministic_probe_runner",
    "default_deterministic_proposer",
    "render_harness_patch_context",
    "run_harness_squared",
    "shadow_review_to_probe_trace",
]


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
