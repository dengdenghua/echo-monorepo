"""Organization API router (阶段一 企业协作 · 组织 API 路由).

Exposes the enterprise-space org tree (``Organization`` / ``Department`` /
``Channel`` · unified Human+Agent members · channel ACL) from
``runtime.workspace`` as HTTP endpoints for the UI / API consumers.

Auth model:
  * org 读操作(组织详情/成员/部门/频道列表) → 调用者必须是该 org 成员,或全局
    admin/operator;非成员一律 404(不暴露组织是否存在)。``GET /api/orgs`` 只列
    调用者所属组织(全局 admin/operator 可看全部)
  * org 写操作(建成员/部门/频道、删部门) → 调用者必须是该 org 的 owner/admin;
    非成员 404
  * owner 级操作(删组织、授予/撤销 owner、修改或移除 owner) → 仅 org owner
  * channel 写操作(ACL 管理) → 调用者必须是该 channel 的 owner/admin 且仍是
    org 成员;授予/撤销 channel owner、修改或移除 channel owner → 仅 channel owner
  * channel 读操作(GET 单频道/频道成员) → 调用者需 ``can_access_channel``
  * org / channel 都不能失去最后一个 owner(store 层 ``LastOwnerError`` → 409)
  * 子资源(部门/成员)按 ``(org_id, 子资源 id)`` 定位,不属于该 org → 404
  * ``require_auth=False`` 且 actor 为 None(本机 loopback 单用户)时:读操作照旧
    开放;写操作仍尽力鉴权(actor 为 None 视为无权限 → 403)
"""

from __future__ import annotations

import logging
from typing import Any

try:
    from fastapi import APIRouter, HTTPException, Request

    FASTAPI_AVAILABLE = True
except ImportError:  # pragma: no cover
    FASTAPI_AVAILABLE = False
    APIRouter = None  # type: ignore[assignment, misc]
    HTTPException = None  # type: ignore[assignment, misc]
    Request = object  # type: ignore[assignment, misc]

from runtime.sensing._fastapi_guard import require_fastapi
from runtime.sensing.gateway._org_extra_routes import register_org_extra_routes
from runtime.workspace import (
    OrgStore,
    append_org_audit_event,
    role_has_channel_admin,
    role_has_org_admin,
)
from runtime.workspace.org_store import LastOwnerError

_LOG = logging.getLogger("echo.sensing.org_router")

# Platform roles that may read any org (never write to one).
_GLOBAL_READ_ROLES = frozenset({"admin", "operator"})


class _OrgAccess:
    """Caller resolution and org/channel role checks shared by the org routes."""

    def __init__(
        self,
        store: Any,
        identity_store: Any,
        require_auth: bool,
        *,
        jwt_secret: str | None,
        jwt_issuer: str | None,
        jwt_audience: str | None,
    ) -> None:
        self._store = store
        self._identity_store = identity_store
        self._require_auth = require_auth
        self._jwt_secret = jwt_secret
        self._jwt_issuer = jwt_issuer
        self._jwt_audience = jwt_audience

    def principal(self, request: Request) -> Any:
        # Shared auth is enforced only when configured: with require_auth the
        # resolver raises 401 instead of returning None, so an anonymous
        # principal only exists in local (loopback single-user) mode.
        try:
            from runtime.safety.auth.principal import resolve_principal

            return resolve_principal(
                request,
                self._identity_store,
                self._require_auth,
                jwt_secret=self._jwt_secret,
                jwt_issuer=self._jwt_issuer,
                jwt_audience=self._jwt_audience,
            )
        except HTTPException:
            raise
        except Exception as exc:  # noqa: BLE001
            if self._require_auth:
                raise HTTPException(401, "auth required") from exc
            return None

    def auth(self, request: Request, *, force: bool = False) -> str | None:
        # Mutations always pass through authorization below; anonymous
        # local-mode mutations reach the org/channel ACL and fail with 403.
        principal = self.principal(request)
        return principal.actor_id if principal is not None else None

    def require_org_reader(self, request: Request, org_id: str) -> None:
        """404 unless the caller may read ``org_id``: an org member, or a
        global admin/operator. Non-members get the same 404 as a missing org so
        org ids cannot be probed. The anonymous local single-user keeps the
        open read access it had before membership checks existed."""
        principal = self.principal(request)
        if self._store.get_organization(org_id) is None:
            raise HTTPException(404, "organization not found")
        if principal is None:
            if self._require_auth:  # pragma: no cover - resolve_principal raises 401
                raise HTTPException(404, "organization not found")
            return
        if principal.roles & _GLOBAL_READ_ROLES:
            return
        if self._store.get_org_member_role(org_id, principal.actor_id) is None:
            raise HTTPException(404, "organization not found")

    def require_org_admin(self, org_id: str, actor: str | None) -> str:
        """403 unless ``actor`` is the org's owner/admin (404 when not a member
        at all). Returns the caller's org role."""
        if actor is None:
            raise HTTPException(403, "org admin required")
        role = self._store.get_org_member_role(org_id, actor)
        if role is None:
            raise HTTPException(404, "organization not found")
        if not role_has_org_admin(role):
            raise HTTPException(403, "org admin required")
        return role

    def require_org_owner(self, org_id: str, actor: str | None) -> None:
        """403 unless ``actor`` is an owner of the org (404 for non-members)."""
        if self.require_org_admin(org_id, actor) != "owner":
            raise HTTPException(403, "org owner required")

    def require_channel_admin(self, channel: Any, actor: str | None) -> str:
        """403 unless ``actor`` is the channel's owner/admin and still belongs
        to the channel's org. Returns the caller's channel role."""
        if actor is None:
            raise HTTPException(403, "channel admin required")
        role = self._store.get_channel_member_role(channel.id, actor)
        if not role_has_channel_admin(role or ""):
            raise HTTPException(403, "channel admin required")
        if self._store.get_org_member_role(channel.org_id, actor) is None:
            raise HTTPException(403, "channel admin required")
        return str(role)


