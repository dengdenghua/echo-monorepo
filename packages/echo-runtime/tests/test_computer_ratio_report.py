"""Native spreadsheet results must remain derivable from both printed inputs."""

from dataclasses import replace
from decimal import Decimal
from string import ascii_uppercase
from xml.etree.ElementTree import Element, SubElement, tostring
from zipfile import ZipFile

import pytest

from runtime.evals.review_computer_reports import _readback
from runtime.execution.misc.shortlist_intent import Shortlist
from runtime.execution.suckers.research_contract import ResearchStop, table_row, validate_findings
from runtime.execution.suckers.shortlist_evidence import annotate, describe_notes, ranking
from runtime.execution.suckers.windows_report_check import (
    _X,
    calculation_sheet,
    check_sheet,
    matrix,
)
from tests.test_computer_shortlist_ratio import GOAL, ROOT, _data, _make


def _sample(raw, plan):
    final = annotate(plan, raw, "")
    chosen = ranking(final, raw)[0][:2]
    assert validate_findings(final, chosen)
    return final, chosen


def _energy(pairs, upper="Energy", lower="Weight"):
    heads = ["Model", "Output", upper, lower]
    plan = _make(
        Shortlist("我想用相同重量储存更多电能", "型号", 2),
        heads,
        {"numerator": "Energy", "denominator": "Mass", "order": "highest"},
        {"numerator": upper, "denominator": lower, "order": "highest"},
    )
    return _sample(_data(pairs, heads), plan)


def _grid(rows, plan, book):
    cells = {
        f"{col}{i}": v
        for i, row in [*enumerate(matrix(rows), 1), *enumerate(book.entries, book.start)]
        for col, v in zip(ascii_uppercase, row, strict=False)
    }
    cells.update(
        C4="条目合计",
        D4=("COUNTA(A2:A3)", 2),
        A5="用途  /  " + plan.shortlist[0],
        A6=f"单项参考  /  {plan.rank_column}  ·  降序",
        **book.formulas,
    )
    if plan.metric_section:
        cells.update(A7="本页章节  /  " + plan.metric_section)
    cells[f"A{book.start - 2}"] = "说明  /  " + describe_notes(plan)
    return cells


def _write(path, cells, **edits):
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


@pytest.mark.parametrize("section", ["", "Final round"])
def test_native_sheet_formula_rejects_tampering_even_if_answer_is_unchanged(tmp_path, section):
    plan, rows = _sample(
        _data([("2", "3"), ("5", "6"), ("1", "4")]), _make(replace(GOAL, section=section))
    )
    ledger = calculation_sheet(rows, "", False, plan)
    assert ledger
    start = 9 + int(bool(section))
    assert ledger.address == f"A{start}:E{start + 4}"
    assert ledger.formulas == {
        "F2": (f"ROUND(E{start + 1}/E{start + 2},6)", Decimal("0.833333")),
        "F3": (f"ROUND(E{start + 3}/E{start + 4},6)", Decimal("0.666667")),
    }
    assert ledger.entries[1] == ("R001", "分子", "Goals", "5", Decimal(5))
    assert ledger.entries[2] == ("R001", "分母", "Matches", "6", Decimal(6))
    path = tmp_path / "data.xlsx"
    cells = _grid(rows, plan, ledger)
    _write(path, cells)
    check_sheet(path, rows, recommendation=plan)
    assert _readback(path, plan, 2) == rows
    f, v = ledger.formulas["F2"]
    changes: list[dict[str, object]] = [
        {"F2": v},
        {"F2": (f, v + Decimal("0.0000000001"))},
        {"F2": (f, str(v))},
        {"F2": ("1+0", v)},
        {"F2": (ledger.formulas["F3"][0], v)},
        {"F3": (f, ledger.formulas["F3"][1])},
        {f"E{start + 1}": "5"},
        {f"E{start + 2}": 7},
        {f"A{start + 1}": "R002"},
        {f"B{start + 1}": "分母"},
        {f"D{start + 2}": "60"},
        {f"C{start + 2}": "Goals"},
        {f"E{start + 5}": 1},
        {"A5": "other"},
        {"F4": ("2+2", 4)},
        {"E2": "999"},
    ]
    for edits in changes:
        _write(path, cells, **edits)
        with pytest.raises(ResearchStop):
            check_sheet(path, rows, recommendation=plan)
    with pytest.raises(ResearchStop):
        calculation_sheet(rows[::-1], "", False, plan)
    with pytest.raises(ResearchStop):
        calculation_sheet(rows, "sum", False, plan)


@pytest.mark.parametrize(
    "top,base,pair,expected,formula",
    [
        (
            "Capacity (kWh)",
            "Weight (g)",
            ("2.215", "12,500"),
            "177.2",
            "ROUND((E10*1000)/(E11*0.001),6)",
        ),
        ("Capacity", "Weight", ("500 Wh", "5 lb"), "220.462262", "ROUND(E10/(E11*0.45359237),6)"),
        ("Energy", "Weight", ("1,000 Wh", "3.0 kg"), "333.333333", "ROUND(E10/E11,6)"),
    ],
)
def test_readback_derives_conversions_without_trusting_the_saved_value(
    tmp_path, top, base, pair, expected, formula
):
    plan, rows = _energy([pair] * 3, top, base)
    ledger = calculation_sheet(rows, "", False, plan)
    assert ledger and ledger.formulas["F2"] == (formula, Decimal(expected))
    assert [entry[3] for entry in ledger.entries[1:3]] == list(pair)
    path = tmp_path / "data.xlsx"
    cells = _grid(rows, plan, ledger)
    _write(path, cells)
    check_sheet(path, rows, recommendation=plan)
    assert _readback(path, plan, 2) == rows
    _write(path, cells, F2=("ROUND(E10/E11*1,6)", Decimal(expected)))
    with pytest.raises(ResearchStop, match="spreadsheet_formula_mismatch"):
        check_sheet(path, rows, recommendation=plan)


