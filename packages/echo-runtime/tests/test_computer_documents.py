"""Closed-loop desktop file checks without an installed Office suite."""

from __future__ import annotations

from typing import Any
from zipfile import ZipFile

import pytest

from runtime.execution.suckers.computer_outcome import bind_outcome
from runtime.execution.suckers.computer_workflow import FileWorkflow

_R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
_XML = "http://schemas.openxmlformats.org/"
_DATA = "application/vnd.openxmlformats-officedocument."


def _relations(*links):
    body = "".join(
        f'<Relationship Id="rId{i}" Type="{_R}/{kind}" Target="{url}"/>'
        for i, (kind, url) in enumerate(links, 1)
    )
    return f'<Relationships xmlns="{_XML}package/2006/relationships">{body}</Relationships>'


def _make(path, main, content, parts):
    with ZipFile(path, "w") as archive:
        archive.writestr("_rels/.rels", _relations(("officeDocument", main)))
        archive.writestr(
            "[Content_Types].xml",
            f'<Types xmlns="{_XML}package/2006/content-types"><Override PartName="/{main}" ContentType="{_DATA}{content}.main+xml"/></Types>',
        )
        for name, text in parts.items():
            archive.writestr(name, text)


def _workbook(path):
    ns = _XML + "spreadsheetml/2006/main"
    _make(
        path,
        "xl/workbook.xml",
        "spreadsheetml.sheet",
        {
            "xl/workbook.xml": f'<workbook xmlns="{ns}" xmlns:r="{_R}"><sheets><sheet name="other" state="hidden" r:id="rId1"/><sheet name="Check" r:id="rId2"/></sheets></workbook>',
            "xl/_rels/workbook.xml.rels": _relations(
                ("worksheet", "worksheets/first.xml"),
                ("worksheet", "/xl/worksheets/chosen.xml"),
                ("sharedStrings", "sharedStrings.xml"),
            ),
            "xl/sharedStrings.xml": f'<sst xmlns="{ns}"><si><t>Code</t></si><si><t>Not a record</t></si><si><t>004</t></si></sst>',
            "xl/worksheets/first.xml": f'<worksheet xmlns="{ns}"><sheetData><row><c t="s"><v>1</v></c></row></sheetData></worksheet>',
            "xl/worksheets/chosen.xml": f"""<worksheet xmlns="{ns}"><sheetData>
        <row><c r="B1" t="s"><v>0</v></c><c r="D1" t="inlineStr"><is><t>Cost</t></is></c></row>
        <row><c r="B2" t="s"><v>2</v></c><c r="D2"><v>120</v></c></row>
        <row hidden="1"><c r="B3" t="s"><v>1</v></c><c r="D3"><v>11</v></c></row>
        <row><c r="D4"><f>SUM(D2:D3)</f><v>131</v></c></row>
        </sheetData></worksheet>""",
        },
    )


def _word(path):
    _make(
        path,
        "word/document.xml",
        "wordprocessingml.document",
        {
            "word/document.xml": f"""<w:document xmlns:w="{_XML}wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Office </w:t></w:r><w:r><w:t>record 004</w:t></w:r></w:p>
        <w:p><w:r><w:t>Approved</w:t></w:r></w:p></w:body></w:document>""",
            "docProps/core.xml": "<meta>Other text</meta>",
        },
    )


def _slides(path):
    ns = _XML + "presentationml/2006/main"
    drawing = _XML + "drawingml/2006/main"
    _make(
        path,
        "ppt/presentation.xml",
        "presentationml.presentation",
        {
            "ppt/presentation.xml": f'<p:presentation xmlns:p="{ns}" xmlns:r="{_R}"><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst></p:presentation>',
            "ppt/_rels/presentation.xml.rels": _relations(("slide", "slides/slide2.xml")),
            "ppt/slides/slide2.xml": f'<p:sld xmlns:p="{ns}" xmlns:a="{drawing}"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Office record 004</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>',
            "ppt/slides/slide1.xml": "<slide>Other text</slide>",
        },
    )


def _pdf(path):
    writer = pytest.importorskip("pypdf").PdfWriter()
    from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

    page = writer.add_blank_page(400, 500)
    font = DictionaryObject(
        {
            NameObject("/Type"): NameObject("/Font"),
            NameObject("/Subtype"): NameObject("/Type1"),
            NameObject("/BaseFont"): NameObject("/Helvetica"),
        }
    )
    page[NameObject("/Resources")] = DictionaryObject(
        {NameObject("/Font"): DictionaryObject({NameObject("/Main"): font})}
    )
    stream = DecodedStreamObject()
    stream.set_data(b"BT /Main 12 Tf 30 420 Td (Office record 004) Tj ET")
    page.replace_contents(stream)
    with path.open("wb") as dest:
        writer.write(dest)


