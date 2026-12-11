"""Extracted route handlers and helpers for ``team_invitations_router``."""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any
from uuid import uuid4

from runtime.memory.cowork.team_invitation_store import (
    InvitationError,
    InvitationExhausted,
    InvitationExpired,
    InvitationNotFound,
    InvitationRevoked,
    JoinRequestConflict,
    JoinRequestNotFound,
    TeamInvitationStore,
)

from .team_rooms_models import (
    JoinInviteRequest,
    TeamMemberWire,
    TeamParticipantWire,
    TeamRoomWire,
)
from .team_speaker_policy import _now

try:
    from fastapi import HTTPException, Request, Response
except ImportError:  # pragma: no cover - parent router enforces the optional dependency
    HTTPException = None  # type: ignore[assignment,misc]
    Request = None  # type: ignore[assignment,misc]
    Response = None  # type: ignore[assignment,misc]


@dataclass(frozen=True)
class TeamInvitationRouteDeps:
    """Shared dependencies wired into Team Room invitation route groups."""

    router: Any
    teams: dict[str, TeamRoomWire]
    lock: Any
    store: TeamInvitationStore
    require_auth: bool
    principal_for: Callable[[Any], Any]
    tenant_for: Callable[[Any], str]
    require_admin: Callable[[Any, str], tuple[str | None, str]]
    require_member: Callable[[Any, str], str | None]
    save_rooms: Callable[[], None]
    room_payload: Callable[[TeamRoomWire], dict[str, Any]]
    join_policy_for: Callable[[TeamRoomWire], str]
    project_id_for: Callable[[TeamRoomWire], str | None]
    refresh_rooms: Callable[[], None]
    group_store: Any = None
    notify_team_update: Callable[[str, TeamRoomWire], Awaitable[None]] | None = None


def admin_invite_payload(invitation: dict[str, Any]) -> dict[str, Any]:
    keys = (
        "id",
        "team_id",
        "role",
        "created_by",
        "created_at",
        "expires_at",
        "max_uses",
        "use_count",
        "remaining_uses",
        "status",
        "last_used_at",
        "revoked_at",
        "revoked_by",
    )
    return {key: invitation.get(key) for key in keys}


def preview_invite_payload(invitation: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": invitation["id"],
        "role": invitation["role"],
        "expires_at": invitation["expires_at"],
        "status": invitation["status"],
        "remaining_uses": invitation["remaining_uses"],
    }


def join_request_payload(application: dict[str, Any], *, admin: bool) -> dict[str, Any]:
    common = {
        "id": application["id"],
        "invite_id": application["invite_id"],
        "team_id": application["team_id"],
        "display_name": application["display_name"],
        "role": application["role"],
        "status": application["status"],
        "created_at": application["created_at"],
        "updated_at": application["updated_at"],
        "expires_at": application["expires_at"],
        "decided_at": application["decided_at"],
        "decision_reason": application["decision_reason"],
        "participant_id": application["participant_id"],
    }
    if admin:
        common["actor_id"] = application["actor_id"]
        common["decided_by"] = application["decided_by"]
    return common


def request_failure(exc: Exception) -> HTTPException:
    if isinstance(exc, JoinRequestNotFound):
        return HTTPException(404, "join request not found")
    if isinstance(exc, JoinRequestConflict):
        return HTTPException(409, str(exc))
    if isinstance(exc, InvitationNotFound):
        return HTTPException(404, "invite not found")
    if isinstance(exc, (InvitationExpired, InvitationRevoked, InvitationExhausted)):
        return HTTPException(410, str(exc))
    if isinstance(exc, ValueError):
        return HTTPException(400, str(exc))
    return HTTPException(500, "join request transition failed")


