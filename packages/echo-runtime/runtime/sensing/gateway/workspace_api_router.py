"""Workspace HTTP API · ``/api/workspaces/*``.

Exposes the Workspace entity (mount + membership + file lease) over HTTP.
This is the Phase 2 surface on top of:

  - ``runtime.workspace.WorkspaceStore``        · SQLite persistence
  - ``runtime.sensing.server.mount_backend``    · unified filesystem abstraction
  - ``runtime.platform.io.lease.LeaseStore``    · per-file TTL leases

All endpoints are gated by the ``ui.remote_workspace`` feature flag.
When the flag is off every endpoint returns ``403`` so the router
can be deployed safely behind a gradual rollout.

Workspace payloads go through ``Workspace.to_public_dict``: credentials in
``mount_options`` are returned as ``None`` and listed in ``secrets_set``.
Workspaces have no update route, so a stored credential can only change by
recreating the workspace; an update route must treat a missing or ``None``
credential as "keep the stored value".

Note: this router is distinct from the per-thread
``runtime.sensing.gateway.workspaces_router`` (which exposes thread
output directories). The two share the ``/api/workspaces`` prefix but
this router owns the create / list / members / lease / health
endpoints; the thread router continues to own ``GET /api/workspaces/{thread_id}/outputs``.
"""

from __future__ import annotations

import asyncio
import contextlib
import ipaddress
import os
from collections.abc import Callable, Iterable
from typing import Any
from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field

from runtime.platform.io.lease import (
    FileLease,
    LeaseConflictError,
    LeaseNotFoundError,
    LeaseStore,
)
from runtime.platform.process.invalidation_feed import InvalidationFeed
from runtime.safety.auth.principal import CurrentPrincipal, resolve_principal
from runtime.safety.auth.scope import scope_from_principal
from runtime.safety.auth.url_guard import check_host
from runtime.sensing.server.mount_backend import (
    MountBackendRegistry,
    default_registry,
)
from runtime.workspace import (
    VALID_MEMBER_ROLES,
    VALID_MOUNT_TYPES,
    WorkspaceStore,
)
from runtime.workspace.access import authorized_workspace, workspace_leases
from runtime.workspace.model import Workspace
from runtime.workspace.paths import conflicting_workspace_lease, workspace_relative_path

# ═══════════════════════════════════════════════════════════
# Request bodies
# ═══════════════════════════════════════════════════════════


class CreateWorkspaceBody(BaseModel):
    name: str = Field(min_length=1)
    mount_type: str = Field(min_length=1)
    mount_target: str = Field(min_length=1)
    mount_options: dict[str, Any] = Field(default_factory=dict)
    owner_id: str = Field(min_length=1)


class AddMemberBody(BaseModel):
    member_id: str = Field(min_length=1)
    role: str = Field(default="viewer")


class AcquireLeaseBody(BaseModel):
    file_path: str = Field(min_length=1)
    holder_id: str = Field(min_length=1)
    ttl_seconds: int = Field(default=1800, gt=0)
    kind: str = Field(default="exclusive")


class RenewLeaseBody(BaseModel):
    ttl_seconds: int = Field(default=1800, gt=0)


# ═══════════════════════════════════════════════════════════
# Router factory
# ═══════════════════════════════════════════════════════════


def _require_flag() -> None:
    """Raise 403 unless ``ui.remote_workspace`` is on."""
    from runtime.platform import feature_flags as _ff

    if not _ff.is_on("ui.remote_workspace"):
        raise HTTPException(
            403,
            detail={
                "error": "remote_workspace_disabled",
                "hint": "set feature flag 'ui.remote_workspace' to enable",
            },
        )


# Mount types whose target is a path on the Echo runtime host itself, and
# options that map a workspace onto (or widen it within) the runtime's local
# filesystem.  Only admins/operators may choose these in authenticated mode.
_SERVER_LOCAL_MOUNT_TYPES = frozenset({"local", "nfs"})
_SERVER_MANAGED_MOUNT_OPTIONS = frozenset(
    {
        "filesystem_path",
        "mount_point",
        "allowed_read_roots",
        "allowed_write_roots",
        "identity_file",
        "known_hosts_file",
    }
)


