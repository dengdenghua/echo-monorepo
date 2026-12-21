"""A native confirmation consumes a single verified launcher, never a guessed dialog."""

from __future__ import annotations

import sys
from dataclasses import replace
from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from runtime.execution.misc.computer_evidence import automation_stop, stop_message
from runtime.execution.suckers.computer_save_dialog import (
    Export,
    _complete,
    _Panel,
    finish_launcher,
)

_OWNER = (320, 4)
_DIALOG = (888, 4)


@pytest.fixture
def job(tmp_path):
    return Export(_OWNER, "Publisher", tmp_path, "North-197.csv")


@pytest.mark.skipif(sys.platform != "win32", reason="local Windows drives only")
def test_native_file_must_be_fresh_and_inside_approved_local_folder(job):
    path = job.destination()
    assert path == job.root / job.name
    path.write_bytes(b"keep")
    with pytest.raises(ValueError):
        job.destination()
    assert path.read_bytes() == b"keep"
    root = job.root / "%USERPROFILE%"
    root.mkdir()
    with pytest.raises(ValueError):
        replace(job, root=root).destination()


@pytest.mark.parametrize(
    "name",
    [
        "../new.csv",
        "C:other.txt",
        "NUL.csv",
        "image.png.exe",
        "name.txt:stream",
        "*",
        "a\n.md",
        ".x",
    ],
)
def test_reject_unbound_filename(job, name):
    with pytest.raises(ValueError):
        replace(job, name=name).destination()


def test_inline_panel_keeps_ordinary_loop_and_other_processes_get_no_input(job):
    action = Mock()
    for current, expected in ((_OWNER, None), (None, False), ((31, 3), False)):
        assert (
            finish_launcher(job, action, Mock(return_value=current), lambda: True, lambda _: True)
            is expected
        )
    assert not finish_launcher(job, action, lambda: _OWNER, lambda: True, lambda _: False)
    assert not finish_launcher(job, action, lambda: _DIALOG, lambda: False, lambda _: True)
    action.assert_not_called()


@pytest.mark.parametrize(
    "change",
    [
        "none",
        "blank",
        "space",
        "not_readable",
        "during_authorization",
        "wrong_name",
        "late_change",
        "new_field",
        "new_button",
        "revoked",
        "cancelled",
        "other_window",
        "overwrite",
        "occupied",
        "rejected_edit",
        "wrong_app",
        "still_open",
    ],
)
def test_reinspect_before_invoke_and_never_accept_ambiguous_confirmation(monkeypatch, job, change):
    target = str(job.root / job.name)
    destination = Mock(return_value=target)
    if change == "occupied":
        destination.side_effect = [target, target, ValueError("target occupied")]
    monkeypatch.setattr(Export, "destination", destination)
    value = SimpleNamespace(
        Value={
            "wrong_name": "Other.csv",
            "not_readable": None,
            "blank": "",
            "space": " ",
            "during_authorization": "",
        }.get(change, job.name)
    )
    written = []
    invoked = []
    active = (999, 81) if change == "wrong_app" else _DIALOG

    def set_value(text):
        nonlocal active
        written.append(text)
        if change != "rejected_edit":
            value.Value = text
        if change == "other_window":
            active = (650, 24)

    def invoke():
        nonlocal active
        invoked.append(True)
        active = {"overwrite": (321, 4), "still_open": _DIALOG}.get(change, _OWNER)

    def inspect():
        if written and change == "late_change":
            value.Value += ".tmp"
        return _Panel(
            43 if written and change == "new_field" else 42,
            33 if written and change == "new_button" else 32,
            value,
            SimpleNamespace(Invoke=invoke),
        )

    value.SetValue = set_value

    checks = []

    def allowed():
        checks.append(True)
        if len(checks) == 2 and change == "during_authorization":
            value.Value = job.name
        return not written or change != "revoked"

    def run():
        return _complete(
            job,
            _DIALOG,
            inspect,
            lambda: active,
            allowed,
            lambda _: change != "cancelled",
        )

    if change == "occupied":
        with pytest.raises(ValueError):
            run()
    else:
        assert run() is (change in ("none", "blank"))
    assert written == (
        []
        if change in ("wrong_name", "wrong_app", "space", "not_readable", "during_authorization")
        else [target]
    )
    assert len(invoked) == int(change in ("none", "blank", "overwrite", "still_open"))


