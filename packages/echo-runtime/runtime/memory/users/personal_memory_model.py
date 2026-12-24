"""Six-domain personal memory taxonomy and 3D consent matrix.

Memory domains:
    identity, preference, relationship, event, project, goal

Three independent consent dimensions per memory fact:
    1. ``allow_ai_use``      — may Echo reason over this fact?
    2. ``allow_family_view`` — may authorized family/space members read raw text?
    3. ``allow_big_screen``  — may this fact surface on a living-room TV/projector?

Keeping this logic in a dedicated module preserves ``user_store.py`` below its
size limit while giving all routers and tests one pure, auditable policy engine.
"""

from __future__ import annotations

import contextlib
import re
from datetime import UTC, datetime
from typing import Any
from uuid import uuid4

MEMORY_DOMAINS: frozenset[str] = frozenset(
    {"identity", "preference", "relationship", "event", "project", "goal"}
)

_CATEGORY_TO_DOMAIN: dict[str, str] = {
    "identity": "identity",
    "profile": "identity",
    "bio": "identity",
    "role": "identity",
    "preference": "preference",
    "taste": "preference",
    "habit": "preference",
    "relationship": "relationship",
    "family": "relationship",
    "people": "relationship",
    "contact": "relationship",
    "event": "event",
    "history": "event",
    "trip": "event",
    "meeting": "event",
    "project": "project",
    "decision": "project",
    "work": "project",
    "architecture": "project",
    "goal": "goal",
    "strategy": "goal",
    "vision": "goal",
    "milestone": "goal",
}

_DOMAIN_KEYWORDS: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("goal", ("三年", "目标", "战略", "愿景", "规划", "顶级", "long-term", "vision", "strategy", "goal", "roadmap", "objective")),
    ("identity", ("我是", "职业", "创始人", "出生", "学历", "经历", "founder", "engineer", "ceo", "my name")),
    ("relationship", ("家人", "伴侣", "妻子", "丈夫", "老公", "老婆", "孩子", "儿子", "女儿", "父母", "同事", "合伙人", "朋友", "family", "spouse", "partner", "colleague", "wife", "husband")),
    ("project", ("项目", "方案", "否决", "决定", "研发", "架构", "投影", "便携", "project", "rejected", "decision", "spec", "launch")),
    ("preference", ("喜欢", "偏好", "讨厌", "画质", "饮食", "口味", "电影", "科幻", "音乐", "习惯", "prefer", "favorite", "dislike", "taste")),
    ("event", ("昨天", "上周", "上个月", "去年", "去了", "开会", "会议", "参加", "发生", "meeting", "trip", "attended", "visited")),
)

_TERM_RE = re.compile(r"[a-z0-9_]+|[\u4e00-\u9fff]+")


def _now_iso() -> str:
    return datetime.now(UTC).isoformat()


def _parse_iso(value: str | None) -> datetime | None:
    text = str(value or "").strip()
    if not text:
        return None
    if text.endswith("Z"):
        text = f"{text[:-1]}+00:00"
    try:
        dt = datetime.fromisoformat(text)
    except ValueError:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def _clean_ids(value: Any) -> list[str]:
    if isinstance(value, str):
        value = value.split(",")
    if not isinstance(value, (list, tuple, set)):
        return []
    out: list[str] = []
    for item in value:
        clean = " ".join(str(item or "").split()).strip()[:120]
        if clean and clean not in out:
            out.append(clean)
    return out


def infer_memory_domain(
    content: str,
    category: str = "",
    explicit: str | None = None,
) -> str:
    """Return a valid domain from ``MEMORY_DOMAINS`` using explicit value, category, then keywords."""
    clean_explicit = str(explicit or "").strip().lower()
    if clean_explicit in MEMORY_DOMAINS:
        return clean_explicit
    clean_cat = str(category or "").strip().lower()
    if clean_cat in _CATEGORY_TO_DOMAIN:
        return _CATEGORY_TO_DOMAIN[clean_cat]
    lowered = str(content or "").casefold()
    for domain, keywords in _DOMAIN_KEYWORDS:
        if any(kw in lowered for kw in keywords):
            return domain
    return "identity" if clean_cat in {"context", ""} else "event"


