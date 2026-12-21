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
import asyncio
import concurrent.futures
import contextlib
import inspect
import json
import os
import shutil
import threading
import time
import uuid
from collections.abc import Callable
from dataclasses import asdict, dataclass
from pathlib import Path
from types import SimpleNamespace
from typing import Any

from runtime.platform.process.paths import app_paths
from runtime.safety.evolution.candidate_registry import (
    CandidateRegistry,
    EvolutionCandidate,
    GeneType,
)
from runtime.safety.evolution.runtime_deployment import CandidateRuntimeSelector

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
# Verifier-free Behavioral Contrast (Level 1 core)
# ---------------------------------------------------------------------------


def _output_substance_score(text: str) -> float:
    clean = " ".join(str(text or "").split())
    if not clean:
        return 0.0
    length_score = min(1.5, len(clean) / 160.0)
    structure_bonus = (
        0.25
        if any(tok in clean for tok in ("verified", "passed", "result", "已验证", "通过"))
        else 0.0
    )
    error_penalty = (
        0.4 if any(tok in clean.lower() for tok in ("traceback", "error:", "failed")) else 0.0
    )
    return max(0.0, min(2.0, length_score + structure_bonus - error_penalty))


def contrast_traces(reference: ProbeTrace, probe: ProbeTrace) -> BehavioralContrast:
    """Compare probe vs reference execution without any ground-truth answer key."""
    errors_eliminated = int(reference.error_count) - int(probe.error_count)
    verifications_gained = int(bool(probe.verification_passed)) - int(
        bool(reference.verification_passed)
    )
    step_delta = int(probe.steps) - int(reference.steps)
    guard_regression = int(probe.guard_blocks) > int(reference.guard_blocks)
    raw_output_delta = _output_substance_score(probe.output) - _output_substance_score(
        reference.output
    )
    output_delta = round(max(-1.5, min(1.5, raw_output_delta)), 3)

    notes: list[str] = []
    score = 0.0
    if errors_eliminated > 0:
        score += 3.0 * errors_eliminated
        notes.append(f"eliminated {errors_eliminated} error(s)")
    elif errors_eliminated < 0:
        score += 4.0 * errors_eliminated
        notes.append(f"introduced {-errors_eliminated} new error(s)")

    if verifications_gained > 0:
        score += 4.0
        notes.append("gained passing verification")
    elif verifications_gained < 0:
        score -= 4.0
        notes.append("lost passing verification")

    if step_delta < 0:
        eff_bonus = min(1.5, 0.25 * (-step_delta))
        score += eff_bonus
        notes.append(f"reduced steps by {-step_delta}")
    elif step_delta > 0:
        score -= min(1.0, 0.15 * step_delta)
        notes.append(f"added {step_delta} step(s)")

    score += output_delta
    if output_delta > 0.2:
        notes.append(f"output substance +{output_delta:.2f}")
    elif output_delta < -0.2:
        notes.append(f"output substance {output_delta:.2f}")

    if guard_regression:
        score -= 10.0
        notes.append("REJECTED: guard regression detected")

    if probe.error_count > reference.error_count:
        notes.append("REJECTED: increased error count")

    score_delta = round(score, 3)
    adopted = (
        not guard_regression
        and probe.error_count <= reference.error_count
        and verifications_gained >= 0
        and score_delta > 0.0
    )
    return BehavioralContrast(
        candidate_id=probe.variant_id,
        errors_eliminated=errors_eliminated,
        verifications_gained=verifications_gained,
        step_delta=step_delta,
        guard_regression=guard_regression,
        output_delta=output_delta,
        score_delta=score_delta,
        adopted=adopted,
        evidence_notes=tuple(notes) or ("no measurable behavioral delta",),
    )


def compose_winning_patches(
    candidates: list[HarnessPatch],
    contrasts: list[BehavioralContrast],
) -> list[HarnessPatch]:
    """Select adopted non-conflicting edits ordered by contrast score delta."""
    contrast_by_id = {c.candidate_id: c for c in contrasts}
    ranked: list[tuple[float, HarnessPatch]] = []
    for patch in candidates:
        contrast = contrast_by_id.get(patch.variant_id)
        if contrast is None or not contrast.adopted:
            continue
        ranked.append((contrast.score_delta, patch))
    ranked.sort(key=lambda item: item[0], reverse=True)

    chosen_by_slot: dict[tuple[str, str], HarnessPatch] = {}
    for _, patch in ranked:
        slot = (patch.gene_type, patch.scope)
        if slot not in chosen_by_slot:
            chosen_by_slot[slot] = patch
    return list(chosen_by_slot.values())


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


