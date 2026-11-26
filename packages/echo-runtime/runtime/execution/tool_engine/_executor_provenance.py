"""Execution provenance and automation-gate helpers for ToolExecutor."""

from __future__ import annotations

from typing import Any

_AUTOMATION_SKILL_GROUPS = frozenset({"browser", "browser_act", "computer"})


def _runtime_automation_gate(skill_id: str) -> tuple[bool, str | None]:
    """Re-check mutable automation opt-outs at dispatch time.

    Registration-time filtering keeps disabled tools out of new prompts. This
    second gate closes the restart window for already-built registries and
    already-running turns: switching automation off takes effect on the very
    next tool call, even though switching it back on still requires rebuilding
    the tool catalog.
    """

    from runtime.execution.all_skills import skill_group

    group = skill_group(skill_id)
    if group not in _AUTOMATION_SKILL_GROUPS:
        return False, group
    from runtime.platform.runtime_policy.capabilities import load as load_capabilities

    return group in load_capabilities().disabled_skill_groups(), group


def _canonical_execution_provenance(
    skill: Any,
    *,
    handler_executed: bool,
    receipt_rewrite_source: str | None = None,
) -> tuple[bool, str]:
    """Classify the exact Skill handler captured for this execution."""

    if not handler_executed:
        return False, receipt_rewrite_source or "handler_not_executed"
    if receipt_rewrite_source is not None:
        return False, receipt_rewrite_source

    tool_name = str(getattr(skill, "skill_id", "") or getattr(skill, "name", ""))
    if tool_name not in {"exec_shell", "format_code", "lint_check", "run_tests"}:
        return False, "registered_noncanonical"

    from runtime.execution.suckers._write_skills_exec import _exec_shell
    from runtime.execution.suckers._write_skills_quality import (
        _format_code,
        _lint_check,
        _run_tests,
    )

    canonical_handlers = {
        "exec_shell": _exec_shell,
        "format_code": _format_code,
        "lint_check": _lint_check,
        "run_tests": _run_tests,
    }
    expected = canonical_handlers.get(tool_name)
    if expected is not None and getattr(skill, "handler", None) is expected:
        return True, "canonical_builtin"
    return False, "registered_noncanonical"
