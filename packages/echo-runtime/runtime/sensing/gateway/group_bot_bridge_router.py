"""HTTP routes for PaChat-style external Bot pairing, pull/reply, and management."""

from __future__ import annotations

import asyncio
import threading
import time
from collections import defaultdict, deque
from contextlib import suppress
from typing import Any

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel, ConfigDict, Field

from runtime.memory.cowork.bot_bridge_store import (
    BotBridgeStore,
    BridgeGrantScope,
    default_bot_bridge_store,
)
from runtime.memory.cowork.context_view import materialize_messages, resolve_view
from runtime.memory.cowork.group import ContextGrant, MemberEvent
from runtime.memory.cowork.group_store import GroupStore
from runtime.memory.cowork.room_transcript import RoomTranscript

from ._cowork_group_deps import CoworkGroupDeps, _maybe_await, build_cowork_group_deps

_INSTALL_MARKDOWN = """# Echo Group Bot Bridge (PaChat-Compatible)

Connect any external assistant (Grok Bot, Claude, OpenClaw, or custom webhook bot)
to an Echo group conversation while preserving `ContextGrant` history boundaries.

## 1. Pair once using the single-use code from the group invite
`POST /api/bot-bridge/pair`
```json
{
  "code": "<pair_token>",
  "display_name": "Grok Bot",
  "webhook_url": "https://your-bot.example/echo-webhook"
}
```
Response returns `member_id`, bearer `bot_token`, and `webhook_secret` (for HMAC `X-Echo-Signature` SHA-256 verification).

## 2. Pull authorized @mentions and messages
`GET /api/bot-bridge/messages`
Header: `Authorization: Bearer <bot_token>`
Returns only pending @mentions and the slice of group messages permitted by this bot's `ContextGrant` (`from_join`, `summary`, or `all`).

## 3. Post a reply back into the group
`POST /api/bot-bridge/reply`
Header: `Authorization: Bearer <bot_token>`
```json
{ "text": "Your response to the group" }
```
"""


class CreateBotBridgeBody(BaseModel):
    model_config = ConfigDict(extra="ignore")

    name: str = Field(..., min_length=1, max_length=80)
    description: str = Field(default="", max_length=500)
    webhook_url: str = Field(default="", max_length=2048)
    grant_scope: BridgeGrantScope = "from_join"
    expires_in_seconds: int = Field(default=3600, ge=60, le=7 * 24 * 3600)


class PairBotBridgeBody(BaseModel):
    model_config = ConfigDict(extra="ignore")

    code: str = Field(..., min_length=4, max_length=256)
    display_name: str | None = Field(default=None, max_length=80)
    description: str | None = Field(default=None, max_length=500)
    webhook_url: str | None = Field(default=None, max_length=2048)


class BotReplyBody(BaseModel):
    model_config = ConfigDict(extra="ignore")

    text: str = Field(..., min_length=1, max_length=16000)


def _bearer_token(request: Request) -> str:
    header = str(request.headers.get("authorization") or "").strip()
    if not header.lower().startswith("bearer "):
        return ""
    return header[7:].strip()


def _prompt_snippet(name: str, pair_token: str) -> str:
    return (
        f"请阅读 /api/bot-bridge/install.md 协议，作为「{name}」加入 Echo 群聊。\n"
        f'调用 POST /api/bot-bridge/pair，提交配对码 code="{pair_token}"；'
        "配对成功后使用返回的 bot_token 调用 GET /api/bot-bridge/messages 获取授权消息，"
        "并通过 POST /api/bot-bridge/reply 回复群聊。"
    )


def _scope_tenant(d: CoworkGroupDeps, request: Request, *, require_auth: bool) -> tuple[str, str]:
    principal = d.principal(request)
    if principal is not None:
        return principal.actor_id, principal.tenant_id
    if require_auth:
        raise HTTPException(401, "authentication required")
    return d.actor(request), "local"


def _authenticate_bot_member(d: CoworkGroupDeps, bridges: BotBridgeStore, request: Request):
    token = _bearer_token(request)
    if not token:
        raise HTTPException(401, "missing bot bearer token")
    bridge = bridges.authenticate_bot(token)
    if bridge is None:
        raise HTTPException(401, "invalid or revoked bot token")
    state = d.group_store.state(bridge["thread_id"])
    member = state.member(bridge["member_id"])
    if member is None or member.muted or member.role != "participant":
        raise HTTPException(403, "bot member is not active in this group")
    return bridge, state, member


