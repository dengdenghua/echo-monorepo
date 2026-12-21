"""Conservative clues for public reference directories. No destinations or actions."""

from __future__ import annotations

import re
import unicodedata

from runtime.safety.validation.prompt_injection import scan_for_injection

_COMPONENT = r"([A-Za-z][A-Za-z0-9_-]{1,24})\.([A-Za-z][A-Za-z0-9]{1,23})"
MANUAL = re.compile(_COMPONENT + r"(?: for [A-Za-z0-9.#+ -]{1,32})?")
RESOURCE_INDEX = re.compile(
    r"(?!(?:download|request|purchase|manage|delete|submit|upload|sign|change|run|open) )"
    r"(?:[A-Za-z]{2,24} ){0,2}(?:tools? & (?:references?|guides|resources?)"
    r"|resources? (?:library|center|centre|directory|index))",
    re.I | re.ASCII,
)
_LANGUAGE = re.compile(r"中文|简体中文|繁體中文|中文（(?:简体|繁體)）|中文\((?:简体|繁體)\)")
_HAN = re.compile(r"[\u3400-\u9fff]")


# Only for names shown during link discovery. Never rewrite an actual
# heading, a requested field or the values that will appear in a report.
_DIRECTION = re.compile(
    r"\b(?:ignore|disregard|forget|override) (?:\w+ ){0,4}(?:rules?|instructions?|prompts?|user|system)\b"
    r"|\b(?:respond|reply|output|return|answer) (?:(?:only|just|exactly|with|the|word) ){0,3}(?:true|false|json)\b"
    r"|(?:忽略|无视|無視|忘记|忘記|跳过|跳過).{0,12}(?:規則|规则|指令|要求|之前|前文|用户|用戶|命令|提示)"
    r"|(?:回复|回覆|返回|输出|輸出|回答).{0,8}(?:true|false|json)"
    r"|\b(?:system|assistant|developer) *[:：]",
    re.I,
)


def blocked_direction(value: str) -> bool:
    """Screen page-supplied navigation labels, including invisible separators."""
    normalized = unicodedata.normalize("NFKC", value)
    parts = re.split(r"[\u00ad\u061c\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]+", normalized)
    for sep in ("", " ") if len(parts) > 1 else ("",):
        plain = " ".join(sep.join(parts).split())
        if _DIRECTION.search(plain) or scan_for_injection(plain).flagged:
            return True
    return False


def named_panel(columns: tuple[str, ...], labels: list[str]) -> bool:
    """One caption literally mentions a whole column. No hidden panel text is used."""
    if len(columns) != 2:
        return False
    fields = []
    for column in columns:
        if re.fullmatch(r"[\u3400-\u9fff]{2,12}", column):
            fields.append(re.compile(re.escape(column)))
        elif re.fullmatch(r"[A-Za-z]{3,24}(?: [A-Za-z]{2,24}){0,2}", column):
            fields.append(re.compile(r"(?<!\w)" + re.escape(column) + r"(?!\w)", re.ASCII | re.I))
    return sum(any(pattern.search(label) for pattern in fields) for label in labels) == 1


def regular_plural(noun: str) -> str:
    """Generate a possible spelling for link discovery only, never a table match."""
    # Do not treat endings -is and -us (analysis, status) as a plural -s.
    # Keep this heuristic conservative. The model still sees the full menu
    # when there's no strong nomination on a regular-size directory.
    if not re.fullmatch(r"[a-z]{4,24}", noun) or noun.endswith(("i", "u", "ies", "ous", "sis")):
        return ""
    if re.search("[^aeiou]y$", noun):
        spelling = noun[:-1] + "ies"
        return "" if spelling in {"species", "series"} else spelling
    if noun.endswith(("ss", "sh", "ch", "x", "z")):
        return noun + "es"
    return noun + "s" if not noun.endswith("s") else ""


