"""Ambient OS durable storage and FastAPI routes for cross-screen continuity."""

from __future__ import annotations

import contextlib
import json
import os
import re
import threading
import time
import uuid
from collections.abc import Callable
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from appliance.security import ApplianceAuthenticator

HANDOFF_TTL_MS = 24 * 60 * 60 * 1000
MAX_HANDOFFS = 8
MAX_TV_THREADS = 120
MAX_SURROGATE_HANDLES = 24

_VALID_DIRECTIONS = frozenset({"desktop-to-tv", "tv-to-desktop"})
_SURROGATE_SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9._-]{1,39}$")
_MOBILE_GUI_INTENT_RE = re.compile(
    r"(手机|微信|小程序|外卖|打车|抖音|小红书|美团|淘宝|京东\s*App|点按|无障碍|屏幕操作)",
    re.IGNORECASE,
)
_WEB_SANDBOX_INTENT_RE = re.compile(
    r"(https?://|网页|网站|浏览器|比价|搜一下|搜索全网|预订|机票|酒店|外网)",
    re.IGNORECASE,
)


def _now_ms() -> int:
    return int(time.time() * 1000)


def _actor_key(actor: str | None) -> str:
    cleaned = str(actor or "").strip()
    return cleaned or "anonymous"


def normalize_surrogate_handle(raw_slug_or_uri: str) -> str | None:
    """Normalize a symbolic ``cred://<slug>`` handle, returning ``None`` for invalid/secret input."""
    trimmed = str(raw_slug_or_uri or "").strip().lower()
    slug = trimmed[len("cred://") :] if trimmed.startswith("cred://") else trimmed
    if not _SURROGATE_SLUG_RE.match(slug):
        return None
    return f"cred://{slug}"


def classify_execution_track(
    prompt: str,
    trusted_mcp_count: int = 0,
    online_android_device_count: int = 0,
) -> dict[str, str]:
    """Classify the execution track protocol-first, matching the frontend Ambient OS router."""
    text = str(prompt or "").strip()
    mcp_count = max(0, int(trusted_mcp_count))
    android_count = max(0, int(online_android_device_count))

    if text and _MOBILE_GUI_INTENT_RE.search(text):
        if android_count > 0:
            return {
                "track": "device-gui",
                "label": f"设备触手 · {android_count} 台在线",
                "detail": "检测到移动端封闭应用意图，优先无接口时派发至 Echo Mobile 无障碍触手执行",
            }
        return {
            "track": "device-gui",
            "label": "设备触手 · 待连手机",
            "detail": "该意图涉及移动端封闭应用，连接 Echo Mobile 后可走端侧 GUI 触手兜底",
        }

    if text and _WEB_SANDBOX_INTENT_RE.search(text):
        return {
            "track": "sandbox-web",
            "label": "沙箱网页 · Sentinel 守卫",
            "detail": "外部网页浏览将运行在受控上下文，写本地文件与敏感操作前强制人工审批",
        }

    label = f"协议直连 · 原生 + {mcp_count} MCP" if mcp_count > 0 else "协议直连 · 原生 API"
    return {
        "track": "protocol",
        "label": label,
        "detail": "优先调用确定性系统文件/相册/存储接口与受信任 MCP 协议，免除脆弱的屏幕点按",
    }


def _empty_actor_state() -> dict[str, list[Any]]:
    return {
        "tv_visible_threads": [],
        "handoffs": [],
        "surrogate_handles": [],
    }


def _prune_handoffs(items: list[dict[str, Any]], *, now_ms: int) -> list[dict[str, Any]]:
    valid: list[dict[str, Any]] = []
    for item in items:
        if not isinstance(item, dict):
            continue
        direction = item.get("direction")
        entry_id = item.get("id")
        title = item.get("title")
        created_at = item.get("createdAt")
        if (
            isinstance(entry_id, str)
            and direction in _VALID_DIRECTIONS
            and isinstance(title, str)
            and isinstance(created_at, (int, float))
            and not isinstance(created_at, bool)
            and now_ms - int(created_at) <= HANDOFF_TTL_MS
        ):
            valid.append(
                {
                    "id": entry_id,
                    "direction": direction,
                    "threadId": item.get("threadId")
                    if isinstance(item.get("threadId"), str)
                    else None,
                    "title": title,
                    "summary": item.get("summary")
                    if isinstance(item.get("summary"), str)
                    else None,
                    "prompt": item.get("prompt") if isinstance(item.get("prompt"), str) else None,
                    "createdAt": int(created_at),
                }
            )
    valid.sort(key=lambda entry: entry["createdAt"], reverse=True)
    return valid[:MAX_HANDOFFS]


