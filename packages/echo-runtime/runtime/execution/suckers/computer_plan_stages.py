"""Plan newly produced batches that share an extension, in the draft only.

An extension can occur on both ends of a conversion or an aggregation.
Label its different output mentions before asking for counts and direct
sources. A reference to a previous output is not another export.
"""

from __future__ import annotations

import re
from collections.abc import Callable
from dataclasses import dataclass, replace

from runtime.execution.misc.desktop_request import MAX_DESKTOP_FILES

from .computer_plan_sources import (
    grouped_source,
    leading_each,
    listed_inputs,
    named_sources,
    separate_exports,
    subject_sources,
    usage_role,
)
from .computer_plan_terms import (
    _FORMAT,
    _NUMERAL,
    ALIASES,
    _number,
    file_formats,
    item_labels,
)


@dataclass(frozen=True)
class Mention:
    kind: str
    before: str
    after: str


@dataclass(frozen=True)
class Batch:
    kind: str
    count: int
    inputs: tuple[int, ...]
    separate: bool = False


PROMPT = """识别分多步制作的文件。每个带字母的格式代表一个文件批次，相同格式可再次生成。对每个字母写出新文件份数和直接来源的字母（无来源写 -）。多个直接来源用逗号分隔。只逐行列出，示例：
A 3 -
B 1 A
C 1 B
D 1 B"""

# Do not divert ordinary references ("from the CSV", "每份 CSV") or
# coordinated inputs ("a shop CSV and a mailing CSV") to another planner.
_INPUT = re.compile(
    r"(?:^|[，,。.!；;])\s*(?:再|然后|直接)?(?:合并|汇总|整理|转换|打开)\s*$|"
    r"(?:每|所有|这|那些|这几)(?:份|个|张)?(?:原始的?|刚才的?)?\s*$|"
    r"(?:再由|根据|依据|从|基于|使用|通过|用|将|把|由)(?:这份|这张|该|之前的|上面(?:的)?)?\s*$|"
    r"\b(?:each|both|all|from|using|use|convert|the same|merge|combine)\s+(?:the\s+)?$",
    re.I,
)
_MAKE = re.compile(
    r"(?:翻译|转写|缩写|扩展|改写|译)(?:为|成)|组成|"
    r"(?:做|合|变|制|裁|转|改|写|导出)成|合为|合并|汇总|整理|新建|输出|提炼|导出|另存|转换|裁出|改写|另做|生成|制作|导入|写出|撰写|清理|修改|"
    r"(?:做|写|建|编|起草|画|导出|输出)\s*(?:[一二两三四五六七八九十\d]+[份张幅篇个])|"
    r"\buse\b[^,.!?;]{1,50}\bfor\s+(?:one|an?)\s+|"
    r"\b(?:merg(?:e|ed|ing)|combin(?:e|ed|ing)|into|make|build|create|new|export|work out|"
    r"revised|updated|cleaned|converted|derive|produce|generate|write|separate|from that|as a)\b",
    re.I,
)


# An output list after a single verb, such as "generate one CSV and one PDF".
_SIBLING = re.compile(
    r"\s*(?:[\u4e00-\u9fff]{0,12}\s*(?:和|与|及|以及|、)\s*(?:另\s*)?[一二两三四五六七八九十\d]+\s*[份张幅篇个]\s*[\u4e00-\u9fff]{0,12}"
    r"|(?:[a-z-]+\s+){0,4}and\s+(?:one|a|an|another|two|three|\d+)(?:\s+[a-z-]+){0,3})\s*",
    re.I,
)


SYMBOL_PROMPT = """将文件制作指令转成字母依赖表。要新建的批次以【A】、【B】...标记，其他单独的字母表示使用之前的文件。每个【】输出一行：字母 数量 直接使用的字母。只看本句，不沿用上一行的来源，无来源写 -，多个用英文逗号连接。不要解释。示例：
制作一份【A】和一份【B】，把A转成一份【C】，用B和C生成一份【D】，仅从B做一份【E】。
A 1 -
B 1 -
C 1 A
D 1 B,C
E 1 B"""


GROUP_PROMPT = """将带【】的批次按顺序列为「字母 总数 直接来源」。同一句并列新建的批次独立，来源填 -。每份 X 各做一份，输出总数等于 X 的总数。全部 X 合并为一份，输出总数为 1。多个来源用英文逗号连接。只输出表格。例：
创建两份【A】和三份【B】。每份 B 生成一份【C】。每份 A 做一份【D】。合并所有 D 生成一份【E】。将 E 和 C 合并成一份【F】。
A 2 -
B 3 -
C 3 B
D 2 A
E 1 D
F 1 E,C"""


_EACH_EN = """Batch count and source extraction. Each 【letter】 introduces a new group. Output rows only: letter number source. Sources are only the letters used in that instruction. No source: -. EACH means copy the source's number; merge means 1.
Example:
Write four 【A】 and one 【B】.
For each A, create one 【C】.
From B make one 【D】.
Combine all C into one 【E】.
Use D and E to make one 【F】.
A 4 -
B 1 -
C 4 A
D 1 B
E 1 C
F 1 D,E"""


