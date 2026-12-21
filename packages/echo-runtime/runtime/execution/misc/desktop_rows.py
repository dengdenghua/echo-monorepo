"""Opt-in, read-only row comparisons between new, already declared outputs."""

from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import PureWindowsPath
from typing import Any

MAX_FIELDS = 16
MAX_ROWS = 8192
MAX_IMPORTS = 24
_TABLES = {".csv", ".tsv", ".xlsx", ".docx", ".md", ".pptx"}
_LABEL = re.compile(r'“([^“”"\r\n]{1,64})”|"([^“”"\r\n]{1,64})"|「([^「」\r\n]{1,64})」')
_CHECK = re.compile(r"逐行核对|\bmatch rows\b", re.I)
_START = re.compile(r"^(?:逐行核对|match rows)\s*[:：]\s*", re.I)
_SEPARATOR = re.compile(r"\s*(?:,|，|、|和|与| and )\s*", re.I)


@dataclass(frozen=True)
class RowMatch:
    sources: tuple[int, ...]
    columns: tuple[str, ...]

    def spec(self) -> dict[str, Any]:
        return {"sources": list(self.sources), "columns": list(self.columns)}

    @classmethod
    def parse(cls, data: Any, index: int, paths: tuple[str, ...]) -> RowMatch:
        if not isinstance(data, dict) or set(data) != {"sources", "columns"}:
            raise ValueError("invalid row comparison")
        ids, cols = data["sources"], data["columns"]
        if (
            not isinstance(ids, list)
            or not 1 <= len(ids) < len(paths)
            or any(type(j) is not int or not 1 <= j <= len(paths) or j == index for j in ids)
            or len(set(ids)) != len(ids)
            or any(
                PureWindowsPath(paths[j - 1]).suffix.lower() not in _TABLES for j in [index, *ids]
            )
            or not isinstance(cols, list)
            or not 1 <= len(cols) <= MAX_FIELDS
            or any(
                not isinstance(s, str)
                or not 1 <= len(s) <= 64
                or not s.isprintable()
                or s != s.strip()
                for s in cols
            )
            or len(set(cols)) != len(cols)
        ):
            raise ValueError("invalid comparison columns or source")
        return cls(tuple(ids), tuple(cols))


def _columns(text: str) -> list[str]:
    labels = []
    while m := _LABEL.match(text):
        labels.append(m[1] or m[2] or m[3])
        if m.end() == len(text):
            return labels
        sep = _SEPARATOR.match(text, m.end())
        if not sep:
            break
        text = text[sep.end() :]
    raise ValueError("quote each column")


def split_checks(body: str, paths: tuple[str, ...]) -> tuple[str, tuple[tuple[int, RowMatch], ...]]:
    """A comparison can tighten acceptance. It cannot name a new file or command."""
    lines = body.splitlines()
    start = next((i for i, s in enumerate(lines) if _CHECK.search(s)), None)
    if start is None:
        return body, ()
    if start == 0:
        raise ValueError("missing desktop instructions")
    declared = {path.casefold(): i for i, path in enumerate(paths, 1)}
    parsed: dict[int, RowMatch] = {}
    for line in lines[start:]:
        if not line.strip():
            continue
        match = _START.match(line.strip())
        if not match or _CHECK.search(line.strip()[match.end() :]):
            raise ValueError("comparisons must follow the user actions")
        words = line.strip()[match.end() :].strip().removesuffix("。").removesuffix(".")
        pair = re.split(r"\s*(?:→|->)\s*", words, maxsplit=1)
        if len(pair) != 2:
            raise ValueError("specify source and destination")
        dst = re.split(
            r"\s*(?:[，,]\s*(?:列为|按|列名)\s*| +on +)", pair[1], maxsplit=1, flags=re.I
        )
        if len(dst) != 2:
            raise ValueError("missing column names")
        target = declared.get(dst[0].strip().casefold())
        if not target or target in parsed:
            raise ValueError("invalid or duplicate destination")
        names = [
            t.strip().casefold() for t in re.split(r"\s*(?:[,，、]| and )\s*", pair[0], flags=re.I)
        ]
        rule = {"sources": [declared.get(t) for t in names], "columns": _columns(dst[1])}
        parsed[target] = RowMatch.parse(rule, target, paths)
    # Reject cycles in explicit comparison requirements before any planning.
    pending = set(parsed)
    while pending:
        ready = {j for j in pending if pending.isdisjoint(parsed[j].sources)}
        if not ready:
            raise ValueError("cyclic comparisons")
        pending -= ready
    return "\n".join(lines[:start]).strip(), tuple(parsed.items())


_TRANSFER = re.compile(r"系统文件对话框|\bsystem file dialogs?\b", re.I)
IMPORT_TABLES = (
    "通过系统文件对话框逐一导入核对来源表，再另存为目标文件。",
    "Use system file dialogs to import each checked source table and save each result as a new file.",
)


def wants_dialogs(instructions: str) -> bool:
    """A distinct opt-in, never inferred from a column comparison or an app name."""
    if not _TRANSFER.search(instructions):
        return False
    if (
        len(_TRANSFER.findall(instructions)) != 1
        or instructions.splitlines()[-1].strip() not in IMPORT_TABLES
    ):
        raise ValueError("invalid table dialog instruction")
    return True


def validate_dialogs(
    instructions: str, paths: tuple[str, ...], matches: tuple[tuple[int, RowMatch], ...]
) -> None:
    if not wants_dialogs(instructions):
        return
    covered = {i for i, _ in matches} | {j for _, rule in matches for j in rule.sources}
    if (
        not matches
        or covered != set(range(1, len(paths) + 1))
        or any(
            len(p) > 48 or PureWindowsPath(p).suffix.lower() not in {".md", ".csv", ".tsv"}
            for p in paths
        )
        or any(len(rule.sources) > 8 for _, rule in matches)
        or sum(len(rule.sources) for _, rule in matches) > MAX_IMPORTS
    ):
        raise ValueError("incomplete table assignment")