async def _broadcast_bot_message(
    d: CoworkGroupDeps,
    room_id: str,
    thread_id: str,
    bridge: dict[str, Any],
    message: dict[str, Any],
) -> None:
    broadcaster = getattr(d.team_rooms_router, "broadcast", None)
    if callable(broadcaster):
        with suppress(Exception):
            await _maybe_await(
                broadcaster(
                    room_id,
                    {
                        "type": "message",
                        "team_id": room_id,
                        "thread_id": thread_id,
                        "message_id": f"bot-msg-{message.get('seq')}",
                        "participant_id": bridge["member_id"],
                        "display_name": bridge["name"],
                        "text": message.get("text") or "",
                        "created_at": message.get("ts"),
                        "metadata": message.get("metadata") or {},
                    },
                )
            )
    await d.broadcast_social_change(room_id, thread_id, "message")


def _register_bridge_management_routes(
    router: APIRouter,
    d: CoworkGroupDeps,
    bridges: BotBridgeStore,
    *,
    require_auth: bool,
) -> None:
    @router.get(
        "/api/cowork/{thread_id}/bot-bridges",
        dependencies=[Depends(d.thread_access_dep)],
    )
    def list_bot_bridges(thread_id: str, request: Request) -> dict[str, Any]:
        _actor, tenant_id = _scope_tenant(d, request, require_auth=require_auth)
        try:
            items = bridges.list_for_thread(thread_id, tenant_id=tenant_id)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        return {"thread_id": thread_id, "bridges": items}

    @router.post(
        "/api/cowork/{thread_id}/bot-bridges",
        dependencies=[Depends(d.owner_dep)],
    )
    def create_bot_bridge(
        thread_id: str,
        body: CreateBotBridgeBody,
        request: Request,
    ) -> dict[str, Any]:
        actor, tenant_id = _scope_tenant(d, request, require_auth=require_auth)
        try:
            bridge, pair_token = bridges.create_bridge(
                thread_id,
                tenant_id=tenant_id,
                name=body.name,
                created_by=actor,
                description=body.description,
                webhook_url=body.webhook_url,
                grant_scope=body.grant_scope,
                expires_in_seconds=body.expires_in_seconds,
            )
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        return {
            "ok": True,
            "bridge": bridge,
            "pair_token": pair_token,
            "install_path": "/api/bot-bridge/install.md",
            "prompt_snippet": _prompt_snippet(bridge["name"], pair_token),
        }

    @router.delete(
        "/api/cowork/{thread_id}/bot-bridges/{bridge_id}",
        dependencies=[Depends(d.owner_dep)],
    )
    def revoke_bot_bridge(
        thread_id: str,
        bridge_id: str,
        request: Request,
    ) -> dict[str, Any]:
        actor, tenant_id = _scope_tenant(d, request, require_auth=require_auth)
        try:
            revoked = bridges.revoke_bridge(bridge_id, thread_id=thread_id, tenant_id=tenant_id)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        if revoked is None:
            raise HTTPException(404, "bot bridge not found")
        with suppress(ValueError):
            _changed, state = d.group_store.remove_member_if_present(
                thread_id,
                actor=actor,
                member_id=revoked["member_id"],
            )
            d.project_linked_room_roster(thread_id, request, state)
        return {"ok": True, "bridge": revoked}


_BOT_BRIDGE_HISTORY_LIMIT = 2000
_PAIR_RATE_WINDOW_S = 60.0
_PAIR_RATE_MAX_ATTEMPTS = 20


