"""Local user memory store used by chat and the settings UI.

The store is deliberately simple: a single JSON file under ``data/`` with
manual facts and lightweight text search. It only persists memories that are
explicitly provided by the user or by an API caller.
"""

from __future__ import annotations

import hashlib
import json
import logging
import sqlite3
from collections.abc import Callable
from contextlib import AbstractContextManager
from datetime import UTC, datetime
from functools import wraps
from pathlib import Path
from typing import Any, ParamSpec, TypeVar
from uuid import uuid4

from runtime.memory.semantics import (
    MemoryAuthor,
    fact_origin,
    fact_prompt_text,
    normalize_origin,
)
from runtime.memory.users._memory_intelligence import (
    detect_query_intent,
    estimate_tokens,
    evaluate_write_gate,
    extract_slot_key,
    fact_is_current,
    find_conflicting_fact_ids,
    infer_memory_type,
    prefer_scoped_preferences,
    redact_sensitive_memory_text,
)
from runtime.memory.users._user_memory_schema import (
    MAX_FACT_CONTENT_CHARS as MAX_FACT_CONTENT_CHARS,
)
from runtime.memory.users._user_memory_schema import (
    MAX_LABEL_CHARS,
    MemoryViewer,
    _clean_label,
    _clean_scope_value,
    _clean_string_list,
    _clean_text,
    _coerce_float,
    _coerce_int,
    _fact_in_scope,
    _normalize_choice,
    _normalize_provenance,
    _normalize_scope,
    empty_memory,
    fact_visible_to,
    normalize_memory_config,
    normalize_memory_data,
    now_iso,
)
from runtime.memory.users._user_memory_schema import (
    MAX_SCOPE_VALUE_CHARS as MAX_SCOPE_VALUE_CHARS,
)
from runtime.memory.users._user_memory_schema import (
    MAX_SECTION_SUMMARY_CHARS as MAX_SECTION_SUMMARY_CHARS,
)
from runtime.memory.users._user_memory_schema import (
    _clean_section_summary as _clean_section_summary,
)
from runtime.memory.users._user_memory_schema import (
    _section as _section,
)
from runtime.platform.io import atomic_write_json, path_transaction
from runtime.platform.process.paths import app_paths
from runtime.safety.auth.scope import TenantScope

DEFAULT_MAX_FACTS = 500
HARD_MAX_FACTS = 2_000
DEFAULT_DEBOUNCE_SECONDS = 5
MAX_DEBOUNCE_SECONDS = 3_600
DEFAULT_MAX_INJECTION_TOKENS = 2_000
HARD_MAX_INJECTION_TOKENS = 32_000


def _scope_suffix(scope: TenantScope) -> str:
    return hashlib.sha256(f"{scope.tenant_id}:{scope.actor_id}".encode()).hexdigest()[:32]


def _memory_path(scope: TenantScope | None = None) -> Path:
    base = app_paths().user_memory_path
    if scope is None or scope.allow_cross_tenant:
        return base
    return base.parent / "tenants" / _scope_suffix(scope) / "memory.json"


def _config_path(scope: TenantScope | None = None) -> Path:
    base = app_paths().user_memory_config_path
    if scope is None or scope.allow_cross_tenant:
        return base
    return base.parent / "tenants" / _scope_suffix(scope) / "memory-config.json"


def _vector_cache_path(scope: TenantScope | None = None) -> Path:
    return _memory_path(scope).parent / "user_memory_vectors.json"


def _kg_db_path(scope: TenantScope | None = None) -> Path:
    return _memory_path(scope).parent / "user_memory_kg.db"


def memory_transaction(scope: TenantScope | None = None) -> AbstractContextManager[Path]:
    """Serialize read/modify/write across requests and runtime processes per owner."""
    return path_transaction(_memory_path(scope))


_P = ParamSpec("_P")
_T = TypeVar("_T")


def _serialized(update: Callable[_P, _T]) -> Callable[_P, _T]:
    @wraps(update)
    def transaction(*args: _P.args, **kwargs: _P.kwargs) -> _T:
        # All tenant arguments are keyword-only. add_fact uses scope for the
        # global/project/agent dimension and tenant_scope for the actual file.
        scope = kwargs.get("tenant_scope", kwargs.get("scope"))
        with memory_transaction(scope if isinstance(scope, TenantScope) else None):
            return update(*args, **kwargs)

    return transaction


