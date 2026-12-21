"""Persistent registry and handshake probe for user-configured ACP agents."""

from __future__ import annotations

import asyncio
import contextlib
import json
import os
import re
import shutil
import sys
import time
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any

from runtime.execution.acp_capabilities import AcpWorkspaceCapabilities
from runtime.execution.acp_client import AcpClient, AcpError
from runtime.safety.env_scrub import scrub_credential_env

_ENGINE_ID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{1,47}$")
_ENV_KEY_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
_DISALLOWED_ENV_KEYS = frozenset(
    {
        "LD_PRELOAD",
        "LD_LIBRARY_PATH",
        "DYLD_INSERT_LIBRARIES",
        "DYLD_LIBRARY_PATH",
        "PYTHONHOME",
    }
)
_MASK_SENTINEL = "***"


class CustomAcpValidationError(ValueError):
    """Raised when a custom ACP engine specification fails validation."""


def _clean_str_tuple(raw: Any, *, max_items: int = 64, max_len: int = 160) -> tuple[str, ...]:
    if not isinstance(raw, (list, tuple)):
        return ()
    out: list[str] = []
    seen: set[str] = set()
    for item in raw:
        val = str(item or "").strip()
        if not val or len(val) > max_len or any(c in val for c in "\0\r\n"):
            continue
        if val not in seen:
            seen.add(val)
            out.append(val)
        if len(out) >= max_items:
            break
    return tuple(out)


def classify_acp_error(engine_name: str, detail: str) -> tuple[str, str]:
    """Map raw ACP subprocess/transport errors into (error_code, actionable_message)."""
    lowered = str(detail or "").lower()
    if any(
        term in lowered
        for term in (
            "未找到可执行",
            "executable not found",
            "no such file",
            "enoent",
            "filenotfound",
        )
    ):
        return (
            "executable_not_found",
            f"未找到 {engine_name} 可执行程序，请检查 HUB 中配置的可执行路径或将其加入系统 PATH。",
        )
    if any(
        term in lowered
        for term in (
            "401",
            "403",
            "unauthorized",
            "authentication",
            "invalid api key",
            "invalid_api_key",
            "not logged in",
            "login required",
            "credential",
            "未登录",
            "鉴权",
        )
    ):
        return (
            "auth_required",
            f"{engine_name} 鉴权失败或未登录，请检查该引擎所需的 API Key / 环境变量或本机登录状态。",
        )
    if any(
        term in lowered
        for term in ("402", "429", "rate limit", "rate_limit", "quota", "balance", "insufficient")
    ):
        return (
            "quota_or_rate_limit",
            f"{engine_name} 请求限流或额度不足，请检查配额或稍后重试。",
        )
    if any(term in lowered for term in ("timeout", "timed out", "超时")):
        return (
            "timeout",
            f"{engine_name} 响应或握手超时，请检查本地进程启动参数或网络连接后重试。",
        )
    if any(term in lowered for term in ("json", "method not found", "invalid params", "protocol")):
        return (
            "protocol_error",
            f"{engine_name} ACP JSON-RPC 协议交互异常，请确认其支持标准 ACP stdio 模式。",
        )
    if any(term in lowered for term in ("exited", "closed", "eof")):
        return (
            "process_exited",
            f"{engine_name} 子进程意外退出，请展开诊断日志或检查启动命令与环境变量。",
        )
    return (
        "acp_error",
        f"{engine_name} 执行失败：{str(detail or '').strip()[:240] or '未知错误'}",
    )


