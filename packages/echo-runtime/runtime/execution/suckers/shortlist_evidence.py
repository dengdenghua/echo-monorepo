"""Bind the basis and limitations of a recommendation to its evidence."""

from __future__ import annotations

import re
from dataclasses import replace
from typing import Any

from runtime.execution.misc.metric_intent import MetricRequest, section_name
from runtime.execution.misc.metric_units import count_class, journey_count
from runtime.execution.misc.purpose_quantities import (
    body_preference,
    capacity_proxy,
    requested_count,
    requested_weather,
    weight_basis,
)
from runtime.execution.misc.shortlist_intent import Shortlist, shortlist_request

from . import shortlist_duration, shortlist_optics, shortlist_preferences, shortlist_scales
from .research_contract import (
    MAX_SHORTLIST_ROWS,
    MAX_TABLE_COLUMNS,
    Finding,
    Inquiry,
    ResearchStop,
    check_entities,
    filter_with_omissions,
    missing_measurement,
    numeric_rows,
)
from .research_predicates import approximate
from .shortlist_cells import qualifications, stable_diameters

# Require a complete definition, not a title, a comparison or a mention
# of sea level in the text of an example. Only the digest survives.
_DEFINITION = re.compile(
    r"(?:"
    r"(?:all )?heights? (?:(?:are |is )?measured )?(?:above|from) (?:mean )?sea level(?: in (?:metres|meters))?[.]?"
    r"|(?:data|source): [a-z][a-z0-9 -]{1,32}, elevation above sea level"
    r"(?: \(property [a-z][0-9]{1,10}\))?(?:, retrieved in [12][0-9]{3})?"
    r"\. heights? in (?:metres|meters)\.(?: how we measured it)?"
    r"|高度(?:均)?(?:指|为)海拔高度(?:，单位为米)?[。]?"
    r")",
    re.I | re.ASCII,
)


def sea_level_definition(text: str) -> bool:
    return bool(_DEFINITION.fullmatch(text)) and not re.search(
        r"\b(?:not|never|no|ignore|incorrect|wrong|invalid|fake|except|without)\b", text, re.I
    )


def datum_pair(measure: str, heading: str) -> bool:
    return bool(
        re.fullmatch(r"elevation|altitude|海拔(?:高度)?|高程", measure, re.I | re.ASCII)
        and re.fullmatch(r"(?:height|高度)\s*[(（](?:m|米)[)）]", heading, re.I | re.ASCII)
    )


_CONVERSIONS = {
    "energy_kwh": ("1 kWh", "1,000 Wh"),
    "mass_grams": ("1 g", "0.001 kg"),
    "mass_pounds": ("1 lb", "0.45359237 kg"),
}


_NOTES = {
    "sea_level": "高度以海平面为基准",
    "guest_berths": "原表人数与同页每条住宿信息的铺位数一致，仅作为过夜人数参考",
    "calendar": "原表横排 12 个月，已按月份转为行",
    "model_columns": "原表每列一个型号，已将型号转为行，参数名转为表头。这里只比较列出的规格，实际体验还受其他因素影响",
    "combined_models": "已合并本页全部相邻型号表，逐表核对参数名称和顺序",
    "dual_units": "已逐行核对两种单位的数值和排序，按公制原值比较",
    "measurement_columns": "原表每列一个对象，已按列名转为行，按原表的指标和单位比较",
    "cell_scale": "逐行核对原表单位，按同一口径的标值比较",
    "elapsed": "按总分钟数比较时长，表中保留原文",
    "quotient": "用精确比值排序，显示至多六位小数，极小正数保留首位有效数字",
    **{k: " 换算为 ".join(v) for k, v in _CONVERSIONS.items()},
    "linked": "同名条目按原表链接区分",
    "shared_status": "原表末两列有共用的缺失说明，两列均保留该说明",
    "two_origins": "部分记录列出两个年份，取其中任一年都排在入选名单之后",
    "inline_area": "已核对平方米与平方英尺的换算、排序和同值，按原表平方米比较",
    "inline_mass": "已核对同一格中克与盎司的换算，按原表克数比较，盎司四舍五入后可能出现同值",
    "cited_price": "按原价列的金额比较，方括号内的脚注编号未计入金额",
    "array_diameter": "原表含多镜面记录，单镜和等效直径都未达到入选门槛",
    "series_g": "已核对整列重量均以克标示",
    "series_kg": "已核对整列重量均以千克标示",
    "series_feet": "已核对整列均以英尺标示",
    "series_prime": "表头明确以英尺为单位，已逐行核对英尺符号",
    "estimates": "含约数，按网页标值比较",
    "alternatives": "原表含两种可能的计数，按原表顺序处理同值，各种取值下名单及顺序一致",
    "tied": "末位同值，按原表顺序取舍",
    "source_rank": "排名列沿用原表，推荐顺序以本表行序为准",
}


