"""Main-agent runtime tools for defining and managing durable subagents."""

from __future__ import annotations

from typing import Any

from .registry import Skill, SkillRegistry
from .testing import SkillExpect, SkillTestCase


def _normalize_str_tuple(value: Any, *, lowercase: bool = False) -> tuple[str, ...]:
    if value is None:
        return ()
    if isinstance(value, str):
        items = [part.strip() for part in value.split(",") if part.strip()]
    elif isinstance(value, (list, tuple)):
        items = [str(part).strip() for part in value if str(part).strip()]
    else:
        return ()
    if lowercase:
        items = [item.lower() for item in items]
    return tuple(dict.fromkeys(items))


def _define_subagent(
    name: str = "",
    description: str = "",
    system_prompt: str = "",
    *,
    tools: list[str] | str | None = None,
    model: str | None = None,
    capabilities: list[str] | str | None = None,
    scope: str = "memory",
    persist: bool = False,
    display_name: str = "",
) -> dict[str, Any]:
    """Define or update a subagent in the live registry (optionally persisted to disk)."""
    from runtime.execution.subagents import (
        SubagentDefinition,
        SubagentRegistry,
        get_subagent_registry,
        save_subagent_file,
        set_subagent_registry,
        validate_subagent_name,
    )

    try:
        safe_name = validate_subagent_name(name)
    except ValueError as exc:
        return {"success": False, "error": str(exc)}

    prompt_text = str(system_prompt or "").strip()
    if not prompt_text:
        return {"success": False, "error": "system_prompt is required"}

    resolved_scope = str(scope or "memory").strip().lower()
    if resolved_scope not in {"memory", "project", "user"}:
        return {"success": False, "error": f"unsupported scope: {resolved_scope!r}"}
    should_persist = bool(persist) or resolved_scope in {"project", "user"}
    effective_scope = (
        resolved_scope
        if resolved_scope in {"project", "user"}
        else ("project" if should_persist else "dynamic")
    )
    definition = SubagentDefinition(
        name=safe_name,
        description=str(description or "").strip(),
        system_prompt=prompt_text,
        tools=_normalize_str_tuple(tools),
        model=str(model).strip() if model and str(model).strip() else None,
        scope=effective_scope,
        capabilities=_normalize_str_tuple(capabilities, lowercase=True),
        display_name=str(display_name or "").strip(),
    )
    if should_persist:
        definition = save_subagent_file(definition)

    reg = get_subagent_registry()
    if reg is None:
        reg = SubagentRegistry()
        set_subagent_registry(reg)
    reg.register(definition)
    return {
        "success": True,
        "persisted": should_persist,
        "subagent": definition.to_wire(include_prompt=False),
    }


def _manage_subagents(
    action: str = "list",
    *,
    session_id: str = "",
    prompt: str = "",
    query: str = "",
    limit: int = 20,
    timeout_s: int = 300,
    isolate: bool = False,
    root_id: str = "",
) -> dict[str, Any]:
    """List, inspect, continue, delete durable subagent sessions, or query governance."""
    from runtime.execution.subagents import (
        call_subagent,
        get_subagent_registry,
        runtime_slot_summary,
    )
    from runtime.execution.subagents.governance import governance_store
    from runtime.execution.subagents.sessions import get_subagent_session_store

    op = str(action or "list").strip().lower()
    store = get_subagent_session_store()
    reg = get_subagent_registry()

    if op == "list":
        return {
            "success": True,
            "registered_subagents": reg.all_names() if reg is not None else [],
            "sessions": store.list_sessions(query=query, limit=limit) if store is not None else [],
            "slots": runtime_slot_summary(),
        }

    if op == "governance":
        return {
            "success": True,
            "slots": runtime_slot_summary(),
            "roots": (
                [governance_store().snapshot(root_id)]
                if root_id.strip()
                else governance_store().list_roots(limit=limit)
            ),
        }

    sid = str(session_id or "").strip()
    if not sid:
        return {"success": False, "error": f"session_id is required for action={op!r}"}
    if store is None:
        return {"success": False, "error": "subagent session store unavailable"}

    if op == "inspect":
        session = store.get(sid)
        if session is None:
            return {"success": False, "error": f"subagent session not found: {sid}"}
        return {
            "success": True,
            "session": session.to_dict(),
            "compaction": store.compaction_stats(session),
        }

    if op == "delete":
        deleted = store.delete(sid)
        if not deleted:
            return {"success": False, "error": f"subagent session not found: {sid}"}
        return {"success": True, "deleted": sid}

    if op == "message":
        text = str(prompt or "").strip()
        if not text:
            return {"success": False, "error": "prompt is required for action='message'"}
        session = store.get(sid)
        if session is None:
            return {"success": False, "error": f"subagent session not found: {sid}"}
        result = call_subagent(
            agent_id=session.agent_id,
            prompt=text,
            timeout_s=max(1, min(int(timeout_s), 900)),
            continue_session_id=sid,
            isolate=bool(isolate),
        )
        return {"success": bool(result.get("success", True)), "result": result}

    return {"success": False, "error": f"unknown manage_subagents action: {op!r}"}


def register_subagent_management_skills(registry: SkillRegistry) -> int:
    """Register ``define_subagent`` and ``manage_subagents`` runtime tools."""
    registry.register(
        Skill(
            name="define_subagent",
            summary="Define or persist a custom subagent role at runtime.",
            description=(
                "Create or update a specialist subagent (memory-only by default, or persisted "
                "to .claude/agents/<name>.md when scope='project'/'user' or persist=true). "
                "Once registered, invoke it via call_agent(agent_id=name, prompt=...)."
            ),
            affinity=["delegation", "subagent", "write"],
            cost_profile="low",
            trusted_source="skill://public/define_subagent",
            handler=_define_subagent,
            tests=[
                SkillTestCase(
                    name="missing_prompt_rejected",
                    tier="golden",
                    args={"name": "helper_bot", "system_prompt": ""},
                    expect=SkillExpect(schema_keys=["success", "error"]),
                    custom_predicate=lambda r: isinstance(r, dict) and r.get("success") is False,
                )
            ],
        ),
        replace=True,
    )
    registry.register(
        Skill(
            name="manage_subagents",
            summary="List, inspect, continue, delete subagent sessions and check governance.",
            description=(
                "Manage durable subagent sessions and governance quotas. Supports actions: "
                "'list', 'inspect' (with session_id), 'message' (continue session_id with prompt), "
                "'delete' (with session_id), and 'governance'."
            ),
            affinity=["delegation", "subagent", "read"],
            cost_profile="low",
            trusted_source="skill://public/manage_subagents",
            handler=_manage_subagents,
            tests=[
                SkillTestCase(
                    name="list_works_without_sessions",
                    tier="golden",
                    args={"action": "list"},
                    expect=SkillExpect(schema_keys=["success", "sessions", "slots"]),
                    custom_predicate=lambda r: isinstance(r, dict) and r.get("success") is True,
                )
            ],
        ),
        replace=True,
    )
    return 2


__all__ = ["register_subagent_management_skills"]
