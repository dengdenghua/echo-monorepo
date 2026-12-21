"""Bounded row checks for outputs of the current desktop run.

Only hashed ordered tuples survive the local read. Comparing whole tuples
preserves associations, leading zeroes, and duplicate counts across formats.
"""

from __future__ import annotations

import hashlib
import json
import re
from collections.abc import Sequence
from dataclasses import dataclass, field

from runtime.execution.misc.desktop_rows import MAX_ROWS, RowMatch

Columns = tuple[str, ...]
Projections = tuple[tuple[Columns, tuple[bytes, ...]], ...]


class RowDataError(ValueError):
    """There was no unambiguous, complete table."""


def project_specs(
    specs: list[dict[str, object]],
) -> tuple[dict[int, RowMatch], dict[int, tuple[Columns, ...]]]:
    if not all(isinstance(s, dict) and isinstance(s.get("path"), str) for s in specs):
        raise ValueError("a file path is required for each output")
    paths = tuple(str(s["path"]) for s in specs)
    rules = {}
    groups: dict[int, set[Columns]] = {}
    for i, s in enumerate(specs, 1):
        if "match_rows" not in s:
            continue
        rules[i] = rule = RowMatch.parse(s["match_rows"], i, paths)
        for index in (i, *rule.sources):
            groups.setdefault(index, set()).add(rule.columns)
    return rules, {i: tuple(sorted(keys)) for i, keys in groups.items()}


def match_count(rule: RowMatch, index: int, views: dict[int, Projections]) -> int:
    """Zero means missing evidence or a mismatch. No value enters a public receipt."""

    def rows(file_id: int) -> tuple[bytes, ...]:
        return dict(views.get(file_id, ())).get(rule.columns, ())

    observed = rows(index)
    inputs = [rows(source) for source in rule.sources]
    if not observed or not all(inputs) or sum(map(len, inputs)) != len(observed):
        return 0
    return len(observed) if list(observed) == sorted(r for group in inputs for r in group) else 0


@dataclass(repr=False)
class RowCapture:
    groups: tuple[Columns, ...]
    _pinned: list[tuple[str, ...]] = field(default_factory=list)
    _fingerprints: list[list[bytes]] = field(default_factory=list)
    _count: int = 0
    _width: int = 0
    _cells: int = 0
    _characters: int = 0
    _footer: bool = False
    _full_first_column: bool = True

    def _row(self, cells: dict[str, str]) -> None:
        if self._footer or len(cells) > 512:
            raise RowDataError
        if not self._pinned:
            for fields in self.groups:
                positions: list[str] = []
                for label in fields:
                    hits = [key for key, value in cells.items() if value.strip() == label]
                    if len(hits) != 1:
                        raise RowDataError
                    positions.append(hits[0])
                self._pinned.append(tuple(positions))
                self._fingerprints.append([])
            return
        self._count += 1
        if self._count > MAX_ROWS:
            raise RowDataError
        for keys, hashes in zip(self._pinned, self._fingerprints, strict=True):
            values = tuple(cells.get(key, "").strip() for key in keys)
            self._cells += len(values)
            self._characters += sum(map(len, values))
            if (
                self._cells > 300_000
                or self._characters > 8_000_000
                or any(not v or len(v) > 4096 or not v.isprintable() for v in values)
            ):
                raise RowDataError
            payload = json.dumps(values, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
            hashes.append(hashlib.sha256(payload).digest())

    def row(self, values: Sequence[str]) -> None:
        if not values or (self._width and len(values) != self._width) or len(values) > 512:
            raise RowDataError
        self._width = len(values)
        self._row({str(i): s for i, s in enumerate(values)})

    def sheet_row(self, cells: dict[str, str], formulas: dict[str, str], position: int) -> None:
        if formulas:
            # A single terminal count formula may summarize the entire range.
            # A cached value of a calculated cell never proves business data.
            populated = {k: v for k, v in cells.items() if v}
            if (
                self._footer
                or not self._count
                or not self._full_first_column
                or position != self._count + 2
                or formulas != {"D": f"COUNTA(A2:A{position - 1})"}
                or set(populated) != {"C", "D"}
                or cells["C"] not in {"条目合计", "记录数", "行数", "Count", "Row count"}
                or cells["D"] != str(self._count)
            ):
                raise RowDataError
            self._footer = True
            return
        if any(cells.values()):
            self._full_first_column &= bool(cells.get("A"))
            self._row(cells)

    def finish(self) -> Projections:
        if self._count < 1 or len(self._pinned) != len(self.groups):
            raise RowDataError
        return tuple(
            (columns, tuple(sorted(rows)))
            for columns, rows in zip(self.groups, self._fingerprints, strict=True)
        )


_ENTITY = re.compile(r"&#([0-9]{1,7});")


def markdown_rows(text: str, dest: RowCapture) -> None:
    """One explicit pipe table. Decode numeric literals after delimiting cells."""
    if len(text) > 2_000_000 or any(t in text for t in ("<", "\x60\x60\x60", "~~~", "\\|")):
        raise RowDataError
    lines = text.splitlines()
    indexes = [i for i, s in enumerate(lines) if "|" in s]
    if not 3 <= len(indexes) <= MAX_ROWS + 2 or indexes[-1] - indexes[0] + 1 != len(indexes):
        raise RowDataError
    width = 0
    for j, i in enumerate(indexes):
        line = lines[i].rstrip()
        if not line.startswith("|") or not line.endswith("|") or line.count("|") > 513:
            raise RowDataError
        fields = [s.strip() for s in line[1:-1].split("|")]
        if j == 0:
            width = len(fields)
        if len(fields) != width:
            raise RowDataError
        delimiter = all(re.fullmatch(r":?-{3,}:?", x) for x in fields)
        if delimiter != (j == 1):
            raise RowDataError
        if delimiter:
            continue
        if any(re.search(r"[\x60\[\]*\\~]|&(?!#[0-9]{1,7};)", s) for s in fields):
            raise RowDataError
        try:
            values = [_ENTITY.sub(lambda m: chr(int(m[1])), x) for x in fields]
        except (ValueError, OverflowError) as exc:
            raise RowDataError from exc
        dest.row(values)
