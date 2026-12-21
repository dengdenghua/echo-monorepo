"""A non-executable choice before proposing a scoped public collection."""

from __future__ import annotations

import json
from dataclasses import dataclass, replace
from typing import TYPE_CHECKING, Any

from runtime.execution.automation_planning import classification_request, classified_tool
from runtime.execution.misc.computer_evidence import RESEARCH_TOOLS
from runtime.execution.misc.desktop_intent import is_research_continuation, previous_research_goal
from runtime.execution.suckers.research_contract import fingerprint
from runtime.platform.models.llm import Message

from ._tool_bridge_loop_prompt import _insert_volatile_system_message

if TYPE_CHECKING:
    from ._tool_bridge_loop_context import _NativeLoopContext


@dataclass
class CollectionChoice:
    tool: str
    binding: str
    selected: bool = False
    complete: bool = False
    invalid: bool = False
    request_digest: str = ""
    recommendation_digest: str = ""
    dispatched_call: str = ""


def projected_choice(ctx: _NativeLoopContext) -> CollectionChoice | None:
    choice = getattr(ctx, "_collection_choice", None)
    return choice if choice and choice.selected and choice.recommendation_digest else None


def _reference_messages(ctx: _NativeLoopContext) -> list[Message]:
    """A literal, single-turn reference can only accept or decline the selected read.

    Retain all turn and task contracts, explicit profile, conversation and
    workspace notes. Use object identity only for the native builder's
    persona, memory retrieval and optional checklist introduction. Never
    change the original message list or drop identical user-provided text.
    """
    messages = list(ctx.req.messages)
    if (
        ctx._code_change_task
        or ctx._todo_protocol_required
        or ctx._selection_retry
        or (getattr(ctx.intent, "raw", "") or "").strip() != ctx.intent.normalized_goal
        or any(m.role != "system" for m in messages[:-1])
    ):
        return messages
    omit = {id(m) for m in (*ctx._selector_extras, *ctx._optional_todo_notes)}
    return [m for m in messages if m.role != "system" or id(m) not in omit]


def complete_proposal(ctx: _NativeLoopContext, final: Any) -> None:
    """Require an actual native terminal event for this one-use reference."""
    from ._desktop_answer import request_digest
    from ._form_answer import complete_selection

    choice = projected_choice(ctx)
    if choice and complete_selection(ctx.round_tool_calls, final):
        choice.dispatched_call = request_digest(ctx.round_tool_calls[0])


def valid_proposal(ctx: _NativeLoopContext, choice: CollectionChoice) -> bool:
    from ._desktop_answer import request_digest

    if (
        not choice.dispatched_call
        or ctx._round_redirected
        or ctx._automation_steered
        or ctx._round_timed_out
        or ctx._round_model_budget_exceeded
        or ctx._selection_lost
        or ctx._completed_tool_count
        or len(ctx.round_tool_calls) != 1
        or not unchanged(ctx)
    ):
        return False
    call = ctx.round_tool_calls[0]
    return bool(
        call.id and call.name == choice.tool and request_digest(call) == choice.dispatched_call
    )