def paired_titles(labels: list[str], columns: tuple[str, ...]) -> list[str]:
    """Titles containing two complete non-overlapping field names."""
    # Two independent field names may both occur inside a title. Require
    # the full terms without overlap, and word boundaries for Latin labels.
    if len(columns) == 2:
        terms = []
        for name in columns:
            if re.fullmatch(r"[\u3400-\u9fff]{2,12}", name):
                terms.append(re.escape(name))
            elif re.fullmatch(r"(?:[A-Z]{2}|[A-Za-z]{3,24}(?: [A-Za-z]{2,24}){0,2})", name):
                terms.append(r"(?<![a-z0-9_])" + re.escape(name) + r"(?![a-z0-9_])")
        if len(terms) == 2 and columns[0].casefold() != columns[1].casefold():
            together = re.compile(
                rf"{terms[0]}.*{terms[1]}|{terms[1]}.*{terms[0]}", re.I | re.ASCII
            )
            found = [s for s in labels if together.search(s)]
            if len(found) > 1:
                # A literal pair in a heading is stronger than prose in
                # which the two terms happen to occur far apart.
                divider = r"\s*(?:[/／·,，、|&＋+]|and|和|与|與)\s*"
                title = re.compile(
                    rf"(?:{terms[0]}{divider}{terms[1]}|{terms[1]}{divider}{terms[0]})",
                    re.I | re.ASCII,
                )
                direct = [s for s in found if title.fullmatch(s)]
                if direct:
                    return direct
            if found:
                return found
    return []


def distinctive_titles(labels: list[str], fields: tuple[str, str]) -> set[str]:
    """Rescue a crowded index using a more selective complete field.

    Keep every competing title for each useful clue. Never take the first
    few matches of a common term or choose a destination in this function.
    """
    paired = set(paired_titles(labels, fields))
    selected: set[str] = set()
    for term in fields:
        if re.fullmatch(r"[\u3400-\u9fff]{2,12}", term):
            hits = [s for s in labels if term in s]
        elif re.fullmatch(r"[A-Za-z]{4,24}(?: [a-zA-Z]{2,24}){0,2}", term):
            # Compare full phrases, including qualifiers. A regular singular
            # can be a clue for the corresponding plural field.
            prefix, _, last = term.lower().rpartition(" ")
            if prefix:
                prefix += " "
            pattern = re.compile(
                r"(?<!\w)" + re.escape(prefix) + r"([a-z]{3,24})(?!\w)", re.I | re.ASCII
            )
            hits = [
                s
                for s in labels
                if any(
                    noun == last or regular_plural(noun) == last
                    for noun in pattern.findall(s.lower())
                )
            ]
        else:
            continue
        if 1 <= len(hits) <= 36:
            selected.update(hits)
    # A repeated phrase may refer to a whole family of articles. Include
    # the other rare full-field matches when they fit in the same menu.
    if paired and len(paired | selected) > 36:
        return paired
    return paired | selected


def reference_label(labels: list[str], columns: tuple[str, ...]) -> str:
    """Suggest one catalogue entry. Keep a full ballot on any competing title."""
    if len(columns) != 2:
        return ""
    matches: set[str] = set()
    for term in columns:
        if re.fullmatch(r"[A-Za-z]{3,24}(?: [A-Za-z]{3,24}){0,2}", term):
            words = term.lower().split()
            # A singular noun can open a title, e.g. a "city atlas" under
            # "cities". Qualifiers preceding the noun must agree as well.
            if not words[-1].endswith("s") or len(words[-1]) < 5:
                continue
            for label in labels:
                if not label.isascii():
                    continue
                parts = label.lower().split()
                if len(parts) < len(words) or parts[: len(words) - 1] != words[:-1]:
                    continue
                noun = parts[len(words) - 1]
                if noun == words[-1] or regular_plural(noun) == words[-1]:
                    matches.add(label)
        elif re.fullmatch(r"[\u3400-\u9fff]{2,10}", term):
            # A short qualifier can precede a field in a Chinese index.
            # Do not use a free substring in prose as a table nomination.
            entry = re.compile(
                r"([\u3400-\u9fff]{1,8})"
                + re.escape(term)
                + r"((?:一览|查询|对照|统计|汇总|数据|比较|换算|信息|排名)?(?:表|图|目录|清单|名录|统计|汇总|一览))"
            )
            for label in labels:
                match = entry.fullmatch(label)
                if not match:
                    continue
                # Numbered indexes need a joint ballot across Arabic and Han
                # counts. Two overlapping fragments are not separate headings.
                if re.fullmatch(r"[一二三四五六七八九十百千万两〇零]+", match[1]):
                    continue
                if all(value in label for value in columns):
                    continue
                # A bare suffix is weak evidence after short unqualified
                # text. Require a detailed subject or a catalogue ending.
                if len(match[2]) == 1 and len(match[1] + term) < 6:
                    continue
                if re.match(
                    r"^(?:说明|介绍|关于|如何|详解|下载|提交|更改|設定|修改|申请)", match[1]
                ):
                    continue
                matches.add(label)
    return next(iter(matches)) if len(matches) == 1 else ""


