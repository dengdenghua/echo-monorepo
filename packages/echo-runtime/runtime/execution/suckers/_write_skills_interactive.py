"""Persistent interactive shell / REPL / PTY session tools for write_skills.

Provides ``open_shell_session``, ``write_shell_input``, and
``close_shell_session`` so coding agents can drive stateful REPLs (Python,
Node, psql, debuggers, prompts) across multiple turns under the same sandbox
confinement policy used by ``_background_exec``.
"""

from __future__ import annotations

import codecs
import contextlib
import os
import subprocess
import threading
import time
from pathlib import Path
from typing import Any
from uuid import uuid4

try:
    import pty  # type: ignore[import-not-found]
except ImportError:  # pragma: no cover - Windows
    pty = None  # type: ignore[assignment]

from runtime.safety.env_scrub import scrub_credential_env as _scrub_unconfined_env
from runtime.safety.sandboxing.execution_mode import command_boundary

from ._write_skills_background import _BACKGROUND_JOB_LIMITS
from ._write_skills_common import _BACKGROUND_OUTPUT_CAP, _ensure_sandbox, _parse_command
from ._write_skills_exec import (
    _background_sandbox_denial,
    _inference_domains,
    _resolved_allow_network,
    _resolved_egress_allow_common,
)

_MAX_INTERACTIVE_SESSIONS = 8
_DEFAULT_WAIT_MS = 250
_MAX_WAIT_MS = 5000
_SETTLE_WINDOW_S = 0.06


class _InteractiveShellSession:
    """In-memory handle for one stateful interactive child process."""

    def __init__(
        self,
        *,
        session_id: str,
        argv: list[str],
        proc: subprocess.Popen[bytes],
        cwd: str | None,
        sandbox_backend: str,
        sandbox_hard: bool,
        master_fd: int | None = None,
    ) -> None:
        self.session_id = session_id
        self.argv = list(argv)
        self.proc = proc
        self.cwd = cwd
        self.sandbox_backend = sandbox_backend
        self.sandbox_hard = sandbox_hard
        self._master_fd = master_fd
        self._cond = threading.Condition()
        self._decoder = codecs.getincrementaldecoder("utf-8")(errors="replace")
        self._buffer = ""
        self._read_cursor = 0
        self._closed_output = False
        self._reader = threading.Thread(
            target=self._pump_output,
            name=f"echo-shell-{session_id}",
            daemon=True,
        )
        self._reader.start()

    def _append_chunk(self, text: str) -> None:
        if not text:
            return
        with self._cond:
            self._buffer += text
            overflow = len(self._buffer) - _BACKGROUND_OUTPUT_CAP
            if overflow > 0:
                self._buffer = self._buffer[overflow:]
                self._read_cursor = max(0, self._read_cursor - overflow)
            self._cond.notify_all()

    def _pump_output(self) -> None:
        try:
            if self._master_fd is not None:
                while True:
                    try:
                        raw = os.read(self._master_fd, 4096)
                    except OSError:
                        break
                    if not raw:
                        break
                    self._append_chunk(self._decoder.decode(raw))
            elif self.proc.stdout is not None:
                stream = self.proc.stdout
                while True:
                    try:
                        read_fn = getattr(stream, "read1", None) or stream.read
                        raw = read_fn(4096)
                    except (OSError, ValueError):
                        break
                    if not raw:
                        break
                    self._append_chunk(self._decoder.decode(raw))
        finally:
            tail = self._decoder.decode(b"", final=True)
            if tail:
                self._append_chunk(tail)
            with self._cond:
                self._closed_output = True
                self._cond.notify_all()

    def running(self) -> bool:
        return self.proc.poll() is None

    def read_delta(self, *, wait_ms: int = _DEFAULT_WAIT_MS) -> str:
        timeout_s = min(max(0, int(wait_ms)), _MAX_WAIT_MS) / 1000.0
        deadline = time.monotonic() + timeout_s
        saw_new = False
        with self._cond:
            while True:
                has_new = len(self._buffer) > self._read_cursor
                if has_new:
                    if not saw_new:
                        saw_new = True
                        settle_until = min(deadline, time.monotonic() + _SETTLE_WINDOW_S)
                    remaining = settle_until - time.monotonic()
                    if remaining <= 0 or not self.running():
                        break
                    self._cond.wait(timeout=remaining)
                    continue
                if self._closed_output and not self.running():
                    break
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    break
                self._cond.wait(timeout=min(remaining, 0.1))

            delta = self._buffer[self._read_cursor :]
            self._read_cursor = len(self._buffer)
            return delta

    def write(self, data: str, *, append_newline: bool = False, eof: bool = False) -> None:
        payload = data
        if append_newline and (not payload or not payload.endswith("\n")):
            payload += "\n"
        encoded = payload.encode("utf-8", errors="replace")
        if self._master_fd is not None:
            if encoded:
                os.write(self._master_fd, encoded)
            if eof:
                # CTRL-D signals EOF on a POSIX PTY.
                os.write(self._master_fd, b"\x04")
            return
        if self.proc.stdin is None:
            raise RuntimeError("session stdin is closed")
        if encoded:
            self.proc.stdin.write(encoded)
            self.proc.stdin.flush()
        if eof:
            with contextlib.suppress(OSError, ValueError):
                self.proc.stdin.close()

    def snapshot(self, *, output: str = "", status: str | None = None) -> dict[str, Any]:
        code = self.proc.poll()
        is_running = code is None
        resolved_status = status or ("running" if is_running else "exited")
        return {
            "session_id": self.session_id,
            "pid": getattr(self.proc, "pid", None),
            "running": is_running,
            "status": resolved_status,
            "exit_code": code,
            "cwd": self.cwd,
            "sandbox_backend": self.sandbox_backend,
            "sandbox_hard": self.sandbox_hard,
            "output": output,
        }

    def close(self) -> dict[str, Any]:
        if self.proc.stdin is not None:
            with contextlib.suppress(OSError, ValueError):
                self.proc.stdin.close()
        if self._master_fd is not None:
            with contextlib.suppress(OSError):
                os.close(self._master_fd)
            self._master_fd = None
        if self.proc.stdout is not None:
            with contextlib.suppress(OSError, ValueError):
                self.proc.stdout.close()
        if self.proc.poll() is None:
            pid = getattr(self.proc, "pid", None)
            if isinstance(pid, int) and pid > 0:
                from runtime.platform.process.tree import terminate_pid_tree

                with contextlib.suppress(Exception):
                    terminate_pid_tree(pid)
            with contextlib.suppress(OSError, subprocess.TimeoutExpired):
                self.proc.wait(timeout=2.0)
        return self.snapshot(status="closed")


