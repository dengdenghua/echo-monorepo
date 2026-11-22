"""DeepSeek Harness (``dsh``) engine transport & safe profile adapter.

Echo retains host authentication, tenant scope, session persistence,
approvals, and security boundaries while delegating the reasoning/tool turn
loop to a local or server-configured DeepSeek Harness runtime when selected.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import os
import shutil
from collections.abc import AsyncIterator, Callable
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Request

from runtime.execution.engine_packages.node_runtime import node_executable
from runtime.execution.engine_packages.store import installed_executable

DSH_SAFE_PROFILES = frozenset({"strict", "balanced", "minimal"})
DSH_DEFAULT_MODELS = ("deepseek-chat", "deepseek-reasoner")


class DshError(RuntimeError):
    """Raised when the DeepSeek Harness backend cannot start or validate a turn."""


def executable() -> str | None:
    """Resolve the managed or system ``dsh`` binary without running a shell."""
    with contextlib.suppress(Exception):
        if managed := installed_executable("dsh"):
            return managed
    if configured := os.environ.get("ECHO_DSH_BIN"):
        path = Path(configured).expanduser()
        return str(path.resolve()) if path.is_file() else None
    found = shutil.which("dsh.cmd" if os.name == "nt" else "dsh")
    if not found and os.name == "nt":
        candidate = Path(os.environ.get("APPDATA", "")) / "npm" / "dsh.cmd"
        found = str(candidate) if candidate.is_file() else None
    return found


def command(binary: str) -> list[str]:
    """Convert a binary path into a safe argv prefix (never via shell string)."""
    path = Path(binary)
    if path.suffix.lower() in {".cmd", ".bat"}:
        entry = path.parent / "node_modules" / "@deepseek-ai" / "dsh" / "bin" / "dsh"
        node = node_executable()
        if not node or not entry.is_file():
            raise DshError("DeepSeek Harness (dsh) npm 安装不完整，请重新安装。")
        return [node, str(entry)]
    if path.suffix.lower() in {".js", ".mjs", ".cjs"} or path.name == "dsh":
        if not (node := node_executable()):
            raise DshError("DeepSeek Harness (dsh) 需要 Node.js。")
        return [node, str(path)]
    return [binary]


def resolve_model(selection: str | None) -> str:
    """Normalize a requested ``dsh/...`` or ``deepseek-*`` model identifier."""
    if selection in {None, "", "auto"}:
        return "auto"
    raw = str(selection).strip()
    if raw.startswith("dsh/"):
        model = raw.removeprefix("dsh/")
    elif raw.startswith("deepseek-"):
        model = raw
    else:
        raise DshError("请选择 DSH (DeepSeek Harness) 模型，或使用默认 auto。")
    if not model or model.startswith("-") or len(model) > 160 or any(c.isspace() for c in model):
        raise DshError("DSH 模型名称无效。")
    return model


def resolve_profile(profile: str | None = None) -> str:
    """Enforce fail-closed safe DSH profiles unless Creator Mode is explicitly opted in."""
    selected = (profile or os.environ.get("ECHO_DSH_PROFILE") or "strict").strip().lower()
    if selected in DSH_SAFE_PROFILES:
        return selected
    if selected == "creator":
        if os.environ.get("ECHO_DSH_ALLOW_CREATOR", "").strip() == "1":
            return "creator"
        raise DshError(
            "安全策略已禁用 DSH Creator Mode（对话自装插件）；如需开启请显式设置 ECHO_DSH_ALLOW_CREATOR=1。"
        )
    raise DshError(f"不支持的 DSH 运行模式: {selected!r}")


def child_environment(*, profile: str = "strict") -> dict[str, str]:
    """Build sanitized child process environment variables for ``dsh``."""
    safe_profile = resolve_profile(profile)
    env = dict(os.environ)
    for name in ("NODE_OPTIONS", "NODE_PATH", "DSH_PLUGIN_DIRS"):
        env.pop(name, None)
    env["DSH_PROFILE"] = safe_profile
    env["DSH_CREATOR_MODE"] = "1" if safe_profile == "creator" else "0"
    env["DSH_DISABLE_AUTOUPDATER"] = "1"
    env["DSH_DISABLE_TELEMETRY"] = "1"
    if node := node_executable():
        env["PATH"] = str(Path(node).parent) + os.pathsep + env.get("PATH", "")
    return env


def inspect_readiness(scope: Any = None) -> dict[str, Any]:
    """Report whether the DSH engine can serve turns under current host settings."""
    try:
        profile = resolve_profile(None)
    except DshError as exc:
        return {
            "available": False,
            "reason_code": "invalid_profile",
            "reason": str(exc),
            "authentication": None,
            "billing": None,
            "profile": "strict",
            "safe_profiles": sorted(DSH_SAFE_PROFILES),
            "models": list(DSH_DEFAULT_MODELS),
        }

    remote_url = os.environ.get("ECHO_DSH_URL", "").strip()
    if remote_url:
        return {
            "available": True,
            "transport": "http",
            "endpoint": remote_url,
            "reason_code": None,
            "reason": None,
            "authentication": "host_router",
            "billing": "host_router",
            "profile": profile,
            "safe_profiles": sorted(DSH_SAFE_PROFILES),
            "models": list(DSH_DEFAULT_MODELS),
        }

    if os.environ.get("ECHO_DEPLOYMENT_MODE", "local").strip().lower() != "local":
        return {
            "available": False,
            "reason_code": "local_only",
            "reason": "本地 DSH CLI 目前仅支持本机模式（或配置 ECHO_DSH_URL）。",
            "authentication": None,
            "billing": None,
            "profile": profile,
            "safe_profiles": sorted(DSH_SAFE_PROFILES),
            "models": list(DSH_DEFAULT_MODELS),
        }

    binary = executable()
    if not binary:
        return {
            "available": False,
            "reason_code": "not_installed",
            "reason": "请先安装 DeepSeek Harness (npm i -g @deepseek-ai/dsh) 或设置 ECHO_DSH_BIN。",
            "authentication": None,
            "billing": None,
            "profile": profile,
            "safe_profiles": sorted(DSH_SAFE_PROFILES),
            "models": list(DSH_DEFAULT_MODELS),
        }

    try:
        command(binary)
    except DshError as exc:
        return {
            "available": False,
            "reason_code": "invalid_install",
            "reason": str(exc),
            "authentication": None,
            "billing": None,
            "profile": profile,
            "safe_profiles": sorted(DSH_SAFE_PROFILES),
            "models": list(DSH_DEFAULT_MODELS),
        }

    return {
        "available": True,
        "transport": "cli",
        "executable": binary,
        "reason_code": None,
        "reason": None,
        "authentication": "host_router",
        "billing": "deepseek_api",
        "profile": profile,
        "safe_profiles": sorted(DSH_SAFE_PROFILES),
        "models": list(DSH_DEFAULT_MODELS),
    }


def build_turn_args(
    *,
    prompt: str,
    model: str = "auto",
    profile: str | None = None,
    mcp_config_path: str | None = None,
    session_id: str | None = None,
) -> list[str]:
    safe_profile = resolve_profile(profile)
    normalized_model = resolve_model(model)
    args = ["run", "--json", "--profile", safe_profile]
    if normalized_model != "auto":
        args.extend(["--model", normalized_model])
    if mcp_config_path:
        args.extend(["--mcp-config", mcp_config_path])
    if session_id:
        args.extend(["--session", session_id])
    args.extend(["--prompt", prompt])
    return args


def parse_dsh_event_line(line: str) -> dict[str, Any] | None:
    """Translate a DSH JSONL event line into Echo's normalized ``react_*`` event shape."""
    text = (line or "").strip()
    if not text:
        return None
    try:
        raw = json.loads(text)
    except json.JSONDecodeError:
        return {"type": "react_delta", "delta": text, "source": "dsh.stdout"}
    if not isinstance(raw, dict):
        return None

    ev_type = str(raw.get("type") or "").strip().lower()
    if ev_type in {"text_delta", "delta", "assistant_delta"}:
        return {
            "type": "react_delta",
            "delta": str(raw.get("delta") or raw.get("text") or ""),
            "source": str(raw.get("plugin_source") or "dsh.harness"),
        }
    if ev_type in {"reasoning_delta", "thinking", "reasoning"}:
        return {
            "type": "react_reasoning",
            "delta": str(raw.get("delta") or raw.get("text") or ""),
            "source": str(raw.get("plugin_source") or "dsh.harness"),
        }
    if ev_type == "tool_call":
        return {
            "type": "react_tool_call",
            "call_id": str(raw.get("call_id") or ""),
            "tool": str(raw.get("tool") or raw.get("name") or ""),
            "arguments": dict(raw.get("arguments") or {}),
            "plugin_source": str(raw.get("plugin_source") or "dsh.tool"),
        }
    if ev_type == "tool_result":
        return {
            "type": "react_tool_result",
            "call_id": str(raw.get("call_id") or ""),
            "tool": str(raw.get("tool") or raw.get("name") or ""),
            "output": raw.get("output"),
            "error": raw.get("error"),
            "plugin_source": str(raw.get("plugin_source") or "dsh.tool"),
        }
    if ev_type == "verification":
        return {
            "type": "react_verification",
            "call_id": str(raw.get("call_id") or ""),
            "status": str(raw.get("status") or "unverified"),
            "verifier": str(raw.get("verifier") or "dsh"),
            "expected": str(raw.get("expected") or ""),
            "observed": str(raw.get("observed") or ""),
        }
    if ev_type in {"completed", "done", "turn_end"}:
        return {
            "type": "react_completed",
            "text": str(raw.get("text") or raw.get("answer") or ""),
            "completion_receipt": raw.get("completion_receipt") or {
                "engine": "dsh",
                "model": raw.get("model") or "auto",
            },
        }
    if ev_type == "error":
        return {
            "type": "react_error",
            "message": str(raw.get("message") or raw.get("error") or "DSH execution error"),
        }
    return None