@dataclass(frozen=True, slots=True)
class CustomAcpEngine:
    """Configuration for a user-registered ACP JSON-RPC stdio agent."""

    id: str
    name: str
    command: str
    args: tuple[str, ...] = ()
    env: dict[str, str] = field(default_factory=dict)
    default_model: str = "auto"
    description: str = ""
    preset: str = "custom"
    enabled: bool = True
    supports_vision: bool = True
    allow_fs: bool = False
    allow_terminal: bool = False
    discovered_models: tuple[str, ...] = ()
    discovered_efforts: tuple[str, ...] = ()

    def validated(self) -> CustomAcpEngine:
        clean_id = str(self.id or "").strip().lower()
        if not _ENGINE_ID_RE.fullmatch(clean_id):
            raise CustomAcpValidationError(
                "引擎 ID 需为 2-48 位小写字母、数字、连字符或下划线（如 claude-code）。"
            )
        clean_name = str(self.name or "").strip()
        if not clean_name or len(clean_name) > 80:
            raise CustomAcpValidationError("引擎名称不能为空且不能超过 80 个字符。")
        clean_cmd = str(self.command or "").strip()
        if not clean_cmd or len(clean_cmd) > 512 or any(c in clean_cmd for c in "\0\r\n"):
            raise CustomAcpValidationError("启动命令格式无效。")
        clean_args: list[str] = []
        if len(self.args) > 64:
            raise CustomAcpValidationError("启动参数数量不能超过 64 个。")
        for raw_arg in self.args:
            arg = str(raw_arg)
            if any(c in arg for c in "\0\r\n") or len(arg) > 1024:
                raise CustomAcpValidationError("启动参数包含非法控制字符或过长。")
            clean_args.append(arg)
        clean_env: dict[str, str] = {}
        for k, v in (self.env or {}).items():
            key = str(k).strip()
            if not _ENV_KEY_RE.fullmatch(key) or key.upper() in _DISALLOWED_ENV_KEYS:
                raise CustomAcpValidationError(f"环境变量名不被允许: {key}")
            val = str(v)
            if "\0" in val or len(val) > 8192:
                raise CustomAcpValidationError(f"环境变量值无效: {key}")
            clean_env[key] = val
        clean_model = str(self.default_model or "auto").strip() or "auto"
        if any(c in clean_model for c in "\0\r\n") or len(clean_model) > 160:
            raise CustomAcpValidationError("默认模型名称无效。")
        clean_preset = str(self.preset or "custom").strip().lower() or "custom"
        clean_desc = str(self.description or "").strip()[:300]
        return CustomAcpEngine(
            id=clean_id,
            name=clean_name,
            command=clean_cmd,
            args=tuple(clean_args),
            env=clean_env,
            default_model=clean_model,
            description=clean_desc,
            preset=clean_preset,
            enabled=bool(self.enabled),
            supports_vision=bool(self.supports_vision),
            allow_fs=bool(self.allow_fs),
            allow_terminal=bool(self.allow_terminal),
            discovered_models=_clean_str_tuple(self.discovered_models, max_items=64),
            discovered_efforts=_clean_str_tuple(self.discovered_efforts, max_items=16),
        )

    def to_storage_dict(self) -> dict[str, Any]:
        raw = asdict(self)
        raw["args"] = list(self.args)
        raw["discovered_models"] = list(self.discovered_models)
        raw["discovered_efforts"] = list(self.discovered_efforts)
        return raw

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> CustomAcpEngine:
        raw_args = data.get("args") or []
        if not isinstance(raw_args, (list, tuple)):
            raise CustomAcpValidationError("args 必须为字符串数组。")
        raw_env = data.get("env") or {}
        if not isinstance(raw_env, dict):
            raise CustomAcpValidationError("env 必须为键值对对象。")
        return cls(
            id=str(data.get("id") or ""),
            name=str(data.get("name") or ""),
            command=str(data.get("command") or ""),
            args=tuple(str(item) for item in raw_args),
            env={str(k): str(v) for k, v in raw_env.items()},
            default_model=str(data.get("default_model") or "auto"),
            description=str(data.get("description") or ""),
            preset=str(data.get("preset") or "custom"),
            enabled=bool(data.get("enabled", True)),
            supports_vision=bool(data.get("supports_vision", True)),
            allow_fs=bool(data.get("allow_fs", False)),
            allow_terminal=bool(data.get("allow_terminal", False)),
            discovered_models=_clean_str_tuple(data.get("discovered_models"), max_items=64),
            discovered_efforts=_clean_str_tuple(data.get("discovered_efforts"), max_items=16),
        ).validated()


def default_registry_path() -> Path:
    configured = os.environ.get("ECHO_ACP_ENGINES_PATH", "").strip()
    if configured:
        return Path(configured).expanduser().resolve()
    from runtime.platform.process.paths import app_paths

    return app_paths().data_dir / "engines" / "acp_engines.json"


def resolve_engine_executable(command: str) -> str | None:
    cmd = str(command or "").strip()
    if not cmd:
        return None
    if "/" in cmd or "\\" in cmd or cmd.startswith("."):
        path = Path(cmd).expanduser()
        return str(path.resolve()) if path.is_file() else None
    return shutil.which(cmd)


