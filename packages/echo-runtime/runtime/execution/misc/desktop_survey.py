"""An explicit, closed set of windows for per-file discovery.

The marker is part of a new-file request. The scope remains in the request
through confirmation and recovery. It never grants general desktop access.
"""

from __future__ import annotations

import re

_CN = "在以下窗口逐一查看导出按钮，由 Echo 分配文件："
_EN = "Inspect export buttons in these windows and assign files: "
_MARKER = re.compile(
    r"逐一查看导出按钮|由\s*Echo\s*分配文件|inspect export buttons|windows and assign files", re.I
)
_NAME = re.compile(r"[\w\u3400-\u9fff][\w\u3400-\u9fff _()（）-]{0,78}[\w\u3400-\u9fff)）]")
_ASSIGNMENTS = re.compile(
    r"负责|交给|分派|窗口|指定应用|在应用|应用程序|切换至|切换到|单击|双击|点击|键入|"
    r"\b(?:handles?|assign\w*|windows?|apps?|focus|click|switch|launch|press|type|submit)\b",
    re.I | re.ASCII,
)


def wants_survey(text: str) -> bool:
    return bool(_MARKER.search(text))


def survey_titles(text: str) -> tuple[str, ...]:
    """Parse a single task instruction. A malformed scope must never broaden access."""
    if not wants_survey(text):
        return ()
    lines = text.strip().splitlines()
    marked = [s for s in lines if wants_survey(s)]
    if len(marked) != 1 or not lines or marked[0] != lines[0]:
        raise ValueError("invalid discovery line")
    line = lines[0].strip()
    if line.startswith(_CN) and line.endswith("。"):
        raw = line[len(_CN) : -1]
        left, right, split = "「", "」", "、"
    elif line.lower().startswith(_EN.lower()) and line.endswith("."):
        raw = line[len(_EN) : -1]
        left = right = '"'
        split = ", "
    else:
        raise ValueError("invalid discovery format")
    parts = raw.split(split)
    names = tuple(p[1:-1] for p in parts)
    if (
        not 2 <= len(names) <= 8
        or len({n.casefold() for n in names}) != len(names)
        or any(
            p != left + n + right or not _NAME.fullmatch(n) or " ".join(n.split()) != n
            for p, n in zip(parts, names, strict=True)
        )
    ):
        raise ValueError("invalid discovery window")
    rest = "\n".join(lines[1:])
    if (
        not rest
        or _ASSIGNMENTS.search(rest)
        or any(n.casefold() in rest.casefold() for n in names)
        or any(
            a != b and re.search(r"(?<![\w.-])" + re.escape(a) + r"(?![\w.-])", b, re.I)
            for a in names
            for b in names
        )
    ):
        raise ValueError("conflicting window instructions")
    return names
