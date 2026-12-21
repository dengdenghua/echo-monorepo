"""Closed, literal predicates for visible table rows. No model expressions or evaluation."""

from __future__ import annotations

import operator
import re
from decimal import Decimal
from typing import Any

from runtime.execution.misc import measurement_limits

Condition = tuple[str, str, str]
Conditions = tuple[Condition, ...]

# Share currency, percent, sign and grouping rules with ranking. Only
# unambiguous, explicit scale words are allowed. For example "m" might be
# metres or millions and may never be interpreted as either by this parser.
_POWER = {
    "thousand": 3,
    "million": 6,
    "billion": 9,
    "trillion": 12,
    "千": 3,
    "万": 4,
    "百万": 6,
    "千万": 7,
    "亿": 8,
    "十亿": 9,
    "万亿": 12,
}
_SCALE = r"(?: (?:thousand|million|billion|trillion)| ?(?:千|万|百万|千万|亿|十亿|万亿))"
CELL_NUMBER = re.compile(
    r"([+−-]?)([$£€￥¥]?)\s*((?:[0-9]{1,18}|[0-9]{1,3}(?:,[0-9]{3}){1,5})(?:\.[0-9]{1,10})?)(%?)"
    rf"({_SCALE})?",
    re.I | re.ASCII,
)
_COMPARE = {">": operator.gt, ">=": operator.ge, "<": operator.lt, "<=": operator.le}
_OP = {
    "!=": r"不等于|≠|!=|\b(?:does not equal|is not)\b",
    "=": r"等于|为|=|\bequals\b|\bis\b",
    ">=": r"大于等于|大于或等于|不低于|至少|>=|≥|\b(?:is )?(?:at least|greater than or equal to)\b",
    "<=": r"小于等于|小于或等于|不高于|至多|<=|≤|\b(?:is )?(?:at most|less than or equal to)\b",
    ">": r"大于|高于|超过|>|\b(?:is )?(?:above|greater than|more than)\b",
    "<": r"小于|低于|<|\b(?:is )?(?:below|less than)\b",
}
_PATTERNS = {k: re.compile(pattern, re.I) for k, pattern in _OP.items()}
_QUOTE = r'(?:"[^"\r\n]{1,80}"|“[^”\r\n]{1,80}”|「[^」\r\n]{1,80}」|《[^》\r\n]{1,80}》)'
# Equality is literal text, even if the string looks like a number. Numeric
# bounds may be unquoted, but require quotes when they use thousands separators.
_PREDICATE = re.compile(
    rf"\s*({_QUOTE})\s*({'|'.join(_OP.values())})\s*"
    rf"({_QUOTE}|[+−-]?[$£€￥¥]?[0-9]{{1,18}}(?:\.[0-9]{{1,10}})?(?:%|{_SCALE})?)",
    re.I,
)
_AND = re.compile(r"\s*(?:并且|且|同时|\band\b)\s*", re.I)
_END = re.compile(r"(?:\s*的行)?(?=\s*(?:[,。；，;]|[.](?!\d)|$))")
# No searching for a new start halfway through a predicate. In particular a
# comma can't turn a second test or the rest of a number into free prose.
_REMAINDER = re.compile(
    r"\s*[,。；，;.](?:\s*(?:and\b|then\b|并且|以及|且|同时))*\s*"
    r"(?:[0-9]|[\"“「《]|if\b|when\b|but\b|even\b|only if\b|如果|仅当|除了|除去|另需|还需)",
    re.I,
)
_INTRO = re.compile(r"只保留|仅保留|筛选出?|只取|\bwhere\b", re.I)
_UNSAFE_TEXT = re.compile(r"[\x00-\x1f\x7f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]")


def number(text: str) -> tuple[Decimal, str]:
    match = CELL_NUMBER.fullmatch(text)
    if not match or (match[4] and (match[2] or match[5])):
        raise ValueError("non_numeric_column")
    power = _POWER[match[5].strip().casefold()] if match[5] else 0
    # Construct the exponent directly. Multiplication under a caller's
    # decimal context could round the last places and reorder close ties.
    value = Decimal(match[3].replace(",", "") + f"e{power}")
    return (value.copy_negate() if match[1] in {"-", "−"} else value, match[2] or match[4])


