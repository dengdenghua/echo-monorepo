"""Internal argparse helpers for the ``echo-ai`` CLI.

Extracted from ``runtime/cli.py`` (pure structural refactor — no logic
changes). Holds the subcommand parser construction, the set of known
commands, and the product-first argv normalization.
"""

from __future__ import annotations

import argparse
from pathlib import Path

from runtime._cli_parser_subcommands import (
    _add_project_run_options as _add_project_run_options,
)
from runtime._cli_parser_subcommands import (
    add_demo_subcommands,
    add_evolution_loop_subcommands,
    add_ops_subcommands,
    add_project_and_data_subcommands,
    add_reflect_ui_migrate_subcommands,
    add_setup_and_skills_subcommands,
    add_workspace_and_bundle_subcommands,
)
from runtime.platform.i18n import _

from . import __version__

_CLI_COMMANDS = frozenset(
    {
        "demo",
        "code",
        "acp",
        "mcp",
        "tour",
        "bugfix-demo",
        "bugfix-demo-v2",
        "reflection-demo",
        "evolution-demo",
        "run",
        "bench",
        "intel",
        "status",
        "quickstart",
        "reflect",
        "ui",
        "migrate",
        "optimize",
        "resume",
        "serve",
        "loop",
        "kg",
        "project",
        "backup",
        "restore",
        "export",
        "wiki",
        "setup",
        "doctor",
        "skills",
        "bb",
        "plugins",
        "guard-health",
        "bundle",
    }
)


def _normalize_cli_argv(argv: list[str]) -> list[str]:
    """Make the product-first path be a coding session.

    ``echo-ai code ...`` remains explicit. If the user omits a
    subcommand, route the remaining arguments to ``code`` while preserving
    global flags such as ``--no-color`` and ``--lang``.
    """

    if not argv or any(token in {"-h", "--help", "--version"} for token in argv):
        return argv

    idx = 0
    while idx < len(argv):
        token = argv[idx]
        if token in _CLI_COMMANDS:
            return argv
        if token == "--no-color":
            idx += 1
            continue
        if token == "--lang":
            idx += 2
            continue
        if token.startswith("--lang="):
            idx += 1
            continue
        return [*argv[:idx], "code", *argv[idx:]]
    return argv


def _add_acp_parser(sub: argparse._SubParsersAction[argparse.ArgumentParser]) -> None:
    acpp = sub.add_parser(
        "acp",
        help="Start Echo AI as a standard ACP (Agent Client Protocol) JSON-RPC stdio server.",
    )
    acpp.add_argument(
        "--cwd", type=Path, default=None, help="default workspace root (default: current directory)"
    )
    acpp.add_argument("--model", default=None, help="default model name")
    acpp.add_argument(
        "--permission-mode",
        choices=["default", "bypassPermissions", "plan"],
        default="default",
        help="tool approval policy for ACP sessions",
    )
    acpp.add_argument(
        "--sessions-dir",
        type=Path,
        default=None,
        help="optional directory to persist ACP sessions for session/load",
    )
    acpp.add_argument("--mock-response", default=None, help=argparse.SUPPRESS)


def _add_code_parser(sub: argparse._SubParsersAction[argparse.ArgumentParser]) -> None:
    codep = sub.add_parser("code", help="Run an agentic coding session.")
    codep.add_argument("prompt", nargs="*", help="coding task prompt; omit to read stdin")
    codep.add_argument(
        "--cwd", type=Path, default=None, help="workspace root (default: current directory)"
    )
    codep.add_argument("--model", default=None, help="model for the selected execution engine")
    codep.add_argument(
        "--engine",
        choices=["auto", "opencode", "codex", "codebuddy", "antigravity", "dsh", "acp", "echo"],
        default="auto",
        help="execution engine (new sessions default to OpenCode)",
    )
    codep.add_argument(
        "--permission-mode",
        choices=["default", "acceptEdits", "bypassPermissions", "plan"],
        default="default",
        help="approval policy for tool use",
    )
    codep.add_argument(
        "--continue",
        dest="continue_session",
        action="store_true",
        help="resume latest coding session",
    )
    codep.add_argument("--resume", default=None, help="resume a specific coding session id")
    codep.add_argument("--print", action="store_true", help="print only the final answer")
    codep.add_argument(
        "--output-format",
        choices=["text", "json", "stream-json"],
        default="text",
        help="output renderer",
    )
    codep.add_argument(
        "--add-dir", action="append", default=[], help="additional readable workspace directory"
    )
    codep.add_argument(
        "--worktree", action="store_true", help="run with Echo sandbox isolation metadata"
    )
    codep.add_argument("--list-sessions", action="store_true", help="list saved coding sessions")
    codep.add_argument(
        "--max-iterations", type=int, default=30, help="native engine iteration limit"
    )
    codep.add_argument(
        "--timeout", type=float, default=900, help="external engine task deadline in seconds"
    )
    codep.add_argument("--max-tokens", type=int, default=50_000)
    codep.add_argument("--max-usd", type=float, default=0.50)
    codep.add_argument(
        "--diff-out",
        type=Path,
        default=None,
        help="write workspace git diff after completion",
    )
    codep.add_argument(
        "--json-report",
        type=Path,
        default=None,
        help="write structured JSON run report to path",
    )
    codep.add_argument(
        "--hooks-config",
        type=Path,
        default=None,
        help="declarative tool-edge hooks JSON config",
    )
    codep.add_argument(
        "--native-loop",
        action="store_true",
        help="force Echo native tool_use agentic loop for engine=echo (default for tool-capable models)",
    )
    codep.add_argument(
        "--react-loop",
        action="store_true",
        help="force legacy ReAct text loop instead of the default native tool_use loop",
    )
    codep.add_argument("--mock-response", default=None, help=argparse.SUPPRESS)


