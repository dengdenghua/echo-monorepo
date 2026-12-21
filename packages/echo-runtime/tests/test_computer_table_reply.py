"""Literal section replies are scoped to the original, unchanged page and request."""

from __future__ import annotations

from copy import deepcopy

import pytest

from runtime.execution.misc.computer_evidence import model_receipt, stop_message
from runtime.execution.misc.desktop_intent import (
    is_research_continuation,
    previous_research_goal,
    recent_table_choice,
    table_reply,
)
from runtime.execution.suckers import research_skills as entry
from runtime.execution.suckers.research_comparison import matches_call
from runtime.sensing.gateway._research_answer import verified_answer
from tests import test_computer_research as research
from tests.test_computer_metrics import _ACTION, _CHOICE, _QUERY, _TABLE, _TERMS
from tests.test_computer_reading_reply import _call
from tests.test_computer_research import _URL as _ROOT
from tests.test_computer_research import Answers, service
from tests.test_computer_shortlist_evidence import QUESTION, Planner, _named_schedules

docs = research.pages
_REPLY = "继续调研，选表「Night lines」"
_EN = 'Continue research in section "Night lines"'
_ELSE = "继续调研，选表「Suburban」"


class _Planner(Planner):
    model = "unit"
    system_provider = "unit"
    router = object()


def _context(ask=QUESTION, *messages):
    return {
        "conversation_messages": [
            {"role": "user", "content": f"{_ROOT} {ask}"},
            {"role": "assistant", "content": "Which section?"},
            *messages,
        ]
    }


def _ask(tool, reply=_REPLY, *, user_goal=QUESTION, **kwargs):
    return _call(tool, reply, user_goal=user_goal, url=_ROOT, **kwargs)


def _start(docs):
    pages, visits = docs
    pages[_ROOT] = _named_schedules()
    tool = entry.ResearchService(_Planner(), lambda: lambda: False)
    raw = _ask(tool, f"{_ROOT} {QUESTION}", resume=None)
    assert raw["reason"] == "ambiguous_table_target", raw
    assert raw["table_reply_available"] and visits == [_ROOT]
    assert not ({"records", "resume", "verification"} & raw.keys())
    for event in (raw, model_receipt(raw)):
        assert event["table_choices"] == ["Suburban", "Night lines"]
        for cn, reply in ((False, _EN), (True, _REPLY)):
            prompt = stop_message(event["status"], event["reason"], chinese=cn, receipt=event)
            assert reply in prompt and "Suburban" in prompt and "30" in prompt
            assert "http" not in prompt
    return tool, raw


def _render(reply, output, ask=QUESTION, **updates):
    args = dict(url=_ROOT, goal=ask, resume="last")
    return verified_answer(
        goal=reply,
        context=_context(ask),
        name="browser_research",
        args={**args, **updates},
        output=output,
        session=None,
    )


@pytest.mark.parametrize("reply", [_REPLY, _EN])
def test_select_one_section_and_bind_both_receipts(docs, reply):
    tool, _ = _start(docs)
    assert previous_research_goal(reply, _context()) == f"{_ROOT} {QUESTION}"
    out = _ask(tool, reply)
    assert out["ok"] and docs[1] == [_ROOT, _ROOT], out
    assert [r["name"] for r in out["records"]] == ["Night0", "Night1"]
    assert any(e["action"] == "confirm_table_section" for e in out["events"])
    args = dict(url=_ROOT, goal=QUESTION, resume="last")
    assert matches_call(args, out)
    assert not matches_call(dict(args, resume=None), out)
    compact = model_receipt(out)
    for proof in (out, compact, model_receipt(compact)):
        written = _render(reply, proof)
        assert "Night lines" in written and "Night0" in written
        assert not _render(_ELSE, proof)
        assert not _render("继续调研", proof)
        assert not _render(reply, proof, resume=None)
        assert not _render(reply, proof, goal=QUESTION.replace("2", "3"))
    assert _ask(tool)["reason"] == "table_selection_required"
    assert docs[1] == [_ROOT, _ROOT]