def test_dialog_failure_is_a_user_visible_stop():
    receipt = {"status": "needs_user_takeover", "reason": "error: unverified save dialog"}
    stop = automation_stop("computer_use_loop", receipt)
    assert stop == ("needs_user_takeover", "unverified save dialog")
    assert "另存为" in stop_message(*stop, chinese=True)
    assert "Save As" in stop_message(*stop, chinese=False)


@pytest.mark.parametrize(
    "change", ["ok", "occupied", "moved", "unexpected", "closed", "no_file", "bad_table"]
)
def test_only_consume_a_modal_from_a_bound_launcher_once(tmp_path, change):
    from runtime.execution.suckers import computer_use_loop as loop
    from runtime.execution.suckers.computer_workflow_resume import DesktopCheckpoints, DesktopTurn
    from runtime.platform.models.llm import ModelResponse
    from tests.test_computer_desktop_request import _BODY, _CONDITIONS, _in_turn
    from tests.test_computer_window_planning import _window

    windows = [_window("Intake", *_OWNER), _window("Writer", 224, 83)]
    src = "a.csv" if change == "bad_table" else "a.txt"
    body = _BODY.replace("a.txt", src).replace("TXT", "CSV" if change == "bad_table" else "TXT")
    conditions = _CONDITIONS
    if change == "bad_table":
        conditions = {
            "kind": "files",
            "files": [
                {"path": "b.md", "match_rows": {"sources": [2], "columns": ["ID", "Amount"]}},
                {"path": src},
            ],
        }
    active = _OWNER
    clicked = []
    uses = []
    planned = []

    class Router:
        def call(self, request):
            planned.append(True)
            return ModelResponse(
                text=f'["{src}","b.md"]'
                if len(planned) == 1
                else '{"action":"click_element","element_id":2}'
            )

    def controls():
        assert active == _OWNER
        return "Available controls", [
            {"index": i, "control_type": "Button", "name": text, "center": {"x": 20 * i, "y": 25}}
            for i, text in enumerate(["Help", f"Export {src}…", "Preview"], 1)
        ]

    def click(action):
        nonlocal active
        assert action["action"] == "click"
        clicked.append(action)
        active = (234, 17) if change == "unexpected" else _DIALOG
        if change == "occupied":
            (tmp_path / "b.md").write_text("unexpected")
        if change == "moved":
            windows[1]["pid"] += 3
        return {"ok": True}

    def save(export, dialog, current, allowed, wait):
        nonlocal active
        assert export == Export(_OWNER, "Intake", tmp_path, src)
        assert dialog == current() == _DIALOG and allowed()
        uses.append(export.name)
        active = _OWNER
        if change == "closed":
            return False
        if change == "ok":
            (tmp_path / export.name).write_text("output")
        if change == "bad_table":
            (tmp_path / export.name).write_text("Other,Amount\n01,27\n")
        return True

    planner = loop.ModelRouterVisionPlanner(
        router=Router(), window_enumerator=lambda: windows, grounding=lambda: ""
    )
    prompt = f"在 Windows 应用中创建文件：b.md、{src}。\n{body}"
    if change == "bad_table":
        prompt += "\n逐行核对：a.csv → b.md，列为“ID”、“Amount”。"
    with _in_turn(tmp_path, prompt):
        result = loop._run_computer_use_loop(
            body,
            planner,
            screenshot_dir=str(tmp_path / ".desktop-frames"),
            sandbox_dir=str(tmp_path),
            expected=conditions,
            max_iterations=1 if change == "ok" else 3,
            wait_between_ms=0,
            stop_on_error=True,
            uia_provider=controls,
            read_foreground=lambda: active,
            dispatch_action=click,
            save_as=save,
            file_turn=DesktopTurn(DesktopCheckpoints(planner)),
            capture_screen=lambda **_: pytest.fail("must not capture a dialog"),
        )
    assert len(clicked) == 1, (result.get("reason"), len(planned))
    assert uses == ([src] if change in ("ok", "closed", "no_file", "bad_table") else [])
    if change == "bad_table":
        assert automation_stop("computer_use_loop", result) == (
            "needs_user_takeover",
            "row_evidence_invalid",
        ), result
        assert not (tmp_path / "b.md").exists() and not result.get("ok")
    elif change == "ok":
        assert (tmp_path / "a.txt").read_text() == "output"
        assert result["status"] == "max_iterations", result
    else:
        assert result["status"] == "needs_user_takeover", result
        assert result["reason"] == "error: unverified save dialog"