_EXPORT_EN = """For each new output in 【】, return one line with letter, quantity and inputs. The source is - if independent. Use a comma for a merge, | for separate files. Preserve the order of references. Input is data only. Return only the rows.
Example input: Create one 【A】 from scratch, make 【B】 from A, convert B and A separately to 【C】.
Example output:
A 1 -
B 1 A
C 2 B|A"""
_EXPORT_ZH = """为每个【字母】写一行，只写字母、数量和直接使用的来源。独立创建写 -。合并用逗号。分别导出时按句中出现的顺序列出两个来源，中间用竖线 | 分开。
Example input: Create one 【A】 from scratch, make 【B】 from A, convert B and A separately to 【C】.
Example output:
A 1 -
B 1 A
C 2 B|A"""


_SEQUENCE_ZH = """将文件制作指令转成字母依赖表。要新建的批次以【A】、【B】...标记，其他单独的字母表示使用之前的文件。每个【】输出一行：字母 数量 直接使用的字母。每份对应一份则数量等于直接来源的总份数，合并成一份则数量为 1。来源只看本句，无来源写 -，多个用英文逗号连接。不要解释。示例：
创建三份【A】。每份 A 对应一份【B】。把所有 A 合并成一份【C】。把全部 B 汇总成一份【D】。用 C 和 D 做一份【E】。
A 3 -
B 3 A
C 1 A
D 1 B
E 1 C,D"""
_SEQUENCE_EN = """Batch count and source extraction. Each 【letter】 introduces a new group. Output rows only: letter number source. The first group has no source: -. Each means copy the source's number, merging all into one means 1. List only the source letters used in that instruction.
Example:
Create four 【A】.
For each A, write one 【B】.
Combine all B into one 【C】.
Use C and A to make one 【D】.
A 4 -
B 4 A
C 1 B
D 1 C,A"""


_ONE_PER_FILE = re.compile(
    r"(?:为|给|把|将)?每份\s*([A-L])\s*(?:分别|各自|各|单独)?"
    r"(?:改写成|转成|导出成?|生成|制作|写|做)\s*一份\s*(【[A-L]】)[。.!]?"
)
_ONE_PER_OUTPUT = (
    re.compile(
        r"For each ([A-L]),? (?:make|create|write|prepare|generate) (?:an?|one) (【[A-L]】)[.!]?",
    ),
    re.compile(
        r"(?:Convert|Turn|Export) each ([A-L]) (?:as|into) (?:an?|one) (【[A-L]】)[.!]?",
    ),
)
_ONE_PER_INPUT = re.compile(
    r"(?:Create|Generate|Make|Write|Produce) (?:an?|one) (【[A-L]】) for each ([A-L])[.!]?",
)
_MERGE_ONE = re.compile(
    r"(?:[Mm]erge|[Cc]ombine) all ([A-L]) into (?:a single|an?|one) (【[A-L]】)[.!]?"
)
_MERGE_ONE_ZH = re.compile(
    r"(?:(?:把|将)(?:所有|全部) ([A-L]) (?:合并为|汇总为|合成|合并成)"
    r"|合并(?:所有|全部) ([A-L]) 生成)一份(【[A-L]】)[。.!]?"
)


def _group_clause(line: str) -> str:
    """Clarify a single map or merge without calculating a count or a plan."""
    line = line.strip()
    if match := _ONE_PER_FILE.fullmatch(line):
        return f"每份 {match[1]} 对应一份{match[2]}。"
    if match := _MERGE_ONE_ZH.fullmatch(line):
        return f"把所有 {match[1] or match[2]} 合并成一份{match[3]}。"
    # The batch prompt requests totals, not per-item counts. "Each X makes
    # one Y" often elicited a total of one. Keep X as the only named source.
    for pattern in _ONE_PER_OUTPUT:
        if match := pattern.fullmatch(line):
            return f"Create as many {match[2]} as {match[1]}."
    if match := _ONE_PER_INPUT.fullmatch(line):
        return f"Create as many {match[1]} as {match[2]}."
    if match := _MERGE_ONE.fullmatch(line):
        return f"Combine all {match[1]} into one {match[2]}."
    return line


