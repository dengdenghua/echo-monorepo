"""Bridge NAS accounts and TV OS profiles into portable Echo Identity.

This module intentionally keeps Echo Identity decoupled from any single NAS
user database: storage accounts and TV experience profiles bind *to* an
``EchoPerson`` rather than defining who the person is.
"""

from __future__ import annotations

from typing import Any

from runtime.identity import EchoIdentityStore, IdentityContext

_TV_PROFILE_ROLE_MAP: dict[str, str] = {
    "owner": "adult",
    "standard": "adult",
    "elder": "elder",
    "kids": "child",
    "child": "child",
    "guest": "guest",
}


def sync_nas_account_binding(
    identity_store: EchoIdentityStore,
    *,
    nas_username: str,
    display_name: str = "",
    issuer: str = "echo-station-nas",
    person_id: str | None = None,
    household_space_id: str | None = None,
    role: str = "member",
    role_type: str = "adult",
) -> IdentityContext:
    """Link a Station/NAS storage account to a portable ``EchoPerson``.

    If the NAS account is already bound, its existing ``EchoPerson`` is reused
    and returned. If ``person_id`` is given, the NAS account attaches to that
    existing portable identity; otherwise a new person is created independently
    of the NAS database.
    """
    username = str(nas_username or "").strip()
    if not username:
        raise ValueError("nas_username is required")

    existing = identity_store.find_binding(
        binding_type="nas_account",
        external_id=username,
        issuer=issuer,
    )
    if existing is not None:
        resolved_person_id = existing.person_id
    else:
        resolved_person_id = (person_id or "").strip()
        if not resolved_person_id:
            person = identity_store.upsert_person(
                display_name=(display_name or username).strip(),
                handle=username,
                role_type=role_type,
            )
            resolved_person_id = person.person_id
        elif identity_store.get_person(resolved_person_id) is None:
            identity_store.upsert_person(
                person_id=resolved_person_id,
                display_name=(display_name or username).strip(),
                handle=username,
                role_type=role_type,
            )
        identity_store.bind_identity(
            person_id=resolved_person_id,
            binding_type="nas_account",
            external_id=username,
            issuer=issuer,
            label=(display_name or username).strip(),
        )

    personal_space_id = f"space_personal_{resolved_person_id}"
    if identity_store.get_space(personal_space_id) is None:
        person = identity_store.get_person(resolved_person_id)
        name = f"{person.display_name} Personal" if person else f"{username} Personal"
        identity_store.create_space(
            space_id=personal_space_id,
            name=name,
            kind="personal",
            owner_person_id=resolved_person_id,
        )

    if household_space_id:
        if identity_store.get_space(household_space_id) is None:
            identity_store.create_space(
                space_id=household_space_id,
                name="Household",
                kind="household",
                owner_person_id=resolved_person_id,
            )
        else:
            identity_store.set_membership(
                space_id=household_space_id,
                person_id=resolved_person_id,
                role=role,
            )

    return identity_store.build_context(resolved_person_id, actor_id=username)


def resolve_tv_profile_context(
    identity_store: EchoIdentityStore,
    *,
    profile_id: str,
    issuer: str = "echo-tv-os",
    display_name: str = "",
    household_space_id: str | None = None,
    auto_create: bool = False,
) -> dict[str, Any] | None:
    """Resolve a TV OS experience profile (``owner``/``elder``/``kids``) to IdentityContext.

    Returns a dictionary containing the resolved ``IdentityContext``, the
    ``surface="big_screen"`` ``MemoryViewer``, and TV profile metadata.
    When ``auto_create=False`` and no binding exists, returns ``None``.
    """
    clean_profile = str(profile_id or "").strip().lower()
    if not clean_profile:
        raise ValueError("profile_id is required")

    ctx = identity_store.resolve_identity_context(
        binding_type="tv_profile",
        external_id=clean_profile,
        issuer=issuer,
    )
    if ctx is None:
        if not auto_create:
            return None
        role_type = _TV_PROFILE_ROLE_MAP.get(clean_profile, "adult")
        person = identity_store.upsert_person(
            display_name=(display_name or clean_profile.title()).strip(),
            handle=clean_profile,
            role_type=role_type,
        )
        identity_store.bind_identity(
            person_id=person.person_id,
            binding_type="tv_profile",
            external_id=clean_profile,
            issuer=issuer,
            label=(display_name or clean_profile.title()).strip(),
        )
        if household_space_id:
            if identity_store.get_space(household_space_id) is None:
                identity_store.create_space(
                    space_id=household_space_id,
                    name="Household",
                    kind="household",
                    owner_person_id=person.person_id,
                )
            else:
                member_role = "child" if role_type == "child" else "member"
                identity_store.set_membership(
                    space_id=household_space_id,
                    person_id=person.person_id,
                    role=member_role,
                )
        ctx = identity_store.build_context(person.person_id, actor_id=clean_profile)

    return {
        "profile_id": clean_profile,
        "identity": ctx,
        "viewer": ctx.to_memory_viewer(surface="big_screen", purpose="member_view"),
        "big_screen": True,
        "kids_filter": ctx.person.role_type == "child",
    }


__all__ = ["resolve_tv_profile_context", "sync_nas_account_binding"]
