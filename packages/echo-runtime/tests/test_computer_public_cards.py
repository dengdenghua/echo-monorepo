"""A current-page comparison can use a single batch of explicit, labelled cards."""

from dataclasses import replace
from decimal import Decimal

import pytest
from playwright.sync_api import sync_playwright

from runtime.execution.misc.shortlist_intent import shortlist_request
from runtime.execution.misc.spoken_recommendation import open_question
from runtime.execution.suckers.browser_public_cards import read_cards
from runtime.execution.suckers.browser_research import ResearchState, navigate
from runtime.execution.suckers.browser_research_dom import observe, visible_headings
from runtime.execution.suckers.browser_verified_task import _launch
from runtime.execution.suckers.research_contract import (
    ResearchStop,
    RunLog,
    numeric_rows,
    table_row,
    validate_findings,
)
from runtime.execution.suckers.research_draft import prepare
from runtime.sensing.gateway._research_answer import _listing, collection_request
from tests.conftest import requires_chromium

ROOT = "https://demo.example.org/list/"
PREFIX = "Compare the cards shown on this page. "
QUESTION = "I prefer to travel slowly. Shortlist 2 trains. You choose the metric."
GOAL = PREFIX + QUESTION
CHOICES = (("Fir", "58"), ("Pine", "7"), ("Aspen", "-"), ("Birch", "0"), ("Oak", "83"))


def _html(semantic=False, *, speed_last=False):
    cards = []
    for i, (name, speed) in enumerate(CHOICES):
        props = [("Speed", speed), ("Seats", str(420 + i))]
        if speed_last:
            props.reverse()
        if semantic:
            pairs = "".join(f"<dt>{k}</dt><dd>{v}</dd>" for k, v in props)
            cards.append(f"<article><h3>{name}</h3><dl>{pairs}</dl></article>")
        else:
            pairs = "".join(f"<div><div>{k}</div><div>{v}</div></div>" for k, v in props)
            cards.append(f'<a href="/vehicle/{i}"><h2>{name}</h2><p>Rail North</p>{pairs}</a>')
    return "<title>Open directory</title><h1>Trains</h1><main>" + "".join(cards) + "</main>"


@pytest.fixture(scope="module")
def chromium():
    requires_chromium()
    with sync_playwright() as pw, _launch(pw.chromium) as browser:
        yield browser


@pytest.fixture()
def page(chromium):
    with chromium.new_context(offline=True, service_workers="block") as context:
        p = context.new_page()
        context.route(
            "**/*",
            lambda route: route.fulfill(content_type="text/html", body="<title>Test</title>"),
        )
        p.goto(ROOT)
        p._echo_public_context = True
        p._echo_cards = True
        p._echo_shortlist = True
        yield p


@pytest.mark.parametrize("semantic", [False, True])
def test_card_inventory_and_observed_records_are_separate(page, semantic):
    page.set_content(_html(semantic))
    tables, heading = visible_headings(page)
    batch = read_cards(page)
    assert heading == "Trains"
    assert len(tables) == 1 and tables[0]["columns"] == list(batch.columns) == [
        "Trains",
        "Speed",
        "Seats",
    ]
    assert tables[0]["card_fingerprint"] == batch.digest
    assert all(v not in str(tables) for v in ("Pine", "Rail North", "vehicle/", "Aspen"))
    view = observe(
        page, "column", rank=True, target=("column", "Trains"), required=("Speed",), shortlist=True
    )
    assert view.cells == batch.rows
    assert view.cells[-1] == ("Oak", "83", "424")
    assert not (view.links or view.groups)
    with pytest.raises(ResearchStop):
        observe(
            page,
            "column",
            rank=True,
            target=("column", "Speed"),
            required=("Seats",),
            shortlist=True,
        )
    with pytest.raises(ResearchStop):
        observe(
            page,
            "column",
            rank=True,
            target=("column", "Trains"),
            required=("Seats",),
            shortlist=True,
            paged=True,
        )
    page._echo_cards = False
    assert not visible_headings(page)[0]


