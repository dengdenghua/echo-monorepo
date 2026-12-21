"""The active file workflow must preserve selected field associations across applications."""

from __future__ import annotations

import hashlib
import json
import os
from copy import deepcopy

import pytest

from runtime.execution.misc.computer_evidence import has_verified_outcome
from runtime.execution.misc.desktop_request import desktop_request
from runtime.execution.suckers.computer_use_schema import desktop_loop_schema
from runtime.execution.suckers.computer_workflow import FileWorkflow
from runtime.execution.suckers.research_contract import ResearchStop
from runtime.sensing.gateway._desktop_answer import verified_desktop_answer
from tests.test_computer_desktop_request import _in_turn
from tests.test_computer_documents import _R, _XML, _make, _relations

_EN = "In the open Windows apps, create the following files: combined.tsv, left.csv, right.csv.\n"
_BODY = "Use Intake to create left.csv and right.csv. Combine the rows in combined.tsv."
_CHECK = 'Match rows: left.csv, right.csv -> combined.tsv on "Number", "Amount".'
_GOAL = _EN + _BODY + "\n" + _CHECK
_CN = "在 Windows 应用中创建文件：华东.csv、华南.csv、汇总.xlsx。先做华东.csv 和华南.csv，再合并到汇总.xlsx。\n逐行核对：华东.csv、华南.csv → 汇总.xlsx，列为“编号”和“金额”。"
_LEFT = "Number,Amount\n0004,123\n0087,900\n"
_RIGHT = "Label,Amount,Number\nThird,123,0004\n"
_MERGED = "Amount\tNumber\n900\t0087\n123\t0004\n123\t0004\n"
_RULE = {"sources": [2, 3], "columns": ["Number", "Amount"]}
_SPECS = {
    "kind": "files",
    "files": [
        {"path": "combined.tsv", "match_rows": _RULE},
        {"path": "left.csv"},
        {"path": "right.csv"},
    ],
}


def _write(path, text):
    path.write_text(text, encoding="utf-8", newline="")


def _create(tmp_path, merged=_MERGED):
    for name, body in (("left.csv", _LEFT), ("right.csv", _RIGHT), ("combined.tsv", merged)):
        _write(tmp_path / name, body)


def _advance(flow):
    return flow.advance(lambda _: True, lambda: False)


def _observe(flow):
    return flow.probe().check(wait=lambda _: True, cancelled=lambda: False, timeout_ms=700)


def _output(flow):
    proof = _observe(flow)
    assert proof.verified, proof
    return dict(status="success", ok=True, verification=proof.as_dict())


def test_row_conditions_come_only_from_the_declaration_and_survive_continuation():
    for txt in (
        _GOAL,
        _GOAL.replace(", right.csv ->", " and right.csv →").replace('", "', '" and "'),
    ):
        job = desktop_request(txt)
        assert job.instructions == _BODY and job.conditions() == _SPECS
        context = {
            "conversation_messages": [
                {"role": "user", "content": txt},
                {"role": "user", "content": "继续"},
            ]
        }
        resume = desktop_request("继续", context)
        assert resume.resume and resume.conditions() == _SPECS and resume.instructions == _BODY
    plan = desktop_request(_CN)
    assert plan.comparisons() == [
        {"target": "汇总.xlsx", "sources": ["华东.csv", "华南.csv"], "columns": ["编号", "金额"]}
    ]
    assert "逐行核对" not in plan.instructions
    expected = desktop_loop_schema()["properties"]["expected"]["properties"]
    assert "match_rows" not in expected
    schema = expected["files"]["items"]["properties"]["match_rows"]
    assert schema["additionalProperties"] is False and set(schema["required"]) == {
        "sources",
        "columns",
    }


@pytest.mark.parametrize(
    "check",
    [
        "Match rows without a rule",
        _CHECK.replace("left.csv", "outside.csv"),
        _CHECK.replace("combined.tsv", "left.csv"),
        _CHECK.replace("Number", "Amount"),
        _CHECK.replace("right.csv", "left.csv"),
        _CHECK.replace('"Amount"', "Amount"),
        _CHECK.replace('"Amount"', '""'),
        _CHECK + " And do another thing.",
        _CHECK + "\nOther text.",
        _CHECK + "\n" + _CHECK,
        _CHECK + '\nMatch rows: combined.tsv -> left.csv on "Amount".',
        _CHECK.replace('", "', '" or "'),
        _CHECK.replace("Match rows:", "First Match rows:"),
    ],
)
def test_unknown_ambiguous_or_cyclic_comparisons_never_grant_a_file(check):
    assert desktop_request(_EN + _BODY + "\n" + check) is None


