"""Create an opt-in, isolated WPS presentation from confirmed workbook rows."""

from __future__ import annotations

import contextlib
import sys
from pathlib import Path
from typing import Any

from .office_metadata import finalize_generated
from .research_contract import Finding, Inquiry, ResearchStop, RunLog
from .research_delivery import DECK, Delivery
from .windows_presentation_layout import HEIGHT, WIDTH, Block, layout

_APP = "KWPP.Application"


def require_presentation() -> None:
    if sys.platform != "win32":
        raise ResearchStop("windows_office_unavailable", "error")
    import winreg

    try:
        with winreg.OpenKey(winreg.HKEY_CLASSES_ROOT, _APP + r"\CLSID") as key:
            clsid = winreg.QueryValueEx(key, "")[0]
        for view in (winreg.KEY_WOW64_32KEY, winreg.KEY_WOW64_64KEY):
            with (
                contextlib.suppress(OSError),
                winreg.OpenKey(
                    winreg.HKEY_CLASSES_ROOT,
                    "CLSID\\" + clsid + r"\LocalServer32",
                    0,
                    winreg.KEY_READ | view,
                ) as key,
            ):
                path = str(winreg.QueryValueEx(key, "")[0]).casefold()
                if "\\wpp.exe" in path or ("\\wps.exe" in path and "/wpp" in path.split()):
                    return
    except OSError:  # noqa: BLE001 — probe failure raises ResearchStop below
        pass
    raise ResearchStop("requested_office_not_installed", "needs_user_takeover")


def _owner(path: Path) -> int:
    """Identify the application holding this new blank file. No shutdown calls.

    The WPS presentation server does not implement Application.HWND in
    some versions. Ask Restart Manager about only our freshly saved file.
    https://learn.microsoft.com/windows/win32/api/restartmanager/nf-restartmanager-rmgetlist
    """
    import ctypes
    from ctypes import wintypes as w

    import win32api
    import win32process

    class Process(ctypes.Structure):
        _fields_ = [("pid", w.DWORD), ("started", w.FILETIME)]

    class Record(ctypes.Structure):
        _fields_ = [
            ("process", Process),
            ("name", w.WCHAR * 256),
            ("service", w.WCHAR * 64),
            ("kind", ctypes.c_int),
            ("status", w.ULONG),
            ("session", w.DWORD),
            ("restartable", w.BOOL),
        ]

    def check(code: int) -> None:
        if code:
            raise ResearchStop("office_owner_unavailable", "needs_user_takeover")

    if not path.is_file() or path.is_symlink():
        raise ResearchStop("office_ownership_changed", "needs_user_takeover")
    rm = ctypes.WinDLL("rstrtmgr", winmode=0x800)  # LOAD_LIBRARY_SEARCH_SYSTEM32
    count, needed, reasons = w.UINT(8), w.UINT(), w.DWORD()
    sid = w.DWORD()
    check(rm.RmStartSession(ctypes.byref(sid), 0, ctypes.create_unicode_buffer(33)))
    try:
        check(rm.RmRegisterResources(sid, 1, (w.LPCWSTR * 1)(str(path)), 0, None, 0, None))
        records = (Record * count.value)()
        check(
            rm.RmGetList(
                sid, ctypes.byref(needed), ctypes.byref(count), records, ctypes.byref(reasons)
            )
        )
        if count.value != 1:
            raise ResearchStop("office_instance_not_private", "needs_user_takeover")
        pid = int(records[0].process.pid)
    finally:
        rm.RmEndSession(sid)
    handle = win32api.OpenProcess(0x0410, False, pid)
    try:
        if Path(win32process.GetModuleFileNameEx(handle, 0)).name.casefold() != "wpp.exe":
            raise ResearchStop("office_instance_not_private", "needs_user_takeover")
    finally:
        handle.Close()
    return pid


def _color(rgb: str) -> int:
    return int.from_bytes(bytes.fromhex(rgb), "little")


