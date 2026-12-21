"""``_call_agent`` · single isolated subagent delegation.

Extracted from delegation_skills.py. This module holds the ``_call_agent``
handler. The three names tests monkeypatch at the ``delegation_skills`` module
level (``_allowed_agent_ids`` / ``_check_absolute_cap`` / ``_record_delegation``)
are resolved lazily via ``delegation_skills`` so a monkeypatch is still observed
at call time — the same pattern used by ``_write_skills_background``.
"""

from __future__ import annotations

import json
from collections.abc import Callable
from typing import Any, TypedDict

from ._delegation_skills_common import (
    _DEFAULT_SUBAGENT_TIMEOUT_S,
    _delegation_budget_exhausted_message,
    _display_name_for_agent_id,
    _resolve_custom_agent_id,
    _resolve_session_and_turn,
    _should_auto_retry,
    _skill_context_from_spec,
    _wrap_prompt_with_role_label,
)
from .delegation_budget import (
    compute_fingerprint as _compute_fingerprint,
)
from .delegation_budget import (
    current_orchestration_budget as _current_orchestration_budget,
)

_GROUP_TASK_ALLOWED_FIELDS: frozenset[str] = frozenset(
    {
        "agent_id",
        "agent_name",
        "agent",
        "role",
        "name",
        "prompt",
        "task",
        "message",
        "task_id",
        "bb_key",
        "objective",
        "inputs",
        "deliverable",
        "dependencies",
        "acceptance_criteria",
    }
)


def _format_group_task_brief(spec: dict[str, Any], base_brief: str) -> str:
    """Append optional contract metadata only when explicitly supplied by the TL."""
    sections: list[str] = []
    deliverable = str(spec.get("deliverable") or "").strip()
    if deliverable:
        sections.append(f"交付物要求：{deliverable}")
    inputs = spec.get("inputs")
    if isinstance(inputs, list) and inputs:
        rendered = ", ".join(str(x).strip() for x in inputs if str(x).strip())
        if rendered:
            sections.append(f"输入依赖：{rendered}")
    elif isinstance(inputs, str) and inputs.strip():
        sections.append(f"输入依赖：{inputs.strip()}")
    criteria = spec.get("acceptance_criteria")
    if isinstance(criteria, list) and criteria:
        rendered_crit = "；".join(str(x).strip() for x in criteria if str(x).strip())
        if rendered_crit:
            sections.append(f"验收标准：{rendered_crit}")
    elif isinstance(criteria, str) and criteria.strip():
        sections.append(f"验收标准：{criteria.strip()}")
    if not sections:
        return base_brief
    return base_brief.rstrip() + "\n\n" + "\n".join(sections)


def _dispatch_group_delegation(
    coordination: Any,
    specs: list[Any],
    *,
    completion_policy: str,
    quorum: int | str | None,
    context: dict[str, Any] | None,
) -> dict[str, Any]:
    """Validate and enqueue durable group tasks from TL ``call_agent_parallel`` calls."""
    from runtime.memory.cowork.coordination import MAX_TASKS_PER_ROOT

    if completion_policy != "all" or quorum is not None or context:
        raise ValueError(
            "Durable group delegation supports completion_policy=all without context overrides"
        )
    if len(specs) > MAX_TASKS_PER_ROOT:
        raise ValueError(f"Group delegation accepts at most {MAX_TASKS_PER_ROOT} tasks per batch")
    normalized: list[tuple[str, str, str, list[str]]] = []
    source = coordination.current()
    for spec in specs:
        if not isinstance(spec, dict):
            raise ValueError("each group delegation must be an object")
        unsupported = set(spec) - _GROUP_TASK_ALLOWED_FIELDS
        if unsupported:
            raise ValueError(
                f"Unsupported group task fields: {sorted(unsupported)}; put delivery requirements in prompt"
            )
        member = str(
            spec.get("agent_id")
            or spec.get("agent_name")
            or spec.get("agent")
            or spec.get("role")
            or spec.get("name")
            or ""
        )
        base_brief = str(
            spec.get("prompt")
            or spec.get("task")
            or spec.get("message")
            or spec.get("objective")
            or ""
        )
        coordination.check_member(source["thread_id"], member)
        if not base_brief.strip():
            raise ValueError("member task prompt is required")
        raw_deps = spec.get("dependencies")
        if raw_deps is None:
            deps: list[str] = []
        elif isinstance(raw_deps, list) and all(isinstance(d, str) for d in raw_deps):
            deps = [d.strip() for d in raw_deps if d.strip()]
        else:
            raise ValueError("dependencies must be a list of task IDs")
        local_id = str(spec.get("task_id") or spec.get("bb_key") or "").strip()
        normalized.append((member, _format_group_task_brief(spec, base_brief), local_id, deps))

    batch_task_ids: dict[str, str] = {}
    results: list[dict[str, Any]] = []
    for member, brief, local_id, deps in normalized:
        resolved_deps = [batch_task_ids.get(dep, dep) for dep in deps]
        res = coordination.delegate_agent(
            member,
            brief,
            dependencies=resolved_deps or None,
        )
        if local_id and res.get("task_id"):
            batch_task_ids[local_id] = str(res["task_id"])
        results.append(res)
    return {
        "accepted": True,
        "completed": all(r["completed"] for r in results),
        "results": results,
        "guidance": "Tasks are durable; query collaboration list/inbox for results.",
    }


