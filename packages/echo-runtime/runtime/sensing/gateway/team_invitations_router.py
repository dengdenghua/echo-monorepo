"""Human invitation HTTP surface for Team Rooms.

Kept separate from ``team_rooms_router`` so the room lifecycle, realtime
transport, and invitation security boundaries remain independently reviewable.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any

from runtime.memory.cowork.team_invitation_store import (
    InvitationError,
    TeamInvitationStore,
)
from runtime.platform.io import JsonMutation, TransactionalFileError, mutate_json_file

from ._team_invitations_routes import (
    TeamInvitationRouteDeps,
    admin_invite_payload,
    create_invite_response,
    join_request_payload,
    preview_invite_payload,
    register_invite_join_route,
    register_join_request_approval_route,
    request_failure,
    usable_invitation,
)
from .team_rooms_models import (
    CreateTeamInviteRequest,
    RejectTeamJoinRequest,
    TeamRoomWire,
    UpdateTeamJoinPolicyRequest,
)
from .team_speaker_policy import _now

try:
    from fastapi import HTTPException, Request
except ImportError:  # pragma: no cover - parent router enforces the optional dependency
    HTTPException = None  # type: ignore[assignment,misc]
    Request = None  # type: ignore[assignment,misc]


def _register_invite_management_routes(deps: TeamInvitationRouteDeps) -> None:
    @deps.router.post("/api/teams/{team_id}/invites")
    @deps.router.post("/api/teams/{team_id}/invite")
    def create_invite(
        request: Request,
        team_id: str,
        body: CreateTeamInviteRequest | None = None,
    ) -> dict[str, Any]:
        actor, tenant_id = deps.require_admin(request, team_id)
        request_body = body or CreateTeamInviteRequest()
        with deps.lock:
            team = deps.teams.get(team_id)
            if team is None:
                raise HTTPException(404, f"team not found: {team_id}")
            if team.tenant_id != tenant_id:
                raise HTTPException(403, f"not a member of team {team_id}")
            invitation, token = deps.store.create(
                tenant_id=tenant_id,
                room_id=team_id,
                role=request_body.role,
                created_by=actor or "local",
                expires_in_seconds=request_body.expires_in_seconds,
                max_uses=request_body.max_uses,
            )
            join_policy = deps.join_policy_for(team)
        return {
            **create_invite_response(invitation, token),
            "join_policy": join_policy,
        }

    @deps.router.get("/api/teams/{team_id}/invites")
    def list_invites(request: Request, team_id: str) -> dict[str, Any]:
        _actor, tenant_id = deps.require_admin(request, team_id)
        invitations = deps.store.list_for_room(tenant_id=tenant_id, room_id=team_id)
        items = [admin_invite_payload(invitation) for invitation in invitations]
        return {"team_id": team_id, "invites": items, "count": len(items)}

    @deps.router.delete("/api/teams/{team_id}/invites/{invite_id}")
    def revoke_invite(request: Request, team_id: str, invite_id: str) -> dict[str, Any]:
        actor, tenant_id = deps.require_admin(request, team_id)
        invitation = deps.store.revoke(
            invite_id,
            tenant_id=tenant_id,
            room_id=team_id,
            revoked_by=actor or "local",
        )
        if invitation is None:
            raise HTTPException(404, "invite not found")
        return {"ok": True, "team_id": team_id, "invite": admin_invite_payload(invitation)}


def _register_join_policy_routes(deps: TeamInvitationRouteDeps) -> None:
    @deps.router.get("/api/teams/{team_id}/join-policy")
    def get_join_policy(request: Request, team_id: str) -> dict[str, Any]:
        deps.require_member(request, team_id)
        tenant_id = deps.tenant_for(request)
        with deps.lock:
            team = deps.teams.get(team_id)
            if team is None:
                raise HTTPException(404, f"team not found: {team_id}")
            if team.tenant_id != tenant_id:
                raise HTTPException(403, f"not a member of team {team_id}")
            project_id = deps.project_id_for(team)
            return {
                "team_id": team.id,
                "join_policy": deps.join_policy_for(team),
                "is_project_group": project_id is not None,
                "project_id": project_id,
                "overridden": team.join_policy_override is not None,
            }

    @deps.router.patch("/api/teams/{team_id}/join-policy")
    def update_join_policy(
        request: Request,
        team_id: str,
        body: UpdateTeamJoinPolicyRequest,
    ) -> dict[str, Any]:
        _actor, tenant_id = deps.require_admin(request, team_id)
        with deps.lock:
            team = deps.teams.get(team_id)
            if team is None:
                raise HTTPException(404, f"team not found: {team_id}")
            if team.tenant_id != tenant_id:
                raise HTTPException(403, f"not a member of team {team_id}")
            updated = team.model_copy(
                update={
                    "join_policy_override": body.join_policy,
                    "updated_at": _now(),
                }
            )
            deps.teams[team_id] = updated
            try:
                deps.save_rooms()
            except Exception:
                deps.teams[team_id] = team
                raise
            project_id = deps.project_id_for(updated)
            return {
                "ok": True,
                "team_id": updated.id,
                "join_policy": deps.join_policy_for(updated),
                "is_project_group": project_id is not None,
                "project_id": project_id,
                "overridden": True,
                "team": deps.room_payload(updated),
            }


def _register_join_request_admin_routes(deps: TeamInvitationRouteDeps) -> None:
    @deps.router.get("/api/teams/{team_id}/join-requests")
    def list_join_requests(
        request: Request,
        team_id: str,
        status: str | None = None,
    ) -> dict[str, Any]:
        _actor, tenant_id = deps.require_admin(request, team_id)
        try:
            applications = deps.store.list_join_requests(
                tenant_id=tenant_id,
                room_id=team_id,
                status=status,
            )
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        items = [join_request_payload(item, admin=True) for item in applications]
        return {"team_id": team_id, "join_requests": items, "count": len(items)}

    @deps.router.post("/api/teams/{team_id}/join-requests/{request_id}/reject")
    def reject_join_request(
        request: Request,
        team_id: str,
        request_id: str,
        body: RejectTeamJoinRequest | None = None,
    ) -> dict[str, Any]:
        actor, tenant_id = deps.require_admin(request, team_id)
        try:
            application, changed = deps.store.reject_join_request(
                request_id,
                tenant_id=tenant_id,
                room_id=team_id,
                decided_by=actor or "local",
                reason=(body.reason if body is not None else ""),
            )
        except (InvitationError, ValueError) as exc:
            raise request_failure(exc) from exc
        return {
            "ok": True,
            "changed": changed,
            "team_id": team_id,
            "join_request": join_request_payload(application, admin=True),
        }


def register_team_invitation_routes(
    *,
    router: Any,
    teams: dict[str, TeamRoomWire],
    lock: Any,
    store: TeamInvitationStore,
    require_auth: bool,
    principal_for: Callable[[Any], Any],
    tenant_for: Callable[[Any], str],
    require_admin: Callable[[Any, str], tuple[str | None, str]],
    require_member: Callable[[Any, str], str | None],
    save_rooms: Callable[[], None],
    room_payload: Callable[[TeamRoomWire], dict[str, Any]],
    join_policy_for: Callable[[TeamRoomWire], str],
    project_id_for: Callable[[TeamRoomWire], str | None],
    refresh_rooms: Callable[[], None],
    group_store: Any = None,
    notify_team_update: Callable[[str, TeamRoomWire], Awaitable[None]] | None = None,
) -> None:
    """Attach create/list/revoke/preview/join routes to a Team Room router."""
    deps = TeamInvitationRouteDeps(
        router=router,
        teams=teams,
        lock=lock,
        store=store,
        require_auth=require_auth,
        principal_for=principal_for,
        tenant_for=tenant_for,
        require_admin=require_admin,
        require_member=require_member,
        save_rooms=save_rooms,
        room_payload=room_payload,
        join_policy_for=join_policy_for,
        project_id_for=project_id_for,
        refresh_rooms=refresh_rooms,
        group_store=group_store,
        notify_team_update=notify_team_update,
    )
    _register_invite_management_routes(deps)
    _register_join_policy_routes(deps)
    _register_join_request_admin_routes(deps)
    register_join_request_approval_route(deps)
    _register_invite_applicant_routes(deps)
    register_invite_join_route(deps)


def _register_invite_applicant_routes(deps: TeamInvitationRouteDeps) -> None:
    """Register invite preview and applicant join-request polling/withdrawal routes."""

    @deps.router.get("/api/team-invites/{token}")
    def inspect_invite(request: Request, token: str) -> dict[str, Any]:
        deps.refresh_rooms()
        principal = deps.principal_for(request)
        actor = principal.actor_id if principal is not None else None
        tenant_id = deps.tenant_for(request)
        invitation = usable_invitation(deps.store, token, tenant_id)
        with deps.lock:
            team = deps.teams.get(str(invitation["room_id"]))
            if team is None or team.tenant_id != tenant_id:
                raise HTTPException(404, "invite not found")
            active_participants = [
                participant for participant in team.participants if participant.status != "removed"
            ]
            join_policy = deps.join_policy_for(team)
            already_member = bool(
                actor
                and (
                    actor == team.owner_id
                    or any(
                        participant.actor_id == actor and participant.status != "removed"
                        for participant in team.participants
                    )
                )
            )
            return {
                "invite": preview_invite_payload(invitation),
                # Project destinations are an authorization boundary: an
                # applicant receives the canonical thread only after approval.
                "thread_id": (
                    team.thread_id if join_policy == "direct_join" or already_member else None
                ),
                "join_policy": join_policy,
                "team": {
                    "id": team.id,
                    "name": team.name,
                    "member_count": len(team.members),
                    "participant_count": len(active_participants),
                },
            }

    @deps.router.get("/api/team-invites/{token}/join-request")
    def get_own_join_request(
        request: Request,
        token: str,
        participant_id: str | None = None,
    ) -> dict[str, Any]:
        deps.refresh_rooms()
        principal = deps.principal_for(request)
        if principal is not None and principal.actor_id:
            lookup_actor_id = principal.actor_id
            lookup_tenant_id = principal.tenant_id
        elif not deps.require_auth and (participant_id or "").strip():
            lookup_actor_id = str(participant_id).strip()
            lookup_tenant_id = "local"
        else:
            raise HTTPException(401, "authentication required")
        try:
            application = deps.store.join_request_for_actor_token(
                token,
                tenant_id=lookup_tenant_id,
                actor_id=lookup_actor_id,
            )
        except ValueError as exc:
            raise HTTPException(404, "join request not found") from exc
        if application is None:
            raise HTTPException(404, "join request not found")
        with deps.lock:
            team = deps.teams.get(str(application["room_id"]))
            if team is None or team.tenant_id != lookup_tenant_id:
                raise HTTPException(404, "join request not found")
            participant = next(
                (
                    item
                    for item in team.participants
                    if item.status != "removed"
                    and (
                        item.actor_id == lookup_actor_id
                        or (not deps.require_auth and item.id == lookup_actor_id)
                    )
                ),
                None,
            )
            # Membership is authoritative.  A room may switch from approval
            # to direct join after a historical rejection/withdrawal; the
            # audit row keeps that history while the polling surface must not
            # tell an active member they are still outside the room.
            joined = participant is not None
            participant_payload = participant.model_dump() if participant is not None else None
            return {
                "outcome": "joined" if joined else application["status"],
                "join_policy": deps.join_policy_for(team),
                "join_request": join_request_payload(application, admin=False),
                "participant": participant_payload,
                "team": deps.room_payload(team) if joined else {"id": team.id, "name": team.name},
                "thread_id": team.thread_id if joined else None,
            }

    @deps.router.delete("/api/team-invites/{token}/join-request")
    def withdraw_own_join_request(
        request: Request,
        token: str,
        participant_id: str | None = None,
    ) -> dict[str, Any]:
        principal = deps.principal_for(request)
        if principal is not None and principal.actor_id:
            lookup_actor_id = principal.actor_id
            lookup_tenant_id = principal.tenant_id
        elif not deps.require_auth and (participant_id or "").strip():
            lookup_actor_id = str(participant_id).strip()
            lookup_tenant_id = "local"
        else:
            raise HTTPException(401, "authentication required")
        try:
            application = deps.store.withdraw_join_request(
                token,
                tenant_id=lookup_tenant_id,
                actor_id=lookup_actor_id,
            )
        except (InvitationError, ValueError) as exc:
            raise request_failure(exc) from exc
        return {
            "ok": True,
            "outcome": application["status"],
            "join_request": join_request_payload(application, admin=False),
        }


def scrub_legacy_room_invites(path: Path) -> None:
    """Remove plaintext invite fields from old room snapshots in place."""

    def _scrub(raw: Any) -> JsonMutation[None]:
        items = raw.get("teams") if isinstance(raw, dict) else raw
        if not isinstance(items, list):
            return JsonMutation(None, changed=False)
        changed = False
        for item in items:
            if not isinstance(item, dict):
                continue
            for field in ("invite_token", "invite_role", "invite_created_at"):
                if field in item:
                    item.pop(field, None)
                    changed = True
        return JsonMutation(None, changed=changed)

    try:
        mutate_json_file(
            path,
            default_factory=dict,
            validate=lambda _raw: None,
            mutate=_scrub,
            indent=2,
        )
    except TransactionalFileError:
        # Preserve the prior tolerant startup behavior for corrupt/unreadable
        # legacy files. The strict room loader remains the runtime authority.
        return


__all__ = ["register_team_invitation_routes", "scrub_legacy_room_invites"]
