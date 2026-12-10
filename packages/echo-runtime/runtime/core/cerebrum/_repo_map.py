"""Lightweight cached AST/symbol repository map for code-mode turns.

Pure stdlib leaf module so ``import_direction_check`` remains spotless. Produces
a compact ``<repo-map>`` skeleton of source files and their exported/top-level
symbols, returning ``""`` on empty or tiny workspaces (< 2 source files).
"""

from __future__ import annotations

import ast
import contextlib
import logging
import os
import re
import threading
import time
from pathlib import Path

_logger = logging.getLogger(__name__)

_SOURCE_EXTENSIONS: frozenset[str] = frozenset({".py", ".ts", ".tsx", ".js", ".jsx", ".go", ".rs"})
_IGNORED_DIRS: frozenset[str] = frozenset(
    {
        ".git",
        "node_modules",
        ".venv",
        "venv",
        "__pycache__",
        "dist",
        "build",
        ".next",
        ".nuxt",
        ".pytest_cache",
        ".mypy_cache",
        ".ruff_cache",
        ".codex-run",
        ".turbo",
        "target",
        "coverage",
    }
)
_MAX_FILE_BYTES = 128 * 1024
_MAX_SYMBOLS_PER_FILE = 8
_CACHE_MAX = 32
_CACHE_TTL_S = 60.0

_PY_FALLBACK_SYMBOL_RE = re.compile(
    r"^(?:async\s+)?(?:def|class)\s+([A-Za-z][A-Za-z0-9_]*)",
    re.MULTILINE,
)
_TS_EXPORT_RE = re.compile(
    r"export\s+(?:default\s+)?(?:async\s+)?(?:function|class|interface|type|const)\s+"
    r"([A-Za-z_$][A-Za-z0-9_$]*)"
)
_GO_FUNC_RE = re.compile(r"^func\s+(?:\([^)]+\)\s*)?([A-Z][A-Za-z0-9_]*)", re.MULTILINE)
_GO_TYPE_RE = re.compile(r"^type\s+([A-Z][A-Za-z0-9_]*)", re.MULTILINE)
_RUST_PUB_RE = re.compile(
    r"^pub\s+(?:async\s+)?(?:fn|struct|enum|trait)\s+([A-Za-z_][A-Za-z0-9_]*)",
    re.MULTILINE,
)

_LOCK = threading.Lock()
_CACHE: dict[tuple[str, str, int, int, int], tuple[float, str]] = {}


def _stat_mtime_ns(path: Path) -> int:
    try:
        return path.stat().st_mtime_ns
    except OSError:
        return 0


def _workspace_fingerprint(root: Path) -> str:
    parts = [str(_stat_mtime_ns(root))]
    git_head = root / ".git" / "HEAD"
    if git_head.is_file():
        with contextlib.suppress(OSError):
            parts.append(git_head.read_text(encoding="utf-8", errors="replace").strip()[:64])
        parts.append(str(_stat_mtime_ns(root / ".git" / "index")))
    try:
        top_dirs = sorted(
            entry.name
            for entry in root.iterdir()
            if entry.is_dir() and entry.name not in _IGNORED_DIRS
        )[:12]
        for name in top_dirs:
            parts.append(f"{name}:{_stat_mtime_ns(root / name)}")
    except OSError as exc:
        _logger.debug("repo_map: failed to scan top-level dirs under %s: %s", root, exc)
    return "|".join(parts)


def _extract_python_symbols(text: str) -> list[str]:
    symbols: list[str] = []
    try:
        tree = ast.parse(text)
    except SyntaxError:
        for m in _PY_FALLBACK_SYMBOL_RE.finditer(text):
            name = m.group(1)
            if not name.startswith("_") and name not in symbols:
                symbols.append(name)
                if len(symbols) >= _MAX_SYMBOLS_PER_FILE:
                    break
        return symbols

    for node in tree.body:
        if (
            isinstance(node, (ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef))
            and not node.name.startswith("_")
            and node.name not in symbols
        ):
            symbols.append(node.name)
            if len(symbols) >= _MAX_SYMBOLS_PER_FILE:
                break
    return symbols


