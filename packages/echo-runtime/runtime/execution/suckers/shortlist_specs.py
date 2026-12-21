"""Contradiction checks for a transposed model comparison.

The planner still chooses the field and direction. These tests can veto
a contradictory choice, never fill in a missing proposal or pick a model.
"""

from __future__ import annotations

import re
from collections.abc import Iterable
from decimal import Decimal

from runtime.execution.misc.purpose_quantities import weight_basis, weight_component

# The kind of memory, signal direction and electric quantity matter even
# if all the printed values happen to be on the same scale.
_CONSTRAINTS = (
    (r"\bsram\b|静态随机存取存储器", r"sram|static ram|静态随机存取存储器"),
    (r"\bdram\b|动态随机存取存储器", r"dram|dynamic ram|动态随机存取存储器"),
    (r"\beeprom\b", r"eeprom"),
    (r"\bflash memory\b|闪存", r"flash(?: memory)?|闪存"),
    (
        r"\banalog(?:ue)? (?:sensors?|inputs?)\b|模拟传感器|模拟输入",
        r"analog(?:ue)?(?: input)? (?:pins?|channels?|ports?)|analog(?:ue)? inputs?|模拟(?:输入)?(?:引脚|端口|通道)",
    ),
    (r"\bbattery capacity\b|电池容量", r"battery(?: capacity)?|电池(?:容量)?"),
    (
        r"\b(?:charg(?:e|ing) time|time charging)\b|充电时[长间]",
        r"charg(?:e|ing) time|充电时[长间]",
    ),
    (r"\btake ?off (?:mass|weight)\b|起飞重量", r"take ?off (?:mass|weight)|起飞重量"),
    (r"\bexit pupil(?: diameter)?\b|出瞳直径", r"exit pupil(?: diameter)?|出瞳直径"),
    (r"\bobjective (?:lens )?diameter\b|物镜直径", r"objective (?:lens )?diameter|物镜直径"),
    (r"\beye relief\b|眼点距", r"eye relief|眼点距"),
    (r"\bmagnification\b|倍率", r"magnification|倍率"),
    (
        r"\b(?:minimum|closest|close) focus(?:ing)? distance\b|最近对焦距离",
        r"(?:minimum|closest|close) focus(?:ing)? distance|最近对焦距离",
    ),
    (
        r"\b(?:actual|angular|real) field of view\b|实际视场",
        r"(?:actual|angular|real) field of view|实际视场",
    ),
)
_LOWER = re.compile(r"\b(?:less|fewer|lower|shorter|smaller)\b|更[少低短小]")
_HIGHER = re.compile(r"\b(?:more|higher|longer|larger|greater)\b|更[多高长大]")


def _words(s: str) -> str:
    return " ".join(re.sub(r"[_-]+", " ", s.casefold()).split())


def permitted(purpose: str, column: str, order: str, fields: Iterable[str] = ()) -> bool:
    """Check explicit terms in the request independently of the model."""
    if basis := weight_basis(purpose):
        # A component being left out of the measurement is not a request
        # for another feature (e.g. the separately listed battery).
        part, requested = basis
        headings = list(fields)
        return (
            order == requested
            and weight_component(column) in {"", part}
            and (
                not headings
                or [h for h in headings if weight_component(h) in {"", part}] == [column]
            )
        )
    goal, field = _words(purpose), _words(column)
    matched = False
    for request, allowed in _CONSTRAINTS:
        if re.search(request, goal):
            if not re.fullmatch(allowed, field):
                return False
            matched = True
    # A complete feature named in the goal takes precedence over fragments
    # at the same position ("memory" inside "flash memory", for example).
    # Two separately named features cannot be reduced to one by a vote.
    mentions = set()
    for label in fields:
        term = _words(label)
        if len(term) < 2:
            continue
        for m in re.finditer(r"(?<![a-z0-9])" + re.escape(term) + r"(?![a-z0-9])", goal):
            mentions.add((m.start(), m.end(), term))
    for start, end, name in mentions:
        if any(i <= start and end <= j and (i, j) != (start, end) for i, j, _ in mentions):
            continue
        if name != field:
            return False
        matched = True
    if not matched:
        return True
    lower, higher = bool(_LOWER.search(goal)), bool(_HIGHER.search(goal))
    if re.search(r"\b(?:no|never|not|don.t|avoid)\b|不要|不想", goal) or (lower and higher):
        return False
    return not (lower or higher) or order == ("lowest" if lower else "highest")


