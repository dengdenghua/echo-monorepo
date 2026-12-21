"""Compare a physical quantity across a complete, visible month axis."""

from __future__ import annotations

import json
from dataclasses import replace
from decimal import Decimal

import pytest
from playwright.sync_api import sync_playwright

from runtime.execution.misc.shortlist_intent import shortlist_request
from runtime.execution.suckers.browser_research import _select_rows
from runtime.execution.suckers.browser_research_dom import observe, visible_headings
from runtime.execution.suckers.browser_research_metrics import MetricSearch
from runtime.execution.suckers.browser_verified_task import _launch
from runtime.execution.suckers.research_contract import (
    Inquiry,
    ResearchStop,
    RunLog,
    fingerprint,
    numeric_rows,
    table_row,
    validate_findings,
)
from runtime.execution.suckers.research_predicates import proposal_value, ranking_value
from runtime.execution.suckers.research_shortlist import check_shortlist, choose_shortlist, propose
from runtime.execution.suckers.shortlist_evidence import annotate, describe_notes
from tests.conftest import requires_chromium

ROOT = "https://guide.example.org/calendar"
GOAL = 'In the "Overview" section, I prefer longer daylight hours. Shortlist 3 months. You choose the metric.'
MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]


@pytest.mark.parametrize(
    ("column", "text", "quantity", "unit"),
    [
        ("Rainy days", "8.7 days", "8.7", "days"),
        ("Rain days", "1 day", "1", "days"),
        ("Rain", "132.5 mm", "132.5", "mm"),
        ("Length of day", "11.3 h", "11.3", "h"),
        ("Average high", "7 °C", "7", "°C"),
        ("Average high", "−8.9 °C (16 °F)", "-8.9", "°C/°F"),
        ("AVERAGE LOW", "33°F (0.6°C)", "33", "°F/°C"),
        ("Average Low", "16.1°C (61.0°F)", "16.1", "°C/°F"),
        # Intervals overlap only after accounting for rounding on both scales.
        ("平均最低气温", "10.0°C (50.1°F)", "10.0", "°C/°F"),
    ],
)
def test_literal_observations_preserve_the_primary_printed_unit(column, text, quantity, unit):
    assert proposal_value(text, column) == (Decimal(quantity), unit)
    with pytest.raises(ValueError):
        ranking_value(text, column)


@pytest.mark.parametrize(
    ("column", "text"),
    [
        ("Rainy days", "10 mm"),
        ("Rain", "3 days"),
        ("Rain", "2.3 cm"),
        ("High", "1.2 h"),
        ("Cloud cover", "8 h"),
        ("Length of day", "25 h"),
        ("Length of day", "9 h 14 min"),
        ("Average high", "10°C (10°C)"),
        ("Height", "14°C"),
        ("Average high", "10°C (90°F)"),
        ("Average low", "10.0°C (50.2°F)"),
        ("Average Low", "3.5°C (40°F)"),
        ("Average Low", "3.4°C + 17°F"),
        ("Average Low", "3.5°C (38.3°F)*"),
        ("Average Low", "3.5°C (38.3 K)"),
    ],
)
def test_inconsistent_quantities_do_not_create_a_numeric_value(column, text):
    with pytest.raises(ValueError):
        proposal_value(text, column)


def test_mixed_temperature_scales_and_precision_forms_cannot_rank():
    for other in ("0°C", "32°F (0°C)", "0", "–x"):
        pool = [
            table_row("Month", ["Month", "Average low"], [m, v], ROOT)
            for m, v in (("Jan", "10°C (50°F)"), ("Feb", other))
        ]
        with pytest.raises(ResearchStop):
            numeric_rows(pool, "Average low", indicative=True)


def test_allow_a_literal_thermal_field_without_granting_an_extra_aggregation():
    ask = shortlist_request(
        "I prefer higher nighttime lows. Shortlist 3 months. You choose the metric."
    )
    assert ask and ask.propose({"measure": "Average Low", "order": "highest"})
    for measure, order in (
        ("Average High", "highest"),
        ("Average low", "lowest"),
        ("Average Low and High", "highest"),
        ("Average price", "highest"),
    ):
        with pytest.raises(ValueError):
            ask.propose({"measure": measure, "order": order})
    assert not shortlist_request(
        "I want to average the highs. Shortlist 3 months. You choose the metric."
    )


