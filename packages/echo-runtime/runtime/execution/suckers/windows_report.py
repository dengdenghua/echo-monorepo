"""Isolated Windows spreadsheet → word processor → PDF transfer.

Only files produced by this run are opened. COM activation creates a hidden
instance. Do not attach to ROT, send global input or touch a user's session.
"""

from __future__ import annotations

import contextlib
import os
import re
import sys
import tempfile
import threading
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import replace
from decimal import Decimal
from pathlib import Path
from typing import Any

from runtime.safety.auth.path_guard import check_path

from .office_checkpoint import OfficeCheckpoint, office_binding
from .office_metadata import finalize_generated, verify_properties
from .research_contract import (
    Finding,
    Inquiry,
    ResearchStop,
    RunLog,
    aggregate,
    metadata_headers,
    table_row,
    validate_findings,
)
from .research_delivery import DECK, SLIDES_FIRST, STANDARD, Delivery, printable_cell
from .research_predicates import CELL_NUMBER
from .shortlist_evidence import describe_notes, note_sentence
from .windows_report_check import (
    DOCUMENT,
    PDF,
    SHEET,
    GroupSheet,
    calculation_sheet,
    check_sheet,
    excel_text,
    file_digest,
    gap_cells,
    matrix,
    seal,
    sheet_columns,
    summary_formula,
    verify_office_prefix,
    verify_report,
)

_APPS = {
    "wps": ("KET.Application", "KWPS.Application"),
    "office": ("Excel.Application", "Word.Application"),
}
_WRITER = threading.Lock()
_NAVY = 0x593619
_TEAL = 0x746A06
_PALE = 0xF5F6E9


def destination(sandbox: str | None, folder: str) -> Path:
    if (
        not sandbox
        or not isinstance(folder, str)
        or not re.fullmatch(r"[\w][\w -]{0,55}", folder)
        or folder.endswith(" ")
        or re.fullmatch(r"con|prn|aux|nul|com\d|lpt\d", folder, re.I)
    ):
        raise ResearchStop("approved_directory_required", "error")
    root = Path(sandbox).resolve(strict=True)
    path = root / folder
    check = check_path(path, sandbox_dir=root)
    if not root.is_dir() or not check.allow or not check.resolved or Path(check.resolved) != path:
        raise ResearchStop("report_path_blocked", "error")
    if path.exists() or path.is_symlink():
        raise ResearchStop("output_already_exists", "error")
    return path


def require_office(engine: str) -> None:
    if sys.platform != "win32" or not isinstance(engine, str) or engine not in _APPS:
        raise ResearchStop("windows_office_unavailable", "error")
    try:
        import importlib.util
        import winreg

        for package in ("pythoncom", "win32com", "win32process", "pypdf"):
            if importlib.util.find_spec(package) is None:
                raise ResearchStop("office_dependencies_unavailable", "error")
        for prog in _APPS[engine]:
            with winreg.OpenKey(winreg.HKEY_CLASSES_ROOT, prog + r"\CLSID") as key:
                clsid = winreg.QueryValueEx(key, "")[0]
            # Some Office-compatible suites register the Microsoft aliases.
            # Do not silently switch the explicitly requested application.
            paths = []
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
                    paths.append(str(winreg.QueryValueEx(key, "")[0]).casefold())
            names = ("wps.exe", "et.exe") if engine == "wps" else ("winword.exe", "excel.exe")
            if not any(any("\\" + name in path for name in names) for path in paths):
                raise ResearchStop("requested_office_not_installed", "error")
    except (ImportError, OSError) as exc:
        raise ResearchStop("windows_office_unavailable", "error") from exc


def _owner(app: Any, doc: Any, sheet: bool) -> int:
    import win32process

    hwnd = app.Hwnd if sheet else doc.ActiveWindow.Hwnd
    return int(win32process.GetWindowThreadProcessId(int(hwnd))[1])


@contextmanager
def _private_app(engine: str, sheet: bool, log: RunLog) -> Iterator[tuple[Any, Any, int]]:
    import pythoncom
    import pywintypes
    import win32process
    from win32com.client import dynamic

    prog = _APPS[engine][0 if sheet else 1]
    log.gate()
    existing = set(win32process.EnumProcesses())
    obj = pythoncom.CoCreateInstance(
        pywintypes.IID(prog), None, pythoncom.CLSCTX_LOCAL_SERVER, pythoncom.IID_IDispatch
    )
    app = dynamic.Dispatch(obj)
    del obj
    docs = app.Workbooks if sheet else app.Documents
    if app.Visible or docs.Count or app.Windows.Count:
        raise ResearchStop("office_instance_busy", "needs_user_takeover")
    owned = False
    doc = None
    try:
        # Word exposes the handle on Document.ActiveWindow only. Create one
        # blank document, verify its PID before writing, and close only our own.
        doc = docs.Add()
        pid = _owner(app, doc, sheet)
        if not pid or pid in existing or docs.Count != 1 or app.Visible:
            raise ResearchStop("office_instance_not_private", "needs_user_takeover")
        owned = True
        log.add(
            "start_spreadsheet" if sheet else "start_writer",
            application=prog,
            version=str(app.Version),
            pid=pid,
        )
        log.gate()
        yield app, doc, pid
    finally:
        if doc is not None and not app.Visible and docs.Count:
            with contextlib.suppress(Exception):
                doc.Close(False)
        if owned and not app.Visible and not docs.Count:
            app.Quit()


def _guard(app: Any, doc: Any, pid: int, sheet: bool, log: RunLog) -> None:
    log.gate()
    docs = app.Workbooks if sheet else app.Documents
    if app.Visible or docs.Count != 1 or _owner(app, doc, sheet) != pid:
        raise ResearchStop("office_ownership_changed", "needs_user_takeover")


