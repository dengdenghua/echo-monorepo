"""Default deterministic & shadow/LLM proposer/probe helpers for Harness²."""

from __future__ import annotations

import asyncio
import concurrent.futures
import inspect
import json
import shutil
import time
import uuid
from collections.abc import Callable
from pathlib import Path
from types import SimpleNamespace
from typing import TYPE_CHECKING, Any

from runtime.safety.evolution.candidate_registry import (
    EvolutionCandidate,
    GeneType,
)
from runtime.safety.evolution.runtime_deployment import CandidateRuntimeSelector

if TYPE_CHECKING:
    from .harness_squared import BehavioralContrast, HarnessPatch, ProbeTrace

ProposerFn = Callable[
    [str, Any, str, int, dict[str, Any], int],
    list[Any],
]
ProbeRunnerFn = Callable[[str, list[Any], int], Any]


def default_deterministic_proposer(
    goal: str,
    reference_trace: ProbeTrace,
    domain: str,
    k: int,
    improvement_ctx: dict[str, Any],
    step_index: int = 0,
) -> list[HarnessPatch]:
    """Propose paired invariant + domain edits guided by ImprovementHarness."""
    from .harness_squared import HarnessPatch, _sanitize_slug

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
    from .harness_squared import ProbeTrace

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

    from .harness_squared import ProbeTrace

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

    from .harness_squared import ProbeTrace, _resolve_data_dir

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
    from .harness_squared import HARNESS_COMPONENTS, HarnessPatch, _sanitize_slug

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
    from .harness_squared import HARNESS_COMPONENTS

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
    from .harness_squared import BehavioralContrast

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


__all__ = [
    "ProbeRunnerFn",
    "ProposerFn",
    "_parse_llm_proposer_payload",
    "_run_awaitable_sync",
    "build_llm_proposer",
    "build_planner_shadow_runner",
    "build_shadow_probe_runner",
    "compose_winning_patches",
    "contrast_traces",
    "default_deterministic_probe_runner",
    "default_deterministic_proposer",
    "render_harness_patch_context",
    "shadow_review_to_probe_trace",
]