def _candidate(ctx: _NativeLoopContext) -> tuple[str, str] | None:
    if (
        not ctx._selection_only
        or ctx._desktop_projection
        or ctx._automation_steered
        or ctx._completed_tool_count
        or ctx._todo_protocol_required
        or ctx._round_convergence_mode
        or ctx._selection_lost
        or ctx._turn_orchestrator is not None
    ):
        return None
    goal = ctx.intent.normalized_goal
    specs = ctx._active_tool_specs
    request = ctx.req
    if (
        not isinstance(goal, str)
        or not 1 <= len(goal) <= 2400
        or previous_research_goal(goal, ctx._intent_user_context)
        or not request.messages
        or request.messages[-1].role != "user"
        or request.messages[-1].content != goal
        or not any(
            s.name in {"browser_find", "browser_get", "browser_navigate", "browser_extract"}
            for s in specs
        )
    ):
        return None
    from ._research_answer import _bound_arguments, collection_request

    # Restrict the vote to closed, already bound, single-source jobs.
    # There is never a general planner trip through an untrusted page
    # or a checkpoint carrying an implicit previous request.
    workflows = [s for s in specs if s.name in RESEARCH_TOOLS]
    if len(workflows) != 1:
        return None
    spec = workflows[0]
    args = _bound_arguments(spec, saved=False)
    if (
        not args
        or "compare_url" in args
        or spec.input_schema.get("additionalProperties") is not False
    ):
        return None
    current = collection_request(goal, ctx._intent_user_context)
    if not current or current[0] != spec.name:
        return None
    return spec.name, fingerprint(
        [goal, spec.name, spec.input_schema, sorted(s.name for s in specs)]
    )


def _continuation_hint(goal: str, context: dict[str, Any], specs: list[Any]) -> str:
    """Show the wire syntax only for the host's closed checkpoint projection."""
    from ._research_answer import _PROGRESS_ARGS

    workflows = [s for s in specs if s.name in RESEARCH_TOOLS]
    if (
        len(workflows) != 1
        or any(s.name not in RESEARCH_TOOLS | {"ask_user", "todo_write"} for s in specs)
        or not is_research_continuation(goal)
        or not previous_research_goal(goal, context)
    ):
        return ""
    spec = workflows[0]
    schema = spec.input_schema
    props = schema.get("properties", {})
    resume = props.get("resume")
    if (
        schema.get("additionalProperties") is not False
        or props.keys() - _PROGRESS_ARGS != {"resume"}
        or not isinstance(resume, dict)
        or resume.get("enum") != ["last"]
        or "resume" not in schema.get("required", ())
    ):
        return ""
    args = {"resume": "last"}
    if "public_update" in props:
        args["public_update"] = (
            "I will recheck saved progress." if goal.isascii() else "我会重新核对已保存的进度。"
        )
    reference = json.dumps(args, ensure_ascii=False, separators=(",", ":"))
    return (
        f"If appropriate, call {spec.name} once with {reference}. "
        "Use the literal reference only. Keep all scope and approval checks. "
        "Do not copy history, infer confirmation, or claim any result."
    )


def _classification_text(specs: list[Any], goal: str) -> str:
    """Separate the entry from the lookup for a deliverable vote only.

    Keep the address, labels and complete task semantics. Never extract a
    substring from free prose, drop requirements, or hint at a tool.
    Argument binding and dispatch still use the original user text.
    """
    from runtime.execution.misc.report_review_intent import split_hold

    from ._research_answer import _fixed_preview, _fixed_read, _named_column_read

    entry, sep, task = goal.partition(" ")
    if not sep or not entry.startswith("https://"):
        return goal
    workflows = [s for s in specs if s.name in RESEARCH_TOOLS]
    if len(workflows) != 1:
        return goal
    spec = workflows[0]
    if spec.name == "browser_office_report":
        # A literal field name can look like a selector. Keep the complete
        # output and hold instructions in their own block. Do not generate
        # additional text from an inferred action or an untrusted schema.
        bound = _fixed_preview(spec, goal)
        if not bound or bound["url"] != entry:
            return goal
        query, _ = split_hold(bound["goal"])
        if not _named_column_read(query) or not task.startswith(query + " "):
            return goal
        return entry + "\nTask: " + query + "\nDelivery: " + task[len(query) + 1 :]
    if not _named_column_read(task) or _fixed_read(spec, goal) != {"url": entry, "goal": task}:
        return goal
    from runtime.execution.suckers.research_rows import literal_rows

    # A header such as "CSS selector" or "Screenshot" names data. For
    # an exactly bound row request, keep the two literal names together
    # in order. Show the operation with position labels to avoid mistaking
    # either value for a command. The vote has no execution arguments.
    lookup = literal_rows(task, pair_only=True)
    if lookup and lookup.english and lookup.site and lookup.question() == task:
        names = json.dumps(lookup.pair, ensure_ascii=False)
        operation = replace(lookup, heading="Column A", other="Column B").question()
        return entry + "\nTable column names: " + names + "\nTask: " + operation
    return entry + "\nTask: " + task