@pytest.fixture(scope="module")
def chromium():
    requires_chromium()
    with sync_playwright() as pw, _launch(pw.chromium) as browser:
        yield browser


@pytest.fixture
def page(chromium):
    with chromium.new_context(offline=True, service_workers="block") as ctx:
        view = ctx.new_page()
        view._echo_shortlist = True
        yield view


def matrix():
    cols = "".join(f'<th scope="col">{m}</th>' for m in MONTHS)
    lines = ""
    for key, unit, values in (
        ("Length of day", "h", [8, 9, 10, 11, 13, 15, 16, 14, 12, 10, 9, 8]),
        ("Rain", "mm", range(12)),
        ("Rainy days", "days", range(1, 13)),
    ):
        data = "".join(f"<td>{n} {unit}</td>" for n in values)
        lines += f'<tr><th scope="row">{key}</th>{data}</tr>'
    return (
        f"<h2>Overview</h2><table><thead><tr><th>Metric</th>{cols}</tr></thead>"
        f"<tbody>{lines}</tbody></table>"
    )


def read(page):
    return observe(
        page,
        "column",
        rank=True,
        target=("column", "Month"),
        required=("Length of day",),
        section="Overview",
        shortlist=True,
    )


class Planner:
    def __init__(self, field="Length of day"):
        self.field = field

    def _ask(self, prompt, data, check, log, **kwargs):
        assert not any(
            v in json.dumps(data) for v in ("16 h", "11 mm", "12 days", "July", "Jan", "http")
        )
        if "字段" in data:
            return check({"column": self.field, "sort": "max"})
        if "指标" in data:
            return check({"方向": "高"})
        assert data == {"entity": "months", "purpose": "I prefer longer daylight hours"}
        return check({"measure": "Daylight hours", "order": "highest"})


def plan_for(heads, log, field="Length of day"):
    ask = shortlist_request(GOAL)
    planner = Planner(field)
    metric = propose(ask, planner, log)
    search = MetricSearch(metric, frozenset({"month"}), frozenset({"daylight hours"}))
    return choose_shortlist(ask, search, heads, "", planner, log)


def test_transpose_receipt_is_disclosed_bound_and_independently_rechecked(page):
    page.set_content(matrix())
    log = RunLog(lambda: False)
    heads = visible_headings(page)[0]
    assert heads[0]["month_columns"] == ["Metric", *MONTHS]
    assert heads[0]["columns"] == ["Month", "Length of day", "Rain", "Rainy days"]
    assert "16 h" not in json.dumps(heads)
    plan = plan_for(heads, log)
    assert plan and plan.shortlist_notes == ("calendar",)
    view = read(page)
    assert view.month_columns and view.cells[6] == ("Jul", "16 h", "6 mm", "7 days")
    rows = [table_row("Month", list(view.columns), list(r), ROOT) for r in view.cells]
    plan = annotate(plan, rows, "")
    kept, omitted = _select_rows(rows, plan, log)
    assert not omitted and [r.name for r in kept] == ["Jul", "Jun", "Aug"]
    assert plan.shortlist_basis == (12,) and "横排" in describe_notes(plan)
    restored = Inquiry(**json.loads(json.dumps(plan.as_dict())))
    assert check_shortlist(restored, shortlist_request(GOAL))
    assert validate_findings(restored, kept)
    with pytest.raises(ResearchStop):
        check_shortlist(replace(plan, shortlist_notes=()))
    with pytest.raises(ResearchStop):
        annotate(plan, rows[:-1], "")
    # An excluded cell still belongs to the complete input proof.
    page.set_content(matrix().replace("0 mm", "1 mm", 1))
    assert visible_headings(page)[0] == heads
    assert fingerprint(read(page).cells) != fingerprint(view.cells)


@pytest.mark.parametrize(
    ("before", "after"),
    [
        (">Feb<", ">Jan<"),
        (">Feb<", ">F<"),
        (">Feb<", ">February<"),
        (">Feb<", ">Mar<"),
        ("<td>9 h", "<td hidden>9 h"),
        ("<td>9 h", "<td colspan=2>9 h"),
        ("<td>8 h</td>", ""),
        ('scope="row"', 'scope="col"'),
        (">Rain<", ">rainy days<"),
        ("<td>8 h", "<td><button>Submit</button>8 h"),
        ("<td>8 h", "<td><span style='display:none'>1</span>8 h"),
        ("<table>", '<table aria-rowcount="18">'),
        ("<table>", '<table aria-busy="true">'),
        ("<tbody>", "<tbody><tr hidden><td>hidden</td></tr>"),
    ],
)
def test_no_partial_ambiguous_or_interactive_pivot(page, before, after):
    content = matrix()
    assert before in content
    page.set_content(content.replace(before, after, 1))
    assert not any(t.get("month_columns") for t in visible_headings(page)[0])
    with pytest.raises(ResearchStop):
        read(page)


