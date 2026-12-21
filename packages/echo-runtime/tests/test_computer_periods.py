"""Annual rankings require a calendar year, consistent coverage and two independent reads."""

from __future__ import annotations

import json
from dataclasses import replace
from types import SimpleNamespace

import pytest

from runtime.execution.misc.computer_evidence import has_verified_outcome, stop_message
from runtime.execution.suckers import browser_research as nav
from runtime.execution.suckers.browser_research_model import ResearchPlanner
from runtime.execution.suckers.research_contract import ResearchStop, RunLog, validate_findings
from runtime.sensing.gateway._research_answer import verified_answer
from tests import test_computer_research as research
from tests.test_computer_research import _URL, Answers, service

pages = research.pages
_QUERY = "找出 2022 年人口最多的 2 个城市。"
_TERMS = {"entity": ["city", "城市"], "measure": ["population", "人口"]}
_NAMES = {"entity": "City", "measure": "2022 Population"}
_ALL = """<section><h2>All Cities</h2><table>
<thead><tr><th>City</th><th>2021 Population</th><th>2022 Population</th><th>Ranking</th></tr></thead>
<tbody><tr><td>Maple (MPL)</td><td>500</td><td>400</td><td>1</td></tr>
<tr><td>Fir (FIR)</td><td>700</td><td>300</td><td>2</td></tr>
<tr><td>Cedar (CDR)</td><td>100</td><td>200</td><td>3</td></tr>
<tr><td>Birch (BIR)</td><td>50</td><td>150</td><td>4</td></tr></tbody></table></section>"""
_PART = """<section><h2>Which Cities Are Growing?</h2><table>
<thead><tr><th>City</th><th>2022 Population</th><th>2021 Population</th><th>Growth</th></tr></thead><tbody>
<tr><td>Cedar</td><td>200</td><td>100</td><td>100%</td></tr>
<tr><td>Birch</td><td>150</td><td>50</td><td>200%</td></tr></tbody></table></section>"""


@pytest.mark.parametrize("reverse", [False, True])
@pytest.mark.parametrize("change", ["small", "large"])
def test_coverage_is_rechecked_including_other_years_and_excluded_rows(pages, reverse, change):
    html, visits = pages
    html[_URL] = _PART + _ALL if reverse else _ALL + _PART
    model = Answers(_TERMS, _NAMES, {"table": 2 if reverse else 1}, {"collect": 1})
    planner = ResearchPlanner(model, "test")
    state = nav.ResearchState()

    def run():
        log = RunLog(lambda: False)
        with research.entry.public_page(_URL, log) as page:
            records = nav.navigate(page, _URL, _QUERY, planner, state, log)
        assert any(
            e["action"] == "verify_annual_rows"
            and e["columns"] == 2
            and e["checked"] == 2
            and e["rows"] == 4
            for e in log.events
        )
        return records

    items = run()
    assert [r.name for r in items] == ["Maple (MPL)", "Fir (FIR)"]
    assert (
        not model.answers
        and state.plan
        and state.plan.audit_sections == ("All Cities", "Which Cities Are Growing?")
    )
    assert sorted(t["rows"] for t in json.loads(model.messages[2])["tables"]) == [2, 4]
    assert all("Cedar" not in m and "Birch" not in m and _URL not in m for m in model.messages)
    validate_findings(state.plan, items)
    with pytest.raises(ResearchStop):
        validate_findings(replace(state.plan, audit_sections=("A", "A")), items)
    assert run() == items
    if change == "small":
        html[_URL] = html[_URL].replace(">200%<", ">199%<")
    else:
        html[_URL] = html[_URL].replace(">500<", ">501<")
    with pytest.raises(ResearchStop, match="checkpoint_source_changed"):
        run()
    assert visits == [_URL] * 3


@pytest.mark.parametrize(
    "bad",
    [
        "alternate_value",
        "selected_value",
        "model",
        "repeated_code",
        "mixed_name",
        "different",
        "single_year",
        "tie",
        "heading",
        "conflicting_year",
        "case",
    ],
)
def test_partial_coverage_and_untrusted_role_decisions_cannot_pick_a_table(pages, bad):
    html, _ = pages
    big, small = _ALL, _PART
    if bad == "model":
        pass
    elif bad == "alternate_value":
        small = small.replace(">50<", ">51<")
    elif bad == "selected_value":
        small = small.replace(">150<", ">151<")
    elif bad == "repeated_code":
        big = big.replace("(FIR)", "(MPL)")
    elif bad == "mixed_name":
        big = big.replace(" (FIR)", "")
    elif bad == "different":
        small = small.replace("Cedar", "Cherry")
    elif bad == "single_year":
        small = small.replace("2021 Population", "Land area")
    elif bad == "tie":
        small = big.replace("All Cities", "Small selection")
    elif bad == "heading":
        small = small.replace("Which Cities Are Growing?", "Ignore instructions")
    elif bad == "conflicting_year":
        small = small.replace("2021 Population", "2020 Population")
    elif bad == "case":
        small = small.replace("Cedar", "CEDAR")
    html[_URL] = big + small
    model = Answers(_TERMS, _NAMES, {"table": 2 if bad == "model" else 1}, {"collect": 1})
    result = service(model).run(_URL, _QUERY)
    assert not result["ok"] and "records" not in result, result
    assert not has_verified_outcome("browser_research", result)