def prepare_choice(ctx: _NativeLoopContext) -> None:
    """Use a text-only first round. An agreement can only narrow later tool use."""
    prior = getattr(ctx, "_collection_choice", None)
    if ctx._automation_steered or ctx._completed_tool_count:
        ctx._collection_choice = None
        return
    if prior is None:
        if (
            ctx._selection_only
            and not ctx._selection_lost
            and not ctx._desktop_projection
            and not ctx._todo_protocol_required
            and not ctx._round_convergence_mode
            and ctx._turn_orchestrator is None
            and (ctx.round_i == 0 or ctx._selection_retry)
            and ctx.req.messages
            and ctx.req.messages[-1].role == "user"
            and ctx.req.messages[-1].content == ctx.intent.normalized_goal
            and (
                hint := _continuation_hint(
                    ctx.intent.normalized_goal, ctx._intent_user_context, ctx._active_tool_specs
                )
            )
        ):
            # first_collection_tools already checked a live, scoped checkpoint.
            from ._collection_resume import prepare_saved

            if prepare_saved(ctx):
                return
            # Do not bypass native selection or repair any proposed arguments.
            messages = list(ctx.req.messages)
            _insert_volatile_system_message(messages, Message(role="system", content=hint))
            ctx.req = ctx.req.model_copy(
                update={
                    "messages": messages,
                    "enable_thinking": False,
                    "reasoning_effort": "off",
                    "max_tokens": min(384, ctx.req.max_tokens or 384),
                }
            )
            return
        cap = getattr(ctx.router, "capabilities", None)
        if (
            ctx.round_i != 0
            or ctx.max_tool_rounds < 3
            or getattr(cap, "supports_streaming", None) is not True
            or getattr(cap, "supports_structured_output", None) is not True
            or getattr(cap, "supports_tool_use", None) is not True
        ):
            return
    candidate = _candidate(ctx)
    if prior is not None:
        if not prior.selected or candidate != (prior.tool, prior.binding):
            ctx._selection_lost = True
            return
        # Full native request with all applicable turn contracts. The ordinary
        # authority, argument, dispatch and evidence checks still run.
        ctx._active_tool_specs = [s for s in ctx._active_tool_specs if s.name == prior.tool]
        from ._research_answer import collection_progress, current_recommendation

        limits: dict[str, Any] = {}
        projected = current_recommendation(ctx._active_tool_specs[0], ctx.intent.normalized_goal)
        if projected:
            spec, prior.recommendation_digest = projected
            prior.dispatched_call = ""
            ctx._active_tool_specs = [spec]
            # Both tools refer to the one request freshly bound above.
            # A quoted URL can be tempting to copy into an enum argument.
            # Display the *wire format* once. The model still decides whether
            # to call, and an invalid or changed binding still stops the turn.
            preview = spec.name == "browser_office_report"
            token = "preview" if preview else "current"
            args = {"request": token}
            if "public_update" in spec.input_schema["properties"]:
                args["public_update"] = collection_progress(ctx.intent.normalized_goal)
            reference = json.dumps(args, ensure_ascii=False, separators=(",", ":"))
            # The closed read already describes its scope and binding in
            # the schema. Repeating the user's goal or even an explanation
            # of the reference can elicit prose instead of a native call.
            if not preview:
                hint = "Read only. Call browser_research with " + reference
            elif ctx.intent.normalized_goal.isascii() or "public_update" not in args:
                hint = (
                    "Use only the single available tool for a read-only preview. "
                    f"Use {reference} as the arguments. The request must be the literal "
                    '"preview". Do not repeat the URL, task or claim any results.'
                )
            else:
                hint = (
                    "只调用一次 browser_office_report，当前只读核对公开数据并展示结果。"
                    "用户另行确认之前禁写入。只有 request 与 public_update 两个字段。"
                    "严格照抄下列参数，不要重复网址、任务或结果。\n" + reference
                )
            messages = _reference_messages(ctx)
            _insert_volatile_system_message(messages, Message(role="system", content=hint))
            limits["messages"] = messages
            if preview:
                limits.update(
                    enable_thinking=False,
                    reasoning_effort="off",
                    max_tokens=min(384, ctx.req.max_tokens or 384),
                )
            else:
                # Read-only recommendations can still use optional reasoning.
                cap_tokens = 1536 if ctx.req.enable_thinking else 512
                limits["max_tokens"] = min(cap_tokens, ctx.req.max_tokens or cap_tokens)
                if ctx.req.enable_thinking and ctx.req.thinking_budget:
                    limits["thinking_budget"] = min(
                        ctx.req.thinking_budget, max(0, limits["max_tokens"] - 256)
                    )
        elif prior.recommendation_digest:
            ctx._selection_lost = True
            return
        ctx.req = ctx.req.model_copy(update={"tools": ctx._active_tool_specs, **limits})
        prior.request_digest = fingerprint(ctx.req.model_dump(mode="json"))
        return
    if not candidate:
        return
    from runtime.safety.privacy import require_local_router

    require_local_router(ctx.router, ctx.effective_model)
    ctx._collection_choice = CollectionChoice(*candidate)
    ctx.req = classification_request(
        ctx.effective_model,
        ctx._active_tool_specs,
        _classification_text(ctx._active_tool_specs, ctx.intent.normalized_goal),
        system_provider=ctx.req.system_provider,
    )
    ctx._collection_choice.request_digest = fingerprint(ctx.req.model_dump(mode="json"))


