"""Token compression for tool observations before they enter the LLM stream.

Shared across native ReAct and external engines (`HostToolBroker`) so verbose
HTML, URLs, repetitive lines, oversized JSON arrays, and huge Python dumps are
compacted losslessly enough for reasoning while preserving critical sentinels
such as ``(工具失败)`` and ``[1/N tool]`` headers.
"""

from __future__ import annotations

import ast
import os
import re
from dataclasses import dataclass

_PROTECTED_RE = re.compile(
    r"(\(工具失败\)|\(工具执行异常\)|\(工具未注册\)|"
    r"\(real tool execution succeeded\)|"
    r"\[\d+/\d+ [^\]]+\]|"
    r"\[自动诊断结果\]|\[关联文件预读\])",
)

_HTML_TAG_RE = re.compile(r"<[^<>]{1,500}>")
_HTML_SCRIPT_RE = re.compile(
    r"<(script|style)\b[^>]*>.*?</\1>",
    re.IGNORECASE | re.DOTALL,
)
_HTML_INDICATOR_RE = re.compile(r"<(html|body|div|p|span|a)\b", re.IGNORECASE)
_LONG_URL_RE = re.compile(r"https?://[^\s\"'<>\)]{80,}")
_MEDIA_TOOL_RESULT_RE = re.compile(
    r"\(real tool execution succeeded\)\s+"
    r"(?:generate_image|generate_video|generate_speech|generate_sound_effects)\b",
)
_DUPLICATE_LINE_RUN_RE = re.compile(r"(.+)(\n\1){3,}")
_DUPLICATE_ESCAPED_LINE_RUN_RE = re.compile(r"(.+?)(\\n\1){3,}")
_PARALLEL_SECTION_HEADER_RE = re.compile(r"(?m)^\[\d+/\d+ [^\]\n]+\]")


@dataclass(frozen=True)
class JuiceStats:
    """Before/after char counts for a single compression pass."""

    before: int
    after: int
    passes: tuple[str, ...]

    @property
    def saved(self) -> int:
        return self.before - self.after

    @property
    def ratio(self) -> float:
        if self.before <= 0:
            return 1.0
        return self.after / self.before


def _strip_html(text: str) -> str:
    if not _HTML_INDICATOR_RE.search(text):
        return text
    cleaned = _HTML_SCRIPT_RE.sub(" ", text)
    cleaned = _HTML_TAG_RE.sub(" ", cleaned)
    cleaned = (
        cleaned.replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", '"')
        .replace("&#39;", "'")
    )
    cleaned = re.sub(r"[ \t]+", " ", cleaned)
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned)
    return cleaned.strip()


def _shorten_long_urls(text: str) -> str:
    if _MEDIA_TOOL_RESULT_RE.search(text):
        return text

    def _replace(m: re.Match[str]) -> str:
        url = m.group(0)
        m2 = re.match(r"https?://([^/]+)/?(.{0,12})", url)
        if not m2:
            return url
        host = m2.group(1)
        head = m2.group(2)
        return f"<{host}/{head}…>" if head else f"<{host}/…>"

    return _LONG_URL_RE.sub(_replace, text)


def _dedup_repeated_lines(text: str) -> str:
    def _replace_run(m: re.Match[str]) -> str:
        line = m.group(1)
        sep_count = max(m.group(0).count("\n"), m.group(0).count("\\n"))
        n = sep_count + 1
        return f"{line}\n  …(× {n} times)"

    out = _DUPLICATE_LINE_RUN_RE.sub(_replace_run, text)
    return _DUPLICATE_ESCAPED_LINE_RUN_RE.sub(_replace_run, out)


def _find_json_array_end(text: str, start: int) -> int:
    depth = 0
    i = start
    n = len(text)
    in_string = False
    escape = False
    while i < n:
        ch = text[i]
        if escape:
            escape = False
            i += 1
            continue
        if in_string:
            if ch == "\\":
                escape = True
            elif ch == '"':
                in_string = False
        else:
            if ch == '"':
                in_string = True
            elif ch == "[":
                depth += 1
            elif ch == "]":
                depth -= 1
                if depth == 0:
                    return i
        i += 1
    return -1


def _trim_oversized_arrays(text: str) -> str:
    out: list[str] = []
    i = 0
    n = len(text)
    while i < n:
        if text[i] == "[":
            end = _find_json_array_end(text, i)
            if end > i:
                body = text[i : end + 1]
                items = re.findall(r"\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}", body)
                if len(items) > 12:
                    head = ", ".join(items[:5])
                    tail = ", ".join(items[-2:])
                    out.append(f"[{head}, … ({len(items) - 7} more items omitted) …, {tail}]")
                    i = end + 1
                    continue
        out.append(text[i])
        i += 1
    return "".join(out)


_CODE_HINT_RE = re.compile(
    r"(?m)^\s*(?:def |class |async def |@\w|import |from \w+ import )",
)


def _looks_like_python(text: str) -> bool:
    return len(_CODE_HINT_RE.findall(text)) >= 3


