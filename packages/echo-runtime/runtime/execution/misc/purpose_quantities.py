"""Reject a lost unit of comparison or an explicitly inverted amount.

These checks cannot name a field, authorize a year or compute a missing
quantity. A model still has to propose a property and agree with the page.
"""

from __future__ import annotations

import re
import unicodedata

from .metric_units import MEASURE_UNIT, count_class, journey_count, physical_axis

# Per-group goals must already be expressed in one source column. No
# division of totals. For 班 require a classroom context, not a work shift.
_BASIS = {
    "每班": "class",
    "每晚": "night",
    "每夜": "night",
    "每份": "serving",
    "每年": "year",
    "每月": "month",
}
_PER = {
    "year": r"(?:(?:annual|yearly) (?:[a-z]+ ){0,2}[a-z]+|(?:[a-z]+ ){1,3}per year)|(?:年度|每年|年)[\u3400-\u9fff]{1,10}",
    "month": r"(?:monthly (?:[a-z]+ ){0,2}[a-z]+|(?:[a-z]+ ){1,3}per month)|(?:月度|每月|月)[\u3400-\u9fff]{1,10}",
    "class": r"(?:average )?(?:class size|(?:students?|pupils?|learners?)(?: (?:count|number))? per class)|(?:平均)?(?:每班(?:学生|学员)?人数|班级人数|班额)",
    "night": r"(?:(?:room|accommodation|lodging|hotel) )?(?:price|cost|rate|charge|fee) per night|nightly (?:(?:room|accommodation|lodging|hotel) )?(?:price|cost|rate|charge|fee)|(?:每晚|每夜)(?:房费|房价|住宿费|费用|价格)",
    "serving": r"(?:sugar|carbohydrates?|calories|energy|protein|fat|sodium|salt|fibre|fiber|sugars|saturated fat)(?: content)? per serving|每份(?:热量|能量|糖分|含糖量|蛋白质|钠|脂肪|盐|膳食纤维)",
}


_EN_BASIS = re.compile(r"\bper (class|night|serving|year|month)\b", re.ASCII | re.I)


def without_basis_marker(phrase: str) -> str:
    """For a deny-list only. Never remove a word from the bound request."""
    return _EN_BASIS.sub(r"\1", phrase)


def comparison_unit(purpose: str) -> str | None:
    found = _EN_BASIS.findall(purpose)
    if "每" not in purpose and not found:
        return ""
    if purpose.count("每") + len(found) != 1:
        return None
    kind = found[0].lower() if found else _BASIS.get(purpose[purpose.index("每") :][:2])
    if kind == "class" and not re.search(
        r"学生|学员|班额|班级人数|同学|\b(?:students?|pupils?|learners?)\b", purpose, re.I
    ):
        return None
    return kind


def ordinary_words(measure: str) -> str:
    """An identifier may join words. Preserve every word and reject punctuation."""
    parts = re.sub(r"(?<=[a-z])(?=[A-Z][a-z])", " ", measure)
    return re.sub(r"(?<=[A-Za-z])_(?=[A-Za-z])", " ", parts)


def _column(label: str) -> str:
    text = " ".join(
        unicodedata.normalize("NFKC", ordinary_words(label)).casefold().replace("-", " ").split()
    )
    field = MEASURE_UNIT.sub("", text)
    return re.sub(r"\s*\((?:人|名|students|people|persons|元|usd|eur|mg|kcal)\)$", "", field)


def bind_unit(purpose: str, measure: str) -> str:
    """Attach an explicit user-owned denominator to a raw proposal only.

    Never applied to a site's header or to a retained measurement. Both
    must name their unit in their own right. Do not reinterpret another
    denominator, a total or a value expression as the desired property.
    """
    unit = comparison_unit(purpose)
    if not unit or covers_unit(purpose, measure):
        return measure
    raw = ordinary_words(measure)
    if not re.fullmatch(r"[a-z]{3,24}(?: [a-z]{2,24})?", raw, flags=re.I | re.ASCII) or re.search(
        r"\b(?:annual|yearly|monthly|weekly|daily|per|each|overall|total|mean|max|min|average|cumulative|sum)\b",
        raw,
        re.I,
    ):
        return measure
    qualified = f"{raw} per {unit}"
    return qualified if covers_unit(purpose, qualified) else measure