def unchanged(ctx: _NativeLoopContext) -> bool:
    """A text vote and the one authorized call must keep the original request.

    Check after budget fitting and BeforeModel hooks, including in-place
    changes to nested schemas or messages. Retain only an in-memory digest.
    """
    choice = getattr(ctx, "_collection_choice", None)
    saved = getattr(ctx, "_saved_choice", None)
    if saved:
        from ._desktop_answer import request_digest

        return bool(saved.request and request_digest(ctx.req) == saved.request)
    if not choice:
        return True
    try:
        return choice.request_digest == fingerprint(ctx.req.model_dump(mode="json"))
    except (AttributeError, ValueError, TypeError):
        return False


def selection_notice(tool: str, goal: str) -> str:
    """An accepted workflow is not evidence of a visit or a file write."""
    if tool == "browser_research":
        return (
            "I chose read-only research. I’ll check the address and scope before opening the page."
            if goal.isascii()
            else "已选择只读调研。打开网页前，我会先核对网址和调研范围。"
        )
    if tool == "browser_office_report":
        return (
            "I chose the report workflow. I’ll check the sources and requested files first."
            if goal.isascii()
            else "已选择调研简报。我会先核对来源和文件要求。"
        )
    return ""


def voting(ctx: _NativeLoopContext) -> bool:
    choice = getattr(ctx, "_collection_choice", None)
    return bool(choice and not choice.selected)


def accept_choice(ctx: _NativeLoopContext) -> bool:
    choice = ctx._collection_choice
    if (
        not choice
        or choice.selected
        or not choice.complete
        or choice.invalid
        or ctx._round_timed_out
        or ctx._round_redirected
        or ctx._automation_steered
        or ctx.round_tool_calls
        or ctx._round_model_budget_exceeded
        or ctx.round_i + 1 >= ctx.max_tool_rounds
        or not unchanged(ctx)
    ):
        return False
    name = classified_tool(ctx._active_tool_specs, "".join(ctx.round_text_chunks))
    choice.selected = name == choice.tool
    return choice.selected
