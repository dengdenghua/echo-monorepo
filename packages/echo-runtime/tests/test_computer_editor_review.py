"""The optional fifth output needs an explicit scope and a complete editor readback."""

from __future__ import annotations

import os
import sys
from dataclasses import replace
from typing import Any

import pytest

from runtime.execution.host_boundary import create_host_execution_boundary
from runtime.execution.misc.computer_evidence import completed_task_key, has_verified_outcome
from runtime.execution.request import execution_request_scope
from runtime.execution.suckers import windows_editor, windows_editor_worker
from runtime.execution.suckers.research_contract import (
    Inquiry,
    ResearchStop,
    RunLog,
    index_digest,
    record_index,
    table_row,
    validate_findings,
)
from runtime.execution.suckers.research_delivery import Delivery
from runtime.execution.suckers.research_intent import (
    bind_research_schema,
    collection_goal,
    requests_review,
)
from runtime.execution.suckers.review_checklist import CHECKLIST, TITLE, checklist
from runtime.execution.tool_engine.tool_protocol import normalize_tool_result
from runtime.sensing.model_router.models import ToolCall
from tests.test_computer_presentation import (
    _DELIVERY,
    _GOAL,
    _ORDER,
    _PLAN,
    _ROWS,
    _TOOL,
    _URL,
    _receipt,
)

_REVIEW = "生成 Markdown 核对清单，并用 VS Code 预览核对。"
_TASK = f"{_URL} {_GOAL} {_ORDER}"
_SHEET = checklist(_PLAN, _ROWS, validate_findings(_PLAN, _ROWS))


@pytest.mark.parametrize(
    ("suffix", "allowed"),
    [
        (_REVIEW, True),
        (" Create a Markdown checklist and verify the preview in VS Code.", True),
        ("再制作 Markdown 校对清单，使用 VS Code 打开预览。", True),
        ("不要" + _REVIEW, False),
        ("不允许打开 VS Code。" + _REVIEW, False),
        ("", False),
        ("看看 VS Code。", False),
        ("“" + _REVIEW + "”", False),
        (_REVIEW + "然后发送给别人。", False),
        ("生成 Markdown 核对清单。", False),
        ("生成 Markdown 核对清单，并用其他程序预览。", False),
    ],
)
def test_review_is_a_separate_explicit_grant(suffix, allowed):
    task = _TASK + suffix
    assert requests_review(task) is allowed
    assert not requests_review(_GOAL + suffix)
    schema: dict[str, Any] = {
        "properties": {
            key: {} for key in ("url", "goal", "engine", "folder", "slides", "review", "resume")
        }
    }
    bind_research_schema(schema, _TOOL, task, {})
    if allowed:
        assert {"slides", "review"}.issubset(schema["required"])
        for flag in ("slides", "review"):
            assert schema["properties"][flag]["enum"] == [True]
        assert schema["properties"]["goal"]["enum"] == [_GOAL]
    else:
        assert "review" not in schema["properties"]


@pytest.mark.parametrize(
    ("request_review", "flag"),
    [(True, True), (True, False), (False, True), (True, 1), (False, "true")],
)
def test_host_and_call_must_agree_before_dispatch(tmp_path, request_review, flag):
    host = create_host_execution_boundary(
        task_id="editor",
        thread_id="editor",
        goal=_TASK + (_REVIEW if request_review else ""),
        timeout_s=60,
        metadata={"_artifact_output_root": str(tmp_path)},
    )
    with execution_request_scope(host.request):

        def proposed():
            return collection_goal(
                "do another task",
                url=_URL,
                office=True,
                engine="wps",
                folder="reading",
                resume=None,
                slides=True,
                review=flag,
            )

        if flag is True and request_review:
            assert proposed() == _GOAL
        else:
            with pytest.raises(ResearchStop, match="review_scope_mismatch"):
                proposed()


@pytest.mark.parametrize(
    ("order", "expected"),
    [
        (_ORDER + "生成 Markdown 核对清单。", "review_scope_mismatch"),
        (_ORDER + "用 VS Code 预览并发出去。", "review_scope_mismatch"),
        # The outer request policy rejects an upload before file planning.
        (_ORDER + _REVIEW + "之后再上传。", "report_not_requested_or_writable"),
        ("用 WPS 生成报告和 PPTX。", "presentation_scope_mismatch"),
        (
            "Use WPS to create a workbook, a brief, PDF and slides with notes.",
            "presentation_scope_mismatch",
        ),
    ],
)
def test_unsupported_handoff_never_turns_into_a_partial_report(tmp_path, order, expected):
    host = create_host_execution_boundary(
        task_id="editor",
        thread_id="editor",
        goal=f"{_URL} {_GOAL} {order}",
        timeout_s=60,
        metadata={"_artifact_output_root": str(tmp_path)},
    )
    with execution_request_scope(host.request), pytest.raises(ResearchStop, match=expected):
        collection_goal(
            _GOAL,
            url=_URL,
            office=True,
            engine="wps",
            folder="reading",
            resume=None,
        )
    assert not list(tmp_path.iterdir())


