"""Exact references and unit checks for non-scalar printed table cells.

For delegated recommendations only. Preserve every original string in the
row evidence. Never apply these interpretations to filters or arithmetic.
"""

from __future__ import annotations

import re
from decimal import Decimal
from fractions import Fraction

from runtime.execution.misc.metric_units import required_dimension

from .research_contract import (
    MAX_SHORTLIST_ROWS,
    Finding,
    Inquiry,
    ResearchStop,
    missing_measurement,
)

_COUNT = r"(?:[1-9][0-9]{0,11}|[1-9][0-9]{0,2}(?:,[0-9]{3}){1,3})"
_PAIR = re.compile(rf"({_COUNT}) \(({_COUNT})\)")
_MASS_FIELD = re.compile(
    r"(?:(?:net|product|unit|total) )?(?:weight|mass)(?: \(manufacturer\))?|重量|净重",
    re.I | re.ASCII,
)
_GRAMS = re.compile(
    r"([1-9][0-9]{0,7}(?:\.[0-9]{1,3})?) g \(((?:0|[1-9][0-9]{0,6})\.([0-9]{1,3})) oz\)"
)
_GRAMS_PER_OUNCE = Decimal("28.349523125")
_AREA = re.compile(
    r"(?:(?:gallery|display|floor|exhibition|total|interior|retail) (?:space|area)|area)"
    r"(?: in)? m[²2] \((?:sq\.? ft|ft[²2])\)",
    re.I | re.ASCII,
)
_PRICE = re.compile(r"(?:(?:retail|list|purchase|sale) )?price|售价|标价|零售价", re.I | re.ASCII)
_CITATION = re.compile(rf"([$£€¥￥])((?:0|{_COUNT})\.[0-9]{{2}})\[[1-9][0-9]{{0,2}}\]")
_DIAMETER = re.compile(r"(?:(?:mirror|aperture) )?diameter \(m\)", re.I | re.ASCII)
_LENGTH = r"(?:0|[1-9][0-9]{0,5})\.[0-9]{1,4}"
_MIRRORS = re.compile(rf"({_LENGTH})×([2-9]) \(equivalent to ({_LENGTH}) m\)")


# Consistency across rows is necessary but insufficient. In particular a
# whole column of percentages cannot establish a number of items. Require
# explicit support in the *original* heading, not the model's prediction.
_MONEY = re.compile(
    r"\b(?:prices?|costs?|fees?|fares?|rent(?:al)?s?|tuition|tolls?|charges?|salar(?:y|ies)|"
    r"wages?|expenses?|revenues?|earnings|income|budgets?|profits?|gdp|spending|amounts?|"
    r"(?:nightly|room|hourly) rates?)\b|价格|售价|标价|票价|单价|均价|租金|"
    r"学费|费用|运费|成本|收费|金额|工资|薪资|收入|营收|利润|支出|预算",
    re.I | re.ASCII,
)
_SHARE = re.compile(
    r"%|\b(?:percent(?:ages?)?|pct|rates?|shares?|ratios?|proportions?|probabilit(?:y|ies)|"
    r"efficiency|humidity|occupancy|accuracy|yield|margins?|returns?|discounts?)\b|"
    r"百分比|百分率|占比|比率|比例|概率|(?:使用|入住|命中|合格|就业|增长|退货|正确|成功|收益|回报|覆盖|利润|利|效)率|湿度",
    re.I | re.ASCII,
)
_DENOMINATIONS = {"USD": "$", "EUR": "€", "GBP": "£", "CNY": "¥", "JPY": "¥", "RMB": "¥"}
_CURRENCY = re.compile(r"[$£€¥￥]|\b(?:USD|EUR|GBP|CNY|JPY|RMB)\b", re.ASCII | re.I)


def supports_symbol(column: str, unit: str) -> bool:
    if unit not in ("%", "$", "£", "€", "¥", "￥"):
        return True
    label = column.replace("％", "%").replace("￥", "¥")
    printed = {_DENOMINATIONS.get(s.upper(), s) for s in _CURRENCY.findall(label)}
    if unit == "%":
        return (
            not printed
            and bool(_SHARE.search(label))
            and not re.search(r"\b(?:nightly|room|hourly) rates?\b", label, re.I)
        )
    if "%" in label or (printed and printed != {unit.replace("￥", "¥")}):
        return False
    return bool(_MONEY.search(label) or (printed and re.search(r"\badmission\b", label, re.I)))


def quoted_value(text: str, column: str) -> tuple[Decimal, str] | None:
    if _MASS_FIELD.fullmatch(column) and (paired := _GRAMS.fullmatch(text)):
        # Use the more precise metric number as printed. The secondary
        # number must be its conversion to within half its last place.
        # Never convert a weight range, infer a unit, or drop a qualifier.
        grams, ounces = Decimal(paired[1]), Decimal(paired[2])
        scale = _GRAMS_PER_OUNCE
        if ounces <= 0 or 2 * abs(ounces * scale - grams) * 10 ** len(paired[3]) > scale:
            raise ValueError("inconsistent_weight_units")
        return grams, "g (oz)"
    if _PRICE.fullmatch(column) and (cited := _CITATION.fullmatch(text)):
        # The browser additionally requires the linked superscript in
        # the visible cell. Neither the URL nor the index enters the key.
        return Decimal(cited[2].replace(",", "")), cited[1]
    if not _AREA.fullmatch(column):
        return None
    match = _PAIR.fullmatch(text)
    if not match:
        raise ValueError("missing_secondary_unit")
    left, right = (int(part.replace(",", "")) for part in match.groups())
    # One international foot is exactly 0.3048 m. Allow the secondary
    # integer to be rounded to its last significant place. Require at
    # least two significant digits (1,100,000 may represent 1.1 million,
    # 1,000,000 can be no coarser than 1.0 million). Check all ties below.
    digits = str(right)
    unit = 10 ** min(len(digits) - len(digits.rstrip("0")), max(0, len(digits) - 2))
    difference = abs(left * 100_000_000 - right * 9_290_304)
    if 2 * difference > 100_000_000 + unit * 9_290_304:
        raise ValueError("inconsistent_area_units")
    return Decimal(left), "m² (ft²)"


