"""An Open dialog has no authority beyond one generated, verified plain table."""

from __future__ import annotations

import hashlib
import sys
from dataclasses import replace
from unittest.mock import Mock

import pytest

from runtime.execution.misc.desktop_request import desktop_request
from runtime.execution.misc.desktop_rows import IMPORT_TABLES
from runtime.execution.suckers.computer_save_dialog import _complete, _Panel
from runtime.execution.suckers.computer_table_dialogs import _commands, _loaded
from runtime.execution.suckers.computer_table_source import TableSource, _literal_rows

_OWNER = (223, 17)
_OTHER = (224, 83)
_SOURCE = b"ID,Amount\n001,25\n002,225\n"
_TARGET = b"| Amount | ID |\n| ---: | --- |\n| 225 | 002 |\n| 25 | 001 |\n"
_REQUEST = (
    "在 Windows 应用中创建文件：b.md、a.csv。\n使用窗口「Intake」负责 CSV，「Writer」负责 MD。\n根据 a.csv 生成 b.md。\n"
    + IMPORT_TABLES[0]
    + "\n逐行核对：a.csv → b.md，列为“ID”、“Amount”。"
)


@pytest.mark.parametrize(
    "response",
    [
        dict(text="A", finish_reason="length"),
        dict(text="A", finish_reason="cancelled"),
        dict(text=None),
        dict(text=["A"]),
        dict(text="A", tool_calls=[{"name": "other"}]),
        dict(text="A?", finish_reason="stop"),
        dict(text="?"),
    ],
)
@pytest.mark.parametrize("ready", [False, True])
def test_uncertain_or_incomplete_decisions_cannot_open_file_dialogs(response, ready, monkeypatch):
    from types import SimpleNamespace

    from runtime.execution.suckers import computer_table_dialogs as dialogs

    call = Mock(return_value=SimpleNamespace(**response))
    planner = SimpleNamespace(
        router=SimpleNamespace(call=call), fast_model="", model="local", system_provider=""
    )
    monkeypatch.setattr(dialogs, "require_local_router", lambda *_: None)
    names = ("Save As...", "Import table...")
    if not ready:
        names = tuple(reversed(names))
    buttons = {chr(65 + idx): {"name": label} for idx, label in enumerate(names)}
    inputs = ("first.csv",)
    with pytest.raises(ValueError, match="unconfirmed table command"):
        dialogs._choose(planner, buttons, inputs, inputs if ready else (), "b.md", lambda: False)
    call.assert_called_once()


def test_new_authority_is_an_explicit_separate_instruction():
    for phrase in IMPORT_TABLES:
        job = desktop_request(_REQUEST.replace(IMPORT_TABLES[0], phrase))
        assert job and job.table_dialogs and job.instructions.endswith(phrase)
        assert job.conditions()["files"][0]["match_rows"] == {
            "sources": [2],
            "columns": ["ID", "Amount"],
        }
    ordinary = desktop_request(_REQUEST.replace(IMPORT_TABLES[0], ""))
    assert ordinary and not ordinary.table_dialogs
    for invalid in [
        _REQUEST.replace("a.csv", "a.xlsx"),
        _REQUEST.replace("b.md", "b.docx"),
        _REQUEST.replace(IMPORT_TABLES[0], IMPORT_TABLES[0] + "\n" + IMPORT_TABLES[1]),
        _REQUEST.replace("通过系统文件对话框", "不通过系统文件对话框"),
        _REQUEST.replace("另存为目标文件。", "读取其他文件。"),
        _REQUEST.split("逐行核对")[0],
        _REQUEST.replace("a.csv。", "a.csv、x.csv。"),
        _REQUEST.replace("a.csv", "z" * 50 + ".csv"),
        _REQUEST.replace("a.csv", "..\\a.csv"),
    ]:
        assert desktop_request(invalid) is None, invalid


@pytest.mark.parametrize(
    "data,extension",
    [
        (_SOURCE, ".csv"),
        (_TARGET, ".md"),
        (_SOURCE.replace(b",", b"\t"), ".tsv"),
        ("编号,城市\n012,上海\n".encode(), ".csv"),
    ],
)
def test_safe_literal_sources(data, extension):
    assert _literal_rows(data, extension)


