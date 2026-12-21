"""Bounded, local evidence for Office and PDF desktop outcomes.

Inspect only linked document parts, never extract a package or follow external
links. Text and cell contents are used only for matching and never returned.
"""

from __future__ import annotations

import posixpath
import re
from typing import Any, BinaryIO
from zipfile import ZipFile

from defusedxml import ElementTree

from .computer_row_evidence import RowCapture, RowDataError

_OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
_X = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
_W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
_P = "{http://schemas.openxmlformats.org/presentationml/2006/main}"
_A = "{http://schemas.openxmlformats.org/drawingml/2006/main}"
_ID = "{" + _OFFICE + "}id"
_PARTS = {
    ".xlsx": ("xl/workbook.xml", _X + "workbook", "spreadsheetml.sheet"),
    ".docx": ("word/document.xml", _W + "document", "wordprocessingml.document"),
    ".pptx": ("ppt/presentation.xml", _P + "presentation", "presentationml.presentation"),
}
_MIB = 1024 * 1024


def match_text(missing: set[str], text: str) -> None:
    """One match must stay within a cell, paragraph, PDF page or plain text file."""
    if missing:
        content = " ".join(text.split())
        missing.difference_update({item for item in missing if item in content})


def _xml(archive: ZipFile, part: str) -> Any:
    if archive.getinfo(part).file_size > 12 * _MIB:
        raise ValueError("oversized part")
    return ElementTree.fromstring(archive.read(part), forbid_dtd=True)


def _links(archive: ZipFile, owner: str, kind: str) -> dict[str, str]:
    folder, filename = posixpath.split(owner)
    path = posixpath.join(folder, "_rels", filename + ".rels")
    links = {}
    for rel in _xml(archive, path):
        if rel.get("Type") != _OFFICE + "/" + kind:
            continue
        key = rel.attrib["Id"]
        if key in links or rel.get("TargetMode", "Internal") != "Internal":
            raise ValueError("invalid relation")
        target = posixpath.normpath(posixpath.join(folder, rel.attrib["Target"])).lstrip("/")
        if target.startswith("../") or archive.getinfo(target).is_dir():
            raise ValueError("missing part")
        links[key] = target
    return links


def _text(node: Any, tag: str) -> str:
    return "".join(e.text or "" for e in node.iter(tag))


def _worksheet(
    archive: ZipFile,
    root: Any,
    columns: tuple[str, ...],
    minimum: int,
    missing: set[str],
    capture: RowCapture | None = None,
) -> tuple[str, int]:
    links = _links(archive, "xl/workbook.xml", "worksheet")
    visible = [
        s
        for s in root.findall(_X + "sheets/" + _X + "sheet")
        if s.get("state", "visible") == "visible" and s.get(_ID) in links
    ]
    if not visible:
        return "invalid_document", 0
    sheet = _xml(archive, links[visible[0].attrib[_ID]])
    data = sheet.find(_X + "sheetData")
    if sheet.tag != _X + "worksheet" or data is None:
        return "invalid_document", 0
    strings: list[str] = []
    sources = list(_links(archive, "xl/workbook.xml", "sharedStrings").values())
    if sources:
        strings = [_text(s, _X + "t") for s in _xml(archive, sources[0]).findall(_X + "si")]
    if capture and (
        len(sources) > 1
        or sheet.find(_X + "mergeCells") is not None
        or any(
            c.get("hidden") in {"true", "1"} or c.get("width") == "0"
            for c in sheet.findall(_X + "cols/" + _X + "col")
        )
    ):
        raise RowDataError
    selected: set[str] = set()
    header = bool(columns or minimum)
    count = 0
    for position, row in enumerate(data.iterfind(_X + "row"), 1):
        formulas: dict[str, str] = {}
        if capture and (row.get("r", str(position)) != str(position) or row.get("ht") == "0"):
            raise RowDataError
        if row.get("hidden") in {"true", "1"}:
            if capture:
                raise RowDataError
            continue
        cells: dict[str, str] = {}
        for i, cell in enumerate(row.iterfind(_X + "c")):
            ref = cell.get("r")
            label = str(i)
            if ref:
                match = re.fullmatch(r"([A-Z]{1,3})[1-9][0-9]{0,6}", ref)
                if not match:
                    return "invalid_document", count
                label = match[1]
            value = cell.findtext(_X + "v") or ""
            kind = cell.get("t")
            if capture:
                if (
                    not ref
                    or ref != label + str(position)
                    or kind not in (None, "s", "inlineStr", "n", "str")
                    or len(cells) >= 512
                ):
                    raise RowDataError
                formula = cell.find(_X + "f")
                if formula is not None:
                    formulas[label] = formula.text or ""
            if kind == "s":
                if not value.isascii() or not value.isdigit():
                    return "invalid_document", count
                value = strings[int(value)]
            elif kind == "inlineStr":
                value = _text(cell, _X + "t")
            if label in cells:
                return "invalid_document", count
            cells[label] = value.strip()
            match_text(missing, value)
        if capture:
            capture.sheet_row(cells, formulas, position)
        if not any(cells.values()):
            continue
        if header:
            selected = {k for k, v in cells.items() if v in columns}
            if len(selected) != len(columns) or set(columns) != {cells[k] for k in selected}:
                return "wrong_columns", 0
            header = False
        elif not selected or all(cells.get(k) for k in selected):
            count += 1
    if header and columns:
        return "wrong_columns", 0
    return ("valid" if count >= minimum else "insufficient_rows"), count


