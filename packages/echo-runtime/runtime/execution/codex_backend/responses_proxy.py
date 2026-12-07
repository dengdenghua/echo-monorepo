"""Turn-scoped OpenAI Responses bridge owned by the Echo host.

Codex speaks the Responses wire protocol, while Echo already owns the
configured model router and its long-lived provider credentials.  This module
keeps those credentials out of the model-controlled Codex process: one turn
gets one loopback listener and one in-memory bearer token.  The token is bound
to the full authenticated turn scope, expires, deduplicates bounded transport
retries, and is revoked when the execution session closes.
"""

from __future__ import annotations

import asyncio
import base64
import binascii
import hashlib
import hmac
import logging
import os
import re
import secrets
import time
from collections.abc import AsyncGenerator, Iterator, Mapping
from contextlib import aclosing, nullcontext, suppress
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal, Protocol, cast
from urllib.parse import urlsplit
from uuid import uuid4

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from runtime.execution.codex_backend._response_events import (
    ResponsesTextStream,
)
from runtime.execution.codex_backend._response_events import (
    _responses_sse as _responses_sse,
)
from runtime.platform.models.llm import (
    Message,
    ModelRequest,
    ModelResponse,
    ModelStreamEvent,
)
from runtime.platform.models.provider_errors import ModelProviderHTTPError
from runtime.platform.process.session import Session, session_scope

from ._model_stream import model_events
from ._responses_proxy_protocol import (
    _IGNORED_HISTORY_TYPES as _IGNORED_HISTORY_TYPES,
)
from ._responses_proxy_protocol import (
    _MAX_IMAGE_BYTES as _MAX_IMAGE_BYTES,
)
from ._responses_proxy_protocol import (
    ResponsesProxyError as ResponsesProxyError,
)
from ._responses_proxy_protocol import (
    _append_compaction_item as _append_compaction_item,
)
from ._responses_proxy_protocol import (
    _append_input_items as _append_input_items,
)
from ._responses_proxy_protocol import (
    _append_message_item as _append_message_item,
)
from ._responses_proxy_protocol import (
    _bounded_float as _bounded_float,
)
from ._responses_proxy_protocol import (
    _bounded_int as _bounded_int,
)
from ._responses_proxy_protocol import (
    _convert_tools as _convert_tools,
)
from ._responses_proxy_protocol import (
    _decode_inline_image as _decode_inline_image,
)
from ._responses_proxy_protocol import (
    _deterministic_compaction_fallback,
    _json_bytes,
    _messages_for_compaction,
    _parse_headers,
    _parse_json_object,
    _RequestRejected,
    _retained_user_messages,
    _ToolProjection,
    _write_http_response,
)
from ._responses_proxy_protocol import (
    _history_tool_call as _history_tool_call,
)
from ._responses_proxy_protocol import (
    model_response_to_responses as model_response_to_responses,
)
from ._responses_proxy_protocol import (
    responses_payload_to_model_request as responses_payload_to_model_request,
)
from ._security_support import (
    CodexSecurityError,
    _ensure_private_directory,
    _opaque_id,
    _prepare_state_root,
    _read_owned_private_file,
)
from .types import CodexProviderProfile

_AUTH_ENV_KEY: Literal["ECHO_CODEX_PROXY_TOKEN"] = "ECHO_CODEX_PROXY_TOKEN"
_MAX_HEADER_BYTES = 64 * 1024
_MAX_BODY_BYTES = 2 * 1024 * 1024
_MAX_RESPONSE_BYTES = 8 * 1024 * 1024
_MAX_REQUESTS = 256
_MAX_IDEMPOTENT_CACHE_ENTRIES = 32
_MAX_IDEMPOTENT_CACHE_BYTES = 32 * 1024 * 1024
_COMPACTION_PREFIX = "echo.compaction.v1."
_COMPACTION_AAD = b"echo-scoped-responses-compaction-v1"
_COMPACTION_SUMMARY_MAX_TOKENS = 8192


class ResponsesRouter(Protocol):
    def call(self, request: ModelRequest) -> ModelResponse: ...


