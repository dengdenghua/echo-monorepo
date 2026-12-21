"""Independent OpenXML and PDF checks. Never ask an Office process to grade itself."""

from __future__ import annotations

import hashlib
import os
import re
import stat
from dataclasses import dataclass
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation, localcontext
from math import ceil
from pathlib import Path
from string import ascii_uppercase
from typing import Any
from urllib.parse import urlsplit
from zipfile import BadZipFile, ZipFile

from defusedxml import ElementTree

from .research_contract import (
    MAX_MODEL_FIELDS,
    Finding,
    Inquiry,
    ResearchStop,
    aggregate,
    metadata_headers,
    validate_findings,
)
from .research_delivery import DECK, DOCUMENT, PDF, SHEET, STANDARD, Delivery
from .review_checklist import CHECKLIST, checklist
from .shortlist_evidence import describe_notes, note_sentence
from .windows_presentation_layout import HEIGHT, WIDTH, Block, layout

HEADERS = ("序号", "栏目", "条目", "金额", "币种", "来源", "原文摘录")
_X = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
_W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
_P = "{http://schemas.openxmlformats.org/presentationml/2006/main}"
_A = "{http://schemas.openxmlformats.org/drawingml/2006/main}"


def excel_text(text: str) -> str:
    # Apply even where NumberFormat is already text. No user-provided expression.
    return "· " + text if text.lstrip().startswith(("=", "+", "-", "@")) else text


def sheet_columns(width: int) -> tuple[str, ...]:
    """Research worksheets extend past Z for long specification grids."""
    if not 1 <= width <= MAX_MODEL_FIELDS + 3:
        raise ResearchStop("invalid_table_shape")
    result = []
    for position in range(1, width + 1):
        name = ""
        while position:
            position, digit = divmod(position - 1, 26)
            name = ascii_uppercase[digit] + name
        result.append(name)
    return tuple(result)


def matrix(rows: list[Finding]) -> list[tuple[Any, ...]]:
    if rows[0].fields:
        keys = tuple(excel_text(k) for k, _ in rows[0].fields)
        serial, category, source = metadata_headers(keys, "序号", "栏目", "来源")
        return [
            (serial, *keys, category, source),
            *(
                (
                    f"R{i:03d}",
                    *(excel_text(v) for _, v in r.fields),
                    excel_text(r.topic),
                    excel_text(r.source),
                )
                for i, r in enumerate(rows, 1)
            ),
        ]
    return [
        HEADERS,
        *[
            (
                f"R{i:03d}",
                excel_text(r.topic),
                excel_text(r.name),
                float(r.amount) if r.amount else "",
                r.unit,
                excel_text(r.source),
                excel_text(r.detail),
            )
            for i, r in enumerate(rows, 1)
        ],
    ]


def summary_formula(rows: list[Finding]) -> str:
    # All observed prices have exactly two decimals. Round inside the workbook
    # so both the COM value and the persisted formula cache agree to the cent.
    return (
        f"ROUND(SUM(D2:D{len(rows) + 1}),2)" if rows[0].amount else f"COUNTA(A2:A{len(rows) + 1})"
    )


def seal(rows: list[Finding], digest: str) -> str:
    unit = rows[0].unit or "ROWS"
    label = "record" if len(rows) == 1 else "records"
    return f"ECHO {digest[:12].upper()}   |   {len(rows)} {label}   |   {unit} {aggregate(rows)}"


def _check(ok: bool, code: str) -> None:
    if not ok:
        raise ResearchStop(code, "verification_failed")


def _read(archive: ZipFile, name: str) -> Any:
    info = archive.getinfo(name)
    _check(info.file_size <= 6 * 1024 * 1024, "office_part_too_large")
    return ElementTree.fromstring(archive.read(info))


def _text(node: Any, tag: str) -> str:
    return "".join(el.text or "" for el in node.iter(tag))


def _package(archive: ZipFile) -> None:
    names = archive.namelist()
    _check(len(names) < 400 and len(set(names)) == len(names), "office_unexpected_entries")
    _check(
        not any(
            "vbaproject" in n.lower()
            or "/externallinks/" in n.lower()
            or "/embeddings/" in n.lower()
            for n in names
        ),
        "office_active_content",
    )
    # Neither file type in this pipeline embeds external objects. Source links
    # are literal text copied from verified records.
    for name in names:
        if name.lower().endswith(".rels"):
            _check(
                all(n.get("TargetMode", "").casefold() != "external" for n in _read(archive, name)),
                "office_external_relationship",
            )


def gap_cells(rows: list[Finding]) -> dict[str, tuple[str, int]]:
    """Only fixed formula text and bounded row indices. Never interpolate a scraped value."""
    if not 2 <= len(rows) <= 20 or len(rows) % 2:
        raise ResearchStop("comparison_mismatch", "verification_failed")
    n = len(rows) // 2
    positions = [
        {r.fields[0][1]: base + i for i, r in enumerate(group)}
        for base, group in ((2, rows[:n]), (n + 2, rows[n:]))
    ]
    formulas: dict[str, tuple[str, int]] = {}
    gaps: list[int] = []
    for i, row in enumerate(rows, 2):
        right = i >= n + 2
        peer = positions[0 if right else 1].get(row.fields[0][1])
        if peer is None:
            continue
        peer_rank = peer - (1 if right else n + 1)
        gap = abs(peer_rank - (i - (n + 1 if right else 1)))
        formulas[f"F{i}"] = (
            f'IF(EXACT(B{i},B{peer}),VALUE(E{peer}),"无同名项")',
            peer_rank,
        )
        formulas[f"I{i}"] = (f'IF(ISNUMBER(F{i}),ABS(VALUE(E{i})-F{i}),"—")', gap)
        gaps.append(gap)
    if gaps:
        formulas[f"I{len(rows) + 2}"] = (f"MAX(I2:I{len(rows) + 1})", max(gaps))
    return formulas


