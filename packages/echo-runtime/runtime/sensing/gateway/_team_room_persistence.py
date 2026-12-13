"""Cross-process optimistic persistence for Team Room state."""

from __future__ import annotations

from collections.abc import Callable
from pathlib import Path

from fastapi import HTTPException

from ._team_room_store import commit_room_delta, read_rooms, room_connection
from ._team_rooms_state import _room_storage_payload
from .team_rooms_models import TeamRoomWire


def is_room_state_conflict(exc: HTTPException, team_id: str) -> bool:
    """Only a stale revision of this very room is safe to refresh and retry."""
    return (
        exc.status_code == 409
        and isinstance(exc.detail, dict)
        and exc.detail.get("code") == "TEAM_ROOM_STATE_CONFLICT"
        and exc.detail.get("team_id") == team_id
    )


def _same_exact_room(left: TeamRoomWire, right: TeamRoomWire) -> bool:
    if not str(left.thread_id or "").strip() or left.thread_id != right.thread_id:
        return False
    left_payload = _room_storage_payload(left)
    right_payload = _room_storage_payload(right)
    for payload in (left_payload, right_payload):
        payload.pop("created_at", None)
        payload.pop("updated_at", None)
    return left_payload == right_payload


def merge_team_room_state(
    *,
    path: Path,
    local: dict[str, TeamRoomWire],
    baseline: dict[str, TeamRoomWire],
    legacy_tenant_for_owner: Callable[[str | None], str],
) -> dict[str, TeamRoomWire]:
    """Merge only this router's delta into the latest durable snapshot."""

    added = set(local).difference(baseline)
    deleted = set(baseline).difference(local)
    changed = {
        team_id
        for team_id in set(local).intersection(baseline)
        if _room_storage_payload(local[team_id]) != _room_storage_payload(baseline[team_id])
    }
    with room_connection(path, legacy_tenant_for_owner) as conn:
        conn.execute("BEGIN IMMEDIATE")
        durable = read_rooms(conn)
        for team_id in changed | deleted:
            current = durable.get(team_id)
            if current is None or _room_storage_payload(current) != _room_storage_payload(
                baseline[team_id]
            ):
                raise HTTPException(
                    409,
                    {
                        "code": "TEAM_ROOM_STATE_CONFLICT",
                        "message": "team room changed in another server worker; retry",
                        "team_id": team_id,
                    },
                )
        merged = dict(durable)
        for team_id in deleted:
            merged.pop(team_id, None)
        for team_id in changed:
            merged[team_id] = local[team_id]
        inserted: dict[str, TeamRoomWire] = {}
        for team_id in added:
            current = durable.get(team_id)
            if current is None:
                merged[team_id] = local[team_id]
                inserted[team_id] = local[team_id]
            elif not _same_exact_room(current, local[team_id]):
                raise HTTPException(
                    409,
                    {
                        "code": "TEAM_ROOM_STATE_CONFLICT",
                        "message": "team room id was created in another server worker",
                        "team_id": team_id,
                    },
                )
        commit_room_delta(conn, {key: local[key] for key in changed} | inserted, deleted)
        return merged


def delete_reserved_team_room_state(
    *,
    path: Path,
    team_id: str,
    tenant_id: str,
    owner_id: str,
    legacy_tenant_for_owner: Callable[[str | None], str],
) -> tuple[dict[str, TeamRoomWire], TeamRoomWire | None]:
    """Delete the latest scoped room after GroupStore granted a durable token."""

    with room_connection(path, legacy_tenant_for_owner) as conn:
        conn.execute("BEGIN IMMEDIATE")
        durable = read_rooms(conn)
        current = durable.get(team_id)
        if current is not None:
            if current.tenant_id != tenant_id or current.owner_id != owner_id:
                raise HTTPException(404, f"team not found: {team_id}")
            linked_thread_id = str(current.thread_id or "").strip()
            if linked_thread_id:
                raise HTTPException(
                    409,
                    {
                        "code": "TEAM_ROOM_LINKED",
                        "message": "unlink the collaboration thread before deleting this room",
                        "team_id": team_id,
                        "thread_id": linked_thread_id,
                    },
                )
        merged = dict(durable)
        merged.pop(team_id, None)
        commit_room_delta(conn, {}, {team_id} if current is not None else set())
        return merged, current


def refresh_team_room_state(
    *,
    path: Path,
    legacy_tenant_for_owner: Callable[[str | None], str],
) -> dict[str, TeamRoomWire]:
    """Read one strict, cross-process-consistent durable room snapshot."""

    with room_connection(path, legacy_tenant_for_owner) as conn:
        return read_rooms(conn)


__all__ = [
    "delete_reserved_team_room_state",
    "merge_team_room_state",
    "refresh_team_room_state",
]
