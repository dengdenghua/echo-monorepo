"""Small literal contract for an entity ranking without a known table or header.

No guessed field, page URL or search instruction is added to the request. Only
a site-wide scope permits following links. A bare URL means its current page.
"""

from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass

from . import measurement_limits
from .metric_bounds import Rules, binding, has_bound, split_bounds
from .metric_units import contradicts_measure


@dataclass(frozen=True)
class MetricRequest:
    entity: str
    measure: str
    count: int
    highest: bool
    site: bool
    section: str = ""
    reduction: str = ""
    year: str = ""
    start_year: str = ""
    bounds: Rules = ()
    purpose: str = ""
    pages: int = 1

    def agrees_with_bounds(self, applied: Rules, signature: str) -> bool:
        """Bind both user wording and observed labels, including their order."""
        if not self.bounds:
            return not applied and signature == ""
        if len(applied) != len(self.bounds) or any(
            (op, value) != rule[1:]
            for (_, op, value), rule in zip(applied, self.bounds, strict=True)
        ):
            return False
        try:
            for (heading, op, threshold), (requested, _, _) in zip(
                applied, self.bounds, strict=True
            ):
                if (
                    op not in ("=", "!=")
                    and measurement_limits.dimension(requested, threshold)
                    and measurement_limits.matching_field(requested, threshold, [heading])
                    != heading
                ):
                    return False
        except ValueError:
            return False
        return signature == binding(self.token, applied)

    @property
    def qualified_measure(self) -> str:
        if self.start_year:
            direction = "仅正值" if self.highest else "仅负值"
            return f"{self.measure}（{self.year} − {self.start_year}，{direction}）"
        if not self.year:
            return self.measure
        if self.measure.isascii():
            return f"{self.year} {self.measure}"
        return f"{self.year}年{self.measure}"

    def measure_name(self, heading: str) -> str:
        """Remove one exact calendar year for semantic checks, retaining the raw heading elsewhere."""
        if not isinstance(heading, str):
            return ""
        if not self.year:
            # A blind translation cannot choose an arbitrary year.
            return "" if re.search(r"(?<!\d)(?:19|20)[0-9]{2}(?!\d)", heading) else heading
        if not re.fullmatch(r"(?:19|20)[0-9]{2}", self.year):
            return ""
        # Only a complete calendar year at a column boundary. No ranges,
        # estimates with period qualifiers, fiscal years or second dates.
        raw = re.sub(r"\s*[▲▼△▽↑↓↕⇅▴▾]+\s*$", "", heading).strip()
        if not (
            match := re.fullmatch(
                # The browser joins proven two-tier parent/leaf headers with " · ".
                rf"{self.year}(?:(?:年)? · |\s*年(?:度)?\s*|\s+)(.+)|"
                rf"(.+?)(?:(?: · |,?\s+){self.year}(?:年)?|\s*\({self.year}\)|\s*（{self.year}年?）)",
                raw,
            )
        ):
            return ""
        field = (match[1] or match[2]).strip()
        if (
            re.search(
                r"\d|财年|学年|变化|季度|半年|增长率|环比|同比|预测|预计|截至|年度末|"
                r"\b(?:FY|fiscal|change|YoY|growth|estimate[ds]?|projected|forecast|quarter|YTD)\b",
                field,
                re.I,
            )
            or not re.fullmatch(
                r"[A-Za-z\u3400-\u9fff][A-Za-z\u3400-\u9fff ()（）²³-]{0,62}", field
            )
            or field.endswith("-")
        ):
            return ""
        return field

    def compatible_heading(self, heading: str) -> bool:
        """Veto an incompatible year or quantity, including on receipt replay."""
        label = self.measure_name(heading)
        return bool(label) and not contradicts_measure(self.measure, label, purpose=self.purpose)

    @property
    def order(self) -> str:
        return "highest" if self.highest else "lowest"

    @property
    def token(self) -> str:
        wire = "\n".join(
            (
                self.entity,
                self.measure,
                str(self.count),
                self.order,
                "site" if self.site else "page",
            )
        )
        if self.section:
            wire += "\nsection\n" + self.section
        if self.reduction:
            wire += "\nreduce\n" + self.reduction
        if self.year:
            wire += "\nyear\n" + self.year
        if self.start_year:
            wire += "\nchange_from\n" + self.start_year
        if self.bounds:
            wire += "\nbounds\n" + json.dumps(self.bounds, ensure_ascii=False)
        if self.purpose:
            wire += "\npurpose\n" + self.purpose
        if self.pages != 1:
            wire += "\npages\n" + str(self.pages)
        return hashlib.sha256(wire.encode("utf-8")).hexdigest()


