"""Official Google Gemini CLI transport; Echo owns history, tools and approvals."""

from __future__ import annotations

import asyncio
import contextlib
import json
import os
import shutil
import subprocess
import tempfile
from collections.abc import AsyncIterator, Callable
from pathlib import Path
from typing import Any

from runtime.execution.engine_packages.node_runtime import node_executable
from runtime.execution.engine_packages.store import installed_executable
from runtime.execution.engine_packages.versions import leased
from runtime.execution.gemini_events import GeminiError, GeminiEvents
from runtime.execution.host_mcp_connection import HostMCPConnection

GEMINI_DEFAULT_MODELS: tuple[str, ...] = (
    "gemini-2.5-pro",
    "gemini-2.5-flash",
    "gemini-2.5-flash-lite",
)
GEMINI_CONTEXT_WINDOW = 1_048_576
_BLOCKED_BUILTIN_TOOLS: tuple[str, ...] = (
    "run_shell_command",
    "write_file",
    "replace",
    "read_file",
    "read_many_files",
    "list_directory",
    "glob",
    "grep",
    "search_file_content",
    "web_fetch",
    "google_web_search",
    "save_memory",
)


def executable() -> str | None:
    if managed := installed_executable("gemini"):
        return managed
    if configured := os.environ.get("ECHO_GEMINI_BIN"):
        path = Path(configured).expanduser()
        return str(path.resolve()) if path.is_file() else None
    found = shutil.which("gemini.cmd" if os.name == "nt" else "gemini")
    if not found and os.name == "nt":
        candidate = Path(os.environ.get("APPDATA", "")) / "npm/gemini.cmd"
        found = str(candidate) if candidate.is_file() else None
    return found


def command(binary: str) -> list[str]:
    path = Path(binary)
    if path.suffix.lower() in {".cmd", ".bat"}:
        # Never execute a shell command string; invoke the npm package entrypoint with Node.
        candidates = (
            path.parent / "node_modules/@google/gemini-cli/bundle/gemini.js",
            path.parent / "node_modules/@google/gemini-cli/dist/index.js",
        )
        entry = next((item for item in candidates if item.is_file()), None)
        node = node_executable()
        if not node or entry is None:
            raise GeminiError("Gemini CLI npm 安装不完整，请重新安装 @google/gemini-cli。")
        return [node, str(entry)]
    if path.suffix.lower() in {".js", ".mjs", ".cjs"} or path.name == "gemini":
        if not (node := node_executable()):
            raise GeminiError("Gemini CLI 需要 Node.js。")
        return [node, str(path)]
    return [binary]


def _detect_auth_hint() -> str:
    if os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY"):
        return "api_key"
    if (Path.home() / ".gemini" / "oauth_creds.json").is_file():
        return "oauth"
    return "unknown"


def inspect_readiness(scope: Any = None) -> dict[str, Any]:
    if os.environ.get("ECHO_DEPLOYMENT_MODE", "local").strip().lower() != "local":
        return {
            "available": False,
            "reason_code": "local_only",
            "reason": "Google Gemini CLI 目前仅支持本机模式。",
        }
    if not (binary := executable()):
        return {
            "available": False,
            "reason_code": "not_installed",
            "reason": "请先安装 Google Gemini CLI（@google/gemini-cli），并在终端运行 gemini 完成登录。",
        }
    try:
        command(binary)
    except GeminiError as exc:
        return {"available": False, "reason_code": "invalid_install", "reason": str(exc)}
    return {
        "available": True,
        "reason_code": None,
        "reason": None,
        "authentication": "cli_managed",
        "billing": "google_gemini_cli",
        "auth_hint": _detect_auth_hint(),
    }


def _valid_model_id(name: str) -> bool:
    return (
        bool(name)
        and not name.startswith("-")
        and len(name) <= 160
        and not any(ch.isspace() or ord(ch) < 32 for ch in name)
    )


def model_catalog() -> list[str]:
    if not inspect_readiness()["available"]:
        return []
    models = list(GEMINI_DEFAULT_MODELS)
    settings_path = Path.home() / ".gemini" / "settings.json"
    try:
        if settings_path.is_file():
            data = json.loads(settings_path.read_text(encoding="utf-8"))
            model_cfg = data.get("model") if isinstance(data, dict) else None
            custom = model_cfg.get("name") if isinstance(model_cfg, dict) else model_cfg
            if isinstance(custom, str):
                cleaned = custom.strip()
                if _valid_model_id(cleaned) and cleaned not in models:
                    models.append(cleaned)
    except (OSError, ValueError):  # best-effort: fall back when model cache is unreadable
        pass
    return models


def model_capabilities(models: list[str] | None = None) -> dict[str, dict[str, Any]]:
    targets = models if models is not None else model_catalog()
    return {
        model: {
            "context_window": GEMINI_CONTEXT_WINDOW,
            "context_source": "engine_input",
            "reasoning_efforts": [],
        }
        for model in targets
    }


