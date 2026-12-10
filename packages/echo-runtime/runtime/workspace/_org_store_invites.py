"""Invitation token persistence mixin for OrgStore."""

from __future__ import annotations

import secrets
import time
from typing import Any

from runtime.workspace.org import VALID_ORG_ROLES, Organization, OrgInvite, OrgMember


def _invite_from_row(row: tuple[Any, ...]) -> OrgInvite:
    dept = row[2]
    return OrgInvite(
        token=str(row[0]),
        org_id=str(row[1]),
        department_id=str(dept) if dept else None,
        role=str(row[3]) if str(row[3]) in VALID_ORG_ROLES else "member",
        created_by=str(row[4]),
        max_uses=int(row[5]),
        uses=int(row[6]),
        expires_at=float(row[7]),
        revoked=bool(row[8]),
        created_at=float(row[9]),
    )


class _OrgInviteMixin:
    """Scoped invitation link creation, revocation, and redemption."""

    def create_org_invite(
        self,
        org_id: str,
        *,
        created_by: str,
        role: str = "member",
        department_id: str | None = None,
        max_uses: int = 5,
        ttl_hours: int = 72,
    ) -> OrgInvite:
        if role not in VALID_ORG_ROLES:
            raise ValueError(f"invalid role {role!r}; expected one of {sorted(VALID_ORG_ROLES)}")
        clean_dept = (department_id or "").strip() or None
        now = time.time()
        invite = OrgInvite(
            token=f"org_inv_{secrets.token_urlsafe(12)}",
            org_id=org_id,
            department_id=clean_dept,
            role=role,  # type: ignore[arg-type]
            created_by=created_by,
            max_uses=max(1, min(500, int(max_uses))),
            uses=0,
            expires_at=now + max(1, min(24 * 365, int(ttl_hours))) * 3600.0,
            revoked=False,
            created_at=now,
        )
        with self._lock, self._connect() as conn:  # type: ignore[attr-defined]
            self._require_exists(conn, "organizations", "id", org_id)  # type: ignore[attr-defined]
            if clean_dept:
                dept_row = conn.execute(
                    "SELECT 1 FROM departments WHERE id=? AND org_id=?",
                    (clean_dept, org_id),
                ).fetchone()
                if not dept_row:
                    raise ValueError(f"department {clean_dept!r} not in org {org_id!r}")
            conn.execute(
                "INSERT INTO org_invites("
                "token, org_id, department_id, role, created_by, "
                "max_uses, uses, expires_at, revoked, created_at"
                ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    invite.token,
                    invite.org_id,
                    invite.department_id,
                    invite.role,
                    invite.created_by,
                    invite.max_uses,
                    invite.uses,
                    invite.expires_at,
                    0,
                    invite.created_at,
                ),
            )
        return invite

    def list_org_invites(self, org_id: str) -> list[OrgInvite]:
        if not org_id:
            return []
        with self._lock, self._connect() as conn:  # type: ignore[attr-defined]
            rows = conn.execute(
                "SELECT token, org_id, department_id, role, created_by, "
                "max_uses, uses, expires_at, revoked, created_at "
                "FROM org_invites WHERE org_id=? ORDER BY created_at DESC",
                (org_id,),
            ).fetchall()
        return [_invite_from_row(r) for r in rows]

    def revoke_org_invite(self, org_id: str, token: str) -> bool:
        if not org_id or not token:
            return False
        with self._lock, self._connect() as conn:  # type: ignore[attr-defined]
            cur = conn.execute(
                "UPDATE org_invites SET revoked=1 WHERE org_id=? AND token=? AND revoked=0",
                (org_id, token.strip()),
            )
            return cur.rowcount > 0

    def redeem_org_invite(
        self,
        token: str,
        *,
        member_id: str,
        display_name: str = "",
    ) -> tuple[Organization, OrgMember]:
        clean_token = (token or "").strip()
        if not clean_token or not member_id:
            raise ValueError("invite token and member_id are required")
        now = time.time()
        with self._lock, self._connect() as conn:  # type: ignore[attr-defined]
            row = conn.execute(
                "SELECT token, org_id, department_id, role, created_by, "
                "max_uses, uses, expires_at, revoked, created_at "
                "FROM org_invites WHERE token=?",
                (clean_token,),
            ).fetchone()
            if not row:
                raise ValueError("organization invite not found")
            invite = _invite_from_row(row)
            if invite.revoked:
                raise ValueError("organization invite has been revoked")
            if invite.expires_at and invite.expires_at < now:
                raise ValueError("organization invite has expired")
            if invite.uses >= invite.max_uses:
                raise ValueError("organization invite usage limit reached")

            org_row = conn.execute(
                "SELECT id, name, owner_id, created_at FROM organizations WHERE id=?",
                (invite.org_id,),
            ).fetchone()
            if not org_row:
                raise ValueError("organization not found")
            org = Organization(
                id=str(org_row[0]),
                name=str(org_row[1]),
                owner_id=str(org_row[2]),
                created_at=float(org_row[3]),
            )

            existing_role = conn.execute(
                "SELECT role FROM org_members WHERE org_id=? AND member_id=?",
                (invite.org_id, member_id),
            ).fetchone()
            # Never downgrade an existing owner when redeeming a member invite.
            target_role = (
                "owner"
                if (existing_role and str(existing_role[0]) == "owner")
                else invite.role
            )
            conn.execute(
                "UPDATE org_invites SET uses = uses + 1 WHERE token=?",
                (clean_token,),
            )

        member = self.add_org_member(  # type: ignore[attr-defined]
            invite.org_id,
            member_id,
            kind="human",
            role=target_role,
            display_name=display_name or member_id,
            department_id=invite.department_id,
        )
        return org, member
