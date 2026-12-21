"""Explicit item names and conversion steps in an editable file proposal."""

from __future__ import annotations

import re

from runtime.execution.misc.desktop_request import MAX_DESKTOP_FILES

from .computer_plan_terms import _FORMAT, _NUMERAL, ALIASES, _number, item_labels

_OPTIONAL = re.compile(
    r"\b(?:or|not|except|skip|exclude|instead|other|only|possibly|existing|separate(?:ly)? from)\b"
    r"|或者|或是|任选|不要|不用|跳过|仅用|只用|已有|排除|除外",
    re.I,
)
_EN_ITEM = re.compile(r"[a-z][a-z-]{1,19}(?: +[a-z][a-z-]{1,14})?", re.I | re.ASCII)
_BAD_ITEM = re.compile(
    r"\b(?:and|or|the|an?|for|from|to|each|both|per|then|of|separate|this|new$|source|files?|"
    r"send|delete|use|create|save|run|remove|download|install|upload|change|execute|convert|"
    r"open|combine|generate|merge|overwrite|update|move|export|write|make)\b"
    r"|分别|准备|发送|下载|上传|生成|创建|整理|合并|然后|再把|再将|删除|新建|各自|每个|另外|其中|[与及或、和]",
    re.I,
)
_ZH_COUNT = r"(?P<n>两|[二三四五六七八九十]|十一|十二|[2-9]|1[0-2])\s*(?P<unit>[份个张篇套])"
_ZH_START = r"(?:请|先|请先)?(?:分别)?(?:生成|做|写|编写|整理|创建|准备|需要|制作|新建|导出)"
_EN_START = re.compile(
    rf"(?:Please +)?(?:create|write|prepare|make|draft|produce|generate) +(?:a +set +of +)?(?P<n>{_NUMERAL}|[2-9]|1[0-2]|separate)(?: +separate)?",
    re.I,
)


def _english(start: str, end: str) -> list[str]:
    count = _EN_START.fullmatch(start)
    if not count:
        return []
    labels = re.fullmatch(
        r"(?:files|workbooks|documents|notes|images|photos|reports)(?: +(named|called|for) +| *, *)(.+)",
        end,
        re.I,
    )
    if not labels or not re.search(r" +and +", labels[2], re.I):
        return []
    items = re.split(r", *(?:and +)?| +and +", labels[2], flags=re.I)
    if count[1].casefold() == "separate":
        # Without a cardinal number, do not split an ordinary noun phrase
        # like "sales and marketing". Require a list of proper labels.
        if not labels[1] or not all(item.istitle() for item in items):
            return []
    elif _number(count[1]) != len(items):
        return []
    if not labels[1]:
        # An apposition needs one article per item. A following instruction
        # or a second type of file must not become another subject.
        if not all(re.match(r"an? +", item, re.I) for item in items):
            return []
        items = [re.sub(r"^an? +", "", item, flags=re.I) for item in items]
    return items if all(_EN_ITEM.fullmatch(item) for item in items) else []


def _chinese(start: str, end: str) -> list[str]:
    found = re.fullmatch(_ZH_START + r"(?P<body>[\u3400-\u9fff、]{0,72}?)" + _ZH_COUNT, start)
    if not found:
        return []
    if found["body"] and not end:
        body = found["body"]
    elif not found["body"] and (
        names := re.fullmatch(r"[,，] *(?:分别[是为]|依次[为是]|名为) *(.+)", end)
    ):
        body = names[1]
    elif not found["body"] and end.startswith(("，", ",")):
        items = re.split(r"[,，] *", end[1:].strip())
        if not all(v.startswith("一" + found["unit"]) for v in items):
            return []
        body = "、".join(v[2:] for v in items)
    else:
        return []
    parts = re.split("[、和与]", body)
    if len(parts) != _number(found["n"]) or not all(
        re.fullmatch(r"[\u3400-\u9fff]{2,14}", s) for s in parts
    ):
        return []
    return parts


