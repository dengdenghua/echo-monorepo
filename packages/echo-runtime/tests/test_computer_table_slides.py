"""A presentation for original-order tables must retain every source cell."""

from __future__ import annotations

from dataclasses import replace

import pytest

from runtime.execution.suckers.research_contract import (
    Inquiry,
    ResearchStop,
    table_row,
    validate_findings,
)
from runtime.execution.suckers.research_delivery import (
    SLIDES_FIRST,
    WRITER_FIRST,
    Delivery,
    ReportPreview,
)
from runtime.execution.suckers.windows_presentation_layout import HEIGHT, WIDTH, layout
from runtime.execution.suckers.windows_report_check import _source_cells


def source(columns=None, values=None):
    headers = columns or [
        "Identifier",
        "Width (mm)",
        "Area of the cross section (mm²)",
        "Mass of one thousand units (grams)",
        "Resistance per unit length (Ohm)",
    ]
    cells = values or [
        ["0000", "460", "212000", "640", "0.049"],
        ["000", "410", "168000", "509", "0.062"],
        ["00", "365", "133000", "403", "0.079"],
        ["0", "324", "106000", "318", "0.099"],
    ]
    plan = Inquiry(
        (headers[0],),
        len(cells),
        "text",
        "first",
        table_only=True,
        table_mode="column",
        required_columns=tuple(headers[:2]) if len(headers) > 1 else (),
    )
    rows = [table_row(headers[0], headers, v, "https://public.test/units/") for v in cells]
    digest = validate_findings(plan, rows)
    return plan, rows, digest


def tables(plan, rows, digest, apps=WRITER_FIRST):
    delivery = Delivery.parse({"apps": list(apps), "focus": "count"}, plan)
    assert delivery.source_grid
    cover, *pages = layout(plan, rows, digest, delivery)
    assert pages and cover
    for page in [cover, *pages]:
        for box in page:
            assert 0 <= box.x < box.x + box.w <= WIDTH
            assert 0 <= box.y < box.y + box.h <= HEIGHT
            if box.text:
                assert box.size >= 11
                assert "…" not in box.text
    return [[(b.x, b.y, b.w, b.h, b.text) for b in pg if b.text] for pg in pages]


@pytest.mark.parametrize("apps", [WRITER_FIRST, SLIDES_FIRST])
def test_numeric_strings_and_trailing_values_are_separate_text_shapes(apps):
    plan, rows, digest = source()
    pages = tables(plan, rows, digest, apps)
    assert len(pages) == 1
    saved = [b[4] for b in pages[0]]
    for value in ("0000", "000", "00", "0", "640", "318", "0.049", "0.099"):
        assert saved.count(value) == 1
    _source_cells(pages, rows, grid=True)


@pytest.mark.parametrize("label", ["ISO A 系列", "Women’s shoe sizes", "超长范围" * 17, "W" * 70])
def test_selected_scope_survives_each_format_without_relabelling_source_headers(label, tmp_path):
    from html import unescape
    from xml.sax.saxutils import escape
    from zipfile import ZipFile

    from runtime.execution.suckers.review_checklist import checklist
    from runtime.execution.suckers.windows_report_check import (
        _expected_paragraphs,
        check_sheet,
        matrix,
        sheet_columns,
        summary_formula,
    )

    plan, rows, digest = source()
    plan = replace(plan, lookup_section=label, lookup_catalogue="a" * 64)
    assert validate_findings(plan, rows) == digest
    delivery = Delivery.parse({"apps": list(WRITER_FIRST), "focus": "count"}, plan)
    snapshot = ReportPreview.capture(plan, rows, delivery, digest)
    snapshot.check()
    with pytest.raises(ResearchStop, match="report_preview_changed"):
        replace(snapshot, plan=replace(plan, lookup_section="Other section")).check()
    cover, *detail = layout(plan, rows, digest, delivery)
    (cell,) = [b for b in cover if b.text == label]
    assert cell.size >= 11 and cell.y + cell.h <= 162
    assert detail and tables(plan, rows, digest)
    assert label in unescape(checklist(plan, rows, digest).text())
    expected = "已选表格  /  " + label
    assert _expected_paragraphs(rows, digest, plan).count(expected) == 1
    grid = matrix(rows)
    assert tuple(k for k, _ in rows[0].fields) == grid[0][1:-2]
    columns = sheet_columns(len(grid[0]))

    def string(ref, value):
        return f'<c r="{ref}" t="inlineStr"><is><t>{escape(value)}</t></is></c>'

    namespace = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
    xml = "".join(
        string(f"{c}{idx}", v)
        for idx, row in enumerate(grid, 1)
        for c, v in zip(columns, row, strict=True)
    )
    total = len(rows) + 2
    xml += (
        string(f"C{total}", "条目合计")
        + f'<c r="D{total}"><f>{summary_formula(rows)}</f><v>{len(rows)}</v></c>'
    )
    for i, marker in enumerate((expected, "", "已选表格  /  Different")):
        loc = tmp_path / f"sheet{i}.xlsx"
        body = xml + (string(f"A{total + 1}", marker) if marker else "")
        with ZipFile(loc, "w") as zf:
            zf.writestr(
                "xl/workbook.xml",
                f'<workbook xmlns="{namespace}"><sheets><sheet name="Research"/></sheets></workbook>',
            )
            zf.writestr(
                "xl/worksheets/sheet1.xml",
                f'<worksheet xmlns="{namespace}"><sheetData><row>{body}</row></sheetData></worksheet>',
            )
        if i == 0:
            check_sheet(loc, rows, recommendation=plan)
        else:
            with pytest.raises(ResearchStop, match="spreadsheet_criterion_mismatch"):
                check_sheet(loc, rows, recommendation=plan)