@pytest.mark.parametrize(
    ("before", "after"),
    [
        ("<h1>", "<h1>Other</h1><h1>"),
        ("<h2>Pine", "<h2>fir"),
        ("<h2>Pine", "<h2>Extra</h2><h2>Pine"),
        ("<p>Rail North", "<p>Rail North 383"),
        ("<p>Rail North", "<span>New</span><p>Rail North"),
        ("<main>", "<main>Other"),
        ("<main>", "<main aria-busy=true>"),
        ("<main>", "<main style='height:150px;overflow:hidden'>"),
        ("</main>", "<article>extra</article></main>"),
        ("<div>7</div>", "<div hidden>7</div>"),
        ("<div>7</div>", "<div style='clip-path:inset(100%)'>7</div>"),
        ("<div>7</div>", "<div style='color:transparent'>7</div>"),
        ("<div>7</div>", "<div>7</div><button>Order</button>"),
        ("<div>7</div>", "<div>7</div>pending"),
        ("<div>7</div>", "<div>7</div><div>4</div>"),
        ("<div>Seats", "<div>Price"),
        ("<div>Seats", "<div>speed"),
        ("<div>Seats", "<div>123"),
        ("<div>7", "<div>\u200b7"),
        ('href="/vehicle/3"', 'download href="/vehicle/3"'),
        ('href="/vehicle/3"', 'href="javascript:void(0)"'),
    ],
)
def test_ambiguous_batches_fail_closed_before_selection(page, before, after):
    html = _html()
    assert before in html
    page.set_content(html.replace(before, after, 1))
    with pytest.raises(ResearchStop) as error:
        read_cards(page)
    assert error.value.code == "card_list_unclear"


def test_painted_field_group_distinct_from_an_individually_hidden_value(page):
    raw = _html(True).replace("<dl>", '<dl aria-hidden="true">')
    page.set_content(raw)
    assert read_cards(page).rows[1] == ("Pine", "7", "421")
    for bad in (
        raw.replace('<dl aria-hidden="true">', "<dl>", 1),
        raw.replace("<dd>7", "<dd style='opacity:0'>7"),
        raw.replace("<dd>7", "<dd style='-webkit-text-fill-color:transparent'>7"),
        raw.replace("<dd>7", "<dd style='visibility:hidden'>7"),
        raw.replace("<dd>7", "<dd style='text-indent:-500px'>7"),
        _html(True).replace("<dd>7", "<dd aria-hidden='true'>7"),
    ):
        page.set_content(bad)
        with pytest.raises(ResearchStop):
            read_cards(page)


def test_another_set_or_nested_incomplete_definitions_are_not_guessed(page):
    html = _html(True)
    for other in (
        html.replace("<dd>7</dd>", "", 1),
        html + _html().split("</h1>")[1],
        html.replace("<dd>7</dd>", "<dd><span>7</span></dd>"),
    ):
        page.set_content(other)
        with pytest.raises(ResearchStop):
            read_cards(page)


class _Planner:
    def __init__(self):
        self.calls = 0

    def _ask(self, system, data, check, log, **kwargs):
        self.calls += 1
        assert all(v not in str(data) for v in ("Pine", "Rail North", "vehicle/", "Aspen", "424"))
        if "purpose" in data:
            return check(dict(measure="Speed", order="lowest"))
        if "measure" in data:
            return check(dict(entity=["train"], measure=["Speed"]))
        if "字段" in data:
            return check(dict(column="Speed", sort="min"))
        pytest.fail(str(data))

    def choose(self, *args):
        self.calls += 1
        return "collect", 1