_SPEED = r"[0-9]{1,8}(?:\.[0-9]{1,4})?"
_SPEED_PAIR = re.compile(rf"({_SPEED}) (mph|km/h) \(({_SPEED}) (mph|km/h)\)")
_GROUPED = re.compile(r"[+−-]?[1-9][0-9]{0,2}(?: [0-9]{3}){1,5}(?:\.[0-9]{1,10})?")
_QUANTITY = re.compile(
    r"([+−-]?(?:[0-9]+|[1-9][0-9]{0,2}(?:[, ][0-9]{3}){1,5})(?:\.[0-9]+)?) "
    r"(mm|cm|m|km|mi|ft|kg|g|km/h|mph)"
)


_LENGTH_LABEL = re.compile(
    r"(?:(?:main|clear|total|maximum|minimum|overall) )?(?:span|length|width|height|depth|distance)",
    re.I | re.ASCII,
)
_LENGTH = re.compile(
    r"([0-9]{1,12}|[1-9][0-9]{0,2}(?:,[0-9]{3}){1,3})(\.[0-9]{1,4})? ?(ft|mm|cm|km|mi)"
)
# Thousands separators are unambiguous only in complete groups.
# Keep pair, weather and duration grammars separate.
_SINGLE_SPEED = re.compile(
    r"((?:[0-9]{1,8}|[1-9][0-9]{0,2},[0-9]{3}|[1-9][0-9]?,[0-9]{3},[0-9]{3})(?:\.[0-9]{1,4})?) (mph|km/h)"
)
_SPEED_LABEL = re.compile(
    r"(?:(?:top|max(?:imum)?|average|mean|minimum) )?speed|(?:最高|平均|最低)?(?:速度|时速)",
    re.I | re.ASCII,
)
# A single leading marker on an ordinary displayed scalar. Never intervals,
# mixed currency, thresholds, ranges, footnotes or an equals sign.
_APPROX = re.compile(
    r"(?:~|≈|约) ?(?:[0-9]{1,18}|[1-9][0-9]{0,2}(?:,[0-9]{3}){1,5})(?:\.[0-9]{1,10})?"
)


# A heading is part of a measurement. Read only complete displayed
# quantities. Do not infer precipitation from day counts, sunshine from
# day length, or an overnight low from a daily mean.
_THERMAL_LABEL = re.compile(
    r"(?:(?:mean|average|daily) )?(?:(?:high|low|maximum|minimum)(?: temperature)?|temperature)"
    r"|(?:平均|日)?(?:最高|最低)?(?:气温|温度)",
    re.I | re.ASCII,
)
_DEGREES = r"[+−-]?[0-9]{1,3}(?:\.[0-9]{1,4})?"
_TEMPERATURE = re.compile(rf"({_DEGREES}) ?°([CF])(?: ?\(({_DEGREES}) ?°([CF])\))?")
_DURATION = re.compile(rf"({_SPEED}) (days?|h|hours?|mm)")
_DIMENSIONS = {
    "mm": re.compile(r"(?:total |average )?(?:rain|rainfall|precipitation)|降雨量|降水量", re.I),
    "days": re.compile(
        r"(?:rainy|wet|snowy|dry|frost|rain) days|days with (?:rain|snow)|雨天|雨天数|降雨天数",
        re.I,
    ),
    "h": re.compile(
        r"daylight(?: hours)?|length of day|day length|hours of daylight|sunshine(?: hours)?|白昼时长|日照时长",
        re.I,
    ),
}