def normalize_fact_permissions(
    raw: Any,
    *,
    visibility: str = "private",
    team_id: str = "",
    allowed_users: list[str] | None = None,
    allowed_roles: list[str] | None = None,
) -> dict[str, Any]:
    """Normalize 3D consent flags with safe, backward-compatible defaults."""
    vis = str(visibility or "private").strip().lower()
    data = raw if isinstance(raw, dict) else {}
    has_explicit_family = "allow_family_view" in data
    has_explicit_ai = "allow_ai_use" in data
    has_explicit_big = "allow_big_screen" in data
    default_spaces = [s for s in [str(team_id or "").strip()] if s]
    default_persons = _clean_ids(allowed_users) if vis == "restricted" else []
    revoked = bool(data.get("revoked", False))
    revoked_at = str(data.get("revoked_at") or "").strip()[:80]
    if revoked and not revoked_at:
        revoked_at = _now_iso()
    if not revoked:
        revoked_at = ""
    return {
        "allow_ai_use": bool(data["allow_ai_use"]) if has_explicit_ai else True,
        "allow_family_view": bool(data["allow_family_view"]) if has_explicit_family else (vis == "team"),
        "allow_big_screen": bool(data["allow_big_screen"]) if has_explicit_big else False,
        "allowed_space_ids": _clean_ids(data["allowed_space_ids"]) if "allowed_space_ids" in data else default_spaces,
        "allowed_person_ids": _clean_ids(data["allowed_person_ids"]) if "allowed_person_ids" in data else default_persons,
        "revoked": revoked,
        "revoked_at": revoked_at,
    }