def _read(browser, html, planner, state, goal=GOAL, *, before_navigation=False):
    calls = []
    with browser.new_context(offline=True, service_workers="block") as context:

        def dispatch(route):
            calls.append(route.request.url)
            if route.request.url != ROOT:
                route.abort()
            else:
                route.fulfill(content_type="text/html; charset=utf-8", body=html)

        context.route("**/*", dispatch)
        pg = context.new_page()
        pg._echo_public_context = True
        try:
            return navigate(pg, ROOT, goal, planner, state, RunLog(lambda: False))
        finally:
            assert set(calls) == (set() if before_navigation else {ROOT})


def test_zero_and_missing_remain_distinct_and_replay_covers_every_card(chromium):
    model = _Planner()
    state = ResearchState()
    html = _html()
    records = _read(chromium, html, model, state)
    assert [r.name for r in records] == ["Birch", "Pine"]
    assert state.plan.rank_omitted == 1 and state.plan.shortlist_basis == (4, 5, 5, 0)
    assert state.plan.shortlist[3] == "cards"
    assert "本页" in _listing(records, state.plan, True) or "当前页" in _listing(
        records, state.plan, True
    )
    assert "cards shown" in _listing(records, state.plan, False)
    validate_findings(state.plan, records)
    seal = state.plan.shortlist
    with pytest.raises(ResearchStop):
        validate_findings(replace(state.plan, shortlist=seal[:3] + ("page", seal[-1])), records)
    calls = model.calls
    assert _read(chromium, html, model, state) == records
    for old, new in [
        ("424", "423"),
        ("Rail North", "Rail West"),
        ("/vehicle/4", "/vehicle/7"),
        (">83<", ">80<"),
    ]:
        with pytest.raises(ResearchStop) as caught:
            _read(chromium, html.replace(old, new, 1), model, state)
        assert caught.value.code == "checkpoint_source_changed"
    assert calls == model.calls


@pytest.mark.parametrize("semantic", [False, True])
def test_find_cards_when_user_does_not_name_page_layout(chromium, semantic):
    model = _Planner()
    state = ResearchState()
    html = _html(semantic)
    records = _read(chromium, html, model, state, QUESTION)
    assert state.plan.card_batch and state.plan.shortlist[3] == "page_cards"
    assert state.plan.shortlist_basis == (4, 5, 5, 0)
    assert [r.name for r in records] == ["Birch", "Pine"]
    assert "cards shown" in _listing(records, state.plan, False)
    validate_findings(state.plan, records)
    calls = model.calls
    assert _read(chromium, html, model, state, QUESTION) == records
    with pytest.raises(ResearchStop):
        _read(chromium, html, model, state, GOAL, before_navigation=True)
    with pytest.raises(ResearchStop):
        _read(chromium, html + "<table hidden></table>", model, state, QUESTION)
    assert model.calls == calls


def test_layout_detection_never_competes_with_tabs_or_unrelated_tables(chromium):
    for page in (
        "<table hidden></table>",
        '<div role="grid"></div>',
        '<div role="tabpanel"></div>',
        '<div role="tab"></div>',
    ):
        html = _html() + page
        with pytest.raises(ResearchStop):
            _read(chromium, html, _Planner(), ResearchState(), QUESTION)
    # An explicit comparison of the cards still has an unambiguous scope.
    state = ResearchState()
    assert _read(chromium, html, _Planner(), state, GOAL)
    assert state.plan.shortlist[3] == "cards"


def test_cards_do_not_fall_back_to_tables_or_remote_pages(chromium):
    html = '<h1>Trains</h1><table><tr><th>Trains</th><th>Speed</th></tr><tr><td>Oak</td><td>20</td></tr></table><a href="/next">Trains</a>'
    with pytest.raises(ResearchStop) as exc:
        _read(chromium, html, _Planner(), ResearchState())
    assert exc.value.code == "card_list_unclear"