def test_no_invented_month_axis_for_exact_lookups_and_no_rank_by_proxy(page):
    page.set_content(matrix())
    with pytest.raises(ResearchStop):
        plan_for(visible_headings(page)[0], RunLog(lambda: False), "Rain")
    page._echo_shortlist = False
    assert visible_headings(page)[0][0]["columns"] == ["Metric", *MONTHS]
    with pytest.raises(ResearchStop):
        observe(page, "column", rank=True, target=("column", "Month"))


def test_only_a_page_title_with_no_table_can_repeat_the_section_name(page):
    page.set_content("<h1>Overview</h1>" + matrix())
    assert visible_headings(page)[0][0]["section"] == "Overview"
    for prefix in ("<h2>Overview</h2>", "<h1>Overview</h1><table><tr><td>Hello</td></tr></table>"):
        page.set_content(prefix + matrix())
        assert not any(t.get("section") for t in visible_headings(page)[0])


def test_visual_header_requires_explicit_markup_and_uniform_style(page):
    raw = """<style>.th{font-weight:bold;background:teal}</style>
    <table><tr><td class=th>Month</td><td class=th>Rain</td></tr>
    <tr><td>Dec</td><td>20 mm</td></tr><tr><td>Oct</td><td>12 mm</td></tr></table>"""
    page.set_content(raw)
    assert visible_headings(page)[0][0]["columns"] == ["Month", "Rain"]
    view = observe(page, "column", rank=True, target=("column", "Month"), shortlist=True)
    assert view.cells == (("Dec", "20 mm"), ("Oct", "12 mm"))
    for variant in (
        raw.replace("class=th", "", 1),
        raw.replace("bold", "normal"),
        raw.replace("<td>Dec", "<td class=th>Dec"),
        raw.replace("<td>Oct", "<td hidden>Oct"),
        raw.replace("Rain", "<button>Rain</button>"),
    ):
        page.set_content(variant)
        assert not visible_headings(page)[0][0]["columns"]


@pytest.mark.parametrize(
    ("extra", "accepted"),
    [
        ("", True),
        ("<h2>Overview</h2>", False),
        ("<h1>Overview</h1>", False),
        ("<table><tr><td>Other</td></tr></table>", False),
    ],
)
def test_independent_reference_requires_the_same_table_from_both_headings(page, extra, accepted):
    from runtime.evals._research_grade import _section_heading

    page.set_content("<h1>Overview</h1>" + extra + matrix())
    with pytest.raises(ValueError, match="reference_section_not_unique"):
        _section_heading(page, "Overview")
    if accepted:
        assert _section_heading(page, "Overview", allow_title=True).evaluate("n=>n.tagName") == "H2"
    else:
        with pytest.raises(ValueError, match="reference_section_not_unique"):
            _section_heading(page, "Overview", allow_title=True)


@pytest.mark.parametrize(
    ("field", "value", "kind"),
    [
        ("Rain", "25%", "rain"),
        ("Rain mm", "£9", "rain"),
        ("Rainy days", "32 days", "rain_days"),
        ("Rainy days", "32", "rain_days"),
        ("Length of day", "-2", "daylight"),
        ("Length of day", "26", "daylight"),
        ("Average high", "5 million", "high"),
    ],
)
def test_a_consistent_but_wrong_unit_cannot_satisfy_a_physical_quantity(field, value, kind):
    rows = [table_row("Month", ["Month", field], [m, value], ROOT) for m in MONTHS]
    with pytest.raises(ResearchStop):
        numeric_rows(rows, field, indicative=True, weather=kind, monthly=True)


