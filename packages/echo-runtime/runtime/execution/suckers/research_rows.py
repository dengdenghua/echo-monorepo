"""Literal reading requests shared by the draft and the table selector.

Model suggestions cannot add a second field or change the scope of a lookup.
"""

from __future__ import annotations

import hashlib
import re
from dataclasses import dataclass, replace
from typing import Any

QUOTED = re.compile(r'["“「]([^"“”「」\n]{1,64})["”」]')
COUNT_WORDS = {
    word: i
    for i, word in enumerate(
        ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"]
    )
}
COUNT_WORDS.update({word: i for i, word in enumerate("零一二三四五六七八九十")})
COUNT_WORDS["两"] = 2
ADDRESS = re.compile(
    r"://|[a-z]:\\|(?:[\w-]+\.)+(?:com|net|org|cn|test|local|io|dev|app|edu|gov|co|info|xyz)(?![a-z])|"
    r"(?<!\d)(?:\d{1,3}\.){3}\d{1,3}(?!\d)|\b(?:localhost|www\.)|(?:^|\s)(?:/|~\/|file:|mailto:)",
    re.I,
)
_ROWS_ZH = re.compile(
    r"(?:请|帮我|请帮我)?(?:在|从)?(?P<where>本站跨目录|同一网站跨目录|站内|本站|这个网站|该网站|本页|此页|这个页面)上?[,，]?"
    r"(?:查找|找到|找出|找|寻找|查|看)?(?:一张|一个)?(?:同时)?(?:包含|含有?|带有?|有)(?:名为)?@"
    r"(?:(?:这|那)?(?:一|个)?列|(?:列)?(?:和|及|与|、)@(?:这?两|2)?列)的?(?:数据表|表格|表)(?:里|中)?[,，。]?"
    r"(?:(?:按|照)(?:原|原始|网页|页面|表格|原表)顺序[,，]?)?"
    r"(?:取|提取|显示|摘录|列出|给我|看|读|读取)?前(?P<count>\d{1,2}|[一二三四五六七八九十两])行[,，。]?"
    r"(?:(?:并|要)?保留(?:所有|全部|每一)列|(?:所有|全部)列都保留|每一列都保留)"
)
_ROWS_EN = re.compile(
    r"(?:please )?(?:(?:(?:on|from|within) this (?P<where>website|site|page)|(?P<cross>across sections of this site)),? )?"
    r"(?:find|locate|use) (?:the |a )?(?:data )?table (?:with|containing|having) "
    r"(?:(?:a |an |the )?@ column|(?:a |the )?column (?:named |called |headed )?@|"
    r"(?:both )?(?:the )?@ and @ columns|(?:the )?columns @ and @)"
    r"(?:(?: on| within) this (?P<end>website|site|page))?[.,;]? (?:and )?"
    r"(?:give me|show me|take|show|keep|list|extract|read|return) (?:the )?first "
    r"(?P<count>[a-z]+|\d{1,2}) rows?(?: in (?:the )?(?:original|page|table) order)?[.,;]? "
    r"(?:(?:and )?(?:keep|include|preserve|retain)|with|including) all columns",
    re.I,
)
# A slash between two ordinary words is common in a printed heading.
# Never mask path separators, schemes, extensions or bare unquoted text.
_HEADING_PAIR = re.compile(r"[^\W\d_][\w -]{0,28} / [^\W\d_][\w -]{0,28}")
# Retain the literal notation (including case and exponents). This only
# recognizes a parenthesized measurement, never a unit conversion or path.
_UNIT = r"(?:[kcdmµμn]?m|[kmµμ]?g|t|m?L|l|[mµμ]?s|min|h|[kM]?W|[kM]?J|[kM]?Pa|N|V|A|Ω|Hz)"
_POWER = r"(?:\^?[23]|²|³)?"
_UNIT_RATIO = re.compile(rf"[^\W\d_][\w -]{{0,39}}/?\({_UNIT}{_POWER}/{_UNIT}{_POWER}\)")
# A complete pixel-density label inside quotes is a literal table
# heading. The at sign must never stand in for an unquoted field.
_PIXEL_DENSITY = re.compile(
    r"(?:px|pixels?|像素) ?@[ ]?[1-9][0-9]{0,4}(?: ?(?:dpi|ppi))?", re.I | re.ASCII
)