@pytest.mark.parametrize(
    ("filename", "make"),
    [
        ("invoice.docx", _word),
        ("presentation.pptx", _slides),
        ("print.pdf", _pdf),
        ("notes.txt", lambda p: p.write_text("Office record 004", encoding="utf8")),
        ("notes.md", lambda p: p.write_text("Office    record 004", encoding="utf8")),
        ("source.csv", lambda p: p.write_text("item\nOffice record 004\n", encoding="utf8")),
    ],
)
def test_matches_only_local_body_content_without_echoing_terms(tmp_path, filename, make):
    conditions = dict(path=filename, kind="file")
    target = bind_outcome("", dict(conditions, required_text=["Office record", "004"]), tmp_path)
    other = bind_outcome("", dict(conditions, required_text=["Other text"]), tmp_path)
    assert target is not None and other is not None
    make(tmp_path / filename)
    good = target.observe()
    assert good.verified and good.details["matched_text_count"] == 2
    assert "004" not in good.details.values() and "Office" not in str(good.details)
    assert other.observe().code == "required_text_missing"


@pytest.mark.parametrize(
    ("args", "expected"),
    [
        (dict(columns=["Code", "Cost"], min_rows=1, required_text=["004", "120"]), "file_verified"),
        (dict(columns=["Code", "Cost"], min_rows=2), "insufficient_rows"),
        (dict(columns=["Code", "Price"]), "wrong_columns"),
        (dict(required_text=["Not a record"]), "required_text_missing"),
        (dict(required_text=["004 120"]), "required_text_missing"),
    ],
)
def test_requested_fields_in_first_visible_xlsx_sheet_skip_holes_hidden_rows_and_totals(
    tmp_path, args, expected
):
    target = bind_outcome("", dict(path="data.xlsx", kind="file", **args), tmp_path)
    assert target is not None
    _workbook(tmp_path / "data.xlsx")
    observed = target.observe()
    assert observed.code == expected
    if observed.verified:
        assert observed.details["rows"] == 1


@pytest.mark.parametrize(
    ("name", "member"),
    [
        ("fake.xlsx", "xl/workbook.xml"),
        ("fake.docx", "word/document.xml"),
        ("fake.pptx", "ppt/presentation.xml"),
    ],
)
def test_an_entry_name_alone_cannot_certify_an_office_file(tmp_path, name, member):
    target = bind_outcome("", dict(path=name, kind="file"), tmp_path)
    assert target is not None
    with ZipFile(tmp_path / name, "w") as archive:
        archive.writestr(member, "<empty/>")
    assert target.observe().code == "invalid_document"


@pytest.mark.parametrize(
    ("name", "rules"),
    [
        ("file.pdf", {"required_text": [""]}),
        ("file.pdf", {"required_text": None}),
        ("file.txt", {"required_text": ["A   B", "A B"]}),
        ("file.pdf", {"required_text": [True]}),
        ("file.docx", {"required_text": ["long" * 50]}),
        ("file.zip", {"required_text": ["item"]}),
        ("file.json", {"required_text": ["key"]}),
        ("file.png", {"min_rows": 1}),
    ],
)
def test_invalid_content_conditions_are_rejected_before_planning(tmp_path, name, rules):
    with pytest.raises(ValueError):
        bind_outcome("", dict(path=name, kind="file", **rules), tmp_path)


def test_pdf_markers_do_not_prove_a_valid_page_tree(tmp_path):
    pytest.importorskip("pypdf")
    target = bind_outcome("", dict(path="fake.pdf", kind="file"), tmp_path)
    (tmp_path / "fake.pdf").write_bytes(b"%PDF-1.7\ntruncated\n%%EOF")
    assert target is not None and target.observe().code == "invalid_pdf"


def test_cross_application_workflow_requires_each_deliverable_to_carry_the_reference(tmp_path):
    rules: dict[str, Any] = {
        "kind": "files",
        "files": [
            {
                "path": "order.xlsx",
                "columns": ["Code", "Cost"],
                "min_rows": 1,
                "required_text": ["004"],
            },
            {"path": "overview.docx", "required_text": ["004"], "after": [1]},
            {"path": "review.pptx", "required_text": ["004"], "after": [2]},
            {"path": "print.pdf", "required_text": ["004"], "after": [3]},
        ],
    }
    flow = FileWorkflow.bind(rules, tmp_path)
    for i, make in enumerate((_workbook, _word, _slides, _pdf)):
        assert not flow.observe().verified
        make(tmp_path / rules["files"][i]["path"])
        state = flow.advance(lambda _: True, lambda: False)
        assert state == ("complete" if i == 3 else "pending")
    assert flow.observe().verified
    (tmp_path / "overview.docx").write_bytes(b"other content")
    assert flow.observe().code == "confirmed_output_changed"