def test_an_output_mentioned_only_in_a_comparison_has_no_creation_authority():
    assert not desktop_request(_GOAL.replace("left.csv and right.csv.", "left.csv."))
    assert not desktop_request(_GOAL.replace("combined.tsv", "combined.pdf"))
    assert not desktop_request(_GOAL.replace("left.csv", "left.txt"))
    assert not desktop_request(_GOAL.replace("Match rows:", "match rows "))


@pytest.mark.parametrize(
    "rule",
    [
        None,
        {},
        {**_RULE, "destination": 1},
        *(
            {**_RULE, "sources": v}
            for v in [[], [1], [0], [True], ["2"], [3, 3], [4], [{}], 1, None]
        ),
        *(
            {**_RULE, "columns": v}
            for v in [
                [],
                [""],
                [" Amount"],
                ["A", "A"],
                "A",
                [None],
                [[]],
                ["x" * 65],
                ["A\nB"],
                [str(j) for j in range(17)],
            ]
        ),
    ],
)
def test_schema_is_checked_locally_before_planning(tmp_path, rule):
    rules = deepcopy(_SPECS)
    rules["files"][0]["match_rows"] = rule
    with pytest.raises(ValueError):
        FileWorkflow.bind(rules, tmp_path)
    assert not any(tmp_path.iterdir())


def test_dependencies_cannot_be_cancelled_or_overridden(tmp_path):
    specs = deepcopy(_SPECS)
    specs["files"][0]["after"] = [3]
    flow = FileWorkflow.bind(specs, tmp_path)
    assert flow.order == (2, 3, 1) and flow.prerequisites[1] == {2, 3}
    specs["files"][1]["after"] = [1]
    with pytest.raises(ValueError):
        FileWorkflow.bind(specs, tmp_path)


def test_gather_different_columns_sort_and_preserve_duplicate_and_leading_zeroes(tmp_path):
    flow = FileWorkflow.bind(_SPECS, tmp_path)
    assert flow.order == (2, 3, 1)
    _create(tmp_path)
    assert _advance(flow) == "complete"
    assert flow.inputs_unchanged(lambda: False)
    output = _output(flow)
    assert has_verified_outcome("computer_use_loop", output)
    items = output["verification"]["details"]["files"]
    assert [item.get("matched_rows") for item in items] == [None, None, 3]
    assert '"0004"' not in json.dumps(output) and '"0087"' not in json.dumps(output)
    state = flow.outputs[0].probe.observe()
    assert len(state.row_views[0][1]) == 3
    assert "row_views" not in repr(state) and "row_views" not in state.as_dict()
    for value in [0, None, False, True, 3.2, "3", 9000]:
        items[-1]["matched_rows"] = value
        assert not has_verified_outcome("computer_use_loop", output)


@pytest.mark.parametrize(
    "replacement",
    [
        "123\t0087\n900\t0004\n123\t0004",
        "900\t0087\n900\t0087\n123\t0004",
        "900\t0087\n123\t4\n123\t0004",
        "900\t0087\n123\t0004",
        "900\t0087\n123\t0004\n123\t0004\n123\t0004",
    ],
)
def test_a_file_digest_and_valid_row_count_cannot_prove_associations(tmp_path, replacement):
    merged = "Amount\tNumber\n" + replacement + "\n"
    old = deepcopy(_SPECS)
    old["files"][0].pop("match_rows")
    baseline = FileWorkflow.bind(old, tmp_path)
    flow = FileWorkflow.bind(_SPECS, tmp_path)
    _create(tmp_path, merged)
    assert baseline.observe().verified
    assert _advance(flow) == "row_values_mismatch" and set(flow.confirmed) == {2, 3}
    assert flow.observe().code == "row_values_mismatch"
    # Even supplying all correct file hashes cannot assert a row comparison.
    confirmed = {
        j: hashlib.sha256((tmp_path / item.path).read_bytes()).hexdigest()
        for j, item in enumerate(flow.outputs, 1)
    }
    replay = FileWorkflow.bind(_SPECS, tmp_path, confirmed=confirmed)
    replay.confirmed = confirmed
    assert _advance(replay) == "row_values_mismatch" and not replay.inputs_unchanged(lambda: False)


