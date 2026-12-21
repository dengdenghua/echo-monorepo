"""Package-level checks run offline without touching any desktop application."""

from __future__ import annotations

from xml.sax.saxutils import escape
from zipfile import ZipFile

import pytest

from runtime.execution.suckers.research_contract import (
    Finding,
    Inquiry,
    ResearchStop,
    validate_findings,
)
from runtime.execution.suckers.windows_report_check import (
    _W,
    _X,
    _expected_paragraphs,
    check_document,
    check_pdf,
    check_sheet,
    matrix,
    summary_formula,
)

_DATA = [
    Finding("Cedar", "The garden", "The garden £1.20", "https://catalog.test/a", "1.20", "GBP"),
    Finding("Maple", "A book", "A book £2.30", "https://catalog.test/b", "2.30", "GBP"),
]
_PLAN = Inquiry(("Cedar", "Maple"), 1, "price", "lowest")


def _workbook(path, defect):
    namespace = _X[1:-1]

    def cell(ref, text):
        return f'<c r="{ref}" t="inlineStr"><is><t>{escape(str(text))}</t></is></c>'

    with ZipFile(path, "w") as zf:
        zf.writestr(
            "xl/workbook.xml",
            f'<workbook xmlns="{namespace}"><sheets><sheet name="Research"/></sheets></workbook>',
        )
        content: list[str] = []
        for i, row in enumerate(matrix(_DATA), 1):
            content.extend(cell(f"{c}{i}", value) for c, value in zip("ABCDEFG", row, strict=True))
        content.append(cell("C4", "incorrect" if defect == "label" else "金额合计"))
        formula = "1+2.50" if defect == "formula" else summary_formula(_DATA)
        total = "3.49" if defect == "total" else "3.50"
        content.append(f'<c r="D4"><f>{formula}</f><v>{total}</v></c>')
        if defect == "extra":
            content.append(cell("B5", "unrequested"))
        if defect == "duplicate":
            content.append(cell("D2", "1.20"))
        xml = f'<worksheet xmlns="{namespace}"><sheetData><row>{"".join(content)}</row></sheetData></worksheet>'
        zf.writestr("xl/worksheets/sheet1.xml", xml)
        if defect == "other_sheet":
            zf.writestr("xl/worksheets/sheet2.xml", xml)
        if defect == "external":
            zf.writestr(
                "_rels/.rels",
                '<Relationships><Relationship TargetMode="External" Target="https://catalog.test/"/></Relationships>',
            )


@pytest.mark.parametrize(
    "defect,code",
    [
        ("label", "spreadsheet_label_mismatch"),
        ("formula", "spreadsheet_formula_mismatch"),
        ("total", "spreadsheet_total_mismatch"),
        ("extra", "unexpected_spreadsheet_data"),
        ("duplicate", "duplicate_cell"),
        ("other_sheet", "unexpected_worksheets"),
        ("external", "office_external_relationship"),
    ],
)
def test_wrong_sheet_content_or_structure_cannot_be_published(tmp_path, defect, code):
    path = tmp_path / "data.xlsx"
    _workbook(path, None)
    check_sheet(path, _DATA)
    _workbook(path, defect)
    with pytest.raises(ResearchStop, match=code):
        check_sheet(path, _DATA)


def _document(path, paragraphs):
    def p(text):
        return f"<w:p><w:r><w:t>{escape(text)}</w:t></w:r></w:p>"

    items = []
    i = 0
    while i < len(paragraphs):
        if paragraphs[i] in ("R001", "R002"):
            cells = "".join(f"<w:tc>{p(s)}</w:tc>" for s in paragraphs[i : i + 3])
            items.append(f"<w:tbl><w:tr>{cells}</w:tr></w:tbl>")
            i += 3
        else:
            items.append(p(paragraphs[i]))
            i += 1
    with ZipFile(path, "w") as zf:
        zf.writestr(
            "word/document.xml",
            f'<w:document xmlns:w="{_W[1:-1]}"><w:body>{"".join(items)}</w:body></w:document>',
        )


@pytest.mark.parametrize("defect", ["topic", "source", "headline", "price", "extra"])
def test_document_checks_heading_and_attribution_in_order(tmp_path, defect):
    path = tmp_path / "brief.docx"
    expected = _expected_paragraphs(_DATA, validate_findings(_PLAN, _DATA), _PLAN)
    _document(path, expected)
    check_document(path, _DATA, expected)
    altered = list(expected)
    if defect in ("topic", "source"):
        indices = [altered.index(r.topic if defect == "topic" else r.source) for r in _DATA]
        a, b = indices
        altered[a], altered[b] = altered[b], altered[a]
    if defect == "headline":
        altered[2] = altered[2].replace("3.50", "3.51")
    if defect == "price":
        altered[altered.index("GBP 2.30")] = "GBP 3.50"
    if defect == "extra":
        altered.insert(-1, "unverified note")
    _document(path, altered)
    with pytest.raises(ResearchStop, match="document_"):
        check_document(path, _DATA, expected)


