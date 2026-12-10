"""Runtime-side auto-verification salvage for final-answer guard deadlocks.

When the model keeps emitting plain-text final answers that a
verification guard rejects (e.g. the language-mismatch guard: python
edits were never verified by pytest / ruff / py_compile), the ReAct loop
previously hard-stopped with ``guard_impasse`` after three rejections —
even when the missing check is a cheap, side-effect-free command the
runtime can execute itself. This module builds a synthetic
``exec_shell`` step for those cases so the loop runs the check through
its normal dispatch instead of deadlocking on a satisfiable guard.

Only python ``py_compile`` is auto-executed today: it is pure syntax
verification, requires no dependencies, and cannot mutate the
workspace. It runs through the ``run_tests`` skill (registered in every
executor surface) with an explicit command, rather than ``exec_shell``
— the headless CLI registry has no shell tool, so an ``exec_shell``
salvage would deadlock there. Other languages / verifiers still
require the model to act.
"""

from __future__ import annotations

import json
import logging
import os
import re
import shlex
import sys
from pathlib import Path

from runtime.core.cerebrum.react_types import ReActStep

_logger = logging.getLogger(__name__)

# Guard labels whose rejection can be satisfied by a runtime-side check.
# - ``language-verification guard``: syntax-check recent .py edits via ``py_compile``.
# - ``red-verification guard``: re-run the latest safe verifier command (e.g. ``pytest``)
#   after the model edited code subsequent to the red run and forgot to re-verify.
_AUTO_VERIFY_GUARD_LABELS: frozenset[str] = frozenset(
    {
        "language-verification guard",
        "red-verification guard",
    }
)

_UNSAFE_SHELL_CONTROL_RE = re.compile(r"(?:&&|\|\||[;|><`\r\n]|\$\()")
_DIRECT_VERIFIER_BINS: frozenset[str] = frozenset(
    {
        "pytest",
        "ruff",
        "mypy",
        "flake8",
        "tsc",
        "eslint",
        "vitest",
        "jest",
    }
)
_PYTHON_MOD_VERIFIERS: frozenset[str] = frozenset(
    {
        "pytest",
        "unittest",
        "ruff",
        "mypy",
        "py_compile",
    }
)
_SHELL_COMMAND_TOOLS: frozenset[str] = frozenset(
    {
        "exec_shell",
        "shell_command",
        "bash",
        "run_tests",
        "run_checks",
        "verify",
    }
)


def _recent_python_write_paths(steps: list[ReActStep]) -> list[str]:
    """Return unique .py paths written in the guard's recent-write window."""
    from runtime.core.cerebrum._react_parsing_core import _is_code_write_step
    from runtime.core.cerebrum.react_verification_guards import (
        _LANG_MISMATCH_LOOKBACK,
        _action_path,
    )

    window = steps[-_LANG_MISMATCH_LOOKBACK:] if steps else []
    paths: list[str] = []
    seen: set[str] = set()
    for step in window:
        if not _is_code_write_step(step):
            continue
        path = _action_path(step)
        if not path or path in seen:
            continue
        seen.add(path)
        if path.lower().endswith(".py"):
            paths.append(path)
    return paths


def _build_py_compile_step(
    paths: list[str],
    *,
    iteration: int,
    cwd: str,
) -> ReActStep:
    """Build a synthetic ``run_tests`` step running ``py_compile``."""
    command = f"{shlex.quote(sys.executable)} -m py_compile " + " ".join(
        shlex.quote(path) for path in paths
    )
    action = f"run_tests({json.dumps({'command': command, 'cwd': cwd}, ensure_ascii=False)})"
    return ReActStep(
        iteration=iteration,
        thought=(
            "[runtime auto-verification] The final answer was rejected because python "
            f"edits ({', '.join(paths)}) were never verified by a matching verifier. "
            "Running py_compile directly to satisfy the language-verification guard."
        ),
        public_update="[runtime] 自动执行缺失的 python 语法验证 (py_compile)。",
        action=action,
        actions=[action],
    )


