"""Outbound mention wake-ups and profile lookup for external Bot Bridge members."""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import os
import re
from collections.abc import Callable
from typing import Any

import httpx

from runtime.memory.cowork.bot_bridge_store import BotBridgeStore, default_bot_bridge_store
from runtime.safety.auth.url_guard import safe_httpx_request


def bot_bridge_profile(
    member_id: str,
    *,
    store: BotBridgeStore | None = None,
) -> dict[str, Any]:
    bridge_store = store or default_bot_bridge_store()
    entry = bridge_store.get_by_member_id(member_id)
    return {
        "display_name": str((entry or {}).get("name") or member_id),
        "description": str((entry or {}).get("description") or "外部 Bot 成员")[:1200],
    }


def resolve_bot_bridge_mentions(
    text: str,
    roster_ids: list[str],
    *,
    store: BotBridgeStore | None = None,
) -> str:
    """Resolve unique active bot display names to explicit ``@agent:<id>`` tokens."""
    bot_ids = [mid for mid in roster_ids if str(mid or "").startswith("bot_")]
    if not bot_ids:
        return text
    bridge_store = store or default_bot_bridge_store()
    names: dict[str, list[str]] = {}
    for entry in bridge_store.list_active_by_member_ids(bot_ids):
        member_id = str(entry.get("member_id") or "")
        name = str(entry.get("name") or "").strip()
        if member_id and name:
            names.setdefault(name.casefold(), []).append(member_id)
    resolved = text
    for name, ids in names.items():
        if len(ids) == 1 and re.search(r"(?<![\w@])@" + re.escape(name) + r"(?!\w)", text, re.I):
            resolved += f" @agent:{ids[0]}"
    return resolved


def sign_webhook_payload(secret: str, payload: bytes) -> str:
    digest = hmac.new(secret.encode("utf-8"), payload, hashlib.sha256).hexdigest()
    return f"sha256={digest}"


def _extract_reply_text(response: httpx.Response) -> str:
    try:
        data = response.json()
    except ValueError:
        return ""
    if not isinstance(data, dict):
        return ""
    for key in ("reply", "text", "content"):
        val = data.get(key)
        if isinstance(val, str) and val.strip():
            return val.strip()[:16000]
    return ""


async def call_webhook_bot_member(
    runtime: Any,
    turn: Any,
    agent_id: str,
    text: str,
    *,
    history: list[Any] | None = None,
    authorization: dict[str, Any] | None = None,
    timeout_s: float = 30.0,
    should_cancel: Callable[[], bool] = lambda: False,
    store: BotBridgeStore | None = None,
) -> dict[str, Any]:
    """Fail-closed wake-up for paired external bots (webhook push or poll queue)."""
    if should_cancel():
        return {"success": False, "error": "已取消", "cancelled": True}

    group_store = getattr(runtime, "_cowork_group_store", None)
    if group_store is None:
        group_store = getattr(getattr(runtime, "_app_state", None), "cowork_group_store", None)
    if group_store is None:
        return {"success": False, "error": "群成员权限不可用"}

    state = await asyncio.to_thread(group_store.state, turn.thread_id)
    member = state.member(agent_id)
    if member is None or member.kind != "agent" or member.muted or member.role != "participant":
        return {"success": False, "error": "外部 Bot 已离群、静音或无发言权限"}

    bridge_store = store or default_bot_bridge_store()
    addressed_text = await asyncio.to_thread(
        resolve_bot_bridge_mentions,
        text,
        [m.id for m in state.roster],
        store=bridge_store,
    )
    from runtime.core.cerebrum.input_mentions import parse_input_mentions

    if agent_id not in parse_input_mentions(addressed_text).agents:
        return {"success": False, "error": "外部 Bot 需要明确 @点名"}

    bridge = await asyncio.to_thread(bridge_store.get_by_member_id, agent_id)
    if bridge is None:
        return {"success": False, "error": "外部 Bot 连接已断开"}

    current_grant = {
        "scope": member.grant.scope,
        "from_msg": member.grant.from_msg,
        "to_msg": member.grant.to_msg,
        "joined_at_message": member.joined_at_message,
    }
    visible = list(history or []) if authorization == current_grant else []
    mention_id = await asyncio.to_thread(
        bridge_store.record_mention,
        bridge["id"],
        thread_id=turn.thread_id,
        member_id=agent_id,
        sender_name="member",
        text=text,
        authorized_history=visible,
    )

    webhook_url = str(bridge.get("webhook_url") or "").strip()
    if not webhook_url:
        return {
            "success": True,
            "output": f"已投递给外部 Bot（{bridge['name']}），等待其通过回调接口回复。",
        }

    payload_dict = {
        "event": "mention",
        "mention_id": mention_id,
        "thread_id": turn.thread_id,
        "member_id": agent_id,
        "grant_scope": member.grant.scope,
        "text": text,
        "authorized_history": visible[-40:],
    }
    raw_body = json.dumps(payload_dict, ensure_ascii=False, default=str).encode("utf-8")
    signature = sign_webhook_payload(str(bridge.get("webhook_secret") or ""), raw_body)
    headers = {
        "Content-Type": "application/json",
        "X-Echo-Event": "mention",
        "X-Echo-Signature": signature,
    }
    allow_local = os.environ.get("ECHO_BOT_BRIDGE_ALLOW_LOCALHOST", "").strip() == "1"

    try:
        response = await asyncio.to_thread(
            safe_httpx_request,
            "POST",
            webhook_url,
            headers=headers,
            data=raw_body,
            timeout=timeout_s,
            allow_private=allow_local,
            follow_redirects=False,
            read_cap_bytes=65536,
        )
        if response.status_code >= 400:
            return {"success": False, "error": "外部 Bot Webhook 唤醒失败"}
        await asyncio.to_thread(bridge_store.mark_mentions_delivered, [mention_id])
        reply_text = _extract_reply_text(response)
        if reply_text:
            return {"success": True, "output": reply_text}
        return {
            "success": True,
            "output": f"已通过 Webhook 唤醒 {bridge['name']}，等待其回调回复。",
        }
    except (httpx.HTTPError, ValueError, RuntimeError):
        return {"success": False, "error": "外部 Bot Webhook 唤醒失败"}