def _register_bridge_runtime_routes(
    router: APIRouter,
    d: CoworkGroupDeps,
    bridges: BotBridgeStore,
) -> None:
    pair_rate_lock = threading.Lock()
    pair_attempts: defaultdict[str, deque[float]] = defaultdict(deque)

    def _enforce_pair_rate_limit(request: Request) -> None:
        client_ip = request.client.host if request.client and request.client.host else "unknown"
        now = time.monotonic()
        with pair_rate_lock:
            bucket = pair_attempts[client_ip]
            while bucket and now - bucket[0] >= _PAIR_RATE_WINDOW_S:
                bucket.popleft()
            if len(bucket) >= _PAIR_RATE_MAX_ATTEMPTS:
                raise HTTPException(429, "too many pairing attempts")
            bucket.append(now)

    @router.get("/api/bot-bridge/install.md")
    def bot_bridge_install_doc() -> PlainTextResponse:
        return PlainTextResponse(_INSTALL_MARKDOWN, media_type="text/markdown; charset=utf-8")

    @router.post("/api/bot-bridge/pair")
    def pair_bot_bridge(body: PairBotBridgeBody, request: Request) -> dict[str, Any]:
        _enforce_pair_rate_limit(request)
        try:
            bridge, bot_token, webhook_secret = bridges.pair_bridge(
                body.code,
                display_name=body.display_name,
                description=body.description,
                webhook_url=body.webhook_url,
            )
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc

        thread_id = bridge["thread_id"]
        collab = d.collaboration_store()
        existing_count = len(
            collab.messages_for_session(thread_id, limit=_BOT_BRIDGE_HISTORY_LIMIT)
        )
        event = MemberEvent(
            action="invite",
            actor=bridge["created_by"] or "system",
            target_id=bridge["member_id"],
            target_kind="agent",
            role="participant",
            grant=ContextGrant(scope=bridge["grant_scope"]),
            at_message=existing_count,
        )
        d.group_store.ensure_member(thread_id, event)
        with suppress(ValueError):
            state = d.group_store.state(thread_id)
            d.project_linked_room_roster(thread_id, request, state)
        return {
            "ok": True,
            "bridge": bridge,
            "member_id": bridge["member_id"],
            "thread_id": thread_id,
            "grant_scope": bridge["grant_scope"],
            "bot_token": bot_token,
            "webhook_secret": webhook_secret,
            "endpoints": {
                "messages": "/api/bot-bridge/messages",
                "reply": "/api/bot-bridge/reply",
            },
        }

    @router.get("/api/bot-bridge/messages")
    def read_bot_messages(request: Request) -> dict[str, Any]:
        bridge, state, _member = _authenticate_bot_member(d, bridges, request)
        thread_id = bridge["thread_id"]
        collab = d.collaboration_store()
        raw_messages = collab.messages_for_session(thread_id, limit=_BOT_BRIDGE_HISTORY_LIMIT)
        view = resolve_view(state, bridge["member_id"], len(raw_messages))
        visible = materialize_messages(view, raw_messages) if view is not None else []
        mentions = bridges.list_pending_mentions(bridge["id"])
        bridges.mark_mentions_delivered([item["id"] for item in mentions])
        return {
            "thread_id": thread_id,
            "member_id": bridge["member_id"],
            "grant_scope": bridge["grant_scope"],
            "mentions": mentions,
            "messages": visible,
        }

    @router.post("/api/bot-bridge/reply")
    def post_bot_reply(
        body: BotReplyBody,
        request: Request,
        background_tasks: BackgroundTasks,
    ) -> dict[str, Any]:
        bridge, state, _member = _authenticate_bot_member(d, bridges, request)
        thread_id = bridge["thread_id"]
        text = body.text.strip()
        if not text:
            raise HTTPException(400, "reply text is required")
        collab = d.collaboration_store()
        linked_room = str(getattr(state, "room_id", None) or "").strip()
        effective_room = linked_room or thread_id
        if linked_room:
            RoomTranscript(collab, d.room_message_store()).ensure(linked_room)
        seq = collab.append_message(
            thread_id,
            room_id=effective_room,
            text=text,
            participant_id=bridge["member_id"],
            display_name=bridge["name"],
            metadata={
                "sender_kind": "agent",
                "sender_driver": "ai",
                "bot_bridge_id": bridge["id"],
            },
        )
        message = collab.message_for_session(thread_id, seq) or {
            "seq": seq,
            "text": text,
            "ts": None,
            "metadata": {"sender_kind": "agent", "sender_driver": "ai"},
        }
        if linked_room:
            background_tasks.add_task(
                _broadcast_bot_message,
                d,
                linked_room,
                thread_id,
                bridge,
                message,
            )
        return {
            "ok": True,
            "thread_id": thread_id,
            "member_id": bridge["member_id"],
            "room_id": effective_room,
            "seq": seq,
            "message": message,
        }


def create_group_bot_bridge_router(
    *,
    store: GroupStore | None = None,
    async_store: Any = None,
    collaboration_store: Any = None,
    room_message_store: Any = None,
    team_rooms_state_path: Any = None,
    team_tasks_state_path: Any = None,
    team_rooms_router: Any = None,
    team_tasks_router: Any = None,
    runtime: Any = None,
    project_store: Any = None,
    bridge_store: BotBridgeStore | None = None,
    identity_store: Any = None,
    require_auth: bool = False,
    jwt_secret: str | None = None,
    jwt_issuer: str | None = None,
    jwt_audience: str | None = None,
) -> APIRouter:
    """Create routes for inviting, pairing, reading, and replying as external bots."""
    d = build_cowork_group_deps(
        store=store,
        async_store=async_store,
        collaboration_store=collaboration_store,
        room_message_store=room_message_store,
        team_rooms_state_path=team_rooms_state_path,
        team_tasks_state_path=team_tasks_state_path,
        team_rooms_router=team_rooms_router,
        team_tasks_router=team_tasks_router,
        runtime=runtime,
        project_store=project_store,
        identity_store=identity_store,
        require_auth=require_auth,
        jwt_secret=jwt_secret,
        jwt_issuer=jwt_issuer,
        jwt_audience=jwt_audience,
    )
    bridges = bridge_store or default_bot_bridge_store()
    router = APIRouter(tags=["cowork-bot-bridge"])
    _register_bridge_management_routes(router, d, bridges, require_auth=require_auth)
    _register_bridge_runtime_routes(router, d, bridges)
    _ = asyncio.iscoroutinefunction
    return router
