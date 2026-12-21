"""Exact user-provided cell predicates before selecting, ranking and delivering rows."""

from __future__ import annotations

from dataclasses import replace

import pytest

from runtime.execution.misc.computer_evidence import has_verified_outcome
from runtime.execution.suckers import browser_research as nav
from runtime.execution.suckers import research_skills
from runtime.execution.suckers.browser_research_model import ResearchPlanner
from runtime.execution.suckers.research_contract import (
    Inquiry,
    ResearchStop,
    RunLog,
    requirements,
    table_row,
    validate_findings,
)
from runtime.sensing.gateway._research_answer import _summary, collection_request
from tests import test_computer_ranking as demo
from tests.test_computer_ranking import _URL, Replies, _run

ranking_site = demo.ranking_site
_RANK = "在本页首张数据表中，仅保留“Area”等于“West”的行，再按“Cost”从大到小取前 2 行，保留所有列。"
_FIRST = 'From the first table on this page, take the first 2 rows where "Area" equals "West". Keep all columns.'
_NAMED_RANK = 'On this page locate the table with the "Code" column. Take the 2 rows with the highest "Cost" where "Area" is "West". Keep every column.'
_NAMED_FIRST = "在本页包含“Code”列的数据表中，筛选“Area”为“West”的行，取前 2 行，保留所有列。"
_CHOICE = {"filter_column": "Area", "rank_column": "Cost"}


def _body(*, items=12, header="Area"):
    rows = [(f"skip{i}", "East", "not a number", "010") for i in range(items)]
    rows += [
        ("case", "west", "9000", "001"),
        ("a", "West", "1", "1"),
        ("b", "West", "—", "001"),
        ("c", "West", "93", "001"),
        ("d", "West", "93", "002"),
        ("e", "West", "9", "003"),
    ]
    return (
        "<table><thead><tr><th>Name</th><th>"
        + header
        + "</th><th>Cost</th><th>Code</th></tr></thead><tbody>"
        + "".join("<tr>" + "".join(f"<td>{v}</td>" for v in row) + "</tr>" for row in rows)
        + "</tbody></table>"
    )


@pytest.mark.parametrize(
    "goal,choice,expected",
    [
        (_RANK, _CHOICE, ["c", "d"]),
        (_FIRST, {"filter_column": "Area"}, ["a", "b"]),
        (_NAMED_RANK, {"table": 2, **_CHOICE}, ["c", "d"]),
        (_NAMED_FIRST, {"table": 2, "filter_column": "Area"}, ["a", "b"]),
    ],
)
def test_filter_searches_past_first_ten_and_runs_before_ranking(
    ranking_site, goal, choice, expected
):
    other = demo._markup(["899", "833"]) if "table" in choice else ""
    ranking_site["body"] = other + _body()
    answers = Replies(choice, {"collect": 1})
    result = _run(answers).run(_URL, goal)
    assert result["ok"], result
    assert has_verified_outcome("browser_research", result)
    assert [r["name"] for r in result["records"]] == expected
    assert all(len(r["fields"]) == 4 for r in result["records"])
    assert "skip0" not in str(answers.inputs[0])
    plan = Inquiry(**result["plan"])
    assert (plan.filter_column, plan.filter_value) == ("Area", "West")
    assert plan.rank_omitted == int("rank_column" in choice)
    chosen = [v for v in result["events"] if v["action"] == "filter_table"]
    assert len(chosen) == 1 and (chosen[0]["rows"], chosen[0]["records"]) == (18, 5)
    result["plan"]["filter_value"] = "East"
    assert not has_verified_outcome("browser_research", result)


