"""Literal scales for short headings in a table of specifications.

Units cannot be inferred from the size of a number. The planner sees only
the purpose and headings. A provisional interpretation has to survive the
entire live column, the second source read and the delivered row checks.
"""

from __future__ import annotations

import re
from decimal import Decimal
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from .research_contract import Finding, Inquiry

# Only standard width-at-distance notations. A different reference
# distance or an angular field cannot be mixed into that comparison.
_VIEW = re.compile(r"(?:field of view|fov) \((?:ft at (?:1,000|1000) yd|m at (?:1,000|1000) m)\)")
_OUTPUT = re.compile(r"(?:(?:rated|continuous) )?(?:power )?output|输出功率|额定输出功率")
_PEAK = {"surge", "surge power", "peak output", "peak power"}
_ENERGY = re.compile(
    r"(?:(?:energy|storage|battery) )?capacity|energy storage|stored energy|容量|储能容量"
)
_MASS = re.compile(r"(?:(?:net|total|product|unit) )?(?:weight|mass)|重量|净重")
_NUMBER = re.compile(
    r"((?:0|[1-9][0-9]{0,8}|[1-9][0-9]{0,2}(?:,[0-9]{3}){1,2})(?:\.[0-9]{1,5})?) "
    r"(Wh|kWh|W|kW|lb|lbs|oz|g|kg|mm|m|ft|ANSI|ANSI lumens|ISO lumens|ANSI Lumens|ISO Lumens)"
)


def display(label: str) -> str:
    return re.sub(r"\s*[▲▼△▽↑↓↕⇅▴▾]+\s*$", "", label).strip()


def normal(label: str) -> str:
    return display(label).casefold()


def plain_mass_heading(label: str) -> str:
    """A unit printed after an exact property, never a part or a carrying limit."""
    hit = re.fullmatch(r"(weight|mass|重量|质量) (?:g|kg|lb|lbs|oz|克|千克|公斤)", normal(label))
    return hit[1] if hit else ""


def literal_heading(label: str) -> bool:
    """A full physical label, never a prefix for an instruction."""
    return bool(_OUTPUT.fullmatch(label) or _VIEW.fullmatch(label))


def value(text: str, column: str) -> tuple[Decimal, str] | None:
    hit = _NUMBER.fullmatch(text)
    if not hit:
        return None
    field, symbol = normal(column), hit[2]
    if _MASS.fullmatch(field):
        valid = symbol in {"lb", "lbs", "oz", "g", "kg"}
    elif _ENERGY.fullmatch(field):
        valid = symbol in {"Wh", "kWh"}
    elif _OUTPUT.fullmatch(field):
        valid = symbol in {"W", "kW"}
    elif _VIEW.fullmatch(field):
        valid = symbol == ("ft" if "(ft " in field else "m")
    elif field in {"exit pupil", "exit pupil diameter", "eye relief", "出瞳直径", "出瞳距离"}:
        valid = symbol == "mm"
    elif field in {"brightness", "亮度", "ansi lumens", "iso lumens"}:
        valid = symbol.casefold() in {"ansi lumens", "iso lumens"} and (
            not field.endswith(" lumens") or symbol.casefold() == field
        )
        valid = valid or (symbol == "ANSI" and field == "ansi lumens")
    else:
        return None
    amount = Decimal(hit[1].replace(",", ""))
    if not valid or amount <= 0:
        raise ValueError("non_numeric_column")
    return amount, symbol


_PRINTED_NUMBER = r"((?:0|[1-9][0-9]{0,8}|[1-9][0-9]{0,2}(?:,[0-9]{3}){1,2})(?:\.[0-9]{1,4})?)"
_COMPACT_MASS = re.compile(_PRINTED_NUMBER + r"(kg|g)")
_FOOT_MARK = re.compile(_PRINTED_NUMBER + "′")
_FEET = re.compile(_PRINTED_NUMBER + " feet")