def _register_members_and_departments(
    router: APIRouter, store: Any, access: _OrgAccess, _audit: Any
) -> None:
    _auth = access.auth
    _require_org_reader = access.require_org_reader
    _require_org_admin = access.require_org_admin

    @router.post("/api/orgs/{org_id}/members")
    def add_org_member(
        org_id: str, body: dict[str, Any] | None, request: Request
    ) -> dict[str, Any]:
        actor = _auth(request, force=True)
        if store.get_organization(org_id) is None:
            raise HTTPException(404, "organization not found")
        actor_role = _require_org_admin(org_id, actor)
        payload = body or {}
        member_id = str(payload.get("member_id") or "")
        if not member_id:
            raise HTTPException(400, "member_id is required")
        role = str(payload.get("role") or "member")
        previous_role = store.get_org_member_role(org_id, member_id)
        # Owner is the top role: an admin can neither grant it (incl. to
        # themselves) nor rewrite an existing owner's membership.
        if actor_role != "owner" and "owner" in (role, previous_role):
            raise HTTPException(403, "org owner required")
        try:
            raw_dept = payload.get("department_id")
            member = store.add_org_member(
                org_id,
                member_id,
                kind=str(payload.get("kind") or "agent"),
                role=role,
                display_name=str(payload.get("display_name") or ""),
                department_id=str(raw_dept) if raw_dept else None,
                title=str(payload.get("title") or ""),
            )
        except LastOwnerError as exc:
            raise HTTPException(409, str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        if previous_role is not None and previous_role != role:
            _audit(
                "org_member_role_change",
                actor,
                org_id,
                member_id,
                detail={"kind": member.kind, "before": previous_role, "after": role},
            )
        else:
            _audit(
                "org_member_add",
                actor,
                org_id,
                member_id,
                detail={"kind": member.kind, "role": role},
            )
        return member.to_dict()

    @router.get("/api/orgs/{org_id}/members")
    def list_org_members(org_id: str, request: Request) -> dict[str, Any]:
        _require_org_reader(request, org_id)
        members = store.list_org_members(org_id)
        return {"count": len(members), "members": [m.to_dict() for m in members]}

    @router.delete("/api/orgs/{org_id}/members/{member_id}")
    def remove_org_member(org_id: str, member_id: str, request: Request) -> dict[str, Any]:
        actor = _auth(request, force=True)
        if store.get_organization(org_id) is None:
            raise HTTPException(404, "organization not found")
        actor_role = _require_org_admin(org_id, actor)
        target_role = store.get_org_member_role(org_id, member_id)
        if target_role is None:
            raise HTTPException(404, "member not found")
        if target_role == "owner" and actor_role != "owner":
            raise HTTPException(403, "org owner required")
        try:
            store.remove_org_member(org_id, member_id)
        except LastOwnerError as exc:
            raise HTTPException(409, str(exc)) from exc
        _audit("org_member_remove", actor, org_id, member_id)
        return {"deleted": member_id}

    # ── departments ────────────────────────────────────────────────────────

    @router.post("/api/orgs/{org_id}/departments")
    def create_department(
        org_id: str, body: dict[str, Any] | None, request: Request
    ) -> dict[str, Any]:
        actor = _auth(request, force=True)
        if store.get_organization(org_id) is None:
            raise HTTPException(404, "organization not found")
        _require_org_admin(org_id, actor)
        payload = body or {}
        name = str(payload.get("name") or "")
        if not name.strip():
            raise HTTPException(400, "name is required")
        parent_id = payload.get("parent_id")
        try:
            dept = store.create_department(
                org_id=org_id,
                name=name,
                parent_id=str(parent_id) if parent_id else None,
            )
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        _audit(
            "org_department_create",
            actor,
            org_id,
            dept.id,
            detail={"name": dept.name, "parent_id": dept.parent_id},
        )
        return dept.to_dict()

    @router.get("/api/orgs/{org_id}/departments")
    def list_departments(org_id: str, request: Request) -> dict[str, Any]:
        _require_org_reader(request, org_id)
        depts = store.list_departments(org_id)
        return {"count": len(depts), "departments": [d.to_dict() for d in depts]}

    @router.delete("/api/orgs/{org_id}/departments/{dept_id}")
    def delete_department(org_id: str, dept_id: str, request: Request) -> dict[str, Any]:
        actor = _auth(request, force=True)
        if store.get_organization(org_id) is None:
            raise HTTPException(404, "organization not found")
        _require_org_admin(org_id, actor)
        # Scoped to org_id: admin of one org must not reach another org's
        # department (and its cascaded channels/ACL) by id.
        if not store.delete_department(dept_id, org_id=org_id):
            raise HTTPException(404, "department not found")
        _audit("org_department_delete", actor, org_id, dept_id)
        return {"deleted": dept_id}


def _register_channels(router: APIRouter, store: Any, access: _OrgAccess, _audit: Any) -> None:
    _auth = access.auth
    _require_org_reader = access.require_org_reader
    _require_org_admin = access.require_org_admin
    _require_channel_admin = access.require_channel_admin

    @router.post("/api/orgs/{org_id}/channels")
    def create_channel(
        org_id: str, body: dict[str, Any] | None, request: Request
    ) -> dict[str, Any]:
        actor = _auth(request, force=True)
        if store.get_organization(org_id) is None:
            raise HTTPException(404, "organization not found")
        _require_org_admin(org_id, actor)
        payload = body or {}
        name = str(payload.get("name") or "")
        if not name.strip():
            raise HTTPException(400, "name is required")
        department_id = payload.get("department_id")
        try:
            channel = store.create_channel(
                org_id=org_id,
                name=name,
                kind=str(payload.get("kind") or "channel"),
                department_id=str(department_id) if department_id else None,
            )
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        # The creator (org admin) becomes the channel owner so they can manage
        # the ACL — mirroring create_organization auto-adding its owner.
        if actor is not None:
            store.add_channel_member(channel.id, actor, role="owner", require_org_member=False)
            _audit(
                "channel_member_add",
                actor,
                channel.org_id,
                actor,
                channel_id=channel.id,
                detail={"role": "owner"},
            )
        _audit(
            "org_channel_create",
            actor,
            channel.org_id,
            channel.id,
            detail={"name": channel.name, "kind": channel.kind},
        )
        return channel.to_dict()

    @router.get("/api/orgs/{org_id}/channels")
    def list_channels(org_id: str, request: Request) -> dict[str, Any]:
        _require_org_reader(request, org_id)
        channels = store.list_channels(org_id)
        return {"count": len(channels), "channels": [c.to_dict() for c in channels]}

    # NOTE: /api/channels/mine must be registered before /api/channels/{id}.
    @router.get("/api/channels/mine")
    def list_my_channels(request: Request) -> dict[str, Any]:
        actor = _auth(request)
        if actor is None:
            return {"count": 0, "channels": []}
        channels = store.list_channels_for_user(actor)
        return {"count": len(channels), "channels": [c.to_dict() for c in channels]}

    @router.get("/api/channels/{channel_id}")
    def get_channel(channel_id: str, request: Request) -> dict[str, Any]:
        actor = _auth(request, force=True)
        channel = store.get_channel(channel_id)
        if channel is None:
            raise HTTPException(404, "channel not found")
        if not store.can_access_channel(channel_id, actor or ""):
            raise HTTPException(403, "channel access denied")
        return channel.to_dict()

    @router.delete("/api/channels/{channel_id}")
    def delete_channel(channel_id: str, request: Request) -> dict[str, Any]:
        actor = _auth(request, force=True)
        channel = store.get_channel(channel_id)
        if channel is None:
            raise HTTPException(404, "channel not found")
        _require_channel_admin(channel, actor)
        store.delete_channel(channel_id)
        _audit("org_channel_delete", actor, channel.org_id, channel_id)
        return {"deleted": channel_id}

    # ── channel ACL ────────────────────────────────────────────────────────

    @router.post("/api/channels/{channel_id}/members")
    def add_channel_member(
        channel_id: str, body: dict[str, Any] | None, request: Request
    ) -> dict[str, Any]:
        actor = _auth(request, force=True)
        channel = store.get_channel(channel_id)
        if channel is None:
            raise HTTPException(404, "channel not found")
        actor_role = _require_channel_admin(channel, actor)
        payload = body or {}
        member_id = str(payload.get("member_id") or "")
        if not member_id:
            raise HTTPException(400, "member_id is required")
        role = str(payload.get("role") or "member")
        previous_role = store.get_channel_member_role(channel_id, member_id)
        # Same owner rule as orgs: only a channel owner grants the owner role
        # or rewrites an existing owner's ACL row.
        if actor_role != "owner" and "owner" in (role, previous_role):
            raise HTTPException(403, "channel owner required")
        try:
            member = store.add_channel_member(
                channel_id,
                member_id,
                role=role,
            )
        except LastOwnerError as exc:
            raise HTTPException(409, str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        org_id = channel.org_id
        if previous_role is not None and previous_role != role:
            _audit(
                "channel_member_role_change",
                actor,
                org_id,
                member_id,
                channel_id=channel_id,
                detail={"before": previous_role, "after": role},
            )
        else:
            _audit(
                "channel_member_add",
                actor,
                org_id,
                member_id,
                channel_id=channel_id,
                detail={"role": role},
            )
        return member.to_dict()

    @router.get("/api/channels/{channel_id}/members")
    def list_channel_members(channel_id: str, request: Request) -> dict[str, Any]:
        actor = _auth(request, force=True)
        if store.get_channel(channel_id) is None:
            raise HTTPException(404, "channel not found")
        if not store.can_access_channel(channel_id, actor or ""):
            raise HTTPException(403, "channel access denied")
        members = store.list_channel_members(channel_id)
        return {"count": len(members), "members": [m.to_dict() for m in members]}

    @router.delete("/api/channels/{channel_id}/members/{member_id}")
    def remove_channel_member(channel_id: str, member_id: str, request: Request) -> dict[str, Any]:
        actor = _auth(request, force=True)
        channel = store.get_channel(channel_id)
        if channel is None:
            raise HTTPException(404, "channel not found")
        actor_role = _require_channel_admin(channel, actor)
        target_role = store.get_channel_member_role(channel_id, member_id)
        if target_role is None:
            raise HTTPException(404, "channel member not found")
        if target_role == "owner" and actor_role != "owner":
            raise HTTPException(403, "channel owner required")
        try:
            store.remove_channel_member(channel_id, member_id)
        except LastOwnerError as exc:
            raise HTTPException(409, str(exc)) from exc
        _audit(
            "channel_member_remove",
            actor,
            channel.org_id,
            member_id,
            channel_id=channel_id,
        )
        return {"deleted": member_id}


def create_org_router(
    *,
    org_store: Any = None,
    identity_store: Any = None,
    require_auth: bool = False,
    jwt_secret: str | None = None,
    jwt_issuer: str | None = None,
    jwt_audience: str | None = None,
    audit_chain_path: str | None = None,
    audit_chain_secret: str | None = None,
) -> Any:
    require_fastapi(__name__)

    store: Any = org_store if org_store is not None else OrgStore()
    router = APIRouter(tags=["orgs"])

    def _audit(
        event_type: str,
        actor: str | None,
        org_id: str,
        target: str,
        *,
        channel_id: str = "",
        detail: dict[str, Any] | None = None,
    ) -> dict[str, Any] | None:
        """Append a permission-change event to the HMAC audit chain. Audit
        failures are logged but never block the underlying mutation."""
        try:
            return append_org_audit_event(
                event_type=event_type,
                actor=actor or "",
                org_id=org_id,
                target=target,
                channel_id=channel_id,
                detail=detail,
                audit_chain_path=audit_chain_path,
                audit_chain_secret=audit_chain_secret,
            )
        except Exception as exc:  # noqa: BLE001
            _LOG.warning("org audit append failed for %s: %s", event_type, exc)
            return None

    access = _OrgAccess(
        store,
        identity_store,
        require_auth,
        jwt_secret=jwt_secret,
        jwt_issuer=jwt_issuer,
        jwt_audience=jwt_audience,
    )
    _auth = access.auth
    _require_org_reader = access.require_org_reader

    # ── organizations ──────────────────────────────────────────────────────

    @router.post("/api/orgs")
    def create_org(body: dict[str, Any] | None, request: Request) -> dict[str, Any]:
        actor = _auth(request)
        payload = body or {}
        name = str(payload.get("name") or "")
        # In shared mode ownership is identity, not presentation data. A
        # caller cannot reserve an organization in another actor's name.
        owner_id = str(actor or "") if require_auth else str(payload.get("owner_id") or "")
        if not name.strip():
            raise HTTPException(400, "name is required")
        if not owner_id:
            raise HTTPException(400, "owner_id is required")
        try:
            org = store.create_organization(name=name, owner_id=owner_id)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        _audit(
            "org_create",
            actor or owner_id,
            org.id,
            org.id,
            detail={"name": org.name, "owner_id": owner_id},
        )
        return org.to_dict()

    @router.get("/api/orgs")
    def list_orgs(request: Request) -> dict[str, Any]:
        # Only global admin/operator (or the anonymous local single-user) see
        # every org; everyone else gets the orgs they belong to.
        principal = access.principal(request)
        if principal is None or principal.roles & _GLOBAL_READ_ROLES:
            orgs = store.list_organizations()
        else:
            orgs = store.list_organizations_for_user(principal.actor_id)
        return {"count": len(orgs), "organizations": [o.to_dict() for o in orgs]}

    # NOTE: /api/orgs/mine must be registered before /api/orgs/{org_id}.
    @router.get("/api/orgs/mine")
    def list_my_orgs(request: Request) -> dict[str, Any]:
        actor = _auth(request)
        if actor is None:
            return {"count": 0, "organizations": []}
        orgs = store.list_organizations_for_user(actor)
        return {"count": len(orgs), "organizations": [o.to_dict() for o in orgs]}

    register_org_extra_routes(
        router,
        store=store,
        access=access,
        audit_fn=_audit,
        audit_chain_path=audit_chain_path,
        audit_chain_secret=audit_chain_secret,
    )

    @router.get("/api/orgs/{org_id}")
    def get_org(org_id: str, request: Request) -> dict[str, Any]:
        _require_org_reader(request, org_id)
        org = store.get_organization(org_id)
        if org is None:
            raise HTTPException(404, "organization not found")
        return org.to_dict()

    @router.delete("/api/orgs/{org_id}")
    def delete_org(org_id: str, request: Request) -> dict[str, Any]:
        actor = _auth(request, force=True)
        if store.get_organization(org_id) is None:
            raise HTTPException(404, "organization not found")
        access.require_org_owner(org_id, actor)
        store.delete_organization(org_id)
        _audit("org_delete", actor, org_id, org_id)
        return {"deleted": org_id}

    # ── org members ├───────────────────────────────────────────────────────

    _register_members_and_departments(router, store, access, _audit)

    # ── channels ───────────────────────────────────────────────────────────

    _register_channels(router, store, access, _audit)

    return router


__all__ = ["create_org_router"]
