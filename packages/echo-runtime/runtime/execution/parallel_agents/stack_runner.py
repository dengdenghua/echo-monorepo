from __future__ import annotations

import inspect
import logging
from collections.abc import Callable
from typing import Any, cast

from runtime.execution.request import current_execution_request
from runtime.platform.models import (
    ArmId,
    Budget,
    BudgetLimits,
    ParsedIntent,
    Trajectory,
)
from runtime.platform.models.llm import Message, ModelRequest
from runtime.platform.process.session import Session, current_session, session_scope

from .orchestrator import TaskRunner

_log = logging.getLogger(__name__)

_DIRECT_CONVERSATION_MAX_TOKENS = 512
_EXTERNAL_ROLE_BACKENDS = frozenset(
    {"opencode_server", "codebuddy_cli", "antigravity_cli", "dsh_acp", "custom_acp"}
)


def member_execution_backend(stack: Any, agent: Any) -> str:
    """Resolve role/config policy before touching any model or credentials."""
    capabilities = getattr(agent, "capabilities", None)
    explicit = (
        str(capabilities.get("execution_backend") or "").strip().casefold()
        if isinstance(capabilities, dict)
        else ""
    )
    if explicit:
        if explicit not in {
            "opencode_server",
            "codex_app_server",
            "codebuddy_cli",
            "antigravity_cli",
            "dsh_acp",
            "custom_acp",
            "native",
            "echo",
        }:
            raise ValueError(f"unsupported member execution backend: {explicit}")
        return "native" if explicit == "echo" else explicit
    bound = current_execution_request()
    session = current_session()
    for engine_candidate in (
        bound.task.execution_engine if bound is not None else None,
        session.metadata.get("_parent_execution_engine")
        if bound is not None and session is not None
        else None,
    ):
        if engine_candidate == "codex" and not (
            isinstance(capabilities, dict) and capabilities.get("codex_app_server") is False
        ):
            return "codex_app_server"
        if engine_candidate == "codebuddy":
            return "codebuddy_cli"
        if engine_candidate == "antigravity":
            return "antigravity_cli"
        if engine_candidate == "dsh":
            return "dsh_acp"
        if engine_candidate == "acp":
            return "custom_acp"
    execution = getattr(getattr(stack, "config", None), "execution", None)
    # Legacy embedded hosts have no AgentConfig. Standard application stacks
    # consume the validated default from ExecutionConfig.
    selected = getattr(execution, "member_engine", "echo")
    if selected not in {"opencode", "echo"}:
        raise ValueError(f"unsupported default member engine: {selected}")
    return "opencode_server" if selected == "opencode" else "native"


def _external_role_runner(backend):
    if backend == "codebuddy_cli":
        from runtime.execution.codebuddy_roles import run_role_sync
    elif backend == "antigravity_cli":
        from runtime.execution.antigravity_roles import run_role_sync
    elif backend == "dsh_acp":
        from runtime.execution.dsh_roles import run_role_sync
    elif backend == "custom_acp":
        from runtime.execution.acp_custom_roles import run_role_sync
    else:
        from runtime.execution.opencode_roles import run_role_sync
    return run_role_sync


def _run_direct_conversation_reply(
    planner: Any,
    description: str,
    *,
    soul: str,
    model: str | None,
) -> str:
    """Generate a short, tool-free member reply without task planning.

    Group-chat fanout asks members to contribute natural-language bubbles. It
    must not send those bubbles through the JSON task planner: a perfectly
    valid conversational answer is not a task graph and should never become a
    ``[planner error]`` pseudo-success.
    """

    router = getattr(planner, "router", None)
    if router is None or not callable(getattr(router, "call", None)):
        raise RuntimeError("direct conversation reply is unavailable")
    requested_model = str(model or "").strip()
    selected_model = str(
        requested_model
        if requested_model and requested_model != "echo-ai"
        else (getattr(planner, "planner_model", "") or getattr(router, "default_model", "") or "")
    ).strip()
    if not selected_model:
        raise RuntimeError("direct conversation reply has no model")
    system = "\n\n".join(
        part
        for part in (
            soul.strip(),
            (
                "You are replying as one member of a team conversation. "
                "Follow the user's requested language and length. Return only "
                "the natural-language reply: no JSON, task plan, tool call, or "
                "meta commentary."
            ),
        )
        if part
    )
    response = router.call(
        ModelRequest(
            model=selected_model,
            messages=[
                Message(role="system", content=system),
                Message(role="user", content=description),
            ],
            max_tokens=_DIRECT_CONVERSATION_MAX_TOKENS,
            temperature=0.2,
            system_provider="anthropic",
        )
    )
    output = str(getattr(response, "text", "") or "").strip()
    if not output:
        raise RuntimeError("direct conversation reply was empty")
    return output


