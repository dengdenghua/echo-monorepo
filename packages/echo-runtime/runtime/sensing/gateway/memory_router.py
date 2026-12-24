"""Local memory compatibility API.

The frontend settings UI talks to ``/api/memory/*``. This router keeps that
HTTP contract thin and delegates all normalization/persistence to
``runtime.memory.users.user_store`` so memory state has one owner.
"""

from __future__ import annotations

import asyncio
from typing import Any

try:
    from fastapi import APIRouter, Depends, HTTPException, Query, Request
    from pydantic import BaseModel, ConfigDict, Field

    FASTAPI_AVAILABLE = True
except ImportError:  # pragma: no cover
    FASTAPI_AVAILABLE = False
    APIRouter = None  # type: ignore[assignment,misc]
    Depends = None  # type: ignore[assignment,misc]
    HTTPException = None  # type: ignore[assignment,misc]
    Query = None  # type: ignore[assignment,misc]
    Request = None  # type: ignore[assignment,misc]
    BaseModel = object  # type: ignore[assignment,misc]
    ConfigDict = None  # type: ignore[assignment,misc]
    Field = None  # type: ignore[assignment,misc]

from runtime.sensing._fastapi_guard import require_fastapi


class _MemoryFactCreateBody(BaseModel):
    if ConfigDict is not None:
        model_config = ConfigDict(extra="allow")
    content: str | None = None
    fact: str | None = None
    category: str | None = None
    confidence: float | int | str | None = None
    source: str | None = None
    scope: str | None = None
    agent_id: str | None = None
    project: str | None = None
    visibility: str | None = None
    team_id: str | None = None
    allowed_users: list[str] | None = None
    allowed_roles: list[str] | None = None
    allowed_agents: list[str] | None = None
    provenance: Any = None
    title: str | None = None
    tags: list[str] | None = None
    pinned: bool | None = None
    memory_type: str | None = None
    memory_domain: str | None = None
    owner_person_id: str | None = None
    permissions: dict[str, Any] | None = None
    valid_until: str | None = None
    resolve_conflicts: bool | None = None


class _MemoryFactUpdateBody(BaseModel):
    if ConfigDict is not None:
        model_config = ConfigDict(extra="allow")
    content: str | None = None
    expected_content: str | None = None
    expected_updated_at: str | None = None
    category: str | None = None
    source: str | None = None
    scope: str | None = None
    agent_id: str | None = None
    project: str | None = None
    title: str | None = None
    asset_type: str | None = None
    layer: str | None = None
    visibility: str | None = None
    status: str | None = None
    team_id: str | None = None
    allowed_users: list[str] | None = None
    allowed_roles: list[str] | None = None
    allowed_agents: list[str] | None = None
    tags: list[str] | None = None
    provenance: Any = None
    confidence: float | int | str | None = None
    pinned: bool | None = None
    memory_type: str | None = None
    memory_domain: str | None = None
    owner_person_id: str | None = None
    permissions: dict[str, Any] | None = None
    valid_until: str | None = None


class _MemoryRetrieveBody(BaseModel):
    if ConfigDict is not None:
        model_config = ConfigDict(extra="allow")
    query: str = ""
    intent: str = "auto"
    token_budget: int = 1500
    l0_budget: int = 300
    limit: int = 12
    agent_id: str | None = None
    project: str | None = None
    record_hits: bool = False


class _MemoryPinBody(BaseModel):
    if ConfigDict is not None:
        model_config = ConfigDict(extra="allow")
    pinned: bool = True


class _MemoryPermissionsBody(BaseModel):
    if ConfigDict is not None:
        model_config = ConfigDict(extra="allow")
    permissions: dict[str, Any]
    visibility: str | None = None
    owner_person_id: str | None = None


class _MemoryCorrectBody(BaseModel):
    if ConfigDict is not None:
        model_config = ConfigDict(extra="allow")
    content: str
    reason: str = ""
    valid_until: str = ""
    memory_domain: str | None = None
    permissions: dict[str, Any] | None = None
    provenance: dict[str, Any] | None = None