@pytest.mark.parametrize(
    "cell",
    [
        "=2+3",
        '"+7"',
        "-x",
        "@user",
        "  =2",
        "＝4",
        "http://outside.test",
        "bad.example",
        "foo\\bar",
        "file:app",
        "ok\n",
        "a\u200bb",
        "",
        "5\t@cmd",
        "a" * 300,
    ],
)
def test_unused_columns_cannot_carry_active_or_ambiguous_data(cell):
    assert not _literal_rows(("Name,Extra\nok," + cell + "\n").encode(), ".csv")


@pytest.mark.parametrize(
    "data,extension",
    [
        (b"a,a\none,two\n", ".csv"),
        (b"A,B\n1,2,3\n", ".csv"),
        (b"A,B\n1,2\n", ".tsv"),
        (b"A,B\n1,2\n", ".xls"),
        (b"| A |\n| --- |\n| =4 |\n", ".md"),
        (b"| A |\n| --- |\n| 4 |\n[external](url)", ".md"),
        (b"| A |\n| --- |\n", ".md"),
        (b"X,Y\n1,\xff\n", ".csv"),
    ],
)
def test_source_is_one_bounded_table(data, extension):
    assert not _literal_rows(data, extension)


def test_loaded_table_inventory_must_be_complete_visible_and_unambiguous():
    ready = {"name": "No input files", "control_type": "Text"}
    first = dict(ready, name="已导入：a.csv")
    other = dict(ready, name="Loaded: b.csv")
    assert _loaded([ready], ())
    assert _loaded([first, other], ("b.csv", "a.csv"))
    for items in [
        [],
        [ready, first],
        [first, first],
        [first, other],
        [dict(first, offscreen=True)],
        [dict(first, name="Loaded: A.csv")],
        [dict(first, control_type="Edit")],
        [first, dict(other, is_password=True)],
    ]:
        assert not _loaded(items, ("a.csv",))
    button = {"control_type": "Button", "name": "Import table...", "automation_id": "7"}
    assert _commands(
        [button, dict(button, name="上传..."), dict(button, name="Save As…", enabled=False)]
    ) == {"A": button}
    for invalid in [
        [button, dict(button, automation_id="8")],
        [dict(button, is_password=True)],
        [dict(button, automation_id="")],
    ]:
        with pytest.raises(ValueError):
            _commands(invalid)


@pytest.fixture
def source(tmp_path):
    if sys.platform != "win32":
        pytest.skip("Windows paths and shared read handles")
    (tmp_path / "a.csv").write_bytes(_SOURCE)
    return TableSource(_OTHER, "Writer", tmp_path, "a.csv", hashlib.sha256(_SOURCE).hexdigest())


def test_import_holds_a_read_lease_and_rejects_aliases_or_changed_data(source):
    path = source.destination()
    with source.reading():
        assert path.read_bytes() == _SOURCE
        with pytest.raises(OSError):
            path.write_bytes(b"new")
        with pytest.raises(OSError):
            path.unlink()
    alias = path.parent / "copy.csv"
    alias.hardlink_to(path)
    with pytest.raises(ValueError):
        source.destination()
    alias.unlink()
    path.write_bytes(_SOURCE.replace(b"25", b"26"))
    with pytest.raises(ValueError):
        source.destination()
    path.write_bytes(b"A,B\n1,=2\n")
    with pytest.raises(ValueError):
        replace(source, digest=hashlib.sha256(path.read_bytes()).hexdigest()).destination()


@pytest.mark.parametrize("initial", ["a.csv", "b.csv", "full", ""])
def test_open_never_replaces_a_prefilled_name_and_rebinds_before_confirming(source, initial):
    dialog = (32770, _OTHER[1])
    if initial == "full":
        initial = str(source.destination())
    active = dialog
    value, button = Mock(), Mock()
    value.Value = initial
    value.SetValue.side_effect = lambda s: setattr(value, "Value", s)

    def return_owner():
        nonlocal active
        active = _OTHER

    button.Invoke.side_effect = return_owner
    read = Mock(return_value=_Panel(10, 11, value, button))
    success = _complete(source, dialog, read, lambda: active, lambda: True, lambda _: True)
    if initial:
        assert not success
        value.SetValue.assert_not_called()
        button.Invoke.assert_not_called()
    else:
        assert success and read.call_count == 2
        value.SetValue.assert_called_once_with(str(source.destination()))
        button.Invoke.assert_called_once_with()