def build_engine_env(engine: CustomAcpEngine) -> dict[str, str]:
    return scrub_credential_env(dict(engine.env))


def inspect_engine_readiness(engine: CustomAcpEngine) -> dict[str, Any]:
    local_ok = os.environ.get("ECHO_DEPLOYMENT_MODE", "local").strip().lower() == "local"
    if not local_ok:
        return {"available": False, "executable_path": None, "reason": "仅本机模式可用"}
    if not engine.enabled:
        return {"available": False, "executable_path": None, "reason": "已在 HUB 禁用"}
    resolved = resolve_engine_executable(engine.command)
    if not resolved:
        return {
            "available": False,
            "executable_path": None,
            "reason": f"未在本机找到可执行文件: {engine.command}",
        }
    return {"available": True, "executable_path": resolved, "reason": None}


def custom_acp_presets() -> list[dict[str, Any]]:
    return [
        {
            "preset": "claude-code",
            "id": "claude-code-acp",
            "name": "Claude Code (ACP)",
            "command": "claude-agent-acp",
            "args": [],
            "default_model": "auto",
            "supports_vision": True,
            "allow_fs": False,
            "allow_terminal": False,
            "description": "Anthropic Claude Code 官方 ACP 适配器（由 Echo 管理工具与权限）",
        },
        {
            "preset": "qwen-code",
            "id": "qwen-code-acp",
            "name": "Qwen Code (ACP)",
            "command": "qwen",
            "args": ["--acp"],
            "default_model": "auto",
            "supports_vision": True,
            "allow_fs": False,
            "allow_terminal": False,
            "description": "阿里通义千问 Qwen Code CLI · 原生 ACP 模式",
        },
        {
            "preset": "kimi-code",
            "id": "kimi-code-acp",
            "name": "Kimi Code (ACP)",
            "command": "kimi",
            "args": ["acp"],
            "default_model": "auto",
            "supports_vision": True,
            "allow_fs": False,
            "allow_terminal": False,
            "description": "月之暗面 Kimi Code CLI · 原生 ACP 模式",
        },
        {
            "preset": "pi",
            "id": "pi-acp",
            "name": "Pi (ACP)",
            "command": "pi-acp",
            "args": [],
            "default_model": "auto",
            "supports_vision": True,
            "allow_fs": False,
            "allow_terminal": False,
            "description": "开源编程 Agent Pi 的标准 ACP 适配器",
        },
        {
            "preset": "zcode",
            "id": "zcode-acp",
            "name": "ZCode (ACP)",
            "command": "zcode-acp",
            "args": [],
            "default_model": "auto",
            "supports_vision": True,
            "allow_fs": False,
            "allow_terminal": False,
            "description": "ZCode 无头编程智能体 ACP 桥接服务",
        },
        {
            "preset": "hermes",
            "id": "hermes-acp",
            "name": "Hermes Agent (ACP)",
            "command": "hermes",
            "args": ["acp"],
            "default_model": "auto",
            "supports_vision": True,
            "allow_fs": False,
            "allow_terminal": False,
            "description": "Nous Research 自主进化 Agent · 原生 ACP 模式",
        },
        {
            "preset": "opencode-v2",
            "id": "opencode-v2-acp",
            "name": "OpenCode v2 (ACP)",
            "command": "opencode",
            "args": ["acp"],
            "default_model": "auto",
            "supports_vision": True,
            "allow_fs": False,
            "allow_terminal": False,
            "description": "OpenCode v2 原生 ACP 模式 · 支持 Google AI Ultra 独立额度（Gemini 4）",
        },
        {
            "preset": "minimax-code",
            "id": "minimax-code-acp",
            "name": "MiniMax Code (ACP)",
            "command": "mcode",
            "args": ["acp"],
            "default_model": "auto",
            "supports_vision": True,
            "allow_fs": False,
            "allow_terminal": False,
            "description": "MiniMax Code (mcode) 开源编码智能体 · 原生 ACP 模式",
        },
        {
            "preset": "echo-acp",
            "id": "echo-acp-local",
            "name": "Echo AI (Self ACP)",
            "command": sys.executable,
            "args": ["-m", "runtime.cli", "acp", "--permission-mode", "default"],
            "default_model": "auto",
            "supports_vision": True,
            "allow_fs": False,
            "allow_terminal": False,
            "description": "本机 Echo AI 标准 ACP 服务端实例",
        },
    ]


