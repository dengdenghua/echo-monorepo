"""Bind proposed file titles to the roles the user actually named.

The model is free to describe unnamed things. Literal subjects and explicit
item names can repair a misplaced title, never a file type or dependency.
The caller still validates the completed filenames on the desktop boundary.
"""

from __future__ import annotations

import re
from collections.abc import Callable

from .computer_plan_items import named_sources
from .computer_plan_terms import _FORMAT, _NUMERAL, ALIASES, DEFAULT_NAMES, _number, item_labels

_BREAK_ZH = re.compile(
    r"(?:然后|再|最后|随后|分别|直接|独立|共同|需要|来自|用于|通过|依赖|根据|基于|来源|"
    r"制成|做成|制作|输出|保存|写成|另存|转成|转为|转换|导出|合并|生成|创建|整理|放入|放进|插入|"
    r"列出|写一|做一|转为|打印[成为]|合成一|[和与及把将从或并由])"
)
_BREAK_EN = re.compile(
    r"\b(?:and|or|from|at|in|for|with|using|based|use|as|must|needs?|shall|should|"
    r"made|that|to|then|per|by|each|into|onto|always|of|both|which|will|containing|"
    r"on|independently|directly|derived|separately|created|prepared|produced|generated|converted|is|are)\b",
    re.I,
)
_ACTION = re.compile(
    r"(?:^|[ _-])(?:use|create|build|export|convert|prepare|draft|do|new|final|original|input|output|"
    r"produce|make|save|needed|generate|files?|format|separate|it|one|two|three|the|an?|my|your)(?:[ _-]|$)|"
    r"写一|转成|保存|制作|撰写|生成|写入|导出|新建|处理|放入|转换|插入",
    re.I,
)


def _adjacent_title(left: str, right: str) -> str:
    # Read only a short adjacent noun phrase. Never cut a filename out of a
    # URL/path or copy additional requests beyond the role.
    right = right.lstrip()
    # "JSON file of readings" names the contents, not a role called
    # "file". Never extract a partial name from a path, URL or filename.
    described = re.match(
        r"files?\s+(?:of|containing)\s+(?:the\s+)?([a-z-]{2,20}(?:\s+[a-z-]{2,20}){0,2})"
        r"(?=[.!?,;](?:\s|$)|$)",
        right,
        re.I,
    )
    if described and not re.search(
        r"\b(?:run|send|open|delete|remove|upload|download|execute|move|replace|overwrite)\b",
        described[1],
        re.I,
    ):
        right = described[1]
    if zh := re.match(r"[\u4e00-\u9fff]+", right):
        subject = re.sub(
            r"^(?:纯文本|电子表格|工作簿|工作表|幻灯片|演示文稿|文字文档)"
            r"(?:写|做|起草|编写|制作|整理|记录|列出|汇总|准备)(?:一[份个张套篇])?",
            "",
            zh[0],
        )
        name = _BREAK_ZH.split(subject, maxsplit=1)[0]
        # End a noun before a locative complement ("工作簿里生成…").
        if re.search(r"(?:工作簿|文件|文稿|说明书|工作表|文档|表格)[里中]$", name) and len(
            subject
        ) > len(name):
            name = name[:-1]
        if (
            name not in ("文件", "格式", "打印", "逗号分隔", "纯文本")
            and 2 <= len(name) <= 14
            and not _ACTION.search(name)
        ):
            return name
        return ""
    en = re.match(r"[A-Za-z][A-Za-z -]*", right)
    name = _BREAK_EN.split(en[0], maxsplit=1)[0].strip() if en else ""
    if not name and (
        prior := re.search(
            r"\b(?:a|an)\s+(?:new\s+)?([a-z][a-z -]{1,40})\s+(?:in|as)(?: an?)?\s*$", left, re.I
        )
    ):
        name = prior[1].strip()
    if (
        not name
        or name.casefold() in ("copy", "source")
        or not 1 <= len(name.split()) <= 4
        or _ACTION.search(name)
        or _BREAK_EN.search(name)
    ):
        return ""
    return "_".join(name.split())


def _compact(name: str) -> str:
    return re.sub(r"[_ -]", "", name).casefold()


def title_hints(goal: str) -> dict[str, str]:
    typed: dict[str, list[str]] = {}
    for token in _FORMAT.finditer(goal):
        kind = ALIASES.get(token[1].upper(), token[1].upper())
        name = _adjacent_title(
            goal[max(0, token.start() - 58) : token.start()], goal[token.end() : token.end() + 80]
        )
        if name and not _FORMAT.search(name.replace("_", " ")):
            typed.setdefault(kind, []).append(name)
    return {kind: values[0] for kind, values in typed.items() if len(set(values)) == 1}


_BATCH_EN = re.compile(
    rf"\b([2-9]|1[0-2]|{_NUMERAL})\s+(?:(?:separate|new)\s+)?([a-z][a-z -]{{1,40}})\s+$", re.I
)
_BATCH_ZH = re.compile(
    r"(?<![0-9一二三四五六七八九十])([2-9]|1[0-2]|两|[一二三四五六七八九十]{1,2})\s*[份套个张篇]\s*([\u4e00-\u9fff]{2,14})\s*$"
)


