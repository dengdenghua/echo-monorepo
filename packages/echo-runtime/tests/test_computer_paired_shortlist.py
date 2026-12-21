"""Two independent field choices and a separately verified name comparison."""

from __future__ import annotations

import json
from copy import deepcopy
from dataclasses import replace
from types import SimpleNamespace

import pytest

from runtime.execution.misc.computer_evidence import has_verified_outcome, model_receipt
from runtime.execution.misc.paired_shortlist import paired_preference
from runtime.execution.suckers.research_comparison import RankedPage, compare, matches_call
from runtime.execution.suckers.research_contract import (
    Finding,
    Inquiry,
    ResearchStop,
    RunLog,
    record_index,
    table_row,
    validate_findings,
)
from runtime.execution.suckers.research_draft import BriefError, compile_draft, prepare
from runtime.execution.suckers.research_intent import bind_research_schema, comparison_entries
from runtime.execution.suckers.shortlist_evidence import annotate
from runtime.sensing.gateway._research_answer import collection_request, verified_answer
from tests.test_computer_comparison import (
    _A,
    _B,
    _C,
    _OFFICE,
    _TOOL,
    _args,
    _prompt,
)
from tests.test_computer_comparison import pair as pair
from tests.test_computer_metrics import _ACTION, _TABLE, _TERMS
from tests.test_computer_research import Answers, service

CN = "分别在两个页面，我想让宣传覆盖更多居民，帮我选 2 个城市，指标你来定。按名称对照排名，保留原值和来源。"
EN = "On each page, I want to reach more residents. Shortlist 2 cities. You choose the metric. Compare ranks by name. Keep original values and sources."
SCOPED = (
    CN.replace("我想", "第一站只看“资料甲”，第二站只看“资料乙”，我想")
    + "找出名次差最大的同名项，保留所有并列项。"
)
PROPOSAL = {"measure": "Population", "order": "highest"}


def planner():
    return Answers(*([PROPOSAL, _TERMS, {"column": "Population", "sort": "max"}, _ACTION] * 2))


@pytest.mark.parametrize("goal", [CN, EN, SCOPED])
@pytest.mark.parametrize("office", [False, True])
def test_two_deliverables_preserve_the_users_single_objective_and_scope(goal, office):
    task = _prompt(goal) + (_OFFICE if office else "")
    name = "browser_office_report" if office else _TOOL
    pair_goal = paired_preference(goal)
    assert pair_goal
    assert pair_goal.rank_gap == (goal == SCOPED)
    assert pair_goal.sections == (("资料甲", "资料乙") if goal == SCOPED else ("", ""))
    assert comparison_entries(task) == (_A, _B)
    assert collection_request(task, {})[0] == name
    schema = service(Answers(), office=office).skill().input_schema
    bind_research_schema(schema, name, task, {})
    for key, value in _args(goal).items():
        assert key in schema["required"] and schema["properties"][key]["enum"] == [value]
    draft = prepare(_prompt(goal))
    preview = compile_draft(draft, PROPOSAL)
    assert preview["scope"] == "shortlist" and preview["area"] == "pair" and preview["count"] == 2
    assert preview["rank_gap"] is pair_goal.rank_gap
    assert tuple(preview["sections"]) == pair_goal.sections
    assert preview["objective"] == pair_goal.preference.purpose
    assert comparison_entries(preview["task"]) == (_A, _B)
    assert preview["task"].endswith(goal)
    with pytest.raises(ValueError):
        compile_draft(draft, {**PROPOSAL, "url": _C})


@pytest.mark.parametrize(
    "task",
    [
        _prompt(CN).replace(_A, _B),
        _prompt(CN) + " " + _C,
        _prompt(CN).replace("分别在两个页面，", ""),
        _prompt(CN).replace("按名称对照排名", "登录后按名称对照排名"),
        _prompt(CN).replace("我想", "在站内，我想"),
        _prompt(CN).replace("我想", "只考虑 Lifts 不高于 9，我想"),
        _prompt(SCOPED).replace("第二站只看“资料乙”，", ""),
        _prompt(CN) + "用第一站的资料页核对全名。",
        _prompt(CN) + "再上传。",
        _A + " " + CN,
        _prompt(EN) + " And save to a file.",
    ],
)
def test_a_delegated_measure_does_not_authorize_other_sites_actions_or_scopes(task):
    assert not collection_request(task, {})
    with pytest.raises((BriefError, ValueError)):
        compile_draft(prepare(task), PROPOSAL)


