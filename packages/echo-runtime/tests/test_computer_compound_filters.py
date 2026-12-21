"""User-bound compound comparisons across navigation, ranking and delivery."""

from __future__ import annotations

import json
from dataclasses import replace
from types import SimpleNamespace

import pytest

from runtime.execution.misc.computer_evidence import has_verified_outcome
from runtime.execution.suckers.research_contract import (
    Inquiry,
    ResearchStop,
    filter_rows,
    filter_with_omissions,
    requirements,
    site_columns,
    split_table_filter,
    table_row,
    validate_findings,
)
from runtime.sensing.gateway._research_answer import collection_request, verified_answer
from tests import test_computer_ranking as demo
from tests.test_computer_ranking import _URL, Replies, _run

ranking_site = demo.ranking_site
_HEADINGS = ("Name", "Code", "Cost", "Score")
_CN = "在本页首张数据表中，筛选“Code”等于“007”且“Cost”不低于“$10.25”且“Cost”小于“$20”的行，按“Score”降序取前 2 行，保留全部列。"
_EN = 'On this page take the 2 rows with the highest "Score" from the first data table where "Code" equals "007" and "Cost" is at least "$10.25" and "Cost" < "$20". Keep every column.'
_RULES = (("Code", "=", "007"), ("Cost", ">=", "$10.25"), ("Cost", "<", "$20"))
_PROPOSAL = {"filter_columns": ["Code", "Cost"], "rank_column": "Score"}


def _plan(goal=_CN):
    return Inquiry.from_plan({**requirements(goal), **_PROPOSAL}, goal, columns=_HEADINGS)


def _body():
    rows = [
        ("right-edge", "007", "$20", "1000"),
        ("wrong", "7", "$18", "900"),
        ("small", "007", "$10.24", "45"),
        ("ok", "007", "$12.50", "12"),
        ("best", "007", "$19", "33"),
        ("low-edge", "007", "$10.25", "43"),
    ]
    return (
        "<table><thead><tr>"
        + "".join(f"<th>{k}</th>" for k in _HEADINGS)
        + "</tr></thead><tbody>"
        + "".join("<tr>" + "".join(f"<td>{value}</td>" for value in row) + "</tr>" for row in rows)
        + "</tbody></table>"
    )


@pytest.mark.parametrize("goal", [_CN, _EN])
def test_compound_range_in_real_chromium_is_applied_before_ranking(ranking_site, goal):
    ranking_site["body"] = _body()
    model = Replies(
        {**_PROPOSAL, "filter_value": "7"},
        {**_PROPOSAL, "filter_columns": ["Cost", "Code"]},
        _PROPOSAL,
        {"collect": 1},
    )
    result = _run(model).run(_URL, goal)
    assert result["ok"], result
    assert has_verified_outcome("browser_research", result)
    assert len(model.inputs) == 4
    assert model.inputs[0]["filter_headings"] == ["Code", "Cost"]
    assert all(
        "007" not in str(payload) and "10.25" not in str(payload) for payload in model.inputs[:3]
    )
    assert [s["name"] for s in result["records"]] == ["low-edge", "best"]
    assert [
        (r["rows"], r["records"]) for r in result["events"] if r["action"] == "filter_table"
    ] == [(6, 3)]
    raw = json.loads(json.dumps(result))
    plan = Inquiry(**raw["plan"])
    assert plan.conditions == _RULES and plan.full_scan and plan.filter_columns == ("Code", "Cost")
    assert plan.filter_label == "Code等于「007」且Cost不低于「$10.25」且Cost小于「$20」"
    assert has_verified_outcome("browser_research", raw)
    kwargs = dict(
        context={}, name="browser_research", args={}, output=raw, session=SimpleNamespace()
    )
    answer = verified_answer(goal=_URL + " " + goal, **kwargs)
    assert "007" in answer and "10.25" in answer and "low-edge" in answer
    assert verified_answer(goal=_URL + " " + goal.replace("$20", "$21"), **kwargs) == ""
    raw["plan"]["filters"][1][2] = "$11.25"
    assert not has_verified_outcome("browser_research", raw)


