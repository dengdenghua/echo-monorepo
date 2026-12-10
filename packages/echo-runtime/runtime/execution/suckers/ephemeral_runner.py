"""
LLM-backed runner for ephemeral sub-agent roles.

Bridges ``ephemeral_agents.EphemeralCall`` to any ``ModelRouter``
subclass. Bootstrap wires it with::

    from runtime.sensing.model_router.anthropic_router import AnthropicModelRouter
    from runtime.execution.suckers.ephemeral_agents import (
        set_ephemeral_role_runner,
    )
    from runtime.execution.suckers.ephemeral_runner import (
        make_llm_ephemeral_runner,
    )

    router = AnthropicModelRouter(api_key=..., default_model="claude-haiku-4-5")
    set_ephemeral_role_runner(make_llm_ephemeral_runner(router, registry=registry))

The runner is kept in its own module (not in ``ephemeral_agents.py``)
because it imports ``runtime.sensing.model_router`` · which pulls in the
LLM provider SDK. ``ephemeral_agents.py`` stays dependency-light so
the catalog + dispatch layer loads cleanly on deployments without
anthropic / openai SDKs installed.

Mini agentic loop
-----------------

The runner is NOT just a single-shot LLM call. When a ``registry``
is provided, the runner exposes filtered tools to the sub-agent and
runs a small bounded loop (max ``EPHEMERAL_MAX_ROUNDS``) of:

    LLM emits tool_use blocks → executor runs each → tool_results
    feed back → LLM either calls more tools or replies with text.

Why this matters: without tool access, sub-agents are pure-LLM
"opinion machines" that can't web-search, read files, or — most
importantly for the Kimi-style swarm — write to the shared
blackboard (``bb_write``) so siblings can see their findings. With
tool access, parallel sub-agents really collaborate.

The tool catalog is filtered by the call's effective ``tool_allowlist``:

* Empty tuple ``()`` → full atomic-safe inheritance (the role gets
  all ATOMIC_SKILL_NAMES).
* Non-empty → only the named skills (still intersected with what's
  registered, in case a role names a skill that isn't loaded).

Sub-agent tool budgets
----------------------

Sub-agents are short-form helpers, not deep-thinkers — they get a
much lower round cap than the parent (5 vs 30 in the parent's
``tool_bridge.MAX_TOOL_ROUNDS``). If a sub-agent burns 5 rounds
without converging, it returns whatever text it produced so far;
the parent decides whether to re-spawn or move on.
"""

from __future__ import annotations

import itertools
import logging
import time
from collections.abc import Callable
from typing import Any

from runtime.execution.suckers._ephemeral_events import (
    _emit_sub_text_delta as _emit_sub_text_delta,
)
from runtime.execution.suckers._ephemeral_events import (
    _emit_sub_tool_event as _emit_sub_tool_event,
)
from runtime.execution.suckers._ephemeral_events import (
    _emit_sub_user_message as _emit_sub_user_message,
)
from runtime.execution.suckers._ephemeral_events import (
    _emit_subagent_lifecycle_event as _emit_subagent_lifecycle_event,
)
from runtime.execution.suckers._ephemeral_events import (
    _safe_ctx_emit as _safe_ctx_emit,
)
from runtime.execution.suckers._ephemeral_runner_helpers import (
    _AgenticLoopState,
    _drain_steering_messages,
    _execute_round_tool_calls,
    _handle_no_tool_calls,
    _invoke_round_llm,
    _prepare_agentic_tool_specs,
    _run_no_tools_fallback,
    _run_single_shot,
    _RunnerConfig,
    _try_run_react_loop,
    _update_convergence_stall,
)
from runtime.execution.suckers._ephemeral_tool_exec import (
    _ephemeral_write_confine_block as _ephemeral_write_confine_block,  # noqa: F401  (re-exported for tests)
)
from runtime.execution.suckers._ephemeral_tool_exec import (
    _execute_tool_in_subagent as _execute_tool_in_subagent,
)
from runtime.execution.suckers.ephemeral_injection_gate import (
    mark_inherited_ephemeral_taint,
)
from runtime.execution.suckers.ephemeral_runner_support import (
    _CONTINUE_AFTER_LENGTH_LIMIT as _CONTINUE_AFTER_LENGTH_LIMIT,
)
from runtime.execution.suckers.ephemeral_runner_support import (
    _LOOP_DEADLINE_MARGIN_S as _LOOP_DEADLINE_MARGIN_S,
)
from runtime.execution.suckers.ephemeral_runner_support import (
    EPHEMERAL_WRITEOUT_GRACE_ROUNDS as EPHEMERAL_WRITEOUT_GRACE_ROUNDS,
)
from runtime.execution.suckers.ephemeral_runner_support import (
    MAX_DELEGATION_DEPTH as MAX_DELEGATION_DEPTH,
)
from runtime.execution.suckers.ephemeral_runner_support import (
    POLLING_TOOL_NAMES as POLLING_TOOL_NAMES,
)
from runtime.execution.suckers.ephemeral_runner_support import (
    REPORT_TOOL_GUIDANCE as REPORT_TOOL_GUIDANCE,
)
from runtime.execution.suckers.ephemeral_runner_support import (
    _clone_registry_with_delegation as _clone_registry_with_delegation,
)
from runtime.execution.suckers.ephemeral_runner_support import (
    _handle_report_tool as _handle_report_tool,
)
from runtime.execution.suckers.ephemeral_runner_support import (
    _is_length_limited_finish as _is_length_limited_finish,
)
from runtime.execution.suckers.ephemeral_runner_support import (
    _looks_truncated_text as _looks_truncated_text,
)
from runtime.execution.suckers.ephemeral_runner_support import (
    _loop_budget_seconds as _loop_budget_seconds,
)
from runtime.execution.suckers.ephemeral_runner_support import (
    _report_tool_spec as _report_tool_spec,
)
from runtime.execution.suckers.ephemeral_runner_support import (
    _select_call_model as _select_call_model,
)
from runtime.execution.suckers.ephemeral_runner_support import (
    _tool_call_signature as _tool_call_signature,
)
from runtime.execution.suckers.ephemeral_runner_support import (
    _tool_path_args as _tool_path_args,
)

