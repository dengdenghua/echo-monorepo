"""Route handlers and shared state helpers for ``team_rooms_router``."""

from __future__ import annotations

import asyncio
import contextlib
import logging
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from threading import Lock
from typing import Any

from runtime.memory.cowork.team_invitation_store import TeamInvitationStore
from runtime.safety.auth.principal import CurrentPrincipal
from runtime.safety.auth.websocket_auth import WebSocketAuthConfig, require_connection_principal

from ._team_room_presence import overlay_room_presence
from ._team_rooms_access import TeamRoomAccess
from ._team_rooms_state import _room_payload
from .team_rooms_models import (
    CreateTeamRoomRequest,
    TeamMemberWire,
    TeamParticipantWire,
    TeamRoomWire,
    UpdateDelegationRequest,
    UpdateSpeakerPolicyRequest,
    UpdateTeamParticipantRequest,
)
from .team_speaker_policy import (
    _caller_is_team_admin,
    _initial_floor_state,
    _normalize_participant_role,
    _normalize_participant_status,
    _normalize_speak_mode,
    _normalize_speaker_policy,
    _now,
)

_LOG = logging.getLogger("echo.team_rooms")

try:
    from fastapi import HTTPException, Request, WebSocket

    FASTAPI_AVAILABLE = True
except ImportError:  # pragma: no cover
    FASTAPI_AVAILABLE = False
    HTTPException = None  # type: ignore[assignment,misc]
    Request = None  # type: ignore[assignment,misc]
    WebSocket = None  # type: ignore[assignment,misc]


async def _close_participant_socket(
    socket: WebSocket | None,
    socket_loop: asyncio.AbstractEventLoop | None,
) -> None:
    if socket is None:
        return
    with contextlib.suppress(Exception):
        current_loop = asyncio.get_running_loop()
        if socket_loop is None or socket_loop is current_loop:
            await socket.close(code=4403)
        elif not socket_loop.is_closed():
            closed = asyncio.run_coroutine_threadsafe(socket.close(code=4403), socket_loop)
            await asyncio.wrap_future(closed)


