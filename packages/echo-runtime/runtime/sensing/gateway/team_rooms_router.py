"""Persistent team rooms API.

This is the backend foundation for cross-device Team mode and, later,
human collaboration rooms. It deliberately stores fixed AI team config
and human participants separately: AI team members drive agent routing;
participants represent real people who may join through invite links.
"""

from __future__ import annotations

import logging
from collections.abc import Awaitable, Callable
from functools import partial
from pathlib import Path
from threading import Lock
from typing import Any

from runtime.memory.cowork.team_invitation_store import TeamInvitationStore
from runtime.platform.process.paths import app_paths
from runtime.safety.auth.websocket_auth import WebSocketAuthConfig

from ._team_room_binding import team_thread_binding_helpers
from ._team_room_broadcast import TeamRoomBroadcast
from ._team_rooms_router_routes import (
    TeamRoomsRouterState,
    attach_team_room_router_surface,
    register_team_participant_routes,
    register_team_room_crud_routes,
)
from ._team_rooms_state import (
    _load_state,
    legacy_room_tenant,
)
from ._team_rooms_state import (
    _room_storage_payload as _room_storage_payload,
)
from ._team_rooms_state import (
    _save_state as _save_state,
)
from .team_invitations_router import (
    register_team_invitation_routes,
    scrub_legacy_room_invites,
)
from .team_rooms_models import (
    CreateTeamInviteRequest,
    CreateTeamRoomRequest,
    JoinInviteRequest,
    RejectTeamJoinRequest,
    TeamMemberWire,
    TeamParticipantWire,
    TeamRoomWire,
    UpdateDelegationRequest,
    UpdateSpeakerPolicyRequest,
    UpdateTeamJoinPolicyRequest,
    UpdateTeamParticipantRequest,
)
from .team_rooms_ws import (
    TeamRoomWsContext,
)
from .team_speaker_policy import (
    _authorized_to_speak_for as _authorized_to_speak_for,
)
from .team_speaker_policy import (
    _caller_is_team_admin as _caller_is_team_admin,
)
from .team_speaker_policy import (
    _initial_floor_state as _initial_floor_state,
)
from .team_speaker_policy import (
    _next_speaker as _next_speaker,
)
from .team_speaker_policy import (
    _normalize_participant_role as _normalize_participant_role,
)
from .team_speaker_policy import (
    _normalize_participant_status as _normalize_participant_status,
)
from .team_speaker_policy import (
    _normalize_speak_mode as _normalize_speak_mode,
)
from .team_speaker_policy import (
    _normalize_speaker_policy as _normalize_speaker_policy,
)
from .team_speaker_policy import (
    _now as _now,
)
from .team_speaker_policy import (
    _participant_can_speak as _participant_can_speak,
)

_LOG = logging.getLogger("echo.team_rooms")

try:
    from fastapi import APIRouter, HTTPException, Request, WebSocket

    FASTAPI_AVAILABLE = True
except ImportError:  # pragma: no cover
    FASTAPI_AVAILABLE = False
    APIRouter = None  # type: ignore[assignment,misc]
    HTTPException = None  # type: ignore[assignment,misc]
    Request = None  # type: ignore[assignment,misc]
    WebSocket = None  # type: ignore[assignment,misc]

from runtime.sensing._fastapi_guard import require_fastapi  # noqa: E402, I001 — after FASTAPI_AVAILABLE flag


def _attach_room_transcript(
    *,
    router: Any,
    ws_ctx: TeamRoomWsContext,
    state_path: Path | None,
    collaboration_store: Any,
    room_message_store: Any,
    room_message_provider: Any,
    room_message_projection: Any,
    room_receipt_projection: Any,
    require_member: Any,
) -> None:
    from ._team_room_transcript import register_team_transcript

    register_team_transcript(
        router,
        ws_ctx,
        state_path=state_path,
        canonical_store=collaboration_store,
        legacy_store=room_message_store,
        provider=room_message_provider,
        message_projection=room_message_projection,
        receipt_projection=room_receipt_projection,
        require_member=require_member,
    )