def _summarize_trajectory(traj: Trajectory, *, max_chars: int = 1200) -> str:
    if not traj.steps:
        status = "OK" if traj.outcome.success else "FAILED"
        return f"[{status} · 0 step(s) · nothing ran]"

    lines: list[str] = []
    for step in traj.steps:
        marker = "✓" if step.success else "✗"
        skill = step.action.sucker_id
        args = getattr(step.action, "args", None) or {}
        args_preview = ""
        if isinstance(args, dict) and args:
            parts = []
            for k, v in list(args.items())[:3]:
                s = str(v)
                if len(s) > 60:
                    s = s[:59] + "…"
                parts.append(f"{k}={s}")
            args_preview = ", ".join(parts)
        out = step.result.output
        out_preview = ""
        if isinstance(out, dict) and out:
            parts = []
            for k, v in list(out.items())[:2]:
                if k.startswith("_"):
                    continue
                s = str(v)
                if len(s) > 80:
                    s = s[:79] + "…"
                parts.append(f"{k}={s}")
            out_preview = ", ".join(parts)
        elif isinstance(out, str) and out:
            out_preview = out if len(out) <= 120 else out[:119] + "…"

        if args_preview and out_preview:
            lines.append(f"{marker} {skill}({args_preview}) → {out_preview}")
        elif args_preview:
            lines.append(f"{marker} {skill}({args_preview})")
        elif out_preview:
            lines.append(f"{marker} {skill} → {out_preview}")
        else:
            lines.append(f"{marker} {skill}()")

    status = "OK" if traj.outcome.success else "FAILED"
    summary = f"[{status} · {traj.step_count} step(s)]"
    full = "\n".join(lines + ["", summary])
    if len(full) > max_chars:
        full = full[: max_chars - 1] + "…"
    return full


def _preview_value(value: Any, *, max_chars: int = 240) -> str | None:
    if value is None:
        return None
    if isinstance(value, str):
        text = value
    elif isinstance(value, dict):
        parts: list[str] = []
        for key, item in list(value.items())[:6]:
            if str(key).startswith("_"):
                continue
            item_text = str(item)
            if len(item_text) > 80:
                item_text = item_text[:79] + "..."
            parts.append(f"{key}={item_text}")
        text = ", ".join(parts)
    else:
        text = str(value)
    text = " ".join(text.split())
    if not text:
        return None
    if len(text) <= max_chars:
        return text
    return text[:max_chars].rstrip() + "..."


def _artifact_paths(value: Any) -> list[str]:
    import re

    if value is None:
        return []
    text = value if isinstance(value, str) else str(value)
    path_re = re.compile(r"(?:[A-Za-z]:)?(?:[/\\][\w .-]+)+\.\w+")
    return sorted(set(path_re.findall(text)))


def _emit_trajectory_tool_events(
    traj: Trajectory,
    *,
    emit_tool_event: Callable[..., None] | None,
) -> None:
    if emit_tool_event is None:
        return
    for step in traj.steps:
        action = step.action
        result = step.result
        output = getattr(result, "output", None)
        emit_tool_event(
            tool_name=str(action.sucker_id),
            status="completed" if step.success else "failed",
            input_preview=_preview_value(getattr(action, "args", None)),
            output_preview=_preview_value(output),
            artifact_paths=_artifact_paths(output),
            message=f"{action.sucker_id} {'completed' if step.success else 'failed'}",
            payload={
                "success": step.success,
                "tool_call_id": getattr(action, "call_id", None),
            },
        )


def _explicit_role_backend(agent: Any) -> str:
    capabilities = getattr(agent, "capabilities", None)
    if not isinstance(capabilities, dict):
        return ""
    return str(capabilities.get("execution_backend") or "").strip().casefold()


def _router_has_configured_model(router: Any, model_id: str | None = None) -> bool:
    cur = router
    for _ in range(8):
        if type(cur).__name__ == "UnconfiguredModelRouter":
            return False
        can_answer = getattr(type(cur), "can_answer", None)
        if callable(can_answer):
            return bool(can_answer(cur, model_id or None))
        current = getattr(type(cur), "current", None)
        if not callable(current):
            return True
        cur = current(cur)
    return True


