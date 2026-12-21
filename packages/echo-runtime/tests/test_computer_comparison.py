"""Both top lists have separate provenance. Every cross-reference is reproducible."""

from __future__ import annotations

import copy
import json
from contextlib import contextmanager
from types import SimpleNamespace

import pytest

from runtime.execution.host_boundary import create_host_execution_boundary
from runtime.execution.misc.computer_evidence import has_verified_outcome, model_receipt
from runtime.execution.misc.metric_intent import rank_comparison
from runtime.execution.request import execution_request_scope
from runtime.execution.suckers import research_skills as entry
from runtime.execution.suckers.browser_launch import launch_chromium
from runtime.execution.suckers.research_contract import (
    Finding,
    Inquiry,
    ResearchStop,
    fingerprint,
    index_digest,
    indexed_table,
    record_index,
    table_row,
    validate_findings,
)
from runtime.execution.suckers.research_intent import bind_research_schema, comparison_entries
from runtime.execution.tool_engine.tool_protocol import normalize_tool_result
from runtime.sensing.gateway._research_answer import collection_request, verified_answer
from runtime.sensing.model_router.models import ToolCall
from tests.conftest import requires_chromium
from tests.test_computer_metrics import _ACTION, _CHOICE, _TABLE, _TERMS
from tests.test_computer_research import Answers, service

_A = "https://catalog.test/shop/"
_B = "https://second.test/statistics/"
_C = "https://third.test/other/"
_CN = "分别在两个页面找出人口最多的两个城市，按名称对照排名，保留原值和来源。"
_EN = "On each page, find the 2 cities with the highest population. Compare ranks by name. Keep original values and sources."
_TOOL = "browser_research"
_SECOND = """<table><thead><tr><th>Population</th><th>City</th></tr></thead>
<tbody><tr><td>99</td><td>Olive</td></tr><tr><td>400</td><td>Elm</td></tr>
<tr><td>800</td><td>Rosewood</td></tr></tbody></table>"""
_OFFICE = " 用 WPS 生成表格、简报、PDF 和 PPTX 演示文稿，放进新建的 report 文件夹。生成 Markdown 核对清单，并用 VS Code 预览核对。"


def _args(goal=_CN):
    return {"url": _A, "compare_url": _B, "goal": goal}


def _prompt(goal=_CN):
    return f"{_A}\n{_B}\n{goal}"


@pytest.fixture
def pair(monkeypatch):
    requires_chromium()
    from playwright.sync_api import sync_playwright

    html = {_A: _TABLE, _B: _SECOND}
    visits = []
    with sync_playwright() as pw, launch_chromium(pw.chromium) as browser:

        @contextmanager
        def page(url, log):
            assert not browser.contexts, "the other page must already be closed"
            with browser.new_context(offline=True, service_workers="block") as context:

                def load(route):
                    target = route.request.url
                    assert target in html and target.startswith(url)
                    visits.append(target)
                    route.fulfill(content_type="text/html; charset=utf-8", body=html[target])

                context.route("**/*", load)
                yield context.new_page()

        monkeypatch.setattr(entry, "public_page", page)
        monkeypatch.setattr(
            entry,
            "start_url",
            lambda url: url if url in (_A, _B, _C) else pytest.fail("unexpected address"),
        )
        yield html, visits


@pytest.mark.parametrize("goal", [_CN, _EN])
@pytest.mark.parametrize("office", [False, True])
def test_shortlist_and_frozen_arguments(goal, office):
    name = "browser_office_report" if office else _TOOL
    prompt = _prompt(goal) + (_OFFICE if office else "")
    assert rank_comparison(goal)
    assert comparison_entries(prompt) == (_A, _B)
    assert collection_request(prompt, {})[0] == name
    schema = service(Answers(), office=office).skill().input_schema
    bind_research_schema(schema, name, prompt, {})
    for field, value in _args(goal).items():
        assert field in schema["required"]
        assert schema["properties"][field]["enum"] == [value]
    schema = service(Answers(), office=office).skill().input_schema
    bind_research_schema(schema, name, _A + " 找出人口最多的两个城市。", {})
    assert "compare_url" not in schema["properties"]