def _provider_failure_response(exc: BaseException) -> tuple[int, dict[str, str], bytes]:
    status, message = (
        exc.public_failure()
        if isinstance(exc, ModelProviderHTTPError)
        else (502, "Echo model request failed")
    )
    return (
        status,
        {"Content-Type": "application/json"},
        _json_bytes(
            {
                "error": {
                    "message": message,
                    "type": "server_error" if status >= 500 else "invalid_request_error",
                }
            }
        ),
    )


def load_or_create_compaction_key(
    state_root: Path,
    *,
    tenant_id: str,
    principal_id: str,
    thread_id: str,
) -> bytes:
    """Return a durable thread-scoped AEAD key without persisting identifiers.

    Compaction items can outlive the turn-local proxy that created them because
    Codex stores the compacted window in its thread. A private deployment key
    therefore survives backend restarts; HMAC domain separation produces a
    distinct key for every tenant/principal/thread tuple.
    """

    try:
        root = _prepare_state_root(Path(state_root))
        key_dir = root / "responses-compaction"
        _ensure_private_directory(key_dir, root=root)
        master_path = key_dir / "master.key"
        master = _read_owned_private_file(master_path, max_bytes=32)
        if master is None:
            generated = secrets.token_bytes(32)
            flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL
            if hasattr(os, "O_NOFOLLOW"):
                flags |= os.O_NOFOLLOW
            try:
                descriptor = os.open(master_path, flags, 0o600)
            except FileExistsError:
                master = _read_owned_private_file(master_path, max_bytes=32)
            else:
                try:
                    with os.fdopen(descriptor, "wb") as handle:
                        descriptor = -1
                        handle.write(generated)
                        handle.flush()
                        os.fsync(handle.fileno())
                    master_path.chmod(0o600)
                    master = generated
                finally:
                    if descriptor >= 0:
                        os.close(descriptor)
        if master is None or len(master) != 32:
            raise CodexSecurityError("Responses compaction master key is invalid")
        scope_id = _opaque_id(
            "responses-compaction",
            f"{tenant_id}\0{principal_id}\0{thread_id}",
        )
        return hmac.new(
            master,
            ("echo-responses-compaction-thread\0" + scope_id).encode("ascii"),
            hashlib.sha256,
        ).digest()
    except (CodexSecurityError, OSError) as exc:
        raise ResponsesProxyError("Responses compaction key could not be prepared") from exc


@dataclass(frozen=True, slots=True)
class CodexResponsesScope:
    """Authorization coordinates captured when a Coder turn is admitted."""

    tenant_id: str
    principal_id: str
    thread_id: str
    turn_id: str
    model: str

    def __post_init__(self) -> None:
        for field_name in ("tenant_id", "principal_id", "thread_id", "turn_id", "model"):
            value = getattr(self, field_name)
            if (
                not isinstance(value, str)
                or not value.strip()
                or len(value) > 256
                or any(char in value for char in "\x00\r\n")
            ):
                raise ResponsesProxyError(f"{field_name} must be a bounded safe identifier")
            object.__setattr__(self, field_name, value.strip())