@pytest.mark.parametrize(
    "variant",
    [
        "classic",
        "modern",
        "duplicate",
        "disabled",
        "hidden",
        "masked",
        "search",
        "legacy_save",
        "wrong_host",
        "wrong_item",
        "wrong_parent",
        "foreign_thread",
        "wrong_control",
        "button",
        "missing",
        "wrong_owner",
        "mixed",
        "locked",
    ],
)
def test_filename_requires_exact_uia_and_native_control_lineage(monkeypatch, job, variant):
    from runtime.execution.suckers.computer_save_dialog import _controls
    from runtime.execution.suckers.computer_table_source import TableSource

    owner, pid = _OWNER
    hwnd, _ = _DIALOG
    legacy = variant != "modern"
    opening = variant != "legacy_save"
    source = TableSource(job.owner, job.title, job.root, job.name, "e" * 64) if opening else job
    field = 1148 if legacy else 1001
    ids = {
        10: field,
        11: 1148,
        12: 1148,
        13: 1,
        14: 1001 if variant == "mixed" else 1148,
        15: 41477,
    }
    classes = {
        hwnd: "#32770",
        10: "Edit",
        11: "ComboBox",
        12: "ComboBoxEx32",
        13: "Button",
        14: "Edit",
        15: "Edit",
    }
    parents = {10: 11, 11: 12, 12: hwnd, 13: hwnd}
    children = [10, 11, 12, 13, 15]
    if variant in ("duplicate", "mixed"):
        children.append(14)
    if variant == "missing":
        children.remove(10)
    if variant == "wrong_host":
        classes[12] = "ComboBox"
    if variant == "wrong_parent":
        parents[12] = owner
    labels = {hwnd: "Open" if opening else "Save As", owner: job.title}
    gui = SimpleNamespace(
        GetWindow=lambda *_: owner if variant != "wrong_owner" else 999,
        GetClassName=classes.__getitem__,
        IsWindowVisible=lambda _: True,
        IsWindowEnabled=lambda h: h != owner,
        GetWindowText=labels.__getitem__,
        GetDlgCtrlID=ids.__getitem__,
        EnumChildWindows=lambda _, fn, ctx: [fn(n, ctx) for n in children],
        GetParent=parents.__getitem__,
        GetDlgItem=lambda _, k: 13 if k == 1 else 0 if variant == "wrong_item" else 12,
    )
    monkeypatch.setitem(sys.modules, "win32gui", gui)
    monkeypatch.setitem(sys.modules, "win32con", SimpleNamespace(IDOK=1, GW_OWNER=4))
    monkeypatch.setitem(
        sys.modules,
        "win32process",
        SimpleNamespace(
            GetWindowThreadProcessId=lambda h: (
                33 if h == 10 and variant == "foreign_thread" else 2,
                pid,
            )
        ),
    )

    def control(h):
        kinds = {10: "Edit", 11: "ComboBox", 12: "Pane", 13: "Button"}
        key = "FileNameControlHost" if not legacy and h == 11 else str(ids[h])
        return SimpleNamespace(
            ProcessId=pid,
            NativeWindowHandle=h,
            ControlTypeName=(
                kinds[h] + "Control" if variant != "wrong_control" else "CustomControl"
            ),
            AutomationId="Search" if h == 11 and variant == "search" else key,
            IsEnabled=variant != "disabled",
            IsOffscreen=variant == "hidden",
            IsPassword=variant == "masked",
            GetValuePattern=lambda: SimpleNamespace(IsReadOnly=variant == "locked"),
            Name="Cancel" if variant == "button" else "Open" if opening else "Save",
            GetInvokePattern=lambda: None,
        )

    uia = SimpleNamespace(ControlFromHandle=control)
    if variant in ("classic", "modern"):
        panel = _controls(source, _DIALOG, uia)
        assert (panel.edit, panel.save) == (10, 13)
    else:
        with pytest.raises(ValueError):
            _controls(source, _DIALOG, uia)