def _requires_server_operator(mount_type: str, mount_options: dict[str, Any]) -> bool:
    return (
        mount_type in _SERVER_LOCAL_MOUNT_TYPES
        or bool(_SERVER_MANAGED_MOUNT_OPTIONS.intersection(mount_options or {}))
        or bool(_host_key_trust_fields(mount_options))
    )


_FALSE_STRINGS = frozenset({"", "0", "false", "no", "off"})


def _host_key_trust_fields(mount_options: dict[str, Any] | None) -> list[str]:
    """SSH options that relax host-key verification (TOFU keys are shared runtime state)."""
    opts = mount_options or {}
    fields: list[str] = []
    tofu = opts.get("trust_on_first_use")
    if tofu is not None and str(tofu).strip().lower() not in _FALSE_STRINGS:
        fields.append("trust_on_first_use")
    if "strict_host_key_checking" in opts and (
        str(opts["strict_host_key_checking"]).strip().lower() in _FALSE_STRINGS
    ):
        fields.append("strict_host_key_checking")
    return fields


# Remote mount types whose probe/connection reaches a network host chosen by
# the caller. Ordinary users must not aim these at the runtime's own network
# (loopback, link-local/cloud metadata, RFC1918/ULA, multicast, unspecified).
_REMOTE_MOUNT_TYPES = frozenset({"webdav", "sftp", "smb", "s3"})
_MOUNT_HOST_OPTION_KEYS = ("host", "hostname", "server")
_MOUNT_URL_OPTION_KEYS = ("base_url", "endpoint_url", "url")
MOUNT_HOST_ALLOWLIST_ENV = "ECHO_WORKSPACE_MOUNT_HOST_ALLOWLIST"
_HostAllowlist = tuple[frozenset[str], tuple[ipaddress.IPv4Network | ipaddress.IPv6Network, ...]]


def _remote_mount_hosts(
    mount_type: str, mount_target: str, mount_options: dict[str, Any] | None
) -> list[str]:
    """Every network host the backend could connect to for this mount."""
    if mount_type not in _REMOTE_MOUNT_TYPES:
        return []
    opts = mount_options or {}
    hosts: list[str] = []
    for key in _MOUNT_HOST_OPTION_KEYS:
        value = opts.get(key)
        if isinstance(value, str) and value.strip():
            hosts.append(value.strip())
    urls = [opts.get(key) for key in _MOUNT_URL_OPTION_KEYS]
    target = str(mount_target or "").strip()
    if "://" in target or target.startswith("//"):
        urls.append(target)
    for raw in urls:
        if not isinstance(raw, str) or not raw.strip():
            continue
        parts = urlsplit(raw.strip())
        if parts.scheme.lower() == "s3":
            continue  # bucket name, not a host: the SDK uses the AWS endpoint
        if not parts.hostname:
            raise ValueError(f"cannot determine the host of mount URL {raw!r}")
        hosts.append(parts.hostname)
    return list(dict.fromkeys(hosts))


def _parse_host_allowlist(entries: Iterable[str] | None) -> _HostAllowlist:
    names: set[str] = set()
    networks: list[ipaddress.IPv4Network | ipaddress.IPv6Network] = []
    for entry in entries or ():
        text = str(entry).strip().strip("[]").lower()
        if not text:
            continue
        try:
            networks.append(ipaddress.ip_network(text, strict=False))
        except ValueError:
            names.add(text.rstrip("."))
    return frozenset(names), tuple(networks)


def _host_allowlisted(host: str, allowlist: _HostAllowlist) -> bool:
    names, networks = allowlist
    text = host.strip().strip("[]").lower().rstrip(".")
    if text in names:
        return True
    try:
        ip = ipaddress.ip_address(text)
    except ValueError:
        return False
    return any(ip.version == net.version and ip in net for net in networks)