_SESSIONS_LOCK = threading.Lock()
_INTERACTIVE_SESSIONS: dict[str, _InteractiveShellSession] = {}


def _prune_exited_sessions_locked() -> None:
    exited = [sid for sid, sess in _INTERACTIVE_SESSIONS.items() if not sess.running()]
    for sid in exited[: max(0, len(_INTERACTIVE_SESSIONS) - _MAX_INTERACTIVE_SESSIONS // 2)]:
        sess = _INTERACTIVE_SESSIONS.pop(sid, None)
        if sess is not None:
            with contextlib.suppress(Exception):
                sess.close()


def _open_shell_session(
    command: str | list[str] = "",
    *,
    cwd: str | None = None,
    env: dict[str, str] | None = None,
    wait_ms: int = _DEFAULT_WAIT_MS,
    sandbox_dir: str | None = None,
    allow_network: bool | None = None,
    egress_allow_common: bool | None = None,
    **_kw: Any,
) -> dict[str, Any]:
    """Start a persistent interactive shell/REPL session and return its initial output."""
    cwd, sandbox_dir = command_boundary(cwd, sandbox_dir)
    argv, parse_error = _parse_command(command)
    if parse_error:
        return {"error": parse_error}
    assert argv is not None

    with _SESSIONS_LOCK:
        _prune_exited_sessions_locked()
        active_ids = [sid for sid, sess in _INTERACTIVE_SESSIONS.items() if sess.running()]
        if len(active_ids) >= _MAX_INTERACTIVE_SESSIONS:
            return {
                "error": (
                    f"too_many_interactive_sessions: {len(active_ids)} running, "
                    f"max {_MAX_INTERACTIVE_SESSIONS}; close one before opening more"
                ),
                "session_ids": active_ids,
            }

    from runtime.safety.sandboxing.execution_mode import (
        command_sandbox_required as process_sandbox_required,
    )

    if sandbox_dir is None and process_sandbox_required():
        return {
            "error": (
                "sandbox_violation: shared/commercial interactive execution "
                "requires a workspace sandbox and hard process backend"
            ),
            "argv": argv,
        }

    if cwd is not None:
        resolved_cwd, err = _ensure_sandbox(cwd, sandbox_dir)
        if err:
            return {"error": err}
        if not resolved_cwd.is_dir():
            return {"error": f"cwd not a directory: {resolved_cwd}"}
        cwd_str: str | None = str(resolved_cwd)
    elif sandbox_dir is not None:
        sandbox_root = Path(sandbox_dir).expanduser().resolve()
        if not sandbox_root.is_dir():
            return {"error": f"sandbox_violation: workspace not a directory: {sandbox_root}"}
        cwd_str = str(sandbox_root)
    else:
        cwd_str = None

    sandbox_backend = "direct"
    sandbox_hard = False
    if sandbox_dir is not None:
        from runtime.platform.process.streaming import _sandbox_extra_env
        from runtime.safety.sandboxing.execution_mode import command_process_backend
        from runtime.safety.sandboxing.sandbox import SandboxPolicy, SandboxViolation

        sandbox_root = Path(sandbox_dir).expanduser().resolve()
        resolved_network = _resolved_allow_network(allow_network)
        policy = SandboxPolicy(
            workspace=sandbox_root,
            allow_network=resolved_network,
            extra_env=_sandbox_extra_env(env),
            inference_domains=(() if resolved_network else _inference_domains()),
            egress_allow_common=_resolved_egress_allow_common(egress_allow_common),
        )
        run_env = policy.env_for()
        try:
            choice = command_process_backend()
            denied = _background_sandbox_denial(
                choice, argv, str(sandbox_root), cwd_str, "allowlist"
            )
            if denied is not None:
                return denied
            argv, run_env, transformed_cwd = choice.backend.transform(
                list(argv),
                run_env,
                Path(cwd_str or str(sandbox_root)),
                policy,
            )
        except SandboxViolation as exc:
            return {"error": f"sandbox_violation: {exc}", "argv": argv}
        cwd_str = str(transformed_cwd)
        sandbox_backend = choice.name
        sandbox_hard = choice.hard
    else:
        run_env = _scrub_unconfined_env(env)

    master_fd: int | None = None
    slave_fd: int | None = None
    use_pty = os.name == "posix" and pty is not None and sandbox_backend == "direct"
    try:
        from runtime.platform.process.tree import spawn_in_job

        if use_pty and pty is not None:
            master_fd, slave_fd = pty.openpty()
            proc = spawn_in_job(
                argv,
                stdin=slave_fd,
                stdout=slave_fd,
                stderr=slave_fd,
                cwd=cwd_str,
                env=run_env,
                shell=False,
                limits=_BACKGROUND_JOB_LIMITS,
            )
            with contextlib.suppress(OSError):
                os.close(slave_fd)
            slave_fd = None
        else:
            proc = spawn_in_job(
                argv,
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                bufsize=0,
                cwd=cwd_str,
                env=run_env,
                shell=False,
                limits=_BACKGROUND_JOB_LIMITS,
            )
    except FileNotFoundError as exc:
        if slave_fd is not None:
            with contextlib.suppress(OSError):
                os.close(slave_fd)
        if master_fd is not None:
            with contextlib.suppress(OSError):
                os.close(master_fd)
        return {"error": f"command not found: {exc}", "argv": argv}
    except OSError as exc:
        if slave_fd is not None:
            with contextlib.suppress(OSError):
                os.close(slave_fd)
        if master_fd is not None:
            with contextlib.suppress(OSError):
                os.close(master_fd)
        return {"error": f"exec_failed: {exc}", "argv": argv}

    session_id = f"sh_{uuid4().hex[:16]}"
    session = _InteractiveShellSession(
        session_id=session_id,
        argv=argv,
        proc=proc,
        cwd=cwd_str,
        sandbox_backend=sandbox_backend,
        sandbox_hard=sandbox_hard,
        master_fd=master_fd,
    )
    with _SESSIONS_LOCK:
        _INTERACTIVE_SESSIONS[session_id] = session
    initial_output = session.read_delta(wait_ms=wait_ms)
    return session.snapshot(output=initial_output)


def _write_shell_input(
    session_id: str = "",
    data: str = "",
    *,
    append_newline: bool = False,
    wait_ms: int = _DEFAULT_WAIT_MS,
    eof: bool = False,
    **_kw: Any,
) -> dict[str, Any]:
    """Write input to an interactive shell session and read incremental output."""
    sid = (session_id or "").strip()
    if not sid:
        return {"error": "missing session_id"}
    with _SESSIONS_LOCK:
        session = _INTERACTIVE_SESSIONS.get(sid)
    if session is None:
        return {"error": f"unknown session_id: {sid}", "session_id": sid}
    if not session.running() and (data or append_newline or eof):
        tail = session.read_delta(wait_ms=0)
        snap = session.snapshot(output=tail)
        snap["error"] = f"session already exited with code {snap['exit_code']}"
        return snap
    try:
        session.write(data, append_newline=append_newline, eof=eof)
    except (OSError, ValueError, RuntimeError) as exc:
        return {"error": f"write_failed: {exc}", "session_id": sid}
    output = session.read_delta(wait_ms=wait_ms)
    return session.snapshot(output=output)


def _close_shell_session(
    session_id: str = "",
    **_kw: Any,
) -> dict[str, Any]:
    """Terminate an interactive shell session and release its descriptors."""
    sid = (session_id or "").strip()
    if not sid:
        return {"error": "missing session_id"}
    with _SESSIONS_LOCK:
        session = _INTERACTIVE_SESSIONS.pop(sid, None)
    if session is None:
        return {"error": f"unknown session_id: {sid}", "session_id": sid}
    return session.close()


__all__ = [
    "_INTERACTIVE_SESSIONS",
    "_InteractiveShellSession",
    "_close_shell_session",
    "_open_shell_session",
    "_write_shell_input",
]