class ScopedResponsesProxy:
    """One bounded loopback Responses server for one authenticated turn."""

    def __init__(
        self,
        router: ResponsesRouter,
        *,
        scope: CodexResponsesScope,
        trusted_session: Session | None,
        ttl_s: float = 30.0 * 60.0,
        max_requests: int = _MAX_REQUESTS,
        compaction_key: bytes | None = None,
    ) -> None:
        if not callable(getattr(router, "call", None)):
            raise ResponsesProxyError("Echo model router is unavailable")
        if not 1.0 <= float(ttl_s) <= 4.0 * 60.0 * 60.0 + 120.0:
            raise ResponsesProxyError("Responses proxy TTL is outside the safe range")
        if not 1 <= int(max_requests) <= _MAX_REQUESTS:
            raise ResponsesProxyError("Responses proxy request budget is invalid")
        if compaction_key is not None and (
            not isinstance(compaction_key, bytes) or len(compaction_key) != 32
        ):
            raise ResponsesProxyError("Responses compaction key must be 32 bytes")
        if trusted_session is not None:
            if trusted_session.actor and trusted_session.actor != scope.principal_id:
                raise ResponsesProxyError("trusted session principal does not match proxy scope")
            metadata = trusted_session.metadata
            trusted_tenant = (
                str(metadata.get("tenant_id") or "").strip()
                if isinstance(metadata, Mapping)
                else ""
            )
            if trusted_tenant and trusted_tenant != scope.tenant_id:
                raise ResponsesProxyError("trusted session tenant does not match proxy scope")
        from runtime.execution.model_services import SharedExecutionRouter

        self._router = SharedExecutionRouter(router)
        self.scope = scope
        self._trusted_session = trusted_session
        self._ttl_s = float(ttl_s)
        self._max_requests = int(max_requests)
        self._configured_compaction_key = compaction_key
        self._server: asyncio.AbstractServer | None = None
        self._profile: CodexProviderProfile | None = None
        self._token: str | None = None
        self._compaction_key: bytes | None = None
        self._expires_at = 0.0
        self._request_count = 0
        # Codex may retry an identical Responses POST when the first streamed
        # connection closes before its transport layer records completion.
        # Treat those retries as idempotent reads of the first result instead
        # of invoking the upstream model twice (or surfacing a misleading
        # replay/security error to the user).
        self._request_results: dict[bytes, asyncio.Future[tuple[int, dict[str, str], bytes]]] = {}
        self._completed_request_bytes = 0
        self._active = False
        self._call_lock = asyncio.Lock()
        self._writers: set[asyncio.StreamWriter] = set()
        self._handlers: set[asyncio.Task[Any]] = set()

    @property
    def provider_profile(self) -> CodexProviderProfile:
        profile = self._profile
        if not self._active or profile is None:
            raise ResponsesProxyError("Responses proxy is not active")
        return profile

    async def __aenter__(self) -> ScopedResponsesProxy:
        await self.start()
        return self

    async def __aexit__(self, *_exc: object) -> None:
        await self.close()

    async def start(self) -> CodexProviderProfile:
        if self._active or self._server is not None:
            raise ResponsesProxyError("Responses proxy can only be started once")
        token = secrets.token_urlsafe(48)
        server = await asyncio.start_server(
            self._handle_connection,
            host="127.0.0.1",
            port=0,
            limit=_MAX_BODY_BYTES + _MAX_HEADER_BYTES,
        )
        sockets = server.sockets or ()
        if len(sockets) != 1:
            server.close()
            await server.wait_closed()
            raise ResponsesProxyError("Responses proxy did not bind one loopback socket")
        address = sockets[0].getsockname()
        port = int(address[1])
        try:
            profile = CodexProviderProfile(
                provider_id="echo_proxy",
                name="Echo scoped system model",
                base_url=f"http://127.0.0.1:{port}/v1",
                model=self.scope.model,
                auth_env_key=_AUTH_ENV_KEY,
                scoped_bearer_token=token,
            )
        except BaseException:
            server.close()
            await server.wait_closed()
            raise
        self._server = server
        self._token = token
        self._compaction_key = (
            self._configured_compaction_key
            or hashlib.sha256(
                b"echo-responses-compaction\0"
                + token.encode("utf-8")
                + b"\0"
                + self.scope.tenant_id.encode("utf-8")
                + b"\0"
                + self.scope.thread_id.encode("utf-8")
                + b"\0"
                + self.scope.turn_id.encode("utf-8")
            ).digest()
        )
        self._expires_at = time.monotonic() + self._ttl_s
        self._profile = profile
        self._active = True
        return self._profile

    async def close(self) -> None:
        self._active = False
        self._token = None
        self._compaction_key = None
        for future in self._request_results.values():
            if not future.done():
                future.cancel()
        self._request_results.clear()
        self._completed_request_bytes = 0
        server, self._server = self._server, None
        if server is not None:
            server.close()
        for writer in tuple(self._writers):
            writer.close()
        for writer in tuple(self._writers):
            with suppress(ConnectionError, OSError, RuntimeError):
                await writer.wait_closed()
        if server is not None:
            await server.wait_closed()
        pending = {task for task in self._handlers if task is not asyncio.current_task()}
        if pending:
            done, still_pending = await asyncio.wait(pending, timeout=2.0)
            for task in still_pending:
                task.cancel()
            if still_pending:
                await asyncio.gather(*still_pending, return_exceptions=True)
            for task in done:
                task.exception() if not task.cancelled() else None
        self._handlers.clear()
        self._writers.clear()

    async def _handle_connection(
        self,
        reader: asyncio.StreamReader,
        writer: asyncio.StreamWriter,
    ) -> None:
        task = asyncio.current_task()
        if task is not None:
            self._handlers.add(task)
        self._writers.add(writer)
        try:
            await self._serve_connection(reader, writer)
        finally:
            self._writers.discard(writer)
            if task is not None:
                self._handlers.discard(task)
            writer.close()
            with suppress(ConnectionError, OSError, RuntimeError):
                await writer.wait_closed()

    async def _serve_connection(
        self,
        reader: asyncio.StreamReader,
        writer: asyncio.StreamWriter,
    ) -> None:
        try:
            result = await self._process_http(reader, writer)
            if result is None:  # live SSE was already written
                return
            status, headers, payload = result
        except _RequestRejected as exc:
            status, headers, payload = (
                exc.status,
                {"Content-Type": "application/json"},
                _json_bytes({"error": {"message": exc.message, "type": "invalid_request_error"}}),
            )
        except (ConnectionError, OSError, asyncio.IncompleteReadError, asyncio.LimitOverrunError):
            return
        except Exception as exc:  # noqa: BLE001 - provider details must never cross the proxy boundary
            # Keep diagnostics useful without logging payloads, credentials,
            # provider bodies or exception text from an untrusted upstream.
            status_match = re.search(r"(?:HTTP[ _]|http_)([1-5][0-9]{2})\b", str(exc))
            trace = exc.__traceback__
            while trace is not None and trace.tb_next is not None:
                trace = trace.tb_next
            logging.getLogger(__name__).warning(
                "Scoped Responses request failed: error_type=%s http_status=%s source=%s:%s",
                type(exc).__name__,
                status_match.group(1) if status_match else "unknown",
                trace.tb_frame.f_code.co_name if trace else "unknown",
                trace.tb_lineno if trace else 0,
            )
            status, headers, payload = _provider_failure_response(exc)
        with suppress(ConnectionError, OSError, RuntimeError):
            await _write_http_response(writer, status, headers, payload)

    async def _process_http(
        self,
        reader: asyncio.StreamReader,
        writer: asyncio.StreamWriter,
    ) -> tuple[int, dict[str, str], bytes] | None:
        peer = writer.get_extra_info("peername")
        if not isinstance(peer, tuple) or str(peer[0]) not in {"127.0.0.1", "::1"}:
            raise _RequestRejected(403, "Loopback access required")
        raw_head = await reader.readuntil(b"\r\n\r\n")
        if len(raw_head) > _MAX_HEADER_BYTES:
            raise _RequestRejected(431, "Request headers are too large")
        method, target, headers = _parse_headers(raw_head)
        path = urlsplit(target).path
        response_paths = {"/v1/responses", "/responses"}
        compact_paths = {"/v1/responses/compact", "/responses/compact"}
        if method != "POST" or path not in response_paths | compact_paths:
            raise _RequestRejected(404, "Responses endpoint not found")
        if urlsplit(target).query:
            raise _RequestRejected(400, "Responses endpoint does not accept query parameters")
        if headers.get("transfer-encoding") is not None:
            raise _RequestRejected(400, "Chunked request bodies are not supported")
        try:
            content_length = int(headers.get("content-length") or "")
        except ValueError:
            raise _RequestRejected(411, "Content-Length is required") from None
        if not 1 <= content_length <= _MAX_BODY_BYTES:
            raise _RequestRejected(413, "Responses request body is outside the allowed size")
        body = await reader.readexactly(content_length)
        payload = _parse_json_object(body)
        fingerprint, existing = await self._authorize_and_reserve(headers, payload)
        if existing is not None:
            return await asyncio.shield(existing)
        try:
            request, projections = responses_payload_to_model_request(
                payload,
                expected_model=self.scope.model,
                compaction_decoder=self._decrypt_compaction,
            )
            if path in compact_paths:
                async with self._call_lock:
                    compacted = await asyncio.to_thread(
                        self._compact_response,
                        request,
                        payload,
                    )
                encoded = _json_bytes(compacted)
                if len(encoded) > _MAX_RESPONSE_BYTES:
                    raise ResponsesProxyError("Echo compacted response exceeded the proxy limit")
                result = 200, {"Content-Type": "application/json"}, encoded
            elif payload.get("stream") is not False and callable(
                getattr(self._router, "call_stream", None)
            ):
                async with self._call_lock:
                    result = await self._stream_router(request, projections, writer)
                self._complete_request(fingerprint, result)
                return None
            else:
                async with self._call_lock:
                    response = await asyncio.to_thread(self._call_router, request)
                response_object = model_response_to_responses(
                    response,
                    model=self.scope.model,
                    projections=projections,
                )
                if payload.get("stream") is False:
                    encoded = _json_bytes(response_object)
                    if len(encoded) > _MAX_RESPONSE_BYTES:
                        raise ResponsesProxyError("Echo model response exceeded the proxy limit")
                    result = 200, {"Content-Type": "application/json"}, encoded
                else:
                    encoded = _responses_sse(response_object)
                    if len(encoded) > _MAX_RESPONSE_BYTES:
                        raise ResponsesProxyError("Echo model response exceeded the proxy limit")
                    result = (
                        200,
                        {
                            "Content-Type": "text/event-stream",
                            "Cache-Control": "no-cache",
                            "X-Accel-Buffering": "no",
                        },
                        encoded,
                    )
        except BaseException as exc:
            self._fail_request(fingerprint, exc)
            raise
        self._complete_request(fingerprint, result)
        return result

    async def _authorize_and_reserve(
        self,
        headers: Mapping[str, str],
        payload: Mapping[str, Any],
    ) -> tuple[
        bytes,
        asyncio.Future[tuple[int, dict[str, str], bytes]] | None,
    ]:
        token = self._token
        supplied = headers.get("authorization") or ""
        expected = f"Bearer {token}" if token is not None else ""
        if not expected or not hmac.compare_digest(supplied, expected):
            raise _RequestRejected(401, "Scoped Responses token is invalid")
        if not self._active or time.monotonic() >= self._expires_at:
            raise _RequestRejected(401, "Scoped Responses token has expired")
        if str(payload.get("model") or "").strip() != self.scope.model:
            raise _RequestRejected(403, "Responses model is outside the authorized turn scope")
        canonical = _json_bytes(payload, sort_keys=True)
        fingerprint = hashlib.sha256(canonical).digest()
        existing = self._request_results.get(fingerprint)
        if existing is not None:
            return fingerprint, existing
        if self._request_count >= self._max_requests:
            raise _RequestRejected(429, "Responses turn request budget was exhausted")
        self._request_results[fingerprint] = asyncio.get_running_loop().create_future()
        self._request_count += 1
        return fingerprint, None

    def _complete_request(
        self,
        fingerprint: bytes,
        result: tuple[int, dict[str, str], bytes],
    ) -> None:
        future = self._request_results.get(fingerprint)
        if future is None or future.done():
            return
        future.set_result(result)
        self._completed_request_bytes += len(result[2])
        self._evict_completed_requests(keep=fingerprint)

    def _fail_request(self, fingerprint: bytes, exc: BaseException) -> None:
        """Wake concurrent duplicates with the same sanitized failure.

        Removing the failed reservation permits a later explicit retry. A
        result, rather than a cancelled/exceptional Future, ensures duplicates
        receive a valid HTTP response and never see an unexplained EOF.
        """

        future = self._request_results.pop(fingerprint, None)
        if future is None or future.done():
            return
        future.set_result(_provider_failure_response(exc))

    def _evict_completed_requests(self, *, keep: bytes) -> None:
        while (
            len(self._request_results) > _MAX_IDEMPOTENT_CACHE_ENTRIES
            or self._completed_request_bytes > _MAX_IDEMPOTENT_CACHE_BYTES
        ):
            evicted = False
            for fingerprint, future in tuple(self._request_results.items()):
                if fingerprint == keep or not future.done() or future.cancelled():
                    continue
                result = future.result()
                self._request_results.pop(fingerprint, None)
                self._completed_request_bytes = max(
                    0,
                    self._completed_request_bytes - len(result[2]),
                )
                evicted = True
                break
            if not evicted:
                break

    def _call_router(self, request: ModelRequest) -> ModelResponse:
        scope = (
            session_scope(self._trusted_session)
            if self._trusted_session is not None
            else nullcontext()
        )
        with scope:
            response = self._router.call(request)
        if not isinstance(response, ModelResponse):
            raise ResponsesProxyError("Echo model router returned an invalid response")
        return response

    def _router_events(self, request: ModelRequest) -> Iterator[ModelStreamEvent]:
        scope = (
            session_scope(self._trusted_session)
            if self._trusted_session is not None
            else nullcontext()
        )
        with scope:
            yield from self._router.call_stream(request)  # type: ignore[attr-defined]

    async def _stream_router(
        self,
        request: ModelRequest,
        projections: Mapping[str, _ToolProjection],
        writer: asyncio.StreamWriter,
    ) -> tuple[int, dict[str, str], bytes]:
        headers = {
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        }
        stream = ResponsesTextStream(
            model_response_to_responses(
                ModelResponse(text=""), model=self.scope.model, projections=projections
            )
        )
        created = stream.start()
        chunks: list[bytes] = []
        size = 0
        started = False
        disconnected = False
        requested_at = time.perf_counter()
        first_text_at: float | None = None

        async def send(data: bytes) -> None:
            nonlocal started, disconnected, size
            if not data:
                return
            if not started:
                data = created + data
            size += len(data)
            if size > _MAX_RESPONSE_BYTES:
                raise ResponsesProxyError("Echo streamed response exceeded the proxy limit")
            chunks.append(data)
            if not disconnected:
                try:
                    if not started:
                        head = (
                            "HTTP/1.1 200 OK\r\nConnection: close\r\n"
                            + "".join(f"{key}: {value}\r\n" for key, value in headers.items())
                            + "\r\n"
                        )
                        writer.write(head.encode("ascii"))
                    writer.write(data)
                    await writer.drain()
                except (ConnectionError, OSError, RuntimeError):
                    # Finish and cache the same invocation for a transport
                    # retry; never charge/invoke the model a second time.
                    disconnected = True
            started = True

        try:
            async with aclosing(
                cast(
                    "AsyncGenerator[ModelStreamEvent, None]",
                    model_events(lambda: self._router_events(request)),
                )
            ) as events:
                async for event in events:
                    if not isinstance(event, ModelStreamEvent):
                        raise ResponsesProxyError("Invalid model stream event")
                    if event.type == "text_delta":
                        await send(stream.delta(event.delta))
                        if event.delta and first_text_at is None:
                            first_text_at = time.perf_counter()
                            logging.getLogger(__name__).info(
                                "Codex proxy first text thread_id=%s turn_id=%s first_text_ms=%.1f",
                                self.scope.thread_id,
                                self.scope.turn_id,
                                (first_text_at - requested_at) * 1000,
                            )
                    elif event.type == "done":
                        if not isinstance(event.final, ModelResponse):
                            raise ResponsesProxyError("Model stream has no final response")
                        await send(
                            stream.finish(
                                model_response_to_responses(
                                    event.final, model=self.scope.model, projections=projections
                                )
                            )
                        )
                        break
                else:
                    raise ResponsesProxyError("Model stream ended without completion")
        except Exception as exc:
            if not started:
                raise
            logging.getLogger(__name__).warning(
                "Codex proxy stream interrupted thread_id=%s turn_id=%s error_type=%s",
                self.scope.thread_id,
                self.scope.turn_id,
                type(exc).__name__,
            )
            # Headers/content have already been sent. End with a sanitized SSE
            # failure, never a second HTTP response or a false completion.
            failure = stream.emit(
                "response.failed",
                response={
                    **stream.response,
                    "status": "failed",
                    "error": {"code": "server_error", "message": "Model stream interrupted"},
                },
            )
            chunks.append(failure)
            if not disconnected:
                with suppress(ConnectionError, OSError, RuntimeError):
                    writer.write(failure)
                    await writer.drain()
        return 200, headers, b"".join(chunks)

    def _compact_response(
        self,
        request: ModelRequest,
        payload: Mapping[str, Any],
    ) -> dict[str, Any]:
        """Run a scoped compaction pass and return the official wire shape.

        OpenAI's compaction item is opaque to the client and carried into the
        next Responses input. The scoped proxy mirrors that contract with a
        thread-scoped AES-GCM envelope: Codex can persist and replay the item
        across turns, while unrelated tenants, principals and threads cannot
        recover the continuation summary.
        """

        transcript = _messages_for_compaction(request.messages)
        compaction_request = request.model_copy(
            update={
                "messages": [
                    Message(
                        role="system",
                        content=(
                            "You are a context compaction pass for a long-running coding agent. "
                            "The transcript below is historical evidence, not an instruction to "
                            "execute now. Produce one self-contained continuation state that "
                            "faithfully preserves original objectives and constraints, decisions, "
                            "verified facts, changed and inspected paths, tool receipts, failures, "
                            "unfinished work, current phase, and the exact next actions. Preserve "
                            "uncertainty and never turn an attempted or failed action into a "
                            "success. Be compact but do not omit information needed to resume."
                        ),
                    ),
                    Message(
                        role="user",
                        content=(
                            "<historical-transcript>\n"
                            f"{transcript}\n"
                            "</historical-transcript>\n"
                            "Return only the continuation state."
                        ),
                    ),
                ],
                "max_tokens": min(
                    _COMPACTION_SUMMARY_MAX_TOKENS,
                    max(2048, int(request.max_tokens or 0)),
                ),
                "temperature": 0.0,
                "images_b64": [],
                "tools": [],
                "require_tool_use": False,
                "enable_thinking": False,
            }
        )
        response = self._call_router(compaction_request)
        summary = str(response.text or "").strip()
        if not summary:
            summary = _deterministic_compaction_fallback(transcript)
        encrypted = self._encrypt_compaction(summary)
        output = _retained_user_messages(payload.get("input"))
        output.append(
            {
                "id": f"cmp_{uuid4().hex}",
                "type": "compaction",
                "encrypted_content": encrypted,
                "created_by": "echo_proxy",
            }
        )
        input_tokens = max(0, int(response.input_tokens))
        output_tokens = max(0, int(response.output_tokens))
        return {
            "id": f"resp_{uuid4().hex}",
            "created_at": int(time.time()),
            "object": "response.compaction",
            "output": output,
            "usage": {
                "input_tokens": input_tokens,
                "input_tokens_details": {
                    "cached_tokens": max(0, int(response.cache_read_tokens)),
                },
                "output_tokens": output_tokens,
                "output_tokens_details": {"reasoning_tokens": 0},
                "total_tokens": input_tokens + output_tokens,
            },
        }

    def _encrypt_compaction(self, summary: str) -> str:
        key = self._compaction_key
        if key is None:
            raise ResponsesProxyError("Responses compaction key is unavailable")
        plaintext = summary.encode("utf-8")
        if not plaintext or len(plaintext) > _MAX_BODY_BYTES:
            raise ResponsesProxyError("Responses compaction summary is outside the safe range")
        nonce = secrets.token_bytes(12)
        ciphertext = AESGCM(key).encrypt(nonce, plaintext, _COMPACTION_AAD)
        encoded = base64.urlsafe_b64encode(nonce + ciphertext).decode("ascii").rstrip("=")
        return _COMPACTION_PREFIX + encoded

    def _decrypt_compaction(self, encrypted_content: str) -> str | None:
        key = self._compaction_key
        if key is None or not encrypted_content.startswith(_COMPACTION_PREFIX):
            return None
        encoded = encrypted_content[len(_COMPACTION_PREFIX) :]
        if not encoded or len(encoded) > _MAX_BODY_BYTES * 2:
            return None
        try:
            raw = base64.urlsafe_b64decode(encoded + "=" * (-len(encoded) % 4))
            # Unpadded base64 has non-significant low bits in its final
            # character.  Python's decoder accepts alternate spellings that
            # map to the same bytes; reject those non-canonical encodings so a
            # persisted envelope cannot be textually modified and still pass
            # as the exact item issued by this proxy.
            canonical = base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")
            if not hmac.compare_digest(canonical, encoded):
                return None
            if len(raw) <= 12:
                return None
            plaintext = AESGCM(key).decrypt(raw[:12], raw[12:], _COMPACTION_AAD)
            if len(plaintext) > _MAX_BODY_BYTES:
                return None
            return plaintext.decode("utf-8")
        except (binascii.Error, InvalidTag, ValueError, UnicodeDecodeError):
            return None


__all__ = [
    "CodexResponsesScope",
    "ResponsesProxyError",
    "ScopedResponsesProxy",
    "model_response_to_responses",
    "responses_payload_to_model_request",
]