def evaluate_fact_access(
    fact: dict[str, Any],
    viewer: Any | None,
    *,
    purpose: str | None = None,
    surface: str | None = None,
) -> dict[str, Any]:
    """Evaluate 3D consent + legacy ACL rules without ever raising.

    Returns ``{"allowed": bool, "redact_raw_text": bool, "reason": str}``.
    """
    if viewer is None:
        return {"allowed": True, "redact_raw_text": False, "reason": "no_viewer_filter"}
    try:
        effective_surface = str(surface or getattr(viewer, "surface", "personal") or "personal").strip().lower()
        effective_purpose = str(purpose or getattr(viewer, "purpose", "member_view") or "member_view").strip().lower()
        tenant_id = str(fact.get("tenant_id") or "").strip()
        viewer_tenant = str(getattr(viewer, "tenant_id", "") or "").strip()
        if tenant_id and tenant_id != viewer_tenant:
            return {"allowed": False, "redact_raw_text": False, "reason": "tenant_mismatch"}

        visibility = str(fact.get("visibility") or "private").strip().lower()
        team_id = str(fact.get("team_id") or "").strip()
        raw_perms = fact.get("permissions")
        has_explicit_perms = isinstance(raw_perms, dict) and bool(raw_perms)
        perms = normalize_fact_permissions(
            raw_perms,
            visibility=visibility,
            team_id=team_id,
            allowed_users=fact.get("allowed_users"),
            allowed_roles=fact.get("allowed_roles"),
        )

        # Revocation blocks AI reasoning, big-screen display, and all non-owner reads.
        if perms["revoked"] and effective_purpose != "owner_audit":
            return {"allowed": False, "redact_raw_text": False, "reason": "permission_revoked"}

        # Living-room big-screen gate applies even to the owner.
        if effective_surface == "big_screen" and not perms["allow_big_screen"]:
            return {"allowed": False, "redact_raw_text": False, "reason": "big_screen_consent_required"}

        fact_owner = str(fact.get("owner") or "").strip()
        owner_person_id = str(fact.get("owner_person_id") or "").strip()
        viewer_actor = str(getattr(viewer, "actor_id", "") or "").strip()
        viewer_person = str(getattr(viewer, "person_id", "") or "").strip()
        is_owner = (bool(fact_owner) and fact_owner == viewer_actor) or (
            bool(owner_person_id) and bool(viewer_person) and owner_person_id == viewer_person
        )
        if is_owner:
            if effective_purpose == "ai_reasoning" and not perms["allow_ai_use"]:
                return {"allowed": False, "redact_raw_text": False, "reason": "ai_use_consent_required"}
            return {"allowed": True, "redact_raw_text": False, "reason": "owner"}

        viewer_teams = frozenset(getattr(viewer, "team_ids", ()) or ())
        viewer_spaces = frozenset(getattr(viewer, "space_ids", ()) or ()) | viewer_teams
        viewer_roles = frozenset(getattr(viewer, "roles", ()) or ())
        is_admin = bool(getattr(viewer, "is_admin", False))
        allowed_spaces = frozenset(perms["allowed_space_ids"])
        allowed_persons = frozenset(perms["allowed_person_ids"])
        space_match = bool(allowed_spaces and (allowed_spaces & viewer_spaces))
        person_match = bool(viewer_person and viewer_person in allowed_persons)

        if effective_purpose == "ai_reasoning":
            if not perms["allow_ai_use"]:
                return {"allowed": False, "redact_raw_text": False, "reason": "ai_use_consent_required"}
            if person_match or space_match:
                if perms["allow_family_view"]:
                    return {"allowed": True, "redact_raw_text": False, "reason": "shared_ai_use"}
                return {"allowed": True, "redact_raw_text": True, "reason": "ai_use_only_redacted"}
            legacy_ok = _check_legacy_non_owner(fact, visibility, team_id, viewer_actor, viewer_teams, viewer_roles, is_admin)
            if legacy_ok:
                redact = not perms["allow_family_view"]
                return {
                    "allowed": True,
                    "redact_raw_text": redact,
                    "reason": "ai_use_only_redacted" if redact else "legacy_ai_use",
                }
            return {"allowed": False, "redact_raw_text": False, "reason": "no_shared_scope"}

        # member_view (and default) checks
        if has_explicit_perms:
            if (person_match or space_match) and not perms["allow_family_view"]:
                return {"allowed": False, "redact_raw_text": False, "reason": "family_view_denied"}
            if (person_match or space_match) and perms["allow_family_view"]:
                return {"allowed": True, "redact_raw_text": False, "reason": "family_space_grant"}
            if visibility == "team" and not perms["allow_family_view"]:
                return {"allowed": False, "redact_raw_text": False, "reason": "family_view_denied"}

        legacy_ok = _check_legacy_non_owner(fact, visibility, team_id, viewer_actor, viewer_teams, viewer_roles, is_admin)
        if legacy_ok:
            return {"allowed": True, "redact_raw_text": False, "reason": "legacy_acl_grant"}
        return {"allowed": False, "redact_raw_text": False, "reason": "denied"}
    except Exception:  # noqa: BLE001 - access check must never crash reads
        return {"allowed": False, "redact_raw_text": False, "reason": "evaluation_error"}


def _check_legacy_non_owner(
    fact: dict[str, Any],
    visibility: str,
    team_id: str,
    viewer_actor: str,
    viewer_teams: frozenset[str],
    viewer_roles: frozenset[str],
    is_admin: bool,
) -> bool:
    if visibility == "private":
        return False
    if visibility == "team":
        return bool(team_id) and (team_id in viewer_teams or is_admin)
    if visibility == "agent":
        agent_id = str(fact.get("agent_id") or "").strip()
        if agent_id and agent_id == viewer_actor:
            return True
        return viewer_actor in _clean_ids(fact.get("allowed_agents"))
    if visibility == "restricted":
        if is_admin:
            return True
        if viewer_actor in _clean_ids(fact.get("allowed_users")):
            return True
        allowed_roles = frozenset(_clean_ids(fact.get("allowed_roles")))
        if allowed_roles and allowed_roles & viewer_roles:
            return True
        return viewer_actor in _clean_ids(fact.get("allowed_agents"))
    return False


def _extract_tokens(text: str) -> set[str]:
    tokens: set[str] = set()
    for match in _TERM_RE.findall(str(text or "").casefold()):
        if "\u4e00" <= match[0] <= "\u9fff":
            tokens.add(match)
            if len(match) >= 2:
                for idx in range(len(match) - 1):
                    tokens.add(match[idx : idx + 2])
        else:
            tokens.add(match)
    return tokens