@pytest.mark.parametrize("goal", [CN, EN, SCOPED])
def test_real_browser_two_isolated_decisions_and_no_transferred_page_data(pair, goal):
    html, visits = pair
    if goal == SCOPED:
        for address, title in ((_A, "资料甲"), (_B, "资料乙")):
            html[address] = f"<h2>{title}</h2>" + html[address]
    model = planner()
    out = service(model).research(**_args(goal))
    assert out["ok"], out
    assert visits == [_A, _B] and len(model.messages) == 8
    assert all(
        "1,203" not in msg and "Area" not in msg and _A not in msg for msg in model.messages[4:]
    )
    assert has_verified_outcome(_TOOL, out)
    rows = [Finding(**item) for item in out["records"]]
    assert [r.name for r in rows] == ["Elm", "Rose", "Rosewood", "Elm"]
    assert [r.fields[4][1] for r in rows] == ["2", "未入选另一榜", "未入选另一榜", "1"]
    assert all((len(r.fields) == 8) == (goal == SCOPED) for r in rows)
    plan = Inquiry(**out["plan"])
    assert [p["shortlist_basis"][0] for p in plan.comparison_basis] == [3, 3]
    assert validate_findings(plan, rows) == out["verification"]["details"]["sha256"]
    compact = model_receipt(out)
    compact.pop("records", None)
    compact["record_index"] = record_index(rows)
    compact = json.loads(json.dumps(compact))
    assert has_verified_outcome(_TOOL, compact)
    args = _args(goal)
    assert matches_call(args, compact)
    kw = dict(
        goal=_prompt(goal),
        context={},
        name=_TOOL,
        args=args,
        output=compact,
        session=SimpleNamespace(),
    )
    answer = verified_answer(**kw)
    assert "Population" in answer and "Rosewood" in answer and _A in answer and _B in answer, answer
    assert paired_preference(goal).preference.purpose in answer
    from runtime.sensing.gateway._research_answer import _listing

    for zh in (True, False):
        preview = _listing(rows, plan, zh, review=True)
        for text in (answer, preview):
            intro, grid = text.split("\n\n|", 1)
            left = "**A** [citation:catalog.test](" + _A + ") · Population"
            right = "**B** [citation:second.test](" + _B + ") · Population"
            assert intro.index(left) < intro.index(right)
            assert (
                grid.count("[citation:1](" + _A + ")") == 2
                and grid.count("[citation:2](" + _B + ")") == 2
            )
            assert paired_preference(goal).preference.purpose in intro
        assert validate_findings(plan, rows) == out["verification"]["details"]["sha256"]
    with pytest.raises(ResearchStop, match="evidence_mismatch"):
        _listing([rows[2], *rows[1:]], plan, True, review=True)
    assert not matches_call({**args, "url": _B, "compare_url": _A}, compact)
    assert not matches_call(
        _args(goal.replace("宣传", "通知").replace("reach", "contact")), compact
    )
    for key, value in (
        ("rank_column", "Area"),
        ("order", "lowest"),
        ("shortlist", []),
        ("comparison_basis", [{}]),
        ("shortlist_basis", [7]),
        ("metric_section", "extra"),
    ):
        bad = deepcopy(compact)
        bad["plan"]["comparison_basis"][1][key] = value
        assert not matches_call(args, bad)
        with pytest.raises(ResearchStop):
            validate_findings(Inquiry(**bad["plan"]), rows)
        assert not verified_answer(**{**kw, "output": bad})
    assert not matches_call(args, {**compact, "plan": replace(plan, comparison_basis=()).as_dict()})
    if goal == SCOPED:
        assert not matches_call(_args(goal.replace("资料甲", "资料乙")), compact)


@pytest.mark.parametrize("changed", [True, False])
def test_resume_rechecks_unchosen_rows_and_keeps_fresh_evidence_separate(
    pair, monkeypatch, changed
):
    html, visits = pair
    first = service(planner())
    stopped = []
    first.begin = lambda: lambda: bool(stopped)
    original = RunLog.add

    def pause(self, action, **facts):
        original(self, action, **facts)
        if action == "collect":
            stopped.append(True)

    monkeypatch.setattr(RunLog, "add", pause)
    state = first.run(**_args(CN))
    assert state["status"] == "cancelled" and visits == [_A] and state["verified_sections"] == 1, (
        state
    )
    first.begin = lambda: lambda: False
    args = {**_args(CN), "resume": state["resume"]}
    assert not first.run(**{**args, "compare_url": _C})["ok"]
    assert visits == [_A]
    if changed:
        html[_A] = _TABLE.replace("893", "894")
    result = first.run(**args)
    if changed:
        assert not result["ok"] and result["reason"] == "checkpoint_source_changed", result
        assert visits == [_A, _A]
    else:
        assert result["ok"] and visits == [_A, _A, _B], result


