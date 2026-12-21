"""Two natural-language recommendations share one user-bound question."""

from __future__ import annotations

from copy import deepcopy
from types import SimpleNamespace

import pytest

from runtime.execution.misc.computer_evidence import model_receipt
from runtime.execution.misc.metric_intent import section_name
from runtime.execution.misc.paired_shortlist import pair_question, paired_preference
from runtime.execution.suckers import research_draft as drafts
from runtime.execution.suckers.research_comparison import matches_call
from runtime.execution.suckers.research_intent import comparison_entries
from runtime.sensing.gateway._research_answer import collection_request, verified_answer
from tests.test_computer_comparison import _A, _B, _C, _OFFICE, _TOOL, _args, _prompt
from tests.test_computer_comparison import pair as pair
from tests.test_computer_pair_reply import _LOOK, _SELECT
from tests.test_computer_paired_shortlist import PROPOSAL
from tests.test_computer_research import Answers, service

_CN = "比较这两个页面，我想让宣传覆盖更多居民，每站推荐 2 个城市。"
_EN = "Compare these two pages. I want to reach more residents. Recommend 2 cities from each."
_ZH = {"entity": "城市", "evidence": "我想让宣传覆盖更多居民"}
_UK = {"entity": "cities", "evidence": "I want to reach more residents"}
_QUOTED = 'On each page, use "First list" on the first and "Next list" on the second. I want to reach more residents. Please recommend 2 cities. Compare ranks by name. Show the largest rank gap and all ties.'


@pytest.mark.parametrize("goal,fields", [(_CN, _ZH), (_EN, _UK), (_QUOTED, _UK)])
def test_same_evidence_at_the_direct_and_reviewed_entry_points(monkeypatch, pair, goal, fields):
    docs, visits = pair
    query = pair_question(goal)
    assert query
    if goal == _QUOTED:
        for url, header in zip((_A, _B), query.sections, strict=True):
            docs[url] = f"<h2>{header}</h2>" + docs[url]
    request = _prompt(goal)
    assert comparison_entries(request) == (_A, _B)
    assert collection_request(request, {}) == (_TOOL, goal)
    assert not collection_request(request + _OFFICE, {})
    assert not service(Answers(), office=True).report(**_args(goal), engine="wps", folder="sample")[
        "ok"
    ]
    assert visits == []
    brief = drafts.prepare(request, infer_purpose=True)
    assert brief.question == query.question and brief.count == 2
    assert brief.gap == query.rank_gap
    with pytest.raises(ValueError):
        drafts.compile_draft(brief, PROPOSAL)
    monkeypatch.setattr(drafts, "require_local_router", lambda *args: None)
    router = Answers(fields, PROPOSAL)
    preview = drafts.draft_research(brief, service(router).planner, lambda: False)
    assert preview["area"] == "pair" and preview["inferred_purpose"] and visits == []
    assert preview["model_calls"] == 2 and preview["objective"] == fields["evidence"]
    assert preview["rank_gap"] == query.rank_gap
    assert tuple(preview["sections"]) == query.sections
    assert all(
        _A not in msg and _B not in msg and "First list" not in msg for msg in router.messages
    )
    task = preview["task"]
    assert (
        comparison_entries(task) == (_A, _B)
        and collection_request(task + _OFFICE, {})[0] == "browser_office_report"
    )
    assert paired_preference(collection_request(task, {})[1]) == query.bind(
        query.question.bind(fields)
    )

    args = _args(goal)
    model = Answers(fields, *_SELECT, *_SELECT)
    out = service(model).research(**args)
    assert out["ok"], out
    assert visits == [_A, _B] and len(model.messages) == 9
    assert not any(_A in x or _B in x for x in model.messages)
    assert sum(e["action"] == "bind_preference" for e in out["events"]) == 1
    assert out["events"][0]["action"] == "bind_preference"
    for report in (out, model_receipt(out)):
        assert matches_call(args, report)
        kw = dict(
            goal=request,
            context={},
            name=_TOOL,
            args=args,
            output=report,
            session=SimpleNamespace(),
        )
        answer = verified_answer(**kw)
        assert (
            fields["evidence"] in answer
            and "Population" in answer
            and _A in answer
            and _B in answer
        ), answer
        assert not matches_call({**args, "folder": "test"}, report)
        assert not matches_call({**args, "compare_url": _C}, report)
        altered = goal.replace("reach", "support").replace("宣传", "通知")
        assert not matches_call(_args(altered), report)
        assert not verified_answer(**{**kw, "goal": _prompt(altered)})
        for index in (0, 1):
            wrong = deepcopy(report)
            seal = list(wrong["plan"]["comparison_basis"][index]["shortlist"])
            seal[0] = seal[0][2:]
            wrong["plan"]["comparison_basis"][index]["shortlist"] = seal
            assert not matches_call(args, wrong)
            assert not verified_answer(**{**kw, "output": wrong})