def _properties(doc: Any) -> None:
    for index, value in ((3, "Echo"), (7, "Echo")):
        with contextlib.suppress(Exception):
            doc.BuiltInDocumentProperties.Item(index).Value = value


def _group_inputs(sheet: Any, ledger: GroupSheet) -> None:
    """Write original strings as text, with checked numeric values for formulas."""
    cells = sheet.Range(ledger.address)
    cells.NumberFormat = "@"
    cells.VerticalAlignment = -4108
    cells.RowHeight = 24
    cells.WrapText = True
    head = sheet.Range(f"A{ledger.start}:E{ledger.start}")
    head.Interior.Color = _NAVY
    head.Font.Bold = True
    head.Font.Color = 0xFFFFFF
    head.RowHeight = 28
    sheet.Range(f"E{ledger.start + 1}:E{ledger.end}").NumberFormat = "General"
    cells.Value = tuple(
        tuple(float(v) if isinstance(v, Decimal) else v for v in entry) for entry in ledger.entries
    )
    sheet.Range(f"B{ledger.start + 1}:D{ledger.end}").Rows.AutoFit()
    for ref, (formula, _) in ledger.formulas.items():
        cell = sheet.Range(ref)
        cell.NumberFormat = "General"
        cell.Formula = "=" + formula
        cell.Font.Bold = True
        cell.Font.Color = _TEAL


def _match_group_values(sheet: Any, ledger: GroupSheet) -> None:
    for ref, (_, result) in ledger.formulas.items():
        value = sheet.Range(ref).Value
        if type(value) not in (int, float) or Decimal(str(value)) != result:
            raise ResearchStop("calculation_mismatch", "verification_failed")
    grid = sheet.Range(ledger.address).Value
    for actual, expected in zip(grid, ledger.entries, strict=True):
        for value, original in zip(actual, expected, strict=True):
            if isinstance(original, Decimal) and type(value) in (int, float):
                value = Decimal(str(value))
            if value != original:
                raise ResearchStop("reopened_data_mismatch", "verification_failed")


