"""Bind an explicit desktop output list to the gateway, then recheck the delivery."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from runtime.core.cerebrum.deliverable_rendering import render_deliverables_section
from runtime.execution.misc.computer_evidence import automation_receipt, has_verified_outcome
from runtime.execution.misc.desktop_request import DesktopRequest, desktop_request
from runtime.execution.suckers.research_intent import host_task
from runtime.platform.process.scope import resolve_execution_scope
from runtime.platform.process.session import current_session

_TOOL = "computer_use_loop"
_PUBLIC = {"public_update", "confirmed_fact", "next_action"}


def _request(goal: str, context: dict[str, Any]) -> DesktopRequest | None:
    task = host_task()
    session = current_session()
    if not task or not session or not task.permissions.writable_roots:
        return None
    instruction = task.authorization_intent or task.goal
    if instruction.strip() != goal.strip():
        return None
    request = desktop_request(instruction, context)
    if not request:
        return None
    root = resolve_execution_scope(session).primary_write
    if (
        not root
        or not Path(root).is_absolute()
        or not all(task.permissions.allows_write(Path(root) / name) for name in request.paths)
    ):
        return None
    return request


def resume_update(goal: str) -> str:
    """A fixed statement of intent. It never reports success or a window change."""
    return (
        "I will verify the saved files and original windows."
        if goal.isascii()
        else "我会先核对已保存的文件和原窗口。"
    )


def _resume_digest(job: DesktopRequest, goal: str, saved: int) -> str:
    from runtime.execution.suckers.research_contract import fingerprint

    return fingerprint([goal, job.instructions, job.conditions(), saved])


def request_digest(request: Any) -> str:
    from runtime.execution.suckers.research_contract import fingerprint

    try:
        return fingerprint(request.model_dump(mode="json"))
    except (AttributeError, ValueError, TypeError):
        return ""


def first_desktop_tools(
    goal: str,
    context: dict[str, Any],
    specs: list[Any],
    *,
    inspected: bool = False,
    registry: Any = None,
    on_resume: Callable[[str], None] | None = None,
) -> list[Any]:
    """Only the active host may bind an explicit declaration. No added tools."""
    tool = next((s for s in specs if s.name == _TOOL), None)
    if not tool:
        return specs
    job = _request(goal, context)
    source = tool.input_schema
    props = source.get("properties", {})
    if (
        not job
        or not {"expected", "goal"} <= props.keys()
        or ("resume" in props) != job.resume
        or set(source.get("required", [])) - _PUBLIC - {"resume", "expected", "goal"}
    ):
        return specs
    # The model chooses whether to act. The exact instruction and the
    # names come from the user, before policy, audit or execution.
    saved = 0
    if job.resume:
        from runtime.execution.suckers.computer_workflow_resume import saved_desktop_count

        saved = saved_desktop_count(registry, job)
    params = {k: v for k, v in props.items() if k in _PUBLIC or (k == "resume" and not saved)}
    required = [k for k in source.get("required", []) if k in params]
    if job.resume and not saved and "resume" not in required:
        required.append("resume")
    if (
        saved
        and on_resume
        and "public_update" in params
        and set(required) <= {"public_update"}
        and params["public_update"].get("type") == "string"
        and not params["public_update"].get("enum")
    ):
        # A checkpoint is only a hint until its owner, files and controls are
        # validated at execution. The model cannot insert paths or actions
        # via a progress field or choose an alternative recovery target.
        on_resume(_resume_digest(job, goal, saved))
        params = {}
        required = []
    schema = {**source, "properties": params, "required": required}
    if saved and not params:
        schema = {"type": "object", "properties": {}, "additionalProperties": False}
    description = (
        "Run the user's multi-file workflow in the named open Windows apps. "
        f"The host supplies the exact instructions and all {len(job.paths)} output names. "
        "This includes checking open windows, planning dependencies, observing controls, "
        "verifying files and reporting live progress for each output. "
        "Do not send goal, filenames, expected, paths or actions."
    )
    if saved:
        from runtime.execution.misc.desktop_intent import (
            requests_desktop_refocus,
            requests_table_rebuild,
        )

        focus = (
            "The user's request to refocus the original window is handled inside this call after identity checks. "
            if requests_desktop_refocus(goal)
            else "If focus has moved, this call stops for the user. "
        )
        action = (
            "One call rechecks the saved files and original window, reimports only the missing reviewed inputs, then pauses. "
            if requests_table_rebuild(goal)
            else "One call rechecks the checkpoint, saved files and windows, then continues the remaining outputs. "
        )
        description = (
            f"Resume the interrupted desktop task. Saved progress: {saved} of {len(job.paths)} files. "
            + action
            + focus
            + (
                "The host supplies progress. Call once with empty arguments {}."
                if not params
                else "The host binds the original task. Send only a short progress update, without paths or actions."
            )
        )
    elif job.resume:
        description += " Use resume='last' to resume only a verified checkpoint."
    selected = [tool.model_copy(update={"input_schema": schema, "description": description})]
    if not (job.resume or inspected):
        for candidate in specs:
            if candidate.name == "computer_list_windows":
                selected.append(
                    candidate.model_copy(
                        update={
                            "description": "Optional preflight. Check only the windows named by the user. The desktop workflow checks them again."
                        }
                    )
                )
    return [*selected, *(s for s in specs if s.name == "ask_user")]


def bind_desktop_call(
    call: Any, goal: str, context: dict[str, Any], *, registry: Any = None, resume_digest: str = ""
) -> Any:
    """A model cannot replace the file list or steer a continuation into a new job."""
    if call.name != _TOOL or set(call.input) - _PUBLIC - {"resume"}:
        return call
    job = _request(goal, context)
    if not job:
        return call
    if resume_digest and (not job.resume or call.input):
        return call
    args = {**call.input, "goal": job.instructions, "expected": job.conditions()}
    if job.resume and "resume" not in call.input:
        from runtime.execution.suckers.computer_workflow_resume import saved_desktop_count

        saved = saved_desktop_count(registry, job)
        if not saved or (resume_digest and _resume_digest(job, goal, saved) != resume_digest):
            return call
        args["resume"] = "last"
        if resume_digest:
            args["public_update"] = resume_update(goal)
    elif ({"resume": "last"} if job.resume else {}) != {
        k: v for k, v in call.input.items() if k not in _PUBLIC
    }:
        return call
    return call.model_copy(update={"input": args})


@dataclass
class TableStart:
    """One native decision about a literal, already scoped Windows table task."""

    scope: str
    request: str
    proposed: str = ""
    bound: str = ""
    ended: bool = False

    def finish(self, calls: list[Any], final: Any) -> None:
        from ._form_answer import complete_selection

        self.proposed = ""
        if not self.ended and complete_selection(calls, final):
            call = calls[0]
            if call.name == _TOOL and call.input == {} and not call.arguments_error:
                self.proposed = request_digest(call)
        self.ended = True

    def _same(self, ctx: Any) -> bool:
        return bool(
            not ctx._round_timed_out
            and not ctx._round_redirected
            and not ctx._automation_steered
            and self.request
            and self.request == request_digest(ctx.req)
            and self.scope == _start_scope(ctx)
            and len(ctx.round_tool_calls) == 1
        )

    def bind(self, ctx: Any) -> bool:
        if not self.proposed or not self._same(ctx):
            return False
        call = ctx.round_tool_calls[0]
        if self.bound or request_digest(call) != self.proposed:
            return False
        goal = ctx.intent.normalized_goal
        progress = (
            "I will check the specified windows and the dependencies between the tables."
            if goal.isascii()
            else "我会先核对指定窗口和各表之间的依赖。"
        )
        proposal = call.model_copy(update={"input": {"public_update": progress}})
        bound = bind_desktop_call(proposal, goal, ctx._intent_user_context)
        if bound is proposal:
            return False
        ctx.round_tool_calls[0] = bound
        # The native progress gate consumes this one host-authored note
        # before execution. Bind the exact two remaining execution arguments.
        dispatched = bound.model_copy(
            update={"input": {k: bound.input[k] for k in ("goal", "expected")}}
        )
        self.bound = request_digest(dispatched)
        return bool(self.bound)

    def prepared(self, ctx: Any) -> bool:
        return bool(
            self.bound and self._same(ctx) and self.bound == request_digest(ctx.round_tool_calls[0])
        )


def _start_scope(ctx: Any) -> str:
    from runtime.execution.suckers.research_contract import fingerprint

    goal = ctx.intent.normalized_goal
    session, task = current_session(), host_task()
    if not session or not task or not goal or goal != (ctx.intent.raw or "").strip():
        return ""
    job = _request(goal, ctx._intent_user_context)
    if (
        not job
        or job.resume
        or not (job.table_dialogs and job.inspection_windows and job.row_matches)
    ):
        return ""
    return fingerprint(
        [
            goal,
            job.instructions,
            job.conditions(),
            str(resolve_execution_scope(session).primary_write),
            session.actor,
            session.thread_id or session.conversation_id,
            task.tenant_id,
            task.actor_id,
            task.thread_id,
            task.task_id,
        ]
    )


def select_table_start(ctx: Any, note: Any) -> TableStart | None:
    """The model can choose or decline. Retain the entire user declaration.

    This projection is limited to one offered tool before any inspection or
    interaction. Keep the turn contracts, explicit profile and workspace
    messages. Omit only the builder's persona and automatic recall for this
    no-argument decision. Never remove an identical user-provided message.
    """
    req = ctx.req
    if (
        ctx.round_i
        or ctx._selection_retry
        or ctx._completed_tool_count
        or ctx._desktop_inspected
        or ctx._code_change_task
        or ctx._todo_protocol_required
        or len(req.tools) != 1
        or req.tools[0].name != _TOOL
        or not req.messages
        or req.messages[-1].role != "user"
        or req.messages[-1].content != ctx.intent.normalized_goal
        or any(m.role != "system" for m in req.messages[:-1])
        or sum(m is note for m in req.messages) != 1
    ):
        return None
    tool = req.tools[0]
    schema = tool.input_schema
    props = schema.get("properties", {})
    if not (
        set(props) == {"public_update"}
        and schema.get("required") == ["public_update"]
        and props["public_update"].get("type") == "string"
        and not props["public_update"].get("enum")
        and (scope := _start_scope(ctx))
    ):
        return None
    select = note.model_copy(
        update={
            "content": (
                "The user specified Windows files and their checks. If authorized and safe, call computer_use_loop once with {}. The host supplies the inputs. Otherwise decline."
            )
        }
    )
    omit = {id(m) for m in ctx._selector_extras}
    messages = [
        select if m is note else m for m in req.messages if m.role != "system" or id(m) not in omit
    ]
    empty = tool.model_copy(
        update={
            "description": "Start the scoped Windows file workflow. No arguments.",
            "input_schema": {"type": "object", "properties": {}, "additionalProperties": False},
        }
    )
    ctx._active_tool_specs = [empty]
    ctx.req = req.model_copy(
        update={
            "messages": messages,
            "tools": ctx._active_tool_specs,
            "enable_thinking": False,
            "max_tokens": 384,
            "require_tool_use": False,
            "reasoning_effort": "off",
            "thinking_budget": 0,
            "temperature": 0.0,
        }
    )
    ctx._desktop_request_digest = request_digest(ctx.req)
    if not ctx._desktop_request_digest:
        ctx._selection_lost = True
    return TableStart(scope, ctx._desktop_request_digest)


def repeated_desktop_choice(calls: list[Any], specs: list[Any]) -> bool:
    """A repeated progress-only choice may be discarded, never executed in part."""
    if len(calls) < 2:
        return False
    spec = next((s for s in specs if s.name == _TOOL), None)
    if not spec:
        return False
    fields = set(spec.input_schema.get("properties", {}))
    # An explicit checkpoint, another action or any proposed file arguments
    # are not progress. Leave those batches for the usual hard rejection.
    return fields <= _PUBLIC and all(
        call.name == _TOOL
        and not getattr(call, "arguments_error", None)
        and isinstance(call.input, dict)
        and call.input.keys() <= fields
        and all(isinstance(value, str) for value in call.input.values())
        for call in calls
    )


def projected_desktop_batch(
    calls: list[Any],
    specs: list[Any],
    goal: str,
    context: dict[str, Any],
    *,
    registry: Any = None,
    resume_digest: str = "",
) -> bool:
    """Validate the restricted request before restoring its host-owned arguments."""
    if len(calls) != 1:
        return False
    call = calls[0]
    spec = next((s for s in specs if s.name == call.name), None)
    if not spec or getattr(call, "arguments_error", None) or not isinstance(call.input, dict):
        return False
    if set(call.input) - spec.input_schema.get("properties", {}).keys():
        return False
    if call.name in ("ask_user", "computer_list_windows"):
        return True
    bound = bind_desktop_call(call, goal, context, registry=registry, resume_digest=resume_digest)
    if bound is call:
        return False
    calls[0] = bound
    return True


def verified_desktop_answer(
    goal: str, context: dict[str, Any], args: dict[str, Any], output: Any, session: Any
) -> str:
    """Link only the files whose current contents match the entire receipt."""
    from runtime.execution.suckers.computer_workflow import FileWorkflow
    from runtime.execution.suckers.research_contract import ResearchStop

    job = desktop_request(goal, context)
    if not job:
        return ""
    if (
        job != _request(goal, context)
        or args.get("goal") != job.instructions
        or args.get("expected") != job.conditions()
        or args.get("resume") != ("last" if job.resume else None)
        or not has_verified_outcome(_TOOL, output)
    ):
        raise ResearchStop("desktop_receipt_mismatch", "verification_failed")
    scope = resolve_execution_scope(session)
    root = scope.primary_write
    if not root or not Path(root).is_absolute():
        raise ResearchStop("report_location_unavailable", "verification_failed")
    receipt = automation_receipt(output)
    details = receipt["verification"]["details"]
    files = details["files"]
    try:
        if len(files) != len(job.paths):
            raise ValueError("unexpected file count")
        confirmed = {record["id"]: record["sha256"] for record in files}
        folder = Path(root).resolve(strict=True)
        paths = [folder / name for name in job.paths]
        if any(not scope.allows_read(path) or not scope.allows_write(path) for path in paths):
            raise ValueError("output out of scope")
        flow = FileWorkflow.bind(job.conditions(), folder, confirmed=confirmed)
        current = flow.observe()
        if not current.verified:
            raise ValueError("unverified files")
        observed = {item["id"]: item for item in current.details["files"]}
        matched = 0
        for record in files:
            now = observed[record["id"]]
            if any(now[k] != record[k] for k in ("target", "sha256", "bytes")):
                raise ValueError("output changed")
            if ("matched_rows" in now) != ("matched_rows" in record) or now.get(
                "matched_rows"
            ) != record.get("matched_rows"):
                raise ValueError("row verification changed")
            matched += now.get("matched_rows", 0)
        links = render_deliverables_section(paths)
    except (KeyError, TypeError, ValueError, OSError, RuntimeError) as exc:
        raise ResearchStop("desktop_output_changed", "verification_failed") from exc
    count = len(paths)
    summary = (
        f"已核验 {count} 份文件，交付前重新读取的内容与操作结束时一致。"
        if any("\u4e00" <= c <= "\u9fff" for c in job.instructions)
        else f"Verified all {count} files. Their contents still match the completed desktop task."
    )
    if job.row_matches:
        checks = len(job.row_matches)
        summary += (
            f"已按指定列逐行核对 {checks} 份目标文件，共核对 {matched} 行。"
            if any("\u4e00" <= c <= "\u9fff" for c in job.instructions)
            else f" Compared {matched} rows across {checks} destination {'file' if checks == 1 else 'files'} using the requested columns."
        )
    return summary + "\n\n" + links
