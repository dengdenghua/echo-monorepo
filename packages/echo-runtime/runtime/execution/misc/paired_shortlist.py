"""A two-page assignment of one user purpose, with the two sources in order."""

from __future__ import annotations

import re
from dataclasses import dataclass, replace
from typing import Literal

from .metric_intent import RankComparison, rank_comparison, section_name
from .ratio_goal import ratio_goal
from .shortlist_intent import Shortlist, delegates_measure, shortlist_request
from .spoken_recommendation import OpenQuestion, direct_question, from_seal


@dataclass(frozen=True)
class PairPreference:
    preference: Shortlist
    sections: tuple[str, str] = ("", "")
    rank_gap: bool = False
    peer_lookup: bool = False

    @property
    def profiles(self) -> Literal[False]:
        return False

    @property
    def metric(self) -> None:
        # It is not chosen until each page has been visited separately.
        return None

    def on(self, index: int) -> Shortlist:
        return replace(self.preference, section=self.sections[index])


_ZH = re.compile(
    r"(?:请)?分别在(?:这)?两个(?:页面|网页|来源)(?:上)?[，,]\s*"
    r"(?:第一站只看“([^”]{1,70})”[，,]\s*第二站只看“([^”]{1,70})”[，,]\s*)?"
    r"(.{5,200}?[。！!])\s*(?:再)?按(?:相同)?名称(?:对照|比较|对比)(?:两榜)?(?:排名|名次)"
    r"(?:[，,]\s*保留(?:两边的?|各自的?)?(?:原值|数值)和来源)?"
    r"([，,。]\s*(?:并)?(?:找出|列出|标出)名次差最大的同名项(?:[，,]保留所有并列项)?)?[。！!]?"
)
_EN = re.compile(
    r"(?:please )?(?:on|from) each (?:page|source),\s*"
    r'(?:use "([^"]{1,70})" on the first and "([^"]{1,70})" on the second\.\s*)?'
    r"(.{5,250}?[.!])\s*(?:then )?compare (?:the )?(?:ranks|rankings|positions) by name"
    r"(?:[.,]\s*(?:keep|include) (?:the )?(?:original )?values and sources)?"
    r"([.,]\s*(?:show|list) (?:the )?largest rank gap(?: and all ties)?)?[.!]?",
    re.I | re.ASCII,
)


_CHECK_ZH = "补查入选项在另一张完整表中的名次和原值"
_CHECK_EN = "Check each pick's rank and value in the other full table"
_PEER_ZH = re.compile(
    r"(?<=[。！!])\s*(?:请)?(?:补查|核对|再查)(?:每个)?入选项在(?:另一张完整表|对方全表)中的名次和原值[。！!]?\Z"
)
_PEER_EN = re.compile(
    r"(?<=[.!?])\s+(?:please )?check each pick['’]s rank and value in the other full table[.!]?\Z",
    re.I | re.ASCII,
)


def _scope(text: str) -> tuple[str, bool]:
    # A page title or a partial match must never widen a request.
    match = _PEER_ZH.search(text) or _PEER_EN.search(text)
    return (text[: match.start()], True) if match else (text, False)


# Keep the existing two-page instructions confined to the pages. Following
# public links on either site requires a separate, explicit introducer.
_FIND_ZH = re.compile(
    r"^(?:请)?(?:分别在(?:这)?两个站内|在(?:这)?两个站内分别)(?:查找表格|找表)(?:对比|对照)?[，,。]\s*"
)
_FIND_EN = re.compile(
    r"^(?:please )?explore both sites(?: and compare them)?[.,]\s+", re.I | re.ASCII
)


def _site_instruction(body: str, *, spoken: bool) -> tuple[str, bool]:
    if hit := _FIND_ZH.match(body):
        return ("比较这两个页面，" if spoken else "分别在两个页面，") + body[hit.end() :], True
    if hit := _FIND_EN.match(body):
        if spoken and "compare" not in hit[0].casefold():
            return body, False
        return ("Compare these two pages. " if spoken else "On each page, ") + body[
            hit.end() :
        ], True
    return body, False


def paired_preference(text: str) -> PairPreference | None:
    if not isinstance(text, str) or len(text) > 512 or not delegates_measure(text):
        return None
    body, peer_lookup = _scope(" ".join(text.split()))
    body, discover = _site_instruction(body, spoken=False)
    parts = _ZH.fullmatch(body) or _EN.fullmatch(body)
    if not parts:
        return None
    ask = shortlist_request(parts[3])
    if (
        not ask
        or ask.site
        or ask.bounds
        or ask.pages != 1
        or ask.section
        or ask.cards
        or ask.model_tables
        or ratio_goal(ask.purpose)
    ):
        return None
    first, second = parts[1] or "", parts[2] or ""
    if (first or second) and not (section_name(first) and section_name(second)):
        return None
    if discover:
        if first or second:
            return None
        ask = replace(ask, site=True)
    pair = PairPreference(ask, (first, second), bool(parts[4]), peer_lookup)
    # A section cannot add a different task or broaden the page scope.
    if any(shortlist_request(pair.on(i).statement()) != pair.on(i) for i in (0, 1)):
        return None
    return pair


