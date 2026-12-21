"""Store-managed ACP execution engines (Claude Code, Qwen Code, Kimi Code, Pi, ZCode, Hermes, MiniMax Code, OpenCode v2).

Single source of truth for npm package metadata, CLI entrypoints, ACP flags,
and bridging installed store packages directly into Echo's custom ACP runtime.
"""

from __future__ import annotations

import os
import shutil
from dataclasses import dataclass, field
from pathlib import Path
from typing import TYPE_CHECKING, Literal

if TYPE_CHECKING:
    from runtime.execution.acp_custom_registry import CustomAcpEngine


@dataclass(frozen=True, slots=True)
class ManagedAcpSpec:
    id: str
    name: str
    package: str
    version: str
    license: str
    homepage: str
    bin_names: tuple[str, ...]
    entrypoints: tuple[str, ...]
    acp_args: tuple[str, ...]
    env_var: str
    description: str
    omit_optional: bool = False
    extra_dependencies: dict[str, str] = field(default_factory=dict)
    prepend_node_bin_path: bool = False
    delivery: Literal["npm", "github_release"] = "npm"
    github_repo: str = ""


MANAGED_ACP_SPECS: dict[str, ManagedAcpSpec] = {
    "claude-code": ManagedAcpSpec(
        id="claude-code",
        name="Claude Code",
        package="@agentclientprotocol/claude-agent-acp",
        version="0.113.0",
        license="Apache-2.0",
        homepage="https://github.com/agentclientprotocol/claude-agent-acp",
        bin_names=("claude-agent-acp", "claude-code-acp"),
        entrypoints=("dist/index.js",),
        acp_args=(),
        env_var="ECHO_CLAUDE_ACP_BIN",
        description="Anthropic Claude Code 官方 ACP 引擎，基于 Claude Agent SDK",
        omit_optional=False,
    ),
    "qwen-code": ManagedAcpSpec(
        id="qwen-code",
        name="Qwen Code",
        package="@qwen-code/qwen-code",
        version="0.28.6",
        license="Apache-2.0",
        homepage="https://github.com/QwenLM/qwen-code",
        bin_names=("qwen",),
        entrypoints=("cli-entry.js",),
        acp_args=("--acp",),
        env_var="ECHO_QWEN_CODE_BIN",
        description="阿里通义千问官方编码 CLI · 原生 ACP 协议",
        omit_optional=True,
    ),
    "kimi-code": ManagedAcpSpec(
        id="kimi-code",
        name="Kimi Code",
        package="@moonshot-ai/kimi-code",
        version="2.8.1",
        license="MIT",
        homepage="https://github.com/MoonshotAI/kimi-code",
        bin_names=("kimi",),
        entrypoints=("dist/main.mjs",),
        acp_args=("acp",),
        env_var="ECHO_KIMI_CODE_BIN",
        description="月之暗面 Kimi Code CLI · 原生 ACP 协议",
        omit_optional=True,
    ),
    "pi": ManagedAcpSpec(
        id="pi",
        name="Pi",
        package="pi-acp",
        version="0.0.36",
        license="MIT",
        homepage="https://github.com/svkozak/pi-acp",
        bin_names=("pi-acp",),
        entrypoints=("dist/index.js",),
        acp_args=(),
        env_var="ECHO_PI_ACP_BIN",
        description="极简开源编程 Agent (Pi) · 内置 pi-acp，支持 Google AI Ultra 独立额度与多平台登录",
        omit_optional=False,
        extra_dependencies={"@mariozechner/pi-coding-agent": "^0.73.1"},
        prepend_node_bin_path=True,
    ),
    "zcode": ManagedAcpSpec(
        id="zcode",
        name="ZCode",
        package="zcode-acp-server",
        version="0.94.1",
        license="Apache-2.0",
        homepage="https://github.com/william0wang/zcode-acp",
        bin_names=("zcode-acp", "zcode-acp-server"),
        entrypoints=("dist/cli.js",),
        acp_args=(),
        env_var="ECHO_ZCODE_ACP_BIN",
        description="ZCode 编程智能体 · 标准 ACP 服务端桥接",
        omit_optional=False,
    ),
    "hermes": ManagedAcpSpec(
        id="hermes",
        name="Hermes Agent",
        package="hermes-agent",
        version="1.0.2",
        license="MIT",
        homepage="https://github.com/NousResearch/hermes-agent",
        bin_names=("hermes", "hermes-agent"),
        entrypoints=("bin/hermes.js",),
        acp_args=("acp",),
        env_var="ECHO_HERMES_BIN",
        description="Nous Research 自主进化智能体 · 支持 Google AI Ultra 独立额度与 ACP 协议接入",
        omit_optional=False,
    ),
    "minimax-code": ManagedAcpSpec(
        id="minimax-code",
        name="MiniMax Code",
        package="@minimax-ai/code",
        version="0.8.8",
        license="MIT",
        homepage="https://github.com/MiniMax-AI/minimax-code",
        bin_names=("mcode",),
        entrypoints=("cli.js",),
        acp_args=("acp",),
        env_var="ECHO_MINIMAX_CODE_BIN",
        description="MiniMax 官方开源编码智能体 (mcode) · 原生 ACP 协议，支持 Coding Plan 与 MINIMAX_API_KEY",
        omit_optional=False,
    ),
    "opencode-v2": ManagedAcpSpec(
        id="opencode-v2",
        name="OpenCode v2",
        package="",
        version="2.5.1",
        license="MIT",
        homepage="https://opencode.ai",
        bin_names=(),
        entrypoints=("opencode.exe", "opencode"),
        acp_args=("acp",),
        env_var="ECHO_OPENCODE_V2_BIN",
        description="OpenCode v2 原生 ACP 引擎 · 支持 Google AI Ultra 独立额度（Gemini 4）与多平台 OAuth",
        omit_optional=False,
        delivery="github_release",
        github_repo="anomalyco/opencode",
    ),
}


