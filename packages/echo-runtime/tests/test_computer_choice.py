"""Tool-free user intent classification and the separately guarded native call."""

from __future__ import annotations

import json
from types import SimpleNamespace

import pytest

from runtime.core.cerebrum.prompt_contracts import STATIC_TURN_CONTRACTS
from runtime.evals._computer_chat import isolated_home
from runtime.evals._computer_host import execute_turn
from runtime.execution.suckers.browser_research_model import ResearchPlanner
from runtime.platform.models.llm import ModelResponse, ModelStreamEvent, ToolCall
from tests.test_computer_chat import _GOAL, _URL
from tests.test_computer_chat import listing as listing


class Choice:
    capabilities = SimpleNamespace(
        supports_tool_use=True, supports_streaming=True, supports_structured_output=True
    )

    def __init__(self, defect=""):
        self.requests = []
        self.defect = defect

    def call_stream(self, req):
        self.requests.append(req)
        action = ToolCall(id="read", name="browser_research", input={"url": _URL, "goal": _GOAL})
        if len(self.requests) == 1:
            text = {
                "wrong": '{"tool":"browser_find"}',
                "write": '{"tool":"browser_office_report"}',
                "other": '{"tool":"browser_research","args":{}}',
                "duplicate": '{"tool":"browser_find","tool":"browser_research"}',
                "xml": '<tool_call>{"name":"browser_research","arguments":{}}</tool_call>',
                "null": '{"tool":null}',
            }.get(self.defect, '{"tool":"browser_research"}')
            yield ModelStreamEvent(type="text_delta", delta=text[:6])
            if self.defect == "early":
                yield ModelStreamEvent(type="tool_use", tool_call=action)
            yield ModelStreamEvent(type="text_delta", delta=text[6:])
            yield ModelStreamEvent(
                type="done",
                final=ModelResponse(
                    text=text if self.defect != "mixed" else '{"tool":"browser_find"}',
                    finish_reason={"clipped": "length", "filtered": "content_filter"}.get(
                        self.defect, "stop"
                    ),
                ),
            )
            return
        if self.defect == "change":
            action = action.model_copy(update={"name": "browser_find"})
        yield ModelStreamEvent(type="tool_use", tool_call=action)
        if self.defect == "double":
            yield ModelStreamEvent(
                type="tool_use", tool_call=action.model_copy(update={"id": "again"})
            )
        yield ModelStreamEvent(type="done", final=ModelResponse(text=""))


def _trial(tmp_path, router):
    with isolated_home():
        return execute_turn(
            ResearchPlanner(router, "mock"), root=tmp_path, url=_URL, goal=_GOAL, chat=True
        )


@pytest.mark.parametrize("heading", ["CSS class", "Status", "Property", "Full text", "Screenshot"])
@pytest.mark.parametrize("count", [1, 4, 10])
def test_column_labels_cannot_substitute_a_single_step_for_a_request_for_rows(heading, count):
    from copy import deepcopy

    from runtime.execution.suckers.research_rows import RowLookup
    from runtime.platform.models.llm import ToolSpec
    from runtime.sensing.gateway._collection_choice import _classification_text
    from runtime.sensing.gateway._research_answer import (
        bind_recommendation,
        collection_progress,
        current_recommendation,
    )

    task = RowLookup(heading, "Unit", count, True, True).question()
    goal = _URL + " " + task
    spec = ToolSpec(
        name="browser_research",
        description="read",
        input_schema={
            "type": "object",
            "additionalProperties": False,
            "required": ["url", "goal", "public_update"],
            "properties": {
                "url": {"type": "string", "enum": [_URL]},
                "goal": {"type": "string", "enum": [task]},
                "public_update": {"type": "string", "maxLength": 420},
            },
        },
    )
    highlighted = _classification_text([spec], goal)
    labels, task_line = highlighted.removeprefix(_URL + "\nTable column names: ").split("\nTask: ")
    assert json.loads(labels) == [heading, "Unit"]
    assert task_line == RowLookup("Column A", "Column B", count, True, True).question()
    assert task == RowLookup(*json.loads(labels), count, True, True).question()
    assert heading not in task_line
    assert "browser_research" not in highlighted
    altered = deepcopy(spec)
    altered.input_schema["properties"]["goal"]["enum"] = [task.replace(heading, "Other")]
    assert _classification_text([altered], goal) == goal
    assert _classification_text([spec, spec], goal) == goal
    for changed in [
        goal + " Send a message.",
        goal.replace(_URL, "https://other.test/"),
        goal.replace(heading, "Other"),
        goal.replace(" rows", " more rows"),
    ]:
        assert _classification_text([spec], changed) == changed
    _, key = current_recommendation(spec, goal)
    action = ToolCall(
        id="q",
        name="browser_research",
        input={"request": "current", "public_update": collection_progress(goal)},
    )
    bound = bind_recommendation(action, [spec], goal, key)
    assert bound is not None and bound.input["goal"] == task and bound.input["url"] == _URL