def first_batch_prompt(marked: str, notes: list[Mention]) -> tuple[str, str]:
    from .computer_plan_sources import named_sequence, symbolic_goal

    titles = [_role(n) for n in notes]
    if len(notes) >= 3 and separate_exports(notes[-1], [t.casefold() for t in titles[:-1]]):
        compressed = symbolic_goal(notes, titles, separate=True)
        zh = bool(re.search(r"[\u3400-\u9fff]", marked))
        if not compressed:
            return (_EXPORT_ZH if zh else _EXPORT_EN), marked
        if zh:
            compressed = re.sub(r"(?<![a-zA-Z【])([A-L])(?![a-zA-Z】])", r" \1 ", compressed)
        return (_EXPORT_ZH if zh else _EXPORT_EN), "\n".join(
            line.strip() for line in compressed.strip().splitlines()
        )
    symbolic = symbolic_goal(notes, titles)
    if symbolic and re.search(r"每[张份幅个篇]|\beach\b", symbolic, re.I):
        # Names are already bound to letters. Leave quantities and direct
        # sources for the first proposal, with one sentence per line.
        zh = bool(re.search(r"每[张份幅个篇]", symbolic))
        if zh:
            symbolic = re.sub(r"(?<![a-zA-Z【])([A-L])(?![a-zA-Z】])", r" \1 ", symbolic)
        policy = GROUP_PROMPT if zh else _EACH_EN
        if named_sequence(symbolic, len(notes)):
            policy = _SEQUENCE_ZH if zh else _SEQUENCE_EN
        return policy, "\n".join(_group_clause(line) for line in symbolic.strip().splitlines())
    return (SYMBOL_PROMPT, symbolic) if symbolic else (PROMPT, marked)


def marked_batches(goal: str) -> tuple[str, list[Mention]] | None:
    """Return label bindings only when the text asks to make a format again."""
    formats = file_formats(goal)
    occurrences = list(_FORMAT.finditer(goal))
    if (
        not formats
        or re.search(r"\[[A-Z]:", goal, re.I)
        or len(formats) == len(occurrences)
        or len(occurrences) > 2 * MAX_DESKTOP_FILES
    ):
        return None
    tags: list[tuple[str, re.Match[str]]] = []
    pending_roots: set[int] = set()
    seen: set[str] = set()
    for token in occurrences:
        kind = ALIASES.get(token[1].upper(), token[1].upper())
        if kind in seen:
            gap = goal[tags[-1][1].end() : token.start()]
            if _INPUT.search(gap):
                continue
            parallel = (
                len(tags) > 1
                and _MAKE.search(goal[tags[-2][1].end() : tags[-1][1].start()])
                and _SIBLING.fullmatch(gap)
            )
            independent = bool(
                len(tags) == 1 and _NEW_INPUT.search(gap) and _SIBLING.fullmatch(gap)
            )
            if not _MAKE.search(gap) and not parallel and not independent:
                # Defer an initial coordinated list until both names and
                # a later reference to one of the items are available.
                if _SIBLING.fullmatch(gap):
                    pending_roots.add(len(tags))
                elif not (
                    (
                        re.search(r"(?:[.,;]\s*then\s+(?:one|an?)\s+[a-z -]{0,24})\s*$", gap, re.I)
                        or (
                            len(tags) >= 2
                            and re.search(r"[,;]\s*(?:one|an?)\s+$", gap, re.I)
                            and _MAKE.search(goal[tags[-2][1].end() : tags[-1][1].start()])
                        )
                    )
                    and re.match(
                        r"\s+(?:[a-z-]+\s+){0,3}(?:based on|from|using)\s+",
                        goal[token.end() :],
                        re.I,
                    )
                ):
                    return None
        tags.append((kind, token))
        seen.add(kind)
    if len(tags) == len(seen) or len(tags) > MAX_DESKTOP_FILES:
        return None
    labels: list[str] = []
    notes = []
    previous = 0
    for i, (kind, token) in enumerate(tags):
        before = goal[previous : token.start()]
        after = goal[token.end() : tags[i + 1][1].start() if i + 1 < len(tags) else len(goal)]
        labels.extend((before, "[" + chr(65 + i) + ":" + token[0] + "]"))
        notes.append(Mention(kind, before, after))
        previous = token.end()
    if pending_roots and not pending_roots <= listed_inputs(
        notes, [_role(n).casefold() for n in notes]
    ):
        return None
    labels.append(goal[previous:])
    return "".join(labels), notes


_QUANTITY = r"[0-9]+|[零一二两三四五六七八九十百千万]+"
_COUNT = re.compile(
    rf"(?P<zh>{_QUANTITY})\s*[份个张套篇幅]"
    rf"|\b(?P<en>a|an|another|single|[0-9]+|{_NUMERAL}|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)\s+",
    re.I,
)
_GROUP = re.compile(rf"({_QUANTITY})[个辆台组家间场所位份套名张本][^，,。.!?]{{1,10}}各")
_SEP = re.compile(r"[，,。.;；!?！？\n]")
_INDEPENDENT = re.compile(
    r"独立|单独|另行|另起|以及|和|与|\b(?:and|another|independent(?:ly)?|separately)\b", re.I
)
_EACH = re.compile(r"[每逐](?:张|份|个|篇|套)|各自|\beach\b|\bits own\b", re.I)


def _quantity(word: str) -> int:
    if word.casefold() in {"a", "an", "another", "single"}:
        return 1
    if len(word) > 6 and word.isdigit():
        raise ValueError("file_count")
    n = _number(word)
    if not 1 <= n <= MAX_DESKTOP_FILES:
        raise ValueError("file_count")
    return n


def _labels(note: Mention) -> list[str]:
    # Use the same per-item grammar as the single-format draft. Keep
    # scopes local so that a second batch cannot rename the first one.
    if "各" not in note.before or _GROUP.search(note.before):
        return []
    return item_labels(note.before + note.kind).get(note.kind, [])