def resolve_managed_acp_executable(engine_id: str) -> str | None:
    """Resolve the active store-installed, env-configured, or system executable."""
    spec = MANAGED_ACP_SPECS.get(engine_id)
    if spec is None:
        return None
    from .store import engines_strict, installed_executable

    if store_exe := installed_executable(engine_id):
        return store_exe
    configured = os.environ.get(spec.env_var, "").strip()
    if configured:
        candidate = Path(configured).expanduser()
        if candidate.is_file():
            return str(candidate.resolve())
        if resolved := shutil.which(configured):
            return resolved
    if engines_strict():
        return None
    for name in spec.bin_names:
        if os.name == "nt" and (
            found := (shutil.which(f"{name}.cmd") or shutil.which(f"{name}.exe"))
        ):
            return found
        if found := shutil.which(name):
            return found
    return None


def _find_node_bin_dir(entrypoint: Path) -> Path | None:
    for parent in entrypoint.parents[:5]:
        candidate = parent / "node_modules" / ".bin"
        if candidate.is_dir():
            return candidate
    return None


def build_managed_acp_custom_engine(engine_id: str) -> CustomAcpEngine | None:
    """Build a CustomAcpEngine descriptor when the managed ACP binary is present."""
    spec = MANAGED_ACP_SPECS.get(engine_id)
    if spec is None:
        return None
    exe = resolve_managed_acp_executable(engine_id)
    if not exe:
        return None

    from runtime.execution.acp_custom_registry import CustomAcpEngine

    from .acp_account import resolve_runtime_env
    from .node_runtime import node_executable

    exe_path = Path(exe)
    env: dict[str, str] = {
        key: value for key, value in resolve_runtime_env(engine_id).items() if key != "PATH"
    }
    if spec.prepend_node_bin_path and (bin_dir := _find_node_bin_dir(exe_path)) is not None:
        current_path = os.environ.get("PATH", "")
        env["PATH"] = f"{bin_dir}{os.pathsep}{current_path}" if current_path else str(bin_dir)

    if exe_path.suffix.lower() in {".js", ".mjs", ".cjs"}:
        node = node_executable() or "node"
        command = node
        args = (str(exe_path), *spec.acp_args)
    else:
        command = str(exe_path)
        args = spec.acp_args

    return CustomAcpEngine(
        id=spec.id,
        name=spec.name,
        command=command,
        args=args,
        env=env,
        default_model="auto",
        description=spec.description,
        preset=spec.id,
        enabled=True,
        supports_vision=True,
        allow_fs=False,
        allow_terminal=False,
    )


def resolved_managed_acp_entries() -> list[CustomAcpEngine]:
    """Return runnable CustomAcpEngine entries for all installed/available managed ACP engines."""
    entries: list[CustomAcpEngine] = []
    for engine_id in MANAGED_ACP_SPECS:
        if entry := build_managed_acp_custom_engine(engine_id):
            entries.append(entry)
    return entries


__all__ = [
    "MANAGED_ACP_SPECS",
    "ManagedAcpSpec",
    "build_managed_acp_custom_engine",
    "resolve_managed_acp_executable",
    "resolved_managed_acp_entries",
]
