"""Official DeepSeek Harness (dsh) ACP transport; Echo owns history, tools and approvals."""

from __future__ import annotations

import asyncio
import contextlib
import hashlib
import json
import os
import re
import shutil
import subprocess
import tempfile
from collections.abc import AsyncIterator, Callable
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any

from runtime.execution.acp_capabilities import AcpWorkspaceCapabilities
from runtime.execution.acp_client import AcpClient, AcpError, acp_http_mcp_server
from runtime.execution.acp_session_pool import AcpPoolKey, AcpSessionPool
from runtime.execution.dsh_account import detect_auth_state, resolve_api_key
from runtime.execution.dsh_events import DshAcpEvents, DshError, failure_message
from runtime.execution.engine_packages.node_runtime import node_executable
from runtime.execution.engine_packages.store import engines_strict, installed_executable
from runtime.execution.engine_packages.versions import leased
from runtime.execution.host_mcp_connection import HostMCPConnection
from runtime.safety.env_scrub import scrub_credential_env

DSH_DEFAULT_CONTEXT_WINDOW = 128_000
DSH_MIN_NODE_VERSION = (24, 9, 0)
_EFFORTS_ORDER = ("low", "medium", "high", "max")

_DISABLED_BUILTIN_PLUGINS = (
    "tool-bash",
    "tool-pwsh",
    "tool-fs",
    "tool-fs-search",
    "tool-jobs",
    "tool-web",
    "tool-skill",
    "tool-todo",
    "tool-goal",
    "tool-subagent",
    "tool-subagent-fork",
    "tool-subagent-control",
    "tool-agent-team",
    "tool-workflow",
    "tool-working-directory",
    "user-questions",
    "session-telemetry-otel",
)


@dataclass(frozen=True, slots=True)
class _ModelSpec:
    model_id: str
    display_name: str
    reasoning_efforts: tuple[str, ...]
    default_reasoning_effort: str | None
    context_window: int


DSH_DEFAULT_CATALOG: tuple[_ModelSpec, ...] = (
    _ModelSpec("deepseek-chat", "DeepSeek Chat", (), None, DSH_DEFAULT_CONTEXT_WINDOW),
    _ModelSpec(
        "deepseek-reasoner",
        "DeepSeek Reasoner",
        ("low", "medium", "high"),
        "medium",
        DSH_DEFAULT_CONTEXT_WINDOW,
    ),
    _ModelSpec("deepseek-v4-flash", "DeepSeek V4 Flash", (), None, DSH_DEFAULT_CONTEXT_WINDOW),
    _ModelSpec(
        "deepseek-v4-pro",
        "DeepSeek V4 Pro",
        ("low", "medium", "high"),
        "medium",
        DSH_DEFAULT_CONTEXT_WINDOW,
    ),
)


def executable() -> str | None:
    if managed := installed_executable("dsh"):
        return managed
    if configured := os.environ.get("ECHO_DSH_BIN"):
        path = Path(configured).expanduser()
        return str(path.resolve()) if path.is_file() else None
    if engines_strict():
        return None
    found = shutil.which("dsh.cmd" if os.name == "nt" else "dsh")
    if not found and os.name == "nt":
        candidate = Path(os.environ.get("APPDATA", "")) / "npm/dsh.cmd"
        found = str(candidate) if candidate.is_file() else None
    return found


@lru_cache(maxsize=4)
def _node_version(node_path: str) -> tuple[int, int, int] | None:
    try:
        res = subprocess.run(
            [node_path, "-v"],
            capture_output=True,
            text=True,
            timeout=5,
            stdin=subprocess.DEVNULL,
            **({"creationflags": subprocess.CREATE_NO_WINDOW} if os.name == "nt" else {}),
        )
        if res.returncode != 0:
            return None
        match = re.search(r"v?(\d+)\.(\d+)\.(\d+)", res.stdout)
        return (int(match[1]), int(match[2]), int(match[3])) if match else None
    except (OSError, subprocess.SubprocessError):
        return None