def _propagate_hierarchical_delegation(
    call_context: dict[str, Any],
    spec: dict[str, Any],
    context: dict[str, Any] | None,
    parent_meta: Any,
    lane_count: int,
    logger: Any,
) -> None:
    """Propagate recursion depth and split subdelegation budget across child lanes."""
    meta = parent_meta if isinstance(parent_meta, dict) else {}
    ctx = context if isinstance(context, dict) else {}

    def inherited_int(key: str, *, legacy_key: str | None = None) -> int:
        # Explicit zero overrides a parent's budget or recursion depth.
        value = ctx.get(key)
        if value is not None:
            return int(value)
        return int(meta.get(key) or (meta.get(legacy_key) if legacy_key else 0) or 0)

    parent_depth = inherited_int("delegation_depth", legacy_key="_subagent_depth")
    parent_budget = inherited_int("subdelegation_budget")
    if parent_depth == 0 and parent_budget == 0:
        orch_budget_val = inherited_int("orchestration_token_budget")
        if orch_budget_val > 0:
            parent_budget = orch_budget_val // 4

    call_context["delegation_depth"] = parent_depth + 1
    # The lane starts with a copy of its parent's context. Only the child's
    # own role and remaining depth can grant fresh delegation guidance.
    call_context.pop("delegation_guidance", None)
    if parent_budget <= 0:
        return

    per_node_budget = parent_budget // lane_count if lane_count else 0
    call_context["orchestration_token_budget"] = per_node_budget
    call_context["subdelegation_budget"] = per_node_budget // 2
    from runtime.execution.suckers._ephemeral_contracts import MAX_DELEGATION_DEPTH

    can_spawn_further = (parent_depth + 1) < MAX_DELEGATION_DEPTH
    call_context["allow_subdelegation"] = (
        bool(spec.get("allow_subdelegation", False)) and can_spawn_further
    )
    if call_context["allow_subdelegation"]:
        try:
            from runtime.execution.suckers.role_delegation_guidance import (
                get_delegation_guidance,
            )

            guidance = get_delegation_guidance(spec["agent_id"])
            if guidance:
                call_context["delegation_guidance"] = guidance
        except (ImportError, KeyError, AttributeError) as exc:
            logger.debug("optional delegation guidance unavailable", exc_info=exc)


def _invoke_with_transient_retry(
    invoke: Callable[[], dict[str, Any]], *, orch_budget: Any, allow_retry: bool
) -> dict[str, Any]:
    result = invoke()
    # Retry once on transient failure. Critical: retry does NOT bump
    # the budget counter — that happens in ``_record_delegation`` based
    # on the FINAL result (success vs. repeat-failure vs. first-failure).
    if allow_retry and result.get("retry_allowed") is not False and _should_auto_retry(result):
        if orch_budget is not None and not orch_budget.try_charge():
            result["retry_skipped"] = True
            existing_err = result.get("error") or ""
            result["error"] = (
                f"{existing_err} (retry skipped: "
                f"{_delegation_budget_exhausted_message(orch_budget.used, budget=orch_budget, action='Retry skipped.')})"
            )
        else:
            retry_result = invoke()
            if retry_result.get("success"):
                retry_result.setdefault("retried", True)
                result = retry_result
            else:
                # Both attempts failed — surface that fact in the error
                result["retried"] = True
                existing_err = result.get("error") or ""
                result["error"] = (
                    f"{existing_err} (retry also failed: {retry_result.get('error') or 'unknown'})"
                )
    return result


