"""Programmatic subagent bridge.

This module intentionally lives outside ``runtime.execution.suckers`` because
subagents are not skills. A caller invokes a subagent runner, which creates an
isolated agent turn and returns a compact result to the caller.
"""

from __future__ import annotations

import logging
import os
import threading
import time
from collections.abc import Callable, Iterable
from typing import Any

from runtime.execution import member_engine

from ._bridge_context import _compose_continuation_prompt as _compose_continuation_prompt
from ._bridge_context import _inherit_parent_work_context, _open_subagent_session
from ._bridge_identity import (
    _CODENAME_POOL,  # noqa: F401 — re-exported for test access via bridge._CODENAME_POOL
    _resolve_cheap_subagent_model,
    _resolve_display_identity,
)
from ._bridge_identity import _avatar_for_role as _avatar_for_role
from ._bridge_identity import _codename_for_role as _codename_for_role
from ._bridge_identity import (
    should_use_asymmetric_cheap_model as _asymmetric_cheap,
)
from ._bridge_run import _SubagentCall
from ._bridge_trace import (
    _ensure_context_trace_fields,
    _subagent_trace_context,
)
from .artifact_handoff import ArtifactHandoff, ArtifactHandoffError
from .execution_context import delegated_write_root
from .registry import SubagentRegistry
from .schema_output import schema_instruction

_log = logging.getLogger("runtime.execution.subagents")

SubAgentRunner = Callable[..., str]

_RUNNER: SubAgentRunner | None = None
_REGISTRY: SubagentRegistry | None = None


# Each child holds one global slot for its lifetime, so the same cap bounds
# both width and recursive depth. The deployment can override the generous
# fail-closed default through ECHO_MAX_ACTIVE_SUBAGENTS.
def _default_max_active_subagents() -> int:
    raw = os.environ.get("ECHO_MAX_ACTIVE_SUBAGENTS", "").strip()
    if raw:
        try:
            v = int(raw)
            if v > 0:
                return v
        except ValueError:  # expected · malformed env value falls through to the default
            pass
    return 64


MAX_ACTIVE_SUBAGENTS: int = _default_max_active_subagents()
_ACTIVE_SUBAGENTS: int = 0
_ACTIVE_SUBAGENTS_BY_ROOT: dict[str, int] = {}
_ACTIVE_SUBAGENTS_LOCK = threading.Lock()


def _positive_env(name: str, default: int, *, ceiling: int) -> int:
    raw = os.environ.get(name, "").strip()
    if raw:
        try:
            return max(1, min(int(raw), ceiling))
        except (
            ValueError
        ):  # intentional: Use the bounded default for an invalid environment setting.
            pass
    return default


MAX_SUBAGENT_DEPTH = _positive_env("ECHO_MAX_SUBAGENT_DEPTH", 3, ceiling=16)
MAX_ACTIVE_SUBAGENTS_PER_ROOT = _positive_env("ECHO_MAX_ACTIVE_SUBAGENTS_PER_ROOT", 16, ceiling=256)


def runtime_slot_summary() -> dict[str, Any]:
    """Return live in-process subagent concurrency & recursion limits."""
    with _ACTIVE_SUBAGENTS_LOCK:
        active = _ACTIVE_SUBAGENTS
        by_root = dict(_ACTIVE_SUBAGENTS_BY_ROOT)
    return {
        "active_slots": active,
        "max_active_slots": MAX_ACTIVE_SUBAGENTS,
        "max_per_root": MAX_ACTIVE_SUBAGENTS_PER_ROOT,
        "max_depth": MAX_SUBAGENT_DEPTH,
        "active_by_root": by_root,
    }


def _acquire_subagent_slot(root_id: str = "unscoped") -> bool:
    """Reserve a concurrency slot. Returns False when the global cap is
    already reached (caller must refuse to spawn)."""
    global _ACTIVE_SUBAGENTS
    with _ACTIVE_SUBAGENTS_LOCK:
        root_active = _ACTIVE_SUBAGENTS_BY_ROOT.get(root_id, 0)
        if (
            _ACTIVE_SUBAGENTS >= MAX_ACTIVE_SUBAGENTS
            or root_active >= MAX_ACTIVE_SUBAGENTS_PER_ROOT
        ):
            return False
        _ACTIVE_SUBAGENTS += 1
        _ACTIVE_SUBAGENTS_BY_ROOT[root_id] = root_active + 1
        return True


