"""Realtime Team Room WebSocket handler.

Split out of ``team_rooms_router`` to keep that module under the god-file
threshold. Unlike the pure helpers in ``team_speaker_policy``, this handler
is *stateful* — it reads and mutates the shared room store under the
router's lock and uses the router's broadcast/persistence helpers. Rather
than live as a closure inside ``create_team_rooms_router``, it takes those
dependencies explicitly as a :class:`TeamRoomWsContext`, which the router
builds once and passes to a thin ``@router.websocket`` wrapper.
"""

from __future__ import annotations

import asyncio
import contextlib
import hashlib
import json
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from threading import Lock
from typing import TYPE_CHECKING, Any
from uuid import uuid4

from runtime.platform.process.sliding_window_limiter import SlidingWindowLimiter
from runtime.safety.auth.websocket_auth import WebSocketAuthConfig, authenticate_websocket

from .team_speaker_policy import (
    _authorized_to_speak_for,
    _is_moderator,
    _normalize_participant_role,
    _normalize_speak_mode,
    _normalize_speaker_policy,
    _now,
    _participant_can_speak,
    advance_round_robin,
    apply_floor_grant,
    apply_floor_request,
    apply_floor_yield,
)

_SOCKET_ERRORS: tuple[type[BaseException], ...] = (
    ConnectionError,
    TimeoutError,
    OSError,
    RuntimeError,
)

try:
    from anyio import BrokenResourceError, ClosedResourceError, EndOfStream
    from fastapi import WebSocket, WebSocketDisconnect

    FASTAPI_AVAILABLE = True
    _SOCKET_ERRORS += (BrokenResourceError, ClosedResourceError, EndOfStream, WebSocketDisconnect)
except ImportError:  # pragma: no cover
    FASTAPI_AVAILABLE = False
    WebSocket = None  # type: ignore[assignment,misc]
    WebSocketDisconnect = None  # type: ignore[assignment,misc]

if TYPE_CHECKING:
    from .team_rooms_router import TeamParticipantWire, TeamRoomWire

# How many recent spoken lines a room keeps so a twin responder has
# conversational context. Durable history is projected to CollaborationStore
# (with RoomMessageStore retained as the legacy fallback).
_RING_SIZE = 20

# Anti-flood ceilings on the inbound WS. cursor/ping/message frames are
# relayed to every peer, so an unbounded client could amplify a flood
# across the room. These are lenient — smooth cursor tracking (~10-30/s)
# passes; only a runaway client trips them. Oversized frames and
# over-rate frames are dropped before any broadcast (no error spam).
_TEAM_WS_MAX_MSG_BYTES = 64 * 1024
_TEAM_WS_MSG_PER_SEC = 30


def _noop_refresh() -> None:
    return


