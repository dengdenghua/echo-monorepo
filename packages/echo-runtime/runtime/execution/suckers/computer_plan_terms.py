"""Literal file words used only in the editable, non-executing draft planner."""

from __future__ import annotations

import re

from runtime.execution.misc.desktop_request import MAX_DESKTOP_FILES

# File names from a draft are never executed or trusted as window names.
DEFAULT_NAMES = {
    "CSV": ("数据", "Data"),
    "TSV": ("明细", "Records"),
    "XLSX": ("工作簿", "Workbook"),
    "DOCX": ("文稿", "Document"),
    "PPTX": ("演示稿", "Presentation"),
    "TXT": ("文本", "Text"),
    "MD": ("笔记", "Notes"),
    "JSON": ("数据", "Data"),
    "PNG": ("图片", "Image"),
    "JPG": ("照片", "Photo"),
    "JPEG": ("照片", "Photo"),
    "PDF": ("打印稿", "Print"),
}
ALIASES = {"MARKDOWN": "MD", "EXCEL": "XLSX", "WORD": "DOCX", "POWERPOINT": "PPTX", "PPT": "PPTX"}
_FORMAT = re.compile(
    r"(?<![a-z0-9_])(" + "|".join((*DEFAULT_NAMES, *ALIASES)) + r")(?:s)?(?![a-z0-9_])",
    re.I | re.ASCII,
)

# Hints for a preview only. Never change the user's text in a desktop request.
_ARTIFACTS = {
    "TXT": r"纯文本|\bplain[- ]text\b",
    "CSV": r"逗号分[隔割]|\bcomma[- ](?:separated|delimited)\b",
    "TSV": r"制表符分隔|\btab[- ](?:separated|delimited)\b",
    "XLSX": r"电子表格|工作簿|工作表(?!格)|\b(?:workbooks?|spreadsheets?)\b",
    "PPTX": r"演示文稿|幻灯片|演示稿|\b(?:(?:slide|presentation) decks?|(?:slide )?presentations?|slideshows?|slides)\b",
    "PDF": r"打印(?:版本?|稿|副本|用(?:的)?电子版|的电子版)|\b(?:print(?:able)? (?:copies|copy|versions?)|portable cop(?:y|ies)\b(?=[^.!?]{0,80}\bprint))",
    "DOCX": r"文字(?:报告|文档|简报|稿)|书面(?:报告|简报|提案)|文稿|报告|简报|\b(?:reports?|proposals?|memos?|(?:briefing |text )?documents?|manuscripts?)\b",
}
_ARTIFACT = re.compile(
    "|".join(f"(?P<{kind}>{pattern})" for kind, pattern in _ARTIFACTS.items()), re.I
)
_EXCLUSIONS = re.compile(
    r"现有|已有|已存|现成|不要|不用|无需|不需要|不含|禁止|排除|\.\w{2,5}\b|"
    r"\b(?:existing|given|already|without|no|not|exclude|except|instead)\b",
    re.I,
)


def suggest_formats(goal: str, requested: tuple[str, ...]) -> tuple[str, tuple[str, ...]]:
    """Make an underspecified office goal concrete for the planner, once per role."""
    if len(requested) >= 2 or _EXCLUSIONS.search(goal):
        return goal, ()
    suggested: list[str] = []

    def add(match: re.Match[str]) -> str:
        kind = match.lastgroup
        if not kind or kind in requested or kind in suggested:
            return match[0]
        # Explicit format next to a noun wins, even when the default for this noun differs.
        before = goal[max(0, match.start() - 24) : match.start()].rstrip()
        after = goal[match.end() : match.end() + 24].lstrip()
        if any(m.end() == len(before) for m in _FORMAT.finditer(before)) or _FORMAT.match(after):
            return match[0]
        if kind == "DOCX" and re.search(r"(?:纯文本|plain[- ]text)\s*$", before, re.I):
            return match[0]
        suggested.append(kind)
        return f"{kind} {match[0]}"

    annotated = _ARTIFACT.sub(add, goal)
    return (annotated, tuple(suggested)) if len(suggested) + len(requested) >= 2 else (goal, ())