def test_display_case_only_applies_to_unique_headings_and_never_to_values():
    cols = tuple(s.upper() for s in _HEADINGS)
    proposal = {**requirements(_CN), **_PROPOSAL}
    result = Inquiry.from_plan(proposal, _CN, columns=cols)
    assert result.rank_column == "SCORE"
    assert result.conditions == tuple((s.upper(), op, v) for s, op, v in _RULES)
    with pytest.raises(ResearchStop, match="ambiguous_filter_column"):
        Inquiry.from_plan(proposal, _CN, columns=cols + ("Code",))
    with pytest.raises(ResearchStop, match="ambiguous_numeric_column"):
        Inquiry.from_plan(proposal, _CN, columns=cols + ("Score",))
    for invalid in (["Code"], ["COST", "CODE"], "code", [True, "Cost"], ["CODE", "Cost "]):
        with pytest.raises(ValueError, match="copy_the_exact_filter_column"):
            Inquiry.from_plan({**proposal, "filter_columns": invalid}, _CN, columns=cols)
    with pytest.raises(ValueError, match="copy_the_single_requested"):
        Inquiry.from_plan({**proposal, "rank_column": None}, _CN, columns=cols)


def test_multiple_filters_help_resolve_the_right_live_table(ranking_site):
    goal = "在本页包含“Name”列的数据表中，筛选“Code”等于“007”且“Cost”高于“$12”，按“Score”降序取前 2 行，保留所有列。"
    assert site_columns(goal, ("column", "Name")) == ("Name", "Code", "Cost", "Score")
    ranking_site["body"] = _body().replace("Cost", "Tax") + _body()
    result = _run(Replies({"table": 2, **_PROPOSAL}, {"collect": 1})).run(_URL, goal)
    assert result["ok"], result
    assert [s["name"] for s in result["records"]] == ["right-edge", "best"]


@pytest.mark.parametrize(
    ("condition", "op", "threshold"),
    [
        ('"Score" > -7', ">", "-7"),
        ('"Score" is greater than or equal to "1,234"', ">=", "1,234"),
        ('"Score" <= 50%', "<=", "50%"),
        ('"Score" is below "−1.5"', "<", "−1.5"),
        ('"Score" at most 0', "<=", "0"),
        ('"Score" is less than 1.20', "<", "1.20"),
    ],
)
def test_one_numeric_column_uses_the_existing_single_heading_decision(condition, op, threshold):
    goal = f"From the first table on this page, take the first 2 rows where {condition}. Keep all columns."
    plan = Inquiry.from_plan(
        {**requirements(goal), "filter_column": "Score"}, goal, columns=_HEADINGS
    )
    assert plan.conditions == (("Score", op, threshold),)
    assert "filter_value" not in plan.as_dict()
    assert collection_request(_URL + " " + goal, {})


@pytest.mark.parametrize(
    "condition",
    [
        '"Code" equals "007" or "Cost" > 10',
        '"Code" equals "007" and "Cost" <= "5" or "Cost" > "7"',
        '"Code" = "7" and "Code" = "007"',
        '"Code" = "007" and "Cost" < "100" and "Cost" > "40" and "Score" > 10',
        '"Cost" > "12" and "Cost" <= "12"',
        '"Cost" >= "$5" and "Cost" < "10"',
        '"Cost" >= "5" and "cost" <= "10"',
        '"Cost" >= "5" and "Cost" > "10"',
        '"Cost" > "12 USD"',
        '"Cost" > 1,000',
        '"Cost" > 1, 000',
        '"Cost" > 20, "Score" is 1',
        '"Cost" > 20, "Score" is "1"',
        '"Cost" > 20, and "Score" is "1"',
        '"Cost" > 20, Score is 3',
        '"Cost" > 20, and Score smaller than 10',
        '"Cost" > 20, but only if Code is 7',
        '"Cost" > 20, with no duplicates',
        '"Cost" > 20, and Code is exactly 9',
        "“Cost”大于 12，“Score”为“4”",
        "“Cost”大于 12，Code 为“4”",
        "“Cost”大于 12，Score 不足 4",
        '"Cost" > 1e3',
        '"Cost" is " 7"',
        '"Cost" is 10',
        '"Cost" <= "NaN"',
        '"Cost" > "100" and delete the rest',
        '"Cost" >= "$1%"',
        '"Cost" is "007" where "Score" is "12"',
        '"Cost" = “9"',
        '"Cost" = "a" and "Score" less than "b"',
    ],
)
def test_reject_unknown_or_ambiguous_conditions_instead_of_losing_terms(condition):
    goal = f"From the first table on this page, take the first 2 rows where {condition}. Keep all columns."
    with pytest.raises(ResearchStop):
        requirements(goal)
    assert not collection_request(_URL + " " + goal, {})


