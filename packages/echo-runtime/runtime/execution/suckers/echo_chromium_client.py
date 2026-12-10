"""Pure Python client for Chromium 159 //chrome/browser/ego native IPC.

Speaks the newline-delimited JSON protocol exposed by ``ego_ipc_server.cc``
over a Windows Named Pipe (``\\\\.\\pipe\\ego-browser-ipc``) or POSIX Unix
Domain Socket (``$XDG_RUNTIME_DIR/ego-browser-ipc.sock``), enabling in-process
privileged CDP and native AX snapshots without ``--remote-debugging-port``.
"""

from __future__ import annotations

import contextlib
import ctypes
import json
import os
import socket
import sys
import tempfile
import time
from collections import deque
from typing import Any


class EchoChromiumError(RuntimeError):
    """Raised on IPC disconnect or structured rejection from //chrome/browser/ego."""

    def __init__(self, message: str, *, code: str = "EGO_OPERATION_FAILED") -> None:
        super().__init__(message)
        self.error_code = code


def default_ego_pipe_name() -> str:
    """Return the platform-appropriate IPC endpoint for Echo-Chromium."""
    override = str(os.environ.get("EGO_BROWSER_PIPE_NAME") or "").strip()
    if override:
        return override
    if sys.platform == "win32":
        return r"\\.\pipe\ego-browser-ipc"
    base_dir = str(os.environ.get("XDG_RUNTIME_DIR") or "").strip() or tempfile.gettempdir()
    return os.path.join(base_dir, "ego-browser-ipc.sock")


def probe_ego_pipe_available(
    pipe_name: str | None = None,
    *,
    timeout_ms: int = 250,
) -> bool:
    """Fast, non-hanging check for whether an Echo-Chromium host is listening."""
    target = pipe_name or default_ego_pipe_name()
    if not target:
        return False

    if sys.platform == "win32":
        try:
            wait_fn = ctypes.windll.kernel32.WaitNamedPipeW
            wait_fn.argtypes = [ctypes.c_wchar_p, ctypes.c_uint32]
            wait_fn.restype = ctypes.c_int
            return bool(wait_fn(target, max(1, int(timeout_ms))))
        except Exception:  # noqa: BLE001 - treat probe failure as unavailable
            return False

    if not os.path.exists(target):
        return False
    sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    try:
        sock.settimeout(max(0.05, timeout_ms / 1000.0))
        sock.connect(target)
        return True
    except OSError:
        return False
    finally:
        with contextlib.suppress(OSError):
            sock.close()


class _WindowsPipeTransport:
    """Newline-delimited JSON transport over a Windows Named Pipe."""

    def __init__(self, pipe_name: str, *, timeout_ms: int = 1000) -> None:
        if not probe_ego_pipe_available(pipe_name, timeout_ms=timeout_ms):
            raise EchoChromiumError(
                f"Cannot connect to native Ego IPC pipe {pipe_name}",
                code="EGO_BROWSER_UNAVAILABLE",
            )
        try:
            self._fh = open(pipe_name, "r+b", buffering=0)  # noqa: SIM115
        except OSError as exc:
            raise EchoChromiumError(
                f"Failed to open native Ego IPC pipe {pipe_name}: {exc}",
                code="EGO_BROWSER_UNAVAILABLE",
            ) from exc

    def send_line(self, line: str) -> None:
        data = (line.rstrip("\r\n") + "\n").encode("utf-8")
        self._fh.write(data)
        self._fh.flush()

    def recv_line(self) -> str:
        raw = self._fh.readline()
        if not raw:
            raise EchoChromiumError(
                "Ego native pipe closed",
                code="EGO_TASK_HOST_DISCONNECTED",
            )
        return raw.decode("utf-8", errors="replace").rstrip("\r\n")

    def close(self) -> None:
        with contextlib.suppress(OSError):
            self._fh.close()