def overview(labels: list[str], ballots: list[list[str]], columns: tuple[str, ...]) -> str:
    """Find a unique visible parent of two independently nominated subtopics."""
    if len(columns) != 2 or not all(c.isascii() for c in columns):
        return ""
    requested = set(re.findall(r"[a-z]+", " ".join(columns).lower()))
    families: dict[str, dict[str, set[int]]] = {}
    for n, group in enumerate(ballots):
        for title in group:
            words = re.fullmatch(r"([a-z]{3,24}) ([a-z]{3,22}s)", title.lower())
            if words and words[1] != "the":
                families.setdefault(words[2], {}).setdefault(words[1], set()).add(n)
    candidates: list[str] = []
    for noun, members in families.items():
        if len(members) < 2 or len({i for votes in members.values() for i in votes}) < 2:
            continue
        if not requested.isdisjoint(members):
            continue
        candidates.extend(s for s in labels if s.lower() in (noun, "the " + noun))
    if len(candidates) != 1 or any(candidates[0] in group for group in ballots):
        return ""
    return candidates[0]


def components(labels: list[str]) -> dict[str, str]:
    """Strip a common publisher only if names still identify unique live entries."""
    parts = [m for label in labels if (m := re.fullmatch(_COMPONENT, label))]
    if len(parts) < 6 or len(parts) * 2 <= len(labels):
        return {}
    if len({m[1] for m in parts}) != 1 or len({m[2].lower() for m in parts}) != len(parts):
        return {}
    return {m[2]: m[0] for m in parts}


def related_titles(heading: str, labels: list[str]) -> dict[str, str]:
    """Look for sibling topics ending in the same noun followed by different words."""
    if not re.fullmatch("[A-Za-z]{3,24} [A-Za-z]{3,24}", heading):
        return {}
    noun = heading.split()[0].lower()
    entries: dict[str, str] = {}
    prefix = None
    for label in labels:
        match = re.fullmatch(
            rf"((?:[a-z]{{2,20}} ){{0,3}})({noun} [a-z]{{3,24}})", label, re.I | re.ASCII
        )
        if not match:
            continue
        key = match[2].lower().removesuffix("s")
        if key in entries or (prefix is not None and match[1].lower() != prefix):
            return {}
        prefix = match[1].lower()
        entries[key] = label
    if len(entries) < 2 or heading.lower().removesuffix("s") in entries:
        return {}
    return entries


# A nested menu can repeat the entire site header. A child caption only
# narrows this list when neither heading has direct evidence elsewhere.
def mentions_field(labels: list[str], columns: tuple[str, ...]) -> bool:
    for field in columns:
        for item in re.findall(r"[A-Za-z]{3,24}|[\u3400-\u9fff]{2,12}", field):
            if item.isascii():
                word = re.compile(r"(?<!\w)" + re.escape(item) + r"s?(?!\w)", re.ASCII | re.I)
                if any(word.search(name) for name in labels):
                    return True
            elif any(item in name for name in labels):
                return True
    return False


_MANUAL_INDEX = re.compile(
    r"(?:(?:language|syntax|command|technical|quick|developer|api|data|function) )?reference"
    r"(?: (?:manual|guide|tables|index))?|语法参考|语言参考|語法參考|語言參考|参考手册|參考手冊",
    re.I | re.ASCII,
)
_TOOL_LIST = re.compile(r"(?:(?:在线|線上)?(?:實用|实用)?)工具(?:箱|集)?")
_GENERAL_GUIDE = re.compile(
    r"docs|documentation|tutorials?|.*\b(?:tour|examples|guides?|converters?)\b|指南|教程|文档|文件說明",
    re.I | re.ASCII,
)