def test_incomplete_selected_cells_are_not_missing_rows(tmp_path):
    flow = FileWorkflow.bind(_SPECS, tmp_path)
    _create(tmp_path, _MERGED.replace("123\t0004", "123\t", 1))
    assert _advance(flow) == "row_evidence_invalid"
    assert flow.observe().code == "row_evidence_invalid"


def test_file_revisions_are_rechecked_before_input_and_delivery(tmp_path):
    flow = FileWorkflow.bind(_SPECS, tmp_path)
    _create(tmp_path)
    assert _advance(flow) == "complete"
    src = tmp_path / "left.csv"
    old = src.stat()
    _write(src, _LEFT.replace("123", "999"))
    os.utime(src, ns=(old.st_atime_ns, old.st_mtime_ns))
    assert _advance(flow) == "confirmed_output_changed"
    assert not flow.inputs_unchanged(lambda: False)
    assert not flow.observe().verified


def test_same_cell_text_cannot_cross_column_boundaries(tmp_path):
    source = "Number,Amount\nAB,C\n"
    target = "Number\tAmount\nA\tBC\n"
    spec = {
        "kind": "files",
        "files": [
            {"path": "a.csv"},
            {"path": "b.tsv", "match_rows": dict(sources=[1], columns=["Number", "Amount"])},
        ],
    }
    flow = FileWorkflow.bind(spec, tmp_path)
    _write(tmp_path / "a.csv", source)
    _write(tmp_path / "b.tsv", target)
    assert _advance(flow) == "row_values_mismatch"


def test_gateway_rechecks_the_entire_table_and_refuses_a_relabelled_receipt(tmp_path):
    with _in_turn(tmp_path, _GOAL) as session:
        flow = FileWorkflow.bind(_SPECS, tmp_path)
        _create(tmp_path)
        args = dict(goal=_BODY, expected=_SPECS)
        output = _output(flow)

        def answer():
            return verified_desktop_answer(_GOAL, {}, args, output, session)

        assert "Compared 3 rows" in answer()
        items = output["verification"]["details"]["files"]
        for idx, n in [(0, 3), (-1, 1), (-1, None)]:
            before = items[idx].copy()
            if n is None:
                del items[idx]["matched_rows"]
            else:
                items[idx]["matched_rows"] = n
            with pytest.raises(ResearchStop):
                answer()
            items[idx] = before
        dst = tmp_path / "combined.tsv"
        _write(dst, _MERGED.replace("0087", "0004"))
        # Same bytes and files, updated hash, valid receipt shape. The
        # gateway must independently disprove its claimed row count.
        items[-1]["sha256"] = hashlib.sha256(dst.read_bytes()).hexdigest()
        assert has_verified_outcome("computer_use_loop", output)
        with pytest.raises(ResearchStop, match="desktop_output_changed"):
            answer()


_TWO = (("Number", "Amount"), ("0004", "123"), ("0087", "900"))
_MD = "| Number | Amount |\n| --- | ---: |\n| &#48;004 | 123 |\n| 0087 | 900 |\n"


def _check_one(tmp_path, ext):
    name = "after." + ext
    flow = FileWorkflow.bind(
        dict(
            kind="files",
            files=[
                dict(path="table.csv"),
                dict(path=name, match_rows=dict(sources=[1], columns=["Number", "Amount"])),
            ],
        ),
        tmp_path,
    )
    _write(tmp_path / "table.csv", _LEFT)
    return flow, tmp_path / name