def _degrees(match: re.Match[str]) -> tuple[Decimal, str]:
    from fractions import Fraction

    primary = Decimal(match[1].replace("−", "-"))
    if not match[3]:
        return primary, "°" + match[2]
    if match[2] == match[4]:
        raise ValueError("non_numeric_column")
    c, f = (match[1], match[3]) if match[2] == "C" else (match[3], match[1])
    # Both printed values may be rounded. Require their intervals to
    # overlap. Use the first printed scale for ranking and keep the
    # original pair in the finding, never silently convert mixed rows.
    ratio = Fraction(9, 5)
    diff = Fraction(c.replace("−", "-")) * ratio + 32 - Fraction(f.replace("−", "-"))
    precision_c = Fraction(1, 2 * 10 ** len(c.partition(".")[2]))
    precision_f = Fraction(1, 2 * 10 ** len(f.partition(".")[2]))
    if abs(diff) > precision_c * ratio + precision_f:
        raise ValueError("non_numeric_column")
    return primary, "°" + match[2] + "/°" + match[4]


# Equipment tables frequently put the unit in each cell, not in the
# heading. Accept a single printed scale only with an explicit quantity.
# The full-column scan still rejects different or missing units.
_EQUIPMENT = (
    (
        re.compile(
            r"(?:sram|dram|ram|eeprom|flash(?: memory)?|memory|storage|内存|闪存|存储容量)",
            re.I | re.ASCII,
        ),
        re.compile(r"(?:K|M|G|T)i?B"),
    ),
    (
        re.compile(
            r"(?:(?:cpu|processor) )?(?:clock (?:frequency|speed|rate)|frequency)|主频|时钟频率",
            re.I | re.ASCII,
        ),
        re.compile(r"(?:k|M|G)?Hz"),
    ),
    (
        re.compile(
            r"(?:(?:maximum|max|rated) )?(?:load|payload|load capacity|carrying capacity)|载荷|最大载荷|载重",
            re.I | re.ASCII,
        ),
        re.compile(r"kg|g|lb|lbs"),
    ),
)
_EQUIPMENT_AMOUNT = re.compile(r"((?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,6})?) ([A-Za-z]{1,4})")


def proposal_value(text: str, column: str) -> tuple[Decimal, str]:
    """Compare displayed values, retaining source text and uncertainty.

    Used only for a single-table, purpose-based recommendation. The scalar
    grammar for prices, filters, exact queries and calculations is unchanged.
    """
    from . import shortlist_scales

    if " " in text and re.search(r"\b(?:area|size|acres?|hectares?|acreage)\b", column, re.I):
        from .shortlist_preferences import surface_value

        area = surface_value(text, column)
        if area and area[1]:
            return area
    if " " in text and re.search(r"^(?:average |mean |avg\.? |平均)", column, re.I):
        from runtime.execution.misc.purpose_quantities import mean_reading

        if measurement := mean_reading(column, text):
            return Decimal(measurement[0]), measurement[1]
    if reading := shortlist_scales.value(text, column):
        return reading
    if (amount := _EQUIPMENT_AMOUNT.fullmatch(text)) and any(
        label.fullmatch(column) and unit.fullmatch(amount[2]) for label, unit in _EQUIPMENT
    ):
        return Decimal(amount[1]), amount[2]
    if "[" in text or "(" in text or "ft" in column.lower():
        from .shortlist_cells import quoted_value

        if result := quoted_value(text, column):
            return result
    if _THERMAL_LABEL.fullmatch(column) and (degrees := _TEMPERATURE.fullmatch(text)):
        return _degrees(degrees)
    if amount := _DURATION.fullmatch(text):
        value = Decimal(amount[1])
        unit = {"day": "days", "hour": "h", "hours": "h"}.get(amount[2], amount[2])
        if _DIMENSIONS[unit].fullmatch(column):
            if unit == "h" and value > 24:
                raise ValueError("non_numeric_column")
            return value, unit
    if approximate(text):
        return number(text[1:].strip())
    # The unit glued to the value must be repeated unambiguously
    # in the header. Never interpret upper-case G, accelerations, or
    # arbitrary numbers with a suffix as gram measurements.
    grams = re.fullmatch(r"([0-9]{1,8}(?:\.[0-9]{1,4})?)g", text)
    if grams and re.fullmatch(
        r"(?i:(?:(?:net|total) )?(?:mass|weight)|重量|净重|质量)\s*(?:\(g\)|（g）)", column
    ):
        return Decimal(grams[1]), "g"
    # An explicit distance in every cell can qualify a bare dimension.
    # Avoid ambiguous 'm' (million), compound units, and conversions.
    if _LENGTH_LABEL.fullmatch(column) and (length := _LENGTH.fullmatch(text)):
        return Decimal(length[1].replace(",", "") + (length[2] or "")), length[3]
    # In an elevation or explicit structural span column, a separate lower-case m in every
    # cell denotes metres. Do not infer that scale for unlabelled quantities,
    # prices or counts. The numeric scan rejects mixed and missing units.
    if re.fullmatch(
        r"elevation|altitude|海拔|海拔高度|(?:main|clear) span|主跨(?:跨度)?|净跨(?:度)?",
        column,
        re.I | re.ASCII,
    ) and (
        metres := re.fullmatch(
            r"((?:0|[1-9][0-9]{0,11}|[1-9][0-9]{0,2}(?:,[0-9]{3}){1,3})(?:\.[0-9]{1,6})?) m", text
        )
    ):
        return Decimal(metres[1].replace(",", "")), "m"
    single = _SINGLE_SPEED.fullmatch(text)
    if single and _SPEED_LABEL.fullmatch(column):
        return Decimal(single[1].replace(",", "")), single[2]
    return ranking_value(text, column)