@dataclass
class TeamRoomsRouterState:
    """Mutable state and operations backing ``create_team_rooms_router``."""

    path: Path
    lock: Lock
    teams: dict[str, TeamRoomWire]
    persisted_teams: dict[str, TeamRoomWire]
    invite_store: TeamInvitationStore
    live_presence: Any
    identity_store: Any
    require_auth: bool
    auth_config: WebSocketAuthConfig
    legacy_tenant_for_owner: Callable[[str | None], str]
    reset_callback: Any = None
    room_projection: Callable[[dict[str, Any]], None] | None = None
    room_delete_projection: Callable[[str], None] | None = None
    project_store_holder: dict[str, Any] = field(default_factory=dict)
    group_store_holder: dict[str, Any] = field(default_factory=dict)
    live_sockets: dict[str, dict[str, WebSocket]] = field(default_factory=dict)
    socket_loops: dict[str, dict[str, asyncio.AbstractEventLoop]] = field(default_factory=dict)
    presence_seen: dict[tuple[str, str], str] = field(default_factory=dict)
    room_access: TeamRoomAccess = field(init=False)
    broadcaster: Any = None

    def __post_init__(self) -> None:
        self.room_access = TeamRoomAccess(
            teams=self.teams,
            lock=self.lock,
            require_auth=self.require_auth,
            principal=self.principal,
            tenant=self.tenant,
            http_exception=HTTPException,
            refresh=self.refresh_state,
        )

    def project_binding_for_room(self, team: TeamRoomWire) -> tuple[str | None, bool]:
        bound_store = self.project_store_holder.get("store")
        thread_id = str(team.thread_id or "").strip()
        resolver = getattr(bound_store, "project_for_thread", None)
        if not thread_id or not callable(resolver):
            return None, False
        try:
            project = resolver(thread_id)
        except Exception:  # noqa: BLE001 - policy resolution must fail closed
            _LOG.warning("project binding lookup failed for team %s", team.id, exc_info=True)
            return None, True
        if project is None:
            return None, False
        project_tenant = str(getattr(project, "tenant_id", "") or "").strip()
        if self.require_auth and project_tenant != team.tenant_id:
            return None, False
        if (
            not self.require_auth
            and project_tenant
            and project_tenant not in {"local", team.tenant_id}
        ):
            return None, False
        project_id = str(getattr(project, "id", "") or "").strip()
        return project_id or None, False

    def project_id_for_room(self, team: TeamRoomWire) -> str | None:
        project_id, _lookup_failed = self.project_binding_for_room(team)
        return project_id

    def join_policy_for_room(self, team: TeamRoomWire) -> str:
        override = str(team.join_policy_override or "").strip()
        if override in {"direct_join", "apply_then_join"}:
            return override
        project_id, lookup_failed = self.project_binding_for_room(team)
        return "apply_then_join" if project_id is not None or lookup_failed else "direct_join"

    def public_room_payload(self, team: TeamRoomWire) -> dict[str, Any]:
        project_id, lookup_failed = self.project_binding_for_room(team)
        override = str(team.join_policy_override or "").strip()
        join_policy = (
            override
            if override in {"direct_join", "apply_then_join"}
            else ("apply_then_join" if project_id is not None or lookup_failed else "direct_join")
        )
        return _room_payload(team, join_policy=join_policy, project_id=project_id)

    def principal(self, request: Any) -> CurrentPrincipal | None:
        state = getattr(request, "state", None)
        cached = getattr(state, "principal", None) if state is not None else None
        if isinstance(cached, CurrentPrincipal):
            return cached
        return require_connection_principal(request, self.auth_config)

    def tenant(self, request: Any) -> str:
        principal = self.principal(request)
        return principal.tenant_id if principal is not None else "local"

    def refresh_state(self) -> None:
        from ._team_room_persistence import refresh_team_room_state

        with self.lock:
            durable = refresh_team_room_state(
                path=self.path,
                legacy_tenant_for_owner=self.legacy_tenant_for_owner,
            )
            self.teams.clear()
            self.teams.update(
                overlay_room_presence(durable, self.presence_seen, self.live_presence)
            )
            self.persisted_teams = dict(durable)

    def assert_room_creatable(self, team_id: str, tenant_id: str, owner_id: str) -> None:
        del tenant_id, owner_id
        bound_group_store = self.group_store_holder.get("store")
        if bound_group_store is None:
            return
        lease = bound_group_store.room_delete_lease(team_id)
        if lease is None:
            return
        code = "TEAM_ROOM_DELETED" if lease.finalized else "TEAM_ROOM_DELETE_IN_PROGRESS"
        raise HTTPException(
            409,
            {
                "code": code,
                "message": "a deleted Team Room id cannot be reused",
                "team_id": team_id,
            },
        )

    def save(self) -> None:
        from ._team_room_persistence import merge_team_room_state

        merged = merge_team_room_state(
            path=self.path,
            local=dict(self.teams),
            baseline=dict(self.persisted_teams),
            legacy_tenant_for_owner=self.legacy_tenant_for_owner,
        )
        self.teams.clear()
        self.teams.update(overlay_room_presence(merged, self.presence_seen, self.live_presence))
        self.persisted_teams = dict(merged)
        if self.room_projection is not None:
            for team in list(merged.values()):
                try:
                    self.room_projection(self.public_room_payload(team))
                except Exception:  # noqa: BLE001 - projection must not block room writes
                    _LOG.warning("team room projection failed for %s", team.id, exc_info=True)

    def project_room_delete(self, room_id: str) -> None:
        if self.room_delete_projection is not None:
            self.room_delete_projection(room_id)

    def delete_reserved_team_state(
        self,
        team_id: str,
        tenant_id: str,
        owner_id: str,
    ) -> TeamRoomWire | None:
        from ._team_room_persistence import delete_reserved_team_room_state

        merged, deleted = delete_reserved_team_room_state(
            path=self.path,
            team_id=team_id,
            tenant_id=tenant_id,
            owner_id=owner_id,
            legacy_tenant_for_owner=self.legacy_tenant_for_owner,
        )
        self.teams.clear()
        self.teams.update(merged)
        self.persisted_teams = dict(merged)
        return deleted

    def reset_state(self) -> None:
        with self.lock:
            self.teams.clear()
            self.live_sockets.clear()
            self.presence_seen.clear()
            self.invite_store.clear()
        if callable(self.reset_callback):
            self.reset_callback()

    def create_team_for_actor(
        self,
        actor: str | None,
        tenant_id: str,
        body: CreateTeamRoomRequest,
        *,
        exact_id: bool = False,
    ) -> TeamRoomWire:
        from ._team_room_creation import create_team_for_actor

        self.refresh_state()
        owner_display_name: str | None = None
        if (
            actor
            and self.identity_store is not None
            and callable(getattr(self.identity_store, "get", None))
        ):
            ident = self.identity_store.get(actor)
            meta = getattr(ident, "metadata", None) if ident is not None else None
            if isinstance(meta, dict):
                owner_display_name = str(meta.get("display_name") or "").strip() or None
        return create_team_for_actor(
            actor=actor,
            tenant_id=tenant_id,
            body=body,
            exact_id=exact_id,
            lock=self.lock,
            teams=self.teams,
            save=self.save,
            assert_creatable=self.assert_room_creatable,
            owner_display_name=owner_display_name,
        )

    def create_team_from_payload(
        self,
        request: Request,
        payload: dict[str, Any],
        *,
        exact_id: bool = False,
    ) -> dict[str, Any]:
        body = CreateTeamRoomRequest.model_validate(payload)
        principal = self.principal(request)
        actor = principal.actor_id if principal is not None else None
        tenant_id = principal.tenant_id if principal is not None else "local"
        return self.public_room_payload(
            self.create_team_for_actor(actor, tenant_id, body, exact_id=exact_id)
        )

    def create_team_from_payload_exact(
        self,
        request: Request,
        payload: dict[str, Any],
    ) -> dict[str, Any]:
        return self.create_team_from_payload(request, payload, exact_id=True)

    def _apply_team_room_update_locked(
        self,
        team_id: str,
        body: CreateTeamRoomRequest,
    ) -> TeamRoomWire:
        current = self.teams.get(team_id)
        if current is None:
            raise HTTPException(404, f"team not found: {team_id}")
        name = body.name.strip() or current.name
        members = [m for m in body.members if m.name.strip()] or current.members
        leader_id = body.leaderId or current.leaderId or members[0].name
        if leader_id not in {m.name for m in members}:
            leader_id = members[0].name
        updated = current.model_copy(
            update={
                "name": name,
                "members": members,
                "leaderId": leader_id,
                "updated_at": _now(),
            }
        )
        self.teams[team_id] = updated
        self.save()
        return updated

    async def update_team_from_payload(
        self,
        request: Request,
        team_id: str,
        payload: dict[str, Any],
    ) -> dict[str, Any]:
        self.room_access.require_room_editor(request, team_id)
        body = CreateTeamRoomRequest.model_validate(payload)
        with self.lock:
            updated = self._apply_team_room_update_locked(team_id, body)
        await self.broadcaster.team_update(team_id, updated)
        return self.public_room_payload(updated)

    def active_participant(self, team_id: str, participant_id: str) -> TeamParticipantWire | None:
        team = self.teams.get(team_id)
        if team is None:
            return None
        participant = next((p for p in team.participants if p.id == participant_id), None)
        if participant is None or participant.status == "removed":
            return None
        return participant

    def bind_project_store(self, bound_store: Any) -> None:
        """Late-bind the ProjectStore created after this router at app boot."""
        self.project_store_holder["store"] = bound_store

    def bind_group_store(self, bound_store: Any) -> None:
        """Late-bind the canonical GroupStore used by collaboration routes."""
        self.group_store_holder["store"] = bound_store

    def replace_team_agent_members(
        self,
        request: Any,
        team_id: str,
        members: list[Any],
        leader_id: str | None = None,
    ) -> dict[str, Any]:
        """Project a canonical GroupStore AI roster into a linked TeamRoom."""
        _actor, tenant_id = self.room_access.require_invite_admin(request, team_id)
        normalized: list[TeamMemberWire] = []
        seen: set[str] = set()
        for raw in members:
            try:
                item = (
                    raw if isinstance(raw, TeamMemberWire) else TeamMemberWire.model_validate(raw)
                )
            except (TypeError, ValueError) as exc:
                raise HTTPException(400, "invalid team agent member") from exc
            name = item.name.strip()
            if not name or name in seen:
                continue
            seen.add(name)
            normalized.append(item.model_copy(update={"name": name}))
        with self.lock:
            current = self.teams.get(team_id)
            if current is None:
                raise HTTPException(404, f"team not found: {team_id}")
            if current.tenant_id != tenant_id:
                raise HTTPException(403, f"not a member of team {team_id}")
            candidate_leader: str | None = str(leader_id or current.leaderId or "").strip() or None
            names = {item.name for item in normalized}
            if candidate_leader not in names:
                candidate_leader = normalized[0].name if normalized else None
            updated = current.model_copy(
                update={
                    "members": normalized,
                    "leaderId": candidate_leader,
                    "updated_at": _now(),
                }
            )
            self.teams[team_id] = updated
            try:
                self.save()
            except Exception:
                self.teams[team_id] = current
                raise
            return self.public_room_payload(updated)

    def schedule_broadcast(self, room_id: str, coro: Any) -> None:
        loops = self.socket_loops.get(room_id, {})
        target_loop = next(
            (loop for loop in loops.values() if loop is not None and not loop.is_closed()),
            None,
        )
        if target_loop is None:
            with contextlib.suppress(Exception):
                coro.close()
            return
        with contextlib.suppress(Exception):
            asyncio.run_coroutine_threadsafe(coro, target_loop)

    def list_visible_teams(self, request: Request) -> dict[str, Any]:
        self.refresh_state()
        principal = self.principal(request)
        actor = principal.actor_id if principal is not None else None
        with self.lock:
            all_teams = sorted(
                self.teams.values(),
                key=lambda team: team.updated_at,
                reverse=True,
            )
            if self.require_auth and principal is not None and actor:
                visible = [
                    team
                    for team in all_teams
                    if team.tenant_id == principal.tenant_id
                    and (
                        actor == getattr(team, "owner_id", None)
                        or any(
                            getattr(p, "actor_id", None) == actor and p.status != "removed"
                            for p in team.participants
                        )
                    )
                ]
            else:
                visible = list(all_teams)
            return {
                "teams": [self.public_room_payload(team) for team in visible],
                "count": len(visible),
            }

    def update_team_sync(
        self,
        request: Request,
        team_id: str,
        body: CreateTeamRoomRequest,
    ) -> dict[str, Any]:
        self.room_access.require_room_editor(request, team_id)
        with self.lock:
            updated = self._apply_team_room_update_locked(team_id, body)
            return self.public_room_payload(updated)

    async def apply_participant_update(
        self,
        request: Request,
        team_id: str,
        participant_id: str,
        body: UpdateTeamParticipantRequest,
    ) -> dict[str, Any]:
        actor = self.room_access.require_member(request, team_id)
        removed_socket: WebSocket | None = None
        removed_loop: asyncio.AbstractEventLoop | None = None
        with self.lock:
            team = self.teams.get(team_id)
            if team is None:
                raise HTTPException(404, f"team not found: {team_id}")
            current = next((p for p in team.participants if p.id == participant_id), None)
            if current is None:
                raise HTTPException(404, f"participant not found: {participant_id}")
            next_role = (
                _normalize_participant_role(body.role)
                if body.role is not None
                else _normalize_participant_role(current.role)
            )
            next_status = _normalize_participant_status(body.status or current.status)
            next_muted = body.muted if body.muted is not None else bool(current.muted)
            if self.require_auth and actor is not None and not _caller_is_team_admin(team, actor):
                is_self = getattr(current, "actor_id", None) == actor
                if (
                    next_role != _normalize_participant_role(current.role)
                    or next_status != _normalize_participant_status(current.status)
                    or next_muted != bool(current.muted)
                ):
                    raise HTTPException(
                        403,
                        "only the team owner can change a participant's role, status, or mute",
                    )
                if not is_self:
                    raise HTTPException(403, "you can only update your own participant entry")
            if current.role == "owner" and (next_role != "owner" or next_status == "removed"):
                other_owners = [
                    p
                    for p in team.participants
                    if p.id != participant_id
                    and p.status != "removed"
                    and _normalize_participant_role(p.role) == "owner"
                ]
                if not other_owners:
                    raise HTTPException(400, "team must keep at least one owner")
            next_name = (
                body.display_name.strip()
                if body.display_name is not None and body.display_name.strip()
                else current.display_name
            )
            now = _now()
            updated_participant = current.model_copy(
                update={
                    "display_name": next_name,
                    "role": next_role,
                    "status": next_status,
                    "muted": next_muted,
                    "last_seen_at": now,
                }
            )
            participants = [
                updated_participant if p.id == participant_id else p for p in team.participants
            ]
            team = team.model_copy(update={"participants": participants, "updated_at": now})
            self.teams[team_id] = team
            if next_status == "removed":
                removed_socket = self.live_sockets.get(team_id, {}).pop(participant_id, None)
                removed_loop = self.socket_loops.get(team_id, {}).pop(participant_id, None)
            self.save()
        await _close_participant_socket(removed_socket, removed_loop)
        await self.broadcaster.team_update(team_id, team)
        await self.broadcaster.presence(team_id)
        return {
            "team": self.public_room_payload(team),
            "participant": updated_participant.model_dump(),
        }

    async def apply_speaker_policy_update(
        self,
        request: Request,
        team_id: str,
        body: UpdateSpeakerPolicyRequest,
    ) -> dict[str, Any]:
        self.room_access.require_owner(request, team_id)
        policy = _normalize_speaker_policy(body.speaker_policy)
        with self.lock:
            team = self.teams.get(team_id)
            if team is None:
                raise HTTPException(404, f"team not found: {team_id}")
            team = team.model_copy(
                update={
                    "speaker_policy": policy,
                    **_initial_floor_state(team, policy),
                    "updated_at": _now(),
                }
            )
            self.teams[team_id] = team
            self.save()
        await self.broadcaster.team_update(team_id, team)
        return {"team": self.public_room_payload(team), "speaker_policy": policy}

    async def apply_delegation_update(
        self,
        request: Request,
        team_id: str,
        participant_id: str,
        body: UpdateDelegationRequest,
    ) -> dict[str, Any]:
        actor = self.room_access.require_member(request, team_id)
        mode = _normalize_speak_mode(body.speak_mode)
        twin = (body.twin_agent_id or "").strip() or None
        host = (body.host_id or "").strip() or None
        with self.lock:
            team = self.teams.get(team_id)
            if team is None:
                raise HTTPException(404, f"team not found: {team_id}")
            current = next((p for p in team.participants if p.id == participant_id), None)
            if current is None:
                raise HTTPException(404, f"participant not found: {participant_id}")
            if (
                self.require_auth
                and actor is not None
                and getattr(current, "actor_id", None) != actor
            ):
                raise HTTPException(
                    403, "only the participant themselves can set their speaking delegation"
                )
            if mode == "twin" and not twin:
                raise HTTPException(400, "twin mode requires twin_agent_id")
            if mode == "hosted" and not host:
                raise HTTPException(400, "hosted mode requires host_id")
            updated = current.model_copy(
                update={
                    "speak_mode": mode,
                    "twin_agent_id": twin if mode == "twin" else None,
                    "host_id": host if mode == "hosted" else None,
                    "last_seen_at": _now(),
                }
            )
            participants = [updated if p.id == participant_id else p for p in team.participants]
            team = team.model_copy(update={"participants": participants, "updated_at": _now()})
            self.teams[team_id] = team
            self.save()
        await self.broadcaster.team_update(team_id, team)
        return {"team": self.public_room_payload(team), "participant": updated.model_dump()}

    async def apply_participant_removal(
        self,
        request: Request,
        team_id: str,
        participant_id: str,
    ) -> dict[str, Any]:
        actor = self.room_access.require_member(request, team_id)
        socket: WebSocket | None = None
        socket_loop: asyncio.AbstractEventLoop | None = None
        with self.lock:
            team = self.teams.get(team_id)
            if team is None:
                raise HTTPException(404, f"team not found: {team_id}")
            current = next((p for p in team.participants if p.id == participant_id), None)
            if current is None:
                raise HTTPException(404, f"participant not found: {participant_id}")
            if (
                self.require_auth
                and actor is not None
                and not _caller_is_team_admin(team, actor)
                and getattr(current, "actor_id", None) != actor
            ):
                raise HTTPException(403, "only the team owner can remove other participants")
            if current.role == "owner":
                other_owners = [
                    p
                    for p in team.participants
                    if p.id != participant_id
                    and p.status != "removed"
                    and _normalize_participant_role(p.role) == "owner"
                ]
                if not other_owners:
                    raise HTTPException(400, "team must keep at least one owner")
            now = _now()
            participants = [
                p.model_copy(update={"status": "removed", "last_seen_at": now})
                if p.id == participant_id
                else p
                for p in team.participants
            ]
            team = team.model_copy(update={"participants": participants, "updated_at": now})
            self.teams[team_id] = team
            socket = self.live_sockets.get(team_id, {}).pop(participant_id, None)
            socket_loop = self.socket_loops.get(team_id, {}).pop(participant_id, None)
            self.save()
        await _close_participant_socket(socket, socket_loop)
        await self.broadcaster.team_update(team_id, team)
        await self.broadcaster.presence(team_id)
        return {
            "ok": True,
            "team": self.public_room_payload(team),
            "participant_id": participant_id,
        }