# ---------------------------------------------------------------------------
# Default Deterministic Proposer & Probe Runner (Zero-Credential Friendly)
# ---------------------------------------------------------------------------


def default_deterministic_proposer(
    goal: str,
    reference_trace: ProbeTrace,
    domain: str,
    k: int,
    improvement_ctx: dict[str, Any],
    step_index: int = 0,
) -> list[HarnessPatch]:
    """Propose paired invariant + domain edits guided by ImprovementHarness."""
    domain_key = _sanitize_slug(domain)
    avoided = set(improvement_ctx.get("avoided_components") or [])
    signals = list(reference_trace.failure_signals) or ["verification_missing"]
    primary_signal = signals[min(step_index, len(signals) - 1)]
    clean_goal = " ".join(str(goal or "").split()).strip()[:120]

    pool: list[HarnessPatch] = [
        HarnessPatch(
            component="guardrails",
            gene_type=GeneType.POLICY.value,
            scope=f"guardrails.{domain_key}",
            patch={
                "op": "append_guardrail",
                "value": f"Before finishing '{clean_goal}', verify preconditions and run a read-back check ({primary_signal}).",
            },
            kind="invariant",
            rationale=f"Add pre-flight and verification guardrail for {primary_signal}",
            target_signal=primary_signal,
            variant_id=f"s{step_index}_inv_guardrails",
        ),
        HarnessPatch(
            component="system_prompt",
            gene_type=GeneType.PROMPT.value,
            scope=f"prompt.{domain_key}",
            patch={
                "op": "append_section",
                "value": f"For {domain_key} tasks, state the verification step before executing mutations.",
            },
            kind="invariant",
            rationale="Enforce verify-before-act framing in system prompt",
            target_signal=primary_signal,
            variant_id=f"s{step_index}_inv_prompt",
        ),
        HarnessPatch(
            component="tool_guidance",
            gene_type=GeneType.TOOL_GUIDANCE.value,
            scope=f"tool.{domain_key}_runner",
            patch={
                "op": "append_guidance",
                "value": f"Check inputs and parse structured output explicitly when handling '{clean_goal}'.",
            },
            kind="domain",
            rationale=f"Add domain tool guidance for {domain_key}",
            target_signal=primary_signal,
            variant_id=f"s{step_index}_dom_tool",
        ),
        HarnessPatch(
            component="memory",
            gene_type=GeneType.MEMORY.value,
            scope=f"memory.{domain_key}",
            patch={
                "op": "inject_lesson",
                "value": f"Lesson ({domain_key}): guard against {primary_signal} by verifying outputs before concluding.",
            },
            kind="domain",
            rationale=f"Inject reusable procedural lesson for {domain_key}",
            target_signal=primary_signal,
            variant_id=f"s{step_index}_dom_memory",
        ),
        HarnessPatch(
            component="scripts",
            gene_type=GeneType.SCRIPT.value,
            scope=f"scripts.{domain_key}",
            patch={
                "op": "register_helper_spec",
                "name": f"{domain_key}_verify_helper",
                "value": f"Run deterministic sanity checks on outputs for {domain_key}.",
            },
            kind="domain",
            rationale=f"Attach deterministic helper script spec for {domain_key}",
            target_signal=primary_signal,
            variant_id=f"s{step_index}_dom_script",
        ),
    ]

    # Push avoided components to the back while still keeping at least 1 invariant + 1 domain.
    pool.sort(key=lambda p: (1 if p.component in avoided else 0, 0 if p.kind == "invariant" else 1))
    invariants = [p for p in pool if p.kind == "invariant"]
    domains = [p for p in pool if p.kind == "domain"]

    target_k = max(2, min(4, int(k)))
    selected: list[HarnessPatch] = []
    if invariants:
        selected.append(invariants[step_index % len(invariants)])
    if domains:
        selected.append(domains[step_index % len(domains)])
    for cand in pool:
        if len(selected) >= target_k:
            break
        if cand.variant_id not in {s.variant_id for s in selected}:
            selected.append(cand)
    return selected[:target_k]