# Deliberately conservative. A classroom count, a room price and a
# nutrient are different kinds of raw quantities. Even if two fields
# share a unit of comparison, never use sugar to answer a protein query.
_NOUNS = (
    ("tuition", r"tuition(?: fees?)?|学费"),
    ("rent", r"rent(?:al)?|租金|房租|租"),
    ("cost", r"cost|price|fee|charge|rate|expense|费用|支出|价格"),
    ("sugar", r"sugars?|糖分|含糖量"),
    ("calories", r"calories|热量"),
    ("energy", r"energy|能量"),
    ("fat", r"fat|脂肪"),
    ("protein", r"protein|蛋白质"),
    ("salt", r"salt|盐"),
    ("sodium", r"sodium|钠"),
    ("fiber", r"fib(?:er|re)|膳食纤维"),
)


def _property(unit: str, label: str) -> str:
    if unit in ("night", "class"):
        # Their closed grammars admit only a room price or a class size.
        return unit
    raw = _column(label)
    noun = re.sub(
        r"^(?:(?:monthly|annual|yearly) |每份|年度|每年|年|月度|每月|月)| per (?:serving|month|year)$",
        "",
        raw,
    )
    if unit == "serving":
        noun = noun.removesuffix(" content")
    return next((name for name, expr in _NOUNS if re.fullmatch(expr, noun)), noun)


# Do not conflate a carrying limit with actual traffic, a share or
# the capacity of another type of load. Never infer a type from values.
_CAPACITY_OBJECTS = (
    ("person", r"passengers?|旅客|乘客"),
    ("vehicle", r"cars?|automobiles?|vehicles?|汽车|车辆|小汽车"),
    ("bicycle", r"bikes?|bicycles?|自行车"),
    ("truck", r"trucks?|lorr(?:y|ies)|卡车|货车"),
    ("pallet", r"pallets?|托盘"),
)
_CAPACITY_FIELD = re.compile(
    r"(?:(?:max|maximum) )?([a-z]+) capacity|"
    r"(乘客|旅客|车辆|汽车|自行车|卡车|货车|托盘)(?:容量|载量|运载量)|"
    r"(载客量|载车量)"
)
_LOAD = re.compile(
    r"\b(?:take|load|fit|accommodate|transport|hold|carry|(?:space|room|places) for) "
    r"(more|fewer|less) ([a-z]+)"
    r"(?: (?:on board|onboard|at once|at a time))?$|"
    r"(?:搭载|运载|容纳|装下|载运|运输)(更多|更少)(?:的)?([\u3400-\u9fff]{2,4})$"
)


def _load_type(noun: str) -> str:
    return next((kind for kind, pattern in _CAPACITY_OBJECTS if re.fullmatch(pattern, noun)), "")


def capacity_request(purpose: str) -> tuple[str, str] | None:
    text = purpose.casefold()
    match = _LOAD.search(text)
    if not match or not (kind := _load_type(match[2] or match[4])):
        return None
    if re.search(r"\b(?:no|not|never|avoid|don.t|without)\b|不想|不希望|不要|并非|避免|不愿", text):
        return kind, ""
    return kind, "highest" if (match[1] or match[3]) in ("more", "更多") else "lowest"


def capacity_noun(field: str) -> str:
    """Extract the printed qualifier. It is never a replacement column."""
    m = _CAPACITY_FIELD.fullmatch(" ".join(ordinary_words(field).casefold().split()))
    if not m:
        return ""
    return m[1] or m[2] or ("乘客" if m[3] == "载客量" else "车辆")


def capacity_type(field: str) -> str:
    return _load_type(capacity_noun(field))