def test_missing_editor_stops_before_opening_the_site_or_calling_the_model(tmp_path, monkeypatch):
    from runtime.execution.suckers import research_skills, windows_presentation, windows_report
    from tests.test_computer_research import Answers, service

    monkeypatch.setattr(windows_report, "require_office", lambda _: None)
    monkeypatch.setattr(windows_presentation, "require_presentation", lambda: None)
    monkeypatch.setattr(windows_editor_worker, "installed_editors", lambda: ())
    monkeypatch.setattr(research_skills, "public_page", lambda *_: pytest.fail("unexpected visit"))
    model = Answers()
    reply = service(model, office=True).run(
        _URL,
        _GOAL,
        folder="reading",
        sandbox_dir=str(tmp_path),
        engine="wps",
        slides=True,
        review=True,
    )
    assert not reply["ok"] and reply["reason"] == "editor_unavailable", reply
    assert not model.messages and not list(tmp_path.iterdir())


def test_editor_discovery_is_limited_to_install_locations(tmp_path, monkeypatch):
    monkeypatch.setenv("PROGRAMFILES", str(tmp_path))
    monkeypatch.delenv("LOCALAPPDATA", raising=False)
    monkeypatch.setenv("PATH", str(tmp_path))
    (tmp_path / "Code.exe").touch()
    assert windows_editor_worker.installed_editors() == ()
    path = tmp_path / "Microsoft VS Code" / "Code.exe"
    path.parent.mkdir()
    path.touch()
    assert windows_editor_worker.installed_editors() == (path,)


def test_model_cannot_authorize_its_own_editor_or_reuse_a_four_file_receipt():
    note = replace(_DELIVERY, review=True)
    with pytest.raises(ValueError):
        Delivery.parse(note.data(), _PLAN)
    assert Delivery.from_receipt(note.data(), _PLAN) == note
    original = {"url": _URL, "goal": _GOAL, "slides": True, "engine": "wps", "folder": "reading"}
    assert completed_task_key(_TOOL, original) != completed_task_key(
        _TOOL, {**original, "review": True}
    )
    assert normalize_tool_result(
        ToolCall(id="a", name=_TOOL, input={**original, "review": True}), _receipt(True)
    ).is_error


def test_review_is_literal_and_bounded_even_on_an_untrusted_page():
    payload = "![go](https://site.test/a)|<img src=x> &amp; *hi* www.site.test"
    row = replace(_ROWS[0], name=payload)
    sheet = checklist(_PLAN, [row, _ROWS[1]], validate_findings(_PLAN, [row, _ROWS[1]]))
    result = sheet.text()
    for control in ("<", ">", ":", "[", "]", "!", "www.", "*", "&amp;"):
        assert control not in result
    assert "&#124;" in result
    assert all(line.count("|") == 5 for line in result.splitlines() if line.startswith("|"))
    for bad in ("a\rb", "a\nb", "a\u202eb", "a\x00b", " a", "x" * 681):
        with pytest.raises(ResearchStop, match="review_text_unsupported"):
            replace(sheet, footer=bad).text()
    with pytest.raises(ResearchStop, match="review_text_unsupported"):
        replace(sheet, rows=(("<" * 450,) * 4,) * 30).text()


def test_table_review_preserves_zeroes_empty_cells_and_literal_unicode():
    plan = Inquiry(("本页",), 2, "text", "first", table_only=True, table_mode="entry")
    cols = ["编号", "类型", "值"]
    rows = [
        table_row("本页", cols, [name, "课程", value], _URL)
        for name, value in (("003", ""), ("015", "+7"))
    ]
    sheet = checklist(plan, rows, validate_findings(plan, rows))
    assert sheet.rows == (("R001", "003", "课程", "—"), ("R002", "015", "课程", "+7"))
    assert sheet.headers == ("序号", *cols)
    with pytest.raises(ResearchStop):
        checklist(plan, [rows[0], replace(rows[1], fields=rows[1].fields[::-1])], "a" * 64)


def test_all_checklist_row_ids_correspond_to_workbook_ids():
    from runtime.execution.suckers.windows_report_check import matrix

    rows = _ROWS * 15
    ids = [row[0] for row in matrix(rows)[1:]]
    assert [row[0] for row in checklist(_PLAN, rows, "0" * 64).rows] == ids
    assert ids[0] == "R001" and ids[-1] == "R030"


def _five():
    record = _receipt(True)
    details = record["verification"]["details"]
    details["delivery"]["review"] = True
    details["editor_review"] = _SHEET.proof()
    details["files"][CHECKLIST] = _SHEET.proof()["file_sha256"]
    details["index_sha256"] = index_digest(record["plan"], details, record_index(_ROWS))
    return record


