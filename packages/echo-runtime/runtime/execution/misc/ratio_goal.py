"""An equal basis in a goal is part of the requested metric, not a filter."""

from __future__ import annotations

import re
from dataclasses import dataclass, replace

ZH_PAIRS = "只比较数据齐全且分母为正的行，"
EN_PAIRS = "Use only complete pairs with positive denominators. "


@dataclass(frozen=True)
class RatioGoal:
    numerator: str
    denominator: str
    measure: str
    heading: str
    order: str
    complete_pairs: bool = False

    @property
    def per_item(self) -> bool:
        return self.numerator.startswith("each:")

    @property
    def quantities(self) -> tuple[str, str]:
        """Original count nouns or normalized quantities, without classifiers."""

        def word(value: str) -> str:
            return value.split(":")[1] if ":" in value else value

        return word(self.numerator), word(self.denominator)

    def objective(self, purpose: str) -> str:
        """Return the original ranking preference after a validated data policy."""
        if self.complete_pairs:
            prefix = EN_PAIRS if purpose.isascii() else ZH_PAIRS
            if purpose[: len(prefix)].casefold() == prefix.casefold():
                return purpose[len(prefix) :]
        return purpose

    def filter_words(self, purpose: str) -> str:
        """Hide only verified markers. Keep open vocabulary visible to guards."""
        purpose = self.objective(purpose)
        if self.per_item:
            return re.sub(r"\bper\b|平均|每个", " ", purpose, flags=re.ASCII | re.I)
        return purpose if self.numerator.startswith("count:") else ""


_TYPES = {
    "residents": ("area", "Population density", "People/km²"),
    "visitors": ("area", "Visitor density", "Visitors/km²"),
    "energy": ("mass", "Specific energy", "Wh/kg"),
    "goals": ("games", "Scoring rate", "Goals/game"),
    "assists": ("games", "Assist rate", "Assists/game"),
}
_KIND = {
    "residents": "residents",
    "inhabitants": "residents",
    "people": "residents",
    "居民": "residents",
    "人口": "residents",
    "常住人口": "residents",
    "visitors": "visitors",
    "游客": "visitors",
    "访客": "visitors",
    "goals": "goals",
    "进球": "goals",
    "assists": "assists",
    "助攻": "assists",
    "energy": "energy",
    "电能": "energy",
    "储能": "energy",
    "电量": "energy",
    "能量": "energy",
}
_AREA = r"(?:in|for|over|within) the same area|per square kilomet(?:er|re)"
_GAMES = r"(?:for|in|over) the same number of (?:games|matches)|per (?:match|game)"
_ENGLISH = re.compile(
    r"i (?:want|prefer|would like) (?:to (?:reach|cover) )?(?P<change>more|fewer) "
    rf"(?:(?P<residents>people|residents|inhabitants|visitors) (?:{_AREA})"
    rf"|(?P<goals>goals|assists) (?:{_GAMES}))"
)
_ENERGY = re.compile(
    r"i (?:want|prefer|would like) (?:to store )?(more|less) (?:stored |electrical )?energy "
    r"(?:(?:for|at|with) the same weight|per kilogram)"
)
_PREFIX = r"(?:我|我们)?(?:想要?|希望|偏好|需要)?"
_CHINESE = re.compile(
    _PREFIX + r"(?:在|用|让)?(?:"
    r"(?:(?:相同|同样|同等|单位)(?:的)?面积|每平方公里)(?:下|内)?(?:覆盖|触达|有)?"
    r"(?P<density>(?:更[多少]的?)?(?:居民|人口|常住人口|游客|访客)(?:更[多少])?)"
    r"|(?:(?:相同|同样|同等)的?(?:场次|比赛场次)|每场(?:比赛)?)(?:下|内)?(?:有)?"
    r"(?P<play>(?:更[多少]的?)?(?:进球|助攻)(?:更[多少])?)"
    r"|(?:(?:相同|同样|同等|单位)的?重量|每(?:千克|公斤))(?:下)?(?:能)?(?:储存|存储|储备)?"
    r"(?P<storage>(?:更[多少]的?)?(?:电能|储能|电量|能量)(?:更[多少])?)"
    r")"
)


