"""Offer one bounded native choice for a user-declared dependent form."""

from __future__ import annotations

from typing import Any

from runtime.execution.misc.computer_evidence import automation_receipt, verified_browser_evidence
from runtime.execution.misc.form_request import form_declared, form_request, matches_form
from runtime.platform.models.llm import Message

_TOOL = "browser_verified_task"


def declared(intent: Any) -> bool:
    return any(form_declared(getattr(intent, k, "") or "") for k in ("raw", "normalized_goal"))


def _request(intent: Any) -> dict[str, Any] | None:
    original = (getattr(intent, "raw", "") or "").strip()
    from runtime.execution.suckers.research_intent import host_task

    task = host_task()
    if task and (task.authorization_intent or task.goal).strip() != original:
        return None
    if original != (getattr(intent, "normalized_goal", "") or "").strip():
        return None
    return form_request(original)


def form_tools(ctx: Any, specs: list[Any]) -> list[Any]:
    """A model may select the existing tool. No values or targets needed for this decision."""
    if (
        ctx.round_i
        or ctx._completed_tool_count
        or ctx._automation_steered
        or ctx._code_change_task
        or ctx._turn_orchestrator is not None
        or not _request(ctx.intent)
    ):
        return []
    tool = next((s for s in specs if s.name == _TOOL), None)
    if (
        tool is None
        or not {"url", "form", "expected"} <= tool.input_schema.get("properties", {}).keys()
    ):
        return []
    return [
        tool.model_copy(
            update={
                "description": "Fill the requested dependent fields in the browser and submit once. The host supplies the user's exact URL, fields, button and expected receipt. Call with {} only.",
                "input_schema": {"type": "object", "properties": {}, "additionalProperties": False},
            }
        )
    ]


def selection_messages() -> list[Message]:
    return [
        Message(
            role="system",
            content="Select the form tool with empty arguments or decline. Do not supply any data or actions.",
        ),
        Message(
            role="user",
            content="Fill my form in dependency order in the browser and submit it once. Verify the receipt.",
        ),
    ]


def complete_selection(calls: list[Any], result: Any) -> bool:
    if len(calls) != 1 or getattr(result, "finish_reason", None) not in (
        "stop",
        "completed",
        "tool_use",
        "tool_calls",
        "end_turn",
    ):
        return False
    reported = getattr(result, "tool_calls", None)
    return not reported or reported == calls


def bind_form(ctx: Any) -> bool:
    calls = ctx.round_tool_calls
    request = _request(ctx.intent)
    if (
        not ctx._form_complete
        or not request
        or len(calls) != 1
        or ctx._automation_steered
        or ctx._round_redirected
        or ctx._round_timed_out
    ):
        return False
    call = calls[0]
    if (
        call.name != _TOOL
        or getattr(call, "arguments_error", None)
        or not isinstance(call.input, dict)
        or call.input
    ):
        return False
    calls[0] = call.model_copy(update={"input": request})
    return True


def _download_link(session: Any, expected: dict[str, Any], receipt: dict[str, Any]) -> str:
    from pathlib import Path

    from runtime.core.cerebrum.deliverable_rendering import render_deliverables_section
    from runtime.execution.suckers.computer_outcome import bind_outcome
    from runtime.platform.process.scope import resolve_execution_scope

    try:
        details = receipt["verification"]["details"]
        digest = details["sha256"]
        scope = resolve_execution_scope(session)
        if not scope.primary_write or not Path(scope.primary_write).is_absolute() or not digest:
            return ""
        root = Path(scope.primary_write).resolve(strict=True)
        path = root / expected["path"]
        if not scope.allows_read(path) or not scope.allows_write(path):
            return ""
        probe = bind_outcome("", expected, root, _confirmed_digest=digest)
        if probe is None:
            return ""
        current = probe.observe()
        checks = details.get("checks")
        # The download probe counted the reads needed to see a stable
        # file. They are evidence about that step, not about its contents.
        if (
            not current.verified
            or type(checks) is not int
            or checks < 2
            or {**current.details, "checks": checks} != details
        ):
            return ""
        return render_deliverables_section([path])
    except (KeyError, ValueError, TypeError, RuntimeError, OSError):
        return ""


def form_answer(ctx: Any) -> str:
    """Check the bound data again. A partial write or stale banner is never a receipt."""
    request = _request(ctx.intent)
    if (
        not request
        or len(ctx.round_tool_calls) != 1
        or len(ctx.tool_result_blocks) != 1
        or ctx._completed_tool_count != 1
        or ctx._automation_steered
        or ctx._external_cancellation_seen
        or ctx.tool_result_blocks[0].get("is_error")
        or ctx.round_tool_calls[0].name != _TOOL
        or not matches_form(request, ctx.round_tool_calls[0].input)
    ):
        return ""
    receipt = automation_receipt(ctx.tool_result_blocks[0].get("content"))
    evidence = verified_browser_evidence(request, receipt)
    count = len(request["form"]["fields"])
    download = request["expected"]["kind"] == "file"
    if (
        not {"submit", "verify", "download" if download else "confirmation"} <= evidence
        or ctx._browser_required_evidence - evidence
    ):
        return ""
    links = ""
    if download:
        link = _download_link(ctx._session_obj, request["expected"], receipt)
        if not link:
            return ""
        links = "\n\n" + link
    zh = ctx.intent.raw.strip().startswith("在")
    if zh:
        end = "已核验新下载的文件。" if download else "已核对页面上的新回执。"
        return f"已填写并核对 {count} 项，只提交了 1 次。{end}{links}"
    end = "Verified the new download." if download else "Verified the new confirmation on the page."
    return f"Checked {count} fields and submitted once. {end}{links}"