def file_formats(goal: str) -> tuple[str, ...]:
    # An existing input or a negative mention is not a request to make a file.
    if _EXCLUSIONS.search(goal):
        return ()
    return tuple(
        dict.fromkeys(ALIASES.get(m[1].upper(), m[1].upper()) for m in _FORMAT.finditer(goal))
    )


# A zero for an explicitly requested source is common in reverse descriptions.
# Only use literal quantities if each format has a unique, unambiguous mention.
_NUMBERS = dict(
    zip(
        [
            "one",
            "two",
            "three",
            "four",
            "five",
            "six",
            "seven",
            "eight",
            "nine",
            "ten",
            "eleven",
            "twelve",
        ],
        range(1, 13),
        strict=True,
    )
)
_ZH_NUMBERS = dict(
    zip(
        ["一", "二", "三", "四", "五", "六", "七", "八", "九", "十", "十一", "十二"],
        range(1, 13),
        strict=True,
    )
)
_ZH_NUMBERS["两"] = 2
_NUMERAL = "|".join(_NUMBERS)
_COUNT_WORD = re.compile(
    rf"(?<![\w])(?P<n>a|an|[1-9]|1[0-2]|{_NUMERAL})\s+(?:(?:new|single|separate)\s+)?$"
    rf"|(?P<zh>两|[一二三四五六七八九十]+|[0-9]{{1,2}})\s*[份个张套篇]\s*$",
    re.I,
)


def _number(text: str) -> int:
    return (
        int(text)
        if text.isascii() and text.isdigit()
        else _NUMBERS.get(text.lower(), _ZH_NUMBERS.get(text, 0))
    )


def literal_counts(goal: str, formats: tuple[str, ...]) -> dict[str, int]:
    if re.search(r"\b(?:each|every|per|both)\b|每|各|分别", goal, re.I):
        return {}
    counts: dict[str, int] = {}
    for token in _FORMAT.finditer(goal):
        kind = ALIASES.get(token[1].upper(), token[1].upper())
        literal = _COUNT_WORD.search(goal[max(0, token.start() - 30) : token.start()])
        if not literal or kind in counts:
            return {}
        word = literal["n"] or literal["zh"]
        n = 1 if word.lower() in ("a", "an") else _number(word)
        if not 1 <= n <= MAX_DESKTOP_FILES:
            return {}
        counts[kind] = n
    return counts if set(counts) == set(formats) else {}


def item_labels(goal: str) -> dict[str, list[str]]:
    """Resolve explicit 'one per X and Y' labels without inferring a store/city list."""
    groups: dict[str, list[str]] = {}
    for match in _FORMAT.finditer(goal):
        kind = ALIASES.get(match[1].upper(), match[1].upper())
        before = goal[max(0, match.start() - 110) : match.start()]
        after = re.split(
            r",\s*(?:then|use|make|convert|merge|combine|generate|create|export|build|save)\b",
            goal[match.end() : match.end() + 110],
            maxsplit=1,
            flags=re.I,
        )[0]
        en = re.match(
            r"\s+(?:file\s+)?(?:each\s+for|(?:files?\s*,\s*)?one\s+(?:each\s+)?for)\s+([^.;!?\n]{3,84})(?=[.!?;]|$)",
            after,
            re.I,
        )
        if en and re.search(r"\band\b", en[1], re.I):
            phrase = en[1].strip()
            if _FORMAT.search(phrase) or re.search(
                r"\b(?:then|to|use|for|make|convert|merge|combine|from|into|of|with|per|or|generate|create|by|as|export|build|save|separate|each|both)\b",
                phrase,
                re.I,
            ):
                continue
            names = re.split(r",\s*(?:and\s+)?|\s+and\s+", phrase, flags=re.I)
            if not all(re.fullmatch(r"[\w-]{1,20}(?: [\w-]{1,15})?", p) for p in names):
                continue
        elif zh := re.search(
            r"([^。，！？；,;各\n]{1,80})"
            r"\s*各\s*(?:整理|生成|制作|导出|写|出|做|准备|创建|新建)?\s*[1一]\s*[个份张]\s*$",
            before,
        ):
            phrase = re.sub(r"^(?:请|先|分别|再)*(?:为|给|将|把|从|按|对|针对)?", "", zh[1].strip())
            names = [s.strip() for s in re.split(r"[、和与]", phrase)]
            # Coordinated ordinals often share the noun at the end of the list.
            if (
                suffix := re.fullmatch(
                    r"[一二三四五六七八九十0-9]+(号[\u4e00-\u9fff]{1,8})", names[-1]
                )
            ) and all(re.fullmatch(r"[一二三四五六七八九十0-9]+", v) for v in names[:-1]):
                names = [s + suffix[1] for s in names[:-1]] + [names[-1]]
            if not all(re.fullmatch(r"[\w-]{1,20}", p) for p in names):
                continue
        else:
            continue
        if 2 <= len(names) <= MAX_DESKTOP_FILES and len({p.casefold() for p in names}) == len(
            names
        ):
            groups[kind] = names
    return groups