@pytest.mark.parametrize(
    ("prefix", "text", "crop", "failure"),
    [
        ("", "", False, ""),
        ("q 0 0 400 500 re W n", "", False, ""),
        ("q 1 0 0 -1 0 500 cm", "", False, ""),
        ("q /Transparent gs Q", "", False, ""),
        ("", "", True, "pdf_text_outside_page"),
        ("q -10 390 150 90 re W* n", "", False, "pdf_text_outside_page"),
        ("q 1 0 0 1 -600 0 cm", "", False, "pdf_text_outside_page"),
        ("q .01 0 0 .01 0 0 cm", "", False, "pdf_tiny_text"),
        ("q /Transparent gs", "", False, "pdf_invisible_text"),
        ("", "3 Tr", False, "pdf_invisible_text"),
        ("", "7 Tr", False, "pdf_invisible_text"),
        ("", "0 Tz", False, "pdf_tiny_text"),
        ("", "800 Ts", False, "pdf_text_outside_page"),
        ("", "1 0 1 .01 30 300 Tm", False, "pdf_tiny_text"),
    ],
)
def test_report_export_checks_painted_text_not_only_extractable_strings(
    tmp_path, prefix, text, crop, failure
):
    pypdf = pytest.importorskip("pypdf")
    from pypdf.generic import (
        DecodedStreamObject,
        DictionaryObject,
        FloatObject,
        NameObject,
        RectangleObject,
    )

    def entry(**fields):
        return DictionaryObject({NameObject("/" + k): v for k, v in fields.items()})

    pdf = pypdf.PdfWriter()
    page = pdf.add_blank_page(400, 500)
    if crop:
        page.cropbox = RectangleObject([0, 390, 390, 490])
    page[NameObject("/Resources")] = entry(
        Font=entry(
            Main=entry(
                Type=NameObject("/Font"),
                Subtype=NameObject("/Type1"),
                BaseFont=NameObject("/Helvetica"),
            )
        ),
        ExtGState=entry(Transparent=entry(ca=FloatObject(0))),
    )
    end = "Q" if prefix.startswith("q ") and not prefix.endswith("Q") else ""
    stream = DecodedStreamObject()
    stream.set_data(
        f"{prefix} BT /Main 12 Tf 30 420 Td (1) Tj 0 -90 Td {text} (Report) Tj ET {end}".encode(
            "ascii"
        )
    )
    page.replace_contents(stream)
    path = tmp_path / "report.pdf"
    pdf.write(path)
    visible = pypdf.PdfReader(path).pages[0].extract_text()
    assert "Report" in visible
    if failure:
        with pytest.raises(ResearchStop, match=failure):
            check_pdf(path, ["Report"])
    else:
        check_pdf(path, ["Report"])


@pytest.mark.parametrize(
    "pages",
    [
        [(1, "one"), (1, "one"), (2, "two")],
        [(1, "one"), (2, "one"), (3, "two")],
        [(2, "two"), (1, "one")],
        [(1, "one"), (2, "unverified"), (3, "two")],
        [(1, "one")],
    ],
)
def test_pdf_rejects_extra_missing_or_wrong_pages(tmp_path, pages):
    pypdf = pytest.importorskip("pypdf")
    from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

    path = tmp_path / "brief.pdf"

    def make(content):
        doc = pypdf.PdfWriter()
        font = DictionaryObject(
            {
                NameObject("/Type"): NameObject("/Font"),
                NameObject("/Subtype"): NameObject("/Type1"),
                NameObject("/BaseFont"): NameObject("/Helvetica"),
            }
        )
        for n, text in content:
            page = doc.add_blank_page(400, 500)
            page[NameObject("/Resources")] = DictionaryObject(
                {
                    NameObject("/Font"): DictionaryObject({NameObject("/Main"): font}),
                }
            )
            stream = DecodedStreamObject()
            stream.set_data(
                f"BT /Main 12 Tf 30 420 Td ({n}) Tj 0 -90 Td ({text}) Tj ET".encode("ascii")
            )
            page.replace_contents(stream)
        with path.open("wb") as target:
            doc.write(target)

    expected = ["one", "two"]
    make([(1, "one"), (2, "two")])
    check_pdf(path, expected)
    make(pages)
    with pytest.raises(ResearchStop, match="pdf_"):
        check_pdf(path, expected)


