"""Admission, handshake, and frame dispatch helpers for team_rooms_ws."""

from __future__ import annotations

import asyncio
from typing import Any

from fastapi import HTTPException

from ._team_room_persistence import is_room_state_conflict
from ._team_room_presence import resolve_socket_participant
from .team_speaker_policy import (
    _authorized_to_speak_for,
    _normalize_speak_mode,
    _normalize_speaker_policy,
    _now,
    _participant_can_speak,
    advance_round_robin,
    apply_floor_request,
    apply_floor_yield,
)


async def admit_ws_participant(
    ctx: Any,
    ws: Any,
    *,
    team_id: str,
    requested_id: str,
    display_name: str,
    actor: str | None,
    tenant_id: str | None,
    owner_loop: asyncio.AbstractEventLoop,
) -> tuple[str | None, str, dict[str, Any] | None]:
    """Commit socket admission under optimistic retry and send rejection if denied."""
    participant_id: str | None = None
    ready_payload: dict[str, Any] | None = None
    reject_reason: str | None = None
    reject_code = 4403
    superseded_ws: Any = None
    superseded_loop: asyncio.AbstractEventLoop | None = None

    for _ in range(3):
        ctx.refresh()
        now = _now()
        with ctx.lock:
            team = ctx.teams.get(team_id)
            if team is None:
                reject_code = 4404
                break
            if ctx.require_auth and team.tenant_id != tenant_id:
                reject_reason = "participant actor mismatch"
                break
            participant = resolve_socket_participant(
                team, requested_id, display_name, actor, require_auth=ctx.require_auth, now=now
            )
            if isinstance(participant, str):
                reject_reason = participant
                break
            participant_id = participant.id
            participants = [p for p in team.participants if p.id != participant_id]
            participants.append(participant)
            joined = team.model_copy(update={"participants": participants, "updated_at": now})
            ctx.teams[team_id] = joined
            try:
                ctx.save()
            except HTTPException as exc:
                ctx.teams[team_id] = team
                if not is_room_state_conflict(exc, team_id):
                    reject_reason = "room state unavailable"
                    reject_code = 1011
                    break
                continue

            room_sockets = ctx.live_sockets.setdefault(team_id, {})
            room_loops = ctx.socket_loops.setdefault(team_id, {})
            prev_ws = room_sockets.get(participant_id)
            if prev_ws is not None and prev_ws is not ws:
                superseded_ws = prev_ws
                superseded_loop = room_loops.get(participant_id)
            room_sockets[participant_id] = ws
            room_loops[participant_id] = owner_loop
            ctx.presence_seen[(team_id, participant_id)] = now
            display_name = participant.display_name
            ready_payload = {"type": "ready", "server_time": now}
            break
    else:
        await ws.send_json({"type": "error", "code": "TEAM_ROOM_STATE_CONFLICT", "retryable": True})
        await ws.close(code=1013)
        return None, display_name, None

    if ready_payload is None:
        await ws.send_json({"type": "error", "message": reject_reason or "team not found"})
        await ws.close(code=reject_code)
        return None, display_name, None

    if superseded_ws is not None:
        from ._team_room_departure import close_superseded_socket

        await close_superseded_socket(superseded_ws, superseded_loop, owner_loop)

    return participant_id, display_name, ready_payload


