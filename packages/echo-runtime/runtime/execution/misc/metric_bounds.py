"""Literal row constraints for a ranked question about one public page.

A selector is data, not a table or a navigation instruction. The executor must
independently locate the named field before it can use the comparison.
"""

from __future__ import annotations

import hashlib
import json
import re

from . import measurement_limits

Rule = tuple[str, str, str]
Rules = tuple[Rule, ...]

_START = re.compile(
    r"^(?:(?:请|帮我)?(?:(?:在|从)?(?:本页|此页)[上内]?[，,]?\s*)?(?:只看|仅看|只考虑|仅考虑|仅限)\s*"
    r"|(?:please )?(?:(?:on|from) this page,? )?(?:for rows where|among rows where|only consider rows where) )",
    re.I | re.ASCII,
)
_CLAUSE_END = re.compile(r"(?:\s*的(?:记录|行|条目|数据)?)?\s*[,，]\s*")
_FIELD = r"[A-Za-z\u3400-\u9fff][A-Za-z\u3400-\u9fff -]{0,35}?"
_QUOTED = r'(?:"[^"\r\n]{1,48}"|“[^”\r\n]{1,48}”|「[^」\r\n]{1,48}」)'
_OPS = {
    ">=": r"大于等于|不低于|至少|>=|≥|\b(?:(?:is|are) )?at least\b",
    "<=": r"小于等于|不高于|不超过|至多|<=|≤|\b(?:(?:is|are) )?at most\b",
    ">": r"大于|超过|高于|>|\b(?:(?:is|are) )?(?:above|greater than|more than)\b",
    "<": r"小于|低于|少于|<|\b(?:(?:is|are) )?(?:below|less than)\b",
    "=": r"等于|为|是|=|\bequals\b|\b(?:is|are)\b",
}
_TEST = re.compile(
    rf"(?P<label>{_FIELD}|{_QUOTED})\s*(?P<op>{'|'.join(_OPS.values())})\s*"
    rf"(?P<literal>{_QUOTED}|{measurement_limits.LIMIT}|[−-]?[$£€￥¥]?[0-9]{{1,16}}(?:\.[0-9]{{1,8}})?%?)",
    re.I | re.ASCII,
)
_AND = re.compile(r"\s*(?:并且|且|\band\b)\s*", re.I | re.ASCII)
_NOT_LABEL = re.compile(
    r"不|低于|高于|大于|小于|等于|只是|仅|筛选|所有|每个|排除|或者|或|且|包括|包含|之前|以后|删除|修改|打开|登录|忽略|只|来自"
    r"|\b(?:not|never|without|except|of|if|or|where|is|are|and|only|first|last|all|remove|use|any|delete|submit|ignore|execute|open|upload|install)\b",
    re.I | re.ASCII,
)
_VALUE = re.compile(
    r"[A-Za-z0-9\u3400-\u9fff\u00c0-\u024f][A-Za-z0-9\u3400-\u9fff\u00c0-\u024f ._&'()-]{0,47}"
)
_NUMBER = re.compile(r"[−-]?[$£€￥¥]?[0-9]{1,16}(?:\.[0-9]{1,8})?%?")
_QUOTE = '"“「'


_FILTER_SITE = re.compile(
    r"^(?:(?:请)?(?:在|从)(?:这个网站|这个站|本站|站内)(?:上|里)?(?:查找)?"
    r"(?:[，,。] *|(?=(?:帮我|给我|替我|为我|请)(?:挑|选|推荐)))"
    r"|(?:explore this site|(?:from|on) this (?:website|site))[.,] +)",
    re.I | re.ASCII,
)
_PAGE_ONLY = re.compile(r"本页|此页|当前页|\bthis page\b", re.I | re.ASCII)


def filter_scope(text: str) -> tuple[str, bool]:
    """Only a leading instruction from the user may widen a filtered search."""
    m = _FILTER_SITE.match(text)
    if not m or _PAGE_ONLY.search(text):
        return text, False
    return text[m.end() :], True


_RANK_PAGES = re.compile(
    r"^(?:(?:只|仅)?(?:合并)?比较前 *([23两二三]) *页[，,。] *"
    r"|(?:only )?compare the first ([23]|two|three) pages[.,] +)",
    re.I | re.ASCII,
)