@pytest.mark.parametrize(
    "defect",
    [
        "rows",
        "columns",
        "viewer",
        "file_sha256",
        "render_sha256",
        "extra",
        "missing",
        "scope",
        "bytes",
    ],
)
def test_invalid_editor_observations_cannot_be_hidden_by_reindexing(defect):
    record = _five()
    assert has_verified_outcome(_TOOL, record)
    call = ToolCall(name=_TOOL, id="test", input={"slides": True, "review": True})
    assert not normalize_tool_result(call, record).is_error
    assert normalize_tool_result(
        call.model_copy(update={"input": {"slides": True}}), record
    ).is_error
    details = record["verification"]["details"]
    if defect == "missing":
        del details["editor_review"]
    elif defect == "scope":
        del details["delivery"]["review"]
    elif defect == "bytes":
        details["files"][CHECKLIST] = "c" * 64
    else:
        details["editor_review"][defect] = "b" * 64
    details["index_sha256"] = index_digest(record["plan"], details, record_index(_ROWS))
    assert not has_verified_outcome(_TOOL, record)
    assert normalize_tool_result(call, record).is_error


class _Node:
    parent: _Node

    def __init__(self, role, *children, name=""):
        self.ControlTypeName = role + "Control"
        self.Name = name
        self.children = list(children)
        for node in children:
            node.parent = self

    def GetParentControl(self):  # noqa: N802 - UI Automation provider API
        return self.parent

    def GetChildren(self):  # noqa: N802 - UI Automation provider API
        return self.children


def test_native_proof_reads_actual_preview_cells_header_and_footer():
    def text(value):
        return _Node("Group", _Node("Text", name=value))

    def row(role, values):
        return _Node("Data", *(_Node(role, name=v) for v in values))

    table = _Node(
        "Table",
        _Node("Group", row("Header", _SHEET.headers)),
        _Node("Group", *(row("DataItem", r) for r in _SHEET.rows)),
    )
    doc = _Node("Document", text(TITLE), text(_SHEET.summary), table, text(_SHEET.footer))

    def rendered():
        return windows_editor_worker._rendered(windows_editor_worker._nodes(doc))

    assert rendered() == {
        k: v for k, v in _SHEET.proof().items() if k in ("render_sha256", "rows", "columns")
    }
    first = rendered()
    table.children[1].children[1].children[-1].Name = "10.01"
    assert rendered() != first
    table.children[1].children[1].children[-1].Name = "10.00"
    assert rendered() == first
    doc.children[3].children[0].Name = "changed"
    assert rendered() != first
    doc.children.append(_Node("Table"))
    assert rendered() is None


@pytest.mark.parametrize("fault", ["missing", "changed", "closed", "cancelled", "success"])
def test_no_output_without_complete_editor_readback(tmp_path, monkeypatch, fault):
    from types import SimpleNamespace

    monkeypatch.setattr(windows_editor, "sys", SimpleNamespace(platform="win32"))
    cancelled = False

    def probe(sheet, log):
        nonlocal cancelled
        if fault == "missing":
            return {}
        if fault == "changed":
            return {**sheet.proof(), "render_sha256": "c" * 64}
        if fault == "closed":
            return {"error": "editor_closed"}
        if fault == "cancelled":
            cancelled = True
        return sheet.proof()

    monkeypatch.setattr(windows_editor, "_isolated", probe)
    log = RunLog(lambda: cancelled)
    if fault == "success":
        windows_editor.write_review(tmp_path, _SHEET, log)
        assert (tmp_path / CHECKLIST).read_bytes() == _SHEET.text().encode()
        assert log.events[-1]["action"] == "editor_preview_checked"
    else:
        with pytest.raises(ResearchStop):
            windows_editor.write_review(tmp_path, _SHEET, log)
        assert not list(tmp_path.iterdir())
        assert [e["action"] for e in log.events] == ["start_editor_review"]


@pytest.mark.skipif(
    sys.platform != "win32" or os.getenv("ECHO_TEST_VSCODE_PREVIEW") != "1",
    reason="opt in to an installed Microsoft VS Code on a private Windows desktop",
)
def test_real_editor_safely_renders_literal_markdown_and_no_profile_survives(tmp_path, monkeypatch):
    import tempfile

    # Reproduce a long project TEMP. Keep the published folder untouched,
    # and verify that the worker actually released its external profile.
    monkeypatch.setattr(tempfile, "tempdir", str(tmp_path))
    profiles = []
    original = windows_editor._scratch

    def remember():
        path = original()
        profiles.append(path)
        return path

    monkeypatch.setattr(windows_editor, "_scratch", remember)
    edited = [replace(_ROWS[0], name="中文 | [图] <svg> & £3.40"), _ROWS[1]]
    sheet = checklist(_PLAN, edited, validate_findings(_PLAN, edited))
    windows_editor.write_review(tmp_path, sheet, RunLog(lambda: False))
    assert list(tmp_path.iterdir()) == [tmp_path / CHECKLIST]
    assert len(profiles) == 1 and not profiles[0].exists()
    assert (tmp_path / CHECKLIST).read_bytes() == sheet.text().encode()