@dataclass(frozen=True)
class PairQuestion:
    """A read-only request. Identify one objective before seeing either page."""

    question: OpenQuestion
    sections: tuple[str, str] = ("", "")
    rank_gap: bool = False
    peer_lookup: bool = False

    @property
    def profiles(self) -> Literal[False]:
        return False

    @property
    def metric(self) -> None:
        return None

    def bind(self, choice: Shortlist) -> PairPreference:
        if (
            choice != self.question.bind({"entity": choice.entity, "evidence": choice.purpose})
            or (choice.site and any(self.sections))
            or choice.section
            or choice.bounds
            or choice.pages != 1
            or choice.cards
            or choice.model_tables
        ):
            raise ValueError("different_question")
        pair = PairPreference(choice, self.sections, self.rank_gap, self.peer_lookup)
        if paired_preference(self.statement(choice)) != pair:
            raise ValueError("cannot_preserve_pair")
        return pair

    def statement(self, choice: Shortlist) -> str:
        a, b = self.sections
        inner = replace(choice, site=False).statement(self.question.classifier or "个")
        if choice.entity.isascii():
            scope = f'use "{a}" on the first and "{b}" on the second. ' if a and b else ""
            gap = " Show the largest rank gap and all ties." if self.rank_gap else ""
            check = " " + _CHECK_EN + "." if self.peer_lookup else ""
            start = "Explore both sites. " if choice.site else "On each page, "
            return f"{start}{scope}{inner} Compare ranks by name. Keep original values and sources.{gap}{check}"
        scope = f"第一站只看“{a}”，第二站只看“{b}”，" if a and b else ""
        gap = "找出名次差最大的同名项，保留所有并列项。" if self.rank_gap else ""
        check = _CHECK_ZH + "。" if self.peer_lookup else ""
        start = "分别在两个站内找表，" if choice.site else "分别在两个页面，"
        return f"{start}{scope}{inner}按名称对照排名，保留原值和来源。{gap}{check}"

    def recover(self, basis: object) -> PairPreference | None:
        """Each side must independently refer to the complete user wording."""
        if (
            not isinstance(basis, (tuple, list))
            or len(basis) != 2
            or not all(isinstance(t, dict) for t in basis)
        ):
            return None
        first = from_seal(self.question, basis[0].get("shortlist"))
        if not first or from_seal(self.question, basis[1].get("shortlist")) != first:
            return None
        try:
            return self.bind(first)
        except ValueError:
            return None


_BOTH_ZH = re.compile(
    r"(?:请)?(?:比较|对比|对照)(?:这)?两个(?:页面|网页|来源|网站)[，,。]\s*"
    r"([^，,。！？!?]{3,110}[，,。]\s*)(?:各|分别|每(?:站|页|个页面|个网站)(?:各)?)"
    r"((?:请|帮我|给我)?推荐[^，,。！？!?]{3,50}[。！？!?]?)"
)
_BOTH_EN = re.compile(
    r"(?:please )?compare (?:these|the) two (?:pages|sources|websites)[,.]\s+"
    r"([^,.!?]{4,140}[,.] (?:please )?(?:recommend|suggest)(?: me)? [0-9]+ [a-z][a-z -]{1,42}) "
    r"(?:on|from) each(?: page| source| website)?[.!?]?",
    re.I | re.ASCII,
)


def pair_question(text: str) -> PairQuestion | None:
    """The user supplies both the comparison and the per-page count."""
    if (
        not isinstance(text, str)
        or len(text) > 512
        or text.strip() != " ".join(text.split())
        or delegates_measure(text)
    ):
        return None
    text, peer_lookup = _scope(text.strip())
    text, discover = _site_instruction(text, spoken=True)
    scope: tuple[str, str] = ("", "")
    gap = False
    if zh := _BOTH_ZH.fullmatch(text):
        inner = zh[1] + zh[2]
    elif en := _BOTH_EN.fullmatch(text):
        inner = en[1]
    elif parts := _ZH.fullmatch(text) or _EN.fullmatch(text):
        inner = parts[3]
        scope = (parts[1] or "", parts[2] or "")
        if any(scope) and not all(section_name(s) for s in scope):
            return None
        gap = bool(parts[4])
    else:
        return None
    question = direct_question(inner.removesuffix("。"))
    if (
        not question
        or question.section
        or question.site
        or question.bounds
        or question.pages != 1
        or ratio_goal(question.before)
        or question.cards
        or question.model_tables
    ):
        return None
    if discover:
        if any(scope):
            return None
        question = replace(question, site=True)
    return PairQuestion(question, scope, gap, peer_lookup)


def comparison_request(text: str) -> RankComparison | PairPreference | PairQuestion | None:
    return paired_preference(text) or rank_comparison(text) or pair_question(text)