def _release_subagent_slot(root_id: str = "unscoped") -> None:
    global _ACTIVE_SUBAGENTS
    with _ACTIVE_SUBAGENTS_LOCK:
        if _ACTIVE_SUBAGENTS > 0:
            _ACTIVE_SUBAGENTS -= 1
        root_active = _ACTIVE_SUBAGENTS_BY_ROOT.get(root_id, 0)
        if root_active <= 1:
            _ACTIVE_SUBAGENTS_BY_ROOT.pop(root_id, None)
        else:
            _ACTIVE_SUBAGENTS_BY_ROOT[root_id] = root_active - 1
        if _ACTIVE_SUBAGENTS == 0:
            _ACTIVE_SUBAGENTS_BY_ROOT.clear()


def active_subagent_count() -> int:
    """Current number of concurrently-executing subagents (test/introspection)."""
    with _ACTIVE_SUBAGENTS_LOCK:
        return _ACTIVE_SUBAGENTS


def set_sub_agent_runner(runner: SubAgentRunner | None) -> None:
    """Inject the runner used for persistent subagent dispatch."""
    global _RUNNER
    _RUNNER = runner


def get_sub_agent_runner() -> SubAgentRunner | None:
    return _RUNNER


def set_subagent_registry(registry: SubagentRegistry | None) -> None:
    """Install the Claude-style subagent definition registry."""
    global _REGISTRY
    _REGISTRY = registry


def get_subagent_registry() -> SubagentRegistry | None:
    return _REGISTRY


def _inherit_ambient_react_stack(context: dict[str, Any] | None) -> dict[str, Any] | None:
    # Capture the parent turn's react stack (ambient ContextVar set around
    # the main conversation's ``stream_react_loop``) so the runner can drive
    # this sub-agent through the SAME react loop instead of the bespoke
    # mini-loop. Ambient only — never persisted into session metadata.
    if (context or {}).get("react_stack") is None:
        try:
            from runtime.execution.subagents._ambient import current_react_stack

            _ambient_stack = current_react_stack()
        except (ImportError, AttributeError):
            _ambient_stack = None
        if _ambient_stack is not None:
            context = {**(context or {}), "react_stack": _ambient_stack}
            # Real-time sub-agents dispatched inside the parent react loop are
            # driven through the MAIN react loop by default (the react-drive
            # path is now validated; sequential + parallel children reuse the
            # same machinery and the runner falls back to the mini-loop if the
            # react path yields no result). Explicit callers may opt out by
            # passing ``react_loop_subagent=False``.
            if (context or {}).get("react_loop_subagent") is None:
                context = {**context, "react_loop_subagent": True}
            # Real-time sub-agents also get their OWN thread identity by
            # default (independent thread_id), so each child is a real,
            # addressable thread — journal/trace attribute to the child and
            # parallel children no longer collide on the parent's busy flag.
            # Blackboard continuity is preserved via ``blackboard_root_turn_id``
            # (the parent's turn), independent of the child thread id. Callers
            # may opt out with ``flip_subagent_thread=False``.
            if (context or {}).get("flip_subagent_thread") is None:
                context = {**context, "flip_subagent_thread": True}
    return context


def _resolve_parent_tool_use_id(context: dict[str, Any] | None, session: Any) -> str:
    sess_meta = getattr(session, "metadata", None) if session is not None else None
    raw = (
        (context or {}).get("parent_tool_use_id")
        or (sess_meta.get("_active_parent_tool_use_id") if isinstance(sess_meta, dict) else "")
        or ""
    )
    return str(raw).strip()


