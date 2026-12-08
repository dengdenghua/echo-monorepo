"""Reusable generic Agent Client Protocol (ACP) JSON-RPC 2.0 over stdio client."""

from __future__ import annotations

import asyncio
import contextlib
import json
import os
import subprocess
from collections import deque
from collections.abc import AsyncIterator, Awaitable, Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any


class AcpError(RuntimeError):
    """Base error for ACP transport, protocol, or subprocess failures."""


class AcpRpcError(AcpError):
    """JSON-RPC 2.0 error returned by an ACP agent."""

    def __init__(self, code: int, message: str, data: Any = None) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.data = data


def acp_http_mcp_server(
    name: str,
    url: str,
    headers: dict[str, str] | None = None,
) -> dict[str, Any]:
    """Build an ACP Streamable HTTP ``mcpServers`` declaration."""
    header_entries = [
        {"name": str(key), "value": str(value)} for key, value in (headers or {}).items()
    ]
    return {
        "type": "http",
        "name": name,
        "url": url,
        "headers": header_entries,
    }


def acp_stdio_mcp_server(
    name: str,
    command: str,
    args: list[str] | None = None,
    env: dict[str, str] | None = None,
) -> dict[str, Any]:
    """Build an ACP stdio ``mcpServers`` declaration."""
    env_entries = [{"name": str(key), "value": str(value)} for key, value in (env or {}).items()]
    return {
        "name": name,
        "command": command,
        "args": list(args or ()),
        "env": env_entries,
    }


PermissionHandler = Callable[[dict[str, Any]], Awaitable[dict[str, Any]]]
UpdateHandler = Callable[[dict[str, Any]], None]
NotificationHandler = Callable[[str, dict[str, Any]], None]
CapabilityHandler = Callable[[str, dict[str, Any]], Awaitable[tuple[bool, Any]]]


async def _stop_process(process: asyncio.subprocess.Process) -> None:
    if process.returncode is not None:
        return
    if process.stdin is not None and not process.stdin.is_closing():
        with contextlib.suppress(OSError, RuntimeError):
            process.stdin.close()
        with contextlib.suppress(OSError, RuntimeError, TimeoutError):
            await asyncio.wait_for(process.wait(), 3.0)
            return
    with contextlib.suppress(ProcessLookupError):
        process.terminate()
    try:
        await asyncio.wait_for(process.wait(), 2.0)
    except TimeoutError:
        if os.name == "nt" and process.pid:
            with contextlib.suppress(OSError):
                await asyncio.to_thread(
                    subprocess.run,
                    ["taskkill", "/PID", str(process.pid), "/T", "/F"],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    check=False,
                    creationflags=subprocess.CREATE_NO_WINDOW,
                )
        with contextlib.suppress(ProcessLookupError):
            process.kill()
        with contextlib.suppress(ProcessLookupError):
            await process.wait()