def _rank_basis(plan: Inquiry) -> tuple[int, ...]:
    # Keep full-source exclusions separate from alternative-count cutoff proofs.
    if plan.ratio_columns:
        return tuple(plan.shortlist_basis[:1])
    return tuple(plan.shortlist_basis[:-3] if plan.card_batch else plan.shortlist_basis)


# A conversion is short enough to keep together even on a phone.
def _review_note(key: str, fallback: str, *, chinese: bool = True) -> str:
    if key not in _CONVERSIONS:
        return fallback
    equation = " = ".join(_CONVERSIONS[key]).replace(" ", "\u00a0")
    return equation if chinese else equation + "."


def describe_notes(plan: Inquiry, *, chinese: bool = True, review: bool = False) -> str:
    basis = _rank_basis(plan)
    cards = plan.card_batch
    exclusions = []
    if plan.ratio_columns and len(plan.shortlist_basis) == 6:
        _, blanks, zeros, negatives, both_zero, both_negative = plan.shortlist_basis
        overlap = both_zero + both_negative
        missing = blanks + overlap
        zero = zeros + both_zero
        negative = negatives + both_negative
        scanned = sum(plan.shortlist_basis)
        if chinese:
            extra = f"，其中 {overlap} 行同时有两种问题" if overlap else ""
            exclusions.append(
                f"共检查 {scanned} 行，只比较两项齐全且分母为正的记录。排除 {plan.rank_omitted} 行，缺值 {missing} 行，{zero} 行分母为零，{negative} 行分母为负{extra}"
            )
        else:
            extra = (
                f" {overlap} had both missing data and a non-positive denominator."
                if overlap
                else ""
            )
            exclusions.append(
                f"I checked {scanned} rows and used only complete pairs with positive denominators. I excluded {plan.rank_omitted} rows. {missing} had missing data, {zero} had a zero denominator and {negative} had a negative denominator.{extra}"
            )
    # The confirmation already shows the winning rows and the original
    # operands. Keep all source caveats and conversions in the shorter text.
    if chinese and review and basis and plan.ratio_columns:
        left, right = plan.ratio_columns
        formula = f"「{left}」÷「{right}」"
        return "。".join(
            [
                formula,
                *exclusions,
                *(_review_note(k, _NOTES[k]) for k in plan.shortlist_notes if k != "quotient"),
            ]
        )
    if cards and basis:
        scanned, kept, _ = plan.shortlist_basis[-3:]
    general_vehicle_limit = bool(
        plan.shortlist and capacity_proxy(plan.shortlist[0], plan.rank_column)
    )
    if chinese:
        qualifier = "符合条件的" if plan.conditions else ""
        parts = (
            [f"本表从 {basis[0]} 条{qualifier}可比较记录中选出 {plan.per_topic} 条"]
            if basis
            else []
        )
        if plan.pages > 1:
            parts.insert(0, f"仅合并比较前 {plan.pages} 页")
        if cards and basis:
            parts = [f"仅看本页 {scanned} 张卡片"]
            if plan.conditions:
                parts.append(f"{kept} 项符合条件")
            parts.extend([f"{basis[0]} 项可比较", f"选出 {plan.per_topic} 项", "未翻页或加载更多"])
        if plan.ratio_columns:
            left, right = plan.ratio_columns
            parts.append(f"新增列 {plan.rank_column} 用「{left}」除以「{right}」计算")
            parts.extend(exclusions)
        parts.extend(
            _alternative_text(plan, True) if k == "alternatives" and len(basis) == 4 else _NOTES[k]
            for k in plan.shortlist_notes
        )
        if (
            "cell_scale" in plan.shortlist_notes
            and shortlist_scales.normal(plan.rank_column) == "output"
        ):
            parts.append("按输出功率标值比较。峰值另列，缺失处保留原样。功率值无法说明可持续时长")
        if general_vehicle_limit:
            parts.append("载车辆未区分车型，仅作参考")
        if caveat := shortlist_optics.qualification(plan, True):
            parts.append(caveat)
        return "，".join(parts)
    meaning = {
        "sea_level": "The source measures height above sea level.",
        "guest_berths": "Each guest count matches the listed berths. I used it only as a guide to overnight accommodation.",
        "calendar": "The original table shows 12 months as columns. I transposed it to one row per month.",
        "model_columns": "The source lists one model per column. I transposed it to one row per model and used the feature labels as headings. The ranking compares published specifications. Real-world performance may vary.",
        "combined_models": "I combined all adjacent model tables on this page after checking each field name and its position.",
        "dual_units": "I verified both units and their order on every row and ranked the published metric values.",
        "measurement_columns": "I used one row per object, preserving the original column names, measurements and units.",
        "cell_scale": "I checked the same printed unit on every row.",
        "elapsed": "I compared elapsed times in minutes and kept the original values.",
        "quotient": "I ranked exact ratios and displayed up to six decimal places, keeping a significant digit for very small positive values.",
        **{k: f"I used {a} = {b}." for k, (a, b) in _CONVERSIONS.items()},
        "linked": "Distinct record links identify entries with the same name.",
        "shared_status": "A shared availability note in the last two columns is shown under both headings.",
        "two_origins": "Some entries list two years. Neither year puts any of them in the selected group.",
        "inline_area": "I checked the conversions, order and ties in both area units and used square metres.",
        "inline_mass": "I checked the ounce equivalents and ranked the published grams. Rounded ounces may show ties.",
        "cited_price": "I compared the displayed prices and kept bracketed footnotes separate.",
        "array_diameter": "For arrays, neither the individual nor the equivalent diameter reached the cutoff.",
        "series_g": "All weights in the column are in grams.",
        "series_kg": "All weights in the column are in kilograms.",
        "series_feet": "All values in the column are in feet.",
        "series_prime": "The heading specifies feet and every value has a foot mark.",
        "estimates": "Some values are approximate. I compared the displayed numbers.",
        "alternatives": "Some counts have two possible values. The list and order hold for every combination, using source order for ties.",
        "tied": "There was a tie at the cutoff. I retained the source order.",
        "source_rank": "The rank column is from the source. The row order is my recommendation.",
    }
    if len(basis) == 4:
        meaning["alternatives"] = _alternative_text(plan, False)
    if review and basis and plan.ratio_columns:
        left, right = plan.ratio_columns
        formula = f"{left} ÷ {right}."
        return " ".join(
            [
                formula,
                *exclusions,
                *(
                    _review_note(k, meaning[k], chinese=False)
                    for k in plan.shortlist_notes
                    if k != "quotient"
                ),
            ]
        )
    qualifier = (
        "matching the filters" if plan.conditions else "on this page" if cards else "in this table"
    )
    parts = (
        [f"I selected {plan.per_topic} of {basis[0]} comparable entries {qualifier}."]
        if basis
        else []
    )
    if plan.pages > 1:
        parts.insert(0, f"I compared only the first {plan.pages} pages.")
    if cards and basis:
        parts = [f"I compared only the {scanned} cards shown on this page."]
        if plan.conditions:
            parts.append(f"{kept} met the filters.")
        parts.append(
            f"I selected {plan.per_topic} of {basis[0]} comparable entries. I did not load more results."
        )
    if (
        "cell_scale" in plan.shortlist_notes
        and shortlist_scales.normal(plan.rank_column) == "output"
    ):
        parts.append(
            "I compared listed output as a proxy and kept surge values separate. Missing values remain unfilled. Power alone does not establish duration."
        )
    if general_vehicle_limit:
        parts.append(
            "Vehicle capacity does not distinguish vehicle types. It is a proxy for car capacity."
        )
    if caveat := shortlist_optics.qualification(plan, False):
        parts.append(caveat)
    if plan.ratio_columns:
        left, right = plan.ratio_columns
        parts.append(
            f"I calculated {plan.rank_column} by dividing {left} by {right} in consistent units."
        )
        parts.extend(exclusions)
    return " ".join([*parts, *(meaning[k] for k in plan.shortlist_notes)])


