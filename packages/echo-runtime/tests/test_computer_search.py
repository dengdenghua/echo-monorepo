"""Public search must be independently authorized, bound, and replayable."""

from __future__ import annotations

import copy
import json
from contextlib import contextmanager
from types import SimpleNamespace
from urllib.parse import urlencode

import pytest

from runtime.execution.misc.computer_evidence import has_verified_outcome, model_receipt
from runtime.execution.suckers import research_skills as entry
from runtime.execution.suckers.browser_launch import launch_chromium
from runtime.execution.suckers.research_contract import (
    Finding,
    Inquiry,
    ResearchStop,
    RunLog,
    fingerprint,
    index_digest,
    indexed_table,
    record_index,
    validate_findings,
)
from runtime.execution.suckers.research_search import request
from runtime.execution.tool_engine.tool_protocol import normalize_tool_result
from runtime.sensing.gateway._research_answer import collection_request, verified_answer
from runtime.sensing.model_router.models import ToolCall
from tests.conftest import requires_chromium
from tests.test_computer_metrics import _ACTION, _CHOICE, _TERMS
from tests.test_computer_research import Answers, service

_HOME = "https://catalog.test/shop/"
_TASK = "从本页第一张数据表按“Population”降序取前 2 行，保留所有列。"
_GOAL = "在本站分别搜索“North Bank”和“South”，每组" + _TASK
_TERMS_LIST = ["North Bank", "South"]
_START = {"action": "search", "queries": _TERMS_LIST}
_RANK = {"rank_column": "Population"}
_TOOL = "browser_research"


def _args(goal=_GOAL):
    return {"url": _HOME, "goal": goal}


def _url(term):
    return _HOME + "?" + urlencode({"keyword": term})


def _page(term="", offset=0):
    return f"""<!doctype html><meta charset="UTF-8"><h1>City archive</h1>
    <form method="get" action="/shop/">
    <label for="a">Search cities</label><input id="a" type="text" name="keyword" value="{term}">
    <button type="submit">Search</button></form>
    <table><thead><tr><th>City</th><th>Population</th></tr></thead>
    <tbody><tr><td>{term} Lake</td><td>{57 + offset}</td></tr>
    <tr><td>{term} Hill</td><td>{32 + offset}</td></tr>
    <tr><td>{term} Glen</td><td>{48 + offset}</td></tr></tbody></table>
    <script>document.forms[0].submit()</script>"""


@pytest.fixture
def site(monkeypatch):
    requires_chromium()
    from playwright.sync_api import sync_playwright

    html = {_HOME: _page(), **{_url(t): _page(t, i * 10) for i, t in enumerate(_TERMS_LIST)}}
    visits = []
    with sync_playwright() as pw, launch_chromium(pw.chromium) as browser:

        @contextmanager
        def page(url, log, *, static_html):
            assert static_html and not browser.contexts
            with browser.new_context(
                offline=True, service_workers="block", java_script_enabled=False
            ) as ctx:

                def dispatch(route):
                    assert route.request.method == "GET"
                    address = route.request.url
                    visits.append(address)
                    route.fulfill(content_type="text/html; charset=utf-8", body=html[address])

                ctx.route("**/*", dispatch)
                p = ctx.new_page()
                p._echo_static_html = True
                yield p

        monkeypatch.setattr(entry, "public_page", page)
        monkeypatch.setattr(
            entry, "start_url", lambda url: url if url == _HOME else pytest.fail(url)
        )
        yield html, visits


def _model():
    return Answers(_START, _RANK, _ACTION, _RANK, _ACTION)


