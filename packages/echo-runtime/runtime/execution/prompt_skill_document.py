"""Shared SKILL.md parsing and catalog trust policy, independent of skill registration."""

from __future__ import annotations

import os
import re
from typing import Any

_IMMUTABLE_PROMPT_CATALOG_MODES = frozenset(
    {
        "commercial",
        "production",
        "shared",
        "server",
    }
)

_FRONTMATTER = re.compile(
    r"\A\s*---\s*\n(.*?)\n---\s*(?:\n|$)",
    re.DOTALL,
)


def _strip_quotes(s: str) -> str:
    s = s.strip()
    if len(s) >= 2 and s[0] == s[-1] and s[0] in {'"', "'"}:
        return s[1:-1]
    return s


def _coerce(value: str) -> Any:
    v = value.strip()
    if not v:
        return ""
    lower = v.lower()
    if lower in {"true", "false"}:
        return lower == "true"
    if lower == "null":
        return None
    if v.startswith("[") and v.endswith("]"):
        inner = v[1:-1].strip()
        if not inner:
            return []
        return [_strip_quotes(p) for p in inner.split(",")]
    return _strip_quotes(v)


def parse_frontmatter(text: str) -> tuple[dict[str, Any], str]:
    m = _FRONTMATTER.match(text)
    if not m:
        return {}, text.strip()
    head = m.group(1)
    body = text[m.end() :].strip()
    meta: dict[str, Any] = {}

    #     key: value
    #     key: >
    #       multi-line block (space-indented)
    #     key:
    #       - list
    #       - item
    lines = head.splitlines()
    i = 0
    while i < len(lines):
        raw = lines[i]
        if not raw.strip() or raw.lstrip().startswith("#"):
            i += 1
            continue
        if ":" not in raw:
            i += 1
            continue
        key, _, rest = raw.partition(":")
        key = key.strip()
        rest = rest.strip()
        if rest == ">" or rest == "|":
            block_lines: list[str] = []
            j = i + 1
            while j < len(lines) and (
                lines[j].startswith(" ") or lines[j].startswith("\t") or not lines[j].strip()
            ):
                if lines[j].strip():
                    block_lines.append(lines[j].strip())
                j += 1
            meta[key] = " ".join(block_lines) if rest == ">" else "\n".join(block_lines)
            i = j
            continue
        if not rest:
            items: list[str] = []
            j = i + 1
            while j < len(lines) and lines[j].lstrip().startswith("-"):
                items.append(_strip_quotes(lines[j].lstrip()[1:]))
                j += 1
            if items:
                meta[key] = items
                i = j
                continue
            i += 1
            continue
        meta[key] = _coerce(rest)
        i += 1
    return meta, body


def immutable_prompt_catalog_required() -> bool:
    """Whether startup must use only the catalog shipped in this build.

    Registry lockfiles currently identify skills by slug rather than by a
    publisher signature and locally pinned content digest.  A shared or
    production process therefore cannot safely let a remote registry (or a
    previously materialized mutable cache) replace executable prompt text.
    """

    deployment_mode = os.environ.get("ECHO_DEPLOYMENT_MODE", "").strip().lower()
    return deployment_mode in _IMMUTABLE_PROMPT_CATALOG_MODES