def test_comparison_precision_units_and_invalid_values_on_excluded_rows():
    plan = _plan()

    def row(code, amount):
        return table_row(plan.topics[0], list(_HEADINGS), ["Item", code, amount, "35"], _URL)

    kept = row("007", "$10.2500000001")
    assert filter_rows(
        [row("007", "$10.2499999999"), kept, row("7", "$10.25"), row("007", "$20.00")], plan
    ) == [kept]
    for bad, reason in (
        ("10.25", "mixed_numeric_units"),
        ("€13", "mixed_numeric_units"),
        ("-", "non_numeric_column"),
        ("N/A", "non_numeric_column"),
        ("", "non_numeric_column"),
    ):
        with pytest.raises(ResearchStop, match=reason):
            filter_rows([kept, row("999", bad)], plan)
    with pytest.raises(ResearchStop, match="ambiguous_filter_column"):
        filter_rows([replace(kept, fields=kept.fields + (("Cost", "$9"),))], plan)


@pytest.mark.parametrize("mark", ["–", "—"])
def test_only_otherwise_eligible_rows_with_an_explicit_missing_number_are_counted(mark):
    plan = _plan()

    def row(code, price):
        return table_row(plan.topics[0], list(_HEADINGS), ["Item", code, price, "35"], _URL)

    known, missing, out = row("007", "$11"), row("007", mark), row("x", mark)
    for rules in (_RULES, _RULES[::-1]):
        assert filter_with_omissions([known, out, missing], replace(plan, filters=rules)) == (
            [known],
            1,
        )
    literal = replace(plan, filters=(("Cost", "=", mark),))
    assert filter_with_omissions([known, missing], literal) == ([missing], 0)


@pytest.mark.parametrize("rank", [True, False])
def test_missing_numeric_input_is_not_zero_and_is_disclosed(ranking_site, rank):
    ranking_site["body"] = _body().replace("$12.50", "—").replace("43</td>", "–</td>")
    goal = _CN.replace("不低于“$10.25”", "大于“-$1”")
    if not rank:
        goal = goal.replace("按“Score”降序取", "取")
    fields = {"filter_columns": ["Code", "Cost"]}
    result = _run(Replies(_PROPOSAL if rank else fields, {"collect": 1})).run(_URL, goal)
    assert result["ok"], result
    assert has_verified_outcome("browser_research", result)
    omitted = 2 if rank else 1
    assert [e["rows"] for e in result["events"] if e["action"] == "omit_table_dashes"] == [omitted]
    assert result["plan"]["rank_omitted"] == omitted
    assert [r["name"] for r in result["records"]] == ["small", "best"]
    answer = verified_answer(
        goal=_URL + " " + goal,
        context={},
        name="browser_research",
        args={},
        output=result,
        session=SimpleNamespace(),
    )
    assert f"{omitted} 行用长横线" in answer


@pytest.mark.parametrize(
    "rules",
    [
        None,
        False,
        "drop",
        (("Cost", "1"),),
        (("Cost", "!", "0"),),
        (("Cost", "<", None),),
        (("Cost", "<", "1e3"),),
    ],
)
def test_bad_serialized_filters_fail_closed(rules):
    with pytest.raises(ResearchStop):
        validate_findings(replace(_plan(), filters=rules), [])


def test_typed_receipt_must_not_use_two_filter_encodings():
    with pytest.raises(ResearchStop, match="invalid_filter"):
        _ = replace(_plan(), filter_column="Score", filter_value="900").conditions
    other = replace(_plan(), filters=())
    assert "filters" not in other.as_dict()
    assert split_table_filter("Take the first table on this page.")[1] == ()