def note_sentence(plan: Inquiry) -> str:
    return describe_notes(plan) + "。" if (plan.shortlist_notes or plan.shortlist_basis) else ""


def valid_notes(notes: Any) -> bool:
    return (
        isinstance(notes, (tuple, list))
        and len(notes) <= len(_NOTES)
        and tuple(notes) == tuple(k for k in _NOTES if k in notes)
    )


# Only plain counts whose cell names two alternatives. Never parse a
# calendar range, odds, money, a sum or an open-ended estimate this way.
_COUNTS = re.compile(
    r"(?:(?:number of )?(?:passenger )?(?:platforms|tracks|stops|gates|decks|seats|floors|levels|"
    r"entrances|exits|rooms|beds|cabins|screens|rows|stores|shops|stations|doors|windows)|"
    r"(?:站台|月台|轨道|站点|闸口|甲板|座位|楼层|入口|出口|房间|床位|客房|屏幕|商店|门窗)(?:数|数量)?)",
    re.I | re.ASCII,
)
_UNSIGNED = r"(?:0|[1-9][0-9]{0,8}|[1-9][0-9]{0,2}(?:,[0-9]{3}){1,2})"
_OPTIONS = re.compile(rf"({_UNSIGNED})(?:(?: or | ?或(?:者)? ?)({_UNSIGNED}))?", re.ASCII | re.I)