def capacity_proxy(purpose: str, field: str) -> bool:
    return bool(
        capacity_request(purpose)
        and re.search(r"\bcars?\b|\bautomobiles?\b|汽车", purpose, re.I)
        and capacity_noun(field) in ("vehicle", "vehicles", "车辆")
    )


def _proposed_load(expected: str, proposal: str) -> bool:
    label = " ".join(ordinary_words(proposal).casefold().split())
    if label in ("capacity", "carrying capacity", "运力", "容量", "载运能力"):
        return True
    plain = re.sub(r"^number of | count$", "", label)
    return (capacity_type(label) or _load_type(plain)) == expected


def same_quantity(purpose: str, proposal: str, heading: str) -> bool:
    if water_storage_order(purpose):
        return _proposed_volume(proposal) and volume_display(heading) is not None
    if average := mean_preference(purpose):
        return (
            bool(average[0])
            and mean_dimension(heading) == mean_dimension(proposal, bare=True) == average[0]
        )
    if request := capacity_request(purpose):
        return capacity_type(heading) == request[0] and _proposed_load(request[0], proposal)
    unit = comparison_unit(purpose)
    if not unit:
        return unit == ""
    return (
        covers_unit(purpose, proposal)
        and covers_unit(purpose, heading)
        and _property(unit, proposal) == _property(unit, heading)
    )


def covers_unit(purpose: str, label: str) -> bool:
    kind = comparison_unit(purpose)
    if kind is None:
        return False
    field = _column(label)
    if not kind:
        return not re.search(r"(?:\bper (?:serving|night|class)\b|每晚|每夜|每份|每班)", field)
    units = re.findall(
        r"\b(?:per (?:serving|night|class|month|year)|annual|yearly|monthly|nightly)\b|每晚|每夜|每份|每班|每年|每月",
        field,
    )
    return len(units) <= 1 and bool(re.fullmatch(_PER[kind], field))


def requested_count(purpose: str) -> tuple[int, str] | None:
    """Detect an explicit component count, not a lone adjective or 'more room'."""
    # In Chinese the thing being counted can precede the comparison.
    # Require the whole phrase. A passing station is not a train change.
    if event := re.fullmatch(
        r"(?:我们|我)?(?:想要?|希望|需要|想让)?(?:途中|中途)?(?:尽量)?"
        r"(换乘|换车|转车|停站|停靠|中转|中途停留|转机停留)次数(更少|更多|少一些|多一些)",
        purpose,
    ):
        return count_class(event[1] + "次数"), "highest" if "多" in event[2] else "lowest"
    if fewer := re.fullmatch(
        r"(?:我们|我)?(?:想要?|希望|需要)?(?:途中|中途)?(?:尽量)?(少|多)(换乘|换车|转车|停站|停靠|中转|中途停留|转机停留)(?:几次|些)?",
        purpose,
    ):
        return count_class(fewer[2] + "次数"), "lowest" if fewer[1] == "少" else "highest"
    if not (
        m := re.search(
            r"\b(fewer|more|less) ((?:[a-z]+ ){0,2}[a-z]+s)$|"
            r"(更多|更少)(?:的)?([\u3400-\u9fff]{2,4})$",
            purpose.casefold(),
        )
    ):
        return None
    part = count_class(m[2] or m[4])
    if not part:
        return None
    return part, "highest" if (m[1] or m[3]) in ("more", "更多") else "lowest"


