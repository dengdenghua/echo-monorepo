"""Veto contradictory quantities without suggesting a column or translating a query.

These tests only reject. A surviving candidate still needs independent heading
selection, a unique table, a grounded measure and the normal numeric checks.
"""

from __future__ import annotations

import re
import unicodedata


def _one_of(*labels: str) -> tuple[re.Pattern[str], ...]:
    return tuple(re.compile(pattern) for pattern in labels)


# Only compare the literal count named by the user. Different objects in
# the same physical structure can all be reported as unitless integers.
_JOURNEY_COUNTS = _one_of(
    r"^(?:(?:number of |total )?(?:transfers?|train changes?|bus changes?|changes of train)(?: count)?|换乘(?:次数|数)?|换车(?:次数|数)?|转车(?:次数|数)?)$",
    r"^(?:(?:number of |total )?stops?(?: count)?|停站(?:次数|数)?|停靠(?:次数|站数)?)$",
    r"^(?:(?:number of |total )?layovers?(?: count)?|(?:中转|中途停留|转机停留)(?:次数|数)?)$",
)


_COUNTS = (
    _one_of(
        r"\b(?:levels?|floors?|storeys?|decks?|tiers?)(?: count)?$|楼层(?:数)?$|层数$",
        r"\b(?:seats?|seating capacity)(?: count)?$|座位(?:数|数量)?$|席位(?:数|数量)?$",
        r"\brows?(?: count)?$|排数$",
        r"\b(?:rooms?|suites?|cabins?)(?: count)?$|房间(?:数|数量)?$|客房数$|舱室数$",
        r"\b(?:beds?|berths?)(?: count)?$|床位(?:数|数量)?$|卧铺数$",
        r"\baisles?(?: count)?$|过道数$",
        r"\bentrances?(?: count)?$|入口数$",
        r"\bexits?(?: count)?$|出口数$",
    )
    + _JOURNEY_COUNTS
)

# A reported speed is not a volume crossing a surface. A height needs
# an explicit common datum before it can be used as an elevation.
_AXES = (
    _COUNTS,
    _one_of(
        r"\b(?:speed|velocity|velocities)\b|速度|流速|时速|风速|\b(?:km|m|mi)/(?:h|s)\b",
        r"\b(?:flow|discharge|throughput)\b|流量|吞吐量|m3/s|l/s",
    ),
    _one_of(
        r"\b(?:elevation|altitude|above sea level|asl|amsl)\b|海拔|高程",
        r"\b(?:prominence|relative height)\b|突出度|相对高度",
        r"\bheight\b|高度|身高",
    ),
    # Different measurements can share a unit. A vertical change cannot
    # stand in for distance travelled or for an altitude above a datum.
    _one_of(
        r"\b(?:elevation gain|ascent|positive climb|vertical rise)\b|上升高度|爬升",
        r"\b(?:elevation loss|descent|vertical drop)\b|下降高度|下降量",
        r"\b(?:length|distance|mileage)\b|长度|距离|路程|里程",
        r"\b(?:width|breadth)\b|宽度",
        r"\bdepth\b|深度",
        r"\b(?:height|elevation|altitude)\b|高度|海拔|高程",
        r"\b(?:area|acreage)\b|面积",
        r"\bvolume\b|体积",
    ),
    _one_of(
        r"\b(?:capacity|potential)\b|产能|容量|承载力",
        r"\b(?:production|output|attendance|occupancy)\b|产量|产出|上座|入住",
    ),
    _one_of(
        r"\b(?:net|nett)\b|净[利收重额值增出入资]",
        r"\bgross\b|毛[利收重额值]",
    ),
    _one_of(
        r"\b(?:profit|profits)\b|利润|盈利",
        r"\b(?:revenues?|turnover|sales)\b|营收|营业额|销售额",
        r"\b(?:expenses?|costs?)\b|费用|支出|成本",
        r"\bbudgets?\b|预算",
    ),
    _one_of(
        r"\b(?:arrivals?|inbound|imports?)\b|到达|抵达|入境|进口",
        r"\b(?:departures?|outbound|exports?)\b|出发|发车|离境|出口",
    ),
    _one_of(
        r"\b(?:employed|employment)\b|就业",
        r"\b(?:unemployed|unemployment)\b|失业",
    ),
    _one_of(
        r"\b(?:mean|average|avg)\b|平均|均值",
        r"\bmedian\b|中位",
        r"\b(?:maximum|max|top speed|peak)\b|最大|最高|峰值",
        r"\b(?:minimum|min)\b|最小|最低|谷值",
    ),
)
# A denominator can change the ranking even if the same noun appears.
_DENOMINATORS = _one_of(
    r"\b(?:per capita|per person|per inhabitant)\b|人均",
    r"\bdensity\b|密度|/(?:km|mi|m)2\b|每平方",
)
MEASURE_UNIT = re.compile(
    r"\s*[(（](?:k?m[²³23]?|cm|mm|kg|g|lb|mi|ha|mi[²2]|km/h|m/s(?:²|2|\^2)?|ms|s|sec|min|hr|hours?|years?|"
    r"hz|mhz|ghz|kb|mb|gb|tb|kw|w|米|千米|公里|平方公里|平方米|秒|小时|分钟|千克|公斤|年)[)）]$",
    re.I,
)