def test_rate_layout_keeps_the_selected_inputs_even_with_a_wide_source():
    from runtime.execution.suckers.research_delivery import WRITER_FIRST, Delivery
    from runtime.execution.suckers.windows_presentation_layout import HEIGHT, WIDTH, layout

    fields = [
        "Model",
        "Surge",
        "Cost",
        "Series",
        "Chemistry",
        "Power",
        "Capacity",
        "Volume",
        "Weight",
    ]
    names = ["Copper Lake Portable 491", "Sable Town Expedition 36", "Atlas Touring Gen 3"]
    brief = Shortlist("I want more stored energy at the same weight", "models", 2)
    ask = _make(
        brief,
        fields,
        {"numerator": "Energy", "denominator": "Mass", "order": "highest"},
        {"numerator": "Capacity", "denominator": "Weight", "order": "highest"},
    )
    raw = [
        table_row(
            "Model",
            fields,
            [n, "1,555 W", "600", "Bright", "LFP", "950 W", f"{(i + 1) * 600} Wh", "11 L", "12 lb"],
            ROOT,
        )
        for i, n in enumerate(names)
    ]
    plan, rows = _sample(raw, ask)
    cover, detail = layout(
        plan, rows, validate_findings(plan, rows), Delivery(WRITER_FIRST, "count")
    )
    assert any("0.45359237" in b.text for b in cover)
    assert any("3 项中选 2 项" in b.text for b in cover)
    labels = [b.text for b in detail if b.text]
    assert "Surge" not in labels and set(labels) >= {
        "Model",
        "Capacity",
        "Weight",
        "Wh/kg",
        brief.purpose,
    }
    for i, row in enumerate(rows, 1):
        d = dict(row.fields)
        idx = labels.index(f"R{i:03d}")
        assert labels[idx + 1 : idx + 5] == [d[k] for k in ("Model", "Capacity", "Weight", "Wh/kg")]
        assert all(any(b.text == d[k] for b in cover) for k in ("Model", "Wh/kg"))
    bars = [
        b.w
        for b in cover
        if not b.text and b.h == 4 and b.color in {"75E2CD", "69ACC2"} and b.y > 130
    ]
    assert bars == pytest.approx([450, 300])
    for blocks in (cover, detail):
        for b in blocks:
            assert 0 <= b.x < b.x + b.w <= WIDTH and 0 <= b.y < b.y + b.h <= HEIGHT
            if b.text:
                for other in blocks:
                    if not other.text or other is b:
                        continue
                    assert (
                        b.x + b.w <= other.x
                        or other.x + other.w <= b.x
                        or b.y + b.h <= other.y
                        or other.y + other.h <= b.y
                    )


def test_rate_layout_exposes_zeroes_and_a_second_results_page_without_normalizing_by_zero():
    from runtime.execution.suckers.research_delivery import WRITER_FIRST, Delivery
    from runtime.execution.suckers.windows_presentation_layout import layout
    from tests.test_computer_shortlist_ratio import PICK

    ask = _make(replace(GOAL, count=7), choice=PICK)
    raw = _data([("0", str(i + 1)) for i in range(9)])
    plan = annotate(ask, raw, "")
    rows = ranking(plan, raw)[0][:7]
    cover, one, two = layout(
        plan, rows, validate_findings(plan, rows), Delivery(WRITER_FIRST, "count")
    )
    assert [b.text for b in one if b.text.startswith("R0")] == [f"R{i:03d}" for i in range(1, 6)]
    assert [b.text for b in two if b.text.startswith("R0")] == ["R006", "R007"]
    # One featured result, its original numerator, and the first five rates.
    assert [b.text for b in cover].count("0") == 7
    assert not any(b for b in cover if b.color in ("75E2CD", "69ACC2") and not b.text and b.y > 100)


def test_tiny_rates_round_trip_with_scientific_cache_and_text_only_source(tmp_path):
    raw = _data([("0", "10"), ("1", "3000000"), ("0", "1")])
    raw[1] = table_row(
        "Player",
        ["Player", "Assists", "Goals", "Matches"],
        ["=1+2", "@other", "1", "3000000"],
        ROOT,
    )
    plan, rows = _sample(raw, _make())
    ledger = calculation_sheet(rows, "", False, plan)
    assert ledger and ledger.formulas["F2"] == ("ROUND(E10/E11,7)", Decimal("3e-7"))
    assert ledger.formulas["F3"][1] == 0
    path = tmp_path / "data.xlsx"
    cells = _grid(rows, plan, ledger)
    assert cells["B2"] == "· =1+2" and cells["C2"] == "· @other"
    _write(path, cells)
    check_sheet(path, rows, recommendation=plan)
    assert _readback(path, plan, 2) == rows
    for wrong in ("1e+999999", "NaN", "1e-50", "0.000000300000000000001"):
        _write(path, cells, F2=("ROUND(E10/E11,7)", Decimal(wrong)))
        with pytest.raises(ResearchStop, match="invalid_calculated_result"):
            _readback(path, plan, 2)


@pytest.mark.parametrize(
    "pair,answer",
    [
        (("1 Wh", "128 kg"), "0.007813"),
        (("999999999999.01 Wh", "1 kg"), "999999999999.01"),
        (("0.000001 Wh", "100000000000 kg"), "0.00000000000000001"),
    ],
)
def test_nonportable_precision_preserves_exact_ranking_and_original_text(pair, answer):
    plan, rows = _energy([pair] * 3)
    assert calculation_sheet(rows, "", False, plan) is None
    assert matrix(rows)[1][-3] == answer