def _extract_symbols(path: Path) -> list[str]:
    try:
        if path.stat().st_size > _MAX_FILE_BYTES:
            return []
        text = path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return []

    suffix = path.suffix.lower()
    if suffix == ".py":
        return _extract_python_symbols(text)

    found: list[str] = []
    patterns: tuple[re.Pattern[str], ...]
    if suffix in {".ts", ".tsx", ".js", ".jsx"}:
        patterns = (_TS_EXPORT_RE,)
    elif suffix == ".go":
        patterns = (_GO_FUNC_RE, _GO_TYPE_RE)
    elif suffix == ".rs":
        patterns = (_RUST_PUB_RE,)
    else:
        return []

    for pat in patterns:
        for match in pat.finditer(text):
            sym = match.group(1)
            if sym not in found:
                found.append(sym)
                if len(found) >= _MAX_SYMBOLS_PER_FILE:
                    return found
    return found


def _collect_source_files(root: Path, *, max_files: int, max_depth: int) -> tuple[list[Path], int]:
    collected: list[Path] = []
    total_seen = 0
    root_depth = len(root.parts)

    for dirpath, dirnames, filenames in os.walk(root):
        cur = Path(dirpath)
        depth = len(cur.parts) - root_depth
        dirnames[:] = sorted(
            d for d in dirnames if d not in _IGNORED_DIRS and not d.startswith(".")
        )
        if depth >= max_depth:
            dirnames[:] = []

        for filename in sorted(filenames):
            file_path = cur / filename
            if file_path.suffix.lower() not in _SOURCE_EXTENSIONS:
                continue
            try:
                if file_path.stat().st_size > _MAX_FILE_BYTES:
                    continue
            except OSError:
                continue
            total_seen += 1
            if len(collected) < max_files:
                collected.append(file_path)

    return collected, total_seen


def _render_repo_map(root: Path, *, max_chars: int, max_files: int, max_depth: int) -> str:
    files, total_seen = _collect_source_files(root, max_files=max_files, max_depth=max_depth)
    if len(files) < 2:
        return ""

    grouped: dict[str, list[str]] = {}
    for file_path in files:
        rel = file_path.relative_to(root).as_posix()
        top_dir = rel.split("/", 1)[0] if "/" in rel else "."
        symbols = _extract_symbols(file_path)
        entry = f"  {rel}: {', '.join(symbols)}" if symbols else f"  {rel}"
        grouped.setdefault(top_dir, []).append(entry)

    lines: list[str] = ["<repo-map>", f"Source map ({root.name}, {len(files)}/{total_seen} files):"]
    used_chars = sum(len(ln) + 1 for ln in lines) + len("</repo-map>\n")
    omitted_files = max(0, total_seen - len(files))
    rendered_files = 0

    for group_name in sorted(grouped):
        entries = grouped[group_name]
        header = f"[{group_name}]"
        if used_chars + len(header) + 1 > max_chars - 36:
            omitted_files += len(files) - rendered_files
            break
        lines.append(header)
        used_chars += len(header) + 1
        truncated_group = False
        for idx, entry in enumerate(entries):
            if used_chars + len(entry) + 1 > max_chars - 36:
                omitted_files += len(files) - (rendered_files + idx)
                truncated_group = True
                break
            lines.append(entry)
            used_chars += len(entry) + 1
            rendered_files += 1
        if truncated_group:
            break

    if omitted_files > 0:
        lines.append(f"... (+{omitted_files} more files)")
    lines.append("</repo-map>")
    return "\n".join(lines)


def build_repo_map(
    workspace_path: str | Path | None,
    *,
    max_chars: int = 3200,
    max_files: int = 60,
    max_depth: int = 4,
) -> str:
    """Build a compact cached `<repo-map>` skeleton for non-trivial code workspaces."""
    if not workspace_path:
        return ""
    try:
        root = Path(workspace_path).expanduser()
        if not root.is_dir():
            return ""
        resolved = str(root.resolve())
    except OSError:
        return ""

    fp = _workspace_fingerprint(Path(resolved))
    key = (resolved, fp, max_chars, max_files, max_depth)
    now = time.monotonic()

    with _LOCK:
        hit = _CACHE.get(key)
        if hit is not None and (now - hit[0]) < _CACHE_TTL_S:
            return hit[1]

    rendered = _render_repo_map(
        Path(resolved),
        max_chars=max_chars,
        max_files=max_files,
        max_depth=max_depth,
    )

    with _LOCK:
        if len(_CACHE) >= _CACHE_MAX:
            oldest_key = min(_CACHE, key=lambda k: _CACHE[k][0])
            _CACHE.pop(oldest_key, None)
        _CACHE[key] = (now, rendered)

    return rendered


__all__ = ["build_repo_map"]
