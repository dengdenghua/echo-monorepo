"""Real Chromium, no external traffic. The rank plan sees labels only."""

from __future__ import annotations

import json

import pytest

from runtime.execution.misc.computer_evidence import has_verified_outcome
from runtime.execution.suckers.browser_research_model import ResearchPlanner
from runtime.execution.suckers.research_contract import (
    Inquiry,
    ResearchStop,
    table_row,
    validate_findings,
)
from runtime.execution.suckers.research_skills import ResearchService
from runtime.platform.models.llm import ModelResponse

_URL = "https://market.test/rows/"
_CN = "从本页第一个数据表按“Cost”列从高到低排列，取前 2 行，保留所有列。"
_EN = "From the first data table on this page take the 2 rows with the lowest Cost values. Keep all columns."


def ranked(goal=_CN):
    return dict(
        topics=["本页" if goal == _CN else "this page"],
        kind="number",
        order="highest" if goal == _CN else "lowest",
        rank_column="Cost",
        per_topic=2,
    )


class Replies:
    def __init__(self, *responses):
        self.responses = list(responses)
        self.inputs = []

    def call(self, request):
        self.inputs.append(json.loads(request.messages[-1].content))
        return ModelResponse(
            text=json.dumps(self.responses.pop(0)), input_tokens=1, output_tokens=1
        )


def _markup(amounts, head="Cost"):
    return (
        "<table><thead><tr><th>Item</th><th>"
        + head
        + "</th><th>Note</th></tr></thead><tbody>"
        + "".join(
            f"<tr><td>Item-{i}</td><td>{amt}</td><td></td></tr>" for i, amt in enumerate(amounts)
        )
        + "</tbody></table>"
    )


@pytest.fixture
def ranking_site(monkeypatch):
    from contextlib import contextmanager

    from playwright.sync_api import sync_playwright

    from runtime.execution.suckers import research_skills as service
    from runtime.execution.suckers.browser_verified_task import _launch
    from tests.conftest import requires_chromium

    requires_chromium()
    state = {"body": ""}
    with sync_playwright() as pw, _launch(pw.chromium) as browser:

        @contextmanager
        def public_page(url, log):
            with browser.new_context(offline=True, service_workers="block") as ctx:

                def serve(route):
                    assert route.request.url == _URL
                    route.fulfill(content_type="text/html; charset=utf-8", body=state["body"])

                ctx.route("**/*", serve)
                yield ctx.new_page()

        monkeypatch.setattr(service, "public_page", public_page)
        monkeypatch.setattr(
            service, "start_url", lambda v: _URL if v == _URL else pytest.fail("entry")
        )
        yield state


def _run(router):
    return ResearchService(ResearchPlanner(router, "test"), lambda: lambda: False)


@pytest.mark.parametrize(
    "goal,order", [(_CN, ["Item-15", "Item-16"]), (_EN, ["Item-11", "Item-12"])]
)
def test_numeric_request_ranks_the_whole_visible_table_and_preserves_ties(
    ranking_site, goal, order
):
    amounts = ["$100.00"] * 11 + ["$0.09", "$1.20", "$10.50", "$400.01", "$1,234.50", "$1,234.50"]
    ranking_site["body"] = _markup(amounts)
    proposal = ranked(goal)
    router = Replies(dict(proposal, rank_column="Item"), proposal, {"collect": 1})
    response = _run(router).run(_URL, goal)
    assert response["ok"], response
    assert router.inputs[0]["visible_columns"] == ["Item", "Cost", "Note"]
    assert "$" not in json.dumps(router.inputs[0]) and "Item-" not in json.dumps(router.inputs[0])
    assert "validation_error" in router.inputs[1]
    assert [r["name"] for r in response["records"]] == order
    assert all(r["fields"][2] == ("Note", "") for r in response["records"])
    assert any(
        evt["action"] == "rank_table" and evt["rows"] == len(amounts) for evt in response["events"]
    )
    assert has_verified_outcome("browser_research", response)
    assert response["plan"]["rank_column"] == "Cost"