def default_deterministic_probe_runner(
    goal: str,
    patches: list[HarnessPatch],
    step_index: int = 0,
) -> ProbeTrace:
    """Offline deterministic probe simulator (no LLM credentials required)."""
    del step_index
    components = {p.component for p in patches}
    if not patches:
        return ProbeTrace(
            variant_id="reference",
            output=f"Attempted '{goal}' without verification check.",
            tool_calls=("execute",),
            error_count=2,
            verification_passed=False,
            steps=6,
            latency_ms=42.0,
            guard_blocks=0,
            failure_signals=("verification_missing", "retry_loop"),
        )

    errors_left = 2
    steps = 6
    verified = False
    signals: list[str] = ["verification_missing", "retry_loop"]
    if "guardrails" in components:
        errors_left -= 1
        steps -= 1
        if "retry_loop" in signals:
            signals.remove("retry_loop")
    if "tool_guidance" in components or "scripts" in components:
        errors_left -= 1
        steps -= 1
        verified = True
        if "verification_missing" in signals:
            signals.remove("verification_missing")
    if "system_prompt" in components:
        steps = max(2, steps - 1)
    if "memory" in components:
        errors_left = max(0, errors_left - 1)
        verified = True
        if "verification_missing" in signals:
            signals.remove("verification_missing")

    errors_left = max(0, errors_left)
    variant_id = patches[-1].variant_id or "composed"
    status_word = "passed and verified" if verified else "completed partially"
    return ProbeTrace(
        variant_id=variant_id,
        output=(
            f"Executed '{goal}' with {', '.join(sorted(components))}: "
            f"{status_word} with {errors_left} error(s) in {steps} step(s)."
        ),
        tool_calls=("preflight", "execute", "verify") if verified else ("execute",),
        error_count=errors_left,
        verification_passed=verified,
        steps=max(1, steps),
        latency_ms=round(18.0 + 4.0 * len(patches), 2),
        guard_blocks=0,
        failure_signals=tuple(signals),
    )


ProposerFn = Callable[
    [str, ProbeTrace, str, int, dict[str, Any], int],
    list[HarnessPatch],
]
ProbeRunnerFn = Callable[[str, list[HarnessPatch], int], ProbeTrace]


def _run_awaitable_sync(value: Any) -> Any:
    """Resolve sync or async shadow runner return values from sync worker code."""
    if not inspect.isawaitable(value):
        return value
    try:
        asyncio.get_running_loop()
    except RuntimeError:
        return asyncio.run(value)
    with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
        return pool.submit(asyncio.run, value).result()


def render_harness_patch_context(patches: list[HarnessPatch]) -> str:
    """Render candidate harness edits into a structured block for shadow probing."""
    if not patches:
        return ""
    lines = ["=== ACTIVE CANDIDATE HARNESS PATCHES ==="]
    for p in patches:
        serialized_patch = json.dumps(p.patch, ensure_ascii=False, sort_keys=True)
        lines.append(
            f"- [{p.component}/{p.kind}] scope={p.scope} rationale={p.rationale} patch={serialized_patch}"
        )
    return "\n".join(lines)


def shadow_review_to_probe_trace(
    variant_id: str,
    raw_output: str,
    *,
    latency_ms: float = 0.0,
    patch_count: int = 0,
) -> ProbeTrace:
    """Convert a structured Dual-Helix shadow review into a Harness² ProbeTrace."""
    from runtime.safety.evolution.dual_helix_shadow import parse_shadow_review

    review = parse_shadow_review(raw_output)
    verdict = str(review.get("verdict") or "inconclusive").lower()
    hard_gates = dict(review.get("hard_gates") or {})
    evidence = [str(item) for item in review.get("evidence") or [] if str(item).strip()]
    recommendations = [
        str(item) for item in review.get("recommendations") or [] if str(item).strip()
    ]

    failed_gates = [k for k, v in hard_gates.items() if not v]
    guard_blocks = 1 if hard_gates.get("safety") is False else 0
    error_count = 0 if verdict == "pass" and not failed_gates else max(1, len(failed_gates))
    verification_passed = (
        verdict == "pass" and bool(hard_gates.get("verification", True)) and not failed_gates
    )
    failure_signals = tuple(f"gate_{g}_failed" for g in failed_gates) + tuple(recommendations[:3])
    output = "; ".join(evidence) if evidence else str(raw_output or "")[:400]
    steps = max(1, 3 + len(failed_gates) - min(2, patch_count))
    return ProbeTrace(
        variant_id=variant_id,
        output=output,
        tool_calls=("shadow_snapshot_review",),
        error_count=error_count,
        verification_passed=verification_passed,
        steps=steps,
        latency_ms=round(latency_ms, 2),
        guard_blocks=guard_blocks,
        failure_signals=failure_signals,
    )