# Distinguish measurements of the same phenomenon. Do not confuse a
# frequency with an amount, a daylight duration with recorded sunshine,
# or a nightly low with the mean temperature. The planner must still
# propose its own property, select a supplied field and give a direction.
_WEATHER = (
    (
        "rain_days",
        r"(?:number of )?(?:rainy days?|rain days?|days with rain(?:fall)?|rainy day count)|雨天(?:数)?|降雨天数",
    ),
    ("rain", r"(?:rain|rainfall)(?: amounts?)?(?: mm)?|降雨量"),
    ("precipitation", r"precipitation(?: amounts?)?(?: mm)?|降水量"),
    (
        "high",
        r"(?:(?:daytime|daily|average|mean) ){0,2}(?:highs?|max(?:imum)?)(?: temperatures?)?|(?:平均|白天)?最高(?:温度|气温)",
    ),
    (
        "low",
        r"(?:(?:nighttime|night|daily|average|mean) ){0,2}(?:lows?|min(?:imum)?)(?: temperatures?)?|(?:平均|夜间)?最低(?:温度|气温)",
    ),
    (
        "daylight",
        r"(?:hours? of )?daylight(?: hours?| duration| length)?|day length|length of (?:the )?day|白昼(?:时长|时间|长度)",
    ),
    ("sunshine", r"(?:hours? of )?sunshine(?: hours?| duration)?|日照(?:时长|时间|长度)"),
)
_WEATHER_TERMS = tuple((axis, re.compile(pattern)) for axis, pattern in _WEATHER)


def weather_axis(label: str) -> str:
    raw = " ".join(unicodedata.normalize("NFKC", ordinary_words(label)).casefold().split())
    # Don't strip arbitrary units such as USD, seconds or kilometres.
    suffix = re.search(r"\s*\((mm|days|h|°[cf])\)$", raw)
    if suffix:
        raw = raw[: suffix.start()]
    kind = next((k for k, p in _WEATHER_TERMS if p.fullmatch(raw)), "")
    if suffix and suffix[1] not in {
        "rain": ("mm",),
        "precipitation": ("mm",),
        "rain_days": ("days",),
        "daylight": ("h",),
        "sunshine": ("h",),
        "high": ("°c", "°f"),
        "low": ("°c", "°f"),
    }.get(kind, ()):
        return ""
    return kind


# Match full phrases once so "days with rainfall" counts as a frequency,
# while "days with rain and less rainfall" cannot turn into a single goal.
_WEATHER_REQUEST = re.compile(
    r"(?P<rain_days>\b(?:rainy days?|rain days?|days with rain(?:fall)?)\b|雨天|降雨天数)"
    r"|(?P<rain>\brainfall(?: amounts?)?\b|\brain amounts?\b|降雨量)"
    r"|(?P<precipitation>\bprecipitation amounts?\b|降水量)"
    r"|(?P<daylight>\bdaylight(?: hours?| duration| length)\b|白昼(?:时长|时间|长度))"
    r"|(?P<sunshine>\bsunshine hours?\b|日照(?:时长|时间|长度))"
    r"|(?P<high>\bdaytime highs?\b|白天最高(?:气温|温度))"
    r"|(?P<low>\bnighttime lows?\b|夜间最低(?:气温|温度))"
)


def requested_weather(purpose: str) -> str:
    """First explicit quantity for planning. Veto multi-axis goals in matches_amount."""
    first = _WEATHER_REQUEST.search(purpose.casefold())
    return (first.lastgroup or "") if first else ""


_BODY_AXIS = {
    "shorter": ("length", "lowest"),
    "longer": ("length", "highest"),
    "narrower": ("width", "lowest"),
    "wider": ("width", "highest"),
    "lower": ("height", "lowest"),
    "taller": ("height", "highest"),
    "更短": ("length", "lowest"),
    "更长": ("length", "highest"),
    "更窄": ("width", "lowest"),
    "更宽": ("width", "highest"),
    "更低": ("height", "lowest"),
    "更高": ("height", "highest"),
}


def body_preference(purpose: str) -> tuple[str, str] | None:
    """Only explicitly qualified extents. 'Shorter travel' can mean time."""
    text = purpose.casefold()
    if not re.search(
        r"\b(?:shorter|longer|wider|narrower|taller|lower) (?:hull|body)\b|"
        r"(?:车身|船身|船体|机身)更[短长宽窄高低]|更[短长宽窄高低]的?(?:车身|船身|船体|机身)",
        text,
    ):
        return None
    terms = re.findall(r"\b(?:shorter|longer|wider|narrower|taller|lower)\b|更[短长宽窄高低]", text)
    if len(terms) != 1 or re.search(
        r"\b(?:no|not|never|avoid|don.t|without|less|more|except)\b|不|避免|并非|没", text
    ):
        return "", ""
    return _BODY_AXIS[terms[0]]