def _skeletonize_python(text: str, max_chars: int) -> str:
    try:
        tree = ast.parse(text)
    except (SyntaxError, ValueError, RecursionError, MemoryError):
        return text

    lines = text.splitlines()
    spans: list[tuple[int, int, int]] = []
    for node in ast.walk(tree):
        if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            continue
        body = node.body
        if not body:
            continue
        first = body[0]
        if (
            isinstance(first, ast.Expr)
            and isinstance(first.value, ast.Constant)
            and isinstance(first.value.value, str)
        ):
            if len(body) == 1:
                continue
            first = body[1]
        start = first.lineno
        for deco in getattr(first, "decorator_list", ()) or ():
            deco_line = getattr(deco, "lineno", None)
            if deco_line:
                start = min(start, deco_line)
        end = getattr(node, "end_lineno", None) or 0
        if end <= start:
            continue
        size = sum(len(lines[i]) + 1 for i in range(start - 1, min(end, len(lines))))
        spans.append((start, end, size))

    if not spans:
        return text

    _marker_cost = 40
    elide: dict[int, int] = {}
    remaining = len(text)
    for start, end, size in sorted(spans, key=lambda s: -s[2]):
        if remaining <= max_chars:
            break
        if any(start >= s and end <= e for s, e in elide.items()):
            continue
        elide[start] = end
        remaining -= size - _marker_cost

    if not elide:
        return text
    out: list[str] = []
    skip_until = 0
    for idx, line in enumerate(lines, start=1):
        if idx <= skip_until:
            continue
        if idx in elide:
            end = elide[idx]
            indent = len(line) - len(line.lstrip())
            dropped = end - idx + 1
            out.append(f"{' ' * indent}...  # ({dropped} 行函数体已省略)")
            skip_until = end
            continue
        out.append(line)

    result = "\n".join(out)
    if len(result) > max_chars:
        kept: list[str] = []
        used = 0
        for line in out:
            cost = len(line) + 1
            if used + cost > max_chars - 48:
                break
            kept.append(line)
            used += cost
        for back in range(len(kept), max(0, len(kept) - 400), -1):
            try:
                ast.parse("\n".join(kept[:back]))
            except SyntaxError:
                continue
            del kept[back:]
            break
        while kept and kept[-1].lstrip().startswith("@"):
            kept.pop()
        while kept and not kept[-1].strip():
            kept.pop()
        dropped = len(out) - len(kept)
        if dropped > 0:
            kept.append(f"#  …({dropped} 行已省略 · 完整内容见 Journal)")
        result = "\n".join(kept)
    if text.endswith("\n"):
        result += "\n"
    return result if len(result) < len(text) else text


def _hard_cap(text: str, max_chars: int) -> str:
    if len(text) <= max_chars:
        return text
    head_n = max_chars * 2 // 3
    tail_n = max_chars - head_n - 32
    head = text[:head_n]
    tail = text[-tail_n:] if tail_n > 0 else ""
    return f"{head}\n\n…(已压缩中段 {len(text) - head_n - tail_n} 字符)…\n\n{tail}"


def _hard_cap_parallel_sections(text: str, max_chars: int) -> str:
    matches = list(_PARALLEL_SECTION_HEADER_RE.finditer(text))
    if len(matches) < 2 or len(text) <= max_chars:
        return text
    prefix = text[: matches[0].start()].rstrip()
    separator_chars = 2 * (len(matches) - 1)
    available = max_chars - len(prefix) - separator_chars
    if available < len(matches) * 256:
        return text
    per_section = max(256, available // len(matches) - 32)
    sections: list[str] = []
    for index, match in enumerate(matches):
        end = matches[index + 1].start() if index + 1 < len(matches) else len(text)
        sections.append(_hard_cap(text[match.start() : end].rstrip(), per_section))
    joined = "\n\n".join(sections)
    return f"{prefix}\n{joined}".lstrip() if prefix else joined


def juice(
    text: str,
    *,
    max_chars: int = 6000,
    enable_html: bool = True,
    enable_url: bool = True,
    enable_dedup: bool = True,
    enable_array: bool = True,
    enable_code: bool = True,
    enable_cap: bool = True,
) -> tuple[str, JuiceStats]:
    """Apply the compression pipeline and return ``(compressed_text, stats)``."""
    if not text:
        return text, JuiceStats(0, 0, ())
    before = len(text)
    passes: list[str] = []
    protected_snapshot = _PROTECTED_RE.findall(text)

    out = text
    if enable_html:
        new = _strip_html(out)
        if new != out:
            passes.append("html")
            out = new
    if enable_url:
        new = _shorten_long_urls(out)
        if new != out:
            passes.append("url")
            out = new
    if enable_array:
        new = _trim_oversized_arrays(out)
        if new != out:
            passes.append("array")
            out = new
    if enable_dedup:
        new = _dedup_repeated_lines(out)
        if new != out:
            passes.append("dedup")
            out = new
    if enable_code and len(out) > max_chars and _looks_like_python(out):
        new = _skeletonize_python(out, max_chars)
        if new != out:
            passes.append("code")
            out = new
    if enable_cap and len(out) > max_chars:
        new = _hard_cap_parallel_sections(out, max_chars)
        if new != out:
            passes.append("parallel-cap")
            out = new
        new = _hard_cap(out, max_chars)
        if new != out:
            passes.append("cap")
            out = new

    if protected_snapshot:
        post_snapshot = _PROTECTED_RE.findall(out)
        if len(post_snapshot) < len(protected_snapshot):
            return text, JuiceStats(before, before, ())

    return out, JuiceStats(
        before=before,
        after=len(out),
        passes=tuple(passes),
    )


def juice_observation(text: str, *, max_chars: int = 6000) -> tuple[str, JuiceStats]:
    """Alias for :func:`juice` tailored for broker/tool observations."""
    return juice(text, max_chars=max_chars)


def is_enabled() -> bool:
    """Feature flag (`ECHO_TOKEN_JUICE`). Default ON unless set to 0/false/no/off."""
    raw = os.environ.get("ECHO_TOKEN_JUICE", "").strip().lower()
    return raw not in {"0", "false", "no", "off"}


__all__ = [
    "JuiceStats",
    "is_enabled",
    "juice",
    "juice_observation",
]