def _check_subagent_dispatch_guards(
    agent_id: str,
    prompt: str,
    isolate: bool,
    requires_capabilities: Iterable[str] | None,
) -> dict[str, Any] | None:
    from runtime.execution.tool_engine.coordination_guard import current_group_coordination
    from runtime.memory.cowork.delivery import current_delivery

    if current_delivery() is not None:
        raise PermissionError("自动交付阶段仅验收已有成员结果，不得重新派发任务")
    if (coordination := current_group_coordination()) is not None:
        coordination.check_member(coordination.current()["thread_id"], agent_id)
    if not agent_id:
        return {
            "agent_id": agent_id,
            "output": "",
            "success": False,
            "error": "agent_id is required",
        }
    if not prompt:
        return {"agent_id": agent_id, "output": "", "success": False, "error": "prompt is required"}
    if not isinstance(isolate, bool):
        return {
            "agent_id": agent_id,
            "output": "",
            "success": False,
            "error": "isolate must be a boolean",
            "retry_allowed": False,
        }
    required = tuple(requires_capabilities or ())
    if required and _REGISTRY is not None and _REGISTRY.has(agent_id):
        definition = _REGISTRY.get(agent_id)
        if missing := [cap for cap in required if cap not in definition.capabilities]:
            declared = ", ".join(definition.capabilities) or "none"
            return {
                "agent_id": agent_id,
                "output": "",
                "success": False,
                "error": (
                    f"subagent {agent_id!r} lacks required capability(ies): "
                    f"{', '.join(missing)} · declared: {declared}"
                ),
                "capability_error": "missing_required_capability",
            }
    return None


def _resolve_subagent_governance(
    agent_id: str,
    session: Any,
    context: dict[str, Any] | None,
) -> tuple[int, str, dict[str, Any] | None]:
    meta = getattr(session, "metadata", None) if session is not None else None
    if not isinstance(meta, dict):
        meta = {}
    try:
        parent_depth = max(0, int(meta.get("_subagent_depth") or 0))
    except (TypeError, ValueError):
        parent_depth = 0
    child_depth = parent_depth + 1
    root_id = (
        str(
            meta.get("_subagent_root_id")
            or getattr(session, "turn_id", None)
            or getattr(session, "thread_id", None)
            or (context.get("thread_id") if isinstance(context, dict) else None)
            or (context.get("caller_thread_id") if isinstance(context, dict) else None)
            or "unscoped"
        ).strip()
        or "unscoped"
    )
    if child_depth > MAX_SUBAGENT_DEPTH:
        return (
            child_depth,
            root_id,
            {
                "status": "rejected",
                "error": (
                    f"subagent nesting depth cap reached ({MAX_SUBAGENT_DEPTH}); "
                    f"refused to spawn '{agent_id}' at depth {child_depth}"
                ),
                "governance_error": "depth_exhausted",
                "agent_id": agent_id,
                "output": "",
                "success": False,
                "subagent_depth": child_depth,
                "subagent_root_id": root_id,
            },
        )
    return child_depth, root_id, None


def _resolve_memory_thread_id(
    context: dict[str, Any] | None, session: Any
) -> tuple[str, dict[str, Any] | None]:
    memory_thread_id = ""
    if isinstance(context, dict):
        ctx_thread = context.get("thread_id") or context.get("caller_thread_id")
        if isinstance(ctx_thread, str) and ctx_thread.strip():
            memory_thread_id = ctx_thread.strip()
    if not memory_thread_id and session is not None:
        sess_thread = getattr(session, "thread_id", None)
        if isinstance(sess_thread, str) and sess_thread.strip():
            memory_thread_id = sess_thread.strip()
    if memory_thread_id:
        if context is None:
            context = {}
        context.setdefault("thread_id", memory_thread_id)
    return memory_thread_id, context


def _inherit_injection_taint(context: dict[str, Any] | None) -> dict[str, Any] | None:
    try:
        from runtime.safety.validation.prompt_injection import current_injection_taint

        taint = current_injection_taint()
        if taint and taint != "none":
            context = dict(context or {})
            context.setdefault("_inherited_injection_taint", taint)
    except Exception:  # noqa: BLE001 - taint propagation is best-effort
        _log.debug("subagent taint propagation skipped", exc_info=True)
    return context


