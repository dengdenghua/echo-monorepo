"""Org-level agent roster injection, persistent routing rules, and guardrails.

This module bridges the live :class:`AgentRegistry`, on-disk ``agents/<id>/``
directories, and user-configured delegation preferences / guardrails so that
Echo 小怪兽 (``echo``) and admin personas (``leon``) have an accurate,
live view of the organization team on every turn.
"""

from __future__ import annotations

import os
import re
import secrets
import threading
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from runtime.platform.io import JsonMutation, mutate_json_file, read_json_file
from runtime.platform.process.paths import app_paths

DELEGATION_ROUTING_SCHEMA = "echo.delegation_routing.v1"

CORE_PROTECTED_AGENT_IDS: frozenset[str] = frozenset(
    {
        "echo",
        "eve",
        "kane",
        "leon",
        "luna",
        "raven",
        "shion",
        "noah",
        "zero",
        "admin",
        "general",
    }
)

_IGNORED_ROSTER_IDS: frozenset[str] = frozenset(
    {
        "echo",
        "regression_agent",
        "read_only_agent",
    }
)

DEFAULT_DELEGATION_GUARDRAILS: dict[str, Any] = {
    "max_parallel_delegations": 4,
    "max_turn_usd": 2.0,
    "require_approval_for_org_mutations": True,
    "require_approval_for_high_risk_delegation": True,
}

_SAFE_RULE_ID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")
_SAFE_AGENT_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{1,64}$")

_BINDING_LOCK = threading.RLock()
_BOUND_REGISTRY: Any = None
_BOUND_RUNTIME: Any = None
_BOUND_AGENTS_DIR: Path | None = None


def _now() -> str:
    return datetime.now(UTC).isoformat().replace("+00:00", "Z")


def _slugify(value: str) -> str:
    cleaned = re.sub(r"[^a-z0-9]+", "-", (value or "").strip().lower()).strip("-")
    base = cleaned[:36] if cleaned else "rule"
    if not _SAFE_RULE_ID_RE.fullmatch(base):
        base = "rule"
    return f"{base}-{secrets.token_hex(3)}"


def validate_org_agent_id(agent_id: str) -> str:
    clean = str(agent_id or "").strip()
    if not clean or not _SAFE_AGENT_ID_RE.fullmatch(clean):
        raise ValueError(
            "agent_id must match ^[a-zA-Z0-9_-]{1,64}$ and cannot be empty"
        )
    return clean


def bind_org_agent_registry(
    registry: Any,
    *,
    runtime: Any = None,
    agents_dir: Path | None = None,
) -> None:
    """Bind the authoritative AgentRegistry, runtime, and agents root."""
    global _BOUND_REGISTRY, _BOUND_RUNTIME, _BOUND_AGENTS_DIR
    with _BINDING_LOCK:
        _BOUND_REGISTRY = registry
        if runtime is not None:
            _BOUND_RUNTIME = runtime
        if agents_dir is not None:
            _BOUND_AGENTS_DIR = Path(agents_dir)


def get_org_agent_registry() -> Any:
    with _BINDING_LOCK:
        return _BOUND_REGISTRY


def get_org_agent_runtime() -> Any:
    with _BINDING_LOCK:
        return _BOUND_RUNTIME


def get_org_agents_dir() -> Path:
    with _BINDING_LOCK:
        if _BOUND_AGENTS_DIR is not None:
            return _BOUND_AGENTS_DIR
    env_dir = (
        os.environ.get("ECHO_AGENTS_ROOT")
        or os.environ.get("ECHO_AGENTS_DIR")
        or ""
    ).strip()
    if env_dir:
        return Path(env_dir).expanduser().resolve()
    return Path(__file__).resolve().parents[3] / "agents"


def default_delegation_config_path() -> Path:
    return app_paths().data_dir / "delegation_routing.json"


def _normalize_keywords(keywords: list[str] | str | None) -> list[str]:
    if keywords is None:
        return []
    if isinstance(keywords, str):
        raw = [part.strip() for part in keywords.replace("，", ",").split(",")]
    else:
        raw = [str(part).strip() for part in keywords]
    seen: set[str] = set()
    cleaned: list[str] = []
    for item in raw:
        if not item:
            continue
        key = item.lower()
        if key in seen:
            continue
        seen.add(key)
        cleaned.append(item[:40])
    return cleaned[:20]


def _normalize_guardrails(raw: Any) -> dict[str, Any]:
    out = dict(DEFAULT_DELEGATION_GUARDRAILS)
    if not isinstance(raw, dict):
        return out
    if "max_parallel_delegations" in raw:
        try:
            val = int(raw["max_parallel_delegations"])
            out["max_parallel_delegations"] = max(1, min(16, val))
        except (TypeError, ValueError):  # noqa: BLE001 — keep default when config value is non-integer
            pass
    if "max_turn_usd" in raw:
        try:
            val_f = float(raw["max_turn_usd"])
            out["max_turn_usd"] = round(max(0.1, min(100.0, val_f)), 2)
        except (TypeError, ValueError):  # noqa: BLE001 — keep default when config value is non-numeric
            pass
    for key in (
        "require_approval_for_org_mutations",
        "require_approval_for_high_risk_delegation",
    ):
        if key in raw:
            out[key] = bool(raw[key])
    return out