_TALLY = re.compile(
    r"(?:人数|人次|个数|数量|总数|次数|名额|场次|笔数|户数|件数|架次)$|"
    r"\b(?:counts?|quantit(?:y|ies)|headcounts?|enroll?ments?|admissions?|number of)\b"
)
_RATIO = re.compile(
    r"%|百分比|占比|比例|比率|率$|\b(?:rates?|ratios?|percent(?:age)?s?|proportions?)\b"
)


def _words(value: str) -> str:
    normalized = unicodedata.normalize("NFKC", value).casefold()
    return " ".join(re.sub(r"[_‐‑–-]+", " ", normalized).strip(" ↑↓↕▲▼△▽⇅▴▾").split())


def _category(text: str, axis: tuple[re.Pattern[str], ...]) -> int:
    return next((i for i, pattern in enumerate(axis, 1) if pattern.search(text)), 0)


def journey_count(part: int) -> bool:
    """Distinguish travel events from physical objects and from unknown nouns."""
    return 0 < part <= len(_COUNTS) and _COUNTS[part - 1] in _JOURNEY_COUNTS


def ambiguous_connection(purpose: str, headings: list[str]) -> bool:
    """中转 may mean a change of service or a layover in a mixed table."""
    if "中转" not in purpose or any(
        "中转" in h and journey_count(count_class(h)) for h in headings
    ):
        return False
    return {count_class("Transfers"), count_class("Layovers")} <= {count_class(h) for h in headings}


def count_class(label: str) -> int:
    """Return zero when the physical object being counted isn't explicit."""
    return _category(_words(label), _COUNTS)


# These are dimensions, not a lookup of a website, object, or column.
# Treat incompatible words and units in the same field as conflicting
# evidence. Never derive a dimension from the magnitude of a value.
_PHYSICAL = {
    "height": r"\b(?:height|head ?room|vertical clearance|vertical length)\b|净高|高度|头部空间|垂直净空",
    "width": r"\b(?:width|breadth)\b|宽度|净宽",
    "depth": r"\bdepth\b|深度",
    "diameter": r"\bdiameter\b|直径",
    "length": r"\b(?:length|distance)\b|长度|距离",
    "area": r"\b(?:area|acreage|(?:sq\.?|square) (?:ft|m|mi|feet|foot|met(?:er|re)s?)|(?:[ckm]?m|ft|mi|in)\^?2)\b|面积|平方(?:米|英尺|公里)",
    "volume": r"\b(?:volume|cubic (?:feet|foot|met(?:er|re)s?)|(?:[ckm]?m|ft|in)\^?3)\b|体积|立方(?:米|英尺)",
    "mass": r"\b(?:weight|mass|kg|lbs?|oz|kilograms?|pounds?|ounces?)\b|重量|体重|千克|公斤",
    "energy": r"\b(?:energy|[kmg]?wh|watt hours?)\b|电能|能量|瓦时",
    "power": r"\b(?:power|[kmg]?w|watts?)\b|功率",
}
_PHYSICAL_PATTERNS = {k: re.compile(v) for k, v in _PHYSICAL.items()}
_DERIVED = re.compile(
    r"\b(?:per|ratio|density|efficiency|gain|loss|change|difference|rating|rank|percent|index|count)\b"
    r"|/(?!/)|[%比率]|每|人均|变化|增幅|下降量|密度|个数"
)


def physical_axis(label: str) -> str:
    """A single explicitly named property, or no usable dimension."""
    text = _words(label)
    if not text or _DERIVED.search(text):
        return ""
    # "power station" is the object, not the quantity in a label.
    text = re.sub(r"\bpower (?:station|bank|pack)s?\b", "", text)
    text = re.sub(r"\bvertical length\b", "height", text)
    seen = {key for key, rule in _PHYSICAL_PATTERNS.items() if rule.search(text)}
    if not seen:
        return ""
    if len(seen) > 1:
        return "conflict"
    axis = seen.pop()
    if axis not in ("height", "width", "depth", "diameter", "length") and re.search(
        r"\((?:[cmk]?m|ft|in|mi|英寸|米)\)", text
    ):
        return "conflict"
    return axis