async def broadcast_authorized_team_sockets(
    *,
    team_id: str,
    payload: dict[str, Any] | Callable[[], dict[str, Any]],
    teams: dict[str, TeamRoomWire],
    lock: Lock,
    live_sockets: dict[str, dict[str, WebSocket]],
    socket_loops: dict[str, dict[str, asyncio.AbstractEventLoop]],
    refresh: Callable[[], None],
    exclude: str | None = None,
    include: str | None = None,
) -> None:
    """Broadcast only to participants authorized by the durable roster.

    A router process may retain a socket after another worker removes its
    participant.  Refresh before every server push, evict and close those
    sockets before sending the payload, and schedule each operation on the
    event loop that accepted the socket.
    """

    refresh()
    with lock:
        team = teams.get(team_id)
        authorized_ids = {
            participant.id
            for participant in (team.participants if team is not None else [])
            if participant.status != "removed"
        }
        room = live_sockets.get(team_id, {})
        loops = socket_loops.get(team_id, {})
        authorized = [
            (participant_id, socket, loops.get(participant_id))
            for participant_id, socket in room.items()
            if participant_id in authorized_ids
        ]
        revoked = [
            (participant_id, socket, loops.get(participant_id))
            for participant_id, socket in room.items()
            if participant_id not in authorized_ids
        ]
        for participant_id, _socket, _owner_loop in revoked:
            room.pop(participant_id, None)
            loops.pop(participant_id, None)
        resolved_payload = payload() if callable(payload) else payload

    current_loop = asyncio.get_running_loop()

    async def _dispatch(
        socket: WebSocket,
        owner_loop: asyncio.AbstractEventLoop | None,
        *,
        close: bool,
    ) -> None:
        operation = socket.close(code=4403) if close else socket.send_json(resolved_payload)
        if owner_loop is None or owner_loop is current_loop:
            await asyncio.wait_for(operation, timeout=5.0)
        elif not owner_loop.is_closed():
            dispatched = asyncio.run_coroutine_threadsafe(operation, owner_loop)
            await asyncio.wait_for(asyncio.wrap_future(dispatched), timeout=5.0)
        else:
            operation.close()
            raise RuntimeError("WebSocket owner loop is closed")

    for _participant_id, socket, owner_loop in revoked:
        with contextlib.suppress(*_SOCKET_ERRORS):
            await _dispatch(socket, owner_loop, close=True)

    dead: list[tuple[str, WebSocket]] = []
    targets = [
        (participant_id, socket, owner_loop)
        for participant_id, socket, owner_loop in authorized
        if not ((exclude and participant_id == exclude) or (include and participant_id != include))
    ]
    if targets:
        send_results = await asyncio.gather(
            *(_dispatch(socket, owner_loop, close=False) for _, socket, owner_loop in targets),
            return_exceptions=True,
        )
        for (participant_id, socket, _owner_loop), outcome in zip(
            targets, send_results, strict=True
        ):
            if isinstance(outcome, _SOCKET_ERRORS):
                dead.append((participant_id, socket))
            elif isinstance(outcome, BaseException):
                raise outcome
    if dead:
        with lock:
            current_room = live_sockets.get(team_id)
            current_loops = socket_loops.get(team_id)
            if current_room:
                for participant_id, failed_socket in dead:
                    if current_room.get(participant_id) is not failed_socket:
                        continue
                    current_room.pop(participant_id, None)
                    if current_loops:
                        current_loops.pop(participant_id, None)


@dataclass
class TeamRoomWsContext:
    """The room store, lock, live-socket registry, and the router's
    broadcast/persistence/auth helpers — everything the WS handler needs to
    operate on the same shared state as the HTTP routes."""

    teams: dict[str, TeamRoomWire]
    lock: Lock
    live_sockets: dict[str, dict[str, WebSocket]]
    save: Callable[[], None]
    broadcast: Callable[..., Awaitable[None]]
    broadcast_presence: Callable[[str], Awaitable[None]]
    broadcast_floor: Callable[[str, TeamRoomWire], Awaitable[None]]
    active_participant: Callable[[str, str], TeamParticipantWire | None]
    refresh: Callable[[], None] = _noop_refresh
    require_auth: bool = False
    # Handshake auth for the shared WebSocket gate; ``None`` uses the host
    # config published on ``app.state`` (fail closed when host auth is on).
    ws_auth: WebSocketAuthConfig | None = None
    # A TestClient connection, embedded server, or multi-loop host may own
    # different sockets from different event loops. Broadcasts must schedule
    # each send on the loop that accepted that socket; directly awaiting a
    # foreign-loop socket intermittently deadlocks both loops.
    socket_loops: dict[str, dict[str, asyncio.AbstractEventLoop]] = field(default_factory=dict)
    presence_seen: dict[tuple[str, str], str] = field(default_factory=dict)
    live_presence: Any = None
    # Twin speaking (optional injection — keeps the gateway a leaf): when the
    # floor lands on a participant who bound a digital-twin agent
    # (``speak_mode == "twin"``), the handler asks this callback for a line
    # and emits it on that participant's behalf. Signature is
    # ``(team, twin_participant, recent_transcript) -> utterance | None``;
    # None on the field (the default) disables twin speaking entirely.
    twin_responder: (
        Callable[
            [TeamRoomWire, TeamParticipantWire, list[dict[str, Any]]],
            Awaitable[str | None],
        ]
        | None
    ) = None
    # Per-room ring buffer of the most recent spoken lines, so a twin
    # responder has context. The router hands over one shared empty dict; the
    # handler appends as messages land and trims to ``_RING_SIZE``.
    recent_messages: dict[str, list[dict[str, Any]]] = field(default_factory=dict)
    # Durable message log (optional injection): when set, every remembered line
    # is also appended here so room transcripts survive reconnect/restart and
    # can be caught up on / searched. None disables persistence (back-compat).
    message_store: Any = None
    message_projection: Callable[[str, dict[str, Any]], int | None] | None = None
    receipt_projection: Callable[[str, dict[str, Any]], Any] | None = None
    transcript: Any = None