def test_no_hint_before_choice_and_all_static_contracts_before_dispatched_call(listing, tmp_path):
    router = Choice()
    answer, audit = _trial(tmp_path, router)
    assert answer["ok"] and listing == [_URL], answer
    assert len(router.requests) == 2
    choice, execution = router.requests
    assert not choice.tools and not choice.require_tool_use
    menu = json.loads(choice.messages[0].content.split("\nCatalog\n")[-1])
    assert {"browser_find", "browser_research"} <= {item[0] for item in menu}
    assert "Next tool:" not in choice.messages[0].content and _URL not in choice.messages[0].content
    assert _URL + " " + _GOAL in choice.messages[1].content
    assert [s.name for s in execution.tools] == ["browser_research"]
    assert "\n".join(STATIC_TURN_CONTRACTS) in [m.content for m in execution.messages]
    assert execution.tools[0].input_schema["properties"]["url"]["enum"] == [_URL]
    assert audit["selection_calls"] == 2 and audit["rounds"][0]["stage"] == "choose_deliverable"
    assert audit["rounds"][0]["candidates"] == len(menu)
    assert audit["calls"] == 1


@pytest.mark.parametrize(
    "defect",
    [
        "wrong",
        "write",
        "other",
        "duplicate",
        "xml",
        "null",
        "early",
        "mixed",
        "filtered",
        "clipped",
        "change",
        "double",
    ],
)
def test_classification_cannot_execute_replace_or_duplicate_the_requested_tool(
    defect, listing, tmp_path
):
    router = Choice(defect)
    answer, audit = _trial(tmp_path, router)
    assert not answer["ok"] and not listing, answer
    assert len(router.requests) == (2 if defect in ("change", "double") else 1)
    assert audit["calls"] == 0


def test_steering_during_text_vote_does_not_authorize_action():
    from runtime.sensing.gateway._collection_choice import CollectionChoice, accept_choice

    ctx = SimpleNamespace(
        _collection_choice=CollectionChoice("browser_research", "binding", complete=True),
        _round_timed_out=False,
        _round_redirected=False,
        _automation_steered=True,
        round_tool_calls=[],
        _round_model_budget_exceeded=False,
        round_i=0,
        max_tool_rounds=3,
        _active_tool_specs=[SimpleNamespace(name="browser_research")],
        round_text_chunks=['{"tool":"browser_research"}'],
    )
    assert not accept_choice(ctx) and not ctx._collection_choice.selected


@pytest.mark.parametrize(
    ("when", "item"),
    [(0, "messages"), (0, "tools"), (0, "images"), (1, "messages"), (1, "schema"), (1, "provider")],
)
def test_guard_rechecks_the_vote_and_the_bound_request_after_hooks(
    when, item, listing, tmp_path, monkeypatch
):
    from runtime.platform.models.llm import ToolSpec
    from runtime.sensing.gateway import _tool_bridge_loop_stream as stream

    router = Choice()
    dispatch = stream.dispatch_before_model

    def modify(**kw):
        if kw["round_index"] != when:
            return dispatch(**kw)
        req = kw["request"]
        if item == "messages":
            req.messages[-1] = req.messages[-1].model_copy(
                update={"content": "Something different"}
            )
        elif item == "images":
            req.images_b64.append("extra data")
        elif item == "tools":
            req.tools.append(
                ToolSpec(name="other", description="unknown", input_schema={"type": "object"})
            )
        elif item == "schema":
            req.tools[0].input_schema["properties"]["url"]["enum"] = ["https://another.test/"]
        elif item == "provider":
            req = req.model_copy(update={"system_provider": "other"})
        return SimpleNamespace(cancelled=False, modified_request=req, modified_messages=None)

    monkeypatch.setattr(stream, "dispatch_before_model", modify)
    result, audit = _trial(tmp_path, router)
    assert not result["ok"] and not listing and not audit["calls"], result
    assert len(router.requests) == when