@dataclass(frozen=True)
class GroupSheet:
    """Native computation from one visible, contiguous range per group."""

    start: int
    entries: list[tuple[Any, ...]]
    formulas: dict[str, tuple[str, Decimal]]

    @property
    def end(self) -> int:
        return self.start + len(self.entries) - 1

    @property
    def address(self) -> str:
        return f"A{self.start}:E{self.end}"

    @classmethod
    def build(cls, rows: list[Finding], reduction: str) -> GroupSheet:
        from .research_grouping import contributions

        op = {"sum": "SUM", "mean": "AVERAGE"}[reduction]
        start = len(rows) + 4
        formulas = {}
        entries: list[tuple[Any, ...]] = [
            ("所属编号", "分组", "原表行号", "原始文本", "参与计算的数值")
        ]
        for i, row in enumerate(rows, 2):
            lo = start + len(entries)
            for item in contributions(row):
                entries.append(
                    (
                        f"R{i - 1:03d}",
                        excel_text(row.name),
                        str(item.row),
                        excel_text(item.raw),
                        item.value,
                    )
                )
            hi = start + len(entries) - 1
            formulas[f"C{i}"] = (f"ROUND({op}(E{lo}:E{hi}),4)", Decimal(row.fields[1][1]))
        return cls(start, entries, formulas)

    @classmethod
    def annual(cls, rows: list[Finding]) -> GroupSheet | None:
        """Expose both source readings. Never let a spreadsheet round an exact answer."""
        _check(1 <= len(rows) <= 10, "annual_result_mismatch")
        start = len(rows) + 4
        formulas = {}
        entries: list[tuple[Any, ...]] = [
            ("所属编号", "对象", "原表字段", "原始文本", "参与计算的数值")
        ]
        for i, row in enumerate(rows, 2):
            _check(len(row.fields) == 5 and row.fields[3][0] == "净变化", "annual_result_mismatch")
            lo = start + len(entries)
            numbers = []
            for field, raw in row.fields[1:3]:
                value = Decimal(raw.replace("−", "-").replace(",", "").replace(" ", ""))
                _check(value.is_finite(), "annual_result_mismatch")
                numbers.append(value)
                entries.append(
                    (
                        f"R{i - 1:03d}",
                        excel_text(row.name),
                        excel_text(field),
                        excel_text(raw),
                        value,
                    )
                )
            original, current = numbers
            answer = Decimal(row.fields[3][1])
            with localcontext() as ctx:
                ctx.prec = 40
                _check(current - original == answer, "annual_result_mismatch")
            scale = max(len(x[1].partition(".")[2]) for x in row.fields[1:3])
            # Exact integers up to 15 digits. For decimal subtraction leave
            # two digits of headroom for spreadsheet floating-point error.
            if any(n.adjusted() + 1 + scale > (13 if scale else 15) for n in (*numbers, answer)):
                return None
            formula = f"E{lo + 1}-E{lo}"
            if scale:
                formula = f"ROUND({formula},{scale})"
            formulas[f"E{i}"] = (formula, answer)
        return cls(start, entries, formulas)

    @classmethod
    def ratio(cls, rows: list[Finding], plan: Inquiry) -> GroupSheet | None:
        """Recompute selected rates using visible, editable numeric inputs."""
        from .shortlist_ratio import ranking, worksheet_factors

        # Re-derive the rate, including its unit and displayed precision, before
        # selecting any formula cell. A forged value must not become its own oracle.
        ordered, _, _ = ranking(plan, rows, retained=True)
        _check(ordered == rows, "incorrect_numeric_order")
        start = len(rows) + 7 + int(bool(plan.metric_section)) + int(bool(plan.conditions))
        result_col = sheet_columns(len(rows[0].fields) + 3)[-3]
        entries: list[tuple[Any, ...]] = [
            ("所属编号", "计算项目", "来源列名", "原始文本", "计算输入")
        ]
        formulas: dict[str, tuple[str, Decimal]] = {}
        for i, row in enumerate(rows, 2):
            values = worksheet_factors(plan, row)
            operands = []
            fields = dict(row.fields)
            for name, label, (number, factor) in zip(
                ("分子", "分母"), plan.ratio_columns, values, strict=True
            ):
                if not _compatible_excel_number(number):
                    return None
                address = f"E{start + len(entries)}"
                entries.append(
                    (f"R{i - 1:03d}", name, excel_text(label), excel_text(fields[label]), number)
                )
                # Only constants selected by verified units can change the formula.
                scale = _SHEET_SCALE[factor]
                operands.append(f"({address}{scale})" if scale else address)
            answer = Decimal(fields[plan.rank_column])
            places = max(6, len(fields[plan.rank_column].partition(".")[2]))
            if not _compatible_excel_number(answer) or places > 14:
                return None
            # Leave headroom on both sides of a half-up rounding boundary.
            # An eligible exact ranking must stay identical on Excel and WPS.
            (a, sa), (b, sb) = values
            with localcontext() as ctx:
                ctx.prec = 48
                raw = a * sa / (b * sb)
                tolerance = abs(raw) * Decimal("0.00000000000002")
                quantum = Decimal(1).scaleb(-places)
                if any(
                    v.quantize(quantum, rounding=ROUND_HALF_UP) != answer
                    for v in (raw - tolerance, raw + tolerance)
                ):
                    return None
            formula = f"ROUND({operands[0]}/{operands[1]},{places})"
            formulas[f"{result_col}{i}"] = (formula, answer)
        return cls(start, entries, formulas)


_SHEET_SCALE = {
    Decimal(1): "",
    Decimal(1000): "*1000",
    Decimal("0.001"): "*0.001",
    Decimal("0.45359237"): "*0.45359237",
}


def _compatible_excel_number(value: Decimal) -> bool:
    # Retain the published original / its cell text when the column
    # exceeds the portable precision of a recalculating workbook.
    return (
        value.is_finite()
        and len(value.normalize().as_tuple().digits) <= 13
        and value.adjusted() >= -14
        and value.adjusted() < 13
    )