def invalidate_generated_summaries(memory: dict[str, Any]) -> None:
    """Generated buckets lack source IDs, so retire them on revocation or correction."""
    for group in ("user", "history"):
        for section in memory.get(group, {}).values():
            if normalize_origin(section.get("origin"))["author"] in {"derived", "model"}:
                section.clear()


def read_memory(scope: TenantScope | None = None) -> dict[str, Any]:
    path = _memory_path(scope)
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return empty_memory()
    except (TypeError, ValueError):
        return empty_memory()
    return normalize_memory(raw, scope=scope)


def _purge_withdrawn(
    path: Path, memory: dict[str, Any], withdrawn: list[dict[str, Any]], scope: TenantScope | None
) -> None:
    """Ensure forgotten text is not retained by the rollover file or derived indexes."""
    from ._memory_dense import _content_hash, load_vector_cache
    from ._memory_kg_bridge import forget_fact_ids

    backup = path.with_suffix(path.suffix + ".bak")
    if backup.exists():
        atomic_write_json(backup, memory, keep_backup=False)
    try:
        forget_fact_ids({f["id"] for f in withdrawn}, kg_path=_kg_db_path(scope))
    except sqlite3.Error:
        # Retrieval only scores IDs from the authoritative memory file.
        logging.getLogger(__name__).warning("memory graph purge failed", exc_info=True)
    cache_path = _vector_cache_path(scope)
    hashes = {_content_hash(f["content"]) for f in withdrawn}
    hashes.difference_update(_content_hash(f["content"]) for f in memory["facts"])
    for candidate in (cache_path, cache_path.with_suffix(cache_path.suffix + ".bak")):
        if not candidate.is_file():
            continue
        cache = load_vector_cache(candidate)
        keys = hashes.intersection(cache["vectors"])
        if keys:
            for key in keys:
                cache["vectors"].pop(key)
            atomic_write_json(candidate, cache, keep_backup=False)