@pytest.mark.skipif(sys.platform != "win32", reason="common dialog path and read handle")
@pytest.mark.parametrize(
    "fault",
    [
        "none",
        "wrong_file",
        "busy",
        "permission",
        "wrong_button",
        "bad_model",
        "swap_control",
        "lost_folder",
        "unrelated",
        "wrong_readback",
        "silent",
        "changed_input",
        "early_output",
        "aborted",
        "linked",
        "resume",
        "resume_refocus",
        "resume_empty",
        "resume_other",
        "resume_control",
        "resume_changed",
        "resume_linked",
        "resume_target",
        "resume_owner",
        "menu",
        "menu_other",
        "menu_format",
        "menu_wrong",
        "menu_early",
        "resume_menu",
        "resume_menu_change",
    ],
)
def test_import_must_follow_verified_boundary_and_a_fresh_model_choice(tmp_path, fault):
    import json

    from runtime.execution.suckers import computer_use_loop as loop
    from runtime.execution.suckers.computer_workflow_resume import DesktopCheckpoints, DesktopTurn
    from runtime.platform.models.llm import ModelResponse
    from tests.test_computer_desktop_request import _in_turn
    from tests.test_computer_window_planning import _window

    job = desktop_request(_REQUEST)
    assert job and job.table_dialogs
    windows = [_window("Intake", *_OWNER), _window("Writer", *_OTHER)]
    active = _OWNER
    multiple = "menu" in fault
    alter_other = False
    modal = None
    loaded = ""
    clicks = []
    opened = []
    writes = []
    prompts = []
    changed = False
    cancelled = False
    links = []
    src, dst = tmp_path / "a.csv", tmp_path / "b.md"

    class Router:
        def call(self, request):
            nonlocal changed, cancelled
            content = request.messages[-1].content
            if '"already_loaded"' in content:
                assert (
                    str(tmp_path) not in content
                    and "Private" not in content
                    and "Amount" not in content
                )
                state = json.loads(content)
                prompts.append(state)
                expected_buttons = {
                    "A": ["Save As...", "b.md"],
                    "B": ["Import table...", "a.csv"],
                }
                if multiple:
                    expected_buttons.update(
                        {"A": ["Export Markdown…", "*.md"], "C": ["Export CSV…", "*.csv"]}
                    )
                assert state["commands"] == expected_buttons
                if not state["missing_inputs"]:
                    assert state["already_loaded"] == ["a.csv"]
                    return ModelResponse(text="C" if fault == "menu_wrong" else "A")
                if fault == "wrong_button":
                    return ModelResponse(text="A")
                if fault == "bad_model":
                    return ModelResponse(text='{"action":"type","text":"other.csv"}')
                if fault == "aborted":
                    cancelled = True
                if fault == "changed_input":
                    src.write_bytes(_SOURCE + b"003,9\n")
                if fault == "early_output":
                    dst.write_bytes(_TARGET)
                if fault == "swap_control":
                    changed = True
                if fault == "unrelated":
                    windows[1]["pid"] += 1
                if fault == "linked":
                    links.append(tmp_path / "copy.csv")
                    links[-1].hardlink_to(src)
                return ModelResponse(text="B")
            if '"assignments"' in content:
                expected = json.loads(content)["output_type"]
                return ModelResponse(text="B" if expected == "MD" else "A")
            if "输入→输出" in request.messages[0].content:
                return ModelResponse(text="A -> B")
            if '"files"' in content:
                return ModelResponse(text='["a.csv","b.md"]')
            return ModelResponse(text='{"action":"click_element","element_id":2}')

    def observe():
        assert active in (_OWNER, _OTHER)
        if active == _OWNER:
            labels = ["Help", "Export a.csv…"]
        else:
            status = ("Loaded: " + loaded) if loaded else "No input files"
            labels = ["Save As...", "Import table...", "Private notes", status]
            if multiple:
                labels[0] = "Export Markdown…"
                altered = (
                    alter_other
                    or (fault == "menu_other" and len(prompts) > 1)
                    or (fault == "menu_early" and prompts)
                )
                labels[2] = "Export TSV…" if altered else "Export CSV…"
                if fault == "menu_format" and len(prompts) > 1:
                    labels.append("Export format: CSV")
            if fault == "busy" and not loaded:
                labels[3] = "Loaded: old.csv"
            if fault == "lost_folder" and loaded and len(prompts) > 1:
                labels[3] = "No input files"
        return "Observed controls", [
            dict(
                name=s,
                index=i,
                automation_id=str(i + int(changed) * 10),
                enabled=True,
                control_type="Text" if i >= 4 else "Button",
                center={"x": 20 * i, "y": 25},
            )
            for i, s in enumerate(labels, 1)
        ]

    def dispatch(action):
        nonlocal active, modal
        if action["action"] == "focus_window":
            assert action["query"] == f"win32:{_OTHER[0]}:{_OTHER[1]}"
            active = _OTHER
            return {"ok": True, "window": {"hwnd": active[0], "pid": active[1]}}
        assert action["action"] == "click"
        clicks.append((active, action["element_id"]))
        modal = active
        active = (32770, modal[1])
        return {"ok": True}

    def save(export, dialog, current, allowed, wait):
        nonlocal active
        assert current() == active == dialog and allowed()
        assert export.name == ("a.csv" if modal == _OWNER else "b.md")
        if modal == _OTHER:
            assert loaded == "a.csv" and opened == ["a.csv"]
        export.destination().write_bytes(_SOURCE if modal == _OWNER else _TARGET)
        writes.append(export.name)
        active = modal
        return True

    def load_one(table, dialog, current, allowed, wait):
        nonlocal active, loaded
        assert active == dialog == current() and allowed()
        assert table.name == "a.csv" and table.destination() == src
        opened.append(table.name)
        active = modal
        loaded = {"wrong_readback": "other.csv", "silent": ""}.get(fault, "a.csv")
        return fault != "wrong_file"

    planner = loop.ModelRouterVisionPlanner(
        router=Router(), window_enumerator=lambda: windows, grounding=lambda: ""
    )
    from runtime.execution.suckers.research_progress import research_progress_scope

    store = DesktopCheckpoints(planner)
    events = []

    def observe_progress(action, at_ms, counts):
        nonlocal cancelled
        if action == "desktop_imported":
            events.append(counts)
            if fault.startswith("resume"):
                cancelled = True

    def run(resume=False):
        turn = DesktopTurn(store, resume=resume)
        result = loop._run_computer_use_loop(
            job.instructions,
            planner,
            screenshot_dir=str(tmp_path / ".desktop-frames"),
            sandbox_dir=str(tmp_path),
            expected=job.conditions(),
            max_iterations=8,
            wait_between_ms=0,
            stop_on_error=True,
            uia_provider=observe,
            dispatch_action=dispatch,
            save_as=save,
            open_table=load_one,
            read_foreground=lambda: active,
            cancellation_check=lambda: cancelled,
            file_turn=turn,
            capture_screen=lambda **_: pytest.fail("no pixels or fallback"),
        )
        return turn.finish(result)

    with (
        _in_turn(
            tmp_path, _REQUEST if fault != "permission" else _REQUEST.replace(IMPORT_TABLES[0], "")
        ),
        research_progress_scope(observe_progress),
    ):
        result = run()
    if fault.startswith("resume"):
        assert events == [{"checked": 1, "files": 2, "imported": 1, "inputs": 1}]
        assert result["status"] == "cancelled" and result.get("resume") == "last", result
        assert writes == ["a.csv"] and opened == ["a.csv"] and not dst.exists()
        before = src.stat().st_mtime_ns
        cancelled = False
        if fault == "resume_empty":
            loaded = ""
        if fault == "resume_other":
            loaded = "old.csv"
        if fault == "resume_control":
            changed = True
        if fault == "resume_menu_change":
            alter_other = True
        if fault == "resume_changed":
            src.write_bytes(_SOURCE + b"003,9\n")
        if fault == "resume_linked":
            (tmp_path / "copy.csv").hardlink_to(src)
        if fault == "resume_target":
            dst.write_bytes(_TARGET)
        if fault == "resume_owner":
            windows[1]["pid"] += 1
        if fault == "resume_refocus":
            active = _OWNER
        with _in_turn(tmp_path, "继续并切回原窗口" if fault == "resume_refocus" else "继续"):
            result = run(True)
        if fault not in ("resume", "resume_refocus", "resume_menu"):
            assert not result.get("ok") and "resume" not in result
            assert len(clicks) == 2 and len(prompts) == 1, (result, clicks, prompts)
            assert writes == ["a.csv"] and opened == ["a.csv"]
            return
        assert result["resumed_files"] == 1
        assert src.stat().st_mtime_ns == before
    if fault in ("none", "resume", "resume_refocus", "menu", "resume_menu"):
        assert result["ok"] and writes == ["a.csv", "b.md"], (result.get("reason"), clicks, prompts)
        assert opened == ["a.csv"] and len(prompts) == 2
        assert clicks == [(_OWNER, 2), (_OTHER, 2), (_OTHER, 1)]
        assert result["verification"]["details"]["files"][1]["matched_rows"] == 2
    else:
        assert not result["ok"] and "b.md" not in writes, (result, clicks)
        assert len(clicks) <= 2 and not result.get("verification", {}).get("verified")
        if fault in (
            "wrong_readback",
            "wrong_file",
            "silent",
            "lost_folder",
            "menu_wrong",
            "menu_other",
            "menu_format",
        ):
            assert opened == ["a.csv"] and len(clicks) == 2, (result, clicks, prompts)
        else:
            assert not opened