class _MemoryTraceableRecallBody(BaseModel):
    if ConfigDict is not None:
        model_config = ConfigDict(extra="allow")
    query: str = ""
    domains: list[str] | None = None
    purpose: str = "ai_reasoning"
    surface: str = "personal"
    as_of: str | None = None
    limit: int = 12
    include_superseded: bool = False
    person_id: str = ""
    space_ids: list[str] | None = None


class _MemorySyncBody(BaseModel):
    if ConfigDict is not None:
        model_config = ConfigDict(extra="allow")
    device_id: str = "echo-mobile"
    cursor: str = ""
    push_facts: list[dict[str, Any]] | None = None
    tombstones: list[str] | None = None


class _MemoryConfigUpdateBody(BaseModel):
    if ConfigDict is not None:
        model_config = ConfigDict(extra="allow")
    enabled: bool | None = None
    auto_capture_enabled: bool | None = None
    injection_enabled: bool | None = None
    storage_path: str | None = None
    debounce_seconds: int | None = None
    max_facts: int | None = None
    fact_confidence_threshold: float | int | str | None = None
    max_injection_tokens: int | None = None


class _MemoryImportBody(BaseModel):
    if ConfigDict is not None:
        model_config = ConfigDict(extra="allow", populate_by_name=True)
    version: str | None = None
    last_updated: str | None = (
        Field(default=None, alias="lastUpdated") if Field is not None else None
    )
    user: Any = None
    history: Any = None
    facts: list[Any] | None = None


def _register_asset_routes(router: APIRouter, _scope: Any, _roles: Any) -> None:
    from runtime.memory import user_store
    from runtime.memory.assets import asset_trace, can_read_asset, fact_to_asset

    @router.get("/api/memory/assets")
    def api_memory_assets(
        request: Request,
        q: str = "",
        asset_type: str = "",
        layer: str = "",
        status: str = "active",
        visibility: str = "",
        team_id: str = "",
        agent_id: str = "",
        roles: str = "",
        limit: int = Query(50, ge=1, le=200),
    ) -> dict[str, Any]:
        """List legacy and new memories through one governed asset contract."""
        query = " ".join(q.split()).casefold()
        role_list = _roles(request, roles)
        assets: list[dict[str, Any]] = []
        for fact in user_store.read_memory(_scope(request)).get("facts", []):
            if not isinstance(fact, dict):
                continue
            asset = fact_to_asset(fact)
            if not can_read_asset(
                asset,
                actor=getattr(request.state, "memory_actor", "local-user"),
                roles=role_list,
                agent_id=agent_id,
                team_id=team_id,
            ):
                continue
            if asset_type and asset.asset_type != asset_type:
                continue
            if layer and asset.layer != layer.upper():
                continue
            if status and asset.status != status:
                continue
            if status == "active" and not user_store.fact_is_current(fact):
                continue
            if visibility and asset.visibility != visibility:
                continue
            haystack = f"{asset.title} {asset.content} {' '.join(asset.tags)}".casefold()
            if (
                query
                and query not in haystack
                and not all(term in haystack for term in query.split())
            ):
                continue
            assets.append(asset.to_dict())
        assets.sort(
            key=lambda item: str(item.get("updated_at") or item.get("created_at") or ""),
            reverse=True,
        )
        return {"items": assets[:limit], "count": min(len(assets), limit)}

    @router.get("/api/memory/assets/{asset_id}/trace")
    def api_memory_asset_trace(
        asset_id: str,
        request: Request,
        team_id: str = "",
        agent_id: str = "",
        roles: str = "",
    ) -> dict[str, Any]:
        role_list = _roles(request, roles)
        for fact in user_store.read_memory(_scope(request)).get("facts", []):
            if not isinstance(fact, dict) or str(fact.get("id")) != asset_id:
                continue
            asset = fact_to_asset(fact)
            if not can_read_asset(
                asset,
                actor=getattr(request.state, "memory_actor", "local-user"),
                roles=role_list,
                agent_id=agent_id,
                team_id=team_id,
            ):
                raise HTTPException(403, "memory asset is not visible to this caller")
            return asset_trace(asset)
        raise HTTPException(404, "memory asset not found")


