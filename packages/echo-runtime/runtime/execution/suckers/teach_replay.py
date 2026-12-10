"""Materialization and safe parameterized replay for approved Teach-a-Task skills."""

from __future__ import annotations

import contextlib
import os
import re
from pathlib import Path
from typing import Any

from runtime.platform.credentials.vault_autofill import has_vault_placeholder
from runtime.platform.process.paths import app_paths

_PARAM_PATTERN = re.compile(r"\{\{([a-zA-Z_][a-zA-Z0-9_]{0,48})\}\}")


def _safe_skill_dir_name(skill: dict[str, Any]) -> str:
    raw = str(skill.get("name") or skill.get("id") or "taught-skill").strip()
    cleaned = re.sub(r"[^a-zA-Z0-9._-]+", "-", raw).strip("-.")
    return cleaned[:64] or "taught-skill"


def _forged_skills_root(base_dir: Path | None) -> Path:
    return base_dir if base_dir is not None else (app_paths().data_dir / "forged_skills")


def materialize_taught_skill(
    skill: dict[str, Any],
    *,
    base_dir: Path | None = None,
) -> Path:
    """Write an approved Teach-a-Task recipe to ``forged_skills/<name>/SKILL.md``."""
    skill_dir = _forged_skills_root(base_dir) / _safe_skill_dir_name(skill)
    skill_dir.mkdir(parents=True, exist_ok=True)
    target = skill_dir / "SKILL.md"
    raw_md = str(skill.get("skill_md") or f"# {skill.get('title', 'Taught Skill')}\n")
    approved_md = raw_md.replace("status: quarantined", "status: approved", 1)

    tmp = skill_dir / ".SKILL.md.tmp"
    tmp.write_text(approved_md, encoding="utf-8")
    os.replace(tmp, target)
    return target


def unmaterialize_taught_skill(
    skill: dict[str, Any],
    *,
    base_dir: Path | None = None,
) -> bool:
    """Remove materialized ``SKILL.md`` for a deleted skill if present."""
    mat_raw = str(skill.get("materialized_path") or "").strip()
    removed = False
    candidates: list[Path] = []
    if mat_raw:
        candidates.append(Path(mat_raw))
    candidates.append(_forged_skills_root(base_dir) / _safe_skill_dir_name(skill) / "SKILL.md")

    for target in candidates:
        if target.is_file():
            with contextlib.suppress(OSError):
                target.unlink()
                removed = True
                if target.parent.is_dir() and not any(target.parent.iterdir()):
                    target.parent.rmdir()
    return removed


def _substitute_params(value: str, params: dict[str, Any]) -> str:
    if not value or has_vault_placeholder(value):
        return value

    def _replace(match: re.Match[str]) -> str:
        key = match.group(1)
        return str(params[key]) if key in params else match.group(0)

    return _PARAM_PATTERN.sub(_replace, value)


def _default_browser_dispatch(action: str, step: dict[str, Any]) -> dict[str, Any]:
    from runtime.execution.suckers.browser_skills import (
        _browser_click,
        _browser_extract,
        _browser_navigate,
        _browser_type,
        _browser_wait,
    )

    url = str(step.get("url") or "")
    selector = str(step.get("selector") or "")
    text = str(step.get("value") or "")
    if action == "navigate":
        return _browser_navigate(url=url)
    if action == "click":
        return _browser_click(url=url, selector=selector)
    if action in {"type", "select"}:
        return _browser_type(url=url, selector=selector, text=text)
    if action == "wait":
        return _browser_wait(url=url, selector=selector, timeout_ms=int(step.get("ms") or 500))
    if action == "extract":
        return _browser_extract(url=url, selector=selector or None)
    return {"error": f"unsupported replay action: {action}"}


def replay_taught_skill(
    skill: dict[str, Any],
    *,
    params: dict[str, Any] | None = None,
    dry_run: bool = False,
    browser_call_fn: Any = None,
) -> dict[str, Any]:
    """Replay an approved taught skill with strict quarantine & parameter checks."""
    if str(skill.get("status") or "") != "approved":
        raise PermissionError("taught skill must be approved before replay")

    supplied = dict(params or {})
    required = [str(p) for p in (skill.get("parameters") or []) if str(p).strip()]
    missing = [p for p in required if p not in supplied or str(supplied[p]) == ""]
    if missing and not dry_run:
        raise ValueError(f"missing required parameters: {', '.join(missing)}")

    dispatcher = browser_call_fn or _default_browser_dispatch
    steps = list(skill.get("steps") or [])
    trace: list[dict[str, Any]] = []
    all_ok = True

    for idx, raw_step in enumerate(steps):
        if not isinstance(raw_step, dict):
            continue
        action = str(raw_step.get("action") or "").strip().lower()
        resolved_step = dict(raw_step)
        if "url" in resolved_step and isinstance(resolved_step["url"], str):
            resolved_step["url"] = _substitute_params(resolved_step["url"], supplied)
        if "value" in resolved_step and isinstance(resolved_step["value"], str):
            resolved_step["value"] = _substitute_params(resolved_step["value"], supplied)

        raw_val = str(resolved_step.get("value") or "")
        safe_val_preview = (
            "••••••"
            if (resolved_step.get("redacted") or has_vault_placeholder(raw_val))
            else raw_val[:80]
        )

        if dry_run:
            trace.append(
                {
                    "step_index": idx + 1,
                    "action": action,
                    "url": resolved_step.get("url", ""),
                    "selector": resolved_step.get("selector", ""),
                    "value_preview": safe_val_preview,
                    "status": "planned",
                }
            )
            continue

        result = dispatcher(action, resolved_step)
        err = result.get("error") if isinstance(result, dict) else None
        step_entry = {
            "step_index": idx + 1,
            "action": action,
            "url": resolved_step.get("url", ""),
            "selector": resolved_step.get("selector", ""),
            "value_preview": safe_val_preview,
            "status": "error" if err else "ok",
            "result": result if not isinstance(result, dict) else {k: v for k, v in result.items()},
        }
        trace.append(step_entry)
        if err:
            all_ok = False
            break

    return {
        "ok": all_ok,
        "skill_id": str(skill.get("id") or ""),
        "dry_run": dry_run,
        "missing_parameters": missing,
        "steps_executed": len(trace),
        "trace": trace,
    }


__all__ = [
    "materialize_taught_skill",
    "replay_taught_skill",
    "unmaterialize_taught_skill",
]