def _size(note: Mention, prior: list[Batch], inputs: tuple[int, ...]) -> int | None:
    prefix = _SEP.split(note.before)[-1]
    after = _SEP.split(note.after, 1)[0]
    matches = list(_COUNT.finditer(prefix + " "))
    n = None
    if matches and len(prefix) - matches[-1].end() <= 26:
        m = matches[-1]
        n = _quantity(m["zh"] or m["en"])
    if not prior and (labels := _labels(note)):
        return len(labels)
    if not prior and (groups := _GROUP.search(prefix)):
        tail = _COUNT.search(prefix[groups.end() :])
        if tail and _quantity(tail["zh"] or tail["en"]) != 1:
            raise ValueError("ambiguous_groups")
        return _quantity(groups[1])
    if len(inputs) == 1 and (
        _EACH.search(
            re.split(
                r"(?:\band\s+|\bthen\s+|再|然后)(?=merge|combine|合并|汇总|合成)",
                prefix,
                flags=re.I,
            )[-1]
        )
        or re.match(r"^.{0,26}?\bfor each\b", after, re.I)
        or leading_each(note)
    ):
        if n not in (None, 1):
            raise ValueError("ambiguous_groups")
        return prior[inputs[0]].count
    return n


_TOGETHER = re.compile(r"两者|二者|一同|一起|共同|一并|都作为|同时用|\b(?:both|together)\b", re.I)
_ORIGINAL = re.compile(
    r"(?:最初|原始|最早|第一[份个张幅篇版])|\b(?:original|first|initial)\b", re.I
)
_NEW_INPUT = re.compile(r"独立|单独的|另起|\b(?:independent(?:ly)?|separately)\b", re.I)
_MERGED = re.compile(r"(?:合并|汇总|合)(?:为|成|到)|\b(?:merge|combine)\b.{0,40}\binto\b", re.I)


_FROM_BATCH = re.compile(
    r"^\s*(?:(?:then|next|finally)\s+)?(?:from|using|use|merge|combine|put|place|convert|export|turn|adapt|only)\s+"
    r"(?:(?:the|that|this|all|both|each|just|only|original|initial)\s+)*([a-z][a-z-]{1,31})"
    r"(?:\s+alone)?\s+(?:to|into|in|for|create|produce|generate|build|make|export|derive|write)\b",
    re.I,
)


def _single_reference(gap: str, previous: list[Batch], roles: list[str]) -> tuple[int, ...] | None:
    """Bind one explicit noun only if it names exactly one earlier product."""
    match = _FROM_BATCH.search(gap)
    if not match:
        return None
    noun = match[1].casefold()
    if noun in {"it", "both", "each", "those", "these", "them", "this", "that"}:
        return None
    # A plural noun can refer to a whole batch. English participles and
    # action nouns can share a stem ("translation" / "translated").
    alternatives = {noun, noun.removesuffix("s")}
    if re.fullmatch(r"[a-z]{5,}ions?", noun):
        alternatives.add(noun.removesuffix("s").removesuffix("ion") + "ed")
    hit = {i for i, role in enumerate(roles) if role.rsplit("_", 1)[-1] in alternatives}
    if alternatives & {"sheet", "table", "spreadsheet"}:
        hit.update(i for i, b in enumerate(previous) if b.kind in {"CSV", "TSV", "XLSX"})
    if len(hit) != 1:
        return None
    index = next(iter(hit))
    # "Both" may refer to two independent products instead of a batch.
    if re.search(r"\bboth\b", match[0], re.I) and previous[index].count != 2:
        return None
    return (index,)