def _register_fact_routes(router: APIRouter, _scope: Any) -> None:
    from runtime.memory import user_store
    from runtime.memory.assets import fact_to_asset
    from runtime.memory.semantics import MemoryAuthor, fact_origin

    @router.post("/api/memory/facts")
    async def api_memory_add_fact(
        request: Request, payload: _MemoryFactCreateBody
    ) -> dict[str, Any]:
        body = payload.model_dump(exclude_unset=True)
        content = str(body.get("content") or body.get("fact") or "").strip()
        if not content:
            raise HTTPException(400, "content is required")
        try:
            confidence = float(body.get("confidence", 0.8))
        except Exception:
            confidence = 0.8
        created = await asyncio.to_thread(
            user_store.add_fact,
            content,
            category=str(body.get("category") or "context"),
            confidence=confidence,
            source=str(body.get("source") or "manual"),
            scope=str(body.get("scope") or "global"),
            agent_id=str(body.get("agent_id") or "") or None,
            project=str(body.get("project") or "") or None,
            owner=str(getattr(request.state, "memory_actor", "local-user")),
            visibility=str(body.get("visibility") or "private"),
            team_id=str(body.get("team_id") or "") or None,
            allowed_users=body.get("allowed_users"),
            allowed_roles=body.get("allowed_roles"),
            allowed_agents=body.get("allowed_agents"),
            provenance=body.get("provenance"),
            title=str(body.get("title") or "") or None,
            tags=body.get("tags"),
            tenant_scope=_scope(request),
            author=MemoryAuthor.USER,
            pinned=bool(body.get("pinned", False)),
            memory_type=str(body.get("memory_type") or "") or None,
            resolve_conflicts=bool(body.get("resolve_conflicts", True)),
        )
        if created and any(k in body for k in ("memory_domain", "permissions", "owner_person_id", "valid_until")):
            from runtime.memory.users.personal_memory_model import (
                infer_memory_domain,
                normalize_fact_permissions,
            )

            def _apply_extended_fields() -> None:
                with user_store.memory_transaction(_scope(request)):
                    mem = user_store.read_memory(_scope(request))
                    for item in mem.get("facts", []):
                        if str(item.get("id")) != str(created.get("id")):
                            continue
                        item["memory_domain"] = infer_memory_domain(
                            str(item.get("content") or ""),
                            str(item.get("category") or ""),
                            body.get("memory_domain"),
                        )
                        if "owner_person_id" in body:
                            item["owner_person_id"] = str(body.get("owner_person_id") or "").strip()
                        if "valid_until" in body:
                            item["valid_until"] = str(body.get("valid_until") or "").strip()
                        if isinstance(body.get("permissions"), dict):
                            item["permissions"] = normalize_fact_permissions(
                                body["permissions"],
                                visibility=str(item.get("visibility") or "private"),
                                team_id=str(item.get("team_id") or ""),
                                allowed_users=item.get("allowed_users"),
                                allowed_roles=item.get("allowed_roles"),
                            )
                        user_store.write_memory(mem, scope=_scope(request))
                        break

            await asyncio.to_thread(_apply_extended_fields)
        return await asyncio.to_thread(user_store.read_memory, _scope(request))

    @router.post("/api/memory/facts/{fact_id}/permissions")
    def api_memory_update_permissions(
        fact_id: str, request: Request, payload: _MemoryPermissionsBody
    ) -> dict[str, Any]:
        from runtime.memory.users.personal_memory_model import apply_fact_permissions

        actor = str(getattr(request.state, "memory_actor", "local-user"))
        with user_store.memory_transaction(_scope(request)):
            mem = user_store.read_memory(_scope(request))
            target = next((f for f in mem.get("facts", []) if str(f.get("id")) == fact_id), None)
            if target is None:
                raise HTTPException(404, "memory fact not found")
            updated, status_code = apply_fact_permissions(
                target,
                actor=actor,
                permissions=payload.permissions,
                visibility=payload.visibility,
                owner_person_id=payload.owner_person_id,
            )
            if status_code == "forbidden":
                raise HTTPException(403, "only the memory asset owner may update permissions")
            user_store.write_memory(mem, scope=_scope(request))
            return updated or {}

    @router.post("/api/memory/facts/{fact_id}/correct")
    def api_memory_correct_fact(
        fact_id: str, request: Request, payload: _MemoryCorrectBody
    ) -> dict[str, Any]:
        from runtime.memory.users.personal_memory_model import apply_fact_correction

        actor = str(getattr(request.state, "memory_actor", "local-user"))
        with user_store.memory_transaction(_scope(request)):
            mem = user_store.read_memory(_scope(request))
            new_fact, status_code = apply_fact_correction(
                mem,
                fact_id,
                new_content=payload.content,
                actor=actor,
                reason=payload.reason,
                valid_until=payload.valid_until,
                permissions=payload.permissions,
                memory_domain=payload.memory_domain,
                provenance=payload.provenance,
            )
            if status_code == "invalid_content":
                raise HTTPException(400, "content is required")
            if status_code == "forbidden":
                raise HTTPException(403, "only the memory asset owner may correct it")
            if status_code == "not_found" or new_fact is None:
                raise HTTPException(404, "memory fact not found")
            user_store.write_memory(mem, scope=_scope(request))
            return new_fact

    @router.post("/api/memory/facts/{fact_id}/pin")
    async def api_memory_pin_fact(
        fact_id: str, request: Request, payload: _MemoryPinBody
    ) -> dict[str, Any]:
        actor = str(getattr(request.state, "memory_actor", "local-user"))
        updated, status_code = await asyncio.to_thread(
            user_store.toggle_pin_fact,
            fact_id,
            bool(payload.pinned),
            actor=actor,
            scope=_scope(request),
        )
        if status_code == "forbidden":
            raise HTTPException(403, "only the memory asset owner may update it")
        if status_code == "not_found" or updated is None:
            raise HTTPException(404, "memory fact not found")
        return updated

    @router.patch("/api/memory/facts/{fact_id}")
    def api_memory_update_fact(
        fact_id: str, request: Request, payload: _MemoryFactUpdateBody
    ) -> dict[str, Any]:
        with user_store.memory_transaction(_scope(request)):
            return _edit_fact(fact_id, request, payload.model_dump(exclude_unset=True))

    def _edit_fact(fact_id: str, request: Request, body: dict[str, Any]) -> dict[str, Any]:
        memory = user_store.read_memory(_scope(request))
        expected_content = body.get("expected_content")
        expected_updated_at = body.get("expected_updated_at")
        guarded = expected_content is not None or expected_updated_at is not None
        for fact in memory.get("facts", []):
            if str(fact.get("id")) != fact_id:
                continue
            asset = fact_to_asset(fact)
            actor = str(getattr(request.state, "memory_actor", "local-user"))
            if asset.owner != actor:
                raise HTTPException(403, "only the memory asset owner may update it")
            if guarded and (
                not user_store.fact_is_current(fact)
                or (expected_content is not None and expected_content != fact["content"])
                or (expected_updated_at is not None and expected_updated_at != fact["updatedAt"])
            ):
                raise HTTPException(409, "memory fact changed or inactive")
            previous = fact.copy()
            if "content" in body:
                content = str(body.get("content") or "").strip()
                if not content.strip(" .。"):
                    raise HTTPException(400, "content is required")
                fact["content"] = content
            if "pinned" in body:
                fact["pinned"] = bool(body["pinned"])
            if "memory_type" in body:
                fact["memory_type"] = body["memory_type"]
            if "memory_domain" in body:
                fact["memory_domain"] = body["memory_domain"]
            if "owner_person_id" in body:
                fact["owner_person_id"] = str(body.get("owner_person_id") or "").strip()
            if "valid_until" in body:
                fact["valid_until"] = str(body.get("valid_until") or "").strip()
            if "permissions" in body and isinstance(body.get("permissions"), dict):
                fact["permissions"] = body["permissions"]
            for key in ("category", "source", "scope", "agent_id", "project"):
                if key in body:
                    fact[key] = str(body.get(key) or "")
            for key in (
                "title",
                "asset_type",
                "layer",
                "visibility",
                "status",
                "team_id",
            ):
                if key in body:
                    fact[key] = str(body.get(key) or "")
            for key in ("allowed_users", "allowed_roles", "allowed_agents", "tags"):
                if key in body:
                    fact[key] = body.get(key)
            if "provenance" in body:
                fact["provenance"] = body.get("provenance")
            if "confidence" in body:
                try:
                    confidence = float(body.get("confidence") or 0)
                except Exception:
                    confidence = float(fact.get("confidence", 0.8))
                fact["confidence"] = max(0.0, min(1.0, confidence))
            if "content" in body or "category" in body or "scope" in body:
                # An owner's explicit edit is an assertion, not execution proof.
                # Visibility/confidence edits alone do not confirm model notes.
                fact["origin"] = fact_origin(
                    MemoryAuthor.USER,
                    category=str(fact.get("category") or ""),
                    scope=str(fact.get("scope") or "global"),
                )
            fact["asset_version"] = int(fact.get("asset_version") or 1) + 1
            fact["updatedAt"] = user_store.now_iso()
            user_store.refresh_edited_fact(memory, fact, previous, set(body))
            return user_store.save_edited_memory(memory, fact, previous, scope=_scope(request))
        if guarded:
            raise HTTPException(409, "memory fact changed or inactive")
        raise HTTPException(404, "memory fact not found")

    @router.delete("/api/memory/facts/{fact_id}")
    def api_memory_delete_fact(fact_id: str, request: Request) -> dict[str, Any]:
        actor = str(getattr(request.state, "memory_actor", "local-user"))
        memory, status = user_store.delete_fact(fact_id, actor=actor, scope=_scope(request))
        if status == "forbidden":
            raise HTTPException(403, "only the memory asset owner may delete it")
        if memory is None:
            raise HTTPException(404, "memory fact not found")
        return memory


