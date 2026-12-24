"""Portable, device-independent data models for Echo Identity.

One person owns one portable identity (``EchoPerson``) that can belong to
multiple spaces (personal, household, organization, collaboration) and bind
multiple surface accounts (NAS account, workspace member, TV profile, paired
mobile device, agent actor, external OAuth) without collapsing them into a
single storage user.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any

PERSON_ROLE_TYPES: frozenset[str] = frozenset(
    {"adult", "elder", "child", "guest", "agent_owner"}
)
SPACE_KINDS: frozenset[str] = frozenset(
    {"personal", "household", "organization", "collaboration"}
)
MEMBERSHIP_ROLES: frozenset[str] = frozenset(
    {"owner", "admin", "member", "guardian", "child", "guest", "collaborator"}
)
BINDING_TYPES: frozenset[str] = frozenset(
    {
        "nas_account",
        "workspace_member",
        "tv_profile",
        "mobile_device",
        "agent_actor",
        "external_oauth",
    }
)
PORTABLE_IDENTITY_SCHEMA = "echo.identity.portable.v1"


def utc_now_iso() -> str:
    return datetime.now(UTC).isoformat()


def _parse_iso(value: str) -> datetime | None:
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


@dataclass(frozen=True)
class EchoPerson:
    person_id: str
    display_name: str
    handle: str = ""
    role_type: str = "adult"
    avatar_uri: str = ""
    status: str = "active"
    created_at: str = ""
    updated_at: str = ""
    metadata: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {
            "person_id": self.person_id,
            "display_name": self.display_name,
            "handle": self.handle,
            "role_type": self.role_type,
            "avatar_uri": self.avatar_uri,
            "status": self.status,
            "created_at": self.created_at,
            "updated_at": self.updated_at,
            "metadata": dict(self.metadata),
        }


@dataclass(frozen=True)
class EchoSpace:
    space_id: str
    name: str
    kind: str = "personal"
    owner_person_id: str = ""
    created_at: str = ""
    updated_at: str = ""
    metadata: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {
            "space_id": self.space_id,
            "name": self.name,
            "kind": self.kind,
            "owner_person_id": self.owner_person_id,
            "created_at": self.created_at,
            "updated_at": self.updated_at,
            "metadata": dict(self.metadata),
        }


@dataclass(frozen=True)
class SpaceMembership:
    space_id: str
    person_id: str
    role: str = "member"
    guardian_person_id: str = ""
    status: str = "active"
    expires_at: str = ""
    created_at: str = ""
    updated_at: str = ""

    def to_dict(self) -> dict[str, Any]:
        return {
            "space_id": self.space_id,
            "person_id": self.person_id,
            "role": self.role,
            "guardian_person_id": self.guardian_person_id,
            "status": self.status,
            "expires_at": self.expires_at,
            "created_at": self.created_at,
            "updated_at": self.updated_at,
        }


@dataclass(frozen=True)
class IdentityBinding:
    binding_id: str
    person_id: str
    binding_type: str
    external_id: str
    issuer: str = "local"
    label: str = ""
    status: str = "active"
    created_at: str = ""
    updated_at: str = ""
    metadata: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {
            "binding_id": self.binding_id,
            "person_id": self.person_id,
            "binding_type": self.binding_type,
            "external_id": self.external_id,
            "issuer": self.issuer,
            "label": self.label,
            "status": self.status,
            "created_at": self.created_at,
            "updated_at": self.updated_at,
            "metadata": dict(self.metadata),
        }


def is_membership_active(membership: SpaceMembership, now_iso: str | None = None) -> bool:
    """Return True iff the membership is active and not expired at ``now_iso``."""
    if membership.status != "active":
        return False
    if not membership.expires_at:
        return True
    expiry = _parse_iso(membership.expires_at)
    if expiry is None:
        return True
    reference = _parse_iso(now_iso) if now_iso else datetime.now(UTC)
    if reference is None:
        reference = datetime.now(UTC)
    return expiry > reference


@dataclass(frozen=True)
class IdentityContext:
    """Resolved cross-surface identity snapshot for a caller or device."""

    person: EchoPerson
    memberships: tuple[SpaceMembership, ...] = ()
    spaces: tuple[EchoSpace, ...] = ()
    bindings: tuple[IdentityBinding, ...] = ()
    tenant_id: str = ""
    actor_id: str = ""

    @property
    def active_space_ids(self) -> frozenset[str]:
        now = utc_now_iso()
        return frozenset(m.space_id for m in self.memberships if is_membership_active(m, now))

    @property
    def roles(self) -> frozenset[str]:
        now = utc_now_iso()
        collected = {self.person.role_type}
        for m in self.memberships:
            if is_membership_active(m, now):
                collected.add(m.role)
        return frozenset(r for r in collected if r)

    @property
    def is_admin(self) -> bool:
        now = utc_now_iso()
        return any(
            is_membership_active(m, now) and m.role in {"owner", "admin"}
            for m in self.memberships
            if any(s.space_id == m.space_id and s.kind == "organization" for s in self.spaces)
        )

    def to_memory_viewer(
        self,
        *,
        actor_id: str | None = None,
        tenant_id: str | None = None,
        surface: str = "personal",
        purpose: str = "member_view",
        is_admin: bool | None = None,
        extra_team_ids: frozenset[str] = frozenset(),
        extra_roles: frozenset[str] = frozenset(),
    ) -> Any:
        """Build a ``MemoryViewer`` carrying person, space, surface, and purpose."""
        from runtime.memory.users._user_memory_schema import MemoryViewer

        active_spaces = self.active_space_ids
        effective_actor = (actor_id or self.actor_id or self.person.person_id).strip()
        effective_tenant = self.tenant_id if tenant_id is None else tenant_id
        return MemoryViewer(
            actor_id=effective_actor,
            tenant_id=effective_tenant,
            team_ids=active_spaces | extra_team_ids,
            roles=self.roles | extra_roles,
            is_admin=self.is_admin if is_admin is None else bool(is_admin),
            person_id=self.person.person_id,
            space_ids=active_spaces,
            surface=surface,
            purpose=purpose,
        )

    def to_dict(self) -> dict[str, Any]:
        return {
            "person": self.person.to_dict(),
            "spaces": [s.to_dict() for s in self.spaces],
            "memberships": [m.to_dict() for m in self.memberships],
            "bindings": [b.to_dict() for b in self.bindings],
            "active_space_ids": sorted(self.active_space_ids),
            "roles": sorted(self.roles),
            "tenant_id": self.tenant_id,
            "actor_id": self.actor_id,
        }


__all__ = [
    "BINDING_TYPES",
    "MEMBERSHIP_ROLES",
    "PERSON_ROLE_TYPES",
    "PORTABLE_IDENTITY_SCHEMA",
    "SPACE_KINDS",
    "EchoPerson",
    "EchoSpace",
    "IdentityBinding",
    "IdentityContext",
    "SpaceMembership",
    "is_membership_active",
    "utc_now_iso",
]