def _spreadsheet(
    directory: Path,
    rows: list[Finding],
    engine: str,
    log: RunLog,
    *,
    rank_gap: bool = False,
    reduction: str = "",
    annual: bool = False,
    recommendation: Inquiry | None = None,
) -> list[Finding]:
    path = directory / SHEET
    total = len(rows) + 2
    calculations = gap_cells(rows) if rank_gap else {}
    ledger = calculation_sheet(rows, reduction, annual, recommendation)
    ratio = bool(recommendation and recommendation.ratio_columns)
    with _private_app(engine, True, log) as (app, book, pid):
        sheet = book.Worksheets.Item(1)
        sheet.Name = "Research"
        grid = matrix(rows)
        columns = sheet_columns(len(grid[0]))
        last = columns[-1]
        data = sheet.Range(f"A1:{last}{total - 1}")
        data.NumberFormat = "@"
        if rows[0].amount:
            sheet.Range(f"D2:D{total - 1}").NumberFormat = "0.00"
        data.Value = tuple(grid)
        log.add("write_rows", rows=len(rows))
        _guard(app, book, pid, True, log)
        head = sheet.Range(f"A1:{last}1")
        head.Interior.Color = _NAVY
        head.Font.Bold = True
        head.Font.Color = 0xFFFFFF
        head.RowHeight = 28
        widths = [11, 21, 55, 15, 10, 56, 64]
        if rows[0].fields:
            widths = [
                11,
                *[
                    min(54, max(14, max(len(str(r[j])) for r in grid) + 4))
                    for j in range(1, len(columns) - 2)
                ],
                21,
                52,
            ]
        if annual:
            widths = [12, 34, 26, 24, 23, 16, 20, 50]
        elif ledger and ratio:
            for j, minimum in enumerate((12, 18, 24, 24, 22)):
                widths[j] = max(widths[j], minimum)
            widths[-3] = max(widths[-3], 22)
        elif ledger:
            widths = [12, 30, 18, 22, 20, 28, 44, 22, 48]
        for col, width in zip(columns, widths, strict=True):
            sheet.Range(f"{col}1").ColumnWidth = width
        body = sheet.Range(f"A2:{last}{total - 1}")
        body.WrapText = True
        body.VerticalAlignment = -4108
        body.RowHeight = 54
        for i in range(2, total, 2):
            sheet.Range(f"A{i}:{last}{i}").Interior.Color = _PALE
        footer = sheet.Range(f"A{total}:{last}{total}")
        footer.Interior.Color = _TEAL
        footer.Font.Bold = True
        footer.Font.Color = 0xFFFFFF
        footer.RowHeight = 25
        sheet.Range(f"C{total}").Value = "金额合计" if rows[0].amount else "条目合计"
        cell = sheet.Range(f"D{total}")
        cell.NumberFormat = "0.00" if rows[0].amount else "0"
        cell.Formula = "=" + summary_formula(rows)
        notes: tuple[str, ...] = ()
        if recommendation:
            if recommendation.lookup_section:
                notes = ("已选表格  /  " + recommendation.lookup_section,)
            elif recommendation.comparison_basis:
                from .comparison_evidence import read_choices

                shared, left, right = read_choices(recommendation)
                notes = ("用途  /  " + shared.purpose,)
                for code, item in (("A", left), ("B", right)):
                    detail = item.rank_column + (
                        ("  ·  " + item.metric_section) if item.metric_section else ""
                    )
                    notes += (f"榜单 {code}  /  {detail}", describe_notes(item))
            else:
                direction = "降序" if recommendation.order == "highest" else "升序"
                notes = (
                    "用途  /  " + recommendation.shortlist[0],
                    f"单项参考  /  {recommendation.rank_column}  ·  {direction}",
                )
                if recommendation.metric_section:
                    notes += ("本页章节  /  " + recommendation.metric_section,)
                if recommendation.conditions:
                    notes += ("条件  /  " + recommendation.filter_label,)
                if recommendation.shortlist_notes or recommendation.shortlist_basis:
                    notes += ("说明  /  " + describe_notes(recommendation),)
            for idx, text in enumerate(notes, total + 1):
                band = sheet.Range(f"A{idx}:{last}{idx}")
                band.Merge()
                band.NumberFormat = "@"
                band.RowHeight = 41
                band.WrapText = True
                band.VerticalAlignment = -4108
                band.Font.Color = _NAVY
                band.Interior.Color = _PALE
                sheet.Range(f"A{idx}").Value = text
                del band
        if ledger:
            _group_inputs(sheet, ledger)
            if annual or ratio:
                for ref, (_, number) in ledger.formulas.items():
                    places = len(format(number, "f").partition(".")[2])
                    base = "#,##0" if annual else "0"
                    sheet.Range(ref).NumberFormat = base + ("." + "0" * places if places else "")
        if rank_gap:
            sheet.Range(f"H{total}").Value = "最大名次差"
            if not calculations:
                sheet.Range(f"I{total}").Value = "—"
            for address, (formula, _) in calculations.items():
                calc = sheet.Range(address)
                calc.NumberFormat = "0"
                calc.Formula = "=" + formula
                del calc
        sheet.Calculate()
        if ledger:
            _match_group_values(sheet, ledger)
        for address, (_, expected_value) in calculations.items():
            if sheet.Range(address).Value != expected_value:
                raise ResearchStop("calculation_mismatch", "verification_failed")
        if Decimal(str(cell.Value)) != Decimal(aggregate(rows)):
            raise ResearchStop("calculation_mismatch", "verification_failed")
        log.add("calculate_total")
        _properties(book)
        _guard(app, book, pid, True, log)
        book.SaveAs(str(path), 51)
        log.add("save_workbook")
        del data, head, body, footer, sheet, cell
        book.Close(False)
        log.gate()
        finalize_generated(path)
        saved_sheet = file_digest(path)
        check_sheet(
            path,
            rows,
            rank_gap=rank_gap,
            reduction=reduction,
            annual=annual,
            recommendation=recommendation,
        )
        log.add("verify_workbook_xml")
        log.gate()
        # Reopen this exact workbook read-only, with link updates disabled.
        if app.Visible or app.Workbooks.Count:
            raise ResearchStop("office_ownership_changed", "needs_user_takeover")
        if file_digest(path) != saved_sheet:
            raise ResearchStop("report_changed", "verification_failed")
        opened = app.Workbooks.Open(str(path), 0, True)
        try:
            _guard(app, opened, pid, True, log)
            if not opened.ReadOnly:
                raise ResearchStop("workbook_not_readonly", "verification_failed")
            tab = opened.Worksheets.Item(1)
            if notes:
                if any(
                    tab.Range(f"A{idx}").Value != text for idx, text in enumerate(notes, total + 1)
                ):
                    raise ResearchStop("reopened_data_mismatch", "verification_failed")
                log.add(
                    "verify_lookup_section"
                    if recommendation and recommendation.lookup_section
                    else "verify_shortlist_criteria"
                )
            values = tab.Range(f"A2:{last}{total - 1}").Value
            if ledger:
                _match_group_values(tab, ledger)
                log.add(
                    "verify_ratio_formulas"
                    if ratio
                    else "verify_annual_formulas"
                    if annual
                    else "verify_group_formulas",
                    rows=len(ledger.entries) - 1,
                    records=len(ledger.formulas),
                )
            if rank_gap:
                for address, (_, expected_value) in calculations.items():
                    if tab.Range(address).Value != expected_value:
                        raise ResearchStop("reopened_data_mismatch", "verification_failed")
                log.add("verify_rank_gaps", records=sum(k.startswith("F") for k in calculations))
            result = tab.Range(f"D{total}").Value
            log.add("reopen_workbook", rows=len(values))
            if Decimal(str(result)) != Decimal(aggregate(rows)):
                raise ResearchStop("reopened_total_mismatch", "verification_failed")
            readback: list[Finding] = []
            if rows[0].fields:
                headings = tab.Range(f"A1:{last}1").Value[0]
                if tuple(headings) != grid[0]:
                    raise ResearchStop("reopened_data_mismatch", "verification_failed")
                headers = [
                    str(v)[2:] if original != excel_text(original) else str(v)
                    for (original, _), v in zip(rows[0].fields, headings[1:-2], strict=True)
                ]
                for i, (row, record, expected) in enumerate(
                    zip(rows, values, grid[1:], strict=True), 2
                ):
                    if rank_gap:
                        # Persisted formula results are numbers, including zero.
                        # Convert only independently checked cells back to the
                        # exact strings of the source comparison contract.
                        record = tuple(
                            str(int(value)) if f"{col}{i}" in calculations else value
                            for col, value in zip(columns, record, strict=True)
                        )
                    if ledger:
                        # Restore the checked number, retaining the display
                        # contract for negative values and zero.
                        index = len(record) - 3 if ratio else 4 if annual else 2
                        score = Decimal(str(record[index]))
                        text = format(score.normalize(), "f") if score else "0"
                        record = (*record[:index], excel_text(text), *record[index + 1 :])
                    if tuple(v or "" for v in record) != expected:
                        raise ResearchStop("reopened_data_mismatch", "verification_failed")
                    strings = [
                        str(value or "") if original == excel_text(original) else str(value)[2:]
                        for (_, original), value in zip(row.fields, record[1:-2], strict=True)
                    ]
                    readback.append(
                        table_row(
                            row.topic,
                            headers,
                            strings,
                            row.source,
                            model_columns=bool(recommendation and recommendation.model_columns),
                        )
                    )
                if readback != rows:
                    raise ResearchStop("workbook_transfer_mismatch", "verification_failed")
                return readback
            for orig, record in zip(rows, values, strict=True):
                _, topic, name, price, unit, source, detail = record
                if any(
                    (actual or "") != excel_text(expected)
                    for actual, expected in zip(
                        (topic, name, unit, source, detail),
                        (orig.topic, orig.name, orig.unit, orig.source, orig.detail),
                        strict=True,
                    )
                ):
                    raise ResearchStop("reopened_data_mismatch", "verification_failed")

                def restore(value: Any, expected: str) -> str:
                    return str(value or "") if expected == excel_text(expected) else str(value)[2:]

                readback.append(
                    replace(
                        orig,
                        topic=restore(topic, orig.topic),
                        name=restore(name, orig.name),
                        amount=f"{Decimal(str(price)):.2f}" if orig.amount else "",
                        unit=unit or "",
                        source=restore(source, orig.source),
                        detail=restore(detail, orig.detail),
                    )
                )
            if readback != rows:
                raise ResearchStop("workbook_transfer_mismatch", "verification_failed")
            return readback
        finally:
            if not app.Visible:
                opened.Close(False)