# New count nouns do not need a per-site vocabulary. Accept two short,
# fully specified plural quantities. A blind proposal and a second fresh
# choice must still agree with both nouns verbatim. No units are inferred.
_COUNTS = re.compile(
    r"i (?:want|prefer|would like) (?P<change>more|fewer) "
    r"(?P<top>(?:[a-z]{3,14} )?[a-z]{2,17}s) "
    r"(?:for|with|in) the same number of "
    r"(?P<base>(?:[a-z]{3,14} )?[a-z]{2,17}s(?: played)?)"
)
_COUNT_ZH = r"[\u3400-\u9fff]{2,8}?(?:次数|人数|个数|数量|本数|场次|数)"
_COUNTS_ZH = re.compile(
    _PREFIX
    + rf"(?:在)?(?P<base>{_COUNT_ZH})相同(?:时|的情况下|的条件下)(?P<top>{_COUNT_ZH})更(?P<change>[多少])"
)
_RESERVED_ZH = re.compile(
    r"代码|编号|标识|评分|排名|总计|同比|环比|增长|去年|今年|估计|预计|比率|百分|"
    r"最大|最小|升序|降序|平均|合计|登录|口令|密码|删除|命令|指令|链接|网址|打开|忽略|点击|上传|下载"
)
_RESERVED = re.compile(
    r"\b(?:and|or|than|all|new|old|same|number|per|any|each|last|previous|this|next|"
    r"total|most|fewest|only|average|combined|cumulative|other|no|more|less|fewer|"
    r"rate|rates|versus|percentage|percent|id|ids|ranks?|scores?|values?|codes?|"
    r"estimates?|projections?|passwords?|credentials?|accounts?|tokens?|"
    r"emails?|links?|ignore|reset|click|choose|delete|install|download|upload|open)\b"
)


# A count per item is narrower than a general request for an average.
# Keep the two noun spans and the actual classifier. The ranking step
# can then check every proposed header without a domain dictionary.
_PER_COUNT = re.compile(
    r"i (?:want|prefer|would like) (?P<change>more|fewer) "
    r"(?P<top>[a-z]{3,17}s) per (?P<base>[a-z]{3,17})"
)
_PER_ZH = re.compile(
    _PREFIX + r"(?P<before>平均)?每(?P<unit>[名位个场辆台家棵本次座部条支间所])"
    r"(?P<base>[\u3400-\u9fff]{2,6}?)(?P<after>平均)?"
    r"(?:处理|接待|产生|出现|收获|售出|指导|完成|交付|承接|收到|服务|提供|发放|承载|包含|负责|有)"
    r"更(?P<change>[多少])(?:的)?(?P<top>[\u3400-\u9fff]{2,7})"
)
# Published per-period measurements have their own validation path.
# A duration or a mass must not be interpreted as a count of objects.
_PHYSICAL = re.compile(
    r"\b(?:year|month|week|day|hour|minute|second|serving|class|night|"
    r"quarter|decade|century|yearly|monthly|annual|weekly|daily|weight|area|match|game|person|"
    r"kg|kilo(?:gram|meter|metre)?|gram|mile|watt|ton|tonne|pound|foot|"
    r"inch|litre|liter|gallon|meter|metre|dollar|euro|cost|energy|loss|mass|"
    r"people|time|power)s?\b"
)
_NON_COUNT = re.compile(
    r"平均|个均|人均|各|每|只有|同时|相同|分别|[之的和与或及并再且把让要能不]|"
    r"更[多少]|总量|最多|最少|合计|金额|总价|费用|功率|时间|时长|"
    r"账号|账户|口令|凭据|令牌|工时|年度|月份|季度|小时|分钟|秒钟|周末|星期|时段|"
    r"质量|体积|容量|长度|重量|面积|公里|千克|公斤|单价|密度|比值|效率|分数|百分|[率额度价值]$"
)


