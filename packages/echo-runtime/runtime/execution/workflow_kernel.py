"""Composable programmable multi-agent workflow kernel (phase / agent / parallel / pipeline).

Provides code-driven orchestration primitives inspired by dynamic fan-out/pipeline
engines while reusing Echo's role-aware ``WorkspaceIsolator`` (``inherit`` / ``share``
/ ``branch``), two-tier Plan/Execute model routing, and ``[REPLAN_REQUIRED]`` /
``replan_if`` escalation semantics.
"""

from __future__ import annotations

import inspect
import re
import threading
import time
from collections.abc import Callable, Iterator, Sequence
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Any, Literal, cast

from runtime.execution.workspace_isolation import (
    IsolatedWorkspace,
    WorkspaceIsolator,
    WorkspaceMode,
    infer_workspace_mode,
)

REPLAN_REQUIRED_MARKER = "[REPLAN_REQUIRED]"
StepTier = Literal["auto", "planner", "executor"]
_PLANNER_ROLES = frozenset({"planner", "architect", "qa", "review", "reviewer"})
_STOPWORDS = frozenset(
    {
        "when",
        "with",
        "from",
        "into",
        "that",
        "this",
        "have",
        "been",
        "failed",
        "failure",
        "error",
        "missing",
        "required",
        "replan",
        "如果",
        "出现",
        "失败",
        "需要",
        "缺失",
    }
)


