"""User memory schema, normalization and fact visibility rules without storage I/O."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any
from uuid import uuid4

from runtime.memory.semantics import MemoryAuthor, fact_origin, normalize_origin
from runtime.memory.users._memory_intelligence import extract_slot_key, infer_memory_type
from runtime.safety.auth.scope import TenantScope

MAX_FACT_CONTENT_CHARS = 500
MAX_SECTION_SUMMARY_CHARS = 4_000
MAX_LABEL_CHARS = 80
MAX_SCOPE_VALUE_CHARS = 120


def now_iso() -> str:
    return datetime.now(UTC).isoformat()


def empty_memory() -> dict[str, Any]:
    now = now_iso()
    return {
        "version": "1",
        "lastUpdated": now,
        "user": {
            "workContext": {"summary": "", "updatedAt": ""},
            "personalContext": {"summary": "", "updatedAt": ""},
            "topOfMind": {"summary": "", "updatedAt": ""},
        },
        "history": {
            "recentMonths": {"summary": "", "updatedAt": ""},
            "earlierContext": {"summary": "", "updatedAt": ""},
            "longTermBackground": {"summary": "", "updatedAt": ""},
        },
        "facts": [],
    }


def normalize_memory_data(raw: Any, *, scope: TenantScope | None, max_facts: int) -> dict[str, Any]:
    if not isinstance(raw, dict):
        raw = {}
    base = empty_memory()
    last_updated = str(raw.get("lastUpdated") or base["lastUpdated"])
    user = raw.get("user") if isinstance(raw.get("user"), dict) else {}
    history = raw.get("history") if isinstance(raw.get("history"), dict) else {}
    facts: list[dict[str, Any]] = []
    for item in raw.get("facts") or []:
        if not isinstance(item, dict):
            continue
        content = _clean_text(item.get("content") or "")
        if not content:
            continue
        try:
            confidence = float(item.get("confidence", 0.8))
        except (TypeError, ValueError):
            confidence = 0.8
        is_pinned = bool(item.get("pinned", False))
        normalized_layer = _normalize_choice(
            str(item.get("layer") or ("L0" if is_pinned else "L1")).upper(),
            {"L0", "L1", "L2", "L3"},
            "L1",
        )
        if is_pinned:
            normalized_layer = "L0"
        facts.append(
            {
                "id": str(item.get("id") or uuid4().hex),
                "content": content,
                "category": _clean_label(item.get("category") or "context", fallback="context"),
                "confidence": max(0.0, min(1.0, confidence)),
                "createdAt": str(item.get("createdAt") or last_updated),
                "updatedAt": str(item.get("updatedAt") or item.get("createdAt") or last_updated),
                "valid_from": str(item.get("valid_from") or item.get("createdAt") or last_updated),
                "valid_until": str(item.get("valid_until") or ""),
                "superseded_by": str(item.get("superseded_by") or ""),
                "pinned": is_pinned or normalized_layer == "L0",
                "hit_count": max(0, _coerce_int(item.get("hit_count"), 0)),
                "last_recalled_at": str(item.get("last_recalled_at") or ""),
                "memory_type": _normalize_choice(
                    item.get("memory_type")
                    or infer_memory_type(content, str(item.get("category") or "")),
                    {"semantic", "episodic", "procedural"},
                    "semantic",
                ),
                "slot_key": _clean_scope_value(item.get("slot_key")) or extract_slot_key(content),
                "device_id": _clean_scope_value(item.get("device_id")),
                "source": _clean_label(item.get("source") or "manual", fallback="manual"),
                "origin": normalize_origin(item.get("origin")),
                "scope": _normalize_scope(
                    item.get("scope") or "global",
                    agent_id=item.get("agent_id"),
                    project=item.get("project"),
                ),
                "agent_id": _clean_scope_value(item.get("agent_id")),
                "project": _clean_scope_value(item.get("project")),
                "asset_type": _normalize_choice(
                    item.get("asset_type"),
                    {
                        "conversation",
                        "atom",
                        "scenario",
                        "persona",
                        "skill",
                        "wiki",
                        "code_graph",
                        "media",
                    },
                    "atom",
                ),
                "layer": normalized_layer,
                "title": _clean_label(
                    item.get("title") or content[:MAX_LABEL_CHARS],
                    fallback="Memory",
                ),
                "tags": _clean_string_list(item.get("tags") or [item.get("category")]),
                "owner": (
                    scope.actor_id if scope is not None else _clean_scope_value(item.get("owner"))
                )
                or "local-user",
                "tenant_id": scope.tenant_id
                if scope is not None
                else _clean_scope_value(item.get("tenant_id")),
                "visibility": _normalize_choice(
                    item.get("visibility"),
                    {"private", "team", "restricted", "agent"},
                    "private",
                ),
                "status": _normalize_choice(
                    item.get("status", "active"),
                    {"draft", "active", "archived", "rejected", "superseded"},
                    "draft",
                ),
                "asset_version": max(1, _coerce_int(item.get("asset_version"), 1)),
                "team_id": _clean_scope_value(item.get("team_id")),
                "allowed_users": _clean_string_list(item.get("allowed_users")),
                "allowed_roles": _clean_string_list(item.get("allowed_roles")),
                "allowed_agents": _clean_string_list(item.get("allowed_agents")),
                "provenance": _normalize_provenance(
                    item.get("provenance"),
                    fallback_source=item.get("source") or "manual",
                ),
            }
        )
    base.update(
        {
            "version": str(raw.get("version") or "1"),
            "lastUpdated": last_updated,
            "user": {
                "workContext": _section(user.get("workContext"), last_updated),
                "personalContext": _section(user.get("personalContext"), last_updated),
                "topOfMind": _section(user.get("topOfMind"), last_updated),
            },
            "history": {
                "recentMonths": _section(history.get("recentMonths"), last_updated),
                "earlierContext": _section(history.get("earlierContext"), last_updated),
                "longTermBackground": _section(history.get("longTermBackground"), last_updated),
            },
            "facts": facts[-max_facts:],
        }
    )
    return base


def _section(value: Any, fallback_updated_at: str) -> dict[str, Any]:
    if isinstance(value, dict):
        return {
            "summary": _clean_section_summary(value.get("summary") or ""),
            "updatedAt": str(value.get("updatedAt") or fallback_updated_at or ""),
            "origin": normalize_origin(value.get("origin")),
        }
    if isinstance(value, str):
        return {
            "summary": _clean_section_summary(value),
            "updatedAt": fallback_updated_at or "",
            "origin": fact_origin(MemoryAuthor.UNKNOWN),
        }
    return {
        "summary": "",
        "updatedAt": fallback_updated_at or "",
        "origin": fact_origin(MemoryAuthor.UNKNOWN),
    }


def _clean_text(value: Any) -> str:
    text = " ".join(str(value).split()).strip(" .。")
    return text[:MAX_FACT_CONTENT_CHARS].rstrip()


def _clean_scope_value(value: Any) -> str:
    return " ".join(str(value or "").split()).strip()[:MAX_SCOPE_VALUE_CHARS]


def _clean_section_summary(value: Any) -> str:
    return " ".join(str(value or "").split()).strip()[:MAX_SECTION_SUMMARY_CHARS].rstrip()


def _clean_label(value: Any, *, fallback: str) -> str:
    text = " ".join(str(value or "").split()).strip()
    return text[:MAX_LABEL_CHARS].rstrip() or fallback


def _clean_string_list(value: Any) -> list[str]:
    if isinstance(value, str):
        value = value.split(",")
    if not isinstance(value, (list, tuple, set)):
        return []
    cleaned = [_clean_scope_value(item) for item in value]
    return list(dict.fromkeys(item for item in cleaned if item))


def _normalize_choice(value: Any, allowed: set[str], fallback: str) -> str:
    clean = _clean_label(value, fallback=fallback)
    return clean if clean in allowed else fallback


def _normalize_provenance(value: Any, *, fallback_source: Any) -> dict[str, Any]:
    raw = value if isinstance(value, dict) else {}
    return {
        "source_type": _clean_label(
            raw.get("source_type") or fallback_source,
            fallback="manual",
        ),
        "source_id": _clean_scope_value(raw.get("source_id")),
        "source_uri": str(raw.get("source_uri") or "").strip()[:500],
        "captured_at": str(raw.get("captured_at") or "").strip()[:80],
        "parent_ids": _clean_string_list(raw.get("parent_ids")),
        "evidence": _clean_section_summary(raw.get("evidence")),
    }


def _coerce_int(value: Any, default: int) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        return int(default)


def _coerce_float(value: Any, default: float) -> float:
    try:
        return float(value)
    except (TypeError, ValueError):
        return float(default)


def normalize_memory_config(
    raw: dict[str, Any],
    *,
    defaults: dict[str, Any],
    max_debounce_seconds: int,
    max_facts: int,
    max_injection_tokens: int,
) -> dict[str, Any]:
    """Normalize API and disk settings consistently with the caller's scoped defaults."""
    config = {**defaults, **raw, "storage_path": defaults["storage_path"]}
    for key in ("enabled", "auto_capture_enabled", "injection_enabled"):
        config[key] = bool(config[key])
    for key, lower, upper in (
        ("debounce_seconds", 0, max_debounce_seconds),
        ("max_facts", 1, max_facts),
        ("max_injection_tokens", 0, max_injection_tokens),
    ):
        config[key] = max(lower, min(upper, _coerce_int(config[key], defaults[key])))
    threshold = _coerce_float(config["fact_confidence_threshold"], 0.5)
    config["fact_confidence_threshold"] = max(0.0, min(1.0, threshold))
    return config