def calculation_sheet(
    rows: list[Finding], reduction: str, annual: bool, recommendation: Inquiry | None = None
) -> GroupSheet | None:
    if recommendation and recommendation.ratio_columns:
        _check(not annual and not reduction, "evidence_mismatch")
        return GroupSheet.ratio(rows, recommendation)
    if reduction:
        _check(not annual, "annual_result_mismatch")
        return GroupSheet.build(rows, reduction)
    return GroupSheet.annual(rows) if annual else None


def check_sheet(
    path: Path,
    rows: list[Finding],
    *,
    rank_gap: bool = False,
    reduction: str = "",
    annual: bool = False,
    recommendation: Inquiry | None = None,
) -> None:
    """Check every value, the exact summary formula and the cached recalculated result."""
    with ZipFile(path) as archive:
        _package(archive)
        parts = [
            n for n in archive.namelist() if re.fullmatch(r"xl/worksheets/[^/]+\.xml", n, re.I)
        ]
        _check(parts == ["xl/worksheets/sheet1.xml"], "unexpected_worksheets")
        workbook = _read(archive, "xl/workbook.xml")
        sheets = list(workbook.iter(_X + "sheet"))
        _check(
            len(sheets) == 1
            and sheets[0].get("name") == "Research"
            and sheets[0].get("state", "visible") == "visible",
            "unexpected_worksheets",
        )
        strings = []
        if "xl/sharedStrings.xml" in archive.namelist():
            strings = [
                _text(item, _X + "t")
                for item in _read(archive, "xl/sharedStrings.xml").findall(_X + "si")
            ]
        sheet = _read(archive, "xl/worksheets/sheet1.xml")
        values: dict[str, str] = {}
        formulas: dict[str, str] = {}
        gap = gap_cells(rows) if rank_gap else {}
        ledger = calculation_sheet(rows, reduction, annual, recommendation)
        numeric: set[str] = set()
        for cell in sheet.iter(_X + "c"):
            ref = cell.attrib["r"]
            _check(ref not in values, "duplicate_cell")
            value = cell.findtext(_X + "v") or ""
            kind = cell.get("t")
            if kind in (None, "n"):
                numeric.add(ref)
            if kind == "s":
                _check(0 <= int(value) < len(strings), "invalid_shared_string")
                value = strings[int(value)]
            elif kind == "inlineStr":
                value = _text(cell, _X + "t")
            if expressions := cell.findall(_X + "f"):
                _check(len(expressions) == 1, "spreadsheet_formula_mismatch")
                _check(kind in (None, "n"), "spreadsheet_formula_mismatch")
                formulas[ref] = expressions[0].text or ""
            values[ref] = value
        grid = matrix(rows)
        columns = sheet_columns(len(grid[0]))
        for i, row in enumerate(grid, 1):
            for column, expected in zip(columns, row, strict=True):
                ref = f"{column}{i}"
                value = values.get(ref, "")
                if ledger and ref in ledger.formulas:
                    _check(
                        ref in numeric
                        and value != ""
                        and Decimal(value) == ledger.formulas[ref][1],
                        "spreadsheet_amount_mismatch",
                    )
                elif isinstance(expected, float):
                    _check(Decimal(value) == Decimal(str(expected)), "spreadsheet_amount_mismatch")
                else:
                    _check(value == expected, "spreadsheet_data_mismatch")
        total = f"D{len(rows) + 2}"
        footer = f"C{len(rows) + 2}"
        _check(
            values.get(footer) == ("金额合计" if rows[0].amount else "条目合计"),
            "spreadsheet_label_mismatch",
        )
        allowed = {f"{col}{i}" for i in range(1, len(rows) + 2) for col in columns} | {
            total,
            footer,
        }
        if recommendation:
            if recommendation.lookup_section:
                annotations = {f"A{len(rows) + 3}": "已选表格  /  " + recommendation.lookup_section}
            elif recommendation.comparison_basis:
                from .comparison_evidence import read_choices

                base, left, right = read_choices(recommendation)
                annotations = {f"A{len(rows) + 3}": "用途  /  " + base.purpose}
                for offset, code, choice in ((4, "A", left), (6, "B", right)):
                    expected_label = f"榜单 {code}  /  {choice.rank_column}"
                    if choice.metric_section:
                        expected_label += "  ·  " + choice.metric_section
                    annotations[f"A{len(rows) + offset}"] = expected_label
                    annotations[f"A{len(rows) + offset + 1}"] = describe_notes(choice)
            else:
                goal, label = recommendation.shortlist[0], recommendation.rank_column
                order = "降序" if recommendation.order == "highest" else "升序"
                annotations = {
                    f"A{len(rows) + 3}": f"用途  /  {goal}",
                    f"A{len(rows) + 4}": f"单项参考  /  {label}  ·  {order}",
                }
                if recommendation.metric_section:
                    annotations[f"A{len(rows) + 5}"] = (
                        "本页章节  /  " + recommendation.metric_section
                    )
                if recommendation.conditions:
                    annotations[f"A{len(rows) + 3 + len(annotations)}"] = (
                        "条件  /  " + recommendation.filter_label
                    )
                if recommendation.shortlist_notes or recommendation.shortlist_basis:
                    annotations[f"A{len(rows) + 3 + len(annotations)}"] = (
                        "说明  /  " + describe_notes(recommendation)
                    )
            for address, raw in annotations.items():
                _check(
                    values.get(address) == raw and address not in formulas,
                    "spreadsheet_criterion_mismatch",
                )
            allowed.update(annotations)
        if rank_gap:
            allowed.update((f"H{len(rows) + 2}", f"I{len(rows) + 2}"))
        if ledger:
            for i, parts_row in enumerate(ledger.entries, ledger.start):
                for column, item in zip("ABCDE", parts_row, strict=True):
                    ref = f"{column}{i}"
                    allowed.add(ref)
                    raw = values.get(ref, "")
                    if isinstance(item, Decimal):
                        _check(
                            ref in numeric and raw != "" and Decimal(raw) == item,
                            "spreadsheet_input_mismatch",
                        )
                    else:
                        _check(raw == item, "spreadsheet_input_mismatch")
        _check(
            not any(v and k not in allowed for k, v in values.items()),
            "unexpected_spreadsheet_data",
        )
        expected_formulas = {total: summary_formula(rows)}
        if ledger:
            expected_formulas.update({k: v[0] for k, v in ledger.formulas.items()})
        if rank_gap:
            label = f"H{len(rows) + 2}"
            headline = f"I{len(rows) + 2}"
            _check(values.get(label) == "最大名次差", "spreadsheet_label_mismatch")
            if not gap:
                _check(values.get(headline) == "—", "spreadsheet_total_mismatch")
            for ref, (formula, number) in gap.items():
                _check(values.get(ref) == str(number), "spreadsheet_data_mismatch")
                expected_formulas[ref] = formula
        _check(formulas == expected_formulas, "spreadsheet_formula_mismatch")
        _check(Decimal(values[total]) == Decimal(aggregate(rows)), "spreadsheet_total_mismatch")


