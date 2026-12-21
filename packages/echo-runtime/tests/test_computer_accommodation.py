"""A visible guest count needs independent, per-record accommodation evidence."""

from __future__ import annotations

from dataclasses import replace

import pytest
from playwright.sync_api import sync_playwright

from runtime.execution.suckers.browser_research import ResearchState, navigate
from runtime.execution.suckers.browser_verified_task import _launch
from runtime.execution.suckers.research_contract import ResearchStop, RunLog, validate_findings
from runtime.execution.suckers.research_shortlist import check_shortlist
from runtime.execution.suckers.shortlist_evidence import describe_notes
from tests.conftest import requires_chromium

_ROOT = "https://records.example.org/catalog"
_GOAL = "I want to host more guests. Shortlist 2 cottages. You choose the metric."


class _Planner:
    def __init__(self, field="Guests", extra="Guest capacity"):
        self.field = field
        self.extra = extra
        self.calls = 0

    def _ask(self, system, data, check, log, **kwargs):
        self.calls += 1
        assert not any(
            item in str(data) for item in ("Oak", "Birch", "Elm", "2+1", "Chalet Road", "/item")
        )
        if "purpose" in data:
            return check(dict(measure="Capacity", order="highest"))
        if "measure" in data:
            return check(dict(entity=["cottage"], measure=["capacity"]))
        if "字段" in data:
            return check(dict(column=self.field, sort="max"))
        if "preference" in data:
            return check(dict(fields=[self.extra, "Number of guests"], prefer="max"))
        pytest.fail(str(data))

    def choose(self, *_):
        return "collect", 1


def _html() -> str:
    details = [("Oak", "4", "3+1"), ("Elm", "3", "2+1"), ("Birch", "7", "6+1")]
    cards = "".join(
        f'<article><h3>{name}</h3><p>{value}</p><p>Guests</p><p>{parts}</p><p>Berths</p><a href="/item/{index}">Chalet Road</a></article>'
        for index, (name, value, parts) in reversed(list(enumerate(details)))
    )
    rows = "".join(
        f'<tr><th><a href="/item/{index}">{name}</a></th><td>{value}</td><td>3</td></tr>'
        for index, (name, value, _) in enumerate(details)
    )
    return f"<main>{cards}<table><thead><tr><th>Cottage</th><th>Guests</th><th>Rooms</th></tr></thead><tbody>{rows}</tbody></table></main>"


@pytest.fixture(scope="module")
def chromium():
    requires_chromium()
    with sync_playwright() as pw, _launch(pw.chromium) as browser:
        yield browser


def _run(browser, html, state, planner, log=None):
    seen = []
    with browser.new_context(offline=True, service_workers="block") as context:

        def fixture(route):
            seen.append(route.request.url)
            assert seen == [_ROOT]
            route.fulfill(content_type="text/html; charset=utf-8", body=html)

        context.route("**/*", fixture)
        page = context.new_page()
        page._echo_public_context = True
        return navigate(page, _ROOT, _GOAL, planner, state, log or RunLog(lambda: False))


def test_bare_metres_require_a_known_body_dimension():
    from runtime.execution.suckers.research_contract import Inquiry, numeric_rows, table_row
    from runtime.execution.suckers.research_predicates import proposal_value
    from runtime.execution.suckers.shortlist_evidence import ranking

    def row(key, value):
        return table_row("Vehicle", ["Vehicle", "Length"], [key, value], _ROOT)

    items = [row("A", "16.16 m"), row("B", "11.22 m"), row("C", "11.22 m")]
    plan = Inquiry(
        ("Vehicle",),
        2,
        "number",
        "lowest",
        table_only=True,
        table_mode="column",
        rank_column="Length",
        shortlist=("I want a shorter body", "vehicles", "Length", "page", "test"),
    )
    assert ranking(plan, items) == ([items[1], items[2], items[0]], False, False)
    for value in (
        "11.22",
        "11.22 m²",
        "11.22M",
        "11.22m",
        "11.22 ft",
        "11.22 m*",
        "11 m to 12 m",
        "11 m / year",
    ):
        with pytest.raises(ResearchStop):
            ranking(plan, [items[0], row("D", value)])
    for column in ("Height", "Width", "Length", "Revenue", "Population"):
        with pytest.raises(ValueError):
            proposal_value("10.4 m", column)
    with pytest.raises(ResearchStop):
        numeric_rows(items, "Length", indicative=True)
    with pytest.raises(ResearchStop):
        ranking(replace(plan, order="highest"), items)
    with pytest.raises(ResearchStop):
        ranking(replace(plan, shortlist=("I want a shorter trip", *plan.shortlist[1:])), items)


