"""Every annual result must still agree with its original pair after delivery."""

from decimal import Decimal
from string import ascii_uppercase
from xml.etree.ElementTree import Element, SubElement, tostring
from zipfile import ZipFile

import pytest

from runtime.execution.suckers.browser_research import _select_rows
from runtime.execution.suckers.research_contract import ResearchStop, validate_findings
from runtime.execution.suckers.research_delivery import WRITER_FIRST, Delivery
from runtime.execution.suckers.review_checklist import checklist
from runtime.execution.suckers.windows_presentation_layout import HEIGHT, WIDTH, layout
from runtime.execution.suckers.windows_report_check import (
    _X,
    GroupSheet,
    _expected_paragraphs,
    check_sheet,
    matrix,
)
from tests.test_computer_annual_change import _EN, _ZH, _log, _plan, _rows


@pytest.mark.parametrize("goal", [_EN, _ZH])
def test_change_formulas_require_original_signed_values_and_exact_positions(tmp_path, goal):
    plan = _plan(goal)
    rows, _ = _select_rows(_rows(), plan, _log())
    ledger = GroupSheet.annual(rows)
    assert ledger and ledger.address == "A6:E10"
    values = ("100", "100") if goal == _EN else ("-299", "-39")
    assert ledger.formulas == {
        "E2": ("E8-E7", Decimal(values[0])),
        "E3": ("E10-E9", Decimal(values[1])),
    }
    for idx, row in enumerate(rows):
        first, second = ledger.entries[1 + idx * 2 : 3 + idx * 2]
        assert [first[2:4], second[2:4]] == list(row.fields[1:3])
        assert second[4] - first[4] == Decimal(row.fields[3][1])
    cells = {
        f"{col}{i}": v
        for i, row in [*enumerate(matrix(rows), 1), *enumerate(ledger.entries, 6)]
        for col, v in zip(ascii_uppercase, row, strict=False)
    }
    cells.update(C4="条目合计", D4=("COUNTA(A2:A3)", 2), **ledger.formulas)
    path = tmp_path / "data.xlsx"

    def write(**edits):
        sheet = Element(_X + "worksheet")
        data = SubElement(sheet, _X + "sheetData")
        for ref, v in {**cells, **edits}.items():
            cell = SubElement(data, _X + "c", r=ref)
            if isinstance(v, tuple):
                formula, v = v
                SubElement(cell, _X + "f").text = formula
            if isinstance(v, str):
                cell.set("t", "inlineStr")
                SubElement(SubElement(cell, _X + "is"), _X + "t").text = v
            else:
                SubElement(cell, _X + "v").text = str(v)
        with ZipFile(path, "w") as out:
            out.writestr(
                "xl/workbook.xml",
                f'<workbook xmlns="{_X[1:-1]}"><sheets><sheet name="Research"/></sheets></workbook>',
            )
            out.writestr("xl/worksheets/sheet1.xml", tostring(sheet))

    write()
    check_sheet(path, rows, annual=True)
    with pytest.raises(ResearchStop):
        check_sheet(path, rows)
    for edits in [
        {"E2": Decimal(values[0])},
        {"E2": ("E7-E8", Decimal(values[0]))},
        {"E2": ("E8-E7", Decimal(0))},
        {"E3": ("E8-E7", Decimal(values[1]))},
        {"E7": str(cells["E7"])},
        {"E8": cells["E8"] + 1},
        {"C7": "Passengers, 2022"},
        {"D7": "0"},
        {"A7": "R002"},
        {"F2": "1337"},
        {"E11": Decimal(100)},
        {"B7": "-other"},
    ]:
        write(**edits)
        with pytest.raises(ResearchStop):
            check_sheet(path, rows, annual=True)


def test_exact_change_falls_back_to_literal_text_when_rounding_would_lose_information():
    values = [["C", "1000000000000010.01", "1000000000000010", "0"], ["B", "5", "1", "0"]]
    rows, _ = _select_rows(_rows(values), _plan(), _log())
    assert not GroupSheet.annual(rows)
    assert matrix(rows)[2][4] == "0.01"
    values = [["=Elm", "1,200.20", "-0.82", "0"], ["B", "5", "1", "0"]]
    rows, _ = _select_rows(_rows(values), _plan(), _log())
    ledger = GroupSheet.annual(rows)
    assert ledger and ledger.entries[1][1] == "· =Elm"
    assert ledger.entries[1][3:] == ("· -0.82", Decimal("-0.82"))
    assert ledger.formulas["E2"] == ("ROUND(E8-E7,2)", Decimal("1201.02"))
    assert all("Elm" not in formula for formula, _ in ledger.formulas.values())


@pytest.mark.parametrize(
    "goal,first,other,label", [(_EN, "+100", "+100", "净增"), (_ZH, "-299", "-39", "净减")]
)
def test_document_slides_and_editor_show_the_same_signed_change(goal, first, other, label):
    plan = _plan(goal)
    rows, _ = _select_rows(_rows(), plan, _log())
    digest = validate_findings(plan, rows)
    paragraphs = _expected_paragraphs(rows, digest, plan)
    assert paragraphs[1] == f"2023 至 2024 年{label}排名"
    assert paragraphs[3:5] == [rows[0].name, first]
    review = checklist(plan, rows, digest)
    assert "2024 年原值减去 2023 年原值" in review.summary
    slides = layout(plan, rows, digest, Delivery(WRITER_FIRST, "count"))
    for page in slides:
        labels = [b.text for b in page if b.text]
        assert first in labels and other in labels
        for box in page:
            assert 0 <= box.x < box.x + box.w <= WIDTH and 0 <= box.y < box.y + box.h <= HEIGHT
    bars = [b for b in slides[0] if not b.text and b.h == 5 and b.color != "2C515C"]
    assert len(bars) == 2 and bars[0].w == 472
    assert bars[1].w == pytest.approx(472 * abs(int(other) / int(first)))
    assert bars[1].x == (438 if goal == _EN else pytest.approx(910 - bars[1].w))
    assert {b.text for b in slides[1]} >= {"R001", "R002", *(row.name for row in rows)}