@pytest.mark.parametrize("natural", [True, False])
def test_search_terms_and_every_source_survive_both_receipts(site, natural):
    _, visits = site
    g = (
        'Search this site separately for "North Bank" and "South". For each, find the 2 cities with the highest population.'
        if natural
        else _GOAL
    )
    prompt = _HOME + "\n" + g
    assert collection_request(prompt, {}) == (_TOOL, g)
    model = Answers(_START, *([_TERMS, _CHOICE, _ACTION] * 2)) if natural else _model()
    args = _args(g)
    answer = service(model).research(**args)
    assert answer["ok"], answer
    assert visits == [_HOME, *map(_url, _TERMS_LIST)] and not model.answers
    records = [Finding(**r) for r in answer["records"]]
    assert [row.name for row in records] == [
        f"{q} {n}" for q in _TERMS_LIST for n in ("Lake", "Glen")
    ]
    assert has_verified_outcome(_TOOL, answer)
    assert not normalize_tool_result(ToolCall(id="a", name=_TOOL, input=args), answer).is_error
    compact = model_receipt(answer)
    compact.pop("records", None)
    compact["record_index"] = record_index(records)
    compact = json.loads(json.dumps(compact))
    assert has_verified_outcome(_TOOL, compact)
    params = dict(
        goal=prompt, context={}, name=_TOOL, args=args, output=compact, session=SimpleNamespace()
    )
    text = verified_answer(**params)
    from runtime.evals._computer_chat import _records_covered

    def covered(message):
        return _records_covered(message, answer["records"], plan=answer["plan"])

    assert covered(text)
    assert not verified_answer(
        **{**params, "goal": prompt.replace(_HOME, "https://other.test/shop/")}
    )
    assert not covered(text.replace("| North Bank |", "| South |", 1))
    assert not covered(text.replace("South Glen", "South Hill"))
    assert not covered(text.replace(_url("North Bank"), _url("South")))
    assert (
        "North Bank Lake" in text
        and "South Glen" in text
        and ("Search term" if natural else "搜索词") in text
    ), text
    for wrong in [g.replace("South", "West"), g.replace("2", "1"), _TASK]:
        assert not verified_answer(**{**params, "goal": _HOME + "\n" + wrong})
        assert normalize_tool_result(
            ToolCall(id="b", name=_TOOL, input=_args(wrong)), answer
        ).is_error
    for change in ("source", "term", "entry", "key", "value", "rank"):
        fake = copy.deepcopy(compact)
        idx = fake["record_index"]
        data = fake["plan"]
        if change == "source":
            idx["sources"][0] += "&q=wrong"
        elif change == "term":
            data["topics"].reverse()
        elif change == "entry":
            data["search"][0] += "path/"
        elif change == "key":
            data["search"][1] = "s"
        elif change == "value":
            idx["values"][0][0] = "Other"
        else:
            idx["values"][0], idx["values"][1] = idx["values"][1], idx["values"][0]
        plan = Inquiry(**data)
        rows = indexed_table(plan, idx)
        details = fake["verification"]["details"]
        details["sha256"] = fingerprint([row.as_dict() for row in rows])
        details["index_sha256"] = index_digest(data, details, idx)
        with pytest.raises(ResearchStop):
            validate_findings(plan, rows)
        assert not has_verified_outcome(_TOOL, fake)


@pytest.mark.parametrize("change", ["", "home", "query", "other"])
def test_resuming_rechecks_search_box_and_entire_result_including_unranked_rows(
    site, monkeypatch, change
):
    html, visits = site
    model = _model()
    research = service(model)
    old = RunLog.add
    cancelled = False

    def observe(self, action, **kwargs):
        nonlocal cancelled
        old(self, action, **kwargs)
        if action == "collect" and len(visits) == 2:
            cancelled = True

    monkeypatch.setattr(RunLog, "add", observe)
    research.begin = lambda: lambda: cancelled
    first = research.run(**_args())
    assert first["status"] == "cancelled" and first["verified_sections"] == 1, first
    assert "records" not in first and len(visits) == 2
    a = _url(_TERMS_LIST[0])
    if change == "home":
        html[_HOME] = html[_HOME].replace("Search cities", "Search people")
    elif change == "query":
        html[a] = html[a].replace('value="North Bank"', 'value="Other"')
    elif change == "other":
        html[a] = html[a].replace(">32<", ">33<")
    research.begin = lambda: lambda: False
    answer = research.run(**_args(), resume=first["resume"])
    if change:
        assert not answer["ok"] and "records" not in answer and "resume" not in answer, answer
        assert visits == [_HOME, a, _HOME] + ([] if change == "home" else [a])
    else:
        assert answer["ok"] and answer["revalidated_pages"] == 1 and not model.answers, answer
        assert visits == [_HOME, a, _HOME, a, _url("South")]
    assert not research.run(**_args(), resume=first["resume"])["ok"]