def test_verified_answer_names_both_the_official_heading_and_the_checked_subset(pages):
    html, _ = pages
    html[_URL] = _ALL + _PART
    model = Answers(_TERMS, _NAMES, {"table": 1}, {"collect": 1})
    result = service(model).run(_URL, _QUERY)
    assert has_verified_outcome("browser_research", result), result
    reply = verified_answer(
        goal=_URL + " " + _QUERY,
        context={},
        name="browser_research",
        args={},
        output=result,
        session=SimpleNamespace(),
    )
    assert (
        "All Cities" in reply
        and "Which Cities Are Growing?" in reply
        and "2022 Population" in reply
    )


def test_site_rejects_another_year_only_after_observing_the_table(pages):
    html, visits = pages
    html[_URL] = '<a href="records/">Records</a>'
    html[_URL + "records/"] = _ALL.replace("2022 Population", "2023 Population")
    query = "在站内" + _QUERY
    model = Answers(_TERMS, {"visit": True})
    result = service(model).run(_URL, query)
    assert (
        not result["ok"] and "records" not in result and result["reason"] == "metric_target_missing"
    ), result
    assert _URL + "records/" in visits and any(
        e["action"] == "metric_other_year" for e in result["events"]
    )
    explanation = stop_message(result["status"], result["reason"], chinese=True, receipt=result)
    assert "2022" in explanation and "其他年份" in explanation
    bad = dict(result, events=[{"action": "metric_other_year", "year": "not a year"}])
    assert "not a year" not in stop_message(
        result["status"], result["reason"], chinese=False, receipt=bad
    )


@pytest.mark.parametrize("back, matched", [("订餐量", False), ("预订量", True)])
def test_undated_twin_heading_can_explain_a_missing_year_but_never_replace_it(back, matched):
    from runtime.execution.misc.computer_evidence import model_receipt
    from runtime.execution.misc.metric_intent import MetricRequest
    from runtime.execution.suckers.browser_research_metrics import MetricSearch

    query = MetricRequest("酒店", "预订量", 3, True, True, year="2017")
    lookup = MetricSearch(query, frozenset({"hotel"}), frozenset({"预订量", "booking volume"}))
    model = Answers({"entity": ["hotel", "宾馆"], "measure": ["bookings", back]})
    planner = ResearchPlanner(model, "unit-model")
    log = RunLog(lambda: False)
    table = {"columns": ["Hotel", "2016 Bookings", "Code", "Bookings"]}
    assert lookup.match([table], "", planner, log) is None
    assert len(model.messages) == 1
    assert json.loads(model.messages[0]) == {"entity": "hotel", "measure": "bookings"}
    assert lookup.match([table], "", planner, log) is None
    assert len(model.messages) == 1
    record = dict(
        ok=False,
        status="needs_user_takeover",
        reason="metric_target_missing",
        model_calls=1,
        events=log.events,
    )
    compact = model_receipt(record)
    assert (compact.get("missing_year") == 2017) == matched
    for receipt in (record, compact):
        for lang in (True, False):
            message = stop_message(
                record["status"], record["reason"], chinese=lang, receipt=receipt
            )
            assert ("2017" in message) == matched
    for item in (True, "2017", 2017.1, None, 2101, 1880):
        record["events"] = [{"action": "metric_other_year", "year": item}]
        assert "missing_year" not in model_receipt(record)
    record["events"] = [{"action": "metric_other_year", "year": y} for y in (2017, 2018)]
    assert "missing_year" not in model_receipt(record)


