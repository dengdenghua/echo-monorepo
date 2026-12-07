"""Execute a ``TeamTopology`` for one task.

``TeamRunner`` is the bridge between organization-level recipes and the
single-agent ReAct loop. Per protocol:

  * ``sequential`` — call each role's agent once, in canonical order
    (planner → researcher → generator → critic → synthesizer →
    evaluator), passing each output forward as the next role's input
    context. Roles not present in the topology are skipped.

  * ``evaluator_optimizer`` — generator produces a draft, evaluator
    scores it; if the score is below ``quality_threshold``, the
    generator retries with the evaluator's feedback in context.
    Bounded by ``max_iterations``.

The runner is intentionally **transport-agnostic**: it doesn't know
about WebSocket gateways or SSE. It just orchestrates calls into the
single-agent dispatcher provided by the caller (defaults to the
sub-agent bridge).

Result records and outcome helpers live in ``_team_runner_results``;
role prompt builders and critic heuristics in ``_team_runner_prompts``.
"""

from __future__ import annotations

import inspect
import logging
import threading
import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from typing import Any

from ._team_runner_prompts import (
    _critic_has_issues,
    _render_replica_addendum,
    _TeamRunnerPromptsMixin,
)
from ._team_runner_results import (
    RoleOutput,
    TeamRunResult,
    _collect_degraded_roles,
    _first_role_error,
    _has_fatal_role_error,
    _parse_evaluator_score,
)
from .topology import CoordinationProtocol, Role, TeamTopology

_logger = logging.getLogger("echo.organization.team_runner")


# Canonical order for sequential protocol — only roles present in
# the topology actually run.
_SEQUENTIAL_ORDER: tuple[Role, ...] = (
    Role.PLANNER,
    Role.RESEARCHER,
    Role.GENERATOR,
    Role.CRITIC,
    Role.SYNTHESIZER,
    Role.EVALUATOR,
)


# A "role caller" is the unit of agent invocation a TeamRunner uses.
# Default implementation delegates to ``runtime.execution.subagents.bridge``
# but tests / alternative deployments can plug in their own.
RoleCaller = Callable[..., dict[str, Any]]


# Roles whose work is "research-style" (researcher / fact-checker /
# critic / evaluator) auto-route to the cheap subagent model. Heavy
# reasoning roles (planner / generator / synthesizer) keep the parent's
# primary model. This is the team_runner equivalent of the per-spec
# ``cheap`` flag in ``call_agent_parallel``.
def _role_uses_cheap_model(role: Role) -> bool:
    """Return True when ``role`` should run on the cheap subagent model."""
    from runtime.safety.organization.team_role_models import role_uses_cheap

    return role_uses_cheap(role)


def _default_role_caller(
    *,
    agent_id: str,
    prompt: str,
    context: dict[str, Any] | None,
    timeout_seconds: int | None,
    use_cheap_model: bool = False,
    event_emitter: Callable[[dict[str, Any]], None] | None = None,
) -> dict[str, Any]:
    """Run one role via the existing subagent bridge."""
    from runtime.execution.subagents.bridge import call_subagent

    run_context = dict(context or {})
    host_session = run_context.pop("_host_execution_session", None)
    host_cancellation = run_context.pop("_host_cancellation_token", None)
    if host_cancellation is not None:
        from runtime.safety.approval.cancellation import (
            CancellationToken,
            scoped_cancellation,
        )

        if isinstance(host_cancellation, CancellationToken):
            with scoped_cancellation(host_cancellation):
                return call_subagent(
                    agent_id=agent_id,
                    prompt=prompt,
                    context=run_context,
                    session=host_session,
                    timeout_seconds=timeout_seconds,
                    use_cheap_model=use_cheap_model,
                    event_emitter=event_emitter,
                )
    return call_subagent(
        agent_id=agent_id,
        prompt=prompt,
        context=run_context,
        session=host_session,
        timeout_seconds=timeout_seconds,
        use_cheap_model=use_cheap_model,
        event_emitter=event_emitter,
    )


def _is_cancelled(context: dict[str, Any]) -> bool:
    """Return True when either the ambient token or host token was cancelled."""
    try:
        from runtime.safety.approval.cancellation import current_cancellation_token

        if current_cancellation_token().is_cancelled:
            return True
    except (ImportError, LookupError) as exc:
        _logger.debug("ambient cancellation lookup unavailable: %s", exc)
    host_token = context.get("_host_cancellation_token")
    return bool(getattr(host_token, "is_cancelled", False))