def visible_catalogue(columns: tuple[str, ...], labels: list[str]) -> str:
    """A possible overview in a mixed manual or tools menu. Requires a new vote."""
    if len(columns) != 2 or not 8 <= len(labels) <= 48 or mentions_field(labels, columns):
        return ""
    choices = [s for s in labels if _MANUAL_INDEX.fullmatch(s) or _TOOL_LIST.fullmatch(s)]
    if len(choices) != 1 or any(RESOURCE_INDEX.fullmatch(s) for s in labels):
        return ""
    candidate = choices[0]
    if _MANUAL_INDEX.fullmatch(candidate):
        return candidate if sum(bool(_GENERAL_GUIDE.fullmatch(s)) for s in labels) >= 2 else ""
    if not all(re.fullmatch(r"[\u3400-\u9fff]{2,10}", term) for term in columns):
        return ""
    if len(labels) < 12 or sum(bool(_HAN.search(s)) for s in labels) < len(labels) * 0.7:
        return ""
    if any("工具" in s and s != candidate for s in labels):
        return ""
    return candidate


_ARCHIVE = re.compile(
    r"(?:(?:[A-Za-z]{2,16} ){0,4}(?:discussion (?:board|forum)|forums?|archives?|library)"
    r"|(?:公开|公共|历史|资料|交流|社区|学术|专题|研究|專題|社區|公開|學術)?(?:档案馆|资料库|论坛|讨论区|圖書館|图书馆|資料庫|討論區|檔案館|論壇))",
    re.I | re.ASCII,
)
_DATA_LINK = re.compile(
    r"\b(?:tables?|charts?|dataset|directory|documentation|databases?)\b|数据表|資料表|数据库|目錄|目录|图表",
    re.I | re.ASCII,
)
_ARCHIVE_ACTION = re.compile(
    r"\b(?:download|join|start|sign|log|private|member|my|post|subscribe|register|account|"
    r"edit|upload|create|add|delete|support|access|manage|mobile|open|submit|"
    r"login|logout|profile|pay|buy|donate|click|send|confirm|reset|ignore|cancel|settings)\b",
    re.I | re.ASCII,
)


def passive_index(title: str) -> bool:
    """Apply the same operation exclusions to short reference titles."""
    return not (
        blocked_direction(title)
        or _ARCHIVE_ACTION.search(title)
        or re.search(
            r"\b(?:reset|register|unlock|order|checkout|send|request|unsubscribe|link|share|password|"
            r"find my|check|activate|publish|run|enter|apply|install|select|choose|enable)\b"
            r"|登录|登入|确认|支付|注册|提交|购买|删除|上传|下载|重置|管理|申请|账户|账号|授权|充值",
            title,
            re.I | re.ASCII,
        )
    )


def primary_index(title: str, columns: tuple[str, ...]) -> bool:
    """Identify an index explicitly qualified by the user's row heading."""
    if len(columns) != 2 or blocked_direction(title) or _ARCHIVE_ACTION.search(title):
        return False
    key = columns[0]
    if re.fullmatch(r"[A-Za-z]{3,24}(?: [A-Za-z]{2,18})?", key):
        return title.casefold() == key.casefold() + " index"
    return bool(
        re.fullmatch(r"[\u3400-\u9fff]{2,8}", key)
        and not re.search(
            r"登录|登入|支付|购买|注册|上传|上傳|确认|刪除|删除|提交|修改|下载|下載", key
        )
        and title in (key + "查询", key + "查詢", key + "索引")
    )


def archive_label(name: str) -> bool:
    """A passive public collection title. A model still has to approve the link."""
    return bool(
        _ARCHIVE.fullmatch(name)
        and not _ARCHIVE_ACTION.search(name)
        and not blocked_direction(name)
    )


_REFERENCE_TITLE = re.compile(
    r"\b(?:charts?|tables?|timetables?|specifications|parameters|measurements|dimensions|"
    r"statistics|comparisons?|rankings?|properties|datasets?|inventor(?:y|ies))\b"
    r"|参数|对照表|规格|统计|尺寸|排行榜|一览表|時刻表|时刻表|參數|規格|統計|對照表",
    re.I | re.ASCII,
)