class _UnixSocketTransport:
    """Newline-delimited JSON transport over a POSIX Unix Domain Socket."""

    def __init__(self, socket_path: str, *, timeout_seconds: float = 10.0) -> None:
        self._sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        try:
            self._sock.settimeout(timeout_seconds)
            self._sock.connect(socket_path)
            self._reader = self._sock.makefile("r", encoding="utf-8", newline="\n")
        except OSError as exc:
            self.close()
            raise EchoChromiumError(
                f"Cannot connect to native Ego socket {socket_path}: {exc}",
                code="EGO_BROWSER_UNAVAILABLE",
            ) from exc

    def send_line(self, line: str) -> None:
        data = (line.rstrip("\r\n") + "\n").encode("utf-8")
        self._sock.sendall(data)

    def recv_line(self) -> str:
        raw = self._reader.readline()
        if not raw:
            raise EchoChromiumError(
                "Ego native socket closed",
                code="EGO_TASK_HOST_DISCONNECTED",
            )
        return raw.rstrip("\r\n")

    def close(self) -> None:
        for obj_name in ("_reader", "_sock"):
            obj = getattr(self, obj_name, None)
            if obj is not None:
                with contextlib.suppress(OSError):
                    obj.close()


def _open_default_transport(pipe_name: str, *, timeout_seconds: float) -> Any:
    if sys.platform == "win32":
        return _WindowsPipeTransport(pipe_name, timeout_ms=max(200, int(timeout_seconds * 1000)))
    return _UnixSocketTransport(pipe_name, timeout_seconds=timeout_seconds)


def _unwrap_list(raw: Any, key: str) -> list[Any]:
    """Unwrap either a bare list (stubs) or ``{key: [...]}`` (real //chrome/browser/ego)."""
    if isinstance(raw, list):
        return raw
    if isinstance(raw, dict) and isinstance(raw.get(key), list):
        return raw[key]
    return []


