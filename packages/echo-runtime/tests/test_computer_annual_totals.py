"""An annual ranking must not count a regional rollup as a county."""

from __future__ import annotations

from dataclasses import replace
from decimal import localcontext

import pytest

from runtime.evals._research_grade import ANNUAL_CHANGES, _annual_values
from runtime.execution.suckers.browser_research import _select_rows
from runtime.execution.suckers.research_contract import ResearchStop, table_row, validate_findings
from tests.test_computer_annual_change import _log, _plan

_FIELDS = ["County", "2020 Population", "2010 Population"]
_PARTS = [
    ["North", "10", "7"],
    ["West", "940", "840"],
    ["East", "49", "42"],
    ["South", "1", "1"],
]
_TOTAL = ["Metro Region", "1,000", "890"]


def _rank(data, label="County"):
    log = _log()
    plan = replace(
        _plan("List the 2 counties with the largest increase in population from 2010 to 2020."),
        topics=(label,),
        annual_columns=(_FIELDS[2], _FIELDS[1]),
    )
    pool = [
        table_row(label, [label, *_FIELDS[1:]], row, "https://annual.example.org/list/")
        for row in data
    ]
    rows, _ = _select_rows(pool, plan, log)
    validate_findings(plan, rows)
    return rows, [e for e in log.events if e["action"] == "reconcile_annual_total"]


@pytest.mark.parametrize("label", ["Metro Region", "Grand Total", "合计", "District total"])
@pytest.mark.parametrize("first", [True, False])
def test_only_reconciled_boundary_totals_are_removed_preserving_source_index(label, first):
    total = [[label, *_TOTAL[1:]]]
    with localcontext() as ctx:
        ctx.prec = 2
        rows, entries = _rank(total + _PARTS if first else _PARTS + total)
    assert [r.name for r in rows] == ["West", "East"]
    assert [r.fields[4][1] for r in rows] == (["3", "4"] if first else ["2", "3"])
    assert len(entries) == 1
    assert entries[0]["row"] == (1 if first else 5)
    assert entries[0]["years"] == 2


@pytest.mark.parametrize(
    "data",
    [
        _PARTS + [["Metro Region", "1000", "891"]],
        _PARTS + [["Metro Region", "1001", "890"]],
        _PARTS + [["total", "1,000", "891"]],
        _PARTS + [["total", "1,001", "890"]],
        _PARTS[:2] + [["Total", "950", "847"]],
        _PARTS + [["Total, 0–17", "1000", "890"]],
        _PARTS + [["Subtotal", "1,000", "890"]],
        _PARTS + [["sub total", "1000", "890"]],
        _PARTS[:2] + [_TOTAL] + _PARTS[2:],
        [_TOTAL] + _PARTS + [_TOTAL],
        _PARTS + [["No coordinate", "-1", "2"], ["Total", "999", "892"]],
    ],
)
def test_never_guess_an_incomplete_or_ambiguous_rollup(data):
    with pytest.raises(ResearchStop) as caught:
        _rank(data)
    assert caught.value.code == "metric_summary_row"


def test_two_matching_numbers_are_not_enough_to_exclude_a_legitimate_subject():
    rows, entries = _rank(_PARTS + [["Another", *_TOTAL[1:]]])
    assert rows[0].name == "Another" and not entries
    rows, entries = _rank(_PARTS + [_TOTAL], label="Region")
    assert rows[0].name == "Metro Region" and not entries


def test_independent_region_grade_requires_named_and_balanced_footer():
    case = next(c for c in ANNUAL_CHANGES if c.key == "county_growth_change")
    total = ["CAPCOG Region", "1000", "890"]
    assert len(_annual_values(_FIELDS, _PARTS + [total], case)) == 3
    for footer in ([], [_TOTAL], [["CAPCOG Region", "1000", "889"]]):
        with pytest.raises(ValueError, match="reference_region_totals"):
            _annual_values(_FIELDS, _PARTS + footer, case)