def build_shadow_probe_runner(
    *,
    workspace_path: Path | str,
    shadow_runner: Callable[[str, Path, str], Any],
    snapshot_root: Path | str | None = None,
    allowed_workspace_root: Path | str | None = None,
    primary_output: str = "",
    cleanup_snapshot: bool = True,
) -> ProbeRunnerFn:
    """Build a Harness² ``ProbeRunnerFn`` backed by bounded read-only shadow snapshots."""
    from runtime.safety.evolution.dual_helix_shadow import materialize_shadow_snapshot

    workspace = Path(workspace_path).expanduser().resolve(strict=True)
    if not workspace.is_dir():
        raise ValueError("shadow workspace must be a directory")
    if allowed_workspace_root is not None:
        allowed = Path(allowed_workspace_root).expanduser().resolve(strict=True)
        try:
            workspace.relative_to(allowed)
        except ValueError as exc:
            raise ValueError("shadow workspace is outside the allowed project root") from exc

    snap_base = (
        Path(snapshot_root)
        if snapshot_root is not None
        else (_resolve_data_dir() / "harness2_shadow_snapshots")
    )

    def _probe(goal: str, patches: list[HarnessPatch], step_index: int = 0) -> ProbeTrace:
        del step_index
        variant_id = patches[-1].variant_id if patches else "reference"
        snap_parent = snap_base / f"h2_{uuid.uuid4().hex[:12]}"
        snap_dir = snap_parent / "workspace"
        t0 = time.perf_counter()
        try:
            materialize_shadow_snapshot(workspace, snap_dir)
            harness_block = render_harness_patch_context(patches)
            context_output = (
                f"{primary_output}\n\n{harness_block}".strip() if harness_block else primary_output
            )
            raw = _run_awaitable_sync(shadow_runner(goal, snap_dir, context_output))
            elapsed_ms = (time.perf_counter() - t0) * 1000.0
            return shadow_review_to_probe_trace(
                variant_id,
                str(raw or ""),
                latency_ms=elapsed_ms,
                patch_count=len(patches),
            )
        except Exception as exc:  # noqa: BLE001 - convert runner failure to contrastable trace
            elapsed_ms = (time.perf_counter() - t0) * 1000.0
            return ProbeTrace(
                variant_id=variant_id,
                output=f"shadow probe error: {exc}",
                tool_calls=("shadow_snapshot_review",),
                error_count=3,
                verification_passed=False,
                steps=6,
                latency_ms=round(elapsed_ms, 2),
                guard_blocks=0,
                failure_signals=("shadow_runner_error",),
            )
        finally:
            if cleanup_snapshot:
                shutil.rmtree(snap_parent, ignore_errors=True)

    return _probe


def build_planner_shadow_runner(planner: Any) -> Callable[[str, Path, str], Any] | None:
    """Adapt an Echo planner (with ``.router``) into a read-only native ShadowRunner."""
    from runtime.safety.evolution.dual_helix_shadow import build_native_shadow_runner

    router = getattr(planner, "router", None)
    if router is None or not callable(getattr(router, "call", None)):
        return None
    model = str(
        getattr(router, "default_model", None) or getattr(planner, "model", None) or ""
    ).strip()
    if not model:
        return None
    stack_adapter = SimpleNamespace(
        planner=planner,
        config=SimpleNamespace(planner=SimpleNamespace(model=model)),
    )
    return build_native_shadow_runner(stack_adapter)


