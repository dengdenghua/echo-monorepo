"""A user-authorized ranking followed by literal facts on linked detail pages."""

from __future__ import annotations

import re
from dataclasses import dataclass

from .metric_intent import MetricRequest, metric_request, section_name

MAX_DETAILS = 6
LINK_HEADING = "详情页"

# The suffix is a separate instruction. Never treat a URL, a column in the
# ranking, or prose about a profile as authority to leave the source table.
_CLAUSE = re.compile(
    r"(?P<query>[^。.!！?？]{4,281}?)[。.!！?？，,]\s*"
    r"(?:(?:再|然后)?(?:逐个|逐一|分别)(?:打开|进入|查看)(?:每个|各)?(?:入选项的?)?(?:同站)?详情页[，,]?\s*"
    r"(?:核对|核实|查找|提取|补齐)\s*(?P<cn>.{3,170}?)(?:[，,]\s*(?:保留|标注)(?:原文)?来源)?"
    r"|(?:then\s+)?(?:open|visit|check) each (?:selected )?(?:same-site )?detail page"
    r"(?:,? and| to|,) (?:verify|check|extract|look up) (?P<en>.{3,170}?)"
    r"(?:,? (?:and )?(?:keep|cite|include) (?:the )?sources)?)"
    r"[。.!！]?",
    re.I,
)
_LABEL = re.compile(r'"([^"]{1,36})"|“([^”]{1,36})”|「([^」]{1,36})」')
_SEPARATOR = re.compile(r"\s*(?:(?:,\s*)?and\s+|[、，,]|和|及|与)\s*", re.I)
_ALL = re.compile(r"全部|所有|每一|\b(?:all|every)\s+(?:columns?|fields?)\b", re.I)
_SENSITIVE = re.compile(
    r"账号|账户|手机|邮箱|住址|电话|授权|身份|联系|私密|密码|隐私|通讯|凭证|"
    r"\b(?:account|address|phone|mobile|e-?mail|contact|personal|private|credential|key|cookie|"
    r"auth|login|password|passcode|pin|fax|payment|bank|card|passport|download|upload|url)\b",
    re.I,
)
_DETAIL_MARK = re.compile(r"(?:详情页|\bdetail pages?\b)", re.I)


@dataclass(frozen=True)
class DetailRequest:
    query: str
    metric: MetricRequest
    fields: tuple[str, ...]


def valid_fields(fields: object) -> bool:
    return bool(
        isinstance(fields, (list, tuple))
        and 1 <= len(fields) <= 3
        and all(
            isinstance(name, str)
            and 1 <= len(name) <= 36
            and name != LINK_HEADING
            and name[0].isalpha()
            and section_name(name)
            and not _SENSITIVE.search(name)
            and not _DETAIL_MARK.search(name)
            for name in fields
        )
        and len({name.casefold() for name in fields}) == len(fields)
    )


def requests_details(goal: str) -> bool:
    return bool(_DETAIL_MARK.search(goal))


def split_detail_goal(goal: str) -> tuple[str, tuple[str, ...]] | None:
    if not isinstance(goal, str) or len(goal) > 512:
        return None
    match = _CLAUSE.fullmatch(" ".join(goal.split()))
    if not match:
        return None
    query = match["query"].strip()
    if _ALL.search(query) or requests_details(query):
        return None
    tail = (match["cn"] or match["en"]).strip()
    labels = []
    while tail:
        name = _LABEL.match(tail)
        if not name:
            return None
        labels.append(next(s for s in name.groups() if s is not None))
        tail = tail[name.end() :]
        if not tail:
            break
        separator = _SEPARATOR.match(tail)
        if not separator or separator.end() == len(tail):
            return None
        tail = tail[separator.end() :]
    if not valid_fields(labels):
        return None
    return query, tuple(labels)


def detail_request(goal: str) -> DetailRequest | None:
    parts = split_detail_goal(goal)
    if not parts:
        return None
    query, labels = parts
    metric = metric_request(query)
    if (
        not metric
        or metric.reduction
        or metric.start_year
        or metric.bounds
        or metric.section
        or metric.count > MAX_DETAILS
    ):
        return None
    return DetailRequest(query, metric, labels)


# The title is an explicit user-selected section. Field labels and quantity
# are separate so a number in a heading cannot enlarge the search.
_CATEGORY = r'(?P<topic>"[^"]{1,60}"|“[^”]{1,60}”|「[^」]{1,60}」)'
_CARDS_CN = re.compile(
    r"(?:请)?(?:从|在|进入)\s*" + _CATEGORY + r"\s*(?:栏目|分类|类目|类别)?(?:中|里)?[，,]?\s*"
    r"(?:(?:比较|合并|查看|看)?(?:前\s*(?P<pages>[123一二两三])\s*页|当前页)"
    r"(?:中|里|的)?[，,]?\s*)?(?:为我|帮我)?(?:找出|选出|列出|挑出|取|选|挑|找)?"
    r"(?P<price>价格最低|价格最高|最便宜|最贵)(?:的)?\s*(?P<count>[1-6一二两三四五六])\s*"
    r"(?:件商品|个商品|本书|本|件|项|款商品|款产品|种商品)"
    r"(?:[，,]\s*(?:记下|保留|列出)(?:商品名|名称|书名)(?:和|、)价格(?:和来源)?)?"
)
_CARDS_EN = re.compile(
    r"(?:please )?(?:in|from) (?:the )?" + _CATEGORY + r"(?: (?:section|category))?,? "
    r"(?:(?:compare|check) (?:the )?first (?P<pages>[123]) pages?,? (?:and )?)?"
    r"(?:list|select|find|pick) (?:the )?(?P<count>[1-6]) "
    r"(?P<price>cheapest|most expensive) (?:books?|items?|products?)",
    re.I,
)
_DIGITS = dict(zip("一二两三四五六", "1223456", strict=True))


@dataclass(frozen=True)
class CatalogRequest:
    query: str
    topic: str
    pages: int
    count: int
    order: str
    fields: tuple[str, ...]


def catalog_request(goal: str) -> CatalogRequest | None:
    parts = split_detail_goal(goal)
    if not parts:
        return None
    query, labels = parts
    match = _CARDS_CN.fullmatch(query) or _CARDS_EN.fullmatch(query)
    if not match:
        return None
    topic = match["topic"][1:-1]
    if not valid_fields([topic]) or len(topic.split()) > 10:
        return None
    pages = match["pages"] or "1"
    return CatalogRequest(
        query,
        topic,
        int(_DIGITS.get(pages, pages)),
        int(_DIGITS.get(match["count"], match["count"])),
        "lowest" if match["price"].casefold() in ("最便宜", "价格最低", "cheapest") else "highest",
        labels,
    )