def printed_column(rows: list[Finding], column: str) -> list[tuple[Decimal, Finding]] | None:
    """Require a complete series with the same literal physical unit.

    A prime can stand for feet, arcminutes or time. Only an explicit
    length heading in feet anchors it. A bare g in one cell is insufficient
    to extend the general number or single-cell prediction grammars.
    """
    if len(rows) < 2:
        return None
    parsed = _printed(rows, column)
    return parsed[1] if parsed else None


def _printed(rows: list[Finding], column: str) -> tuple[str, list[tuple[Decimal, Finding]]] | None:
    heading = normal(column)
    if _MASS.fullmatch(heading):
        pattern = _COMPACT_MASS
    elif re.fullmatch(
        r"(?:(?:vertical|total) )?(?:drop|height|length|depth|elevation|elevation gain) \(ft\)",
        heading,
    ):
        pattern = _FOOT_MARK
    elif re.fullmatch(
        r"(?:(?:base|summit|campground|site|trailhead) )?(?:elevation|altitude|elevation gain)",
        heading,
    ):
        pattern = _FEET
    else:
        return None
    values = []
    unit = "prime" if pattern is _FOOT_MARK else "feet" if pattern is _FEET else ""
    for row in rows:
        fields = [(k, v) for k, v in row.fields if k.casefold() == column.casefold()]
        if (
            len(fields) != 1
            or fields[0][0] != column
            or not (hit := pattern.fullmatch(fields[0][1]))
        ):
            return None
        amount = Decimal(hit[1].replace(",", ""))
        if pattern is _COMPACT_MASS:
            if amount <= 0 or (unit and unit != hit[2]):
                return None
            unit = hit[2]
        values.append((amount, row))
    return f"series_{unit}", values


def series_note(plan: Inquiry, rows: list[Finding], *, retained: bool = False) -> str:
    """Bind the exact unit when just one row survives a whole-column comparison."""
    if (
        plan.per_topic != 1
        or not plan.shortlist
        or plan.shortlist[3] not in ("page", "site")
        or plan.conditions
        or plan.rank_omitted
        or any(
            not note.startswith("series_")
            and note not in ("sea_level", "linked", "shared_status", "tied", "source_rank")
            for note in plan.shortlist_notes
        )
    ):
        return ""
    if retained:
        if len(rows) != 1 or len(plan.shortlist_basis) != 1 or plan.shortlist_basis[0] < 2:
            return ""
    elif len(rows) < 2:
        return ""
    parsed = _printed(rows, plan.rank_column)
    return parsed[0] if parsed else ""


def required(purpose: str) -> str:
    """Only explicit single-quantity goals impose a scale obligation."""
    goal = purpose.casefold()
    if re.search(r"\bstore (?:more|less) (?:electrical )?energy\b|储存更[多少]电能", goal):
        return "energy"
    if re.search(
        r"\b(?:higher|lower|more|less) (?:(?:rated|continuous) )?power output\b|更[高低]的?(?:额定)?输出功率",
        goal,
    ):
        return "power"
    if re.search(r"\b(?:wider|narrower|larger|smaller) field of view\b|更[宽窄]的?视场", goal):
        return "view"
    if re.search(r"\b(?:brighter|dimmer) (?:picture|image)\b|画面更[亮暗]", goal):
        return "light"
    return ""


def conditional(axis: str, column: str) -> bool:
    label = normal(column)
    return bool(
        (axis == "energy" and _ENERGY.fullmatch(label))
        or (axis == "power" and _OUTPUT.fullmatch(label))
        or (axis == "view" and _VIEW.fullmatch(label))
        or (axis == "light" and label in {"ansi lumens", "iso lumens"})
    )