def _each(text: str) -> RatioGoal | None:
    english = _PER_COUNT.fullmatch(text)
    m = english or _PER_ZH.fullmatch(text)
    if not m:
        return None
    top, base = m["top"], m["base"]
    if english:
        if (
            _RESERVED.search(top + " " + base)
            or _PHYSICAL.search(top + " " + base)
            or base.endswith("s")
            or top.endswith("ss")
            or top in _plural_names(base)
        ):
            return None
        bottom = "each:" + base
    else:
        if (
            bool(m["before"]) == bool(m["after"])
            or _NON_COUNT.search(top)
            or _NON_COUNT.search(base)
            or _RESERVED_ZH.search(top + base)
            or top in base
            or base in top
            or top.endswith(("数", "数量"))
            or base.endswith(("数", "数量"))
        ):
            return None
        bottom = "each:" + base + ":" + m["unit"]
    return RatioGoal(
        "each:" + top,
        bottom,
        "Count ratio",
        top.capitalize() + "/" + base.capitalize(),
        "highest" if m["change"] in {"more", "多"} else "lowest",
    )


def _plural_names(noun: str) -> set[str]:
    if re.search("[^aeiou]y$", noun):
        return {noun[:-1] + "ies"}
    return {noun + ("es" if noun.endswith(("sh", "ch", "x", "z")) else "s")}


def item_labels(role: str, *, proposal: bool = False) -> set[str]:
    """Allowed forms of a count. A salary or an area is not a staff count."""
    word, _, classifier = role[5:].partition(":")
    if word.isascii():
        if word.endswith("s"):
            return {word}
        return _plural_names(word) | ({word} if proposal else set())
    names = {word + "数", word + "数量", word + "个数"}
    if classifier:
        suffix = {"名": "人数", "位": "人数", "场": "场次", "次": "次数"}.get(
            classifier, classifier + "数"
        )
        names.add(word + suffix)
    if proposal:
        names.add(word)
    return names


def _count_goal(text: str) -> RatioGoal | None:
    m = _COUNTS.fullmatch(text) or _COUNTS_ZH.fullmatch(text)
    if not m:
        return None
    top, base = m["top"], m["base"]
    if (
        top == base
        or _RESERVED.search(top + " " + base)
        or _RESERVED_ZH.search(top + base)
        or len(top) > 25
        or len(base) > 25
        or top.endswith("ss")
        or base.endswith("ss")
        or set(top.split()) & set(base.split())
    ):
        return None
    return RatioGoal(
        "count:" + top,
        "count:" + base,
        "Count ratio",
        top.capitalize() + "/" + base.capitalize(),
        "highest" if m["change"] in {"more", "多"} else "lowest",
    )


def ratio_goal(purpose: str) -> RatioGoal | None:
    """Keep the user's complete-pair constraint separate from the calculation."""
    for prefix in (ZH_PAIRS, EN_PAIRS):
        if purpose[: len(prefix)].casefold() == prefix.casefold():
            term = purpose[len(prefix) :]
            if term.isascii() != prefix.isascii() or len(purpose) > 108:
                return None
            goal = _objective(term)
            return replace(goal, complete_pairs=True) if goal else None
    return _objective(purpose)


def _objective(purpose: str) -> RatioGoal | None:
    text = purpose.casefold()
    if match := _ENGLISH.fullmatch(text):
        noun = match["residents"] or match["goals"]
        more = match["change"] == "more"
    elif match := _ENERGY.fullmatch(text):
        noun, more = "energy", match[1] == "more"
    elif match := _CHINESE.fullmatch(text):
        phrase = match["density"] or match["play"] or match["storage"]
        if len(re.findall("更[多少]", phrase)) != 1:
            return None
        noun, more = re.sub("更[多少]的?", "", phrase), "更多" in phrase
    else:
        return _count_goal(text) or _each(text)
    kind = _KIND[noun]
    denominator, name, unit = _TYPES[kind]
    return RatioGoal(kind, denominator, name, unit, "highest" if more else "lowest")


def mentions_ratio(purpose: str) -> bool:
    """An incomplete equal-basis request must never collapse into a total."""
    return purpose.casefold().startswith((ZH_PAIRS, EN_PAIRS.casefold())) or bool(
        re.search(
            r"\b(?:same (?:area|weight|number of)|"
            r"per (?:kilogram|square kilomet(?:er|re)|match|game))\b|"
            r"(?:同等|同样|相同|单位)的?(?:面积|重量|比赛场次|场次|数量|人数)|每(?:平方公里|千克|公斤|场比赛)|"
            r"(?:数|数量|场次)相同|(?:面积|重量|场次)相同",
            purpose.casefold(),
        )
    )