def _fact_valid_at(fact: dict[str, Any], as_of: datetime | None, *, include_superseded: bool) -> bool:
    status = str(fact.get("status") or "active").strip().lower()
    if as_of is None:
        return include_superseded or (status == "active" and not str(fact.get("superseded_by") or "").strip() and not str(fact.get("valid_until") or "").strip())
    valid_from = _parse_iso(fact.get("valid_from") or fact.get("createdAt"))
    valid_until = _parse_iso(fact.get("valid_until"))
    if valid_from is not None and valid_from > as_of:
        return False
    return not (valid_until is not None and valid_until <= as_of)


def recall_with_citations(
    facts: list[dict[str, Any]],
    query: str,
    *,
    viewer: Any | None = None,
    domains: set[str] | frozenset[str] | list[str] | None = None,
    purpose: str = "ai_reasoning",
    surface: str = "personal",
    as_of: str | None = None,
    limit: int = 12,
    include_superseded: bool = False,
) -> dict[str, Any]:
    """Retrieve authorized, time-aware memories with traceable provenance citations."""
    clean_query = " ".join(str(query or "").split()).strip()
    query_tokens = _extract_tokens(clean_query)
    allowed_domains = {str(d).strip().lower() for d in (domains or ()) if str(d).strip()} & MEMORY_DOMAINS
    as_of_dt = _parse_iso(as_of) if as_of else None
    scored: list[tuple[float, dict[str, Any], dict[str, Any]]] = []
    denied_count = 0
    redacted_count = 0

    for fact in facts:
        if not isinstance(fact, dict):
            continue
        if not _fact_valid_at(fact, as_of_dt, include_superseded=include_superseded):
            continue
        decision = evaluate_fact_access(fact, viewer, purpose=purpose, surface=surface)
        if not decision["allowed"]:
            denied_count += 1
            continue
        domain = infer_memory_domain(
            str(fact.get("content") or ""),
            str(fact.get("category") or ""),
            str(fact.get("memory_domain") or ""),
        )
        if allowed_domains and domain not in allowed_domains:
            continue
        haystack = f"{fact.get('title') or ''} {fact.get('content') or ''} {' '.join(fact.get('tags') or [])} {domain}".casefold()
        fact_tokens = _extract_tokens(haystack)
        if query_tokens:
            overlap = len(query_tokens & fact_tokens)
            substring_hit = 1.0 if clean_query.casefold() in haystack else 0.0
            if overlap == 0 and substring_hit == 0.0:
                continue
            score = (overlap / max(1, len(query_tokens))) + substring_hit
        else:
            score = 0.5
        if fact.get("pinned"):
            score += 0.25
        if domain in {"goal", "project"}:
            score += 0.1
        with contextlib.suppress(TypeError, ValueError):
            score *= 0.5 + 0.5 * max(0.0, min(1.0, float(fact.get("confidence", 0.8))))
        scored.append((round(score, 4), fact, decision))

    scored.sort(key=lambda pair: (pair[0], str(pair[1].get("updatedAt") or "")), reverse=True)
    selected = scored[: max(1, min(100, int(limit or 12)))]
    items: list[dict[str, Any]] = []
    citations: list[dict[str, Any]] = []
    for score, fact, decision in selected:
        redacted = bool(decision["redact_raw_text"])
        if redacted:
            redacted_count += 1
        domain = infer_memory_domain(
            str(fact.get("content") or ""),
            str(fact.get("category") or ""),
            str(fact.get("memory_domain") or ""),
        )
        prov = fact.get("provenance") if isinstance(fact.get("provenance"), dict) else {}
        display_content = "[redacted: ai-use-only memory]" if redacted else str(fact.get("content") or "")
        citation = {
            "fact_id": str(fact.get("id") or ""),
            "memory_domain": domain,
            "title": "[redacted]" if redacted else str(fact.get("title") or ""),
            "content": display_content,
            "redacted": redacted,
            "source_type": str(prov.get("source_type") or fact.get("source") or "manual"),
            "source_id": str(prov.get("source_id") or ""),
            "source_uri": "" if redacted else str(prov.get("source_uri") or ""),
            "captured_at": str(prov.get("captured_at") or fact.get("createdAt") or ""),
            "evidence": "" if redacted else str(prov.get("evidence") or ""),
            "parent_ids": list(prov.get("parent_ids") or []),
            "valid_from": str(fact.get("valid_from") or fact.get("createdAt") or ""),
            "valid_until": str(fact.get("valid_until") or ""),
            "score": score,
            "reason": str(decision["reason"]),
        }
        citations.append(citation)
        items.append(
            {
                **fact,
                "content": display_content,
                "title": citation["title"],
                "memory_domain": domain,
                "redacted": redacted,
                "relevance": score,
                "access_reason": str(decision["reason"]),
            }
        )

    return {
        "query": clean_query,
        "as_of": as_of or "",
        "surface": surface,
        "purpose": purpose,
        "count": len(items),
        "denied_count": denied_count,
        "redacted_count": redacted_count,
        "items": items,
        "citations": citations,
    }


