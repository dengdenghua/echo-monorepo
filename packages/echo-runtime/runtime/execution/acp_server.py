"""Standard Agent Client Protocol (ACP) JSON-RPC 2.0 server over stdio/pipes."""

from __future__ import annotations

import asyncio
import json
import re
import sys
import threading
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any
from uuid import uuid4

_SAFE_SESSION_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{3,95}$")
_EFFORTS = ("low", "medium", "high")


class AcpServerError(RuntimeError):
    """Protocol or session error raised by :class:`AcpServer`."""

    def __init__(self, code: int, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass
class AcpServerSession:
    """Mutable state for a single ACP conversation session."""

    session_id: str
    cwd: Path
    model: str
    effort: str = "medium"
    mcp_servers: list[dict[str, Any]] = field(default_factory=list)
    history: list[dict[str, Any]] = field(default_factory=list)
    client_capabilities: dict[str, Any] = field(default_factory=dict)
    active_task: asyncio.Task[None] | None = field(default=None, repr=False)
    cancel_event: asyncio.Event = field(default_factory=asyncio.Event, repr=False)

    def to_record(self) -> dict[str, Any]:
        return {
            "session_id": self.session_id,
            "cwd": str(self.cwd),
            "model": self.model,
            "effort": self.effort,
            "mcp_servers": self.mcp_servers,
            "history": self.history,
        }


def _extract_prompt_input(prompt_blocks: Any) -> tuple[str, list[dict[str, Any]]]:
    """Convert ACP prompt content blocks into plain text and image attachments."""
    if not isinstance(prompt_blocks, list):
        return "", []
    text_parts: list[str] = []
    attachments: list[dict[str, Any]] = []
    for idx, block in enumerate(prompt_blocks):
        if not isinstance(block, dict):
            continue
        btype = str(block.get("type") or "").strip().lower()
        if btype == "text":
            raw_text = str(block.get("text") or "")
            if raw_text:
                text_parts.append(raw_text)
        elif btype == "image":
            data = str(block.get("data") or "").strip()
            mime = str(block.get("mimeType") or "image/png").strip().lower()
            if data and mime.startswith("image/"):
                attachments.append(
                    {
                        "name": f"acp-image-{idx + 1}.{mime.split('/', 1)[-1]}",
                        "mediaType": mime,
                        "data_url": f"data:{mime};base64,{data}",
                    }
                )
        elif btype == "resource":
            resource = block.get("resource")
            if isinstance(resource, dict):
                uri = str(resource.get("uri") or "")
                res_text = str(resource.get("text") or "")
                if res_text:
                    label = f"[resource: {uri}]\n" if uri else ""
                    text_parts.append(f"{label}{res_text}")
    return "\n\n".join(part for part in text_parts if part), attachments


class AcpTurnContext:
    """Turn-scoped helper passed to ``turn_runner`` for streaming ACP updates."""

    def __init__(
        self,
        server: AcpServer,
        session: AcpServerSession,
        prompt_text: str,
        attachments: list[dict[str, Any]],
    ) -> None:
        self._server = server
        self.session = session
        self.prompt_text = prompt_text
        self.attachments = attachments
        self.answer_parts: list[str] = []
        self.usage: dict[str, int] = {}

    def cancelled(self) -> bool:
        return self.session.cancel_event.is_set()

    async def emit_update(self, update: dict[str, Any]) -> None:
        await self._server.notify(
            "session/update",
            {"sessionId": self.session.session_id, "update": update},
        )

    async def emit_thought(self, delta: str) -> None:
        if delta:
            await self.emit_update(
                {"sessionUpdate": "agent_thought_chunk", "content": {"type": "text", "text": delta}}
            )

    async def emit_message(self, delta: str) -> None:
        if delta:
            self.answer_parts.append(delta)
            await self.emit_update(
                {"sessionUpdate": "agent_message_chunk", "content": {"type": "text", "text": delta}}
            )

    async def emit_tool_start(
        self, call_id: str, title: str, raw_input: dict[str, Any] | None = None
    ) -> None:
        await self.emit_update(
            {
                "sessionUpdate": "tool_call",
                "toolCallId": call_id,
                "title": title,
                "rawInput": raw_input or {},
                "status": "in_progress",
            }
        )

    async def emit_tool_end(
        self, call_id: str, title: str, *, output: str = "", success: bool = True
    ) -> None:
        await self.emit_update(
            {
                "sessionUpdate": "tool_call_update",
                "toolCallId": call_id,
                "title": title,
                "status": "completed" if success else "failed",
                "content": [{"type": "text", "text": output}] if output else [],
            }
        )

    async def emit_usage(self, *, used: int, size: int = 128_000) -> None:
        self.usage["input_tokens"] = max(0, int(used))
        await self.emit_update({"sessionUpdate": "usage_update", "used": used, "size": size})

    async def request_permission(
        self,
        *,
        call_id: str,
        title: str,
        raw_input: dict[str, Any] | None = None,
    ) -> bool:
        return await self._server.request_permission(
            session_id=self.session.session_id,
            call_id=call_id,
            title=title,
            raw_input=raw_input,
        )


TurnRunner = Callable[[AcpTurnContext], Awaitable[dict[str, Any] | None]]


async def _default_turn_runner(ctx: AcpTurnContext) -> dict[str, Any]:
    await ctx.emit_message(f"Echo ACP received: {ctx.prompt_text}")
    return {"stopReason": "end_turn"}


class AcpServer:
    """Async JSON-RPC 2.0 ACP server supporting stdio and stream transports."""

    def __init__(
        self,
        reader: asyncio.StreamReader | None = None,
        writer: asyncio.StreamWriter | None = None,
        *,
        read_line: Callable[[], Awaitable[bytes]] | None = None,
        write_line: Callable[[bytes], Awaitable[None]] | None = None,
        turn_runner: TurnRunner | None = None,
        default_cwd: str | Path | None = None,
        default_model: str = "auto",
        available_models: list[str] | None = None,
        sessions_dir: str | Path | None = None,
        server_name: str = "echo-ai",
        server_version: str = "0.1.0",
    ) -> None:
        if read_line is not None and write_line is not None:
            self._read_line = read_line
            self._write_line = write_line
        elif reader is not None and writer is not None:
            self._read_line = reader.readline

            async def _stream_write(data: bytes) -> None:
                writer.write(data)
                await writer.drain()

            self._write_line = _stream_write
        else:
            raise ValueError("Provide either (reader, writer) or (read_line, write_line)")

        self._turn_runner: TurnRunner = turn_runner or _default_turn_runner
        self._default_cwd = Path(default_cwd or Path.cwd()).expanduser().resolve()
        self._default_model = default_model or "auto"
        models = list(available_models or ())
        if self._default_model not in models:
            models.insert(0, self._default_model)
        self._available_models = models
        self._sessions_dir = Path(sessions_dir).expanduser().resolve() if sessions_dir else None
        self._server_name = server_name
        self._server_version = server_version
        self._client_capabilities: dict[str, Any] = {}
        self._sessions: dict[str, AcpServerSession] = {}
        self._pending: dict[int, asyncio.Future[Any]] = {}
        self._next_id = 1
        self._write_lock = asyncio.Lock()
        self._bg_tasks: set[asyncio.Task[None]] = set()
        self._closed = False

    @classmethod
    async def serve_stdio(
        cls,
        *,
        turn_runner: TurnRunner | None = None,
        default_cwd: str | Path | None = None,
        default_model: str = "auto",
        available_models: list[str] | None = None,
        sessions_dir: str | Path | None = None,
    ) -> None:
        """Run an ACP server directly on ``sys.stdin.buffer`` / ``sys.stdout.buffer``.

        Uses a dedicated daemon reader thread so Windows ``ProactorEventLoop``
        can read redirected pipe stdin reliably without pipe-transport errors.
        """
        loop = asyncio.get_running_loop()
        line_queue: asyncio.Queue[bytes] = asyncio.Queue()
        stop_flag = threading.Event()
        stdin_bin = sys.stdin.buffer
        stdout_bin = sys.stdout.buffer
        stdout_lock = threading.Lock()

        def reader_thread() -> None:
            while not stop_flag.is_set():
                try:
                    raw = stdin_bin.readline()
                except Exception:  # noqa: BLE001 — EOF/pipe break exits reader
                    raw = b""
                loop.call_soon_threadsafe(line_queue.put_nowait, raw)
                if not raw:
                    break

        thread = threading.Thread(target=reader_thread, name="echo-acp-stdin", daemon=True)
        thread.start()

        async def read_line() -> bytes:
            return await line_queue.get()

        async def write_line(payload: bytes) -> None:
            def _write_sync() -> None:
                with stdout_lock:
                    stdout_bin.write(payload)
                    stdout_bin.flush()

            await asyncio.to_thread(_write_sync)

        server = cls(
            read_line=read_line,
            write_line=write_line,
            turn_runner=turn_runner,
            default_cwd=default_cwd,
            default_model=default_model,
            available_models=available_models,
            sessions_dir=sessions_dir,
        )
        try:
            await server.serve()
        finally:
            stop_flag.set()

    async def _send_json(self, payload: dict[str, Any]) -> None:
        if self._closed:
            return
        line = (json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + "\n").encode(
            "utf-8"
        )
        async with self._write_lock:
            await self._write_line(line)

    async def notify(self, method: str, params: dict[str, Any] | None = None) -> None:
        await self._send_json(
            {"jsonrpc": "2.0", "method": method, "params": params if params is not None else {}}
        )

    async def request_client(
        self, method: str, params: dict[str, Any] | None = None, *, timeout: float = 120.0
    ) -> Any:
        req_id = self._next_id
        self._next_id += 1
        fut: asyncio.Future[Any] = asyncio.get_running_loop().create_future()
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
            return await asyncio.wait_for(fut, timeout=timeout)
        finally:
            self._pending.pop(req_id, None)

    async def request_permission(
        self,
        *,
        session_id: str,
        call_id: str,
        title: str,
        raw_input: dict[str, Any] | None = None,
    ) -> bool:
        result = await self.request_client(
            "session/request_permission",
            {
                "sessionId": session_id,
                "toolCall": {
                    "toolCallId": call_id,
                    "title": title,
                    "rawInput": raw_input or {},
                },
                "options": [
                    {"optionId": "allow-once", "name": "Allow once", "kind": "allow_once"},
                    {"optionId": "reject-once", "name": "Reject", "kind": "reject_once"},
                ],
            },
        )
        if not isinstance(result, dict):
            return False
        outcome = result.get("outcome")
        if not isinstance(outcome, dict):
            return False
        selected = str(outcome.get("optionId") or "").strip().lower()
        return selected.startswith("allow") or outcome.get("approved") is True

    def _config_options(self, session: AcpServerSession) -> list[dict[str, Any]]:
        return [
            {
                "id": "model",
                "name": "Model",
                "currentValue": session.model,
                "options": [{"value": m, "name": m} for m in self._available_models],
            },
            {
                "id": "reasoning_effort",
                "name": "Reasoning Effort",
                "currentValue": session.effort,
                "options": [{"value": e, "name": e} for e in _EFFORTS],
            },
        ]

    def _persist_session(self, session: AcpServerSession) -> None:
        if self._sessions_dir is None or not _SAFE_SESSION_ID_RE.fullmatch(session.session_id):
            return
        self._sessions_dir.mkdir(parents=True, exist_ok=True)
        target = self._sessions_dir / f"{session.session_id}.json"
        tmp = self._sessions_dir / f".{session.session_id}.{uuid4().hex[:8]}.tmp"
        tmp.write_text(
            json.dumps(session.to_record(), ensure_ascii=False, indent=2), encoding="utf-8"
        )
        tmp.replace(target)

    def _load_persisted_session(self, session_id: str) -> AcpServerSession | None:
        if self._sessions_dir is None or not _SAFE_SESSION_ID_RE.fullmatch(session_id):
            return None
        path = self._sessions_dir / f"{session_id}.json"
        if not path.is_file():
            return None
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return None
        if not isinstance(raw, dict):
            return None
        return AcpServerSession(
            session_id=session_id,
            cwd=Path(str(raw.get("cwd") or self._default_cwd)).expanduser().resolve(),
            model=str(raw.get("model") or self._default_model),
            effort=str(raw.get("effort") or "medium"),
            mcp_servers=list(raw.get("mcp_servers") or ()),
            history=list(raw.get("history") or ()),
            client_capabilities=dict(self._client_capabilities),
        )

    async def serve(self) -> None:
        try:
            while True:
                raw = await self._read_line()
                if not raw:
                    break
                decoded = raw.decode("utf-8", "replace").strip()
                if not decoded:
                    continue
                try:
                    msg = json.loads(decoded)
                except ValueError as exc:
                    await self._send_json(
                        {
                            "jsonrpc": "2.0",
                            "id": None,
                            "error": {"code": -32700, "message": f"Parse error: {exc}"},
                        }
                    )
                    continue
                if not isinstance(msg, dict):
                    continue
                await self._dispatch_message(msg)
        finally:
            await self.aclose()

    async def aclose(self) -> None:
        if self._closed:
            return
        self._closed = True
        for session in self._sessions.values():
            session.cancel_event.set()
            if session.active_task is not None and not session.active_task.done():
                session.active_task.cancel()
        for task in list(self._bg_tasks):
            if not task.done():
                task.cancel()
        if self._bg_tasks:
            await asyncio.gather(*list(self._bg_tasks), return_exceptions=True)
        for fut in list(self._pending.values()):
            if not fut.done():
                fut.set_exception(AcpServerError(-32000, "ACP server closed"))
        self._pending.clear()

    async def _dispatch_message(self, msg: dict[str, Any]) -> None:
        if "method" not in msg:
            req_id = msg.get("id")
            if (
                isinstance(req_id, int)
                and (fut := self._pending.get(req_id)) is not None
                and not fut.done()
            ):
                if "error" in msg and msg["error"] is not None:
                    err = msg["error"] if isinstance(msg["error"], dict) else {}
                    fut.set_exception(
                        AcpServerError(
                            int(err.get("code", -32000)),
                            str(err.get("message") or "Client error"),
                        )
                    )
                else:
                    fut.set_result(msg.get("result"))
            return

        method = str(msg.get("method") or "")
        params = msg.get("params") if isinstance(msg.get("params"), dict) else {}
        req_id = msg.get("id")
        if req_id is None:
            if method == "session/cancel":
                self._cancel_session(str(params.get("sessionId") or ""))
            return

        if method == "session/prompt":
            task = asyncio.create_task(self._run_prompt_request(req_id, params))
            self._bg_tasks.add(task)
            task.add_done_callback(self._bg_tasks.discard)
            return

        try:
            result = self._handle_control_request(method, params)
            await self._send_json({"jsonrpc": "2.0", "id": req_id, "result": result})
        except AcpServerError as exc:
            await self._send_json(
                {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "error": {"code": exc.code, "message": exc.message},
                }
            )
        except Exception as exc:  # noqa: BLE001 — reply with JSON-RPC error cleanly
            await self._send_json(
                {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "error": {"code": -32000, "message": str(exc)},
                }
            )

    def _cancel_session(self, session_id: str) -> None:
        session = self._sessions.get(session_id)
        if session is None:
            return
        session.cancel_event.set()
        if session.active_task is not None and not session.active_task.done():
            session.active_task.cancel()

    def _handle_control_request(self, method: str, params: dict[str, Any]) -> dict[str, Any]:
        if method == "initialize":
            caps = params.get("clientCapabilities")
            self._client_capabilities = dict(caps) if isinstance(caps, dict) else {}
            proto = params.get("protocolVersion")
            return {
                "protocolVersion": proto if isinstance(proto, int) else 1,
                "agentInfo": {"name": self._server_name, "version": self._server_version},
                "agentCapabilities": {
                    "loadSession": True,
                    "promptCapabilities": {
                        "image": True,
                        "audio": False,
                        "embeddedContext": True,
                    },
                },
            }
        if method == "session/new":
            cwd = Path(str(params.get("cwd") or self._default_cwd)).expanduser().resolve()
            mcp_servers = list(params.get("mcpServers") or ())
            session_id = f"echo_acp_{uuid4().hex[:12]}"
            session = AcpServerSession(
                session_id=session_id,
                cwd=cwd,
                model=self._default_model,
                mcp_servers=mcp_servers,
                client_capabilities=dict(self._client_capabilities),
            )
            self._sessions[session_id] = session
            self._persist_session(session)
            return {"sessionId": session_id, "configOptions": self._config_options(session)}
        if method == "session/load":
            session_id = str(params.get("sessionId") or "").strip()
            session = self._sessions.get(session_id) or self._load_persisted_session(session_id)
            if session is None:
                raise AcpServerError(-32002, f"Session not found: {session_id}")
            if isinstance(params.get("cwd"), str) and params["cwd"].strip():
                session.cwd = Path(params["cwd"]).expanduser().resolve()
            if isinstance(params.get("mcpServers"), list):
                session.mcp_servers = list(params["mcpServers"])
            self._sessions[session_id] = session
            self._persist_session(session)
            return {"sessionId": session_id, "configOptions": self._config_options(session)}
        if method == "session/set_config_option":
            session_id = str(params.get("sessionId") or "").strip()
            session = self._sessions.get(session_id)
            if session is None:
                raise AcpServerError(-32002, f"Session not found: {session_id}")
            cfg_id = str(params.get("configId") or "").strip()
            val = str(params.get("value") or "").strip()
            if cfg_id == "model" and val:
                session.model = val
            elif cfg_id == "reasoning_effort" and val in _EFFORTS:
                session.effort = val
            else:
                raise AcpServerError(-32602, f"Invalid config option: {cfg_id}={val}")
            self._persist_session(session)
            return {"configOptions": self._config_options(session)}
        if method == "session/close":
            session_id = str(params.get("sessionId") or "").strip()
            session = self._sessions.pop(session_id, None)
            if session is not None:
                session.cancel_event.set()
                if session.active_task is not None and not session.active_task.done():
                    session.active_task.cancel()
            return {}
        raise AcpServerError(-32601, f"Method not found: {method}")

    async def _run_prompt_request(self, req_id: Any, params: dict[str, Any]) -> None:
        session_id = str(params.get("sessionId") or "").strip()
        session = self._sessions.get(session_id)
        if session is None:
            await self._send_json(
                {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "error": {"code": -32002, "message": f"Session not found: {session_id}"},
                }
            )
            return
        if session.active_task is not None and not session.active_task.done():
            await self._send_json(
                {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "error": {"code": -32000, "message": "Session already has an active prompt"},
                }
            )
            return

        session.cancel_event.clear()
        session.active_task = asyncio.current_task()
        prompt_text, attachments = _extract_prompt_input(params.get("prompt"))
        ctx = AcpTurnContext(self, session, prompt_text, attachments)
        session.history.append({"role": "user", "content": prompt_text})
        try:
            outcome = await self._turn_runner(ctx)
            answer = "".join(ctx.answer_parts).strip()
            if answer:
                session.history.append({"role": "assistant", "content": answer})
            self._persist_session(session)
            result: dict[str, Any] = {
                "stopReason": (
                    str((outcome or {}).get("stopReason") or "end_turn")
                    if not session.cancel_event.is_set()
                    else "cancelled"
                )
            }
            usage = (outcome or {}).get("usage") if isinstance(outcome, dict) else ctx.usage
            if isinstance(usage, dict) and usage:
                result["usage"] = usage
            await self._send_json({"jsonrpc": "2.0", "id": req_id, "result": result})
        except asyncio.CancelledError:
            await self._send_json(
                {"jsonrpc": "2.0", "id": req_id, "result": {"stopReason": "cancelled"}}
            )
        except AcpServerError as exc:
            await self._send_json(
                {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "error": {"code": exc.code, "message": exc.message},
                }
            )
        except Exception as exc:  # noqa: BLE001 — isolate turn errors as JSON-RPC error
            await self._send_json(
                {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "error": {"code": -32000, "message": str(exc)},
                }
            )
        finally:
            if session.active_task is asyncio.current_task():
                session.active_task = None


__all__ = [
    "AcpServer",
    "AcpServerError",
    "AcpServerSession",
    "AcpTurnContext",
    "TurnRunner",
]