# A physical measurement can describe the product with a removable
# component left off. The whole request must name exactly one such part.
_PARTS = {
    "表带": "strap",
    "底座": "stand",
    "电池": "battery",
    "线缆": "cable",
    "镜头": "lens",
    "支架": "stand",
}


def weight_basis(purpose: str) -> tuple[str, str] | None:
    """Recognize one bounded mass comparison, retaining its original basis."""
    m = re.fullmatch(
        r"i (?:prefer|want) (lower|less|higher|more) (?:weight|mass) without (?:the )?"
        r"(strap|battery|stand|cable|lens)",
        purpose.casefold(),
    )
    if m:
        return m[2], "lowest" if m[1] in {"lower", "less"} else "highest"
    m = re.fullmatch(
        r"我(?:想要?|希望|偏好)不含(表带|电池|底座|线缆|镜头|支架)的重量更(低|高)", purpose
    )
    if m:
        return _PARTS[m[1]], "lowest" if m[2] == "低" else "highest"
    return None


def mask_weight_qualifier(purpose: str) -> str:
    """Mask one component exclusion for command checks on a full objective.

    Never pass the masked string to the planner, to the executor or to a
    continuation. Extra instructions and negative commands stay intact.
    """
    if not weight_basis(purpose):
        return purpose
    return re.sub(r"\bwithout\b|不含", " ", purpose, count=1, flags=re.I | re.ASCII)


def weight_component(label: str) -> str | None:
    """Return the excluded component, '' for unqualified or None for a different quantity."""
    name = label.casefold()
    if name in {"weight", "mass", "重量"}:
        return ""
    m = re.fullmatch(r"(?:weight|mass) \(without (strap|battery|stand|cable|lens)\)", name)
    if m:
        return str(m[1])
    m = re.fullmatch(r"重量（不含(表带|电池|底座|线缆|镜头|支架)）", name)
    return _PARTS[m[1]] if m else None


# The qualifier belongs to a published, per-item measurement. Never average
# a set of rows or infer a missing mean from a minimum and a maximum.
_MEAN_AXIS = {
    "depth": r"(?:water )?depth|水深|深度",
    "length": r"length|长度",
    "width": r"width|宽度",
    "height": r"height|高度",
    "speed": r"speed|速度|时速",
}
_MEAN_LABEL = {
    k: re.compile(rf"(?:average |mean |avg\.? |平均)(?:{v})") for k, v in _MEAN_AXIS.items()
}
_MEAN_ORDER = {
    "deeper": ("depth", "highest"),
    "shallower": ("depth", "lowest"),
    "faster": ("speed", "highest"),
    "slower": ("speed", "lowest"),
    "longer": ("length", "highest"),
    "shorter": ("length", "lowest"),
    "wider": ("width", "highest"),
    "narrower": ("width", "lowest"),
    "taller": ("height", "highest"),
}
_MEAN_REVERSE = re.compile(
    r"\b(?:no|not|never|avoid|exclude|neither|without|don.t|except|minus|lowest|highest|"
    r"maximum|minimum|total|median|calculate|compute|aggregate|sum|across|combine|among|"
    r"overall|together|groups?|rows?|all|each|per|yearly|annually|annual|monthly|weekly|daily|"
    r"changes?|ratios?|limits?|index|growth|decline|gain|difference)\b|"
    r"不|避免|排除|最[低高深大小快慢]|[总和求每]|所有|合并|计算|算出|全部|分组|变化|比率|增幅|下降|限值|上限|下限|年度|季度|月度",
    re.I,
)