def call_subagent(
    agent_id: str = "",
    prompt: str = "",
    *,
    role: str = "",
    task: str = "",
    name: str = "",
    message: str = "",
    query: str = "",
    context: dict[str, Any] | None = None,
    timeout_s: int = 300,
    timeout_seconds: float | None = None,
    event_emitter: Callable[[dict], None] | None = None,
    session: Any = None,
    use_cheap_model: bool | None = None,
    extra_denied_paths: list[str] | None = None,
    workspace_path: str = "",
    isolate: bool = False,
    output_schema: dict[str, Any] | None = None,
    input_files: list[str] | None = None,
    output_files: list[str] | None = None,
    schema_max_retries: int = 1,
    requires_capabilities: Iterable[str] | None = None,
    continue_session_id: str | None = None,
    runner: SubAgentRunner | None = None,
    **_kw: Any,
) -> dict[str, Any]:
    """Invoke a subagent and return a structured result."""
    agent_id = agent_id or role or name
    prompt = prompt or task or message or query
    if reject := _check_subagent_dispatch_guards(agent_id, prompt, isolate, requires_capabilities):
        return reject

    requested_agent_id = (
        str((context or {}).get("requested_agent_id") or agent_id).strip() or agent_id
    )
    if session is None:
        try:
            from runtime.platform.process.session import current_session

            session = current_session()
        except (ImportError, AttributeError):
            session = None
    parent_tool_use_id = _resolve_parent_tool_use_id(context, session)
    context = _inherit_parent_work_context(context, session)
    child_depth, subagent_root_id, depth_reject = _resolve_subagent_governance(
        agent_id, session, context
    )
    if depth_reject is not None:
        return depth_reject

    handoff: ArtifactHandoff | None = None
    if isolate:
        schema_max_retries = 0
        if timeout_seconds is None:
            timeout_seconds = float(timeout_s)
    elif input_files is not None or output_files is not None:
        try:
            handoff = ArtifactHandoff.prepare(session, input_files, output_files)
        except (ArtifactHandoffError, OSError, ValueError) as exc:
            return {
                "agent_id": agent_id,
                "output": "",
                "success": False,
                "status": "artifact_contract_rejected",
                "error": str(exc),
                "retry_allowed": False,
            }
        prompt += handoff.instruction()
        schema_max_retries = 0

    context = _inherit_ambient_react_stack(context)
    if output_schema:
        prompt = prompt + schema_instruction(output_schema)
    trace_context = _subagent_trace_context(context, session)
    context = _ensure_context_trace_fields(context, trace_context)
    locked_root = delegated_write_root(session, workspace_path, context)
    role_label = (role or agent_id or "agent").strip().lower()
    (
        codename,
        avatar,
        role_display_name,
        role_description,
        market_avatar_url,
        identity_source,
    ) = _resolve_display_identity(
        role_label,
        requested_agent_id,
        virtual_subagent=bool((context or {}).get("_virtual_subagent")),
    )
    spawn_started_at = time.time()
    memory_thread_id, context = _resolve_memory_thread_id(context, session)
    session_turn_prompt = prompt
    active_session, prompt, session_error = _open_subagent_session(
        agent_id=agent_id,
        prompt=prompt,
        context=context,
        continue_session_id=continue_session_id,
        _memory_thread_id=memory_thread_id,
        _session_turn_prompt=session_turn_prompt,
    )
    if session_error is not None:
        return session_error
    context = _inherit_injection_taint(context)
    use_cheap = _asymmetric_cheap(agent_id, explicit=use_cheap_model, role=role, context=context)
    call = _SubagentCall(
        agent_id=agent_id,
        prompt=prompt,
        role=role,
        context=context,
        timeout_s=timeout_s,
        timeout_seconds=timeout_seconds,
        event_emitter=event_emitter,
        session=session,
        use_cheap_model=use_cheap,
        extra_denied_paths=extra_denied_paths,
        isolate=isolate,
        output_schema=output_schema,
        input_files=input_files,
        output_files=output_files,
        schema_max_retries=schema_max_retries,
        runner=runner,
        handoff=handoff,
        _requested_agent_id=requested_agent_id,
        _parent_tool_use_id=parent_tool_use_id,
        _child_depth=child_depth,
        _subagent_root_id=subagent_root_id,
        _trace_context=trace_context,
        _locked_root=locked_root,
        _role_label=role_label,
        _codename=codename,
        _avatar=avatar,
        _role_display_name=role_display_name,
        _role_description=role_description,
        _market_avatar_url=market_avatar_url,
        _identity_source=identity_source,
        _spawn_started_at=spawn_started_at,
        _memory_thread_id=memory_thread_id,
        _session_turn_prompt=session_turn_prompt,
        _active_session=active_session,
    )
    return call.run()