_SECTION = re.compile(
    r'(?:(?:请)?(?:在|从)(?:本页|此页)(?:的)?\s*(?:"([^"]+)"|“([^”]+)”|「([^」]+)」|‘([^’]+)’)\s*'
    r"(?:部分|章节|小节)(?:里|内|中)?[，,]\s*|"
    r'(?:on this page,\s*)?in (?:the )?(?:"([^"]+)"|“([^”]+)”|‘([^’]+)’) section(?: on this page)?,\s*)',
    re.I,
)
_PLAIN_HEADING = re.compile(r"[a-zA-Z0-9\u3400-\u9fff][a-zA-Z0-9\u3400-\u9fff ()（）-]{0,69}")
_DIRECTIVE = re.compile(
    r"指令|命令|密码|密钥|忽略|执行|打开|调用|点击|登录|发送|上传|下载|删除|继续|授权|"
    r"\b(?:instructions?|ignore|execute|prompt|open|run|permission|send|login|click|"
    r"password|token|secret|system|assistant|delete|download|upload|continue)\b|[0-9]{7}",
    re.I,
)


def _plain_title(value: str) -> bool:
    if _PLAIN_HEADING.fullmatch(value):
        return True
    # A single possessive inside a plain section name. The original title
    # still has to pass the length, whitespace and directive checks.
    stem, n = re.subn(r"(?<=[a-zA-Z])[’'](?=s [a-zA-Z])", "", value)
    if n == 1 and _PLAIN_HEADING.fullmatch(stem):
        return True
    # A numbered section may have one printed subtitle. No link,
    # role label, free-form separator, command or additional punctuation.
    prefix, marker, subtitle = value.partition(": ")
    return bool(
        marker
        and re.fullmatch(r"[A-Za-z\u3400-\u9fff][A-Za-z0-9\u3400-\u9fff -]{0,33}[0-9]", prefix)
        and re.search(r"[A-Za-z\u3400-\u9fff]", subtitle)
        and _PLAIN_HEADING.fullmatch(subtitle)
        and not re.search(
            r"\b(?:user|developer|model|role|tool|command|browser)\b", value, re.I | re.ASCII
        )
    )


def section_name(name: object) -> bool:
    """Allow only short, inert plain headings in section suggestions."""
    return bool(
        isinstance(name, str)
        and len(name) <= 70
        and _plain_title(name[:-1] if name.endswith(("?", "？")) else name)
        and " ".join(name.split()) == name
        and not _DIRECTIVE.search(name)
    )


def split_section(text: str) -> tuple[str, str] | None:
    """Separate a literal, inert heading without changing the bound question."""
    if not (prefix := _SECTION.match(text)):
        return text, ""
    heading = next(s for s in prefix.groups() if s is not None)
    if not section_name(heading):
        return None
    return text[prefix.end() :], heading


def section_choices(labels: object, count: int) -> list[str]:
    if (
        not isinstance(labels, (list, tuple))
        or not 2 <= count <= 5
        or len(labels) != count
        or not all(section_name(s) for s in labels)
        or len({s.casefold() for s in labels}) != count
    ):
        return []
    return list(labels)