def create_team_rooms_router(
    *,
    state_path: Path | None = None,
    shared_bus: Any = None,
    live_presence: Any = None,
    identity_store: Any = None,
    require_auth: bool = False,
    jwt_secret: str | None = None,
    jwt_issuer: str | None = None,
    jwt_audience: str | None = None,
    reset_callback: Any = None,
    room_message_store: Any = None,
    collaboration_store: Any = None,
    room_projection: Callable[[dict[str, Any]], None] | None = None,
    room_delete_projection: Callable[[str], None] | None = None,
    room_message_projection: Callable[[str, dict[str, Any]], int | None] | None = None,
    room_receipt_projection: Callable[[str, dict[str, Any]], Any] | None = None,
    room_message_provider: Callable[[str, int, int, str], list[dict[str, Any]] | None]
    | None = None,
    invitation_store: TeamInvitationStore | None = None,
    project_store: Any = None,
    group_store: Any = None,
    twin_responder: (
        Callable[
            [TeamRoomWire, TeamParticipantWire, list[dict[str, Any]]],
            Awaitable[str | None],
        ]
        | None
    ) = None,
) -> Any:
    """Create `/api/teams/*` routes.

    ``twin_responder`` (optional) bridges the room to an agent runtime: when
    the turn-engine floor lands on a participant who bound a digital-twin
    agent, the WS handler calls it for a short line and emits it on that
    participant's behalf. Injected as a callback so this gateway module never
    imports the model/execution layer (it stays an import leaf). None
    disables twin speaking — the human/host paths are unaffected.
    """
    require_fastapi(__name__)

    router: Any = APIRouter(tags=["team-rooms"])
    path = state_path or (app_paths().data_dir / "team_rooms.json")
    lock = Lock()
    scrub_legacy_room_invites(path)

    _legacy_tenant_for_owner = partial(
        legacy_room_tenant, require_auth=require_auth, identity_store=identity_store
    )
    teams: dict[str, TeamRoomWire] = _load_state(
        path,
        legacy_tenant_for_owner=_legacy_tenant_for_owner,
    )
    invite_store = invitation_store or TeamInvitationStore(
        path.parent / "team_invitations.db" if state_path is not None else None
    )
    from runtime.memory.cowork.transient_presence import TransientPresence

    live_presence = live_presence or TransientPresence(shared_bus)
    auth_config = WebSocketAuthConfig(
        identity_store=identity_store,
        require_auth=require_auth,
        jwt_secret=jwt_secret,
        jwt_issuer=jwt_issuer,
        jwt_audience=jwt_audience,
    )
    state = TeamRoomsRouterState(
        path=path,
        lock=lock,
        teams=teams,
        persisted_teams=dict(teams),
        invite_store=invite_store,
        live_presence=live_presence,
        identity_store=identity_store,
        require_auth=require_auth,
        auth_config=auth_config,
        legacy_tenant_for_owner=_legacy_tenant_for_owner,
        reset_callback=reset_callback,
        room_projection=room_projection,
        room_delete_projection=room_delete_projection,
        project_store_holder={"store": project_store},
        group_store_holder={"store": group_store},
    )
    broadcaster = TeamRoomBroadcast(
        teams=state.teams,
        lock=state.lock,
        sockets=state.live_sockets,
        loops=state.socket_loops,
        refresh=state.refresh_state,
        room_payload=state.public_room_payload,
        seen=state.presence_seen,
        live=state.live_presence,
        bus=shared_bus,
    )
    state.broadcaster = broadcaster
    _bind_team_thread, _unbind_team_thread = team_thread_binding_helpers(
        lock=state.lock,
        teams=state.teams,
        require_admin=state.room_access.require_invite_admin,
        group_store=lambda: state.group_store_holder.get("store"),
        save=state.save,
        room_payload=state.public_room_payload,
        http_exception=HTTPException,
    )

    delete_team = register_team_room_crud_routes(router, state)
    register_team_participant_routes(router, state)
    attach_team_room_router_surface(
        router=router,
        state=state,
        broadcaster=broadcaster,
        delete_team=delete_team,
        bind_team_thread=_bind_team_thread,
        unbind_team_thread=_unbind_team_thread,
        room_projection=room_projection,
    )

    register_team_invitation_routes(
        router=router,
        teams=state.teams,
        lock=state.lock,
        store=state.invite_store,
        require_auth=require_auth,
        principal_for=state.principal,
        tenant_for=state.tenant,
        require_admin=state.room_access.require_invite_admin,
        require_member=state.room_access.require_member,
        save_rooms=state.save,
        room_payload=state.public_room_payload,
        join_policy_for=state.join_policy_for_room,
        project_id_for=state.project_id_for_room,
        refresh_rooms=state.refresh_state,
        group_store=lambda: state.group_store_holder.get("store"),
        notify_team_update=broadcaster.team_update,
    )
    _ws_ctx = TeamRoomWsContext(
        teams=state.teams,
        lock=state.lock,
        live_sockets=state.live_sockets,
        socket_loops=state.socket_loops,
        presence_seen=state.presence_seen,
        live_presence=state.live_presence,
        ws_auth=auth_config,
        save=state.save,
        broadcast=broadcaster.broadcast,
        broadcast_presence=broadcaster.presence,
        broadcast_floor=broadcaster.floor,
        active_participant=state.active_participant,
        refresh=state.refresh_state,
        require_auth=require_auth,
        twin_responder=twin_responder,
    )

    _attach_room_transcript(
        router=router,
        ws_ctx=_ws_ctx,
        state_path=state_path,
        collaboration_store=collaboration_store,
        room_message_store=room_message_store,
        room_message_provider=room_message_provider,
        room_message_projection=room_message_projection,
        room_receipt_projection=room_receipt_projection,
        require_member=state.room_access.require_member,
    )

    return router


__all__ = [
    "CreateTeamInviteRequest",
    "CreateTeamRoomRequest",
    "JoinInviteRequest",
    "RejectTeamJoinRequest",
    "TeamMemberWire",
    "TeamParticipantWire",
    "TeamRoomWire",
    "UpdateDelegationRequest",
    "UpdateTeamJoinPolicyRequest",
    "UpdateSpeakerPolicyRequest",
    "UpdateTeamParticipantRequest",
    "create_team_rooms_router",
    # Preserve existing speaker-policy imports after the split.
    "_authorized_to_speak_for",
    "_next_speaker",
    "_participant_can_speak",
]
