"""Independent fixture constraints for the chat-to-Win32 transfer test.

Only the order of the declared outputs is for the planner to choose. Never
modify the lab's inputs, button layouts, expected bytes or file dependencies
to suit a model response. No arbitrary task or user window is accepted.
"""

from __future__ import annotations

import hashlib
import tempfile
from dataclasses import replace
from pathlib import Path
from typing import Any

from runtime.execution.misc.desktop_request import desktop_request
from runtime.execution.misc.desktop_rows import IMPORT_TABLES

from ._computer_win32_rows import (
    declaration,
    expected_conditions,
    review_checks,
    tabular_assignment,
)
from ._computer_win32_workflow import Assignment


def _roles(base: Assignment) -> dict[str, str]:
    result: dict[str, str] = {}
    for title, labels in base.buttons.items():
        types = {name.rsplit(".", 1)[1].upper() for s in labels if (name := base.commands.get(s))}
        if len(types) != 1:
            raise ValueError("unexpected fixture type")
        ext = types.pop()
        if ext in result:
            raise ValueError("duplicate fixture owner")
        result[ext] = title
    return result


def _brief(base: Assignment) -> str:
    body = base.instructions.split("\n", 1)[1]
    return body.rsplit("\n", 1)[0] if base.table_dialogs else body


def reviewed_assignment(base: Assignment, text: str) -> Assignment:
    """Verify the exact prompt again *inside* the isolated desktop."""
    request = desktop_request(text)
    if not request or request.resume or set(request.paths) != set(base.expected):
        raise ValueError("reviewed manifest changed")
    order = request.paths
    if any(
        order.index(src) >= order.index(dst)
        for dst, inputs in base.sources.items()
        for src in inputs
    ):
        raise ValueError("reviewed order invalid")
    roles = _roles(base)
    kinds = dict.fromkeys(name.rsplit(".", 1)[1].upper() for name in order)
    line = "使用窗口" + "，".join(f"「{roles[key]}」负责 {key}" for key in kinds) + "。"
    instructions = line + "\n" + _brief(base)
    if base.table_dialogs:
        instructions += "\n" + IMPORT_TABLES[0]
    expected = "在已打开的 Windows 窗口中创建下列文件：" + "、".join(order) + "。\n" + instructions
    job = replace(
        base, presented=order, instructions=instructions, reviewed_rows=bool(base.row_variant)
    )
    if job.reviewed_rows:
        expected += declaration(job)
    if (
        text != expected
        or request.instructions != instructions
        or request.table_dialogs != base.table_dialogs
        or request.conditions() != expected_conditions(job)
    ):
        raise ValueError("reviewed instructions changed")
    return job


def verify_review(base: Assignment, evidence: dict[str, Any]) -> str:
    """Compare every direct input before authorising this *fixture* job."""
    text = evidence["submitted_payload"]["text"]
    assigned = reviewed_assignment(base, text)
    check_evidence(assigned, evidence, _brief(base))
    if assigned.reviewed_rows:
        check_reviewed_rows(assigned, evidence)
    return text


def check_reviewed_rows(base: Assignment, evidence: dict[str, Any]) -> None:
    text = evidence["submitted_payload"]["text"]
    response = evidence["route"]
    submitted = desktop_request(text)
    if (
        not submitted
        or response.get("desktop_row_checks") != submitted.comparisons()
        or response.get("desktop_table_dialogs", False) is not base.table_dialogs
        or response.get("desktop_outputs") != len(base.expected)
        or response.get("preferred_tools", [])[:1] != ["computer_use_loop"]
    ):
        raise ValueError("reviewed comparisons changed")


