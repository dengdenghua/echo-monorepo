"""Responses validation, streaming, slot pool, and model-list cache for codex_hotspot."""

from __future__ import annotations

import asyncio
import contextlib
import hashlib
import hmac
import json
import logging
import time
import uuid
from collections.abc import Awaitable, Callable
from typing import Any

import httpx
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse, StreamingResponse

UPSTREAM = "https://chatgpt.com/backend-api/codex/responses"
MAX_RESPONSE_BYTES = 16 * 1024 * 1024
_MODEL_CACHE_TTL_SECONDS = 30.0
_LOG = logging.getLogger(__name__)


def has_file_reference(item: dict[str, object]) -> bool:
    if item.get("type") == "item_reference":
        return True
    content = item.get("content")
    if not isinstance(content, list):
        return False
    return any(isinstance(part, dict) and part.get("file_id") for part in content)


def model_list_payload(result: object) -> dict[str, object]:
    """Shape the Codex model list into the OpenAI ``/v1/models`` envelope.

    The app-server payload is untyped JSON, so only a dict carrying a list under
    ``data`` can be shaped, and only dict entries with a ``model`` key count.
    Anything else yields an empty list instead of a TypeError deep in the route.
    """
    data = result.get("data") if isinstance(result, dict) else None
    rows = data if isinstance(data, list) else []
    return {
        "object": "list",
        "data": [
            {"id": m["model"], "object": "model", "owned_by": "openai"}
            for m in rows
            if isinstance(m, dict) and m.get("model")
        ],
    }


class SlotPool:
    """Concurrency pool supporting both ``async with`` (A2A) and immediate ``try_acquire``."""

    def __init__(self, limit: int = 2) -> None:
        self._sem = asyncio.Semaphore(limit)

    async def try_acquire(self) -> bool:
        if self._sem.locked():
            return False
        await self._sem.acquire()
        return True

    def release(self) -> None:
        self._sem.release()

    async def __aenter__(self) -> SlotPool:
        await self._sem.acquire()
        return self

    async def __aexit__(self, *_exc: object) -> None:
        self._sem.release()


class ModelListCache:
    """Short-lived memory cache to avoid spawning Codex app-server on every poll."""

    def __init__(self, ttl_seconds: float = _MODEL_CACHE_TTL_SECONDS) -> None:
        self._ttl = ttl_seconds
        self._expires_at = 0.0
        self._auth_marker: float | None = None
        self._payload: dict[str, object] | None = None
        self._lock = asyncio.Lock()

    async def get_envelope(self, auth: Any) -> dict[str, object]:
        marker = getattr(auth, "refreshed_at", None)
        now = time.monotonic()
        if self._payload is not None and now < self._expires_at and self._auth_marker == marker:
            return self._payload
        async with self._lock:
            now = time.monotonic()
            marker = getattr(auth, "refreshed_at", None)
            if self._payload is not None and now < self._expires_at and self._auth_marker == marker:
                return self._payload
            from runtime.execution.codex_backend.client import CodexAppServerClient
            from runtime.execution.codex_backend.command import resolve_codex_app_server_command
            from runtime.execution.codex_backend.types import CodexAppServerConfig

            async with CodexAppServerClient(
                CodexAppServerConfig(
                    command=resolve_codex_app_server_command(),
                    env_overrides={"CODEX_HOME": str(auth.home)},
                )
            ) as client:
                result = await client.list_models()
            payload = model_list_payload(result)
            self._payload = payload
            self._auth_marker = marker
            self._expires_at = time.monotonic() + self._ttl
            return payload

    def invalidate(self) -> None:
        self._expires_at = 0.0
        self._payload = None


def build_shared_client(transport: Any = None) -> httpx.AsyncClient:
    return httpx.AsyncClient(
        timeout=httpx.Timeout(120, connect=15),
        transport=transport,
        trust_env=False,
    )