async def _stop_process(process: asyncio.subprocess.Process) -> None:
    if process.returncode is not None:
        return
    with contextlib.suppress(ProcessLookupError):
        process.terminate()
    try:
        await asyncio.wait_for(process.wait(), 3)
    except TimeoutError:
        with contextlib.suppress(ProcessLookupError):
            process.kill()
        await process.wait()


async def stream_dsh_turn(
    *,
    prompt: str,
    model: str = "auto",
    profile: str | None = None,
    cwd: str | None = None,
    interrupted: Callable[[], bool] | None = None,
    mcp_config_path: str | None = None,
    session_id: str | None = None,
) -> AsyncIterator[dict[str, Any]]:
    """Run one ``dsh`` subprocess turn and yield normalized Echo events."""
    binary = executable()
    if not binary:
        raise DshError("未找到 DeepSeek Harness (dsh) 可执行文件。")
    argv = command(binary) + build_turn_args(
        prompt=prompt,
        model=model,
        profile=profile,
        mcp_config_path=mcp_config_path,
        session_id=session_id,
    )
    safe_profile = resolve_profile(profile)
    proc = await asyncio.create_subprocess_exec(
        *argv,
        cwd=cwd,
        env=child_environment(profile=safe_profile),
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    assert proc.stdout is not None
    try:
        while True:
            if interrupted and interrupted():
                await _stop_process(proc)
                raise asyncio.CancelledError("DSH turn interrupted by host")
            raw_line = await proc.stdout.readline()
            if not raw_line:
                break
            parsed = parse_dsh_event_line(raw_line.decode("utf-8", errors="replace"))
            if parsed is not None:
                yield parsed
        rc = await proc.wait()
        if rc != 0:
            stderr_bytes = await proc.stderr.read() if proc.stderr is not None else b""
            detail = stderr_bytes.decode("utf-8", errors="replace").strip()
            raise DshError(detail or f"DSH 进程异常退出（code={rc}）")
    finally:
        await _stop_process(proc)


def create_dsh_router(
    *,
    identity_store: Any = None,
    require_auth: bool = False,
    jwt_secret: str | None = None,
    jwt_issuer: str | None = None,
    jwt_audience: str | None = None,
) -> APIRouter:
    router = APIRouter(tags=["dsh"])

    def _auth(request: Request) -> None:
        from runtime.safety.auth.principal import resolve_principal

        resolve_principal(
            request,
            identity_store,
            require_auth,
            jwt_secret=jwt_secret,
            jwt_issuer=jwt_issuer,
            jwt_audience=jwt_audience,
        )

    @router.get("/api/config/dsh/status")
    def dsh_status(request: Request) -> dict[str, Any]:
        _auth(request)
        return inspect_readiness()

    return router


__all__ = [
    "DSH_DEFAULT_MODELS",
    "DSH_SAFE_PROFILES",
    "DshError",
    "build_turn_args",
    "child_environment",
    "command",
    "create_dsh_router",
    "executable",
    "inspect_readiness",
    "parse_dsh_event_line",
    "resolve_model",
    "resolve_profile",
    "stream_dsh_turn",
]
