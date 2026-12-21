"""Match explicit constraints in the original question, even if translation drops them."""

from __future__ import annotations

import re

# No unit conversion or inference. An explicit condition or unit must be
# present in the supporting sentence. Each group contains synonyms, not
# estimates of equivalence (e.g. thirty days is not necessarily a month).
_MARKS = (
    r"\b(?:milliseconds?|ms)\b|毫秒",
    r"\b(?:seconds?|secs?)\b|(?<!毫)秒",
    r"\b(?:minutes?|mins?)\b|分钟",
    r"\b(?:hours?|hrs?)\b|小时",
    r"\b(?:days?|daily)\b|每日|每天|日均|天数|\d\s*天",
    r"\b(?:weeks?|weekly)\b|每周|周均|星期数",
    r"\b(?:months?|monthly)\b|每月|月均|月数",
    r"\b(?:years?|yearly|annually)\b|每年|年均|年数|\d\s*年",
    r"\bweekends?\b|周末",
    r"\b(?:metres?|meters?)\b|(?<!千)(?<!厘)(?<!毫)米",
    r"\b(?:kilometres?|kilometers?|km)\b|千米|公里",
    r"\b(?:kilograms?|kg)\b|公斤|千克",
    r"\b(?:pixels?|px)\b|像素",
    r"\b(?:hertz|hz)\b|赫兹",
    r"\b(?:percent(?:age)?|per cent)\b|百分比|%",
    r"\b(?:usd|us dollars?)\b|美元",
    r"\b(?:eur|euros?)\b|欧元",
    r"\b(?:adults?|grown-ups?)\b|成人|成年",
    r"\b(?:kids?|children|child)\b|儿童|少儿",
    r"\b(?:regular|standard)\b|标准|普通",
    r"\b(?:premium|deluxe)\b|高端|豪华",
    r"\b(?:weekdays?|business days?)\b|工作日",
    r"\bwidth\b|宽度",
    r"\bheight\b|高度",
)
_CONDITIONS = tuple(re.compile(p, re.I | re.ASCII) for p in _MARKS)


def preserves_constraints(topic: str, sentence: str) -> bool:
    """Only require qualifiers the question actually names."""
    if re.search(
        r"\b(?:not|never|formerly|previously|hypothetical|no longer|might|could)\b|并非|曾经|以前|不再|不代表|不是|假设",
        sentence,
        re.I,
    ):
        return False
    return all(not rule.search(topic) or rule.search(sentence) for rule in _CONDITIONS)