def _call_role_caller(
    role_caller: RoleCaller,
    *,
    agent_id: str,
    prompt: str,
    context: dict[str, Any],
    timeout_seconds: int | None,
    use_cheap_model: bool,
    event_emitter: Callable[[dict[str, Any]], None] | None,
) -> dict[str, Any]:
    """Invoke ``role_caller`` with only the optional kwargs its signature accepts."""
    kwargs: dict[str, Any] = {
        "agent_id": agent_id,
        "prompt": prompt,
        "context": context,
        "timeout_seconds": timeout_seconds,
    }
    try:
        params = inspect.signature(role_caller).parameters
        accepts_kw = any(p.kind == inspect.Parameter.VAR_KEYWORD for p in params.values())
        if accepts_kw or "use_cheap_model" in params:
            kwargs["use_cheap_model"] = use_cheap_model
        if accepts_kw or "event_emitter" in params:
            kwargs["event_emitter"] = event_emitter
    except (TypeError, ValueError):
        kwargs["use_cheap_model"] = use_cheap_model
        kwargs["event_emitter"] = event_emitter
    return role_caller(**kwargs)


def _context_risk_level(context: dict[str, Any]) -> str:
    for key in (
        "task_risk_level",
        "risk_level",
        "approval_risk_level",
        "quality_risk_level",
    ):
        value = context.get(key)
        if isinstance(value, str) and value.strip():
            return value.strip()
    return "low"


# ── Runner ────────────────────────────────────────────────────