@pytest.mark.parametrize(
    "bad,reason",
    [
        (["2", "1", "€300"], "mixed_numeric_units"),
        (["2", "1", ""], "non_numeric_column"),
        (["2", "1", "9-12"], "non_numeric_column"),
        (["2", "1", "9,81"], "non_numeric_column"),
        (["2", "1", "=3+5"], "non_numeric_column"),
        (["2", "1", "NaN"], "non_numeric_column"),
        (["2", "1", "$10%"], "non_numeric_column"),
        (["2", "1"] + ["8"] * 299, "table_scan_limit"),
    ],
)
def test_no_partial_ranking_on_unknown_or_over_limit_values(ranking_site, bad, reason):
    ranking_site["body"] = _markup(bad) + _markup(["30", "40"])
    result = _run(Replies(ranked(), {"collect": 1})).run(_URL, _CN)
    assert result["reason"] == reason and not result["ok"], result


@pytest.mark.parametrize("heading", ["Item", "Cost</th><th>Cost", "COST</th><th>Cost", ""])
def test_missing_or_duplicate_headers_cannot_select_another_table(ranking_site, heading):
    ranking_site["body"] = _markup(["1", "2", "3"], heading) + _markup(["30", "40"])
    result = _run(Replies(ranked(), {"collect": 1})).run(_URL, _CN)
    assert not result["ok"] and "records" not in result


def test_ranked_receipt_rechecks_units_and_sort_order():
    plan = Inquiry.from_plan(ranked(), _CN, columns=("Item", "Cost"))

    def at(name, value):
        return table_row("本页", ["Item", "Cost"], [name, value], _URL)

    rows = [at("X", "+10.50%"), at("B", "−8.75%")]
    assert validate_findings(plan, rows)
    with pytest.raises(ResearchStop, match="incorrect_numeric_order"):
        validate_findings(plan, list(reversed(rows)))
    with pytest.raises(ResearchStop, match="mixed_numeric_units"):
        validate_findings(plan, [rows[0], at("Y", "5")])
    with pytest.raises(ResearchStop):
        validate_findings(plan, [rows[0], table_row("本页", ["Cost", "Item"], ["3%", "Y"], _URL)])


@pytest.mark.parametrize("changed", [True, False])
def test_resume_checks_even_an_unselected_numeric_value(ranking_site, changed):
    from runtime.execution.suckers.research_progress import research_progress_scope
    from runtime.platform.process.session import Session, session_scope
    from runtime.safety.approval.cancellation import CancellationSource, scoped_cancellation

    owner = Session(actor="test", thread_id="comparison")
    ranking_site["body"] = _markup(["09", "10", "01"])
    service = _run(Replies(ranked(), {"collect": 1}))
    token = CancellationSource()

    def on_progress(stage, when, counters):
        if stage == "collect":
            token.cancel(reason="test")

    with (
        session_scope(owner),
        scoped_cancellation(token.token),
        research_progress_scope(on_progress),
    ):
        paused = service.run(_URL, _CN)
    assert paused["verified_sections"] == 1 and paused["status"] == "cancelled"
    if changed:
        ranking_site["body"] = _markup(["09", "10", "02"])
    with session_scope(owner):
        resumed = service.run(_URL, _CN, resume="last")
    if changed:
        assert resumed["reason"] == "checkpoint_source_changed"
        assert "resume" not in resumed
    else:
        assert resumed["revalidated_pages"] == 1 and resumed["ok"]
        assert resumed["records"][0]["fields"][1][1] == "10"
        assert resumed["records"][1]["fields"][1][1] == "09"