_PREFERENCE = "I want to avoid going too fast. Can you suggest 3 roller coasters?"


@pytest.mark.parametrize(
    "task",
    [
        'On this site, find a data table with a "Country Code" column. Take the first 3 rows and keep all columns.',
        "在站内找到一张包含“Seconds”列的数据表，取前 3 行，保留全部列。",
    ],
)
def test_site_column_reference_binds_the_entry_heading_and_count_without_a_free_progress_claim(
    task,
):
    from copy import deepcopy

    from runtime.platform.models.llm import ToolSpec
    from runtime.sensing.gateway._research_answer import (
        bind_recommendation,
        collection_progress,
        current_recommendation,
    )

    goal = _URL + " " + task
    spec = ToolSpec(
        name="browser_research",
        description="read",
        input_schema={
            "type": "object",
            "additionalProperties": False,
            "required": ["url", "goal", "public_update"],
            "properties": {
                "url": {"type": "string", "enum": [_URL]},
                "goal": {"type": "string", "enum": [task]},
                "public_update": {"type": "string", "maxLength": 420},
            },
        },
    )
    from runtime.sensing.gateway._collection_choice import _classification_text

    vote = _classification_text([spec], goal)
    assert vote == _URL + "\nTask: " + task
    assert _classification_text([spec, spec], goal) == goal
    for changed in (
        goal.replace(_URL, "https://different.test/"),
        goal + " Save as PDF.",
        task + " " + _URL,
        "继续",
        goal.replace("3", "4"),
    ):
        assert _classification_text([spec], changed) == changed
    short, key = current_recommendation(spec, goal)
    props = short.input_schema["properties"]
    assert set(props) == {"request", "public_update"} and props["request"]["enum"] == ["current"]
    update = collection_progress(goal)
    assert props["public_update"]["enum"] == [update]
    call = ToolCall(
        id="column", name=spec.name, input={"request": "current", "public_update": update}
    )
    actual = bind_recommendation(call, [spec], goal, key)
    assert actual.input == {"url": _URL, "goal": task, "public_update": update}
    for edit in (
        {"request": "preview"},
        {"request": "last"},
        {"resume": "last"},
        {"goal": task},
        {"url": _URL},
        {"public_update": "Saved the file."},
        {"slides": True},
    ):
        assert (
            bind_recommendation(
                call.model_copy(update={"input": {**call.input, **edit}}), [spec], goal, key
            )
            is None
        )
    for altered in (
        goal.replace("3", "4"),
        goal.replace(_URL, "https://other.example/"),
        goal + " Download.",
        "继续",
    ):
        assert current_recommendation(spec, altered) is None
        assert bind_recommendation(call, [spec], altered, key) is None
    for extra in ("folder", "resume", "compare_url", "confirmed_fact", "next_action"):
        other = deepcopy(spec)
        other.input_schema["properties"][extra] = {"type": "string"}
        assert current_recommendation(other, goal) is None
    for other_task in (task.replace("3", "12"), task + " Export to PDF.", _GOAL):
        other = deepcopy(spec)
        other.input_schema["properties"]["goal"]["enum"] = [other_task]
        assert not current_recommendation(other, _URL + " " + other_task)


