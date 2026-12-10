"""Main-agent runtime tools for managing permanent organization agents and routing rules."""

from __future__ import annotations

import json
import shutil
from pathlib import Path
from typing import Any

from runtime.execution.agents.org_management import (
    CORE_PROTECTED_AGENT_IDS,
    delete_routing_rule,
    get_org_agent_registry,
    get_org_agent_runtime,
    get_org_agents_dir,
    load_delegation_config,
    upsert_routing_rule,
    validate_org_agent_id,
)

from .registry import Skill, SkillRegistry
from .testing import SkillExpect, SkillTestCase


def _normalize_str_list(value: Any, *, lowercase: bool = False) -> list[str]:
    if value is None:
        return []
    if isinstance(value, str):
        raw = [part.strip() for part in value.replace("，", ",").split(",")]
    elif isinstance(value, (list, tuple)):
        raw = [str(part).strip() for part in value]
    else:
        return []
    seen: set[str] = set()
    items: list[str] = []
    for item in raw:
        if not item:
            continue
        cleaned = item.lower() if lowercase else item
        if cleaned in seen:
            continue
        seen.add(cleaned)
        items.append(cleaned)
    return items


def _read_profile_json(profile_path: Path) -> dict[str, Any]:
    from runtime.platform.process.utils import parse_jsonc

    parsed = parse_jsonc(profile_path.read_text(encoding="utf-8"))
    return parsed if isinstance(parsed, dict) else {}


def _read_tool_registry(path: Path) -> dict[str, Any]:
    if not path.is_file():
        return {"arms": ["web_read", "fs_writer"], "extra_affinity": [], "private_skills": []}
    from runtime.platform.process.utils import parse_jsonc

    parsed = parse_jsonc(path.read_text(encoding="utf-8"))
    if not isinstance(parsed, dict):
        return {"arms": ["web_read", "fs_writer"], "extra_affinity": [], "private_skills": []}
    return dict(parsed)


def _write_json(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )


def _try_reload_agent(agent_id: str, agents_dir: Path) -> bool:
    reg = get_org_agent_registry()
    rt = get_org_agent_runtime()
    if reg is None or rt is None:
        return False
    agent_dir = agents_dir / agent_id
    shared_dir = agents_dir / "_shared"
    if not (agent_dir / "profile.jsonc").is_file():
        return False
    from runtime.execution.agents.loader import load_agent

    loaded = load_agent(agent_dir, rt, shared_dir)
    reg.replace(loaded)
    return True


def _list_org_agents(include_disabled: bool = False) -> dict[str, Any]:
    reg = get_org_agent_registry()
    agents_dir = get_org_agents_dir()
    out: list[dict[str, Any]] = []
    seen: set[str] = set()

    if reg is not None:
        for agent in sorted(reg.all_agents(), key=lambda a: str(getattr(a, "agent_id", ""))):
            aid = str(getattr(agent, "agent_id", "") or "").strip()
            if (
                not aid
                or aid.startswith("nonexistent_")
                or aid in {"regression_agent", "read_only_agent"}
            ):
                continue
            seen.add(aid)
            out.append(
                {
                    "agent_id": aid,
                    "display_name": str(getattr(agent, "display_name", "") or aid),
                    "description": str(getattr(agent, "description", "") or ""),
                    "model": str(getattr(agent, "model", None) or "auto"),
                    "protected": aid in CORE_PROTECTED_AGENT_IDS,
                    "disabled": False,
                    "skills": list(getattr(agent, "extra_skills", None) or []),
                }
            )

    if agents_dir.is_dir():
        for entry in sorted(agents_dir.iterdir()):
            if not entry.is_dir() or entry.name.startswith((".", "_")):
                continue
            profile_path = entry / "profile.jsonc"
            if not profile_path.is_file():
                continue
            try:
                profile = _read_profile_json(profile_path)
            except Exception:
                continue
            aid = str(profile.get("id") or entry.name).strip()
            if (
                not aid
                or aid.startswith("nonexistent_")
                or aid in {"regression_agent", "read_only_agent"}
            ):
                continue
            is_disabled = bool(profile.get("disabled", False))
            if aid in seen:
                continue
            if is_disabled and not include_disabled:
                continue
            model_cfg = profile.get("model")
            model_name = (
                str(model_cfg.get("name") or "auto")
                if isinstance(model_cfg, dict)
                else str(model_cfg or "auto")
            )
            out.append(
                {
                    "agent_id": aid,
                    "display_name": str(profile.get("name") or aid),
                    "description": str(profile.get("description") or ""),
                    "model": model_name,
                    "protected": aid in CORE_PROTECTED_AGENT_IDS,
                    "disabled": is_disabled,
                    "skills": [],
                }
            )

    return {"success": True, "count": len(out), "agents": out}