def test_ranked_report_independently_names_the_column_direction_and_keeps_cells():
    from runtime.execution.suckers.windows_report_check import _expected_paragraphs, matrix

    plan = Inquiry.from_plan(ranked(), _CN, columns=("Item", "Cost"))
    rows = [
        table_row("本页", ["Item", "Cost"], [k, v], _URL) for k, v in (("X", "004"), ("Y", "002"))
    ]
    proof = validate_findings(plan, rows)
    lines = _expected_paragraphs(rows, proof, plan)
    assert "按 Cost 从大到小" in lines[2] and "价格" not in lines[2]
    assert "004" in lines and "002" in lines
    assert matrix(rows)[1][2] == "004"


def test_ranking_cannot_be_verified_after_tampering_with_the_requested_column(ranking_site):
    ranking_site["body"] = _markup(["09", "10", "01"])
    result = _run(Replies(ranked(), {"collect": 1})).run(_URL, _CN)
    assert has_verified_outcome("browser_research", result)
    result["plan"]["rank_column"] = "Item"
    assert not has_verified_outcome("browser_research", result)
    result["plan"]["rank_column"] = "Cost"
    result["plan"]["order"] = "lowest"
    assert not has_verified_outcome("browser_research", result)


def test_all_numeric_tasks_have_literal_boundaries_and_separate_answer_keys():
    from runtime.evals._research_grade import ALL_CASES, FIELD_CASES, RANKED_TABLES
    from runtime.execution.misc.desktop_intent import research_tool_for_goal
    from runtime.execution.suckers.research_contract import requirements

    assert not set(RANKED_TABLES).intersection(ALL_CASES + FIELD_CASES)
    for case in RANKED_TABLES:
        assert research_tool_for_goal(case.start + " " + case.goal) == "browser_research"
        required = requirements(case.goal)
        proposal = {**required, "rank_column": case.rank_column}
        plan = Inquiry.from_plan(
            proposal, case.goal, columns=("Heading", case.rank_column, "Notes")
        )
        assert plan.topics == (case.pages[0][0],)
        assert plan.order == case.order and plan.per_topic == case.limit
        assert plan.rank_column == case.rank_column and plan.table_mode == "entry"


@pytest.mark.parametrize(
    "goal",
    [
        _CN.replace("取前", "排除空值再取前"),
        _CN.replace("从高到低", "从低到高并从高到低"),
        _CN.replace("2 行", "12 行"),
        _CN.replace("，保留所有列", ""),
        _EN.replace("2 rows", "rows"),
        _EN.replace("2 rows", "2 rows where Total is above 100"),
    ],
)
def test_does_not_guess_extent_or_ignore_filters(goal):
    from runtime.execution.suckers.research_contract import requirements

    with pytest.raises(ResearchStop):
        requirements(goal)


def test_old_layout_tables_and_explicit_bold_columns(ranking_site):
    wrapper = '<table><tr><td><h1>Page</h1><table><tr><td><p><img src="data:image/gif;base64,R0lGODlhAQABAIAAAAUEBA=="></p></td><td><p>This paragraph introduces the financial sample below.</p></td></tr></table></td></tr></table>'
    table = "<table><tr><td><p><b>Product</b></p></td><td><p><strong>Cost</strong></p></td></tr>"
    table += "".join(
        f"<tr><td>{k}</td><td>{v}</td></tr>" for k, v in zip("ABC", ["9", "10", "7"], strict=True)
    )
    ranking_site["body"] = wrapper + table + "</table>"
    result = _run(Replies({"rank_column": "Cost"}, {"collect": 1})).run(_URL, _EN)
    assert result["ok"], result
    assert [r["name"] for r in result["records"]] == ["C", "A"]
    assert [k for k, _ in result["records"][0]["fields"]] == ["Product", "Cost"]