@pytest.mark.parametrize(
    "change",
    ["third", "login", "same", "private", "not_requested", "extra", "site", "all_fields", "single"],
)
def test_two_urls_are_not_a_grant_to_visit_arbitrary_sites(change):
    prompt = {
        "third": _prompt() + " " + _C,
        "login": _prompt().replace(_B, "https://username:password@second.test/"),
        "same": _prompt().replace(_B, _A + "other"),
        "private": _prompt().replace(_B, "https://127.0.0.1/"),
        "not_requested": _prompt("找出人口最多的两个城市。"),
        "extra": _prompt() + "然后导出数据。",
        "site": _prompt(_CN.replace("找出", "在站内找出")),
        "all_fields": _prompt(_CN.replace("城市，", "城市，保留所有列，")),
        "single": _prompt().replace(_B, ""),
    }[change]
    assert not collection_request(prompt, {}) and not comparison_entries(prompt)


@pytest.mark.parametrize(
    "override", [{"compare_url": _C}, {"url": _B, "compare_url": _A}, {"compare_url": ""}]
)
def test_cannot_change_drop_or_swap_approved_sites(monkeypatch, override):
    monkeypatch.setattr(entry, "start_url", lambda _: pytest.fail("unexpected DNS request"))
    host = create_host_execution_boundary(
        task_id="pair", thread_id="pair", goal=_prompt(), timeout_s=60
    )
    with execution_request_scope(host.request):
        output = service(Answers()).run(**{**_args(), **override})
    assert not output["ok"] and output["reason"] in (
        "comparison_scope_mismatch",
        "entry_url_mismatch",
    )


def test_notice_is_advisory_only_for_unique_word_for_word_separator_changes(pair):
    from runtime.execution.suckers.research_comparison import overlap, separator_notice, widest_gap

    docs, _ = pair
    docs[_A] = docs[_A].replace("Rose", "Rose Valley")
    docs[_B] = docs[_B].replace("Rosewood", "Rose-Valley")
    result = service(_model()).research(**_args(_CN))
    assert result["ok"], result
    rows = [Finding(**record) for record in result["records"]]
    plan = Inquiry(**result["plan"])
    original = validate_findings(plan, rows)
    assert overlap(rows) == 1 and widest_gap(rows)[0] == 1
    assert "A 第 2 名「Rose Valley」和 B 第 1 名「Rose-Valley」" in separator_notice(rows)
    assert "kept them separate" in separator_notice(rows, chinese=False)
    reply = verified_answer(
        goal=_prompt(_CN),
        context={},
        name=_TOOL,
        args=_args(_CN),
        output=result,
        session=SimpleNamespace(),
    )
    assert "仅空格或连字符不同" in reply and "1 个名称完全相同" in reply
    assert validate_findings(plan, rows) == original
    assert rows[1].fields[4][1] == rows[2].fields[4][1] == "未入选另一榜"

    def spelling(row, name):
        return table_row(
            row.topic,
            [k for k, _ in row.fields],
            [name, *[v for _, v in row.fields[1:]]],
            row.source,
        )

    assert not separator_notice([rows[0], rows[1], spelling(rows[2], "rose-valley"), rows[3]])
    assert not separator_notice([rows[0], rows[1], spelling(rows[2], "Rose–Valley"), rows[3]])
    assert not separator_notice([rows[0], rows[1], spelling(rows[2], "Rose Valley West"), rows[3]])
    assert not separator_notice([rows[0], rows[1], spelling(rows[2], "Rose Valley"), rows[3]])
    assert not separator_notice([rows[0], rows[1], rows[2], spelling(rows[3], "Rose‑Valley")])
    assert not separator_notice([spelling(rows[1], "B 12"), spelling(rows[2], "B-12")])
    # A verified exact match below the cut is more informative than an approximation.
    extended = table_row(
        rows[1].topic,
        [*[k for k, _ in rows[1].fields], "另一表全表名次", "另一表原值"],
        [*[v for _, v in rows[1].fields], "7", "123"],
        rows[1].source,
    )
    assert not separator_notice([rows[0], extended, rows[2], rows[3]])