def register_team_room_crud_routes(router: Any, state: TeamRoomsRouterState) -> Callable[..., Any]:
    """Register `/api/teams` and `/api/teams/{team_id}` CRUD routes."""

    @router.get("/api/teams")
    def list_teams(request: Request) -> dict[str, Any]:
        return state.list_visible_teams(request)

    @router.post("/api/teams")
    def create_team(request: Request, body: CreateTeamRoomRequest) -> dict[str, Any]:
        principal = state.principal(request)
        actor = principal.actor_id if principal is not None else None
        tenant_id = principal.tenant_id if principal is not None else "local"
        team = state.create_team_for_actor(
            actor, tenant_id, body.model_copy(update={"thread_id": None})
        )
        return state.public_room_payload(team)

    @router.get("/api/teams/{team_id}")
    def get_team(request: Request, team_id: str) -> dict[str, Any]:
        state.room_access.require_member(request, team_id)
        with state.lock:
            team = state.teams.get(team_id)
            if team is None:
                raise HTTPException(404, f"team not found: {team_id}")
            return state.public_room_payload(team)

    @router.put("/api/teams/{team_id}")
    def update_team(
        request: Request,
        team_id: str,
        body: CreateTeamRoomRequest,
    ) -> dict[str, Any]:
        return state.update_team_sync(request, team_id, body)

    @router.delete("/api/teams/{team_id}")
    def delete_team(request: Request, team_id: str) -> dict[str, Any]:
        from ._team_room_delete import delete_team_room_fail_safe

        return delete_team_room_fail_safe(
            request=request,
            team_id=team_id,
            teams=state.teams,
            lock=state.lock,
            group_store=state.group_store_holder.get("store"),
            principal=state.principal,
            require_owner=state.room_access.require_owner,
            invite_store=state.invite_store,
            save=state.save,
            delete_reserved_state=state.delete_reserved_team_state,
            delete_projection=state.project_room_delete,
            notify_deleted=state.broadcaster.deleted,
        )

    return delete_team