@pytest.mark.parametrize(
    ("raw", "expected", "unit"),
    [
        ("3.3 million", "3300000", ""),
        ("−2 thousand", "-2000", ""),
        ("1.04 亿", "104000000", ""),
        ("3,000万", "30000000", ""),
        ("1.25十亿", "1250000000", ""),
        ("$2.5 billion", "2500000000", "$"),
        ("1.002 trillion", "1002000000000", ""),
        ("-123456789012345678.0000000001 million", "-123456789012345678000000.0001", ""),
    ],
)
def test_explicit_scale_keeps_decimal_precision(raw, expected, unit):
    from decimal import Decimal, localcontext

    from runtime.execution.suckers.research_predicates import number

    with localcontext() as context:
        context.prec = 3
        assert number(raw) == (Decimal(expected), unit)


@pytest.mark.parametrize(
    "bad",
    [
        "1M",
        "3m",
        "1k",
        "4.2m tonnes",
        "3 million t",
        "1 mg",
        "4.3million",
        "0% million",
        "3.1%万",
        "3M million",
        "1,34 million",
        "$10%",
        "1.5亿余",
        "8.1e6",
        "7 million million",
        "1 000",
    ],
)
def test_inexact_or_ambiguous_suffixes_do_not_turn_into_numbers(bad):
    from runtime.execution.suckers.research_predicates import number

    with pytest.raises(ValueError, match="non_numeric_column"):
        number(bad)


@pytest.mark.parametrize("op", ["does not equal", "is not", "!=", "≠"])
def test_explicit_exclusion_is_literal_and_does_not_negate_office_permission(ranking_site, op):
    from runtime.execution.suckers.research_intent import requests_slides

    ranking_site["body"] = _body(items=0)
    query = _FIRST.replace("equals", op)
    out = _run(Replies({"filter_column": "Area"}, {"collect": 1})).run(_URL, query)
    assert not out["ok"] and out["reason"] == "insufficient_filtered_rows"
    # The sole lowercase match cannot fill two rows. Keep another non-match.
    ranking_site["body"] = _body(items=1)
    out = _run(Replies({"filter_column": "Area"}, {"collect": 1})).run(_URL, query)
    assert out["ok"] and [r["name"] for r in out["records"]] == ["skip0", "case"], out
    assert Inquiry(**out["plan"]).conditions == (("Area", "!=", "West"),)
    suffix = " Use WPS to create a workbook, a brief, PDF and PPTX."
    assert requests_slides(query + suffix)
    assert not requests_slides(query + " Do not add a presentation." + suffix)
    assert has_verified_outcome("browser_research", out)


def test_row_request_preserves_total_but_entity_request_cannot_treat_it_as_a_country(ranking_site):
    from runtime.execution.suckers.research_contract import Finding, check_entities
    from runtime.execution.suckers.review_checklist import checklist

    rows = [("A", "1.1 million"), ("B", "749,345"), ("C", "0.9 million"), ("World", "2.75 million")]
    ranking_site["body"] = (
        "<table><thead><tr><th>Country</th><th>2020</th></tr></thead><tbody>"
        + "".join(f"<tr><td>{k}</td><td>{v}</td></tr>" for k, v in rows)
        + "</tbody></table>"
    )
    task = "在本页含有“Country”列的数据表中按“2020”降序取前 3 行，保留全部列。"
    decision = {"table": 1, "rank_column": "2020"}
    answer = _run(Replies(decision, {"collect": 1})).run(_URL, task)
    assert answer["ok"], answer
    picked = [Finding(**entry) for entry in answer["records"]]
    assert [r.name for r in picked] == ["World", "A", "C"]
    plan = Inquiry(**answer["plan"])
    assert "汇总行" in _summary(picked, plan, True)
    assert "possible total" in _summary(picked, plan, False)
    assert "汇总行" in checklist(plan, picked, validate_findings(plan, picked)).text()
    with pytest.raises(ResearchStop, match="metric_summary_row"):
        check_entities(replace(plan, metric_goal="a" * 64), picked)
    excluded = task.replace("中按", "中，筛选“Country”不等于“World”的行，按")
    router = Replies(
        {**decision, "filter_column": "2020"},
        {**decision, "filter_column": "Country"},
        {"collect": 1},
    )
    out = _run(router).run(_URL, excluded)
    assert router.inputs[0]["user_fields"] == {"filter_column": "Country", "rank_column": "2020"}
    assert router.inputs[1]["validation_error"] == "copy_the_exact_filter_column"
    assert all("World" not in str(payload) for payload in router.inputs[:2])
    assert out["ok"], out
    assert [r["name"] for r in out["records"]] == ["A", "C", "B"]
    assert has_verified_outcome("browser_research", out)
    assert "不等于" in Inquiry(**out["plan"]).filter_label