def _normalize_scope(
    value: Any,
    *,
    agent_id: Any = None,
    project: Any = None,
) -> str:
    raw = str(value or "global").strip().lower()
    if raw not in {"global", "agent", "project"}:
        raw = "global"
    if raw == "project" and not _clean_scope_value(project):
        raw = "agent" if _clean_scope_value(agent_id) else "global"
    if raw == "agent" and not _clean_scope_value(agent_id):
        raw = "global"
    return raw


def _fact_in_scope(
    fact: dict[str, Any],
    *,
    agent_id: str | None,
    project: str | None,
    include_global: bool,
) -> bool:
    scope = str(fact.get("scope") or "global")
    if scope == "global":
        return include_global
    clean_agent = _clean_scope_value(agent_id)
    clean_project = _clean_scope_value(project)
    if scope == "agent":
        return bool(clean_agent) and str(fact.get("agent_id") or "") == clean_agent
    if scope == "project":
        return bool(clean_project) and str(fact.get("project") or "") == clean_project
    return include_global


# ── 多用户共享上下文与身份隔离 · 记忆可见性执行层 ─────────────────────────
#
# fact 自始就携带可见性元数据（visibility / team_id / allowed_users /
# allowed_roles / allowed_agents / owner / tenant_id），但此前的搜索过滤
# （``_fact_in_scope``）只按 agent/project/global 维度做范围过滤，完全忽略
# 这些身份字段——"我的记忆"与"团队共享记忆"没有执行边界。本层把
# ``visibility`` 语义变成可判定、可单测的纯函数：显式传入查看者
# （``MemoryViewer``）时，搜索 / 注入只返回该查看者有权可见的记忆。
#
# 向后兼容：``viewer=None``（既有调用路径）行为不变，不做身份过滤；
# 显式提供 ``viewer`` 时按 tenant + visibility + ACL 字段执行隔离。