def named_sources(goal: str) -> dict[str, list[str]]:
    """Only the first explicit creation sentence can define a source list."""
    first = re.split(r"[。；;！!\n]|\.(?=\s|$)", goal.strip(), maxsplit=1)[0].strip()
    if len(first) > 160 or _OPTIONAL.search(first):
        return {}
    tokens = list(_FORMAT.finditer(first))
    if len(tokens) != 1:
        return {}
    token = tokens[0]
    kind = ALIASES.get(token[1].upper(), token[1].upper())
    left, right = first[: token.start()].strip(), first[token.end() :].strip()
    items = _english(left, right) if first.isascii() else _chinese(left, right)
    if not 2 <= len(items) <= MAX_DESKTOP_FILES or len({s.casefold() for s in items}) != len(items):
        return {}
    if any(
        _BAD_ITEM.search(s)
        or _FORMAT.search(s)
        or (s.casefold().startswith("new ") and not s.istitle())
        for s in items
    ):
        return {}
    return {kind: items}


def model_goal(goal: str, formats: tuple[str, ...]) -> tuple[str, int]:
    """Resolve one pronoun after an explicit list; leave every routing choice open."""
    if len(formats) < 2 or _OPTIONAL.search(goal):
        return goal, 0
    first, sep, tail = goal.partition("。") if "。" in goal else goal.partition(".")
    if not sep or not tail.strip() or len(first) > 160 or re.search(r"[！!;；\r\n。\.]", first):
        return goal, 0
    headings = list(_FORMAT.finditer(first))
    if len(headings) != 1 or re.search(r"[/\\@]|\w\.\w", goal):
        return goal, 0
    labels = named_sources(goal)
    if not labels:
        # Existing "one per" rules also accept some leading context. Only
        # shorten a standalone creation, never a clause with other tasks.
        labels = item_labels(first)
        before = first[: headings[0].start()].strip()
        if re.search(
            r"[,;] *(?:then|use|make|convert|merge|combine|generate|create|export|build|save)\b",
            first,
            re.I,
        ) or not (
            re.fullmatch(r"(?:create|prepare|make) +(?:one|an?)", before, re.I)
            or not first[headings[0].end() :].strip()
            and re.fullmatch(
                r"(?:请)?(?:为|给)?[\u3400-\u9fff、]+各(?:做|生成|制作|准备)一份", before
            )
        ):
            return goal, 0
    kind = formats[0]
    if (
        set(labels) != {kind}
        or any(_BAD_ITEM.search(x) or x not in first for x in labels[kind])
        or any(x.casefold() in tail.casefold() for x in labels[kind])
    ):
        return goal, 0
    # Expand only the first direct reference. Later "each" may refer to
    # an intermediate, and a literal group or named item may not be elided.
    count = len(labels[kind])
    tail = tail.strip()
    english = re.match(
        r"(?:Convert|Turn|Export|Save|Transform|Render) +(?P<item>each(?: one)?)(?= +(?:to|into|as)\b)",
        tail,
        re.I,
    )
    chinese = re.match(
        r"(?:把|将)?(?P<item>每一?[个张份](?:图|工作簿)?)(?=(?:各|分别|单独|都)?(?:转成|转为|做成|转换|导出|另存))",
        tail,
    )
    if chinese and (
        "工作簿" in chinese["item"]
        and kind != "XLSX"
        or "图" in chinese["item"]
        and kind not in {"JPG", "JPEG", "PNG"}
    ):
        return goal, 0
    if english:
        a, b = english.span("item")
        text = f"Create {count} {kind} files. " + tail[:a] + f"each {kind} file" + tail[b:]
    elif chinese:
        a, b = chinese.span("item")
        text = f"创建 {count} 份 {kind}。 " + tail[:a] + f"每份 {kind} " + tail[b:]
    else:
        return goal, 0
    return re.sub(r"(。|\.(?=\s|$)) *", r"\1\n", text).strip(), count


_REF_EN = re.compile(
    rf"\b(?P<n>both|all (?:[2-9]|{_NUMERAL})) +(?P<version>original|converted) +(?P<kind>[a-z]+) +files\b",
    re.I | re.ASCII,
)
_REF_ZH = re.compile(
    r"(?P<version>原始|转换后)的?(?P<n>[二两三四五六七八九十2-9])份\s*(?P<kind>[a-zA-Z]+)\s*文件"
)