def compatible(axis: str, measure: str, column: str, purpose: str, order: str) -> bool:
    """Even with a matching field the independent proposal must use the same quantity."""
    label, blind, goal = normal(column), normal(measure), purpose.casefold()
    low = bool(re.search(r"\b(?:less|lower|narrower|smaller|dimmer)\b|更[少低窄暗]", goal))
    high = bool(re.search(r"\b(?:more|higher|wider|larger|brighter)\b|更[多高宽亮]", goal))
    if (
        low == high
        or order != ("lowest" if low else "highest")
        or re.search(r"\b(?:no|not|never|avoid|don.t|without)\b|不要|不想|避免", goal)
    ):
        return False
    if axis == "energy":
        return bool(
            _ENERGY.fullmatch(label)
            and re.fullmatch(
                r"(?:(?:stored|electrical) )?energy(?: storage| capacity| storage capacity)?|stored energy capacity|能量|储能|储能容量|电能",
                blind,
            )
        )
    if axis == "power":
        return bool(
            _OUTPUT.fullmatch(label)
            and re.fullmatch(
                r"(?:(?:rated|continuous) )?power(?: output)?|(?:额定)?(?:输出)?功率", blind
            )
        )
    if axis == "light":
        return label in {"ansi lumens", "iso lumens"} and blind in {
            "brightness",
            "image brightness",
            "luminous flux",
            "lumens",
            "亮度",
            "光通量",
            label,
        }
    return bool(
        axis == "view"
        and _VIEW.fullmatch(label)
        and blind in {"field of view", "fov", "视场", "视野"}
    )


def distinct(axis: str, column: str, fields: list[str]) -> bool:
    """Never silently choose a capacity, power or distance convention among several."""
    if axis == "energy":
        relevant = [
            f
            for f in fields
            if _ENERGY.fullmatch(normal(f))
            or re.search(r"\b(?:energy|watt hours?|k?wh)\b|储能|瓦时", normal(f))
        ]
    elif axis == "power":
        relevant = [
            f
            for f in fields
            if _OUTPUT.fullmatch(normal(f))
            or re.fullmatch(
                r"(?:(?:continuous|rated|nominal|ac) )?(?:power|output)(?: \(k?w\))?", normal(f)
            )
        ]
        if normal(column) == "output" and sum(normal(f) in _PEAK for f in fields) != 1:
            return False
    elif axis == "light":
        relevant = [
            f
            for f in fields
            if re.search(r"\b(?:brightness|lumens?|nits|luminous flux)\b|亮度|流明", normal(f))
        ]
    else:
        relevant = [
            f for f in fields if re.search(r"\b(?:field of view|fov)\b|视场|视野", normal(f))
        ]
    return relevant == [column]


def verify(plan: Inquiry, rows: list[Finding]) -> None:
    from .research_contract import ResearchStop

    if "cell_scale" not in plan.shortlist_notes:
        return
    axis = required(plan.shortlist[0])
    if (
        not axis
        or not rows
        or not compatible(axis, plan.shortlist[2], plan.rank_column, plan.shortlist[0], plan.order)
    ):
        raise ResearchStop("evidence_mismatch")
    scale = ""
    for row in rows:
        fields = [name for name, _ in row.fields if name != plan.topics[0]]
        if not distinct(axis, plan.rank_column, fields):
            raise ResearchStop("evidence_mismatch")
        try:
            point = value(dict(row.fields)[plan.rank_column], plan.rank_column)
        except (ValueError, KeyError) as exc:
            raise ResearchStop("measure_unit_mismatch", "needs_user_takeover") from exc
        if not point or (scale and scale != point[1]):
            raise ResearchStop("measure_unit_mismatch", "needs_user_takeover")
        if axis == "power" and normal(plan.rank_column) == "output":
            # A bare Output field can only act as a proxy with an
            # independent peak heading. Explicitly missing peaks stay
            # missing, never infer a run time or fill a peak from output.
            peak = next(val for name, val in row.fields if normal(name) in _PEAK)
            hit = _NUMBER.fullmatch(peak)
            if peak not in {"—", "–", "-"} and (
                hit is None or hit[2] != point[1] or Decimal(hit[1].replace(",", "")) < point[0]
            ):
                raise ResearchStop("measure_unit_mismatch", "needs_user_takeover")
        scale = point[1]
