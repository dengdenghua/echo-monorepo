"""Official Google Antigravity CLI (`agy`) transport; Echo owns history, tools and approvals."""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import os
import re
import shutil
import subprocess
import tempfile
import threading
import time
from collections import OrderedDict
from collections.abc import AsyncIterator, Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from runtime.execution.antigravity_events import AntigravityError, AntigravityEvents
from runtime.execution.engine_packages.store import engines_strict, installed_executable
from runtime.execution.engine_packages.versions import leased
from runtime.execution.host_mcp_connection import HostMCPConnection
from runtime.safety.env_scrub import scrub_credential_env

_logger = logging.getLogger(__name__)

ANTIGRAVITY_GEMINI4_CONTEXT_WINDOW = 512_000
ANTIGRAVITY_GEMINI3_CONTEXT_WINDOW = 1_048_576
_EFFORTS_ORDER = ("low", "medium", "high", "xhigh", "max")
_VARIANT_SLUG_RE = re.compile(r"^(.+)-(low|medium|high|xhigh|max)$")
_VARIANT_LABEL_RE = re.compile(r"\s*\((Low|Medium|High|XHigh|Max)\)\s*$", re.IGNORECASE)


@dataclass(frozen=True, slots=True)
class _ModelSpec:
    model_id: str
    display_name: str
    reasoning_efforts: tuple[str, ...]
    default_reasoning_effort: str | None
    context_window: int
    variant_slugs: tuple[tuple[str, str], ...] = ()


ANTIGRAVITY_DEFAULT_CATALOG: tuple[_ModelSpec, ...] = (
    _ModelSpec(
        "gemini-4-neon",
        "Gemini 4 Neon",
        ("low", "medium", "high", "xhigh"),
        "medium",
        ANTIGRAVITY_GEMINI4_CONTEXT_WINDOW,
        (
            ("low", "gemini-4-neon-low"),
            ("medium", "gemini-4-neon-medium"),
            ("high", "gemini-4-neon-high"),
            ("xhigh", "gemini-4-neon-xhigh"),
        ),
    ),
    _ModelSpec(
        "gemini-4-carbon",
        "Gemini 4 Carbon",
        ("low", "medium", "high"),
        "medium",
        ANTIGRAVITY_GEMINI4_CONTEXT_WINDOW,
        (
            ("low", "gemini-4-carbon-low"),
            ("medium", "gemini-4-carbon-medium"),
            ("high", "gemini-4-carbon-high"),
        ),
    ),
    _ModelSpec(
        "gemini-4-hydrogen",
        "Gemini 4 Hydrogen",
        ("low", "medium", "high", "xhigh"),
        "medium",
        ANTIGRAVITY_GEMINI4_CONTEXT_WINDOW,
        (
            ("low", "gemini-4-hydrogen-low"),
            ("medium", "gemini-4-hydrogen-medium"),
            ("high", "gemini-4-hydrogen-high"),
            ("xhigh", "gemini-4-hydrogen-xhigh"),
        ),
    ),
    _ModelSpec(
        "gemini-pro-orchestrator-neon",
        "Orchestrator (Neon)",
        (),
        None,
        ANTIGRAVITY_GEMINI4_CONTEXT_WINDOW,
    ),
    _ModelSpec(
        "gemini-pro-orchestrator",
        "Orchestrator (Carbon)",
        (),
        None,
        ANTIGRAVITY_GEMINI4_CONTEXT_WINDOW,
    ),
    _ModelSpec(
        "gemini-3.8-flash",
        "Gemini 3.8 Flash",
        ("medium", "high"),
        "medium",
        ANTIGRAVITY_GEMINI3_CONTEXT_WINDOW,
        (
            ("medium", "gemini-3.8-flash-medium"),
            ("high", "gemini-3.8-flash-high"),
        ),
    ),
)