def _normalize_config(raw: Any) -> dict[str, Any]:
    data = raw if isinstance(raw, dict) else {}
    rules_in = data.get("rules") if isinstance(data.get("rules"), list) else []
    rules: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    for item in rules_in:
        if not isinstance(item, dict):
            continue
        topic = str(item.get("topic") or "").strip()
        agent_id = str(item.get("agent_id") or "").strip()
        if not topic or not agent_id:
            continue
        rid = str(item.get("id") or "").strip() or _slugify(topic)
        if rid in seen_ids:
            continue
        seen_ids.add(rid)
        rules.append(
            {
                "id": rid,
                "topic": topic[:80],
                "keywords": _normalize_keywords(item.get("keywords")),
                "agent_id": agent_id[:64],
                "note": str(item.get("note") or "").strip()[:240],
                "updated_at": str(item.get("updated_at") or _now()),
            }
        )
    return {
        "schema": DELEGATION_ROUTING_SCHEMA,
        "rules": rules,
        "guardrails": _normalize_guardrails(data.get("guardrails")),
    }


def _default_config() -> dict[str, Any]:
    return {
        "schema": DELEGATION_ROUTING_SCHEMA,
        "rules": [],
        "guardrails": dict(DEFAULT_DELEGATION_GUARDRAILS),
    }


def _validate_config(payload: Any) -> None:
    if not isinstance(payload, dict):
        raise RuntimeError("delegation routing config must be a JSON object")


def load_delegation_config(config_path: Path | None = None) -> dict[str, Any]:
    path = Path(config_path) if config_path is not None else default_delegation_config_path()
    raw = read_json_file(
        path,
        default_factory=_default_config,
        validate=_validate_config,
    )
    return _normalize_config(raw)


def save_delegation_config(
    data: dict[str, Any],
    config_path: Path | None = None,
) -> dict[str, Any]:
    path = Path(config_path) if config_path is not None else default_delegation_config_path()
    normalized = _normalize_config(data)

    def _replace(current: dict[str, Any]) -> JsonMutation[dict[str, Any]]:
        current.clear()
        current.update(normalized)
        return JsonMutation(value=normalized, changed=True)

    mutate_json_file(
        path,
        default_factory=_default_config,
        validate=_validate_config,
        mutate=_replace,
    )
    return normalized


def upsert_routing_rule(
    topic: str,
    agent_id: str,
    *,
    keywords: list[str] | str | None = None,
    note: str = "",
    rule_id: str | None = None,
    config_path: Path | None = None,
) -> tuple[dict[str, Any], dict[str, Any]]:
    clean_topic = str(topic or "").strip()
    if not clean_topic:
        raise ValueError("topic is required")
    clean_agent = validate_org_agent_id(agent_id)
    clean_keywords = _normalize_keywords(keywords)
    clean_note = str(note or "").strip()[:240]
    path = Path(config_path) if config_path is not None else default_delegation_config_path()

    created_or_updated: dict[str, Any] = {}

    def _mutate(current: dict[str, Any]) -> JsonMutation[dict[str, Any]]:
        cfg = _normalize_config(current)
        rid = str(rule_id or "").strip()
        if rid:
            if not _SAFE_RULE_ID_RE.fullmatch(rid):
                raise ValueError(f"invalid rule id: {rid!r}")
        else:
            # Reuse existing rule with identical topic (case-insensitive) if no id given.
            existing_match = next(
                (r for r in cfg["rules"] if r["topic"].lower() == clean_topic.lower()),
                None,
            )
            rid = existing_match["id"] if existing_match else _slugify(clean_topic)

        entry = {
            "id": rid,
            "topic": clean_topic[:80],
            "keywords": clean_keywords,
            "agent_id": clean_agent,
            "note": clean_note,
            "updated_at": _now(),
        }
        next_rules = [r for r in cfg["rules"] if r["id"] != rid]
        next_rules.append(entry)
        cfg["rules"] = next_rules
        current.clear()
        current.update(cfg)
        created_or_updated.clear()
        created_or_updated.update(entry)
        return JsonMutation(value=cfg, changed=True)

    saved = mutate_json_file(
        path,
        default_factory=_default_config,
        validate=_validate_config,
        mutate=_mutate,
    )
    return dict(created_or_updated), _normalize_config(saved)