def test_confirmation_keeps_the_metric_next_to_the_name_without_rewriting_evidence(chromium):
    from runtime.evals._computer_chat import _records_covered

    state = ResearchState()
    rows = _read(chromium, _html(True, speed_last=True), _Planner(), state)
    validate_findings(state.plan, rows)
    original = [r.as_dict() for r in rows]
    assert state.plan.rank_column == "Speed" and rows[0].fields[2] == ("Speed", "0")
    for zh in (False, True):
        ordinary = _listing(rows, state.plan, zh)
        review = _listing(rows, state.plan, zh, review=True)
        assert "| Seats | Speed |" in ordinary and "| Birch | 423 | 0 |" in ordinary
        assert "| Speed | Seats |" in review and "| Birch | 0 | 423 |" in review
        assert "| Pine | 7 | 421 |" in review
        plan = state.plan.as_dict()
        assert _records_covered(ordinary, original, plan=plan)
        assert _records_covered(review, original, plan=plan, review=True)
        assert not _records_covered(ordinary, original, plan=plan, review=True)
        assert not _records_covered(review, original, plan=plan)
        for bad in (
            review.replace("0 | 423", "423 | 0"),
            review.replace("Speed | Seats", "Seats | Speed"),
            review.replace("7 | 421", "7 | 423"),
            review.replace("7 | 421", "7"),
        ):
            assert not _records_covered(bad, original, plan=plan, review=True)
        assert not _records_covered(
            review, original, plan={**plan, "rank_column": "Other"}, review=True
        )
        assert _listing(rows, state.plan, zh) == ordinary
    assert original == [r.as_dict() for r in rows]


@pytest.mark.parametrize("leading", [["Rank", "Code"], ["Speed", "Code", "Rank"]])
def test_review_shows_the_verified_subject_and_criterion_ahead_of_source_rank(chromium, leading):
    from runtime.evals._computer_chat import _records_covered

    state = ResearchState()
    raw = _read(chromium, _html(True, speed_last=True), _Planner(), state)
    subject = state.plan.topics[0]
    fields = [*leading, subject, "Seats"]
    if "Speed" not in fields:
        fields.append("Speed")
    rows = []
    for i, r in enumerate(raw, 1):
        source = {**dict(r.fields), "Code": f"R{i:02}", "Rank": str(i)}
        rows.append(table_row(r.topic, fields, [source[k] for k in fields], r.source))
    orig = [r.as_dict() for r in rows]
    from runtime.execution.suckers.browser_research import _samples

    assert _samples([rows], state.plan) == [{"id": 1, "sample": "Birch", "count": len(rows)}]
    contact = "a" * 90 + "@test.invalid"
    for name, expected in ((contact, "…"), ("https://example.test/x", "…"), ("x" * 94, "x" * 85)):
        extra = table_row(
            rows[0].topic, ["Rank", subject, "Speed"], ["#9", name, "8"], rows[0].source
        )
        assert _samples([[extra]], state.plan)[0]["sample"] == expected
    for zh in [True, False]:
        preview = _listing(rows, state.plan, zh, review=True)
        order = [subject, "Speed", *(f for f in fields if f not in (subject, "Speed"))]
        assert "| " + " | ".join(order) + " |" in preview
        assert "| Birch | 0 |" in preview
        assert "| Pine | 7 |" in preview
        raw_text = _listing(rows, state.plan, zh)
        assert "| " + " | ".join(fields) + " |" in raw_text
        plan = state.plan.as_dict()
        assert _records_covered(preview, orig, plan=plan, review=True)
        assert _records_covered(raw_text, orig, plan=plan)
        assert not _records_covered(raw_text, orig, plan=plan, review=True)
        assert not _records_covered(
            preview.replace("| Pine | 7 |", "| Pine | 0 |"), orig, plan=plan, review=True
        )
        assert not _records_covered(preview, orig, plan={**plan, "topics": ["Rank"]}, review=True)
    assert [r.as_dict() for r in rows] == orig


