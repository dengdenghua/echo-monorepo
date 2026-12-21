"""Remove workstation metadata from new, private Echo Office reports.

Only the writer of a fresh report calls finalize_generated. A resumed file is
checked as-is. Its sealed bytes must never be repaired during recovery.
"""

from __future__ import annotations

import hashlib
import os
import tempfile
from io import BytesIO
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

from defusedxml import ElementTree, minidom

from .research_contract import ResearchStop
from .research_delivery import DECK, DOCUMENT, PDF, SHEET

_MAX_FILE = 16 * 1024 * 1024
_MAX_PART = 6 * 1024 * 1024
_CORE = "docProps/core.xml"
_APP = "docProps/app.xml"
_CUSTOM = "docProps/custom.xml"
_WORKBOOK = "xl/workbook.xml"
_OOXML = (SHEET, DOCUMENT, DECK)
_XML = {_CORE, _APP, _CUSTOM, _WORKBOOK}
_IDENTITIES = {"creator", "lastModifiedBy"}
_LOCAL = {"Company", "Manager", "Template", "HyperlinkBase"}


def _require(ok: bool) -> None:
    if not ok:
        raise ResearchStop("office_metadata_unverified", "verification_failed")


def _properties(name: str, data: bytes) -> bytes:
    """Keep XML prefixes intact, including mc:Ignorable namespace lists."""
    _require(len(data) <= 512 * 1024)
    with minidom.parseString(data, forbid_dtd=True) as doc:
        changed = False
        for node in list(doc.getElementsByTagName("*")):
            tag = node.localName
            if name == _CORE and tag in _IDENTITIES:
                _require(not any(child.nodeType == child.ELEMENT_NODE for child in node.childNodes))
                for child in list(node.childNodes):
                    node.removeChild(child)
                node.appendChild(doc.createTextNode("Echo"))
            elif (name == _APP and tag in _LOCAL) or (
                name == _CUSTOM and tag == "property" and node.getAttribute("name") == "ICV"
            ):
                node.parentNode.removeChild(node)
            elif name == _WORKBOOK and tag == "absPath":
                # WPS and Excel normally wrap the directory hint in a single
                # compatibility choice. Do not remove a sibling feature.
                while node.parentNode.localName in ("Choice", "AlternateContent"):
                    parent = node.parentNode
                    _require(
                        [c for c in parent.childNodes if c.nodeType == c.ELEMENT_NODE] == [node]
                    )
                    node = parent
                _require(node.parentNode.localName == "workbook")
                node.parentNode.removeChild(node)
            else:
                continue
            changed = True
        return doc.toxml(encoding="utf-8") if changed else data


def _check_archive(source: ZipFile) -> None:
    from .windows_report_check import _package

    parts = source.infolist()
    _require(
        len(parts) < 400
        and len({i.filename.casefold() for i in parts}) == len(parts)
        and sum(i.file_size for i in parts) <= 48 * 1024 * 1024
        and all(i.file_size <= _MAX_PART for i in parts)
        and _CORE in source.namelist()
    )
    _package(source)


def _office_bytes(raw: bytes) -> bytes:
    out = BytesIO()
    with ZipFile(BytesIO(raw)) as source, ZipFile(out, "w") as target:
        _check_archive(source)
        for part in source.infolist():
            name = part.filename
            data = source.read(part)
            if name in _XML:
                data = _properties(name, data)
            # Do not copy archive comments, extra fields or workstation
            # attributes. All content and relationship parts stay intact.
            target.writestr(ZipInfo(name), data, compress_type=ZIP_DEFLATED)
    return out.getvalue()


def _pdf_bytes(raw: bytes) -> bytes:
    from pypdf import PdfReader, PdfWriter
    from pypdf.generic import DictionaryObject

    reader = PdfReader(BytesIO(raw))
    _require(not reader.is_encrypted and 1 <= len(reader.pages) <= 50)
    # Remove the old dictionaries BEFORE cloning. An incremental update
    # can leave the user's name in an unreferenced earlier revision.
    reader.trailer.pop("/Info", None)
    reader.root_object.pop("/Metadata", None)
    for page in reader.pages:
        # The flattened page and the object in the document's page
        # tree may be distinct. The writer follows the latter.
        page.pop("/Metadata", None)
        if page.indirect_reference is not None:
            source = page.indirect_reference.get_object()
            if not isinstance(source, DictionaryObject):
                raise ResearchStop("office_metadata_unverified", "verification_failed")
            source.pop("/Metadata", None)
    out = BytesIO()
    # PdfWriter.__enter__ initializes an empty writer and loses the clone.
    writer = PdfWriter(clone_from=reader)
    try:
        writer.add_metadata({"/Author": "Echo", "/Creator": "Echo"})
        writer.write(out)
        _require(len(writer.pages) == len(reader.pages))
    finally:
        writer.close()
    return out.getvalue()


