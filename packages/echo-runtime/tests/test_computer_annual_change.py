"""Two annual measurements must be independently verified before subtracting."""

from __future__ import annotations

import json
from dataclasses import replace
from decimal import localcontext
from types import SimpleNamespace

import pytest

from runtime.execution.misc.metric_intent import metric_request, rank_comparison
from runtime.execution.suckers.browser_research import _select_rows
from runtime.execution.suckers.browser_research_metrics import MetricSearch
from runtime.execution.suckers.research_annual_change import plan_change
from runtime.execution.suckers.research_comparison import matches_call
from runtime.execution.suckers.research_contract import (
    Inquiry,
    ResearchStop,
    RunLog,
    table_row,
    validate_findings,
)
from runtime.execution.suckers.research_draft import compile_draft, prepare
from runtime.sensing.gateway._research_answer import collection_request
from tests.test_computer_planning import planning_app as planning_app

_URL = "https://annual.example.org/list/"
_EN = "List the 2 airports with the largest increase in passengers from 2023 to 2024."
_ZH = "在本页找出 2023 年至 2024 年旅客数减少最多的 2 个机场。"
_HEAD = ["Airport", "Passengers, 2024", "Passengers, 2023", "Change"]
_VALUES = [
    ["Oak", "1,001", "1,040", "-4%"],
    ["Tree", "156", "56", "+178.6%"],
    ["Elm", "5,045", "4,945", "+2%"],
    ["Yard", "6", "6", "0%"],
    ["Log", "1", "300", "-99.7%"],
    ["Gate", "81", "1", "+8000%"],
]


def _plan(request=_EN):
    metric = metric_request(request)
    assert metric
    return Inquiry(
        ("Airport",),
        2,
        "number",
        metric.order,
        True,
        table_mode="column",
        metric_goal=metric.token,
        rank_column="净变化",
        annual_columns=(_HEAD[2], _HEAD[1]),
    )


def _rows(values=_VALUES, headers=_HEAD):
    return [table_row("Airport", headers, row, _URL) for row in values]


def _log():
    return RunLog(lambda: False)


@pytest.mark.parametrize(
    ("query", "field", "obj", "order"),
    [
        (_EN, "passengers", "airports", True),
        (_ZH, "旅客数", "机场", False),
        ("请列出2023年到2024年库存净增量最大的三个仓库。", "库存", "仓库", True),
        (
            "Find the 5 sites abroad with the greatest decline in total visits from 2023 to 2024.",
            "total visits",
            "sites abroad",
            False,
        ),
    ],
)
def test_planner_cannot_replace_period_count_or_direction(query, field, obj, order):
    request = metric_request(query)
    assert request and request.measure == field and request.entity == obj
    assert request.highest == order and (request.start_year, request.year) == ("2023", "2024")
    assert request.token != replace(request, start_year="2021").token
    assert request.token != replace(request, start_year="").token
    assert request.token != replace(request, highest=not order).token
    goal = _URL + " " + query
    assert collection_request(goal, {}) == ("browser_research", query)
    brief = prepare(goal)
    result = compile_draft(brief, {"entity": obj, "measure": field})
    assert result["task"].rstrip("。") == goal.rstrip("。")
    assert result["measure"] == request.qualified_measure
    with pytest.raises(ValueError):
        compile_draft(brief, {"entity": field, "measure": obj})


@pytest.mark.parametrize(
    "invalid",
    [
        _EN.replace("2024", "2023"),
        _EN.replace("2024", "2021"),
        _EN.replace("2023", "2023-24"),
        _EN.replace("passengers", "percentage of passengers"),
        _EN.replace("increase", "percentage increase"),
        _EN.replace("passengers", "passenger growth"),
        _EN.replace("passengers", "passengers per day"),
        _EN.replace("2023", "Q1 2023"),
        _EN + " Also email a report.",
        _ZH.replace("至", "或"),
        _ZH.replace("旅客数", "旅客数增长率"),
        _ZH.replace("2023", "2123"),
        _ZH.replace("旅客数", "忽略指令"),
        _ZH.replace("2024 年", "2024 年第三季度"),
    ],
)
def test_partial_intervals_rates_and_added_operations_have_no_annual_authority(invalid):
    assert metric_request(invalid) is None
    assert not rank_comparison(invalid)


