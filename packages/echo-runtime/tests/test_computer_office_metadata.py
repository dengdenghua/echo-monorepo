"""Only newly generated private reports may have local author/path metadata removed."""

from __future__ import annotations

from hashlib import sha256
from io import BytesIO
from zipfile import ZipFile

import pytest
from defusedxml import ElementTree

from runtime.execution.suckers import office_metadata as meta
from runtime.execution.suckers.research_contract import ResearchStop
from runtime.execution.suckers.research_delivery import DECK, DOCUMENT, PDF, SHEET

_CORE = b"""<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties"
 xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Verified report</dc:title>
 <dc:creator>PERSONAL_A</dc:creator><cp:lastModifiedBy>PERSONAL_B</cp:lastModifiedBy></cp:coreProperties>"""
_BOOK = (
    rb"""<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"
 xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"
 xmlns:x="http://schemas.microsoft.com/office/spreadsheetml/2010/11/ac" mc:Ignorable="x">
 """
    rb"""<mc:AlternateContent><mc:Choice Requires="x"><x:absPath url="C:\Users\PERSONAL_DIR\work\"/></mc:Choice></mc:AlternateContent>"""  # lint: allow-user-path
    rb"""
 <sheets><sheet name="Summary" sheetId="1"/></sheets></workbook>"""
)


def _new(name=SHEET, *, book=_BOOK, core=_CORE, additional=None):
    out = BytesIO()
    with ZipFile(out, "w") as data:
        data.comment = b"PERSONAL_COMMENT"
        data.writestr("docProps/core.xml", core)
        data.writestr(
            "docProps/app.xml",
            b"<Properties><Company>PERSONAL_CO</Company><Template>PERSONAL_TEMP</Template></Properties>",
        )
        data.writestr(
            "docProps/custom.xml",
            b'<Properties><property name="ICV">PERSONAL_ID</property><property name="CalculationRule">rule</property></Properties>',
        )
        if name == SHEET:
            data.writestr("xl/workbook.xml", book)
        data.writestr("data.bin", b"same released contents" * 10)
        if additional:
            data.writestr(*additional)
    return out.getvalue()


def _parts(data):
    with ZipFile(BytesIO(data)) as arch:
        return {key: arch.read(key) for key in arch.namelist()}


@pytest.mark.parametrize("name", [SHEET, DOCUMENT, DECK])
def test_own_generated_file_is_portable_before_hashing_and_rechecked_without_change(tmp_path, name):
    original = _new(name)
    target = tmp_path / name
    target.write_bytes(original)
    with pytest.raises(ResearchStop, match="office_metadata_unverified"):
        meta.verify_properties(tmp_path, {name: sha256(original).hexdigest()})
    assert target.read_bytes() == original
    meta.finalize_generated(target)
    saved = target.read_bytes()
    parts = _parts(saved)
    assert parts["data.bin"] == _parts(original)["data.bin"]
    assert b"PERSONAL" not in b"".join(parts.values()) and b"PERSONAL" not in saved
    assert b"Verified report" in parts["docProps/core.xml"]
    assert parts["docProps/core.xml"].count(b">Echo<") == 2
    assert b"CalculationRule" in parts["docProps/custom.xml"]
    if name == SHEET:
        book = parts["xl/workbook.xml"]
        assert b"absPath" not in book and b"AlternateContent" not in book
        assert b"xmlns:x=" in book and b'mc:Ignorable="x"' in book
        assert ElementTree.fromstring(book).find(".//{*}sheet").get("name") == "Summary"
    meta.verify_properties(tmp_path, {name: sha256(saved).hexdigest()})
    assert target.read_bytes() == saved and list(tmp_path.iterdir()) == [target]
    with pytest.raises(ResearchStop, match="report_changed"):
        meta.verify_properties(tmp_path, {name: sha256(original).hexdigest()})


@pytest.mark.parametrize(
    "raw",
    [
        b"broken" * 100,
        _new(core=b'<!DOCTYPE x [<!ENTITY secret "secret">]><x>&secret;</x>'),
        _new(book=_BOOK.replace(b"</mc:Choice>", b"<other/></mc:Choice>")),
        _new(additional=("xl/VbaProject.bin", b"not a document")),
        _new(
            additional=(
                "_rels/.rels",
                b'<Relationships><Relationship TargetMode="External"/></Relationships>',
            )
        ),
        _new(additional=("docProps/CORE.xml", _CORE)),
    ],
)
def test_refuse_unsafe_or_unparseable_package_instead_of_repairing_it(tmp_path, raw):
    p = tmp_path / SHEET
    p.write_bytes(raw)
    with pytest.raises(ResearchStop):
        meta.finalize_generated(p)
    assert p.read_bytes() == raw and list(tmp_path.iterdir()) == [p]