def _compact(text: str) -> str:
    return re.sub(r"\s+", "", text)


def _expected_cell(value: str) -> str:
    if re.fullmatch(r"[\U0001F1E6-\U0001F1FF]{2}", value):
        letters = "".join(ascii_uppercase[ord(c) - ord("🇦")] for c in value)
        return f"旗帜 {letters}"
    return value or "—"


def _expected_grids(section: list[Finding], start: int) -> list[tuple[str, list[tuple[str, ...]]]]:
    """Reconstruct every data column exactly once, ordered by workbook position."""
    count = len(section[0].fields)
    width = ceil(count / ceil(count / 10)) if count > 10 else count
    grids = []
    for left in range(0, count, width):
        right = min(count, left + width)
        title = f"第 {left + 1} 至 {right} 列" if count > 10 else ""
        keys = tuple(key for key, _ in section[0].fields[left:right])
        grid = [(*metadata_headers(keys, "编号"), *keys)]
        for n, row in enumerate(section, start + 1):
            grid.append((f"R{n:03d}", *(_expected_cell(v) for _, v in row.fields[left:right])))
        grids.append((title, grid))
    return grids


def _facts_grid(rows: list[Finding]) -> list[tuple[str, ...]]:
    keys = tuple(key for key, _ in rows[0].fields[:-1])
    return [
        (*metadata_headers(keys, "编号"), *keys),
        *(
            (f"R{i:03d}", *(_expected_cell(v) for _, v in row.fields[:-1]))
            for i, row in enumerate(rows, 1)
        ),
    ]


def _reading_grid(
    rows: list[Finding], *, study: bool = False, numbers: bool = False
) -> list[tuple[str, ...]]:
    # The first workbook column is the link caption. The printable guide
    # pairs the user's topic with the actual heading instead.
    return [
        (
            "编号",
            "步骤" if study else "主题",
            "页面标题",
            *(
                ("原文数值", "原文依据")
                if numbers
                else ("重点小节",)
                if study and len(rows[0].fields) == 3
                else tuple(f"小节 {i + 1}" for i in range(len(rows[0].fields) - 2))
            ),
        ),
        *(
            (
                f"R{n:03d}",
                _expected_cell(r.topic),
                *(_expected_cell(text) for _, text in r.fields[1:]),
            )
            for n, r in enumerate(rows, 1)
        ),
    ]


def _expected_pair(rows: list[Finding]) -> list[tuple[str, ...]]:
    """Rebuild the crosswalk by the two validated ordinal references, independently of layout."""
    n = len(rows) // 2
    result: list[tuple[str, ...]] = [
        ("名称", "A 名次", "A 原值", "A 编号", "B 名次", "B 原值", "B 编号")
    ]
    with_gap = "名次差" in dict(rows[0].fields)
    if with_gap:
        result[0] += ("名次差",)

    def values(index: int | None) -> tuple[str, str, str]:
        if index is None:
            return ("—", "—", "—")
        parts = dict(rows[index].fields)
        return parts["榜内位置"], _expected_cell(parts["原值"]), f"R{index + 1:03d}"

    used: set[int] = set()
    for i, row in enumerate(rows):
        if i in used:
            continue
        parts = dict(row.fields)
        cross = parts["另一榜位置"]
        other = None if cross in ("未入选另一榜", "无同名项") else n + int(cross) - 1
        if other is not None:
            _check(i < n and n <= other < len(rows) and other not in used, "document_pair_mismatch")
            _check(dict(rows[other].fields)["名称"] == parts["名称"], "document_pair_mismatch")
            used.add(other)
        a, b = (i, other) if i < n else (None, i)
        left, right = values(a), values(b)
        if other is None and parts.get("另一表全表名次", "—") != "—":
            position = parts["另一表全表名次"]
            _check(int(position) > n, "document_pair_mismatch")
            extra = (position, _expected_cell(parts["另一表原值"]), "补查")
            if a is None:
                left = extra
            else:
                right = extra
        result.append((_expected_cell(parts["名称"]), *left, *right))
        if with_gap:
            value = str(abs(a - (b - n))) if a is not None and b is not None else "—"
            _check(parts.get("名次差") == value, "document_pair_mismatch")
            result[-1] += (value,)
    return result