def _dispatch(
    *,
    agent_id: str,
    prompt: str,
    context: dict[str, Any] | None,
    timeout_s: int,
    session: Any,
    event_emitter: Callable[[dict], None] | None,
    use_cheap_model: bool = False,
    runner: SubAgentRunner | None = None,
) -> dict[str, Any]:
    """Inner dispatch — runs in the caller's thread or a worker thread."""
    _log.info(
        "subagent dispatch · agent_id=%s prompt_len=%d timeout=%ds",
        agent_id,
        len(prompt),
        timeout_s,
    )
    from runtime.execution.subagents.market_bridge import runnable_market_roles
    from runtime.execution.suckers.ephemeral_agents import (
        EphemeralRoleDef,
        get_ephemeral_role_runner,
        is_ephemeral_role,
        run_ephemeral_definition,
        run_ephemeral_role,
    )

    is_virtual = bool((context or {}).get("_virtual_subagent"))
    selected_runner = runner if runner is not None else _RUNNER
    market_role = None if is_virtual else runnable_market_roles(selected_runner).get(agent_id)
    if (context or {}).get("_require_installed_market_role") and market_role is None:
        return {
            "agent_id": agent_id,
            "output": "",
            "success": False,
            "error": "HUB role is no longer installed or runnable; no substitute was spawned.",
        }
    registry = _REGISTRY
    if not is_virtual and market_role is None and registry is not None and registry.has(agent_id):
        definition = registry.get(agent_id)
        merged_context: dict[str, Any] = {
            **(context or {}),
            "subagent_source_path": definition.source_path,
            "subagent_scope": definition.scope,
        }
        if definition.model:
            merged_context.setdefault("model_name", definition.model)
        if (
            use_cheap_model
            and "model_name" not in merged_context
            and getattr(get_ephemeral_role_runner(), "execution_backend", "native") == "native"
        ):
            cheap = _resolve_cheap_subagent_model()
            if cheap:
                merged_context["model_name"] = cheap
        if event_emitter is not None:
            merged_context["event_emitter"] = event_emitter
        if definition.backend:
            partner_result = _dispatch_partner(definition, prompt, timeout_s)
            if partner_result is not None:
                return partner_result
            # The partner exists but has no stable headless invocation yet —
            # fall back to the in-process loop (dsh provider vocabulary: an
            # unsupported provider degrades to the default transport).
        return run_ephemeral_definition(
            EphemeralRoleDef(
                id=definition.name,
                display_name=definition.name,
                description=definition.description,
                system_prompt=definition.system_prompt,
                share_context=True,
                share_memory=True,
                tool_allowlist=definition.tools,
            ),
            prompt,
            session=session,
            context=merged_context,
            timeout_s=timeout_s,
        )

    if market_role is None and is_ephemeral_role(agent_id):
        merged_eph: dict[str, Any] = dict(context or {})
        use_native_cheap = False
        if use_cheap_model and "model_name" not in merged_eph:
            react_stack = merged_eph.get("react_stack")
            if react_stack is not None:
                try:
                    use_native_cheap = (
                        member_engine.resolve_member_backend(react_stack, None) == "native"
                    )
                except Exception:  # noqa: BLE001
                    use_native_cheap = (
                        getattr(get_ephemeral_role_runner(), "execution_backend", "native")
                        == "native"
                    )
            else:
                use_native_cheap = (
                    getattr(get_ephemeral_role_runner(), "execution_backend", "native") == "native"
                )
        if use_native_cheap:
            cheap = _resolve_cheap_subagent_model()
            if cheap:
                merged_eph["model_name"] = cheap
        if event_emitter is not None:
            merged_eph["event_emitter"] = event_emitter
        return run_ephemeral_role(
            agent_id,
            prompt,
            session=session,
            context=merged_eph,
            timeout_s=timeout_s,
        )

    selected_runner = runner if runner is not None else _RUNNER
    if selected_runner is None:
        return {
            "agent_id": agent_id,
            "output": "",
            "success": False,
            "error": (
                "sub-agent runner not configured; call set_sub_agent_runner(fn) during bootstrap"
            ),
        }

    merged_ctx: dict[str, Any] = dict(context or {})
    if market_role is not None:
        # Execute the full loaded role, never a prompt-only temporary copy or
        # a same-named .claude definition with a different tool policy.
        merged_ctx["subagent_scope"] = "market"
        merged_ctx["subagent_source_path"] = market_role.soul_path
    merged_ctx["timeout_s"] = timeout_s
    resolve_backend = getattr(selected_runner, "execution_backend_for", None)
    try:
        selected_backend = resolve_backend(agent_id) if callable(resolve_backend) else "native"
    except ValueError as exc:
        return {"agent_id": agent_id, "output": "", "success": False, "error": str(exc)}
    # The host's cheap-model pool belongs to native execution. External
    # members select models through their own provider/account catalog.
    if use_cheap_model and "model_name" not in merged_ctx and selected_backend == "native":
        cheap = _resolve_cheap_subagent_model()
        if cheap:
            merged_ctx["model_name"] = cheap
    if event_emitter is not None:
        merged_ctx["event_emitter"] = event_emitter
    if session is not None:
        caller_thread = getattr(session, "thread_id", None)
        if caller_thread:
            merged_ctx.setdefault("caller_thread_id", caller_thread)
        # Propagate actor identity so the subagent's journal events,
        # rate-limit buckets, and memory ACL checks all run as the
        # caller. Without this, subagents execute as ``actor=None``
        # and escape the per-user enforcement applied to the parent
        # turn.
        caller_actor = getattr(session, "actor", None) or getattr(session, "actor_id", None)
        if caller_actor:
            merged_ctx.setdefault("actor", caller_actor)
        # Pass the full session through for downstream runners that
        # want to re-scope (e.g. to use session_scope for nested
        # journal events). Opt-in via a dedicated key so we don't
        # accidentally shadow user-supplied ``session`` in context.
        merged_ctx.setdefault("caller_session", session)

    try:
        output = selected_runner(prompt, subagent_name=agent_id, context=merged_ctx)
    except Exception as exc:  # noqa: BLE001
        _log.warning(
            "subagent %s runner raised %s: %s",
            agent_id,
            type(exc).__name__,
            exc,
        )
        return {
            "agent_id": agent_id,
            "output": "",
            "success": False,
            "error": f"{type(exc).__name__}: {exc}",
        }

    return {
        "agent_id": agent_id,
        "output": str(output) if output is not None else "",
        "success": True,
        "error": None,
        **(
            {
                "identity_source": "agent-market",
                "market_agent_id": agent_id,
                "display_name": market_role.display_name,
                "avatar_url": market_role.avatar_url,
                "avatar": market_role.icon,
                "role_source_path": market_role.soul_path,
            }
            if market_role
            else {}
        ),
    }


def _dispatch_partner(
    definition: Any,
    prompt: str,
    timeout_s: int,
) -> dict[str, Any] | None:
    """Reject persisted definitions that still name the retired CLI backend.

    External model access is installed through model-provider plugins.  We fail
    explicitly instead of probing the host or silently falling back to another
    model, so old configuration cannot resurrect local CLI execution.
    """
    del prompt, timeout_s
    return {
        "agent_id": definition.name,
        "output": "",
        "success": False,
        "error": (
            f"legacy CLI backend {definition.backend!r} has been removed; "
            "install and configure a model-provider plugin instead"
        ),
        "backend": definition.backend,
        "failure_kind": "legacy_cli_backend_removed",
    }