@pytest.mark.parametrize(
    ("goal", "metric", "expected"),
    [
        ("I want more days with rainfall", "Rainy days", "highest"),
        ("I want fewer rainy days and more rainfall", "Rainy days", ""),
        ("I prefer more rain days and longer sunshine hours", "Sunshine hours", ""),
        ("I want less rainfall and more rainfall", "Rainfall", ""),
        ("I prefer fewer days with rain", "Rainfall", ""),
        ("雨天更多但降雨量更少", "雨天", ""),
        ("不希望雨天更多", "降雨天数", ""),
        ("我不喜欢降雨量少一些", "降雨量", ""),
        ("降雨量越大越好", "Rain", "highest"),
        ("希望降雨量少一些", "Rainfall", "lowest"),
        ("雨天越少越好", "Rainy days", "lowest"),
        ("降雨天数更多", "Days with rain", "highest"),
    ],
)
def test_an_explicit_weather_quantity_has_one_consistent_direction(goal, metric, expected):
    from runtime.execution.misc.shortlist_intent import Shortlist

    brief = Shortlist(goal, "months", 3)
    for direction in ("highest", "lowest"):
        offer = {"measure": metric, "order": direction}
        if direction == expected:
            assert brief.propose(offer).order == expected
        else:
            with pytest.raises(ValueError):
                brief.propose(offer)


def test_retry_for_fewer_wet_days_is_blind_and_must_really_fix_the_quantity():
    from runtime.evals._computer_study_pair import _SHORTLIST
    from runtime.execution.misc.shortlist_intent import Shortlist
    from runtime.execution.suckers import research_shortlist as rules

    brief = Shortlist("I want fewer days with rainfall", "months", 3)

    class Retry:
        def _ask(self, prompt, data, check, log, *, first_retry, **kw):
            assert data == {"entity": "months", "purpose": brief.purpose}
            assert prompt == rules.PURPOSE
            with pytest.raises(ValueError):
                check({"measure": "Rainfall", "order": "lowest"})
            retry, again, verify = first_retry
            assert again == data and retry == _SHORTLIST["_RAIN_RETRY"]
            for measure, direction in [
                ("Rainfall", "lowest"),
                ("Days", "lowest"),
                ("lowest", "lowest"),
                ("Rainy days", "highest"),
            ]:
                with pytest.raises(ValueError):
                    verify({"measure": measure, "order": direction})
            return verify({"measure": "Rainy days", "order": "lowest"})

    assert propose(brief, Retry(), RunLog(lambda: False)).measure == "Rainy days"


@pytest.mark.parametrize("swap", [False, True])
@pytest.mark.parametrize("measure", ["雨天", "降雨量", "降水量"])
def test_competing_weather_menu_offers_original_terms_without_prior_answer(measure, swap):
    from runtime.evals._computer_study_pair import _SHORTLIST
    from runtime.execution.misc.shortlist_intent import Shortlist
    from runtime.execution.suckers import research_shortlist as rules

    key = {"雨天": "RAINY DAYS", "降雨量": "RAINFALL", "降水量": "PRECIPITATION"}[measure]
    purpose = f"希望{measure}更少"
    brief = Shortlist(purpose, "月份", 3)
    fields = ["SUNSHINE HOURS", "RAINY DAYS", "RAINFALL", "PRECIPITATION"]
    if swap:
        fields.reverse()
    seen = []

    class Menu:
        def _ask(self, prompt, data, check, log, **kw):
            seen.append(prompt)
            assert data == {
                "目标": purpose,
                "对象": "月份",
                "字段": [h.capitalize() for h in reversed(fields)],
            }
            with pytest.raises(ValueError):
                check({"column": "Amount of precipitation", "sort": "min"})
            return check({"column": key.capitalize(), "sort": "min"})

    assert rules._select(brief, fields, Menu(), RunLog(lambda: False)) == (key, "lowest")
    assert seen == [_SHORTLIST["_RAIN_MENU"]]
    # A single quantity still goes through the ordinary independent prompt.
    fields.remove("RAINY DAYS" if key != "RAINY DAYS" else "RAINFALL")
    if key == "RAINY DAYS":
        fields.remove("PRECIPITATION")
        fields.append("AVERAGE HIGH")
    assert rules._select(brief, fields, Menu(), RunLog(lambda: False)) == (key, "lowest")
    assert seen[-1] == rules._ENGLISH_FIELDS + rules._RECONCILE