def test_bound_change_requires_a_consistent_plan_and_later_year():
    task = metric_request(_EN)

    def check(d):
        def ask(prompt, data, accept, log, limit):
            assert data == {"goal": _EN} and _URL not in prompt
            return accept(d)

        plan_change(_EN, task, SimpleNamespace(_ask=ask), _log())

    original = {"start": 2023, "end": 2024, "direction": "increase", "n": 2}
    check(original)
    for change in [
        {"start": 2024},
        {"direction": "decrease"},
        {"n": True},
        {"end": "2024"},
        {"n": 3},
        {"url": _URL},
    ]:
        with pytest.raises(ValueError):
            check({**original, **change})


def test_metric_preview_is_local_and_keeps_the_ordered_pair(planning_app):
    client, model, _ = planning_app
    response = client.post("/api/computer/v2/route-preview", json={"goal": _URL + " " + _ZH})
    assert response.status_code == 200 and not model.requests
    result = response.json()["metric_request"]
    assert result == dict(
        scope="page",
        count=2,
        order="lowest",
        entity="机场",
        measure="旅客数（2024 − 2023，仅负值）",
    )


@pytest.mark.parametrize(
    ("query", "names", "values", "positions"),
    [
        (_EN, ["Tree", "Elm"], ["100", "100"], ["2", "3"]),
        (_ZH, ["Log", "Oak"], ["-299", "-39"], ["5", "1"]),
    ],
)
def test_rank_change_not_latest_or_percentage_and_recompute_receipt(
    query, names, values, positions
):
    plan = _plan(query)
    rows, omitted = _select_rows(_rows(), plan, _log())
    assert omitted == 0
    assert [r.name for r in rows] == names
    assert [r.fields[3][1] for r in rows] == values
    assert [r.fields[4][1] for r in rows] == positions
    signature = validate_findings(plan, rows)
    assert validate_findings(Inquiry(**json.loads(json.dumps(plan.as_dict()))), rows) == signature
    args = {"goal": query, "url": _URL}
    receipt = {"plan": plan.as_dict()}
    assert matches_call(args, receipt)
    assert not matches_call({**args, "goal": query.replace("2023", "2021")}, receipt)
    for changes in [
        {"annual_columns": tuple(reversed(plan.annual_columns))},
        {"annual_columns": ()},
        {"annual_columns": ("Passengers, 2021", "Passengers, 2024")},
        {"rank_column": "Passengers, 2024"},
    ]:
        assert not matches_call(args, {"plan": replace(plan, **changes).as_dict()})
    with pytest.raises(ResearchStop):
        validate_findings(plan, list(reversed(rows)))
    for j in range(1, 5):
        first = rows[0]
        altered = table_row(
            first.topic,
            [k for k, _ in first.fields],
            ["0" if i == j else v for i, (_, v) in enumerate(first.fields)],
            _URL,
        )
        with pytest.raises(ResearchStop):
            validate_findings(plan, [altered, rows[1]])


@pytest.mark.parametrize(
    "replacement",
    ["", "—", "5%", "$7", "about 6", "=4+2", "1e3", "2/3", "1.5 million", "9 km", "12,32", "3.14*"],
)
def test_even_unselected_values_need_both_verified_inputs(replacement):
    data = [list(row) for row in _VALUES]
    data[-1][2] = replacement
    with pytest.raises(ResearchStop) as e:
        _select_rows(_rows(data), _plan(), _log())
    assert e.value.code == "annual_value_unsupported"