class _DelegationOptions(TypedDict, total=False):
    isolate: bool
    input_files: list[str] | None
    output_files: list[str] | None


def _output_schema(value: object) -> dict[str, Any] | None:
    """Some callers stringify the schema. Ignore malformed or non-object JSON."""
    if isinstance(value, str) and value.strip():
        try:
            value = json.loads(value)
        except ValueError:
            return None
    return value if isinstance(value, dict) else None


def _prepare_solo_agent_call(
    *,
    target_raw: str,
    prompt_text: str,
    context: dict[str, Any] | None,
    skills: Any,
    tools: Any,
    skill_pack: Any,
    skill_packs: Any,
    plugin: Any,
    plugins: Any,
    tool_allowlist: Any,
    output_schema: Any,
    input_files: list[str] | None,
    output_files: list[str] | None,
    isolate: bool,
    continue_session_id: str | None,
    session: Any,
    allowed_agent_ids_fn: Any,
    check_absolute_cap_fn: Any,
    is_registered_persona_fn: Any,
) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    """Validate target/coordination/budget for ``_call_agent``.

    Returns ``(prepared, None)`` to proceed with solo delegation, or
    ``(None, result)`` when coordination handles it or an early error applies.
    """
    if not target_raw:
        return None, {
            "agent_id": "",
            "output": "",
            "success": False,
            "error": "agent_id is required",
        }

    from runtime.execution.tool_engine.coordination_guard import current_group_coordination

    coordination = current_group_coordination()
    if coordination is not None:
        if any(
            (
                context,
                skills,
                tools,
                skill_pack,
                skill_packs,
                plugin,
                plugins,
                tool_allowlist,
                output_schema,
                input_files,
                output_files,
                isolate,
                continue_session_id,
            )
        ):
            raise ValueError(
                "Group delegation accepts agent_id and prompt only; put delivery requirements in prompt. Task permissions come from the host."
            )
        return None, coordination.delegate_agent(str(target_raw), prompt_text)

    if is_registered_persona_fn(str(target_raw)):
        return None, {
            "agent_id": target_raw,
            "output": "",
            "success": False,
            "error": (
                f"Registered persona {target_raw!r} is a team member, not a solo subagent. "
                "Solo subagents spawn virtual temporary roles (e.g. explorer, researcher, "
                "reviewer, debugger, implementer, architect, synthesizer, or a custom task "
                "role like 'deps-auditor'). Use group collaboration to work with team members."
            ),
        }

    allowed = allowed_agent_ids_fn()
    target, role_label = _resolve_custom_agent_id(str(target_raw), allowed)
    if target not in allowed:
        return None, {
            "agent_id": target_raw,
            "output": "",
            "success": False,
            "error": (
                f"Virtual subagent template for {target_raw!r} is unavailable. "
                f"Choose a virtual role ID: {sorted(allowed)}."
            ),
        }

    sess, turn_id = _resolve_session_and_turn()
    if session is None:
        session = sess
    orch_budget = _current_orchestration_budget()
    cur_count, within = check_absolute_cap_fn(turn_id, budget=orch_budget)
    if not within:
        return None, {
            "agent_id": target_raw,
            "output": "",
            "success": False,
            "error": _delegation_budget_exhausted_message(
                cur_count,
                budget=orch_budget,
            ),
            "error_type": "budget_exhausted",
        }

    return {
        "target": target,
        "role_label": role_label,
        "session": session,
        "turn_id": turn_id,
        "orch_budget": orch_budget,
    }, None