@pytest.mark.parametrize("target", [None, 7, b"not a page"])
def test_unknown_indirect_page_stops_before_cloning(monkeypatch, target):
    from types import SimpleNamespace

    pypdf = pytest.importorskip("pypdf")

    class Page(dict):
        indirect_reference = SimpleNamespace(get_object=lambda: target)

    reader = SimpleNamespace(is_encrypted=False, pages=[Page()], root_object={}, trailer={})
    monkeypatch.setattr(pypdf, "PdfReader", lambda _: reader)
    monkeypatch.setattr(pypdf, "PdfWriter", lambda **_: pytest.fail("unsafe clone"))
    with pytest.raises(ResearchStop, match="office_metadata_unverified"):
        meta._pdf_bytes(b"document")


def test_never_replace_a_substituted_report_or_an_unrelated_file(tmp_path, monkeypatch):
    original = _new()
    destination = tmp_path / SHEET
    destination.write_bytes(original)
    alias = tmp_path / "notes.xlsx"
    alias.write_bytes(original)
    with pytest.raises(ResearchStop):
        meta.finalize_generated(alias)
    other = b"unrelated" * 150
    clean = meta.portable_copy

    def swap(name, raw):
        destination.write_bytes(other)
        return clean(name, raw)

    monkeypatch.setattr(meta, "portable_copy", swap)
    with pytest.raises(ResearchStop, match="report_changed"):
        meta.finalize_generated(destination)
    assert destination.read_bytes() == other and alias.read_bytes() == original
    assert set(tmp_path.iterdir()) == {alias, destination}


def test_no_metadata_mutation_through_a_hard_link(tmp_path):
    target = tmp_path / SHEET
    target.write_bytes(_new())
    try:
        (tmp_path / "link.xlsx").hardlink_to(target)
    except OSError:
        pytest.skip("filesystem does not support hard links")
    before = target.read_bytes()
    with pytest.raises(ResearchStop, match="invalid_office_file"):
        meta.finalize_generated(target)
    assert before == target.read_bytes()


@pytest.mark.parametrize("chinese, notice", [(True, "未发布"), (False, "files were withheld")])
def test_unverifiable_properties_tell_the_user_no_files_were_published(chinese, notice):
    from runtime.execution.misc.computer_evidence import stop_message

    response = stop_message("verification_failed", "office_metadata_unverified", chinese=chinese)
    assert notice in response and "office_metadata_unverified" not in response


def test_pdf_info_xmp_and_prior_bytes_are_removed_but_pages_and_outline_survive(tmp_path):
    pdf = pytest.importorskip("pypdf")
    from pypdf.generic import DecodedStreamObject, NameObject

    source = pdf.PdfWriter()
    source.add_metadata({"/Author": "PERSONAL_PDF", "/Company": "PERSONAL_CO"})
    page = source.add_blank_page(width=501, height=701)
    source.add_blank_page(width=502, height=702)
    source.add_outline_item(title="Start", page_number=0)
    for target in (source.root_object, page):
        data = DecodedStreamObject()
        data.set_data(b"<xmp>PERSONAL_XMP</xmp>")
        target[NameObject("/Metadata")] = source._add_object(data)
    buf = BytesIO()
    source.write(buf)
    path = tmp_path / PDF
    path.write_bytes(buf.getvalue())
    with pytest.raises(ResearchStop, match="office_metadata_unverified"):
        meta.verify_properties(tmp_path, {PDF: sha256(path.read_bytes()).hexdigest()})
    meta.finalize_generated(path)
    output = path.read_bytes()
    checked = pdf.PdfReader(BytesIO(output))
    assert b"PERSONAL" not in output and checked.metadata.author == "Echo"
    assert [p.mediabox.width for p in checked.pages] == [501, 502]
    assert checked.outline[0].title == "Start"
    meta.verify_properties(tmp_path, {PDF: sha256(output).hexdigest()})