@pytest.mark.parametrize(
    "source,rendered",
    [
        ("🇦🇺", "旗帜 AU"),
        ("🇿🇦", "旗帜 ZA"),
        ("AU", "AU"),
        ("🇫🇷 Paris", "🇫🇷 Paris"),
        ("🇨", "🇨"),
        ("🇩🇪🇸🇪", "🇩🇪🇸🇪"),
        ("🌐", "🌐"),
    ],
)
def test_only_unsupported_flag_pairs_use_letter_codes_in_print(source, rendered):
    from runtime.execution.suckers.research_contract import table_row
    from runtime.execution.suckers.research_delivery import printable_cell
    from runtime.execution.suckers.windows_report_check import _expected_grids

    row = table_row("Local", ["Symbol", "Metric"], [source, "123"], "https://catalog.test/b")
    assert matrix([row])[1][1] == source
    assert printable_cell(source) == rendered
    assert _expected_grids([row], 0)[0][1][1][1] == rendered


@pytest.mark.parametrize("column_count", [2, 6, 7, 16, 17, 23])
def test_structured_table_requires_all_cells_even_at_far_right(tmp_path, column_count):
    from string import ascii_uppercase

    from runtime.evals.review_computer_reports import _readback
    from runtime.execution.suckers.research_contract import table_row

    columns = [f"Column {j}" for j in range(column_count)]
    rows = [
        table_row(
            "本页",
            columns,
            [f"A{i}-{j}" if j else "" for j in range(column_count)],
            "https://catalog.test/",
        )
        for i in (1, 2)
    ]
    plan = Inquiry(("本页",), 2, "text", "first", True, 1, "entry")
    digest = validate_findings(plan, rows)
    grid = matrix(rows)
    namespace = _X[1:-1]
    path = tmp_path / "output.xlsx"

    def make(edited):
        with ZipFile(path, "w") as zf:
            zf.writestr(
                "xl/workbook.xml",
                f'<workbook xmlns="{namespace}"><sheets><sheet name="Research"/></sheets></workbook>',
            )
            cells = []
            for i, record in enumerate(edited, 1):
                for j, v in enumerate(record):
                    if v:
                        cells.append(
                            f'<c r="{ascii_uppercase[j]}{i}" t="inlineStr"><is><t>{escape(v)}</t></is></c>'
                        )
            cells.append('<c r="C4" t="inlineStr"><is><t>条目合计</t></is></c>')
            cells.append('<c r="D4"><f>COUNTA(A2:A3)</f><v>2</v></c>')
            zf.writestr(
                "xl/worksheets/sheet1.xml",
                f'<worksheet xmlns="{namespace}"><sheetData><row>{"".join(cells)}</row></sheetData></worksheet>',
            )

    make(grid)
    check_sheet(path, rows)
    assert _readback(path, plan, 2) == rows
    for index, col in ((0, 1), (1, 1), (2, column_count), (2, column_count + 2)):
        invalid = [list(r) for r in grid]
        invalid[index][col] = "wrong"
        make(invalid)
        with pytest.raises(ResearchStop, match="spreadsheet_data_mismatch"):
            check_sheet(path, rows)
    content = " ".join(_expected_paragraphs(rows, digest, plan))
    for key in columns:
        assert key in content
    assert "—" in content and f"A2-{column_count - 1}" in content


def test_balance_compact_headers_with_long_notes():
    from runtime.execution.suckers.windows_report import _field_widths

    headers = (
        "ID",
        "MEMORY",
        "DRIVER/SOFTWARE SUPPORT",
        "FEET",
        "SWITCH USED",
        "SENSOR NAME",
        "MAX DPI",
        "MAX RATE (HZ)",
        "OTHER",
        "MSRP (USD)",
        "PRODUCT PAGE",
    )
    data = (
        "R001",
        "yes",
        "yes",
        "no",
        "optical",
        "pixel family",
        "1600",
        "125",
        "light",
        "12.50",
        "https://example.org/" + "x" * 60,
    )
    plain = _field_widths([headers, data], 746, False)
    wide = _field_widths([headers, data], 746, True)
    assert sum(wide) == pytest.approx(746)
    assert wide[0] == plain[0] == 44
    assert wide[2] > plain[2] and wide[2] >= 92
    assert wide[-1] == plain[-1]
    assert min(wide) >= 40
    # On narrow sheets the word estimates can exceed the paper width.
    for label in ("測試長度", "X" * 100, "abc/def", ""):
        grid = [("ID", *([label] * 10)), data]
        original = _field_widths(grid, 375, False)
        fitted = _field_widths(grid, 375, True)
        assert fitted == original
        assert sum(fitted) == pytest.approx(375)
        assert min(fitted) > 0