async def send_ws_ready_handshake(
    ctx: Any,
    ws: Any,
    *,
    team_id: str,
    participant_id: str,
    actor: str | None,
    tenant_id: str | None,
    ready_payload: dict[str, Any],
) -> bool:
    """Attach cursor epoch + roster snapshot to ``ready_payload`` and send it."""
    if ctx.transcript is not None:
        try:
            ready_payload["cursor_epoch"] = await asyncio.to_thread(ctx.transcript.epoch, team_id)
        except Exception:  # noqa: BLE001 - no ready acknowledgement for an unavailable transcript
            from ._team_room_departure import disconnect_room

            disconnect_room(ctx, ws, team_id, participant_id)
            await ws.send_json(
                {
                    "type": "error",
                    "code": "room_transcript_unavailable",
                    "message": "Room messages are temporarily unavailable",
                    "retryable": True,
                }
            )
            await ws.close(code=1013)
            return False

    ctx.refresh()
    with ctx.lock:
        if ctx.live_sockets.get(team_id, {}).get(participant_id) is not ws:
            return False
        current_team = ctx.teams.get(team_id)
        member = ctx.active_participant(team_id, participant_id)
        if (
            member
            and current_team
            and (
                not ctx.require_auth
                or (member.actor_id == actor and current_team.tenant_id == tenant_id)
            )
        ):
            ready_payload.update(team=current_team.model_dump(), participant=member.model_dump())
    if "participant" not in ready_payload:
        await ws.close(code=4403)
        return False
    await asyncio.wait_for(ws.send_json(ready_payload), timeout=5.0)
    await ctx.broadcast_presence(team_id)
    return True


async def handle_ws_chat_message(
    ctx: Any,
    *,
    team_id: str,
    participant_id: str,
    active_participant: Any,
    current_team: Any,
    thread_id: str | None,
    msg: dict[str, Any],
    client_message_identity_fn: Any,
    remember_line_fn: Any,
    drive_round_robin_twins_fn: Any,
) -> None:
    """Process one inbound ``message`` frame: delegation, moderation, persist, and broadcast."""
    text = str(msg.get("text") or "").strip()
    if not text:
        return
    client_message_id, message_id = client_message_identity_fn(
        team_id,
        participant_id,
        msg.get("client_message_id"),
    )
    on_behalf_of = str(msg.get("on_behalf_of") or "").strip() or None
    speaker = active_participant
    spoken_by: str | None = None
    if on_behalf_of and on_behalf_of != participant_id:
        target = (
            next(
                (p for p in current_team.participants if p.id == on_behalf_of),
                None,
            )
            if current_team is not None
            else None
        )
        if target is None or not _authorized_to_speak_for(active_participant, target):
            await ctx.broadcast(
                team_id,
                {
                    "type": "error",
                    "code": "delegation_denied",
                    "client_message_id": client_message_id,
                    "message": f"not authorized to speak for {on_behalf_of}",
                },
                include=participant_id,
            )
            return
        speaker = target
        spoken_by = participant_id

    if current_team is None:
        allowed = False
        reason: str | None = "participant removed"
    else:
        allowed, reason = _participant_can_speak(current_team, speaker)
    if not allowed:
        await ctx.broadcast(
            team_id,
            {
                "type": "error",
                "code": "speech_denied",
                "client_message_id": client_message_id,
                "message": reason,
            },
            include=participant_id,
        )
        return

    msg_thread_id = str(msg.get("thread_id") or thread_id or "").strip() or None
    clean_text = text[:4000]
    via = _normalize_speak_mode(speaker.speak_mode) if spoken_by else None
    reply_to = msg.get("reply_to")
    message_metadata: dict[str, Any] = {"spoken_by": spoken_by, "via": via}
    if isinstance(reply_to, dict) and reply_to:
        message_metadata["reply_to"] = {
            key: reply_to[key]
            for key in ("message_id", "seq", "participant_id", "display_name", "text")
            if key in reply_to
        }
    try:
        persisted = await asyncio.to_thread(
            remember_line_fn,
            ctx,
            team_id,
            speaker.id,
            speaker.display_name,
            clean_text,
            message_id=message_id,
            client_message_id=client_message_id,
            metadata=message_metadata,
        )
    except Exception:  # noqa: BLE001 — return a retryable receipt, not a false echo
        await ctx.broadcast(
            team_id,
            {
                "type": "message:error",
                "team_id": team_id,
                "client_message_id": client_message_id,
                "code": "message_persistence_failed",
                "message": "Message was not saved. Try again.",
                "retryable": True,
            },
            include=participant_id,
        )
        return

    payload = {
        "type": "message",
        "team_id": team_id,
        "thread_id": msg_thread_id,
        **persisted,
        "delivery_status": "sent",
        "participant_id": speaker.id,
        "display_name": speaker.display_name,
        "spoken_by": spoken_by,
        "via": via,
        **({"reply_to": message_metadata["reply_to"]} if "reply_to" in message_metadata else {}),
        "text": clean_text,
        "created_at": persisted.get("created_at") or _now(),
    }
    await ctx.broadcast(team_id, payload)
    if (
        current_team is not None
        and _normalize_speaker_policy(current_team.speaker_policy) == "round_robin"
    ):
        with ctx.lock:
            advanced = ctx.teams.get(team_id)
            if advanced is not None:
                advanced = advance_round_robin(advanced, speaker.id)
                ctx.teams[team_id] = advanced
                ctx.save()
        if advanced is not None:
            await ctx.broadcast_floor(team_id, advanced)
            if ctx.twin_responder is not None:
                await drive_round_robin_twins_fn(ctx, team_id)