@dataclass(frozen=True)
class MemoryViewer:
    """查看者身份：actor + 租户 + 团队归属 + 角色。

    ``team_ids`` 为查看者所属协作团队（对应 fact 的 ``team_id``）；
    ``roles`` 为查看者在组织/团队中的角色（对应 fact 的 ``allowed_roles``）；
    ``is_admin`` 为组织管理员——可审计 team / restricted 记忆（仍不可读
    他人 private 记忆，private 只属于 owner）。
    """

    actor_id: str
    tenant_id: str = ""
    team_ids: frozenset[str] = field(default_factory=frozenset)
    roles: frozenset[str] = field(default_factory=frozenset)
    is_admin: bool = False

    @classmethod
    def from_dict(cls, raw: dict[str, Any]) -> MemoryViewer:
        return cls(
            actor_id=str(raw.get("actor_id") or ""),
            tenant_id=str(raw.get("tenant_id") or ""),
            team_ids=frozenset(str(t) for t in (raw.get("team_ids") or []) if t),
            roles=frozenset(str(r) for r in (raw.get("roles") or []) if r),
            is_admin=bool(raw.get("is_admin", False)),
        )


def fact_visible_to(fact: dict[str, Any], viewer: MemoryViewer | None) -> bool:
    """判定一条 fact 是否对 ``viewer`` 可见（纯函数，绝不抛出）。

    规则（默认最小暴露）：

    * ``viewer`` 为 None——视为不启用身份过滤，返回 True（旧路径语义）；
    * 租户不一致（fact.tenant_id 非空且 != viewer.tenant_id）——不可见；
    * owner 本人——总是可见（private 也只属于 owner）；
    * ``private``——仅 owner；
    * ``team``——查看者属于 fact.team_id 所指团队（或组织管理员）；
    * ``restricted``——命中 allowed_users / allowed_roles / allowed_agents
      任一（或组织管理员）；
    * ``agent``——绑定的 agent 身份（fact.agent_id）或 allowed_agents 命中；
    * 其它/缺失 visibility——按 private 保守处理（仅 owner）。
    """
    if viewer is None:
        return True
    try:
        fact_owner = str(fact.get("owner") or "").strip()
        tenant_id = str(fact.get("tenant_id") or "").strip()
        if tenant_id and tenant_id != viewer.tenant_id:
            return False
        if fact_owner and fact_owner == viewer.actor_id:
            return True
        visibility = str(fact.get("visibility") or "private").strip().lower()
        if visibility == "private":
            return False
        if visibility == "team":
            team_id = str(fact.get("team_id") or "").strip()
            return bool(team_id) and (team_id in viewer.team_ids or viewer.is_admin)
        if visibility == "agent":
            agent_id = str(fact.get("agent_id") or "").strip()
            if agent_id and agent_id == viewer.actor_id:
                return True
            return viewer.actor_id in _clean_string_list(fact.get("allowed_agents"))
        if visibility == "restricted":
            if viewer.is_admin:
                return True
            if viewer.actor_id in _clean_string_list(fact.get("allowed_users")):
                return True
            allowed_roles = frozenset(_clean_string_list(fact.get("allowed_roles")))
            if allowed_roles and allowed_roles & viewer.roles:
                return True
            return viewer.actor_id in _clean_string_list(fact.get("allowed_agents"))
        return False
    except Exception:  # noqa: BLE001 - visibility check must never break memory read
        return False