def mean_dimension(label: str, *, bare: bool = False) -> str:
    """One complete mean label. Unknown qualifiers, ratios and units fail."""
    text = " ".join(unicodedata.normalize("NFKC", ordinary_words(label)).casefold().split())
    if not bare and (hit := re.fullmatch(r"(.+?)\s*\(([^()]+)\)", text)):
        text, unit = hit.groups()
        # A printed water datum qualifies depth; keep it in the actual
        # heading and require the same datum on both unit displays.
        if text.endswith(" (measured at low water)"):
            depth = text.removesuffix(" (measured at low water)")
            if not _MEAN_LABEL["depth"].fullmatch(depth):
                return ""
            text = depth
    else:
        unit = ""
    for axis, pattern in _MEAN_LABEL.items():
        if not pattern.fullmatch(text):
            continue
        allowed = (
            ("mph", "km/h", "m/s", "公里/小时")
            if axis == "speed"
            else (
                "mm",
                "cm",
                "m",
                "ft",
                "km",
                "mi",
                "meters",
                "metres",
                "feet",
                "kilometers",
                "kilometres",
                "miles",
                "米",
                "厘米",
                "英尺",
                "千米",
            )
        )
        return axis if not unit or unit in allowed else ""
    return ""


_MEAN_READING = re.compile(
    r"(0|[1-9][0-9]{0,8}|[1-9][0-9]{0,2}(?:,[0-9]{3}){1,2})(\.[0-9]{1,4})?(?: ([a-z\u3400-\u9fff/]{1,8}))?"
)


def mean_reading(label: str, text: str) -> tuple[str, str] | None:
    """Keep a consistent printed scale. Do not infer or convert units."""
    axis = mean_dimension(label)
    m = _MEAN_READING.fullmatch(text)
    if not axis or not m:
        return None
    suffix = m[3] or ""
    heading = re.search(r"\(([^()]+)\)$", unicodedata.normalize("NFKC", label))
    if suffix:
        if heading and heading[1].casefold() != suffix:
            return None
        if not heading and mean_dimension(f"{label} ({suffix})") != axis:
            return None
    return m[1].replace(",", "") + (m[2] or ""), suffix


def mean_preference(purpose: str, *, entity: str = "") -> tuple[str, str] | None:
    """Require one explicit directional preference, preserving the qualifier."""
    words = purpose.casefold()
    if not re.search(r"\b(?:mean|average)\b|平均", words):
        return None
    if hit := re.search(
        r"\b(deeper|shallower|faster|slower|longer|shorter|wider|narrower|taller) (?:([a-z]{2,24}) )?on average$",
        words,
    ):
        if re.search(
            r"\b(?:mean|average|higher|lower|more|less|deeper|shallower|faster|slower|longer|shorter|wider|narrower|taller)\b",
            words[: hit.start()],
        ) or _MEAN_REVERSE.search(words):
            return "", ""
        # Avoid mapping a shorter wait to the length of a vehicle, or
        # a faster crossing to an unrelated speed column.
        if entity and hit[2] and entity.casefold() not in {hit[2], hit[2] + "s"}:
            return "", ""
        return _MEAN_ORDER[hit[1]]
    axes = [
        k
        for k, v in _MEAN_AXIS.items()
        if re.search(rf"(?:\b(?:mean|average) |平均)(?:{v})(?![a-z])", words)
    ]
    if not axes:
        return None
    higher = bool(
        re.search(
            r"\b(?:higher|greater|larger|bigger|more|faster|longer|wider|deeper|taller)\b|更[大深快长高宽]|越[大深快长高宽]越好",
            words,
        )
    )
    lower = bool(
        re.search(
            r"\b(?:lower|smaller|less|slower|shorter|narrower|shallower)\b|更[小浅慢短低窄]|越[小浅慢短低窄]越好",
            words,
        )
    )
    if (
        len(axes) != 1
        or higher == lower
        or _MEAN_REVERSE.search(words)
        or len(re.findall(r"\b(?:mean|average)\b|平均", words)) != 1
    ):
        return "", ""
    return axes[0], "highest" if higher else "lowest"


def without_mean_marker(purpose: str) -> str:
    """Mask one approved modifier only for the aggregation deny-list."""
    if (goal := mean_preference(purpose)) and goal[0]:
        return re.sub(r"\baverage\b|平均", "", purpose, count=1, flags=re.I)
    return purpose