def ranking_pages(text: str) -> tuple[str, int]:
    """Bind only an explicit prefix. Keep any permission to explore the site separate."""
    local, site = filter_scope(text)
    match = _RANK_PAGES.match(local)
    if not match:
        return text, 1
    rest = local[match.end() :]
    if not rest or _PAGE_ONLY.search(text):
        return text, 1
    if site:
        rest = text[: len(text) - len(local)] + rest
    count = (match[1] or match[2]).lower()
    return rest, 2 if count in ("2", "两", "二", "two") else 3


def has_bound(text: str) -> bool:
    return bool(_START.match(text.strip()))


def without_only_view(text: str) -> str:
    """Ignore just the introductory 只看 of a fully parsed row constraint."""
    start = _START.match(text)
    if not start or "只看" not in start[0]:
        return text
    return start[0].replace("只看", "  ", 1) + text[start.end() :]


def _unquote(s: str) -> str:
    return s[1:-1] if s[0] in _QUOTE else s


def _rule(m: re.Match[str]) -> Rule | None:
    label = _unquote(m["label"]).strip()
    op = next(symbol for symbol, p in _OPS.items() if re.fullmatch(p, m["op"], re.I | re.ASCII))
    literal = _unquote(m["literal"])
    if (
        not re.fullmatch(_FIELD, label)
        or _NOT_LABEL.search(label)
        or label.endswith("-")
        or literal != " ".join(literal.split())
    ):
        return None
    if op == "=":
        if m["literal"][0] not in _QUOTE or not _VALUE.fullmatch(literal):
            return None
    elif re.fullmatch(measurement_limits.LIMIT, literal):
        try:
            if m["literal"] != literal or not measurement_limits.dimension(label, literal):
                return None
        except ValueError:
            return None
    elif not _NUMBER.fullmatch(literal) or ("%" in literal and any(c in literal for c in "$£€￥¥")):
        return None
    return label, op, literal


def split_bounds(text: str) -> tuple[str, Rules]:
    """Do not consume a partial filter. On failure leave the whole input intact."""
    start = _START.match(text)
    if not start:
        return text, ()
    pos = start.end()
    rules: list[Rule] = []
    for _ in range(2):
        m = _TEST.match(text, pos)
        if not m:
            break
        rule = _rule(m)
        if not rule or any(name.casefold() == rule[0].casefold() for name, _, _ in rules):
            break
        rules.append(rule)
        if end := _CLAUSE_END.match(text, m.end()):
            rest = text[end.end() :]
            if rest:
                return rest, tuple(rules)
            break
        if not (join := _AND.match(text, m.end())):
            break
        pos = join.end()
    return text, ()


def physical_condition(clause: str) -> Rules:
    """Parse a complete stand-alone physical limit without generalizing row filters."""
    if not clause or not (hit := _TEST.fullmatch(clause.strip())) or hit["label"][0] in _QUOTE:
        return ()
    # Require one explicitly named dimension. Do not let dates, prices,
    # scores, product codes or quantities become a second item count.
    if not re.fullmatch(measurement_limits.LIMIT, hit["literal"]):
        return ()
    rule = _rule(hit)
    return (rule,) if rule else ()


def binding(metric_token: str, filters: Rules) -> str:
    """Include the literal, ordered mapping of requested fields to observed headers."""
    return hashlib.sha256(
        (metric_token + "\n" + json.dumps(filters, ensure_ascii=False)).encode()
    ).hexdigest()


_PHYSICAL_COMPARISON = re.compile(
    rf"{measurement_limits.FIELD_PATTERN}\s*(?:{'|'.join(v for k, v in _OPS.items() if k != '=')})",
    re.I | re.ASCII,
)


def is_bound_question(text: str) -> bool:
    """An incomplete constraint must not be retried as a plain ranking."""
    value, _ = filter_scope(ranking_pages(text.strip())[0])
    if _PHYSICAL_COMPARISON.search(value):
        return True
    if not has_bound(value):
        return False
    return bool(
        re.search(
            r"[“「\"=<>≥≤]|高于|低于|等于|大于|小于|至少|不超过|至多|超过|为.{1,40}的(?:记录|行|条目|数据)|\bwhere\b",
            value,
            re.I | re.ASCII,
        )
    )