def delete_routing_rule(
    rule_id: str,
    config_path: Path | None = None,
) -> tuple[bool, dict[str, Any]]:
    clean_id = str(rule_id or "").strip()
    if not clean_id:
        return False, load_delegation_config(config_path=config_path)
    path = Path(config_path) if config_path is not None else default_delegation_config_path()
    removed_flag = {"removed": False}

    def _mutate(current: dict[str, Any]) -> JsonMutation[dict[str, Any]]:
        cfg = _normalize_config(current)
        kept = [r for r in cfg["rules"] if r["id"] != clean_id]
        if len(kept) == len(cfg["rules"]):
            return JsonMutation(value=cfg, changed=False)
        removed_flag["removed"] = True
        cfg["rules"] = kept
        current.clear()
        current.update(cfg)
        return JsonMutation(value=cfg, changed=True)

    saved = mutate_json_file(
        path,
        default_factory=_default_config,
        validate=_validate_config,
        mutate=_mutate,
    )
    return removed_flag["removed"], _normalize_config(saved)


def update_delegation_guardrails(
    patch: dict[str, Any],
    config_path: Path | None = None,
) -> dict[str, Any]:
    path = Path(config_path) if config_path is not None else default_delegation_config_path()

    def _mutate(current: dict[str, Any]) -> JsonMutation[dict[str, Any]]:
        cfg = _normalize_config(current)
        merged = dict(cfg["guardrails"])
        if isinstance(patch, dict):
            merged.update(patch)
        cfg["guardrails"] = _normalize_guardrails(merged)
        current.clear()
        current.update(cfg)
        return JsonMutation(value=cfg, changed=True)

    saved = mutate_json_file(
        path,
        default_factory=_default_config,
        validate=_validate_config,
        mutate=_mutate,
    )
    return _normalize_config(saved)["guardrails"]


def _is_ignored_roster_id(agent_id: str) -> bool:
    lowered = agent_id.strip().lower()
    if not lowered or lowered in _IGNORED_ROSTER_IDS:
        return True
    return lowered.startswith("nonexistent_")


def _short_desc(text: str, limit: int = 84) -> str:
    clean = " ".join(str(text or "").split())
    if len(clean) <= limit:
        return clean
    return clean[: limit - 1].rstrip() + "…"


def build_echo_org_roster_prompt(
    registry: Any = None,
    *,
    include_routing: bool = True,
    config_path: Path | None = None,
) -> str:
    """Build a compact prompt block with live org agents, routing preferences, and guardrails."""
    reg = registry if registry is not None else get_org_agent_registry()
    lines: list[str] = []

    if reg is not None:
        all_agents = getattr(reg, "all_agents", None)
        agents = all_agents() if callable(all_agents) else []
        roster_lines: list[str] = []
        for agent in sorted(agents, key=lambda a: str(getattr(a, "agent_id", ""))):
            aid = str(getattr(agent, "agent_id", "") or "").strip()
            if _is_ignored_roster_id(aid):
                continue
            display_name = str(getattr(agent, "display_name", "") or aid).strip()
            desc = _short_desc(str(getattr(agent, "description", "") or ""))
            model = str(getattr(agent, "model", None) or "auto").strip()
            tags = [str(t) for t in (getattr(agent, "extra_affinity", None) or [])[:5] if t]
            tag_suffix = f" tags=[{', '.join(tags)}]" if tags else ""
            roster_lines.append(
                f"- `{aid}` ({display_name}): {desc or '组织角色'} [model={model}]{tag_suffix}"
            )
        if roster_lines:
            lines.append("<org-agent-roster>")
            lines.append("当前组织实时在岗角色花名册（委派或管理前请以本列表为准）：")
            lines.extend(roster_lines[:30])
            lines.append("</org-agent-roster>")

    if include_routing:
        cfg = load_delegation_config(config_path=config_path)
        rules = cfg.get("rules") or []
        if rules:
            lines.append("<delegation-routing-preferences>")
            lines.append("用户沉淀的默认派工路由偏好（优先匹配）：")
            for rule in rules[:20]:
                kw = ", ".join(rule.get("keywords") or [])
                kw_part = f" (keywords: {kw})" if kw else ""
                note = f" — {rule['note']}" if rule.get("note") else ""
                lines.append(
                    f"- {rule['topic']}{kw_part}: 优先委派 `{rule['agent_id']}`{note}"
                )
            lines.append("</delegation-routing-preferences>")

        guard = cfg.get("guardrails") or DEFAULT_DELEGATION_GUARDRAILS
        lines.append(
            "<delegation-guardrails>"
            f"max_parallel={guard.get('max_parallel_delegations', 4)}, "
            f"max_turn_usd={guard.get('max_turn_usd', 2.0)}, "
            f"require_approval_for_org_mutations={bool(guard.get('require_approval_for_org_mutations', True))}, "
            f"require_approval_for_high_risk_delegation={bool(guard.get('require_approval_for_high_risk_delegation', True))}"
            "</delegation-guardrails>"
        )

    return "\n".join(lines).strip()