def required_dimension(purpose: str) -> str:
    """Only literal requests for unqualified physical dimensions.

    Do not turn a proxy (faster, more efficient, easier to carry) into
    an obligation to maximize a particular field.
    """
    wording = _words(purpose)
    if not wording or _DERIVED.search(wording):
        return ""
    if re.search(
        r"\b(?:head ?room|vertical clearance|standing height|ceiling height)\b|头部空间|垂直净空|站立净高|层高",
        wording,
    ):
        return "height"
    if re.search(r"\b(?:diameter|wider (?:primary )?(?:mirror|lens|wheel))\b|直径", wording):
        return "diameter"
    if re.search(r"\b(?:floor|surface|land|interior) area\b|占地面积|地板面积|表面积", wording):
        return "area"
    if re.search(r"\b(?:less|more|lower|higher) weight\b|重量更[轻低小大高]|减少重量", wording):
        return "mass"
    if re.search(r"\bstore (?:more|less) (?:electrical )?energy\b|储存更多电能", wording):
        return "energy"
    return ""


_OPTICS = re.compile(r"\b(?:primary |secondary )?mirrors?\b|[主副]镜|反射镜")
_APERTURE = re.compile(
    r"(?:(?:primary |secondary )?mirror |optical )?aperture|(?:主镜|副镜|光学)?口径"
)
_DIAMETER_PARTS = _one_of(
    _OPTICS.pattern,
    r"\blens(?:es)?\b|镜头|透镜",
    r"\bwheels?\b|车轮|轮毂",
)


def proposed_dimension(proposed: str, purpose: str) -> str:
    """Aperture can mean a diameter only in an explicit mirror-width request.

    A raw heading called aperture is not enough. The independent visible
    field must still say diameter, never a ratio, area, or focal length.
    """
    if (
        _APERTURE.fullmatch(_words(proposed))
        and _OPTICS.search(_words(purpose))
        and required_dimension(purpose) == "diameter"
    ):
        return "diameter"
    return physical_axis(proposed)


def _diameter_conflict(purpose: str, proposed: str, heading: str) -> bool:
    forms = [_words(part) for part in (purpose, proposed, heading)]
    components = {
        i for i, pattern in enumerate(_DIAMETER_PARTS) if any(pattern.search(x) for x in forms)
    }
    if len(components) > 1:
        return True
    combined = " ".join(forms)
    if re.search(r"\bprimary\b|主镜", combined) and re.search(r"\bsecondary\b|副镜", combined):
        return True
    if _APERTURE.fullmatch(forms[1]):
        return not (
            _OPTICS.search(forms[0])
            and re.fullmatch(
                r"(?:(?:(?:primary |secondary )?mirror )?diameter|(?:主镜|副镜|反射镜)?直径)"
                r"\s*\((?:in|ft|mm|cm|m|英寸|英尺|毫米|厘米|米)\)",
                forms[2],
            )
        )
    return False


def _load_role(label: str) -> str:
    """A load rating and the product's own mass may both be in kilograms."""
    name = MEASURE_UNIT.sub("", _words(label)).strip()
    if re.fullmatch(
        r"(?:(?:item|unit|product|pack|body|net) )?(?:weight|mass)|重量|自重|净重|机身重量", name
    ):
        return "own"
    if re.fullmatch(
        r"(?:(?:max\.?|maximum|rated|safe|supported) )?(?:payload|load capacity|weight capacity|weight limit|load limit)|(?:max\.?|maximum|rated|safe|supported) load|(?:最大|额定|安全)?(?:承重|载重|负载|载荷)",
        name,
    ):
        return "limit"
    return ""


def physical_conflict(proposed: str, heading: str, purpose: str = "") -> bool:
    """Reject cross-dimension and raw-versus-derived substitutions."""
    expected = required_dimension(purpose)
    a, b = proposed_dimension(proposed, purpose), physical_axis(heading)
    if {_load_role(proposed), _load_role(heading)} == {"own", "limit"}:
        return True
    if expected == "diameter" and _diameter_conflict(purpose, proposed, heading):
        return True
    if expected and (expected != b or (a and a != expected)):
        return True
    if a and b and a != b:
        return True
    if (
        (a or re.search(r"\bprices?\b|价格|售价", _words(proposed)))
        and _DERIVED.search(_words(heading))
        and not _DERIVED.search(_words(proposed))
    ):
        # Only disallow ratios of a concrete physical measure. Other kinds
        # of qualified fields are checked independently by the caller.
        return bool(re.search(r"\bper\b|/|%|每|人均", _words(heading)))
    return False


def contradicts_measure(requested: str, heading: str, *, purpose: str = "") -> bool:
    if physical_conflict(requested, heading, purpose):
        return True
    a, b = _words(requested), _words(heading)
    if not a or not b or a == b:
        return False
    if any(bool(p.search(a)) != bool(p.search(b)) for p in _DENOMINATORS):
        return True
    for axis in _AXES:
        left = _category(a, axis)
        if left and (right := _category(b, axis)) and left != right:
            return True

    def kind(label: str) -> str:
        label = MEASURE_UNIT.sub("", label)
        label = re.sub(r"\s*\((?:人|人次|件|个|次|架|people|persons?|units?)\)$", "", label)
        if _RATIO.search(label):
            return "ratio"
        return "count" if _TALLY.search(label) else ""

    return {kind(a), kind(b)} == {"count", "ratio"}