def _client_message_identity(
    team_id: str,
    participant_id: str,
    raw_client_message_id: Any,
) -> tuple[str, str]:
    """Return a bounded client id plus a stable server message id.

    The raw id is never used as a database key. A digest gives retries the
    same canonical id even when a client sends punctuation outside the storage
    slug alphabet.
    """

    client_message_id = str(raw_client_message_id or "").strip()
    if not client_message_id or any(
        ord(char) < 32 or ord(char) == 127 for char in client_message_id
    ):
        client_message_id = uuid4().hex
    client_message_id = client_message_id[:128]
    digest = hashlib.sha256(
        f"{team_id}\0{participant_id}\0{client_message_id}".encode(),
    ).hexdigest()[:32]
    return client_message_id, f"room-msg-{digest}"


def _remember_line(
    ctx: TeamRoomWsContext,
    team_id: str,
    participant_id: str,
    display_name: str,
    text: str,
    *,
    message_id: str = "",
    client_message_id: str = "",
    metadata: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Durably append a line before making it visible to the room.

    Production uses the canonical transcript. Explicit standalone hosts may
    supply a legacy authority. A line reaches the responder buffer only after
    the selected durable source commits it.
    """

    message_id = message_id or f"room-msg-{uuid4().hex}"
    message_metadata = dict(metadata or {})
    message_metadata["message_id"] = message_id
    if client_message_id:
        message_metadata["client_message_id"] = client_message_id
        message_metadata.setdefault("source_message_id", f"ws:{message_id}")

    sequence = 0
    canonical_persisted = False
    projection = ctx.message_projection
    persisted: dict[str, Any] = {}
    if ctx.transcript is not None:
        persisted = ctx.transcript.append(
            team_id,
            dict(
                participant_id=participant_id,
                display_name=display_name,
                text=text,
                metadata=message_metadata,
            ),
        )
        sequence = int(persisted["seq"])
        message_id = str(persisted["message_id"])
        canonical_persisted = True
    elif projection is not None:
        projected_seq = projection(
            team_id,
            {
                "participant_id": participant_id,
                "display_name": display_name,
                "text": text,
                "metadata": message_metadata,
            },
        )
        if projected_seq is not None:
            sequence = int(projected_seq)
            if sequence < 1:
                raise RuntimeError(
                    "canonical message persistence did not produce a durable sequence"
                )
            canonical_persisted = True

    store = ctx.message_store
    if store is not None and not canonical_persisted:
        sequence = int(
            store.append(
                team_id,
                text=text,
                participant_id=participant_id,
                display_name=display_name,
                message_id=message_id,
                client_message_id=client_message_id,
            )
        )
    elif not canonical_persisted:
        raise RuntimeError("room message persistence did not produce a durable sequence")

    with ctx.lock:
        buf = ctx.recent_messages.setdefault(team_id, [])
        if not any(item.get("message_id") == message_id for item in buf):
            buf.append(
                {
                    "message_id": message_id,
                    "participant_id": participant_id,
                    "display_name": display_name,
                    "text": text,
                },
            )
        if len(buf) > _RING_SIZE:
            del buf[: len(buf) - _RING_SIZE]

    return {
        "message_id": message_id,
        "client_message_id": client_message_id,
        "seq": sequence,
        **({"cursor_epoch": persisted["cursor_epoch"]} if "cursor_epoch" in persisted else {}),
        **({"session_seq": persisted["session_seq"]} if "session_seq" in persisted else {}),
        **({"created_at": persisted["created_at"]} if "created_at" in persisted else {}),
    }


def _record_room_receipt(
    ctx: TeamRoomWsContext, team_id: str, payload: dict[str, Any]
) -> dict[str, Any]:
    if ctx.transcript is not None:
        return ctx.transcript.record_receipt(team_id, **payload)
    if ctx.receipt_projection is not None:
        receipt = ctx.receipt_projection(team_id, payload)
        if not isinstance(receipt, dict):
            raise RuntimeError("canonical receipt persistence did not return a committed receipt")
        return receipt
    if ctx.message_store is None:
        raise RuntimeError("Room receipt persistence is unavailable")
    return ctx.message_store.record_receipt(team_id, **payload)


async def _twin_speak(
    ctx: TeamRoomWsContext, team_id: str, participant: TeamParticipantWire
) -> bool:
    """If ``participant`` delegated to a digital twin and a responder is
    wired, ask it for a line and broadcast it on the participant's behalf —
    reusing the on_behalf_of message shape (attributed to the participant,
    ``spoken_by`` the twin agent, ``via`` ``"twin"``). Returns True iff a
    line was emitted. None / empty / any error → no broadcast: the twin
    simply stays silent, which callers treat like a silent human.

    The model call happens inside ``responder`` and is awaited OUTSIDE the
    room lock — only the snapshot read and the post-broadcast ring append
    take the lock, and neither awaits while holding it."""
    responder = ctx.twin_responder
    if responder is None:
        return False
    if _normalize_speak_mode(getattr(participant, "speak_mode", "manual")) != "twin":
        return False
    twin_agent_id = (getattr(participant, "twin_agent_id", None) or "").strip()
    if not twin_agent_id:
        return False
    with ctx.lock:
        team = ctx.teams.get(team_id)
        transcript = list(ctx.recent_messages.get(team_id, []))
    if team is None:
        return False
    try:
        line = await responder(team, participant, transcript)
    except Exception:  # noqa: BLE001 — twin generation is best-effort; stay silent on any failure
        return False
    text = (str(line).strip() if line else "")[:4000]
    if not text:
        return False
    client_message_id, message_id = _client_message_identity(
        team_id,
        twin_agent_id,
        uuid4().hex,
    )
    try:
        persisted = await asyncio.to_thread(
            _remember_line,
            ctx,
            team_id,
            participant.id,
            participant.display_name,
            text,
            message_id=message_id,
            client_message_id=client_message_id,
            metadata={"spoken_by": twin_agent_id, "via": "twin"},
        )
    except Exception:  # noqa: BLE001 — never announce a line that was not persisted
        return False
    await ctx.broadcast(
        team_id,
        {
            "type": "message",
            "team_id": team_id,
            "thread_id": None,
            **persisted,
            "delivery_status": "sent",
            "participant_id": participant.id,
            "display_name": participant.display_name,
            "spoken_by": twin_agent_id,
            "via": "twin",
            "text": text,
            "created_at": persisted.get("created_at") or _now(),
        },
    )
    return True


async def _drive_round_robin_twins(ctx: TeamRoomWsContext, team_id: str) -> None:
    """Round_robin only: after the floor advances, let a twin floor-holder
    speak, then advance past it — repeating for consecutive twins so the
    rotation never stalls on an agent that can't self-advance. Each twin
    speaks at most once per call (tracked in ``spoken``), and the walk stops
    at the first human or when it wraps, so even an all-twin room makes one
    pass and halts — never an unbounded advance."""
    spoken: set[str] = set()
    while True:
        with ctx.lock:
            room = ctx.teams.get(team_id)
        if room is None:
            return
        holder_id = getattr(room, "current_speaker_id", None)
        if not holder_id or holder_id in spoken:
            return
        holder = next((p for p in room.participants if p.id == holder_id), None)
        if holder is None:
            return
        try:
            spoke = await _twin_speak(ctx, team_id, holder)
        except Exception:  # noqa: BLE001 — failed twin must still advance floor
            spoke = False
        spoken.add(holder_id)
        # The twin "spoke" (or failed cleanly) → round_robin hands the floor
        # to the next seat so the room never wedges permanently on one twin.
        with ctx.lock:
            room = ctx.teams.get(team_id)
            if room is None:
                return
            advanced = advance_round_robin(room, holder_id)
            ctx.teams[team_id] = advanced
            ctx.save()
        await ctx.broadcast_floor(team_id, advanced)
        if not spoke:
            return


async def _dispatch_room_receipt(
    ctx: TeamRoomWsContext, team_id: str, participant_id: str, msg: dict[str, Any]
) -> None:
    """Persist the selected authority's receipt before broadcasting its result."""
    msg_type = msg.get("type")
    message_id = str(msg.get("message_id") or "").strip()
    if not message_id:
        return
    status = "read" if msg_type == "message:read" else "delivered"
    raw_seq = msg.get("seq")
    try:
        seq = int(raw_seq) if raw_seq is not None else None
    except (TypeError, ValueError):
        seq = None
    try:
        receipt = await asyncio.to_thread(
            _record_room_receipt,
            ctx,
            team_id,
            dict(
                message_id=message_id,
                participant_id=participant_id,
                status=status,
                seq=seq,
            ),
        )
    except (TypeError, ValueError):
        return
    except Exception:  # noqa: BLE001 - do not broadcast an uncommitted receipt
        await ctx.broadcast(
            team_id,
            {
                "type": "message:receipt:error",
                "message_id": message_id,
                "code": "receipt_persistence_failed",
                "retryable": True,
            },
            include=participant_id,
        )
        return
    await ctx.broadcast(
        team_id,
        {
            "type": "message:receipt",
            "team_id": team_id,
            **receipt,
        },
    )


async def team_room_ws(ctx: TeamRoomWsContext, ws: WebSocket, team_id: str) -> None:
    """Realtime Team Room presence and lightweight event broadcast."""
    # Bind the shared state / helpers to the names the handler body uses, so
    # the logic below reads exactly as it did inside the router closure.
    teams = ctx.teams
    lock = ctx.lock
    live_sockets = ctx.live_sockets
    socket_loops = ctx.socket_loops
    _save = ctx.save
    _broadcast = ctx.broadcast
    _broadcast_presence = ctx.broadcast_presence
    _broadcast_floor = ctx.broadcast_floor
    _active_participant = ctx.active_participant
    from .team_rooms_router import TeamParticipantWire

    async def _emit_to_peers_or_self(payload: dict[str, Any]) -> None:
        """Relay participant-originated events without blocking multi-peer
        rooms on sender self-echo.

        Cursor events already exclude the sender. Chat/message events used
        to branch on a pre-send socket count, which is brittle under
        TestClient's per-WebSocket portals. Broadcasting to peers first keeps
        the normal multi-client path deterministic; a lone socket still gets
        an echo so single-participant governance tests and clients work.
        """
        await _broadcast(team_id, payload, exclude=participant_id)
        with lock:
            has_peer = any(pid != participant_id for pid in live_sockets.get(team_id, {}))
        if not has_peer:
            await _broadcast(team_id, payload, include=participant_id)

    # Shared gate: Origin, then the HTTP session/token check. A refused
    # client is closed with 1008 before accept() and never sees room state.
    auth = await authenticate_websocket(ws, config=ctx.ws_auth)
    if auth is None:
        return
    actor = auth.actor_id
    await ws.accept(subprotocol=auth.subprotocol)

    ctx.refresh()
    participant_id = ws.query_params.get("participant_id") or f"guest-{uuid4().hex[:10]}"
    display_name = ws.query_params.get("display_name") or "Guest"
    thread_id = (ws.query_params.get("thread_id") or "").strip() or None
    now = _now()
    owner_loop = asyncio.get_running_loop()
    ready_payload: dict[str, Any] | None = None
    reject_reason: str | None = None
    superseded_ws: WebSocket | None = None
    superseded_loop: asyncio.AbstractEventLoop | None = None
    with lock:
        team = teams.get(team_id)
        if team is not None:
            existing = next(
                (p for p in team.participants if p.id == participant_id),
                None,
            )
            if existing and existing.status == "removed":
                reject_reason = "participant removed"
            elif ctx.require_auth:
                if existing is not None and existing.actor_id != actor:
                    # Shared mode never binds an authenticated actor to a
                    # legacy/unowned participant merely because they guessed
                    # its id.
                    reject_reason = "participant actor mismatch"
                elif existing is None:
                    # Browser clients may carry a stale/random local participant
                    # id. Resolve that to the participant established by the
                    # invite flow, but never create a new membership here.
                    existing = next(
                        (
                            p
                            for p in team.participants
                            if p.actor_id == actor and p.status == "active"
                        ),
                        None,
                    )
                    if existing is None:
                        reject_reason = "team invite required"
                    else:
                        participant_id = existing.id
            elif (
                existing is not None
                and existing.actor_id
                and actor is not None
                and existing.actor_id != actor
            ):
                reject_reason = "participant actor mismatch"

            if reject_reason is None:
                # In shared mode ``existing`` is guaranteed here: membership is
                # established only by room creation or the HTTP invite flow.
                participants = [p for p in team.participants if p.id != participant_id]
                resolved_display_name = existing.display_name if existing else display_name
                participant = TeamParticipantWire(
                    id=participant_id,
                    # Reconnect is presence, not profile mutation. Preserve
                    # the server-owned name for established members; the
                    # participant endpoint remains the explicit rename path.
                    display_name=resolved_display_name,
                    role=_normalize_participant_role(existing.role if existing else "member"),
                    actor_id=existing.actor_id if existing and existing.actor_id else actor,
                    joined_at=existing.joined_at if existing else now,
                    last_seen_at=now,
                    status="active",
                    # Preserve an admin-imposed mute across reconnects —
                    # otherwise a muted member could silence-bust by
                    # simply dropping and re-opening the socket.
                    muted=bool(existing.muted) if existing else False,
                    # Likewise preserve the participant's delegation opt-in
                    # so a reconnect doesn't silently drop their twin/host.
                    speak_mode=existing.speak_mode if existing else "manual",
                    twin_agent_id=existing.twin_agent_id if existing else None,
                    host_id=existing.host_id if existing else None,
                )
                participants.append(participant)
                team = team.model_copy(
                    update={
                        "participants": participants,
                        "updated_at": now,
                    }
                )
                teams[team_id] = team
                room_sockets = live_sockets.setdefault(team_id, {})
                room_loops = socket_loops.setdefault(team_id, {})
                prev_ws = room_sockets.get(participant_id)
                if prev_ws is not None and prev_ws is not ws:
                    superseded_ws = prev_ws
                    superseded_loop = room_loops.get(participant_id)
                room_sockets[participant_id] = ws
                room_loops[participant_id] = owner_loop
                ctx.presence_seen[(team_id, participant_id)] = now
                display_name = participant.display_name
                _save()
                ready_payload = {
                    "type": "ready",
                    "team": team.model_dump(),
                    "participant": participant.model_dump(),
                    "server_time": now,
                }

    if ready_payload is None:
        await ws.send_json({"type": "error", "message": reject_reason or "team not found"})
        await ws.close(code=4403 if reject_reason else 4404)
        return

    if superseded_ws is not None:
        from ._team_room_departure import close_superseded_socket

        await close_superseded_socket(superseded_ws, superseded_loop, owner_loop)

    # Per-connection anti-flood limiter. Local to the handler, so it's
    # freed when the connection closes — no shared map to leak.
    _msg_limiter = SlidingWindowLimiter(limit=_TEAM_WS_MSG_PER_SEC, window_s=1.0)

    try:
        if ctx.transcript is not None:
            try:
                ready_payload["cursor_epoch"] = await asyncio.to_thread(
                    ctx.transcript.epoch, team_id
                )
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
                return
        await _broadcast(team_id, ready_payload, include=participant_id)
        await _broadcast_presence(team_id)

        while True:
            raw = await ws.receive_text()
            await asyncio.to_thread(ctx.refresh)
            # Drop oversized or over-rate frames before parsing/broadcast so
            # one client can't amplify a flood across the whole room.
            if len(raw) > _TEAM_WS_MAX_MSG_BYTES:
                continue
            if not _msg_limiter.allow(participant_id):
                continue
            try:
                msg = json.loads(raw)
            except json.JSONDecodeError:
                continue
            msg_type = msg.get("type")
            with lock:
                active_participant = _active_participant(team_id, participant_id)
                current_team = teams.get(team_id)
            if active_participant is None:
                # A cross-worker broadcast may already have sent the 4403
                # close while this handler was blocked in receive_text().
                with contextlib.suppress(Exception):
                    await ws.send_json({"type": "error", "message": "participant removed"})
                    await ws.close(code=4403)
                return
            if msg_type in {"ping", "presence:ping"}:
                with lock:
                    current = teams.get(team_id)
                    if current is not None:
                        seen = _now()
                        participants = [
                            p.model_copy(
                                update={
                                    "last_seen_at": seen,
                                }
                            )
                            if p.id == participant_id
                            else p
                            for p in current.participants
                        ]
                        ctx.presence_seen[(team_id, participant_id)] = seen
                        teams[team_id] = current.model_copy(update={"participants": participants})
                await _broadcast(
                    team_id,
                    {"type": "pong", "server_time": _now()},
                    include=participant_id,
                )
                await _broadcast_presence(team_id)
            elif msg_type in {"message:delivered", "message:read"}:
                await _dispatch_room_receipt(ctx, team_id, participant_id, msg)
            elif msg_type == "cursor":
                msg_thread_id = str(msg.get("thread_id") or thread_id or "").strip() or None
                await _broadcast(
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
            elif msg_type == "message":
                text = str(msg.get("text") or "").strip()
                if not text:
                    continue
                client_message_id, message_id = _client_message_identity(
                    team_id,
                    participant_id,
                    msg.get("client_message_id"),
                )
                # Resolve the effective speaker. A message may be sent on
                # another participant's behalf (twin/hosted delegation),
                # honored only if that participant opted in and authorized
                # this sender. Everything downstream — mute/floor checks,
                # attribution, the round_robin advance — uses the effective
                # speaker, so a delegate stands fully in their shoes.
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
                        await _broadcast(
                            team_id,
                            {
                                "type": "error",
                                "code": "delegation_denied",
                                "client_message_id": client_message_id,
                                "message": f"not authorized to speak for {on_behalf_of}",
                            },
                            include=participant_id,
                        )
                        continue
                    speaker = target
                    spoken_by = participant_id
                # Speech chokepoint: mute + room policy, evaluated against
                # the effective speaker. Reuses the loop-top locked snapshot
                # — no second acquisition (a second lock here deadlocks the
                # two-socket portal in tests).
                if current_team is None:
                    allowed = False
                    reason: str | None = "participant removed"
                else:
                    allowed, reason = _participant_can_speak(current_team, speaker)
                if not allowed:
                    await _broadcast(
                        team_id,
                        {
                            "type": "error",
                            "code": "speech_denied",
                            "client_message_id": client_message_id,
                            "message": reason,
                        },
                        include=participant_id,
                    )
                    continue
                msg_thread_id = str(msg.get("thread_id") or thread_id or "").strip() or None
                clean_text = text[:4000]
                via = _normalize_speak_mode(speaker.speak_mode) if spoken_by else None
                reply_to = msg.get("reply_to")
                message_metadata: dict[str, Any] = {
                    "spoken_by": spoken_by,
                    "via": via,
                }
                if isinstance(reply_to, dict) and reply_to:
                    message_metadata["reply_to"] = {
                        key: reply_to[key]
                        for key in ("message_id", "seq", "participant_id", "display_name", "text")
                        if key in reply_to
                    }
                try:
                    persisted = await asyncio.to_thread(
                        _remember_line,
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
                    await _broadcast(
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
                    continue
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
                    **(
                        {"reply_to": message_metadata["reply_to"]}
                        if "reply_to" in message_metadata
                        else {}
                    ),
                    "text": clean_text,
                    "created_at": persisted.get("created_at") or _now(),
                }
                # The server echo is the sender's delivery acknowledgement;
                # peers receive the exact same canonical message envelope.
                await _broadcast(team_id, payload)
                # round_robin hands the floor to the next eligible speaker
                # once a message lands. The other turn modes hold the floor
                # until the speaker yields or the moderator moves it.
                if (
                    current_team is not None
                    and _normalize_speaker_policy(current_team.speaker_policy) == "round_robin"
                ):
                    with lock:
                        advanced = teams.get(team_id)
                        if advanced is not None:
                            advanced = advance_round_robin(advanced, speaker.id)
                            teams[team_id] = advanced
                            _save()
                    if advanced is not None:
                        await _broadcast_floor(team_id, advanced)
                        # If the floor just landed on a bound twin, let it (and
                        # any consecutive twins) speak, advancing the rotation.
                        if ctx.twin_responder is not None:
                            await _drive_round_robin_twins(ctx, team_id)
            elif msg_type == "thread:update":
                msg_thread_id = str(msg.get("thread_id") or thread_id or "").strip() or None
                if not msg_thread_id:
                    continue
                payload = {
                    "type": "thread:update",
                    "team_id": team_id,
                    "thread_id": msg_thread_id,
                    "participant_id": participant_id,
                    "display_name": display_name,
                    "reason": str(msg.get("reason") or "updated")[:80],
                    "created_at": _now(),
                }
                await _emit_to_peers_or_self(payload)
            elif msg_type == "floor:request":
                # Raise hand — only meaningful in moderated mode; queued
                # for the moderator to grant. No-op under other policies.
                with lock:
                    floor_team = apply_floor_request(teams.get(team_id), participant_id)
                    if floor_team is not None:
                        teams[team_id] = floor_team
                        _save()
                if floor_team is not None:
                    await _broadcast_floor(team_id, floor_team)
            elif msg_type == "floor:yield":
                # The floor holder gives it up: round_robin advances to the
                # next seat, the moderated/roll_call modes re-open the floor.
                with lock:
                    floor_team = apply_floor_yield(teams.get(team_id), participant_id)
                    if floor_team is not None:
                        teams[team_id] = floor_team
                        _save()
                if floor_team is not None:
                    await _broadcast_floor(team_id, floor_team)
            elif msg_type == "floor:grant":
                # Moderator hands the floor to ``target`` (or, with no
                # target, re-opens it). roll_call + moderated only.
                target_id = str(msg.get("target") or "").strip() or None
                not_moderator = False
                with lock:
                    room_now = teams.get(team_id)
                    floor_team = apply_floor_grant(room_now, active_participant, target_id)
                    if floor_team is not None:
                        teams[team_id] = floor_team
                        _save()
                    elif (
                        room_now is not None
                        and _normalize_speaker_policy(room_now.speaker_policy)
                        in {"roll_call", "moderated"}
                        and not _is_moderator(room_now, active_participant)
                    ):
                        not_moderator = True
                if not_moderator:
                    await _broadcast(
                        team_id,
                        {
                            "type": "error",
                            "code": "not_moderator",
                            "message": "only the moderator can move the floor",
                        },
                        include=participant_id,
                    )
                elif floor_team is not None:
                    await _broadcast_floor(team_id, floor_team)
                    # A twin granted the floor speaks once and keeps it — in
                    # roll_call/moderated the moderator moves the floor on, so
                    # there's no stall to advance past (unlike round_robin).
                    if ctx.twin_responder is not None:
                        granted_id = getattr(floor_team, "current_speaker_id", None)
                        granted = (
                            next(
                                (p for p in floor_team.participants if p.id == granted_id),
                                None,
                            )
                            if granted_id
                            else None
                        )
                        if granted is not None:
                            await _twin_speak(ctx, team_id, granted)
    except _SOCKET_ERRORS:  # noqa: BLE001 — WS disconnected or send failed; cleanup proceeds
        pass
    finally:
        from ._team_room_departure import disconnect_room

        floor_broadcast = disconnect_room(ctx, ws, team_id, participant_id)
        await _broadcast_presence(team_id)
        if floor_broadcast is not None:
            await _broadcast_floor(team_id, floor_broadcast)