@pytest.mark.parametrize(
    "fault", ["", "duplicate", "proxy", "direction", "verification", "wrong_units"]
)
def test_reconsider_frequency_vs_amount_only_with_three_new_checks(fault):
    goal = "I prefer more rainfall. Shortlist 3 months. You choose the metric."
    ask = shortlist_request(goal)
    fields = ["Month", "Rainy days", "Rain mm", "Temperature"]
    if fault == "duplicate":
        fields.append("Rainfall")
    if fault == "wrong_units":
        fields[2] = "Rain (km)"
    log = RunLog(lambda: False)
    queue = []

    class Split:
        def _ask(self, prompt, data, check, log, **kw):
            if "字段" in data:
                queue.append("initial")
                return check({"column": "Rainy days", "sort": "max"})
            if "选项" in data:
                assert data == {"quantity": "Total rainfall", "选项": list(reversed(fields[1:]))}
                queue.append("property")
                return check({"field": "Rainy days" if fault == "proxy" else "Rain mm"})
            if "field" in data:
                queue.append("pair")
                return check({"better": "B" if fault == "direction" else "A"})
            assert data["指标"] == "Rain mm"
            queue.append("direction")
            return check({"方向": "无关" if fault == "verification" else "高"})

    search = MetricSearch(
        ask.propose({"measure": "Rainfall", "order": "highest"}),
        frozenset({"month"}),
        frozenset({"rainfall"}),
    )
    if fault:
        with pytest.raises(ResearchStop):
            choose_shortlist(ask, search, [{"columns": fields}], "", Split(), log)
    else:
        plan = choose_shortlist(ask, search, [{"columns": fields}], "", Split(), log)
        assert plan and plan.rank_column == "Rain mm" and check_shortlist(plan, ask)
        assert queue == ["initial", "property", "pair", "direction"]


@pytest.mark.parametrize("second_first", [False, True])
@pytest.mark.parametrize(
    "fault",
    [
        "",
        "alias",
        "different",
        "duplicate_key",
        "wrong_basis",
        "known_unit",
        "partial",
        "invalid_unit",
        "wrong_goal",
        "inconsistent_model",
    ],
)
def test_many_month_tables_need_one_matching_property_and_independent_proposal(second_first, fault):
    ask = shortlist_request(
        "I prefer lower rainfall amounts. Shortlist 3 months. You choose the metric."
    )
    if fault == "wrong_goal":
        ask = shortlist_request(
            "I prefer fewer rainy days. Shortlist 3 months. You choose the metric."
        )
    proposal = {
        "measure": "Precipitation" if fault == "wrong_basis" else "Rainfall",
        "order": "lowest",
    }
    if fault in {"wrong_basis", "wrong_goal"}:
        with pytest.raises(ValueError, match="one_plain_measure_and_one_order"):
            ask.propose(proposal)
        return
    metric = ask.propose(proposal)
    rows = [
        {"columns": ["Month", "High (°C)", "Rainy days", "Rain (mm)"]},
        {"columns": ["Month", "East", "West"]},
    ]
    if fault == "alias":
        rows[1]["columns"].append("Rainfall")
    if fault == "different":
        rows[0]["columns"][-1] = "Precipitation (mm)"
    if fault == "duplicate_key":
        rows[1]["columns"].append("Rain (mm)")
    if fault == "known_unit":
        rows[1]["columns"].append("Rain mm")
    if fault == "invalid_unit":
        rows[0]["columns"][-1] = "Rain (days)"
    if fault == "partial":
        rows[1]["partial"] = True
    if second_first:
        rows.reverse()
    log = RunLog(lambda: False)
    search = MetricSearch(metric, frozenset({"month"}), frozenset({"rainfall"}))
    calls = []

    class Decide:
        def _ask(self, prompt, data, check, log, **kw):
            calls.append(data)
            if "字段" in data:
                assert set(data["字段"]) == {"Rainy days", "Rain (mm)"}
                return check(
                    {
                        "column": "Rain (mm)",
                        "sort": "max" if fault == "inconsistent_model" else "min",
                    }
                )
            assert data["指标"] == "Rain (mm)"
            return check({"方向": "低"})

    if fault:
        with pytest.raises(ResearchStop):
            choose_shortlist(ask, search, rows, "", Decide(), log)
        if fault != "inconsistent_model":
            assert not calls
    else:
        plan = choose_shortlist(ask, search, rows, "", Decide(), log)
        assert plan and plan.rank_column == "Rain (mm)" and check_shortlist(plan, ask) == metric
        assert "resolve_table_by_dimension" in [e["action"] for e in log.events]
        assert len(calls) == 2