_log = logging.getLogger("runtime.execution.ephemeral_runner")

# Bound on the per-sub-agent tool-use loop. Role-specific caps allow
# research/implementation agents to run deeper while keeping simple roles
# (reviewer/arbiter) bounded. The parent's MAX_TOOL_ROUNDS (currently 300)
# is the ultimate ceiling for true long-running work.
EPHEMERAL_MAX_ROUNDS: int = 5  # default for simple roles

# Per-role overrides for roles that need deeper exploration/execution.
# Target: align with Claude Code depth (20-30 rounds for research tasks).
EPHEMERAL_MAX_ROUNDS_BY_ROLE: dict[str, int | None] = {
    "researcher": 40,  # web_search + fetch + synthesize (deep research)
    "synthesizer": 20,  # gather sibling evidence + write/read-back artifact
    "explorer": None,  # no hard round cap: bounded by timeout + convergence guard
    "implementer": 50,  # edit + verify + test cycles
    "debugger": 40,  # trace + hypothesis + verify
    "architect": 25,  # read + analyze + design
    "designer": 30,  # read + plan + decompose
    "planner": 20,  # breakdown + estimate
    # reviewer/arbiter stay at 5 (single-shot opinion)
}

# Legacy per-sub-agent token ceiling. Kept as a public constant for
# compatibility, but no longer enforced: long research helpers should
# be bounded by the round cap and the parent/session budget, not by a
# hidden 10k sub-agent cutoff that can replace useful output with a
# budget-exhausted placeholder.
EPHEMERAL_TOKEN_BUDGET: int = 0

# Convergence guard. If the agent runs this many consecutive rounds where it
# only re-invokes tools it has already called (no new tool signature), it is
# looping rather than exploring. Stop early and hand back the partial work as
# converged instead of burning the whole round cap and surfacing a hard
# "exceeded round cap" error to the user.
EPHEMERAL_STALL_ROUNDS: int = 3


class EphemeralRoundCapExceeded(RuntimeError):
    """Raised when the ephemeral sub-agent loop hits its round cap.

    Carries any partial text the agent produced before the cap so callers
    can decide whether to surface partial work or propagate the failure.
    Previously the runner returned a placeholder string with success=True,
    which caused parent agents to silently accept empty answers.
    """

    def __init__(self, partial_text: str, rounds: int, role_id: str) -> None:
        super().__init__(
            f"sub-agent {role_id!r} exceeded round cap ({rounds}) "
            f"without converging · {len(partial_text)} chars of partial output"
        )
        self.partial_text = partial_text
        self.rounds = rounds
        self.role_id = role_id