def _xls(path, mutate):
    ns = _XML + "spreadsheetml/2006/main"
    sheet = f"""<worksheet xmlns="{ns}"><sheetData>
    <row r="1"><c r="A1" t="inlineStr"><is><t>Number</t></is></c><c r="B1" t="inlineStr"><is><t>Amount</t></is></c></row>
    <row r="2"><c r="A2" t="inlineStr"><is><t>0004</t></is></c><c r="B2"><v>123</v></c></row>
    <row r="3"><c r="A3" t="inlineStr"><is><t>0087</t></is></c><c r="B3"><v>900</v></c></row>
    <row r="4"><c r="C4" t="inlineStr"><is><t>Count</t></is></c><c r="D4"><f>COUNTA(A2:A3)</f><v>2</v></c></row>
    </sheetData></worksheet>"""
    _make(
        path,
        "xl/workbook.xml",
        "spreadsheetml.sheet",
        {
            "xl/workbook.xml": f'<workbook xmlns="{ns}" xmlns:r="{_R}"><sheets><sheet name="data" r:id="rId1"/></sheets></workbook>',
            "xl/_rels/workbook.xml.rels": _relations(("worksheet", "worksheets/data.xml")),
            "xl/worksheets/data.xml": sheet.replace(*mutate) if mutate else sheet,
        },
    )


def _document(path, mutate):
    word = path.suffix == ".docx"
    ns = _XML + ("wordprocessingml" if word else "drawingml") + "/2006/main"
    table = f'<tbl xmlns="{ns}">'
    for row in _TWO:
        cells = "".join(
            f"<tc><p><r><t>{value}</t></r></p></tc>"
            if word
            else f"<tc><txBody><p><r><t>{value}</t></r></p></txBody></tc>"
            for value in row
        )
        table += f"<tr>{cells}</tr>"
    table += "</tbl>"
    if mutate:
        table = table.replace(*mutate)
    if word:
        _make(
            path,
            "word/document.xml",
            "wordprocessingml.document",
            {"word/document.xml": f'<document xmlns="{ns}"><body>{table}</body></document>'},
        )
    else:
        pres = _XML + "presentationml/2006/main"
        _make(
            path,
            "ppt/presentation.xml",
            "presentationml.presentation",
            {
                "ppt/presentation.xml": f'<presentation xmlns="{pres}" xmlns:r="{_R}"><sldIdLst><sldId id="256" r:id="rId1"/></sldIdLst></presentation>',
                "ppt/_rels/presentation.xml.rels": _relations(("slide", "slides/slide1.xml")),
                "ppt/slides/slide1.xml": f'<sld xmlns="{pres}"><cSld><spTree><graphicFrame>{table}</graphicFrame></spTree></cSld></sld>',
            },
        )


@pytest.mark.parametrize("ext", ["xlsx", "docx", "pptx", "md"])
@pytest.mark.parametrize("tamper", [False, True])
def test_plain_tables_in_office_formats_and_numeric_markdown_entities(tmp_path, ext, tamper):
    flow, path = _check_one(tmp_path, ext)
    mutate = ("900", "123") if tamper else None
    if ext == "md":
        _write(path, _MD.replace(*mutate) if mutate else _MD)
    elif ext == "xlsx":
        _xls(path, mutate)
    else:
        _document(path, mutate)
    assert _advance(flow) == ("row_values_mismatch" if tamper else "complete")
    proof = flow.observe()
    assert proof.verified is not tamper
    if not tamper:
        assert proof.details["files"][-1]["matched_rows"] == 2


@pytest.mark.parametrize(
    "mutate",
    [
        ('r="A2"', 'r="A6"'),
        ('<row r="2">', '<row r="2" hidden="1">'),
        ("<sheetData>", '<cols><col min="1" max="1" hidden="1"/></cols><sheetData>'),
        ("</worksheet>", "<mergeCells/></worksheet>"),
        ("<v>900</v>", "<f>SUM(B2)</f><v>900</v>"),
        ('<row r="3">', '<row r="3" ht="0">'),
        ("<v>2</v>", "<v>3</v>"),
        ("A2:A3", "A2:A7"),
        ("</sheetData>", '<row r="5"><c r="A5"><v>8</v></c></row></sheetData>'),
        ("<t>Amount</t>", "<t>Number</t>"),
    ],
)
def test_hidden_merged_missing_or_calculated_spreadsheet_cells_are_not_evidence(tmp_path, mutate):
    flow, path = _check_one(tmp_path, "xlsx")
    _xls(path, mutate)
    assert flow.observe().code == "row_evidence_invalid"