def test_leading_zeroes_are_not_numbers_when_testing_equality(ranking_site):
    ranking_site["body"] = _body()
    request = _FIRST.replace("Area", "Code").replace("West", "001")
    response = _run(Replies({"filter_column": "Code"}, {"collect": 1})).run(_URL, request)
    assert response["ok"] and [r["name"] for r in response["records"]] == ["case", "b"]


def test_reject_proposed_rows_values_and_changed_axes(ranking_site):
    ranking_site["body"] = _body()
    router = Replies(
        dict(_CHOICE, filter_value="East"),
        dict(_CHOICE, filter_column="Code"),
        _CHOICE,
        {"collect": 1},
    )
    result = _run(router).run(_URL, _RANK)
    assert result["ok"] and result["model_calls"] == 4
    assert all(r["fields"][1] == ("Area", "West") for r in result["records"])
    assert all("validation_error" in msg for msg in router.inputs[1:3])


def test_replay_detects_even_a_change_to_an_excluded_cell(ranking_site):
    ranking_site["body"] = _body()
    state = nav.ResearchState()
    planner = ResearchPlanner(Replies(_CHOICE, {"collect": 1}), "test")
    runs = []

    def collect():
        log = RunLog(lambda: False)
        runs.append(log.events)
        with research_skills.public_page(_URL, log) as page:
            return nav.navigate(page, _URL, _RANK, planner, state, log)

    initial = collect()
    assert collect() == initial
    for events in runs:
        assert [
            (e["action"], e["rows"], e["records"])
            for e in events
            if e["action"] in {"filter_table", "rank_table"}
        ] == [("filter_table", 18, 5), ("rank_table", 4, 2)]
    # Even unchanged pages cannot rescue a swapped ranking in saved state.
    state.sections[0].reverse()
    with pytest.raises(ResearchStop, match="checkpoint_source_changed"):
        collect()
    state.sections[0].reverse()
    ranking_site["body"] = _body().replace("west", "West")
    with pytest.raises(ResearchStop, match="checkpoint_source_changed"):
        collect()


@pytest.mark.parametrize(
    "markup,goal,problem",
    [
        (_body(), _FIRST.replace("West", "WEST"), "insufficient_filtered_rows"),
        (_body(header="Region"), _FIRST, "ambiguous_filter_column"),
        (_body().replace("<th>Name", "<th>area"), _RANK, "ambiguous_filter_column"),
        (_body(items=295), _RANK, "table_scan_limit"),
    ],
)
def test_never_fill_missing_matches_from_another_value_or_another_table(
    ranking_site, markup, goal, problem
):
    ranking_site["body"] = markup + _body()
    choice = _CHOICE if goal == _RANK else {"filter_column": "Area"}
    out = _run(Replies(choice, {"collect": 1})).run(_URL, goal)
    assert not out["ok"] and out["reason"] == problem and "records" not in out, out


def test_tab_filtered_after_the_correct_panel_opens(ranking_site):
    from tests.test_computer_tabs import _PAGE, _ROWS

    ranking_site["body"] = _PAGE.replace(_ROWS, _body())
    goal = 'On this page open the "West" tab and take the first 2 rows of its data table where "Code" equals "001". Keep all columns.'
    router = Replies({"tab": 2}, {"filter_column": "Code"}, {"collect": 1})
    out = _run(router).run(_URL, goal)
    assert out["ok"] and [r["name"] for r in out["records"]] == ["case", "b"], out
    assert has_verified_outcome("browser_research", out)