def _table(table: Any, ns: str, capture: RowCapture) -> None:
    """Read plain, rectangular, unmerged table cells only."""
    if len(list(table.iter(ns + "tbl"))) != 1:
        raise RowDataError
    hidden = {
        "del",
        "moveFrom",
        "moveTo",
        "fldSimple",
        "instrText",
        "vMerge",
        "hMerge",
        "gridSpan",
        "br",
        "tab",
        "sdt",
        "txbxContent",
        "fld",
        "sym",
        "drawing",
        "ins",
    }
    unsupported = {ns + tag for tag in hidden}
    for node in table.iter():
        if (
            node.tag in unsupported
            or node.tag in {ns + "vanish", ns + "webHidden"}
            and node.get(ns + "val", "1") not in ("0", "false")
        ):
            raise RowDataError
    for row in table.iterfind(ns + "tr"):
        cells = []
        for cell in row.iterfind(ns + "tc"):
            if any(
                cell.get(key) not in (None, v)
                for key, v in (
                    ("gridSpan", "1"),
                    ("rowSpan", "1"),
                    ("vMerge", "0"),
                    ("hMerge", "0"),
                )
            ):
                raise RowDataError
            paragraphs = list(cell.iter(ns + "p"))
            if len(paragraphs) != 1:
                raise RowDataError
            cells.append(_text(paragraphs[0], ns + "t"))
        capture.row(cells)


def _office(
    archive: ZipFile,
    suffix: str,
    columns: tuple[str, ...],
    minimum: int,
    missing: set[str],
    capture: RowCapture | None = None,
) -> tuple[str, int | None]:
    part, tag, content = _PARTS[suffix]
    if list(_links(archive, "", "officeDocument").values()) != [part]:
        return "invalid_document", None
    declarations = [
        n.get("ContentType")
        for n in _xml(archive, "[Content_Types].xml")
        if n.get("PartName") == "/" + part
    ]
    if declarations != ["application/vnd.openxmlformats-officedocument." + content + ".main+xml"]:
        return "invalid_document", None
    root = _xml(archive, part)
    if root.tag != tag:
        return "invalid_document", None
    if suffix == ".xlsx":
        status, count = _worksheet(archive, root, columns, minimum, missing, capture)
        return status, count if columns or minimum else None
    if suffix == ".docx":
        body = root.find(_W + "body")
        if body is None:
            return "invalid_document", None
        if capture:
            tables = body.findall(_W + "tbl")
            if len(tables) != 1 or len(list(body.iter(_W + "tbl"))) != 1:
                raise RowDataError
            _table(tables[0], _W, capture)
        for paragraph in body.iter(_W + "p"):
            match_text(missing, _text(paragraph, _W + "t"))
    else:
        links = _links(archive, part, "slide")
        slides = root.findall(_P + "sldIdLst/" + _P + "sldId")
        if not 1 <= len(slides) <= 512:
            return "invalid_document", None
        table_count = 0
        for entry in slides:
            slide = _xml(archive, links[entry.attrib[_ID]])
            if slide.tag != _P + "sld" or slide.find(_P + "cSld/" + _P + "spTree") is None:
                return "invalid_document", None
            if capture:
                tables = list(slide.iter(_A + "tbl"))
                table_count += len(tables)
                if (
                    table_count > 1
                    or tables
                    and (
                        slide.get("show") in {"0", "false"}
                        or any(e.get("hidden") in {"1", "true"} for e in slide.iter(_P + "cNvPr"))
                    )
                ):
                    raise RowDataError
                if tables:
                    _table(tables[0], _A, capture)
            if slide.get("show") not in {"0", "false"}:
                for node in slide.iter(_A + "p"):
                    match_text(missing, _text(node, _A + "t"))
    return "valid", None


def inspect_package(
    handle: BinaryIO,
    suffix: str,
    columns: tuple[str, ...],
    minimum: int,
    missing: set[str],
    capture: RowCapture | None = None,
) -> tuple[str, int | None]:
    try:
        with ZipFile(handle) as archive:
            entries = archive.infolist()
            if (
                len(entries) > 4096
                or len(entries) != len(set(archive.namelist()))
                or sum(e.file_size for e in entries) > 64 * _MIB
                or any(e.flag_bits & 1 for e in entries)
                or archive.testzip() is not None
            ):
                return "invalid_archive", None
            if suffix == ".zip":
                return "valid", None
            return _office(archive, suffix, columns, minimum, missing, capture)
    except RowDataError:
        raise
    except Exception:
        # Truncated or still-changing outputs must not escape the observer.
        return ("invalid_archive" if suffix == ".zip" else "invalid_document"), None


def inspect_pdf(handle: BinaryIO, missing: set[str]) -> str:
    try:
        from pypdf import PdfReader

        reader = PdfReader(handle, strict=True)
        if reader.is_encrypted or not 1 <= len(reader.pages) <= 512:
            return "invalid_pdf"
        for page in reader.pages:
            if page.mediabox.width <= 0 or page.mediabox.height <= 0:
                return "invalid_pdf"
            if missing:
                match_text(missing, page.extract_text() or "")
        return "valid"
    except ImportError:
        return "pdf_reader_unavailable"
    except Exception:
        return "invalid_pdf"