def parse_responses_body(body: dict[str, Any]) -> tuple[dict[str, Any], str]:
    """Validate incoming Responses request and compute canonical SHA-256 digest."""
    if not isinstance(body.get("model"), str) or not body.get("input"):
        raise HTTPException(400, "需要 model 和 input")
    if body.get("previous_response_id") or body.get("conversation") or body.get("background"):
        raise HTTPException(400, "请发送完整 input 历史；热点不支持服务端会话或后台响应")
    if body.get("stream", True) is not True:
        raise HTTPException(400, "模型热点当前需要 stream=true")
    tools = body.get("tools", [])
    if not isinstance(tools, list) or any(
        not isinstance(tool, dict) or tool.get("type") not in {"function", "custom"}
        for tool in tools
    ):
        raise HTTPException(400, "模型热点仅支持客户端执行的 function/custom 工具")
    inputs = body.get("input")
    if isinstance(inputs, list) and any(
        isinstance(item, dict) and has_file_reference(item) for item in inputs
    ):
        raise HTTPException(400, "请提供完整输入，不能引用提供方账号的已存储项目或文件")
    digest = hashlib.sha256(
        json.dumps(body, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()
    ).hexdigest()
    forward = {**body, "stream": True, "store": False}
    # OpenCode's Responses SDK supplies this field; the ChatGPT subscription endpoint rejects it.
    forward.pop("max_output_tokens", None)
    forward.setdefault("instructions", "")
    for field in ("metadata", "user", "prompt_cache_key", "safety_identifier"):
        forward.pop(field, None)
    return forward, digest


def _parse_sse_status(buffer: bytes, state: str, usage: Any) -> tuple[bytes, str, Any]:
    while b"\n" in buffer:
        line, buffer = buffer.split(b"\n", 1)
        if not line.startswith(b"data: "):
            continue
        try:
            event = json.loads(line[6:])
            etype = event.get("type")
            if etype == "response.completed":
                state = "completed"
                usage = (event.get("response") or {}).get("usage")
            elif etype in {"error", "response.failed"}:
                state = "failed"
        except (ValueError, TypeError):
            # Forward raw SSE even when optional usage status parsing fails.
            _LOG.debug("Skipped unreadable optional SSE usage metadata")
    return buffer, state, usage


def _stream_upstream_response(
    *,
    upstream: httpx.Response,
    call_id: str,
    member_id: str,
    store: Any,
    slots: SlotPool,
    active: set[tuple[str, asyncio.Task[Any] | None]],
    owned_client: httpx.AsyncClient | None,
) -> StreamingResponse:
    async def stream():
        state, usage = "disconnected", None
        task = asyncio.current_task()
        active.add((member_id, task))
        store.audit(call_id, member_id, "responses", "running")
        buffer = b""
        total = 0
        try:
            async with asyncio.timeout(300):
                async for chunk in upstream.aiter_bytes():
                    if not store.active(member_id):
                        state = "revoked"
                        break
                    total += len(chunk)
                    if total > MAX_RESPONSE_BYTES:
                        state = "response_too_large"
                        break
                    buffer, state, usage = _parse_sse_status(buffer + chunk, state, usage)
                    yield chunk
        finally:
            active.discard((member_id, task))
            with contextlib.suppress(Exception):
                await upstream.aclose()
            if owned_client is not None:
                with contextlib.suppress(Exception):
                    await owned_client.aclose()
            slots.release()
            store.audit(call_id, member_id, "responses", state, usage)

    return StreamingResponse(
        stream(), media_type="text/event-stream", headers={"Cache-Control": "no-store"}
    )


async def handle_responses_request(
    *,
    request: Request,
    app: FastAPI,
    store: Any,
    auth: Any,
    transport: Any,
    slots: SlotPool,
    active: set[tuple[str, asyncio.Task[Any] | None]],
    check: Callable[..., Awaitable[dict[str, Any]]],
    bounded_body: Callable[[Request], Awaitable[dict[str, Any]]],
) -> StreamingResponse | JSONResponse:
    body = await bounded_body(request)
    forward, digest = parse_responses_body(body)
    member = await check(request, reserve=False)
    if not store.is_model_allowed(member["id"], forward["model"]):
        raise HTTPException(403, "此邀请未授权访问该模型")
    if not await slots.try_acquire():
        raise HTTPException(429, "热点并发已满，请稍后重试")

    owned_client: httpx.AsyncClient | None = None
    upstream: httpx.Response | None = None
    call_id = uuid.uuid4().hex
    connecting_task = asyncio.current_task()
    active.add((member["id"], connecting_task))
    reserved = False
    slot_held = True
    try:
        try:
            await auth.refresh()
            owner_headers = auth.headers()
        except HTTPException:
            raise
        except Exception as exc:
            detail = str(exc).strip() or "本机 Codex 套餐登录不可用，请重新登录。"
            raise HTTPException(409, detail) from None

        reserved_member = await check(request, reserve=True, body_digest=digest)
        reserved = True
        member_id = str(reserved_member["id"])
        client: httpx.AsyncClient | None = getattr(app.state, "http_client", None)
        if client is None:
            owned_client = build_shared_client(transport)
            client = owned_client
        headers = {
            **owner_headers,
            "Content-Type": "application/json",
            "Accept": "text/event-stream",
            "originator": "codex_cli_rs",
            "session_id": uuid.uuid4().hex,
        }
        upstream = await client.send(
            client.build_request("POST", UPSTREAM, json=forward, headers=headers),
            stream=True,
        )
        if upstream.status_code >= 400:
            status_code = upstream.status_code
            await upstream.aclose()
            if owned_client is not None:
                await owned_client.aclose()
            slots.release()
            slot_held = False
            store.audit(call_id, member_id, "responses", f"upstream_{status_code}")
            return JSONResponse(
                {
                    "error": {
                        "message": "Codex 套餐拒绝请求，请检查登录、额度或模型支持。",
                        "type": "upstream_error",
                    }
                },
                status_code=status_code,
            )
        ctype = upstream.headers.get("content-type")
        if ctype and "text/event-stream" not in ctype:
            raise ValueError("upstream did not return SSE")
        slot_held = False
        return _stream_upstream_response(
            upstream=upstream,
            call_id=call_id,
            member_id=member_id,
            store=store,
            slots=slots,
            active=active,
            owned_client=owned_client,
        )
    except (Exception, asyncio.CancelledError) as exc:
        _LOG.warning("Codex hotspot request error: %s", type(exc).__name__)
        if upstream is not None:
            with contextlib.suppress(Exception):
                await upstream.aclose()
        if owned_client is not None:
            with contextlib.suppress(Exception):
                await owned_client.aclose()
        if slot_held:
            slots.release()
        if reserved:
            store.audit(
                call_id,
                member["id"],
                "responses",
                "cancelled" if isinstance(exc, asyncio.CancelledError) else "connection_failed",
            )
        if isinstance(exc, (asyncio.CancelledError, HTTPException)):
            raise
        raise HTTPException(502, "Codex 套餐连接失败") from None
    finally:
        active.discard((member["id"], connecting_task))


def check_access_headers(
    request: Request,
    *,
    secret: str,
) -> bool:
    return hmac.compare_digest(request.headers.get("authorization", ""), "Bearer " + secret)