class EchoChromiumClient:
    """Synchronous client for ``//chrome/browser/ego`` IPC + privileged CDP."""

    def __init__(
        self,
        pipe_name: str | None = None,
        *,
        transport: Any = None,
        timeout_seconds: float = 10.0,
        task_space_name: str = "echo-agent",
    ) -> None:
        self.pipe_name = pipe_name or default_ego_pipe_name()
        self._transport = transport
        self._timeout_seconds = float(timeout_seconds)
        self._task_space_name = task_space_name
        self._task_space_id: int | None = None
        self._cdp_session_id: str | None = None
        self._next_req_id = 1
        self._next_cdp_id = 1
        self._event_queue: deque[dict[str, Any]] = deque()

    def _ensure_transport(self) -> Any:
        if self._transport is None:
            self._transport = _open_default_transport(
                self.pipe_name,
                timeout_seconds=self._timeout_seconds,
            )
        return self._transport

    def close(self) -> None:
        if self._transport is not None:
            close_fn = getattr(self._transport, "close", None)
            if callable(close_fn):
                close_fn()
            self._transport = None

    def _send_packet(self, packet: dict[str, Any]) -> None:
        transport = self._ensure_transport()
        transport.send_line(json.dumps(packet, ensure_ascii=False))

    def _recv_packet(self) -> dict[str, Any]:
        transport = self._ensure_transport()
        while True:
            line = transport.recv_line()
            stripped = str(line or "").strip()
            if not stripped:
                continue
            return json.loads(stripped)

    def call(
        self,
        method: str,
        params: dict[str, Any] | None = None,
        *,
        include_task_space: bool = True,
    ) -> Any:
        req_id = self._next_req_id
        self._next_req_id += 1
        packet: dict[str, Any] = {
            "reqId": req_id,
            "method": method,
            "params": params or {},
        }
        if include_task_space and self._task_space_id is not None:
            packet["taskSpaceId"] = self._task_space_id

        self._send_packet(packet)
        while True:
            msg = self._recv_packet()
            if "event" in msg:
                self._event_queue.append(msg)
                continue
            if msg.get("reqId") != req_id:
                continue
            if "reject" in msg and isinstance(msg["reject"], dict):
                rej = msg["reject"]
                raise EchoChromiumError(
                    str(rej.get("message") or "Native Ego error"),
                    code=str(rej.get("error_code") or "EGO_OPERATION_FAILED"),
                )
            if "error" in msg and msg["error"]:
                raise EchoChromiumError(str(msg["error"]))
            result = msg.get("result")
            if (
                isinstance(result, dict)
                and isinstance(result.get("error"), str)
                and isinstance(result.get("error_code"), str)
            ):
                raise EchoChromiumError(
                    str(result["error"]),
                    code=str(result["error_code"]),
                )
            return result

    def ensure_task_space(self, name: str | None = None) -> int:
        if self._task_space_id is not None:
            return self._task_space_id
        target_name = name or self._task_space_name
        existing = self.call("listTaskSpaces", {}, include_task_space=False)
        spaces = _unwrap_list(existing, "taskSpaces")
        for entry in spaces:
            if not isinstance(entry, dict):
                continue
            if entry.get("name") != target_name:
                continue
            if "ownership" in entry and entry.get("ownership") != "agent":
                continue
            raw_id = entry.get("taskSpaceId", entry.get("id"))
            if isinstance(raw_id, int):
                self._task_space_id = raw_id
                return raw_id
        created = self.call(
            "createTaskSpace",
            {"name": target_name},
            include_task_space=False,
        )
        raw_id = (
            created.get("taskSpaceId", created.get("id")) if isinstance(created, dict) else created
        )
        if not isinstance(raw_id, int):
            raise EchoChromiumError("createTaskSpace did not return a numeric taskSpaceId")
        self._task_space_id = raw_id
        return raw_id

    def send_cdp(
        self,
        cdp_method: str,
        cdp_params: dict[str, Any] | None = None,
        *,
        session_id: str | None = None,
    ) -> dict[str, Any]:
        cdp_id = self._next_cdp_id
        self._next_cdp_id += 1
        cdp_message: dict[str, Any] = {
            "id": cdp_id,
            "method": cdp_method,
            "params": cdp_params or {},
        }
        if session_id:
            cdp_message["sessionId"] = session_id

        packet: dict[str, Any] = {
            "reqId": 0,
            "method": "sendCDPMessage",
            "params": {"message": json.dumps(cdp_message, ensure_ascii=False)},
        }
        if self._task_space_id is not None:
            packet["taskSpaceId"] = self._task_space_id
        self._send_packet(packet)

        deferred_non_matching: list[dict[str, Any]] = []
        try:
            while True:
                msg = self._event_queue.popleft() if self._event_queue else self._recv_packet()
                event_name = msg.get("event")
                if event_name == "cdpError":
                    raise EchoChromiumError(
                        str(msg.get("message") or "CDP error"),
                        code=str(msg.get("error_code") or "EGO_CDP_ERROR"),
                    )
                if event_name == "cdpMessage":
                    raw_payload = msg.get("payload")
                    payload = (
                        json.loads(raw_payload) if isinstance(raw_payload, str) else raw_payload
                    )
                    if isinstance(payload, dict) and payload.get("id") == cdp_id:
                        if "error" in payload and isinstance(payload["error"], dict):
                            raise EchoChromiumError(
                                str(payload["error"].get("message") or "CDP command failed"),
                                code="EGO_CDP_COMMAND_FAILED",
                            )
                        result = payload.get("result")
                        return result if isinstance(result, dict) else {"value": result}
                    deferred_non_matching.append(msg)
                else:
                    deferred_non_matching.append(msg)
        finally:
            if deferred_non_matching:
                self._event_queue.extendleft(reversed(deferred_non_matching))

    def _ensure_cdp_session(self) -> str | None:
        if self._cdp_session_id:
            return self._cdp_session_id
        self.ensure_task_space()
        tabs = _unwrap_list(
            self.call("listTabs", {}, include_task_space=True),
            "tabs",
        )
        target_id: str | None = None
        if not tabs:
            created_tab = self.call("createTab", {"url": "about:blank"}, include_task_space=True)
            if isinstance(created_tab, dict) and isinstance(created_tab.get("targetId"), str):
                target_id = created_tab["targetId"]
        else:
            chosen = next(
                (t for t in tabs if isinstance(t, dict) and t.get("active") is True),
                tabs[0],
            )
            if isinstance(chosen, dict) and isinstance(chosen.get("targetId"), str):
                target_id = chosen["targetId"]

        if target_id:
            attached = self.send_cdp(
                "Target.attachToTarget",
                {"targetId": target_id, "flatten": True},
            )
            sid = attached.get("sessionId") if isinstance(attached, dict) else None
            if isinstance(sid, str) and sid:
                self._cdp_session_id = sid
                return sid

        targets_res = self.send_cdp("Target.getTargets")
        target_infos = targets_res.get("targetInfos") if isinstance(targets_res, dict) else None
        if isinstance(target_infos, list):
            for info in target_infos:
                if isinstance(info, dict) and info.get("type") == "page" and info.get("targetId"):
                    attached = self.send_cdp(
                        "Target.attachToTarget",
                        {"targetId": info["targetId"], "flatten": True},
                    )
                    sid = attached.get("sessionId") if isinstance(attached, dict) else None
                    if isinstance(sid, str) and sid:
                        self._cdp_session_id = sid
                        return sid
        return None

    def _eval_js(self, expression: str, *, session_id: str | None) -> Any:
        res = self.send_cdp(
            "Runtime.evaluate",
            {"expression": expression, "returnByValue": True, "awaitPromise": True},
            session_id=session_id,
        )
        if isinstance(res, dict) and "exceptionDetails" in res:
            details = res["exceptionDetails"]
            msg = details.get("text") if isinstance(details, dict) else str(details)
            raise EchoChromiumError(msg or "JS evaluation error", code="EGO_JS_ERROR")
        result_obj = res.get("result") if isinstance(res, dict) else None
        if isinstance(result_obj, dict) and "value" in result_obj:
            return result_obj["value"]
        return res

    def execute_action(
        self,
        action: str,
        payload: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        """Execute a unified BrowserBackend verb against //chrome/browser/ego."""
        args = dict(payload or {})
        try:
            self.ensure_task_space()

            if action == "state":
                snap = self.call(
                    "snapshot",
                    {
                        "interactiveOnly": True,
                        "includeActionMarks": True,
                        "maxResultLength": int(args.get("max_result_length") or 8000),
                    },
                    include_task_space=True,
                )
                tabs_list = _unwrap_list(
                    self.call("listTabs", {}, include_task_space=True),
                    "tabs",
                )
                url = ""
                if isinstance(snap, dict):
                    if isinstance(snap.get("url"), str):
                        url = snap["url"]
                    elif isinstance(snap.get("page"), dict) and isinstance(
                        snap["page"].get("url"), str
                    ):
                        url = snap["page"]["url"]
                if not url and tabs_list:
                    active_tab = next(
                        (t for t in tabs_list if isinstance(t, dict) and t.get("active") is True),
                        tabs_list[0],
                    )
                    if isinstance(active_tab, dict):
                        url = str(active_tab.get("url") or "")
                return {
                    "ok": True,
                    "track": "echo_chromium",
                    "url": url,
                    "snapshot": snap,
                    "tabs": tabs_list,
                }

            session_id = self._ensure_cdp_session()

            if action == "navigate":
                url = str(args.get("url") or "")
                if not url:
                    return {"ok": False, "track": "echo_chromium", "error": "missing url"}
                nav = self.send_cdp("Page.navigate", {"url": url}, session_id=session_id)
                err_text = nav.get("errorText") if isinstance(nav, dict) else None
                if err_text:
                    return {"ok": False, "track": "echo_chromium", "error": str(err_text)}
                return {
                    "ok": True,
                    "track": "echo_chromium",
                    "url": url,
                    "frameId": nav.get("frameId") if isinstance(nav, dict) else None,
                }

            if action == "click":
                selector = str(args.get("selector") or "")
                if not selector:
                    return {"ok": False, "track": "echo_chromium", "error": "missing selector"}
                js = (
                    f"(() => {{ const el = document.querySelector({json.dumps(selector)}); "
                    "if (!el) return { ok: false, error: 'element not found' }; "
                    "el.scrollIntoView({ block: 'center', inline: 'center' }); "
                    "el.click(); return { ok: true }; })()"
                )
                out = self._eval_js(js, session_id=session_id)
                if isinstance(out, dict):
                    out.setdefault("track", "echo_chromium")
                    return out
                return {"ok": True, "track": "echo_chromium", "result": out}

            if action == "type":
                selector = str(args.get("selector") or "")
                text = str(args.get("text") or "")
                clear = bool(args.get("clear", False))
                js = (
                    f"(() => {{ const el = document.querySelector({json.dumps(selector)}); "
                    "if (!el) return { ok: false, error: 'element not found' }; "
                    "el.focus(); "
                    f"if ({'true' if clear else 'false'}) {{ el.value = ''; }} "
                    f"el.value = ({'true' if clear else 'false'} ? '' : (el.value || '')) + {json.dumps(text)}; "
                    "el.dispatchEvent(new Event('input', { bubbles: true })); "
                    "el.dispatchEvent(new Event('change', { bubbles: true })); "
                    "return { ok: true }; })()"
                )
                out = self._eval_js(js, session_id=session_id)
                if isinstance(out, dict):
                    out.setdefault("track", "echo_chromium")
                    return out
                return {"ok": True, "track": "echo_chromium", "result": out}

            if action == "scroll":
                selector = args.get("selector")
                delta_y = int(args.get("deltaY", args.get("delta_y", 0)) or 0)
                if selector:
                    js = (
                        f"(() => {{ const el = document.querySelector({json.dumps(str(selector))}); "
                        "if (!el) return { ok: false, error: 'element not found' }; "
                        f"el.scrollBy(0, {delta_y}); return {{ ok: true }}; }})()"
                    )
                else:
                    js = f"(() => {{ window.scrollBy(0, {delta_y}); return {{ ok: true }}; }})()"
                out = self._eval_js(js, session_id=session_id)
                if isinstance(out, dict):
                    out.setdefault("track", "echo_chromium")
                    return out
                return {"ok": True, "track": "echo_chromium"}

            if action == "wait":
                selector = str(args.get("selector") or "")
                timeout_ms = int(args.get("timeout", args.get("timeout_ms", 10_000)) or 10_000)
                deadline = time.monotonic() + max(0.05, timeout_ms / 1000.0)
                while True:
                    found = self._eval_js(
                        f"Boolean(document.querySelector({json.dumps(selector)}))",
                        session_id=session_id,
                    )
                    if found:
                        return {"ok": True, "track": "echo_chromium", "selector": selector}
                    if time.monotonic() >= deadline:
                        return {
                            "ok": False,
                            "track": "echo_chromium",
                            "error": f"timeout waiting for {selector}",
                        }
                    time.sleep(0.1)

            if action == "extract":
                out = self._eval_js(
                    "({ url: location.href, title: document.title || '', "
                    "text: document.body ? (document.body.innerText || '') : '' })",
                    session_id=session_id,
                )
                if isinstance(out, dict):
                    text_val = str(out.get("text") or "")
                    return {
                        "ok": True,
                        "track": "echo_chromium",
                        "url": str(out.get("url") or ""),
                        "title": str(out.get("title") or ""),
                        "text": text_val,
                        "content": text_val,
                    }
                return {"ok": True, "track": "echo_chromium", "content": str(out or "")}

            if action == "screenshot":
                shot = self.send_cdp(
                    "Page.captureScreenshot",
                    {"format": "png"},
                    session_id=session_id,
                )
                data_b64 = shot.get("data") if isinstance(shot, dict) else ""
                if not data_b64:
                    return {"ok": False, "track": "echo_chromium", "error": "empty screenshot"}
                return {
                    "ok": True,
                    "track": "echo_chromium",
                    "data": data_b64,
                    "mimeType": "image/png",
                }

            return {
                "ok": False,
                "track": "echo_chromium",
                "error": f"unsupported action: {action}",
            }
        except (EchoChromiumError, OSError, ValueError, json.JSONDecodeError) as exc:
            return {"ok": False, "track": "echo_chromium", "error": str(exc)}


__all__ = [
    "EchoChromiumClient",
    "EchoChromiumError",
    "default_ego_pipe_name",
    "probe_ego_pipe_available",
]