def test_filter_and_ranking_omit_different_cards(chromium):
    html = _html(True).replace("<dd>424", "<dd>-")
    goal = PREFIX + "For rows where seats are at least 421, " + QUESTION
    state = ResearchState()
    records = _read(chromium, html, _Planner(), state, goal)
    # One fails the condition, one has no value for it. One of the
    # three remaining cards has no speed. Only two can be ranked.
    assert state.plan.shortlist_basis == (2, 5, 3, 1) and state.plan.rank_omitted == 2
    assert [r.name for r in records] == ["Birch", "Pine"]
    validate_findings(state.plan, records)
    assert "本页 5 张卡片，3 项符合条件，2 项可比较" in _listing(records, state.plan, True)
    assert "3 met the filters" in _listing(records, state.plan, False)
    report = _listing(records, state.plan, True)
    assert "1 项缺少筛选值" in report and "1 项缺少排名值" in report
    assert "missing ranking value" in _listing(records, state.plan, False)
    assert "2 行缺少数值" not in report
    for basis in ((2, 4, 3, 1), (2, 5, 6, 1), (2, 5, 3, 0), (2,)):
        with pytest.raises(ResearchStop):
            validate_findings(replace(state.plan, shortlist_basis=basis), records)
    with pytest.raises(ResearchStop):
        validate_findings(replace(state.plan, rank_omitted=1), records)


def test_office_planner_selects_only_a_proved_card_headline(chromium):
    from runtime.execution.suckers.browser_research_model import ResearchPlanner
    from runtime.execution.suckers.research_delivery import SLIDES_FIRST, Delivery, ReportPreview
    from runtime.execution.suckers.windows_presentation_layout import layout

    state = ResearchState()
    rows = _read(chromium, _html(), _Planner(), state)
    plan = state.plan
    digest = validate_findings(plan, rows)

    class Decide:
        def _ask(self, prompt, query, validator, *args, **kwargs):
            assert query["focus_options"] == ("count", "coverage")
            assert (query["shown"], query["eligible"], query["comparable"], query["rows"]) == (
                5,
                5,
                4,
                2,
            )
            assert all(v not in str(query) for v in ("Pine", "Rail North", "Aspen", "424"))
            return validator({"apps": list(SLIDES_FIRST), "focus": "coverage"})

    delivery = ResearchPlanner.delivery(Decide(), GOAL, plan, RunLog(lambda: False), review=True)
    assert delivery.review
    preview = ReportPreview.capture(plan, rows, delivery, digest)
    preview.check()
    text = [b.text for b in layout(plan, rows, digest, delivery)[0]]
    assert "4 / 5" in text and "可比较项数    /    本页卡片总数" in text
    assert "本页 5 张卡片" in "".join(text)
    for focus in ("count", "leader", "invented"):
        with pytest.raises(ResearchStop):
            replace(preview, delivery=replace(delivery, focus=focus)).check()
    other = ResearchState()
    _read(chromium, _html().replace(">-<", ">9<"), _Planner(), other)
    assert Delivery.choices(other.plan) == ("count",)
    with pytest.raises(ResearchStop):
        delivery.check(other.plan)
    assert "coverage" not in Delivery.choices(replace(plan, shortlist_basis=(4, 3, 5, 0)))
    with pytest.raises(ValueError):
        Delivery.parse({"apps": list(SLIDES_FIRST), "focus": "coverage", "count": 4}, plan)


class _Load(_Planner):
    def __init__(
        self,
        kind="Passenger",
        alternative="Passenger capacity",
        measure="Passengers",
        direction="高",
    ):
        super().__init__()
        self.kind = kind
        self.alternative = alternative
        self.measure = measure
        self.direction = direction

    def _ask(self, system, data, check, log, **kwargs):
        self.calls += 1
        assert all(v not in str(data) for v in ("Fir", "Oak", "Pine", "421"))
        if "purpose" in data:
            return check(dict(measure=self.measure, order="highest"))
        if "measure" in data:
            return check(dict(entity=["train"], measure=[self.measure]))
        if "字段" in data:
            # Wrong first choice in a menu with two similar labels.
            return check(dict(column="Vehicle capacity", sort="max"))
        if "wish" in data:
            assert set(data["options"]) == {"Vehicle", "Passenger"}
            return check(dict(kind=self.kind))
        if "options" in data:
            return check(dict(label=self.alternative, order="highest"))
        if "指标" in data:
            return check({"方向": self.direction})
        pytest.fail(repr(data))


