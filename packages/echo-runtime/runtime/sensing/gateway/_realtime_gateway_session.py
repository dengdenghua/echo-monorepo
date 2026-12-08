"""Realtime WebSocket session boundary for :mod:`realtime_gateway`.

This behavior-preserving mixin owns connection authentication/admission,
frame dispatch, per-connection thread watches, and client turn-parameter
sanitisation.  Durable turn execution, claims, interruption, and terminal
fan-out intentionally remain on ``RealtimeGateway``.
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Callable
from contextlib import suppress
from typing import Any

try:  # Optional-dep guard: mirror sibling gateways (openai_gateway etc.)
    from fastapi import WebSocket, WebSocketDisconnect

    FASTAPI_AVAILABLE = True
except ImportError:  # pragma: no cover
    FASTAPI_AVAILABLE = False
    WebSocket = None  # type: ignore[assignment,misc]

    class WebSocketDisconnect(Exception):  # type: ignore[no-redef]
        """Fallback shim so type references resolve when fastapi is absent."""

        pass


from runtime.platform.process.sliding_window_limiter import SlidingWindowLimiter
from runtime.protocol import (
    JsonRpcError,
    JsonRpcErrorCode,
    JsonRpcRequest,
    JsonRpcResponse,
    Notification,
    decode_message,
)
from runtime.safety.auth.websocket import accepted_auth_subprotocol
from runtime.safety.auth.websocket_auth import WebSocketAuthConfig, authenticate_websocket
from runtime.sensing.gateway._realtime_gateway_approval import SharedTurnInterrupts
from runtime.sensing.gateway._realtime_gateway_connection import RpcConnection
from runtime.sensing.gateway._realtime_gateway_types import _ApprovalError, _RpcError

# Keep split code on the original log channel so dashboards and filters do not
# change merely because the implementation moved to a private module.
_logger = logging.getLogger("runtime.sensing.gateway.realtime_gateway")


class _RealtimeGatewaySessionMixin:
    """Connection/session implementation inherited by ``RealtimeGateway``."""

    # State is initialized by ``RealtimeGateway.__init__``. Declarations keep
    # the private mixin independently type-checkable without creating a
    # reverse import (and therefore a cycle) back to the concrete gateway.
    _identity_store: Any
    _require_auth: bool
    _allow_local_workspace_access: bool
    _jwt_secret: str | None
    _jwt_issuer: str | None
    _jwt_audience: str | None
    _jwt_leeway_seconds: int
    _max_connections_per_actor: int
    _conn_counts: dict[str, int]
    _approval_timeout: float
    _max_in_flight_requests_per_connection: int
    _shared_interrupts: SharedTurnInterrupts
    _outbound_send_timeout_seconds: float
    _connections: set[RpcConnection]
    _max_inbound_msgs_per_sec: int
    _max_inbound_msg_bytes: int
    _loop: asyncio.AbstractEventLoop | None
    _wake_watch_refs: dict[str, int]
    _auto_turn_tasks: dict[str, asyncio.Task[None]]
    _allow_client_approval_bypass: bool

    async def _invoke(
        self,
        method: str,
        params: dict[str, Any],
        conn: RpcConnection,
    ) -> Any:
        """Dispatch hook implemented by the concrete gateway."""
        raise NotImplementedError

    async def _maybe_auto_turn(self, thread_id: str) -> None:
        """Auto-turn hook implemented by the concrete gateway."""
        raise NotImplementedError

    def _ws_auth_config(self) -> WebSocketAuthConfig:
        """The gateway's auth settings for the shared WebSocket gate.

        ``authenticate_websocket`` checks Origin, then reuses the HTTP
        ``resolve_principal`` (``Authorization: Bearer``, the browser-safe
        ``bearer.b64`` subprotocol, or the HttpOnly session cookie; never a
        ``?token=`` query, which would leak into access logs). JWT subjects
        must be registered identities, so ``trust_jwt_sub`` is not honoured.
        """
        return WebSocketAuthConfig(
            identity_store=self._identity_store,
            require_auth=self._require_auth,
            jwt_secret=self._jwt_secret,
            jwt_issuer=self._jwt_issuer,
            jwt_audience=self._jwt_audience,
            jwt_leeway_seconds=self._jwt_leeway_seconds,
        )

    @staticmethod
    def _accept_subprotocol(ws: WebSocket) -> str | None:
        """Pick the subprotocol to acknowledge in ``accept()``.

        Browser clients that authenticate via ``Sec-WebSocket-Protocol``
        offer a marker plus a token (parsed by the shared gate). RFC
        6455 requires the server to select one of the offered protocols.
        Only the non-secret marker is echoed; the token value itself is
        never selected. Clients that offer nothing (legacy ``?token=`` or
        header auth) get the old behavior: no subprotocol.
        """
        return accepted_auth_subprotocol(ws)

    def _admit_connection(self, actor_id: str | None) -> bool:
        """Reserve a connection slot for ``actor_id`` under the per-actor
        cap. Returns False when the actor is already at the cap. A no-op
        (always True) when auth is off (actor_id None) or the cap is 0."""
        if actor_id is None or self._max_connections_per_actor <= 0:
            return True
        count = self._conn_counts.get(actor_id, 0)
        if count >= self._max_connections_per_actor:
            return False
        self._conn_counts[actor_id] = count + 1
        return True

    def _release_connection(self, actor_id: str | None) -> None:
        """Return a slot reserved by _admit_connection; drop the key at 0
        so the counter map stays O(actors with a live connection)."""
        if actor_id is None or self._max_connections_per_actor <= 0:
            return
        count = self._conn_counts.get(actor_id, 0) - 1
        if count <= 0:
            self._conn_counts.pop(actor_id, None)
        else:
            self._conn_counts[actor_id] = count

    async def _serve(self, ws: WebSocket) -> None:
        # Refused handshakes are closed with 1008 before accept().
        auth = await authenticate_websocket(ws, config=self._ws_auth_config())
        if auth is None:
            return
        actor_id = auth.actor_id
        # Per-actor connection cap (4429 ≈ HTTP 429). Checked before
        # accept so an over-limit actor never spawns connection state.
        if not self._admit_connection(actor_id):
            with suppress(Exception):
                await ws.close(code=4429, reason="too many connections for this actor")
            return
        await ws.accept(subprotocol=auth.subprotocol)
        conn = RpcConnection(
            ws,
            approval_timeout=self._approval_timeout,
            max_in_flight_requests=self._max_in_flight_requests_per_connection,
            shared_interrupts=self._shared_interrupts,
            outbound_send_timeout_seconds=self._outbound_send_timeout_seconds,
        )
        conn.bind_thread_watch_handler(lambda thread_id: self._watch_thread(thread_id, conn))
        conn.actor_id = actor_id
        if auth.tenant_id is not None:
            conn.tenant_id = auth.tenant_id
        self._connections.add(conn)
        # Each inbound client Request becomes a background task so the
        # receive loop stays free to deliver the corresponding Responses
        # for any server-initiated approval requests the handler may
        # await. Without this, awaiting an approval future from inside
        # ``_handle_payload`` blocks the only coroutine that could
        # ever resolve it — classic deadlock.
        in_flight: set[asyncio.Task[None]] = set()
        # Per-connection inbound guard, local to this handler so it's freed
        # when the connection closes — no shared map to leak. Over-sized
        # frames are dropped before decode; a runaway client's sustained
        # flood is shed without parsing. Mirrors ``team_rooms_ws``.
        _inbound_limiter = (
            SlidingWindowLimiter(limit=self._max_inbound_msgs_per_sec, window_s=1.0)
            if self._max_inbound_msgs_per_sec > 0
            else None
        )
        client_disconnected = False
        try:
            while not conn._closed:
                receive_task = asyncio.create_task(ws.receive_text())
                closed_task = asyncio.create_task(conn.wait_closed())
                done, pending = await asyncio.wait(
                    {receive_task, closed_task},
                    return_when=asyncio.FIRST_COMPLETED,
                )
                for task in pending:
                    task.cancel()
                for task in pending:
                    with suppress(asyncio.CancelledError, Exception):
                        await task
                if closed_task in done and receive_task not in done:
                    break
                try:
                    payload = receive_task.result()
                except WebSocketDisconnect:
                    client_disconnected = True
                    break
                payload_bytes = len(payload.encode("utf-8"))
                if self._max_inbound_msg_bytes > 0 and payload_bytes > self._max_inbound_msg_bytes:
                    _logger.warning(
                        "realtime: dropping %d-byte inbound frame (limit %d)",
                        payload_bytes,
                        self._max_inbound_msg_bytes,
                    )
                    await conn.notify(
                        "error",
                        {
                            "error": {
                                "code": -32600,
                                "message": "消息超过传输大小限制，请改用文件附件或拆分发送。",
                                "data": {
                                    "kind": "inbound_frame_too_large",
                                    "limitBytes": self._max_inbound_msg_bytes,
                                },
                            },
                            "willRetry": False,
                        },
                    )
                    continue
                if _inbound_limiter is not None and not _inbound_limiter.allow(
                    actor_id or "<anon>"
                ):
                    _logger.debug("realtime: shedding over-rate inbound frame")
                    continue
                task = asyncio.create_task(self._handle_payload(conn, payload))
                in_flight.add(task)
                task.add_done_callback(in_flight.discard)
        finally:
            close_transport = conn._closed and not client_disconnected
            self._connections.discard(conn)
            for watched in list(getattr(conn, "watched_threads", ())):
                self._unwatch_thread(watched)
            self._release_connection(actor_id)
            for task in list(in_flight):
                task.cancel()
            await conn.close()
            if close_transport:
                with suppress(Exception):
                    await asyncio.wait_for(
                        ws.close(code=1011, reason="outbound send timeout"),
                        timeout=1.0,
                    )

    async def _handle_payload(self, conn: RpcConnection, payload: str) -> None:
        try:
            message = decode_message(payload)
        except ValueError as exc:
            _logger.warning("realtime: malformed envelope: %s", exc)
            return  # Notification-style malformed input: drop. Per JSON-RPC
            # we *should* reply with PARSE_ERROR for ambiguous cases, but
            # without a recoverable id, the spec-compliant id is null and
            # most clients ignore it anyway. Logging is enough.

        if isinstance(message, JsonRpcResponse):
            await conn.approval.resolve(message.id, message)
            return

        if isinstance(message, Notification):
            # ``ping`` is a client-side keepalive — reply with ``pong``
            # so the client can detect a wedged or black-holed server
            # connection (silent TCP half-open, proxy timeout, etc).
            if message.method == "ping":
                with suppress(Exception):
                    await conn.notify("pong", {})
                return
            _logger.debug("realtime: dropping client notification %s", message.method)
            return

        # JsonRpcRequest — dispatch and reply.
        if conn.requests_saturated():
            await conn.send(
                JsonRpcResponse(
                    id=message.id,
                    error=JsonRpcError(
                        code=JsonRpcErrorCode.SERVER_BUSY,
                        message="too many in-flight realtime requests",
                    ),
                ),
            )
            return
        slot = await conn.acquire_request_slot()
        try:
            await self._dispatch_request(conn, message)
        finally:
            slot.release()

    async def _dispatch_request(self, conn: RpcConnection, request: JsonRpcRequest) -> None:
        try:
            result = await self._invoke(request.method, request.params, conn)
        except _ApprovalError as exc:
            await conn.send(JsonRpcResponse(id=request.id, error=exc.error))
            return
        except _RpcError as exc:
            await conn.send(
                JsonRpcResponse(
                    id=request.id,
                    error=JsonRpcError(code=exc.code, message=exc.message, data=exc.data),
                )
            )
            return
        except Exception as exc:  # noqa: BLE001
            _logger.exception("realtime: handler raised for %s", request.method)
            await conn.send(
                JsonRpcResponse(
                    id=request.id,
                    error=JsonRpcError(
                        code=JsonRpcErrorCode.INTERNAL_ERROR,
                        message=str(exc) or exc.__class__.__name__,
                    ),
                )
            )
            return
        await conn.send(JsonRpcResponse(id=request.id, result=result))

    # ── Subagent wakeup auto-turn (dsh report lane) ─────────────────

    def _capture_loop(self) -> asyncio.AbstractEventLoop:
        if self._loop is None:
            self._loop = asyncio.get_running_loop()
        return self._loop

    def _watch_thread(self, thread_id: str, conn: RpcConnection) -> None:
        """Register the auto-wake watcher for a thread this connection watches.

        Idempotent per connection; refcounted across connections so the
        store handler lives exactly as long as a live watcher exists.
        Best-effort: a missing subagent store never raises.
        """
        if not thread_id:
            return
        if thread_id in conn.watched_threads:
            return
        conn.watched_threads.add(thread_id)
        refs = self._wake_watch_refs.get(thread_id, 0)
        if refs == 0:
            try:
                from runtime.execution.subagents.sessions import (
                    get_subagent_session_store,
                )

                store = get_subagent_session_store()
                if store is not None:
                    store.register_thread_wake_handler(
                        thread_id,
                        self._make_wake_handler(thread_id),
                    )
            except Exception:  # noqa: BLE001 — watcher registration is best-effort
                _logger.debug("subagent wake watcher register failed", exc_info=True)
        self._wake_watch_refs[thread_id] = refs + 1
        from ._realtime_cowork_delivery import delivery_service

        delivery = delivery_service(self)
        if delivery is not None:
            loop = self._capture_loop()

            def completed():
                if not loop.is_closed():
                    loop.call_soon_threadsafe(self._schedule_auto_turn, thread_id, True)

            delivery.watchers[thread_id] = completed
            # Includes results that landed while the browser/server was offline.
            completed()

    def _unwatch_thread(self, thread_id: str) -> None:
        """Drop one connection's watch; unregister the store handler at zero."""
        if not thread_id:
            return
        refs = self._wake_watch_refs.get(thread_id, 0)
        if refs <= 1:
            self._wake_watch_refs.pop(thread_id, None)
            from ._realtime_cowork_delivery import delivery_service

            delivery = delivery_service(self)
            if delivery is not None:
                delivery.watchers.pop(thread_id, None)
            try:
                from runtime.execution.subagents.sessions import (
                    get_subagent_session_store,
                )

                store = get_subagent_session_store()
                if store is not None:
                    store.unregister_thread_wake_handler(thread_id)
            except Exception:  # noqa: BLE001 — best-effort
                _logger.debug("subagent wake watcher unregister failed", exc_info=True)
        else:
            self._wake_watch_refs[thread_id] = refs - 1

    def _make_wake_handler(self, thread_id: str) -> Callable[[str, Any], None]:
        """Build the store wake handler hopping onto this gateway's loop.

        ``append_report`` invokes the handler synchronously on the
        reporting (worker) thread; the handler only schedules the
        auto-turn coroutine on the event loop and returns immediately.
        """
        loop = self._capture_loop()

        def _wake(session_id: str, report: Any) -> None:
            try:
                loop.call_soon_threadsafe(self._schedule_auto_turn, thread_id)
            except RuntimeError:
                _logger.debug(
                    "subagent wake scheduling skipped (event loop closed)",
                    exc_info=True,
                )

        return _wake

    def _schedule_auto_turn(self, thread_id: str, cowork_only: bool = False) -> None:
        """Dedupe rapid wakeups: one pending task claims every parked report."""
        if not hasattr(self, "_auto_turn_again"):
            self._auto_turn_again: dict[str, bool] = {}
        if thread_id in self._auto_turn_tasks:
            self._auto_turn_again[thread_id] = (
                self._auto_turn_again.get(thread_id, True) and cowork_only
            )
            return
        from ._realtime_cowork_delivery import maybe_deliver

        task = asyncio.create_task(
            maybe_deliver(self, thread_id) if cowork_only else self._maybe_auto_turn(thread_id)
        )
        self._auto_turn_tasks[thread_id] = task

        def finished(completed):
            self._auto_turn_tasks.pop(thread_id, None)
            if not completed.cancelled() and completed.exception():
                _logger.error("auto turn failed", exc_info=completed.exception())
            again = self._auto_turn_again.pop(thread_id, None)
            if again is not None and self._wake_watch_refs.get(thread_id):
                self._schedule_auto_turn(thread_id, again)

        task.add_done_callback(finished)

    def _watching_connection(self, thread_id: str) -> RpcConnection | None:
        for conn in list(self._connections):
            if thread_id in conn.watched_threads and not getattr(conn, "_closed", False):
                return conn
        return None

    def _sanitize_turn_params(
        self,
        params: dict[str, Any],
        conn: RpcConnection,
        *,
        thread_owner_actor_id: str | None = None,
        thread_tenant_id: str | None = None,
    ) -> dict[str, Any]:
        cleaned = dict(params)
        # Provider UIs use `off`/`none` to mean "do not request reasoning".
        # The public TurnParams protocol accepts only concrete effort tiers;
        # older clients and retried drafts must therefore omit the top-level
        # field instead of failing the whole task before it reaches the model.
        # The same preference may remain in metadata.context for provider-
        # specific routing, where it is normalized independently.
        if str(cleaned.get("effort") or "").strip().casefold() in {
            "off",
            "none",
            "disabled",
        }:
            cleaned.pop("effort", None)
        if cleaned.get("approvalPolicy") == "never" and not self._allow_client_approval_bypass:
            cleaned["approvalPolicy"] = "on-request"
        if conn.actor_id is not None:
            tenant_id = thread_tenant_id or conn.tenant_id or f"legacy:{conn.actor_id}"
            owner_actor_id = thread_owner_actor_id or conn.actor_id
            from runtime.sensing.gateway.thread_workspace import (
                PROTECTED_WORKSPACE_METADATA_KEYS,
            )

            path_keys = {
                *PROTECTED_WORKSPACE_METADATA_KEYS,
                "workspacePath",
                "extraWorkspaces",
                "personalWorkspacePath",
                "allowedWritePaths",
                "attachmentReadRoots",
                "artifactOutputRoot",
            }
            local_workspace_keys = {
                "workspace_path",
                "workspacePath",
                "personal_workspace_path",
                "personalWorkspacePath",
                "extra_workspaces",
                "extraWorkspaces",
            }

            def _authenticated_metadata(raw: Any) -> dict[str, Any]:
                metadata_dict = dict(raw) if isinstance(raw, dict) else {}
                for key in path_keys:
                    if self._allow_local_workspace_access and key in local_workspace_keys:
                        continue
                    metadata_dict.pop(key, None)
                metadata_dict.pop("actorId", None)
                raw_context = metadata_dict.get("context")
                context = dict(raw_context) if isinstance(raw_context, dict) else {}
                for key in path_keys:
                    if self._allow_local_workspace_access and key in local_workspace_keys:
                        continue
                    context.pop(key, None)
                context.pop("actorId", None)
                context["actor_id"] = conn.actor_id
                context["owner_actor_id"] = owner_actor_id
                context["tenant_id"] = tenant_id
                metadata_dict["context"] = context
                metadata_dict["actor_id"] = conn.actor_id
                metadata_dict["owner_actor_id"] = owner_actor_id
                metadata_dict["tenant_id"] = tenant_id
                return metadata_dict

            # Top-level cwd and every metadata-carried filesystem grant are
            # client input. Shared authenticated turns resolve their root from
            # the server-owned thread allocation later in intent construction;
            # loopback-local auth keeps only the user-selected workspace keys.
            if not self._allow_local_workspace_access:
                cleaned.pop("cwd", None)
            metadata_dict = _authenticated_metadata(cleaned.get("metadata"))
            cleaned["metadata"] = metadata_dict
            blocks = cleaned.get("input")
            input_blocks = list(blocks) if isinstance(blocks, list) else []
            if not input_blocks:
                input_blocks.append({"type": "metadata"})
            sanitized_blocks: list[Any] = []
            for index, raw_block in enumerate(input_blocks):
                block = dict(raw_block) if isinstance(raw_block, dict) else {"type": "metadata"}
                if index == 0 or isinstance(block.get("metadata"), dict):
                    block["metadata"] = _authenticated_metadata(block.get("metadata"))
                sanitized_blocks.append(block)
            input_blocks = sanitized_blocks
            cleaned["input"] = input_blocks
            # Server-injected ownership context. The client never chooses
            # these values; the gateway overwrites them after authentication.
            cleaned["tenant_id"] = tenant_id
            cleaned["owner_actor_id"] = owner_actor_id
        else:
            # These Pydantic fields are transport-internal. Anonymous/local
            # callers retain explicit cwd/context compatibility, but cannot
            # opt themselves into an authenticated principal by sending the
            # hidden ownership field names directly.
            cleaned.pop("tenant_id", None)
            cleaned.pop("owner_actor_id", None)
        return cleaned