def create_memory_router(
    *,
    identity_store: Any = None,
    require_auth: bool = False,
    jwt_secret: str | None = None,
    jwt_issuer: str | None = None,
    jwt_audience: str | None = None,
) -> Any:
    require_fastapi(__name__)

    from runtime.memory import user_store
    from runtime.memory.users._memory_intelligence import run_memory_benchmark
    from runtime.safety.auth.scope import scope_from_principal

    def _auth_dep(request: Request) -> None:
        from runtime.safety.auth.principal import resolve_principal

        principal = resolve_principal(
            request,
            identity_store,
            require_auth,
            jwt_secret=jwt_secret,
            jwt_issuer=jwt_issuer,
            jwt_audience=jwt_audience,
        )
        request.state.memory_scope = scope_from_principal(principal)
        request.state.memory_actor = principal.actor_id if principal is not None else "local-user"

    def _scope(request: Request) -> Any:
        return getattr(request.state, "memory_scope", None)

    def _roles(request: Request, requested: str) -> list[str]:
        principal = getattr(request.state, "principal", None)
        if require_auth and principal is not None:
            return sorted(principal.roles)
        return [part.strip() for part in requested.split(",") if part.strip()]

    router = APIRouter(tags=["memory"], dependencies=[Depends(_auth_dep)])

    @router.get("/api/memory")
    def api_memory_get(request: Request) -> dict[str, Any]:
        return user_store.read_memory(_scope(request))

    @router.get("/api/memory/status")
    def api_memory_status(request: Request) -> dict[str, Any]:
        return user_store.get_memory_status(scope=_scope(request))

    @router.get("/api/memory/search")
    def api_memory_search(
        request: Request,
        q: str = "",
        limit: int = Query(20, ge=1, le=100),
        intent: str = "auto",
        agent_id: str | None = None,
        project: str | None = None,
    ) -> list[dict[str, Any]]:
        query = " ".join(q.split())
        if not query:
            return []
        has_scope_filter = bool((agent_id or "").strip() or (project or "").strip())
        scored = user_store.search_facts_scored(
            query,
            limit=limit,
            agent_id=agent_id,
            project=project,
            respect_scope=has_scope_filter,
            semantic=True,
            intent=intent,
            include_inactive=False,
            scope=_scope(request),
        )
        return [{**fact, "relevance": round(score, 4)} for score, fact in scored]

    @router.post("/api/memory/retrieve")
    async def api_memory_retrieve(request: Request, payload: _MemoryRetrieveBody) -> dict[str, Any]:
        return await asyncio.to_thread(
            user_store.retrieve_tiered_memory,
            payload.query,
            intent=payload.intent or "auto",
            token_budget=max(0, min(32_000, payload.token_budget)),
            l0_budget=max(0, min(4_000, payload.l0_budget)),
            limit=max(1, min(50, int(payload.limit or 12))),
            agent_id=payload.agent_id,
            project=payload.project,
            scope=_scope(request),
            record_hits=bool(payload.record_hits),
        )

    @router.post("/api/memory/recall-with-citations")
    def api_memory_recall_with_citations(
        request: Request, payload: _MemoryTraceableRecallBody
    ) -> dict[str, Any]:
        from runtime.memory.users.personal_memory_model import (
            recall_with_citations,
            resolve_memory_viewer,
        )

        scope = _scope(request)
        viewer = resolve_memory_viewer(
            actor_id=str(getattr(request.state, "memory_actor", "local-user")),
            tenant_id=scope.tenant_id if scope is not None else "",
            require_auth=require_auth, surface=payload.surface, purpose=payload.purpose,
            claimed_person_id=payload.person_id, claimed_space_ids=payload.space_ids,
        )
        facts = user_store.read_memory(scope).get("facts", [])
        return recall_with_citations(
            facts, payload.query, viewer=viewer, domains=payload.domains,
            purpose=payload.purpose, surface=payload.surface,
            as_of=payload.as_of, limit=payload.limit, include_superseded=payload.include_superseded,
        )

    @router.get("/api/memory/domains")
    def api_memory_domains(
        request: Request, surface: str = "personal", purpose: str = "member_view", person_id: str = "",
    ) -> dict[str, Any]:
        from runtime.memory.users.personal_memory_model import (
            resolve_memory_viewer,
            summarize_memory_domains,
        )

        scope = _scope(request)
        viewer = resolve_memory_viewer(
            actor_id=str(getattr(request.state, "memory_actor", "local-user")),
            tenant_id=scope.tenant_id if scope is not None else "",
            require_auth=require_auth, surface=surface, purpose=purpose, claimed_person_id=person_id,
        )
        return summarize_memory_domains(user_store.read_memory(scope).get("facts", []), viewer=viewer, surface=surface, purpose=purpose)

    @router.post("/api/memory/consolidate")
    async def api_memory_consolidate(request: Request) -> dict[str, Any]:
        return await asyncio.to_thread(
            user_store.consolidate_memory,
            scope=_scope(request),
        )

    @router.get("/api/memory/benchmark")
    @router.post("/api/memory/benchmark/run")
    def api_memory_benchmark() -> dict[str, Any]:
        return run_memory_benchmark()

    @router.post("/api/memory/sync")
    async def api_memory_sync(request: Request, payload: _MemorySyncBody) -> dict[str, Any]:
        actor = str(getattr(request.state, "memory_actor", "local-user"))
        return await asyncio.to_thread(
            user_store.sync_device_memory,
            device_id=payload.device_id,
            cursor=payload.cursor,
            push_facts=payload.push_facts,
            tombstones=payload.tombstones,
            actor=actor,
            scope=_scope(request),
        )

    _register_asset_routes(router, _scope, _roles)

    @router.post("/api/memory/reload")
    def api_memory_reload(request: Request) -> dict[str, Any]:
        return user_store.read_memory(_scope(request))

    @router.delete("/api/memory")
    def api_memory_clear(request: Request) -> dict[str, Any]:
        return user_store.clear_memory(scope=_scope(request))

    _register_fact_routes(router, _scope)

    @router.get("/api/memory/config")
    def api_memory_config(request: Request) -> dict[str, Any]:
        return user_store.read_config(_scope(request))

    @router.put("/api/memory/config")
    async def api_memory_update_config(
        request: Request, payload: _MemoryConfigUpdateBody
    ) -> dict[str, Any]:
        body = payload.model_dump(exclude_unset=True)
        return await asyncio.to_thread(user_store.write_config, body, scope=_scope(request))

    @router.get("/api/memory/export")
    def api_memory_export(request: Request) -> dict[str, Any]:
        return user_store.read_memory(_scope(request))

    @router.post("/api/memory/import")
    async def api_memory_import(request: Request, payload: _MemoryImportBody) -> dict[str, Any]:
        body = payload.model_dump(exclude_unset=True, by_alias=True)
        return await asyncio.to_thread(user_store.write_memory, body, scope=_scope(request))

    return router


__all__ = ["create_memory_router"]