def _stable_counts(plan: Inquiry, rows: list[Finding]) -> tuple[list[Finding], bool]:
    """Prove the entire top-k under every combination of the stated alternatives.

    In ascending order of the best possible key, the worst key of each
    selected row must still precede its successor's best key, including
    the first excluded row. The source ordinal is the tie breaker. There
    is no need to rank the excluded tail or enumerate 2**n scenarios.
    """
    column = plan.rank_column
    if not plan.shortlist or not _COUNTS.fullmatch(column):
        raise ResearchStop("non_numeric_column", "needs_user_takeover")
    ordered = []
    alternatives = False
    sign = -1 if plan.order == "highest" else 1
    for i, row in enumerate(rows):
        keys = [(k, v) for k, v in row.fields if k.casefold() == column.casefold()]
        if len(keys) != 1 or keys[0][0] != column:
            raise ResearchStop("ambiguous_numeric_column", "needs_user_takeover")
        raw = keys[0][1]
        if missing_measurement(raw, indicative=True):
            continue
        match = _OPTIONS.fullmatch(raw)
        if not match:
            raise ResearchStop("non_numeric_column", "needs_user_takeover")
        a = int(match[1].replace(",", "")) * sign
        b = int((match[2] or match[1]).replace(",", "")) * sign
        if match[2] and a == b:
            raise ResearchStop("non_numeric_column", "needs_user_takeover")
        alternatives |= a != b
        ordered.append(((min(a, b), i), (max(a, b), i), row))
    if not alternatives:
        raise ResearchStop("non_numeric_column", "needs_user_takeover")
    ordered.sort(key=lambda v: v[0])
    n = plan.per_topic
    for index in range(min(n, len(ordered) - 1)):
        if ordered[index][1] > ordered[index + 1][0]:
            raise ResearchStop("shortlist_order_uncertain", "needs_user_takeover")
    tied = False
    if n < len(ordered):
        left, right = ordered[n - 1], ordered[n]
        tied = left[0][0] == left[1][0] == right[0][0] == right[1][0]
    return [item[2] for item in ordered], tied


