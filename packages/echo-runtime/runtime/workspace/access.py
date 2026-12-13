"""Canonical tenant and membership checks shared by workspace read surfaces."""

from fastapi import HTTPException

from runtime.platform.io.lease import LeaseStore
from runtime.safety.auth.principal import CurrentPrincipal
from runtime.safety.auth.scope import TenantScope, scope_from_principal
from runtime.workspace.model import Workspace
from runtime.workspace.store import WorkspaceStore


def authorized_workspace(
    store: WorkspaceStore,
    workspace_id: str,
    principal: CurrentPrincipal | None,
    *,
    action: str = "read",
    operator_without_membership: bool = False,
) -> Workspace:
    operator = principal is not None and bool(principal.roles.intersection({"admin", "operator"}))
    scoped = (
        store.with_scope(scope_from_principal(principal, allow_cross_tenant=operator))
        if principal
        else store
    )
    workspace = scoped.get_workspace(workspace_id)
    if workspace is None:
        raise HTTPException(404, "workspace unavailable")
    if principal is None:
        return workspace
    explicit_tenant = any(
        value and not value.startswith("legacy:")
        for value in (workspace.tenant_id, principal.tenant_id)
    )
    if explicit_tenant and workspace.tenant_id != principal.tenant_id and not operator:
        raise HTTPException(404, "workspace unavailable")
    role = scoped.get_member_role(workspace_id, principal.actor_id)
    if role is None and not (operator and operator_without_membership):
        raise HTTPException(404, "workspace unavailable")
    if action == "write" and role not in {"owner", "editor"} and not operator:
        raise HTTPException(
            403,
            {
                "error": "write_requires_editor",
                "workspace_id": workspace_id,
                "user_id": principal.actor_id,
                "role": role,
                "required": ["owner", "editor"],
            },
        )
    if action == "admin" and role != "owner" and not operator:
        raise HTTPException(403, "workspace owner or operator role required")
    return workspace


def workspace_leases(leases: LeaseStore, workspace: Workspace, actor_id: str) -> LeaseStore:
    """After ACL checks, use the workspace tenant even when its owner is an operator.

    An operator scope has cross-tenant access and would insert unscoped leases,
    invisible to the other members. Keep legacy standalone mounts unscoped.
    """
    if not workspace.tenant_id:
        return leases
    return leases.with_scope(TenantScope(tenant_id=workspace.tenant_id, actor_id=actor_id))