def _transport():
    return _html(True).replace("Speed", "Vehicle capacity").replace("Seats", "Passenger capacity")


def test_capacity_qualifier_has_to_agree_with_the_actual_full_column(chromium):
    goal = GOAL.replace("prefer to travel slowly", "want to carry more passengers")
    html = _transport()
    model = _Load()
    state = ResearchState()
    correct = _read(chromium, html, model, state, goal)
    assert [r.name for r in correct] == ["Oak", "Birch"]
    assert state.plan.rank_column == "Passenger capacity"
    validate_findings(state.plan, correct)
    with pytest.raises(ValueError, match="one_plain_measure"):
        _read(
            chromium,
            html,
            _Load(measure="Vehicle capacity"),
            ResearchState(),
            goal,
            before_navigation=True,
        )
    for planner in (
        _Load(kind="Vehicle"),
        _Load(alternative="Vehicle capacity"),
        _Load(direction="低"),
    ):
        with pytest.raises(ResearchStop):
            _read(chromium, html, planner, ResearchState(), goal)
    for absent in ("Visitors", "Daily passengers", "Seating", "Vehicles", "Cargo capacity"):
        with pytest.raises(ResearchStop):
            _read(
                chromium, html.replace("Passenger capacity", absent), _Load(), ResearchState(), goal
            )


def test_general_capacity_remains_a_practical_estimate(chromium):
    goal = QUESTION.replace("prefer to travel slowly", "want to fit more cars on board")
    state = ResearchState()
    model = _Load("Vehicle", "Vehicle capacity", "Capacity")
    records = _read(chromium, _transport(), model, state, goal)
    assert state.plan.rank_column == "Vehicle capacity" and state.plan.rank_omitted == 1
    assert [r.name for r in records] == ["Oak", "Fir"]
    assert "未区分车型" in _listing(records, state.plan, True)
    assert "vehicle types" in _listing(records, state.plan, False)


@pytest.mark.parametrize(
    ("purpose", "field", "order"),
    [
        ("I want to carry more passengers", "Vehicle capacity", "highest"),
        ("with space for more cars", "Passenger capacity", "highest"),
        ("room for more bikes", "Vehicle capacity", "highest"),
        ("places for fewer passengers", "Passenger capacity", "highest"),
        ("without space for more pallets", "Pallet capacity", "highest"),
        ("space for more cars", "Vehicle capacity", "lowest"),
        ("I want to carry fewer trucks", "Truck capacity", "highest"),
        ("I want to carry more pallets", "Pallet capacity", "lowest"),
        ("我想装下更多汽车", "载客量", "highest"),
        ("我想搭载更多乘客", "载车量", "highest"),
        ("I do not want to carry more passengers", "Passenger capacity", "highest"),
        ("我不想装下更多自行车", "自行车容量", "highest"),
        ("I want to carry more bicycles", "Passenger capacity", "highest"),
    ],
)
def test_transport_categories_cannot_be_swapped(purpose, field, order):
    from runtime.execution.misc.purpose_quantities import matches_amount

    assert not matches_amount(purpose, field, order)


@pytest.mark.parametrize(
    ("purpose", "field", "order", "expected"),
    [
        ("I want a shorter hull", "Length", "lowest", True),
        ("I want a shorter hull", "Hull Length", "highest", False),
        ("I want a wider body", "Length", "highest", False),
        ("I want a longer body", "Vehicle capacity", "highest", False),
        ("I want a shorter hull and a wider body", "Length", "lowest", False),
        ("I do not want a shorter hull", "Length", "lowest", False),
        ("船体更长", "length", "highest", True),
        ("我想要更宽的车身", "height", "highest", False),
        ("我想要更宽的车身", "Width", "lowest", False),
    ],
)
def test_extent_and_polarity_are_bound_together(purpose, field, order, expected):
    from runtime.execution.misc.purpose_quantities import matches_amount, matches_proposal

    assert matches_amount(purpose, field, order) is expected
    assert matches_proposal(purpose, field, order) is expected