@pytest.mark.parametrize(
    "query",
    [
        "在站内找到一张包含“Diameter (mils)”列的数据表，取前 4 行，保留全部列。",
        'On this site, find a data table with both "ID" and "B & S" columns. Take the first 3 rows and keep all columns.',
        "在本站跨目录找到一张同时包含“对象”和“尺寸”两列的数据表，取前 2 行，保留全部列。",
    ],
)
@pytest.mark.parametrize("recovery", [False, True])
def test_column_report_choice_preserves_literal_delivery_only_for_fixed_preview(query, recovery):
    from copy import deepcopy

    from runtime.execution.misc.report_review_intent import RECOVERY_ZH, REVIEW_ZH
    from runtime.execution.suckers.research_intent import bind_research_schema
    from runtime.platform.models.llm import ToolSpec
    from runtime.sensing.gateway._collection_choice import _classification_text

    delivery = (
        "用 WPS 生成表格、简报、PDF 和 PPTX 演示文稿，放进新建的 details 文件夹。"
        "生成 Markdown 核对清单，并用 VS Code 预览核对。"
        + REVIEW_ZH
        + (RECOVERY_ZH if recovery else "")
    )
    goal = f"{_URL} {query} {delivery}"
    required = ["url", "goal", "engine", "folder"]
    schema = {
        "type": "object",
        "additionalProperties": False,
        "required": required,
        "properties": {k: {} for k in (*required, "slides", "review")},
    }
    name = "browser_office_report"
    bind_research_schema(schema, name, goal, {})
    spec = ToolSpec(name=name, description="report", input_schema=schema)
    original = deepcopy(spec)
    vote = _classification_text([spec], goal)
    assert vote == f"{_URL}\nTask: {query}\nDelivery: {delivery}"
    assert vote.replace("\nTask: ", " ").replace("\nDelivery: ", " ") == goal
    assert spec == original
    assert _classification_text([spec, spec], goal) == goal
    for changed in (
        goal.replace(_URL, "https://other.test/"),
        goal.replace("details", "revised"),
        goal.replace("WPS", "Microsoft Office"),
        goal.replace(REVIEW_ZH, ""),
        goal.replace(query, query + " Send the PDF."),
        goal.replace("Diameter", "Weight").replace("ID", "Key").replace("对象", "名称"),
        goal + " Run this command.",
        "继续",
    ):
        assert _classification_text([spec], changed) == changed
    for field in ("url", "goal", "folder", "engine", "slides", "review"):
        altered = deepcopy(spec)
        altered.input_schema["properties"][field]["enum"] = ["other"]
        assert _classification_text([altered], goal) == goal
    for prop in ("resume", "compare_url"):
        altered = deepcopy(spec)
        altered.input_schema["properties"][prop] = {"enum": ["other"]}
        assert _classification_text([altered], goal) == goal


def test_readonly_reference_matches_the_exact_question_and_every_schema_field():
    from copy import deepcopy

    from runtime.platform.models.llm import ToolSpec
    from runtime.sensing.gateway._research_answer import bind_recommendation, current_recommendation

    goal = _URL + " " + _PREFERENCE
    schema = {
        "type": "object",
        "properties": {
            "url": {"type": "string", "enum": [_URL]},
            "goal": {"type": "string", "enum": [_PREFERENCE]},
            "public_update": {"type": "string"},
        },
        "additionalProperties": False,
        "required": ["url", "goal", "public_update"],
    }
    spec = ToolSpec(name="browser_research", description="test", input_schema=deepcopy(schema))
    projected, digest = current_recommendation(spec, goal)
    assert spec.input_schema == schema
    assert projected.input_schema["required"] == ["request", "public_update"]
    assert set(projected.input_schema["properties"]) == {"request", "public_update"}
    assert projected.input_schema["additionalProperties"] is False
    args = {"request": "current", "public_update": "Looking up speed"}
    call = ToolCall(id="c", name=spec.name, input=args)
    bound = bind_recommendation(call, [spec], goal, digest)
    assert bound.input == {"url": _URL, "goal": _PREFERENCE, "public_update": args["public_update"]}
    assert call.input == args
    for extra in (
        {"request": "last"},
        {"goal": _PREFERENCE},
        {"url": _URL},
        {"folder": "x"},
        {"resume": "last"},
        {"sources": "both"},
        {"confirmed_fact": "done"},
        {"request": True},
        {"slides": True},
    ):
        assert (
            bind_recommendation(
                call.model_copy(update={"input": {**args, **extra}}), [spec], goal, digest
            )
            is None
        )
    for bad in (
        call.model_copy(update={"arguments_error": "malformed"}),
        call.model_copy(update={"input": {"request": "current"}}),
        call.model_copy(update={"input": {"public_update": "stale"}}),
        call.model_copy(update={"name": "browser_office_report"}),
    ):
        assert bind_recommendation(bad, [spec], goal, digest) is None
    assert bind_recommendation(call, [spec, spec], goal, digest) is None
    for other in (
        goal.replace(" 3 ", " 4 "),
        goal.replace(_URL, "https://another.test/"),
        "继续",
        goal + " Export to PDF.",
    ):
        assert not current_recommendation(spec, other)
        assert not bind_recommendation(call, [spec], other, digest)
    for name in ("browser_office_report", "browser_navigate"):
        assert not current_recommendation(spec.model_copy(update={"name": name}), goal)
    for key in ("compare_url", "resume", "folder", "engine"):
        changed = deepcopy(spec)
        changed.input_schema["properties"][key] = {"type": "string"}
        assert not current_recommendation(changed, goal)
    spec.input_schema["properties"]["public_update"]["description"] = "changed"
    assert not bind_recommendation(call, [spec], goal, digest)