def _has_live_native_router(stack: Any) -> bool:
    planner = getattr(stack, "planner", None)
    router = getattr(planner, "router", None) if planner is not None else None
    if router is None or not callable(getattr(router, "call", None)):
        return False
    selected_model = (
        str(getattr(planner, "planner_model", "") or "").strip()
        or str(getattr(router, "default_model", "") or "").strip()
    )
    if not selected_model:
        return False
    return _router_has_configured_model(router, selected_model)


def _codex_member_fallback_available(agent: Any, context: dict[str, Any]) -> bool:
    if agent is None:
        return False
    capabilities = getattr(agent, "capabilities", None)
    if isinstance(capabilities, dict) and capabilities.get("codex_app_server") is False:
        return False
    from runtime.execution.codex_backend.role_runner import (
        _auth_home_finder,
        _workspace,
        codex_app_server_command,
        deployment_mode,
        require_codex_backend_enabled,
        signed_in,
        state_root_for_workspace,
    )
    from runtime.execution.codex_backend.security import CodexSecurityError
    from runtime.execution.codex_backend.types import ConfigurationError
    from runtime.platform.runtime_policy.feature_flags import resolution
    from runtime.safety.auth.scope import TenantScope

    value, source = resolution("execution.codex_app_server")
    if source not in (None, "default") and value is not True:
        return False
    try:
        require_codex_backend_enabled()
        codex_app_server_command(agent)
        session = current_session()
        mode = deployment_mode()
        workspace = _workspace(context, session)
        state_root = state_root_for_workspace(workspace)
        session_meta = (
            session.metadata if session is not None and isinstance(session.metadata, dict) else {}
        )
        tenant = str(session_meta.get("tenant_id") or context.get("tenant_id") or "local").strip()
        principal = str(
            (session.actor if session is not None else "")
            or context.get("owner_actor_id")
            or "local"
        ).strip()
        scope = (
            None
            if mode == "local" and tenant == "local" and principal == "local"
            else TenantScope(tenant_id=tenant, actor_id=principal)
        )
        return bool(signed_in(_auth_home_finder(state_root, scope, mode))())
    except (CodexSecurityError, ConfigurationError, OSError, ValueError):
        return False


def _run_external_or_fallback(
    stack: Any,
    agent: Any,
    *,
    backend: str,
    explicit_backend: str,
    description: str,
    context: dict[str, Any],
    cancel_event: Any,
) -> tuple[str | None, str | None]:
    if agent is None:
        raise ValueError("OpenCode member requires a registered role with a tool policy")
    run_role_sync = _external_role_runner(backend)
    from runtime.safety.approval.cancellation import current_cancellation_token

    cancellation = current_cancellation_token()
    try:
        return (
            run_role_sync(
                stack,
                agent,
                description,
                context=context,
                interrupted=lambda: (
                    cancellation.is_cancelled
                    or bool(cancel_event is not None and cancel_event.is_set())
                ),
            ),
            None,
        )
    except Exception as exc:
        if backend == "opencode_server" and not explicit_backend:
            from runtime.execution import opencode_backend

            if isinstance(exc, opencode_backend.OpenCodeError) and (
                str(exc) == opencode_backend.NO_MODEL_MESSAGE
            ):
                if _has_live_native_router(stack):
                    _log.warning("OpenCode member fallback to native router: %s", exc)
                    return None, "native"
                if _codex_member_fallback_available(agent, context):
                    _log.warning("OpenCode member fallback to signed-in Codex: %s", exc)
                    return None, "codex_app_server"
        raise


def _compose_member_event_callback(
    agent: Any, context: dict[str, Any]
) -> Callable[[dict[str, Any]], None] | None:
    callbacks: list[Callable[[dict[str, Any]], None]] = []
    agent_id = (
        str(getattr(agent, "agent_id", None) or getattr(agent, "name", None) or "").strip()
        if agent is not None
        else ""
    )
    if agent_id:
        from runtime.execution.subagents.opencode_progress import progress_emitter

        callbacks.append(progress_emitter(agent_id, context))
    extra = context.get("on_member_event")
    if callable(extra):
        callbacks.append(extra)
    if not callbacks:
        return None
    if len(callbacks) == 1:
        single = callbacks[0]

        def _emit_single(event: dict[str, Any]) -> None:
            try:
                single(event)
            except Exception as exc:  # noqa: BLE001 — telemetry callback must not fail role execution
                _log.debug("member event callback failed: %s", exc)

        return _emit_single

    def _emit_all(event: dict[str, Any]) -> None:
        for cb in callbacks:
            try:
                cb(event)
            except Exception as exc:  # noqa: BLE001 — telemetry callback must not fail role execution
                _log.debug("member event callback failed: %s", exc)

    return _emit_all