def test_generated_grid_is_bound_to_preview_not_controlled_by_model():
    plan, rows, digest = source()
    choice = {"apps": list(WRITER_FIRST), "focus": "count"}
    actual = Delivery.parse(choice, plan)
    legacy = Delivery.from_receipt(choice, plan)
    assert actual.data() == dict(choice, source_grid=True, continuation_keys=True)
    old_grid = Delivery.from_receipt(dict(choice, source_grid=True), plan)
    assert old_grid.data() == dict(choice, source_grid=True)
    with pytest.raises(ValueError):
        Delivery.from_receipt(dict(choice, continuation_keys=True), plan)
    for bad in (1, False, "yes", None):
        with pytest.raises(ValueError):
            Delivery.from_receipt(dict(choice, source_grid=True, continuation_keys=bad), plan)
    assert legacy.data() == choice and not legacy.source_grid
    assert Delivery.from_receipt(actual.data(), plan) == actual
    with pytest.raises(ValueError):
        Delivery.parse(actual.data(), plan)
    for bad in (1, False, "yes", None):
        with pytest.raises(ValueError):
            Delivery.from_receipt(dict(choice, source_grid=bad), plan)
    with pytest.raises(ValueError):
        Delivery.from_receipt(actual.data(), replace(plan, table_mode="reading"))
    with pytest.raises(ResearchStop):
        replace(actual, source_grid=1).check(plan)
    preview = ReportPreview.capture(plan, rows, actual, digest)
    preview.check()
    with pytest.raises(ResearchStop, match="report_preview_changed"):
        replace(preview, delivery=legacy).check()
    with pytest.raises(ResearchStop, match="report_preview_changed"):
        replace(preview, delivery=old_grid).check()


@pytest.mark.parametrize(
    "damage",
    [
        "truncate",
        "drop",
        "replace",
        "number",
        "swap",
        "row",
        "header",
        "slide",
        "offset",
        "overlap",
    ],
)
def test_independent_saved_cell_check_rejects_wrong_associations(damage):
    plan, rows, digest = source()
    pages = tables(plan, rows, digest)
    page = pages[0]

    def index(value):
        return next(i for i, b in enumerate(page) if b[4] == value)

    i = index("640")
    x, y, w, h, v = page[i]
    if damage == "truncate":
        page[i] = (x, y, w, h, "64…")
    if damage == "drop":
        page.pop(i)
    if damage == "replace":
        page[i] = (x, y, w, h, "64")
    if damage == "number":
        j = index("0000")
        page[j] = (*page[j][:4], "0")
    if damage == "swap":
        j = index("509")
        page[i], page[j] = ((*page[i][:4], page[j][4]), (*page[j][:4], page[i][4]))
    if damage == "row":
        j = index("R003")
        page[j] = (*page[j][:4], "R004")
    if damage == "header":
        j = index("Width (mm)")
        page[j] = (*page[j][:4], "Width (cm)")
    if damage == "slide":
        pages.append(list(page))
    if damage == "offset":
        page[i] = (x + 1, y, w, h, v)
    if damage == "overlap":
        page[i] = (x, y - 1, w, h, v)
    with pytest.raises(ResearchStop, match="presentation_source_mismatch"):
        _source_cells(pages, rows, grid=True)