def check_weather(text: str, value: Decimal, unit: str, kind: str, monthly: bool) -> None:
    """Reject a conflicting scale even when every row shares it."""
    allowed = {
        "high": ("°C", "°F", "°C/°F", "°F/°C"),
        "low": ("°C", "°F", "°C/°F", "°F/°C"),
        "rain": ("mm",),
        "precipitation": ("mm",),
        "rain_days": ("days",),
        "daylight": ("h",),
        "sunshine": ("h",),
    }
    if (unit and unit not in allowed[kind]) or (
        not unit and not re.fullmatch(_DEGREES if kind in ("high", "low") else _SPEED, text)
    ):
        raise ValueError("non_numeric_column")
    if kind not in ("high", "low") and value < 0:
        raise ValueError("non_numeric_column")
    if (kind == "rain_days" and monthly and value > 31) or (kind == "daylight" and value > 24):
        raise ValueError("non_numeric_column")


def approximate(text: str) -> bool:
    return bool(_APPROX.fullmatch(text))


def ranking_value(text: str, column: str = "") -> tuple[Decimal, str]:
    """Rank complete numbers with consistent grouping and explicit measurement units.

    For dual speeds both units must be present and agree at the secondary value's displayed
    precision. The original cell is preserved in every receipt and report.
    Filters, groups and currency calculations still use the scalar grammar.
    """
    if explicit := _QUANTITY.fullmatch(text):
        numeric, unit = explicit.groups()
        # Units repeated in the cell must agree with the selected heading,
        # not just with the other rows. Do not infer or convert bare units.
        if not column.casefold().endswith((f"({unit})", f"（{unit}）")):
            raise ValueError("non_numeric_column")
        if _GROUPED.fullmatch(numeric):
            numeric = numeric.replace(" ", "")
        value, _ = number(numeric)
        return value, unit
    if _GROUPED.fullmatch(text):
        return number(text.replace(" ", ""))
    if not (pair := _SPEED_PAIR.fullmatch(text)):
        return number(text)
    from fractions import Fraction

    if pair[2] == pair[4]:
        raise ValueError("non_numeric_column")
    # One international mile is exactly 1.609344 km (NIST SP 811, B.9).
    factor = Fraction(1_609_344, 1_000_000)
    if pair[2] == "km/h":
        factor = 1 / factor
    places = len(pair[3].partition(".")[2])
    if abs(Fraction(pair[1]) * factor - Fraction(pair[3])) > Fraction(1, 2 * 10**places):
        raise ValueError("non_numeric_column")
    return Decimal(pair[1]), pair[2]


