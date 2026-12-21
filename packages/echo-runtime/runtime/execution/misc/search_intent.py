"""Only user-quoted public site queries can create a public GET request."""

from __future__ import annotations

import re
from dataclasses import dataclass


@dataclass(frozen=True)
class SiteSearch:
    terms: tuple[str, ...]
    task: str


_CN = r"(?:在)?(?:本|该|此)(?:站|网站|站点)(?:内)?(?:分别|依次)?(?:搜索|检索|查询)|站内(?:分别|依次)?(?:搜索|检索|查询)"
_EN = r"search (?:this|the) (?:web)?site(?: separately)? for"
_PREFIX = re.compile(rf"^(?:请|please\s+)?(?:{_CN}|{_EN})\s*", re.I)
_REQUEST = re.compile(
    rf"{_CN}|{_EN}|(?:搜索|站内检索|站内查询)\s*[“「\"']|\bsearch\s+(?:for\s+)?[“\"']", re.I
)
_VALUE = re.compile(r'"([^"\r\n]{1,48})"|“([^”\r\n]{1,48})”|「([^」\r\n]{1,48})」')
_JOIN = re.compile(r"\s*(?:、|和|及|与|,?\s+and\s+|[,，](?=\s*[\"“「]))\s*", re.I)
_REST = re.compile(
    r"\s*[，。；.,;]\s*(?:(?:每组|各组|每个(?:词|搜索词|关键词)|每次搜索|每组搜索结果)(?:都)?\s*[，,]?\s*"
    r"|for each(?: (?:query|term|search))?\s*[,，:]\s*)?",
    re.I,
)
_PRIVATE = re.compile(
    r"密码|验证码|密钥|令牌|私钥|身份证|银行卡|登录|支付|邮箱|手机号|住址|病历|隐私|下载|删除|提交|转账"
    r"|\b(?:password|passcode|token|secret|cookie|bearer|auth|api ?key|private ?key|address|phone|"
    r"email|login|log in|sign in|buy|delete|submit|pay|upload|download|logout)\b",
    re.I,
)


def valid_terms(terms: tuple[str, ...] | list[str]) -> bool:
    return (
        isinstance(terms, (tuple, list))
        and 1 <= len(terms) <= 3
        and all(
            isinstance(s, str)
            and 1 <= len(s) <= 48
            and re.fullmatch(r"[a-zA-Z0-9\u3400-\u9fff]+(?:[ -][a-zA-Z0-9\u3400-\u9fff]+)*", s)
            and re.search(r"[a-zA-Z\u3400-\u9fff]", s)
            and sum(c.isdigit() for c in s) <= 4
            and not re.search(r"[A-Za-z0-9]{22}", s)
            and not _PRIVATE.search(s)
            for s in terms
        )
        and len(set(s.casefold() for s in terms)) == len(terms)
    )


def requests_search(goal: str) -> bool:
    return bool(_REQUEST.search(goal))


def site_search(goal: str) -> SiteSearch | None:
    """Parse the whole search prefix. Never harvest terms from page or model text."""
    goal = goal.strip()
    start = _PREFIX.match(goal)
    if not start:
        return None
    terms: list[str] = []
    pos = start.end()
    while len(terms) <= 3 and (value := _VALUE.match(goal, pos)):
        terms.append(value[1] or value[2] or value[3])
        pos = value.end()
        joint = _JOIN.match(goal, pos)
        if not joint:
            break
        pos = joint.end()
        if not _VALUE.match(goal, pos):
            return None
    if not valid_terms(terms) or not (end := _REST.match(goal, pos)):
        return None
    if len(terms) > 1 and not re.search(
        r"分别|依次|每|各组|\b(?:separately|for each)\b", start[0] + end[0], re.I
    ):
        return None
    task = goal[end.end() :].strip()
    if not task or requests_search(task) or _PRIVATE.search(task):
        return None
    return SiteSearch(tuple(terms), task)