@pytest.mark.parametrize(
    "request_text",
    [
        _FIRST.replace("equals", "does not contain"),
        _FIRST.replace("equals", "does not equal or resemble"),
        _FIRST.replace("equals", "contains"),
        _FIRST.replace("equals", ">"),
        _FIRST.replace('"West"', '"West" or "East"'),
        _FIRST.replace('"West"', '"West" where "Code" is "003"'),
        _FIRST.replace("first 2 rows", "first rows"),
        _FIRST.replace("all columns", "two columns"),
        _FIRST.replace("where", "not where"),
        _FIRST.replace('"West"', '"West "'),
        _RANK.replace("仅保留", "不要仅保留"),
        _RANK.replace("等于", "不包含"),
        _RANK.replace("等于", "不等于或近似"),
        _RANK.replace("仅保留", "先取前 3 行，仅保留"),
        _RANK.replace("保留所有列", "只保留一列"),
        _RANK.replace("“West”", "“West”或“East”"),
        "本页首张数据表中，筛选销售额大于500的前3行，保留所有列。",
    ],
)
def test_unsupported_conditions_cannot_silently_become_unfiltered(request_text):
    with pytest.raises(ResearchStop):
        requirements(request_text)


def test_literal_filter_fields_do_not_request_code_execution_or_ignore_an_extra_task():
    goal = _URL + " " + _FIRST.replace('"Area"', '"Code"').replace('"West"', '"EUR"')
    report = goal + " 用 WPS 生成表格、简报和 PDF，放进新建的 currency_group 文件夹。"
    assert collection_request(goal, {}) == ("browser_research", goal.split(" ", 1)[1])
    assert collection_request(report, {}) == ("browser_office_report", report.split(" ", 1)[1])
    for suffix in (" Write code.", " Also edit the script.", " Then draw a plot.", " 再写脚本。"):
        assert collection_request(report + suffix, {}) is None
    assert collection_request(goal.replace("equals", "contains"), {}) is None


@pytest.mark.parametrize(
    "path,allowed",
    [
        ("/rows", True),
        ("/other", False),
        ("/rows?set=2", False),
        ("/rows#alt", False),
        ("/rows//", False),
    ],
)
def test_history_normalization_requires_the_same_table_document(
    ranking_site, monkeypatch, path, allowed
):
    from types import SimpleNamespace

    monkeypatch.setattr(nav, "check_url", lambda url: SimpleNamespace(allow=True))
    ranking_site["body"] = f'<script>history.replaceState(null, "", "{path}")</script>' + _body()
    answer = _run(Replies(_CHOICE, {"collect": 1})).run(_URL, _RANK)
    assert bool(answer["ok"]) == allowed, answer
    if allowed:
        assert {r["source"] for r in answer["records"]} == {_URL.rstrip("/")}
    else:
        assert answer["reason"] == "unexpected_navigation"


def test_findings_and_answer_bind_both_column_and_literal():
    goal = _FIRST.replace("first 2 rows", "first 1 row")
    plan = Inquiry.from_plan(
        dict(requirements(goal), filter_column="Area"), goal, columns=("Name", "Area")
    )
    rows = [table_row("this page", ["Name", "Area"], ["test", "West"], _URL)]
    assert validate_findings(plan, rows)
    for lang in (True, False):
        assert all(part in _summary(rows, plan, lang) for part in ("Area", "West"))
    for changes in (
        {"filter_column": ""},
        {"filter_value": ""},
        {"filter_value": "west"},
        {"filter_value": None},
        {"filter_column": "Code"},
        {"filter_column": "area"},
        {"table_mode": "first"},
    ):
        with pytest.raises(ResearchStop):
            validate_findings(replace(plan, **changes), rows)