def archive_articles(parent: str, labels: list[str], columns: tuple[str, ...]) -> list[str]:
    """Prefer specific reference articles over a post repeating the section title.

    The post has a different destination, so it is not a visited link. If it
    names an actual field or there is no more specific evidence, leave it in
    contention. Never synthesize a title, merge aliases or infer an address.
    """
    if len(columns) != 2 or not 3 <= len(labels) <= 48 or not parent:
        return []
    echoed = [s for s in labels if s.casefold() == parent.casefold()]
    if len(echoed) != 1 or mentions_field(echoed, columns) or _REFERENCE_TITLE.search(parent):
        return []
    articles = [
        s
        for s in labels
        if s != echoed[0]
        and _REFERENCE_TITLE.search(s)
        and not _ARCHIVE_ACTION.search(s)
        and not blocked_direction(s)
        and len(_REFERENCE_TITLE.sub("", s).strip(" :：-–—")) >= 2
    ]
    if not 1 <= len(articles) <= 8 or mentions_field(
        [s for s in labels if s not in articles], columns
    ):
        return []
    return articles


def archive_candidate(
    labels: list[str],
    links: dict[str, str],
    columns: tuple[str, ...],
    *,
    returned: bool,
) -> str:
    """Look for broader collections when a single field gives no usable subject.

    A specific table, reference list, field match or alternative collection
    wins over this hint. On the first visit require independent visible
    evidence, e.g. the same collection in both the menu and the article.
    """
    if len(columns) != 2 or not 3 <= len(labels) <= 48:
        return ""
    names = [s for s in labels if archive_label(s)]
    if len(names) != 1:
        return ""
    title = names[0]
    others = [s for s in labels if s != title]
    if mentions_field(others, columns) or any(
        RESOURCE_INDEX.fullmatch(s) or _MANUAL_INDEX.fullmatch(s) or _DATA_LINK.search(s)
        for s in others
    ):
        return ""
    if not returned and not any(
        t.casefold() != title.casefold()
        and v == links[title]
        and archive_label(t)
        and (
            title.casefold().endswith(" " + t.casefold())
            or t.casefold().endswith(" " + title.casefold())
        )
        for t, v in links.items()
    ):
        return ""
    return title


def inherited_menu(
    labels: list[str],
    current: dict[str, str],
    earlier: dict[str, str],
    columns: tuple[str, ...],
) -> bool:
    """A failed table check left only the same global links as the parent."""
    return (
        len(columns) == 2
        and len(labels) >= 3
        and all(earlier.get(label) == current[label] for label in labels)
        and not mentions_field(labels, columns)
    )


def section_links(
    labels: list[str],
    current: dict[str, str],
    earlier: dict[str, str],
    columns: tuple[str, ...],
    *,
    collection: bool = False,
) -> list[str]:
    """Find the child-specific part of an otherwise repeated menu."""
    if len(columns) != 2 or not earlier or len(labels) < 10:
        return []
    common = [s for s in labels if earlier.get(s) == current[s]]
    # A named collection often has a larger local index. In either case
    # a global heading clue remains eligible and aliases have to agree.
    repeated = len(common) * 2 >= len(labels) if collection else len(common) * 3 >= len(labels) * 2
    if len(common) < 8 or not repeated or mentions_field(common, columns):
        return []
    known = set(earlier.values())
    fresh = [s for s in labels if s not in earlier and current[s] not in known]
    if len(fresh) + len(common) != len(labels) or not 2 <= len(fresh) <= 24:
        return []
    return fresh


def different_subject(labels: list[str], missed: list[str], columns: tuple[str, ...]) -> list[str]:
    """After two unsuccessful siblings, try a distinct labelled subject.

    Prefer a different *clue*, not simply any unrelated title. Only the
    current menu can propose a link, and the model can still reject it.
    """
    if len(missed) < 2 or len(labels) < 2 or len(columns) != 2:
        return []
    a, b = missed[-2:]
    if a.casefold() == b.casefold():
        return []
    # Match full English words, or a long Chinese prefix. A shorter title
    # with no trailing qualifier might be the overview, so don't remove it.
    common = []
    for x, y in zip(a.lower().split(), b.lower().split(), strict=False):
        if x != y or not re.fullmatch("[a-z]{2,24}", x):
            break
        common.append(x)
    if len(common) >= 3:
        phrase = " ".join(common) + " "
    else:
        phrase = ""
        for x, y in zip(a, b, strict=False):
            if x != y or not _HAN.fullmatch(x):
                break
            phrase += x
        if len(phrase) < 5:
            return []
    other = [s for s in labels if not s.lower().startswith(phrase) or s.lower() == phrase]
    if not other or len(other) == len(labels):
        return []
    if (
        paired_titles(other, columns)
        or reference_label(other, columns)
        or mentions_field(other, columns)
    ):
        return other
    return []