def coordinated_counts(goal: str) -> dict[str, int]:
    """Only explicit per-item quantities override a model guess."""
    result: dict[str, int] = {k: len(v) for k, v in item_labels(goal).items()}
    for match in _FORMAT.finditer(goal):
        kind = ALIASES.get(match[1].upper(), match[1].upper())
        suffix = goal[match.end() : match.end() + 100]
        # Require the same noun: "per region for four regions".
        per = re.match(
            rf"[^,;.!?\n]{{0,52}}?\bper\s+([a-z]{{2,20}})\s+for\s+({_NUMERAL}|[1-9]|1[0-2])\s+\1(?:es|s)\b",
            suffix,
            re.I,
        )
        if per and not _FORMAT.search(suffix[: per.end()]):
            result[kind] = _number(per[2])
    return result


# Do not infer a chronology from the order of the extensions alone.
_BACKWARD = re.compile(
    r"\b(?:from|by (?:exporting|converting|combining|merging)|based on|using|uses|needs|requires|"
    r"(?:must|should|will|shall) use|"
    r"that (?:consolidates|merges|combines|summarizes|uses))\b|来自|来源于|取自|依赖|用到|基于|从|需要(?=\s*(?:新建的?|一[份个张套]|两[份个张套])?\s*$)|"
    r"由(?=\s*(?:[一二两三四五六七八九十]|十一|十二|[1-9]|1[0-2])[份张个]\s*$)",
    re.I,
)
_NEXT_STEP = re.compile(
    r"\b(?:then|next|finally|to (?:create|produce|write|make|prepare|build|export))\b|随后|然后|接着|再用|最后",
    re.I,
)
_ALSO = re.compile(r"\b(?:and|plus)\b|[与和及、]", re.I)
_FORK = re.compile(r"\b(?:independently|both|in parallel|separately)\b|分别|同时|独立|各自", re.I)
_JOIN = re.compile(
    r"\b(?:assemble|combine|merge|consolidate|join)\b[^.!?\n]{0,100}\b(?:in|into|to|as)\b|"
    r"(?:一起|共同|合并|合成|汇总)[^。！？\n]{0,30}(?:成|进|到|为)",
    re.I,
)


def _same_artifact(gap: str) -> bool:
    """A local noun repeated as the input of the next operation."""
    parts = re.split(r"[,，;；。.!?！？\n]", gap)
    if len(parts) != 2 or _ALSO.search(gap):
        return False
    name, clause = (s.strip() for s in parts)
    return bool(
        2 <= len(name) <= 32
        and re.fullmatch(r"[\w -]+", name)
        and re.search(r"(?<![a-z])" + re.escape(name) + r"(?![a-z])", clause, re.I)
        and re.search(
            r"\b(?:convert|make|use|insert|export|combine|turn|merge)\b|生成|放进|合入|转成|制作|转为|导出|汇总|合并",
            clause,
            re.I,
        )
    )


