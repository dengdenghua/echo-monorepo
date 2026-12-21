"""Source-unit checks for autonomous recommendations, across all rows and on replay."""

from __future__ import annotations

from copy import deepcopy
from dataclasses import replace

import pytest

from runtime.execution.misc.paired_shortlist import paired_preference
from runtime.execution.misc.shortlist_intent import shortlist_request
from runtime.execution.suckers import unit_displays
from runtime.execution.suckers.browser_research_metrics import MetricSearch
from runtime.execution.suckers.research_comparison import RankedPage, agrees, compare
from runtime.execution.suckers.research_contract import (
    ResearchStop,
    RunLog,
    table_row,
    validate_findings,
)
from runtime.execution.suckers.research_shortlist import check_shortlist, choose_shortlist
from runtime.execution.suckers.shortlist_evidence import annotate, ranking
from runtime.sensing.gateway._research_answer import _listing

GOAL = "I want more land to explore. Shortlist 2 parks. You choose the metric."
PAIR = "On each page, " + GOAL + " Compare ranks by name."
_A = "https://one.example/"
_B = "https://two.example/"
_MAIN = "Area (km²)"
_OTHER = "Area (sq mi)"


class Planner:
    def _ask(self, prompt, data, check, log, **kwargs):
        if "选项" in data:
            assert data["选项"] == ["Country", _MAIN]
            assert data["用途"] == "I want more land to explore"
            return check({"field": _MAIN})
        assert set(data["字段"]) == {_MAIN, "Country"}
        return check({"column": _MAIN, "sort": "max"})


def make(twin=True, rank=False):
    ask = shortlist_request(GOAL)
    metric = ask.propose({"measure": "Area", "order": "highest"})
    search = MetricSearch(metric, frozenset({"park"}), frozenset({"area"}))
    columns = ["Park", _MAIN, *([_OTHER] if twin else []), "Country", *(["Rank"] if rank else [])]
    table = {"columns": columns}
    plan = choose_shortlist(ask, search, [table], "", Planner(), RunLog(lambda: False))
    assert plan and check_shortlist(plan, ask) == metric
    assert ("dual_units" in plan.shortlist_notes) == twin
    rows = []
    for i, (who, km, mi) in enumerate(
        [("Rock", "259", "100"), ("Sea", "129.50", "50.00"), ("Hill", "26", "10")], 1
    ):
        values = [who, km, *([mi] if twin else []), "X", *([str(i)] if rank else [])]
        rows.append(table_row("Park", columns, values, _B if twin else _A))
    return plan, rows


@pytest.mark.parametrize(
    "main,other,left,right",
    [
        (_MAIN, _OTHER, "2,108,459", "814,081"),
        ("Area (km2)", "Area (mi²)", "260", "100"),
        ("高度（m）", "高度（ft）", "8,849", "29,032"),
        ("Distance (km)", "Distance (mi)", "1.609344", "1"),
        ("Length (m)", "Length (ft)", "30.48", "100.0"),
    ],
)
def test_uses_the_intersection_of_both_printed_intervals(main, other, left, right):
    for labels, cells in (([main, other], [left, right]), ([other, main], [right, left])):
        r = table_row("Park", labels, cells, _A)
        assert unit_displays.verify([r], main, "More", "size") == other


@pytest.mark.parametrize(
    "columns,scope",
    [
        ([_MAIN, _OTHER], "I want more square miles"),
        ([_MAIN, _OTHER], "平方公里"),
        ([_MAIN, _OTHER, "Area"], "more"),
        ([_MAIN, _OTHER, "Area (ha)"], "more"),
        ([_MAIN, "Water area (sq mi)"], "more"),
        ([_MAIN, "Area (mi)"], "more"),
        (["Height (m)", "Elevation (ft)"], "more"),
        (["Area (ft)", "Area (m)"], "more"),
        (["Height (m)", "Height (US survey ft)"], "more"),
        (["Mass (m)", "Mass (ft)"], "more"),
    ],
)
def test_consolidation_requires_exact_property_and_no_user_unit(columns, scope):
    assert not unit_displays.choices(columns, scope, "Area")


@pytest.mark.parametrize(
    "km,mi",
    [
        ("26", "11"),
        ("26.00", "10.00"),
        ("26", "—"),
        ("26", "10 km"),
        ("0", "0"),
        ("26", "10*"),
        ("26", "~10"),
        ("26", "10e0"),
        ("26", "10.0000000001"),
        ("26", "10,00"),
        ("26", "10%"),
    ],
)
def test_an_inconsistent_excluded_row_blocks_the_selection(km, mi):
    plan, rows = make()
    old = rows[-1]
    rows[-1] = table_row(old.topic, [h for h, _ in old.fields], ["Hill", km, mi, "X"], _B)
    with pytest.raises(ResearchStop, match="inconsistent_unit_displays"):
        annotate(plan, rows, "")