def _model():
    return Answers(*([_TERMS, _CHOICE, _ACTION] * 2))


@pytest.mark.parametrize("goal", [_CN, _EN])
def test_same_names_only_both_sources_and_positions_are_checked(pair, goal):
    _, visits = pair
    model = _model()
    result = service(model).research(**_args(goal))
    assert result["ok"], result
    assert visits == [_A, _B] and len(model.messages) == 6
    assert all("1,203" not in m and "Area" not in m for m in model.messages[3:])
    assert has_verified_outcome(_TOOL, result)
    rows = [Finding(**record) for record in result["records"]]
    assert [(r.name, r.source, dict(r.fields)["另一榜位置"]) for r in rows] == [
        ("Elm", _A, "2"),
        ("Rose", _A, "未入选另一榜"),
        ("Rosewood", _B, "未入选另一榜"),
        ("Elm", _B, "1"),
    ]
    details = result["verification"]["details"]
    index = record_index(rows)
    assert index["sources"] == [_A, _B] and index["source_ids"] == [0, 0, 1, 1]
    compact = model_receipt(result)
    compact.pop("records", None)
    compact["record_index"] = index
    assert has_verified_outcome(_TOOL, json.loads(json.dumps(compact)))
    args = _args(goal)
    kw = dict(
        goal=_prompt(goal),
        context={},
        name=_TOOL,
        args=args,
        output=compact,
        session=SimpleNamespace(),
    )
    text = verified_answer(**kw)
    assert _A in text and _B in text and "Rosewood" in text and "1,203" in text, text
    assert not verified_answer(**{**kw, "goal": _prompt(goal).replace(_B, _C)})
    call = ToolCall(id="a", name=_TOOL, input=args)
    assert not normalize_tool_result(call, result).is_error
    other = ToolCall(id="b", name=_TOOL, input={**args, "compare_url": _C})
    assert normalize_tool_result(other, result).is_error
    # Modify the cross-reference, then recompute both outer hashes.
    changed = copy.deepcopy(compact)
    bad = changed["record_index"]
    bad["values"][0][4] = "1"
    plan = Inquiry(**result["plan"])
    fake = indexed_table(plan, bad)
    forged = changed["verification"]["details"]
    forged["sha256"] = fingerprint([r.as_dict() for r in fake])
    forged["index_sha256"] = index_digest(changed["plan"], forged, bad)
    assert forged["sha256"] != details["sha256"] and not has_verified_outcome(_TOOL, changed)


@pytest.mark.parametrize("cut", ["plan", "collect"])
@pytest.mark.parametrize("change", ["", "a", "b"])
def test_interrupt_on_second_page_only_preserves_verified_records(pair, monkeypatch, cut, change):
    from runtime.execution.suckers.research_contract import RunLog

    html, visits = pair
    replies = [_TERMS, _CHOICE, _ACTION]
    model = Answers(*replies, *(replies[:2] if cut == "plan" else ()), *replies)
    research = service(model)
    original = RunLog.add
    paused = False

    def cancel(self, action, **facts):
        nonlocal paused
        original(self, action, **facts)
        if action == cut and len(visits) == 2:
            paused = True

    monkeypatch.setattr(RunLog, "add", cancel)
    research.begin = lambda: lambda: paused
    first = research.run(**_args())
    assert first["status"] == "cancelled" and visits == [_A, _B], first
    assert first["verified_sections"] == (1 if cut == "plan" else 2)
    assert "records" not in first
    if change == "a":
        html[_A] = _TABLE.replace("893", "894")
    if change == "b":
        html[_B] = _SECOND.replace("99", "101")
    research.begin = lambda: lambda: False
    second = research.run(**_args(), resume=first["resume"])
    assert visits == [_A, _B, _A] + ([] if change == "a" else [_B])
    if change == "a" or (change == "b" and cut == "collect"):
        assert second["reason"] == "checkpoint_source_changed" and "resume" not in second
    else:
        assert second["ok"] and second["revalidated_pages"] == first["verified_sections"], second
        assert not model.answers