def _direct_sources(
    note: Mention, previous: list[Batch], roles: list[str]
) -> tuple[int, ...] | None:
    """Only unambiguous words in the request can supersede a model's edge."""
    gap = _SEP.split(note.before)[-1]
    if not previous:
        return None
    if usage := usage_role(note):
        return named_sources(usage[0], roles)
    if intended := subject_sources(gap, roles):
        return intended
    # Require the total quantity as well as the type. The generic word
    # "both" alone must never choose two unrelated products.
    if re.match(
        r"^\s*(?:use|merge|combine|put|place|export|convert|from|using)\s+both\s+(?:the\s+)?"
        r"(?:workbooks|spreadsheets)\s+(?:for|to|into|in|and make)\b",
        gap,
        re.I,
    ):
        books = tuple(k for k, b in enumerate(previous) if b.kind == "XLSX")
        return books if sum(previous[k].count for k in books) == 2 else None
    if _NEW_INPUT.search(gap) and not re.search(r"(从|依据|根据|来源|基于|\bfrom\b)", gap, re.I):
        return ()
    if len(previous) == 1:
        each = re.match(
            r"^\s*(?:[每逐][份个张篇套]|各自)(?:再|都|分别)?(?:做|写|生成|改写|改成|转|导出|另存)",
            gap,
        )
        return (0,) if previous[0].count > 1 and (_MERGED.search(gap) or each) else None
    # Two separate starting groups and a request to use both.
    if len(previous) == 2 and not previous[1].inputs and _TOGETHER.search(gap):
        return (0, 1)
    # In "make a report and a summary" the verb has two objects. Do not
    # apply this to a *new* action or to a trailing explicit source clause.
    if (
        previous[-1].inputs
        and _SIBLING.fullmatch(note.before)
        and not re.search(
            r"\b(?:use|make|derive|create|build|generate|export|from|of|using)\b|生成|导出|制作|另做|改写|依据|根据",
            note.before,
            re.I,
        )
        and not re.match(r"^[^，,。.!?]{0,24}(?:来自|来源于|由|\bfrom\b)", note.after, re.I)
    ):
        return previous[-1].inputs
    # A comma can separate an introductory source from its verb:
    # "From the ledger, make a summary and a chart." Retain the
    # input only across that one comma and only for an exact role.
    phrase = re.split(r"[。.;；!?！？\n]", note.before)[-1].strip()
    leading = re.fullmatch(
        r"(?:directly\s+)?(?:from|using)\s+(?:(?:the|this|that)\s+)?"
        r"([a-z][a-z -]{1,41}),\s*(?:produce|create|write|make|generate|build|export|derive)\b[^,，]*",
        phrase,
        re.I,
    )
    if leading:
        noun = "_".join(leading[1].casefold().split())
        if roles.count(noun) == 1:
            return (roles.index(noun),)
    if (
        len(previous) == 2
        and not previous[1].inputs
        and all(b.count == 1 for b in previous)
        and re.match(r"^\s*(?:then\s+)?(?:combine|merge)\s+them\s+into\b", gap, re.I)
    ):
        return (0, 1)
    if roles and roles[-1]:
        # The next coordinated clause can start after the previous
        # product's title, as in "chart and only the ledger for a ...".
        gap = re.sub(
            r"^\s*" + re.escape(roles[-1].replace("_", " ")) + r"\s+and\s+(?=(?:only|the)\s+)",
            "",
            gap,
            flags=re.I,
        )
        if m := re.fullmatch(r"(?:only )?the ([a-z][a-z -]{1,38}?) for (?:one|an?)\s+", gap, re.I):
            return named_sources(m[1], roles[:-1])
    if source_match := _single_reference(gap, previous, roles):
        return source_match
    # Match the user's own short nouns inside the input clause. Ignore
    # language after the transformation, which describes a new output.
    intro = re.search(
        r"(?:根据|按照|依据|拿|使用|最初的|从|把|将|用|由|\b(?:use|using|from|turn|convert|export|combine|merge)\s+)(.{1,70}?)"
        r"(?:一起|一同|共同|做成|输出[为成]?|制成|制作|生成|变成|缩写成|翻译为|合为|汇总(?![做转制生])|合并|合成|改写|提炼|另写|转成|转为|导出|转存|另存|放进|放入|配(?=一份)|写|做|\b(?:to|into|together|for)\b)",
        gap,
        re.I,
    )
    if not intro:
        return None
    source = intro[1].casefold()
    source = re.sub(r"(?:单独|分别|各自)$", "", source)
    if direct := named_sources(source, roles):
        return direct
    # Match the whole phrase before considering shorter names embedded
    # in it. A role that is also part of another title is not a vote
    # for both. Keep a new output and an input list separate.
    if re.fullmatch(r"[\u4e00-\u9fff\d、 ]+", source):
        named = re.sub(r"^(?:(?:最初|原始|最早)的?|所有|全部|这份|这张)", "", source.strip())
        if roles.count(named) == 1:
            return (roles.index(named),)
        if n := re.fullmatch(rf"({_QUANTITY})[份张个篇套](.{{2,24}})", named):
            expected = _quantity(n[1])
            candidates = tuple(i for i, role in enumerate(roles) if role.endswith(n[2]))
            if not candidates and n[2].endswith("表") and len(n[2]) >= 3:
                candidates = tuple(
                    i
                    for i, role in enumerate(roles)
                    if role == n[2][:-1] and previous[i].kind in {"XLSX", "CSV", "TSV"}
                )
            if sum(previous[k].count for k in candidates) == expected:
                return candidates
            return None
    hits = []
    for i, role in enumerate(roles):
        if len(role) >= 2 and roles.count(role) == 1:
            token = role.casefold().replace("_", " ")
            if (
                token in source
                if not token.isascii()
                else re.search(r"\b" + re.escape(token) + r"\b", source)
            ):
                hits.append(i)
    if hits == [0] and _ORIGINAL.search(gap) and not re.search(r"和|与|以及|、|\band\b", source):
        return (0,)
    if len(hits) == 2 and len(re.findall(r"和|与|以及|、|\band\b", source)) == 1:
        return tuple(hits)
    return None


