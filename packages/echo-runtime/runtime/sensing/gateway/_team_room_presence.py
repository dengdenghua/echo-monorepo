"""Worker-local heartbeat timestamps, separate from durable room membership."""

from __future__ import annotations

import hashlib
import json
from datetime import UTC, datetime
from typing import Any

from .team_rooms_models import TeamParticipantWire, TeamRoomWire
from .team_speaker_policy import _normalize_participant_role


def resolve_socket_participant(
    team: TeamRoomWire,
    requested_id: str,
    display_name: str,
    actor: str | None,
    *,
    require_auth: bool,
    now: str,
) -> TeamParticipantWire | str:
    """Resolve the caller against this snapshot or return a rejection reason."""
    existing = next((p for p in team.participants if p.id == requested_id), None)
    if existing and existing.status == "removed":
        return "participant removed"
    if require_auth:
        if actor is None or (existing is not None and existing.actor_id != actor):
            return "participant actor mismatch"
        if existing is None:
            # A stale browser id can only resolve to an existing invited member.
            existing = next(
                (p for p in team.participants if p.actor_id == actor and p.status == "active"),
                None,
            )
            if existing is None:
                return "team invite required"
    elif existing and existing.actor_id and actor is not None and existing.actor_id != actor:
        return "participant actor mismatch"

    if existing is not None:
        # Reconnect is presence only. Retain the latest server-owned name,
        # mute, delegation and role, including changes made during a retry.
        return existing.model_copy(
            update={
                "role": _normalize_participant_role(existing.role),
                "actor_id": existing.actor_id or actor,
                "last_seen_at": now,
                "status": "active",
            }
        )
    return TeamParticipantWire(
        id=requested_id,
        display_name=display_name,
        role="member",
        actor_id=actor,
        joined_at=now,
        last_seen_at=now,
    )


def room_presence_scope(room: TeamRoomWire) -> str:
    """Tenant-scoped cache keys even for independently served data homes."""
    raw = json.dumps([room.tenant_id, room.id], ensure_ascii=False).encode("utf-8")
    return hashlib.sha256(raw).hexdigest()


def overlay_room_presence(
    rooms: dict[str, TeamRoomWire],
    seen: dict[tuple[str, str], str],
    live: Any = None,
) -> dict[str, TeamRoomWire]:
    valid = {
        (room_id, participant.id)
        for room_id, room in rooms.items()
        for participant in room.participants
        if participant.status != "removed"
    }
    for key in set(seen).difference(valid):
        seen.pop(key, None)
    live_seen = {
        (room_id, participant_id): value["last_seen_at"]
        for room_id, room in rooms.items()
        for participant_id, value in (
            live.values("room", room_presence_scope(room)).items() if live is not None else []
        )
    }

    def epoch(value: str) -> float:
        stamp = datetime.fromisoformat(value)
        return (stamp if stamp.tzinfo else stamp.replace(tzinfo=UTC)).timestamp()

    combined = dict(live_seen)
    for key, value in seen.items():
        if key not in combined or epoch(value) > epoch(combined[key]):
            combined[key] = value
    return {
        room_id: room.model_copy(
            update={
                "participants": [
                    participant.model_copy(
                        update={"last_seen_at": combined[(room_id, participant.id)]}
                    )
                    if (room_id, participant.id) in combined
                    else participant
                    for participant in room.participants
                ]
            }
        )
        for room_id, room in rooms.items()
    }