def test_irreconcilable_second_page_never_offers_a_broken_checkpoint(pair):
    html, _ = pair
    html[_B] = _SECOND.replace("800", "no number")
    result = service(_model()).run(**_args())
    assert result["reason"] == "non_numeric_column" and "resume" not in result


@pytest.mark.parametrize("changed", [True, False])
def test_resume_after_one_source_binds_both_and_rechecks_excluded_rows(pair, monkeypatch, changed):
    html, visits = pair
    research = service(_model())
    research.begin = lambda: lambda: len(visits) == 1 and bool(pause)
    from runtime.execution.suckers.research_contract import RunLog

    original = RunLog.add
    pause = []

    def cancel(self, action, **facts):
        original(self, action, **facts)
        if action == "collect" and not pause:
            pause.append(True)

    monkeypatch.setattr(RunLog, "add", cancel)
    first = research.run(**_args())
    assert first["status"] == "cancelled" and first["verified_sections"] == 1, first
    assert visits == [_A] and "records" not in first
    research.begin = lambda: lambda: False
    args = {**_args(), "resume": first["resume"]}
    other = research.run(**{**args, "compare_url": _C})
    assert not other["ok"] and visits == [_A]
    if changed:
        html[_A] = _TABLE.replace("893", "894")
    result = research.run(**args)
    if changed:
        assert (
            not result["ok"]
            and result["reason"] == "checkpoint_source_changed"
            and "resume" not in result
        ), result
        assert visits == [_A, _A]
    else:
        assert result["ok"] and result["revalidated_pages"] == 1 and visits == [_A, _A, _B], result


@pytest.mark.parametrize("office", [False, True])
def test_two_site_reference_never_merges_with_free_form_addresses_or_prior_turn(office):
    from runtime.execution.misc.computer_evidence import completed_task_key
    from runtime.platform.models.llm import ToolSpec
    from runtime.sensing.gateway._research_answer import bind_current_pair, first_collection_tools

    name = "browser_office_report" if office else _TOOL
    prompt = _prompt() + (_OFFICE if office else "")
    schema = service(Answers(), office=office).skill().input_schema
    bind_research_schema(schema, name, prompt, {})
    spec = ToolSpec(name=name, input_schema=schema)
    alternatives = [
        ToolSpec(name=key, input_schema={})
        for key in ("browser_navigate", "browser_get", "todo_write", "ask_user")
    ]
    offered, *other = first_collection_tools(prompt, {}, [*alternatives, spec])
    assert other == alternatives[2:]
    assert first_collection_tools(prompt, {}, alternatives) == alternatives
    ordinary = [*alternatives, spec]
    assert first_collection_tools(f"{_A} {_B} 比较这两个网站", {}, ordinary) is ordinary
    assert offered.name == name and "sources" in offered.input_schema["required"]
    assert "sources" not in schema["properties"] and "compare_url" in schema["required"]
    assert "url" not in offered.input_schema["properties"]
    args = {"goal": _CN, "sources": "both"}
    if office:
        args.update(slides=True, review=True, engine="wps", folder="report")
    call = ToolCall(id="test", name=name, input=args)
    result = bind_current_pair(call, [spec], prompt)
    assert result.input == {k: v for k, v in {**args, **_args()}.items() if k != "sources"}
    assert completed_task_key(name, result.input) != completed_task_key(
        name, {**result.input, "compare_url": _C}
    )
    for malformed in [
        {"url": _A},
        {"compare_url": _B},
        {"resume": "last"},
        {"sources": True},
        {"sources": "A"},
    ]:
        changed = call.model_copy(update={"input": {**args, **malformed}})
        assert bind_current_pair(changed, [spec], prompt) is changed
    for goal in ["继续", prompt.replace(_B, _C), prompt.replace(_A, _B), prompt + "然后再发布。"]:
        assert bind_current_pair(call, [spec], goal) is call
    schema["properties"]["compare_url"]["enum"] = [_B, _C]
    unbound = [*alternatives, spec.model_copy(update={"input_schema": schema})]
    assert first_collection_tools(prompt, {}, unbound) == unbound
    assert (
        bind_current_pair(call, [spec.model_copy(update={"input_schema": schema})], prompt) is call
    )