def _blocked_mount_host(
    mount_type: str,
    mount_target: str,
    mount_options: dict[str, Any] | None,
    allowlist: _HostAllowlist,
) -> dict[str, Any] | None:
    """Return a 403 detail when any mount host is internal/non-public.

    Hostnames are resolved and *every* returned address is checked, so a
    name with one public and one internal record is rejected.
    """
    try:
        hosts = _remote_mount_hosts(mount_type, mount_target, mount_options)
    except ValueError as exc:
        return {"error": "mount_host_invalid", "detail": str(exc)}
    for host in hosts:
        if _host_allowlisted(host, allowlist):
            continue
        verdict = check_host(host)
        if not verdict.allow:
            return {
                "error": "mount_host_blocked",
                "mount_type": mount_type,
                "host": host,
                "reason": verdict.reason,
                "hint": (
                    "remote mounts must point at a public host; ask an admin/operator "
                    "to create this mount or to add the host to "
                    f"{MOUNT_HOST_ALLOWLIST_ENV}"
                ),
            }
    return None


def create_workspace_api_router(
    *,
    workspace_store: WorkspaceStore | None = None,
    lease_store: LeaseStore | None = None,
    file_updates: InvalidationFeed | None = None,
    registry: MountBackendRegistry | None = None,
    identity_store: Any = None,
    require_auth: bool = False,
    jwt_secret: str | None = None,
    jwt_issuer: str | None = None,
    jwt_audience: str | None = None,
    mount_host_allowlist: Iterable[str] | None = None,
) -> APIRouter:
    """Create the ``/api/workspaces/*`` router for the Workspace entity.

    ``workspace_store`` and ``lease_store`` default to the standard
    on-disk locations; tests pass a ``tmp_path``-backed pair.
    ``registry`` defaults to the shared ``default_registry`` so backend
    instances are cached across requests.
    ``mount_host_allowlist`` (default: comma-separated
    ``ECHO_WORKSPACE_MOUNT_HOST_ALLOWLIST``) lists hostnames or IP/CIDR
    literals that ordinary users may mount even though they are internal.
    """
    if mount_host_allowlist is None:
        mount_host_allowlist = os.environ.get(MOUNT_HOST_ALLOWLIST_ENV, "").split(",")
    host_allowlist = _parse_host_allowlist(mount_host_allowlist)
    store = workspace_store or WorkspaceStore()
    leases = lease_store or LeaseStore()
    backend_registry = registry or default_registry

    def _principal(request: Request) -> CurrentPrincipal | None:
        principal = resolve_principal(
            request,
            identity_store,
            require_auth,
            jwt_secret=jwt_secret,
            jwt_issuer=jwt_issuer,
            jwt_audience=jwt_audience,
        )
        if principal is not None:
            request.state.workspace_principal = principal
        return principal

    def _auth(request: Request) -> None:
        _principal(request)

    def _auth_dep(request: Request) -> None:
        _auth(
            request
        )  # AUTH-OK: actor-agnostic; _auth caches the principal consumed by _scoped_store

    def _scoped_store(request: Request) -> WorkspaceStore:
        principal = _principal(request)
        if principal is None:
            return store
        return store.with_scope(
            scope_from_principal(
                principal,
                allow_cross_tenant=bool(principal.roles.intersection({"admin", "operator"})),
            )
        )

    def _workspace_access(
        request: Request,
        workspace_id: str,
        *,
        action: str = "read",
    ) -> tuple[Workspace, CurrentPrincipal | None]:
        """Load a workspace, then authorize against its persisted ACL."""
        principal = _principal(request)
        return authorized_workspace(store, workspace_id, principal, action=action), principal

    def _bad_request(exc: ValueError) -> HTTPException:
        return HTTPException(400, str(exc))

    def _network_restricted(principal: CurrentPrincipal | None) -> bool:
        return require_auth and (
            principal is None or not principal.roles.intersection({"admin", "operator"})
        )

    async def _require_public_mount_host(
        mount_type: str, mount_target: str, mount_options: dict[str, Any]
    ) -> None:
        detail = await asyncio.to_thread(
            _blocked_mount_host, mount_type, mount_target, mount_options, host_allowlist
        )
        if detail is not None:
            raise HTTPException(403, detail)

    async def _test_connection(
        mount_type: str,
        mount_target: str,
        mount_options: dict[str, Any],
    ) -> tuple[bool, str]:
        """Probe the mount; returns (ok, detail)."""
        try:
            backend = backend_registry.get_backend(
                "__workspace_probe__",
                mount_type,
                mount_target,
                mount_options,
            )
        except KeyError as exc:
            return False, str(exc)
        except Exception as exc:  # noqa: BLE001 — backend constructor failure
            return False, f"backend init failed: {exc}"
        try:
            ok = await backend.test_connection()
        except Exception as exc:  # noqa: BLE001 — probe must not raise
            return False, f"test_connection raised: {exc}"
        return ok, "" if ok else "mount unreachable"

    def _notify(workspace_id: str) -> None:
        if file_updates is not None:
            file_updates.notify(workspace_id)

    router = APIRouter(tags=["workspace-api"])
    ctx = {
        "store": store,
        "leases": leases,
        "backend_registry": backend_registry,
        "auth_dep": _auth_dep,
        "principal": _principal,
        "scoped_store": _scoped_store,
        "workspace_access": _workspace_access,
        "network_restricted": _network_restricted,
        "require_public_mount_host": _require_public_mount_host,
        "test_connection": _test_connection,
        "notify": _notify,
        "require_auth": require_auth,
    }
    _register_workspace_crud_routes(router, ctx)
    _register_lease_routes(router, leases, _auth_dep, _principal, store, _notify)
    _register_workspace_health_routes(router, ctx)
    return router