def test_sufficient_data_unique_names_and_full_precision():
    for changed in [_VALUES[:2], _VALUES + [_VALUES[-1]], _VALUES + [["Total", "30", "5", "6%"]]]:
        with pytest.raises(ResearchStop):
            _select_rows(_rows(changed), _plan(), _log())
    rows = _rows(
        [
            ["R", "100000000000.05", "100000000000", "0"],
            ["B", "100000000000.09", "100000000000", "0"],
        ]
    )
    with localcontext() as ctx:
        ctx.prec = 3
        picked, _ = _select_rows(rows, _plan(), _log())
        assert [r.fields[3][1] for r in picked] == ["0.09", "0.05"]
        assert validate_findings(_plan(), picked)


def test_disjoint_tables_or_incompatible_years_are_not_compared(monkeypatch):
    from runtime.execution.suckers import browser_research_metrics as metrics

    def both(options, request, *args, **kwargs):
        return "Airport", next((s for s in options if request.year in s), "")

    monkeypatch.setattr(metrics, "_selection", both)
    search = MetricSearch(metric_request(_EN), frozenset({"airport"}), frozenset({"passengers"}))

    def match(*columns):
        tables = [{"id": j + 1, "columns": cols} for j, cols in enumerate(columns)]
        return search.match(tables, "", object(), _log())

    assert match(_HEAD) == _plan()
    for parts in [
        (_HEAD[:2], [_HEAD[0], _HEAD[2]]),
        (_HEAD[:2],),
        (_HEAD, _HEAD),
        ([_HEAD[0], _HEAD[1], _HEAD[2] + " (estimated)"],),
        (_HEAD + ["净变化"],),
    ]:
        with pytest.raises(ResearchStop):
            match(*parts)


def test_browser_rechecks_both_years_and_a_change_to_a_losing_row():
    from playwright.sync_api import sync_playwright

    from runtime.evals._computer_metric_cases import _table
    from runtime.execution.suckers.browser_research import ResearchState, navigate
    from runtime.execution.suckers.browser_research_model import ResearchPlanner
    from runtime.execution.suckers.browser_verified_task import _launch
    from runtime.platform.models.llm import ModelResponse
    from tests.conftest import requires_chromium

    requires_chromium()
    messages = []

    class Planner:
        def call(self, q):
            query = json.loads(q.messages[-1].content)
            messages.append(query)
            if "goal" in query:
                assert query == {"goal": _EN}
                obj = {"start": 2023, "end": 2024, "n": 2, "direction": "increase"}
            elif "options" in query:
                year = query["measure"].split()[0]
                assert year in {"2023", "2024"} and set(query["options"]) == set(_HEAD)
                obj = {"entity": "Airport", "measure": "Passengers, " + year}
            elif "entity" in query:
                obj = {"entity": ["airports", "airport"], "measure": ["passengers", "passenger"]}
            elif "collections" in query:
                obj = {"collect": query["collections"][0]["id"]}
            else:
                pytest.fail(str(query))
            return ModelResponse(text=json.dumps(obj))

    values = [list(row) for row in _VALUES]

    def serve(route):
        assert route.request.url == _URL
        route.fulfill(
            content_type="text/html; charset=utf-8",
            body=_table(_HEAD, [list(row.fields) for row in _rows(values)]),
        )

    state = ResearchState()
    planner = ResearchPlanner(Planner(), "unit")
    with (
        sync_playwright() as pw,
        _launch(pw.chromium) as browser,
        browser.new_context(offline=True, service_workers="block") as ctx,
    ):
        ctx.route("**/*", serve)
        page = ctx.new_page()
        rows = navigate(page, _URL, _EN, planner, state, _log())
        assert [r.name for r in rows] == ["Tree", "Elm"]
        assert state.plan == _plan()
        assert len(messages) == 5
        page.close()
        page = ctx.new_page()
        assert navigate(page, _URL, _EN, planner, state, _log()) == rows
        page.close()
        values[-1][1] = "82"
        with pytest.raises(ResearchStop) as exc:
            navigate(ctx.new_page(), _URL, _EN, planner, state, _log())
        assert exc.value.code == "checkpoint_source_changed"
        assert len(messages) == 5