def usable_invitation(
    store: TeamInvitationStore,
    token: str,
    tenant_id: str,
) -> dict[str, Any]:
    try:
        return store.require_usable_token(token, tenant_id=tenant_id)
    except InvitationNotFound as exc:
        raise HTTPException(404, "invite not found") from exc
    except (InvitationExpired, InvitationRevoked, InvitationExhausted) as exc:
        raise HTTPException(410, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(404, "invite not found") from exc


def create_invite_response(
    invitation: dict[str, Any],
    token: str,
) -> dict[str, Any]:
    invite_path = f"/workspace/team/join?token={token}"
    return {
        # Backwards-compatible singular-invite response fields.
        "team_id": invitation["team_id"],
        "invite_id": invitation["id"],
        "invite_token": token,
        "invite_role": invitation["role"],
        "invite_path": invite_path,
        "invite_hash_path": f"/#/workspace/team/join?token={token}",
        # Lifecycle fields used by the plural invitation manager.
        "role": invitation["role"],
        "created_at": invitation["created_at"],
        "expires_at": invitation["expires_at"],
        "max_uses": invitation["max_uses"],
        "use_count": invitation["use_count"],
        "status": invitation["status"],
        "invite": admin_invite_payload(invitation),
    }


def _sanitize_brought_agents(
    existing_members: list[TeamMemberWire],
    requested: list[TeamMemberWire],
    *,
    brought_by: str,
) -> list[TeamMemberWire]:
    existing_names = {m.name for m in existing_members}
    added: list[TeamMemberWire] = []
    for item in requested[:5]:
        name = str(item.name or "").strip()
        if (
            not name
            or len(name) > 80
            or any(ord(ch) < 32 or ord(ch) == 127 for ch in name)
            or name in existing_names
        ):
            continue
        existing_names.add(name)
        added.append(item.model_copy(update={"name": name, "brought_by": brought_by}))
    return added


def _enroll_brought_agents(
    group_store_or_getter: Any,
    thread_id: str | None,
    *,
    actor: str,
    agent_names: list[str],
) -> None:
    if not thread_id or not agent_names:
        return
    resolved_store = (
        group_store_or_getter() if callable(group_store_or_getter) else group_store_or_getter
    )
    if resolved_store is None or not hasattr(resolved_store, "ensure_member"):
        return
    from runtime.memory.cowork.group import ContextGrant, MemberEvent

    for name in agent_names:
        try:
            resolved_store.ensure_member(
                thread_id,
                MemberEvent(
                    action="invite",
                    actor=actor,
                    target_id=name,
                    target_kind="agent",
                    role="participant",
                    grant=ContextGrant(scope="from_join"),
                ),
            )
        except ValueError:
            continue


def _enroll_human_participant(
    group_store_or_getter: Any,
    thread_id: str | None,
    *,
    actor: str,
    participant: TeamParticipantWire,
) -> None:
    if not thread_id or participant.status == "removed":
        return
    target_id = str(participant.actor_id or participant.id or "").strip()
    if not target_id:
        return
    resolved_store = (
        group_store_or_getter() if callable(group_store_or_getter) else group_store_or_getter
    )
    if resolved_store is None or not hasattr(resolved_store, "ensure_member"):
        return
    from runtime.memory.cowork.group import ContextGrant, MemberEvent

    try:
        resolved_store.ensure_member(
            thread_id,
            MemberEvent(
                action="invite",
                actor=actor,
                target_id=target_id,
                target_kind="human",
                role="observer" if participant.role == "viewer" else "participant",
                grant=ContextGrant(scope="all"),
            ),
        )
    except ValueError:
        return


def _apply_participant_join(
    latest_team: TeamRoomWire,
    *,
    participant: TeamParticipantWire,
    bring_agents: list[TeamMemberWire] | None,
    now: str,
) -> tuple[TeamRoomWire, list[str]]:
    added = (
        _sanitize_brought_agents(latest_team.members, bring_agents, brought_by=participant.id)
        if participant.role == "member" and bring_agents
        else []
    )
    updated = latest_team.model_copy(
        update={
            "participants": [*latest_team.participants, participant],
            "members": [*latest_team.members, *added],
            "updated_at": now,
        }
    )
    return updated, [member.name for member in added]


def _apply_pending_join_response(
    *,
    store: TeamInvitationStore,
    token: str,
    tenant_id: str,
    room_id: str,
    actor_id: str,
    display_name: str,
    join_policy: str,
    current_team: TeamRoomWire,
    response: Response,
) -> dict[str, Any]:
    try:
        _invite, application, created = store.create_join_request(
            token,
            tenant_id=tenant_id,
            room_id=room_id,
            actor_id=actor_id,
            display_name=display_name,
        )
    except (InvitationError, ValueError) as exc:
        raise request_failure(exc) from exc
    outcome = "pending_approval" if application["status"] == "pending" else application["status"]
    if application["status"] == "pending":
        response.status_code = 202
    return {
        "ok": True,
        "created": created,
        "outcome": outcome,
        "join_policy": join_policy,
        "join_request": join_request_payload(application, admin=False),
        "team": {
            "id": current_team.id,
            "name": current_team.name,
            "member_count": len(current_team.members),
            "participant_count": len(
                [p for p in current_team.participants if p.status != "removed"]
            ),
        },
        "thread_id": None,
    }


def _approve_existing_actor_membership(
    deps: TeamInvitationRouteDeps,
    *,
    request_id: str,
    tenant_id: str,
    team_id: str,
    actor: str | None,
    before_team: TeamRoomWire,
    existing_actor: TeamParticipantWire,
) -> dict[str, Any]:
    try:
        approved, changed = deps.store.approve_existing_membership(
            request_id,
            tenant_id=tenant_id,
            room_id=team_id,
            decided_by=actor or "local",
            participant_id=existing_actor.id,
        )
    except (InvitationError, ValueError) as exc:
        raise request_failure(exc) from exc
    return {
        "ok": True,
        "changed": changed,
        "outcome": "joined",
        "join_policy": deps.join_policy_for(before_team),
        "team": deps.room_payload(before_team),
        "participant": existing_actor.model_dump(),
        "join_request": join_request_payload(approved, admin=True),
        "thread_id": before_team.thread_id,
    }


def _build_approved_membership_applier(
    deps: TeamInvitationRouteDeps,
    *,
    team_id: str,
    before_team: TeamRoomWire,
) -> Callable[[dict[str, Any], dict[str, Any]], tuple[TeamRoomWire, TeamParticipantWire]]:
    def _apply_membership(
        consumed: dict[str, Any],
        approved: dict[str, Any],
    ) -> tuple[TeamRoomWire, TeamParticipantWire]:
        current_team = deps.teams.get(team_id) or before_team
        reserved_participant_id = str(consumed["reservation_participant_id"])
        current_participant = next(
            (
                participant
                for participant in current_team.participants
                if participant.actor_id == approved["actor_id"]
            ),
            None,
        )
        if current_participant is not None:
            if (
                current_participant.id != reserved_participant_id
                or current_participant.status == "removed"
            ):
                raise HTTPException(409, "reserved membership is no longer active")
            return current_team, current_participant
        now = _now()
        participant = TeamParticipantWire(
            id=reserved_participant_id,
            display_name=str(approved["display_name"]),
            role=str(consumed["role"]),
            actor_id=str(approved["actor_id"]),
            joined_at=now,
            last_seen_at=now,
        )
        updated_team = current_team.model_copy(
            update={
                "participants": [*current_team.participants, participant],
                "updated_at": now,
            }
        )
        deps.teams[team_id] = updated_team
        try:
            deps.save_rooms()
        except Exception:
            deps.teams[team_id] = current_team
            raise
        return updated_team, participant

    return _apply_membership


def register_join_request_approval_route(deps: TeamInvitationRouteDeps) -> None:
    """Register the admin join-request approval route."""

    @deps.router.post("/api/teams/{team_id}/join-requests/{request_id}/approve")
    async def approve_join_request(
        request: Request,
        team_id: str,
        request_id: str,
    ) -> dict[str, Any]:
        actor, tenant_id = deps.require_admin(request, team_id)
        application = deps.store.get_join_request(
            request_id,
            tenant_id=tenant_id,
            room_id=team_id,
        )
        if application is None:
            raise HTTPException(404, "join request not found")
        participant_id = f"actor-{application['actor_id']}"

        with deps.lock:
            before_team = deps.teams.get(team_id)
            if before_team is None:
                raise HTTPException(404, f"team not found: {team_id}")
            if before_team.tenant_id != tenant_id:
                raise HTTPException(403, f"not a member of team {team_id}")
            existing_actor = next(
                (
                    participant
                    for participant in before_team.participants
                    if participant.actor_id == application["actor_id"]
                ),
                None,
            )
            if existing_actor is not None and existing_actor.status == "removed":
                raise HTTPException(409, "removed participant cannot be approved")
            has_reservation = deps.store.has_consumption_reservation(
                invite_id=str(application["invite_id"]),
                actor_id=str(application["actor_id"]),
            )
            if existing_actor is not None and not has_reservation:
                return _approve_existing_actor_membership(
                    deps,
                    request_id=request_id,
                    tenant_id=tenant_id,
                    team_id=team_id,
                    actor=actor,
                    before_team=before_team,
                    existing_actor=existing_actor,
                )

            _apply_membership = _build_approved_membership_applier(
                deps,
                team_id=team_id,
                before_team=before_team,
            )
            try:
                consumed, approved, result, changed = deps.store.approve_join_request_with(
                    request_id,
                    tenant_id=tenant_id,
                    room_id=team_id,
                    decided_by=actor or "local",
                    participant_id=participant_id,
                    audit_request_id=(
                        request.state.principal.request_id
                        if getattr(request.state, "principal", None) is not None
                        else uuid4().hex
                    ),
                    apply=_apply_membership,
                    membership_already_applied=existing_actor is not None,
                )
            except (InvitationError, ValueError) as exc:
                raise request_failure(exc) from exc
            if result is None:
                # Idempotent retry of an already-approved request. Resolve its
                # durable participant instead of consuming a second use.
                current = deps.teams.get(team_id) or before_team
                participant = next(
                    (
                        item
                        for item in current.participants
                        if item.actor_id == application["actor_id"] and item.status != "removed"
                    ),
                    None,
                )
                if participant is None:
                    raise HTTPException(409, "approved membership is no longer active")
                updated_team = current
            else:
                updated_team, participant = result
            approved_room_payload = deps.room_payload(updated_team)
            approved_join_policy = deps.join_policy_for(updated_team)
        _enroll_human_participant(
            deps.group_store,
            updated_team.thread_id,
            actor=actor or participant.actor_id or participant.id,
            participant=participant,
        )
        if deps.notify_team_update is not None:
            await deps.notify_team_update(updated_team.id, updated_team)
        return {
            "ok": True,
            "changed": changed,
            "outcome": "joined",
            "join_policy": approved_join_policy,
            "team": approved_room_payload,
            "participant": participant.model_dump(),
            "invite": preview_invite_payload(consumed),
            "join_request": join_request_payload(approved, admin=True),
            "thread_id": updated_team.thread_id,
        }


def _resolve_join_identity(
    *,
    require_auth: bool,
    actor: str | None,
    body: JoinInviteRequest,
    current_team: TeamRoomWire,
) -> tuple[str, TeamParticipantWire | None]:
    if require_auth:
        if not actor:  # resolve_principal normally raises first; defensive for custom auth.
            raise HTTPException(401, "authentication required")
        existing_actor = next(
            (
                participant
                for participant in current_team.participants
                if participant.actor_id == actor
            ),
            None,
        )
        participant_id = existing_actor.id if existing_actor is not None else f"actor-{actor}"
        return participant_id, existing_actor

    participant_id = str(body.participant_id or f"guest-{uuid4().hex[:10]}").strip()
    if (
        not participant_id
        or len(participant_id) > 240
        or any(ord(char) < 32 or ord(char) == 127 for char in participant_id)
    ):
        raise HTTPException(400, "invalid participant_id")
    existing_actor = next(
        (
            participant
            for participant in current_team.participants
            if participant.id == participant_id
        ),
        None,
    )
    return participant_id, existing_actor


def _build_join_membership_applier(
    deps: TeamInvitationRouteDeps,
    *,
    room_id: str,
    before_team: TeamRoomWire,
    actor: str | None,
    display_name: str,
    body: JoinInviteRequest,
    brought_agent_names: list[str],
) -> Callable[[dict[str, Any]], tuple[TeamRoomWire, TeamParticipantWire]]:
    def _apply_membership(
        consumed: dict[str, Any],
    ) -> tuple[TeamRoomWire, TeamParticipantWire]:
        latest_team = deps.teams.get(room_id) or before_team
        reserved_participant_id = str(consumed["reservation_participant_id"])
        current_participant = next(
            (
                participant
                for participant in latest_team.participants
                if (
                    participant.actor_id == actor and participant.id == reserved_participant_id
                    if actor is not None
                    else participant.id == reserved_participant_id
                )
            ),
            None,
        )
        if current_participant is not None:
            if current_participant.status == "removed":
                raise HTTPException(403, "participant was removed from this team")
            return latest_team, current_participant
        conflicting_actor = next(
            (
                participant
                for participant in latest_team.participants
                if actor is not None and participant.actor_id == actor
            ),
            None,
        )
        if conflicting_actor is not None:
            raise HTTPException(409, "reserved membership identity changed")
        now = _now()
        participant = TeamParticipantWire(
            id=reserved_participant_id,
            display_name=display_name,
            role=str(consumed["role"]),
            actor_id=actor,
            joined_at=now,
            last_seen_at=now,
        )
        updated_team, added_agent_names = _apply_participant_join(
            latest_team,
            participant=participant,
            bring_agents=body.bring_agents,
            now=now,
        )
        brought_agent_names.extend(added_agent_names)
        deps.teams[room_id] = updated_team
        try:
            deps.save_rooms()
        except Exception:
            deps.teams[room_id] = latest_team
            raise
        return updated_team, participant

    return _apply_membership


def register_invite_join_route(deps: TeamInvitationRouteDeps) -> None:
    """Register the invite redemption/join route."""

    @deps.router.post("/api/team-invites/{token}/join")
    async def join_invite(
        request: Request,
        token: str,
        body: JoinInviteRequest,
        response: Response,
    ) -> dict[str, Any]:
        deps.refresh_rooms()
        principal = deps.principal_for(request)
        actor = principal.actor_id if principal is not None else None
        tenant_id = principal.tenant_id if principal is not None else "local"
        try:
            invitation = deps.store.find_by_token(token, tenant_id=tenant_id)
        except ValueError as exc:
            raise HTTPException(404, "invite not found") from exc
        if invitation is None:
            raise HTTPException(404, "invite not found")
        room_id = str(invitation["room_id"])

        with deps.lock:
            current_team = deps.teams.get(room_id)
            if current_team is None or current_team.tenant_id != tenant_id:
                raise HTTPException(404, "invite not found")
            participant_id, existing_actor = _resolve_join_identity(
                require_auth=deps.require_auth,
                actor=actor,
                body=body,
                current_team=current_team,
            )
            if existing_actor is not None and existing_actor.status == "removed":
                raise HTTPException(403, "participant was removed from this team")
            reservation_actor_id = actor or participant_id
            has_reservation = deps.store.has_consumption_reservation(
                invite_id=str(invitation["id"]),
                actor_id=reservation_actor_id,
            )
            if existing_actor is not None and not has_reservation:
                return {
                    "outcome": "joined",
                    "join_policy": deps.join_policy_for(current_team),
                    "team": deps.room_payload(current_team),
                    "participant": existing_actor.model_dump(),
                    "invite": preview_invite_payload(invitation),
                    "thread_id": current_team.thread_id,
                    "brought_agents": [],
                }

            display_name = (body.display_name or actor or "Guest").strip() or "Guest"
            join_policy = deps.join_policy_for(current_team)
            if join_policy == "apply_then_join":
                if not actor and deps.require_auth:
                    raise HTTPException(401, "authentication required")
                return _apply_pending_join_response(
                    store=deps.store,
                    token=token,
                    tenant_id=tenant_id,
                    room_id=room_id,
                    actor_id=actor or participant_id,
                    display_name=display_name,
                    join_policy=join_policy,
                    current_team=current_team,
                    response=response,
                )

            if not has_reservation:
                invitation = usable_invitation(deps.store, token, tenant_id)
            before_team = current_team
            brought_agent_names: list[str] = []
            _apply_membership = _build_join_membership_applier(
                deps,
                room_id=room_id,
                before_team=before_team,
                actor=actor,
                display_name=display_name,
                body=body,
                brought_agent_names=brought_agent_names,
            )
            try:
                consumed, result = deps.store.consume_with(
                    token,
                    tenant_id=tenant_id,
                    room_id=room_id,
                    actor_id=actor or participant_id,
                    request_id=principal.request_id if principal is not None else uuid4().hex,
                    apply=_apply_membership,
                    participant_id=participant_id,
                    membership_already_applied=existing_actor is not None,
                )
            except (InvitationError, ValueError) as exc:
                raise request_failure(exc) from exc
            if result is None:
                updated_team = deps.teams.get(room_id) or before_team
                participant = next(
                    (
                        item
                        for item in updated_team.participants
                        if (
                            item.actor_id == actor
                            if actor is not None
                            else item.id == consumed["reservation_participant_id"]
                        )
                        and item.status != "removed"
                    ),
                    None,
                )
                if participant is None:
                    raise HTTPException(409, "joined membership is no longer active")
            else:
                updated_team, participant = result
            joined_room_payload = deps.room_payload(updated_team)
        _enroll_brought_agents(
            deps.group_store,
            updated_team.thread_id,
            actor=actor or participant.id,
            agent_names=brought_agent_names,
        )
        _enroll_human_participant(
            deps.group_store,
            updated_team.thread_id,
            actor=actor or participant.id,
            participant=participant,
        )
        if deps.notify_team_update is not None:
            await deps.notify_team_update(updated_team.id, updated_team)
        return {
            "outcome": "joined",
            "join_policy": join_policy,
            "team": joined_room_payload,
            "participant": participant.model_dump(),
            "invite": preview_invite_payload(consumed),
            "thread_id": updated_team.thread_id,
            "brought_agents": brought_agent_names,
        }