def _batch_role(goal: str, kind: str, n: int) -> str:
    """Use only a counted role or a role explicitly requested once per input."""
    titles = set()
    for marker in _FORMAT.finditer(goal):
        if ALIASES.get(marker[1].upper(), marker[1].upper()) != kind:
            continue
        left = goal[: marker.start()]
        right = goal[marker.end() : marker.end() + 80]
        match = _BATCH_EN.search(left) or _BATCH_ZH.search(left)
        if match:
            phrase = match[2].strip()
            if _BREAK_ZH.search(phrase) or _BREAK_EN.search(phrase):
                continue
            if _number(match[1]) != n:
                return ""
            title = _adjacent_title("", phrase)
        elif (
            re.search(r"\b(?:one|1|an?)\s+$", left, re.I)
            and re.match(r"\s+[a-z -]{2,40}\s+(?:for (?:each|every)|per)\b", right, re.I)
        ) or re.search(
            r"(?:(?:每|各)[^，,。.!；;\n]{0,16}一[份张个篇]|逐[份张个篇](?:生成|转换|导出|另存|转|制|做|改)(?:为|成)?)\s*$",
            left,
        ):
            title = _adjacent_title("", right)
        elif counted := re.search(
            rf"\b([2-9]|1[0-2]|{_NUMERAL})\s+(?:(?:new|separate)\s+)?$", left, re.I
        ):
            if _number(counted[1]) != n:
                return ""
            title = _adjacent_title("", right)
        else:
            continue
        if title and not _FORMAT.search(title.replace("_", " ")):
            titles.add(title)
    return next(iter(titles)) if len(titles) == 1 else ""


def _generic_batch(names: list[str], kind: str, n: int) -> bool:
    if len(names) != n or len({s.casefold() for s in names}) != n:
        return True
    generic = {_compact(s) for s in (*DEFAULT_NAMES[kind], kind)}
    return all(re.sub(r"[0-9]+$", "", _compact(s.rsplit(".", 1)[0])) in generic for s in names)


def bind_titles(
    goal: str,
    counts: dict[str, int],
    parents: dict[str, list[str]],
    suggested: dict[str, list[str]],
    valid: Callable[[str], bool],
) -> dict[str, list[str]]:
    """Prefer a supported label over another output's name. Reuse an
    individual name only across an already verified one-to-one batch."""
    names = dict(suggested)
    labels = item_labels(goal)
    for kind, subjects in named_sources(goal).items():
        if not parents.get(kind) and kind not in labels and counts.get(kind) == len(subjects):
            labels[kind] = subjects
    hints = title_hints(goal)
    # A one-to-one PDF export may already have a coherent title. A generic
    # role such as "brief" is not a request to rename just the editable copy.
    pdf_parent = parents.get("PDF", [])
    mirror = ""
    if (
        len(pdf_parent) == 1
        and pdf_parent[0] in {"DOCX", "PPTX", "XLSX"}
        and counts["PDF"] == counts[pdf_parent[0]] == 1
        and "PDF" not in hints
        and len(names.get("PDF", [])) == len(names.get(pdf_parent[0], [])) == 1
        and _compact(names["PDF"][0].rsplit(".", 1)[0])
        == _compact(names[pdf_parent[0]][0].rsplit(".", 1)[0])
    ):
        mirror = pdf_parent[0]
        if _compact(hints.get(mirror, "")) in {
            "简报",
            "报告",
            "文档",
            "brief",
            "report",
            "document",
        }:
            hints.pop(mirror)
    for kind, inputs in parents.items():
        n = counts[kind]
        batch = labels.get(kind)
        if not batch and n > 1 and len(inputs) == 1 and counts[inputs[0]] == n:
            batch = labels.get(inputs[0])
        if batch and len(batch) == n:
            files = [f"{name}.{kind.lower()}" for name in batch]
            if all(map(valid, files)):
                labels[kind] = batch
                names[kind] = files
            continue
        existing = names.get(kind, [])
        others = {_compact(name) for k, name in hints.items() if k != kind and len(name) >= 2}

        others.discard(_compact(hints.get(kind, "")))
        misplaced = any(
            role in _compact(file.rsplit(".", 1)[0]) for file in existing for role in others
        )

        if n > 1 and not batch and (misplaced or _generic_batch(existing, kind, n)):
            role = _batch_role(goal, kind, n)
            if role:
                files = [f"{role}_{i}.{kind.lower()}" for i in range(1, n + 1)]
                if all(map(valid, files)):
                    names[kind] = files
                    continue
        if n != 1 or kind not in hints:
            if misplaced:
                names.pop(kind, None)
            continue
        literal = hints[kind]
        file = f"{literal}.{kind.lower()}"
        if not valid(file):
            continue
        if len(existing) == 1:
            stem = existing[0].rsplit(".", 1)[0]
            debris = stem in {literal + "里", literal + "中", literal + "打印"} and stem in goal
            if (
                _compact(literal) in _compact(stem)
                and not misplaced
                and not debris
                and not _ACTION.search(stem)
            ):
                continue
        names[kind] = [file]
    # Unnamed one-to-one exports should mirror a clearly identified
    # editable original, even if the model supplied only a placeholder.
    if (
        not mirror
        and len(pdf_parent) == 1
        and pdf_parent[0] in {"DOCX", "XLSX", "PPTX"}
        and counts["PDF"] == counts[pdf_parent[0]] == 1
        and "PDF" not in hints
        and len(names.get(pdf_parent[0], [])) == 1
        and _generic_batch(names.get("PDF", []), "PDF", 1)
        and not _generic_batch(names[pdf_parent[0]], pdf_parent[0], 1)
        and re.search(
            r"(?:打印[成为]|转[成为]|另存[成为]|另存|导出[成为]?|输出|保存为)\s*(?:一份\s*)?PDF"
            r"|\b(?:to|as|into)\s+(?:a\s+)?PDF\b",
            goal,
            re.I,
        )
    ):
        mirror = pdf_parent[0]
    if mirror and names.get(mirror):
        # A more specific user label wins for *both* copies.
        export = names[mirror][0].rsplit(".", 1)[0] + ".pdf"
        if valid(export):
            names["PDF"] = [export]
    return names