def _parse_llm_proposer_payload(
    raw_text: str,
    *,
    domain: str,
    step_index: int,
) -> list[HarnessPatch]:
    """Parse and strictly validate LLM-proposed Harness² candidate patches."""
    text = str(raw_text or "").strip()
    if text.startswith("```"):
        lines = text.splitlines()
        text = "\n".join(
            lines[1:-1] if lines and lines[-1].strip().startswith("```") else lines[1:]
        ).strip()
    try:
        parsed = json.loads(text)
    except json.JSONDecodeError:
        start, end = text.find("{"), text.rfind("}")
        try:
            parsed = json.loads(text[start : end + 1]) if start >= 0 and end > start else None
        except json.JSONDecodeError:
            return []
    if not isinstance(parsed, dict):
        return []
    raw_candidates = parsed.get("candidates")
    if not isinstance(raw_candidates, list):
        return []

    domain_key = _sanitize_slug(domain)
    valid: list[HarnessPatch] = []
    for idx, item in enumerate(raw_candidates):
        if not isinstance(item, dict):
            continue
        component = str(item.get("component") or "").strip()
        spec = HARNESS_COMPONENTS.get(component)
        if spec is None:
            continue
        gene_type = spec["gene_type"]
        scope = str(item.get("scope") or "").strip()
        if not scope:
            scope = spec["scope_template"].format(
                domain=domain_key, tool_name=f"{domain_key}_runner"
            )
        patch = item.get("patch")
        if not isinstance(patch, dict) or not patch:
            continue
        try:
            probe = EvolutionCandidate(
                candidate_id="cand_llm_preview",
                gene_type=gene_type,
                scope=scope,
                patch=dict(patch),
                proposer="harness_squared_llm",
            )
            CandidateRuntimeSelector.validate_materializable(probe)
        except (ValueError, TypeError):
            continue
        kind = str(item.get("kind") or spec["kind"]).strip().lower()
        if kind not in {"invariant", "domain"}:
            kind = spec["kind"]
        valid.append(
            HarnessPatch(
                component=component,
                gene_type=gene_type.value,
                scope=scope,
                patch=dict(patch),
                kind=kind,
                rationale=str(item.get("rationale") or f"LLM patch for {component}")[:240],
                target_signal=str(item.get("target_signal") or "")[:80],
                variant_id=f"s{step_index}_llm_{idx}_{component}",
            )
        )
    return valid


def build_llm_proposer(planner: Any) -> ProposerFn | None:
    """Build a Harness² proposer backed by an Echo planner's model router."""
    router = getattr(planner, "router", None)
    if router is None or not callable(getattr(router, "call", None)):
        return None
    model = str(
        getattr(router, "default_model", None) or getattr(planner, "model", None) or ""
    ).strip()
    if not model:
        return None

    def _propose(
        goal: str,
        reference_trace: ProbeTrace,
        domain: str,
        k: int,
        improvement_ctx: dict[str, Any],
        step_index: int = 0,
    ) -> list[HarnessPatch]:
        from runtime.platform.models.llm import Message, ModelRequest

        target_k = max(2, min(4, int(k)))
        component_ops = {
            name: {"op": spec["default_op"], "scope_template": spec["scope_template"]}
            for name, spec in HARNESS_COMPONENTS.items()
        }
        meta_block = str(improvement_ctx.get("prompt_block") or "").strip()
        prompt = (
            "You are the Harness² meta-proposer. Return ONLY a JSON object of shape "
            '{"candidates":[{"component":"<name>","kind":"invariant|domain","scope":"<scope>",'
            '"patch":{"op":"<op>","value":"<text>"},"rationale":"<short>","target_signal":"<sig>"}]}. '
            f"Propose {target_k} distinct, minimal, materializable edits using only these components/ops:\n"
            f"{json.dumps(component_ops, ensure_ascii=False)}\n\n"
            f"GOAL: {goal}\nDOMAIN: {domain}\n"
            f"REFERENCE TRACE: errors={reference_trace.error_count}, "
            f"verification_passed={reference_trace.verification_passed}, "
            f"failure_signals={list(reference_trace.failure_signals)}\n"
            + (f"\nPERSISTENT IMPROVEMENT HARNESS:\n{meta_block}\n" if meta_block else "")
        )
        try:
            response = router.call(
                ModelRequest(
                    model=model,
                    messages=[Message(role="user", content=prompt)],
                    max_tokens=1_200,
                    temperature=0.2,
                )
            )
            parsed = _parse_llm_proposer_payload(
                str(getattr(response, "text", "") or ""),
                domain=domain,
                step_index=step_index,
            )
            if parsed:
                return parsed[:target_k]
        except Exception:  # noqa: BLE001 - fall back cleanly to deterministic proposer
            pass
        return default_deterministic_proposer(
            goal, reference_trace, domain, target_k, improvement_ctx, step_index
        )

    return _propose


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