def _update_org_agent(
    agent_id: str = "",
    display_name: str = "",
    description: str = "",
    model: str = "",
    soul_append: str = "",
    add_skills: list[str] | str | None = None,
    remove_skills: list[str] | str | None = None,
    max_usd: float | None = None,
    max_tokens: int | None = None,
) -> dict[str, Any]:
    try:
        clean_id = validate_org_agent_id(agent_id)
    except ValueError as exc:
        return {"success": False, "error": str(exc)}

    agents_dir = get_org_agents_dir()
    agent_dir = agents_dir / clean_id
    profile_path = agent_dir / "profile.jsonc"
    if not profile_path.is_file():
        return {"success": False, "error": f"agent profile not found for {clean_id!r}"}

    profile = _read_profile_json(profile_path)
    updated_fields: list[str] = []

    if display_name and display_name.strip():
        profile["name"] = display_name.strip()
        updated_fields.append("display_name")
    if description and description.strip():
        profile["description"] = description.strip()
        updated_fields.append("description")
    if model and model.strip():
        clean_model = model.strip()
        if "/" in clean_model and isinstance(profile.get("model"), dict):
            provider, name = clean_model.split("/", 1)
            profile["model"] = {"provider": provider.strip(), "name": name.strip()}
        elif isinstance(profile.get("model"), dict):
            profile["model"] = {**profile["model"], "name": clean_model}
        else:
            profile["model"] = {"provider": "auto", "name": clean_model}
        updated_fields.append("model")

    if max_usd is not None or max_tokens is not None:
        budget = dict(profile.get("budget") or {})
        if max_usd is not None:
            budget["max_usd"] = round(max(0.05, float(max_usd)), 2)
            updated_fields.append("budget.max_usd")
        if max_tokens is not None:
            budget["max_tokens"] = max(1000, int(max_tokens))
            updated_fields.append("budget.max_tokens")
        profile["budget"] = budget

    if updated_fields:
        _write_json(profile_path, profile)

    to_add = _normalize_str_list(add_skills)
    to_remove = set(_normalize_str_list(remove_skills))
    if to_add or to_remove:
        tr_path = agent_dir / "agent-core" / "tool-registry.jsonc"
        tr = _read_tool_registry(tr_path)
        existing_skills = list(tr.get("private_skills") or [])
        next_skills = [s for s in existing_skills if s not in to_remove]
        for s in to_add:
            if s not in next_skills:
                next_skills.append(s)
        tr["private_skills"] = next_skills
        _write_json(tr_path, tr)
        updated_fields.append("private_skills")

    if soul_append and soul_append.strip():
        soul_path = agent_dir / "agent-core" / "SOUL.md"
        soul_path.parent.mkdir(parents=True, exist_ok=True)
        existing = soul_path.read_text(encoding="utf-8") if soul_path.is_file() else ""
        sep = "\n\n" if existing and not existing.endswith("\n\n") else ""
        soul_path.write_text(f"{existing}{sep}{soul_append.strip()}\n", encoding="utf-8")
        updated_fields.append("soul")

    if not updated_fields:
        return {"success": False, "error": "no updates supplied"}

    reloaded = False
    if not profile.get("disabled"):
        reloaded = _try_reload_agent(clean_id, agents_dir)

    return {
        "success": True,
        "agent_id": clean_id,
        "updated_fields": updated_fields,
        "reloaded": reloaded,
    }


