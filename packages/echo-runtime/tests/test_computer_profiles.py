"""Profile names need an explicit scope, a visible row link and a checked full name."""

from __future__ import annotations

import copy
import json
from contextlib import contextmanager
from dataclasses import replace
from types import SimpleNamespace

import pytest

from runtime.execution.misc.computer_evidence import has_verified_outcome, model_receipt
from runtime.execution.misc.metric_intent import rank_comparison
from runtime.execution.suckers import research_skills as entry
from runtime.execution.suckers.browser_launch import launch_chromium
from runtime.execution.suckers.research_contract import (
    Finding,
    Inquiry,
    ResearchStop,
    RunLog,
    indexed_table,
    record_index,
    validate_findings,
)
from runtime.execution.suckers.research_intent import comparison_entries
from runtime.execution.suckers.research_profiles import permitted_link
from runtime.execution.tool_engine.tool_protocol import normalize_tool_result
from runtime.sensing.gateway._research_answer import collection_request, verified_answer
from runtime.sensing.model_router.models import ToolCall
from tests.conftest import requires_chromium
from tests.test_computer_research import Answers, service

_A = "https://list.test/annual/2030/"
_B = "https://archive.test/list/"
_P = "https://list.test/profiles/11"
_Q = "https://list.test/profiles/22"
_EN = "On each page, find the 2 drivers with the most points. Compare ranks by name."
_GAP = " Which shared names have the largest rank gap?"
_ADD = " Use first-site profile links to verify full names."
_CN = "分别在两个页面找出积分最高的 2 位车手，按名称对照排名。"
_CNOW = "用第一站的资料页核对全名。"
_GOAL = _EN + _GAP + _ADD
_LEFT = """<table><thead><tr><th>Driver</th><th>Points</th></tr></thead>
<tbody><tr><td><a href="/profiles/22">García</a><div>Air</div></td><td>3</td></tr>
<tr><td><a href="/profiles/11">West</a><div>Blue</div></td><td>5</td></tr>
<tr><td><a href="/profiles/33">Hsu</a></td><td>2</td></tr></tbody></table>"""
_RIGHT = """<table><thead><tr><th>Driver</th><th>Points</th></tr></thead>
<tbody><tr><td>Lee García</td><td>100</td></tr>
<tr><td>Sam West</td><td>35</td></tr></tbody></table>"""
_PICK = {"next": "verify_profiles", "list": "A", "count": 2}
_BASE = [
    {"entity": ["driver", "drivers", "车手"], "measure": ["points", "积分"]},
    {"entity": "Driver", "measure": "Points"},
    {"collect": 1},
]


def _args(goal=_GOAL):
    return {"url": _A, "compare_url": _B, "goal": goal}


def _prompt(goal=_GOAL):
    return f"{_A} {_B} {goal}"


@pytest.fixture
def sites(monkeypatch):
    requires_chromium()
    from playwright.sync_api import sync_playwright

    html = {
        _A: _LEFT,
        _B: _RIGHT,
        _P: "<title>Sam West: Career</title><h1 style='text-transform:uppercase'><span>17</span> Sam West</h1>",
        _Q: "<h1>Lee García</h1>",
    }
    visits = []
    with sync_playwright() as pw, launch_chromium(pw.chromium) as browser:

        @contextmanager
        def page(home, log):
            assert not browser.contexts
            with browser.new_context(offline=True, service_workers="block") as ctx:

                def serve(route):
                    url = route.request.url
                    visits.append(url)
                    if url not in html or not (url == home or (home == _A and url in (_P, _Q))):
                        route.abort()
                    else:
                        route.fulfill(content_type="text/html; charset=utf-8", body=html[url])

                ctx.route("**/*", serve)
                yield ctx.new_page()

        monkeypatch.setattr(entry, "public_page", page)
        monkeypatch.setattr(
            entry, "start_url", lambda u: u if u in (_A, _B) else pytest.fail("entry")
        )
        yield html, visits