def _paired_grid(rows: list[Finding]) -> list[tuple[str, ...]]:
    """Align complete source names with both original values and workbook IDs."""
    halves = len(rows) // 2
    missing = ("—", "—", "—")
    subjects: dict[str, list[tuple[str, str, str]]] = {}
    for index, row in enumerate(rows):
        name, value = row.fields[0][1], row.fields[1][1]
        pair = subjects.setdefault(name, [missing, missing])
        peer = 1 - index // halves
        cells = dict(row.fields)
        if (
            pair[peer] == missing
            and (rank := cells.get("另一表全表名次"))
            and rank != "—"
            and int(rank) > halves
        ):
            pair[peer] = (rank, printable_cell(cells["另一表原值"]), "补查")
        pair[index // halves] = (
            str(index % halves + 1),
            printable_cell(value),
            f"R{index + 1:03d}",
        )
    grid: list[tuple[str, ...]] = [
        ("名称", "A 名次", "A 原值", "A 编号", "B 名次", "B 原值", "B 编号"),
        *((printable_cell(name), *a, *b) for name, (a, b) in subjects.items()),
    ]
    if "名次差" in dict(rows[0].fields):
        gaps = {r.fields[0][1]: r.fields[7][1] for r in rows}
        grid[0] += ("名次差",)
        for idx, name in enumerate(subjects, 1):
            grid[idx] += (gaps[name],)
    return grid


def _field_widths(grid: list[tuple[str, ...]], width: float, compact: bool) -> list[float]:
    """Keep row numbers fixed, with room for whole words in wide headings."""
    # Compact codes and wide CJK labels need different space. Bound the
    # share of an unusually long note so adjacent fields stay readable.
    lengths = [
        min(48, max(4, max(sum(2 if ord(c) > 255 else 1 for c in r[j]) for r in grid)))
        for j in range(1, len(grid[0]))
    ]
    weights = [length**0.9 for length in lengths]
    base = min(40, (width - 44) / len(weights))
    available = width - 44 - base * len(weights)
    sizes = [base + available * w / sum(weights) for w in weights]
    if compact:
        # Estimates at 9 pt including two cell insets. A long identifier
        # may still wrap. Never steal space from another tight heading
        # or a column already wrapping unusually long values.
        limits = [
            max(
                size if length == 48 else base,
                min(100, 10 + 5.5 * max(map(len, re.findall(r"[!-~]+", name)), default=0)),
            )
            for name, size, length in zip(grid[0][1:], sizes, lengths, strict=True)
        ]
        extra = [size - minimum for size, minimum in zip(sizes, limits, strict=True)]
        need = -sum(x for x in extra if x < 0)
        spare = sum(x for x in extra if x > 0)
        if 0 < need <= spare:
            sizes = [
                minimum + max(0.0, x) * (1 - need / spare)
                for minimum, x in zip(limits, extra, strict=True)
            ]
    return [44, *sizes]