def _paired_subject(notes: list[Mention], prior: list[Batch]) -> tuple[int, int] | None:
    """A description about both lists must refer to two singular lists."""
    if len(prior) != 2 or prior[1].inputs or any(b.count != 1 for b in prior):
        return None
    phrase = _SEP.split(notes[2].after, 1)[0].strip().casefold()
    match = re.fullmatch(r"(?:[a-z-]+ ){0,3}(?:about|from|on|using) both ([a-z-]{3,24})", phrase)
    if not match:
        return None
    for note in notes[:2]:
        head = re.match(r"\s*([a-z-]{2,23}) of\b", note.after.casefold())
        if not head:
            return None
        noun = head[1]
        plural = noun[:-1] + "ies" if noun.endswith("y") else noun + "s"
        if plural != match[1]:
            return None
    return (0, 1)


def _trailing_source(notes: list[Mention], i: int, roles: list[str]) -> tuple[int, ...] | None:
    """Bind 'produce X and Y from the Z' only for a unique, literal role."""
    if not roles:
        return None
    note = notes[i]
    j = i
    if (
        i + 1 < len(notes)
        and _SIBLING.fullmatch(note.after)
        and _MAKE.search(_SEP.split(note.before)[-1])
        # Separate postposed phrases bind their own output. Only share a
        # trailing source if the first product does not already have one.
        and not re.search(r"\b(?:from|using|based on|of the)\b|来自|来源于|根据", note.after, re.I)
        and not _MAKE.search(note.after)
    ):
        j += 1
    tail = _SEP.split(notes[j].after, 1)[0].strip()
    if j + 1 < len(notes):
        tail = re.sub(r"\s+and\s+(?:one|an?|another)$", "", tail, flags=re.I)
    if contents := re.fullmatch(r"[a-z-]+ of the ([a-z -]{2,32})", tail, re.I):
        name = "_".join(contents[1].casefold().split())
        if roles.count(name) == 1:
            return (roles.index(name),)
    version = re.fullmatch(
        r"of (?:the|this|that) ([a-z][a-z-]{1,23}(?: [a-z-]{2,20})?) (version|edition|copy)",
        tail,
        re.I,
    )
    if version:
        # A previous export is not the named source. Require a single
        # literal match, including when one role already ends in "version".
        short = version[1].casefold().replace(" ", "_")
        possible = {short, short + "_" + version[2].casefold()}
        choices = [k for k, role in enumerate(roles) if role in possible]
        return (choices[0],) if len(choices) == 1 else None
    m = re.fullmatch(
        r"(?:(?:[a-z-]+\s+){0,5}(?:from|based (?:only )?on|using)\s+(?:(?:the|this|that)\s+)?([a-z -]{2,42})"
        r"|[\u4e00-\u9fff]{0,12}来自([\u4e00-\u9fff]{2,16}))",
        tail,
        re.I,
    )
    if not m:
        return None
    if chosen := named_sources(m[1] or m[2], roles):
        return chosen
    noun = "_".join((m[1] or m[2]).casefold().split())
    found = {i for i, role in enumerate(roles) if role == noun}
    # A trailing "from the CSV" is an input reference. It was intentionally
    # left unlettered when the output mentions were marked. The format can
    # supply a unique parent, but it cannot break a tie between two batches.
    if m[1] and (ext := _FORMAT.fullmatch(m[1].strip())):
        kind = ALIASES.get(ext[1].upper(), ext[1].upper())
        found.update(k for k in range(i) if notes[k].kind == kind)
    return (next(iter(found)),) if len(found) == 1 else None


def export_prefix(marked: str, notes: list[Mention]) -> tuple[str, str, str] | None:
    """Separate one literal terminal export from the still-unplanned source graph.

    Only named sources and a single output per earlier file qualify. The
    completed graph goes through the same backward, count and title checks.
    """
    if len(notes) < 3:
        return None
    last = notes[-1]
    order = separate_exports(last, [_role(n).casefold() for n in notes[:-1]])
    if not order:
        return None
    tail = _SEP.split(last.before)[-1]
    if not tail or notes[-2].after != last.before:
        return None
    group = chr(len(notes) + 64)
    # Only remove the exact terminal clause just checked against the
    # user's original words. No fragment from a failed reply is reused.
    prefix, sep, marker = marked.rpartition(tail)
    if not sep or not re.fullmatch(r"\[" + group + r":[^][]+\]" + re.escape(last.after), marker):
        return None
    earlier = [*notes[:-2], replace(notes[-2], after=last.before.removesuffix(tail))]
    policy, request = first_batch_prompt(prefix.strip(), earlier)
    exports = group + " 2 " + "|".join(chr(65 + n) for n in order)
    return policy, request, exports