@pytest.mark.parametrize("goal", [_GOAL, _EN + _ADD, _CN + _CNOW])
def test_first_profiles_are_checked_in_rank_order_before_exact_comparison(sites, goal):
    _, visits = sites
    question = rank_comparison(goal)
    assert question.profiles and question.rank_gap == (_GAP in goal)
    assert comparison_entries(_prompt(goal)) == (_A, _B)
    assert collection_request(_prompt(goal), {}) == ("browser_research", goal)
    model = Answers(*_BASE, _PICK, *_BASE)
    result = service(model).run(**_args(goal))
    assert result["ok"] and has_verified_outcome("browser_research", result), result
    assert visits == [_A, _P, _Q, _B] and not model.answers
    assert all("West" not in m and _P not in m for m in model.messages)
    assert json.loads(model.messages[3]) == {"selected_rows": 2, "unique_links": 2}
    plan = Inquiry(**result["plan"])
    rows = [Finding(**data) for data in result["records"]]
    assert [row.name for row in rows] == ["Sam West", "Lee García", "Lee García", "Sam West"]
    assert [row.fields[4][1] for row in rows] == ["2", "1", "2", "1"]
    if question.rank_gap:
        assert all(r.fields[7][1] == "1" for r in rows)
    assert [v for _, v in rows[0].fields[-3:]] == ["West Blue", "West", _P]
    assert [v for _, v in rows[3].fields[-3:]] == ["Sam West", "—", "—"]
    index = record_index(rows)
    compact = model_receipt(result)
    compact.pop("records", None)
    compact["record_index"] = index
    assert has_verified_outcome("browser_research", json.loads(json.dumps(compact)))
    kw = dict(
        goal=_prompt(goal),
        context={},
        name="browser_research",
        args=_args(goal),
        output=compact,
        session=SimpleNamespace(),
    )
    answer = verified_answer(**kw)
    assert "Sam West" in answer and _P in answer and "West Blue" in answer, answer
    plain = goal.replace(_ADD, "").replace(_CNOW, "")
    assert not verified_answer(**{**kw, "goal": _prompt(plain)})
    assert normalize_tool_result(
        ToolCall(id="t", name="browser_research", input=_args(plain)), result
    ).is_error
    for col, value in (
        (-1, _B),
        (-1, _Q),
        (-2, "East"),
        (-3, "East Blue"),
        (0, "Sam East"),
        (4, "1"),
    ):
        changed = copy.deepcopy(index)
        changed["values"][0][col] = value
        with pytest.raises(ResearchStop):
            validate_findings(plan, indexed_table(plan, changed))
    with pytest.raises(ResearchStop):
        validate_findings(replace(plan, profiles=False), rows)


def test_no_grant_no_profile_read(sites):
    _, visits = sites
    result = service(Answers(*_BASE, *_BASE)).run(**_args(_EN + _GAP))
    assert result["ok"] and visits == [_A, _B], result
    assert not result["plan"].get("profiles")
    assert all(row["fields"][4][1] == "未入选另一榜" for row in result["records"])


@pytest.mark.parametrize(
    "text",
    [
        _EN + " Use second-site profile links to verify full names.",
        _EN + " Do not use first-site profile links to verify full names.",
        _EN + " Look at both profiles and guess the same people.",
        _GOAL + " Then save the account.",
        _GOAL.replace("2 drivers", "9 drivers"),
        _CN + "用第二站的资料页核对全名。",
        _CN + "不要" + _CNOW,
        _CN + _CNOW + "打开登录页面。",
    ],
)
def test_no_unrequested_expansion(text):
    assert not rank_comparison(text)
    assert not comparison_entries(_prompt(text))


@pytest.mark.parametrize(
    "url",
    [
        _A,
        _B,
        "https://list.test.evil.test/east",
        "https://list.test:443/profiles/1",
        "http://list.test/profiles/2",
        _Q + "?token=opaque",
        _Q + "#",
        _Q + "?page=1",
        "https://list.test/api/some",
        "https://list.test/people/delete/2",
        "https://list.test/a/../logout",
        "https://list.test/x/a%252fb",
        _Q + ".pdf",
        "file:///tmp/1",
        "data:text/html,some",
    ],
)
def test_constrained_profile_addresses(url):
    assert not permitted_link(_A, url)