def _run_codex_member(
    stack: Any,
    agent: Any,
    *,
    explicit_backend: str,
    description: str,
    context: dict[str, Any],
    cancel_event: Any,
) -> str:
    from runtime.execution.codex_backend.role_runner import (
        agent_uses_codex_execution_backend,
        run_agent_role_sync,
    )
    from runtime.safety.approval.cancellation import current_cancellation_token

    capabilities = getattr(agent, "capabilities", None)
    explicitly_disabled = (
        isinstance(capabilities, dict) and capabilities.get("codex_app_server") is False
    )
    if explicitly_disabled or (
        explicit_backend == "codex_app_server" and not agent_uses_codex_execution_backend(agent)
    ):
        raise RuntimeError("configured Codex member backend is disabled")
    parent_cancellation = current_cancellation_token()
    result = run_agent_role_sync(
        stack,
        agent,
        description,
        context=context,
        event_callback=_compose_member_event_callback(agent, context),
        is_interrupted=lambda: (
            parent_cancellation.is_cancelled
            or bool(cancel_event is not None and cancel_event.is_set())
        ),
    )
    if not result.success:
        detail = result.output or result.status
        raise RuntimeError(f"Codex role execution failed: {detail}")
    if context.get("direct_conversation_reply") and not result.output.strip():
        raise RuntimeError("Codex member returned an empty reply")
    return result.output or f"[{agent.display_name} completed via Codex]"