_CN = re.compile(
    r"(?:请|请帮我|帮我)?\s*(?:(?:从|在)?(?P<scope>本页|此页|这张网页|这个页面|站内|本站|这个网站|该网站)(?:里|内|上)?[，,]?\s*)?"
    r"(?:请|帮我)?(?:找出|列出|找到|查找|给出|提取|比较|看看|查看|查询)\s*"
    r"(?:(?P<year>(?:19|20)[0-9]{2})\s*年(?:度)?\s*)?"
    r"(?P<measure>[\u4e00-\u9fffA-Za-z]{1,24})最(?P<order>[高低大小多少长短重轻早晚])的?\s*"
    r"(?P<count>[1-9]|10|[一二两三四五六七八九十])\s*[个家座名支条种位所款台项部本门幅艘架辆颗]?\s*"
    r"(?P<entity>[\u4e00-\u9fffA-Za-z]{1,20})"
    r"(?:[，,。]\s*(?:保留(?:所有|全部|每一)(?:列|字段)(?:和来源)?|(?:附上|标注|注明)(?:数据)?来源))?[。.!！]?"
)
_EN = re.compile(
    r"(?:please\s+)?(?:(?:from|on|within|in)\s+this\s+(?P<scope>page|site|website)\s*,?\s*)?"
    r"(?:please\s+)?(?:find|list|show|identify|compare|give me|show me)\s+(?:the\s+)?"
    r"(?P<count>[1-9]|10)\s+(?P<entity>[a-z][a-z -]{0,38}?)\s+with\s+(?:the\s+)?"
    r"(?P<order>highest|lowest|largest|smallest|most|fewest|longest|shortest|greatest|heaviest|lightest|earliest|latest)\s+"
    r"(?:(?P<year>(?:19|20)[0-9]{2})\s+)?"
    r"(?P<measure>[a-z][a-z -]{0,43}?)"
    r"(?:\s+in\s+(?P<suffix_year>(?:19|20)[0-9]{2}))?"
    r"(?:[,.]\s*(?:(?:keep|show|include)\s+(?:all|every)\s+(?:columns?|fields?)(?:\s+and\s+sources?)?|"
    r"(?:include|show|cite)\s+(?:the\s+)?sources?))?[.!]?",
    re.I | re.ASCII,
)
# A second operation, exclusion, filter, or page range requires its own
# contract. Never turn those constraints into part of a translated noun.
_AMBIGUOUS = re.compile(
    r"只|其中|不|或|且|并|和|以及|排除|忽略|删除|执行|登录|提交|保存|文件|生成|上传|下载|网页|页[内面]|"
    r"按照|包含|大于|小于|高于|低于|之后|之前|来自|每个|各自|前[十百千万]|筛选|仅|最多|最少|最大|最小|"
    r"\b(?:and|or|nor|only|using|without|ignore|except|where|above|below|from|for|in|on|over|under|by|"
    r"than|not|then|also|with|at|per|each|of|most|fewest|every|first|last|save|send|open|install|"
    r"run|execute|download|delete|excluding|include|filter|skip|page|site|files?|export|upload|submit)\b",
    re.I,
)
_HIGH = frozenset(
    (
        "高",
        "大",
        "多",
        "长",
        "重",
        "晚",
        "highest",
        "largest",
        "most",
        "longest",
        "greatest",
        "heaviest",
        "latest",
    )
)