def side(ask, home, heading, proposal="Area", order="highest"):
    metric = ask.propose({"measure": proposal, "order": order})
    key = "Park"
    plan = Inquiry(
        (key,),
        ask.count,
        "number",
        order,
        table_only=True,
        table_mode="column",
        rank_column=heading,
        metric_goal=metric.token,
        metric_section=ask.section,
        shortlist=ask.seal(metric, key, heading),
    )
    pool = [
        table_row(key, [key, heading], [k, v], home)
        for k, v in (("A", "32"), ("B", "21"), ("C", "18"))
    ]
    return RankedPage(annotate(plan, pool, ""), pool[: ask.count])


def test_incompatible_denominators_and_different_scopes_are_not_silently_combined():
    from runtime.execution.misc.shortlist_intent import Shortlist
    from runtime.execution.suckers.comparison_evidence import require_clear_ownership

    ask = Shortlist("I want more land to explore", "parks", 2)
    joined, rows = compare(side(ask, _A, "Area (km²)"), side(ask, _B, "Area (mi²)"))
    assert validate_findings(joined, rows)
    for left, right in (
        ("Gross park acres", "Total Acres"),
        ("Area", "Land area"),
        ("Area (kg)", "Area (km)"),
    ):
        with pytest.raises(ResearchStop):
            compare(side(ask, _A, left), side(ask, _B, right))
    with pytest.raises(ResearchStop):
        compare(side(ask, _A, "Area"), side(ask, _B, "Area", "Acreage"))
    with pytest.raises(ResearchStop):
        compare(side(ask, _A, "Area"), side(ask, _B, "Area", order="lowest"))
    with pytest.raises(ResearchStop, match="comparison_subject_unclear"):
        require_clear_ownership(
            replace(joined, rank_column="Population"), ("State", "Capital", "Population")
        )


def test_two_step_trial_never_leaks_choices_or_removes_a_constraint():
    from runtime.evals._computer_host import unscoped_pair_goal
    from runtime.evals._research_grade import PAIRED_PREFERENCES

    scoped = [c for c in PAIRED_PREFERENCES if all(c.pair_sections)]
    assert scoped
    for case in scoped:
        plain = unscoped_pair_goal(case.goal, case.pair_sections)
        for section in case.pair_sections:
            assert section not in plain
        assert case.shortlist_purpose in plain
        pair = paired_preference(case.goal)
        assert pair and paired_preference(plain) == replace(pair, sections=("", ""))
        for invalid in (
            ("", ""),
            (case.pair_sections[1], case.pair_sections[0]),
            (case.pair_sections[0], "wrong"),
        ):
            with pytest.raises(ValueError):
                unscoped_pair_goal(case.goal, invalid)
        with pytest.raises(ValueError):
            unscoped_pair_goal(plain, case.pair_sections)


def test_independent_reference_checks_both_decisions_before_awarding_matching_rows():
    from runtime.evals._research_grade import PAIRED_PREFERENCES, matching_purpose

    for case in PAIRED_PREFERENCES:
        pair = paired_preference(case.goal)
        assert pair and pair.rank_gap is case.preference_gap
        assert pair.sections == case.pair_sections
        assert pair.preference.purpose == case.shortlist_purpose
        basis = []
        for i, heading in enumerate((case.rank_column, case.second_measure)):
            task = pair.on(i)
            metric = task.propose({"measure": "Measure", "order": case.order})
            k = case.pages[i][0]
            basis.append(
                Inquiry(
                    (k,),
                    case.limit,
                    "number",
                    case.order,
                    table_only=True,
                    table_mode="column",
                    rank_column=heading,
                    metric_section=task.section,
                    metric_goal=metric.token,
                    shortlist=task.seal(metric, k, heading),
                ).as_dict()
            )
        assert matching_purpose(case, (), basis)
        assert not matching_purpose(case, (), basis[:1])
        assert not matching_purpose(case, basis[0]["shortlist"], basis)
        for idx in (0, 1):
            for key, value in (
                ("metric_section", "other"),
                ("per_topic", 99),
                ("rank_column", "other"),
                ("shortlist", ()),
                ("topics", ["other"]),
                ("comparison_basis", basis),
            ):
                other = list(basis)
                other[idx] = {**other[idx], key: value}
                assert not matching_purpose(case, (), other)


