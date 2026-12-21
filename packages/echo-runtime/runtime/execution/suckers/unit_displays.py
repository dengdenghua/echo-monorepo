"""Treat two explicitly labelled displays of the same physical property as one choice.

Use the published metric cell, never a converted or interpolated output.
Both cells survive as evidence. Recheck the complete table before ranking.
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass
from fractions import Fraction
from typing import TYPE_CHECKING

from .research_contract import MAX_SHORTLIST_ROWS, ResearchStop

if TYPE_CHECKING:
    from .research_contract import Finding

# International foot and mile. NIST Handbook 44, Appendix C. Use exact
# rational arithmetic for the two displayed rounding intervals.
_FOOT = Fraction(3048, 10000)
_MILE = Fraction(1609344, 1000000)
_FIELDS = re.compile(
    r"(?P<field>(?P<area>(?:(?:total|land|surface|water) )?area|面积|占地面积|陆地面积)|"
    r"height|elevation|altitude|length|distance|depth|width|main span|高度|海拔|长度|距离|深度|宽度)"
    r" ?\((?P<unit>km2|mi2|sq[.]? (?:mi|km)|m|ft|km|mi)\)"
)
_DIMENSIONS = {
    "km2": ("mi2", _MILE**2),
    "km3": ("mi3", _MILE**3),
    "m3": ("ft3", _FOOT**3),
    "m": ("ft", _FOOT),
    "km": ("mi", _MILE),
}
_UNIT_REQUESTED = re.compile(
    r"\b(?:mi|ft|km|m|mi2|km2|m3|km3|mi3|ft3|cubic|miles?|feet|foot|kilomet(?:er|re)s?|met(?:er|re)s?)\b|"
    r"英里|公里|千米|英尺|米制|公制|英制|平方|立方",
    re.I | re.ASCII,
)
_PRINTED = re.compile(
    r"(?:0|[1-9][0-9]{0,11}|[1-9][0-9]{0,2}(?:,[0-9]{3}){1,3})(?:\.([0-9]{1,6}))?"
)


def _name(text: str) -> str:
    return " ".join(unicodedata.normalize("NFKC", text).casefold().split())


def _column(label: str) -> tuple[str, str] | None:
    from runtime.execution.misc.purpose_quantities import mean_dimension, volume_display

    if volume := volume_display(label):
        return volume
    clean = _name(label)
    found = _FIELDS.fullmatch(clean)
    if not found:
        # Match the complete statistic and original qualification. Never
        # pair a mean with a maximum or a different water datum.
        if not mean_dimension(label):
            return None
        mean = re.fullmatch(
            r"(.+?) ?\((m|km|mi|ft|feet|metres|meters|kilometers|kilometres|miles|米|千米|英尺)\)",
            clean,
        )
        if not mean:
            return None
        names = {
            "feet": "ft",
            "meters": "m",
            "metres": "m",
            "kilometers": "km",
            "kilometres": "km",
            "miles": "mi",
            "米": "m",
            "千米": "km",
            "英尺": "ft",
        }
        return mean[1], names.get(mean[2], mean[2])
    unit = re.sub(r"^sq[.]? (km|mi)$", r"\g<1>2", found["unit"])
    if bool(found["area"]) != (unit in {"km2", "mi2"}):
        return None
    return found["field"], unit


def _metres_in_cells(label: str) -> bool:
    return _name(label) in {"elevation", "altitude", "海拔"}


def metric_display(label: str) -> bool:
    tag = _column(label)
    return bool(tag and tag[1] in _DIMENSIONS) or _metres_in_cells(label)


@dataclass(frozen=True)
class Display:
    main: str
    peer: str
    scale: Fraction
    suffix: str = ""


def choices(labels: list[str], purpose: str, proposal: str) -> dict[str, Display]:
    """One unqualified choice for each fully spelt, two-unit property."""
    if _UNIT_REQUESTED.search(_name(purpose + " " + proposal)):
        return {}
    groups: dict[str, list[tuple[str, str]]] = {}
    for label in labels:
        if tag := _column(label):
            groups.setdefault(tag[0], []).append((tag[1], label))
    result = {}
    for field, group in groups.items():
        # A bare elevation heading beside the same field in feet is
        # provisional. Require an explicit metre suffix on every source row,
        # even if that row falls below the cutoff.
        bare = [k for k in labels if _metres_in_cells(k) and _name(k) == field]
        inline = len(bare) == 1 and len(group) == 1 and group[0][0] == "ft"
        if len(group) != 2 and not inline:
            continue
        # An unqualified copy or a third unit cannot be ignored.
        if (
            sum(
                bool(re.fullmatch(re.escape(field) + r"(?: ?\(.*\)| [^ ]+)?", _name(v)))
                for v in labels
            )
            != 2
        ):
            continue
        if inline:
            result[bare[0]] = Display(bare[0], group[0][1], _FOOT, " m")
            continue
        for unit, (other, scale) in _DIMENSIONS.items():
            if {u for u, _ in group} == {unit, other}:
                names = dict(group)
                result[names[unit]] = Display(names[unit], names[other], scale)
    return result


def _invalid() -> ResearchStop:
    return ResearchStop("inconsistent_unit_displays", "needs_user_takeover")


def printed_amount(raw: str) -> bool:
    return _PRINTED.fullmatch(raw) is not None


def _read(raw: str) -> tuple[Fraction, Fraction]:
    match = _PRINTED.fullmatch(raw)
    if not match:
        raise _invalid()
    value = Fraction(raw.replace(",", ""))
    if value <= 0:
        raise _invalid()
    return value, Fraction(1, 2 * 10 ** len(match[1] or ""))


def verify(rows: list[Finding], column: str, purpose: str, proposal: str) -> str:
    if not 1 <= len(rows) <= MAX_SHORTLIST_ROWS:
        raise _invalid()
    labels = [h for h, _ in rows[0].fields]
    pair = choices(labels, purpose, proposal).get(column)
    if not pair:
        raise _invalid()
    aligned = []
    for row in rows:
        if labels != [h for h, _ in row.fields]:
            raise _invalid()
        cells = dict(row.fields)
        if not cells[column].endswith(pair.suffix):
            raise _invalid()
        left, dl = _read(cells[column].removesuffix(pair.suffix))
        right, dr = _read(cells[pair.peer])
        if abs(left - right * pair.scale) >= dl + dr * pair.scale:
            raise _invalid()
        aligned.append((left, right))
    aligned.sort()
    for (a, b), (x, y) in zip(aligned, aligned[1:], strict=False):
        if b > y or (a == x) != (b == y):
            raise _invalid()
    return pair.peer