_GROUP_ZH = re.compile(
    r"(?:请|帮我)?(?:(?:在|从)?(?P<scope>本页|此页|站内|本站|这个网站|该网站)[内上]?[，,]?\s*)?"
    r"按\s*(?P<entity>[\u4e00-\u9fffA-Za-z]{1,20}?)\s*(?:分组[，,]?\s*)?"
    r"(?:分别)?(?P<op>汇总|合计|累加|加总|求和|求平均|计算平均|取平均)\s*"
    r"(?P<measure>[\u4e00-\u9fffA-Za-z]{1,24})[，,。]\s*"
    r"(?:再)?(?:列出|取|找出|给出|看)\s*(?P<order>前|最高的?|最低的?|最多的?|最少的?)\s*"
    r"(?P<count>[1-9]|10|[一二两三四五六七八九十])\s*(?:名|组|项|个)?[。！!]?"
)
_GROUP_EN = re.compile(
    r"(?:please )?(?:(?:on|from) this (?P<scope>page|site|website),? )?"
    r"group (?:the )?(?:rows )?by (?P<entity>[a-z][a-z -]{0,38}?)(?:, | and )"
    r"(?P<op>sum|total|average) (?:the )?(?P<measure>[a-z][a-z -]{0,43}?)"
    r"(?:,? (?:and |then )?)(?:list|show|take|keep|return) (?:the )?"
    r"(?P<order>top|bottom|highest|lowest) (?P<count>[1-9]|10)(?: groups?)?[.!]?",
    re.I | re.ASCII,
)
_REDUCE_EN = re.compile(
    r"(?:please )?(?:(?:on|from) this (?P<scope>page|site|website),? )?"
    r"(?P<op>sum|total|average) (?:the )?(?P<measure>[a-z][a-z -]{0,43}?) by "
    r"(?P<entity>[a-z][a-z -]{0,38}?)(?:,? (?:and |then )?)(?:list|show|take|keep|return) "
    r"(?:the )?(?P<order>top|bottom|highest|lowest) (?P<count>[1-9]|10)(?: groups?)?[.!]?",
    re.I | re.ASCII,
)


_CHANGE_CONTEXT = r"(?:请|请帮我|帮我)?(?:(?:在|从)?(?P<scope>本页|此页)(?:里|内|上)?[，,]?\s*)?"
_CHANGE_SPAN = (
    r"\s*(?:从)?\s*(?P<start>(?:19|20)[0-9]{2})\s*年?\s*(?:至|到)\s*"
    r"(?P<year>(?:19|20)[0-9]{2})\s*年(?:间)?\s*[，,]?\s*"
)
_CHANGE_VALUE = (
    r"(?P<measure>[\u4e00-\u9fffA-Za-z]{1,22}?)(?P<order>净增|增加|减少|净减|增量|减少量|增加量|净增量|净减少量)"
    r"最[多大]"
)
_CHANGE_SUBJECT = (
    r"\s*(?P<count>[1-9]|10|[一二两三四五六七八九十])\s*[个家座名支条种位所款台项部本门幅艘架辆颗]?\s*"
    r"(?P<entity>[\u4e00-\u9fffA-Za-z]{1,20})"
)
_CHANGE_END = r"(?:[，,]\s*(?:保留原值和来源|附上来源))?[。.!！？?]?"
_CHANGE_CN = re.compile(
    _CHANGE_CONTEXT
    + r"(?:请|帮我)?(?:列出|找出|比较|给出|查找|想知道|我想看|帮我看看|看看)\s*"
    + _CHANGE_SPAN
    + _CHANGE_VALUE
    + r"的?"
    + _CHANGE_SUBJECT
    + _CHANGE_END
)
_ASK_CHANGE_CN = re.compile(
    _CHANGE_CONTEXT
    + r"(?:请问|想知道)?"
    + _CHANGE_SPAN
    + r"哪"
    + _CHANGE_SUBJECT
    + r"的"
    + _CHANGE_VALUE
    + _CHANGE_END
)
_CHANGE_EN = re.compile(
    r"(?:please )?(?:(?:on|from) this (?P<scope>page),? )?"
    r"(?:(?P<question>which)|list|find|show|identify|give me) (?:the )?"
    r"(?P<count>[1-9]|10|one|two|three|four|five|six|seven|eight|nine|ten) "
    r"(?P<entity>[a-z][a-z -]{0,38}?) (?(question)(?:had|saw|recorded|showed)|with) "
    r"(?:the )?(?:largest|greatest|biggest) (?:net )?"
    r"(?P<order>increases?|decreases?|declines?) in (?P<measure>[a-z][a-z -]{0,43}?) "
    r"(?:(?P<between>between)|from) (?P<start>(?:19|20)[0-9]{2}) (?(between)and|to) (?P<year>(?:19|20)[0-9]{2})"
    r"(?:,? (?:include|keep) (?:the )?original values and sources)?[.!?]?",
    re.I | re.ASCII,
)
_COUNT_WORDS = {
    word: n
    for n, word in enumerate(
        ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"], 1
    )
}