@pytest.mark.parametrize(
    "width,groups",
    [(10, [10]), (11, [6, 5]), (17, [9, 8]), (20, [10, 10]), (21, [7, 7, 7]), (23, [8, 8, 7])],
)
def test_wide_tables_retain_row_ids_and_column_boundaries(tmp_path, monkeypatch, width, groups):
    from unittest.mock import MagicMock

    from runtime.execution.suckers import windows_report as office
    from runtime.execution.suckers.research_contract import RunLog, table_row

    columns = [f"列 {j + 1}" for j in range(width)]
    values = [["0007", *([""] * (width - 1))], [str(j + 1) for j in range(width)]]
    rows = [table_row("本页", columns, cells, "https://catalog.test/") for cells in values]
    plan = Inquiry(("本页",), 2, "text", "first", True, 1, "entry")
    digest = validate_findings(plan, rows)
    doc = MagicMock()
    doc.PageSetup.PageWidth = 842
    grids = {}

    def para(v):
        return f"<w:p><w:r><w:t>{escape(v)}</w:t></w:r></w:p>"

    def record_table(doc, paragraph, start, section, width, log, *, paired, compact):
        assert start == 0 and not paired and compact == (len(columns) > 10)
        body = [("编号", *(key for key, _ in section[0].fields))]
        for i, row in enumerate(section, 1):
            body.append((f"R{i:03d}", *(value or "—" for _, value in row.fields)))
        grids[paragraph] = body

    monkeypatch.setattr(office, "_report_table", record_table)
    office._compose(doc, rows, plan, digest, RunLog(lambda: False))
    actual = [grids[p] for p in sorted(grids)]
    assert [len(part[0]) - 1 for part in actual] == groups
    assert [k for part in actual for k in part[0][1:]] == columns
    for i, line in enumerate(values, 1):
        assert all(part[i][0] == f"R{i:03d}" for part in actual)
        assert [c for part in actual for c in part[i][1:]] == [v or "—" for v in line]

    xml = []
    for n, text in enumerate(doc.Content.Text.split("\r"), 1):
        if n not in grids:
            xml.append(para(text))
            continue
        assert not text
        xml.append("<w:tbl>")
        for cells in grids[n]:
            xml.append(
                "<w:tr>" + "".join("<w:tc>" + para(s) + "</w:tc>" for s in cells) + "</w:tr>"
            )
        xml.append("</w:tbl>")
    path = tmp_path / "brief.docx"
    expected = _expected_paragraphs(rows, digest, plan)

    def make(body):
        with ZipFile(path, "w") as archive:
            archive.writestr(
                "word/document.xml",
                f'<w:document xmlns:w="{_W[1:-1]}"><w:body>{body}</w:body></w:document>',
            )

    body = "".join(xml)
    make(body)
    check_document(path, rows, expected)
    make(body.replace(f">{width}<", ">x<"))
    with pytest.raises(ResearchStop, match="document_row_mismatch"):
        check_document(path, rows, expected)
    make(body.replace("</w:tr>", "</w:tr></w:tbl><w:tbl>", 1))
    with pytest.raises(ResearchStop, match="document_table_mismatch"):
        check_document(path, rows, expected)


def test_report_review_can_restore_prices_and_reject_duplicate_cells(tmp_path):
    from runtime.evals.review_computer_reports import _readback

    path = tmp_path / "data.xlsx"
    _workbook(path, "")
    assert _readback(path, _PLAN, 2) == _DATA
    _workbook(path, "duplicate")
    with pytest.raises(ResearchStop, match="duplicate_cell"):
        _readback(path, _PLAN, 2)


@pytest.mark.parametrize(
    "mode", ["bad_key", "duplicate", "missing", "omitted_engine", "unverified", "wrong_root"]
)
def test_review_never_treats_missing_or_untrusted_results_as_success(tmp_path, mode):
    import json

    from runtime.evals._research_grade import LONG_CATALOG
    from runtime.evals.review_computer_reports import review_run

    task = LONG_CATALOG
    rec = dict(
        case=task.key,
        start=task.start,
        goal=task.goal,
        windows_engine="wps",
        tool="browser_office_report",
        status="success",
        verified_receipt=True,
        passed=True,
        matches=True,
        actual_sha256="a",
        answer_sha256="a",
        verification={"details": {"folder": "../outside"}},
    )
    cases = [rec]
    requested = [task.key]
    manifest = {"suite": "echo.research.live.v1", "cases": cases, "selected": requested}
    if mode == "bad_key":
        rec["case"] = requested[0] = "../outside"
    if mode == "duplicate":
        cases.append(rec)
    if mode == "missing":
        cases.clear()
    if mode == "omitted_engine":
        rec.pop("windows_engine")
    if mode == "unverified":
        rec["verified_receipt"] = False
    (tmp_path / "trials.json").write_text(json.dumps(manifest), encoding="utf8")
    with pytest.raises(ResearchStop):
        review_run(tmp_path)