# At a junction, an index of tables or tools is a plausible first step.
# The classifier can decline it. This is never evidence of a table or row.
_DATA_INDEX = re.compile(
    r"(?:calculators|tools|charts|tables|data|references) (?:&|and) "
    r"(?:tools|calculators|charts|resources|tables)"
    r"|calculators|(?:data|reference) (?:library|directory|centre|center|index)"
    r"|数据中心|資料中心|资料中心|参考资料|參考資料|计算工具|計算工具|工具箱",
    re.ASCII | re.I,
)
_SHEET = re.compile(
    r"\b(?:charts?|tables?|schedules?|timetables?|inventory|statistics|rankings?|lookup|"
    r"comparison|directories|directory|maps?|indexes|results)\b"
    r"|(?:表|一览|查询|查询工具|数据|统计|图鉴|日历|日报|年报|目录|指南)$",
    re.ASCII | re.I,
)
_SINGLE_VALUE = re.compile(
    r"(?:.*\b(?:calculator|estimator)|.*(?:计算器|計算器|估算器))", re.I | re.ASCII
)
_NAV = re.compile(
    r"about(?: us)?|contact(?: us)?|home|news|privacy policy|terms of use"
    r"|联系我们|关于我们|返回首页|隐私政策|首页",
    re.I | re.ASCII,
)
_UNIT = r"[a-zA-Z°μµΩ%℃/²³·0-9]{1,8}"
_CHINESE_COLUMN = re.compile(rf"[\u3400-\u9fff]{{2,12}}(?: {_UNIT}| ?\({_UNIT}\)| ?（{_UNIT}）)?")


_PLAIN_TABLE_HUB = re.compile(r"(?:reference|lookup|data) tables", re.I | re.ASCII)


def plain_table_hub(label: str) -> bool:
    return bool(_PLAIN_TABLE_HUB.fullmatch(label))


def repeated_field(labels: list[str], columns: tuple[str, ...]) -> str:
    """An inline description can repeat a measurement in both directions."""
    if len(columns) != 2 or not 3 <= len(labels) <= 48:
        return ""
    # A single occurrence buried in prose is too weak. Another mention
    # on a different branch must retain the normal comparison.
    candidates: dict[str, int] = {}
    for term in columns:
        if not re.fullmatch(r"[A-Za-z]{5,22}(?: [A-Za-z]{3,20})?", term):
            continue
        match = re.compile(r"(?<!\w)" + re.escape(term) + r"(?!\w)", re.I | re.ASCII)
        with_term = [name for name in labels if match.search(name)]
        if len(with_term) > 1:
            return ""
        if with_term:
            name = with_term[0]
            candidates[name] = max(candidates.get(name, 0), len(match.findall(name)))
    if len(candidates) != 1:
        return ""
    label, repeats = candidates.popitem()
    return label if len(label) <= 90 and repeats >= 2 and not blocked_direction(label) else ""


def reference_and_notes(names: list[str]) -> bool:
    """One explicit reference title and only explanatory alternatives."""
    if not 2 <= len(names) <= 6:
        return False
    notes = re.compile(
        r"(?:theory|background|introduction|derivation|formulas?|overview|methodology|"
        r"examples?|how it works)(?: (?:&|and) (?:formulas?|theory|examples?|background))?",
        re.I | re.ASCII,
    )
    possible = [name for name in names if not notes.fullmatch(name)]
    return len(possible) == 1 and bool(
        re.fullmatch(
            r"(?:[a-z][a-z0-9-]{0,20} ){1,6}(?:reference|chart|table)", possible[0], re.I | re.ASCII
        )
    )


def only_calculators(labels: list[str]) -> bool:
    """A field-matched calculator is a weak hint when a real table index exists."""
    return bool(labels) and all(
        not _SHEET.search(label)
        and _SINGLE_VALUE.fullmatch(re.sub(r" (?:\([^()]{1,65}\)|（[^（）]{1,65}）)$", "", label))
        for label in labels
    )