def executable() -> str | None:
    if managed := installed_executable("antigravity"):
        return managed
    if configured := os.environ.get("ECHO_ANTIGRAVITY_BIN"):
        path = Path(configured).expanduser()
        return str(path.resolve()) if path.is_file() else None
    if engines_strict():
        return None
    found = shutil.which("agy.exe" if os.name == "nt" else "agy")
    if found:
        return found
    if os.name == "nt":
        local_app = os.environ.get("LOCALAPPDATA", "")
        if local_app:
            candidate = Path(local_app) / "agy" / "bin" / "agy.exe"
            if candidate.is_file():
                return str(candidate)
    else:
        candidate = Path.home() / ".local" / "bin" / "agy"
        if candidate.is_file():
            return str(candidate)
    return None


def _settings_path() -> Path:
    return Path.home() / ".gemini" / "antigravity-cli" / "settings.json"


def _read_settings() -> dict[str, Any]:
    path = _settings_path()
    try:
        if path.is_file():
            data = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return data
    except (OSError, ValueError):
        _logger.debug("failed to inspect antigravity cache/config", exc_info=True)
    return {}


_LOGIN_STATUS_TTL_SECONDS = 15.0
_LOGIN_STATUS_RE = re.compile(r"signed\s+in\s+as\s+([^\s()]+@[^\s()]+)", re.IGNORECASE)
_LOGIN_STATUS_LOCK = threading.Lock()
_LOGIN_STATUS_CACHE: dict[tuple[str, int, int], tuple[float, tuple[bool | None, str | None]]] = {}


def clear_login_status_cache() -> None:
    """Clear the cached Antigravity CLI login status."""
    with _LOGIN_STATUS_LOCK:
        _LOGIN_STATUS_CACHE.clear()


def _probe_login_status(binary: str) -> tuple[bool | None, str | None]:
    """Run ``agy login --status`` to detect Google OAuth state without touching creds."""
    try:
        st = Path(binary).stat()
        cache_key = (binary, st.st_mtime_ns, st.st_size)
    except OSError:
        cache_key = (binary, 0, 0)
    now = time.monotonic()
    with _LOGIN_STATUS_LOCK:
        cached = _LOGIN_STATUS_CACHE.get(cache_key)
        if cached is not None and (now - cached[0]) < _LOGIN_STATUS_TTL_SECONDS:
            return cached[1]
    try:
        result = subprocess.run(
            [binary, "login", "--status"],
            env=child_environment(),
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            stdin=subprocess.DEVNULL,
            timeout=6,
            **({"creationflags": subprocess.CREATE_NO_WINDOW} if os.name == "nt" else {}),
        )
    except (OSError, subprocess.SubprocessError):
        return (None, None)
    combined = "\n".join(
        str(part) for part in (getattr(result, "stdout", ""), getattr(result, "stderr", "")) if part
    ).strip()
    if result.returncode == 0:
        match = _LOGIN_STATUS_RE.search(combined)
        outcome: tuple[bool | None, str | None] = (True, match.group(1) if match else None)
    else:
        lowered = combined.lower()
        if any(
            marker in lowered
            for marker in ("unknown command", "flag provided but not defined", "unknown flag")
        ):
            return (None, None)
        outcome = (False, None)
    with _LOGIN_STATUS_LOCK:
        if len(_LOGIN_STATUS_CACHE) >= 8:
            _LOGIN_STATUS_CACHE.clear()
        _LOGIN_STATUS_CACHE[cache_key] = (time.monotonic(), outcome)
    return outcome


def inspect_readiness(scope: Any = None, *, probe_auth: bool = True) -> dict[str, Any]:
    if os.environ.get("ECHO_DEPLOYMENT_MODE", "local").strip().lower() != "local":
        return {
            "available": False,
            "reason_code": "local_only",
            "reason": "Google Antigravity CLI 目前仅支持本机模式。",
        }
    binary = executable()
    if not binary:
        return {
            "available": False,
            "reason_code": "not_installed",
            "reason": "请先安装 Antigravity CLI（agy），并在终端运行 agy 完成登录。",
        }
    settings = _read_settings()
    if os.environ.get("GEMINI_API_KEY") or settings.get("modelProvider") == "gemini":
        return {
            "available": True,
            "reason_code": None,
            "reason": None,
            "authentication": "cli_managed",
            "billing": "google_antigravity",
            "auth_hint": "api_key",
            "authenticated": True,
            "account": None,
        }
    probed, account = _probe_login_status(binary) if probe_auth else (None, None)
    if probed is True:
        auth_hint = "oauth"
        authenticated: bool | None = True
    elif probed is False:
        auth_hint = "not_signed_in"
        authenticated = False
        account = None
    else:
        auth_hint = "configured" if _settings_path().is_file() else "unknown"
        authenticated = auth_hint != "unknown"
        account = None
    return {
        "available": True,
        "reason_code": None,
        "reason": None,
        "authentication": "cli_managed",
        "billing": "google_antigravity",
        "auth_hint": auth_hint,
        "authenticated": authenticated,
        "account": account,
    }