def parallel_peer(goal: str, formats: tuple[str, ...], missing: str) -> str | None:
    """Only inherit an input for an explicitly parallel product, never a new source."""
    words = list(_FORMAT.finditer(goal))
    if len(words) != len(formats) or file_formats(goal) != formats or missing not in formats:
        return None
    i = formats.index(missing)
    if i < 2:
        return None
    gap = goal[words[i - 1].end() : words[i].start()]
    earlier = goal[words[i - 2].end() : words[i - 1].start()]
    if not re.search(
        r"\b(?:make|produce|create|build|generate)\b|生成|做|制作|创建", earlier, re.I
    ):
        return None
    if not re.fullmatch(
        r"(?:\s+[a-z-]+){0,4}\s+and\s+(?:an?\s+)?(?:independent|parallel)\s+"
        r"|[\s\w-]{0,20}(?:与|及|和)(?:一[份个张])?(?:独立的?|并列的?)\s*",
        gap,
        re.I,
    ):
        return None
    return formats[i - 1]


def shared_references(goal: str, formats: tuple[str, ...]) -> dict[str, str]:
    """Resolve literal 'from the same / original <noun>' references to a unique earlier role."""
    words = list(_FORMAT.finditer(goal))
    if len(words) != len(formats) or file_formats(goal) != formats:
        return {}
    known: dict[str, list[str]] = {}
    refs: dict[str, str] = {}
    # Keep references to a named original distinct from later derivatives.
    # Require one occurrence per type and a unique, complete earlier title.
    if re.search(r"(?:原始|最初|最早)", goal):
        from .computer_plan_stages import Mention, _role

        roles: list[str] = []
        for i, kind in enumerate(formats):
            start = words[i - 1].end() if i else 0
            stop = words[i + 1].start() if i + 1 < len(words) else len(goal)
            note = Mention(kind, goal[start : words[i].start()], goal[words[i].end() : stop])
            m = re.search(
                r"(?:^|[，。；,;])\s*(?:再|只|仅)?(?:用|根据|将|把|从)(?:原始|最初|最早)的?"
                r"([\u3400-\u9fff]{2,18}?)(?:汇总|合并|另存|导出|转换|整理|制作|生成)(?:为|成)?(?:[一1][份幅个张])?\s*$",
                note.before,
            )
            if m and roles.count(m[1]) == 1 and m[1] not in ("文件", "记录", "表格", "数据"):
                refs[kind] = formats[roles.index(m[1])]
            roles.append(_role(note))
    for i, kind in enumerate(formats):
        end = words[i + 1].start() if i + 1 < len(words) else len(goal)
        context = goal[words[i].end() : end].strip().casefold()
        noun = re.split(
            r"[,，。.;；!?！？\n]|\b(?:and|or|from|using|in|of|to|with|for|by|that)\b|[与和及、]",
            context,
            maxsplit=1,
        )[0].strip()
        match = re.match(
            r"(?:[a-z-]+\s+){0,3}(?:from|of|using)\s+(?:(?:that|the)\s+)?same\s+([a-z][a-z -]{0,40})",
            context,
        )
        if match:
            role = re.split(r"\b(?:and|or|with|for|then)\b", match[1], maxsplit=1)[0].strip()
            candidates = known.get(role, [])
            if len(candidates) == 1:
                refs[kind] = candidates[0]
        if re.fullmatch(r"[a-z][a-z -]{1,39}", noun):
            known.setdefault(noun, []).append(kind)
    return refs