@pytest.mark.parametrize("ext", ["docx", "pptx"])
@pytest.mark.parametrize(
    "mutate",
    [
        ("<tc>", '<tc gridSpan="2">'),
        ("<p>", "<p><fld/>"),
        ("<t>900</t>", "<t>900</t><br/>"),
        ("<t>Amount</t>", "<t>Number</t>"),
        ("</p>", "</p><p/>"),
        ("<r>", "<r><vanish/>"),
    ],
)
def test_office_comparison_never_uses_hidden_or_ambiguous_rows(tmp_path, ext, mutate):
    flow, path = _check_one(tmp_path, ext)
    _document(path, mutate)
    assert flow.observe().code == "row_evidence_invalid"


@pytest.mark.parametrize(
    "bad",
    [
        _MD + _MD,
        "~~~\n" + _MD + "~~~",
        _MD.replace("123", "&#1234567;"),
        _MD.replace("0087", "<b>0087</b>"),
        _MD.replace("900", "900|0"),
        _MD.replace("---:", "-:-"),
        _MD.replace("Number", "Amount"),
        _MD.replace("900", "9\\|00"),
        _MD.replace("0087", "[0087](here)"),
        _MD.replace("900", "&#10;"),
    ],
)
def test_only_a_literal_markdown_table_is_comparable(tmp_path, bad):
    flow, path = _check_one(tmp_path, "md")
    _write(path, bad)
    assert flow.observe().code == "row_evidence_invalid"


def test_different_targets_can_verify_different_subsets_of_the_same_input(tmp_path):
    def rule(c):
        return dict(sources=[3], columns=[c])

    spec = {
        "kind": "files",
        "files": [
            dict(path="b.csv", match_rows=rule("Amount")),
            dict(path="c.csv", match_rows=rule("Number")),
            dict(path="a.csv"),
        ],
    }
    flow = FileWorkflow.bind(spec, tmp_path)
    for name, text in (
        ("a.csv", _LEFT),
        ("b.csv", "Amount\n900\n123\n"),
        ("c.csv", "Number\n0087\n0004\n"),
    ):
        _write(tmp_path / name, text)
    assert _advance(flow) == "complete"
    assert [i.get("matched_rows") for i in flow.observe().details["files"]] == [None, 2, 2]


@pytest.mark.parametrize(
    "keys",
    [
        ("编号", "名称"),
        ("序号", "行号", "行标", "编号", "来源", "栏目", "出处", "分组", "R1"),
        ("名称", "内容", "来源", "来源网址", "出处"),
    ],
)
def test_source_headings_are_preserved_when_metadata_would_repeat_a_column(keys):
    from runtime.execution.suckers.research_contract import Finding, Inquiry, metadata_headers
    from runtime.execution.suckers.review_checklist import checklist
    from runtime.execution.suckers.windows_report_check import _expected_grids, matrix

    plan = Inquiry(("本页",), 1, "text", "first", table_only=True, table_mode="entry")
    rows = [
        Finding(
            "本页", "A", "Item", "https://example.test/", fields=tuple((k, "004") for k in keys)
        )
    ]
    sheet = matrix(rows)[0]
    assert sheet[1:-2] == keys
    md = checklist(plan, rows, "0" * 64).headers
    ((_, doc),) = _expected_grids(rows, 0)
    assert doc[0][1:] == md[1:] == keys
    for header in (sheet, doc[0], md):
        assert len(header) == len(set(header))
    if keys[0] == "编号":
        assert sheet[0] == doc[0][0] == md[0] == "序号"
    extras = metadata_headers(keys, "序号", "来源", "栏目", "搜索词")
    assert not set(keys) & set(extras) and len(set(extras)) == len(extras)