async def dispatch_ws_control_frame(
    ctx: Any,
    *,
    team_id: str,
    participant_id: str,
    display_name: str,
    active_participant: Any,
    current_team: Any,
    thread_id: str | None,
    msg: dict[str, Any],
    msg_type: str | None,
    dispatch_room_receipt_fn: Any,
    emit_to_peers_or_self_fn: Any,
    grant_floor_fn: Any,
) -> None:
    """Handle ping, receipt, cursor, thread:update, and floor_* websocket frames."""
    if msg_type in {"ping", "presence:ping"}:
        with ctx.lock:
            current = ctx.teams.get(team_id)
            if current is not None:
                seen = _now()
                participants = [
                    p.model_copy(update={"last_seen_at": seen}) if p.id == participant_id else p
                    for p in current.participants
                ]
                ctx.presence_seen[(team_id, participant_id)] = seen
                ctx.teams[team_id] = current.model_copy(update={"participants": participants})
        await ctx.broadcast(
            team_id,
            {"type": "pong", "server_time": _now()},
            include=participant_id,
        )
        await ctx.broadcast_presence(team_id)
    elif msg_type in {"message:delivered", "message:read"}:
        await dispatch_room_receipt_fn(ctx, team_id, participant_id, msg)
    elif msg_type == "cursor":
        msg_thread_id = str(msg.get("thread_id") or thread_id or "").strip() or None
        await ctx.broadcast(
            team_id,
            {
                "type": "cursor",
                "team_id": team_id,
                "thread_id": msg_thread_id,
                "participant_id": participant_id,
                "position": msg.get("position"),
                "server_time": _now(),
            },
            exclude=participant_id,
        )
    elif msg_type == "thread:update":
        msg_thread_id = str(msg.get("thread_id") or thread_id or "").strip() or None
        if not msg_thread_id:
            return
        await emit_to_peers_or_self_fn(
            {
                "type": "thread:update",
                "team_id": team_id,
                "thread_id": msg_thread_id,
                "participant_id": participant_id,
                "display_name": display_name,
                "reason": str(msg.get("reason") or "updated")[:80],
                "created_at": _now(),
            }
        )
    elif msg_type in ("floor:request", "floor:yield"):
        update_floor = apply_floor_request if msg_type == "floor:request" else apply_floor_yield
        with ctx.lock:
            floor_team = update_floor(ctx.teams.get(team_id), participant_id)
            if floor_team is not None:
                ctx.teams[team_id] = floor_team
                ctx.save()
        if floor_team is not None:
            await ctx.broadcast_floor(team_id, floor_team)
    elif msg_type == "floor:grant":
        await grant_floor_fn(ctx, team_id, participant_id, active_participant, msg)