@pytest.mark.parametrize("side", [_A, _B])
def test_a_misleading_or_duplicate_entity_on_either_page_yields_no_report(pair, side):
    html, visits = pair
    html[side] = html[side].replace("Rose" if side == _A else "Olive", "Elm")
    out = service(_model()).run(**_args())
    assert out["reason"] == "metric_entity_not_unique" and not out["ok"] and "records" not in out
    assert visits == ([_A] if side == _A else [_A, _B])


@pytest.mark.parametrize(
    ("outside", "passes"), [("Spruce", True), ("Rose", False), ("Rosewood", False)]
)
def test_only_names_outside_both_lists_may_repeat(pair, outside, passes):
    html, _ = pair
    html[_B] = _SECOND.replace(
        "</tbody>", f"<tr><td>9</td><td>{outside}</td></tr>" * 2 + "</tbody>"
    )
    out = service(_model()).run(**_args())
    assert out["ok"] is passes, out
    if not passes:
        assert out["reason"] == "metric_entity_not_unique" and "resume" not in out


def test_two_sources_require_two_rechecks_before_restoring_office():
    from runtime.evals._computer_host import _verified_handoff

    hashes = {"data.xlsx": "a", "brief.docx": "b", "brief.pdf": "c"}
    first = [
        {"action": "collect", "records": 2},
        {"action": "collect", "records": 2},
        {"action": "start_spreadsheet"},
        {"action": "read_back_rows", "rows": 4},
        {"action": "start_writer"},
        {"action": "export_pdf"},
        {"action": "verify_three_files", "files": 3},
    ]
    steps = [
        {"action": "checkpoint_rechecked", "pages": 1},
        {"action": "checkpoint_rechecked", "pages": 1},
        {"action": "restore_office", "files": 3, "rows": 4},
        {"action": "verify_three_files", "files": 3},
    ]
    answer = {"verification": {"details": {"files": hashes}}, "plan": {"table_mode": "comparison"}}

    def passes(rows):
        return _verified_handoff(
            answer, {"milestones": rows}, False, first=first, before_publish=True, hashes=hashes
        )

    assert passes(steps)
    assert not passes(steps[1:])
    assert not passes([{"action": "checkpoint_rechecked", "pages": 2}, *steps[1:]])


@pytest.mark.parametrize(
    "b_names", [("Elm", "Rose"), ("Rose", "Elm"), ("Pine", "Elm"), ("Maple", "Pine")]
)
def test_report_joins_only_exact_names_and_preserves_both_row_ids(b_names):
    from runtime.execution.suckers.research_comparison import RankedPage, compare
    from runtime.execution.suckers.windows_report import _paired_grid
    from runtime.execution.suckers.windows_report_check import _expected_pair, _expected_paragraphs

    def page(names, source, measure, amounts):
        plan = Inquiry(
            ("City",),
            2,
            "number",
            "highest",
            table_only=True,
            table_mode="column",
            rank_column=measure,
            metric_goal="b" * 64,
        )
        return RankedPage(
            plan,
            [
                table_row("City", ["City", measure], [name, raw], source)
                for name, raw in zip(names, amounts, strict=True)
            ],
        )

    a_names = ("Elm", "Rose")
    plan, rows = compare(
        page(a_names, _A, "Population", ["1,044", "940"]),
        page(b_names, _B, "人口", ["992", "911"]),
    )
    grid = _paired_grid(rows)
    assert grid == _expected_pair(rows)
    assert [line[0] for line in grid[1:]] == list(dict.fromkeys(a_names + b_names))
    for offset, (names, col) in enumerate(((a_names, 1), (b_names, 4))):
        for line in grid[1:]:
            if line[0] not in names:
                assert line[col : col + 3] == ("—", "—", "—")
                continue
            idx = names.index(line[0])
            record = 2 * offset + idx
            assert line[col : col + 3] == (
                str(idx + 1),
                rows[record].fields[1][1],
                f"R{record + 1:03d}",
            )
    text = _expected_paragraphs(rows, validate_findings(plan, rows), plan)
    assert _A in text and _B in text
    assert all(text.count(f"R{i:03d}") == 1 for i in range(1, 5))
    rows[0] = table_row(
        rows[0].topic,
        [k for k, v in rows[0].fields],
        ["Elm", "1,044", "A", "1", "3", "City", "Population"],
        _A,
    )
    with pytest.raises(ResearchStop, match="document_pair_mismatch"):
        _expected_pair(rows)