def ranking(
    plan: Inquiry, rows: list[Finding], *, retained: bool = False
) -> tuple[list[Finding], bool, bool]:
    """Return original rows, presence of alternative counts and a definite cutoff tie."""
    if "quotient" in plan.shortlist_notes:
        from . import shortlist_ratio

        return shortlist_ratio.ranking(plan, rows, retained=retained)
    if plan.shortlist and (part := requested_count(plan.shortlist[0])) and journey_count(part[0]):
        if part != (count_class(plan.rank_column), plan.order):
            raise ResearchStop("evidence_mismatch")
        # Direct trips can use zero changes. A percentage, an interval or
        # a signed value cannot establish a number of events.
        for row in rows:
            value = dict(row.fields).get(plan.rank_column, "")
            if not missing_measurement(value, indicative=True) and not re.fullmatch(
                _UNSIGNED, value
            ):
                raise ResearchStop("invalid_event_count", "needs_user_takeover")
    rows = shortlist_preferences.dated_rows(plan, rows)
    if retained and (units := [k for k in plan.shortlist_notes if k.startswith("series_")]):
        if not valid_basis(plan) or units != [
            shortlist_scales.series_note(plan, rows, retained=True)
        ]:
            raise ResearchStop("evidence_mismatch")
        return rows, False, False
    if plan.shortlist and shortlist_optics.goal(*plan.shortlist[:2]):
        lengths = shortlist_optics.values(plan, rows)
        lengths.sort(key=lambda pair: pair[0], reverse=plan.order == "highest")
        cut = plan.per_topic
        tied = cut < len(lengths) and lengths[cut - 1][0] == lengths[cut][0]
        return [row for _, row in lengths], False, tied
    if shortlist_preferences.has_two_origins(plan, rows):
        ordered, tie = shortlist_preferences.stable_years(plan, rows)
        return ordered, False, tie
    try:
        axis = requested_weather(plan.shortlist[0]) if plan.shortlist else ""
        body = body_preference(plan.shortlist[0]) if plan.shortlist else None
        values = (
            shortlist_duration.values(plan, rows, retained=retained)
            if "elapsed" in plan.shortlist_notes
            else numeric_rows(
                rows,
                plan.rank_column,
                indicative=True,
                weather=axis,
                cards=plan.card_batch,
                body_axis=body[0] if body and body[1] == plan.order else "",
                model_columns="model_columns" in plan.shortlist_notes,
                monthly=bool(plan.topics and plan.topics[0].casefold() in ("month", "月份", "月")),
            )
        )
    except ResearchStop as exc:
        if exc.code != "non_numeric_column":
            raise
        if qualifications(plan.rank_column, rows) == ("array_diameter",):
            ordered, tie = stable_diameters(plan, rows)
            return ordered, False, tie
        ordered, tie = _stable_counts(plan, rows)
        return ordered, True, tie
    values.sort(key=lambda pair: pair[0], reverse=plan.order == "highest")
    n = plan.per_topic
    tied = n < len(values) and values[n - 1][0] == values[n][0]
    return [row for _, row in values], False, tied


def _basis(plan: Inquiry, ordered: list[Finding], alternatives: bool) -> tuple[int, ...]:
    """Summarise ranked rows only. Never render arbitrary text from excluded rows."""
    size, n = len(ordered), plan.per_topic
    if not alternatives or not 0 < n < size:
        return (size,)
    candidate = None
    cutoff = None
    for pos, row in enumerate(ordered):
        raw = dict(row.fields)[plan.rank_column]
        value = _OPTIONS.fullmatch(raw)
        if not value:
            return (size,)
        a = int(value[1].replace(",", ""))
        if pos == n - 1:
            cutoff = a
        if value[2]:
            if pos < n or candidate is not None:
                return (size,)
            candidate = sorted((a, int(value[2].replace(",", ""))))
    if candidate is None or cutoff is None:
        return (size,)
    low, high = candidate
    if high < cutoff if plan.order == "highest" else low > cutoff:
        return (size, low, high, cutoff)
    return (size,)