def _report_table(
    doc: Any,
    paragraph: int,
    start: int,
    section: list[Finding],
    width: float,
    log: RunLog,
    *,
    paired: bool = False,
    compact: bool = False,
) -> None:
    """Keep an entire name with its price, including after long titles wrap."""
    anchor = doc.Paragraphs.Item(paragraph).Range
    anchor.Collapse(1)
    tabular = bool(section[0].fields)
    column_widths: list[float]
    grid: list[tuple[str, ...]]
    if paired:
        grid = _paired_grid(section)
        # Mirror the A and B groups so a change in either raw value does
        # not shift the rank or workbook references on the next row.
        gap_width = [47] if len(grid[0]) == 8 else []
        value_width = (width - 4 * 49 - sum(gap_width)) * 0.25
        column_widths = [value_width * 2, 49, value_width, 49, 49, value_width, 49]
        column_widths.extend(gap_width)
    elif tabular:
        names = tuple(key for key, _ in section[0].fields)
        grid = [
            (*metadata_headers(names, "编号"), *names),
            *(
                (f"R{start + i:03d}", *(printable_cell(v) for _, v in row.fields))
                for i, row in enumerate(section, 1)
            ),
        ]
        column_widths = _field_widths(grid, width, compact)
    else:
        grid = [
            (f"R{start + i:03d}", row.name, f"{row.unit} {row.amount}")
            for i, row in enumerate(section, 1)
        ]
        amount_width = 125 if any(len(r.amount) > 8 for r in section) else 90
        column_widths = [47, width - 47 - amount_width, amount_width]
    table = doc.Tables.Add(anchor, len(grid), len(column_widths))
    table.AllowAutoFit = False
    table.Rows.AllowBreakAcrossPages = False
    table.Borders.Enable = False
    table.TopPadding = table.BottomPadding = 2.5 if tabular and (len(grid) > 8 or compact) else 5
    table.LeftPadding = table.RightPadding = (
        (4 if compact else 5) if tabular and len(column_widths) > 6 else 7
    )
    for j, w in enumerate(column_widths, 1):
        table.Columns.Item(j).Width = w
    align_right = (
        {3}
        if not tabular
        else {
            j + 1
            for j in range(1, len(grid[0]))
            if (numbers := [fields[j] for fields in grid[1:] if fields[j] not in ("—", "–")])
            and all(CELL_NUMBER.fullmatch(value) for value in numbers)
        }
    )
    for i, values in enumerate(grid, 1):
        log.gate()
        for j, value in enumerate(values, 1):
            cell = table.Cell(i, j)
            cell.VerticalAlignment = 1
            span = cell.Range
            span.Text = value
            span = cell.Range
            span.Font.Name = "Calibri"
            span.Font.NameFarEast = "微软雅黑"
            header = tabular and i == 1
            span.Font.Size = 9 if j == 1 or (tabular and len(values) > 5) else 10 if tabular else 11
            if paired:
                span.Font.Size = 9 if header or j in (4, 7) else 10
                span.Font.Color = (
                    0xFFFFFF
                    if header
                    else 0x806C55
                    if j in (4, 7)
                    else _TEAL
                    if j in (2, 5) and value != "—"
                    else _NAVY
                )
            elif tabular:
                span.Font.Color = 0xFFFFFF if header else 0x806C55 if j == 1 else _NAVY
            else:
                span.Font.Color = (0x806C55, _NAVY, _TEAL)[j - 1]
            span.Font.Bold = header or (not tabular and j == 3) or (paired and j in (2, 5, 8))
            span.ParagraphFormat.SpaceAfter = span.ParagraphFormat.SpaceBefore = 0
            span.ParagraphFormat.KeepWithNext = i < len(grid) and (tabular or len(grid) <= 5)
            if paired:
                span.ParagraphFormat.Alignment = 0 if j == 1 else 2 if j in (3, 6) else 1
            else:
                span.ParagraphFormat.Alignment = 2 if j in align_right else 0
            if header:
                cell.Shading.BackgroundPatternColor = (
                    _NAVY if paired and j in (1, 5, 6, 7) else _TEAL
                )
            elif i % 2:
                cell.Shading.BackgroundPatternColor = 0xF9F6EF


def _summary_line(text: str, width: float) -> str:
    """Tighten separators on long, mixed-language lines without changing their content."""
    estimate = sum(
        4.0 if c.isspace() else 11.0 if ord(c) > 255 else 7.0 if c.isupper() else 5.6 for c in text
    )
    if estimate <= 0.9 * width:
        return text
    return text.replace("    /    ", " / ")