class CustomAcpRegistry:
    """Thread-safe atomic JSON store for custom ACP engine definitions."""

    def __init__(self, path: str | Path | None = None) -> None:
        self._explicit_path = Path(path).expanduser().resolve() if path is not None else None

    @property
    def path(self) -> Path:
        return self._explicit_path or default_registry_path()

    def _read_raw(self) -> list[CustomAcpEngine]:
        target = self.path
        if not target.is_file():
            return []
        try:
            payload = json.loads(target.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return []
        entries = payload.get("engines") if isinstance(payload, dict) else payload
        if not isinstance(entries, list):
            return []
        engines: list[CustomAcpEngine] = []
        for item in entries:
            if isinstance(item, dict):
                try:
                    engines.append(CustomAcpEngine.from_dict(item))
                except CustomAcpValidationError:
                    continue
        return engines

    def _write_raw(self, engines: list[CustomAcpEngine]) -> None:
        target = self.path
        target.parent.mkdir(parents=True, exist_ok=True)
        tmp = target.with_suffix(".tmp")
        body = json.dumps(
            {"version": 1, "engines": [item.to_storage_dict() for item in engines]},
            ensure_ascii=False,
            indent=2,
        )
        tmp.write_text(body, encoding="utf-8")
        tmp.replace(target)

    def list_engines(self) -> list[CustomAcpEngine]:
        return self._read_raw()

    def get(self, engine_id: str) -> CustomAcpEngine | None:
        target_id = str(engine_id or "").strip().lower()
        for item in self._read_raw():
            if item.id == target_id:
                return item
        return None

    def upsert(
        self,
        engine: CustomAcpEngine,
        *,
        preserve_masked_env: bool = True,
    ) -> CustomAcpEngine:
        clean = engine.validated()
        existing = self._read_raw()
        prior = next((item for item in existing if item.id == clean.id), None)
        if prior is not None:
            merged_env = dict(clean.env)
            if preserve_masked_env and clean.env:
                merged_env = {
                    k: (prior.env[k] if v == _MASK_SENTINEL and k in prior.env else v)
                    for k, v in clean.env.items()
                }
            models = clean.discovered_models or prior.discovered_models
            efforts = clean.discovered_efforts or prior.discovered_efforts
            clean = CustomAcpEngine(
                id=clean.id,
                name=clean.name,
                command=clean.command,
                args=clean.args,
                env=merged_env,
                default_model=clean.default_model,
                description=clean.description,
                preset=clean.preset,
                enabled=clean.enabled,
                supports_vision=clean.supports_vision,
                allow_fs=clean.allow_fs,
                allow_terminal=clean.allow_terminal,
                discovered_models=models,
                discovered_efforts=efforts,
            ).validated()
        updated = [item for item in existing if item.id != clean.id]
        updated.append(clean)
        updated.sort(key=lambda item: item.id)
        self._write_raw(updated)
        return clean

    def delete(self, engine_id: str) -> bool:
        target_id = str(engine_id or "").strip().lower()
        existing = self._read_raw()
        remaining = [item for item in existing if item.id != target_id]
        if len(remaining) == len(existing):
            return False
        self._write_raw(remaining)
        return True

    @staticmethod
    def public_dict(engine: CustomAcpEngine) -> dict[str, Any]:
        readiness = inspect_engine_readiness(engine)
        return {
            "id": engine.id,
            "name": engine.name,
            "command": engine.command,
            "args": list(engine.args),
            "env_keys": sorted(engine.env.keys()),
            "env_masked": {key: _MASK_SENTINEL for key in sorted(engine.env)},
            "default_model": engine.default_model,
            "description": engine.description,
            "preset": engine.preset,
            "enabled": engine.enabled,
            "supports_vision": engine.supports_vision,
            "allow_fs": engine.allow_fs,
            "allow_terminal": engine.allow_terminal,
            "discovered_models": list(engine.discovered_models),
            "discovered_efforts": list(engine.discovered_efforts),
            "available": readiness["available"],
            "executable_path": readiness["executable_path"],
            "reason": readiness["reason"],
        }


def _extract_probe_config_options(config_options: Any) -> tuple[list[str], list[str]]:
    models: list[str] = []
    efforts: list[str] = []
    if not isinstance(config_options, list):
        return models, efforts
    for opt in config_options:
        if not isinstance(opt, dict):
            continue
        opt_id = str(opt.get("id") or "").strip()
        raw_options = opt.get("options") or ()
        if opt_id == "model" and isinstance(raw_options, list):
            for entry in raw_options:
                if not isinstance(entry, dict):
                    continue
                if isinstance(entry.get("value"), str) and entry["value"].strip():
                    models.append(entry["value"].strip())
                nested = entry.get("options")
                if isinstance(nested, list):
                    for sub in nested:
                        if (
                            isinstance(sub, dict)
                            and isinstance(sub.get("value"), str)
                            and sub["value"].strip()
                        ):
                            models.append(sub["value"].strip())
        elif opt_id == "reasoning_effort" and isinstance(raw_options, list):
            for entry in raw_options:
                if (
                    isinstance(entry, dict)
                    and isinstance(entry.get("value"), str)
                    and entry["value"].strip()
                ):
                    efforts.append(entry["value"].strip())
    return list(_clean_str_tuple(models, max_items=64)), list(
        _clean_str_tuple(efforts, max_items=16)
    )


async def probe_custom_acp_engine(
    engine: CustomAcpEngine,
    *,
    timeout: float = 12.0,
    cwd: Path | None = None,
) -> dict[str, Any]:
    """Launch ``engine`` briefly, execute ACP ``initialize``, and report capabilities."""
    if os.environ.get("ECHO_DEPLOYMENT_MODE", "local").strip().lower() != "local":
        return {
            "ok": False,
            "error_code": "local_only",
            "error": "自定义 ACP 引擎探测仅支持本机模式。",
            "raw_detail": None,
        }
    exe = resolve_engine_executable(engine.command)
    if not exe:
        err_code, msg = classify_acp_error(engine.name, f"executable not found: {engine.command}")
        return {
            "ok": False,
            "error_code": err_code,
            "error": msg,
            "raw_detail": f"executable not found: {engine.command}",
        }
    probe_cwd = (cwd or Path.cwd()).resolve()
    caps = (
        AcpWorkspaceCapabilities(
            probe_cwd, allow_fs=engine.allow_fs, allow_terminal=engine.allow_terminal
        )
        if (engine.allow_fs or engine.allow_terminal)
        else None
    )
    started = time.monotonic()
    client = AcpClient(
        [exe, *engine.args],
        cwd=probe_cwd,
        env=build_engine_env(engine),
        capabilities=caps,
        request_timeout=timeout,
    )
    try:
        async with client:
            result = await asyncio.wait_for(
                client.initialize(client_name="echo-ai", client_version="1.0.0"),
                timeout=timeout,
            )
            discovered_models: list[str] = []
            discovered_efforts: list[str] = []
            with contextlib.suppress(TimeoutError, AcpError, OSError):
                sess = await asyncio.wait_for(
                    client.new_session(cwd=probe_cwd, mcp_servers=[]),
                    timeout=min(timeout, 6.0),
                )
                discovered_models, discovered_efforts = _extract_probe_config_options(
                    sess.get("configOptions")
                )
                sid = str(sess.get("sessionId") or "").strip()
                if sid:
                    await client.close_session(sid)
            return {
                "ok": True,
                "latency_ms": int((time.monotonic() - started) * 1000),
                "protocol_version": result.get("protocolVersion"),
                "agent_info": result.get("agentInfo") or {},
                "agent_capabilities": result.get("agentCapabilities") or {},
                "discovered_models": discovered_models,
                "discovered_efforts": discovered_efforts,
                "error_code": None,
                "error": None,
                "raw_detail": None,
            }
    except (TimeoutError, AcpError, OSError) as exc:
        raw_detail = (str(exc) or exc.__class__.__name__)[:1500]
        err_code, friendly = classify_acp_error(engine.name, raw_detail)
        return {
            "ok": False,
            "latency_ms": int((time.monotonic() - started) * 1000),
            "error_code": err_code,
            "error": friendly,
            "raw_detail": raw_detail,
        }


__all__ = [
    "CustomAcpEngine",
    "CustomAcpRegistry",
    "CustomAcpValidationError",
    "build_engine_env",
    "classify_acp_error",
    "custom_acp_presets",
    "default_registry_path",
    "inspect_engine_readiness",
    "probe_custom_acp_engine",
    "resolve_engine_executable",
]
