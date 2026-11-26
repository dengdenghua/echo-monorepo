"""Workspace-confined ACP client capabilities and image block adapters."""

from __future__ import annotations

import asyncio
import base64
import contextlib
import os
import re
import stat
import subprocess
from collections.abc import Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any
from uuid import uuid4

from runtime.execution.acp_client import AcpError
from runtime.safety.auth.file_safety import check_file_write
from runtime.safety.auth.path_guard import (
    resolve_canonical_path,
    windows_ntfs_ads_violation,
)
from runtime.safety.env_scrub import scrub_credential_env

_DATA_IMAGE_URL_RE = re.compile(
    r"^data:(image/[a-zA-Z0-9.+_-]+);base64,([A-Za-z0-9+/=\s]+)$",
    re.IGNORECASE,
)
_MAX_IMAGE_BASE64_CHARS = 14_000_000
_UNSAFE_TERMINAL_ENV_KEYS = frozenset(
    {
        "LD_PRELOAD",
        "LD_LIBRARY_PATH",
        "DYLD_INSERT_LIBRARIES",
        "DYLD_LIBRARY_PATH",
        "NODE_OPTIONS",
        "PYTHONHOME",
        "PYTHONPATH",
    }
)


def acp_image_blocks_from_openai_blocks(
    image_blocks: Sequence[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Convert Echo's internal ``image_url`` blocks to standard ACP ``image`` blocks."""
    acp_blocks: list[dict[str, Any]] = []
    for block in image_blocks:
        if not isinstance(block, dict):
            continue
        image_url = block.get("image_url")
        url = image_url.get("url") if isinstance(image_url, dict) else None
        if not isinstance(url, str):
            continue
        match = _DATA_IMAGE_URL_RE.match(url.strip())
        if not match:
            continue
        mime = match.group(1).lower()
        raw_b64 = re.sub(r"\s+", "", match.group(2))
        if not raw_b64 or len(raw_b64) > _MAX_IMAGE_BASE64_CHARS:
            continue
        try:
            base64.b64decode(raw_b64, validate=True)
        except ValueError:
            continue
        acp_blocks.append({"type": "image", "data": raw_b64, "mimeType": mime})
    return acp_blocks


@dataclass
class _TerminalHandle:
    terminal_id: str
    process: asyncio.subprocess.Process
    output_limit: int
    buffer: bytearray = field(default_factory=bytearray)
    truncated: bool = False
    exit_code: int | None = None
    done_event: asyncio.Event = field(default_factory=asyncio.Event)
    drain_task: asyncio.Task[None] | None = None


def _is_reparse_or_symlink(path: Path) -> bool:
    try:
        st = path.lstat()
    except FileNotFoundError:
        return False
    except OSError:
        return True
    return stat.S_ISLNK(st.st_mode) or bool(
        getattr(st, "st_file_attributes", 0) & getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0x400)
    )


async def _terminate_subprocess(process: asyncio.subprocess.Process) -> int:
    if process.returncode is not None:
        return int(process.returncode)
    with contextlib.suppress(ProcessLookupError):
        process.terminate()
    try:
        return int(await asyncio.wait_for(process.wait(), timeout=2.0))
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
        return int(process.returncode if process.returncode is not None else -1)


class AcpWorkspaceCapabilities:
    """Opt-in, workspace-confined ACP ``fs/*`` and ``terminal/*`` server callbacks."""

    def __init__(
        self,
        root: str | Path,
        *,
        allow_fs: bool = False,
        allow_terminal: bool = False,
        writable_roots: Sequence[str | Path] | None = None,
        approval_provider: Any | None = None,
        thread_id: str = "",
        auto_approve: bool = False,
        max_file_bytes: int = 2_000_000,
        max_terminal_output_bytes: int = 256_000,
        max_terminals: int = 8,
    ) -> None:
        self.root = resolve_canonical_path(root)
        self.allow_fs = bool(allow_fs)
        self.allow_terminal = bool(allow_terminal)
        self._writable_roots: tuple[Path, ...] | None = (
            tuple(resolve_canonical_path(item) for item in writable_roots)
            if writable_roots is not None
            else None
        )
        self._approval_provider = approval_provider
        self._thread_id = str(thread_id or "")
        self._auto_approve = bool(auto_approve)
        self.max_file_bytes = max(1024, int(max_file_bytes))
        self.max_terminal_output_bytes = max(4096, int(max_terminal_output_bytes))
        self.max_terminals = max(1, int(max_terminals))
        self._terminals: dict[str, _TerminalHandle] = {}

    def client_capabilities(self) -> dict[str, Any]:
        caps: dict[str, Any] = {}
        if self.allow_fs:
            caps["fs"] = {"readTextFile": True, "writeTextFile": True}
        if self.allow_terminal:
            caps["terminal"] = True
        return caps

    def fingerprint(self) -> str:
        ro = int(self._writable_roots is not None and len(self._writable_roots) == 0)
        return f"fs={int(self.allow_fs)}:term={int(self.allow_terminal)}:ro={ro}"

    def _check_writable(self, target: Path) -> None:
        if self._writable_roots is None:
            return
        if not self._writable_roots:
            raise AcpError("Write denied: workspace is read-only for this turn")
        if any(target == root or root in target.parents for root in self._writable_roots):
            return
        raise AcpError("Write denied: path outside writable workspace roots")

    async def _require_approval(self, *, tool_name: str, args_preview: str, detail: str) -> None:
        if self._auto_approve or self._approval_provider is None:
            return
        from runtime.safety.approval.approval_gate import ApprovalRequest

        req = ApprovalRequest(
            thread_id=self._thread_id,
            tool_name=tool_name,
            tool_call_id=f"acp_cap_{uuid4().hex[:10]}",
            args_preview=args_preview[:400],
            detail=detail[:400],
        )
        decision = await asyncio.to_thread(self._approval_provider.request, req)
        if not getattr(decision, "approved", False):
            reason = getattr(decision, "reason", None) or "declined"
            raise AcpError(f"Approval denied: {reason}")

    def _resolve_confined(self, raw_path: Any, *, must_exist: bool) -> Path:
        if not isinstance(raw_path, str) or not raw_path.strip():
            raise AcpError("Path must be a non-empty string")
        if "\0" in raw_path:
            raise AcpError("Path contains NUL byte")
        if windows_ntfs_ads_violation(raw_path):
            raise AcpError("NTFS alternate data streams are denied")
        candidate = Path(raw_path)
        joined = candidate if candidate.is_absolute() else (self.root / candidate)
        # Inspect un-resolved components relative to root if anchored inside root,
        # then resolve canonically and verify containment.
        with contextlib.suppress(ValueError):
            rel_lexical = joined.relative_to(self.root)
            cur = self.root
            for part in rel_lexical.parts:
                if part in {"", "."}:
                    continue
                if part == "..":
                    raise AcpError("Path escapes workspace root")
                cur = cur / part
                if _is_reparse_or_symlink(cur):
                    raise AcpError("Symlinks inside workspace are denied")
        resolved = resolve_canonical_path(joined)
        if resolved != self.root and self.root not in resolved.parents:
            raise AcpError("Path escapes workspace root")
        if must_exist and not resolved.exists():
            raise AcpError(f"Path not found: {raw_path}")
        return resolved

    async def handle_request(self, method: str, params: dict[str, Any]) -> tuple[bool, Any]:
        if method == "fs/read_text_file" and self.allow_fs:
            return True, await asyncio.to_thread(self._read_text_file, params)
        if method == "fs/write_text_file" and self.allow_fs:
            target = await asyncio.to_thread(
                self._resolve_confined, params.get("path"), must_exist=False
            )
            self._check_writable(target)
            await self._require_approval(
                tool_name="write_text_file",
                args_preview=str(params.get("path") or ""),
                detail="ACP workspace file write",
            )
            return True, await asyncio.to_thread(self._write_text_file, params)
        if not self.allow_terminal:
            return False, None
        if method == "terminal/create":
            raw_cmd = str(params.get("command") or "").strip()
            raw_args = params.get("args") or []
            args_text = " ".join(str(x) for x in raw_args) if isinstance(raw_args, list) else ""
            await self._require_approval(
                tool_name="exec_shell",
                args_preview=f"{raw_cmd} {args_text}".strip(),
                detail="ACP workspace terminal execution",
            )
            return True, await self._terminal_create(params)
        if method == "terminal/output":
            return True, self._terminal_output(params)
        if method == "terminal/wait_for_exit":
            return True, await self._terminal_wait_for_exit(params)
        if method == "terminal/kill":
            return True, await self._terminal_kill(params)
        if method == "terminal/release":
            return True, await self._terminal_release(params)
        return False, None

    def _read_text_file(self, params: dict[str, Any]) -> dict[str, Any]:
        target = self._resolve_confined(params.get("path"), must_exist=True)
        if not target.is_file():
            raise AcpError("Target path is not a regular file")
        size = target.stat().st_size
        if size > self.max_file_bytes:
            raise AcpError(f"File exceeds {self.max_file_bytes} byte limit")
        content = target.read_text(encoding="utf-8", errors="replace")
        line = params.get("line")
        limit = params.get("limit")
        if line is not None or limit is not None:
            start = 0
            if isinstance(line, int) and line >= 1:
                start = line - 1
            elif line is not None and not isinstance(line, int):
                raise AcpError("Invalid line offset")
            lines = content.splitlines(keepends=True)
            if isinstance(limit, int) and limit >= 0:
                lines = lines[start : start + limit]
            else:
                lines = lines[start:]
            content = "".join(lines)
        return {"content": content}

    def _write_text_file(self, params: dict[str, Any]) -> dict[str, Any]:
        target = self._resolve_confined(params.get("path"), must_exist=False)
        verdict = check_file_write(target)
        if not verdict.allow:
            raise AcpError(f"Write denied: {verdict.reason}")
        content = params.get("content")
        if not isinstance(content, str):
            raise AcpError("content must be a string")
        encoded = content.encode("utf-8")
        if len(encoded) > self.max_file_bytes:
            raise AcpError(f"Write exceeds {self.max_file_bytes} byte limit")
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(encoded)
        return {}

    async def _terminal_create(self, params: dict[str, Any]) -> dict[str, Any]:
        if len(self._terminals) >= self.max_terminals:
            raise AcpError("Maximum active ACP terminals exceeded")
        command = params.get("command")
        if not isinstance(command, str) or not command.strip():
            raise AcpError("terminal command must be a non-empty string")
        if "\0" in command or "\n" in command or "\r" in command:
            raise AcpError("Invalid characters in terminal command")
        raw_args = params.get("args") or []
        if not isinstance(raw_args, list) or not all(
            isinstance(item, str) and "\0" not in item for item in raw_args
        ):
            raise AcpError("terminal args must be a list of strings")
        cwd_param = params.get("cwd")
        cwd = (
            self._resolve_confined(cwd_param, must_exist=True)
            if isinstance(cwd_param, str) and cwd_param.strip()
            else self.root
        )
        if not cwd.is_dir():
            raise AcpError("terminal cwd is not a directory")
        env = scrub_credential_env()
        raw_env = params.get("env")
        if isinstance(raw_env, list):
            for entry in raw_env:
                if isinstance(entry, dict) and isinstance(entry.get("name"), str):
                    key = entry["name"]
                    val = str(entry.get("value") or "")
                    if key.upper() not in _UNSAFE_TERMINAL_ENV_KEYS and "\0" not in key:
                        env[key] = val
        elif isinstance(raw_env, dict):
            for key, val in raw_env.items():
                if isinstance(key, str) and key.upper() not in _UNSAFE_TERMINAL_ENV_KEYS:
                    env[key] = str(val)

        requested_limit = params.get("outputByteLimit")
        output_limit = self.max_terminal_output_bytes
        if isinstance(requested_limit, int) and requested_limit > 0:
            output_limit = min(requested_limit, self.max_terminal_output_bytes)

        kwargs: dict[str, Any] = {}
        if os.name == "nt":
            kwargs["creationflags"] = subprocess.CREATE_NO_WINDOW
        proc = await asyncio.create_subprocess_exec(
            command,
            *raw_args,
            cwd=str(cwd),
            env=env,
            stdin=asyncio.subprocess.DEVNULL,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.STDOUT,
            **kwargs,
        )
        term_id = f"term_{uuid4().hex[:12]}"
        handle = _TerminalHandle(terminal_id=term_id, process=proc, output_limit=output_limit)
        handle.drain_task = asyncio.create_task(self._drain_terminal(handle))
        self._terminals[term_id] = handle
        return {"terminalId": term_id}

    async def _drain_terminal(self, handle: _TerminalHandle) -> None:
        assert handle.process.stdout is not None
        try:
            while True:
                chunk = await handle.process.stdout.read(4096)
                if not chunk:
                    break
                handle.buffer.extend(chunk)
                if len(handle.buffer) > handle.output_limit:
                    excess = len(handle.buffer) - handle.output_limit
                    del handle.buffer[:excess]
                    handle.truncated = True
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001 — bounded terminal capture
            pass
        finally:
            if handle.process.returncode is None:
                with contextlib.suppress(ProcessLookupError):
                    await handle.process.wait()
            handle.exit_code = int(
                handle.process.returncode if handle.process.returncode is not None else -1
            )
            handle.done_event.set()

    def _require_terminal(self, params: dict[str, Any]) -> _TerminalHandle:
        term_id = str(params.get("terminalId") or "").strip()
        handle = self._terminals.get(term_id)
        if handle is None:
            raise AcpError(f"Unknown terminalId: {term_id}")
        return handle

    def _terminal_output(self, params: dict[str, Any]) -> dict[str, Any]:
        handle = self._require_terminal(params)
        exit_status = (
            {"exitCode": handle.exit_code, "signal": None} if handle.exit_code is not None else None
        )
        return {
            "output": bytes(handle.buffer).decode("utf-8", "replace"),
            "truncated": handle.truncated,
            "exitStatus": exit_status,
        }

    async def _terminal_wait_for_exit(self, params: dict[str, Any]) -> dict[str, Any]:
        handle = self._require_terminal(params)
        await handle.done_event.wait()
        return {"exitCode": int(handle.exit_code or 0), "signal": None}

    async def _terminal_kill(self, params: dict[str, Any]) -> dict[str, Any]:
        handle = self._require_terminal(params)
        handle.exit_code = await _terminate_subprocess(handle.process)
        handle.done_event.set()
        return {}

    async def _terminal_release(self, params: dict[str, Any]) -> dict[str, Any]:
        term_id = str(params.get("terminalId") or "").strip()
        handle = self._terminals.pop(term_id, None)
        if handle is None:
            return {}
        if handle.drain_task is not None and not handle.drain_task.done():
            handle.drain_task.cancel()
        await _terminate_subprocess(handle.process)
        if handle.drain_task is not None:
            with contextlib.suppress(asyncio.CancelledError):
                await handle.drain_task
        return {}

    async def aclose(self) -> None:
        for term_id in list(self._terminals):
            await self._terminal_release({"terminalId": term_id})


__all__ = [
    "AcpWorkspaceCapabilities",
    "acp_image_blocks_from_openai_blocks",
]