def final_group(prompt: str, formats: tuple[str, ...], size: int) -> str:
    """Check an explicit source reference for the single final output.

    A group described as original/converted must be one already introduced,
    with the same type and count. Do not manufacture a second such group.
    """
    if len(formats) != 3 or size < 2 or size * 2 + 1 > MAX_DESKTOP_FILES:
        return ""
    first, mid, end = formats
    words = list(_FORMAT.finditer(prompt))
    kinds = [ALIASES.get(t[1].upper(), t[1].upper()) for t in words]
    # Only called with the initial 'each' resolved to a typed group.
    if kinds[:3] != [first, first, mid] or len(words) not in (4, 5):
        return ""
    tail = prompt[words[2].end() :].strip()

    # Both "each file to two ..." and "each ... except ..." invalidate
    # one-to-one expansion, even when the last step is unambiguous.
    gap = prompt[words[1].end() : words[2].start()].strip()
    if not re.fullmatch(
        r"file +(to|into|as)(?: +(?:a|an|one|its own)(?: +separate)?)?"
        r"|(?:各|分别|单独|都)?(?:转成|转为|做成|转换为|导出成|导出为|另存为)(?:一[份张个])?(?:同名)?",
        gap,
        re.I,
    ):
        return ""
    if re.search(
        r"\b(?:and|plus|another|each|extra|new|separate|independent|also|other|additional)\b"
        r"|独立|另[一有做]|同时|单独|各自|分别|每份|以及|[和与及]",
        tail,
        re.I,
    ):
        return ""
    # A counted noun can refer back to an exported group, but it cannot
    # introduce a new format or denote both sources and conversions.
    if len(words) == 4:
        claim = re.fullmatch(
            r"[,，。；\s]*(?:最后|再)?(?:列出|汇总|合并|整理)(?:这|上述)([两二三四五六七八九十2-9])份"
            r"(打印件|打印稿|工作簿|幻灯片|演示稿)[,，\s]*(?:生成|做成|创建|写成)一份\s*"
            + re.escape(words[-1][0])
            + r"\s*[\u3400-\u9fff]{2,14}。?",
            tail,
        )
        if not claim:
            return ""
        role = {
            "打印件": "PDF",
            "打印稿": "PDF",
            "工作簿": "XLSX",
            "幻灯片": "PPTX",
            "演示稿": "PPTX",
        }
        if role[claim[2]] != mid:
            return ""
        if _number(claim[1]) != size:
            raise ValueError("inconsistent_group_reference")
        return mid
    if kinds[3:].count(end) != 1:
        return ""
    body = tail.splitlines()
    if len(body) != 2 or not re.fullmatch(
        r"(?:file|workbook|document|image)? *(?:(?:with|under|using) the (?:same|original) (?:name|stem)|retaining its name)?\."
        r"|(?:文件|图片|工作簿|文稿)?。",
        body[0].strip(),
        re.I,
    ):
        return ""
    line = body[-1].strip()
    m = _REF_EN.search(line) or _REF_ZH.search(line)
    if not m:
        return ""
    upper = m["kind"].upper()
    source = ALIASES.get(upper, upper)
    n = m["n"].lower()
    declared = 2 if n == "both" else _number(n.removeprefix("all "))
    version = first if m["version"].lower() in ("original", "原始") else mid
    remaining = line[: m.start()] + "@" + line[m.end() :]
    noun = re.escape(next(t[0] for t, k in zip(words, kinds, strict=True) if k == end))
    output = rf"(?:a|an|one|a single) +{noun}\b(?: +[a-z-]+){{0,3}}"
    english = rf"(?:(?:combine|merge|put|place|join) +@ +(?:into|in) +{output}|use +@ +to +(?:write|make|build|create|prepare|produce) +{output}|(?:create|make|write|produce|prepare) +{output} +from +@)\.?"
    chinese = rf"(?:最后|再)?(?:将|把|用|根据|依据)@\s*(?:合并|汇总|写|制作|做|整理|生成|放入)(?:到|成|为)?一[份个张]\s*{noun}\s*[\u3400-\u9fff]{{2,14}}。?"
    if not re.fullmatch(english, remaining, re.I | re.ASCII) and not re.fullmatch(
        chinese, remaining
    ):
        return ""
    if declared != size or source != version:
        raise ValueError("inconsistent_group_reference")
    return source