class EphemeralConvergedIncomplete(RuntimeError):
    """Raised when the convergence guard stops a sub-agent early because it
    only repeated identical tool calls (a loop, not progress).

    Carries the partial text produced so far. Callers must surface this as an
    explicit ``success=False`` partial result — NOT as a success — so the
    parent never mistakes a stalled partial run for a completed one.
    """

    def __init__(self, partial_text: str, rounds: int, role_id: str) -> None:
        super().__init__(
            f"sub-agent {role_id!r} converged early after {rounds} rounds "
            f"with no new progress · {len(partial_text)} chars of partial output"
        )
        self.partial_text = partial_text
        self.rounds = rounds
        self.role_id = role_id


def _run_agentic_loop(
    cfg: _RunnerConfig,
    *,
    call: Any,
    effective_registry: Any,
    tool_specs: list[Any],
    read_only: bool,
    report_session_id: Any,
    report_delivery: str,
) -> str:
    """Execute the bounded tool-use agentic loop for an ephemeral sub-agent."""
    from runtime.sensing.model_router import Message, ModelRequest

    ctx = getattr(call, "context", None) or {}
    ctx_emitter = ctx.get("event_emitter")
    ctx_session_id = ctx.get("subagent_session_id") or ""
    _emit_sub_user_message(ctx_session_id, call.user_prompt)

    max_rounds = EPHEMERAL_MAX_ROUNDS_BY_ROLE.get(call.role.id, EPHEMERAL_MAX_ROUNDS)
    loop_deadline = time.monotonic() + _loop_budget_seconds(call)
    state = _AgenticLoopState(
        messages=[
            Message(role="system", content=call.composed_system_prompt),
            Message(role="user", content=call.user_prompt),
        ]
    )
    raw_drain = ctx.get("steering_drain")
    steering_drain = raw_drain if callable(raw_drain) else None
    round_i = 0
    for round_i in itertools.count():
        if time.monotonic() >= loop_deadline:
            break
        if max_rounds is not None and round_i >= max_rounds + state.writeout_grace_used:
            break
        if steering_drain is not None:
            _drain_steering_messages(steering_drain, state.messages, call.role.id, Message)

        req = ModelRequest(
            model=cfg.model,
            messages=state.messages,
            max_tokens=cfg.max_tokens,
            temperature=cfg.temperature,
            system_provider=cfg.system_provider,
            tools=tool_specs,
        )
        outcome = _invoke_round_llm(
            cfg,
            call=call,
            req=req,
            round_i=round_i,
            accumulated_text=state.accumulated_text,
            ctx_session_id=ctx_session_id,
            ctx_emitter=ctx_emitter,
        )
        if outcome.aborted_text is not None:
            return outcome.aborted_text
        if outcome.text:
            state.accumulated_text += outcome.text
        if not outcome.tool_calls:
            should_continue, final_text = _handle_no_tool_calls(
                state,
                outcome,
                call=call,
                effective_model=cfg.model,
                round_i=round_i,
                max_rounds=max_rounds,
                loop_deadline=loop_deadline,
                max_tokens=cfg.max_tokens,
                ctx_session_id=ctx_session_id,
                ctx_emitter=ctx_emitter,
                message_cls=Message,
            )
            if should_continue:
                continue
            return final_text or ""

        terminal_report = _execute_round_tool_calls(
            state,
            outcome.tool_calls,
            round_text=outcome.text,
            registry=effective_registry,
            tool_specs=tool_specs,
            read_only=read_only,
            call=call,
            round_i=round_i,
            report_session_id=report_session_id,
            report_delivery=report_delivery,
            ctx_session_id=ctx_session_id,
            ctx_emitter=ctx_emitter,
            message_cls=Message,
        )
        if terminal_report is not None:
            return terminal_report

        if _update_convergence_stall(state, outcome.tool_calls, EPHEMERAL_STALL_ROUNDS):
            notice = "\n\n[已提前收敛:连续多轮重复相同工具调用且无新进展,保留当前结果,停止继续探索]"
            _emit_sub_text_delta(
                call.role.id,
                round_i + 1,
                notice,
                session_id=ctx_session_id,
                emitter=ctx_emitter,
            )
            raise EphemeralConvergedIncomplete(
                partial_text=state.accumulated_text + notice,
                rounds=round_i + 1,
                role_id=call.role.id,
            )

    if state.accumulated_text:
        notice = "\n\n[已到运行时长上限，保留当前结果；父代理可基于此部分结果继续]"
        _emit_sub_text_delta(
            call.role.id,
            round_i + 1,
            notice,
            session_id=ctx_session_id,
            emitter=ctx_emitter,
        )
        return state.accumulated_text + notice
    raise EphemeralRoundCapExceeded(
        partial_text=state.accumulated_text,
        rounds=max_rounds if max_rounds is not None else 0,
        role_id=call.role.id,
    )