def checked(rules: Any) -> Conditions:
    """Also check untrusted deserialized receipts before a handoff."""
    if not isinstance(rules, (list, tuple)) or len(rules) > 3:
        raise ValueError("invalid_conditions")
    result: list[Condition] = []
    for row in rules:
        if (
            not isinstance(row, (list, tuple))
            or len(row) != 3
            or not all(
                isinstance(s, str)
                and 0 < len(s) <= 80
                and s.isprintable()
                and not _UNSAFE_TEXT.search(s)
                and " ".join(s.split()) == s
                for s in row
            )
        ):
            raise ValueError("invalid_conditions")
        col, op, val = row
        if op not in ("=", "!=") and op not in _COMPARE:
            raise ValueError("invalid_conditions")
        if op in _COMPARE and not measurement_limits.dimension(col, val):
            number(val)
        for name, how, limit in result:
            if name.casefold() != col.casefold():
                continue
            # A column can repeat only as the lower and upper bounds of a range.
            if col != name or {how[0], op[0]} != {">", "<"}:
                raise ValueError("invalid_conditions")
            left, right = (limit, val) if how.startswith(">") else (val, limit)
            low, lo_unit = number(left)
            high, hi_unit = number(right)
            if lo_unit != hi_unit or low > high or (low == high and {how, op} != {">=", "<="}):
                raise ValueError("invalid_conditions")
        result.append((col, op, val))
    return tuple(result)


def extract(goal: str, masked: str) -> tuple[str, Conditions]:
    """Consume a single clause. The caller rejects any leftover filtering language."""
    start = _INTRO.search(masked)
    if not start:
        return goal, ()
    pos = start.end()
    rules: list[Condition] = []
    while True:
        m = _PREDICATE.match(goal, pos)
        if not m or len(rules) >= 3:
            raise ValueError("unsupported_table_request")
        col, op, literal = m.groups()
        sign = next(s for s, p in _PATTERNS.items() if p.fullmatch(op))
        if literal[0] in '"“「《':
            value = literal[1:-1]
        elif sign in ("=", "!=") or re.match(r",\d", goal[m.end() :]):
            raise ValueError("unsupported_table_request")
        else:
            value = literal
        rules.append((col[1:-1], sign, value))
        join = _AND.match(goal, m.end())
        if join:
            pos = join.end()
            continue
        end = _END.match(goal, m.end())
        if not end or _REMAINDER.match(goal, end.end()):
            raise ValueError("unsupported_table_request")
        return goal[: start.start()] + " " + goal[end.end() :], checked(rules)


def columns(rules: Conditions) -> tuple[str, ...]:
    return tuple(dict.fromkeys(name for name, _, _ in rules))


def accepts(text: str, op: str, value: str, *, column: str = "") -> bool:
    if op == "=":
        return text == value
    if op == "!=":
        return text != value
    if quantities := measurement_limits.values(column, value, text):
        return _COMPARE[op](*quantities)
    actual, unit = number(text)
    limit, expected = number(value)
    if unit != expected:
        raise ValueError("mixed_numeric_units")
    return _COMPARE[op](actual, limit)


def display(rules: Conditions, *, chinese: bool = True, quote: bool = False) -> str:
    zh = {"=": "等于", "!=": "不等于", ">": "大于", "<": "小于", ">=": "不低于", "<=": "不高于"}
    en = {
        "=": "equals",
        "!=": "does not equal",
        ">": "is greater than",
        "<": "is less than",
        ">=": "is at least",
        "<=": "is at most",
    }
    if chinese and not quote and len(rules) == 1 and rules[0][1] == "=":
        return f"{rules[0][0]} 等于「{rules[0][2]}」"

    def converted(name: str, op: str, value: str) -> str:
        if op in _COMPARE and (shown := measurement_limits.equivalent(name, value)):
            return f"（{shown}）" if chinese else f" ({shown})"
        return ""

    if chinese:
        return "且".join(
            f"{'「' + n + '」' if quote else n}{zh[op]}「{v}」" + converted(n, op, v)
            for n, op, v in rules
        )
    return " and ".join(f"“{n}” {en[op]} “{v}”" + converted(n, op, v) for n, op, v in rules)
