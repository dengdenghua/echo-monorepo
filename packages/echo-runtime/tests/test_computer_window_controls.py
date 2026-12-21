"""Survey reads must be complete, bounded and anchored to the approved HWND."""

from types import SimpleNamespace

import pytest

from runtime.execution.suckers import computer_uia_skills as api
from runtime.execution.suckers.computer_window_controls import _visible_commands, window_commands


class _Control:
    IsOffscreen = False
    IsPassword = False
    ProcessId = 8
    NativeWindowHandle = 23
    IsEnabled = True
    BoundingRectangle = (10, 12, 74, 32)
    AutomationId = "45"

    def __init__(self, kind="Window", *children, name=None):
        self.ControlTypeName = kind + "Control"
        self.children = children
        self.name = name
        self.reads = 0

    def GetChildren(self):  # noqa: N802 - UI Automation API
        return self.children

    @property
    def Name(self):  # noqa: N802 - UI Automation API
        self.reads += 1
        assert self.name is not None, "unauthorized control name"
        return self.name


def test_duplicate_beyond_display_limit_cannot_go_unnoticed():
    commands = [_Control("Button", name="Export " + str(i)) for i in range(42)]
    extra = _Control("Button", name="Export 1")
    doc, edit = _Control("Document"), _Control("Edit")
    status = _Control("Text", name="Export format: TSV")
    root = _Control("Window", doc, edit, status, *commands, _Control("Pane", extra))
    result = _visible_commands(root, (23, 8), tables=False)
    assert len(result) == 43 and [x["index"] for x in result if x["name"] == "Export 1"] == [2, 43]
    assert all(x["control_type"] == "Button" for x in result)
    assert result[0]["center"] == {"x": 42, "y": 22}
    assert not status.reads
    assert _visible_commands(root, (23, 8), tables=True)[0]["name"] == "Export format: TSV"
    assert not any(c.reads for c in (root, doc, edit))


@pytest.mark.parametrize(
    "fault",
    [
        "window",
        "pid",
        "child_pid",
        "private",
        "missing_flag",
        "unknown_offscreen",
        "partial",
        "enumeration",
        "deep",
        "too_many",
        "geometry",
        "foreign",
        "late_foreign",
    ],
)
def test_unread_branch_or_unstable_window_cancels_entire_snapshot(monkeypatch, fault):
    button = _Control("Button", name="Export report.md")
    secret = _Control("Edit")
    root = _Control("Window", button, secret)
    if fault == "window":
        root.NativeWindowHandle += 1
    if fault == "pid":
        root.ProcessId += 1
    if fault == "child_pid":
        secret.ProcessId += 1
    if fault == "private":
        secret.IsPassword = True
    if fault == "missing_flag":
        secret.IsPassword = None
    if fault == "unknown_offscreen":
        secret.IsOffscreen = None
    if fault == "partial":
        secret.children = None
    if fault == "enumeration":

        def fail():
            raise RuntimeError("UIA disconnected")

        secret.GetChildren = fail
    if fault == "deep":
        secret.children = [secret]
    if fault == "too_many":
        secret.children = [_Control("Pane")] * 320
    if fault == "geometry":
        button.BoundingRectangle = None
    calls = []
    api_obj = SimpleNamespace(ControlFromHandle=lambda hwnd: calls.append(hwnd) or root)
    monkeypatch.setattr(api, "_check_uia", lambda: None)
    monkeypatch.setattr(api, "uiautomation", api_obj)
    first = (13, 13) if fault == "foreign" else (23, 8)
    last = (21, 21) if fault == "late_foreign" else (23, 8)
    seq = iter([first, last])
    assert window_commands((23, 8), lambda: next(seq), tables=False) == ("", [])
    assert calls == ([] if fault == "foreign" else [23])
    assert secret.reads == 0