@pytest.mark.parametrize("with_gap", [False, True])
def test_five_file_report_binds_each_criterion_section_and_source(tmp_path, with_gap):
    from string import ascii_uppercase
    from xml.etree.ElementTree import Element, SubElement, tostring
    from zipfile import ZipFile

    from runtime.execution.misc.shortlist_intent import Shortlist
    from runtime.execution.suckers.research_delivery import WRITER_FIRST, Delivery
    from runtime.execution.suckers.review_checklist import checklist
    from runtime.execution.suckers.windows_presentation_layout import HEIGHT, WIDTH, layout
    from runtime.execution.suckers.windows_report_check import (
        _X,
        _expected_paragraphs,
        check_sheet,
        gap_cells,
        matrix,
    )

    want = "I want more land to explore"
    a = side(Shortlist(want, "parks", 2, section="Survey A"), _A, "Area (km²)")
    b = side(Shortlist(want, "parks", 2, section="Survey B"), _B, "Area (mi²)")
    plan, rows = compare(a, b, rank_gap=with_gap)
    digest = validate_findings(plan, rows)
    paragraphs = " ".join(_expected_paragraphs(rows, digest, plan))
    review = checklist(plan, rows, digest)
    for text in (want, "Survey A", "Survey B", "Area (km²)", "Area (mi²)"):
        assert text in paragraphs and text in review.summary
    assert _A in paragraphs and _B in paragraphs
    slides = layout(
        plan, rows, digest, Delivery(WRITER_FIRST, "gap" if with_gap else "overlap", review=True)
    )
    labels = " ".join(box.text for box in slides[0] if box.text)
    for text in (want, "Area (km²)", "Area (mi²)"):
        assert text in labels
    for page in slides:
        for box in page:
            assert 0 <= box.x < box.x + box.w <= WIDTH and 0 <= box.y < box.y + box.h <= HEIGHT
    cells = {
        f"{col}{i}": v
        for i, row in enumerate(matrix(rows), 1)
        for col, v in zip(ascii_uppercase, row, strict=False)
    }
    detail = "本表从 3 条可比较记录中选出 2 条"
    cells.update(
        C6="条目合计",
        D6=("COUNTA(A2:A5)", 4),
        A7="用途  /  " + want,
        A8="榜单 A  /  Area (km²)  ·  Survey A",
        A9=detail,
        A10="榜单 B  /  Area (mi²)  ·  Survey B",
        A11=detail,
    )
    if with_gap:
        cells.update(H6="最大名次差", **gap_cells(rows))
    path = tmp_path / "data.xlsx"

    def write(**edits):
        sheet = Element(_X + "worksheet")
        data = SubElement(sheet, _X + "sheetData")
        for ref, v in {**cells, **edits}.items():
            cell = SubElement(data, _X + "c", r=ref)
            if isinstance(v, tuple):
                formula, v = v
                SubElement(cell, _X + "f").text = formula
            if isinstance(v, str):
                cell.set("t", "inlineStr")
                SubElement(SubElement(cell, _X + "is"), _X + "t").text = v
            else:
                SubElement(cell, _X + "v").text = str(v)
        with ZipFile(path, "w") as out:
            out.writestr(
                "xl/workbook.xml",
                f'<workbook xmlns="{_X[1:-1]}"><sheets><sheet name="Research"/></sheets></workbook>',
            )
            out.writestr("xl/worksheets/sheet1.xml", tostring(sheet))

    write()
    check_sheet(path, rows, rank_gap=with_gap, recommendation=plan)
    for name, value in (
        ("A7", "a different purpose"),
        ("A8", cells["A10"]),
        ("A10", cells["A8"]),
        ("A11", detail.replace("3", "7")),
    ):
        write(**{name: value})
        with pytest.raises(ResearchStop, match="spreadsheet_criterion_mismatch"):
            check_sheet(path, rows, rank_gap=with_gap, recommendation=plan)