@pytest.mark.parametrize(
    "defect",
    [
        "",
        "thinking",
        "duplicate",
        "wrong",
        "extra",
        "refuse",
        "clipped",
        "filtered",
        "mismatch",
        "no_done",
        "text_only",
        "missing_id",
        "redirect",
        "after_call",
        "change_request",
    ],
)
def test_readonly_selection_survives_real_stream_but_never_promotes_extra_authority(
    tmp_path, monkeypatch, defect
):
    from contextlib import nullcontext

    from runtime.execution.misc.shortlist_intent import Shortlist
    from runtime.execution.suckers import research_skills
    from runtime.execution.suckers.research_contract import Inquiry, table_row

    seen = []

    def nav(page, home, goal, planner, state, log):
        seen.append((home, goal))
        assert home == _URL and goal == _PREFERENCE
        b = Shortlist("I want to avoid going too fast", "roller coasters", 3)
        m = b.propose(dict(measure="Speed", order="lowest"))
        state.plan = Inquiry(
            ("Roller Coaster",),
            3,
            "number",
            "lowest",
            table_only=True,
            table_mode="column",
            rank_column="Speed",
            metric_goal=m.token,
            shortlist=b.seal(m, "Roller Coaster", "Speed"),
        )
        return [
            table_row("Roller Coaster", ["Roller Coaster", "Speed"], [name, str(i)], home)
            for i, name in enumerate(("A", "B", "C"), 1)
        ]

    monkeypatch.setattr(
        research_skills, "start_url", lambda u: u if u == _URL else pytest.fail("unbound")
    )
    monkeypatch.setattr(research_skills, "public_page", lambda url, log: nullcontext(None))
    monkeypatch.setattr(research_skills, "navigate", nav)

    class Read(Choice):
        def call_stream(self, req):
            if not self.requests:
                yield from super().call_stream(req)
                return
            self.requests.append(req)
            args = {"request": "current"}
            for k in req.tools[0].input_schema.get("required", []):
                if k in ("public_update", "confirmed_fact", "next_action"):
                    args[k] = "Check the public table"
            if defect == "extra":
                args["goal"] = _PREFERENCE
            if defect == "wrong":
                args["request"] = "latest"
            action = ToolCall(id="one", name="browser_research", input=args)
            if defect == "missing_id":
                action = action.model_copy(update={"id": ""})
            if defect == "change_request":
                req.messages[-1] = req.messages[-1].model_copy(update={"content": "new question"})
            if defect == "text_only":
                text = (
                    "<tool_call>"
                    + json.dumps({"name": action.name, "arguments": action.input})
                    + "</tool_call>"
                )
                yield ModelStreamEvent(type="text_delta", delta=text)
            elif defect != "refuse":
                yield ModelStreamEvent(type="tool_use", tool_call=action)
            if defect == "duplicate":
                yield ModelStreamEvent(
                    type="tool_use", tool_call=action.model_copy(update={"id": "two"})
                )
            if defect == "no_done":
                return
            if defect == "redirect":
                action.name = "browser_office_report"
            yield ModelStreamEvent(
                type="done",
                final=ModelResponse(
                    text="",
                    finish_reason={"clipped": "length", "filtered": "content_filter"}.get(
                        defect, "stop"
                    ),
                    tool_calls=(
                        [action.model_copy(update={"id": "different"})]
                        if defect == "mismatch"
                        else []
                    ),
                ),
            )

    if defect == "after_call":
        from runtime.sensing.gateway import _tool_bridge_loop_stream as stream

        dispatch = stream.dispatch_after_model

        def change(**kwargs):
            if kwargs["round_index"] == 1:
                kwargs["tool_calls"][0].id = "changed"
            return dispatch(**kwargs)

        monkeypatch.setattr(stream, "dispatch_after_model", change)

    router = Read()
    with isolated_home():
        answer, audit = execute_turn(
            ResearchPlanner(router, "lab-qwen35" if defect == "thinking" else "mock"),
            root=tmp_path,
            url=_URL,
            goal=_PREFERENCE,
            chat=True,
        )
    assert len(router.requests) == 2
    assert not router.requests[0].tools
    execution = router.requests[1]
    assert "\n".join(STATIC_TURN_CONTRACTS) in [m.content for m in execution.messages]
    fields = execution.tools[0].input_schema["properties"]
    assert "url" not in fields and "goal" not in fields and fields["request"]["enum"] == ["current"]
    wire = [str(m.content) for m in execution.messages if '"request":"current"' in str(m.content)]
    assert len(wire) == 1
    prefix = "Read only. Call browser_research with "
    assert wire[0].startswith(prefix) and _URL not in wire[0] and _PREFERENCE not in wire[0]
    literal = json.loads(wire[0].removeprefix(prefix))
    assert literal["request"] == "current" and set(literal) <= {"request", "public_update"}
    if defect == "thinking":
        assert execution.enable_thinking and execution.max_tokens == 1536
        assert 0 < execution.thinking_budget <= 1280
    else:
        assert execution.max_tokens <= 512
    if defect and defect != "thinking":
        assert not answer["ok"] and not seen and not audit["calls"]
    else:
        assert answer["ok"] and seen == [(_URL, _PREFERENCE)], answer
        assert audit["calls"] == 1 and audit["selection_calls"] == 2