# A displayed unit is required on every model. No conversions, ranges,
# approximations, uncertain signs or inferred units from adjacent cells.
_SCALES = (
    (r"magnification|倍率", r" ?(x|×|倍)"),
    (
        r"exit pupil(?: diameter)?|objective (?:lens )?diameter|eye relief|出瞳直径|物镜直径|眼点距",
        r" ?(mm|毫米)",
    ),
    (r"(?:actual|angular|real) field of view|实际视场", r" ?(°)"),
    (r"(?:minimum|closest|close) focus(?:ing)? distance|最近对焦距离", r" ?(m|米)"),
    (r"battery(?: capacity)?|电池(?:容量)?", r" ?(mAh|Ah|毫安时)"),
    (r"charg(?:e|ing) time|充电时[长间]", r" (min|mins|minute|minutes|分钟)"),
    (r"(?:(?:net|take ?off|body) )?(?:mass|weight)|净重|起飞重量|机身重量", r" ?(g|kg|克|千克)"),
    (r"(?:display )?refresh rate|(?:屏幕)?刷新率", r" ?(Hz)"),
    (r"(?:(?:peak|maximum|display) )?brightness|(?:峰值|最高|屏幕)?亮度", r" (nits|尼特)"),
    (
        r"(?:sram|dram|ram|eeprom|flash(?: memory)?|memory|storage|内存|闪存|存储容量)",
        r" ?([KMGT]i?B)",
    ),
    (
        r"(?:(?:cpu|processor) )?(?:clock (?:frequency|speed|rate)|frequency)|主频|时钟频率",
        r" ?((?:k|M|G)?Hz)",
    ),
)
_NUM = r"((?:0|[1-9][0-9]{0,8})(?:\.[0-9]{1,5})?)"


def scaled_property(column: str) -> bool:
    """The reverse check only applies when every value needs a known unit."""
    return any(re.fullmatch(heading, _words(column)) for heading, _ in _SCALES)


def _weight(text: str, column: str) -> tuple[Decimal, str, str] | None:
    label = weight_component(column)
    if label is None:
        return None
    observed = re.fullmatch(
        _NUM + r" ?(g|kg|grams|克|千克)( \(without [a-z]+\)|（不含[\u3400-\u9fff]+）)?", text
    )
    if not observed or Decimal(observed[1]) <= 0:
        raise ValueError("non_numeric_column")
    suffix = observed[3]
    excluded = (
        weight_component(("Weight" if suffix.startswith(" ") else "重量") + suffix)
        if suffix
        else ""
    )
    if excluded is None or (label and excluded and label != excluded):
        raise ValueError("non_numeric_column")
    return Decimal(observed[1]), str(observed[2]), label or excluded


def weight_matches(text: str, column: str, requested: str) -> bool:
    try:
        parsed = _weight(text, column)
    except ValueError:
        return False
    return bool(parsed and parsed[2] == requested)


def value(text: str, column: str) -> tuple[Decimal, str]:
    """Only used with the verified axes of a specification matrix."""
    from .research_predicates import proposal_value

    if parsed := _weight(text, column):
        amount, symbol, excluded = parsed
        return amount, symbol + " without " + excluded if excluded else symbol
    field = _words(column)
    for heading, unit in _SCALES:
        if re.fullmatch(heading, field):
            m = re.fullmatch(_NUM + unit, text)
            if not m or Decimal(m[1]) <= 0:
                raise ValueError("non_numeric_column")
            return Decimal(m[1]), "min" if m[2] in {"mins", "minute", "minutes"} else m[2]
    if re.fullmatch(
        r"(?:[a-z ]+ )?pins?|(?:模拟|数字)(?:输入|输出)?引脚", field
    ) and not re.fullmatch(r"0|[1-9][0-9]{0,6}", text):
        raise ValueError("non_numeric_column")
    return proposal_value(text, column)