def register_team_participant_routes(router: Any, state: TeamRoomsRouterState) -> None:
    """Register participant management and speaker-policy routes."""

    @router.patch("/api/teams/{team_id}/participants/{participant_id}")
    async def update_participant(
        request: Request,
        team_id: str,
        participant_id: str,
        body: UpdateTeamParticipantRequest,
    ) -> dict[str, Any]:
        return await state.apply_participant_update(request, team_id, participant_id, body)

    @router.patch("/api/teams/{team_id}/speaker-policy")
    async def update_speaker_policy(
        request: Request,
        team_id: str,
        body: UpdateSpeakerPolicyRequest,
    ) -> dict[str, Any]:
        return await state.apply_speaker_policy_update(request, team_id, body)

    @router.patch("/api/teams/{team_id}/participants/{participant_id}/delegation")
    async def update_delegation(
        request: Request,
        team_id: str,
        participant_id: str,
        body: UpdateDelegationRequest,
    ) -> dict[str, Any]:
        return await state.apply_delegation_update(request, team_id, participant_id, body)

    @router.delete("/api/teams/{team_id}/participants/{participant_id}")
    async def remove_participant(
        request: Request,
        team_id: str,
        participant_id: str,
    ) -> dict[str, Any]:
        return await state.apply_participant_removal(request, team_id, participant_id)