def test_readonly_reference_omits_only_host_marked_notes():
    from runtime.platform.models.llm import Message
    from runtime.sensing.gateway._collection_choice import _reference_messages

    goal = _URL + " " + _PREFERENCE
    contract = Message(role="system", content="\n".join(STATIC_TURN_CONTRACTS))
    extra = Message(role="system", content="old task, internal")
    same = extra.model_copy()
    todo = Message(role="system", content="additional checklist")
    user = Message(role="user", content=goal)
    req = SimpleNamespace(messages=[contract, extra, same, todo, user])
    ctx = SimpleNamespace(
        intent=SimpleNamespace(raw=goal, normalized_goal=goal),
        req=req,
        _todo_protocol_required=False,
        _selection_retry=False,
        _code_change_task=False,
        _selector_extras=[extra],
        _optional_todo_notes=[todo],
    )
    projected = _reference_messages(ctx)
    assert projected == [contract, same, user] and projected[1] is same
    assert len(req.messages) == 5
    for field in ("_selection_retry", "_todo_protocol_required", "_code_change_task"):
        setattr(ctx, field, True)
        assert _reference_messages(ctx) == req.messages
        setattr(ctx, field, False)
    ctx.intent.raw = "more than the current task"
    assert _reference_messages(ctx) == req.messages
    ctx.intent.raw = goal
    req.messages.insert(1, Message(role="user", content="earlier request"))
    assert _reference_messages(ctx) == req.messages