def _compose(doc: Any, rows: list[Finding], inquiry: Inquiry, digest: str, log: RunLog) -> None:
    from urllib.parse import urlsplit

    setup = doc.PageSetup
    paired = inquiry.table_mode == "comparison"
    reading = inquiry.table_mode == "reading"
    if (len(rows[0].fields) >= 7 and not paired) or reading or len(inquiry.detail_fields) == 3:
        setup.Orientation = 1
    setup.LeftMargin = setup.RightMargin = 48
    setup.TopMargin = 49
    setup.BottomMargin = 54
    setup.FooterDistance = 26
    width = float(setup.PageWidth) - setup.LeftMargin - setup.RightMargin
    if width < 350:
        raise ResearchStop("office_page_too_narrow", "verification_failed")
    priced = inquiry.kind == "price"
    count = inquiry.per_topic
    label = {"lowest": "价格从低到高", "highest": "价格从高到低", "first": "按网页顺序"}[
        inquiry.order
    ]
    host = urlsplit(rows[0].source).hostname
    title = "价格调研简报" if priced else "网页调研简报"
    headline = f"{len(inquiry.topics)} 个栏目    /    每栏 {count} 条    /    {label}"
    if inquiry.table_mode:
        title = "候选清单" if inquiry.shortlist else "网页数据摘录"
        if inquiry.rank_column:
            direction = "从大到小" if inquiry.order == "highest" else "从小到大"
            label = f"按 {inquiry.rank_column} {direction}"
        if inquiry.rank_omitted:
            label += f"    /    未计入 {inquiry.rank_omitted} 行" + (
                "" if inquiry.ratio_columns else "缺失值" if inquiry.shortlist else "长横线标记"
            )
        if inquiry.conditions:
            label = f"{inquiry.filter_label}    /    {label}"
        headline = f"前 {count} 行    /    {len(rows[0].fields)} 列    /    {label}"
        if inquiry.detail_fields:
            title = "商品比价与详情核对" if inquiry.table_mode == "catalog" else "排名与详情核对"
            headline = f"前 {count} 项    /    每项核对 {len(inquiry.detail_fields)} 个字段    /    {label}"
        if inquiry.table_mode == "search":
            title = "站内搜索排名"
            headline = f"{len(inquiry.topics)} 个搜索词    /    每组前 {count} 行    /    {label}"
        if inquiry.reduction:
            title = "分组排名简报"
            method = rows[0].fields[2][1]
            headline = f"取前 {count} 组    /    按 {inquiry.topics[0]} 分组    /    {inquiry.rank_column} {method} {direction}"
        if paired:
            from .research_comparison import overlap

            host = "A + B"
            title = "两站排名对照"
            headline = f"各取前 {count} 项    /    {overlap(rows)} 个同名项    /    各榜{label}"
        if inquiry.pages > 1:
            headline = f"合并前 {inquiry.pages} 页    /    " + headline
    if inquiry.annual_columns:
        from .research_annual_change import formatted_change, period_labels

        start_year, end_year, metric = period_labels(inquiry)
        direction = "净增" if inquiry.order == "highest" else "净减"
        title = f"{start_year} 至 {end_year} 年{direction}排名"
        headline = f"{metric}    /    前 {count} 项    /    按原值计算"
    if reading:
        title = "文档阅读清单"
        scope = (
            f"每篇前 {inquiry.guide_sections} 个小节标题"
            if inquiry.guide_sections
            else "页面标题和来源"
        )
        headline = f"{len(rows)} 个主题    /    {scope}    /    已核对目录和原页"
        if inquiry.guide_numbers:
            title = "公开数值核对"
            headline = f"{len(rows)} 个主题    /    数值与原文依据    /    已核对来源"
        if inquiry.guide_purpose:
            title = "参数默认值核对"
            headline = f"{inquiry.guide_purpose}    /    自选 {len(rows)} 项    /    已核对原文"
        if inquiry.guide_goal:
            title = "推荐学习路线"
            headline = f"{inquiry.guide_goal}    /    {len(rows)} 步    /    已核对标题和来源"
    if priced:
        headline += f"    /    合计 {rows[0].unit} {aggregate(rows)}"
    lines = [
        (f"ECHO    /    {host}", 10, _TEAL, True, 2, True),
        (title, 24, _NAVY, True, 5, True),
        (_summary_line(headline, width), 11, _TEAL, True, 10, True),
    ]
    tables: list[tuple[int, int, list[Finding]]] = []
    if inquiry.annual_columns:
        first = rows[0]
        lines.extend(
            [
                (printable_cell(first.name), 15, _NAVY, True, 0, True),
                (formatted_change(first), 27, _TEAL, True, 2, True),
                (
                    f"{start_year} 年为 {first.fields[1][1]}，{end_year} 年为 {first.fields[2][1]}。",
                    11,
                    _NAVY,
                    False,
                    12,
                    True,
                ),
            ]
        )
    if inquiry.lookup_section:
        lines.append((f"已选表格  /  {inquiry.lookup_section}", 12, _NAVY, True, 7, True))
    if inquiry.shortlist:
        direction = "从高到低" if inquiry.order == "highest" else "从低到高"
        lines.append(
            (
                f"用途  /  {inquiry.shortlist[0]}。以 {inquiry.rank_column} 为单项参考，{direction}比较。"
                + note_sentence(inquiry)
                + (f"限于本页「{inquiry.metric_section}」章节。" if inquiry.metric_section else ""),
                10,
                _TEAL,
                False,
                6,
                True,
            )
        )
    if inquiry.reduction:
        samples = sum(int(r.fields[3][1]) for r in rows)
        leader = f"首位为 {printable_cell(rows[0].name)}，{method} {rows[0].fields[1][1]}。入选组共用到 {samples} 行。"
        lines.append((leader, 12, _NAVY, True, 7, True))
        if inquiry.audit_sections:
            details, check = inquiry.audit_sections
            lines.append(
                (f"明细来自 {details}，已与 {check} 逐组核对。", 10, _TEAL, False, 6, True)
            )
        elif inquiry.metric_section:
            lines.append((f"明细来自 {inquiry.metric_section}。", 10, _TEAL, False, 6, True))
    elif inquiry.audit_sections:
        details, check = inquiry.audit_sections
        lines.append(
            (f"采用 {details}，与 {check} 逐项核对名称和各年数据。", 10, _TEAL, False, 6, True)
        )
    if paired:
        if inquiry.comparison_basis:
            from .comparison_evidence import purpose_caption

            lines.append((purpose_caption(inquiry), 10, _TEAL, False, 6, True))
        if inquiry.peer_digest:
            from .comparison_lookup import summary

            lines.append((summary(rows), 10, _NAVY, True, 6, True))
        if inquiry.rank_gap:
            from .research_comparison import widest_gap

            distance, leaders = widest_gap(rows)
            note = "没有同名入选项，无法计算名次差。"
            if distance is not None:
                refs = [f"R{int(r.fields[3][1]):03d}" for r in leaders]
                named = "、".join(
                    f"{printable_cell(r.fields[0][1])} ({ref})"
                    for r, ref in zip(leaders, refs, strict=True)
                )
                who = named if len(named) <= 115 else "A 榜编号 " + "、".join(refs)
                note = f"最大名次差为 {distance} 位，对应 {who}。"
            lines.append((note, 11, _TEAL, True, 8, True))
        if inquiry.profiles:
            lines.append(
                ("榜单 A 已逐项核对资料页全名。原始名称和链接见工作簿。", 10, _TEAL, False, 6, True)
            )
        for first in (rows[0], rows[count]):
            entity, metric = (printable_cell(v) for _, v in first.fields[5:7])
            lines.append((f"{first.topic}  /  {entity}  ·  {metric}", 12, _NAVY, True, 2, True))
            lines.append((first.source, 9, 0x806C55, False, 7, True))
        lines.append(("", 3, _NAVY, False, 0, False))
        tables.append((len(lines), 0, rows))
        if inquiry.rank_gap:
            lines.append(
                ("名次差为两榜位置之差的绝对值，不代表随时间的变化。", 9, _NAVY, False, 2, False)
            )
        lines.append(
            (
                "补查表示排在入选范围外。长横线表示此表无完全同名项。同值沿用原表顺序，编号对应工作簿原行。"
                if inquiry.peer_digest
                else "同值沿用原表顺序。长横线表示该名称未入选此榜。编号对应工作簿原行。",
                9,
                _NAVY,
                False,
                0,
                False,
            )
        )
    if reading:
        lines.append(("", 3, _NAVY, False, 0, False))
        topic_header = "步骤" if inquiry.guide_goal else "主题"
        records = [
            replace(row, fields=((topic_header, row.topic), *row.fields[1:])) for row in rows
        ]
        tables.append((len(lines), 0, records))
        lines.append(("原始文档", 15, _NAVY, True, 4, True))
        for i, row in enumerate(rows, 1):
            lines.append((f"R{i:03d} {row.source}", 9, 0x806C55, False, 3, False))
    if inquiry.detail_fields:
        if inquiry.table_mode == "catalog":
            lines.append((f"入选商品来源 / {inquiry.topics[0]}", 15, _NAVY, True, 3, True))
            references: dict[str, list[str]] = {}
            for i, row in enumerate(rows, 1):
                references.setdefault(row.source, []).append(f"R{i:03d}")
            for source, ids in references.items():
                lines.append((f"{' · '.join(ids)} {source}", 9, 0x806C55, False, 3, True))
        else:
            lines.append(("排名来源", 15, _NAVY, True, 3, True))
            lines.append((rows[0].source, 9, 0x806C55, False, 6, True))
        lines.append(("", 3, _NAVY, False, 0, False))
        tables.append((len(lines), 0, [replace(row, fields=row.fields[:-1]) for row in rows]))
        lines.append(("逐项核对来源", 15, _NAVY, True, 4, True))
        for i, row in enumerate(rows, 1):
            lines.append((f"R{i:03d} {row.fields[-1][1]}", 9, 0x806C55, False, 3, False))
    for start in range(0, 0 if paired or reading or inquiry.detail_fields else len(rows), count):
        section = rows[start : start + count]
        heading = "第一张数据表" if inquiry.table_mode == "entry" else section[0].topic
        lines.append((heading, 15, _NAVY, True, 3, True))
        for source in dict.fromkeys(r.source for r in section):
            lines.append((source, 8, 0x806C55, False, 5, True))
        columns = len(section[0].fields)
        if columns > 10:
            # Balance the groups (e.g. 17 -> 9 + 8). Every group retains
            # the same workbook row IDs, including entirely empty slices.
            groups = (columns + 9) // 10
            size = (columns + groups - 1) // groups
            for left in range(0, columns, size):
                end = min(left + size, columns)
                lines.append((f"第 {left + 1} 至 {end} 列", 11, _TEAL, True, 4, True))
                lines.append(("", 3, _NAVY, False, 0, False))
                subset = [replace(row, fields=row.fields[left:end]) for row in section]
                tables.append((len(lines), start, subset))
        elif priced or columns:
            lines.append(("", 3, _NAVY, False, 0, False))
            tables.append((len(lines), start, section))
        else:
            for i, row in enumerate(section, 1):
                body = (
                    row.detail if row.detail.startswith(row.name) else f"{row.name}  {row.detail}"
                )
                lines.append((f"R{start + i:03d}  {body}", 10, _NAVY, False, 7, False))
    if inquiry.annual_columns:
        lines.append(
            (
                "净变化为后一年原值减去前一年原值。同值沿用原表顺序。原表数据行从 1 开始。",
                9,
                _NAVY,
                False,
                5,
                False,
            )
        )
    if inquiry.reduction:
        note = "原表行号从第一条数据算起。同值按首次出现顺序排列。"
        if inquiry.reduction == "mean":
            note += "均值按精确值排名，显示至多四位小数。"
        lines.append((note, 9, _NAVY, False, 3, False))
    lines.append((seal(rows, digest), 9, 0x806C55, False, 0, False))
    doc.Content.Text = "\r".join(item[0] for item in lines)
    content = doc.Content
    content.Font.Name = "Calibri"
    content.Font.NameFarEast = "微软雅黑"
    content.ParagraphFormat.DisableLineHeightGrid = True
    for i, (_, size, color, bold, space, keep) in enumerate(lines, 1):
        log.gate()
        span = doc.Paragraphs.Item(i).Range
        span.Font.Size = size
        span.Font.Color = color
        span.Font.Bold = bold
        fmt = span.ParagraphFormat
        fmt.Alignment = 0
        fmt.SpaceAfter = space
        fmt.SpaceBefore = 10 if size == 15 or i == len(lines) else 0
        fmt.KeepWithNext = keep
        fmt.KeepTogether = True
    for paragraph, start, section in reversed(tables):
        # Each independent query has its own heading, URL and table header.
        # Let short lists share a page without shrinking type or splitting a row.
        _report_table(
            doc,
            paragraph,
            start,
            section,
            width,
            log,
            paired=paired,
            compact=(inquiry.table_mode == "search" and len(inquiry.topics) > 1)
            or len(rows[0].fields) > 10,
        )
    doc.Sections.Item(1).Footers.Item(1).PageNumbers.Add(2, True)