def explicit_links(goal: str, formats: tuple[str, ...]) -> dict[str, list[str]] | None:
    """A complete set of local constraints, or no override at all.

    Do not project type-level links onto repeated mentions. This only covers
    a chain with evidence at every step, a single merge or a fork
    with an unambiguous reference to one branch.
    """
    words = list(_FORMAT.finditer(goal))
    if len(words) != len(formats) or len(words) < 3 or file_formats(goal) != formats:
        return None
    gaps = [goal[left.end() : right.start()] for left, right in zip(words, words[1:], strict=False)]
    if any(len(s) > 140 for s in gaps):
        return None
    backwards = [
        bool(
            _BACKWARD.search(s)
            or re.search(
                r"(?:中(?:要|需|需要)?(?:插入|包含|附上)|(?:根据|依据|来自|源于))\s*(?:一|两|[1-9])[份个张套]\s*(?:新建的?|新做的?)?\s*$",
                s,
            )
        )
        and not _ALSO.search(s)
        and not _NEXT_STEP.search(s)
        for s in gaps
    ]
    if all(backwards):
        reverse = formats[::-1]
        return {k: [reverse[i - 1]] if i else [] for i, k in enumerate(reverse)}
    if all(_same_artifact(s) for s in gaps) and _JOIN.search(gaps[-1]):
        return {k: [formats[i - 1]] if i else [] for i, k in enumerate(formats)}
    a, b, c, *tail = formats
    # "Make D using B and C. Both are produced from the same A."
    # The two middle roles must be peers. Coordination alone does not
    # imply common parents, and a common input is not an input of D.
    if (
        len(tail) == 1
        and backwards[0]
        and _ALSO.search(gaps[1])
        and not _NEXT_STEP.search(gaps[1])
        and not _BACKWARD.search(gaps[1])
        and not re.search(
            r"\b(?:make|convert|into|to|create|generate|export)\b|制作|做成|转成|生成",
            gaps[1],
            re.I,
        )
        and re.search(
            r"\b(?:both|independently|separately)\b[^.!?;]{0,52}\b(?:from|using|based on) (?:the )?same (?:new )?$"
            r"|(?:二者|都|均|各自|分别)(?:是|要|需)?(?:依据|基于|来自|用|从|根据)同一[份张个套]?(?:新[做建写]的?)?\s*$",
            gaps[2],
            re.I,
        )
    ):
        root = tail[0]
        return {root: [], b: [root], c: [root], a: [b, c]}
    if (
        _ALSO.search(gaps[0])
        and _JOIN.search(gaps[1])
        and not tail
        and not _BACKWARD.search(gaps[0])
    ):
        return {a: [], b: [], c: [a, b]}
    paired = _FORK.search(gaps[0]) or re.search(
        r"(?:从|据|用|依据|根据)(?:[\u4e00-\u9fff]{1,12})(?:生成|导出|制作|创建|写|做)(?:一[份张个套])?\s*$"
        r"|\b(?:from|using) (?:it|that|this)(?:,)? (?:create|produce|generate|prepare|make|build|write) (?:a|an) $",
        gaps[0],
        re.I,
    )
    if (
        not paired
        or not _ALSO.search(gaps[1])
        or _JOIN.search(gaps[1])
        or _BACKWARD.search(gaps[1])
        or _NEXT_STEP.search(gaps[1])
    ):
        return None
    if re.search(
        r"(?:\b(?:then|export|merge|convert|to|into|based|using|from)\b|之后|再|转为|生成|导出|转成|最后|作为|根据)",
        gaps[1],
        re.I,
    ):
        return None
    if not tail:
        return {a: [], b: [a], c: [a]}
    if len(tail) == 1:
        # A direct join of the two parallel results excludes their common ancestor.
        if re.search(
            r"(?:这两[个件份项]|上述两[个件份项]|二者)[^,，。；、]{0,20}(?:合并|一起|共同|汇总)"
            r"|\b(?:combine|merge|use)\s+(?:these|the)\s+(?:two|both)\s+(?:outputs|files|results)\b",
            gaps[2],
            re.I,
        ) and not _ALSO.search(gaps[2]):
            return {a: [], b: [a], c: [a], tail[0]: [b, c]}
        # The format-independent noun ("notes", "outline", etc.) must recur
        # literally in the final clause and refer to exactly one branch.
        noun = _ALSO.split(gaps[1], maxsplit=1)[0].strip()
        rest = re.split(r"[,，;；。.!?！？\n]", gaps[2], maxsplit=1)
        if len(rest) != 2:
            return None
        refs = [
            kind
            for kind, name in ((b, noun), (c, rest[0].strip()))
            if 2 <= len(name) <= 32
            and re.search(r"(?<![a-z])" + re.escape(name) + r"(?![a-z])", rest[1], re.I)
        ]
        if len(refs) == 1:
            return {a: [], b: [a], c: [a], tail[0]: refs}
    return None