def _expected_paragraphs(rows: list[Finding], digest: str, plan: Inquiry) -> list[str]:
    """Reconstruct the complete visible report independently of COM and pagination."""
    priced = plan.kind == "price"
    label = {"lowest": "价格从低到高", "highest": "价格从高到低", "first": "按网页顺序"}[plan.order]
    summary = f"{len(plan.topics)} 个栏目 / 每栏 {plan.per_topic} 条 / {label}"
    if plan.table_mode:
        rule = "按网页顺序"
        if plan.kind == "number":
            rule = f"按 {plan.rank_column} " + (
                "从小到大" if plan.order == "lowest" else "从大到小"
            )
        if plan.rank_omitted:
            rule += f" / 未计入 {plan.rank_omitted} 行" + (
                "" if plan.ratio_columns else "缺失值" if plan.shortlist else "长横线标记"
            )
        if plan.conditions:
            rule = f"{plan.filter_label} / {rule}"
        summary = f"前 {len(rows)} 行 / {len(rows[0].fields)} 列 / {rule}"
        if plan.detail_fields:
            summary = f"前 {len(rows)} 项 / 每项核对 {len(plan.detail_fields)} 个字段 / {rule}"
        if plan.table_mode == "search":
            summary = f"{len(plan.topics)} 个搜索词 / 每组前 {plan.per_topic} 行 / {rule}"
        if plan.table_mode == "comparison":
            left = {dict(r.fields)["名称"] for r in rows[: plan.per_topic]}
            shared = len(left.intersection(dict(r.fields)["名称"] for r in rows[plan.per_topic :]))
            summary = f"各取前 {plan.per_topic} 项 / {shared} 个同名项 / 各榜{rule}"
        if plan.pages > 1:
            summary = f"合并前 {plan.pages} 页 / {summary}"
    if priced:
        summary += f" / 合计 {rows[0].unit} {aggregate(rows)}"
    content = [
        f"ECHO / {urlsplit(rows[0].source).hostname}",
        "价格调研简报" if priced else "网页数据摘录" if plan.table_mode else "网页调研简报",
        summary,
    ]
    if plan.lookup_section:
        content.append(f"已选表格  /  {plan.lookup_section}")
    if plan.shortlist:
        content[1] = "候选清单"
        direction = "从高到低" if plan.order == "highest" else "从低到高"
        content.append(
            f"用途  /  {plan.shortlist[0]}。以 {plan.rank_column} 为单项参考，{direction}比较。"
            + note_sentence(plan)
            + (f"限于本页「{plan.metric_section}」章节。" if plan.metric_section else "")
        )
    if plan.table_mode == "search":
        content[1] = "站内搜索排名"
    if plan.detail_fields:
        sources = ["排名来源", rows[0].source]
        if plan.table_mode == "catalog":
            sources = [f"入选商品来源 / {plan.topics[0]}"]
            for url in dict.fromkeys(r.source for r in rows):
                indexes = " · ".join(f"R{i:03d}" for i, r in enumerate(rows, 1) if r.source == url)
                sources.append(f"{indexes} {url}")
        return [
            content[0],
            "商品比价与详情核对" if plan.table_mode == "catalog" else "排名与详情核对",
            summary,
            *sources,
            *(v for record in _facts_grid(rows) for v in record),
            "逐项核对来源",
            *(f"R{i:03d} {r.fields[-1][1]}" for i, r in enumerate(rows, 1)),
            seal(rows, digest),
        ]
    if plan.table_mode == "reading":
        return [
            content[0],
            "参数默认值核对"
            if plan.guide_purpose
            else "公开数值核对"
            if plan.guide_numbers
            else "推荐学习路线"
            if plan.guide_goal
            else "文档阅读清单",
            (
                f"{plan.guide_purpose} / 自选 {len(rows)} 项 / 已核对原文"
                if plan.guide_purpose
                else f"{len(rows)} 个主题 / 数值与原文依据 / 已核对来源"
                if plan.guide_numbers
                else f"{plan.guide_goal} / {len(rows)} 步 / 已核对标题和来源"
                if plan.guide_goal
                else f"{len(rows)} 个主题 / 每篇前 {plan.guide_sections} 个小节标题 / 已核对目录和原页"
                if plan.guide_sections
                else f"{len(rows)} 个主题 / 页面标题和来源 / 已核对目录和原页"
            ),
            *(
                value
                for row in _reading_grid(
                    rows, study=bool(plan.guide_goal), numbers=plan.guide_numbers
                )
                for value in row
            ),
            "原始文档",
            *(f"R{i:03d} {r.source}" for i, r in enumerate(rows, 1)),
            seal(rows, digest),
        ]
    if plan.table_mode == "comparison":
        content[0:2] = ["ECHO / A + B", "两站排名对照"]
        grid = _expected_pair(rows)
        if plan.comparison_basis:
            from .comparison_evidence import purpose_caption

            content.append(purpose_caption(plan))
        if plan.peer_digest:
            from .comparison_lookup import summary as peer_summary

            content.append(peer_summary(rows))
        if plan.rank_gap:
            scores = [(int(line[7]), line[3]) for line in grid[1:] if line[7] != "—"]
            if scores:
                largest = max(scores)[0]
                ids = [ref for score, ref in scores if score == largest]
                labels = "、".join(f"{line[0]} ({line[3]})" for line in grid[1:] if line[3] in ids)
                if len(labels) > 115:
                    labels = "A 榜编号 " + "、".join(ids)
                content.append(f"最大名次差为 {largest} 位，对应 {labels}。")
            else:
                content.append("没有同名入选项，无法计算名次差。")
        if plan.profiles:
            content.append("榜单 A 已逐项核对资料页全名。原始名称和链接见工作簿。")
        for i, group in enumerate(plan.topics):
            first = rows[i * plan.per_topic]
            columns = dict(first.fields)
            title = f"{_expected_cell(columns['名称列'])}  ·  {_expected_cell(columns['指标列'])}"
            content.extend((f"{group}  /  {title}", first.source))
        content.extend(cell for row in grid for cell in row)
        if plan.rank_gap:
            content.append("名次差为两榜位置之差的绝对值，不代表随时间的变化。")
        content.append(
            "补查表示排在入选范围外。长横线表示此表无完全同名项。同值沿用原表顺序，编号对应工作簿原行。"
            if plan.peer_digest
            else "同值沿用原表顺序。长横线表示该名称未入选此榜。编号对应工作簿原行。"
        )
        content.append(seal(rows, digest))
        return content
    if plan.annual_columns:
        from runtime.execution.misc.metric_intent import MetricRequest

        old, newer = plan.annual_columns
        year_a, year_b = (re.findall(r"(?<!\d)(?:19|20)[0-9]{2}(?!\d)", s)[0] for s in (old, newer))
        metric = MetricRequest("", "", 1, False, False, year=year_a).measure_name(old)
        label = "净增" if plan.order == "highest" else "净减"
        leading_fields = rows[0].fields
        score = f"{Decimal(leading_fields[3][1]):+,f}"
        content[1:3] = [
            f"{year_a} 至 {year_b} 年{label}排名",
            f"{metric} / 前 {len(rows)} 项 / 按原值计算",
            _expected_cell(leading_fields[0][1]),
            score,
            f"{year_a} 年为 {leading_fields[1][1]}，{year_b} 年为 {leading_fields[2][1]}。",
        ]
    if plan.reduction:
        how = "合计" if plan.reduction == "sum" else "平均值"
        direction = "从大到小" if plan.order == "highest" else "从小到大"
        content[1:3] = [
            "分组排名简报",
            f"取前 {len(rows)} 组 / 按 {plan.topics[0]} 分组 / {plan.rank_column} {how} {direction}",
        ]
        samples = sum(len(r.fields[4][1].split(", ")) for r in rows)
        content.append(
            f"首位为 {_expected_cell(rows[0].fields[0][1])}，{how} {rows[0].fields[1][1]}。入选组共用到 {samples} 行。"
        )
        if plan.audit_sections:
            detail, other = plan.audit_sections
            content.append(f"明细来自 {detail}，已与 {other} 逐组核对。")
        elif plan.metric_section:
            content.append(f"明细来自 {plan.metric_section}。")
    elif plan.audit_sections:
        detail, other = plan.audit_sections
        content.append(f"采用 {detail}，与 {other} 逐项核对名称和各年数据。")
    for idx, topic in enumerate(plan.topics):
        start = idx * plan.per_topic
        section = rows[start : start + plan.per_topic]
        content.append("第一张数据表" if plan.table_mode == "entry" else topic)
        content.extend(dict.fromkeys(r.source for r in section))
        if section[0].fields:
            for title, grid in _expected_grids(section, start):
                if title:
                    content.append(title)
                content.extend(value for cells in grid for value in cells)
            continue
        for j, row in enumerate(section, start + 1):
            marker = f"R{j:03d}"
            if priced:
                content.extend((marker, row.name, f"{row.unit} {row.amount}"))
            else:
                text = (
                    row.detail if row.detail.startswith(row.name) else f"{row.name}  {row.detail}"
                )
                content.append(f"{marker}  {text}")
    if plan.annual_columns:
        content.append("净变化为后一年原值减去前一年原值。同值沿用原表顺序。原表数据行从 1 开始。")
    if plan.reduction:
        content.append(
            "原表行号从第一条数据算起。同值按首次出现顺序排列。"
            + ("均值按精确值排名，显示至多四位小数。" if plan.reduction == "mean" else "")
        )
    content.append(seal(rows, digest))
    return content