@_serialized
def write_memory(
    memory: dict[str, Any],
    *,
    scope: TenantScope | None = None,
    withdrawn: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    normalized = normalize_memory(memory, scope=scope)
    normalized["lastUpdated"] = now_iso()
    path = _memory_path(scope)
    atomic_write_json(path, normalized, keep_backup=not withdrawn)
    if withdrawn:
        _purge_withdrawn(path, normalized, withdrawn, scope)
    return normalized


@_serialized
def clear_memory(*, scope: TenantScope | None = None) -> dict[str, Any]:
    return write_memory(empty_memory(), scope=scope, withdrawn=read_memory(scope)["facts"])


def _apply_correction(memory: dict[str, Any], fact: dict[str, Any]) -> bool:
    """Supersede conflicting facts of the same owner, never downgrade user assertions."""
    if not fact_is_current(fact):
        return True
    candidates = [
        item
        for item in memory["facts"]
        if item["id"] != fact["id"]
        and item["owner"] == fact["owner"]
        and item["tenant_id"] == fact["tenant_id"]
    ]
    conflict_ids = set(
        find_conflicting_fact_ids(
            fact["content"],
            candidates,
            scope=fact["scope"],
            agent_id=fact["agent_id"],
            project=fact["project"],
            new_slot_key=fact["slot_key"],
        )
    )
    if not conflict_ids:
        return True
    conflicts = [item for item in candidates if item["id"] in conflict_ids]
    if fact["origin"]["author"] != "user" and any(
        item["origin"]["author"] == "user" for item in conflicts
    ):
        return False
    for existing in conflicts:
        existing["status"] = "superseded"
        existing["valid_until"] = fact["updatedAt"]
        existing["superseded_by"] = fact["id"]
        existing["updatedAt"] = fact["updatedAt"]
    invalidate_generated_summaries(memory)
    return True


def save_edited_memory(
    memory: dict[str, Any],
    fact: dict[str, Any],
    previous: dict[str, Any],
    *,
    scope: TenantScope | None,
) -> dict[str, Any]:
    """Called in the owning edit transaction after validating the preconditions."""
    if previous["content"] == fact["content"]:
        return write_memory(memory, scope=scope)
    updated = write_memory(memory, withdrawn=[previous], scope=scope)
    if fact_is_current(fact):
        _index_fact(fact, scope)
    return updated


def _index_fact(fact: dict[str, Any], scope: TenantScope | None) -> None:
    try:
        from ._memory_kg_bridge import sync_fact_to_kg

        sync_fact_to_kg(fact, kg_path=_kg_db_path(scope))
    except Exception:  # noqa: BLE001 — KG dual-write must never block memory persistence
        logging.getLogger(__name__).warning("memory graph indexing failed", exc_info=True)


def refresh_edited_fact(
    memory: dict[str, Any], fact: dict[str, Any], previous: dict[str, Any], fields: set[str]
) -> None:
    """Recompute content-derived metadata, preserving explicitly assigned titles."""
    if "content" in fields:
        fact["content"] = _clean_text(fact["content"])
        fact["slot_key"] = extract_slot_key(fact["content"])
        auto_title = _clean_label(previous["content"], fallback="Memory")
        if "title" not in fields and previous["title"] == auto_title:
            fact["title"] = _clean_label(fact["content"], fallback="Memory")
    if "pinned" in fields:
        fact["layer"] = "L0" if fact["pinned"] else "L1"
    elif "layer" in fields:
        fact["pinned"] = fact["layer"].upper() == "L0"
    if "memory_type" not in fields and fields & {"content", "category"}:
        fact["memory_type"] = infer_memory_type(fact["content"], fact["category"])
    if fields & {"content", "scope", "agent_id", "project", "status"}:
        invalidate_generated_summaries(memory)
        # Match on the normalized, persisted scope, not on the raw HTTP inputs.
        normalized = normalize_memory_data({"facts": [fact]}, scope=None, max_facts=1)
        if normalized["facts"]:
            _apply_correction(memory, normalized["facts"][0])


@_serialized
def add_fact(
    content: str,
    *,
    category: str = "profile",
    confidence: float = 0.85,
    source: str = "chat",
    scope: str = "global",
    agent_id: str | None = None,
    project: str | None = None,
    owner: str = "local-user",
    visibility: str = "private",
    team_id: str | None = None,
    allowed_users: list[str] | None = None,
    allowed_roles: list[str] | None = None,
    allowed_agents: list[str] | None = None,
    provenance: dict[str, Any] | None = None,
    title: str | None = None,
    tags: list[str] | None = None,
    tenant_scope: TenantScope | None = None,
    author: MemoryAuthor = MemoryAuthor.UNKNOWN,
    pinned: bool = False,
    memory_type: str | None = None,
    device_id: str = "",
    resolve_conflicts: bool = True,
    enforce_write_gate: bool = False,
) -> dict[str, Any] | None:
    if not read_config(tenant_scope).get("enabled", True):
        return None
    content = _clean_text(content)
    if not content:
        return None
    if enforce_write_gate:
        accepted, _reason = evaluate_write_gate(
            content,
            source=source,
            category=category,
            author=author,
            pinned=pinned,
        )
        if not accepted:
            return None
    memory = read_memory(tenant_scope)
    facts = list(memory.get("facts") or [])
    max_facts = int(read_config(tenant_scope).get("max_facts") or DEFAULT_MAX_FACTS)
    scope = _normalize_scope(scope, agent_id=agent_id, project=project)
    origin = fact_origin(author, category=category, scope=scope)
    clean_agent = _clean_scope_value(agent_id)
    clean_project = _clean_scope_value(project)
    clean_owner = (
        tenant_scope.actor_id if tenant_scope else _clean_scope_value(owner)
    ) or "local-user"
    tenant_id = tenant_scope.tenant_id if tenant_scope else ""
    key = content.casefold()
    for fact in facts:
        if (
            fact_is_current(fact)
            and fact["owner"] == clean_owner
            and fact["tenant_id"] == tenant_id
            and str(fact.get("content") or "").strip().casefold() == key
            and str(fact.get("scope") or "global") == scope
            and str(fact.get("agent_id") or "") == clean_agent
            and str(fact.get("project") or "") == clean_project
            and normalize_origin(fact.get("origin")) == origin
        ):
            return fact

    now = now_iso()
    new_id = uuid4().hex
    slot_key = extract_slot_key(content)
    inferred_type = _normalize_choice(
        memory_type or infer_memory_type(content, category),
        {"semantic", "episodic", "procedural"},
        "semantic",
    )

    is_pinned = bool(pinned)
    fact = {
        "id": new_id,
        "content": content,
        "category": _clean_label(category or "profile", fallback="profile"),
        "confidence": max(0.0, min(1.0, _coerce_float(confidence, 0.85))),
        "createdAt": now,
        "updatedAt": now,
        "valid_from": now,
        "valid_until": "",
        "superseded_by": "",
        "pinned": is_pinned,
        "hit_count": 0,
        "last_recalled_at": "",
        "memory_type": inferred_type,
        "slot_key": slot_key,
        "device_id": _clean_scope_value(device_id),
        "source": _clean_label(source or "chat", fallback="chat"),
        "scope": scope,
        "agent_id": clean_agent,
        "project": clean_project,
        "asset_type": "atom",
        "layer": "L0" if is_pinned else "L1",
        "title": _clean_label(title or content[:MAX_LABEL_CHARS], fallback="Memory"),
        "tags": _clean_string_list(tags or [category]),
        "owner": clean_owner,
        "tenant_id": tenant_id,
        "visibility": _normalize_choice(
            visibility, {"private", "team", "restricted", "agent"}, "private"
        ),
        "status": "active",
        "asset_version": 1,
        "team_id": _clean_scope_value(team_id),
        "allowed_users": _clean_string_list(allowed_users),
        "allowed_roles": _clean_string_list(allowed_roles),
        "allowed_agents": _clean_string_list(allowed_agents),
        "provenance": _normalize_provenance(provenance, fallback_source=source),
        "origin": origin,
    }
    if resolve_conflicts and not _apply_correction(memory, fact):
        return None
    if len(facts) >= max_facts:
        invalidate_generated_summaries(memory)
    memory["facts"] = [*facts, fact][-max_facts:]
    write_memory(memory, scope=tenant_scope)
    _index_fact(fact, tenant_scope)
    return fact


def search_facts_scored(
    query: str,
    *,
    limit: int = 20,
    agent_id: str | None = None,
    project: str | None = None,
    include_global: bool = True,
    respect_scope: bool = True,
    semantic: bool = True,
    intent: str = "auto",
    include_inactive: bool = False,
    scope: TenantScope | None = None,
    viewer: MemoryViewer | None = None,
) -> list[tuple[float, dict[str, Any]]]:
    query = _clean_text(query).casefold()
    if not query:
        return []
    if scope is None and viewer is not None:
        facts_source: list[dict[str, Any]] = _facts_for_viewer(viewer)
    else:
        facts_source = read_memory(scope).get("facts", [])

    candidates: list[dict[str, Any]] = []
    for fact in facts_source:
        if not isinstance(fact, dict):
            continue
        if not include_inactive and not fact_is_current(fact):
            continue
        if viewer is not None and not fact_visible_to(fact, viewer):
            continue
        if respect_scope and not _fact_in_scope(
            fact,
            agent_id=agent_id,
            project=project,
            include_global=include_global,
        ):
            continue
        candidates.append(fact)

    if not candidates:
        return []
    if respect_scope and not include_inactive:
        candidates = prefer_scoped_preferences(candidates)

    from ._memory_dense import score_and_rerank_facts

    kg_ids: set[str] = set()
    if semantic:
        try:
            from ._memory_kg_bridge import kg_1hop_fact_boost

            kg_ids = kg_1hop_fact_boost(query, kg_path=_kg_db_path(scope))
        except Exception:  # noqa: BLE001 — KG lookup optional
            kg_ids = set()

    scored = score_and_rerank_facts(
        query,
        candidates,
        vector_cache_path=_vector_cache_path(scope),
        kg_boost_ids=kg_ids,
        intent=intent,
        semantic=semantic,
    )
    return scored[:limit]


def search_facts(
    query: str,
    *,
    limit: int = 20,
    agent_id: str | None = None,
    project: str | None = None,
    include_global: bool = True,
    semantic: bool = False,
    intent: str = "auto",
    include_inactive: bool = False,
    scope: TenantScope | None = None,
    viewer: MemoryViewer | None = None,
) -> list[dict[str, Any]]:
    return [
        fact
        for _, fact in search_facts_scored(
            query,
            limit=limit,
            agent_id=agent_id,
            project=project,
            include_global=include_global,
            semantic=semantic,
            intent=intent,
            include_inactive=include_inactive,
            scope=scope,
            viewer=viewer,
        )
    ]


@_serialized
def _record_fact_hits(fact_ids: list[str], *, scope: TenantScope | None = None) -> None:
    if not fact_ids:
        return
    id_set = set(fact_ids)
    memory = read_memory(scope)
    changed = False
    now = now_iso()
    for fact in memory.get("facts") or []:
        if not isinstance(fact, dict):
            continue
        if str(fact.get("id") or "") in id_set and fact_is_current(fact):
            fact["hit_count"] = max(0, _coerce_int(fact.get("hit_count"), 0)) + 1
            fact["last_recalled_at"] = now
            changed = True
    if changed:
        write_memory(memory, scope=scope)


def retrieve_tiered_memory(
    query: str,
    *,
    intent: str = "auto",
    token_budget: int = 1500,
    l0_budget: int = 300,
    limit: int = 12,
    agent_id: str | None = None,
    project: str | None = None,
    include_global: bool = True,
    scope: TenantScope | None = None,
    viewer: MemoryViewer | None = None,
    record_hits: bool = False,
) -> dict[str, Any]:
    """Unified L0 (Pinned/Iron Rules) + L1 (Intent-Routed Active) retrieval."""
    resolved_intent = detect_query_intent(query) if intent == "auto" else intent
    if scope is None and viewer is not None:
        facts_source: list[dict[str, Any]] = _facts_for_viewer(viewer)
    else:
        facts_source = read_memory(scope).get("facts", [])

    l0_selected: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    used_l0_tokens = 0

    visible = [
        f
        for f in facts_source
        if isinstance(f, dict)
        and fact_is_current(f)
        and fact_visible_to(f, viewer)
        and _fact_in_scope(f, agent_id=agent_id, project=project, include_global=include_global)
    ]
    for fact in prefer_scoped_preferences(visible):
        if not fact.get("pinned") and fact.get("layer") != "L0":
            continue
        toks = estimate_tokens(fact_prompt_text(fact))
        if used_l0_tokens + toks > min(token_budget, l0_budget) or limit <= 0:
            continue
        l0_selected.append({**fact, "retrieval_tier": "L0", "relevance": 1.0})
        seen_ids.add(str(fact.get("id") or ""))
        used_l0_tokens += toks
        if len(l0_selected) >= limit:
            break

    l1_selected: list[dict[str, Any]] = []
    remaining_budget = max(0, token_budget - used_l0_tokens)
    used_l1_tokens = 0
    if remaining_budget and query.strip() and len(l0_selected) < limit:
        scored_l1 = search_facts_scored(
            query,
            limit=max(limit * 2, 20),
            agent_id=agent_id,
            project=project,
            include_global=include_global,
            semantic=True,
            intent=resolved_intent,
            include_inactive=False,
            scope=scope,
            viewer=viewer,
        )
        for score, fact in scored_l1:
            fid = str(fact.get("id") or "")
            if fid in seen_ids:
                continue
            toks = estimate_tokens(fact_prompt_text(fact))
            if used_l1_tokens + toks > remaining_budget:
                continue
            l1_selected.append({**fact, "retrieval_tier": "L1", "relevance": round(score, 4)})
            seen_ids.add(fid)
            used_l1_tokens += toks
            if len(l0_selected) + len(l1_selected) >= limit:
                break

    combined = [*l0_selected, *l1_selected]
    if record_hits and combined:
        _record_fact_hits([str(f.get("id") or "") for f in combined], scope=scope)

    return {
        "intent": resolved_intent,
        "l0_facts": l0_selected,
        "l1_facts": l1_selected,
        "items": combined,
        "token_estimate": used_l0_tokens + used_l1_tokens,
        "texts": [fact_prompt_text(f) for f in combined if str(f.get("content") or "").strip()],
    }


def relevant_memory_texts(
    query: str,
    *,
    limit: int = 8,
    agent_id: str | None = None,
    project: str | None = None,
    scope: TenantScope | None = None,
    viewer: MemoryViewer | None = None,
    record_hits: bool = False,
) -> list[str]:
    settings = read_config(scope)
    if not settings.get("enabled", True) or not settings.get("injection_enabled", True):
        return []
    max_tokens = int(settings.get("max_injection_tokens", DEFAULT_MAX_INJECTION_TOKENS))
    if max_tokens <= 0:
        return []
    result = retrieve_tiered_memory(
        query,
        intent="auto",
        token_budget=max_tokens,
        l0_budget=min(300, max(120, max_tokens // 4)),
        limit=limit,
        agent_id=agent_id,
        project=project,
        scope=scope,
        viewer=viewer,
        record_hits=record_hits,
    )
    return list(result.get("texts") or [])


@_serialized
def delete_fact(
    fact_id: str, *, actor: str = "local-user", scope: TenantScope | None = None
) -> tuple[dict[str, Any] | None, str]:
    """Forget a single owned fact from either the memory or privacy screen."""
    memory = read_memory(scope)
    for index, fact in enumerate(memory["facts"]):
        if fact["id"] != fact_id:
            continue
        if fact["owner"] != actor:
            return None, "forbidden"
        memory["facts"].pop(index)
        invalidate_generated_summaries(memory)
        return write_memory(memory, scope=scope, withdrawn=[fact]), "ok"
    return None, "not_found"


@_serialized
def toggle_pin_fact(
    fact_id: str,
    pinned: bool,
    *,
    actor: str = "local-user",
    scope: TenantScope | None = None,
) -> tuple[dict[str, Any] | None, str]:
    memory = read_memory(scope)
    now = now_iso()
    for fact in memory.get("facts") or []:
        if str(fact.get("id") or "") != fact_id:
            continue
        if str(fact.get("owner") or "local-user") != actor:
            return None, "forbidden"
        fact["pinned"] = bool(pinned)
        fact["layer"] = "L0" if pinned else "L1"
        fact["asset_version"] = max(1, _coerce_int(fact.get("asset_version"), 1)) + 1
        fact["updatedAt"] = now
        updated = write_memory(memory, scope=scope)
        return updated, "ok"
    return None, "not_found"


@_serialized
def consolidate_memory(
    *,
    scope: TenantScope | None = None,
    stale_days: int = 30,
) -> dict[str, Any]:
    """Run conflict superseding, stale trivial archival, and bucket distillation."""
    from .distill import consolidate_facts, distill_user_memory

    memory = read_memory(scope)
    facts = list(memory.get("facts") or [])
    now_dt = datetime.now(UTC)
    superseded_count, archived_count = consolidate_facts(
        facts, now_dt=now_dt, stale_days=stale_days
    )
    memory["facts"] = facts
    if superseded_count or archived_count:
        invalidate_generated_summaries(memory)
    write_memory(memory, scope=scope)

    distill_result: dict[str, Any] = {"ok": True, "buckets_written": 0, "buckets": []}
    if scope is None or scope.allow_cross_tenant:
        distill_result = distill_user_memory(now=now_dt)

    final_memory = read_memory(scope)
    active_count = sum(
        1 for f in (final_memory.get("facts") or []) if isinstance(f, dict) and fact_is_current(f)
    )
    return {
        "ok": True,
        "superseded_count": superseded_count,
        "archived_count": archived_count,
        "active_count": active_count,
        "buckets_written": int(distill_result.get("buckets_written") or 0),
        "memory": final_memory,
    }


@_serialized
def sync_device_memory(
    *,
    device_id: str,
    cursor: str = "",
    push_facts: list[dict[str, Any]] | None = None,
    tombstones: list[str] | None = None,
    actor: str = "local-user",
    scope: TenantScope | None = None,
) -> dict[str, Any]:
    """Incremental bi-directional sync between edge devices (e.g. echo-mobile) and runtime."""
    clean_device = _clean_scope_value(device_id) or "unknown-device"
    accepted = 0
    redacted_count = 0
    rejected_count = 0

    for item in push_facts or []:
        if not isinstance(item, dict):
            continue
        raw_text = _clean_text(item.get("content") or "")
        if not raw_text:
            rejected_count += 1
            continue
        scrubbed, changed = redact_sensitive_memory_text(raw_text)
        if changed:
            redacted_count += 1
        allow, _reason = evaluate_write_gate(
            scrubbed,
            source="mobile_sync",
            category=str(item.get("category") or "personal"),
            author=MemoryAuthor.USER,
            pinned=bool(item.get("pinned", False)),
        )
        if not allow:
            rejected_count += 1
            continue
        stored = add_fact(
            scrubbed,
            category=str(item.get("category") or "personal"),
            confidence=_coerce_float(item.get("confidence"), 0.85),
            source="mobile_sync",
            scope=str(item.get("scope") or "global"),
            agent_id=item.get("agent_id"),
            project=item.get("project"),
            owner=actor,
            visibility=str(item.get("visibility") or "private"),
            tags=item.get("tags"),
            tenant_scope=scope,
            author=MemoryAuthor.USER,
            pinned=bool(item.get("pinned", False)),
            memory_type=item.get("memory_type"),
            device_id=clean_device,
            resolve_conflicts=True,
            enforce_write_gate=False,
        )
        if stored is not None:
            accepted += 1

    deleted_ids: list[str] = []
    if tombstones:
        tomb_set = {str(x) for x in tombstones if x}
        memory = read_memory(scope)
        next_facts = []
        withdrawn = []
        for fact in memory.get("facts") or []:
            fid = str(fact.get("id") or "")
            if fid in tomb_set and str(fact.get("owner") or actor) == actor:
                deleted_ids.append(fid)
                withdrawn.append(fact)
            else:
                next_facts.append(fact)
        if deleted_ids:
            memory["facts"] = next_facts
            invalidate_generated_summaries(memory)
            write_memory(memory, scope=scope, withdrawn=withdrawn)

    current = read_memory(scope)
    pull_facts: list[dict[str, Any]] = []
    for fact in current.get("facts") or []:
        if not isinstance(fact, dict):
            continue
        updated_at = str(fact.get("updatedAt") or fact.get("createdAt") or "")
        if not cursor or updated_at > cursor:
            pull_facts.append(fact)

    return {
        "ok": True,
        "device_id": clean_device,
        "next_cursor": now_iso(),
        "pushed_accepted": accepted,
        "pushed_redacted": redacted_count,
        "pushed_rejected": rejected_count,
        "deleted_count": len(deleted_ids),
        "pull_facts": pull_facts,
    }


def get_memory_status(scope: TenantScope | None = None) -> dict[str, Any]:
    """Return live counts, embedding/reranker posture, and SQLite KG statistics."""
    from ._memory_dense import memory_embedding_status
    from ._memory_kg_bridge import kg_stats

    facts = [f for f in (read_memory(scope).get("facts") or []) if isinstance(f, dict)]
    active = [f for f in facts if fact_is_current(f)]
    superseded = sum(1 for f in facts if str(f.get("status") or "") == "superseded")
    archived = sum(1 for f in facts if str(f.get("status") or "") == "archived")
    pinned_l0 = sum(
        1 for f in active if bool(f.get("pinned")) or str(f.get("layer") or "L1").upper() == "L0"
    )
    by_type = {"semantic": 0, "episodic": 0, "procedural": 0}
    for f in active:
        mtype = str(f.get("memory_type") or "semantic")
        by_type[mtype if mtype in by_type else "semantic"] += 1

    emb_status = memory_embedding_status(facts, _vector_cache_path(scope))
    try:
        kg_info = kg_stats(_kg_db_path(scope))
    except Exception:  # noqa: BLE001
        kg_info = {"total_triples": 0, "active_triples": 0, "superseded_triples": 0}

    return {
        "version": "2.5",
        "total_facts": len(facts),
        "active_facts": len(active),
        "superseded_facts": superseded,
        "archived_facts": archived,
        "pinned_l0_facts": pinned_l0,
        "by_type": by_type,
        "embedding": emb_status,
        "knowledge_graph": kg_info,
        "mobile_sync_ready": True,
    }


def default_config(scope: TenantScope | None = None) -> dict[str, Any]:
    return {
        "enabled": True,
        "storage_path": str(_memory_path(scope)),
        "auto_capture_enabled": True,
        "debounce_seconds": DEFAULT_DEBOUNCE_SECONDS,
        "max_facts": DEFAULT_MAX_FACTS,
        "fact_confidence_threshold": 0.5,
        "injection_enabled": True,
        "max_injection_tokens": DEFAULT_MAX_INJECTION_TOKENS,
    }


_CONFIG_FIELDS = (
    "enabled",
    "auto_capture_enabled",
    "injection_enabled",
    "debounce_seconds",
    "max_facts",
    "fact_confidence_threshold",
    "max_injection_tokens",
)


def read_config(scope: TenantScope | None = None) -> dict[str, Any]:
    path = _config_path(scope)
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (FileNotFoundError, TypeError, ValueError):
        return default_config(scope)
    if not isinstance(raw, dict):
        return default_config(scope)
    return read_config_from_raw({k: raw[k] for k in _CONFIG_FIELDS if k in raw}, scope=scope)


def write_config(patch: dict[str, Any], *, scope: TenantScope | None = None) -> dict[str, Any]:
    config = read_config(scope)
    config.update({k: patch[k] for k in _CONFIG_FIELDS if k in patch})
    normalized = read_config_from_raw(config, scope=scope)
    atomic_write_json(_config_path(scope), normalized)
    return normalized


def read_config_from_raw(
    raw: dict[str, Any], *, scope: TenantScope | None = None
) -> dict[str, Any]:
    return normalize_memory_config(
        raw,
        defaults=default_config(scope),
        max_debounce_seconds=MAX_DEBOUNCE_SECONDS,
        max_facts=HARD_MAX_FACTS,
        max_injection_tokens=HARD_MAX_INJECTION_TOKENS,
    )


def normalize_memory(raw: Any, *, scope: TenantScope | None = None) -> dict[str, Any]:
    return normalize_memory_data(raw, scope=scope, max_facts=_configured_max_facts(scope))


def _configured_max_facts(scope: TenantScope | None = None) -> int:
    try:
        return int(read_config(scope).get("max_facts") or DEFAULT_MAX_FACTS)
    except (TypeError, ValueError):
        return DEFAULT_MAX_FACTS


def visible_facts_for_viewer(
    viewer: MemoryViewer,
    *,
    limit: int = 50,
    scope: TenantScope | None = None,
) -> list[dict[str, Any]]:
    """查看者可读的全部 fact（无查询词版本，供团队共享上下文注入）。

    按 visibility + tenant + ACL 过滤，返回原 fact dict（调用方决定
    如何投影进提示词）。与 ``search_facts`` 一致：scope 为空时聚合
    读取该租户全部分区。
    """
    source = _facts_for_viewer(viewer) if scope is None else read_memory(scope).get("facts", [])
    facts: list[dict[str, Any]] = []
    for fact in source:
        if not isinstance(fact, dict):
            continue
        if fact_is_current(fact) and fact_visible_to(fact, viewer):
            facts.append(fact)
        if len(facts) >= max(1, limit):
            break
    return facts


def _memory_paths_for_tenant(tenant_id: str) -> list[Path]:
    """该租户涉及的全部记忆文件：默认文件 + ``data/tenants/*`` 分区。

    分区目录名是 ``tenant:actor`` 的哈希，无法从文件名反推租户，因此
    多用户共享读取扫描全部分区、按 fact 自带的 ``tenant_id`` 过滤。
    """
    paths: list[Path] = [app_paths().user_memory_path]
    if not tenant_id:
        return paths
    tenants_dir = app_paths().user_memory_path.parent / "tenants"
    if not tenants_dir.is_dir():
        return paths
    for partition in sorted(tenants_dir.iterdir()):
        if not partition.is_dir():
            continue
        paths.append(partition / "memory.json")
    return paths


def _facts_from_memory_file(path: Path) -> list[dict[str, Any]]:
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, TypeError, ValueError):
        return []
    if not isinstance(raw, dict):
        return []
    return [fact for fact in normalize_memory(raw).get("facts") or [] if isinstance(fact, dict)]


def _facts_for_viewer(viewer: MemoryViewer) -> list[dict[str, Any]]:
    """聚合读取查看者租户下全部记忆 fact（供身份过滤与团队共享注入）。"""
    facts: list[dict[str, Any]] = []
    for path in _memory_paths_for_tenant(viewer.tenant_id):
        for fact in _facts_from_memory_file(path):
            # Legacy local-only facts cannot be attributed to an authenticated tenant.
            tenant_id = str(fact.get("tenant_id") or "").strip()
            if tenant_id != viewer.tenant_id:
                continue
            facts.append(fact)
    return facts