def check_evidence(assigned: Assignment, evidence: dict[str, Any], goal: str) -> None:
    """Check the actual plan, not merely the final order of the output names."""
    text = evidence["submitted_payload"]["text"]
    plan = evidence["draft"]
    if (
        plan.get("executed") is not False
        or plan.get("ok") is not True
        or type(plan.get("model_calls")) is not int
        or not 1 <= plan["model_calls"] <= 3
        or evidence.get("confirmed_unsent_draft") is not True
        or evidence["input"] != {"allow_model": True, "goal": goal}
        or evidence["route"]["goal"] != text
        or evidence.get("template_sha256") != hashlib.sha256(text.encode()).hexdigest()
        or any(v for k, v in evidence["submitted_payload"].items() if k != "text")
    ):
        raise ValueError("unexpected preview")
    steps = plan["steps"]
    if tuple(s["file"] for s in steps) != assigned.presented:
        raise ValueError("reviewed filenames changed")
    for i, step in enumerate(steps):
        deps = step["requires"]
        required = sorted(
            assigned.presented.index(src) + 1 for src in assigned.sources[step["file"]]
        )
        if (
            set(step) != {"file", "requires"}
            or not isinstance(deps, list)
            or any(type(j) is not int or not 1 <= j <= i for j in deps)
            or deps != required
        ):
            raise ValueError("reviewed dependency mismatch")


def compose_trial(
    target: str,
    router: Any,
    model: str,
    seed: int,
    extended: bool,
    compound: bool,
    pictures: Path,
    *,
    purpose: bool = False,
    discover: bool = False,
    return_table: bool = False,
    split_batches: bool = False,
    select_inputs: bool = False,
    subject_rows: int = 0,
    subject_count: int = 2,
    source_step: int = 0,
    row_test: str = "",
    table_dialogs: bool = False,
    review_after: tuple[int, ...] = (),
    import_after: int = 0,
    restart_review: bool = False,
    width: int = 1040,
) -> dict[str, Any]:
    from ._computer_chat import isolated_home
    from ._computer_composer import build_composer, review_files
    from ._computer_goal_handoff import objective, trial_receipt
    from ._computer_host import _automation_registry
    from ._computer_win32_workflow import assignment

    if row_test and (
        compound
        or not extended
        or (row_test == "swap-final" and not return_table)
        or (
            purpose
            and not (
                table_dialogs
                and (row_test in ("valid", "swap-final") or (split_batches and row_test == "swap"))
            )
        )
    ):
        raise ValueError("expected a complete table challenge")
    if (select_inputs or subject_rows) and (not purpose or import_after or row_test != "valid"):
        raise ValueError("selected inputs require reviewed tables")
    if split_batches and (not purpose or import_after or row_test not in ("valid", "swap")):
        raise ValueError("split batches require reviewed inputs")
    if return_table and (not purpose or import_after):
        raise ValueError("a return export requires an approved table plan and one final input")
    if source_step and (
        not subject_rows
        or type(source_step) is not int
        or not subject_count < source_step <= 2 * subject_count
    ):
        raise ValueError("an assisted transfer must name one of the converted tables")
    if discover and not purpose:
        raise ValueError("inspection needs a goal-only challenge")
    challenge = (
        objective(
            seed,
            extended,
            table_dialogs=table_dialogs,
            discover=discover,
            return_table=return_table,
            split_batches=split_batches,
            select_inputs=select_inputs,
            subject_rows=subject_rows,
            subject_count=subject_count,
        )
        if purpose
        else None
    )
    checks = None
    if challenge:
        goal, roles = challenge.goal, challenge.roles
    else:
        job = assignment(seed, varied=True, staged=True, extended=extended, compound=compound)
        if row_test:
            job = tabular_assignment(job, row_test, dialogs=table_dialogs)
            checks = review_checks(job)
        goal, roles = _brief(job), _roles(job)
    assets = build_composer(target)
    pictures.mkdir(parents=True, exist_ok=False)
    with (
        isolated_home(),
        tempfile.TemporaryDirectory(prefix="echo-composer-") as ws,
        _automation_registry(Path(ws), router, model, "openai") as registry,
    ):
        receipt = review_files(
            registry,
            assets,
            goal,
            roles,
            inspection=challenge.inspection if challenge else (),
            source_step=source_step,
            checks=checks,
            table_dialogs=table_dialogs,
            import_after=import_after,
            review_after=review_after,
            restart_review=restart_review,
            evidence=pictures,
            width=width,
        )
    if challenge:
        receipt["expected"] = trial_receipt(
            challenge,
            receipt,
            source_step=source_step,
            review_after=review_after,
            import_after=import_after,
            restart_review=restart_review,
        )
    else:
        verify_review(job, receipt)
    return {"target": target, "viewport_width": width, **receipt}
