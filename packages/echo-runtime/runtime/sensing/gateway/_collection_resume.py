"""One native continuation reference, bound to an exact server-side checkpoint.

The model gets no page text, paths, private handles, approval codes or history.
It can decline. Selecting 'last' never grants permission or confirms a review.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING, Any

from runtime.execution.misc.computer_evidence import RESEARCH_TOOLS
from runtime.execution.misc.desktop_intent import previous_research_goal
from runtime.execution.misc.report_review_intent import report_confirmation
from runtime.execution.suckers.research_contract import fingerprint
from runtime.platform.models.llm import Message

from ._desktop_answer import request_digest
from ._form_answer import complete_selection

if TYPE_CHECKING:
    from ._tool_bridge_loop_context import _NativeLoopContext


@dataclass
class SavedChoice:
    tool: str
    stamp: str
    binding: str
    request: str
    complete_call: str | None = None

    def finish(self, calls: list[Any], final: Any) -> None:
        # A second terminal event, a truncated stream or an inconsistent
        # final call must not be repaired from text.
        if self.complete_call is not None or not complete_selection(calls, final):
            self.complete_call = ""
            return
        self.complete_call = request_digest(calls[0])


def _registry(ctx: _NativeLoopContext) -> Any:
    return getattr(getattr(ctx.stack, "executor", None), "registry", None)


def _binding(ctx: _NativeLoopContext, tool: str) -> tuple[str, str] | None:
    from runtime.execution.suckers.research_skills import resume_stamp

    from ._research_answer import _PROGRESS_ARGS, _saved_arguments

    goal = ctx.intent.normalized_goal
    original = previous_research_goal(goal, ctx._intent_user_context)
    if (
        not original
        or (getattr(ctx.intent, "raw", "") or "").strip() != goal
        or tool not in RESEARCH_TOOLS
    ):
        return None
    originals = [spec for spec in ctx.tool_specs if spec.name == tool]
    if len(originals) != 1:
        return None
    source = originals[0]
    schema = source.input_schema
    progress = schema.get("properties", {}).get("public_update", {})
    if (
        not _saved_arguments(source)
        or schema.get("additionalProperties") is not False
        or not isinstance(progress, dict)
        or progress.get("type") != "string"
        or progress.get("enum")
        or (set(schema.get("required", ())) & _PROGRESS_ARGS) - {"public_update"}
    ):
        return None
    stamp = resume_stamp(_registry(ctx), source, goal)
    if not stamp:
        return None
    return stamp, fingerprint([tool, goal, original, schema])


def prepare_saved(ctx: _NativeLoopContext) -> bool:
    """Only called for a closed live projection with a literal continuation."""
    if ctx.round_i or ctx._selection_retry or ctx._collection_choice or ctx._code_change_task:
        return False
    projected = [s for s in ctx._active_tool_specs if s.name in RESEARCH_TOOLS]
    if len(projected) != 1:
        return False
    spec = projected[0]
    binding = _binding(ctx, spec.name)
    if not binding:
        return False
    stamp, bound = binding
    goal = ctx.intent.normalized_goal
    if report_confirmation(goal):
        # Even for a button click, the host alone verifies the actual code.
        goal = "Confirm creating files" if goal.isascii() else "确认生成文件"
    messages = [
        Message(
            role="system",
            content=(
                "Choose whether to resume the same saved task. If so, call "
                + spec.name
                + ' exactly once with {"resume":"last"}. Otherwise decline. The host checks the '
                "original scope, approval and sources. Never add arguments or claim results."
            ),
        ),
        Message(role="user", content=goal),
    ]
    schema = {
        "type": "object",
        "properties": {"resume": {"type": "string", "enum": ["last"]}},
        "required": ["resume"],
        "additionalProperties": False,
    }
    ctx._active_tool_specs = [
        spec.model_copy(
            update={
                "description": "Resume the interrupted task. Recheck saved progress under the original permissions. This call cannot grant confirmation.",
                "input_schema": schema,
            }
        )
    ]
    ctx.req = ctx.req.model_copy(
        update={
            "messages": messages,
            "tools": ctx._active_tool_specs,
            "max_tokens": min(256, ctx.req.max_tokens or 256),
            "enable_thinking": False,
            "reasoning_effort": "off",
            "thinking_budget": 0,
            "require_tool_use": False,
        }
    )
    sealed = request_digest(ctx.req)
    if not sealed:
        ctx._selection_lost = True
    ctx._saved_choice = SavedChoice(spec.name, stamp, bound, sealed)
    return True


def bind_saved(ctx: _NativeLoopContext) -> bool:
    from ._research_answer import bind_saved_collection

    saved = ctx._saved_choice
    if (
        not saved
        or not saved.request
        or not saved.complete_call
        or len(ctx.round_tool_calls) != 1
        or ctx._automation_steered
        or ctx._round_redirected
        or ctx._round_timed_out
        or ctx._round_model_budget_exceeded
        or ctx._selection_lost
        or ctx._completed_tool_count
        or request_digest(ctx.req) != saved.request
    ):
        return False
    call = ctx.round_tool_calls[0]
    if (
        call.name != saved.tool
        or call.arguments_error is not None
        or not call.id
        or call.input != {"resume": "last"}
        or request_digest(call) != saved.complete_call
        or _binding(ctx, saved.tool) != (saved.stamp, saved.binding)
    ):
        return False
    resolved = bind_saved_collection(call, ctx.tool_specs, _registry(ctx))
    if resolved is call or not resolved.input.get("goal"):
        return False
    info = (
        "I will recheck saved progress."
        if ctx.intent.normalized_goal.isascii()
        else "我会重新核对已保存的进度。"
    )
    ctx.round_tool_calls[0] = resolved.model_copy(
        update={"input": {**resolved.input, "public_update": info}}
    )
    return True