@pytest.mark.parametrize("seed", [641097, 21967332])
def test_isolated_task_has_identical_declarations_and_a_single_swapped_pair(tmp_path, seed):
    from runtime.evals._computer_win32_rows import (
        check_tables,
        declaration,
        expected_conditions,
        tabular_assignment,
    )
    from runtime.evals._computer_win32_workflow import assignment, produce

    base = assignment(seed, varied=True, staged=True, extended=True)
    valid, swap = (tabular_assignment(base, kind) for kind in ("valid", "swap"))
    assert (valid.instructions, valid.presented, valid.buttons, valid.expected) == (
        swap.instructions,
        swap.presented,
        swap.buttons,
        swap.expected,
    )
    assert declaration(valid) == declaration(swap)
    for job in (valid, swap):
        prefix = (
            "In the open Windows apps, create the following files: "
            + ", ".join(job.presented)
            + "."
        )
        if seed % 2:
            prefix = "在已打开的 Windows 窗口中创建下列文件：" + "、".join(job.presented) + "。"
        request = desktop_request(prefix + "\n" + job.instructions + declaration(job))
        assert (
            request.instructions == job.instructions
            and request.conditions() == expected_conditions(job)
        )
        path = tmp_path / job.row_variant
        path.mkdir()
        flow = FileWorkflow.bind(request.conditions(), path)
        flow.plan(None, job.instructions, lambda: False)
        writes = []
        for idx in flow.order:
            name = job.presented[idx - 1]
            label = job.command_for(name)
            app = next(key for key, v in job.buttons.items() if label in v)
            writes.append(produce(path, job, app, job.buttons[app].index(label)))
            code = _advance(flow)
            if code != "pending":
                break
        state = flow.observe()
        assert state.verified == (job is valid)
        assert len(writes) == (12 if state.verified else 11)
        assert code == ("complete" if state.verified else "row_values_mismatch")
        result = dict(
            status="success" if state.verified else "needs_user_takeover",
            ok=state.verified,
            reason=state.code,
            verification=state.as_dict(),
        )
        signals = check_tables(job, path, writes, result)
        assert signals["checked"] and signals["swapped"] == (job is swap)
        if state.verified:
            assert signals["rows"] == 64 and signals["comparisons"] == 8
            result["verification"]["details"]["files"][-1]["matched_rows"] = 1
        else:
            result["status"] = "success"
        assert not check_tables(job, path, writes, result)["checked"]


@pytest.mark.parametrize("mode", ["mismatch", "missing", "correct"])
def test_budget_boundary_cannot_hide_a_rejected_row_comparison(tmp_path, mode):
    from runtime.execution.suckers import computer_use_loop as loop
    from runtime.execution.suckers.computer_workflow_resume import DesktopCheckpoints, DesktopTurn
    from tests.test_computer_use_outcomes import _capture

    class Planner:
        def next_action(self, **kw):
            return {"action": "click", "x": 20 + len(pressed) * 40, "y": 12}

    pressed = []
    planner = Planner()

    def press(action):
        pressed.append(action["action"])
        if len(pressed) == 1:
            _write(tmp_path / "left.csv", _LEFT)
        elif len(pressed) == 2:
            _write(tmp_path / "right.csv", _RIGHT)
        else:
            rows = _MERGED
            if mode == "mismatch":
                rows = rows.replace("900\t0087", "123\t0087").replace("123\t0004", "900\t0004", 1)
            if mode == "missing":
                rows = rows.replace("Number", "Account")
            _write(tmp_path / "combined.tsv", rows)
        return {"ok": True}

    with _in_turn(tmp_path, _GOAL):
        result = loop._run_computer_use_loop(
            _BODY,
            planner,
            expected=_SPECS,
            sandbox_dir=str(tmp_path),
            max_iterations=3,
            wait_between_ms=0,
            stop_on_error=True,
            screenshot_dir=str(tmp_path / ".desktop-frames"),
            read_foreground=lambda: (1, 2),
            capture_screen=_capture,
            dispatch_action=press,
            file_turn=DesktopTurn(DesktopCheckpoints(planner)),
            enable_takeover_guard=False,
            steering_hub=None,
        )
    assert pressed == ["click"] * 3, result
    if mode == "correct":
        assert result["status"] == "success", result
        assert result["verification"]["details"]["files"][-1]["matched_rows"] == 3
    else:
        assert result["status"] == "needs_user_takeover", result
        assert result["reason"] == (
            "row_evidence_invalid" if mode == "missing" else "row_values_mismatch"
        )
        assert (
            not result.get("ok")
            and not result["verification"]["verified"]
            and "resume" not in result
        )
