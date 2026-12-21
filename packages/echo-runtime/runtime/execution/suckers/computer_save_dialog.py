"""Complete a newly opened common dialog for the current bound file only.

The model never provides paths, dialog controls, handles, or confirmation text.
This is deliberately limited to the Windows common file dialog. No global
keystrokes, clipboard, fuzzy matching, overwrite confirmation or retry.
"""

from __future__ import annotations

import os
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any, TypeVar

from .computer_table_source import TableSource, dialog_path

Window = tuple[int, int]
Foreground = Callable[[], Window | None]
Allowed = Callable[[], bool]
Wait = Callable[[float], bool]


@dataclass(frozen=True)
class Export:
    owner: Window
    title: str
    root: Path
    name: str

    def destination(self) -> Path:
        path = dialog_path(self.root, self.name)
        if os.path.lexists(path):
            raise ValueError("unavailable export target")
        return path


@dataclass(frozen=True)
class _Panel:
    edit: int
    save: int
    value: Any
    invoke: Any


def _controls(job: Export | TableSource, dialog: Window, uia: Any) -> _Panel:
    import win32con
    import win32gui as gui
    import win32process

    opening = isinstance(job, TableSource)
    owner, pid = job.owner
    hwnd, process = dialog
    identity = win32process.GetWindowThreadProcessId
    thread = identity(owner)
    if (
        not hwnd
        or hwnd == owner
        or process != pid
        or thread[1] != pid
        or identity(hwnd) != thread
        or gui.GetWindow(hwnd, win32con.GW_OWNER) != owner
        or gui.GetClassName(hwnd) != "#32770"
        or not gui.IsWindowVisible(hwnd)
        or not gui.IsWindowEnabled(hwnd)
        or not gui.IsWindowVisible(owner)
        or gui.IsWindowEnabled(owner)
        or gui.GetWindowText(owner) != job.title
        or gui.GetWindowText(hwnd) not in (("打开", "Open") if opening else ("另存为", "Save As"))
    ):
        raise ValueError("unexpected export owner")

    def control(child: int, kind: str, key: str) -> Any:
        field = uia.ControlFromHandle(child)
        if (
            identity(child) != thread
            or field.ProcessId != pid
            or field.NativeWindowHandle != child
            or field.AutomationId != key
            or field.ControlTypeName != kind
            or not field.IsEnabled
            or field.IsOffscreen
            or field.IsPassword
        ):
            raise ValueError("unexpected save control")
        return field

    edits: list[int] = []

    def collect(child: int, _: Any) -> bool:
        if gui.GetClassName(child) == "Edit" and gui.GetDlgCtrlID(child) in (1001, 1148):
            edits.append(child)
        return True

    gui.EnumChildWindows(hwnd, collect, None)
    if len(edits) != 1:
        raise ValueError("ambiguous file name field")
    edit = edits[0]
    parent = gui.GetParent(edit)
    if gui.GetClassName(parent) != "ComboBox":
        raise ValueError("unexpected file name host")
    key = str(gui.GetDlgCtrlID(edit))
    if key == "1148":
        # GetOpenFileNameW can expose the classic cmb13 (0x047c) hierarchy.
        # Require the entire direct dialog item, not any editable combo.
        host = gui.GetParent(parent)
        if (
            not opening
            or gui.GetClassName(host) != "ComboBoxEx32"
            or gui.GetParent(host) != hwnd
            or gui.GetDlgItem(hwnd, 1148) != host
            or gui.GetDlgCtrlID(host) != 1148
            or gui.GetDlgCtrlID(parent) != 1148
        ):
            raise ValueError("unexpected classic file name host")
        control(host, "PaneControl", key)
        control(parent, "ComboBoxControl", key)
    else:
        control(parent, "ComboBoxControl", "FileNameControlHost")
    value = control(edit, "EditControl", key).GetValuePattern()
    save = gui.GetDlgItem(hwnd, win32con.IDOK)
    if gui.GetParent(save) != hwnd or gui.GetClassName(save) != "Button" or value.IsReadOnly:
        raise ValueError("unexpected save buttons")
    button = control(save, "ButtonControl", "1")
    if button.Name not in (("打开", "打开(O)", "Open") if opening else ("保存", "保存(S)", "Save")):
        raise ValueError("unexpected dialog command")
    return _Panel(edit, save, value, button.GetInvokePattern())


def _complete(
    job: Export | TableSource,
    dialog: Window,
    inspect: Callable[[], _Panel],
    foreground: Foreground,
    allowed: Allowed,
    wait: Wait,
) -> bool:
    """Rebind both controls and recheck the exact value immediately before invoking."""
    if dialog[1] != job.owner[1] or job.owner == dialog or not allowed() or foreground() != dialog:
        return False
    target = str(job.destination())
    panel = inspect()
    # A named, single-output launcher can also open a fresh empty
    # filename field. Never replace a different suggestion or a value
    # changed while rechecking the window and task prerequisites.
    initial = panel.value.Value
    if (
        initial not in (("", job.name) if isinstance(job, Export) else ("",))
        or not allowed()
        or foreground() != dialog
        or panel.value.Value != initial
        or str(job.destination()) != target
    ):
        return False
    panel.value.SetValue(target)
    if not wait(0.1) or foreground() != dialog or not allowed():
        return False
    live = inspect()
    if (
        (live.edit, live.save) != (panel.edit, panel.save)
        or not allowed()
        or str(job.destination()) != target
        or live.value.Value != target
        or foreground() != dialog
    ):
        return False
    live.invoke.Invoke()
    for _ in range(40):
        if not wait(0.05):
            return False
        current = foreground()
        if current == job.owner:
            return True
        if current not in (None, dialog):
            break
    return False


def _complete_dialog(
    job: Export | TableSource,
    dialog: Window,
    foreground: Foreground,
    allowed: Allowed,
    wait: Wait,
) -> bool:
    """Keep the dialog and its text out of screenshots, logs and model context."""
    import uiautomation as uia
    import win32gui

    with uia.UIAutomationInitializerInThread():
        return (
            _complete(job, dialog, lambda: _controls(job, dialog, uia), foreground, allowed, wait)
            and not win32gui.IsWindowVisible(dialog[0])
            and bool(win32gui.IsWindowEnabled(job.owner[0]))
        )


def complete_save_as(
    job: Export,
    dialog: Window,
    foreground: Foreground,
    allowed: Allowed,
    wait: Wait,
) -> bool:
    return isinstance(job, Export) and _complete_dialog(job, dialog, foreground, allowed, wait)


def complete_table_open(
    job: TableSource,
    dialog: Window,
    foreground: Foreground,
    allowed: Allowed,
    wait: Wait,
) -> bool:
    return isinstance(job, TableSource) and _complete_dialog(job, dialog, foreground, allowed, wait)


SaveAs = Callable[[Export, Window, Foreground, Allowed, Wait], bool]
OpenTable = Callable[[TableSource, Window, Foreground, Allowed, Wait], bool]
_Job = TypeVar("_Job", Export, TableSource)


def finish_launcher(
    job: _Job,
    save: Callable[[_Job, Window, Foreground, Allowed, Wait], bool],
    foreground: Foreground,
    allowed: Allowed,
    wait: Wait,
) -> bool | None:
    """Consume the launch once. Staying in the owner allows its normal inline panel."""
    current = foreground()
    for _ in range(10):
        if current != job.owner:
            break
        if not wait(0.05):
            return False
        current = foreground()
    if current == job.owner:
        return None
    if current is None or current[1] != job.owner[1] or not allowed():
        return False
    return save(job, current, foreground, allowed, wait)