def _call_agent(
    agent_id: str = "",
    prompt: str = "",
    *,
    role: str = "",
    task: str = "",
    name: str = "",
    message: str = "",
    query: str = "",
    context: dict[str, Any] | None = None,
    skills: Any = None,
    tools: Any = None,
    skill_pack: Any = None,
    skill_packs: Any = None,
    plugin: Any = None,
    plugins: Any = None,
    tool_allowlist: Any = None,
    timeout_s: int = _DEFAULT_SUBAGENT_TIMEOUT_S,
    session: Any = None,
    output_schema: Any = None,
    input_files: list[str] | None = None,
    output_files: list[str] | None = None,
    isolate: bool = False,
    continue_session_id: str | None = None,
    **_kw: Any,
) -> dict[str, Any]:
    """Spawn an isolated subagent turn — escalation when you need
    specialized expertise or parallel work.

    Pass ``output_schema`` (a JSON Schema object) to get a structured,
    validated result: the subagent is asked for JSON matching the schema and
    re-asked once on a mismatch; on success the parsed object is returned under
    ``parsed`` with ``schema_ok=True`` (the raw ``output`` is always kept too).

    Returns ``{agent_id, output, success, error}``. On budget exhaustion
    returns ``success=False`` with a message that instructs the model to
    do the work itself.

    Custom agent_ids (not in the builtin allowlist) are accepted and
    resolved to a generic builtin (researcher / explorer / general)
    based on name shape. The original custom name is preserved as a
    role label injected into the subagent prompt — see
    ``_resolve_custom_agent_id``.

    Budget rules (2026-06 smart-budget):
      - Absolute cap: 5 calls per turn (hard limit)
      - Success counts against budget
      - First-time failure is FREE (you can fix the spec and retry)
      - Repeat failure (same agent + same prompt) counts (prevents loops)
      - Transient failures (timeout / connection) auto-retry once

    TL;DR: if a delegation fails because your prompt was unclear or the
    agent_id was wrong, you get a free second chance to fix it. But if
    you keep delegating the same broken spec, that counts against budget.
    """
    from runtime.execution.subagents import call_subagent
    from runtime.execution.suckers._delegation_skills_common import _is_registered_persona_id
    from runtime.execution.suckers.delegation_skills import (
        _allowed_agent_ids,
        _check_absolute_cap,
        _record_delegation,
    )

    target_raw = agent_id or role or name
    prompt_text = prompt or task or message or query
    prepared, early = _prepare_solo_agent_call(
        target_raw=str(target_raw),
        prompt_text=prompt_text,
        context=context,
        skills=skills,
        tools=tools,
        skill_pack=skill_pack,
        skill_packs=skill_packs,
        plugin=plugin,
        plugins=plugins,
        tool_allowlist=tool_allowlist,
        output_schema=output_schema,
        input_files=input_files,
        output_files=output_files,
        isolate=isolate,
        continue_session_id=continue_session_id,
        session=session,
        allowed_agent_ids_fn=_allowed_agent_ids,
        check_absolute_cap_fn=_check_absolute_cap,
        is_registered_persona_fn=_is_registered_persona_id,
    )
    if early is not None or prepared is None:
        return early or {}

    target = prepared["target"]
    role_label = prepared["role_label"]
    session = prepared["session"]
    turn_id = prepared["turn_id"]
    orch_budget = prepared["orch_budget"]

    final_prompt = _wrap_prompt_with_role_label(prompt_text, role_label)
    fingerprint = _compute_fingerprint(target, final_prompt)
    schema_arg = _output_schema(output_schema)

    subagent_context = _skill_context_from_spec(
        {
            **_kw,
            "skills": skills,
            "tools": tools,
            "skill_pack": skill_pack,
            "skill_packs": skill_packs,
            "plugin": plugin,
            "plugins": plugins,
            "tool_allowlist": tool_allowlist,
        },
        context,
    )
    subagent_context = {
        **(subagent_context or {}),
        "_virtual_subagent": True,
        "requested_agent_id": str(target_raw),
    }
    if orch_budget is not None and not orch_budget.try_charge():
        return {
            "agent_id": target_raw,
            "output": "",
            "success": False,
            "error": _delegation_budget_exhausted_message(
                orch_budget.used,
                budget=orch_budget,
            ),
            "error_type": "budget_exhausted",
        }

    options: _DelegationOptions = {}
    if isolate:
        options["isolate"] = True
    if input_files is not None or output_files is not None:
        options["input_files"] = input_files
        options["output_files"] = output_files

    def invoke() -> dict[str, Any]:
        return call_subagent(
            agent_id=target,
            prompt=final_prompt,
            context=subagent_context,
            timeout_s=timeout_s,
            session=session,
            output_schema=schema_arg,
            continue_session_id=continue_session_id,
            **options,
        )

    result = _invoke_with_transient_retry(
        invoke,
        orch_budget=orch_budget,
        allow_retry=not isolate and input_files is None and output_files is None,
    )

    if orch_budget is None:
        _record_delegation(
            turn_id,
            fingerprint,
            succeeded=bool(result.get("success")),
        )

    if role_label:
        result["agent_id"] = target_raw
        result["resolved_to"] = target
        result["custom_role"] = role_label
    result["display_name"] = _display_name_for_agent_id(target)
    return result