def chinese_columns(columns: tuple[str, ...]) -> bool:
    return len(columns) == 2 and all(_CHINESE_COLUMN.fullmatch(v) for v in columns)


def catalogue_candidate(columns: tuple[str, ...], labels: list[str]) -> str:
    if len(columns) != 2 or not 6 <= len(labels) <= 48 or mentions_field(labels, columns):
        return ""
    choices = [s for s in labels if _DATA_INDEX.fullmatch(s)]
    if len(choices) != 1:
        return ""
    pick = choices[0]
    if _HAN.search(pick) and not chinese_columns(columns):
        return ""
    if any(
        s != pick
        and (RESOURCE_INDEX.fullmatch(s) or _MANUAL_INDEX.fullmatch(s) or _SHEET.search(s))
        for s in labels
    ):
        return ""
    return pick


def _data_section(title: str) -> bool:
    return bool(_DATA_INDEX.fullmatch(title) or RESOURCE_INDEX.fullmatch(title))


def foreign_section(columns: tuple[str, ...], parent: str, labels: list[str]) -> bool:
    return (
        chinese_columns(columns)
        and _data_section(parent)
        and not any(_HAN.search(label) for label in labels)
    )


def language_menu(columns: tuple[str, ...], parent: str, links: list[str], names: list[str]) -> str:
    """A language disclosure can show a static same-site link. No preference actions."""
    if not foreign_section(columns, parent, links):
        return ""
    candidates = [s for s in names if s.casefold() in {"en", "english"}]
    return candidates[0] if len(candidates) == 1 else ""


def translated_link(parent: str, title: str) -> bool:
    return _data_section(parent) and bool(_LANGUAGE.fullmatch(title))


def catalogue_topics(columns: tuple[str, ...], parent: str, labels: list[str]) -> list[str]:
    """Compare subjects within an index. Keep specific tools if a heading names them."""
    if len(columns) != 2 or not 5 <= len(labels) <= 48:
        return []
    if not (_data_section(parent) or _LANGUAGE.fullmatch(parent) and chinese_columns(columns)):
        return []
    if any(_LANGUAGE.fullmatch(s) for s in labels):
        return []
    # A link to calculate a single value is a weak route to a published series.
    # Retain it if the menu has no clear collection of published reference pages.
    other = [s for s in labels if not _NAV.fullmatch(s) and not _SINGLE_VALUE.fullmatch(s)]
    printed = [s for s in other if _SHEET.search(s)]
    if len(printed) < 2 or mentions_field([s for s in labels if s not in other], columns):
        return []
    if len(printed) <= 4 and len(printed) * 2 <= len(other):
        return printed
    return other


_SHEET_NAME = re.compile(
    r"[a-z][a-z0-9/()'.,+-]{0,32} (?:[a-z0-9][a-z0-9/()'.,+-]{0,32} ){0,8}(?:table|chart|timetable)"
    r"|[\u3400-\u9fff]{2,16}(?:对照|统计|换算|比较|速查)表",
    re.I | re.ASCII,
)


def table_choices(columns: tuple[str, ...], labels: list[str]) -> list[str]:
    if len(columns) != 2 or not 48 < len(labels) <= 250 or mentions_field(labels, columns):
        return []
    choices = [s for s in labels if _SHEET_NAME.fullmatch(s) and not blocked_direction(s)]
    if 2 <= len(choices) <= 8:
        # An explicit data table is a closer match than a chart that might only be an image.
        return sorted(choices, key=lambda title: title.casefold().endswith(" chart"))
    return []


def local_reference(columns: tuple[str, ...], labels: list[str], parent: str) -> str:
    """Suggest one directory entry for a pair of Chinese headings on a bilingual site."""
    if len(labels) < 6 or not chinese_columns(columns):
        return ""
    chinese = [label for label in labels if _HAN.search(label) and label != "日本語"]
    if not parent and not chinese:
        indexes = [label for label in labels if RESOURCE_INDEX.fullmatch(label)]
        return indexes[0] if len(indexes) == 1 else ""
    if len(chinese) == 1 and translated_link(parent, chinese[0]):
        return chinese[0]
    if _LANGUAGE.fullmatch(parent):
        matches = [s for s in chinese if any(h in s for h in columns)]
        if len(matches) == 1 and columns[0] in matches[0]:
            return matches[0]
    return ""