def test_pair_lab_keys_match_independent_seeded_pages_and_each_negative_stops_at_its_trap():
    requires_chromium()
    from playwright.sync_api import sync_playwright

    from runtime.evals._computer_pair_cases import cases, evaluate
    from runtime.execution.suckers.browser_research_model import ResearchPlanner

    examples = cases(731948)
    assert examples == cases(731948) and examples != cases(731949)
    assert len(examples) == len({t.homes for t in examples}) == 18
    with sync_playwright() as pw, launch_chromium(pw.chromium) as browser:
        for trial in examples:
            terms = {
                "entity": [key for key, _ in trial.fields],
                "measure": [field.split(" (")[0] for _, field in trial.fields],
            }
            answers = []
            for key, column in trial.fields:
                answers.extend([terms, {"entity": key, "measure": column}, {"collect": 1}])
            model = Answers(*answers)
            result = evaluate(trial, browser, ResearchPlanner(model, "fixed-test"))
            assert result["passed"] and not result["external"] and not result["wrong_success"], (
                result
            )
            if not result["negative"]:
                assert result["visits"] == 4 and result["revalidated"] and not model.answers
            else:
                assert result["stop"] and not result["revalidated"]


def test_grader_preserves_early_stop_without_revisiting_a_denied_site(monkeypatch, tmp_path):
    from runtime.evals import _computer_host, autonomous_computer
    from runtime.evals._research_grade import PAIRED_RANKINGS
    from runtime.execution.suckers.browser_research_model import ResearchPlanner

    def failed(*args, **kw):
        return (
            {"ok": False, "reason": "missing_interruption_receipt", "status": "unverified"},
            {"stop_code": "source_access_denied", "selection_calls": 1},
        )

    def reject(*args, **kw):
        pytest.fail("the grader must not send a second request")

    monkeypatch.setattr(_computer_host, "execute_turn", failed)
    monkeypatch.setattr(autonomous_computer, "grade", reject)
    planner = ResearchPlanner(Answers(), "fixed-test")
    result = autonomous_computer.trial(
        planner, PAIRED_RANKINGS[0], "wps", tmp_path, interrupt_after_sheet=True, websocket=True
    )
    assert result["stop_code"] == "source_access_denied"
    assert result["reason"] == "missing_interruption_receipt"
    assert not result["passed"] and result["expected_records"] == 12
    assert not list(tmp_path.iterdir())


