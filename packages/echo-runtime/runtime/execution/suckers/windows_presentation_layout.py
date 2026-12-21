"""Editable, deterministic 16:9 report slides. Geometry is in points.

A model may choose a metric, never a number, caption or piece of code.
The workbook is the source for every value shown on a slide.
"""

from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal
from unicodedata import east_asian_width
from urllib.parse import urlsplit

from .research_contract import Finding, Inquiry, aggregate
from .research_delivery import Delivery, printable_cell
from .shortlist_evidence import describe_notes

WIDTH, HEIGHT = 960, 540
_INK = "102F3F"
_PAPER = "F8FAFA"
_TEAL = "006B61"
_DARK = "0A2D38"
_MUTED = "506775"
_AQUA = "75E2CD"
_PALE = "BAD4D8"


@dataclass(frozen=True)
class Block:
    x: float
    y: float
    w: float
    h: float
    color: str
    text: str = ""
    size: float = 0
    bold: bool = False
    right: bool = False


def _clip(text: str, units: int) -> str:
    """Bound the excerpt by approximate script width, not encoded byte size."""
    count = 0
    for i, ch in enumerate(text):
        count += 2 if east_asian_width(ch) in ("W", "F") else 1
        if count > units:
            return text[: max(i - 1, 1)].rstrip() + "…"
    return text