def _create_or_clone_org_agent(
    agent_id: str = "",
    display_name: str = "",
    description: str = "",
    soul: str = "",
    clone_from: str = "",
    model: str = "auto",
    arms: list[str] | str | None = None,
    private_skills: list[str] | str | None = None,
) -> dict[str, Any]:
    try:
        clean_id = validate_org_agent_id(agent_id)
    except ValueError as exc:
        return {"success": False, "error": str(exc)}

    if clean_id in CORE_PROTECTED_AGENT_IDS:
        return {"success": False, "error": f"agent_id {clean_id!r} is reserved"}

    agents_dir = get_org_agents_dir()
    target_dir = agents_dir / clean_id
    if target_dir.exists():
        return {"success": False, "error": f"agent {clean_id!r} already exists"}

    clone_id = str(clone_from or "").strip()
    if clone_id:
        try:
            clone_id = validate_org_agent_id(clone_id)
        except ValueError as exc:
            return {"success": False, "error": f"invalid clone_from: {exc}"}
        src_dir = agents_dir / clone_id
        if not (src_dir / "profile.jsonc").is_file():
            return {"success": False, "error": f"clone source {clone_id!r} not found"}
        shutil.copytree(src_dir, target_dir)
        profile = _read_profile_json(target_dir / "profile.jsonc")
        tr = _read_tool_registry(target_dir / "agent-core" / "tool-registry.jsonc")
    else:
        (target_dir / "agent-core").mkdir(parents=True, exist_ok=True)
        profile = {
            "id": clean_id,
            "templateId": clean_id,
            "templateVersion": "1.0.0",
            "name": display_name.strip() or clean_id,
            "icon": "🤖",
            "description": description.strip() or f"自定义组织角色 {clean_id}",
            "category": "specialist",
            "tags": ["custom"],
            "model": {"provider": "auto", "name": (model or "auto").strip()},
            "runtime": "local",
            "creator": "echo",
            "capabilities": {"team_mode": True},
            "budget": {"max_tokens": 100000, "max_usd": 1.0, "max_iterations": 30},
        }
        tr = {
            "arms": _normalize_str_list(arms) or ["web_read", "fs_writer"],
            "extra_affinity": [clean_id],
            "private_skills": _normalize_str_list(private_skills),
        }

    profile["id"] = clean_id
    profile["templateId"] = clean_id
    profile.pop("disabled", None)
    if display_name and display_name.strip():
        profile["name"] = display_name.strip()
    elif not profile.get("name"):
        profile["name"] = clean_id
    if description and description.strip():
        profile["description"] = description.strip()
    if model and model.strip() and model.strip() != "auto":
        profile["model"] = {"provider": "auto", "name": model.strip()}
    _write_json(target_dir / "profile.jsonc", profile)

    if arms is not None:
        normalized_arms = _normalize_str_list(arms)
        if normalized_arms:
            tr["arms"] = normalized_arms
    if private_skills is not None:
        tr["private_skills"] = _normalize_str_list(private_skills)
    _write_json(target_dir / "agent-core" / "tool-registry.jsonc", tr)

    soul_path = target_dir / "agent-core" / "SOUL.md"
    if soul and soul.strip():
        soul_path.write_text(soul.strip() + "\n", encoding="utf-8")
    elif not soul_path.is_file():
        soul_path.write_text(
            f"# {profile['name']}\n\n{profile['description']}\n",
            encoding="utf-8",
        )

    identity_path = target_dir / "agent-core" / "IDENTITY.md"
    if not identity_path.is_file():
        identity_path.write_text(
            f"# Identity\n\n- **Name**: {profile['name']} (`{clean_id}`)\n",
            encoding="utf-8",
        )

    reloaded = _try_reload_agent(clean_id, agents_dir)
    return {
        "success": True,
        "agent_id": clean_id,
        "display_name": profile["name"],
        "cloned_from": clone_id or None,
        "reloaded": reloaded,
    }