def metric_request(goal: str) -> MetricRequest | None:
    if not isinstance(goal, str) or len(goal) > 320:
        return None
    clean = " ".join(goal.split())
    if has_bound(clean) and clean != goal.strip():
        # Do not silently collapse spaces inside a quoted value.
        return None
    clean, bounds = split_bounds(clean)
    scoped = split_section(clean)
    if not scoped:
        return None
    clean, section = scoped
    group = _GROUP_ZH.fullmatch(clean) or _GROUP_EN.fullmatch(clean) or _REDUCE_EN.fullmatch(clean)
    change = (
        _CHANGE_CN.fullmatch(clean)
        or _ASK_CHANGE_CN.fullmatch(clean)
        or _CHANGE_EN.fullmatch(clean)
    )
    m = group or change or _CN.fullmatch(clean) or _EN.fullmatch(clean)
    if not m or (section and m["scope"]) or (bounds and (section or group or change or m["scope"])):
        return None
    entity, measure = m["entity"].strip(), m["measure"].strip()
    # A plural count ("highest number of seats") denotes the same numeric
    # attribute as "most seats". Keep the guard against all other "of"
    # clauses, filters and additional actions.
    if not group and (
        counted := re.fullmatch(r"number of ((?:[a-z]+ ){0,2}[a-z]+s)", measure, re.I | re.ASCII)
    ):
        measure = counted[1]
    if any(not s or _AMBIGUOUS.search(s) or s.endswith("-") for s in (entity, measure)):
        return None
    if entity.casefold() == measure.casefold():
        return None
    n = m["count"]
    count = _COUNT_WORDS.get(n.casefold())
    if count is None:
        count = int(n) if n.isascii() else "〇一二三四五六七八九十".index(n.replace("两", "二"))
    site = (m["scope"] or "").casefold() in (
        "站内",
        "本站",
        "这个网站",
        "该网站",
        "site",
        "website",
    )
    order = m["order"].casefold()
    if change:
        if m["start"] >= m["year"] or any(
            _DIRECTIVE.search(x)
            or re.search(
                r"率|比例|百分|季度|平均|每年|财年|预测|预计|人均|变化|增幅|增长|下降|相对|绝对|差值|"
                r"\b(?:percentage|percent|ratio|rate|average|relative|absolute|change|growth|fiscal|quarter|through|since|forecast|estimated|projected|per|totaling)\b",
                x,
                re.I,
            )
            for x in (entity, measure)
        ):
            return None
        return MetricRequest(
            entity,
            measure,
            count,
            order.startswith("increase") or "增" in order,
            False,
            section,
            year=m["year"],
            start_year=m["start"],
        )
    if group:
        # A leading Total can qualify an entire column (e.g. "Total sales").
        # Preserve it in the plan. All other group or math verbs remain invalid.
        qualifier = re.sub(r"^total (?=[a-z])", "", measure, flags=re.I | re.ASCII)
        if any(
            _DIRECTIVE.search(x)
            or re.search(
                r"分组|汇总|合计|求和|计算|平均|分别|除外|合并|仅限|"
                r"\b(?:group|sum|total|average|excluding|sort|limit|per|top|bottom)\b",
                x,
                re.I,
            )
            for x in (entity, qualifier)
        ):
            return None
        op = m["op"].casefold()
        reduction = "mean" if op == "average" or "平均" in op else "sum"
        high = order in ("前", "最高", "最高的", "最多", "最多的", "top", "highest")
        return MetricRequest(entity, measure, count, high, site, section, reduction)
    year = m.groupdict().get("year") or ""
    suffix = m.groupdict().get("suffix_year") or ""
    if (year and suffix) or (
        (year or suffix)
        and (
            re.search(
                r"^[度末初份至到前后第级代]|以来|之间|以前|以后|截至|季度|半年|预测|财年|学年|"
                r"\b(?:fiscal|FY|through|since|until|before|after|forecast|quarter)\b",
                measure,
                re.I,
            )
        )
    ):
        return None
    return MetricRequest(
        entity, measure, count, order in _HIGH, site, section, year=year or suffix, bounds=bounds
    )


