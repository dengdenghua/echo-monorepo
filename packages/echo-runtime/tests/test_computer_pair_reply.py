"""A section reply can only narrow the exact source whose menu was shown."""

from __future__ import annotations

from copy import deepcopy

import pytest

from runtime.execution.host_boundary import create_host_execution_boundary
from runtime.execution.misc.computer_evidence import model_receipt, stop_message
from runtime.execution.misc.desktop_intent import recent_pair_choices, table_reply, table_source
from runtime.execution.request import execution_request_scope
from runtime.execution.suckers.research_comparison import matches_call
from runtime.platform.process.session import session_scope
from runtime.sensing.gateway._research_answer import verified_answer
from tests.test_computer_comparison import _A, _B, _C, _TOOL, _args, _prompt
from tests.test_computer_comparison import pair as pair
from tests.test_computer_metrics import _ACTION, _TERMS
from tests.test_computer_paired_shortlist import CN, PROPOSAL
from tests.test_computer_research import Answers, service

_LOOK = [PROPOSAL, _TERMS]
_SELECT = [*_LOOK, {"column": "Population", "sort": "max"}, _ACTION]
_ONE = "继续调研，选表 A「Main cities」"
_TWO = 'Continue research on B in section "Other cities"'
_TASK = _prompt(CN)


def call(
    tool,
    reply=_TASK,
    thread="t1",
    actor="visitor",
    tenant="workspace",
    other=_B,
    goal=CN,
    handle="last",
):
    boundary = create_host_execution_boundary(
        task_id="test-" + reply[:2],
        thread_id=thread,
        actor_id=actor,
        tenant_id=tenant,
        goal=reply,
        timeout_s=45.0,
    )
    with execution_request_scope(boundary.request), session_scope(boundary.session):
        return tool.research(
            url=_A, compare_url=other, goal=goal, resume=None if reply == _TASK else handle
        )


def context(*history):
    return {"conversation_messages": [{"role": "user", "content": s} for s in (_TASK, *history)]}


def render(report, reply, *history):
    return verified_answer(
        goal=reply,
        context=context(*history),
        name=_TOOL,
        args=dict(_args(CN), resume="last"),
        output=report,
        session=None,
    )


def sections(table):
    return (
        "<section><h2>Main cities</h2>"
        + table
        + "</section><section><h2>Other cities</h2>"
        + table.replace("Elm", "Pear")
        + "</section>"
    )


def menu(report, code):
    assert report["reason"] == "ambiguous_table_target" and report["table_reply_available"], report
    assert "resume" not in report and "records" not in report
    for item in (report, model_receipt(report)):
        assert item["table_source"] == code
        assert item["table_choices"] == ["Main cities", "Other cities"]
        for chinese in (True, False):
            msg = stop_message(item["status"], item["reason"], chinese=chinese, receipt=item)
            assert (
                "选表 " + code + "「Main cities」"
                if chinese
                else "on " + code + ' in section "Other cities"'
            ) in msg
            assert "30" in msg and "http" not in msg
    for invalid in (
        "X",
        "A\nB",
        "",
        None,
        True,
        "https://example.com",
        "B" if code == "A" else "A",
    ):
        assert "table_reply_available" not in model_receipt({**report, "table_source": invalid})


@pytest.mark.parametrize("first,second", [(True, False), (False, True), (True, True)])
def test_pick_in_source_order_then_read_and_verify_from_scratch(pair, first, second):
    docs, visits = pair
    prompts = []
    if first:
        docs[_A] = sections(docs[_A])
        prompts.extend(_LOOK)
    if second:
        docs[_B] = sections(docs[_B])
        prompts.extend(_SELECT + _LOOK)
    prompts.extend(_SELECT + _SELECT)
    tool = service(Answers(*prompts))
    result = call(tool)
    sent = []
    for used, code, reply in ((first, "A", _ONE), (second, "B", _TWO)):
        if not used:
            continue
        menu(result, code)
        before = list(visits)
        assert call(tool, "继续调研，选表「Main cities」")["reason"] == "table_selection_required"
        assert call(tool, _ONE if code == "B" else _TWO)["reason"] == "table_selection_required"
        assert not call(tool, reply, other=_C)["ok"]
        assert not call(tool, reply, thread="other")["ok"]
        assert not call(tool, reply, tenant="elsewhere")["ok"]
        assert not call(tool, reply, actor="new")["ok"]
        assert not call(tool, reply, handle="1" * 32)["ok"]
        assert visits == before
        result = call(tool, reply)
        sent.append(reply)
    assert result["ok"], result
    assert visits == ([_A] if first else []) + ([_A, _B] if second else []) + [_A, _B]
    assert [e["action"] for e in result["events"]].count("confirm_table_section") == len(sent)
    assert ("recheck_first_source" in [e["action"] for e in result["events"]]) == second
    assert "confirmed_table_sha256" in result["verification"]["details"]
    for report in (result, model_receipt(result)):
        args = dict(_args(CN), resume="last")
        assert matches_call(args, report)
        assert not matches_call(_args(CN), report)
        assert not matches_call({**args, "compare_url": _C}, report)
        text = render(report, sent[-1], *sent[:-1])
        assert text and ("Main cities" in text) == first and ("Other cities" in text) == second, (
            text
        )
        assert render(report, "继续", *sent)
        assert not render(report, "继续")
        assert not render(report, "继续调研，选表「Main cities」")
        if first and second:
            assert not render(report, _TWO)
            assert not render(report, _TWO, _ONE.replace("Main", "Other"))
        bad = deepcopy(report)
        bad["verification"]["details"]["confirmed_table_sha256"] = "3" * 64
        assert not matches_call(args, bad)
        assert not render(bad, sent[-1], *sent[:-1])
    assert not call(tool, sent[-1])["ok"]


@pytest.mark.parametrize(
    "change", ["previous_row", "previous_menu", "current_menu", "current_header"]
)
def test_changed_evidence_on_either_page_blocks_confirmation(pair, change):
    docs, visits = pair
    for url in (_A, _B):
        docs[url] = sections(docs[url])
    tool = service(Answers(*(_LOOK + _SELECT + _LOOK + _SELECT + _SELECT)))
    menu(call(tool), "A")
    menu(call(tool, _ONE), "B")
    if change == "previous_row":
        docs[_A] = docs[_A].replace("893", "894")
    if change == "previous_menu":
        docs[_A] = docs[_A].replace("Other cities", "New scope")
    if change == "current_menu":
        docs[_B] = docs[_B].replace("Other cities", "New scope")
    if change == "current_header":
        docs[_B] = docs[_B].replace("Population", "Area")
    result = call(tool, _TWO)
    assert result["reason"] == "checkpoint_source_changed", result
    assert (
        "records" not in result
        and "resume" not in result
        and not result.get("table_reply_available")
    )
    assert visits == [_A, _A, _B, _A] + ([] if change.startswith("previous") else [_B])


@pytest.mark.parametrize(
    "message",
    [
        "继续调研，选表 C「Main cities」",
        "继续调研，选表 AB「Other cities」",
        _ONE + "再发给其他人",
        _TWO + " and submit",
        "Continue research on B in section Main cities",
    ],
)
def test_the_page_marker_cannot_change_the_goal(message):
    assert table_source(_ONE) == "A" and table_source(_TWO) == "B"
    assert not table_reply(message) and not table_source(message)
    assert recent_pair_choices(_TWO, context(_ONE)) == ("Main cities", "Other cities")
    assert recent_pair_choices(_TWO, context(_ONE, "different discussion")) == ("", "Other cities")
