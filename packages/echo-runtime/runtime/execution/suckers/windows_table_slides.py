"""Editable report tables, in source order, on WPS 16:9 pages.

A column appears with its complete heading on every vertical continuation.
Rows keep the same workbook IDs when a wide table continues horizontally.
"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass
from unicodedata import east_asian_width
from urllib.parse import urlsplit

from .research_contract import Finding, Inquiry, ResearchStop
from .research_delivery import printable_cell
from .windows_presentation_layout import (
    _AQUA,
    _DARK,
    _INK,
    _MUTED,
    _PALE,
    _PAPER,
    _TEAL,
    HEIGHT,
    WIDTH,
    Block,
)

_LEFT, _START, _END = 50, 112, 910
_GAP = 18
_SPACE = _END - _START
_BODY = 275


def _width(text: str) -> float:
    """Conservative advance in ems. No platform font loader needed on replay."""
    total = 0.0
    for char in text:
        if east_asian_width(char) in ("W", "F"):
            total += 1.09
        elif char in " MWmw@%&#":
            total += 0.35 if char == " " else 1.03
        elif char in "iIltj|.,'():;/!":
            total += 0.42
        elif char.isascii():
            total += 0.78 if char.isupper() else 0.64
        else:
            total += 1.04
    return total


def _lines(text: str, width: int, size: int) -> int:
    # Reserve word breaks. A single long token can wrap across many lines.
    capacity = (width - 3) / size
    count = 1
    used = 0.0
    for word in text.split():
        length = _width(word)
        if used and used + 0.35 + length > capacity:
            count += 1
            used = 0.0
        if length > capacity:
            extra = math.ceil(length / capacity) - 1
            count += extra
            length -= extra * capacity
        used += length + (0.35 if used else 0)
    return count


def _minimum(text: str, size: int, lines: int) -> int:
    low, high = 76, _SPACE
    while low < high:
        mid = (low + high) // 2
        if _lines(text, mid, size) <= lines:
            high = mid
        else:
            low = mid + 1
    return low


@dataclass(frozen=True)
class _Panel:
    start: int
    widths: tuple[int, ...]
    first: int
    heights: tuple[int, ...]
    size: int
    key: int | None = None

    @property
    def columns(self) -> tuple[int, ...]:
        span = len(self.widths) - int(self.key is not None)
        return ((self.key,) if self.key is not None else ()) + tuple(
            range(self.start, self.start + span)
        )


def _widths(widths: list[int]) -> tuple[int, ...]:
    extra = _SPACE - sum(widths) - _GAP * (len(widths) - 1)
    spread, bonus = divmod(extra, len(widths))
    return tuple(w + spread + int(i < bonus) for i, w in enumerate(widths))


def _row_label(needed: list[int], values: list[list[str]]) -> int | None:
    """Prefer a compact name over a numeric rank or a repeated category."""
    choices = []
    for j in range(min(2, len(needed))):
        labels = {row[j] for row in values}
        if len(labels) != len(values) or "—" in labels or needed[j] > _SPACE // 4:
            continue
        choices.append(j)
        if all(any(char.isalpha() for char in label) for label in labels):
            return j
    return choices[0] if choices else None


def _breaks(needed: list[int], key: int | None) -> list[tuple[int, int | None]]:
    """Fit columns in order. Minimize page count, then avoid lopsided splits."""
    # A continuation repeats a previously printed label only if that leaves
    # room for a complete new column. Total display width includes all gaps.
    n = len(needed)
    cost = [(0, 0)] * (n + 1)
    cuts: list[tuple[int, int | None]] = [(n, None)] * n
    for start in range(n - 1, -1, -1):
        repeat = (
            key
            if key is not None and key < start and needed[key] + _GAP + needed[start] <= _SPACE
            else None
        )
        used = needed[repeat] + _GAP if repeat is not None else 0
        best = None
        for end in range(start + 1, min(start + 6 - int(repeat is not None), n) + 1):
            used += needed[end - 1] + (_GAP if end > start + 1 else 0)
            if used > _SPACE:
                break
            count, slack = cost[end]
            score = (count + 1, slack + (_SPACE - used) ** 2)
            if best is None or score <= best:
                best = score
                cuts[start] = (end, repeat)
        if best is None:
            raise ResearchStop("presentation_text_overflow", "needs_user_takeover")
        cost[start] = best
    return cuts


def _panels(keys: list[str], values: list[list[str]], *, continuation_keys: bool) -> list[_Panel]:
    needed = [
        max(_minimum(name, 12, 2), *(_minimum(r[i], 15, 3) for r in values))
        for i, name in enumerate(keys)
    ]
    cuts = _breaks(needed, _row_label(needed, values)) if continuation_keys else []
    result = []
    start = 0
    while start < len(keys):
        if continuation_keys:
            end, key = cuts[start]
        else:
            # Exact original partition for in-flight and archived receipts.
            key = None
            end = start + 1
            while (
                end < len(keys)
                and end - start < 6
                and sum(needed[start : end + 1]) + _GAP * (end - start) <= _SPACE
            ):
                end += 1
        indices = ([key] if key is not None else []) + list(range(start, end))
        widths = _widths([needed[i] for i in indices])
        first = 0
        while first < len(values):
            # Fit complete rows. A single very long value gets its own
            # page and a wider column rather than an ellipsis.
            for size in (16, 15, 14, 13, 12):
                heights: list[int] = []
                for row in values[first : first + 5]:
                    lines = max(
                        _lines(row[i], w, size) for i, w in zip(indices, widths, strict=True)
                    )
                    required = max(50, math.ceil(1.6 * lines * size) + 9)
                    if sum(heights) + required > _BODY:
                        break
                    heights.append(required)
                if heights:
                    break
            if not heights:
                raise ResearchStop("presentation_text_overflow", "needs_user_takeover")
            bonus = min(22, (_BODY - sum(heights)) // len(heights))
            result.append(
                _Panel(start, widths, first, tuple(h + bonus for h in heights), size, key)
            )
            first += len(heights)
        start = end
    return result


def _cover(plan: Inquiry, rows: list[Finding], total: int, digest: str) -> list[Block]:
    host = urlsplit(rows[0].source).hostname or ""
    keys = [k for k, _ in rows[0].fields]
    terms = list(plan.required_columns) or (
        list(plan.topics) if plan.table_mode == "column" else keys[:2]
    )
    # For a page/section lookup these are examples of actual source fields.
    title = "查找字段" if plan.table_mode == "column" else "起始字段"
    label = plan.lookup_section or "按网页原序摘录"
    label_size = 20
    if plan.lookup_section:
        # The selected label is evidence, never an ellipsized sample.
        label_size = next(
            (
                size
                for size in (24, 21, 18, 15, 13, 12, 11)
                if _lines(label, 366, size) * 1.65 * size <= 70
            ),
            11,
        )
    blocks = [
        Block(0, 0, WIDTH, HEIGHT, _DARK),
        Block(50, 44, 24, 4, _AQUA),
        Block(86, 33, 455, 25, _AQUA, "ECHO     /     原表数据", 13, True),
        Block(772, 33, 138, 25, _PALE, f"01     /     {total:02d}", 12, False, True),
        Block(50, 89, 376, 70, _PALE, label, label_size, True)
        if plan.lookup_section
        else Block(50, 111, 380, 40, _PALE, label, label_size),
        Block(46, 162, 388, 102, "FFFFFF", f"{len(rows)} 行", 60, True),
        Block(50, 274, 353, 48, _AQUA, f"保留全部 {len(keys)} 列", 24, True),
        Block(
            50,
            355,
            360,
            50,
            _PALE,
            "按网页原序摘录" if plan.lookup_section else "表内编号与工作簿一一对应",
            15,
        ),
        Block(432, 112, 1, 290, "35616B"),
        Block(471, 111, 430, 36, _PALE, title, 15, True),
        Block(50, 451, 860, 1, "35616B"),
        Block(50, 462, 587, 55, _PALE, host if _width(host) < 72 else "来源见 data.xlsx", 12),
        Block(646, 462, 264, 55, _PALE, "ECHO    /    " + digest[:12].upper(), 11, False, True),
    ]
    for i, name in enumerate(terms):
        y = 158 + i * 119
        size = next(
            (s for s in (23, 20, 18, 16, 14, 12) if _lines(name, 400, s) * 1.6 * s <= 101), 12
        )
        blocks.extend(
            [
                Block(471, y, 34, 101, _AQUA, f"{i + 1:02d}", 13, True),
                Block(510, y, 400, 101, "FFFFFF", name, size, True),
            ]
        )
        if i + 1 < len(terms):
            blocks.append(Block(471, y + 109, 439, 1, "35616B"))
    return blocks


def _detail(
    panel: _Panel, keys: list[str], values: list[list[str]], page: int, count: int, digest: str
) -> list[Block]:
    start = panel.start
    end = panel.columns[-1] + 1
    first = panel.first
    last = first + len(panel.heights)
    column_range = f"第 {start + 1}–{end} 列" if end - start > 1 else f"第 {end} 列"
    if end - start == len(keys):
        column_range = f"全部 {len(keys)} 列"
    elif panel.key is not None:
        column_range += f"    ·    对照第 {panel.key + 1} 列"
    span = f"第 {first + 1}–{last} 行" if last - first > 1 else f"第 {last} 行"
    blocks = [
        Block(0, 0, WIDTH, HEIGHT, _PAPER),
        Block(50, 36, 24, 4, _TEAL),
        Block(86, 25, 566, 25, _TEAL, "ECHO     /     原表明细", 12, True),
        Block(772, 25, 138, 25, _MUTED, f"{page:02d}     /     {count:02d}", 12, False, True),
        Block(49, 54, 451, 43, _INK, span, 25, True),
        Block(506, 55, 404, 43, _TEAL, column_range, 15, True, True),
        Block(41, 108, 878, 67, "E5F0EE"),
        Block(41, 106, 878, 2, _TEAL),
        Block(50, 110, 48, 62, _TEAL, "编号", 12, True),
    ]
    positions = []
    x = _START
    for i, w in zip(panel.columns, panel.widths, strict=True):
        right = all(
            v == "—" or bool(re.fullmatch(r"[\d\s.,:/+−–\-×%°]+", v))
            for v in (r[i] for r in values)
        )
        size = next((s for s in (13, 12) if _lines(keys[i], w, s) <= 2), 12)
        blocks.append(Block(x, 110, w, 62, _TEAL, keys[i], size, True, right))
        positions.append((i, x, w, right))
        x += w + _GAP
    y = 181
    for j, h in enumerate(panel.heights, first):
        blocks.append(Block(_LEFT, y, 48, h - 3, _MUTED, f"R{j + 1:03d}", 12, True))
        for i, x, w, right in positions:
            blocks.append(
                Block(
                    x, y, w, h - 3, _INK, values[j][i], panel.size, i == 0 or i == panel.key, right
                )
            )
        blocks.append(Block(41, y + h - 1, 878, 1, "D4E2E2"))
        y += h
    blocks.extend(
        [
            Block(50, 473, 565, 30, _MUTED, "来源与原始值见 data.xlsx", 12),
            Block(
                640, 473, 270, 30, _MUTED, "ECHO    /    " + digest[:12].upper(), 11, False, True
            ),
        ]
    )
    return blocks


def table_pages(
    plan: Inquiry, rows: list[Finding], digest: str, *, continuation_keys: bool = False
) -> list[list[Block]]:
    if not rows or not rows[0].fields:
        raise ResearchStop("invalid_table_shape", "verification_failed")
    keys = [k for k, _ in rows[0].fields]
    if any([k for k, _ in row.fields] != keys for row in rows):
        raise ResearchStop("invalid_table_shape", "verification_failed")
    values = [[printable_cell(v) for _, v in row.fields] for row in rows]
    panels = _panels(keys, values, continuation_keys=continuation_keys)
    total = len(panels) + 1
    return [
        _cover(plan, rows, total, digest),
        *[_detail(panel, keys, values, i, total, digest) for i, panel in enumerate(panels, 2)],
    ]