def test_compound_card_title_needs_two_translations_and_a_full_reverse_check():
    from runtime.execution.misc.metric_intent import MetricRequest
    from runtime.execution.suckers.browser_research_metrics import MetricSearch
    from runtime.execution.suckers.research_shortlist import _subject

    request = MetricRequest("渡轮", "Length", 3, False, False, purpose="我想要更短的船身")
    search = MetricSearch(request, frozenset(("渡轮", "ferry")), frozenset(("length",)))

    def match(key, reverse, *, forward="ferry", is_card=True):
        class Subject:
            def _ask(self, system, data, check, log, **kwargs):
                if "Chinese" in data:
                    return check(dict(terms=[forward]))
                if "choices" in data:
                    return check(dict(label=key))
                assert data == {"English": key}
                return check(dict(terms=[reverse]))

        tables = [
            {"columns": [key, "Length", "Depth"], "card_fingerprint": "test" if is_card else ""}
        ]
        return _subject(search, tables, "", Subject(), RunLog(lambda: False))

    assert match("Ferry Vessels", "渡轮") == ("Ferry Vessels", ["Length", "Depth"])
    assert match("Ferry Ports", "渡轮码头") is None
    assert match("Ferry Vessels", "渡轮", forward="boat") is None
    assert match("River Boats", "渡轮", forward="river") is None
    assert match("Ferry Vessels", "渡轮", is_card=False) is None


def test_metric_notation_restricted_to_claimed_dimensions():
    def read(values, title="Length", cards=True):
        rows = [
            table_row("Trains", ["Trains", title], [name, val], ROOT)
            for name, val in zip(("Fir", "Oak", "Pine", "Lime"), values, strict=False)
        ]
        return [x for x, _ in numeric_rows(rows, title, indicative=True, cards=cards)]

    assert read(["3.25 m", "- m", "0 m", "-"]) == [Decimal("3.25"), 0]
    assert read(["-", "0", "25"], "Seats") == [0, 25]
    for malformed in ("-1", "3.5", "0.2", "20%"):
        with pytest.raises(ResearchStop):
            read(["2", malformed], "Vehicle capacity")
    for items in (
        ["4 ft", "3 m"],
        ["- ft", "3 m"],
        ["- m", "3"],
        ["4 kg", "5 m"],
        ["3 m", "- unknown"],
    ):
        with pytest.raises(ResearchStop):
            read(items)
    with pytest.raises(ResearchStop):
        read(["-", "12"], "Seats", False)
    with pytest.raises(ResearchStop):
        read(["3 m", "8 m"], "Seats")


def test_scope_survives_canonical_round_trip_and_cannot_add_navigation():
    for text in (GOAL, "只比较本页显示的卡片，我想搭载更多乘客，帮我选 3 艘渡轮，指标你来定。"):
        ask = shortlist_request(text)
        assert ask and ask.cards and ask.scope == "cards"
        assert shortlist_request(ask.statement()) == ask
        assert prepare(ROOT + " " + text).shortlist == ask
        assert collection_request(ROOT + " " + text, {}) == ("browser_research", text)
    for text in (
        PREFIX + "I prefer to travel slowly. Please recommend 2 trains.",
        "只比较本页显示的卡片，我想搭载更多乘客，你推荐哪 3 艘渡轮？",
    ):
        q = open_question(text)
        assert q and q.cards
    for prefix in ("Explore this site. ", 'In the "Region" section, ', PREFIX):
        assert not shortlist_request(PREFIX + prefix + QUESTION)
        assert not open_question(
            PREFIX + prefix + "I like to go slowly. Please recommend 3 trains."
        )