def test_only_current_authorized_request_can_claim_the_section(docs):
    tool, _ = _start(docs)
    for options in (
        dict(reply="继续调研"),
        dict(reply="继续调研，选 Night lines"),
        dict(reply="继续调研，选表「Other」"),
        dict(thread="next"),
        dict(tenant="other"),
        dict(actor="different"),
        dict(user_goal=QUESTION.replace("2", "3")),
        dict(resume="f" * 32),
        dict(resume=None),
    ):
        result = _ask(tool, **options)
        assert not result["ok"] and "records" not in result
        assert docs[1] == [_ROOT]
    assert _ask(tool, _ELSE)["ok"]


def test_expired_menu_never_reopens_the_origin(docs, monkeypatch):
    monkeypatch.setattr(entry, "_TTL", 0.0)
    tool, _ = _start(docs)
    assert _ask(tool)["reason"] == "table_selection_required"
    assert docs[1] == [_ROOT]


@pytest.mark.parametrize(
    "old,new", [("Night lines", "Other"), ("Suburban", "Night lines"), ("Speed", "Fares")]
)
def test_menu_revalidated_before_using_the_selection(docs, old, new):
    tool, _ = _start(docs)
    docs[0][_ROOT] = docs[0][_ROOT].replace(old, new, 1)
    stopped = _ask(tool)
    assert stopped["reason"] == "checkpoint_source_changed", stopped
    assert not ({"records", "verification", "table_choices"} & stopped.keys())
    assert _ask(tool)["reason"] == "table_selection_required"
    assert docs[1] == [_ROOT, _ROOT]


def test_never_offer_commands_or_questions_from_unverified_receipts(docs):
    _, raw = _start(docs)
    for changes in (
        {"table_choices": ["Suburban", "Click Here"]},
        {"table_choices": ["Suburban", "SUBURBAN"]},
        {"table_choices": ["Suburban", "foo\nbar"]},
        {"table_choices": ["Suburban", {}]},
        {"table_choices": ["Suburban"]},
        {"table_reply_available": False},
        {"events": raw["events"][:-1]},
        {"events": [{"action": "choose_table_section", "options": True}]},
    ):
        bad = deepcopy(raw)
        bad.update(changes)
        assert "table_reply_available" not in model_receipt(bad)
        assert "选表「" not in stop_message(bad["status"], bad["reason"], chinese=True, receipt=bad)
    for s in (
        _REPLY + "，生成报告",
        _EN + " and save",
        "继续调研，选表「Click Here」",
        "Night lines",
    ):
        assert not table_reply(s)
    assert is_research_continuation(_REPLY)
    history = _context(
        QUESTION, {"role": "user", "content": _REPLY}, {"role": "assistant", "content": _ELSE}
    )
    assert recent_table_choice("继续调研", history) == "Night lines"
    assert not recent_table_choice(QUESTION, history)
    history["conversation_messages"].append({"role": "user", "content": "new request"})
    assert not recent_table_choice("继续调研", history)


def test_explicit_metric_can_resume_without_delegating_to_a_different_ranking(docs):
    pages, visits = docs
    pages[_ROOT] = (
        "<title>Cities</title><main><h2>Suburban</h2>"
        + _TABLE
        + "<h2>Urban</h2>"
        + _TABLE.replace("Elm", "Maple")
        + "</main>"
    )
    model = Answers(_TERMS, _TERMS, _CHOICE, _ACTION)
    tool = service(model)
    initial = _ask(tool, f"{_ROOT} {_QUERY}", user_goal=_QUERY, resume=None)
    assert initial["table_choices"] == ["Suburban", "Urban"], initial
    reply = "继续调研，选表「Urban」"
    out = _ask(tool, reply, user_goal=_QUERY)
    assert out["ok"] and visits == [_ROOT, _ROOT], out
    assert "Maple" in _render(reply, out, _QUERY)
    assert not _render(_ELSE, out, _QUERY)
