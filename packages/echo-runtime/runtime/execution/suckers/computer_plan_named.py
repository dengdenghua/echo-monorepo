"""Recognise an explicitly named set of related *new* files for draft planning.

No windows, filesystem paths, app assignments or edges are inferred here. The
same dependency planner used at execution time must account for each name.
"""

from __future__ import annotations

import re

from runtime.execution.misc.desktop_request import MAX_DESKTOP_FILES, desktop_request

_EXT = r"\.(?:csv|tsv|xlsx|docx|pptx|pdf|png|jpe?g|md|txt|json)"
_TOKEN = r"[\w-]{1,48}" + _EXT
_QUOTED = r"[\w -]{1,48}" + _EXT
_NAME = re.compile(
    rf'"({_QUOTED})"|“({_QUOTED})”|「({_QUOTED})」|'
    rf"(?<![\w./\\-])({_TOKEN})(?![\w/\\-]|\.[a-zA-Z0-9_-])",
    re.I,
)
_UNBOUND = re.compile(_EXT + r"(?![a-z0-9_-])", re.ASCII | re.I)
# Adjacent verbs in a CJK sentence may be part of the filename. Require a
# quotation or whitespace rather than silently renaming the supplied file.
_JOINED = re.compile(r"^(?:制作|生成|基于|用|由|将|从|写入|合并|导出|创建|新建|根据|把|再)")
_DIRECTION = re.compile(
    r"依赖|来源于|来自|制作|生成|导出|汇总|转为|合并|写入|"
    r"\b(?:from|into|requires?|depends on|based on|to (?:create|make|generate))\b",
    re.I,
)


def named_targets(goal: str) -> tuple[str, ...]:
    matches = list(_NAME.finditer(goal))
    if len(matches) < 2 and not re.search(r"[/\\]", goal):
        return ()
    names: dict[str, str] = {}
    for match in matches:
        name = match[match.lastindex or 0]
        if match.lastindex == 4 and _JOINED.match(name):
            raise ValueError("quote joined filenames")
        if name != names.setdefault(name.casefold(), name):
            raise ValueError("inconsistent filename case")
    # A list of filenames alone does not specify how the outputs relate.
    paths = tuple(names.values())
    remainder = _NAME.sub(" ", goal)
    if len(paths) > MAX_DESKTOP_FILES or _UNBOUND.search(remainder):
        raise ValueError("ambiguous named files")
    if len(names) < 2 or (len(names) == len(matches) and not _DIRECTION.search(remainder)):
        return ()
    header = "在已打开的 Windows 窗口中创建下列文件：" + "、".join(paths) + "。"
    request = desktop_request(header + "\n" + goal)
    if request is None or request.paths != paths:
        raise ValueError("invalid named files")
    return paths