def make_llm_ephemeral_runner(
    router: Any,
    *,
    registry: Any = None,
    default_model: str | None = None,
    max_tokens: int = 2048,
    temperature: float = 0.3,
    system_provider: str = "anthropic",
    token_budget: int = EPHEMERAL_TOKEN_BUDGET,
) -> Callable[[Any], str]:
    """Build an ephemeral runner that calls ``router.call(request)``
    per invocation.

    Parameters
    ----------
    router :
        Any ``runtime.sensing.model_router.ModelRouter`` subclass · Anthropic /
        OpenAI / Oct / Mock.
    registry :
        Optional ``SkillRegistry``. When provided, the runner switches
        from single-shot mode to a mini agentic loop (see module
        docstring). When ``None`` (legacy callers / tests), behaves
        like the original single-shot runner.
    default_model :
        Model identifier to use. Falls back to ``router.default_model``
        when the router exposes one · else the caller MUST pass this.
    max_tokens :
        Upper bound for the sub-agent's reply. Ephemeral roles are
        single-shot so a modest cap keeps cost + latency predictable.
    temperature :
        Slight creativity for roles like ``researcher`` / ``architect`` ·
        set to 0 for deterministic review tasks if desired.
    system_provider :
        Provider hint for ``ModelRequest`` · match the router class.
    token_budget :
        Deprecated compatibility parameter. Sub-agent token budgets are
        no longer enforced; the mini-loop is bounded by
        ``EPHEMERAL_MAX_ROUNDS`` and parent/session-level accounting.

    Returns
    -------
    A ``EphemeralRunner`` callable that takes an ``EphemeralCall`` and
    returns the text reply.
    """
    model = default_model or getattr(router, "default_model", None) or ""
    if not model:
        raise ValueError(
            "make_llm_ephemeral_runner: could not determine model · "
            "pass default_model explicitly or use a router that "
            "exposes a ``default_model`` attribute."
        )

    def _runner(call: Any) -> str:
        """Dispatch an ephemeral sub-agent call via react-drive, single-shot, or agentic loop."""
        mark_inherited_ephemeral_taint(getattr(call, "context", None))
        effective_model = _select_call_model(model, getattr(call, "context", None))
        ctx = getattr(call, "context", None) or {}

        report_session_id = ctx.get("subagent_session_id")
        report_delivery = str(ctx.get("subagent_report_delivery") or "wakeup")
        if report_session_id:
            call.composed_system_prompt = (
                f"{call.composed_system_prompt}\n\n## report tool\n{REPORT_TOOL_GUIDANCE}"
            )

        handled, react_output = _try_run_react_loop(
            call,
            ctx,
            effective_model,
            EPHEMERAL_MAX_ROUNDS,
        )
        if handled:
            return react_output

        cfg = _RunnerConfig(
            router=router,
            model=effective_model,
            max_tokens=max_tokens,
            temperature=temperature,
            system_provider=system_provider,
        )
        if registry is None:
            return _run_single_shot(cfg, call)

        effective_registry, tool_specs, read_only = _prepare_agentic_tool_specs(
            registry,
            call,
            ctx,
            MAX_DELEGATION_DEPTH,
        )
        if not tool_specs:
            return _run_no_tools_fallback(cfg, call)

        if report_session_id:
            tool_specs = list(tool_specs) + [_report_tool_spec()]

        return _run_agentic_loop(
            cfg,
            call=call,
            effective_registry=effective_registry,
            tool_specs=tool_specs,
            read_only=read_only,
            report_session_id=report_session_id,
            report_delivery=report_delivery,
        )

    return _runner


__all__ = [
    "EPHEMERAL_MAX_ROUNDS",
    "EPHEMERAL_MAX_ROUNDS_BY_ROLE",
    "EPHEMERAL_WRITEOUT_GRACE_ROUNDS",
    "EphemeralConvergedIncomplete",
    "EphemeralRoundCapExceeded",
    "_emit_subagent_lifecycle_event",
    "make_llm_ephemeral_runner",
]