def _register_workspace_crud_routes(router: APIRouter, ctx: dict[str, Any]) -> None:
    store = ctx["store"]
    backend_registry = ctx["backend_registry"]
    _auth_dep = ctx["auth_dep"]
    _principal = ctx["principal"]
    _scoped_store = ctx["scoped_store"]
    _workspace_access = ctx["workspace_access"]
    _network_restricted = ctx["network_restricted"]
    _require_public_mount_host = ctx["require_public_mount_host"]
    _test_connection = ctx["test_connection"]
    _notify = ctx["notify"]
    require_auth = ctx["require_auth"]

    @router.post("/api/workspaces", dependencies=[Depends(_auth_dep)])
    async def create_workspace(request: Request, body: CreateWorkspaceBody) -> dict[str, Any]:
        """Create a workspace. The mount must be reachable first."""
        _require_flag()
        principal = _principal(request)
        owner_id = body.owner_id
        if principal is not None:
            if body.owner_id != principal.actor_id:
                raise HTTPException(403, "owner_id must match the authenticated actor")
            owner_id = principal.actor_id
        if body.mount_type not in VALID_MOUNT_TYPES:
            raise HTTPException(
                400,
                f"invalid mount_type {body.mount_type!r}; "
                f"expected one of {sorted(VALID_MOUNT_TYPES)}",
            )
        if (
            require_auth
            and _requires_server_operator(body.mount_type, body.mount_options)
            and (principal is None or not principal.roles.intersection({"admin", "operator"}))
        ):
            raise HTTPException(403, "admin or operator role required for server-local mounts")
        if _network_restricted(principal):
            await _require_public_mount_host(body.mount_type, body.mount_target, body.mount_options)
        ok, detail = await _test_connection(body.mount_type, body.mount_target, body.mount_options)
        if not ok:
            raise HTTPException(
                400,
                {
                    "error": "mount_unreachable",
                    "mount_type": body.mount_type,
                    "mount_target": body.mount_target,
                    "detail": detail,
                },
            )
        try:
            ws = _scoped_store(request).create_workspace(
                name=body.name,
                mount_type=body.mount_type,
                mount_target=body.mount_target,
                mount_options=body.mount_options,
                owner_id=owner_id,
                tenant_id=principal.tenant_id if principal is not None else "",
            )
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        with contextlib.suppress(Exception):  # noqa: BLE001 — pre-warm is best-effort
            backend_registry.get_or_create(ws.id, ws.mount_type, ws.mount_target, ws.mount_options)
        return {"workspace": ws.to_public_dict()}

    @router.get("/api/workspaces", dependencies=[Depends(_auth_dep)])
    def list_workspaces(
        request: Request,
        user_id: str = Query(default=""),
    ) -> dict[str, Any]:
        """List workspaces accessible to ``user_id``."""
        _require_flag()
        principal = _principal(request)
        if principal is not None:
            if user_id and user_id != principal.actor_id:
                raise HTTPException(403, "user_id must match the authenticated actor")
            workspaces = _scoped_store(request).list_workspaces_for_user(
                principal.actor_id,
                tenant_id=(
                    principal.tenant_id if not principal.tenant_id.startswith("legacy:") else None
                ),
            )
        else:
            workspaces = (
                store.list_workspaces_for_user(user_id) if user_id else store.list_workspaces()
            )
        return {"workspaces": [ws.to_public_dict() for ws in workspaces]}

    @router.get(
        "/api/workspaces/{workspace_id}",
        dependencies=[Depends(_auth_dep)],
    )
    def get_workspace(request: Request, workspace_id: str) -> dict[str, Any]:
        """Get a single workspace by id."""
        _require_flag()
        ws, _ = _workspace_access(request, workspace_id)
        return {"workspace": ws.to_public_dict()}

    @router.delete(
        "/api/workspaces/{workspace_id}",
        dependencies=[Depends(_auth_dep)],
    )
    def delete_workspace(request: Request, workspace_id: str) -> dict[str, Any]:
        """Delete a workspace. Cascades to members."""
        _require_flag()
        _workspace_access(request, workspace_id, action="admin")
        _scoped_store(request).delete_workspace(workspace_id)
        backend_registry.invalidate(workspace_id)
        _notify(workspace_id)
        return {"ok": True, "workspace_id": workspace_id}

    @router.get(
        "/api/workspaces/{workspace_id}/members",
        dependencies=[Depends(_auth_dep)],
    )
    def list_members(request: Request, workspace_id: str) -> dict[str, Any]:
        _require_flag()
        _workspace_access(request, workspace_id)
        members = _scoped_store(request).list_members(workspace_id)
        return {"members": [m.to_dict() for m in members]}

    @router.post(
        "/api/workspaces/{workspace_id}/members",
        dependencies=[Depends(_auth_dep)],
    )
    def add_member(request: Request, workspace_id: str, body: AddMemberBody) -> dict[str, Any]:
        _require_flag()
        _workspace_access(request, workspace_id, action="admin")
        if body.role not in VALID_MEMBER_ROLES:
            raise HTTPException(
                400,
                f"invalid role {body.role!r}; expected one of {sorted(VALID_MEMBER_ROLES)}",
            )
        try:
            member = _scoped_store(request).add_member(workspace_id, body.member_id, role=body.role)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        _notify(workspace_id)
        return {"member": member.to_dict()}

    @router.delete(
        "/api/workspaces/{workspace_id}/members/{member_id}",
        dependencies=[Depends(_auth_dep)],
    )
    def remove_member(request: Request, workspace_id: str, member_id: str) -> dict[str, Any]:
        _require_flag()
        _workspace_access(request, workspace_id, action="admin")
        removed = _scoped_store(request).remove_member(workspace_id, member_id)
        if not removed:
            raise HTTPException(
                404,
                f"member {member_id!r} not in workspace {workspace_id!r}",
            )
        _notify(workspace_id)
        return {"ok": True, "member_id": member_id}