def check_document(
    path: Path, rows: list[Finding], expected: list[str], *, plan: Inquiry | None = None
) -> None:
    with ZipFile(path) as archive:
        _package(archive)
        document = _read(archive, "word/document.xml")
        paragraphs = [_text(p, _W + "t") for p in document.iter(_W + "p")]
        actual = [p for p in paragraphs if p.strip()]
        if rows[0].amount or rows[0].fields:
            cells = [
                tuple(_text(c, _W + "t") for c in tr.findall(_W + "tc"))
                for tr in document.iter(_W + "tr")
            ]
            wanted: list[tuple[str, ...]]
            if rows[0].fields:
                size = len(rows) if plan is None else plan.per_topic
                grids = (
                    [("", _expected_pair(rows))]
                    if plan and plan.table_mode == "comparison"
                    else [
                        (
                            "",
                            _reading_grid(
                                rows, study=bool(plan.guide_goal), numbers=plan.guide_numbers
                            ),
                        )
                    ]
                    if plan and plan.table_mode == "reading"
                    else [("", _facts_grid(rows))]
                    if plan and plan.detail_fields
                    else [
                        part
                        for offset in range(0, len(rows), size)
                        for part in _expected_grids(rows[offset : offset + size], offset)
                    ]
                )
                wanted = [record for _, grid in grids for record in grid]
                sizes = [len(t.findall(_W + "tr")) for t in document.iter(_W + "tbl")]
                _check(sizes == [len(grid) for _, grid in grids], "document_table_mismatch")
            else:
                wanted = [
                    (f"R{i:03d}", row.name, f"{row.unit} {row.amount}")
                    for i, row in enumerate(rows, 1)
                ]
            _check(cells == wanted, "document_row_mismatch")
        _check(len(actual) == len(expected), "document_length_mismatch")
        # The template uses extra spaces only in the masthead and summary.
        _check(
            [" ".join(p.split()) for p in actual[:3]] == expected[:3],
            "document_heading_mismatch",
        )
        _check(actual[-1] == expected[-1], "document_total_mismatch")
        _check(actual[3:-1] == expected[3:-1], "document_sequence_mismatch")


def check_pdf(path: Path, expected: list[str]) -> None:
    from pypdf import PdfReader

    from .windows_pdf_layout import report_page_text

    parts = []
    with path.open("rb") as f:
        reader = PdfReader(f)
        _check(not reader.is_encrypted and 1 <= len(reader.pages) <= 50, "pdf_pages")
        for number, page in enumerate(reader.pages, 1):
            lines = [s.strip() for s in report_page_text(page).splitlines() if s.strip()]
            # WPS emits footers first; Word can emit them last. Remove only the
            # exact page number. Any duplicated, missing or reordered page fails.
            if lines and lines[0] == str(number):
                lines = lines[1:]
            elif lines and lines[-1] == str(number):
                lines = lines[:-1]
            else:
                raise ResearchStop("pdf_page_number", "verification_failed")
            _check(bool(lines), "pdf_empty_page")
            parts.extend(lines)
    _check(_compact("".join(parts)) == _compact("".join(expected)), "pdf_content_mismatch")


