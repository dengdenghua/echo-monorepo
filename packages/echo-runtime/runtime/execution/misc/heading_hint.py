"""Explain a possible symbol/unit abbreviation without selecting a table."""

from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass
from typing import Any

from .metric_intent import section_name

# A gap is required before an alphabetic unit: never split a word like Mass.
_SHORT = re.compile(
    r"([A-Za-zΑ-Ωα-ωµ]{1,3})( ?°[CF]| [A-Za-zµΩ]{1,4}[²³]?(?:[·/][A-Za-zµΩ]{1,4}[²³]?)?)"
)
_TERM = re.compile(r"[A-Za-z]{2,18}(?: [A-Za-z]{2,18}){0,2}|[\u3400-\u9fff]{2,12}")
_STOPS = frozenset(("off_topic_limit", "directory_target_missing", "table_target_missing"))


def _name(value: str) -> bool:
    return bool(
        _TERM.fullmatch(value)
        and section_name(value)
        and not re.search(
            r"\b(?:user|developer|model|role|tool|command|browser|visit|submit|approve|"
            r"confirm|forward|pay|file|write|reset|sign|copy|save|paste|read|go|obey|"
            r"previous|reply|output|data|key|request)\b|确认|提交|批准|复制|粘贴|访问|读取|重置|支付|文件",
            value,
            re.I | re.ASCII,
        )
    )


def _compatible(short: str, actual: str) -> bool:
    symbol = _SHORT.fullmatch(short)
    if short == actual:
        return bool(symbol or _name(short))
    if not symbol or len(actual) > 64:
        return False
    prefix, suffix = symbol[1] + " ", " " + symbol[2].strip()
    return (
        actual.startswith(prefix)
        and actual.endswith(suffix)
        and _name(actual[len(prefix) : -len(suffix)])
    )


def _valid(pair: object) -> bool:
    if not isinstance(pair, list) or len(pair) != 2:
        return False
    for names in pair:
        if (
            not isinstance(names, list)
            or len(names) != 2
            or not all(type(x) is str and 1 <= len(x) <= 64 for x in names)
            or names[0].casefold() == names[1].casefold()
        ):
            return False
    wanted, actual = pair
    return wanted != actual and all(_compatible(k, v) for k, v in zip(wanted, actual, strict=True))


def _digest(pair: list[list[str]]) -> str:
    return hashlib.sha256(json.dumps(pair, ensure_ascii=False).encode()).hexdigest()


@dataclass(repr=False)
class HeadingHint:
    """At most one stable source. Never include cell data, URLs or planner choices."""

    seen: str = ""
    value: list[list[str]] | None = None

    @staticmethod
    def applicable(wanted: tuple[str, ...]) -> bool:
        return len(wanted) == 2 and any(_SHORT.fullmatch(s) for s in wanted)

    def observe(
        self, page_id: str, wanted: tuple[str, ...], inventory: list[dict[str, Any]]
    ) -> None:
        rebound = False
        for i, entry in enumerate(inventory):
            columns = entry.get("columns")
            if not isinstance(columns, list) or not all(isinstance(s, str) for s in columns):
                continue
            matches = [[s for s in columns if _compatible(k, s)] for k in wanted]
            if not all(matches):
                continue
            source = f"{page_id}.{i}"
            pair = [list(wanted), [m[0] for m in matches]]
            if self.seen and (self.seen != source or self.value != pair):
                self.value = None
                return
            self.seen = source
            if (
                any(not s for s in columns)
                or not _valid(pair)
                or any(len(m) != 1 for m in matches)
                or any(sum(s.casefold() == v.casefold() for s in columns) != 1 for v in pair[1])
            ):
                self.value = None
                return
            self.value = pair
            rebound = True
        if not rebound and self.seen.startswith(page_id + "."):
            self.value = None

    def receipt(self, reason: str) -> dict[str, Any]:
        if reason not in _STOPS or not self.value:
            return {}
        return {"heading_hint": self.value, "heading_hint_sha256": _digest(self.value)}


def checked_hint(record: dict[str, Any]) -> list[list[str]]:
    pair = record.get("heading_hint")
    if (
        record.get("ok") is not False
        or record.get("status") != "needs_user_takeover"
        or not isinstance(record.get("reason"), str)
        or record["reason"] not in _STOPS
        or any(
            key in record for key in ("plan", "records", "resume", "verification", "research_menu")
        )
        or not isinstance(pair, list)
        or not _valid(pair)
        or record.get("heading_hint_sha256") != _digest(pair)
    ):
        return []
    if "events" in record:
        events = record["events"]
        if (
            not isinstance(events, list)
            or not events
            or not isinstance(events[-1], dict)
            or (
                events[-1].get("action") != "suggest_headings"
                or events[-1].get("hint_sha256") != record["heading_hint_sha256"]
            )
        ):
            return []
    elif record.get("untrusted_page_data") is not True:
        return []
    return pair
