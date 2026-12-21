"""Table startup is one refusal-capable choice. The host owns all input."""

from types import SimpleNamespace

import pytest

from runtime.core.cerebrum.native_loop_helpers import require_public_update_on_tool_specs
from runtime.platform.models.llm import Message, ModelRequest, ModelResponse, ToolCall
from runtime.sensing.gateway._desktop_answer import first_desktop_tools, select_table_start
from tests.test_computer_desktop_request import _in_turn, _specs
from tests.test_computer_merge_review import TASK

GOAL = TASK.replace(
    "使用窗口「输入区」负责 CSV，「核对区」负责 TSV。",
    "在以下窗口逐一查看导出按钮，由 Echo 分配文件：「输入区」、「核对区」。",
)


def _test_context(goal=GOAL):
    tools = require_public_update_on_tool_specs([_specs()[1]], evidence_round=False)
    limited = first_desktop_tools(goal, {}, tools)
    note = Message(role="system", content="old progress contract", cache_volatile=True)
    extra = Message(role="system", content="irrelevant role introduction")
    messages = [
        Message(role="system", content="turn policy"),
        extra,
        extra.model_copy(),
        Message(role="system", content="explicit profile"),
        note,
        Message(role="user", content=goal),
    ]
    req = ModelRequest(model="lab", messages=messages, tools=limited)
    ctx = SimpleNamespace(
        req=req,
        round_i=0,
        _selection_retry=False,
        _desktop_inspected=False,
        _selector_extras=[extra],
        _intent_user_context={},
        _completed_tool_count=0,
        _code_change_task=False,
        _todo_protocol_required=False,
        _automation_steered=False,
        _round_redirected=False,
        _round_timed_out=False,
        intent=SimpleNamespace(raw=goal, normalized_goal=goal),
        round_tool_calls=[ToolCall(id="start", name="computer_use_loop", input={})],
    )
    return ctx, note


def _finish(ctx, start):
    start.finish(
        ctx.round_tool_calls,
        ModelResponse(text="", tool_calls=list(ctx.round_tool_calls), finish_reason="tool_calls"),
    )


def test_progress_is_supplied_only_for_a_verified_native_selection(tmp_path):
    with _in_turn(tmp_path, GOAL):
        ctx, note = _test_context()
        full = ctx.req
        start = select_table_start(ctx, note)
        assert start and ctx.req.messages[:3] == [full.messages[i] for i in (0, 2, 3)]
        assert ctx.req.messages[-1].content == GOAL and len(full.messages) == 6
        assert note in full.messages and note not in ctx.req.messages
        assert ctx.req.tools[0].input_schema == {
            "type": "object",
            "properties": {},
            "additionalProperties": False,
        }
        assert "public_update" in full.tools[0].input_schema["properties"]
        assert not ctx.req.require_tool_use and not ctx.req.enable_thinking
        assert ctx.req.max_tokens == 384 and ctx.req.thinking_budget == 0
        contract = next(m for m in ctx.req.messages if m.cache_volatile)
        assert "computer_use_loop" in contract.content and "{}" in contract.content
        assert "decline" in contract.content
        assert not start.bind(ctx)
        _finish(ctx, start)
        assert start.bind(ctx) and not start.bind(ctx)
        params = ctx.round_tool_calls[0].input
        assert set(params) == {"goal", "expected", "public_update"}
        assert params["public_update"] and "完成" not in params["public_update"]
        assert not start.prepared(ctx)
        params.pop("public_update")
        assert start.prepared(ctx)
        params["goal"] += "\nother"
        assert not start.prepared(ctx)