@dataclass(frozen=True)
class RankComparison:
    query: str
    metric: MetricRequest
    rank_gap: bool = False
    profiles: bool = False


_COMPARE_ZH = re.compile(
    r"(?:请)?(?:分别在(?:这)?两个(?:页面|网页|来源)[上中]?[，,]?|在这两个(?:页面|网页|来源)[上中]?分别|分别)"
    r"\s*(?P<query>[^。！？，,]{5,100}?)[，,。]\s*(?:再)?按(?:相同)?名称(?:对照|对比|比较)(?:两榜)?(?:排名|名次)"
    r"(?:[，,]\s*保留(?:两边的?|各自的?)?(?:原值|数值)和来源)?[。！!]?"
)
_COMPARE_EN = re.compile(
    r"(?:please )?(?:on|from) each (?:page|source),?\s+(?P<query>[^.,;!?]{5,130})[.,]\s*"
    r"(?:then )?compare (?:the )?(?:ranks|rankings|positions) by name"
    r"(?:[.,]\s*(?:keep|include) (?:the )?(?:original )?values and sources)?[.!]?",
    re.I | re.ASCII,
)


_GAP_QUESTION = re.compile(
    r"(?:[，,。]\s*(?:并|再)?(?:找出|列出|指出|标出)(?:所有)?(?:名次|排名)(?:相?差|差距)最大的同名项"
    r"(?:[，,]\s*(?:保留|列出)所有并列项)?[。！!]?"
    r"|[.,]\s*(?:which (?:shared|matching) names? (?:has|have) the largest rank gap[?]?"
    r"|(?:show|list) (?:the )?largest rank gap(?: and all ties)?[.!]?))$",
    re.I,
)


_FIRST_PROFILES = re.compile(
    r"(?:(?<=[.?!])\s+use (?:the )?first(?:-| )site(?:'s)? profile links to verify full names[.!]?"
    r"|(?<=[。？！])\s*(?:请)?(?:用|通过)第一站的(?:个人)?资料页(?:链接)?(?:核对|核实)全名[。！]?)$",
    re.I,
)


def rank_comparison(goal: str) -> RankComparison | None:
    """Two independent lists. Profile links on A need an explicit extra instruction."""
    if not isinstance(goal, str) or len(goal) > 360:
        return None
    clean = " ".join(goal.split())
    profiles = _FIRST_PROFILES.search(clean)
    if profiles:
        clean = clean[: profiles.start()].rstrip()
    gap = _GAP_QUESTION.search(clean)
    if gap:
        clean = clean[: gap.start()].rstrip()
    match = _COMPARE_ZH.fullmatch(clean) or _COMPARE_EN.fullmatch(clean)
    if not match:
        return None
    query = match["query"].strip()
    metric = metric_request(query)
    if (
        not metric
        or metric.site
        or metric.section
        or metric.reduction
        or metric.start_year
        or metric.bounds
    ):
        return None
    if profiles and metric.count > 8:
        return None
    return RankComparison(query, metric, rank_gap=bool(gap), profiles=bool(profiles))