def make_stack_subagent_runner(
    stack: Any,
    *,
    agent_registry: Any = None,
    default_tokens: int = 50_000,
    default_usd: float = 0.50,
    default_latency_ms: int = 600_000,
    default_arm: str = "code_arm",
    summarizer: Callable[[Trajectory], str] | None = None,
) -> TaskRunner:
    if stack is None:
        raise ValueError("stack must not be None")

    summ = summarizer or _summarize_trajectory

    def runner(
        description: str,
        *,
        subagent_name: str,
        context: Any = None,
        cancel_event: Any = None,
    ) -> str:
        if cancel_event is not None and cancel_event.is_set():
            return ""

        agent = None
        if agent_registry is not None and subagent_name:
            if hasattr(agent_registry, "has") and agent_registry.has(subagent_name):
                agent = agent_registry.get(subagent_name)
            elif subagent_name not in ("general-purpose", "general", ""):
                _log.info(
                    "subagent_name %r not in registry · running in free mode",
                    subagent_name,
                )

        ctx: dict[str, Any] = context if isinstance(context, dict) else {}
        runtime_soul = ""
        model = ctx.get("model_name")
        if agent is not None:
            try:
                from runtime.execution.agents.loader import compose_runtime_soul

                runtime_soul = compose_runtime_soul(agent, metadata=context or {})
            except (ImportError, AttributeError):  # noqa: BLE001
                runtime_soul = agent.soul
            if not model:
                model = getattr(agent, "model", None)

        backend = member_execution_backend(stack, agent)
        explicit_backend = _explicit_role_backend(agent)
        if backend in _EXTERNAL_ROLE_BACKENDS:
            external_reply, fallback_backend = _run_external_or_fallback(
                stack,
                agent,
                backend=backend,
                explicit_backend=explicit_backend,
                description=description,
                context=ctx,
                cancel_event=cancel_event,
            )
            if external_reply is not None:
                return external_reply
            backend = fallback_backend or "native"

        # A group-chat bubble is a plain conversational response, not a task
        # graph. Keep it on a tool-free one-call lane so natural prose is not
        # rejected for failing the planner's JSON contract.
        if bool(ctx.get("direct_conversation_reply")) and backend == "native":
            if cancel_event is not None and cancel_event.is_set():
                return ""
            return _run_direct_conversation_reply(
                getattr(stack, "planner", None),
                description,
                soul=runtime_soul,
                model=str(model).strip() if model else None,
            )

        if agent is not None and backend == "codex_app_server":
            return _run_codex_member(
                stack,
                agent,
                explicit_backend=explicit_backend,
                description=description,
                context=ctx,
                cancel_event=cancel_event,
            )

        from runtime.core.cerebrum.planner import PlannerError

        plan_kwargs: dict[str, Any] = {}
        planner = getattr(stack, "planner", None)
        runtime = getattr(stack, "runtime", None)
        if planner is None or runtime is None:
            raise ValueError("native task requires a planner and graph runtime")
        try:
            _accepted = set(inspect.signature(planner.plan).parameters.keys())
        except (TypeError, ValueError):
            _accepted = {"allowed_skills", "soul", "model"}
        if agent is not None:
            plan_kwargs["allowed_skills"] = agent.allowed_skill_union() or None
            if runtime_soul:
                plan_kwargs["soul"] = runtime_soul
        if model and model not in ("echo-ai", ""):
            plan_kwargs["model"] = model

        actor = ctx.get("actor") or ctx.get("file_write_owner")
        runtime_metadata: dict[str, Any] = (
            cast(dict[str, Any], ctx.get("runtime_session_metadata"))
            if isinstance(ctx.get("runtime_session_metadata"), dict)
            else {}
        )
        shared_request = current_execution_request()
        parent = current_session()
        if shared_request is not None and parent is not None:
            # The bridge has already installed a distinct child request and
            # permission ceiling. Keep its authenticated identity and shared
            # lease tables when the native planner creates its tool Session.
            runtime_metadata = {**runtime_metadata, **parent.metadata}
            actor = shared_request.task.actor_id
        emit_tool_event = (
            ctx.get("emit_tool_event") if callable(ctx.get("emit_tool_event")) else None
        )
        thread_id = ctx.get("thread_id")

        # 3. Intent
        user_context = {
            "subagent_name": subagent_name,
            "parallel": True,
            **({"thread_id": ctx["thread_id"]} if ctx.get("thread_id") else {}),
        }
        for key in (
            "lead_agent_name",
            "research_job_id",
            "research_ephemeral_workers",
            "research_sources",
            "research_materials",
            "research_roles",
            "research_prefetch_logs",
            # Security: carry the spawning parent's prompt-injection taint
            # into the sub-agent so a tainted parent can't launder a risky
            # action through delegation. Honored at the sub-agent's
            # react-loop start (stream_react_loop). MUST stay in this list.
            "_inherited_injection_taint",
        ):
            if key in ctx:
                user_context[key] = ctx[key]

        intent = ParsedIntent(
            raw=description,
            intent_type="task",
            normalized_goal=description,
            user_context=user_context,
        )

        safe_kwargs = {k: v for k, v in plan_kwargs.items() if k in _accepted}
        with session_scope(
            Session(
                actor=actor,
                agent=agent,
                thread_id=thread_id,
                metadata=runtime_metadata,
                **({"turn_id": parent.turn_id} if parent is not None else {}),
            )
        ):
            # A delegated task without an explicitly selected project is
            # confined to its thread artifact directory.  That directory is
            # normally created by the realtime workspace lifecycle, but
            # persistent/background delegation can arrive first.  Materialize
            # only this internal fallback root so an initial read/list probe
            # observes an empty workspace instead of failing the whole task.
            if not runtime_metadata.get("workspace_path"):
                try:
                    from runtime.platform.process.scope import resolve_execution_scope

                    fallback_root = resolve_execution_scope(current_session()).primary_read
                    if fallback_root is not None:
                        fallback_root.mkdir(parents=True, exist_ok=True)
                except OSError as exc:
                    _log.warning("subagent fallback workspace unavailable: %s", exc)
            try:
                graph = planner.plan(intent, **safe_kwargs)
            except PlannerError as e:
                _log.info("planner error for subagent=%s · msg=%s", subagent_name, e)
                raise RuntimeError(f"planner error: {e}") from e

            if cancel_event is not None and cancel_event.is_set():
                return ""

            budget = Budget(
                task_id=graph.task_id,
                limits=BudgetLimits(
                    tokens=default_tokens,
                    usd=default_usd,
                    latency_ms=default_latency_ms,
                ),
            )

            arm_for_log = agent.agent_id if agent is not None else default_arm
            traj: Trajectory = runtime.run(
                graph,
                budget=budget,
                caller=f"parallel/{arm_for_log}",
                arm_id=ArmId(arm_for_log),
                actor=actor,
            )
        _emit_trajectory_tool_events(
            traj,
            emit_tool_event=emit_tool_event,
        )

        return summ(traj)

    # Delegation visibility uses the same concrete AgentRegistry as dispatch.
    # Function attributes keep the bridge API backward compatible while
    # avoiding a second process-global registry.
    runner.agent_registry = agent_registry  # type: ignore[attr-defined]
    runner.execution_stack = stack  # type: ignore[attr-defined]
    runner.execution_backend_for = lambda name: member_execution_backend(  # type: ignore[attr-defined]
        stack,
        agent_registry.get(name)
        if agent_registry is not None and agent_registry.has(name)
        else None,
    )
    return runner