def _register_workspace_health_routes(router: APIRouter, ctx: dict[str, Any]) -> None:
    backend_registry = ctx["backend_registry"]
    _auth_dep = ctx["auth_dep"]
    _workspace_access = ctx["workspace_access"]
    _network_restricted = ctx["network_restricted"]
    _require_public_mount_host = ctx["require_public_mount_host"]

    @router.get(
        "/api/workspaces/{workspace_id}/execution-directory",
        dependencies=[Depends(_auth_dep)],
    )
    async def get_execution_directory(request: Request, workspace_id: str) -> dict[str, Any]:
        """Resolve the directory on this backend, subject to existing workspace ACLs."""
        import asyncio

        from runtime.workspace.execution_directory import execution_directory

        _require_flag()
        ws, _ = _workspace_access(request, workspace_id, action="write")
        return await asyncio.to_thread(execution_directory, ws)

    @router.post(
        "/api/workspaces/{workspace_id}/health",
        dependencies=[Depends(_auth_dep)],
    )
    async def health(request: Request, workspace_id: str) -> dict[str, Any]:
        """Re-probe the workspace's mount connection."""
        _require_flag()
        ws, principal = _workspace_access(request, workspace_id)
        if _network_restricted(principal):
            await _require_public_mount_host(ws.mount_type, ws.mount_target, ws.mount_options)
        try:
            backend = backend_registry.get_or_create(
                ws.id, ws.mount_type, ws.mount_target, ws.mount_options
            )
        except KeyError as exc:
            raise HTTPException(
                500,
                f"backend for mount_type {ws.mount_type!r} not registered: {exc}",
            ) from exc
        except Exception as exc:  # noqa: BLE001 — backend init failure
            raise HTTPException(
                500,
                f"backend init failed: {exc}",
            ) from exc
        try:
            ok = await backend.test_connection()
        except Exception as exc:  # noqa: BLE001 — probe must not raise
            return {
                "workspace_id": workspace_id,
                "ok": False,
                "detail": f"test_connection raised: {exc}",
            }
        return {
            "workspace_id": workspace_id,
            "ok": ok,
            "detail": "" if ok else "mount unreachable",
        }