def _comparison_cover(plan: Inquiry, rows: list[Finding], delivery: Delivery) -> list[Block]:
    from .research_comparison import NO_MATCH, overlap, widest_gap

    n = plan.per_topic
    matched = overlap(rows)
    names = [r for r in rows[:n] if r.fields[4][1] not in (NO_MATCH, "无同名项")]
    focus = delivery.focus == "overlap"
    title = "两站同名项" if focus else "两站入选记录"
    number = str(matched if focus else len(rows))
    caption = "仅比较名称完全相同的入选项"
    panel = "同名项的位置"
    if plan.rank_gap:
        distance, names = widest_gap(rows)
        title = "最大名次差"
        number = str(distance) if distance is not None else "—"
        panel = "达到最大差值的同名项"
        caption = "比较榜内位置，不表示时间变化" if names else "没有可计算名次差的同名项"
    host_a, host_b = [urlsplit(rows[i].source).hostname or "" for i in (0, n)]
    blocks = [
        Block(0, 0, WIDTH, HEIGHT, _DARK),
        Block(50, 44, 24, 4, _AQUA),
        Block(86, 34, 310, 24, _AQUA, "ECHO     /     RANKINGS", 12, True),
        Block(50, 120, 370, 48, "FFFFFF", title, 29, True),
        Block(50, 176, 290, 94, _AQUA, number, 68, True),
        Block(52, 283, 360, 34, "FFFFFF", f"每榜 {n} 项    /    同名 {matched} 项", 17, True),
        Block(52, 342, 360, 46 if plan.comparison_basis else 60, _PALE, caption, 14),
        Block(460, 68, 250, 32, _PALE, panel, 15, True),
        Block(720, 68, 78, 32, _AQUA, "榜单 A", 14, True, True),
        Block(817, 68, 85, 32, _AQUA, "榜单 B", 14, True, True),
        Block(460, 101, 446, 1, "45727A"),
        Block(50, 452, 860, 1, "335561"),
        Block(50, 466, 410, 28, _PALE, "A     /     " + _clip(host_a, 40), 12),
        Block(480, 466, 430, 28, _PALE, "B     /     " + _clip(host_b, 40), 12, False, True),
    ]
    if plan.comparison_basis:
        from .comparison_evidence import read_choices

        metric, a, b = read_choices(plan)
        direction = "降序" if plan.order == "highest" else "升序"
        blocks.extend(
            [
                Block(52, 395, 384, 24, "FFFFFF", _clip(metric.purpose, 43), 13, True),
                Block(
                    52,
                    422,
                    384,
                    22,
                    _PALE,
                    f"{direction}   A · {_clip(a.rank_column, 16)}    B · {_clip(b.rank_column, 16)}",
                    12,
                ),
            ]
        )
    if not names:
        blocks.append(Block(460, 180, 430, 56, "FFFFFF", "本次入选范围内没有完全同名的记录", 16))
    for j, row in enumerate(names):
        gap = min(51, 316 // len(names))
        y = 113 + gap * j
        blocks.extend(
            [
                Block(460, y, 252, 24, "FFFFFF", _clip(row.name, 25), 13, True),
                Block(720, y, 78, 24, _AQUA, row.fields[3][1], 14, True, True),
                Block(817, y, 85, 24, "FFFFFF", row.fields[4][1], 14, True, True),
                Block(460, y + gap - 5, 446, 1, "335561"),
            ]
        )
    return blocks


def _group_cover(plan: Inquiry, rows: list[Finding], delivery: Delivery) -> list[Block]:
    from .research_grouping import method

    first = rows[0]
    key, metric = plan.topics[0], plan.rank_column
    name = _clip(first.name, 28)
    score = first.fields[1][1]
    head = "最高" if plan.order == "highest" else "最低"
    values = [Decimal(row.fields[1][1]) for row in rows]
    use_lead = delivery.focus == "leader"
    if not use_lead:
        score = str(sum(int(r.fields[3][1]) for r in rows))
    label = head + method(plan) if use_lead else "入选组样本数"
    caption = name if use_lead else f"前 {len(rows)} 组合计"
    info = f"按 {_clip(key, 16)} 分组    /    {method(plan)}    /    {len(rows)} 组"
    blocks = [
        Block(0, 0, WIDTH, HEIGHT, _DARK),
        Block(50, 44, 24, 4, _AQUA),
        Block(86, 34, 310, 24, _AQUA, "ECHO     /     GROUPS", 12, True),
        Block(50, 112, 350, 48, "FFFFFF", label, 28, True),
        Block(50, 164, 362, 88, _AQUA, score, 58 if len(score) <= 8 else 30, True),
        Block(52, 263, 360, 38, "FFFFFF", caption, 18, True),
        Block(52, 319, 365, 55, _PALE, info, 13),
        Block(448, 47, 285, 30, _PALE, _clip(metric, 30), 15, True),
        Block(745, 47, 165, 30, _PALE, method(plan), 14, True, True),
        Block(50, 452, 860, 1, "335561"),
        Block(50, 466, 460, 26, _PALE, _clip(urlsplit(first.source).hostname or "", 48), 12),
        Block(
            510,
            466,
            400,
            26,
            _PALE,
            "已逐组复核汇总表" if plan.audit_sections else "明细与计算公式见工作簿",
            12,
            False,
            True,
        ),
    ]
    left = min(min(values), Decimal(0))
    right = max(max(values), Decimal(0))
    ratio = Decimal(462) / (right - left) if right != left else Decimal(0)
    base = 448 - float(left * ratio)
    stride = min(64, 348 // len(rows))
    for j, (row, value) in enumerate(zip(rows, values, strict=True)):
        y = 83 + (348 - stride * len(rows)) // 2 + stride * j
        blocks.extend(
            [
                Block(448, y, 266, 22, "FFFFFF", _clip(row.name, 26), 13, True),
                Block(716, y, 194, 22, _AQUA, row.fields[1][1], 13, True, True),
                Block(448, y + 24, 462, 4, "2C515C"),
            ]
        )
        if value:
            length = max(0.5, abs(float(value * ratio)))
            x = max(448, base - length) if value < 0 else min(910 - length, base)
            blocks.append(Block(x, y + 24, length, 4, "FFA989" if value < 0 else _AQUA))
    return blocks


def _change_cover(plan: Inquiry, rows: list[Finding]) -> list[Block]:
    """Use a zero baseline and one scale for every selected change."""
    from .research_annual_change import formatted_change, period_labels

    first = rows[0]
    start, end, field = period_labels(plan)
    gain = plan.order == "highest"
    color = _AQUA if gain else "FFB289"
    title = "净增最多" if gain else "净减最多"
    score = formatted_change(first)
    size = min(54, int(548 / max(len(score), 1)))
    values = [Decimal(r.fields[3][1]).copy_abs() for r in rows]
    blocks = [
        Block(0, 0, WIDTH, HEIGHT, _DARK),
        Block(50, 44, 24, 4, color),
        Block(86, 34, 304, 24, color, "ECHO     /     ANNUAL CHANGE", 12, True),
        Block(50, 112, 350, 39, _PALE, f"{start}  /  {end}     ·     {title}", 18, True),
        Block(49, 158, 365, 81, color, score, size, True),
        Block(51, 244, 354, 62, "FFFFFF", _clip(first.name, 31), 19, True),
        Block(51, 321, 350, 33, _PALE, f"{start}     {_clip(first.fields[1][1], 32)}", 14),
        Block(51, 356, 350, 33, _PALE, f"{end}     {_clip(first.fields[2][1], 32)}", 14),
        Block(438, 42, 326, 35, "FFFFFF", _clip(field, 31), 16, True),
        Block(771, 42, 139, 35, _PALE, f"前 {len(rows)} 项", 13, False, True),
        Block(50, 452, 860, 1, "335561"),
        Block(50, 466, 450, 26, _PALE, _clip(urlsplit(first.source).hostname or "", 50), 12),
        Block(
            514, 466, 396, 26, _PALE, f"净变化  =  {end} 年原值  −  {start} 年原值", 12, False, True
        ),
    ]
    stride = min(78, 352 // len(rows))
    largest = max(values)
    for i, (row, magnitude) in enumerate(zip(rows, values, strict=True)):
        y = 84 + (354 - stride * len(rows)) // 2 + i * stride
        width = max(0.5, float(magnitude / largest) * 472)
        val = formatted_change(row)
        blocks.extend(
            [
                Block(438, y, 266, 21, "FFFFFF", _clip(row.name, 27), 13, True),
                Block(707, y, 203, 21, color, val, min(14, int(310 / len(val))), True, True),
                Block(438, y + 25, 472, 5, "2C515C"),
                Block(438 if gain else 910 - width, y + 25, width, 5, color),
            ]
        )
    return blocks


def _span(text: str) -> int:
    return sum(2 if east_asian_width(ch) in ("W", "F") else 1 for ch in text)


def _fit(text: str, width: int, maximum: int, *, minimum: int = 10) -> int:
    # Use short, fixed-point labels with headroom for wide glyphs. Allow
    # a second line for long names, never abbreviate a numeric result.
    return max(minimum, min(maximum, int(width * 1.49 / max(1, _span(text)))))


def _rate_cover(plan: Inquiry, rows: list[Finding]) -> list[Block]:
    """Keep the amount, basis and displayed rate together, even on a wide source."""
    left, right = plan.ratio_columns
    columns = plan.topics[0], plan.rank_column
    fields = [dict(row.fields) for row in rows]
    first = fields[0]
    score = first[columns[1]]
    values = [Decimal(r[columns[1]]) for r in fields[:5]]
    peak = max(values)
    order = "由高到低" if plan.order == "highest" else "由低到高"
    label = plan.rank_column
    subject = first[columns[0]]
    header = f"前 {len(values)} 项" if len(values) < len(rows) else f"入选 {len(rows)} 项"
    note = describe_notes(plan, review=True)
    total = plan.shortlist_basis[0] if plan.shortlist_basis else len(rows)
    blocks = [
        Block(0, 0, WIDTH, HEIGHT, _DARK),
        Block(48, 48, 26, 4, _AQUA),
        Block(86, 36, 412, 26, _PALE, "ECHO    /    比值排名", 12, True),
        Block(
            576,
            36,
            336,
            26,
            _PALE,
            _clip(urlsplit(rows[0].source).hostname or "", 45),
            12,
            False,
            True,
        ),
        Block(48, 87, 387, 50, "FFFFFF", label, _fit(label, 380, 27, minimum=14), True),
        Block(49, 144, 383, 30, _PALE, "R001     /     " + order, 13),
        Block(46, 176, 388, 79, _AQUA, score, _fit(score, 380, 56, minimum=15), True),
        Block(
            48, 258, 386, 60, "FFFFFF", _clip(subject, 61), _fit(subject, 380, 21, minimum=15), True
        ),
        Block(462, 93, 220, 29, "FFFFFF", header, 17, True),
        Block(712, 93, 200, 29, _PALE, "按未舍入值排名", 12, False, True),
    ]
    for j, key in enumerate((left, right)):
        v = first[key]
        y: float = 323 + j * 38
        blocks.extend(
            [
                Block(49, y, 161, 36, _PALE, _clip(key, 30), _fit(key, 159, 13)),
                Block(215, y, 215, 36, "FFFFFF", v, _fit(v, 213, 16), True, True),
            ]
        )
    count = len(values)
    stride = min(78, 260 / count)
    for i, n in enumerate(values):
        y = 131 + stride * i
        caption = fields[i][columns[0]]
        v = fields[i][columns[1]]
        blocks.extend(
            [
                Block(462, y, 47, 37, _PALE, f"R{i + 1:03d}", 11, True),
                Block(
                    514,
                    y,
                    252,
                    37,
                    "FFFFFF",
                    _clip(caption, 50),
                    _fit(caption, 245, 15, minimum=11),
                    True,
                ),
                Block(
                    770, y, 142, 37, _AQUA if i == 0 else "FFFFFF", v, _fit(v, 139, 15), True, True
                ),
                Block(462, y + 39, 450, 4, "28535E"),
            ]
        )
        if peak and n:
            w = float(Decimal(450) * n / peak)
            if w >= 0.2:
                blocks.append(Block(462, y + 39, w, 4, _AQUA if i == 0 else "69ACC2"))
    blocks.extend(
        [
            Block(48, 417, 864, 1, "32606A"),
            Block(48, 433, 170, 58, _AQUA, f"{total} 项中选 {len(rows)} 项", 16, True),
            Block(224, 429, 688, 67, _PALE, note, 13 if _span(note) <= 171 else 11),
        ]
    )
    return blocks


def _rate_detail(
    plan: Inquiry, rows: list[Finding], start: int, page: int, count: int, digest: str
) -> list[Block]:
    left, right = plan.ratio_columns
    order = "降序" if plan.order == "highest" else "升序"
    blocks = [
        Block(0, 0, WIDTH, HEIGHT, _PAPER),
        Block(48, 40, 26, 4, _TEAL),
        Block(86, 29, 625, 26, _TEAL, "ECHO    /    按" + order + "排列", 12, True),
        Block(763, 29, 149, 26, _MUTED, f"{page:02d}    /    {count:02d}", 12, False, True),
        Block(48, 67, 324, 48, _INK, "原始数据与比值", 26, True),
        Block(
            379,
            66,
            533,
            50,
            _MUTED,
            plan.shortlist[0],
            _fit(plan.shortlist[0], 530, 14),
            False,
            True,
        ),
        Block(48, 129, 864, 2, _TEAL),
        Block(48, 138, 58, 34, _MUTED, "编号", 12, True),
        Block(48, 177, 864, 1, "B8CECF"),
    ]
    labels = [plan.topics[0], left, right, plan.rank_column]
    positions = [(108, 270), (386, 158), (553, 158), (721, 191)]
    for i, (key, (x, w)) in enumerate(zip(labels, positions, strict=True)):
        blocks.append(
            Block(
                x,
                134,
                w,
                40,
                _TEAL if i == 3 else _MUTED,
                _clip(key, int(w / 4)),
                _fit(key, w, 13),
                True,
                i > 0,
            )
        )
    step = min(83, 270 / len(rows))
    for i, row in enumerate(rows):
        y = 181 + step * i
        record = dict(row.fields)
        blocks.extend(
            [
                Block(48, y, 58, step - 4, _MUTED, f"R{start + i + 1:03d}", 12, True),
                Block(48, y + step - 2, 864, 1, "D5E0E1"),
            ]
        )
        for j, (key, (x, w)) in enumerate(zip(labels, positions, strict=True)):
            value = record[key]
            if not j:
                value = _clip(value, 56)
            size = _fit(value, w, 17 if j == 3 else 15, minimum=12 if not j else 10)
            blocks.append(
                Block(x, y, w, step - 4, _TEAL if j == 3 else _INK, value, size, j in (0, 3), j > 0)
            )
    blocks.extend(
        [
            Block(48, 472, 625, 26, _MUTED, "按编号在 data.xlsx 中核对原表和来源", 12),
            Block(
                676, 472, 236, 26, _MUTED, "ECHO    /    " + digest[:12].upper(), 11, False, True
            ),
        ]
    )
    return blocks


def _lead_item(plan: Inquiry, row: Finding) -> tuple[str, str]:
    # The first column may be a source rank or a photo. The first 100
    # characters may not include either of the headings we actually used.
    fields = dict(row.fields)
    return printable_cell(fields[plan.topics[0]]), printable_cell(fields[plan.rank_column])


def _lead_cover(plan: Inquiry, rows: list[Finding]) -> list[Block]:
    """Present one actual comparison criterion, never a claim about overall quality."""
    name, value = _lead_item(plan, rows[0])
    label = plan.rank_column
    order = "由低到高" if plan.order == "lowest" else "由高到低"
    shown = rows[:5]
    note = describe_notes(plan, review=True)
    blocks = [
        Block(0, 0, WIDTH, HEIGHT, _DARK),
        Block(48, 48, 26, 4, _AQUA),
        Block(86, 36, 350, 26, _PALE, "ECHO    /    候选清单", 12, True),
        Block(
            560,
            36,
            352,
            26,
            _PALE,
            _clip(urlsplit(rows[0].source).hostname or "", 46),
            12,
            False,
            True,
        ),
        Block(48, 96, 362, 30, _PALE, f"R001    /    首位    /    {order}", 14),
        Block(48, 135, 368, 60, "FFFFFF", _clip(name, 65), _fit(name, 362, 26, minimum=15), True),
        Block(46, 205, 374, 76, _AQUA, value, _fit(value, 364, 51), True),
        Block(49, 288, 368, 43, _PALE, _clip(label, 73), _fit(label, 360, 16)),
        Block(
            48,
            342,
            359,
            60,
            "FFFFFF",
            _clip(plan.shortlist[0], 114),
            _fit(plan.shortlist[0], 356, 15, minimum=12),
        ),
        Block(437, 99, 1, 298, "335561"),
        Block(
            468,
            96,
            309,
            29,
            "FFFFFF",
            ("前 5 项" if len(rows) > 5 else f"入选 {len(rows)} 项"),
            17,
            True,
        ),
        Block(785, 96, 127, 29, _PALE, "原表数值", 12, False, True),
    ]
    stride = min(80, 264 / len(shown))
    for i, row in enumerate(shown, 1):
        subject, raw = _lead_item(plan, row)
        y = 136 + (i - 1) * stride
        # Do not clip a measurement or turn a source unit into a new one.
        # The complete selection is repeated on the detail slides.
        cell = raw if _span(raw) <= 39 else f"见明细 R{i:03d}"
        blocks.extend(
            [
                Block(468, y, 47, 39, _AQUA if i == 1 else _PALE, f"R{i:03d}", 11, True),
                Block(
                    520,
                    y,
                    233,
                    39,
                    "FFFFFF",
                    _clip(subject, 46),
                    _fit(subject, 225, 15, minimum=11),
                    True,
                ),
                Block(
                    758,
                    y,
                    154,
                    39,
                    _AQUA if i == 1 else "FFFFFF",
                    cell,
                    _fit(cell, 150, 16),
                    True,
                    True,
                ),
                Block(468, y + 44, 444, 1, "335561"),
            ]
        )
    blocks.extend(
        [
            Block(48, 423, 864, 1, "335561"),
            Block(48, 435, 864, 59, _PALE, note, 13 if _span(note) <= 166 else 11),
        ]
    )
    return blocks


def _lead_detail(
    plan: Inquiry, rows: list[Finding], start: int, page: int, count: int, digest: str
) -> list[Block]:
    label = plan.rank_column
    order = "由低到高" if plan.order == "lowest" else "由高到低"
    blocks = [
        Block(0, 0, WIDTH, HEIGHT, _PAPER),
        Block(48, 44, 26, 4, _TEAL),
        Block(86, 33, 620, 25, _TEAL, f"ECHO    /    入选明细    /    {order}", 12, True),
        Block(810, 33, 102, 25, _MUTED, f"{page:02d}    /    {count:02d}", 12, False, True),
        Block(
            48,
            68,
            864,
            38,
            _INK,
            _clip(plan.shortlist[0], 112),
            _fit(plan.shortlist[0], 850, 22, minimum=11),
            True,
        ),
        Block(48, 108, 65, 29, _MUTED, "行号", 11, True),
        Block(
            126,
            108,
            449,
            29,
            _MUTED,
            _clip(plan.topics[0], 55),
            _fit(plan.topics[0], 444, 12),
            True,
        ),
        Block(584, 108, 328, 29, _TEAL, _clip(label, 75), _fit(label, 326, 12), True, True),
        Block(48, 141, 864, 2, _TEAL),
    ]
    for i, row in enumerate(rows):
        name, raw = _lead_item(plan, row)
        y = 146 + i * 59
        blocks.extend(
            [
                Block(48, y, 65, 52, _MUTED, f"R{start + i + 1:03d}", 12, True),
                Block(
                    126, y, 449, 52, _INK, _clip(name, 103), _fit(name, 437, 17, minimum=11), True
                ),
                Block(584, y, 328, 52, _TEAL, raw, _fit(raw, 322, 18), True, True),
                Block(48, y + 56, 864, 1, "D5DFE1"),
            ]
        )
    blocks.extend(
        [
            Block(48, 462, 628, 34, _MUTED, "原始字段和来源见 data.xlsx，按行号核对。", 12),
            Block(
                681, 462, 231, 34, _MUTED, "ECHO    /    " + digest[:12].upper(), 11, False, True
            ),
        ]
    )
    return blocks


def _limit_labels(plan: Inquiry, *, ranked: bool = False) -> list[tuple[str, str]] | None:
    """Keep the requested comparison and its displayed inputs together."""
    if (
        not plan.shortlist
        or not plan.shortlist_bounds
        or not plan.metric_binding
        or len(plan.topics) != 1
        or not plan.rank_column
        or plan.ratio_columns
        or not 1 <= len(plan.conditions) <= 2
        or len(plan.shortlist_bounds) != len(plan.conditions)
    ):
        return None
    from runtime.execution.misc.measurement_limits import dimension, equivalent

    if not ranked and not any(
        op not in ("=", "!=") and dimension(name, value) for name, op, value in plan.conditions
    ):
        return None
    marks = {">=": "≥", "<=": "≤"}
    limits = []
    for name, op, value in plan.conditions:
        mapped = equivalent(name, value) if op not in ("=", "!=") else ""
        exact = f"{marks.get(op, op)} {printable_cell(value)}"
        limits.append((name, exact + (f" ({mapped})" if mapped else "")))
    return limits


def _limit_cover(plan: Inquiry, rows: list[Finding], limits: list[tuple[str, str]]) -> list[Block]:
    shown = rows[:5]
    order = "从低到高" if plan.order == "lowest" else "从高到低"
    note = describe_notes(plan, review=True)
    title = plan.shortlist[0]
    blocks = [
        Block(0, 0, WIDTH, HEIGHT, _DARK),
        Block(48, 48, 26, 4, _AQUA),
        Block(86, 36, 340, 26, _PALE, "ECHO    /    筛选结果", 12, True),
        Block(
            524,
            36,
            388,
            26,
            _PALE,
            _clip(urlsplit(rows[0].source).hostname or "", 48),
            12,
            False,
            True,
        ),
        Block(48, 97, 372, 58, "FFFFFF", _clip(title, 76), _fit(title, 364, 22, minimum=12), True),
        Block(46, 163, 375, 76, _AQUA, f"入选 {len(rows)} 项", 42, True),
        Block(48, 263, 365, 23, _PALE, "筛选条件    /    原表列名", 12),
        Block(431, 99, 1, 300, "335561"),
        Block(
            462,
            96,
            259,
            32,
            "FFFFFF",
            f"{'前 5 项' if len(rows) > 5 else '入选项'}    /    {order}",
            15,
            True,
        ),
        Block(
            727,
            96,
            185,
            32,
            _PALE,
            _clip(plan.rank_column, 37),
            _fit(plan.rank_column, 178, 13),
            True,
            True,
        ),
        Block(48, 422, 864, 1, "335561"),
        Block(48, 434, 864, 62, _PALE, note, 13 if _span(note) <= 160 else 11),
    ]
    for k, (field, test) in enumerate(limits):
        line = field + "    " + test
        # Never leave a partial number, unit or comparison visible.
        if _span(line) > 70:
            line = f"条件 {k + 1}    /    详见 data.xlsx"
        blocks.append(
            Block(48, 292 + 53 * k, 359, 48, "FFFFFF", line, _fit(line, 351, 17, minimum=11), True)
        )
    stride = min(76, 264 / len(shown))
    for i, row in enumerate(shown):
        name, value = _lead_item(plan, row)
        y = 138 + i * stride
        if _span(value) > 38:
            value = f"见明细 R{i + 1:03d}"
        blocks.extend(
            [
                Block(462, y, 46, 39, _PALE, f"R{i + 1:03d}", 11, True),
                Block(
                    516,
                    y,
                    230,
                    39,
                    "FFFFFF",
                    _clip(name, 46),
                    _fit(name, 224, 15, minimum=11),
                    True,
                ),
                Block(753, y, 159, 39, _AQUA, value, _fit(value, 152, 17), True, True),
                Block(462, y + 44, 450, 1, "335561"),
            ]
        )
    return blocks


def _limit_detail(
    plan: Inquiry,
    rows: list[Finding],
    limits: list[tuple[str, str]],
    start: int,
    page: int,
    count: int,
    digest: str,
) -> list[Block]:
    """Show the threshold inputs and ranked cell even on very wide source tables."""
    two = len(limits) == 2
    start_x = 410 if two else 480
    size = 154 if two else 213
    columns = [(start_x + i * size, size - 12, name, test) for i, (name, test) in enumerate(limits)]
    order = "升序" if plan.order == "lowest" else "降序"
    columns.append(
        (
            start_x + size * len(limits),
            912 - (start_x + size * len(limits)),
            plan.rank_column,
            order,
        )
    )
    title = plan.shortlist[0]
    blocks = [
        Block(0, 0, WIDTH, HEIGHT, _PAPER),
        Block(48, 44, 26, 4, _TEAL),
        Block(86, 33, 608, 24, _TEAL, "ECHO    /    入选明细", 12, True),
        Block(780, 33, 132, 24, _MUTED, f"{page:02d}    /    {count:02d}", 12, False, True),
        Block(48, 62, 864, 47, _INK, _clip(title, 123), _fit(title, 852, 22, minimum=12), True),
        Block(48, 116, 62, 49, _MUTED, "行号", 11, True),
        Block(
            120,
            116,
            start_x - 136,
            49,
            _MUTED,
            _clip(plan.topics[0], 54),
            _fit(plan.topics[0], start_x - 142, 13),
            True,
        ),
        Block(48, 170, 864, 2, _TEAL),
        Block(48, 463, 634, 34, _MUTED, "条件与排名列按原表展示。完整记录和来源见 data.xlsx。", 12),
        Block(687, 463, 225, 34, _MUTED, "ECHO    /    " + digest[:12].upper(), 11, False, True),
    ]
    for i, (x, w, name, test) in enumerate(columns):
        ink = _TEAL if i == len(limits) else _MUTED
        label = (
            name
            if _span(name) <= w * 0.16
            else ("排名指标" if i == len(limits) else f"条件 {i + 1}")
        )
        condition = test if _span(test) <= w * 0.19 else "见 data.xlsx"
        blocks.extend(
            [
                Block(x, 110, w, 28, ink, label, _fit(label, w - 6, 13), True, True),
                Block(x, 139, w, 26, ink, condition, _fit(condition, w - 6, 12), False, True),
            ]
        )
    for j, row in enumerate(rows):
        y = 177 + 55 * j
        key = f"R{start + j + 1:03d}"
        title, _ = _lead_item(plan, row)
        values = dict(row.fields)
        blocks.extend(
            [
                Block(48, y, 62, 47, _MUTED, key, 12, True),
                Block(
                    120,
                    y,
                    start_x - 136,
                    47,
                    _INK,
                    _clip(title, 64 if two else 78),
                    _fit(title, start_x - 141, 16, minimum=11),
                    True,
                ),
                Block(48, y + 50, 864, 1, "D5DFE1"),
            ]
        )
        for i, (x, w, name, _) in enumerate(columns):
            value = printable_cell(values[name])
            if _span(value) > w * 0.21:
                value = f"见表格 {key}"
            rank = i == len(limits)
            blocks.append(
                Block(
                    x,
                    y,
                    w,
                    47,
                    _TEAL if rank else _INK,
                    value,
                    _fit(value, w - 6, 18 if rank else 15),
                    rank,
                    True,
                )
            )
    return blocks


def _cover(plan: Inquiry, rows: list[Finding], delivery: Delivery) -> list[Block]:
    if plan.ratio_columns:
        return _rate_cover(plan, rows)
    if plan.annual_columns:
        return _change_cover(plan, rows)
    if plan.reduction:
        return _group_cover(plan, rows, delivery)
    if plan.table_mode == "comparison":
        return _comparison_cover(plan, rows, delivery)
    paid = bool(rows[0].amount)
    host = urlsplit(rows[0].source).hostname or ""
    total = aggregate(rows)
    title = "入选金额合计" if paid else "入选记录"
    unit = rows[0].unit if paid else "条"
    extra = f"{len(plan.topics)} 个栏目    /    每栏 {plan.per_topic} 条"
    if plan.table_mode:
        extra = f"原表共 {len(rows[0].fields)} 列    /    取前 {len(rows)} 行"
    if plan.shortlist:
        title = "候选清单"
        unit = "个候选项"
        extra = "用途    /    " + plan.shortlist[0]
        if plan.metric_section:
            extra += "\n章节    /    " + plan.metric_section
        if plan.conditions:
            extra += "\n条件    /    " + plan.filter_label
    if plan.detail_fields:
        title = "排名与详情核对"
        total = str(len(rows))
        unit = "个入选项"
        extra = (
            "每项核对 "
            + str(len(plan.detail_fields))
            + " 个字段    /    "
            + _clip("、".join(plan.detail_fields), 49)
        )
    if plan.table_mode == "search":
        title = "站内搜索排名"
        total = str(len(rows))
        extra = f"{len(plan.topics)} 个搜索词    /    每组前 {plan.per_topic} 行"
    if plan.table_mode == "reading":
        title = "文档阅读清单"
        total = str(len(rows))
        unit = "个主题"
        extra = (
            f"逐页核对标题和前 {plan.guide_sections} 个小节"
            if plan.guide_sections
            else "逐页核对标题和来源"
        )
        if plan.guide_numbers:
            title = "公开数值核对"
            unit = "项数值"
            extra = "原文摘录与来源    /    逐项核对"
        if plan.guide_purpose:
            title = "参数默认值核对"
            unit = "个参数"
            extra = _clip(plan.guide_purpose, 45)
        if plan.guide_goal:
            title = "推荐学习路线"
            unit = "步"
            extra = _clip(plan.guide_goal, 45)
    if delivery.focus == "coverage":
        title = "本页可比较范围"
        total = f"{plan.shortlist_basis[0]} / {plan.shortlist_basis[-3]}"
        unit = "可比较项数    /    本页卡片总数"
    if delivery.focus in ("lowest", "highest"):
        least = delivery.focus == "lowest"
        title = "入选最低价" if least else "入选最高价"
        item = (min if least else max)(rows, key=lambda r: Decimal(r.amount))
        total = item.amount
        extra = _clip(item.name, 38)
    blocks = [
        Block(0, 0, WIDTH, HEIGHT, _DARK),
        Block(50, 44, 24, 4, _AQUA),
        Block(86, 34, 360, 24, _AQUA, "ECHO     /     RESEARCH", 12, True),
        Block(50, 126, 410, 56, "FFFFFF", title, 30, True),
        Block(50, 188, 414, 90, _AQUA, _clip(total, 17), 60 if len(total) <= 9 else 34, True),
        Block(52, 286, 390, 32, "FFFFFF", unit, 18, True),
        Block(
            52,
            334,
            393,
            106 if plan.metric_section or plan.conditions else 96,
            _PALE,
            extra,
            11 if plan.metric_section or plan.conditions else 13,
        )
        if plan.shortlist
        else Block(52, 334, 393, 70, _PALE, extra, 15),
        Block(50, 452, 860, 1, "335561"),
        Block(50, 466, 600, 28, _PALE, _clip(host, 63), 12),
    ]
    if paid:
        sections = [rows[i : i + plan.per_topic] for i in range(0, len(rows), plan.per_topic)]
        sums = [Decimal(aggregate(s)) for s in sections]
        top = max(sums)
        blocks.append(Block(490, 44, 420, 34, _PALE, f"各栏目入选金额    /    {unit}", 15, True))
        start = 102 + (6 - len(sections)) * 23
        for i, (section, amount) in enumerate(zip(sections, sums, strict=True)):
            y = start + i * 54
            blocks.extend(
                [
                    Block(490, y, 265, 24, "FFFFFF", _clip(section[0].topic, 26), 14, True),
                    Block(755, y, 155, 24, _AQUA, str(amount), 14, True, True),
                    Block(490, y + 30, 420, 5, "284D56"),
                ]
            )
            if amount > 0 and top > 0:
                blocks.append(Block(490, y + 30, max(1, 420 * float(amount / top)), 5, _AQUA))
        blocks.append(
            Block(
                620,
                466,
                290,
                28,
                "FFFFFF",
                f"{len(rows)} 条    /    {unit} {aggregate(rows)}",
                13,
                True,
                True,
            )
        )
    else:
        names = [name for name, _ in rows[0].fields] or list(plan.topics)
        label = "字段摘录" if rows[0].fields else "栏目"
        if plan.shortlist:
            label = (
                ("入选前 6 项" if len(rows) > 6 else "入选项")
                + "    /    "
                + _clip(plan.rank_column, 28)
            )
            names = [
                _clip(dict(r.fields)[plan.topics[0]], 20)
                + "    "
                + _clip(dict(r.fields)[plan.rank_column], 12)
                for r in rows
            ]
        if plan.detail_fields:
            label = _clip(plan.topics[0], 20) + "    /    " + _clip(plan.rank_column, 20)
            names = [_clip(r.name, 16) + "    " + _clip(r.fields[1][1], 14) for r in rows]
        if plan.table_mode == "reading":
            names = list(plan.topics)
            label = "核对主题" if plan.guide_numbers else "阅读主题"
            if plan.guide_purpose:
                label = "模型选出的参数"
            if plan.guide_goal:
                names = [r.fields[1][1] for r in rows]
                label = "建议顺序"
        if plan.table_mode == "search":
            names = [
                f"{r.topic}    /    {dict(r.fields)[plan.rank_column]}"
                for r in rows[:: plan.per_topic]
            ]
            label = f"各组首位    /    {_clip(plan.rank_column, 22)}"
        blocks.append(Block(490, 54, 420, 36, _PALE, label, 15, True))
        for i, name in enumerate(names[:6]):
            y = 112 + 50 * i
            blocks.extend(
                [
                    Block(490, y, 44, 28, _AQUA, f"{i + 1:02d}", 13, True),
                    Block(552, y, 355, 28, "FFFFFF", _clip(name, 34), 15, True),
                    Block(490, y + 37, 420, 1, "335561"),
                ]
            )
        note = "保留原表列顺序" if rows[0].fields else "按栏目顺序排列"
        if plan.table_mode == "reading":
            note = (
                "单位与适用条件见各页原文" if plan.guide_numbers else "按编号查阅完整标题和原文链接"
            )
        if plan.rank_column:
            note = _clip(plan.rank_column, 18) + (
                "    /    降序" if plan.order == "highest" else "    /    升序"
            )
            if plan.pages > 1:
                note = f"合并前 {plan.pages} 页    /    {note}"
        if plan.shortlist:
            if plan.shortlist_notes or plan.shortlist_basis:
                blocks.append(Block(460, 404, 450, 44, _AQUA, describe_notes(plan), 11, True, True))
            else:
                blocks.append(Block(460, 412, 450, 24, _AQUA, "仅按单项指标比较", 12, True, True))
        elif plan.conditions:
            criterion = _clip(
                "  ·  ".join(f"{name} {op} {value}" for name, op, value in plan.conditions), 58
            )
            blocks.append(Block(460, 428, 450, 28, _AQUA, criterion, 12, True, True))
        blocks.append(Block(460, 466, 450, 28, _PALE, note, 12, False, True))
    return blocks


def _reading_detail(
    plan: Inquiry, row: Finding, start: int, page: int, count: int, digest: str
) -> list[Block]:
    title = row.fields[1][1]
    host = urlsplit(row.source).hostname or ""
    kind = (
        "参数默认值"
        if plan.guide_purpose
        else "数值核对"
        if plan.guide_numbers
        else "学习路线"
        if plan.guide_goal
        else "阅读清单"
    )
    blocks = [
        Block(0, 0, WIDTH, HEIGHT, _PAPER),
        Block(50, 44, 24, 4, _TEAL),
        Block(
            86, 33, 650, 25, _TEAL, f"ECHO     /     {kind}     /     R{start + 1:03d}", 12, True
        ),
        Block(810, 33, 100, 25, _MUTED, f"{page:02d}    /    {count:02d}", 12, False, True),
        Block(50, 78, 860, 53, _INK, _clip(row.topic, 48), 30, True),
        Block(50, 140, 860, 40, _TEAL, _clip(title, 74), 17, True),
        Block(50, 195, 860, 2, _TEAL),
    ]
    if plan.guide_numbers:
        number, quote = (v for _, v in row.fields[2:])
        units = sum(2 if east_asian_width(c) in ("W", "F") else 1 for c in quote)
        # Keep the entire statement and its unit together, even for wide scripts.
        blocks.extend(
            [
                Block(50, 222, 240, 26, _MUTED, "原文数值", 14, True),
                Block(
                    50,
                    264,
                    244,
                    85,
                    _TEAL,
                    number,
                    52 if len(number) <= 7 else 29 if len(number) <= 12 else 18,
                    True,
                ),
                Block(304, 222, 2, 192, "D8E6E5"),
                Block(340, 222, 570, 26, _MUTED, "原文依据", 14, True),
                Block(
                    340,
                    260,
                    570,
                    160,
                    _INK,
                    quote,
                    19 if units <= 135 else 16 if units <= 220 else 13,
                ),
                Block(50, 438, 860, 1, "D8E6E5"),
            ]
        )
    elif not plan.guide_sections:
        # Trace each source back to the original catalogue without
        # fabricating an outline for a page that only has a title.
        for i, (label, value) in enumerate(
            (
                ("目录入口", plan.guide_entry),
                ("目录条目", row.fields[0][1]),
                ("原始文档", row.source),
            )
        ):
            y = 216 + 72 * i
            blocks.extend(
                [
                    Block(50, y, 112, 32, _TEAL, label, 15, True),
                    Block(170, y, 730, 36, _INK, _clip(value, 70), 15, i == 1),
                    Block(50, y + 53, 860, 1, "D8E6E5"),
                ]
            )
    if plan.guide_goal and plan.guide_sections:
        section = row.fields[2][1]
        units = sum(2 if east_asian_width(c) in ("W", "F") else 1 for c in section)
        blocks.extend(
            [
                Block(50, 220, 860, 26, _MUTED, "重点小节", 14, True),
                Block(50, 260, 860, 111, _INK, section, 22 if units <= 120 else 17, True),
                Block(50, 401, 860, 30, _MUTED, "在原文中查找上方小节名", 14),
            ]
        )
    for i, (_, text) in enumerate(
        row.fields[2:] if not plan.guide_numbers and not plan.guide_goal else ()
    ):
        y = 216 + i * 72
        blocks.extend(
            [
                Block(50, y, 42, 32, _TEAL, f"{i + 1:02d}", 15, True),
                Block(110, y, 786, 36, _INK, _clip(text, 68), 17, True),
                Block(50, y + 53, 860, 1, "D8E6E5"),
            ]
        )
    blocks.extend(
        [
            Block(
                50,
                466,
                632,
                30,
                _MUTED,
                _clip(host, 36) + "    /    完整标题与链接见 data.xlsx",
                12,
            ),
            Block(
                690, 466, 220, 30, _MUTED, "ECHO    /    " + digest[:12].upper(), 11, False, True
            ),
        ]
    )
    return blocks


def _detail(
    plan: Inquiry,
    rows: list[Finding],
    start: int,
    topic_index: int,
    page: int,
    count: int,
    digest: str,
) -> list[Block]:
    if plan.ratio_columns:
        return _rate_detail(plan, rows, start, page, count, digest)
    paid = bool(rows[0].amount)
    if plan.table_mode == "reading":
        return _reading_detail(plan, rows[0], start, page, count, digest)
    heading = rows[0].topic
    if plan.table_mode == "entry":
        heading = "网页数据摘录" if not plan.rank_column else "按 " + plan.rank_column + " 排名"
    label = {"lowest": "由低到高", "highest": "由高到低", "first": "原始顺序"}[plan.order]
    caption = f"第 {topic_index + 1} 栏    /    {label}"
    if plan.table_mode:
        caption = f"{len(rows[0].fields)} 列    /    {label}    /    字段摘录"
    if plan.detail_fields:
        heading = _clip(plan.topics[0], 15) + "    /    " + _clip(plan.rank_column, 16)
        caption = f"入选项详情    /    {label}    /    逐个核对原页"
    if plan.table_mode == "search":
        caption = f"搜索结果    /    {_clip(plan.rank_column, 18)} {label}    /    每组前 {plan.per_topic} 行"
    if plan.annual_columns:
        from .research_annual_change import formatted_change, period_labels

        before, after, field = period_labels(plan)
        heading = f"{plan.topics[0]}  /  {field}"
        caption = f"{before} 年原值     /     {after} 年原值     /     净变化"
    if plan.reduction:
        caption = f"分组{rows[0].fields[2][1]}    /    {label}    /    原表行号与样本数"
        heading = f"{plan.topics[0]}    /    {plan.rank_column}"
    if plan.table_mode == "comparison":
        heading += "    /    " + (urlsplit(rows[0].source).hostname or "")
        caption = _clip(rows[0].fields[6][1], 35) + "    /    " + label
        if plan.peer_digest:
            caption += "    /    右侧为另一表的全表名次与原值"
        if plan.profiles and topic_index == 0:
            caption += "    /    已核对资料页全名"
    if plan.rank_omitted and plan.table_mode != "comparison":
        caption += f"    /    排除 {plan.rank_omitted} 行" + (
            "缺失值" if plan.shortlist else "长横线标记"
        )
    metric = f"{rows[0].unit} {aggregate(rows)}" if paid else f"{len(rows)} 条"
    blocks = [
        Block(0, 0, WIDTH, HEIGHT, _PAPER),
        Block(50, 44, 24, 4, _TEAL),
        Block(86, 33, 737, 25, _TEAL, "ECHO     /     " + caption, 12, True),
        Block(810, 33, 100, 25, _MUTED, f"{page:02d}    /    {count:02d}", 12, False, True),
        Block(50, 70, 610, 50, _INK, _clip(heading, 32), 28, True),
        Block(662, 60, 248, 22, _MUTED, "本页小计" if paid else "本页记录", 11, False, True),
        Block(662, 84, 248, 35, _TEAL, metric, 19, True, True),
        Block(50, 135, 860, 2, _TEAL),
    ]
    for i, row in enumerate(rows):
        y = 144 + i * 60
        if plan.detail_fields:
            blocks.extend(
                [
                    Block(50, y + 3, 62, 46, _MUTED, f"R{start + i + 1:03d}", 12, True),
                    Block(117, y + 2, 200, 49, _INK, _clip(row.name, 25), 15, True),
                    Block(322, y + 2, 130, 49, _TEAL, _clip(row.fields[1][1], 16), 14, True, True),
                    Block(50, y + 55, 860, 1, "D5DFE1"),
                ]
            )
            unit_width = 432 / len(plan.detail_fields)
            units = int(unit_width / 8)
            for j, (key, value) in enumerate(row.fields[2:-1]):
                x = 478 + j * unit_width
                blocks.extend(
                    [
                        Block(x, y + 3, unit_width - 6, 19, _MUTED, _clip(key, units), 10),
                        Block(
                            x,
                            y + 22,
                            unit_width - 6,
                            29,
                            _INK,
                            _clip(printable_cell(value), units - 2),
                            13,
                            True,
                        ),
                    ]
                )
            continue
        if plan.annual_columns:
            old, new = row.fields[1][1], row.fields[2][1]
            net = formatted_change(row)
            blocks.extend(
                [
                    Block(50, y + 2, 68, 46, _MUTED, f"R{start + i + 1:03d}", 12, True),
                    Block(120, y + 2, 236, 46, _INK, _clip(row.name, 29), 14, True),
                    Block(
                        359, y + 2, 170, 46, _MUTED, old, min(14, int(283 / len(old))), False, True
                    ),
                    Block(
                        532, y + 2, 170, 46, _MUTED, new, min(14, int(283 / len(new))), False, True
                    ),
                    Block(
                        705, y + 2, 205, 46, _TEAL, net, min(15, int(326 / len(net))), True, True
                    ),
                    Block(50, y + 55, 860, 1, "D5DFE1"),
                ]
            )
            continue
        if plan.reduction:
            trace = f"{row.fields[3][1]} 行     /     " + row.fields[4][1]
            blocks.extend(
                [
                    Block(50, y + 3, 68, 46, _MUTED, f"R{start + i + 1:03d}", 12, True),
                    Block(120, y + 3, 299, 46, _INK, _clip(row.name, 28), 15, True),
                    Block(420, y + 3, 262, 46, _MUTED, _clip(trace, 29), 13),
                    Block(693, y + 3, 217, 46, _TEAL, row.fields[1][1], 15, True, True),
                    Block(50, y + 55, 860, 1, "D5DFE1"),
                ]
            )
            continue
        if plan.table_mode == "comparison":
            other = "B" if topic_index == 0 else "A"
            cross = row.fields[4][1]
            place = "第 " + cross + " 位" if cross.isdecimal() else cross
            if plan.peer_digest:
                pos, raw = (v for _, v in row.fields[-2:])
                place = "无同名记录" if pos == "—" else f"第 {pos} 位 · {_clip(raw, 13)}"
            blocks.extend(
                [
                    Block(50, y + 3, 62, 46, _MUTED, f"R{start + i + 1:03d}", 12, True),
                    Block(
                        116, y + 3, 59, 46, _TEAL, f"{start % plan.per_topic + i + 1:02d}", 17, True
                    ),
                    Block(178, y + 3, 298, 46, _INK, _clip(row.name, 31), 15, True),
                    Block(479, y + 3, 219, 46, _TEAL, _clip(row.fields[1][1], 23), 15, True, True),
                    Block(702, y + 3, 208, 46, _MUTED, f"{other}    /    {place}", 14, False, True),
                    Block(50, y + 55, 860, 1, "D5DFE1"),
                ]
            )
            continue
        name = row.name if paid else row.detail
        if row.fields:
            name = "   /   ".join(f"{k}  {printable_cell(v)}" for k, v in row.fields)
        blocks.extend(
            [
                Block(50, y + 3, 62, 46, _MUTED, f"R{start + i + 1:03d}", 12, True),
                Block(
                    115,
                    y + 2,
                    612 if paid else 795,
                    49,
                    _INK,
                    _clip(name, 100 if paid else 136),
                    15,
                    paid,
                ),
                Block(50, y + 55, 860, 1, "D5DFE1"),
            ]
        )
        if paid:
            blocks.append(
                Block(729, y + 3, 181, 46, _TEAL, f"{row.unit} {row.amount}", 15, True, True)
            )
    blocks.extend(
        [
            Block(50, 466, 606, 30, _MUTED, "完整明细与来源见 data.xlsx    /    按编号查阅", 12),
            Block(
                673, 466, 237, 30, _MUTED, "ECHO    /    " + digest[:12].upper(), 11, False, True
            ),
        ]
    )
    return blocks


def layout(
    plan: Inquiry, rows: list[Finding], digest: str, delivery: Delivery
) -> list[list[Block]]:
    delivery.check(plan)
    if delivery.source_grid:
        from .windows_table_slides import table_pages

        return table_pages(plan, rows, digest, continuation_keys=delivery.continuation_keys)
    parts = [
        (i, j, rows[j : min(j + 5, (i + 1) * plan.per_topic)])
        for i in range(len(plan.topics))
        for j in range(i * plan.per_topic, (i + 1) * plan.per_topic, 5)
    ]
    if delivery.focus == "count" and (
        limits := _limit_labels(plan, ranked=bool(delivery.rank_fields))
    ):
        return [
            _limit_cover(plan, rows, limits),
            *[
                _limit_detail(plan, items, limits, j, p, len(parts) + 1, digest)
                for p, (_, j, items) in enumerate(parts, 2)
            ],
        ]
    if delivery.rank_fields:
        # Without a filter, use the existing count cover and align the
        # values by row ID. A text excerpt may hide a late ranking column.
        return [
            _cover(plan, rows, delivery),
            *[
                _lead_detail(plan, items, j, p, len(parts) + 1, digest)
                for p, (_, j, items) in enumerate(parts, 2)
            ],
        ]
    if delivery.focus == "leader" and plan.shortlist:
        return [
            _lead_cover(plan, rows),
            *[
                _lead_detail(plan, items, j, p, len(parts) + 1, digest)
                for p, (_, j, items) in enumerate(parts, 2)
            ],
        ]
    return [
        _cover(plan, rows, delivery),
        *[
            _detail(plan, items, j, i, p, len(parts) + 1, digest)
            for p, (i, j, items) in enumerate(parts, 2)
        ],
    ]