def file_digest(path: Path) -> str:
    try:
        before = path.lstat()
    except OSError as exc:
        raise ResearchStop("invalid_office_file", "verification_failed") from exc
    _check(
        stat.S_ISREG(before.st_mode)
        and before.st_nlink == 1
        and not (getattr(before, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT)
        and 128 < before.st_size <= 16 * 1024 * 1024,
        "invalid_office_file",
    )
    with path.open("rb") as f:
        _check(os.path.samestat(before, os.fstat(f.fileno())), "report_changed")
        result = hashlib.file_digest(f, "sha256").hexdigest()
    after = path.lstat()
    _check(
        os.path.samestat(before, after)
        and after.st_nlink == 1
        and after.st_size == before.st_size
        and after.st_mtime_ns == before.st_mtime_ns,
        "report_changed",
    )
    return result


def _slide_color(item: Any, box: Block) -> None:
    # Only the exact opaque RGB fills emitted by the WPS writer. A matching
    # RGB with an alpha, tint or shade child can make correct text invisible.
    fills = [child for child in item if child.tag.endswith("Fill")]
    _check(
        len(fills) == 1
        and fills[0].tag == _A + "solidFill"
        and len(fills[0]) == 1
        and fills[0][0].tag == _A + "srgbClr"
        and not len(fills[0][0])
        and fills[0][0].get("val", "").upper() == box.color,
        "presentation_text_color" if box.text else "presentation_bar_color",
    )


def _slide_style(node: Any, props: Any, box: Block, default_size: str | None) -> None:
    if not box.text:
        _slide_color(props, box)
        return
    body = node.find(_P + "txBody")
    _check(
        body is not None
        and [item.tag for item in props if item.tag.endswith("Fill")] == [_A + "noFill"],
        "presentation_text_background",
    )
    frame = body.find(_A + "bodyPr")
    _check(
        frame is not None
        and frame.get("rot", "0") == "0"
        and frame.get("vert", "horz") == "horz"
        and not any(frame.get(k, "0") != "0" for k in ("lIns", "rIns", "tIns", "bIns"))
        and frame.find(_A + "normAutofit") is None,
        "presentation_text_frame",
    )
    paragraphs = body.findall(_A + "p")
    _check(len(paragraphs) == 1, "presentation_paragraph")
    align = paragraphs[0].find(_A + "pPr")
    _check(
        align is not None and align.get("algn") == ("r" if box.right else "l"),
        "presentation_alignment",
    )
    runs = paragraphs[0].findall(_A + "r")
    _check(
        bool(runs)
        and all(item.tag in {_A + "pPr", _A + "r", _A + "endParaRPr"} for item in paragraphs[0]),
        "presentation_run",
    )
    for run in runs:
        attrs = run.find(_A + "rPr")
        _check(
            attrs is not None
            and attrs.get("sz", default_size) == str(round(100 * box.size))
            and (attrs.get("b") in ("1", "true")) == box.bold
            and attrs.get("baseline", "0") == "0",
            "presentation_font",
        )
        _slide_color(attrs, box)


# Use only text and geometry read from the saved file for this second
# comparison. A renderer can be internally consistent and still omit a cell.
_SavedCell = tuple[int, int, int, int, str]


def _source_cells(pages: list[list[_SavedCell]], rows: list[Finding], *, grid: bool) -> None:
    from .research_delivery import printable_cell

    error = "presentation_source_mismatch"
    _check(bool(rows and rows[0].fields and pages), error)
    names = [key for key, _ in rows[0].fields]
    _check(all([key for key, _ in row.fields] == names for row in rows), error)
    if not grid:
        # Older receipts can still verify complete inline excerpts. Reject
        # an excerpt that dropped or abbreviated even one source value.
        expected = [" / ".join(f"{k} {printable_cell(v)}" for k, v in row.fields) for row in rows]
        found = [
            " ".join(t.split())
            for page in pages
            for x, y, _, _, t in page
            if x == 115 and 144 <= y < 450
        ]
        _check(found == expected, error)
        return

    values = [[printable_cell(v) for _, v in row.fields] for row in rows]
    row_index = column = span = 0
    previous_key = None
    for page in pages:
        # Only a prior, complete source column can serve as a row label.
        # Verify the marker, the repeated header and each repeated value
        # independently from the new cells. Never advance by the label.
        headings = [t for x, y, _, _, t in page if x == 506 and y == 55]
        markers = [m for t in headings if (m := re.search(r"·\s+对照第 (\d{1,3}) 列$", t))]
        _check(len(markers) <= 1, error)
        key = int(markers[0][1]) - 1 if markers else None
        if key is not None:
            _check(0 <= key < column, error)
        if row_index:
            _check(previous_key == key, error)
        previous_key = key
        bands: dict[int, list[_SavedCell]] = {}
        for item in page:
            x, y, w, h, text = item
            if 106 <= y < 457:
                _check(x >= 48 and w > 0 and x + w <= 911 and h > 0 and y + h <= 457, error)
                bands.setdefault(y, []).append(item)
        _check(2 <= len(bands) <= 6, error)
        ordered = sorted(bands.items())
        bottom = 0
        axes = []
        for i, (y, band) in enumerate(ordered):
            band.sort()
            _check(y >= bottom and 2 <= len(band) <= 7, error)
            bottom = y + max(cell[3] for cell in band)
            _check(
                band[0][0] == 50
                and all(a[0] + a[2] <= b[0] for a, b in zip(band, band[1:], strict=False)),
                error,
            )
            axis = [(b[0], b[2]) for b in band]
            label, *actual = [b[4] for b in band]
            if key is not None:
                _check(len(actual) >= 2 and (not i or row_index < len(values)), error)
                _check(actual[0] == (names[key] if not i else values[row_index][key]), error)
                actual = actual[1:]
            if i == 0:
                axes = axis
                if row_index == 0:
                    span = len(actual)
                _check(
                    label == "编号"
                    and actual == names[column : column + span]
                    and len(actual) == span,
                    error,
                )
                continue
            _check(
                row_index < len(rows) and axis == axes and label == f"R{row_index + 1:03d}", error
            )
            _check(actual == values[row_index][column : column + span], error)
            row_index += 1
        if row_index == len(rows):
            column += span
            row_index = 0
    _check(column == len(names) and row_index == 0, error)


def check_presentation(
    path: Path, rows: list[Finding], digest: str, plan: Inquiry, delivery: Delivery
) -> None:
    """Verify the actual slide order, all text boxes and all bar lengths."""
    from .computer_documents import _links, inspect_package

    p, a = _P, _A
    rid = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"
    expected = layout(plan, rows, digest, delivery)
    with path.open("rb") as stream:
        status, _ = inspect_package(stream, ".pptx", (), 0, set())
        _check(status == "valid", "invalid_presentation")
    with ZipFile(path) as archive:
        _package(archive)
        root = _read(archive, "ppt/presentation.xml")
        # WPS omits run size when it agrees with the first-level default.
        default = root.find(p + "defaultTextStyle/" + a + "lvl1pPr/" + a + "defRPr")
        default_size = default.get("sz") if default is not None else None
        size = root.find(p + "sldSz")
        _check(
            size is not None
            and size.get("cx") == str(WIDTH * 12700)
            and size.get("cy") == str(HEIGHT * 12700),
            "presentation_size",
        )
        links = _links(archive, "ppt/presentation.xml", "slide")
        slides = [links[n.attrib[rid]] for n in root.findall(p + "sldIdLst/" + p + "sldId")]
        actual = {n for n in archive.namelist() if re.fullmatch(r"ppt/slides/slide\d+\.xml", n)}
        _check(
            len(set(slides)) == len(slides) == len(expected) == len(links)
            and set(slides) == actual,
            "presentation_slide_count",
        )
        saved: list[list[_SavedCell]] = []
        for filename, blocks in zip(slides, expected, strict=True):
            texts: list[_SavedCell] = []
            saved.append(texts)
            page = _read(archive, filename)
            _check(page.get("show") not in {"0", "false"}, "presentation_hidden")
            tree = page.find(p + "cSld/" + p + "spTree")
            _check(
                tree is not None
                and all(n.tag in {p + "sp", p + "nvGrpSpPr", p + "grpSpPr"} for n in tree),
                "presentation_shape",
            )
            shapes = tree.findall(p + "sp")
            _check(len(shapes) == len(blocks), "presentation_shape_count")
            for node, box in zip(shapes, blocks, strict=True):
                text = "".join(t.text or "" for t in node.iter(a + "t"))
                _check(" ".join(text.split()) == " ".join(box.text.split()), "presentation_text")
                metadata = node.find(p + "nvSpPr/" + p + "cNvPr")
                _check(
                    metadata is not None and metadata.get("hidden") not in ("true", "1"),
                    "presentation_hidden",
                )
                props = node.find(p + "spPr")
                _check(props is not None, "presentation_shape")
                pos = props.find(a + "xfrm")
                _check(pos is not None, "presentation_geometry")
                off, extent = pos.find(a + "off"), pos.find(a + "ext")
                _check(off is not None and extent is not None, "presentation_geometry")
                actual_box = (off.get("x"), off.get("y"), extent.get("cx"), extent.get("cy"))
                _check(
                    not int(pos.get("rot", 0))
                    and all(pos.get(k, "0") in {"false", "0"} for k in ("flipH", "flipV"))
                    and all(
                        abs(int(v) / 12700 - point) < 0.15
                        for v, point in zip(actual_box, (box.x, box.y, box.w, box.h), strict=True)
                    ),
                    "presentation_geometry",
                )
                _slide_style(node, props, box, default_size)
                if text and Delivery.source_table(plan):
                    x, y, w, h = [round(int(coord) / 12700) for coord in actual_box]
                    texts.append((x, y, w, h, text))
        if Delivery.source_table(plan):
            _source_cells(saved[1:], rows, grid=delivery.source_grid)


def verify_report(
    directory: Path,
    rows: list[Finding],
    digest: str,
    plan: Inquiry,
    *,
    delivery: Delivery | None = None,
) -> dict[str, str]:
    """Final evidence always includes the entire requested set."""
    return _verify_files(
        directory, rows, digest, plan, delivery, delivery.files if delivery else STANDARD
    )


def verify_office_prefix(
    directory: Path,
    rows: list[Finding],
    digest: str,
    plan: Inquiry,
    delivery: Delivery | None,
    names: tuple[str, ...],
) -> dict[str, str]:
    """Only complete app boundaries may be cached. This is never a publication receipt."""
    files = delivery.files if delivery else STANDARD
    _check(
        (
            names in ((SHEET,), (SHEET, DECK), STANDARD, files)
            or bool(delivery and delivery.review and names == files[:-1])
        )
        and names == files[: len(names)],
        "office_checkpoint_mismatch",
    )
    from .office_metadata import verify_properties

    proofs = _verify_files(directory, rows, digest, plan, delivery, names)
    verify_properties(directory, proofs)
    return proofs


def _verify_files(
    directory: Path,
    rows: list[Finding],
    digest: str,
    plan: Inquiry,
    delivery: Delivery | None,
    names: tuple[str, ...],
) -> dict[str, str]:
    try:
        _check(validate_findings(plan, rows) == digest, "report_record_mismatch")
        proofs = {name: file_digest(directory / name) for name in names}
        check_sheet(
            directory / SHEET,
            rows,
            rank_gap=plan.rank_gap,
            reduction=plan.reduction,
            annual=bool(plan.annual_columns),
            recommendation=plan
            if plan.shortlist or plan.comparison_basis or plan.lookup_section
            else None,
        )
        if DOCUMENT in names:
            expected = _expected_paragraphs(rows, digest, plan)
            check_document(directory / DOCUMENT, rows, expected, plan=plan)
            check_pdf(directory / PDF, expected)
        if delivery and DECK in names:
            check_presentation(directory / DECK, rows, digest, plan, delivery)
        if CHECKLIST in names:
            _check(
                bool(delivery and delivery.review)
                and (directory / CHECKLIST).read_bytes()
                == checklist(plan, rows, digest).text().encode("utf8"),
                "review_content_mismatch",
            )
        _check(all(file_digest(directory / n) == h for n, h in proofs.items()), "report_changed")
        return proofs
    except (
        BadZipFile,
        InvalidOperation,
        ValueError,
        TypeError,
        KeyError,
        AttributeError,
        OSError,
    ) as exc:
        raise ResearchStop("office_parse_failed", "verification_failed") from exc