@dataclass
class AcpClient:
    """Async JSON-RPC 2.0 client for ACP-compliant agent subprocesses."""

    argv: list[str]
    cwd: str | Path
    env: dict[str, str] | None = None
    permission_handler: PermissionHandler | None = None
    on_update: UpdateHandler | None = None
    on_notification: NotificationHandler | None = None
    capabilities: Any | None = None
    request_timeout: float = 60.0

    agent_capabilities: dict[str, Any] = field(default_factory=dict, init=False, repr=False)
    agent_info: dict[str, Any] = field(default_factory=dict, init=False, repr=False)
    _process: asyncio.subprocess.Process | None = field(default=None, init=False, repr=False)
    _write_lock: asyncio.Lock = field(default_factory=asyncio.Lock, init=False, repr=False)
    _pending: dict[int, asyncio.Future[Any]] = field(default_factory=dict, init=False, repr=False)
    _updates: asyncio.Queue[dict[str, Any] | None] = field(
        default_factory=asyncio.Queue, init=False, repr=False
    )
    _stderr_lines: deque[str] = field(
        default_factory=lambda: deque(maxlen=128), init=False, repr=False
    )
    _next_id: int = field(default=1, init=False, repr=False)
    _reader_task: asyncio.Task[None] | None = field(default=None, init=False, repr=False)
    _stderr_task: asyncio.Task[None] | None = field(default=None, init=False, repr=False)
    _bg_tasks: set[asyncio.Task[None]] = field(default_factory=set, init=False, repr=False)
    _closed: bool = field(default=False, init=False, repr=False)
    last_cancel_clean: bool = field(default=False, init=False, repr=False)

    async def __aenter__(self) -> AcpClient:
        await self.start()
        return self

    async def __aexit__(self, *_exc: object) -> None:
        await self.aclose()

    @property
    def stderr_tail(self) -> str:
        return "\n".join(self._stderr_lines)

    @property
    def supports_load_session(self) -> bool:
        return bool(self.agent_capabilities.get("loadSession"))

    @property
    def supports_image_prompt(self) -> bool:
        prompt_caps = self.agent_capabilities.get("promptCapabilities")
        return bool(isinstance(prompt_caps, dict) and prompt_caps.get("image"))

    def is_running(self) -> bool:
        return not self._closed and self._process is not None and self._process.returncode is None

    def set_handlers(
        self,
        *,
        permission_handler: PermissionHandler | None = None,
        on_update: UpdateHandler | None = None,
        on_notification: NotificationHandler | None = None,
        capabilities: Any | None = None,
    ) -> None:
        self.permission_handler = permission_handler
        self.on_update = on_update
        self.on_notification = on_notification
        self.capabilities = capabilities

    def clear_stale_updates(self) -> None:
        while not self._updates.empty():
            with contextlib.suppress(asyncio.QueueEmpty):
                self._updates.get_nowait()

    async def start(self) -> None:
        if self._process is not None:
            return
        kwargs: dict[str, Any] = {}
        if os.name == "nt":
            kwargs["creationflags"] = subprocess.CREATE_NO_WINDOW
        self._process = await asyncio.create_subprocess_exec(
            *self.argv,
            cwd=str(self.cwd),
            env=self.env,
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            limit=8 * 1024 * 1024,
            **kwargs,
        )
        self._reader_task = asyncio.create_task(self._read_stdout_loop())
        self._stderr_task = asyncio.create_task(self._drain_stderr_loop())

    async def aclose(self) -> None:
        if self._closed:
            return
        self._closed = True
        proc = self._process
        if proc is not None:
            await _stop_process(proc)
        for task in list(self._bg_tasks):
            task.cancel()
        for task in (self._reader_task, self._stderr_task):
            if task is not None and not task.done():
                task.cancel()
        tasks_to_await = [
            task
            for task in (self._reader_task, self._stderr_task, *self._bg_tasks)
            if task is not None
        ]
        if tasks_to_await:
            await asyncio.gather(*tasks_to_await, return_exceptions=True)
        self._fail_pending(AcpError("ACP client closed"))
        self._updates.put_nowait(None)
        caps = self.capabilities
        if caps is not None and callable(getattr(caps, "aclose", None)):
            with contextlib.suppress(Exception):
                await caps.aclose()

    async def _drain_stderr_loop(self) -> None:
        assert self._process is not None and self._process.stderr is not None
        stderr = self._process.stderr
        total_bytes = 0
        try:
            while True:
                raw = await stderr.readline()
                if not raw:
                    break
                text = raw.decode("utf-8", "replace").rstrip("\r\n")
                if not text:
                    continue
                total_bytes += len(raw)
                self._stderr_lines.append(text[:1024])
                while total_bytes > 32 * 1024 and len(self._stderr_lines) > 1:
                    removed = self._stderr_lines.popleft()
                    total_bytes -= len(removed)
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001 — stderr capture is best-effort diagnostics
            return

    def _fail_pending(self, exc: Exception) -> None:
        for req_id, fut in list(self._pending.items()):
            self._pending.pop(req_id, None)
            if not fut.done():
                fut.set_exception(exc)

    async def _send_json(self, payload: dict[str, Any]) -> None:
        if self._process is None or self._process.stdin is None or self._process.stdin.is_closing():
            raise AcpError("ACP stdin is closed")
        line = (json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + "\n").encode(
            "utf-8"
        )
        async with self._write_lock:
            if self._process.stdin.is_closing():
                raise AcpError("ACP stdin is closed")
            self._process.stdin.write(line)
            await self._process.stdin.drain()

    async def _read_stdout_loop(self) -> None:
        assert self._process is not None and self._process.stdout is not None
        stdout = self._process.stdout
        try:
            while True:
                raw = await stdout.readline()
                if not raw:
                    break
                decoded = raw.decode("utf-8", "replace").strip()
                if not decoded:
                    continue
                try:
                    message = json.loads(decoded)
                except ValueError as exc:
                    self._fail_pending(AcpError(f"Invalid ACP JSON frame: {exc}"))
                    break
                if not isinstance(message, dict):
                    continue
                await self._dispatch_incoming(message)
        except asyncio.CancelledError:
            raise
        except Exception as exc:  # noqa: BLE001 — fail all pending requests cleanly on reader failure
            self._fail_pending(AcpError(f"ACP stdout loop failed: {exc}"))
        finally:
            if not self._closed:
                code = self._process.returncode
                if code is None:
                    with contextlib.suppress(TimeoutError):
                        code = await asyncio.wait_for(self._process.wait(), 1.0)
                detail = self.stderr_tail
                msg = f"ACP agent exited cleanly or unexpectedly (code={code})"
                if detail:
                    msg = f"{msg}: {detail[-1000:]}"
                self._fail_pending(AcpError(msg))
                self._updates.put_nowait(None)

    async def _dispatch_incoming(self, message: dict[str, Any]) -> None:
        if "method" in message:
            method = str(message.get("method") or "")
            if "id" in message and message["id"] is not None:
                task = asyncio.create_task(self._handle_server_request(message))
                self._bg_tasks.add(task)
                task.add_done_callback(self._bg_tasks.discard)
                return
            params = message.get("params") if isinstance(message.get("params"), dict) else {}
            if self.on_notification is not None:
                with contextlib.suppress(Exception):
                    self.on_notification(method, params)
            if method == "session/update":
                raw_params = message.get("params")
                if isinstance(raw_params, dict):
                    if self.on_update is not None:
                        self.on_update(raw_params)
                    self._updates.put_nowait(raw_params)
            return

        req_id = message.get("id")
        if not isinstance(req_id, int):
            return
        fut = self._pending.pop(req_id, None)
        if fut is None or fut.done():
            return
        if "error" in message and message["error"] is not None:
            err = message["error"] if isinstance(message["error"], dict) else {}
            fut.set_exception(
                AcpRpcError(
                    code=int(err.get("code", -32000)),
                    message=str(err.get("message") or "ACP RPC error"),
                    data=err.get("data"),
                )
            )
            return
        fut.set_result(message.get("result"))

    async def _handle_server_request(self, message: dict[str, Any]) -> None:
        req_id = message["id"]
        method = str(message.get("method") or "")
        params = message.get("params") if isinstance(message.get("params"), dict) else {}
        try:
            if method == "session/request_permission":
                if self.permission_handler is not None:
                    result = await self.permission_handler(params)
                else:
                    result = {"outcome": {"outcome": "selected", "optionId": "reject-once"}}
                await self._send_json({"jsonrpc": "2.0", "id": req_id, "result": result})
                return
            caps = self.capabilities
            if caps is not None and callable(getattr(caps, "handle_request", None)):
                handled, cap_result = await caps.handle_request(method, params)
                if handled:
                    await self._send_json({"jsonrpc": "2.0", "id": req_id, "result": cap_result})
                    return
            await self._send_json(
                {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "error": {"code": -32601, "message": f"Method not found: {method}"},
                }
            )
        except Exception as exc:  # noqa: BLE001 — reply with JSON-RPC error instead of hanging agent
            with contextlib.suppress(AcpError, OSError):
                await self._send_json(
                    {
                        "jsonrpc": "2.0",
                        "id": req_id,
                        "error": {"code": -32000, "message": str(exc)},
                    }
                )

    async def request(
        self,
        method: str,
        params: dict[str, Any] | None = None,
        *,
        timeout: float | None = None,
    ) -> Any:
        if self._process is None:
            raise AcpError("ACP client not started")
        req_id = self._next_id
        self._next_id += 1
        loop = asyncio.get_running_loop()
        fut: asyncio.Future[Any] = loop.create_future()
        self._pending[req_id] = fut
        try:
            await self._send_json(
                {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "method": method,
                    "params": params if params is not None else {},
                }
            )
        except BaseException:
            self._pending.pop(req_id, None)
            raise
        effective_timeout = self.request_timeout if timeout is None else (timeout or None)
        try:
            if effective_timeout is not None and effective_timeout > 0:
                return await asyncio.wait_for(fut, timeout=effective_timeout)
            return await fut
        except BaseException:
            self._pending.pop(req_id, None)
            raise

    async def notify(self, method: str, params: dict[str, Any] | None = None) -> None:
        if self._process is None:
            raise AcpError("ACP client not started")
        await self._send_json(
            {
                "jsonrpc": "2.0",
                "method": method,
                "params": params if params is not None else {},
            }
        )

    async def initialize(
        self,
        *,
        client_name: str = "echo-ai",
        client_version: str = "1.0.0",
        protocol_version: int = 1,
        client_capabilities: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        caps = client_capabilities
        if caps is None and self.capabilities is not None:
            builder = getattr(self.capabilities, "client_capabilities", None)
            caps = builder() if callable(builder) else {}
        result = await self.request(
            "initialize",
            {
                "protocolVersion": protocol_version,
                "clientCapabilities": caps if isinstance(caps, dict) else {},
                "clientInfo": {"name": client_name, "version": client_version},
            },
        )
        if not isinstance(result, dict):
            return {}
        agent_caps = result.get("agentCapabilities")
        if isinstance(agent_caps, dict):
            self.agent_capabilities = dict(agent_caps)
        info = result.get("agentInfo")
        if isinstance(info, dict):
            self.agent_info = dict(info)
        return result

    async def new_session(
        self,
        *,
        cwd: str | Path,
        mcp_servers: list[dict[str, Any]] | None = None,
    ) -> dict[str, Any]:
        result = await self.request(
            "session/new",
            {
                "cwd": str(cwd),
                "mcpServers": list(mcp_servers or ()),
            },
        )
        return result if isinstance(result, dict) else {}

    async def load_session(
        self,
        *,
        session_id: str,
        cwd: str | Path,
        mcp_servers: list[dict[str, Any]] | None = None,
    ) -> dict[str, Any]:
        result = await self.request(
            "session/load",
            {
                "sessionId": session_id,
                "cwd": str(cwd),
                "mcpServers": list(mcp_servers or ()),
            },
        )
        return result if isinstance(result, dict) else {}

    async def set_config_option(
        self,
        session_id: str,
        config_id: str,
        value: str,
    ) -> dict[str, Any]:
        result = await self.request(
            "session/set_config_option",
            {
                "sessionId": session_id,
                "configId": config_id,
                "value": value,
            },
        )
        return result if isinstance(result, dict) else {}

    async def cancel(self, session_id: str) -> None:
        await self.notify("session/cancel", {"sessionId": session_id})

    async def close_session(self, session_id: str) -> None:
        with contextlib.suppress(AcpError, TimeoutError, OSError):
            await self.request("session/close", {"sessionId": session_id}, timeout=2.0)

    async def prompt_stream(
        self,
        session_id: str,
        prompt: list[dict[str, Any]],
        *,
        interrupted: Callable[[], bool] | None = None,
    ) -> AsyncIterator[dict[str, Any]]:
        self.last_cancel_clean = False
        prompt_task = asyncio.create_task(
            self.request(
                "session/prompt",
                {"sessionId": session_id, "prompt": prompt},
                timeout=0.0,
            )
        )
        pending_update: asyncio.Task[dict[str, Any] | None] | None = None
        try:
            while True:
                if interrupted is not None and interrupted():
                    with contextlib.suppress(AcpError, OSError):
                        await self.cancel(session_id)
                    try:
                        await asyncio.wait_for(asyncio.shield(prompt_task), timeout=2.0)
                        if self.is_running():
                            self.last_cancel_clean = True
                    except (TimeoutError, AcpError, OSError):
                        self.last_cancel_clean = False
                    raise asyncio.CancelledError()
                if pending_update is None:
                    pending_update = asyncio.create_task(self._updates.get())
                done, _ = await asyncio.wait(
                    {prompt_task, pending_update},
                    timeout=0.1,
                    return_when=asyncio.FIRST_COMPLETED,
                )
                if pending_update in done:
                    item = pending_update.result()
                    pending_update = None
                    if item is None:
                        break
                    if item.get("sessionId") == session_id:
                        update = item.get("update")
                        if isinstance(update, dict):
                            yield {"kind": "update", "update": update}
                if prompt_task in done:
                    break
            if pending_update is not None:
                pending_update.cancel()
                with contextlib.suppress(asyncio.CancelledError):
                    await pending_update
                pending_update = None
            while not self._updates.empty():
                item = self._updates.get_nowait()
                if item is not None and item.get("sessionId") == session_id:
                    update = item.get("update")
                    if isinstance(update, dict):
                        yield {"kind": "update", "update": update}
            result = await prompt_task
            yield {"kind": "result", "result": result if isinstance(result, dict) else {}}
        finally:
            if pending_update is not None and not pending_update.done():
                pending_update.cancel()
                with contextlib.suppress(asyncio.CancelledError):
                    await pending_update
            if not prompt_task.done():
                prompt_task.cancel()
                with contextlib.suppress(asyncio.CancelledError, BaseException):
                    await prompt_task


__all__ = [
    "AcpClient",
    "AcpError",
    "AcpRpcError",
    "CapabilityHandler",
    "PermissionHandler",
    "UpdateHandler",
    "acp_http_mcp_server",
    "acp_stdio_mcp_server",
]