def _verify(name: str, data: bytes) -> None:
    _require(128 < len(data) <= _MAX_FILE)
    if name == PDF:
        from pypdf import PdfReader

        pdf = PdfReader(BytesIO(data))
        _require(
            not pdf.is_encrypted
            and 1 <= len(pdf.pages) <= 50
            and dict(pdf.metadata or {}) == {"/Author": "Echo", "/Creator": "Echo"}
            and "/Metadata" not in pdf.root_object
            and all("/Metadata" not in page for page in pdf.pages)
        )
        return
    _require(name in _OOXML)
    with ZipFile(BytesIO(data)) as archive:
        _check_archive(archive)
        for part in _XML.intersection(archive.namelist()):
            root = ElementTree.fromstring(archive.read(part), forbid_dtd=True)
            for node in root.iter():
                tag = node.tag.rsplit("}", 1)[-1]
                if part == _CORE and tag in _IDENTITIES:
                    _require(node.text == "Echo" and not len(node))
                if part == _APP:
                    _require(tag not in _LOCAL)
                if part == _CUSTOM:
                    _require(tag != "property" or node.get("name") != "ICV")
                if part == _WORKBOOK:
                    _require(tag != "absPath")


def portable_copy(name: str, original: bytes) -> bytes:
    """For a newly generated report part, before capturing its first digest."""
    _require(name in (*_OOXML, PDF) and 128 < len(original) <= _MAX_FILE)
    try:
        clean = _pdf_bytes(original) if name == PDF else _office_bytes(original)
        _verify(name, clean)
        return clean
    except ResearchStop:
        raise
    except Exception as exc:
        raise ResearchStop("office_metadata_unverified", "verification_failed") from exc


def _read_part(path: Path) -> tuple[bytes, str]:
    from .windows_report_check import file_digest

    before = file_digest(path)
    with path.open("rb") as handle:
        raw = handle.read(_MAX_FILE + 1)
    _require(hashlib.sha256(raw).hexdigest() == before)
    return raw, before


def finalize_generated(path: Path) -> None:
    """Replace just the owned staging file after its Office document closes."""
    from .windows_report_check import file_digest

    _require(path.name in (*_OOXML, PDF))
    original, before = _read_part(path)
    result = portable_copy(path.name, original)
    temp: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(
            dir=path.parent, prefix=".echo-properties-", delete=False
        ) as handle:
            temp = Path(handle.name)
            handle.write(result)
        _require(file_digest(temp) == hashlib.sha256(result).hexdigest())
        if file_digest(path) != before:
            raise ResearchStop("report_changed", "verification_failed")
        os.replace(temp, path)
        temp = None
    finally:
        if temp is not None:
            temp.unlink(missing_ok=True)


def verify_properties(folder: Path, proofs: dict[str, str]) -> None:
    """Independent final and checkpoint check, including restored files."""
    from .windows_report_check import file_digest

    try:
        from .review_checklist import CHECKLIST

        _require(bool(proofs) and set(proofs) <= {*_OOXML, PDF, CHECKLIST})
        if any(file_digest(folder / n) != h for n, h in proofs.items()):
            raise ResearchStop("report_changed", "verification_failed")
        for name, expected in proofs.items():
            if name in (*_OOXML, PDF):
                with (folder / name).open("rb") as stream:
                    raw = stream.read(_MAX_FILE + 1)
                if hashlib.sha256(raw).hexdigest() != expected:
                    raise ResearchStop("report_changed", "verification_failed")
                _verify(name, raw)
    except ResearchStop:
        raise
    except Exception as exc:
        raise ResearchStop("office_metadata_unverified", "verification_failed") from exc
