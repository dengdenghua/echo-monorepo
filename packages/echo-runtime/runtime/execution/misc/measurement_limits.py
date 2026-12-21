"""Literal, dimensioned inequalities in public table questions.

Keep the threshold, operator and observed label verbatim. Only normalize for
the comparison itself. An unqualified field must identify one physical
quantity, and every participating cell needs an explicit unit of that kind
in its heading or value. A conflicting unit is never an override.
"""

from __future__ import annotations

import re
from decimal import Decimal

_FIELDS: dict[str, tuple[str, ...]] = {
    "mass": ("weight", "mass", "重量", "质量", "自重"),
    "volume": ("volume", "capacity", "容量", "容积", "体积"),
    "length": ("length", "长度"),
    "width": ("width", "宽度"),
    "depth": ("depth", "深度"),
    "height": ("height", "高度"),
    "thickness": ("thickness", "厚度"),
}
# Also recognize a restriction whose value or surrounding task is
# malformed. It must never silently fall back to unrestricted extraction.
FIELD_PATTERN = (
    "(?:"
    + "|".join(
        (r"\b" if field.isascii() else "") + re.escape(field)
        for terms in _FIELDS.values()
        for field in terms
    )
    + ")"
)
_UNITS = {
    "mass": {"g": 0, "克": 0, "kg": 3, "千克": 3, "公斤": 3},
    "volume": {"mL": 0, "ml": 0, "毫升": 0, "L": 3, "l": 3, "升": 3},
    "distance": {"mm": 0, "毫米": 0, "cm": 1, "厘米": 1, "m": 3, "米": 3},
}
_UNITS_BY_FIELD = {k: _UNITS[k if k in _UNITS else "distance"] for k in _FIELDS}
_UNIT = (
    "(?:"
    + "|".join(sorted((u for scale in _UNITS.values() for u in scale), key=len, reverse=True))
    + ")"
)
_LITERAL = r"(?:0|[1-9][0-9]{0,15})(?:\.[0-9]{1,8})?"
LIMIT = rf"{_LITERAL} ?{_UNIT}"
_THRESHOLD = re.compile(rf"({_LITERAL}) ?({_UNIT})")
_VALUE = re.compile(rf"({_LITERAL})(?: ?({_UNIT}))?")
_HEADING = re.compile(
    r"([A-Za-z\u3400-\u9fff]{1,24}?)(?: ([a-zA-Z\u3400-\u9fff]{1,10})"
    r"| ?\(([a-zA-Z\u3400-\u9fff]{1,10})\)| ?（([a-zA-Z\u3400-\u9fff]{1,10})）)?"
    r"(?: ?[▲▼△▽↑↓↕⇅▴▾]+)?"
)


def _parts(name: str) -> tuple[str, str]:
    found = _HEADING.fullmatch(name)
    if not found:
        return "", ""
    key = found[1].casefold()
    return next((k for k, members in _FIELDS.items() if key in members), ""), (
        found[2] or found[3] or found[4] or ""
    )


def dimension(name: str, limit: str) -> str:
    bound = _THRESHOLD.fullmatch(limit)
    if not bound:
        return ""
    kind, printed = _parts(name)
    if (
        not kind
        or bound[2] not in _UNITS_BY_FIELD[kind]
        or (printed and printed not in _UNITS_BY_FIELD[kind])
    ):
        raise ValueError("incompatible_measurement_limit")
    return kind


def matching_field(name: str, limit: str, headings: list[str]) -> str:
    """Require one possible role, even if one of two alternatives matches literally."""
    kind = dimension(name, limit)
    if not kind:
        return ""
    matches = [h for h in headings if _parts(h)[0] == kind]
    if len(matches) != 1 or dimension(matches[0], limit) != kind:
        raise ValueError("ambiguous_filter_column")
    if _parts(name)[1] and matches[0].casefold() != name.casefold():
        raise ValueError("ambiguous_filter_column")
    return matches[0]


def equivalent(name: str, limit: str) -> str:
    """Render the cutoff in the heading's unit without changing the user's rule."""
    threshold = _THRESHOLD.fullmatch(limit)
    if not threshold:
        return ""
    printed = _parts(name)[1]
    kind = dimension(name, limit)
    if not printed or printed == threshold[2]:
        return ""
    scale = _UNITS_BY_FIELD[kind]
    delta = scale[threshold[2]] - scale[printed]
    number = format(Decimal(threshold[1] + f"e{delta}"), "f")
    if "." in number:
        number = number.rstrip("0").rstrip(".")
    return f"{number} {printed}"


def values(name: str, limit: str, cell: str) -> tuple[Decimal, Decimal] | None:
    threshold = _THRESHOLD.fullmatch(limit)
    if not threshold:
        return None
    kind = dimension(name, limit)
    unit = _parts(name)[1]
    shown = _VALUE.fullmatch(cell)
    scale = _UNITS_BY_FIELD[kind]
    if (
        not shown
        or (shown[2] or unit) not in scale
        or (unit and shown[2] and scale[shown[2]] != scale[unit])
    ):
        raise ValueError("incompatible_measurement_limit")
    # Construct exponents directly, independent of the caller's decimal
    # precision. Never round a boundary, even for very long decimals.
    value = Decimal(shown[1] + f"e{scale[shown[2] or unit]}")
    if value <= 0:
        raise ValueError("incompatible_measurement_limit")
    return value, Decimal(threshold[1] + f"e{scale[threshold[2]]}")