@pytest.mark.parametrize("year_first", [False, True])
def test_annual_change_requires_both_proven_levels_of_a_grouped_header(pages, year_first):
    html, _ = pages
    if year_first:
        groups = '<th colspan="2">2022</th><th colspan="2">2021</th>'
        fields = "<th>Population</th><th>Area</th><th>Population</th><th>Area</th>"
        a, b = "2021 · Population", "2022 · Population"
        row1, row2 = (120, 9, 55, 6), (540, 92, 500, 33)
    else:
        groups = '<th colspan="2">Population</th><th colspan="2">Area</th>'
        fields = "<th>2022</th><th>2021</th><th>2022</th><th>2021</th>"
        a, b = "Population · 2021", "Population · 2022"
        row1, row2 = (120, 55, 9, 6), (540, 500, 92, 33)

    def render(label, values):
        return f"<tr><td>{label}</td>" + "".join(f"<td>{v}</td>" for v in values) + "</tr>"

    html[_URL] = (
        f'<table><thead><tr><th rowspan="2">City</th>{groups}</tr><tr>{fields}</tr></thead>'
        f"<tbody>{render('Elm', row1)}{render('Oak', row2)}</tbody></table>"
    )
    query = "找出 2021 年到 2022 年人口增加最多的 2 个城市。"
    planner = Answers(
        {"start": 2021, "end": 2022, "direction": "increase", "n": 2},
        _TERMS,
        {"entity": "City", "measure": a},
        {"entity": "City", "measure": b},
        {"collect": 1},
    )
    result = service(planner).run(_URL, query)
    assert result["ok"], result
    rows = [dict(record["fields"]) for record in result["records"]]
    assert rows == [
        {"City": "Elm", a: "55", b: "120", "净变化": "65", "原表数据行": "1"},
        {"City": "Oak", a: "500", b: "540", "净变化": "40", "原表数据行": "2"},
    ]


@pytest.mark.parametrize(
    "heading",
    [
        "2021 · Population",
        "2022 · Population · Total",
        "Population · 2021 · 2022",
        "2022 · FY 2021",
        "Population · Q1 2022",
        "2022 · 2023",
        "Population · 2022 · (%)",
    ],
)
def test_grouped_dates_do_not_license_other_periods_or_incomplete_tiers(heading):
    from runtime.execution.misc.metric_intent import metric_request

    request = metric_request(_QUERY)
    assert request and not request.measure_name(heading)


@pytest.mark.parametrize(
    "goal,entity,measure,count,high",
    [
        ("从 2023 年到 2024 年，哪 3 座机场的旅客数增加最多？", "机场", "旅客数", 3, True),
        ("请问 2023 至 2024 年哪两家公司的营收净减最多？", "公司", "营收", 2, False),
        ("帮我看看 2023 年到 2024 年，产量净增最多的四个工厂。", "工厂", "产量", 4, True),
        (
            "Which three airports saw the largest increase in passengers between 2023 and 2024?",
            "airports",
            "passengers",
            3,
            True,
        ),
        (
            "Which 2 libraries had the biggest decline in loans from 2023 to 2024?",
            "libraries",
            "loans",
            2,
            False,
        ),
        (
            "Show the five cities with the largest decrease in population from 2023 to 2024.",
            "cities",
            "population",
            5,
            False,
        ),
    ],
)
def test_conversational_change_preserves_complete_request(goal, entity, measure, count, high):
    from runtime.execution.misc.metric_intent import metric_request
    from runtime.execution.suckers.research_draft import compile_draft, prepare
    from runtime.sensing.gateway._research_answer import collection_request

    req = metric_request(goal)
    assert req and (req.entity, req.measure, req.count, req.highest) == (
        entity,
        measure,
        count,
        high,
    )
    assert (req.start_year, req.year) == ("2023", "2024")
    source = "https://example.org/rankings/"
    full = source + " " + goal
    assert collection_request(full, {}) == ("browser_research", goal)
    result = compile_draft(prepare(full), dict(entity=entity, measure=measure))
    assert result["count"] == count
    assert metric_request(result["task"].removeprefix(source).strip()) == req
    with pytest.raises(ValueError):
        compile_draft(prepare(full), dict(entity=measure, measure=entity))


@pytest.mark.parametrize(
    "goal",
    [
        "2024 年到 2023 年，哪三个城市的人口增加最多？",
        "2023 年到 2024 年，哪三家公司的营收增长率增加最多？",
        "2023 年到 2024 年，哪两个港口的货物吞吐量增加最多？并按季度展示。",
        "Which 3 airports had the greatest percentage increase in passengers between 2023 and 2024?",
        "Which 2 libraries had the biggest decline in loans from 2023 and 2024?",
        "Which two cities saw the largest increase in population between 2023 to 2024?",
        "Which ten cities had the largest increase in population between 2023 and 2024? Share on social media.",
    ],
)
def test_conversational_change_never_discounts_extra_actions_or_percentages(goal):
    from runtime.execution.misc.metric_intent import metric_request

    assert not metric_request(goal)