@pytest.mark.parametrize(
    "original,replacement",
    [
        ('method="get"', 'method="post"'),
        ('action="/shop/"', 'action="https://elsewhere.test/"'),
        ('action="/shop/"', 'action="/archive/"'),
        ('name="keyword"', 'name="token"'),
        ("<button", '<input type="hidden" name="auth" value="private"><button'),
        ('type="text"', 'type="password"'),
        ('type="text"', 'readonly type="text"'),
        ('type="text"', 'style="display:none" type="text"'),
        ("<button", '<button formaction="/change"'),
        ("<button", '<button name="submit"'),
        ("<button", '<button onclick="danger()"'),
        ('value=""', 'value="private"'),
        ("Search cities", "Type a word"),
        ("Search</button>", "Delete</button>"),
        (
            "<table>",
            '<form action="/shop/"><input type="search" name="q" placeholder="Search for codes"><button>Search</button></form><table>',
        ),
    ],
)
def test_only_one_visible_public_get_control_without_extra_data(site, original, replacement):
    html, visits = site
    html[_HOME] = html[_HOME].replace(original, replacement)
    model = _model()
    answer = service(model).research(**_args())
    expected = "manual_input_required" if "password" in replacement else "public_search_unavailable"
    assert answer.get("reason") == expected, answer
    assert not model.messages and visits == [_HOME]


@pytest.mark.parametrize(
    "bad",
    [
        {"action": "search", "queries": ["South", "North Bank"]},
        {"action": "search", "queries": ["Other"]},
        {**_START, "url": "https://other.test/"},
        {**_START, "action": "submit"},
        {"action": "stop"},
    ],
)
def test_untrusted_model_cannot_invent_modify_or_reorder_queries(site, bad):
    _, visits = site
    answer = service(Answers(bad, bad, bad)).research(**_args())
    assert not answer["ok"] and visits == [_HOME], answer


@pytest.mark.parametrize(
    "bad",
    [
        "token 42",
        "订单 123456",
        "A@host",
        "1234",
        "private key",
        "john/doe",
        "1234 1234 1234",
        "abc&price",
        "abc?x",
        "a%20b",
        "下载文件",
        "a\nb",
        "password",
        "A" * 50,
        "foo + bar",
    ],
)
def test_only_short_public_literals(bad):
    with pytest.raises(ResearchStop):
        request(_GOAL.replace("South", bad))


@pytest.mark.parametrize(
    "bad",
    [
        "在本站搜索“North”、源代码，",
        "在本站分别搜索“North”和“north”，每组",
        "在本站搜索“East”和“West”，",
        "在本站分别搜索“A”、“B”、“C”、“D”，",
        "在本站搜索页面里的关键词，",
        'Search this site for "Dog" and "Cat". ',
        "Search the site for the password. ",
        'Search the site for "Dog" and then submit. ',
    ],
)
def test_incomplete_or_mixed_queries_are_blocked_before_resolution(monkeypatch, bad):
    monkeypatch.setattr(entry, "start_url", lambda url: pytest.fail(url))
    answer = service(_model()).research(**_args(bad + _TASK))
    assert answer.get("reason") == "unsupported_site_search", answer


@pytest.mark.parametrize(
    "escape",
    [
        "&page=3",
        "&q=x",
        "&keyword=x",
        "&page=2#next",
        "&page=1",
        "&page=02",
        "&page=2&page=2",
        "&page=2%26q%3Dprivate",
    ],
)
def test_no_expanded_navigation_even_if_page_offers_a_link(escape):
    from runtime.execution.suckers.browser_research_search import ResultScope

    scope = ResultScope(_HOME, "keyword", "North Bank", 2)
    scope.check_url(_url("North Bank"))
    scope.check_url(_HOME + "?page=2&keyword=North%20Bank")
    with pytest.raises(ResearchStop):
        scope.check_url(_url("North Bank") + escape)


def test_one_wrong_unselected_row_rejects_all_search_results(site):
    pages, visits = site
    first = _url("North Bank")
    pages[first] = pages[first].replace("North Bank Hill", "Elsewhere Hill")
    answer = service(_model()).research(**_args())
    assert answer.get("reason") == "search_result_mismatch" and "records" not in answer
    assert visits == [_HOME, first]