def valid_basis(plan: Inquiry) -> bool:
    basis = plan.shortlist_basis
    if not isinstance(basis, (list, tuple)) or not all(
        type(i) is int and 0 <= i < 1_000_000_000 for i in basis
    ):
        return False
    if not basis:
        return basis == ()
    if plan.ratio_columns:
        return (
            not plan.card_batch
            and len(basis) in (1, 6)
            and type(plan.rank_omitted) is int
            and sum(basis[1:]) == plan.rank_omitted
            and plan.per_topic <= basis[0]
            and sum(basis) <= MAX_SHORTLIST_ROWS
        )
    if plan.card_batch:
        if len(basis) not in (4, 7):
            return False
        scanned, kept, missing_filter = basis[-3:]
        if not (
            3 <= scanned <= 100 and basis[0] <= kept <= scanned and missing_filter <= scanned - kept
        ):
            return False
        if not plan.conditions and (scanned != kept or missing_filter):
            return False
        basis = _rank_basis(plan)
    if len(basis) not in (1, 4) or not plan.per_topic <= basis[0] <= MAX_SHORTLIST_ROWS:
        return False
    if len(basis) == 1:
        return True
    count, low, high, threshold = basis
    return (
        count > plan.per_topic
        and "alternatives" in plan.shortlist_notes
        and low < high
        and (high < threshold if plan.order == "highest" else low > threshold)
    )


def rank_heading(label: str) -> bool:
    return bool(
        re.fullmatch(r"(?:rank|original rank|ranking|名次|排名|原排名)", label, re.I | re.ASCII)
    )


def _source_rank(plan: Inquiry, rows: list[Finding]) -> bool:
    return bool(
        rows
        and (
            (
                "elapsed" in plan.shortlist_notes
                and shortlist_duration.numbered_subject(plan.topics[0])
            )
            or any(h != plan.rank_column and rank_heading(h) for h, _ in rows[0].fields)
        )
    )


def _alternative_text(plan: Inquiry, chinese: bool) -> str:
    _, a, b, c = _rank_basis(plan)
    if chinese:
        relation = "低于" if plan.order == "highest" else "高于"
        return f"一项计数为 {a} 或 {b}，两种取值均{relation}第 {plan.per_topic} 名的 {c}，不影响入选顺序"
    side = "below" if plan.order == "highest" else "above"
    return f"One count is {a} or {b}. Both are {side} the cutoff of {c}, so the shortlist and order stay the same."


def sealed_metric(ask: Shortlist, measure: str, plan: Inquiry) -> MetricRequest:
    """Reconstruct a recorded proposal without extending the request language.

    Site selection binds a visible section after the blind proposal. Keep
    the site's original scope and include the selection in the metric token.
    """
    origin = replace(ask, section="") if ask.site and ask.section else ask
    if shortlist_request(origin.statement()) != origin or (
        ask.section and not section_name(ask.section)
    ):
        raise ResearchStop("evidence_mismatch")
    try:
        metric = origin.propose({"measure": measure, "order": plan.order})
    except ValueError as exc:
        raise ResearchStop("evidence_mismatch") from exc
    if ask.site and ask.section:
        metric = replace(metric, section=ask.section)
    if metric.token != plan.metric_goal:
        raise ResearchStop("evidence_mismatch")
    return metric