class AmbientOSStore:
    """Thread-safe, actor-isolated atomic JSON store for Ambient OS continuity state."""

    def __init__(self, data_dir: Path | str) -> None:
        self.data_dir = Path(data_dir)
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.state_path = self.data_dir / "ambient_os_state.json"
        self._lock = threading.RLock()

    def _load_locked(self) -> dict[str, Any]:
        if not self.state_path.exists():
            return {"version": 1, "actors": {}}
        try:
            raw = json.loads(self.state_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return {"version": 1, "actors": {}}
        if not isinstance(raw, dict):
            return {"version": 1, "actors": {}}
        actors = raw.get("actors")
        if not isinstance(actors, dict):
            actors = {}
        return {"version": 1, "actors": actors}

    def _save_locked(self, data: dict[str, Any]) -> None:
        tmp_path = self.state_path.with_name(f".{self.state_path.name}.{uuid.uuid4().hex}.tmp")
        tmp_path.write_text(
            json.dumps(data, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        os.replace(tmp_path, self.state_path)

    def _actor_bucket_locked(
        self,
        data: dict[str, Any],
        actor: str,
        *,
        now_ms: int,
    ) -> dict[str, list[Any]]:
        actors = data.setdefault("actors", {})
        raw = actors.get(actor)
        if not isinstance(raw, dict):
            raw = _empty_actor_state()
        threads = [
            str(tid).strip()
            for tid in (raw.get("tv_visible_threads") or [])
            if isinstance(tid, str) and tid.strip()
        ]
        # Preserve recency while keeping order unique
        dedup_threads = list(dict.fromkeys(threads))[-MAX_TV_THREADS:]
        handoffs = _prune_handoffs(
            raw.get("handoffs") if isinstance(raw.get("handoffs"), list) else [],
            now_ms=now_ms,
        )
        raw_handles = (
            raw.get("surrogate_handles") if isinstance(raw.get("surrogate_handles"), list) else []
        )
        handles = [
            item
            for item in raw_handles
            if isinstance(item, dict)
            and isinstance(item.get("id"), str)
            and isinstance(item.get("handle"), str)
            and normalize_surrogate_handle(item["handle"]) == item["handle"]
            and isinstance(item.get("label"), str)
            and isinstance(item.get("domainScope"), str)
        ][:MAX_SURROGATE_HANDLES]
        bucket = {
            "tv_visible_threads": dedup_threads,
            "handoffs": handoffs,
            "surrogate_handles": handles,
        }
        actors[actor] = bucket
        return bucket

    def get_state(self, actor: str) -> dict[str, Any]:
        key = _actor_key(actor)
        with self._lock:
            now_ms = _now_ms()
            data = self._load_locked()
            bucket = self._actor_bucket_locked(data, key, now_ms=now_ms)
            return {
                "tvVisibleThreads": list(bucket["tv_visible_threads"]),
                "handoffs": [dict(item) for item in bucket["handoffs"]],
                "surrogateHandles": [dict(item) for item in bucket["surrogate_handles"]],
            }

    def register_tv_thread(self, actor: str, thread_id: str) -> list[str]:
        cleaned = str(thread_id or "").strip()
        if not cleaned:
            raise ValueError("thread_id 不能为空")
        key = _actor_key(actor)
        with self._lock:
            now_ms = _now_ms()
            data = self._load_locked()
            bucket = self._actor_bucket_locked(data, key, now_ms=now_ms)
            threads = list(bucket["tv_visible_threads"])
            if cleaned not in threads:
                threads = (threads + [cleaned])[-MAX_TV_THREADS:]
                bucket["tv_visible_threads"] = threads
                self._save_locked(data)
            return list(threads)

    def unregister_tv_thread(self, actor: str, thread_id: str) -> list[str]:
        cleaned = str(thread_id or "").strip()
        if not cleaned:
            return self.get_state(actor)["tvVisibleThreads"]
        key = _actor_key(actor)
        with self._lock:
            now_ms = _now_ms()
            data = self._load_locked()
            bucket = self._actor_bucket_locked(data, key, now_ms=now_ms)
            next_threads = [tid for tid in bucket["tv_visible_threads"] if tid != cleaned]
            if len(next_threads) != len(bucket["tv_visible_threads"]):
                bucket["tv_visible_threads"] = next_threads
                self._save_locked(data)
            return list(next_threads)

    def push_handoff(
        self,
        actor: str,
        *,
        direction: str,
        title: str,
        thread_id: str | None = None,
        summary: str | None = None,
        prompt: str | None = None,
    ) -> tuple[dict[str, Any], dict[str, Any]]:
        if direction not in _VALID_DIRECTIONS:
            raise ValueError("direction 必须为 desktop-to-tv 或 tv-to-desktop")
        clean_thread = str(thread_id).strip() if isinstance(thread_id, str) and thread_id.strip() else None
        clean_title = str(title or "").strip() or "跨端接力任务"
        key = _actor_key(actor)
        with self._lock:
            now_ms = _now_ms()
            data = self._load_locked()
            bucket = self._actor_bucket_locked(data, key, now_ms=now_ms)
            entry = {
                "id": f"handoff_{now_ms}_{uuid.uuid4().hex[:6]}",
                "direction": direction,
                "threadId": clean_thread,
                "title": clean_title,
                "summary": str(summary).strip() if isinstance(summary, str) and summary.strip() else None,
                "prompt": str(prompt).strip() if isinstance(prompt, str) and prompt.strip() else None,
                "createdAt": now_ms,
            }
            if direction == "desktop-to-tv" and clean_thread:
                threads = list(bucket["tv_visible_threads"])
                if clean_thread not in threads:
                    bucket["tv_visible_threads"] = (threads + [clean_thread])[-MAX_TV_THREADS:]
            existing = [
                item
                for item in bucket["handoffs"]
                if not (
                    item.get("direction") == direction
                    and clean_thread is not None
                    and item.get("threadId") == clean_thread
                )
            ]
            bucket["handoffs"] = ([entry] + existing)[:MAX_HANDOFFS]
            self._save_locked(data)
            state = {
                "tvVisibleThreads": list(bucket["tv_visible_threads"]),
                "handoffs": [dict(item) for item in bucket["handoffs"]],
                "surrogateHandles": [dict(item) for item in bucket["surrogate_handles"]],
            }
            return dict(entry), state

    def dismiss_handoff(self, actor: str, handoff_id: str) -> tuple[bool, list[dict[str, Any]]]:
        cleaned = str(handoff_id or "").strip()
        key = _actor_key(actor)
        with self._lock:
            now_ms = _now_ms()
            data = self._load_locked()
            bucket = self._actor_bucket_locked(data, key, now_ms=now_ms)
            existing = list(bucket["handoffs"])
            next_items = [item for item in existing if item.get("id") != cleaned]
            removed = len(next_items) != len(existing)
            if removed:
                bucket["handoffs"] = next_items
                self._save_locked(data)
            return removed, [dict(item) for item in next_items]

    def register_surrogate_handle(
        self,
        actor: str,
        *,
        slug_or_handle: str,
        label: str,
        domain_scope: str = "",
    ) -> tuple[dict[str, Any], list[dict[str, Any]]]:
        handle = normalize_surrogate_handle(slug_or_handle)
        if handle is None:
            raise ValueError("凭证代号仅允许小写字母、数字、点、下划线或连字符（如 nas_media）")
        clean_label = str(label or "").strip()
        if not clean_label:
            raise ValueError("请填写凭证用途说明（切勿输入明文密码）")
        clean_scope = str(domain_scope or "").strip() or "本机受控服务"
        key = _actor_key(actor)
        with self._lock:
            now_ms = _now_ms()
            data = self._load_locked()
            bucket = self._actor_bucket_locked(data, key, now_ms=now_ms)
            created = {
                "id": f"cred_{now_ms}_{uuid.uuid4().hex[:5]}",
                "handle": handle,
                "label": clean_label,
                "domainScope": clean_scope,
                "createdAt": now_ms,
            }
            remaining = [item for item in bucket["surrogate_handles"] if item.get("handle") != handle]
            bucket["surrogate_handles"] = ([created] + remaining)[:MAX_SURROGATE_HANDLES]
            self._save_locked(data)
            return dict(created), [dict(item) for item in bucket["surrogate_handles"]]

    def remove_surrogate_handle(self, actor: str, handle_id: str) -> tuple[bool, list[dict[str, Any]]]:
        cleaned = str(handle_id or "").strip()
        key = _actor_key(actor)
        with self._lock:
            now_ms = _now_ms()
            data = self._load_locked()
            bucket = self._actor_bucket_locked(data, key, now_ms=now_ms)
            existing = list(bucket["surrogate_handles"])
            next_items = [item for item in existing if item.get("id") != cleaned]
            removed = len(next_items) != len(existing)
            if removed:
                bucket["surrogate_handles"] = next_items
                self._save_locked(data)
            return removed, [dict(item) for item in next_items]


class _HandoffCreateRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    direction: str
    thread_id: str | None = Field(default=None, alias="threadId")
    title: str = "跨端接力任务"
    summary: str | None = None
    prompt: str | None = None


class _SurrogateHandleRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    slug_or_handle: str = Field(alias="slugOrHandle")
    label: str
    domain_scope: str = Field(default="", alias="domainScope")


class _ExecutionTrackRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    prompt: str = ""
    trusted_mcp_count: int = Field(default=0, alias="trustedMcpCount")
    online_android_device_count: int = Field(default=0, alias="onlineAndroidDeviceCount")


def create_ambient_os_router(
    *,
    store: AmbientOSStore,
    authenticator: ApplianceAuthenticator,
    publish_tv_event: Callable[[str | None, str, dict[str, Any]], None] | None = None,
) -> APIRouter:
    """Create authenticated FastAPI routes for Ambient OS state, handoffs, and HMAF routing."""
    require_auth = authenticator.dependency()
    router = APIRouter(prefix="/api/appliance/ambient", tags=["ambient-os"])

    @router.get("/state")
    async def get_ambient_state(actor: str = Depends(require_auth)) -> dict[str, Any]:
        return store.get_state(actor)

    @router.put("/tv-threads/{thread_id}")
    async def put_tv_thread(
        thread_id: str,
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        try:
            threads = store.register_tv_thread(actor, thread_id)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        return {"ok": True, "tvVisibleThreads": threads}

    @router.delete("/tv-threads/{thread_id}")
    async def delete_tv_thread(
        thread_id: str,
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        threads = store.unregister_tv_thread(actor, thread_id)
        return {"ok": True, "tvVisibleThreads": threads}

    @router.post("/handoffs")
    async def post_handoff(
        body: _HandoffCreateRequest,
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        try:
            entry, state = store.push_handoff(
                actor,
                direction=body.direction,
                thread_id=body.thread_id,
                title=body.title,
                summary=body.summary,
                prompt=body.prompt,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        if publish_tv_event is not None:
            with contextlib.suppress(Exception):
                publish_tv_event(actor, "ambient_handoff", entry)
        return {"ok": True, "handoff": entry, **state}

    @router.delete("/handoffs/{handoff_id}")
    async def delete_handoff(
        handoff_id: str,
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        removed, handoffs = store.dismiss_handoff(actor, handoff_id)
        return {"ok": True, "removed": removed, "handoffs": handoffs}

    @router.post("/surrogate-handles")
    async def post_surrogate_handle(
        body: _SurrogateHandleRequest,
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        try:
            created, handles = store.register_surrogate_handle(
                actor,
                slug_or_handle=body.slug_or_handle,
                label=body.label,
                domain_scope=body.domain_scope,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        return {"ok": True, "handle": created, "surrogateHandles": handles}

    @router.delete("/surrogate-handles/{handle_id}")
    async def delete_surrogate_handle(
        handle_id: str,
        actor: str = Depends(require_auth),
    ) -> dict[str, Any]:
        removed, handles = store.remove_surrogate_handle(actor, handle_id)
        return {"ok": True, "removed": removed, "surrogateHandles": handles}

    @router.post("/execution-track")
    async def post_execution_track(
        body: _ExecutionTrackRequest,
        _actor: str = Depends(require_auth),
    ) -> dict[str, str]:
        return classify_execution_track(
            prompt=body.prompt,
            trusted_mcp_count=body.trusted_mcp_count,
            online_android_device_count=body.online_android_device_count,
        )

    return router


__all__ = [
    "AmbientOSStore",
    "HANDOFF_TTL_MS",
    "MAX_HANDOFFS",
    "MAX_SURROGATE_HANDLES",
    "MAX_TV_THREADS",
    "classify_execution_track",
    "create_ambient_os_router",
    "normalize_surrogate_handle",
]