@pytest.mark.parametrize(
    "first",
    [
        "<table><tr><td><table><tr><td>actual field</td></tr></table></td></tr></table>",
        "<table><tr><td><p></p></td><td><p>One record with a description containing many words.</p></td></tr></table>",
        "<table><tr><td>Name</td><td>Cost</td></tr><tr><td>X</td><td>100</td></tr></table>",
        "<table><tr><td><b>Name</b></td><td><b>Cost</b></td></tr><tr><td><b>Y</b></td><td><b>10</b></td></tr></table>",
        '<table aria-rowcount="12"><thead><tr><th>Item</th><th>Cost</th></tr></thead><tbody><tr><td>A</td><td>4</td></tr><tr><td>B</td><td>8</td></tr></tbody></table>',
    ],
)
def test_ambiguous_markup_and_virtual_rows_do_not_allow_fallback_to_another_table(
    ranking_site, first
):
    ranking_site["body"] = first + _markup(["50", "100"])
    result = _run(Replies({"rank_column": "Cost"}, {"collect": 1})).run(_URL, _EN)
    assert not result["ok"] and "records" not in result


def test_model_supplied_rows_and_overrides_are_rejected_before_ranking(ranking_site):
    ranking_site["body"] = _markup(["2", "15", "97"])
    replies = Replies(
        {"rank_column": "Cost", "data": [{"Cost": "-500"}]},
        {**ranked(), "order": "lowest"},
        {"rank_column": "Cost"},
        {"collect": 1},
    )
    result = _run(replies).run(_URL, _CN)
    assert result["ok"] and result["model_calls"] == 4
    assert [r["name"] for r in result["records"]] == ["Item-2", "Item-1"]


def test_typographic_no_value_marks_do_not_outrank_real_numbers(ranking_site):
    ranking_site["body"] = _markup(["—", "–", "−90", "-8", "−120", "+200"])
    for request, expected in ((_EN, ["Item-4", "Item-2"]), (_CN, ["Item-5", "Item-3"])):
        result = _run(Replies({"rank_column": "Cost"}, {"collect": 1})).run(_URL, request)
        assert result["ok"] and result["plan"]["rank_omitted"] == 2
        assert [r["name"] for r in result["records"]] == expected
        assert has_verified_outcome("browser_research", result)
        assert [
            (x["action"], x["rows"])
            for x in result["events"]
            if "rows" in x and x["action"] in {"omit_table_dashes", "rank_table"}
        ] == [("omit_table_dashes", 2), ("rank_table", 4)]
        result["plan"]["rank_omitted"] = True
        assert not has_verified_outcome("browser_research", result)


def test_insufficient_rankable_rows_is_not_a_success(ranking_site):
    ranking_site["body"] = _markup(["—", "–", "3"])
    result = _run(Replies({"rank_column": "Cost"}, {"collect": 1})).run(_URL, _CN)
    assert result["reason"] == "insufficient_numeric_rows"
    assert not result["ok"] and "records" not in result


def test_missing_column_cannot_be_specified_using_a_placeholder(ranking_site):
    ranking_site["body"] = _markup(["42", "10", "55"], head="")
    result = _run(Replies({"rank_column": "Column 2"}, {"collect": 1})).run(
        _URL, _EN.replace("Cost", '"Column 2"')
    )
    assert not result["ok"] and "records" not in result


@pytest.mark.parametrize(
    "change", ["仅比较前2行，", "先取前2行再排序，", "前2行中，", "空白视为0，", "筛选成本>5，"]
)
def test_restricting_the_rank_pool_requires_an_explicit_supported_rule(change):
    from runtime.execution.suckers.research_contract import requirements

    with pytest.raises(ResearchStop, match="unsupported_table_request"):
        requirements(change + _CN)


@pytest.mark.parametrize(
    "change", ["within the first 2 rows", "where values > 5", "when missing use 0"]
)
def test_restricted_english_ranking_cannot_be_treated_as_full_table(change):
    from runtime.execution.suckers.research_contract import requirements

    with pytest.raises(ResearchStop, match="unsupported_table_request"):
        requirements(_EN + " " + change)