def _toggle_org_agent(agent_id: str = "", enabled: bool = True) -> dict[str, Any]:
    try:
        clean_id = validate_org_agent_id(agent_id)
    except ValueError as exc:
        return {"success": False, "error": str(exc)}

    if not enabled and clean_id in CORE_PROTECTED_AGENT_IDS:
        return {
            "success": False,
            "error": "Core built-in agent cannot be disabled",
        }

    agents_dir = get_org_agents_dir()
    profile_path = agents_dir / clean_id / "profile.jsonc"
    if not profile_path.is_file():
        return {"success": False, "error": f"agent profile not found for {clean_id!r}"}

    profile = _read_profile_json(profile_path)
    if enabled:
        profile.pop("disabled", None)
    else:
        profile["disabled"] = True
    _write_json(profile_path, profile)

    reg = get_org_agent_registry()
    synced = False
    if reg is not None:
        if enabled:
            synced = _try_reload_agent(clean_id, agents_dir)
        else:
            reg.remove(clean_id)
            synced = True

    return {
        "success": True,
        "agent_id": clean_id,
        "enabled": bool(enabled),
        "synced": synced,
    }


def _list_delegation_routing_rules() -> dict[str, Any]:
    cfg = load_delegation_config()
    return {
        "success": True,
        "rules": cfg.get("rules", []),
        "guardrails": cfg.get("guardrails", {}),
    }


def _set_delegation_routing_rule(
    topic: str = "",
    agent_id: str = "",
    keywords: list[str] | str | None = None,
    note: str = "",
    rule_id: str = "",
    remove_rule_id: str = "",
) -> dict[str, Any]:
    remove_id = str(remove_rule_id or "").strip()
    if remove_id:
        removed, cfg = delete_routing_rule(remove_id)
        if not removed:
            return {"success": False, "error": f"routing rule not found: {remove_id!r}"}
        return {"success": True, "removed": remove_id, "rules": cfg.get("rules", [])}

    reg = get_org_agent_registry()
    if reg is not None and agent_id and not reg.has(agent_id.strip()):
        return {"success": False, "error": f"unknown org agent: {agent_id!r}"}

    try:
        rule, cfg = upsert_routing_rule(
            topic=topic,
            agent_id=agent_id,
            keywords=keywords,
            note=note,
            rule_id=rule_id or None,
        )
    except ValueError as exc:
        return {"success": False, "error": str(exc)}

    return {"success": True, "rule": rule, "rules": cfg.get("rules", [])}