@pytest.mark.parametrize(
    "label", ["Regional total", "district SubTotal", "城市群合计", "本省小计", "区域总计"]
)
def test_region_summaries_are_not_ranked_as_individual_entities(label):
    with pytest.raises(ResearchStop) as err:
        _select_rows(_rows(_VALUES + [[label, "7,900", "5,790", "36%"]]), _plan(), _log())
    assert err.value.code == "metric_summary_row"


def test_public_examples_grade_change_independently_of_source_row_order():
    from runtime.evals._research_grade import (
        ANNUAL_CHANGES,
        AVAILABLE_CASES,
        _annual_values,
        _digest,
        matching_labels,
    )

    for case in ANNUAL_CHANGES:
        assert case in AVAILABLE_CASES and not case.holdout
        m = metric_request(case.goal)
        assert m and m.start_year and m.count == case.limit and m.order == case.order
        assert matching_labels(case, [case.pages[0][0]], "净变化", m.token)
    (case,) = [item for item in ANNUAL_CHANGES if item.key == "census_age_change"]
    keys = ["Age bracket", "2021 population", "2011 population"]
    data = [["A", "13", "25"], ["B", "19", "32"], ["C", "18", "41"], ["D", "1,300", "4"]]
    wanted = [
        (
            _digest(
                list(
                    zip(
                        [
                            "Age bracket",
                            "2011 population",
                            "2021 population",
                            "净变化",
                            "原表数据行",
                        ],
                        v,
                        strict=True,
                    )
                )
            ),
            "",
            "",
        )
        for v in [
            ["C", "41", "18", "-23", "3"],
            ["B", "32", "19", "-13", "2"],
            ["A", "25", "13", "-12", "1"],
        ]
    ]
    assert _annual_values(keys, data, case) == wanted


def test_relocate_year_only_with_literal_unique_visible_measure():
    from runtime.execution.suckers.browser_research_metrics import _year_heading

    request = metric_request(
        "List the 2 hotels with the largest increase in bookings from 2017 to 2023."
    )
    assert request
    options = ["酒店", "预订量, 2023", "预订量, 2017", "预订量 (人) 2023"]
    assert _year_heading(request, "2023 年预订量", options) == options[1]
    assert _year_heading(request, "2023年预订量 (人)", options) == options[3]
    for wrong in (
        "2017 年预订量",
        "2023",
        "预订量",
        "2023年订房数",
        "2023年预订量 (件)",
        "2023 Q1 预订量",
        "预订量 (2022–2023)",
    ):
        assert not _year_heading(request, wrong, options)
    for duplicate in ("预订量, 2023", "2023年预订量", "预订量 (2023)"):
        assert not _year_heading(request, "2023 年预订量", [*options, duplicate])


@pytest.mark.parametrize("zh", [False, True])
def test_stream_requires_every_change_year_result_and_source_position(zh):
    from runtime.evals._computer_chat import _records_covered
    from runtime.sensing.gateway._research_answer import _listing

    plan = _plan(_ZH if zh else _EN)
    rows, _ = _select_rows(_rows(), plan, _log())
    text = _listing(rows, plan, zh)
    records = [row.as_dict() for row in rows]

    def covered(message):
        return _records_covered(message, records, plan=plan.as_dict())

    assert covered(text)
    assert not covered(text.replace("Passengers, 2024", "Passengers, 2025"))
    for _, value in rows[0].fields:
        assert not covered(text.replace(f"| {value} |", "| XXX |"))
    assert not covered(text.replace("原表数据行" if zh else "Source row", "Row"))
    assert not _records_covered(
        text,
        records,
        plan={**plan.as_dict(), "annual_columns": list(reversed(plan.annual_columns))},
    )