def _valid_model_id(name: str) -> bool:
    return (
        bool(name)
        and not name.startswith("-")
        and len(name) <= 160
        and not any(ch.isspace() or ord(ch) < 32 for ch in name)
    )


def _infer_context_window(model_id: str) -> int:
    lowered = model_id.lower()
    if "gemini-3" in lowered or "gemini-2.5" in lowered:
        return ANTIGRAVITY_GEMINI3_CONTEXT_WINDOW
    return ANTIGRAVITY_GEMINI4_CONTEXT_WINDOW


def _parse_models_output(stdout: str) -> tuple[_ModelSpec, ...]:
    grouped_labels: dict[str, str] = {}
    grouped_variants: dict[str, dict[str, str]] = {}
    order: list[str] = []

    for line in stdout.splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        parts = stripped.split(None, 1)
        if not parts:
            continue
        slug = parts[0].strip()
        label = parts[1].strip() if len(parts) > 1 else slug
        if not _valid_model_id(slug) or "/" in slug:
            continue
        v_match = _VARIANT_SLUG_RE.match(slug)
        if v_match and _VARIANT_LABEL_RE.search(label):
            base_id, effort = v_match.group(1), v_match.group(2).lower()
            clean_label = _VARIANT_LABEL_RE.sub("", label).strip() or base_id
            if base_id not in grouped_variants:
                grouped_variants[base_id] = {}
                grouped_labels[base_id] = clean_label
                order.append(base_id)
            grouped_variants[base_id][effort] = slug
        else:
            if slug not in grouped_variants:
                grouped_variants[slug] = {}
                grouped_labels[slug] = label
                order.append(slug)

    specs: list[_ModelSpec] = []
    for base_id in order:
        variants = grouped_variants[base_id]
        efforts = tuple(e for e in _EFFORTS_ORDER if e in variants)
        default_effort = "medium" if "medium" in efforts else (efforts[0] if efforts else None)
        specs.append(
            _ModelSpec(
                model_id=base_id,
                display_name=grouped_labels[base_id],
                reasoning_efforts=efforts,
                default_reasoning_effort=default_effort,
                context_window=_infer_context_window(base_id),
                variant_slugs=tuple((e, variants[e]) for e in efforts),
            )
        )
    return tuple(specs)


_DISCOVERY_CACHE_LOCK = threading.Lock()
_DISCOVERY_CACHE: OrderedDict[tuple[str, int, int, int], tuple[_ModelSpec, ...]] = OrderedDict()


def _clear_discovery_cache() -> None:
    with _DISCOVERY_CACHE_LOCK:
        _DISCOVERY_CACHE.clear()


def _discover_from_signature(
    binary: str, mtime_ns: int, size: int, settings_mtime_ns: int
) -> tuple[_ModelSpec, ...]:
    cache_key = (binary, mtime_ns, size, settings_mtime_ns)
    with _DISCOVERY_CACHE_LOCK:
        cached = _DISCOVERY_CACHE.get(cache_key)
        if cached is not None:
            _DISCOVERY_CACHE.move_to_end(cache_key)
            return cached
    try:
        result = subprocess.run(
            [binary, "models"],
            env=child_environment(),
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            stdin=subprocess.DEVNULL,
            timeout=10,
            **({"creationflags": subprocess.CREATE_NO_WINDOW} if os.name == "nt" else {}),
        )
        if result.returncode != 0:
            return ()
        specs = _parse_models_output(result.stdout)
    except (OSError, subprocess.SubprocessError):
        return ()
    if specs:
        with _DISCOVERY_CACHE_LOCK:
            _DISCOVERY_CACHE[cache_key] = specs
            _DISCOVERY_CACHE.move_to_end(cache_key)
            while len(_DISCOVERY_CACHE) > 8:
                _DISCOVERY_CACHE.popitem(last=False)
    return specs