@pytest.mark.parametrize("line", IMPORT_TABLES)
def test_dialog_instructions_are_bound_and_never_treated_as_an_extra_dependency(tmp_path, line):
    from types import SimpleNamespace

    from runtime.execution.suckers.computer_workflow import FileWorkflow
    from runtime.platform.models.llm import ModelResponse

    calls = []

    class Router:
        def call(self, request):
            calls.append(request.messages[-1].content)
            return ModelResponse(text="A -> B")

    job = desktop_request(
        "在 Windows 应用中创建文件：final.tsv、middle.md、first.csv。\n"
        "使用窗口「Intake」负责 CSV，「Writer」负责 MD 和 TSV。\n"
        "由 middle.md 制作 final.tsv。\n由 first.csv 制作 middle.md。\n"
        + line
        + "\n逐行核对：first.csv → middle.md，列为“ID”、“Amount”。"
        "\n逐行核对：middle.md → final.tsv，列为“ID”、“Amount”。"
    )
    assert job and job.table_dialogs
    flow = FileWorkflow.bind(job.conditions(), tmp_path)
    flow.plan(SimpleNamespace(router=Router(), model="local"), job.instructions, lambda: False)
    assert flow.goal.endswith(line) and flow.order == (3, 2, 1)
    assert flow.model_inputs == {1: {2}, 2: {3}, 3: set()}
    assert len(calls) == 1 and line not in calls[0] and "Intake" not in calls[0]


def test_dialog_step_budget_counts_fan_in_separately_and_remains_bounded():
    from runtime.execution.suckers.computer_workflow import default_step_limit

    # Three initial reports, each combination preserves all three.
    items = [{"path": f"start{i}.csv"} for i in range(3)]
    items.extend(
        {"path": f"target{i}.tsv", "match_rows": {"sources": [1, 2, 3], "columns": ["ID"]}}
        for i in range(8)
    )
    expected = {"kind": "files", "files": items}
    assert default_step_limit(expected) == 35
    assert default_step_limit(expected, _REQUEST) == 48
    items[-1]["match_rows"]["sources"] = list(range(2000))
    assert default_step_limit(expected, _REQUEST) == 48
    assert default_step_limit({"kind": "files", "files": [None, {}]}, _REQUEST) == 10