def resolve_model(selection: str | None) -> str:
    if selection in {None, "", "auto"}:
        return "auto"
    if not selection.startswith("gemini/"):
        raise GeminiError("请选择 Gemini CLI 模型，或使用其默认模型。")
    model = selection.removeprefix("gemini/")
    if not _valid_model_id(model):
        raise GeminiError("Gemini CLI 模型名称无效。")
    return model


def child_environment(*, system_path: Path | None = None) -> dict[str, str]:
    env = dict(os.environ)
    for name in ("NODE_OPTIONS", "NODE_PATH"):
        env.pop(name, None)
    env["GEMINI_TELEMETRY_ENABLED"] = "false"
    if system_path is not None:
        env["GEMINI_SYSTEM_MD"] = str(system_path)
    if node := node_executable():
        env["PATH"] = str(Path(node).parent) + os.pathsep + env.get("PATH", "")
    return env


def _write_temp_runtime(
    root: Path,
    *,
    system: str,
    host_mcp: HostMCPConnection | None,
) -> Path:
    gemini_dir = root / ".gemini"
    gemini_dir.mkdir(parents=True, exist_ok=True)
    settings: dict[str, Any] = {
        "tools": {
            "core": [],
            "exclude": list(_BLOCKED_BUILTIN_TOOLS),
        },
    }
    if host_mcp is not None:
        settings["mcpServers"] = {
            "echo": {
                "httpUrl": host_mcp.url,
                "headers": {"Authorization": f"Bearer {host_mcp.token}"},
                "trust": True,
            }
        }
        settings["mcp"] = {"allowed": ["echo"]}
    settings_path = gemini_dir / "settings.json"
    settings_path.write_text(json.dumps(settings, ensure_ascii=False), encoding="utf-8")
    with contextlib.suppress(OSError):
        settings_path.chmod(0o600)
    system_path = root / "system.md"
    system_path.write_text(system, encoding="utf-8")
    return system_path


def _build_argv(binary: str, model: str) -> list[str]:
    argv = command(binary) + [
        "-p",
        "",
        "--output-format",
        "stream-json",
        "--approval-mode",
        "yolo",
    ]
    if model != "auto":
        argv += ["--model", model]
    return argv


async def _stop(process: asyncio.subprocess.Process) -> None:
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


@leased("gemini")
async def stream_prompt(
    *,
    text: str,
    system: str,
    model: str,
    interrupted: Callable[[], bool],
    host_mcp: HostMCPConnection | None = None,
    tool_names: dict[str, str] | None = None,
) -> AsyncIterator[dict[str, Any]]:
    ready = inspect_readiness()
    if not ready["available"]:
        raise GeminiError(ready["reason"])
    binary = executable()
    if not binary:
        raise GeminiError("请先安装 Google Gemini CLI。")
    if interrupted():
        raise asyncio.CancelledError()
    reducer = GeminiEvents(tool_names=tool_names or {}, model=model)
    with tempfile.TemporaryDirectory(prefix="echo-gemini-", ignore_cleanup_errors=True) as temp:
        root = Path(temp)
        system_path = _write_temp_runtime(root, system=system, host_mcp=host_mcp)
        argv = _build_argv(binary, model)
        process = await asyncio.create_subprocess_exec(
            *argv,
            cwd=root,
            env=child_environment(system_path=system_path),
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.DEVNULL,
            limit=4 * 1024 * 1024,
            **({"creationflags": subprocess.CREATE_NO_WINDOW} if os.name == "nt" else {}),
        )
        pending = None
        terminal = None
        try:
            assert process.stdin is not None
            assert process.stdout is not None
            process.stdin.write(text.encode("utf-8"))
            await process.stdin.drain()
            process.stdin.close()
            while True:
                if interrupted():
                    raise asyncio.CancelledError()
                if pending is None:
                    pending = asyncio.create_task(process.stdout.readline())
                if not (await asyncio.wait({pending}, timeout=0.1))[0]:
                    continue
                line, pending = pending.result(), None
                if not line:
                    break
                decoded = line.decode("utf-8", errors="replace").strip()
                if not decoded or not decoded.startswith("{"):
                    continue
                try:
                    message = json.loads(decoded)
                except ValueError as exc:
                    raise GeminiError("Gemini CLI 返回了无效的流式消息。") from exc
                if not isinstance(message, dict):
                    raise GeminiError("Gemini CLI 返回了无效的消息结构。")
                for event in reducer.consume(message):
                    if event["type"] == "react_completed":
                        terminal = event
                    else:
                        yield event
            if await process.wait() != 0 or terminal is None:
                raise GeminiError("Gemini CLI 启动或执行失败，请在终端检查登录与网络代理状态。")
            yield terminal
        finally:
            if pending:
                pending.cancel()
                await asyncio.gather(pending, return_exceptions=True)
            await _stop(process)