@dataclass(frozen=True)
class RowLookup:
    heading: str
    other: str
    count: int
    site: bool
    english: bool
    across_sections: bool = False

    @property
    def pair(self) -> tuple[str, ...]:
        return (self.heading, self.other) if self.other else ()

    def question(self) -> str:
        if self.english:
            where = (
                "Across sections of this site"
                if self.across_sections
                else ("On this site" if self.site else "On this page")
            )
            columns = (
                f'both "{self.heading}" and "{self.other}" columns'
                if self.other
                else f'a "{self.heading}" column'
            )
            return f"{where}, find a data table with {columns}. Take the first {self.count} rows and keep all columns."
        where = "本站跨目录" if self.across_sections else ("站内" if self.site else "本页")
        columns = (
            f"同时包含“{self.heading}”和“{self.other}”两列"
            if self.other
            else f"包含“{self.heading}”列"
        )
        return f"在{where}找到一张{columns}的数据表，取前 {self.count} 行，保留全部列。"


def literal_rows(note: str, *, pair_only: bool = False) -> RowLookup | None:
    """Parse one full request. Never join a fragment to another action."""
    if not note or len(note) > 640 or any(c in note for c in "\n\r<>{}\\《》"):
        return None
    quoted = list(QUOTED.finditer(note))
    if len(quoted) not in (1, 2) or (pair_only and len(quoted) != 2):
        return None
    if "@" in note and (
        len(quoted) != 2
        or "@" in QUOTED.sub("", note)
        or any("@" in q[1] and not _PIXEL_DENSITY.fullmatch(q[1]) for q in quoted)
    ):
        return None
    masked = QUOTED.sub("@", note).strip()
    shape = (
        None
        if re.search(r"\d\s+\d", masked)
        else _ROWS_ZH.fullmatch(masked.removesuffix("。").replace(" ", ""))
    )
    english = shape is None
    if not shape:
        shape = _ROWS_EN.fullmatch(masked.removesuffix("."))
    if not shape or ("同时" in masked and len(quoted) != 2):
        return None

    names = []
    for q in quoted:
        name = q[1]
        if (
            q[0][-1] != {'"': '"', "“": "”", "「": "」"}[q[0][0]]
            or name != " ".join(name.split())
            or not name.isprintable()
            or (
                len(quoted) == 2
                and re.search(r"[/~:]", name)
                and not (_HEADING_PAIR.fullmatch(name) or _UNIT_RATIO.fullmatch(name))
            )
            or (ADDRESS.search(name) and not _HEADING_PAIR.fullmatch(name))
            or not any(ch.isalnum() for ch in name)
        ):
            return None
        names.append(name)
    if len({n.casefold() for n in names}) != len(names):
        return None
    scopes = [
        s.casefold() for k, s in shape.groupdict().items() if s and k in ("where", "end", "cross")
    ]
    count = shape["count"].casefold()
    n = int(count) if count.isascii() and count.isdecimal() else COUNT_WORDS.get(count, 0)
    if len(scopes) != 1 or not 1 <= n <= 10 or count.startswith("0"):
        return None
    across = scopes[0] in {"本站跨目录", "同一网站跨目录", "across sections of this site"}
    return RowLookup(
        names[0],
        names[1] if len(names) == 2 else "",
        n,
        across or scopes[0] in {"站内", "本站", "这个网站", "该网站", "site", "website"},
        english,
        across,
    )


def bound_rows(note: str) -> RowLookup | None:
    """Use the closed grammar for multi-column or wider-scope requests only."""
    row = literal_rows(note)
    return row if row and (row.other or row.across_sections) else None


def heading_edit_key(url: str, goal: str, record: dict[str, Any]) -> str:
    """Bind a read-only draft to one question, one reply and two substitutions.

    This is display data only. It neither registers a pending choice nor
    supplies a URL, task text, or authority to the next tool call.
    """
    from runtime.execution.misc.computer_evidence import stop_message
    from runtime.execution.misc.heading_hint import checked_hint

    hint = checked_hint(record)
    lookup = literal_rows(goal, pair_only=True)
    if (
        not hint
        or not lookup
        or lookup.pair != tuple(hint[0])
        or not isinstance(url, str)
        or not re.fullmatch(r"https://[a-zA-Z0-9.-]+(?:/[\w.~/+-]*)?", url)
    ):
        return ""
    replacements = iter(hint[1])
    updated = QUOTED.sub(lambda m: m[0][0] + next(replacements) + m[0][-1], goal)
    if literal_rows(updated, pair_only=True) != replace(
        lookup, heading=hint[1][0], other=hint[1][1]
    ):
        return ""
    original = f"{url} {goal}"
    answer = stop_message(
        record["status"],
        record["reason"],
        chinese=any("\u4e00" <= c <= "\u9fff" for c in original),
        receipt=record,
    )
    return hashlib.sha256(f"{original}\n{answer}\n{url} {updated}".encode()).hexdigest()
