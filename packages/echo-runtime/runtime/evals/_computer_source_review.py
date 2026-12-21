"""A separate, explicitly assisted arm of the local topic-transfer trial.

A supplied step is a UI answer, never an instruction to the model or an
override for an existing plan. Replay needs the unmodified question as well.
"""

from __future__ import annotations

from typing import Any


class SourceRequired(RuntimeError):
    """The composer is waiting. No task has been submitted."""

    def __init__(self, question: dict[str, Any]) -> None:
        super().__init__("source_selection_required")
        self.question = question


def _options(question: dict[str, Any]) -> list[int]:
    rows = question.get("items")
    ids = question.get("sources")
    target = question.get("target")
    if (
        question.get("reason") != "source_selection_required"
        or question.get("executed") is not False
        or question.get("ok") is not False
        or question.get("dependency_mode") != "draft"
        or "steps" in question
        or "inferred_inputs" in question
        or not isinstance(rows, list)
        or not 3 <= len(rows) <= 12
        or type(target) is not int
        or not 3 <= target <= len(rows)
        or not isinstance(ids, list)
        or not 2 <= len(ids) <= 6
        or any(type(i) is not int or not 1 <= i < target for i in ids)
        or len(set(ids)) != len(ids)
    ):
        raise ValueError("invalid source question")
    for i, row in enumerate(rows, 1):
        if (
            not isinstance(row, dict)
            or set(row) != {"file", "requires"}
            or not isinstance(row["file"], str)
        ):
            raise ValueError("invalid material row")
        deps = row["requires"]
        if i == target:
            if deps is not None:
                raise ValueError("preselected input")
        elif (
            not isinstance(deps, list)
            or any(type(d) is not int or not 1 <= d < i for d in deps)
            or len(set(deps)) != len(deps)
        ):
            raise ValueError("invalid inputs")
    return sorted(ids)


def reviewed_plan(question: dict[str, Any], step: int) -> dict[str, Any]:
    """Reconstruct what must be visible after choosing exactly one input."""
    if type(step) is not int or step not in _options(question):
        raise ValueError("source is not a candidate")
    draft = {k: v for k, v in question.items() if k not in ("reason", "items", "target", "sources")}
    steps = [
        {"file": s["file"], "requires": [step] if s["requires"] is None else list(s["requires"])}
        for s in question["items"]
    ]
    return dict(draft, ok=True, steps=steps)


def answer_source(prompt: Any, question: dict[str, Any], step: int) -> dict[str, Any]:
    candidates = _options(question)
    if type(step) is int and step == 0:
        raise SourceRequired(question)
    result = reviewed_plan(question, step)
    file = result["steps"][step - 1]["file"]
    if len(candidates) == 2:
        buttons = prompt.get_by_role("button")
        chosen = buttons.nth(candidates.index(step))
        if not chosen.inner_text().startswith("使用 " + file):
            raise ValueError("source label changed")
        chosen.press("Enter")
    else:
        fields = prompt.get_by_role("checkbox")
        if fields.count() != len(candidates) or any(r.is_checked() for r in fields.all()):
            raise ValueError("unexpected material choices")
        for field, n in zip(fields.all(), candidates, strict=True):
            if result["steps"][n - 1]["file"] not in field.locator("..").inner_text():
                raise ValueError("source label changed")
        chosen_field = fields.nth(candidates.index(step))
        chosen_field.press("Space")
        if not chosen_field.is_checked():
            raise ValueError("source not checked")
        prompt.get_by_role("button", name="使用所选 1 份", exact=True).press("Enter")
    return result