def _add_mcp_parser(sub: argparse._SubParsersAction[argparse.ArgumentParser]) -> None:
    mcpp = sub.add_parser("mcp", help="Manage MCP servers and trust.")
    mcp_sub = mcpp.add_subparsers(dest="mcp_op", required=True)
    mcp_add = mcp_sub.add_parser("add", help="Add an MCP stdio server.")
    mcp_add.add_argument("name", help="server name")
    mcp_add.add_argument(
        "--env", action="append", default=[], help="environment variable KEY=VALUE"
    )
    mcp_add.add_argument(
        "--trust-level", default="custom", choices=["public", "custom", "external"]
    )
    mcp_add.add_argument("--timeout-ms", type=int, default=30_000)
    mcp_add.add_argument("--disabled", action="store_true", help="save disabled")
    mcp_add.add_argument("--trust", action="store_true", help="also mark this server trusted")
    mcp_add.add_argument("server_command", nargs=argparse.REMAINDER, help="-- command args...")
    mcp_list = mcp_sub.add_parser("list", help="List MCP servers.")
    mcp_list.add_argument("--output-format", choices=["text", "json"], default="text")
    mcp_remove = mcp_sub.add_parser("remove", help="Remove an MCP server.")
    mcp_remove.add_argument("name", help="server name")
    mcp_remove.add_argument(
        "--keep-trust", dest="forget_trust", action="store_false", help="keep trust entry"
    )
    mcp_trust = mcp_sub.add_parser("trust", help="Trust an MCP server.")
    mcp_trust.add_argument("name", help="server name")
    mcp_trust.add_argument(
        "--tool", dest="tools", action="append", default=[], help="pin an exposed tool name"
    )
    mcp_trust.add_argument("--note", default="")
    mcp_revoke = mcp_sub.add_parser("revoke", help="Revoke MCP server trust.")
    mcp_revoke.add_argument("name", help="server name")

    mcp_serve = mcp_sub.add_parser("serve", help="Start Tentacle MCP Server (stdio or SSE mode).")
    mcp_serve.add_argument(
        "--stdio", action="store_true", help="Run in stdio mode (for Claude Desktop command)"
    )
    mcp_serve.add_argument(
        "--host",
        default="127.0.0.1",
        help="Host for SSE mode (default: 127.0.0.1; pass 0.0.0.0 to expose on the network)",
    )
    mcp_serve.add_argument(
        "--port", type=int, default=8766, help="Port for SSE mode (default: 8766)"
    )
    mcp_serve.add_argument(
        "--log-level",
        default="warning",
        choices=["debug", "info", "warning", "error"],
        help="Log level",
    )


def _add_run_parser(sub: argparse._SubParsersAction[argparse.ArgumentParser]) -> None:
    runp = sub.add_parser("run", help=_("cli.help.run"))
    runp.add_argument("goal", type=str, help="natural-language goal")
    runp.add_argument("--intent", default="task", help="intent type hint")
    runp.add_argument("--max-tokens", type=int, default=50_000)
    runp.add_argument("--max-usd", type=float, default=0.50)
    runp.add_argument(
        "--planner",
        choices=["static", "llm"],
        default="static",
        help="planning strategy (static=rule-based, llm=LLM-driven)",
    )
    runp.add_argument(
        "--model",
        default="mock/planner",
        help="LLM model (e.g. claude-haiku-4-5-20251001, or mock/X)",
    )
    runp.add_argument(
        "--mock-response",
        default=None,
        help="use MockModelRouter with this literal JSON response",
    )
    runp.add_argument(
        "--journal-file",
        type=Path,
        default=None,
        help="persist all events to a JSON Lines file (append-only)",
    )
    runp.add_argument(
        "--show-cost",
        action="store_true",
        help="print a per-step cost breakdown after execution",
    )
    runp.add_argument(
        "--swarm",
        action="store_true",
        help="dispatch TaskGraph nodes concurrently to multiple Arm workers",
    )
    runp.add_argument(
        "--max-workers",
        type=int,
        default=3,
        help="max concurrent arms when --swarm (default 3)",
    )
    runp.add_argument(
        "--learn-from",
        type=Path,
        default=None,
        help="JSONL journal file · preload LearnedRules into LLMPlanner before planning",
    )
    runp.add_argument(
        "--config",
        type=Path,
        default=None,
        help="YAML config file (overrides planner/budget/immunity/learn when set)",
    )


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="echo-ai",
        description=_("Biomimetic self-evolving agent OS (MVP demo runner)."),
    )
    parser.add_argument("--version", action="version", version=f"echo-ai {__version__}")
    parser.add_argument("--no-color", action="store_true", help="disable ANSI colors")
    parser.add_argument(
        "--lang",
        default="auto",
        choices=["auto", "en", "zh", "zh-CN", "ja", "ko"],
        help=_("cli.help.lang"),
    )

    sub = parser.add_subparsers(dest="command", required=True)

    sub.add_parser("demo", help=_("cli.help.demo"))
    _add_code_parser(sub)
    _add_mcp_parser(sub)
    add_demo_subcommands(sub)
    _add_run_parser(sub)
    add_ops_subcommands(sub)
    add_reflect_ui_migrate_subcommands(sub)
    add_evolution_loop_subcommands(sub)
    add_project_and_data_subcommands(sub)
    add_setup_and_skills_subcommands(sub)
    add_workspace_and_bundle_subcommands(sub)
    _add_acp_parser(sub)
    return parser