def batch_proposal(raw: str, notes: list[Mention]) -> list[Batch]:
    """Decode the literal model reply, before quantity and dependency checks."""
    lines = raw.strip().splitlines()
    if len(lines) != len(notes) or not 2 <= len(lines) <= MAX_DESKTOP_FILES:
        raise ValueError("batch_count")
    batches: list[Batch] = []
    for i, (line, note) in enumerate(zip(lines, notes, strict=True)):
        m = re.fullmatch(
            r"([A-L])\s+([1-9]|1[0-2])\s+(-|[A-L](?:[ \t]*,[ \t]*[A-L])*|[A-L][ \t]*\|[ \t]*[A-L])",
            line.strip(),
        )
        if not m or m[1] != chr(i + 65):
            raise ValueError("invalid_batch")
        separate = "|" in m[3]
        separator = "|" if separate else ","
        inputs = tuple(ord(v.strip()) - 65 for v in m[3].split(separator)) if m[3] != "-" else ()
        if any(p >= i for p in inputs) or len(inputs) != len(set(inputs)):
            raise ValueError("invalid_batch_dependency")
        if separate and (m[2] != "2" or any(batches[p].count != 1 for p in inputs)):
            raise ValueError("invalid_split_quantity")
        batches.append(Batch(note.kind, int(m[2]), inputs, separate))
    return batches


def parse_batches(raw: str, notes: list[Mention]) -> tuple[list[Batch], bool, bool]:
    """Require a complete graph. No paths, action names, implicit nodes or self-links."""
    _, batches, adjusted, relinked = checked_proposal(raw, notes)
    return batches, adjusted, relinked


def checked_proposal(raw: str, notes: list[Mention]) -> tuple[list[Batch], list[Batch], bool, bool]:
    """Preserve the decoded batches for preview, only if all checks pass."""
    proposal = batch_proposal(raw, notes)
    batches: list[Batch] = []
    adjusted = False
    relinked = False
    all_roles = [_role(note).casefold() for note in notes]
    roots = listed_inputs(notes, all_roles)
    roles: list[str] = []
    for i, (batch, note) in enumerate(zip(proposal, notes, strict=True)):
        inputs = batch.inputs
        exports = separate_exports(note, roles)
        # A split changes the number and identity of outputs. Its two
        # source labels must be independently named in the same order.
        if batch.separate and (exports != inputs or i != len(notes) - 1):
            raise ValueError("unconfirmed_separate_exports")
        if exports and not batch.separate:
            relinked = True
        given = (
            ()
            if i in roots
            else (
                exports
                or grouped_source(note, roles, [p.count for p in batches])
                or _paired_subject(notes, batches)
                or _trailing_source(notes, i, roles)
                or _direct_sources(note, batches, roles)
            )
        )
        if given is not None and given != inputs:
            relinked = True
            inputs = given
        if i and i not in roots:
            # 单独 describes the operation here. It cannot waive the need for
            # a known source, even if the proposed graph contains a plausible edge.
            individually = re.search(r"每[份张个篇].{1,24}单独", _SEP.split(note.before)[-1])
            if (individually and not given) or (
                not inputs and not _INDEPENDENT.search(note.before)
            ):
                raise ValueError("invalid_batch_dependency")
        roles.append(all_roles[i])
        literal = _size(note, batches, inputs)
        count = batch.count if literal is None else literal
        separate = exports is not None
        if separate:
            if (
                len(inputs) != 2
                or literal not in (None, 1)
                or any(batches[p].count != 1 for p in inputs)
            ):
                raise ValueError("ambiguous_groups")
            count = len(inputs)
        adjusted |= count != batch.count
        if not count or sum(b.count for b in batches) + count > MAX_DESKTOP_FILES:
            raise ValueError("file_count")
        if count > 1 and any(batches[p].count not in (1, count) for p in inputs):
            raise ValueError("ambiguous_groups")
        batches.append(Batch(note.kind, count, inputs, separate))
    if not any(b.inputs for b in batches):
        raise ValueError("missing_batch_dependency")
    return proposal, batches, adjusted, relinked