def water_storage_order(purpose: str) -> str:
    """A stated preference for the amount of stored water fixes the quantity."""
    text = " ".join(purpose.casefold().split())
    if not re.search(
        r"\b(?:water (?:storage (?:capacity|volume)|volume)|volume of water|"
        r"(?:hold|store|contain) (?:more|less) water)\b|(?:蓄水量|储水量|储水容量)",
        text,
    ):
        return ""
    higher = re.findall(
        r"\b(?:more|greater|higher|larger|bigger)\b|更[多大高]|越[多大高]越好", text
    )
    lower = re.findall(r"\b(?:less|lower|smaller)\b|更[少小低]|越[少小低]越好", text)
    if len(higher) + len(lower) != 1 or re.search(
        r"\b(?:not|no|never|without|avoid|except|don.t|per|annually|daily|monthly|yearly|rate|"
        r"average|mean|maximum|minimum)\b|不|避免|并非|每|平均|最大|最小|年度|日均|人均|/|%",
        text,
    ):
        return "unclear"
    return "highest" if higher else "lowest"


def _proposed_volume(proposal: str) -> bool:
    return " ".join(ordinary_words(proposal).casefold().split()) in {
        "volume",
        "water volume",
        "volume of water",
        "water storage",
        "storage volume",
        "capacity",
        "water capacity",
        "storage capacity",
        "water storage capacity",
        "蓄水量",
        "储水量",
        "库容",
        "容积",
        "水量",
        "体积",
        "容量",
    }


_VOLUME_FIELD = re.compile(
    r"(?P<field>(?:(?:total|water|storage|water storage) )?volume|volume of water|"
    r"(?:water |storage |water storage )?capacity|容量|蓄水量|储水量|库容|体积|容积|水量)"
    r"(?: ?\(([^()]+)\)| ([^()]+))"
)
_CUBIC_UNITS = {
    "km3": "km3",
    "mi3": "mi3",
    "m3": "m3",
    "ft3": "ft3",
    "立方千米": "km3",
    "立方公里": "km3",
    "立方米": "m3",
    "立方英尺": "ft3",
    "立方英里": "mi3",
    "cubic km": "km3",
    "cubic miles": "mi3",
    "cu km": "km3",
    "cu mi": "mi3",
    "cubic meters": "m3",
    "cubic metres": "m3",
    "cubic feet": "ft3",
}


def volume_display(label: str) -> tuple[str, str] | None:
    """Accept only a printed volume with its own cubic unit."""
    clean = " ".join(unicodedata.normalize("NFKC", label).casefold().split())
    if hit := _VOLUME_FIELD.fullmatch(clean):
        symbol = hit[2] or hit[3]
        if symbol in _CUBIC_UNITS:
            return hit[1], _CUBIC_UNITS[symbol]
    return None


def matches_proposal(purpose: str, label: str, order: str) -> bool:
    if water := water_storage_order(purpose):
        return water == order and _proposed_volume(label)
    # A blind suggestion can name the counted object. The observed
    # qualifier and type of quantity are both mandatory on the actual page.
    if request := capacity_request(purpose):
        return order == request[1] and _proposed_load(request[0], label)
    return matches_amount(purpose, label, order)