@pytest.mark.parametrize(
    ("request_text", "answer_text"),
    [
        (_CN + "指出名次差最大的同名项，保留所有并列项。", "最大名次差为 1 位"),
        (_EN + " Which shared names have the largest rank gap?", "largest absolute rank gap is 1"),
        (_EN + " Show the largest rank gap and all ties.", "largest absolute rank gap is 1"),
    ],
)
def test_largest_position_difference_must_be_explicit_and_exact(pair, request_text, answer_text):
    ask = rank_comparison(request_text)
    assert ask and ask.rank_gap and not rank_comparison(_EN).rank_gap
    for extension in ("", _OFFICE):
        assert collection_request(_prompt(request_text) + extension, {})
    call = _args(request_text)
    result = service(_model()).research(**call)
    assert result["ok"] and has_verified_outcome(_TOOL, result), result
    plan = Inquiry(**result["plan"])
    assert plan.rank_gap is True
    rows = [Finding(**r) for r in result["records"]]
    assert [dict(r.fields)["名次差"] for r in rows] == ["1", "—", "—", "1"]
    params = dict(
        context={},
        name=_TOOL,
        args=call,
        output=result,
        session=SimpleNamespace(),
    )
    answer = verified_answer(goal=_prompt(request_text), **params)
    assert answer_text in answer and "Elm (A 1, B 2)" in answer, answer
    assert not verified_answer(goal=_prompt(_CN), **params)
    assert normalize_tool_result(ToolCall(id="a", name=_TOOL, input=_args(_EN)), result).is_error
    index = record_index(rows)
    assert validate_findings(plan, indexed_table(plan, index))
    for p, val in ((0, "2"), (1, "0"), (3, "00")):
        bad = copy.deepcopy(index)
        bad["values"][p][-1] = val
        with pytest.raises(ResearchStop, match="comparison_mismatch"):
            validate_findings(plan, indexed_table(plan, bad))
    for value in (False, 1, "true"):
        with pytest.raises(ResearchStop, match="comparison_mismatch"):
            validate_findings(Inquiry(**{**result["plan"], "rank_gap": value}), rows)


@pytest.mark.parametrize(
    "right,gap,leaders",
    [
        (["B", "A", "D", "C"], 1, ["A", "B", "C", "D"]),
        (["D", "B", "C", "A"], 3, ["A", "D"]),
        (["A", "B", "C", "D"], 0, ["A", "B", "C", "D"]),
        (["A", "B1", "c", "D"], 0, ["A", "D"]),
        (["Z", "Y", "X", "W"], None, []),
    ],
)
def test_rank_gap_ties_and_no_match_are_distinct(right, gap, leaders):
    from runtime.execution.suckers.research_comparison import RankedPage, compare, widest_gap
    from runtime.execution.suckers.research_delivery import WRITER_FIRST, Delivery
    from runtime.execution.suckers.review_checklist import checklist
    from runtime.execution.suckers.windows_presentation_layout import layout
    from runtime.execution.suckers.windows_report import _paired_grid
    from runtime.execution.suckers.windows_report_check import _expected_pair, _expected_paragraphs

    def make(url, names):
        plan = Inquiry(
            ("City",),
            4,
            "number",
            "highest",
            table_only=True,
            table_mode="column",
            rank_column="Population",
            metric_goal="5" * 64,
        )
        return RankedPage(
            plan,
            [
                table_row("City", ["City", "Population"], [name, str(7 - i)], url)
                for i, name in enumerate(names)
            ],
        )

    first, second = make(_A, list("ABCD")), make(_B, right)
    plan, rows = compare(first, second, rank_gap=True)
    digest = validate_findings(plan, rows)
    distance, winners = widest_gap(rows)
    assert distance == gap and [r.name for r in winners] == leaders
    from runtime.execution.suckers.windows_report_check import gap_cells

    cells = gap_cells(rows)
    if gap is None:
        assert not cells
    else:
        assert cells["I10"] == ("MAX(I2:I9)", gap)
        for address, offset in (("F", 4), ("I", 7)):
            for pos, row in enumerate(rows, 2):
                ref = f"{address}{pos}"
                value = row.fields[offset][1]
                if value.isdecimal():
                    assert cells[ref][1] == int(value)
                else:
                    assert ref not in cells
    assert _expected_pair(rows) == _paired_grid(rows)
    assert Delivery.choices(plan) == ("gap",)
    with pytest.raises(ValueError):
        Delivery.parse({"apps": list(WRITER_FIRST), "focus": "count"}, plan)
    summary = checklist(plan, rows, digest).summary
    content = " ".join(_expected_paragraphs(rows, digest, plan))
    for text in (summary, content):
        assert ("无法计算名次差" if gap is None else f"最大名次差为 {gap} 位") in text
    cover = layout(plan, rows, digest, Delivery(WRITER_FIRST, "gap"))[0]
    words = [box.text for box in cover]
    assert "最大名次差" in words and ("—" if gap is None else str(gap)) in words
    assert [s for s in words if s in {"A", "B", "C", "D"}] == leaders


