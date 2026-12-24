"""HTTP API for portable Echo Identity (``/api/identity/*``)."""

from __future__ import annotations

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


class _PersonCreateBody(BaseModel):
    if ConfigDict is not None:
        model_config = ConfigDict(extra="allow")
    person_id: str | None = None
    display_name: str
    handle: str = ""
    role_type: str = "adult"
    avatar_uri: str = ""
    metadata: dict[str, Any] | None = None


class _SpaceCreateBody(BaseModel):
    if ConfigDict is not None:
        model_config = ConfigDict(extra="allow")
    space_id: str | None = None
    name: str
    kind: str = "household"
    owner_person_id: str | None = None
    metadata: dict[str, Any] | None = None


class _SpaceMemberBody(BaseModel):
    if ConfigDict is not None:
        model_config = ConfigDict(extra="allow")
    person_id: str
    role: str = "member"
    guardian_person_id: str = ""
    status: str = "active"
    expires_at: str = ""


class _BindingCreateBody(BaseModel):
    if ConfigDict is not None:
        model_config = ConfigDict(extra="allow")
    person_id: str | None = None
    binding_type: str
    external_id: str
    issuer: str = "local"
    label: str = ""
    metadata: dict[str, Any] | None = None


class _IdentityImportBody(BaseModel):
    if ConfigDict is not None:
        model_config = ConfigDict(extra="allow", populate_by_name=True)
    bundle_schema: str = Field(alias="schema") if Field is not None else ""
    person: dict[str, Any]
    spaces: list[dict[str, Any]] | None = None
    memberships: list[dict[str, Any]] | None = None
    bindings: list[dict[str, Any]] | None = None


def create_echo_identity_router(
    *,
    echo_identity_store: Any = None,
    identity_store: Any = None,
    require_auth: bool = False,
    jwt_secret: str | None = None,
    jwt_issuer: str | None = None,
    jwt_audience: str | None = None,
) -> Any:
    """Create the ``/api/identity/*`` router following ``memory_router`` auth semantics."""
    require_fastapi(__name__)

    from runtime.identity import get_default_identity_store
    from runtime.safety.auth.scope import scope_from_principal

    def _store() -> Any:
        return echo_identity_store if echo_identity_store is not None else get_default_identity_store()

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
        request.state.identity_scope = scope_from_principal(principal)
        request.state.identity_actor = principal.actor_id if principal is not None else "local-user"

    def _ensure_me(request: Request) -> Any:
        scope = getattr(request.state, "identity_scope", None)
        actor = str(getattr(request.state, "identity_actor", "local-user") or "local-user")
        tenant_id = scope.tenant_id if scope is not None else ""
        return _store().ensure_personal_identity(actor, tenant_id=tenant_id)

    def _bad_request(exc: ValueError) -> HTTPException:
        return HTTPException(status_code=400, detail=str(exc))

    router = APIRouter(tags=["echo-identity"], dependencies=[Depends(_auth_dep)])

    @router.get("/api/identity/me")
    def api_identity_me(request: Request) -> dict[str, Any]:
        return _ensure_me(request).to_dict()

    @router.post("/api/identity/persons")
    def api_identity_create_person(payload: _PersonCreateBody) -> dict[str, Any]:
        try:
            person = _store().upsert_person(
                person_id=payload.person_id,
                display_name=payload.display_name,
                handle=payload.handle,
                role_type=payload.role_type,
                avatar_uri=payload.avatar_uri,
                metadata=payload.metadata,
            )
            return person.to_dict()
        except ValueError as exc:
            raise _bad_request(exc) from exc

    @router.get("/api/identity/persons")
    def api_identity_list_persons(include_inactive: bool = False) -> dict[str, Any]:
        items = [p.to_dict() for p in _store().list_persons(include_inactive=include_inactive)]
        return {"items": items, "count": len(items)}

    @router.post("/api/identity/spaces")
    def api_identity_create_space(request: Request, payload: _SpaceCreateBody) -> dict[str, Any]:
        me = _ensure_me(request)
        owner_id = (payload.owner_person_id or me.person.person_id).strip()
        try:
            space = _store().create_space(
                space_id=payload.space_id,
                name=payload.name,
                kind=payload.kind,
                owner_person_id=owner_id,
                metadata=payload.metadata,
            )
            return space.to_dict()
        except ValueError as exc:
            raise _bad_request(exc) from exc

    @router.get("/api/identity/spaces")
    def api_identity_list_spaces(person_id: str | None = Query(default=None)) -> dict[str, Any]:
        items = [s.to_dict() for s in _store().list_spaces(person_id=person_id)]
        return {"items": items, "count": len(items)}

    @router.post("/api/identity/spaces/{space_id}/members")
    def api_identity_upsert_member(space_id: str, payload: _SpaceMemberBody) -> dict[str, Any]:
        if _store().get_space(space_id) is None:
            raise HTTPException(status_code=404, detail="space not found")
        try:
            membership = _store().set_membership(
                space_id=space_id,
                person_id=payload.person_id,
                role=payload.role,
                guardian_person_id=payload.guardian_person_id,
                status=payload.status,
                expires_at=payload.expires_at,
            )
            return membership.to_dict()
        except ValueError as exc:
            raise _bad_request(exc) from exc

    @router.delete("/api/identity/spaces/{space_id}/members/{person_id}")
    def api_identity_remove_member(space_id: str, person_id: str) -> dict[str, Any]:
        removed = _store().remove_membership(space_id, person_id)
        if not removed:
            raise HTTPException(status_code=404, detail="membership not found")
        return {"removed": True, "space_id": space_id, "person_id": person_id}

    @router.post("/api/identity/bindings")
    def api_identity_bind(request: Request, payload: _BindingCreateBody) -> dict[str, Any]:
        me = _ensure_me(request)
        person_id = (payload.person_id or me.person.person_id).strip()
        try:
            binding = _store().bind_identity(
                person_id=person_id,
                binding_type=payload.binding_type,
                external_id=payload.external_id,
                issuer=payload.issuer,
                label=payload.label,
                metadata=payload.metadata,
            )
            return binding.to_dict()
        except ValueError as exc:
            raise _bad_request(exc) from exc

    @router.delete("/api/identity/bindings")
    def api_identity_unbind(
        binding_id: str | None = Query(default=None),
        binding_type: str | None = Query(default=None),
        external_id: str | None = Query(default=None),
        issuer: str = Query(default="local"),
    ) -> dict[str, Any]:
        revoked = _store().revoke_binding(
            binding_id=binding_id,
            binding_type=binding_type,
            external_id=external_id,
            issuer=issuer,
        )
        if not revoked:
            raise HTTPException(status_code=404, detail="binding not found")
        return {"revoked": True}

    @router.get("/api/identity/me/export")
    def api_identity_export(request: Request) -> dict[str, Any]:
        me = _ensure_me(request)
        return _store().export_portable_identity(me.person.person_id)

    @router.post("/api/identity/import")
    def api_identity_import(payload: _IdentityImportBody) -> dict[str, Any]:
        try:
            ctx = _store().import_portable_identity(
                payload.model_dump(exclude_none=False, by_alias=True)
            )
            return ctx.to_dict()
        except ValueError as exc:
            raise _bad_request(exc) from exc

    return router


__all__ = ["create_echo_identity_router"]