class ReplanRequired(RuntimeError):
    """Raised when a workflow step hits ``[REPLAN_REQUIRED]`` or a ``replan_if`` rule."""

    def __init__(
        self,
        reason: str,
        *,
        step_name: str = "",
        matched_redline: str = "",
        evidence: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(reason)
        self.reason = reason
        self.step_name = step_name
        self.matched_redline = matched_redline
        self.evidence = dict(evidence or {})


@dataclass(frozen=True)
class WorkflowEvent:
    kind: str
    name: str
    timestamp: float = field(default_factory=time.time)
    detail: dict[str, Any] = field(default_factory=dict)


@dataclass
class StepResult:
    name: str
    output: Any
    model: str = ""
    role: str = ""
    workspace_mode: WorkspaceMode = "inherit"
    landed_files: list[str] = field(default_factory=list)
    elapsed_ms: float = 0.0
    meta: dict[str, Any] = field(default_factory=dict)


def _match_redline(rules: Sequence[str], *, output: str) -> str | None:
    text = str(output or "").strip()
    if not text:
        return None
    low = text.lower()
    if REPLAN_REQUIRED_MARKER.lower() in low:
        return REPLAN_REQUIRED_MARKER
    for raw in rules:
        rule = str(raw or "").strip()
        if not rule:
            continue
        if rule.lower() in low:
            return rule
        tokens = [
            tok
            for tok in re.findall(r"[a-z0-9_./:-]{3,}|[\u4e00-\u9fff]{2,}", rule.lower())
            if tok not in _STOPWORDS
        ]
        if tokens and sum(1 for tok in tokens if tok in low) >= min(2, len(tokens)):
            return rule
    return None


@dataclass
class WorkflowContext:
    """Shared execution context, workspace isolator, model tiers, and trace events."""

    source_workspace: Path | str | None = None
    isolator: WorkspaceIsolator | None = None
    default_runner: Callable[[dict[str, Any]], Any] | None = None
    planner_model: str = ""
    executor_model: str = ""
    auto_land: bool = True
    max_workers: int = 4
    state: dict[str, Any] = field(default_factory=dict)
    replan_if: list[str] = field(default_factory=list)
    events: list[WorkflowEvent] = field(default_factory=list)
    results: dict[str, StepResult] = field(default_factory=dict)
    phase_stack: list[str] = field(default_factory=list)
    _lock: threading.Lock = field(default_factory=threading.Lock, init=False, repr=False)
    _ws_lock: threading.Lock = field(default_factory=threading.Lock, init=False, repr=False)
    _phase_redlines: list[list[str]] = field(default_factory=list, init=False, repr=False)

    def __post_init__(self) -> None:
        if self.source_workspace is not None:
            self.source_workspace = Path(self.source_workspace).resolve()
        self.max_workers = max(1, int(self.max_workers))
        self.replan_if = [str(r).strip() for r in self.replan_if if str(r).strip()]

    @property
    def current_phase(self) -> str:
        with self._lock:
            return self.phase_stack[-1] if self.phase_stack else ""

    def active_redlines(self, extra: Sequence[str] = ()) -> list[str]:
        with self._lock:
            merged: list[str] = list(self.replan_if)
            for layer in self._phase_redlines:
                merged.extend(layer)
        for item in extra:
            clean = str(item or "").strip()
            if clean:
                merged.append(clean)
        # Preserve order while deduplicating.
        return list(dict.fromkeys(merged))

    def record_event(self, kind: str, name: str, **detail: Any) -> WorkflowEvent:
        ev = WorkflowEvent(kind=kind, name=name, detail=detail)
        with self._lock:
            self.events.append(ev)
        return ev

    def record_result(self, result: StepResult) -> None:
        with self._lock:
            self.results[result.name] = result

    def snapshot_state(self) -> dict[str, Any]:
        with self._lock:
            return dict(self.state)

    def _get_isolator(self) -> WorkspaceIsolator:
        with self._lock:
            if self.isolator is None:
                self.isolator = WorkspaceIsolator()
            return self.isolator


@contextmanager
def phase(
    ctx: WorkflowContext,
    name: str,
    *,
    replan_if: Sequence[str] | None = None,
) -> Iterator[str]:
    """Structured workflow phase scope emitting lifecycle events and scoped redlines."""

    clean_rules = [str(r).strip() for r in (replan_if or ()) if str(r).strip()]
    started = time.monotonic()
    with ctx._lock:
        ctx.phase_stack.append(name)
        ctx._phase_redlines.append(clean_rules)
    ctx.record_event("phase_start", name, replan_if=clean_rules)
    ok = False
    error_text = ""
    try:
        yield name
        ok = True
    except BaseException as exc:
        error_text = f"{type(exc).__name__}: {exc}"
        raise
    finally:
        elapsed_ms = round((time.monotonic() - started) * 1000.0, 2)
        with ctx._lock:
            if ctx.phase_stack:
                ctx.phase_stack.pop()
            if ctx._phase_redlines:
                ctx._phase_redlines.pop()
        ctx.record_event(
            "phase_end",
            name,
            ok=ok,
            elapsed_ms=elapsed_ms,
            error=error_text,
        )


def _render_prompt(template: str, upstream: Any) -> str:
    if not template or "{upstream}" not in template:
        return template
    if isinstance(upstream, StepResult):
        upstream_text = str(upstream.output)
    elif isinstance(upstream, list):
        upstream_text = "\n\n".join(
            str(item.output if isinstance(item, StepResult) else item) for item in upstream
        )
    elif upstream is None:
        upstream_text = ""
    else:
        upstream_text = str(upstream)
    return template.replace("{upstream}", upstream_text)


@dataclass
class AgentStep:
    """Executable workflow step binding role, model tier, workspace isolation, and redlines."""

    name: str
    prompt: str = ""
    role: str = "engineer"
    fn: Callable[[dict[str, Any]], Any] | None = None
    tier: StepTier = "auto"
    model: str = ""
    workspace_mode: WorkspaceMode | None = None
    read_only: bool = False
    auto_land: bool | None = None
    replan_if: list[str] = field(default_factory=list)
    metadata: dict[str, Any] = field(default_factory=dict)

    def resolve_model(self, ctx: WorkflowContext) -> tuple[str, str]:
        if self.model:
            tier_label = self.tier if self.tier != "auto" else "custom"
            return self.model, tier_label
        is_planner = self.tier == "planner" or (
            self.tier == "auto" and (self.read_only or self.role.strip().lower() in _PLANNER_ROLES)
        )
        if is_planner:
            return (ctx.planner_model or ctx.executor_model, "planner")
        return (ctx.executor_model or ctx.planner_model, "executor")

    def resolve_workspace_mode(self, ctx: WorkflowContext) -> WorkspaceMode:
        if ctx.source_workspace is None:
            return "inherit"
        return infer_workspace_mode(
            task_type=self.role,
            read_only=self.read_only,
            requested=self.workspace_mode,
        )

    def run(self, ctx: WorkflowContext, upstream: Any = None) -> StepResult:
        runner = self.fn or ctx.default_runner
        if runner is None:
            raise ValueError(
                f"workflow agent '{self.name}' has no fn and WorkflowContext has no default_runner"
            )

        resolved_model, resolved_tier = self.resolve_model(ctx)
        ws_mode = self.resolve_workspace_mode(ctx)
        should_land = self.auto_land if self.auto_land is not None else ctx.auto_land
        combined_rules = ctx.active_redlines(self.replan_if)
        rendered_prompt = _render_prompt(self.prompt, upstream)

        started = time.monotonic()
        ctx.record_event(
            "step_start",
            self.name,
            role=self.role,
            tier=resolved_tier,
            model=resolved_model,
            workspace_mode=ws_mode,
            phase=ctx.current_phase,
        )

        isolated: IsolatedWorkspace | None = None
        isolator: WorkspaceIsolator | None = None
        landed_files: list[str] = []

        if ctx.source_workspace is not None:
            isolator = ctx._get_isolator()
            with ctx._ws_lock:
                isolated = isolator.acquire(
                    ctx.source_workspace,
                    worker_id=self.name,
                    mode=ws_mode,
                )

        try:
            payload: dict[str, Any] = {
                "name": self.name,
                "prompt": rendered_prompt,
                "role": self.role,
                "tier": resolved_tier,
                "model": resolved_model,
                "workspace_mode": ws_mode,
                "work_path": isolated.work_path if isolated is not None else ctx.source_workspace,
                "source_path": isolated.source_path
                if isolated is not None
                else ctx.source_workspace,
                "branch_name": isolated.branch_name if isolated is not None else None,
                "upstream": upstream,
                "phase": ctx.current_phase,
                "replan_if": combined_rules,
                "state": ctx.snapshot_state(),
                **self.metadata,
            }
            output = runner(payload)
            matched = _match_redline(combined_rules, output=str(output or ""))
            if matched is not None:
                ctx.record_event(
                    "replan_triggered",
                    self.name,
                    matched_redline=matched,
                    phase=ctx.current_phase,
                )
                raise ReplanRequired(
                    f"Step '{self.name}' triggered re-plan rule: {matched}",
                    step_name=self.name,
                    matched_redline=matched,
                    evidence={"output": str(output or "")[:600], "phase": ctx.current_phase},
                )

            if (
                should_land
                and isolator is not None
                and isolated is not None
                and isolated.mode != "inherit"
            ):
                with ctx._ws_lock:
                    landed_info = isolator.land(isolated)
                landed_files = [
                    *list(landed_info.get("files") or []),
                    *list(landed_info.get("deleted") or []),
                ]
        finally:
            if isolator is not None and isolated is not None:
                with ctx._ws_lock:
                    isolator.release(isolated)

        elapsed_ms = round((time.monotonic() - started) * 1000.0, 2)
        result = StepResult(
            name=self.name,
            output=output,
            model=resolved_model,
            role=self.role,
            workspace_mode=ws_mode,
            landed_files=landed_files,
            elapsed_ms=elapsed_ms,
            meta={"phase": ctx.current_phase, "tier": resolved_tier},
        )
        ctx.record_result(result)
        ctx.record_event(
            "step_end",
            self.name,
            ok=True,
            elapsed_ms=elapsed_ms,
            landed_files=landed_files,
        )
        return result

    def __call__(self, ctx: WorkflowContext, upstream: Any = None) -> StepResult:
        return self.run(ctx, upstream=upstream)


def agent(
    first: str | WorkflowContext,
    name: str | None = None,
    *,
    prompt: str = "",
    role: str = "engineer",
    fn: Callable[[dict[str, Any]], Any] | None = None,
    tier: StepTier = "auto",
    model: str = "",
    workspace_mode: WorkspaceMode | None = None,
    read_only: bool = False,
    auto_land: bool | None = None,
    replan_if: Sequence[str] | None = None,
    upstream: Any = None,
    **metadata: Any,
) -> AgentStep | StepResult:
    """Create a composable ``AgentStep`` or run immediately when given a ``WorkflowContext``.

    Supports both declarative combinators::

        parallel(ctx, agent("a", role="code", fn=...), agent("b", role="review", fn=...))

    and direct imperative invocation::

        res = agent(ctx, "coder", prompt="Implement X", role="code", fn=...)
    """

    if isinstance(first, WorkflowContext):
        if not name:
            raise ValueError("step name is required when invoking agent(ctx, name, ...)")
        step = AgentStep(
            name=name,
            prompt=prompt,
            role=role,
            fn=fn,
            tier=tier,
            model=model,
            workspace_mode=workspace_mode,
            read_only=read_only,
            auto_land=auto_land,
            replan_if=list(replan_if or ()),
            metadata=metadata,
        )
        return step.run(first, upstream=upstream)

    return AgentStep(
        name=first,
        prompt=prompt,
        role=role,
        fn=fn,
        tier=tier,
        model=model,
        workspace_mode=workspace_mode,
        read_only=read_only,
        auto_land=auto_land,
        replan_if=list(replan_if or ()),
        metadata=metadata,
    )


def _invoke_stage(stage: Callable[..., Any], ctx: WorkflowContext, upstream: Any) -> Any:
    if isinstance(stage, AgentStep):
        return stage.run(ctx, upstream=upstream)
    sig = inspect.signature(stage)
    positional = [
        p
        for p in sig.parameters.values()
        if p.kind in (inspect.Parameter.POSITIONAL_ONLY, inspect.Parameter.POSITIONAL_OR_KEYWORD)
    ]
    has_varargs = any(p.kind == inspect.Parameter.VAR_POSITIONAL for p in sig.parameters.values())
    if has_varargs or len(positional) >= 2:
        return stage(ctx, upstream)
    if len(positional) == 1:
        return stage(ctx)
    return stage()


def _normalize_step_group(items: tuple[Any, ...]) -> list[Any]:
    if len(items) == 1 and isinstance(items[0], (list, tuple)) and not callable(items[0]):
        return list(items[0])
    return list(items)


def parallel(
    ctx: WorkflowContext,
    *steps: Any,
    upstream: Any = None,
    max_workers: int | None = None,
) -> list[Any]:
    """Run workflow steps concurrently across threads and return ordered results.

    Every branch finishes its ``finally`` cleanup (including isolated workspace teardown)
    before any ``ReplanRequired`` or exception propagates out of ``parallel``.
    """

    normalized = _normalize_step_group(steps)
    if not normalized:
        return []
    workers = min(len(normalized), max(1, int(max_workers or ctx.max_workers)))
    if workers == 1:
        return [_invoke_stage(step, ctx, upstream) for step in normalized]

    results: list[Any] = [None] * len(normalized)
    replan_err: ReplanRequired | None = None
    other_err: BaseException | None = None
    with ThreadPoolExecutor(max_workers=workers) as pool:
        futures = [
            (idx, pool.submit(_invoke_stage, step, ctx, upstream))
            for idx, step in enumerate(normalized)
        ]
        for idx, fut in futures:
            try:
                results[idx] = fut.result()
            except ReplanRequired as exc:
                if replan_err is None:
                    replan_err = exc
            except BaseException as exc:  # noqa: BLE001 — preserve first non-replan failure after all cleanups
                if other_err is None:
                    other_err = exc
    if replan_err is not None:
        raise replan_err
    if other_err is not None:
        raise other_err
    return results


def pipeline(
    ctx: WorkflowContext,
    *stages: Any,
    initial_input: Any = None,
) -> Any:
    """Execute stages sequentially, feeding each stage's output into the next.

    A stage may be either a callable ``AgentStep`` / function OR a list/tuple of steps
    (executed concurrently via ``parallel`` and passed downstream as a list of outputs).
    """

    normalized = _normalize_step_group(stages)
    prev = initial_input
    for stage in normalized:
        if isinstance(stage, (list, tuple)) and not callable(stage):
            group_results = parallel(ctx, list(stage), upstream=prev)
            prev = [res.output if isinstance(res, StepResult) else res for res in group_results]
        else:
            res = _invoke_stage(stage, ctx, prev)
            prev = res.output if isinstance(res, StepResult) else res
    return prev


def _resolve_team_roles(task: Any, context: dict[str, Any]) -> list[str]:
    explicit = context.get("team_roles") or (
        task.input.get("team_roles") if isinstance(getattr(task, "input", None), dict) else None
    )
    if isinstance(explicit, (list, tuple)):
        cleaned = [str(r).strip() for r in explicit if str(r).strip()]
        if cleaned:
            return cleaned
    primary = str(getattr(task, "assigned_role", "") or "engineer").strip() or "engineer"
    if str(getattr(task, "team_mode", "")) == "swarm":
        return [primary, "review"] if primary != "review" else [primary]
    return [primary]


def workflow_team_runner(
    execute_task: Callable[[Any, dict[str, Any]], Any],
    *,
    isolator: WorkspaceIsolator | None = None,
    source_workspace: Path | str | None = None,
    planner_model: str = "",
    executor_model: str = "",
    max_workers: int = 4,
) -> Callable[[Any, dict[str, Any]], str]:
    """Adapt ``workflow_kernel`` primitives into a ``ProjectEngine`` ``TaskTeamRunner``.

    - ``swarm`` tasks fan out concurrently across roles/specialists via ``parallel(...)``
      (preserving read-only ``inherit`` for reviewers and ``share`` isolation for code
      workers) and return the combined synthesis.
    - ``cluster`` tasks run a structured ``pipeline``: planner brief (planner tier,
      read-only) -> parallel worker specialists -> reviewer verification (planner tier,
      read-only, enforcing ``task.replan_if``).
    """

    def _runner(task: Any, context: dict[str, Any]) -> str:
        ws_root = source_workspace or context.get("workspace_path")
        ctx = WorkflowContext(
            source_workspace=ws_root if ws_root and Path(str(ws_root)).is_dir() else None,
            isolator=isolator,
            planner_model=planner_model or str(context.get("planner_model") or ""),
            executor_model=executor_model or str(context.get("execution_model") or ""),
            auto_land=True,
            max_workers=max_workers,
            replan_if=list(getattr(task, "replan_if", ()) or ()),
        )

        def _invoke_role(payload: dict[str, Any]) -> str:
            stage_ctx = dict(context)
            if payload.get("work_path") is not None:
                stage_ctx["workspace_path"] = str(payload["work_path"])
            if payload.get("model"):
                stage_ctx["execution_model"] = payload["model"]
            stage_ctx["workflow_step"] = payload["name"]
            stage_ctx["workflow_phase"] = payload["phase"]
            stage_ctx["workflow_upstream"] = payload["upstream"]
            stage_task = replace(
                task,
                goal=payload["prompt"] or task.goal,
                assigned_role=payload["role"],
                input={
                    **(task.input if isinstance(task.input, dict) else {}),
                    "workflow_step": payload["name"],
                    "workflow_upstream": payload["upstream"],
                },
            )
            return str(execute_task(stage_task, stage_ctx))

        mode = str(getattr(task, "team_mode", "cluster") or "cluster")
        roles = _resolve_team_roles(task, context)
        task_id = str(getattr(task, "id", "task"))
        base_goal = str(getattr(task, "goal", ""))
        task_type = str(getattr(task, "type", "code"))

        is_read_only_type = task_type in ("research", "review", "analysis", "design")
        requested_ws_raw = str(getattr(task, "workspace_mode", "") or "").strip().lower()
        requested_ws = cast(WorkspaceMode | None, requested_ws_raw or None)

        if mode == "swarm":
            with phase(ctx, f"swarm:{task_id}", replan_if=ctx.replan_if):
                steps = [
                    agent(
                        f"{task_id}-{role}-{idx}",
                        prompt=f"[Swarm perspective: {role}] {base_goal}",
                        role=role,
                        tier="planner" if role in _PLANNER_ROLES else "executor",
                        read_only=role in _PLANNER_ROLES or is_read_only_type,
                        workspace_mode=infer_workspace_mode(
                            task_type=task_type,
                            read_only=role in _PLANNER_ROLES or is_read_only_type,
                            requested=None if role in _PLANNER_ROLES else requested_ws,
                        ),
                        fn=_invoke_role,
                    )
                    for idx, role in enumerate(roles)
                ]
                outputs = parallel(ctx, steps)
                sections = [
                    f"## {res.role}\n{res.output}" for res in outputs if isinstance(res, StepResult)
                ]
                return "\n\n".join(sections)

        with phase(ctx, f"cluster:{task_id}", replan_if=ctx.replan_if):
            planner_step = cast(
                AgentStep,
                agent(
                    f"{task_id}-plan",
                    prompt=f"Decompose team approach for: {base_goal}",
                    role="planner",
                    tier="planner",
                    read_only=True,
                    fn=_invoke_role,
                ),
            )
            worker_ws_mode = infer_workspace_mode(
                task_type=task_type,
                read_only=is_read_only_type,
                requested=requested_ws,
            )
            worker_steps = [
                cast(
                    AgentStep,
                    agent(
                        f"{task_id}-work-{role}-{idx}",
                        prompt=f"Execute ({role}): {base_goal}\n\nPlan brief:\n{{upstream}}",
                        role=role,
                        tier="executor",
                        read_only=is_read_only_type,
                        workspace_mode=worker_ws_mode,
                        fn=_invoke_role,
                    ),
                )
                for idx, role in enumerate(roles)
            ]
            review_step = cast(
                AgentStep,
                agent(
                    f"{task_id}-review",
                    prompt=f"Synthesize & QA verify outputs for: {base_goal}\n\nOutputs:\n{{upstream}}",
                    role="review",
                    tier="planner",
                    read_only=True,
                    fn=_invoke_role,
                ),
            )
            final_output = pipeline(ctx, [planner_step, worker_steps, review_step])
            return str(final_output)

    return _runner