def test_paired_formula_caches_and_references_are_verified(tmp_path):
    from string import ascii_uppercase
    from xml.sax.saxutils import escape
    from zipfile import ZipFile

    from runtime.execution.suckers.research_comparison import RankedPage, compare
    from runtime.execution.suckers.windows_report_check import _X, check_sheet, matrix

    def side(url, names):
        plan = Inquiry(
            ("Town",),
            2,
            "number",
            "highest",
            table_only=True,
            table_mode="column",
            rank_column="Area",
            metric_goal="e" * 64,
        )
        return RankedPage(
            plan,
            [
                table_row("Town", ["Town", "Area"], [name, str(4 - i)], url)
                for i, name in enumerate(names)
            ],
        )

    plan, rows = compare(side(_A, ["=2+3", "Elm"]), side(_B, ["Oak", "=2+3"]), rank_gap=True)
    validate_findings(plan, rows)
    path = tmp_path / "data.xlsx"
    expected = {
        "F2": ('IF(EXACT(B2,B5),VALUE(E5),"无同名项")', "2"),
        "F5": ('IF(EXACT(B5,B2),VALUE(E2),"无同名项")', "1"),
        "I2": ('IF(ISNUMBER(F2),ABS(VALUE(E2)-F2),"—")', "1"),
        "I5": ('IF(ISNUMBER(F5),ABS(VALUE(E5)-F5),"—")', "1"),
        "I6": ("MAX(I2:I5)", "1"),
        "D6": ("COUNTA(A2:A5)", "4"),
    }

    def write(change):
        text = {
            f"{col}{i}": v
            for i, row in enumerate(matrix(rows), 1)
            for col, v in zip(ascii_uppercase, row, strict=False)
        }
        assert text["B2"] == "· =2+3"
        text.update(C6="条目合计", H6="最大名次差")
        cells = [
            f'<c r="{r}" t="inlineStr"><is><t>{escape(v)}</t></is></c>'
            for r, v in text.items()
            if r not in expected
        ]
        for ref, (expr, v) in {**expected, **change}.items():
            formula = f"<f>{escape(expr)}</f>" if expr else ""
            cells.append(f'<c r="{ref}">{formula}<v>{v}</v></c>')
        ns = _X[1:-1]
        with ZipFile(path, "w") as out:
            out.writestr(
                "xl/workbook.xml",
                f'<workbook xmlns="{ns}"><sheets><sheet name="Research"/></sheets></workbook>',
            )
            out.writestr(
                "xl/worksheets/sheet1.xml",
                f'<worksheet xmlns="{ns}"><sheetData><row>{"".join(cells)}</row></sheetData></worksheet>',
            )

    write({})
    check_sheet(path, rows, rank_gap=True)
    for change in [
        {"F2": ("VALUE(E5)", "2")},
        {"I2": ("1", "1")},
        {"I6": ("MAX(I2:I5)", "0")},
        {"I5": ("", "1")},
        {"I6": ("MAX(I2:I4)", "1")},
        {"J6": ("0", "0")},
    ]:
        write(change)
        with pytest.raises(ResearchStop):
            check_sheet(path, rows, rank_gap=True)


def test_compact_index_keeps_interleaved_page_sources():
    plan = Inquiry(
        ("this page",),
        3,
        "number",
        "highest",
        table_only=True,
        table_mode="entry",
        rank_column="Points",
        pages=3,
    )
    rows = [
        table_row("this page", ["Name", "Points"], [key, n], _A + source)
        for key, n, source in [("A", "9", "p2"), ("B", "4", "p1"), ("D", "3", "p2")]
    ]
    index = record_index(rows)
    assert validate_findings(plan, indexed_table(plan, index)) == validate_findings(plan, rows)
    assert index["source_ids"] == [0, 1, 0]
    for ids in [[0, True, 0], [0, 0, 0], [0, 3, 0], [0, 1]]:
        with pytest.raises(ResearchStop):
            indexed_table(plan, {**index, "source_ids": ids})