@pytest.mark.parametrize(
    "change", ["offsite", "more", "extra", "same", "alias", "download", "noanchor", "empty"]
)
def test_ambiguous_or_non_profile_links_stop_before_any_visit(sites, change):
    html, visits = sites
    for old, new in {
        "offsite": [("/profiles/22", _B)],
        "more": [("García</a>", "García</a><a href='/also'>Other</a>")],
        "extra": [("<div>Air</div>", " Air")],
        "same": [("/profiles/22", "/profiles/11")],
        "alias": [("García", "West")],
        "download": [('href="/profiles/22"', 'download href="/profiles/22"')],
        "noanchor": [('<a href="/profiles/22">García</a>', "García")],
        "empty": [
            (
                '<a href="/profiles/22">García</a>',
                "<a href='/profiles/22' style='display:none'>García</a>Cool",
            )
        ],
    }[change]:
        html[_A] = html[_A].replace(old, new)
    result = service(Answers(*_BASE, _PICK)).run(**_args())
    assert not result["ok"] and visits == [_A], result
    assert result["reason"].startswith("profile_") and "resume" not in result


@pytest.mark.parametrize(
    "text",
    [
        "<h1>Sam East</h1>",
        "<h1>Sam WEST</h1>",
        "<h1>West</h1>",
        "<h1 style='opacity:0'>Sam West</h1>",
        "<title>Sam West</title><h1>99 Sam West</h1>",
        "<title>Sam East</title><h1 style='text-transform:uppercase'><span>17</span> Sam West</h1>",
        "<h1>Sam West</h1><h1>Ali West</h1>",
        "<form><input type=password></form><h1>Sam West</h1>",
    ],
)
def test_unverified_title_never_reaches_second_site(sites, text):
    html, visits = sites
    html[_P] = text
    result = service(Answers(*_BASE, _PICK)).run(**_args())
    assert not result["ok"] and visits == [_A, _P] and "records" not in result, result
    assert "resume" not in result and result["reason"] in (
        "profile_name_unverified",
        "manual_input_required",
    )


@pytest.mark.parametrize("change", ["same", "anchor", "name", "row"])
def test_revocation_after_first_profile_rechecks_all_sources(sites, monkeypatch, change):
    html, visits = sites

    def on_add(self, action, **facts):
        original(self, action, **facts)
        if action == "verify_profile":
            paused.append(True)

    original = RunLog.add
    paused = []
    monkeypatch.setattr(RunLog, "add", on_add)
    model = Answers(*_BASE, _PICK, *_BASE)
    runner = service(model)
    runner.begin = lambda: lambda: bool(paused)
    first = runner.run(**_args())
    assert first["status"] == "cancelled" and first["verified_sections"] == 1, first
    assert visits == [_A, _P] and "records" not in first
    runner.begin = lambda: lambda: False
    if change == "anchor":
        html[_A] = html[_A].replace("/profiles/22", "/profiles/23")
    elif change == "name":
        html[_P] = "<h1>Alex West</h1>"
    elif change == "row":
        html[_A] = html[_A].replace("Air", "Sea")
    result = runner.run(**_args(), resume=first["resume"])
    if change == "same":
        assert result["ok"] and visits == [_A, _P, _A, _P, _Q, _B], result
        assert sum(e["action"] == "recheck_profile" for e in result["events"]) == 1
    else:
        assert result["reason"] == "checkpoint_source_changed" and "resume" not in result, result
        assert _Q not in visits and _B not in visits


def test_a_resume_counts_verified_profiles_separately_from_paginated_tables():
    from runtime.execution.suckers.browser_research import ResearchState
    from runtime.execution.suckers.research_skills import ResearchCheckpoints

    saved = ResearchCheckpoints()

    def complete():
        return ResearchState(
            plan=Inquiry(("Driver",), 8, "number", "highest"), sections=[[]], proofs=[[object()]]
        )

    left, right = complete(), complete()
    state = ResearchState(sides=(left, right))
    left.profile_links = tuple((str(i), "West", _P) for i in range(8))
    saved.put("bound", state)
    for n in range(9):
        left.profile_names = ["name"] * n
        assert saved.progress("bound") == (2, 2 + n)
    left.profile_names.append("another")
    assert saved.progress("bound") is None
    left.profile_names = []
    right.profile_names = ["name"] * 8
    assert saved.progress("bound") is None
    right.profile_names = []
    left.proofs[0].extend([object()] * 7)
    assert saved.progress("bound") is None


def test_the_model_cannot_introduce_a_url_or_expand_profile_count(sites):
    _, visits = sites
    model = Answers(*_BASE, {**_PICK, "url": _P}, {**_PICK, "list": "B"}, {**_PICK, "count": 3})
    result = service(model).run(**_args())
    assert not result["ok"] and visits == [_A] and "records" not in result
    assert result["reason"] == "invalid_model_plan"