def _check_grid(plan: Inquiry, rows: list[Finding]) -> None:
    if "measurement_columns" in plan.shortlist_notes:
        from .unit_displays import choices

        labels = [h for h, _ in rows[0].fields] if rows else []
        if (
            not 3 <= len(labels) <= MAX_TABLE_COLUMNS
            or labels[0] != plan.topics[0]
            or len(rows) >= MAX_TABLE_COLUMNS
            or len(set(labels)) != len(labels)
            or plan.rank_column not in labels[1:]
            or (plan.rank_column in choices(labels[1:], plan.shortlist[0], plan.shortlist[2]))
            != ("dual_units" in plan.shortlist_notes)
            or any(
                [h for h, _ in row.fields] != labels or row.fields[0][1] != row.name for row in rows
            )
        ):
            raise ResearchStop("evidence_mismatch")
    if "model_columns" not in plan.shortlist_notes:
        return
    from .shortlist_specs import permitted, weight_matches

    basis = weight_basis(plan.shortlist[0])
    if basis and not all(
        weight_matches(dict(row.fields).get(plan.rank_column, ""), plan.rank_column, basis[0])
        for row in rows
    ):
        raise ResearchStop("weight_basis_unconfirmed", "needs_user_takeover")

    if not rows or not permitted(
        plan.shortlist[0],
        plan.rank_column,
        plan.order,
        (k for k, _ in rows[0].fields if k != plan.topics[0]),
    ):
        raise ResearchStop("evidence_mismatch")


def annotate(
    plan: Inquiry,
    pool: list[Finding],
    identity_proof: str,
    *,
    shared: bool = False,
    recount: bool = False,
) -> Inquiry:
    """Recount only after the old preview was revoked. Replays stay strict."""
    if not plan.shortlist:
        return plan
    if "dual_units" in plan.shortlist_notes:
        from .unit_displays import verify

        verify(pool, plan.rank_column, plan.shortlist[0], plan.shortlist[2])
    if "calendar" in plan.shortlist_notes and (identity_proof or len(pool) != 12):
        raise ResearchStop("evidence_mismatch")
    if "measurement_columns" in plan.shortlist_notes and (
        identity_proof or shared or not 2 <= len(pool) < MAX_TABLE_COLUMNS
    ):
        raise ResearchStop("evidence_mismatch")
    if "model_columns" in plan.shortlist_notes and (
        identity_proof or not 2 <= len(pool) < MAX_TABLE_COLUMNS
    ):
        raise ResearchStop("evidence_mismatch")
    _check_grid(plan, pool)
    shortlist_preferences.verify(plan, pool)
    shortlist_scales.verify(plan, pool)
    scanned, missing_filter = len(pool), 0
    if plan.conditions:
        pool, missing_filter = filter_with_omissions(pool, plan)
        if len(pool) < plan.per_topic:
            raise ResearchStop("insufficient_filtered_rows", "needs_user_takeover")
    notes = [
        n
        for n in (
            "sea_level",
            "guest_berths",
            "calendar",
            "model_columns",
            "combined_models",
            "dual_units",
            "measurement_columns",
            "cell_scale",
            "elapsed",
            "quotient",
        )
        if n in plan.shortlist_notes
    ]
    if identity_proof:
        duplicates: set[str] = set()
        check_entities(plan, pool, comparison_duplicates=duplicates)
        if duplicates:
            notes.append("linked")
    if shared:
        notes.append("shared_status")
    if shortlist_preferences.has_two_origins(plan, pool):
        notes.append("two_origins")
    ratio_basis: tuple[int, ...] = ()
    if plan.ratio_columns:
        from .shortlist_ratio import conversions, score_rows

        ordered, ratio_basis, tied = score_rows(plan, pool, retained=False, recount=recount)
        notes.extend(conversions(plan, ordered[0]))
        alternatives = False
    else:
        ordered, alternatives, tied = ranking(plan, pool)
    notes.extend(qualifications(plan.rank_column, ordered))
    if unit_note := shortlist_scales.series_note(plan, pool):
        notes.append(unit_note)
    if ("elapsed" in notes and shortlist_duration.approximate_heading(plan.rank_column)) or any(
        approximate(dict(row.fields)[plan.rank_column]) for row in ordered
    ):
        notes.append("estimates")
    n = plan.per_topic
    if alternatives:
        notes.append("alternatives")
    if tied:
        notes.append("tied")
    if _source_rank(plan, pool):
        notes.append("source_rank")
    basis = ratio_basis or (_basis(plan, ordered, alternatives) if n <= len(ordered) else ())
    if basis and plan.card_batch:
        basis += (scanned, len(pool), missing_filter)
    if tuple(notes) == tuple(plan.shortlist_notes) and tuple(plan.shortlist_basis) == basis:
        return plan
    purpose, entity, measure, scope, _ = plan.shortlist
    ask = Shortlist(
        purpose,
        entity,
        n,
        site=scope == "site",
        cards=scope == "cards",
        model_tables=scope == "model_tables",
        section=plan.metric_section,
        bounds=plan.shortlist_bounds,
        pages=plan.pages,
    )
    metric = sealed_metric(ask, measure, plan)
    return replace(
        plan,
        rank_omitted=sum(ratio_basis[1:]) if ratio_basis else plan.rank_omitted,
        shortlist_notes=tuple(notes),
        shortlist_basis=basis,
        shortlist=ask.seal(
            metric,
            plan.topics[0],
            plan.rank_column,
            notes=tuple(notes),
            basis=basis,
            metric_binding=plan.metric_binding,
            page_cards=scope == "page_cards",
            ratio_columns=tuple(plan.ratio_columns),
        ),
    )


