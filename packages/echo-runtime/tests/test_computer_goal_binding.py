"""The arguments inspected at the tool boundary and at the end of a turn must agree."""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from runtime.evals._computer_chat import isolated_home
from runtime.evals._computer_host import execute_turn
from runtime.execution.misc.metric_intent import metric_request
from runtime.execution.suckers import research_skills
from runtime.execution.suckers.browser_research_model import ResearchPlanner
from runtime.execution.suckers.research_contract import Inquiry, table_row
from runtime.platform.models.llm import ModelResponse, ModelStreamEvent, ToolCall
from tests.test_computer_chat import _URL
from tests.test_computer_chat import listing as listing


@pytest.mark.parametrize(
    ("goal", "proposal"),
    [
        ("找出直径最大的 2 颗行星。", "列出两颗直径最大的行星"),
        ("Find the 2 rivers with the greatest length.", "The two longest rivers"),
        ("找出 2023 年人口最多的 2 个城市。", "找出 2024 年人口最多的 2 个城市。"),
    ],
)
def test_model_shorthand_cannot_override_the_original_metric_or_suppress_verified_rows(
    listing, tmp_path, monkeypatch, goal, proposal
):
    task = metric_request(goal)
    assert task
    calls = []

    class Shortened:
        def call_stream(self, request):
            calls.append(request)
            assert len(calls) == 1
            spec = next(s for s in request.tools if s.name == "browser_research")
            assert spec.input_schema["properties"]["goal"]["enum"] == [goal]
            yield ModelStreamEvent(
                type="tool_use",
                tool_call=ToolCall(
                    id="read", name="browser_research", input={"url": _URL, "goal": proposal}
                ),
            )
            yield ModelStreamEvent(type="done", final=ModelResponse(text=""))

    def rank(page, home, instruction, planner, state, log):
        assert home == _URL and instruction == goal
        listing.append(home)
        name = task.entity
        column = task.qualified_measure
        state.plan = Inquiry(
            (name,),
            2,
            "number",
            "highest",
            table_only=True,
            table_mode="column",
            rank_column=column,
            rank_omitted=0,
            metric_goal=task.token,
        )
        return [
            table_row(name, [name, column], [label, value], home)
            for label, value in (("Omega", "90"), ("Alpha", "80"))
        ]

    monkeypatch.setattr(research_skills, "navigate", rank)
    with isolated_home():
        result, audit = execute_turn(
            ResearchPlanner(Shortened(), "mock"), root=tmp_path, url=_URL, goal=goal, chat=True
        )
    assert result.get("ok") and listing == [_URL], result
    assert (
        audit["stream_checked"] and audit["final_checked"] and audit["verified_gateway_receipt"]
    ), audit
    assert len(calls) == 1 and audit["calls"] == 1


def test_rebinding_requires_a_matching_fully_scoped_singleton_and_every_nontext_argument():
    from runtime.sensing.gateway._research_answer import bind_collection_instruction

    goal = "找出 2024 年客流量最高的 2 个车站。"
    original = _URL + " " + goal
    call = ToolCall(
        id="read",
        name="browser_research",
        input={"url": _URL, "goal": "车站客流量", "public_update": "正在读取"},
    )
    schema = {
        "properties": {
            "url": {"enum": [_URL]},
            "goal": {"enum": [goal]},
            "public_update": {"type": "string"},
        },
        "required": ["goal", "url"],
    }

    def bind(current=call, scope=original, fields=schema):
        return bind_collection_instruction(
            current, [SimpleNamespace(name=current.name, input_schema=fields)], scope
        )

    assert bind().input == dict(call.input, goal=goal)
    assert call.input["goal"] != goal
    for change in (
        {"url": _URL + "other/"},
        {"resume": "last"},
        {"compare_url": _URL},
        {"goal": ""},
        {"goal": None},
        {"extra": True},
        {"slides": True},
    ):
        modified = call.model_copy(update={"input": {**call.input, **change}})
        assert bind(modified) is modified
    incomplete = call.model_copy(update={"arguments_error": "invalid"})
    assert bind(incomplete) is incomplete
    for scope in ("继续", original.replace("2024", "2022"), original.replace("/entry/", "/other/")):
        assert bind(scope=scope) is call
    for override in (
        {"goal": {"enum": [goal, "other"]}},
        {"url": {}},
        {"unbound": {}},
        {"resume": {"enum": ["last"]}},
    ):
        assert bind(fields={**schema, "properties": {**schema["properties"], **override}}) is call