class TeamRunner(_TeamRunnerPromptsMixin):
    """Drive one TeamTopology against one task."""

    def __init__(
        self,
        *,
        role_caller: RoleCaller | None = None,
        timeout_seconds: int | None = 600,
        event_emitter: Callable[[dict[str, Any]], None] | None = None,
    ) -> None:
        self._role_caller = role_caller or _default_role_caller
        self._timeout = timeout_seconds
        # Optional sink for live progress events. The realtime gateway
        # passes a thread-safe ``run_coroutine_threadsafe`` shim that
        # marshals every event back to the WS so the user sees the
        # team's progress unfold instead of staring at a blank stream
        # for 60+ seconds while ``run`` blocks. Best-effort: failures
        # in the emitter must not abort the run. Events emitted:
        #   ``team_role_start``  · before each role begins
        #   ``team_role_end``    · after each role finishes
        #   plus everything ``call_subagent`` emits while a role runs:
        #   ``subagent_spawned`` / ``sub_tool_start`` / ``sub_tool_end``
        #   / ``subagent_finished``.
        self._event_emitter = event_emitter

    def _emit(self, event: dict[str, Any]) -> None:
        if self._event_emitter is None:
            return
        try:
            self._event_emitter(event)
        except Exception:  # noqa: BLE001 — telemetry must not crash the run
            _logger.debug("team_runner emitter raised", exc_info=True)

    def run(
        self,
        topology: TeamTopology,
        task: str,
        *,
        context: dict[str, Any] | None = None,
    ) -> TeamRunResult:
        """Execute ``topology`` for ``task`` and return aggregated result."""
        started = time.monotonic()
        run_context = dict(context or {})
        try:
            from runtime.execution.subagents.execution_context import parent_execution_task
            from runtime.platform.process.session import current_session
            from runtime.safety.approval.cancellation import current_cancellation_token

            run_context["_host_cancellation_token"] = current_cancellation_token()
            parent = current_session()
            if parent is not None and parent_execution_task(parent) is not None:
                run_context["_host_execution_session"] = parent
        except (ImportError, AttributeError, LookupError):  # intentional: Optional parent context.
            pass
        result = TeamRunResult(
            topology_name=topology.name,
            topology_fingerprint=topology.fingerprint,
            task_bucket=topology.task_bucket,
            success=False,
            final_output="",
        )

        try:
            if topology.protocol == CoordinationProtocol.SEQUENTIAL:
                self._run_sequential(topology, task, run_context, result)
            elif topology.protocol == CoordinationProtocol.EVALUATOR_OPTIMIZER:
                self._run_evaluator_optimizer(
                    topology,
                    task,
                    run_context,
                    result,
                )
            elif topology.protocol == CoordinationProtocol.PARALLEL:
                self._run_parallel(topology, task, run_context, result)
            else:  # pragma: no cover - guard for future protocols
                raise ValueError(f"unknown protocol: {topology.protocol}")
            # Mark success when no role recorded an error and we have output.
            if result.final_output and not _has_fatal_role_error(result.role_outputs):
                result.success = True
            elif result.error is None:
                result.error = _first_role_error(result.role_outputs)
            # ① 失败隔离：无论成败都记录降级角色，便于上游标注"降级交付"。
            if not result.degraded_roles:
                result.degraded_roles = _collect_degraded_roles(result.role_outputs)
        except Exception as exc:  # noqa: BLE001
            _logger.exception("team_runner: topology %s crashed", topology.name)
            result.error = f"{type(exc).__name__}: {exc}"
            result.success = False
        finally:
            result.total_duration_ms = (time.monotonic() - started) * 1000.0

        return result

    # ── Sequential protocol ──────────────────────────────────

    def _run_sequential(
        self,
        topology: TeamTopology,
        task: str,
        context: dict[str, Any],
        result: TeamRunResult,
    ) -> None:
        """① 失败隔离：任一角色失败都不再中断流水线。

        失败角色的部分产出（如果有）与错误信息一起保留并继续传给下游；
        下游 prompt 里会显式标注"上一步失败/降级"，让角色据此规避垃圾交接。
        只有完全没有任何可交付内容才算整体失败（见 ``_has_fatal_role_error``）。
        ③ critic 反驳：若拓扑同时含 critic 与 generator，critic 指出问题后
        会让 generator 基于批评意见重写一版，再交给 synthesizer，循环受
        ``max_iterations`` 约束。
        """
        prior_outputs: list[RoleOutput] = []
        for role in _SEQUENTIAL_ORDER:
            if _is_cancelled(context):
                result.error = "cancelled"
                return
            spec = topology.agents.get(role)
            if spec is None:
                continue
            prompt = self._compose_prompt(role, task, prior_outputs)
            role_out = self._invoke_role(role, spec, prompt, context, topology)
            # Auto-parse score on evaluator outputs so the perf log
            # captures quality even under the sequential protocol.
            if role == Role.EVALUATOR and role_out.score is None:
                role_out.score = _parse_evaluator_score(role_out.output)
            result.role_outputs.append(role_out)
            prior_outputs.append(role_out)
            # ③ critic → generator 重写：critic 跑完后，若拓扑里有 generator
            # 且 critic 提出了实质问题，就让 generator 带着批评意见重写
            # （不再要求必须存在 synthesizer）。
            if (
                role == Role.CRITIC
                and not role_out.error
                and Role.GENERATOR in topology.agents
                and _critic_has_issues(role_out.output)
            ):
                ran_critic = role_out
                for _ in range(max(1, topology.max_iterations)):
                    if _is_cancelled(context):
                        result.error = "cancelled"
                        return
                    gen_spec2 = topology.agents.get(Role.GENERATOR)
                    if gen_spec2 is None:
                        break
                    self._emit(
                        {
                            "type": "team_revision_start",
                            "topology": topology.name,
                            "round_no": result.revision_rounds + 1,
                            "agent_id": gen_spec2.agent_id,
                        }
                    )
                    revision_prompt = self._compose_critic_revision_prompt(
                        task,
                        prior_outputs,
                        ran_critic,
                        round_no=result.revision_rounds + 1,
                    )
                    revised = self._invoke_role(
                        Role.GENERATOR,
                        gen_spec2,
                        revision_prompt,
                        context,
                        topology,
                    )
                    result.revision_rounds += 1
                    result.role_outputs.append(revised)
                    prior_outputs.append(revised)
                    if revised.error or _is_cancelled(context):
                        # 重写失败也隔离：保留部分产出继续，不中断；取消则中止。
                        break
                    # 重写后可选再跑一次 critic 复核（如存在该角色），
                    # 复核无新问题就收手。
                    critic_spec = topology.agents.get(Role.CRITIC)
                    if critic_spec is None:
                        break
                    recheck = self._invoke_role(
                        Role.CRITIC,
                        critic_spec,
                        self._compose_prompt(Role.CRITIC, task, prior_outputs),
                        context,
                        topology,
                    )
                    result.role_outputs.append(recheck)
                    prior_outputs.append(recheck)
                    if recheck.error or not _critic_has_issues(recheck.output):
                        break
                    ran_critic = recheck
            # ① 失败隔离：角色失败不中断——部分产出与错误一起继续传递。
        if prior_outputs:
            # Final output = last successful role.
            last_ok = next(
                (o for o in reversed(prior_outputs) if o.output and not o.error),
                None,
            )
            result.final_output = (last_ok or prior_outputs[-1]).output
        result.degraded_roles = _collect_degraded_roles(result.role_outputs)

    # ── Evaluator-optimizer protocol ─────────────────────────

    def _run_evaluator_optimizer(
        self,
        topology: TeamTopology,
        task: str,
        context: dict[str, Any],
        result: TeamRunResult,
    ) -> None:
        gen_spec = topology.agents[Role.GENERATOR]
        eval_spec = topology.agents[Role.EVALUATOR]
        last_eval: RoleOutput | None = None
        last_gen: RoleOutput | None = None

        for iteration in range(topology.max_iterations):
            if _is_cancelled(context):
                result.error = "cancelled"
                return
            result.iterations = iteration + 1
            gen_prompt = self._compose_generator_prompt(
                task,
                last_gen,
                last_eval,
            )
            last_gen = self._invoke_role(
                Role.GENERATOR,
                gen_spec,
                gen_prompt,
                context,
                topology,
            )
            result.role_outputs.append(last_gen)
            if last_gen.error or _is_cancelled(context):
                return

            eval_prompt = self._compose_evaluator_prompt(task, last_gen.output)
            last_eval = self._invoke_role(
                Role.EVALUATOR,
                eval_spec,
                eval_prompt,
                context,
                topology,
            )
            last_eval.score = _parse_evaluator_score(last_eval.output)
            result.role_outputs.append(last_eval)
            if last_eval.error:
                return

            # Accept when no parseable score (no signal — trust generator),
            # or when score clears the threshold.
            if last_eval.score is None or last_eval.score >= topology.quality_threshold:
                result.final_output = last_gen.output
                return

        # All iterations exhausted without clearing threshold —
        # surface the latest generator output as a partial-credit
        # result; the performance log will see the iteration count
        # and the final low score.
        if last_gen is not None:
            result.final_output = last_gen.output

    # ── Parallel protocol ────────────────────────────────────

    def _run_parallel(
        self,
        topology: TeamTopology,
        task: str,
        context: dict[str, Any],
        result: TeamRunResult,
    ) -> None:
        """Run roles in canonical order, fanning out multi-replica roles.

        Roles with ``parallel_replicas > 1`` (e.g. a researcher pool) are
        launched concurrently — one sub-agent per replica — each receiving
        the same prior context plus its own ``replica_index``/``replica_count``.
        Single-replica roles (planner, critic, synthesizer) run once and
        their output feeds the next role, mirroring ``_run_sequential``.

        A failing replica never aborts the pipeline: its ``RoleOutput`` keeps
        the error for observability, its partial output (if any) still feeds
        the synthesizer, and the remaining replicas keep running.
        """
        prior_outputs: list[RoleOutput] = []
        for role in _SEQUENTIAL_ORDER:
            if _is_cancelled(context):
                result.error = "cancelled"
                return
            spec = topology.agents.get(role)
            if spec is None:
                continue
            replicas = spec.parallel_replicas or 1
            if replicas <= 1:
                prompt = self._compose_prompt(role, task, prior_outputs)
                role_out = self._invoke_role(role, spec, prompt, context, topology)
                result.role_outputs.append(role_out)
                prior_outputs.append(role_out)
                # ① 失败隔离：单副本角色失败不再中断流水线——部分产出与错误
                # 一起保留并继续传给下游，只有完全无可交付内容才判整体失败。
                continue

            base_prompt = self._compose_prompt(role, task, prior_outputs)
            self._emit(
                {
                    "type": "team_parallel_start",
                    "topology": topology.name,
                    "role": str(role),
                    "agent_id": spec.agent_id,
                    "replicas": replicas,
                }
            )
            with ThreadPoolExecutor(
                max_workers=replicas,
                thread_name_prefix=f"team-par-{role}",
            ) as pool:
                futures = [
                    pool.submit(
                        self._invoke_role,
                        role,
                        spec,
                        base_prompt,
                        context,
                        topology,
                        replica_index=index + 1,
                        replica_count=replicas,
                    )
                    for index in range(replicas)
                ]
                for future in futures:
                    role_out = future.result()
                    result.role_outputs.append(role_out)
                    prior_outputs.append(role_out)
            if _is_cancelled(context):
                result.error = "cancelled"
                return
            # ② 并行副本交叉验证：多副本角色（如研究员池）跑完后，若拓扑里有
            # critic，就让 critic 对全部副本产出做一次交叉核查（去重/冲突/
            # 覆盖缺口），把核查结论喂给 synthesizer——副本之间"互相看得见"。
            if replicas > 1 and Role.CRITIC in topology.agents:
                critic_spec = topology.agents[Role.CRITIC]
                cross_prompt = self._compose_cross_check_prompt(
                    task,
                    [o for o in prior_outputs if o.role == role],
                    topology,
                )
                self._emit(
                    {
                        "type": "team_cross_check_start",
                        "topology": topology.name,
                        "role": str(role),
                        "replicas": replicas,
                        "agent_id": critic_spec.agent_id,
                    }
                )
                cross_out = self._invoke_role(
                    Role.CRITIC,
                    critic_spec,
                    cross_prompt,
                    context,
                    topology,
                )
                cross_out.metadata["cross_validation"] = True
                result.role_outputs.append(cross_out)
                prior_outputs.append(cross_out)
        self._emit(
            {
                "type": "team_parallel_end",
                "topology": topology.name,
            }
        )
        if prior_outputs:
            # Final output = last successful role (the synthesizer).
            last_ok = next(
                (o for o in reversed(prior_outputs) if o.output and not o.error),
                None,
            )
            result.final_output = (last_ok or prior_outputs[-1]).output
        result.degraded_roles = _collect_degraded_roles(result.role_outputs)

    # ── Helpers ──────────────────────────────────────────────

    def _invoke_role(
        self,
        role: Role,
        spec: Any,
        prompt: str,
        context: dict[str, Any],
        topology: TeamTopology,
        replica_index: int | None = None,
        replica_count: int | None = None,
    ) -> RoleOutput:
        start = time.monotonic()
        merged_ctx = {
            **context,
            "team_topology": topology.name,
            "team_role": str(role),
        }
        if replica_index is not None:
            merged_ctx["team_replica_index"] = replica_index
            merged_ctx["team_replica_count"] = replica_count or 1
        if spec.system_addendum:
            merged_ctx["system_addendum"] = _render_replica_addendum(
                spec.system_addendum,
                replica_index=replica_index,
                replica_count=replica_count,
            )
        if spec.model:
            merged_ctx["model"] = spec.model
            merged_ctx["model_name"] = spec.model
        if spec.temperature is not None:
            merged_ctx["temperature"] = spec.temperature
        route_decision = self._route_decision(spec.agent_id, context)
        merged_ctx["subagent_route_decision"] = route_decision
        if route_decision.get("action") == "block":
            duration = (time.monotonic() - start) * 1000.0
            blocked_error = str(
                route_decision.get("reason") or "subagent blocked by routing policy"
            )
            self._emit(
                {
                    "type": "team_role_blocked",
                    "topology": topology.name,
                    "role": str(role),
                    "agent_id": spec.agent_id,
                    "duration_ms": duration,
                    "route_decision": route_decision,
                    "error": blocked_error,
                }
            )
            return RoleOutput(
                role=role,
                agent_id=spec.agent_id,
                output="",
                error=blocked_error,
                duration_ms=duration,
                metadata={"subagent_route_decision": route_decision},
            )
        # Cheap-model routing: roles outside the primary set run on the cheap
        # subagent model unless ``AgentSpec.model`` pinned an explicit model.
        cheap_for_role = False if spec.model else _role_uses_cheap_model(role)
        extra_event_fields: dict[str, Any] = (
            {"replica_index": replica_index} if replica_index is not None else {}
        )
        self._emit(
            {
                "type": "team_role_start",
                "topology": topology.name,
                "role": str(role),
                "agent_id": spec.agent_id,
                "use_cheap_model": cheap_for_role,
                "route_decision": route_decision,
                **extra_event_fields,
            }
        )
        caller_emitter = self._event_emitter
        if caller_emitter is not None and replica_index is not None:
            _base_emitter = caller_emitter

            def _replica_emitter(evt: dict[str, Any]) -> None:
                if isinstance(evt, dict) and "replica_index" not in evt:
                    _base_emitter({**evt, "replica_index": replica_index})
                else:
                    _base_emitter(evt)

            caller_emitter = _replica_emitter
        # ── Heartbeat thread ── keep the WS alive while the role runs.
        stop_heartbeat = threading.Event()

        def _heartbeat_loop() -> None:
            elapsed = 0.0
            while not stop_heartbeat.wait(timeout=15.0):
                elapsed = time.monotonic() - start
                self._emit(
                    {
                        "type": "team_heartbeat",
                        "topology": topology.name,
                        "role": str(role),
                        "agent_id": spec.agent_id,
                        "elapsed_s": round(elapsed, 1),
                    }
                )

        hb_thread = threading.Thread(
            target=_heartbeat_loop,
            name=f"team-hb-{role}-{spec.agent_id}",
            daemon=True,
        )
        hb_thread.start()
        try:
            raw = _call_role_caller(
                self._role_caller,
                agent_id=spec.agent_id,
                prompt=prompt,
                context=merged_ctx,
                timeout_seconds=self._timeout,
                use_cheap_model=cheap_for_role,
                event_emitter=caller_emitter,
            )
        except Exception as exc:  # noqa: BLE001
            duration = (time.monotonic() - start) * 1000.0
            self._emit(
                {
                    "type": "team_role_end",
                    "topology": topology.name,
                    "role": str(role),
                    "agent_id": spec.agent_id,
                    "status": "error",
                    "duration_ms": duration,
                    "error": f"{type(exc).__name__}: {exc}",
                    **extra_event_fields,
                }
            )
            return RoleOutput(
                role=role,
                agent_id=spec.agent_id,
                output="",
                error=f"{type(exc).__name__}: {exc}",
                duration_ms=duration,
            )
        finally:
            stop_heartbeat.set()
            hb_thread.join(timeout=2.0)
        output = ""
        error: str | None = None
        if isinstance(raw, dict):
            output = str(raw.get("output", "") or "")
            if not raw.get("success", True):
                error = str(raw.get("error") or "subagent reported failure")
        elif isinstance(raw, str):
            output = raw
        duration = (time.monotonic() - start) * 1000.0
        self._emit(
            {
                "type": "team_role_end",
                "topology": topology.name,
                "role": str(role),
                "agent_id": spec.agent_id,
                "status": "error" if error else "success",
                "duration_ms": duration,
                "output": output,
                "error": error,
                "route_decision": route_decision,
                **extra_event_fields,
            }
        )
        return RoleOutput(
            role=role,
            agent_id=spec.agent_id,
            output=output,
            error=error,
            duration_ms=duration,
            metadata={"subagent_route_decision": route_decision},
        )

    def _route_decision(
        self,
        agent_id: str,
        context: dict[str, Any],
    ) -> dict[str, Any]:
        try:
            from runtime.safety.evolution.subagent_routing import (
                decide_subagent_route,
            )

            decision = decide_subagent_route(
                role=agent_id,
                risk_level=_context_risk_level(context),
                review_queue_path=context.get("review_queue_path"),
                subagent_policy_path=context.get("subagent_policy_path"),
                enabled=bool(context.get("enable_subagent_fitness_routing", True)),
            )
            return decision.to_dict()
        except Exception as exc:  # noqa: BLE001
            _logger.debug(
                "subagent fitness routing skipped · agent_id=%s error=%s",
                agent_id,
                exc,
            )
            return {
                "schema": "echo.subagent_route_decision.v1",
                "role": agent_id,
                "action": "allow",
                "reason": "subagent fitness routing unavailable",
                "risk_level": _context_risk_level(context),
                "verdict": "unknown",
                "score": None,
                "confidence": 0.0,
                "evidence_item_ids": [],
            }


__all__ = [
    "RoleCaller",
    "RoleOutput",
    "TeamRunResult",
    "TeamRunner",
]
