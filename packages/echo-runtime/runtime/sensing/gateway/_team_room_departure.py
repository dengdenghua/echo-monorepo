"""Scoped socket departure and floor maintenance, separate from WS framing."""

from __future__ import annotations

import asyncio
import contextlib
from typing import TYPE_CHECKING, Any

from ._team_room_presence import room_presence_scope
from .team_speaker_policy import _TURN_POLICIES, _next_speaker, _normalize_speaker_policy, _now

if TYPE_CHECKING:
    from .team_rooms_models import TeamRoomWire


def _departure_update(
    current: TeamRoomWire, participant_id: str, left_at: str, peer_online: bool
) -> tuple[TeamRoomWire, bool]:
    participants = [
        p.model_copy(
            update={"last_seen_at": left_at, "status": "active" if peer_online else "offline"}
        )
        if p.id == participant_id and p.status != "removed"
        else p
        for p in current.participants
    ]
    updates: dict[str, Any] = {"participants": participants, "updated_at": left_at}
    # A concurrent moderator may already have passed the floor or changed the queue.
    policy = _normalize_speaker_policy(current.speaker_policy)
    if (
        not peer_online
        and policy in _TURN_POLICIES
        and current.current_speaker_id == participant_id
    ):
        rebuilt = current.model_copy(update={"participants": participants})
        updates["current_speaker_id"] = (
            _next_speaker(rebuilt, participant_id) if policy == "round_robin" else None
        )
    if not peer_online and participant_id in current.floor_requests:
        updates["floor_requests"] = [q for q in current.floor_requests if q != participant_id]
    floor_changed = "current_speaker_id" in updates or "floor_requests" in updates
    return current.model_copy(update=updates), floor_changed


def disconnect_room(ctx: Any, ws: Any, team_id: str, participant_id: str) -> TeamRoomWire | None:
    from fastapi import HTTPException

    from ._team_room_persistence import is_room_state_conflict

    departing = None
    for attempt in range(3):
        ctx.refresh()
        with ctx.lock:
            room = ctx.live_sockets.get(team_id, {})
            if departing is None:
                if room.get(participant_id) is not ws:
                    return None
                room.pop(participant_id, None)
                ctx.socket_loops.get(team_id, {}).pop(participant_id, None)
            elif participant_id in room:
                # A replacement socket took ownership during the refresh.
                return None

            current = ctx.teams.get(team_id)
            if current is None:
                return None
            member = next((p for p in current.participants if p.id == participant_id), None)
            if member is None or member.status == "removed":
                return None
            identity = (current.tenant_id, current.created_at, member.actor_id, member.joined_at)
            scope = room_presence_scope(current)
            left_at = _now()
            if departing is None:
                departing = identity
                ctx.presence_seen[(team_id, participant_id)] = left_at
                if ctx.live_presence is not None:
                    ctx.live_presence.prepare(
                        "room",
                        scope,
                        [{"member_id": participant_id, "last_seen_at": left_at, "online": False}],
                        complete=False,
                    )
            elif departing != identity:
                return None

            peer_online = bool(
                ctx.live_presence is not None
                and ctx.live_presence.values("room", scope).get(participant_id, {}).get("online")
            )
            if attempt and peer_online and member.status == "active":
                return None
            new_team, floor_changed = _departure_update(
                current, participant_id, left_at, peer_online
            )
            ctx.teams[team_id] = new_team
            try:
                ctx.save()
            except HTTPException as exc:
                ctx.teams[team_id] = current
                if not is_room_state_conflict(exc, team_id):
                    raise
                continue
            return new_team if floor_changed else None

    # A disconnect cannot send an HTTP conflict or broadcast an uncommitted floor.
    ctx.refresh()
    return None


async def close_superseded_socket(ws: Any, loop: Any, current_loop: Any) -> None:
    """Best-effort close when a participant opens a replacement tab/socket."""
    if ws is None:
        return
    with contextlib.suppress(Exception):
        if loop is None or loop is current_loop:
            await asyncio.wait_for(ws.close(code=4001, reason="superseded"), timeout=1.0)
        elif not loop.is_closed():
            closed = asyncio.run_coroutine_threadsafe(
                ws.close(code=4001, reason="superseded"),
                loop,
            )
            await asyncio.wait_for(asyncio.wrap_future(closed), timeout=1.0)