# A list of anonymous extensions lets the model transpose labels of the
# same type. Keep each title local to its output mention instead.
def _role(note: Mention) -> str:
    from .computer_plan_titles import _ACTION, _BREAK_EN, _BREAK_ZH, _adjacent_title

    left = _SEP.split(note.before)[-1].rstrip()
    right = _SEP.split(note.after, 1)[0].strip()
    found = list(_COUNT.finditer(left + " "))
    prefix = left[found[-1].end() :].strip() if found else ""
    prefix = re.sub(r"^(?:独立的?|单独的?|independent\s+)", "", prefix, flags=re.I)
    if prefix.casefold() == "second":
        prefix = ""
    # "Export" can be a noun in an enumerated list. Only consider it
    # directly between the format and a second quantified product.
    if not prefix and re.fullmatch(r"export and (?:one|a|an|another)", right, re.I):
        return right.split()[0]
    if re.fullmatch(r"(?:仅|只)(?:使用|用|基于)[\u3400-\u9fff、]{2,32}的", prefix):
        prefix = ""
    if usage := usage_role(note):
        right = usage[1]
    elif (
        m := re.fullmatch(
            r"(?:(?:sheet|record|summary|list|table|files?)\s+)?(?:of|for|containing)\s+(?:(?:the|an?)\s+)?"
            r"([A-Za-z-]{2,24}(?:\s+[A-Za-z-]{2,24}){0,2}?)(?:\s+and\s+(?:another|one|an?)(?:\s+(?:separate|independent|second))?)?",
            right,
            re.I,
        )
    ) and not re.search(
        r"\b(?:each|all|both|these|those|only|send|open|delete|run|execute|upload)\b",
        m[1],
        re.I,
    ):
        right = m[1]
    right = re.sub(r"\bonly\s+(?=from\b|based on\b|using\b)", "", right, flags=re.I)
    right = re.sub(r"(?i)\s+about\s+both\b.*$", "", right)
    title = _adjacent_title(left, re.sub(r"(?i)\s+files?$", "", right))
    if (
        re.fullmatch(r"[\u4e00-\u9fff]{1,18}", prefix)
        and not _BREAK_ZH.search(re.sub("^(合并|汇总)(?=.{2,})", "", prefix))
        and not _ACTION.search(prefix)
    ):
        stem = prefix.removesuffix("的")
        if stem and title and title not in stem:
            return stem + title
        return stem or title
    if prefix and re.fullmatch(r"[A-Za-z][A-Za-z -]{1,36}", prefix):
        words = prefix.split()
        if len(words) <= 3 and not _BREAK_EN.search(prefix):
            if words[0].casefold() in ("new", "separate", "single"):
                words.pop(0)
            if words and not re.search(
                r"\b(?:file|files|delete|run|create|write|export|prepare|generate|save|send|open)\b",
                prefix,
                re.I,
            ):
                return "_".join([*words, *([title] if title else [])])
    if title:
        return title
    m = re.search(r"\b([a-z]+)\s+(?:as|in)(?: (?:one|a|an))?$", left, re.I)
    if m and not _ACTION.search(m[1]) and not _BREAK_EN.search(m[1]):
        return m[1]
    # "export the cover of the document as a PNG"
    if m := re.search(r"\b(?:export|save|extract) (?:the )?([a-z]+) (?:of|from)\b", left, re.I):
        return m[1]
    # An explicit input or output is a meaningful role when the type repeats.
    if m := re.match(
        r"(?i)(input|output|source|original|final|draft|revised)\b(?:\s+([a-z]+)\b)?", right
    ):
        words = [m[1]]
        if m[2] and not _BREAK_EN.search(m[2]):
            words.append(m[2])
        return "_".join(words)
    return ""


def batch_names(
    notes: list[Mention], batches: list[Batch], valid: Callable[[str], bool]
) -> dict[str, list[str]]:
    result: dict[str, list[str]] = {}
    stems: list[str] = []
    for note, batch in zip(notes, batches, strict=True):
        if batch.separate:
            # Keep source identity even when both outputs share a suffix.
            versions = [stems[j] for j in batch.inputs]
            if all(versions) and len(set(versions)) == len(versions):
                result.setdefault(batch.kind, []).extend(
                    f"{v}.{batch.kind.lower()}"
                    for v in versions
                    if valid(f"{v}.{batch.kind.lower()}")
                )
            stems.append("")
            continue
        stem = _role(note)
        if not stem and len(batch.inputs) > 1:
            names_in_order = [stems[j] for j in batch.inputs]
            if all(names_in_order) and len(set(names_in_order)) == len(names_in_order):
                stem = "_".join(names_in_order)
        if not stem and len(batch.inputs) == 1:
            source = batch.inputs[0]
            if batches[source].kind != batch.kind:
                if batches[source].count == batch.count:
                    stem = stems[source]
                elif batch.count == 1 and stems[source]:
                    prefix = (
                        "汇总_" if re.search(r"[\u4e00-\u9fff]", stems[source]) else "Combined_"
                    )
                    stem = prefix + stems[source]
        if (
            _FORMAT.search(stem.replace("_", " "))
            or not stem
            or not valid(f"{stem}.{batch.kind.lower()}")
        ):
            stem = ""
        stems.append(stem)
        if not stem:
            continue
        names = result.setdefault(batch.kind, [])
        labels = _labels(note)
        if len(labels) != batch.count:
            labels = []
        if batch.count > 1 and (groups := _GROUP.search(note.before)):
            parts = re.split(
                r"[、和与]",
                re.sub("^(?:先|请|给|为|按|把|对|分别)*", "", note.before[: groups.start()]),
            )
            if len(parts) == batch.count and all(re.fullmatch(r"[\w-]{1,16}", s) for s in parts):
                labels = parts
        for i in range(batch.count):
            name = (
                f"{labels[i]}_{stem}" if labels else f"{stem}_{i + 1}" if batch.count > 1 else stem
            )
            file = f"{name}.{batch.kind.lower()}"
            if valid(file):
                names.append(file)
    for kind, files in result.items():
        # Only an explicit second version can disambiguate a repeated
        # literal title. Otherwise retain the existing placeholder policy.
        same = [note for note in notes if note.kind == kind]
        if (
            len(files) == len(same) == 2
            and files[0].casefold() == files[1].casefold()
            and re.search(r"(?:\bsecond|第二[份个张])\s*$", same[1].before, re.I)
        ):
            root = files[0].rsplit(".", 1)[0]
            numbered = [f"{root}_{n + 1}.{kind.lower()}" for n in range(len(files))]
            if all(map(valid, numbered)):
                result[kind] = numbered
    return result