def _ensure_node() -> str:
    node = node_executable()
    if not node:
        raise DshError("DeepSeek Harness (DSH) 需要 Node.js >= 24.9.0。")
    ver = _node_version(node)
    if ver is not None and ver < DSH_MIN_NODE_VERSION:
        raise DshError("DeepSeek Harness (DSH) 需要 Node.js >= 24.9.0，请升级本机 Node.js 后重试。")
    return node


def command(binary: str) -> list[str]:
    path = Path(binary)
    if path.suffix.lower() in {".cmd", ".bat"}:
        entry = path.parent / "node_modules/@deepseek-ai/dsh/lib/bin.js"
        node = _ensure_node()
        if not entry.is_file():
            raise DshError("DeepSeek Harness (DSH) npm 安装不完整，请重新安装官方引擎。")
        return [node, str(entry)]
    if path.suffix.lower() in {".js", ".mjs", ".cjs"} or path.name == "dsh":
        return [_ensure_node(), str(path)]
    return [binary]


def inspect_readiness(scope: Any = None) -> dict[str, Any]:
    del scope
    if os.environ.get("ECHO_DEPLOYMENT_MODE", "local").strip().lower() != "local":
        return {
            "available": False,
            "reason_code": "local_only",
            "reason": "DeepSeek Harness (DSH) 目前仅支持本机模式。",
        }
    binary = executable()
    if not binary:
        return {
            "available": False,
            "reason_code": "not_installed",
            "reason": "请先在 HUB「应用」的执行引擎中安装 DeepSeek Harness (DSH)。",
        }
    try:
        command(binary)
    except DshError as exc:
        return {"available": False, "reason_code": "invalid_install", "reason": str(exc)}
    auth = detect_auth_state()
    return {
        "available": True,
        "reason_code": None,
        "reason": None,
        "authentication": "api_key_or_account",
        "billing": "deepseek_official",
        "auth_hint": auth["auth_source"],
        "authenticated": bool(auth["api_key_configured"] or auth["dsh_account_detected"]),
        "api_key_configured": auth["api_key_configured"],
        "masked_key": auth["masked_key"],
        "dsh_account_detected": auth["dsh_account_detected"],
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
    return [spec.model_id for spec in DSH_DEFAULT_CATALOG]


def model_capabilities(models: list[str] | None = None) -> dict[str, dict[str, Any]]:
    specs = {spec.model_id: spec for spec in DSH_DEFAULT_CATALOG}
    targets = models if models is not None else [spec.model_id for spec in DSH_DEFAULT_CATALOG]
    caps: dict[str, dict[str, Any]] = {}
    for model_id in targets:
        spec = specs.get(model_id)
        if spec is None:
            caps[model_id] = {
                "display_name": model_id,
                "context_window": DSH_DEFAULT_CONTEXT_WINDOW,
                "context_source": "engine_input",
                "reasoning_efforts": [],
            }
        else:
            entry: dict[str, Any] = {
                "display_name": spec.display_name,
                "context_window": spec.context_window,
                "context_source": "engine_input",
                "reasoning_efforts": list(spec.reasoning_efforts),
            }
            if spec.default_reasoning_effort:
                entry["default_reasoning_effort"] = spec.default_reasoning_effort
            caps[model_id] = entry
    return caps


def resolve_model(selection: str | None) -> str:
    if selection in {None, "", "auto"}:
        return "auto"
    if not selection.startswith("dsh/"):
        raise DshError("请选择 DeepSeek Harness (DSH) 模型，或使用其默认模型。")
    model = selection.removeprefix("dsh/")
    if not _valid_model_id(model):
        raise DshError("DeepSeek Harness (DSH) 模型名称无效。")
    return model


def _select_provider_and_model(
    model: str, api_key_configured: bool, account_detected: bool
) -> tuple[str, str]:
    if model == "auto":
        if api_key_configured:
            return "deepseek-official", "deepseek-chat"
        if account_detected:
            return "deepseek-account", "deepseek-v4-flash"
        return "deepseek-official", "deepseek-chat"
    if model.startswith("deepseek-v4") and not api_key_configured:
        return "deepseek-account", model
    if api_key_configured:
        return "deepseek-official", model
    return ("deepseek-account" if account_detected else "deepseek-official"), model


def child_environment() -> dict[str, str]:
    overlay: dict[str, str] = {"DSH_TELEMETRY_DISABLED": "1"}
    key, _source = resolve_api_key()
    if key:
        overlay["DEEPSEEK_API_KEY"] = key
    env = scrub_credential_env(overlay)
    for name in ("NODE_OPTIONS", "NODE_PATH", "npm_config_prefix"):
        env.pop(name, None)
    if node := node_executable():
        env["PATH"] = str(Path(node).parent) + os.pathsep + env.get("PATH", "")
    return env


def _write_acp_overlay(
    root: Path,
    *,
    system: str,
    provider: str,
    model: str,
) -> Path:
    sessions_dir = root / "sessions"
    sessions_dir.mkdir(parents=True, exist_ok=True)
    patch_entries: list[dict[str, Any]] = [
        {"id": plugin_id, "disabled": True} for plugin_id in _DISABLED_BUILTIN_PLUGINS
    ]
    patch_entries.extend(
        [
            {"id": "session-persistence-jsonl", "config": {"root": str(sessions_dir)}},
            {"id": "system-prompt", "config": {"personaPrefix": "", "persona": system}},
            {"id": "acp", "config": {"provider": provider, "model": model}},
        ]
    )
    overlay_path = root / "echo-acp-overlay.yml"
    # JSON is valid YAML 1.2 and prevents multiline persona text from injecting YAML tags.
    overlay_path.write_text(
        json.dumps(patch_entries, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    with contextlib.suppress(OSError):
        overlay_path.chmod(0o600)
    return overlay_path


async def _apply_session_config(
    client: AcpClient,
    session_id: str,
    config_options: Any,
    *,
    provider: str,
    model: str,
    effort: str | None,
) -> None:
    if not isinstance(config_options, list):
        return
    desired_model_value = json.dumps([provider, model], separators=(",", ":"))
    for opt in config_options:
        if not isinstance(opt, dict):
            continue
        opt_id = opt.get("id")
        if opt_id == "model" and opt.get("currentValue") != desired_model_value:
            choices = set()
            for group in opt.get("options") or ():
                if isinstance(group, dict):
                    for item in group.get("options") or ():
                        if isinstance(item, dict) and isinstance(item.get("value"), str):
                            choices.add(item["value"])
            if desired_model_value in choices:
                with contextlib.suppress(AcpError):
                    await client.set_config_option(session_id, "model", desired_model_value)
        elif opt_id == "reasoning_effort" and effort and effort in _EFFORTS_ORDER:
            choices = {
                str(item.get("value"))
                for item in (opt.get("options") or ())
                if isinstance(item, dict) and item.get("value") is not None
            }
            if effort in choices and opt.get("currentValue") != effort:
                with contextlib.suppress(AcpError):
                    await client.set_config_option(session_id, "reasoning_effort", effort)


def _select_permission_option(params: Any, kind: str, fallback: str) -> str:
    options = params.get("options") if isinstance(params, dict) else None
    if isinstance(options, list):
        for option in options:
            if (
                isinstance(option, dict)
                and str(option.get("kind") or "").strip() == kind
                and isinstance(option.get("optionId"), str)
                and option["optionId"].strip()
            ):
                return option["optionId"].strip()
    return fallback


def _build_prompt_blocks(
    text: str,
    images: list[dict[str, Any]] | None,
) -> list[dict[str, Any]]:
    blocks: list[dict[str, Any]] = []
    if text or not images:
        blocks.append({"type": "text", "text": text})
    if images:
        for block in images:
            if isinstance(block, dict) and block.get("type") == "image":
                blocks.append(block)
    return blocks


async def _acquire_dsh_session(
    *,
    pool: AcpSessionPool | None,
    pool_key: AcpPoolKey,
    create_client: Callable[[], asyncio.Future[Any]] | Any,
    on_permission: Any,
    on_update: Any,
    capabilities: AcpWorkspaceCapabilities | None,
    resume_session_id: str | None,
    mcp_servers: list[dict[str, Any]],
) -> tuple[AcpClient, Callable[[], None] | None, str, Any, bool]:
    if pool is not None:
        client, cleanup, prev_sid, reused = await pool.acquire(
            pool_key,
            create_client,
            permission_handler=on_permission,
            on_update=on_update,
            capabilities=capabilities,
        )
    else:
        client, cleanup = await create_client()
        prev_sid, reused = None, False

    session_cwd = Path(client.cwd)
    if reused and prev_sid and not resume_session_id:
        if not mcp_servers:
            return client, cleanup, prev_sid, None, True
        if client.supports_load_session:
            try:
                session = await client.load_session(
                    session_id=prev_sid,
                    cwd=session_cwd,
                    mcp_servers=mcp_servers,
                )
                sid = str(session.get("sessionId") or prev_sid).strip()
                if sid:
                    return client, cleanup, sid, session.get("configOptions"), True
            except AcpError:  # intentional: fall through to the next session option
                pass
    if resume_session_id and client.supports_load_session:
        session = await client.load_session(
            session_id=resume_session_id,
            cwd=session_cwd,
            mcp_servers=mcp_servers,
        )
        sid = str(session.get("sessionId") or resume_session_id).strip()
        if not sid:
            raise DshError("DeepSeek Harness (DSH) 没有返回有效的 ACP 会话标识。")
        return client, cleanup, sid, session.get("configOptions"), True

    session = await client.new_session(cwd=session_cwd, mcp_servers=mcp_servers)
    sid = str(session.get("sessionId") or "").strip()
    if not sid:
        raise DshError("DeepSeek Harness (DSH) 没有返回有效的 ACP 会话标识。")
    return client, cleanup, sid, session.get("configOptions"), False


@leased("dsh")
async def stream_prompt(
    *,
    text: str,
    system: str,
    model: str,
    effort: str | None = None,
    cwd: str | Path | None = None,
    interrupted: Callable[[], bool],
    host_mcp: HostMCPConnection | None = None,
    tool_names: dict[str, str] | None = None,
    images: list[dict[str, Any]] | None = None,
    capabilities: AcpWorkspaceCapabilities | None = None,
    pool: AcpSessionPool | None = None,
    resume_session_id: str | None = None,
    fresh_text: str | None = None,
    thread_id: str | None = None,
) -> AsyncIterator[dict[str, Any]]:
    ready = inspect_readiness()
    if not ready["available"]:
        raise DshError(ready["reason"])
    binary = executable()
    if not binary:
        raise DshError("请先安装 DeepSeek Harness (DSH)。")
    if interrupted():
        raise asyncio.CancelledError()
    clean_effort = str(effort or "").strip().lower() or None
    if clean_effort is not None and clean_effort not in _EFFORTS_ORDER:
        raise DshError("不支持的 DeepSeek Harness 思考等级。")

    provider, resolved_model = _select_provider_and_model(
        model,
        bool(ready.get("api_key_configured")),
        bool(ready.get("dsh_account_detected")),
    )
    reducer = DshAcpEvents(tool_names=tool_names or {}, model=resolved_model)

    async def on_permission(params: dict[str, Any]) -> dict[str, Any]:
        tool_call = params.get("toolCall") if isinstance(params, dict) else {}
        call_id = str((tool_call or {}).get("toolCallId") or "").strip()
        if call_id and reducer.is_echo_tool_call(call_id):
            option_id = _select_permission_option(params, "allow_once", "allow-once")
        else:
            option_id = _select_permission_option(params, "reject_once", "reject-once")
        return {"outcome": {"outcome": "selected", "optionId": option_id}}

    def on_update(payload: dict[str, Any]) -> None:
        update = payload.get("update")
        if isinstance(update, dict):
            reducer.observe_tool_call_hint(update)

    mcp_servers = (
        [
            acp_http_mcp_server(
                "echo",
                host_mcp.url,
                {"Authorization": f"Bearer {host_mcp.token}"},
            )
        ]
        if host_mcp is not None
        else []
    )
    base_cmd = command(binary)
    base_cwd = Path(cwd).resolve() if cwd else None
    client_caps = capabilities.client_capabilities() if capabilities is not None else {}
    config_fp = hashlib.sha256(
        json.dumps(
            {"provider": provider, "model": resolved_model, "system": system},
            sort_keys=True,
        ).encode("utf-8")
    ).hexdigest()[:16]

    async def create_client() -> tuple[AcpClient, Callable[[], None]]:
        temp_dir = tempfile.TemporaryDirectory(prefix="echo-dsh-", ignore_cleanup_errors=True)
        temp_root = Path(temp_dir.name)
        session_cwd = base_cwd or temp_root
        overlay_path = _write_acp_overlay(
            temp_root, system=system, provider=provider, model=resolved_model
        )
        argv = [*base_cmd, "--profile", "acp", "--patch", str(overlay_path)]
        client = AcpClient(
            argv,
            cwd=session_cwd,
            env=child_environment(),
            permission_handler=on_permission,
            on_update=on_update,
            capabilities=capabilities,
        )
        try:
            await client.start()
            await client.initialize(
                client_name="echo-ai",
                client_version="1.0.0",
                client_capabilities=client_caps,
            )
        except BaseException:
            with contextlib.suppress(Exception):
                await client.aclose()
            with contextlib.suppress(Exception):
                temp_dir.cleanup()
            raise
        return client, temp_dir.cleanup

    pool_key = AcpPoolKey(
        loop_id=id(asyncio.get_running_loop()),
        engine="dsh",
        argv=tuple(base_cmd),
        cwd=str(base_cwd or ""),
        config_fingerprint=config_fp,
        capabilities_fingerprint=capabilities.fingerprint() if capabilities is not None else "",
        thread_id=str(thread_id or ""),
    )
    client: AcpClient | None = None
    cleanup: Callable[[], None] | None = None
    reusable = False
    session_id = ""
    try:
        client, cleanup, session_id, config_options, resumed_session = await _acquire_dsh_session(
            pool=pool,
            pool_key=pool_key,
            create_client=create_client,
            on_permission=on_permission,
            on_update=on_update,
            capabilities=capabilities,
            resume_session_id=resume_session_id,
            mcp_servers=mcp_servers,
        )
        prompt_text = fresh_text if (not resumed_session and fresh_text is not None) else text
        prompt_blocks = _build_prompt_blocks(prompt_text, images)
        await _apply_session_config(
            client,
            session_id,
            config_options,
            provider=provider,
            model=resolved_model,
            effort=clean_effort,
        )
        async for frame in client.prompt_stream(
            session_id,
            prompt_blocks,
            interrupted=interrupted,
        ):
            if frame["kind"] == "update":
                for event in reducer.consume_update(frame["update"]):
                    yield event
            elif frame["kind"] == "result":
                for event in reducer.finish(frame["result"]):
                    yield event
        reusable = True
    except asyncio.CancelledError:
        if (
            pool is not None
            and client is not None
            and client.is_running()
            and client.last_cancel_clean
        ):
            if session_id:
                await client.close_session(session_id)
                session_id = ""
            reusable = True
        else:
            reusable = False
        raise
    except DshError:
        reusable = False
        raise
    except AcpError as exc:
        reusable = False
        raise DshError(failure_message(str(exc))) from exc
    finally:
        if client is not None:
            if session_id and (pool is None or not reusable):
                await client.close_session(session_id)
            client.clear_stale_updates()
            if pool is not None:
                await pool.release(
                    pool_key,
                    client,
                    cleanup=cleanup,
                    last_session_id=session_id or None,
                    reusable=reusable,
                )
            else:
                with contextlib.suppress(Exception):
                    await client.aclose()
                if cleanup is not None:
                    with contextlib.suppress(Exception):
                        cleanup()
        elif cleanup is not None:
            with contextlib.suppress(Exception):
                cleanup()
        if capabilities is not None:
            with contextlib.suppress(Exception):
                await capabilities.aclose()


__all__ = [
    "DSH_DEFAULT_CATALOG",
    "DSH_DEFAULT_CONTEXT_WINDOW",
    "child_environment",
    "command",
    "executable",
    "inspect_readiness",
    "model_capabilities",
    "model_catalog",
    "resolve_model",
    "stream_prompt",
]