def _document(
    directory: Path, rows: list[Finding], inquiry: Inquiry, digest: str, engine: str, log: RunLog
) -> None:
    with _private_app(engine, False, log) as (app, doc, pid):
        _compose(doc, rows, inquiry, digest, log)
        log.add("compose_from_workbook", rows=len(rows))
        _properties(doc)
        _guard(app, doc, pid, False, log)
        doc.SaveAs(str(directory / DOCUMENT), 16)
        log.add("save_document")
        _guard(app, doc, pid, False, log)
        doc.ExportAsFixedFormat(str(directory / PDF), 17)
        log.add("export_pdf")
    log.gate()
    finalize_generated(directory / DOCUMENT)
    finalize_generated(directory / PDF)


def _stage_report(
    stage: Path,
    inquiry: Inquiry,
    rows: list[Finding],
    digest: str,
    engine: str,
    log: RunLog,
    delivery: Delivery | None,
    checkpoint: OfficeCheckpoint | None,
    binding: str,
) -> dict[str, str]:
    files = delivery.files if delivery else STANDARD
    recovered = checkpoint.restore(stage, binding, rows, files, log) if checkpoint else None
    if recovered:
        transferred, previous = recovered
        verified = verify_office_prefix(stage, rows, digest, inquiry, delivery, tuple(previous))
        if verified != previous:
            raise ResearchStop("office_checkpoint_mismatch", "verification_failed")
        log.gate()
        log.add("restore_office", files=len(previous), rows=len(transferred))
    else:
        if (
            inquiry.rank_gap
            or inquiry.reduction
            or inquiry.annual_columns
            or inquiry.shortlist
            or inquiry.comparison_basis
            or inquiry.lookup_section
        ):
            transferred = _spreadsheet(
                stage,
                rows,
                engine,
                log,
                rank_gap=inquiry.rank_gap,
                reduction=inquiry.reduction,
                annual=bool(inquiry.annual_columns),
                recommendation=inquiry
                if inquiry.shortlist or inquiry.comparison_basis or inquiry.lookup_section
                else None,
            )
        else:
            transferred = _spreadsheet(stage, rows, engine, log)
        log.gate()
        if transferred != rows:
            raise ResearchStop("workbook_transfer_mismatch", "verification_failed")
        previous = {}
        if checkpoint:
            proof = verify_office_prefix(stage, rows, digest, inquiry, delivery, (SHEET,))
            checkpoint.capture(stage, binding, transferred, proof, log)
        if transferred[0].fields:
            log.add("read_back_rows", rows=len(transferred), columns=len(transferred[0].fields))
        else:
            log.add("read_back_rows", rows=len(transferred))
    if delivery:
        from .windows_presentation import write_presentation

    log.gate()
    if delivery and delivery.apps == SLIDES_FIRST and DECK not in previous:
        write_presentation(stage, transferred, inquiry, digest, delivery, log)
        log.gate()
        if checkpoint:
            proof = verify_office_prefix(stage, rows, digest, inquiry, delivery, (SHEET, DECK))
            checkpoint.capture(stage, binding, transferred, proof, log, announce=True)
    if DOCUMENT not in previous:
        log.gate()
        _document(stage, transferred, inquiry, digest, engine, log)
        log.gate()
        if checkpoint and delivery and delivery.apps != SLIDES_FIRST:
            proof = verify_office_prefix(stage, rows, digest, inquiry, delivery, STANDARD)
            checkpoint.capture(stage, binding, transferred, proof, log, announce=True)
    if delivery and delivery.apps != SLIDES_FIRST and DECK not in previous:
        log.gate()
        write_presentation(stage, transferred, inquiry, digest, delivery, log)
        log.gate()
    if delivery and delivery.review:
        from .review_checklist import CHECKLIST, checklist
        from .windows_editor import write_review

        if CHECKLIST not in previous:
            # The review uses the data read back from the spreadsheet.
            # Validate the four files as a set before opening the editor.
            if set(p.name for p in stage.iterdir()) != set(files[:-1]):
                raise ResearchStop("unexpected_report_files", "verification_failed")
            proof = verify_office_prefix(stage, rows, digest, inquiry, delivery, files[:-1])
            if checkpoint and len(proof) > len(previous):
                checkpoint.capture(stage, binding, transferred, proof, log, announce=True)
            log.gate()
            write_review(stage, checklist(inquiry, transferred, digest), log)
            log.gate()
    if set(p.name for p in stage.iterdir()) != set(files):
        raise ResearchStop("unexpected_report_files", "verification_failed")
    proofs = verify_report(stage, rows, digest, inquiry, delivery=delivery)
    if any(proofs.get(name) != value for name, value in previous.items()):
        raise ResearchStop("office_checkpoint_mismatch", "verification_failed")
    if checkpoint:
        checkpoint.capture(stage, binding, transferred, proofs, log)
    log.add(
        "verify_five_files"
        if delivery and delivery.review
        else "verify_four_files"
        if delivery
        else "verify_three_files",
        files=len(proofs),
    )
    return proofs