def attach_team_room_router_surface(
    *,
    router: Any,
    state: TeamRoomsRouterState,
    broadcaster: Any,
    delete_team: Callable[..., Any],
    bind_team_thread: Callable[..., Any],
    unbind_team_thread: Callable[..., Any],
    room_projection: Callable[[dict[str, Any]], None] | None,
) -> None:
    """Attach programmatic helpers and project-binding callbacks onto ``router``."""
    from ._team_rooms_state import _team_project_helpers

    router.broadcast = broadcaster.broadcast
    router.live_presence = state.live_presence
    router.create_team_from_payload = state.create_team_from_payload
    router.create_team_from_payload_exact = state.create_team_from_payload_exact
    router.delete_team_from_payload = delete_team
    router.bind_team_thread = bind_team_thread
    router.unbind_team_thread = unbind_team_thread
    router.update_team_from_payload = state.update_team_from_payload
    router.list_room_members = state.room_access.list_room_members
    router.get_room_participant = state.room_access.get_room_participant
    router.can_access_room = state.room_access.can_access_room
    router.bind_project_store = state.bind_project_store
    router.bind_group_store = state.bind_group_store
    router.refresh_project_binding, router.team_snapshot = _team_project_helpers(
        lock=state.lock,
        teams=state.teams,
        public_room_payload=state.public_room_payload,
        room_projection=room_projection,
        refresh=state.refresh_state,
    )
    router.replace_team_agent_members = state.replace_team_agent_members
    router.join_policy_for_room = state.join_policy_for_room
    router.reset_state = state.reset_state
    router.schedule_broadcast = state.schedule_broadcast