def register_org_agent_management_skills(registry: SkillRegistry) -> int:
    """Register permanent org-agent management & routing-rule tools."""
    registry.register(
        Skill(
            name="list_org_agents",
            summary="List organization roles, models, skills, and protected status.",
            description=(
                "Read the live organization agent roster (8 primary personas plus custom "
                "roles), including display name, model, skills, and disabled status."
            ),
            affinity=["delegation", "agent_mgmt", "read"],
            cost_profile="low",
            trusted_source="skill://public/list_org_agents",
            handler=_list_org_agents,
            tests=[
                SkillTestCase(
                    name="lists_org_agents_shape",
                    tier="golden",
                    args={},
                    expect=SkillExpect(schema_keys=["success", "count", "agents"]),
                    custom_predicate=lambda r: isinstance(r, dict) and r.get("success") is True,
                )
            ],
        ),
        replace=True,
    )
    registry.register(
        Skill(
            name="update_org_agent",
            summary="Update an organization agent's model, persona, skills, or budget.",
            description=(
                "Modify profile metadata, model, budget limits, private_skills, or append "
                "instructions to SOUL.md for an existing org agent and hot-reload it."
            ),
            affinity=["delegation", "agent_mgmt", "write"],
            cost_profile="low",
            trusted_source="skill://public/update_org_agent",
            handler=_update_org_agent,
            tests=[
                SkillTestCase(
                    name="rejects_invalid_agent_id",
                    tier="golden",
                    args={"agent_id": "../bad"},
                    expect=SkillExpect(schema_keys=["success", "error"]),
                    custom_predicate=lambda r: isinstance(r, dict) and r.get("success") is False,
                )
            ],
        ),
        replace=True,
    )
    registry.register(
        Skill(
            name="create_or_clone_org_agent",
            summary="Create or clone a permanent organization agent and hot-load it.",
            description=(
                "Create a new permanent organization agent from scratch or clone an existing "
                "agent profile/toolset with customized SOUL and skills."
            ),
            affinity=["delegation", "agent_mgmt", "write"],
            cost_profile="low",
            trusted_source="skill://public/create_or_clone_org_agent",
            handler=_create_or_clone_org_agent,
            tests=[
                SkillTestCase(
                    name="rejects_protected_core_id",
                    tier="golden",
                    args={"agent_id": "eve"},
                    expect=SkillExpect(schema_keys=["success", "error"]),
                    custom_predicate=lambda r: isinstance(r, dict) and r.get("success") is False,
                )
            ],
        ),
        replace=True,
    )
    registry.register(
        Skill(
            name="toggle_org_agent",
            summary="Enable or disable a custom organization agent (core agents protected).",
            description=(
                "Enable or disable a non-core organization agent. Core built-in personas "
                "cannot be disabled."
            ),
            affinity=["delegation", "agent_mgmt", "write"],
            cost_profile="low",
            trusted_source="skill://public/toggle_org_agent",
            handler=_toggle_org_agent,
            tests=[
                SkillTestCase(
                    name="protects_core_agent_from_disable",
                    tier="golden",
                    args={"agent_id": "kane", "enabled": False},
                    expect=SkillExpect(schema_keys=["success", "error"]),
                    custom_predicate=lambda r: isinstance(r, dict) and r.get("success") is False,
                )
            ],
        ),
        replace=True,
    )
    registry.register(
        Skill(
            name="list_delegation_routing_rules",
            summary="List saved delegation routing preferences and parallel/cost guardrails.",
            description=(
                "Inspect persistent user routing rules (domain/keywords -> preferred agent) "
                "and current delegation guardrails."
            ),
            affinity=["delegation", "agent_mgmt", "read"],
            cost_profile="low",
            trusted_source="skill://public/list_delegation_routing_rules",
            handler=_list_delegation_routing_rules,
            tests=[
                SkillTestCase(
                    name="returns_rules_and_guardrails",
                    tier="golden",
                    args={},
                    expect=SkillExpect(schema_keys=["success", "rules", "guardrails"]),
                    custom_predicate=lambda r: isinstance(r, dict) and r.get("success") is True,
                )
            ],
        ),
        replace=True,
    )
    registry.register(
        Skill(
            name="set_delegation_routing_rule",
            summary="Save or remove a default delegation routing rule for Echo.",
            description=(
                "Persist or remove a routing preference mapping a domain/keywords to a "
                "preferred org agent (or pass remove_rule_id to delete one)."
            ),
            affinity=["delegation", "agent_mgmt", "write"],
            cost_profile="low",
            trusted_source="skill://public/set_delegation_routing_rule",
            handler=_set_delegation_routing_rule,
            tests=[
                SkillTestCase(
                    name="requires_topic_when_adding",
                    tier="golden",
                    args={"topic": "", "agent_id": "kane"},
                    expect=SkillExpect(schema_keys=["success", "error"]),
                    custom_predicate=lambda r: isinstance(r, dict) and r.get("success") is False,
                )
            ],
        ),
        replace=True,
    )
    return 6


__all__ = ["register_org_agent_management_skills"]