@pytest.mark.parametrize("wording", ["I want to host more guests", "我想容纳更多客人"])
def test_unqualified_guest_count_is_not_a_blind_capacity_measure(wording):
    from runtime.execution.misc.shortlist_intent import Shortlist
    from runtime.execution.suckers.research_shortlist import proposed_metric

    goal = Shortlist(wording, "cottages", 2, site=False)
    for name in ("Occupancy", "Guests", "Cabins", "Today", "Number of guests"):
        with pytest.raises(ValueError):
            proposed_metric(goal, {"measure": name, "order": "highest"})
    with pytest.raises(ValueError):
        proposed_metric(goal, {"measure": "Guest capacity", "order": "lowest"})
    assert (
        proposed_metric(goal, {"measure": "Guest capacity", "order": "highest"}).measure
        == "Guest capacity"
    )


def test_cross_check_every_row_and_replay_unselected_capacity(chromium):
    planner = _Planner()
    state = ResearchState()
    html = _html()
    rows = _run(chromium, html, state, planner)
    assert [row.fields[0][1] for row in rows] == ["Birch", "Oak"]
    assert state.plan.shortlist_notes == ("guest_berths",)
    validate_findings(state.plan, rows)
    assert "铺位" in describe_notes(state.plan)
    assert "overnight" in describe_notes(state.plan, chinese=False)
    with pytest.raises(ResearchStop):
        check_shortlist(replace(state.plan, shortlist_notes=()))
    previous = planner.calls
    assert _run(chromium, html, state, planner) == rows and planner.calls == previous
    # Same sum but different sleeping arrangements in a non-winning row.
    with pytest.raises(ResearchStop, match="checkpoint_source_changed"):
        _run(chromium, html.replace("2+1", "1+1+1"), state, planner)
    assert planner.calls == previous


@pytest.mark.parametrize(
    ("original", "change"),
    [
        ("<h3>Elm</h3>", "<h3>Elms</h3>"),
        ("2+1", "4"),
        ("2+1", "2-3"),
        ("2+1", "2+1?"),
        ("<p>3</p>", "<p>9</p>"),
        ("Berths", "Occupants"),
        ("Guests</p>", "Visitors</p>"),
        ('href="/item/1">Elm', 'href="/item/2">Elm'),
        ('href="/item/1">Chalet', 'href="https://other.example/item/1">Chalet'),
        ("<article><h3>Elm", '<article style="opacity:0"><h3>Elm'),
        ("<p>Berths</p>", "<p>Berths</p><p>1</p><p>Berths</p>"),
        ("<th>Rooms</th>", "<th>Guest capacity</th>"),
        ("<p>2+1</p>", "<p hidden>2+1</p>"),
        ("<p>2+1</p>", '<p style="opacity:0">2+1</p>'),
        ("<p>2+1</p>", '<p aria-hidden="true">2+1</p>'),
        ("<p>2+1</p>", '<p style="color:transparent">2+1</p>'),
        ("<p>2+1</p>", '<p style="font-size:0">2+1</p>'),
        ("<td>3</td>", '<td><span style="opacity:0">3</span></td>'),
        ("<main>", "<base href='/a/'><main>"),
    ],
)
def test_reject_invalid_companion(chromium, original, change):
    html = _html()
    assert original in html
    with pytest.raises(ResearchStop):
        _run(chromium, html.replace(original, change), ResearchState(), _Planner())


@pytest.mark.parametrize("planner", [_Planner("Rooms"), _Planner(extra="Total rooms")])
def test_model_still_has_to_select_and_confirm(chromium, planner):
    with pytest.raises(ResearchStop):
        _run(chromium, _html(), ResearchState(), planner)


def test_scroll_reveals_listing_but_cannot_make_permanent_hidden_text_evidence(chromium):
    data = "<style>main{padding-top:1400px}article{opacity:0}</style>" + _html()
    js = "<script>window.addEventListener('scroll',()=>document.querySelectorAll('article').forEach(a=>a.style.opacity='1'))</script>"
    log = RunLog(lambda: False)
    assert len(_run(chromium, data + js, ResearchState(), _Planner(), log)) == 2
    assert any(e["action"] == "scroll_for_listings" for e in log.events)
    with pytest.raises(ResearchStop):
        _run(chromium, data, ResearchState(), _Planner())