def _register_lease_routes(
    router: APIRouter,
    leases: LeaseStore,
    _auth_dep: Callable[[Request], None],
    resolve: Callable[[Request], CurrentPrincipal | None],
    store: WorkspaceStore,
    notify: Callable[[str], None],
) -> None:
    def _access(
        request: Request, workspace_id: str, *, action: str
    ) -> tuple[LeaseStore, CurrentPrincipal | None]:
        _require_flag()
        principal = resolve(request)
        ws = authorized_workspace(store, workspace_id, principal, action=action)
        actor = principal.actor_id if principal is not None else ""
        return workspace_leases(leases, ws, actor), principal

    def _require_holder(
        scoped: LeaseStore,
        workspace_id: str,
        lease_id: str,
        principal: CurrentPrincipal | None,
    ) -> None:
        active = scoped.list_active(workspace_id)
        lease = next((item for item in active if item.lease_id == lease_id), None)
        if lease is None:
            raise HTTPException(404, "lease not found")
        if (
            principal is not None
            and lease.holder_id != principal.actor_id
            and not principal.roles.intersection({"admin", "operator"})
        ):
            raise HTTPException(403, "lease holder or operator role required")

    @router.post(
        "/api/workspaces/{workspace_id}/lease/{lease_id}/takeover",
        dependencies=[Depends(_auth_dep)],
    )
    def request_lease_takeover(
        request: Request, workspace_id: str, lease_id: str
    ) -> dict[str, Any]:
        """Ask the current editor to release a lease, without changing ownership."""
        scoped, principal = _access(request, workspace_id, action="write")
        if principal is None:
            raise HTTPException(401, "requesting a takeover requires authentication")
        try:
            lease = scoped.request_takeover(workspace_id, lease_id, principal.actor_id)
        except LeaseNotFoundError as exc:
            raise HTTPException(404, "lease not found") from exc
        except LeaseConflictError as exc:
            raise HTTPException(409, {"error": "takeover_pending"}) from exc
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        notify(workspace_id)
        return {"lease": _lease_dict(lease)}

    @router.post(
        "/api/workspaces/{workspace_id}/lease",
        dependencies=[Depends(_auth_dep)],
    )
    def acquire_lease(
        request: Request, workspace_id: str, body: AcquireLeaseBody
    ) -> dict[str, Any]:
        scoped, principal = _access(request, workspace_id, action="write")
        holder_id = body.holder_id
        if principal is not None:
            if body.holder_id != principal.actor_id:
                raise HTTPException(403, "holder_id must match the authenticated actor")
            holder_id = principal.actor_id
        try:
            file_path = workspace_relative_path(body.file_path)
            if not file_path:
                raise ValueError("file path required")
            conflict = conflicting_workspace_lease(
                scoped, workspace_id, file_path, holder_id, legacy_store=leases
            )
            if conflict is not None:
                raise LeaseConflictError(conflict)
            lease = scoped.acquire(
                workspace_id=workspace_id,
                file_path=file_path,
                holder_id=holder_id,
                ttl_seconds=body.ttl_seconds,
                kind=body.kind,
            )
        except LeaseConflictError as exc:
            raise HTTPException(
                409,
                {
                    "error": "lease_conflict",
                    "conflict": _lease_dict(exc.lease),
                    "holder_id": exc.lease.holder_id,
                    "file_path": exc.lease.file_path,
                    "expires_at": exc.lease.expires_at,
                },
            ) from exc
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        notify(workspace_id)
        return {"lease": _lease_dict(lease)}

    @router.delete(
        "/api/workspaces/{workspace_id}/lease/{lease_id}",
        dependencies=[Depends(_auth_dep)],
    )
    def release_lease(request: Request, workspace_id: str, lease_id: str) -> dict[str, Any]:
        scoped, principal = _access(request, workspace_id, action="write")
        _require_holder(scoped, workspace_id, lease_id, principal)
        released = scoped.release(lease_id)
        if not released:
            raise HTTPException(404, f"lease {lease_id!r} not found")
        notify(workspace_id)
        return {"ok": True, "lease_id": lease_id}

    @router.post(
        "/api/workspaces/{workspace_id}/lease/{lease_id}/renew",
        dependencies=[Depends(_auth_dep)],
    )
    def renew_lease(
        request: Request,
        workspace_id: str,
        lease_id: str,
        body: RenewLeaseBody,
    ) -> dict[str, Any]:
        scoped, principal = _access(request, workspace_id, action="write")
        _require_holder(scoped, workspace_id, lease_id, principal)
        try:
            lease = scoped.renew(lease_id, ttl_seconds=body.ttl_seconds)
        except LeaseNotFoundError as exc:
            raise HTTPException(404, str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        notify(workspace_id)
        return {"lease": _lease_dict(lease)}

    @router.get(
        "/api/workspaces/{workspace_id}/leases",
        dependencies=[Depends(_auth_dep)],
    )
    def list_leases(request: Request, workspace_id: str) -> dict[str, Any]:
        scoped, _ = _access(request, workspace_id, action="read")
        active = scoped.list_active(workspace_id=workspace_id)
        return {"leases": [_lease_dict(lease) for lease in active]}


def _lease_dict(lease: FileLease) -> dict[str, Any]:
    from dataclasses import asdict

    return asdict(lease)


def register_workspace_api_router(app: Any, **kwargs: Any) -> APIRouter:
    """Build the router and attach it to ``app``.

    Convenience helper for callers that don't use ``include_router``.
    """
    router = create_workspace_api_router(**kwargs)
    app.include_router(router)
    return router


__all__ = [
    "create_workspace_api_router",
    "register_workspace_api_router",
]