def write_report(
    target: Path,
    inquiry: Inquiry,
    rows: list[Finding],
    engine: str,
    log: RunLog,
    *,
    delivery: Delivery | None = None,
    checkpoint: OfficeCheckpoint | None = None,
) -> dict[str, str]:
    """Publish a verified set together with exclusive Windows rename."""
    from .research_progress import office_cleanup_marker

    require_office(engine)
    if delivery is not None:
        if engine != "wps":
            raise ResearchStop("presentation_scope_mismatch", "needs_user_takeover")
        from .windows_presentation import require_presentation

        require_presentation()
        delivery.check(inquiry)
    digest = validate_findings(inquiry, rows)
    binding = office_binding(target, engine, inquiry, digest, delivery)
    log.gate()
    active = office_cleanup_marker()
    if not _WRITER.acquire(blocking=False):
        raise ResearchStop("office_writer_busy")
    try:
        if active is not None:
            active.set()
        import pythoncom

        pythoncom.CoInitializeEx(pythoncom.COINIT_APARTMENTTHREADED)
        try:
            destination(str(target.parent), target.name)
            with tempfile.TemporaryDirectory(dir=target.parent, prefix=".echo-office-") as td:
                stage = Path(td) / "report"
                stage.mkdir()
                stage_id = stage.lstat()
                proofs = _stage_report(
                    stage, inquiry, rows, digest, engine, log, delivery, checkpoint, binding
                )
                log.gate()
                destination(str(target.parent), target.name)
                # On Windows os.rename never replaces an existing directory.
                log.gate()
                if not os.path.samestat(stage_id, stage.lstat()) or stage.resolve() != stage:
                    raise ResearchStop("report_changed", "verification_failed")
                verify_properties(stage, proofs)
                if set(p.name for p in stage.iterdir()) != set(proofs) or any(
                    file_digest(stage / n) != value for n, value in proofs.items()
                ):
                    raise ResearchStop("report_changed", "verification_failed")
                log.gate()
                if not os.path.samestat(stage_id, stage.lstat()):
                    raise ResearchStop("report_changed", "verification_failed")
                os.rename(stage, target)
                if checkpoint:
                    checkpoint.clear()
                log.add("publish_report")
                return proofs
        finally:
            pythoncom.CoUninitialize()
    finally:
        if active is not None:
            active.clear()
        _WRITER.release()