_discover_from_signature.cache_clear = _clear_discovery_cache  # type: ignore[attr-defined]


def _catalog_specs() -> tuple[_ModelSpec, ...]:
    binary = executable()
    if not binary:
        return ()
    try:
        stat = Path(binary).stat()
        settings = _settings_path()
        settings_mtime = settings.stat().st_mtime_ns if settings.is_file() else 0
        discovered = _discover_from_signature(
            binary, stat.st_mtime_ns, stat.st_size, settings_mtime
        )
    except OSError:
        discovered = ()
    specs = list(discovered) if discovered else list(ANTIGRAVITY_DEFAULT_CATALOG)
    known = {spec.model_id for spec in specs}
    configured = _read_settings().get("model")
    if isinstance(configured, str):
        cleaned = configured.strip()
        if _valid_model_id(cleaned) and cleaned not in known:
            specs.append(
                _ModelSpec(
                    cleaned,
                    cleaned,
                    (),
                    None,
                    _infer_context_window(cleaned),
                )
            )
    return tuple(specs)


def model_catalog() -> list[str]:
    if not inspect_readiness(probe_auth=False)["available"]:
        return []
    return [spec.model_id for spec in _catalog_specs()]


def model_capabilities(models: list[str] | None = None) -> dict[str, dict[str, Any]]:
    specs_by_id = {spec.model_id: spec for spec in _catalog_specs()}
    targets = models if models is not None else [spec.model_id for spec in specs_by_id.values()]
    caps: dict[str, dict[str, Any]] = {}
    for model_id in targets:
        spec = specs_by_id.get(model_id)
        if spec is None:
            caps[model_id] = {
                "display_name": model_id,
                "context_window": _infer_context_window(model_id),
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
    if not selection.startswith("antigravity/"):
        raise AntigravityError("请选择 Antigravity CLI 模型，或使用其默认模型。")
    model = selection.removeprefix("antigravity/")
    if not _valid_model_id(model):
        raise AntigravityError("Antigravity CLI 模型名称无效。")
    return model


def _resolve_wire_args(model: str, effort: str | None) -> list[str]:
    clean_effort = str(effort or "").strip().lower()
    if model == "auto":
        return ["--effort", clean_effort] if clean_effort in _EFFORTS_ORDER else []
    specs_by_id = {spec.model_id: spec for spec in _catalog_specs()}
    spec = specs_by_id.get(model)
    if spec is None:
        args = ["--model", model]
        if clean_effort in _EFFORTS_ORDER:
            args += ["--effort", clean_effort]
        return args
    effective_effort = (
        clean_effort
        if clean_effort in spec.reasoning_efforts
        else (spec.default_reasoning_effort or "")
    )
    variants = dict(spec.variant_slugs)
    if effective_effort and effective_effort in variants:
        return ["--model", variants[effective_effort]]
    args = ["--model", spec.model_id]
    if effective_effort and spec.reasoning_efforts:
        args += ["--effort", effective_effort]
    return args


def child_environment() -> dict[str, str]:
    return scrub_credential_env()


def _write_temp_runtime(
    root: Path,
    *,
    system: str,
    host_mcp: HostMCPConnection | None,
    tool_names: dict[str, str] | None = None,
) -> Path:
    agents_dir = root / ".agents"
    rules_dir = agents_dir / "rules"
    rules_dir.mkdir(parents=True, exist_ok=True)
    rule_path = rules_dir / "echo-system.md"
    rule_path.write_text(system, encoding="utf-8")
    (root / "AGENTS.md").write_text(system, encoding="utf-8")
    if host_mcp is not None:
        tools_cfg = {name: {"eager": True} for name in (tool_names or {})}
        mcp_config = {
            "mcpServers": {
                "echo": {
                    "serverUrl": host_mcp.url,
                    "headers": {"Authorization": f"Bearer {host_mcp.token}"},
                    **({"tools": tools_cfg} if tools_cfg else {}),
                }
            }
        }
        cfg_path = agents_dir / "mcp_config.json"
        cfg_path.write_text(json.dumps(mcp_config, ensure_ascii=False), encoding="utf-8")
        with contextlib.suppress(OSError):
            cfg_path.chmod(0o600)
        # Headless stream-json mode auto-denies MCP tools when stdin closes unless
        # explicitly allowlisted; scope exclusively to Echo's host MCP bridge so
        # HostToolBroker continues to own approvals, sandboxing, and budgets.
        session_settings = {"permissions": {"allow": ["mcp(echo/*)"]}}
        settings_path = agents_dir / "session_settings.json"
        settings_path.write_text(json.dumps(session_settings, ensure_ascii=False), encoding="utf-8")
        with contextlib.suppress(OSError):
            settings_path.chmod(0o600)
    return rule_path


def _build_argv(binary: str, model: str, effort: str | None) -> list[str]:
    argv = [
        binary,
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--disable-slash-commands",
    ]
    if os.environ.get("ECHO_ANTIGRAVITY_ALLOW_UNSAFE_SKIP_PERMISSIONS", "").strip() == "1":
        argv.append("--dangerously-skip-permissions")
    argv.extend(_resolve_wire_args(model, effort))
    return argv


async def _stop(process: asyncio.subprocess.Process) -> None:
    if process.returncode is not None:
        return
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
        try:
            await asyncio.wait_for(process.wait(), 1.5)
            return
        except TimeoutError:
            with contextlib.suppress(ProcessLookupError):
                process.kill()
            with contextlib.suppress(ProcessLookupError):
                await process.wait()
            return
    with contextlib.suppress(ProcessLookupError):
        process.terminate()
    try:
        await asyncio.wait_for(process.wait(), 3)
    except TimeoutError:
        with contextlib.suppress(ProcessLookupError):
            process.kill()
        with contextlib.suppress(ProcessLookupError):
            await process.wait()


@leased("antigravity")
async def stream_prompt(
    *,
    text: str,
    system: str,
    model: str,
    effort: str | None = None,
    interrupted: Callable[[], bool],
    host_mcp: HostMCPConnection | None = None,
    tool_names: dict[str, str] | None = None,
) -> AsyncIterator[dict[str, Any]]:
    ready = inspect_readiness()
    if not ready["available"]:
        raise AntigravityError(ready["reason"])
    binary = executable()
    if not binary:
        raise AntigravityError("请先安装 Google Antigravity CLI（agy）。")
    if interrupted():
        raise asyncio.CancelledError()
    reducer = AntigravityEvents(tool_names=tool_names or {}, model=model)
    with tempfile.TemporaryDirectory(prefix="echo-agy-", ignore_cleanup_errors=True) as temp:
        root = Path(temp)
        mcp_cfg_path = root / ".agents" / "mcp_config.json"
        session_settings_path = root / ".agents" / "session_settings.json"
        _write_temp_runtime(root, system=system, host_mcp=host_mcp, tool_names=tool_names)
        argv = _build_argv(binary, model, effort)
        if host_mcp is not None and session_settings_path.is_file() and "--settings" not in argv:
            argv = [*argv, "--settings", str(session_settings_path)]
        process = await asyncio.create_subprocess_exec(
            *argv,
            cwd=root,
            env=child_environment(),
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
            payload = json.dumps(
                {"event": "user", "message": {"content": text}}, ensure_ascii=False
            )
            process.stdin.write((payload + "\n").encode("utf-8"))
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
                    raise AntigravityError("Antigravity CLI 返回了无效的流式消息。") from exc
                if not isinstance(message, dict):
                    raise AntigravityError("Antigravity CLI 返回了无效的消息结构。")
                for event in reducer.consume(message):
                    if event["type"] == "react_completed":
                        terminal = event
                    else:
                        yield event
            if await process.wait() != 0 or terminal is None:
                raise AntigravityError(
                    "Antigravity CLI 启动或执行失败，请在终端运行 agy 检查登录与网络状态。"
                )
            yield terminal
        finally:
            if pending:
                pending.cancel()
                await asyncio.gather(pending, return_exceptions=True)
            await _stop(process)
            with contextlib.suppress(OSError):
                mcp_cfg_path.unlink(missing_ok=True)
                session_settings_path.unlink(missing_ok=True)