def _check_text_extent(span: Any, box: Block) -> None:
    """Check actual WPS line wrapping before finalizing a source table.

    WPS can include trailing whitespace in its bounds during layout. The grid
    reserves an 18 pt intercolumn gutter and 3 pt between row text frames.
    """
    left, top = span.BoundLeft, span.BoundTop
    width, height = span.BoundWidth, span.BoundHeight
    if not (
        width > 0
        and height > 0
        and left >= box.x - 4
        and left + width <= box.x + box.w + 4
        and top >= box.y - 1
        and top + height <= box.y + box.h + 1
    ):
        raise ResearchStop("presentation_text_overflow", "needs_user_takeover")


def _render(slide: Any, box: Block, *, check_extent: bool = False) -> None:
    if not box.text:
        shape = slide.Shapes.AddShape(1, box.x, box.y, box.w, box.h)
        shape.Line.Visible = 0
        shape.Fill.Solid()
        shape.Fill.ForeColor.RGB = _color(box.color)
        return
    shape = slide.Shapes.AddTextbox(1, box.x, box.y, box.w, box.h)
    shape.Line.Visible = 0
    shape.Fill.Visible = 0
    frame = shape.TextFrame
    frame.AutoSize = 0
    frame.WordWrap = -1
    frame.MarginTop = frame.MarginBottom = frame.MarginLeft = frame.MarginRight = 0
    frame.VerticalAnchor = 3
    span = frame.TextRange
    span.Text = box.text
    font = span.Font
    font.Name = "Segoe UI"
    font.NameFarEast = "微软雅黑"
    font.Size = box.size
    font.Bold = -1 if box.bold else 0
    font.Color.RGB = _color(box.color)
    span.ParagraphFormat.Alignment = 3 if box.right else 1
    if check_extent:
        _check_text_extent(span, box)


def write_presentation(
    directory: Path,
    rows: list[Finding],
    plan: Inquiry,
    digest: str,
    delivery: Delivery,
    log: RunLog,
) -> None:
    import pythoncom
    import pywintypes
    import win32process
    from win32com.client import dynamic

    log.gate()
    path = directory / DECK
    if path.exists() or path.is_symlink():
        raise ResearchStop("output_already_exists", "error")
    pages = layout(plan, rows, digest, delivery)
    existing = set(win32process.EnumProcesses())
    app = dynamic.Dispatch(
        pythoncom.CoCreateInstance(
            pywintypes.IID(_APP), None, pythoncom.CLSCTX_LOCAL_SERVER, pythoncom.IID_IDispatch
        )
    )
    decks = app.Presentations
    if app.Visible or app.Windows.Count or decks.Count:
        raise ResearchStop("office_instance_busy", "needs_user_takeover")
    doc = decks.Add(False)

    def guard() -> None:
        log.gate()
        if app.Visible or app.Windows.Count or decks.Count != 1:
            raise ResearchStop("office_ownership_changed", "needs_user_takeover")

    try:
        guard()
        doc.PageSetup.SlideWidth = WIDTH
        doc.PageSetup.SlideHeight = HEIGHT
        doc.Slides.Add(1, 12)  # ppLayoutBlank
        doc.SaveAs(str(path), 24)  # ppSaveAsOpenXMLPresentation
        pid = _owner(path)
        if pid in existing:
            raise ResearchStop("office_instance_not_private", "needs_user_takeover")
        log.add("start_slides", application=_APP, pid=pid, version=str(app.Version))
        for index, blocks in enumerate(pages, 1):
            guard()
            slide = doc.Slides.Item(1) if index == 1 else doc.Slides.Add(index, 12)
            for box in blocks:
                log.gate()
                _render(slide, box, check_extent=delivery.source_grid)
        guard()
        if _owner(path) != pid or Path(doc.FullName) != path:
            raise ResearchStop("office_ownership_changed", "needs_user_takeover")
        doc.Save()
        guard()
        log.add("save_slides", pages=len(pages))
    finally:
        # WPS may exit immediately when its last presentation closes. Never
        # issue an application-wide Quit or close another user's document.
        if not app.Visible and not app.Windows.Count:
            doc.Saved = True
            doc.Close()
    log.gate()
    finalize_generated(path)
