"""Bind temporary roles to the configured host member engine."""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any


def _run_native_ephemeral_call(stack: Any, call: Any) -> str:
    from runtime.execution.suckers.ephemeral_runner import make_llm_ephemeral_runner

    planner = getattr(stack, "planner", None)
    router = getattr(planner, "router", None)
    if router is None:
        raise RuntimeError("native temporary roles require a model router")

    runner = make_llm_ephemeral_runner(
        router,
        registry=stack.executor.registry,
        default_model=getattr(planner, "planner_model", None),
    )
    return runner(call)


def make_host_ephemeral_runner(stack: Any):
    def run(call):
        from runtime.execution.parallel_agents.stack_runner import (
            _codex_member_fallback_available,
            _external_role_runner,
            _has_live_native_router,
            _run_codex_member,
            member_execution_backend,
        )
        from runtime.execution.subagents.opencode_progress import progress_emitter
        from runtime.safety.approval.cancellation import current_cancellation_token

        context = dict(call.context or {})
        agent = SimpleNamespace(
            agent_id=call.role.id,
            display_name=call.role.display_name,
            soul=call.composed_system_prompt,
            model=None,
            arms=(),
            extra_skills=(),
            capabilities={},
        )
        backend = member_execution_backend(stack, agent)
        if backend == "native":
            return _run_native_ephemeral_call(stack, call)
        if backend == "codex_app_server":
            return _run_codex_member(
                stack,
                agent,
                explicit_backend="",
                description=call.user_prompt,
                context=context,
                cancel_event=None,
            )

        cancellation = current_cancellation_token()
        emit = progress_emitter(call.role.id, context)
        allowlist = context.get("tool_allowlist")
        tool_ceiling = frozenset(allowlist) if isinstance(allowlist, list) and allowlist else None
        run_role_sync = _external_role_runner(backend)

        try:
            return run_role_sync(
                stack,
                agent,
                call.user_prompt,
                context=context,
                interrupted=lambda: cancellation.is_cancelled,
                tool_ceiling=tool_ceiling,
                on_event=emit,
            )
        except Exception as exc:
            if backend == "opencode_server":
                from runtime.execution import opencode_backend

                if isinstance(exc, opencode_backend.OpenCodeError) and (
                    str(exc) == opencode_backend.NO_MODEL_MESSAGE
                ):
                    if _has_live_native_router(stack):
                        return _run_native_ephemeral_call(stack, call)
                    if _codex_member_fallback_available(agent, context):
                        return _run_codex_member(
                            stack,
                            agent,
                            explicit_backend="",
                            description=call.user_prompt,
                            context=context,
                            cancel_event=None,
                        )
            raise

    return run