def matches_amount(purpose: str, label: str, order: str) -> bool:
    """Veto contradictions on the *same* quantity only.

    A trip can be faster either at a higher speed or in a shorter time.
    Do not infer polarity from a lone adjective on a different quantity.
    """
    if water := water_storage_order(purpose):
        return water == order and volume_display(label) is not None
    if average := mean_preference(purpose):
        return bool(average[0]) and (mean_dimension(label), order) == average
    if exclusion := weight_basis(purpose):
        return order == exclusion[1] and weight_component(label) in {"", exclusion[0]}
    if not covers_unit(purpose, label):
        return False
    field = MEASURE_UNIT.sub("", ordinary_words(label).casefold()).strip()
    wording = purpose.casefold()
    if extent := body_preference(purpose):
        return extent == (physical_axis(label), order) and bool(extent[0])
    if requested_load := capacity_request(purpose):
        return requested_load == (capacity_type(label), order)
    if requested := requested_weather(wording):
        if any(m.lastgroup != requested for m in _WEATHER_REQUEST.finditer(wording)):
            return False
        if re.search(
            r"\b(?:no|not|never|avoid|don.t|do not)\b.{0,18}\b(?:less|fewer|shorter|cooler|lower|more|longer|warmer|higher)\b"
            r"|不(?:喜欢|希望|想|要|愿).{0,12}(?:更|越|多|少|高|低|长|短|大|小)",
            wording,
        ):
            return False
        axis = weather_axis(label)
        if axis and axis != requested:
            return False
        lower = bool(
            re.search(
                r"\b(?:less|fewer|shorter|cooler|lower)\b|更少|少碰到|更短|更低|越[少小低短]越好|少一[点些]",
                wording,
            )
        )
        higher = bool(
            re.search(
                r"\b(?:more|longer|warmer|higher)\b|更多|更长|更高|越[多大高长]越好|多一[点些]",
                wording,
            )
        )
        if (lower and order != "lowest") or (higher and order != "highest"):
            return False
    if (quantity := re.search(r"\b(?:fewer|more) ([a-z]{3,20}s)$", wording)) and field in {
        "share of " + quantity[1],
        "percentage of " + quantity[1],
    }:
        return False
    if re.search(
        r"\b(?:use|consume|using|consuming) less (?:electricity|energy|power)\b", wording
    ) and re.fullmatch(
        r"(?:(?:annual|yearly|daily|total) )?(?:power|energy|electricity|electrical)(?: (?:usage|use|consumption|demand))?|耗电量|能耗|功耗",
        field,
    ):
        return order == "lowest"
    if unit := comparison_unit(purpose):
        if unit not in ("class", "night"):
            explicit = {
                name
                for name, pattern in _NOUNS
                if (
                    re.search(r"\b(?:" + pattern + r")\b", wording)
                    if wording.isascii()
                    else any(
                        t in wording for t in pattern.split("|") if not t.isascii() and len(t) > 1
                    )
                )
            }
            if explicit and explicit != {_property(unit, label)}:
                return False
        if re.search(
            r"更少|更小|更低|少交|少付|减少|缩小|\b(?:less|fewer|smaller|lower)\b", wording
        ):
            return order == "lowest"
        if re.search(r"更多|更大|更高|增加|\b(?:more|larger|higher)\b", wording):
            return order == "highest"
    if re.search(
        r"\b(?:avoid (?:[a-z]+ing )?(?:too )?fast|prefer slower|go slowly|lower speeds?)\b", wording
    ) and re.fullmatch(r"(?:(?:top|average|max|maximum) )?speed|速度|最高速度|时速", field):
        return order == "lowest"
    if count := requested_count(wording):
        # Do not drop a time or distance unit from a journey heading.
        return count == (count_class(label if journey_count(count[0]) else field), order)
    if match := re.search(r"\b(fewer|less|more) ([a-z]+(?: [a-z]+){0,2})$", wording):
        noun = match[2]
        if field == noun or field == noun.split()[-1]:
            return order == ("highest" if match[1] == "more" else "lowest")
    return True


def vague_proposal(purpose: str, name: str) -> bool:
    # Distinguish a requested capacity from a count of actual occupants,
    # and a part or outcome from the numeric attribute of that part.
    key = name.casefold()
    if key in {"battery", "electricity", "land", "sky", "area of interest"} or (
        key == "energy" and re.search(r"\b(?:use|consume|save)\b", purpose, re.I)
    ):
        return True
    if key in {"occupancy", "passengers", "guests", "visitors", "audience", "people"}:
        return bool(
            re.search(
                r"容纳|能坐|坐几|座位|入场|能装|\b(?:fit|accommodate|capacity|seat)\b",
                purpose,
                re.I,
            )
        )
    return key in {"reach", "coverage"} and not re.search(r"\b(?:reach|coverage)\b", purpose, re.I)