@pytest.mark.parametrize(
    "problem",
    [
        "retry",
        "prior",
        "earlier",
        "extra",
        "todo",
        "code",
        "raw",
        "profile",
        "before",
        "schema",
        "text",
        "generic",
    ],
)
def test_ambiguous_or_ordinary_tasks_keep_the_existing_contract(tmp_path, problem):
    goal = TASK if problem == "generic" else GOAL
    with _in_turn(tmp_path, goal):
        ctx, note = _test_context(goal)
        if problem == "retry":
            ctx._selection_retry = True
        if problem == "prior":
            ctx._completed_tool_count = 1
        if problem == "extra":
            ctx.req.tools.append(_specs()[0])
        if problem == "earlier":
            ctx.req.messages.insert(0, Message(role="user", content="do not start"))
        if problem == "todo":
            ctx._todo_protocol_required = True
        if problem == "code":
            ctx._code_change_task = True
        if problem == "raw":
            ctx.intent.raw = "additional constraint\n" + goal
        if problem == "profile":
            note = note.model_copy()
        if problem == "before":
            ctx._desktop_inspected = True
        if problem == "schema":
            ctx.req.tools[0].input_schema["properties"]["goal"] = {}
        if problem == "text":
            ctx.req.messages[-1] = Message(role="user", content=GOAL + "?")
        original = ctx.req.model_dump()
        assert select_table_start(ctx, note) is None
        assert ctx.req.model_dump() == original


@pytest.mark.parametrize(
    "problem",
    [
        "timeout",
        "redirect",
        "steered",
        "missing",
        "forged",
        "truncated",
        "length_with_complete_call",
        "refusal",
        "inconsistent",
        "duplicate",
        "mutated_call",
        "mutated_prompt",
        "parallel",
        "extra",
        "malformed",
        "new_owner",
        "wrong_tool",
        "new_goal",
    ],
)
def test_new_start_cannot_recover_a_different_scope_or_tool(tmp_path, problem):
    with _in_turn(tmp_path, GOAL):
        ctx, note = _test_context()
        start = select_table_start(ctx, note)
        call = ctx.round_tool_calls[0]
        if problem == "timeout":
            ctx._round_timed_out = True
        if problem == "redirect":
            ctx._round_redirected = True
        if problem == "steered":
            ctx._automation_steered = True
        if problem == "forged":
            ctx.round_tool_calls.clear()
        if problem == "extra":
            call.input["resume"] = "last"
        if problem == "malformed":
            ctx.round_tool_calls[0] = call.model_copy(update={"arguments_error": "parse failure"})
        if problem == "wrong_tool":
            ctx.round_tool_calls[0] = call.model_copy(update={"name": "computer_list_windows"})
        if problem == "parallel":
            ctx.round_tool_calls.append(call.model_copy(update={"id": "other"}))
        if problem == "truncated":
            start.finish(ctx.round_tool_calls, ModelResponse(text="", finish_reason="length"))
        elif problem == "length_with_complete_call":
            # A provider may emit a syntactically complete call before it
            # reports that the response exceeded its token budget.
            start.finish(
                ctx.round_tool_calls,
                ModelResponse(
                    text="",
                    tool_calls=[call],
                    finish_reason="length",
                ),
            )
        elif problem == "inconsistent":
            start.finish(
                ctx.round_tool_calls,
                ModelResponse(text="", tool_calls=[call.model_copy(update={"id": "other"})]),
            )
        elif problem == "refusal":
            start.finish(
                ctx.round_tool_calls, ModelResponse(text="", finish_reason="content_filter")
            )
        elif problem != "missing":
            _finish(ctx, start)
        if problem == "duplicate":
            _finish(ctx, start)
        if problem == "mutated_call":
            ctx.round_tool_calls[0] = call.model_copy(update={"id": "new"})
        if problem == "mutated_prompt":
            ctx.req.messages[-1] = Message(role="user", content=GOAL + "?")
        if problem == "new_goal":
            ctx.intent.normalized_goal = TASK
        if problem == "new_owner":
            with _in_turn(tmp_path / "other", GOAL):
                assert not start.bind(ctx)
        else:
            assert not start.bind(ctx)