def apply_fact_correction(
    memory: dict[str, Any],
    old_fact_id: str,
    *,
    new_content: str,
    actor: str,
    reason: str = "",
    valid_until: str = "",
    permissions: dict[str, Any] | None = None,
    memory_domain: str | None = None,
    provenance: dict[str, Any] | None = None,
) -> tuple[dict[str, Any] | None, str]:
    """Supersede ``old_fact_id`` with a corrected fact linked by ``provenance.parent_ids``."""
    clean_content = " ".join(str(new_content or "").split()).strip(" .。")
    if not clean_content:
        return None, "invalid_content"
    facts = memory.setdefault("facts", [])
    target = next((f for f in facts if isinstance(f, dict) and str(f.get("id") or "") == old_fact_id), None)
    if target is None:
        return None, "not_found"
    if str(target.get("owner") or "") != actor:
        return None, "forbidden"

    now = _now_iso()
    new_id = uuid4().hex
    cutoff = str(valid_until or now).strip()
    target["status"] = "superseded"
    target["valid_until"] = cutoff
    target["superseded_by"] = new_id
    target["updatedAt"] = now
    target["asset_version"] = int(target.get("asset_version") or 1) + 1

    old_prov = target.get("provenance") if isinstance(target.get("provenance"), dict) else {}
    in_prov = provenance if isinstance(provenance, dict) else {}
    parent_ids = _clean_ids([*(old_prov.get("parent_ids") or []), old_fact_id, *(in_prov.get("parent_ids") or [])])
    new_domain = infer_memory_domain(
        clean_content,
        str(target.get("category") or ""),
        memory_domain if memory_domain is not None else str(target.get("memory_domain") or ""),
    )
    new_perms = normalize_fact_permissions(
        permissions if permissions is not None else target.get("permissions"),
        visibility=str(target.get("visibility") or "private"),
        team_id=str(target.get("team_id") or ""),
        allowed_users=target.get("allowed_users"),
        allowed_roles=target.get("allowed_roles"),
    )
    new_fact: dict[str, Any] = {
        **target,
        "id": new_id,
        "content": clean_content,
        "title": clean_content[:80],
        "memory_domain": new_domain,
        "permissions": new_perms,
        "status": "active",
        "superseded_by": "",
        "valid_from": cutoff,
        "valid_until": "",
        "createdAt": now,
        "updatedAt": now,
        "asset_version": int(target.get("asset_version") or 1) + 1,
        "provenance": {
            "source_type": str(in_prov.get("source_type") or "correction"),
            "source_id": str(in_prov.get("source_id") or old_fact_id),
            "source_uri": str(in_prov.get("source_uri") or old_prov.get("source_uri") or ""),
            "captured_at": str(in_prov.get("captured_at") or now),
            "parent_ids": parent_ids,
            "evidence": str(in_prov.get("evidence") or reason or "user_correction"),
        },
    }
    facts.append(new_fact)
    memory["lastUpdated"] = now
    return new_fact, "ok"