def test_continuation_repeats_a_verified_reference_without_dropping_columns():
    plan, rows, digest = source(
        ["Rank", "Product", "Source", "Length", "Price", "Qty", "Code"],
        [[str(n), f"Widget {n}", "North", "1.2", f"{n}.10", "2", f"C{n}"] for n in range(1, 11)],
    )
    pages = tables(plan, rows, digest)
    _source_cells(pages, rows, grid=True)
    labels = [[box[4] for box in page if box[1] == 110] for page in pages]
    assert labels[0] == ["编号", "Rank", "Product", "Source", "Length"]
    assert labels[-1] == ["编号", "Product", "Price", "Qty", "Code"]
    assert any("对照第 2 列" in b[4] for b in pages[-1])
    assert [v for page in pages for *_, v in page if v == "Widget 4"] == ["Widget 4"] * 2
    for value in ("Product", "Widget 10", "C10", "R010"):
        bad = list(pages[-1])
        i = next(n for n, b in enumerate(bad) if b[-1] == value)
        bad[i] = (*bad[i][:4], "mismatch")
        with pytest.raises(ResearchStop, match="presentation_source_mismatch"):
            _source_cells([*pages[:-1], bad], rows, grid=True)
    without_label = [p for p in pages[-1] if "对照第" not in p[4]]
    with pytest.raises(ResearchStop, match="presentation_source_mismatch"):
        _source_cells([*pages[:-1], without_label], rows, grid=True)

    legacy = Delivery.from_receipt(
        {"apps": list(WRITER_FIRST), "focus": "count", "source_grid": True}, plan
    )
    assert not legacy.continuation_keys
    before = layout(plan, rows, digest, legacy)[1:]
    assert [b.text for b in before[-1] if b.text and b.y == 110] == ["编号", "Code"]
    _source_cells(
        [[(b.x, b.y, b.w, b.h, b.text) for b in page if b.text] for page in before], rows, grid=True
    )


def test_same_names_and_missing_values_cannot_be_repeated_as_row_labels():
    plan, rows, digest = source(
        [f"Field {n}" for n in range(7)],
        [["group", "", *map(str, range(n, n + 5))] for n in range(1, 4)],
    )
    pages = tables(plan, rows, digest)
    _source_cells(pages, rows, grid=True)
    assert not any("对照第" in b[4] for page in pages for b in page)
    assert sorted(sum(b[1] == 110 for b in page) - 1 for page in pages) == [3, 4]


def test_horizontal_and_vertical_continuations_cover_all_cells_once():
    plan, rows, digest = source(
        ["名称", *[f"Output field {i}" for i in range(22)]],
        [[f"条目 {i}", *[f"{i + 1}-{j + 10}" for j in range(22)]] for i in range(10)],
    )
    pages = tables(plan, rows, digest)
    assert len(pages) >= 8
    _source_cells(pages, rows, grid=True)
    for bad in (pages[:-1], pages[1:], pages[::-1], [*pages[:2], *pages]):
        with pytest.raises(ResearchStop, match="presentation_source_mismatch"):
            _source_cells(bad, rows, grid=True)


def test_whole_long_values_empty_positions_and_flag_tokens():
    plan, rows, digest = source(
        ["Label", "完整描述", "Extra", "Flag"],
        [
            ["零", "一二三四五六七八九十" * 60, "", "🇫🇷"],
            ["one", "W" * 600, "—", "🇯🇵"],
        ],
    )
    pages = tables(plan, rows, digest)
    saved = [b[4] for pg in pages for b in pg]
    assert all(s in saved for s in ("一二三四五六七八九十" * 60, "W" * 600, "旗帜 FR", "旗帜 JP"))
    assert saved.count("—") == 2
    _source_cells(pages, rows, grid=True)


def test_live_grid_rejects_non_finite_empty_or_overlapping_text_bounds():
    from types import SimpleNamespace

    from runtime.execution.suckers.windows_presentation import _check_text_extent
    from runtime.execution.suckers.windows_presentation_layout import Block

    box = Block(100, 140, 200, 50, "102F3F", "012", 12)
    valid = dict(BoundTop=141, BoundLeft=99.91, BoundWidth=203, BoundHeight=46)
    _check_text_extent(SimpleNamespace(**valid), box)
    for key, value in (
        ("BoundLeft", 95),
        ("BoundLeft", 102),
        ("BoundTop", 138),
        ("BoundHeight", 51),
        ("BoundWidth", 0),
        ("BoundHeight", float("nan")),
    ):
        with pytest.raises(ResearchStop, match="presentation_text_overflow"):
            _check_text_extent(SimpleNamespace(**{**valid, key: value}), box)


def test_verification_accepts_legacy_inline_data_only_when_complete():
    plan, rows, digest = source()
    delivery = Delivery(WRITER_FIRST, "count")
    old = layout(plan, rows, digest, delivery)[1]
    legacy = [(b.x, b.y, b.w, b.h, b.text) for b in old if b.text]
    assert any("…" in b[4] for b in legacy)
    with pytest.raises(ResearchStop, match="presentation_source_mismatch"):
        _source_cells([legacy], rows, grid=False)
    plan, rows, digest = source(["ID", "Size"], [["000", "2"], ["00", "23"]])
    kept = layout(plan, rows, digest, delivery)[1]
    _source_cells([[(b.x, b.y, b.w, b.h, b.text) for b in kept if b.text]], rows, grid=False)