def verify_area_order(values: list[tuple[Decimal, Finding]], column: str) -> None:
    pairs = []
    for left, row in values:
        match = _PAIR.fullmatch(dict(row.fields)[column])
        if not match:
            raise ResearchStop("inconsistent_unit_displays", "needs_user_takeover")
        pairs.append((left, int(match[2].replace(",", ""))))
    pairs.sort()
    if any(b > y or (a == x) != (b == y) for (a, b), (x, y) in zip(pairs, pairs[1:], strict=False)):
        raise ResearchStop("inconsistent_unit_displays", "needs_user_takeover")


def verify_mass_order(values: list[tuple[Decimal, Finding]], column: str) -> None:
    """Rounded ounce ties can hide distinct grams, but may never reverse them."""
    pairs = []
    for grams, row in values:
        match = _GRAMS.fullmatch(dict(row.fields)[column])
        if not match:
            raise ResearchStop("inconsistent_unit_displays", "needs_user_takeover")
        pairs.append((grams, Decimal(match[2])))
    pairs.sort()
    if any(b > y or (a == x and b != y) for (a, b), (x, y) in zip(pairs, pairs[1:], strict=False)):
        raise ResearchStop("inconsistent_unit_displays", "needs_user_takeover")


def qualifications(column: str, rows: list[Finding]) -> tuple[str, ...]:
    if _MASS_FIELD.fullmatch(column) and any(
        _GRAMS.fullmatch(dict(r.fields).get(column, "")) for r in rows
    ):
        return ("inline_mass",)
    if _AREA.fullmatch(column):
        return ("inline_area",)
    if _PRICE.fullmatch(column) and any(
        _CITATION.fullmatch(dict(r.fields).get(column, "")) for r in rows
    ):
        return ("cited_price",)
    if _DIAMETER.fullmatch(column) and any(
        _MIRRORS.fullmatch(dict(r.fields).get(column, "")) for r in rows
    ):
        return ("array_diameter",)
    return ()


def _positive_interval(value: str) -> tuple[Fraction, Fraction]:
    mid = Fraction(value)
    radius = Fraction(1, 2 * 10 ** len(value.partition(".")[2]))
    if mid <= radius:
        raise ResearchStop("non_numeric_column", "needs_user_takeover")
    return mid - radius, mid + radius


def stable_diameters(plan: Inquiry, rows: list[Finding]) -> tuple[list[Finding], bool]:
    """Bound all alternate apertures without ranking an unresolved mirror.

    The publisher can list a single diameter and an area-equivalent
    diameter in one cell. Require interval agreement on total area.
    Even the most favorable interpretation must remain strictly outside
    the entire shortlist, including ties. Do not expose a full ranking.
    """
    column = plan.rank_column
    invalid = ResearchStop("non_numeric_column", "needs_user_takeover")
    if (
        not plan.shortlist
        or required_dimension(plan.shortlist[0]) != "diameter"
        or len(rows) > MAX_SHORTLIST_ROWS
        or not _DIAMETER.fullmatch(column)
    ):
        raise invalid
    fixed = []
    uncertain = []
    for row in rows:
        cells = [v for key, v in row.fields if key.casefold() == column.casefold()]
        if len(cells) != 1 or column not in dict(row.fields):
            raise invalid
        raw = cells[0]
        if missing_measurement(raw, indicative=True):
            continue
        if re.fullmatch(_LENGTH, raw) and Decimal(raw) > 0:
            fixed.append((Decimal(raw), row))
            continue
        m = _MIRRORS.fullmatch(raw)
        if not m:
            raise invalid
        a, b = _positive_interval(m[1])
        x, y = _positive_interval(m[3])
        k = int(m[2])
        if k * a * a >= y * y or k * b * b <= x * x or b >= x:
            raise invalid
        uncertain.append((Decimal(m[1]), Decimal(m[3]), row))
    if not uncertain:
        raise invalid
    n = plan.per_topic
    high = plan.order == "highest"
    fixed.sort(key=lambda v: v[0], reverse=high)
    if len(fixed) < n or any(
        (b >= fixed[n - 1][0] if high else a <= fixed[n - 1][0]) for a, b, _ in uncertain
    ):
        raise ResearchStop("uncertain_diameter_at_cutoff", "needs_user_takeover")
    tied = n < len(fixed) and fixed[n - 1][0] == fixed[n][0]
    # The caller counts all comparisons, then retains exactly the fixed prefix.
    return [r for _, r in fixed] + [r for _, _, r in uncertain], tied