def verify_notes(plan: Inquiry, rows: list[Finding]) -> None:
    """Without the source, also check facts observable on the retained rows."""
    shortlist_preferences.verify(plan, rows, retained=True)
    if "two_origins" in plan.shortlist_notes:
        choice = shortlist_preferences.preference(*plan.shortlist[:2]) if plan.shortlist else None
        if (
            not choice
            or choice.kind != "year"
            or not choice.accepts(plan.rank_column)
            or plan.conditions
            or plan.card_batch
            or not plan.shortlist_basis
            or plan.shortlist_basis[0] <= len(rows)
            or plan.rank_omitted
            or shortlist_preferences.has_two_origins(plan, rows)
        ):
            raise ResearchStop("evidence_mismatch")
    basis = _rank_basis(plan)
    if plan.card_batch:
        if not basis or not valid_basis(plan):
            raise ResearchStop("evidence_mismatch")
        _, kept, missing_filter = plan.shortlist_basis[-3:]
        if missing_filter + kept - basis[0] != plan.rank_omitted:
            raise ResearchStop("evidence_mismatch")
    if basis:
        if (
            not valid_basis(plan)
            or len(rows) != plan.per_topic
            or basis[0] + plan.rank_omitted > MAX_SHORTLIST_ROWS
            or _source_rank(plan, rows) != ("source_rank" in plan.shortlist_notes)
        ):
            raise ResearchStop("evidence_mismatch")
        if len(basis) == 4:
            values = [_OPTIONS.fullmatch(dict(r.fields).get(plan.rank_column, "")) for r in rows]
            if (
                not values
                or any(not v or v[2] for v in values)
                or not (tail := values[-1])
                or int(tail[1].replace(",", "")) != basis[-1]
            ):
                raise ResearchStop("evidence_mismatch")
    if "dual_units" in plan.shortlist_notes:
        from .unit_displays import verify

        verify(rows, plan.rank_column, plan.shortlist[0], plan.shortlist[2])
    _check_grid(plan, rows)
    shortlist_scales.verify(plan, rows)
    observed = qualifications(plan.rank_column, rows)
    if (
        any(x not in plan.shortlist_notes for x in observed)
        or ("inline_area" in plan.shortlist_notes and "inline_area" not in observed)
        or ("inline_mass" in plan.shortlist_notes and "inline_mass" not in observed)
        or (
            "array_diameter" in plan.shortlist_notes
            and ("array_diameter" in observed or not basis or basis[0] <= len(rows))
        )
    ):
        raise ResearchStop("evidence_mismatch")
    if "alternatives" in plan.shortlist_notes and not _COUNTS.fullmatch(plan.rank_column):
        raise ResearchStop("evidence_mismatch")
    if "estimates" not in plan.shortlist_notes and any(
        approximate(v) for row in rows for h, v in row.fields if h == plan.rank_column
    ):
        raise ResearchStop("evidence_mismatch")
