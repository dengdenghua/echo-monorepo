"""Compare live references with highlighted articles on a table lookup.

The labels have already passed the directory's policy and same-site filters.
None of these suggestions contain a URL. A model may decline, and a positive
vote still needs the same live link and both original headings.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

from .browser_research_reference import passive_index, regular_plural

_TITLE = r"(?:[A-Za-z]{2,22} ){0,3}"
_TERMS = re.compile(
    _TITLE
    + r"(?:glossary|terminology|abbreviations|definitions|names and definitions|symbols and codes|"
    r"code directory|nomenclature|lexicon|dictionary|terminology index|reference chart)"
    r"|[\u3400-\u9fff]{0,8}(?:术语表|術語表|名词解释|名詞解釋|缩写表|縮寫表|词汇表|詞彙表|符号表|符號表)",
    re.I | re.ASCII,
)
# Keep the unit. A size label alone says nothing about a file size, a
# duration or a percentage, or the size of a restricted subset.
_EXTENT = re.compile(
    r"(?:length|width|height|diameter|thickness|depth|span|尺寸|长|长度|宽|宽度|高|高度|直径|厚度|深度)"
    r"\s*(?:\((?:mm|cm|m|in|inches|ft|毫米|厘米|米)\)|（(?:毫米|厘米|米)）)",
    re.I | re.ASCII,
)
_SIZES = re.compile(
    r"(?!(?:largest|smallest|biggest|top|maximum|minimum|average|new|file|sample|custom|change|select) )"
    + _TITLE
    + r"(?:sizes|dimensions|size chart|size table|dimension chart)"
    r"|[\u3400-\u9fff]{0,8}(?:尺寸表|尺寸对照表|规格表|尺寸一览)",
    re.I | re.ASCII,
)
# A key/value table may be an example record on a reference lookup page.
# Permit a public, named dataset, never a generic search or network utility.
_RECORDS = re.compile(
    r"(?:[A-Za-z]{3,20} ){1,3}(?:code|name) (?:finder|directory|lookup|index|reference)"
    r"|[\u3400-\u9fff]{2,8}(?:代码查询|名称索引|编码对照表)",
    re.I | re.ASCII,
)
_KEY_VALUE = re.compile(
    r"(?:field|attribute|parameter|property)/(?:value|description)|(?:字段|属性|参数)/(?:值|内容|说明)",
    re.I | re.ASCII,
)


def _one(labels: list[str], rx: re.Pattern[str]) -> str:
    choices = [label for label in labels if rx.fullmatch(label)]
    return choices[0] if len(choices) == 1 and passive_index(choices[0]) else ""


def list_title(labels: list[str], columns: tuple[str, ...]) -> str:
    """An explicit list of rows can compete with a counted article or a quiz."""
    if len(columns) != 2 or columns[0].casefold() == columns[1].casefold():
        return ""
    name = columns[0]
    if re.fullmatch(r"[\u3400-\u9fff]{2,9}", name):
        rx = re.compile(r"(?:全部|完整)?" + name + r"(?:名录|名錄|列表|一览表|一覽表|清单|清單)")
        return _one(labels, rx)
    if not re.fullmatch(r"[A-Za-z]{3,24}(?: [A-Za-z]{3,24}){0,2}", name):
        return ""
    prefix, _, noun = name.lower().rpartition(" ")
    plural = regular_plural(noun)
    if not plural and noun.endswith("s") and not noun.endswith(("us", "is", "ss")):
        plural = noun
    if not plural:
        return ""
    rows = re.escape((prefix + " " + plural).strip())
    term = r"(?:" + re.escape(name) + "|" + rows + ")"
    listing = re.compile(
        rf"(?:{term} (?:list|directory|table)|(?:full |complete )?list of (?:all )?{rows})"
        rf"(?: with (?:pictures|images|photos|codes|names|maps|abbreviations))?(?: ?→)?",
        re.I | re.ASCII,
    )
    numbered = re.compile(rf"(?:the )?[1-9][0-9]{{0,4}} {rows}(?: ?→)?", re.I | re.ASCII)
    for pattern in (listing, numbered):
        choices = [s for s in labels if pattern.fullmatch(s)]
        if choices:
            if len(choices) != 1 or not passive_index(choices[0]):
                return ""
            return choices[0]
    return ""


@dataclass(frozen=True)
class Listings:
    register: str = ""
    glossary: str = ""


def listing_options(labels: list[str], columns: tuple[str, ...]) -> Listings:
    """Surface a short set of complementary references. Never break ties by order."""
    if len(columns) != 2 or len(labels) < 5 or len(labels) > 299:
        return Listings()
    if _KEY_VALUE.fullmatch("/".join(columns)):
        register = _one(labels, _RECORDS)
        if register and not re.search(
            r"\b(?:network|authentication|user|security|private|personal|verification|source|access|request|billing)\b",
            register,
            re.I | re.ASCII,
        ):
            return Listings(register)
        return Listings()
    register = list_title(labels, columns)
    if _EXTENT.fullmatch(columns[1]):
        size_table = _one(labels, _SIZES)
        if size_table:
            return Listings(size_table)
    glossary = _one(labels, _TERMS)
    if glossary == register:
        glossary = ""
    return Listings(register, glossary)