@pytest.mark.parametrize(
    "a,b",
    [
        (("260", "100"), ("259", "100")),
        (("259", "99.9"), ("259", "100.1")),
        (("260", "100"), ("259", "100.1")),
    ],
)
def test_consistent_rounding_cannot_change_order_or_ties(a, b):
    rows = [table_row("Park", [_MAIN, _OTHER], list(vals), _B) for vals in (a, b)]
    with pytest.raises(ResearchStop, match="inconsistent_unit_displays"):
        unit_displays.verify(rows, _MAIN, "More", "Area")


def test_compare_keeps_the_extra_units_and_rank_and_rejects_tampering():
    sides = []
    for twin in (False, True):
        plan, rows = make(twin, not twin)
        plan = annotate(plan, rows, "")
        selected = ranking(plan, rows)[0][:2]
        assert validate_findings(plan, selected)
        assert ("source_rank" in plan.shortlist_notes) == (not twin)
        sides.append(RankedPage(plan, selected))
    comparison = paired_preference(PAIR)
    plan, rows = compare(*sides)
    assert agrees(comparison, plan, rows, _A, _B)
    assert validate_findings(plan, rows)
    assert dict(rows[0].fields)["原表排名"] == "1"
    assert dict(rows[-1].fields)["另一单位原值"] == "50.00"
    assert dict(rows[-1].fields)["另一单位列"] == _OTHER
    assert dict(rows[0].fields)["另一单位列"] == "—"
    for zh in (False, True):
        message = _listing(rows, plan, zh)
        assert _OTHER in message and "50.00" in message
        assert ("两种单位" if zh else "both units") in message
        from runtime.evals._computer_chat import _records_covered

        data = [row.as_dict() for row in rows]
        assert _records_covered(message, data, plan=plan.as_dict())
        for old, bad in [
            ("50.00", "50.01"),
            ("另一单位列" if zh else "Other unit field", "X"),
            ("原表排名" if zh else "Source rank", "Y"),
            ("| 1 |", "| 2 |"),
        ]:
            assert old in message
            assert not _records_covered(message.replace(old, bad), data, plan=plan.as_dict())
        partial = [{**r, "fields": r["fields"][:-2]} for r in data]
        assert not _records_covered(message, partial, plan=plan.as_dict())
    for side, key, wrong in (
        (0, "另一单位列", _OTHER),
        (1, "原表排名列", "X"),
        (2, "另一单位原值", "999"),
        (3, "另一单位列", "Depth (ft)"),
    ):
        other = list(rows)
        current = other[side]
        other[side] = table_row(
            current.topic,
            [h for h, _ in current.fields],
            [wrong if h == key else value for h, value in current.fields],
            current.source,
        )
        with pytest.raises(ResearchStop):
            validate_findings(plan, other)
    bad = deepcopy(plan.comparison_basis)
    bad[-1]["shortlist_notes"] = ()
    with pytest.raises(ResearchStop):
        validate_findings(replace(plan, comparison_basis=bad), rows)


@pytest.mark.parametrize(
    "value,peer,ok",
    [
        ("8,848.86 m", "29,032", True),
        ("8,611 m", "28,251", True),
        ("8,848.86", "29,032", False),
        ("8,848.86 km", "29,032", False),
        ("8,848.86 m", "29,033", False),
        ("8,848.86M", "29,032", False),
    ],
)
def test_foot_column_requires_the_same_explicit_elevation_scale_on_every_row(value, peer, ok):
    from runtime.execution.suckers.research_predicates import proposal_value

    labels = ["Peak", "Elevation", "Elevation (ft)"]
    assert (
        unit_displays.choices(labels, "I want more altitude", "Elevation")["Elevation"].suffix
        == " m"
    )
    rows = [
        table_row("Peak", labels, ["A", "9,000 m", "29,528"], _A),
        table_row("Peak", labels, ["B", value, peer], _A),
    ]
    if ok:
        assert unit_displays.verify(rows, "Elevation", "more", "Elevation") == "Elevation (ft)"
        assert proposal_value(value, "Elevation")[1] == "m"
    else:
        with pytest.raises(ResearchStop):
            unit_displays.verify(rows, "Elevation", "more", "Elevation")
    for column in ("Population", "Revenue", "Height", "Distance", "Elevation (ft)"):
        with pytest.raises(ValueError):
            proposal_value("8,848.86 m", column)
    for ambiguous in (
        labels + ["Elevation (m)"],
        labels + ["Elevation (km)"],
        ["Height", "Height (ft)"],
        ["Distance", "Distance (ft)"],
    ):
        assert not unit_displays.choices(ambiguous, "more", "Elevation")