def _is_safe_reverify_command(command: str) -> bool:
    """Return True only for single non-destructive verifier commands."""
    raw = (command or "").strip()
    if not raw or len(raw) > 512:
        return False
    if _UNSAFE_SHELL_CONTROL_RE.search(raw):
        return False
    try:
        tokens = shlex.split(raw, posix=(os.name != "nt"))
    except ValueError:
        try:
            tokens = shlex.split(raw, posix=True)
        except ValueError:
            return False
    if not tokens:
        return False
    cleaned = [tok.strip("\"'") for tok in tokens if tok.strip("\"'")]
    if not cleaned:
        return False

    def _bin_name(tok: str) -> str:
        name = Path(tok.replace("\\", "/")).name.lower()
        return name[:-4] if name.endswith(".exe") else name

    first = _bin_name(cleaned[0])
    if first in _DIRECT_VERIFIER_BINS:
        return True
    if first in {"python", "python3", "py"}:
        return (
            len(cleaned) >= 3 and cleaned[1] == "-m" and cleaned[2].lower() in _PYTHON_MOD_VERIFIERS
        )
    if first == "uv" and len(cleaned) >= 3 and cleaned[1].lower() == "run":
        sub = _bin_name(cleaned[2])
        if sub in _DIRECT_VERIFIER_BINS:
            return True
        if sub in {"python", "python3", "py"}:
            return (
                len(cleaned) >= 5
                and cleaned[3] == "-m"
                and cleaned[4].lower() in _PYTHON_MOD_VERIFIERS
            )
    if first in {"npm", "pnpm", "yarn", "bun"}:
        return len(cleaned) >= 2 and cleaned[1].lower() in {"test", "typecheck"}
    if first == "cargo":
        return len(cleaned) >= 2 and cleaned[1].lower() in {"test", "check"}
    if first == "go":
        return len(cleaned) >= 2 and cleaned[1].lower() == "test"
    return False


def _latest_red_verification_command(steps: list[ReActStep]) -> str | None:
    """Return the latest safe verifier command when edits landed after a red run."""
    if not steps:
        return None
    if any("[runtime auto-verification]" in (s.thought or "") for s in steps[-2:]):
        return None

    from runtime.core.cerebrum.react_parsing import (
        _has_code_verification,
        _is_code_write_step,
        _parse_action,
    )

    last_verify_idx = -1
    for idx in range(len(steps) - 1, -1, -1):
        if _has_code_verification([steps[idx]]):
            last_verify_idx = idx
            break
    if last_verify_idx < 0:
        return None

    last_write_idx = -1
    for idx in range(len(steps) - 1, -1, -1):
        if _is_code_write_step(steps[idx]):
            last_write_idx = idx
            break
    if last_write_idx <= last_verify_idx:
        return None

    verify_step = steps[last_verify_idx]
    candidates = list(
        reversed(verify_step.actions or ([verify_step.action] if verify_step.action else []))
    )
    for action_str in candidates:
        parsed = _parse_action(action_str)
        if parsed is None:
            continue
        name, args = parsed
        if name not in _SHELL_COMMAND_TOOLS or not isinstance(args, dict):
            continue
        cmd = str(args.get("command") or args.get("cmd") or "").strip()
        if _is_safe_reverify_command(cmd):
            return cmd
    return None


def _build_reverify_step(
    command: str,
    *,
    iteration: int,
    cwd: str,
) -> ReActStep:
    """Build a synthetic ``run_tests`` step re-running ``command``."""
    action = f"run_tests({json.dumps({'command': command, 'cwd': cwd}, ensure_ascii=False)})"
    return ReActStep(
        iteration=iteration,
        thought=(
            "[runtime auto-verification] Code edits landed after the last failing "
            f"verification run ({command}), and the model attempted to finish without "
            "re-running it. Re-running the verifier directly."
        ),
        public_update="[runtime] 检测到修改后尚未重跑验证，自动重新执行验证命令。",
        action=action,
        actions=[action],
    )


def _try_auto_verification_salvage(
    label: str,
    steps: list[ReActStep],
    *,
    iteration: int,
    cwd: str | None = None,
) -> ReActStep | None:
    """Return a runtime-executed verification step, or ``None``.

    ``None`` means either the guard has no cheap runtime-side remedy
    (the loop should keep its existing hard-stop behaviour) or there is
    nothing verifiable in the recent window.
    """
    if label not in _AUTO_VERIFY_GUARD_LABELS:
        return None
    if not cwd:
        return None
    if label == "red-verification guard":
        command = _latest_red_verification_command(steps)
        if not command:
            return None
        step = _build_reverify_step(command, iteration=iteration, cwd=cwd)
        _logger.info(
            "react_auto_verify: salvaging %s by re-running %s",
            label,
            command,
        )
        return step
    paths = _recent_python_write_paths(steps)
    if not paths:
        return None
    step = _build_py_compile_step(paths, iteration=iteration, cwd=cwd)
    _logger.info(
        "react_auto_verify: salvaging %s with py_compile on %s",
        label,
        ", ".join(paths),
    )
    return step