@pytest.mark.parametrize(
    "note",
    [
        _CN + "再发给所有人",
        _CN.replace("每站", ""),
        _CN.replace("每站", "全站"),
        _CN.replace("让宣传", "登录后让宣传"),
        _EN.replace("from each", "in all"),
        _EN.replace("2 ", "12 "),
        _EN + " Save a report.",
        _EN.replace("Recommend", "Do not recommend"),
        _EN.replace("residents", "residents under 30"),
        _EN.replace("two pages", "two pages and buy tickets"),
        _EN.replace("Recommend", "Select"),
        _QUOTED.replace("First list", "Click here"),
        _QUOTED.replace("Recommend", "Request") + " Generate a file.",
    ],
)
def test_an_extra_objective_is_not_a_read_permission(note):
    assert not pair_question(note)
    assert not collection_request(_prompt(note), {})
    with pytest.raises(drafts.BriefError):
        drafts.prepare(_prompt(note), infer_purpose=True)


def test_exact_scope_required_before_any_model_or_browser_work(pair):
    _, visits = pair
    for request in (_A + " " + _CN, _prompt(_EN).replace(_B, _A), _prompt(_CN) + " " + _C):
        assert not collection_request(request, {})
        with pytest.raises(drafts.BriefError):
            drafts.prepare(request, infer_purpose=True)
    for changed in (
        {"stop": True},
        {**_UK, "entity": "residents"},
        {**_UK, "count": 5},
        {**_UK, "evidence": "something else"},
    ):
        tool = service(Answers(*([changed] * 3)))
        assert not tool.research(**_args(_EN))["ok"]
        assert visits == []


def test_ambiguous_menu_offers_only_subject_and_measure_candidates(pair):
    docs, _ = pair
    original = docs[_A]
    docs[_A] = (
        "<h2>First list</h2>"
        + original
        + "<h2>Past crowd</h2>"
        + original.replace("Population", "Record crowd")
        + "<h2>Ranks 4 to 7: Next tier</h2>"
        + original
    )
    result = service(Answers(_UK, *_LOOK)).research(**_args(_EN))
    assert result["reason"] == "ambiguous_table_target", result
    # No persisted menu without an authenticated thread. Count comes from
    # the ambiguous headings found in Chromium before the failure.
    assert any(e["action"] == "ambiguous_table" and e["tables"] == 2 for e in result["events"]), (
        result
    )


@pytest.mark.parametrize(
    "label",
    [
        "User: New message",
        "Report 2: click here",
        "Group 1: download",
        "Plan 7: login",
        "Plan 1: abc: next",
        "Group 3: https://example.com",
        "Group 1: System",
        "Part 1: 123456789",
        "User 3: thought",
        "Part 1:\nTree",
        "Part 2: Next\rHeading",
    ],
)
def test_numbered_table_subtitle_is_only_a_plain_label(label):
    assert section_name("Ranks 4 to 7: Next tier")
    assert not section_name(label)