def apply_fact_permissions(
    fact: dict[str, Any],
    *,
    actor: str,
    permissions: dict[str, Any],
    visibility: str | None = None,
    owner_person_id: str | None = None,
) -> tuple[dict[str, Any] | None, str]:
    """Update 3D consent flags (and optional visibility/owner_person_id) for a fact owner."""
    if str(fact.get("owner") or "") != actor:
        return None, "forbidden"
    if visibility is not None:
        vis = str(visibility).strip().lower()
        if vis in {"private", "team", "restricted", "agent"}:
            fact["visibility"] = vis
    if owner_person_id is not None:
        fact["owner_person_id"] = " ".join(str(owner_person_id).split()).strip()[:120]
    existing = fact.get("permissions") if isinstance(fact.get("permissions"), dict) else {}
    merged = {**existing, **permissions}
    fact["permissions"] = normalize_fact_permissions(
        merged,
        visibility=str(fact.get("visibility") or "private"),
        team_id=str(fact.get("team_id") or ""),
        allowed_users=fact.get("allowed_users"),
        allowed_roles=fact.get("allowed_roles"),
    )
    fact["asset_version"] = int(fact.get("asset_version") or 1) + 1
    fact["updatedAt"] = _now_iso()
    return fact, "ok"


def summarize_memory_domains(
    facts: list[dict[str, Any]],
    *,
    viewer: Any | None = None,
    surface: str = "personal",
    purpose: str = "member_view",
) -> dict[str, Any]:
    """Return active fact counts grouped by the 6 canonical memory domains."""
    counts: dict[str, int] = {domain: 0 for domain in sorted(MEMORY_DOMAINS)}
    revoked_count = 0
    total = 0
    for fact in facts:
        if not isinstance(fact, dict):
            continue
        if str(fact.get("status") or "active").lower() != "active":
            continue
        perms = normalize_fact_permissions(
            fact.get("permissions"),
            visibility=str(fact.get("visibility") or "private"),
            team_id=str(fact.get("team_id") or ""),
            allowed_users=fact.get("allowed_users"),
            allowed_roles=fact.get("allowed_roles"),
        )
        if perms["revoked"]:
            revoked_count += 1
        decision = evaluate_fact_access(fact, viewer, purpose=purpose, surface=surface)
        if not decision["allowed"]:
            continue
        domain = infer_memory_domain(
            str(fact.get("content") or ""),
            str(fact.get("category") or ""),
            str(fact.get("memory_domain") or ""),
        )
        counts[domain] = counts.get(domain, 0) + 1
        total += 1
    return {"domains": counts, "total": total, "revoked_count": revoked_count}


def resolve_memory_viewer(
    *,
    actor_id: str,
    tenant_id: str = "",
    require_auth: bool = False,
    surface: str = "personal",
    purpose: str = "member_view",
    claimed_person_id: str = "",
    claimed_space_ids: list[str] | tuple[str, ...] | None = None,
) -> Any:
    """Resolve a ``MemoryViewer`` without trusting claimed IDs when auth is required."""
    from runtime.memory.users._user_memory_schema import MemoryViewer

    person_id = ""
    space_ids: frozenset[str] = frozenset()
    roles: frozenset[str] = frozenset()
    is_admin = False
    if require_auth:
        try:
            from runtime.identity import get_default_identity_store

            ctx = get_default_identity_store().resolve_identity_context(
                binding_type="agent_actor",
                external_id=actor_id,
                issuer=tenant_id or "local",
                tenant_id=tenant_id,
                actor_id=actor_id,
            )
            if ctx is not None:
                return ctx.to_memory_viewer(
                    actor_id=actor_id,
                    tenant_id=tenant_id,
                    surface=surface,
                    purpose=purpose,
                )
        except Exception:  # noqa: BLE001 - fall back to strict actor-only viewer
            pass
    else:
        person_id = str(claimed_person_id or "").strip()
        space_ids = frozenset(_clean_ids(claimed_space_ids or ()))
    return MemoryViewer(
        actor_id=actor_id,
        tenant_id=tenant_id,
        team_ids=space_ids,
        roles=roles,
        is_admin=is_admin,
        person_id=person_id,
        space_ids=space_ids,
        surface=surface,
        purpose=purpose,
    )


__all__ = [
    "MEMORY_DOMAINS",
    "apply_fact_correction",
    "apply_fact_permissions",
    "evaluate_fact_access",
    "infer_memory_domain",
    "normalize_fact_permissions",
    "recall_with_citations",
    "resolve_memory_viewer",
    "summarize_memory_domains",
]
