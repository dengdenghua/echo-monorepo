"""Transactional multi-file ``apply_patch`` skill for write_skills.

Supports both Codex-style patches (``*** Begin Patch`` / ``*** Update File:``
/ ``*** Add File:`` / ``*** Delete File:`` / ``*** End Patch``) and standard
unified diffs (``--- a/...`` / ``+++ b/...`` / ``@@ -l,s +l,s @@``).
Validates every file and hunk in memory before touching disk, verifies written
bytes on commit, and rolls back all changes if any write fails.
"""

from __future__ import annotations

import logging
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from ._write_skills_common import _DEFAULT_MAX_BYTES, _ensure_sandbox, file_change_entry

_logger = logging.getLogger(__name__)
_UNIFIED_HUNK_RE = re.compile(r"^@@\s+-(\d+)(?:,(\d+))?\s+\+(\d+)(?:,(\d+))?\s+@@")


@dataclass
class _PatchHunk:
    old_start: int | None
    expected: list[str] = field(default_factory=list)
    replacement: list[str] = field(default_factory=list)


@dataclass
class _FilePatchOp:
    op: str  # "create" | "update" | "delete"
    path: str
    hunks: list[_PatchHunk] = field(default_factory=list)
    add_lines: list[str] = field(default_factory=list)


def _strip_diff_prefix(raw: str) -> str:
    cleaned = raw.strip()
    if cleaned.startswith("a/") or cleaned.startswith("b/"):
        return cleaned[2:]
    return cleaned


def _parse_codex_patch(lines: list[str]) -> tuple[list[_FilePatchOp], str | None]:
    ops: list[_FilePatchOp] = []
    idx = 0
    while idx < len(lines):
        line = lines[idx]
        if line.strip() == "*** Begin Patch":
            idx += 1
            continue
        if line.strip() == "*** End Patch":
            break
        if line.startswith("*** Add File:"):
            path = line[len("*** Add File:") :].strip()
            if not path:
                return [], "missing path in *** Add File"
            idx += 1
            add_lines: list[str] = []
            while idx < len(lines) and not lines[idx].startswith("*** "):
                cur = lines[idx]
                add_lines.append(cur[1:] if cur.startswith("+") else cur)
                idx += 1
            ops.append(_FilePatchOp(op="create", path=path, add_lines=add_lines))
            continue
        if line.startswith("*** Delete File:"):
            path = line[len("*** Delete File:") :].strip()
            if not path:
                return [], "missing path in *** Delete File"
            ops.append(_FilePatchOp(op="delete", path=path))
            idx += 1
            continue
        if line.startswith("*** Update File:"):
            path = line[len("*** Update File:") :].strip()
            if not path:
                return [], "missing path in *** Update File"
            idx += 1
            if idx < len(lines) and lines[idx].startswith("*** Move to:"):
                return [], "*** Move to: is not supported in apply_patch"
            hunks: list[_PatchHunk] = []
            current: _PatchHunk | None = None
            while idx < len(lines) and not lines[idx].startswith("*** "):
                cur = lines[idx]
                if cur.startswith("@@"):
                    m = _UNIFIED_HUNK_RE.match(cur)
                    old_start = int(m.group(1)) if m else None
                    current = _PatchHunk(old_start=old_start)
                    hunks.append(current)
                    idx += 1
                    continue
                if cur.startswith("\\ No newline"):
                    idx += 1
                    continue
                if current is None:
                    current = _PatchHunk(old_start=None)
                    hunks.append(current)
                prefix = cur[:1]
                body = cur[1:] if len(cur) > 0 else ""
                if prefix == " ":
                    current.expected.append(body)
                    current.replacement.append(body)
                elif prefix == "-":
                    current.expected.append(body)
                elif prefix == "+":
                    current.replacement.append(body)
                elif cur == "":
                    current.expected.append("")
                    current.replacement.append("")
                else:
                    return [], f"invalid patch line in {path}: {cur!r}"
                idx += 1
            ops.append(_FilePatchOp(op="update", path=path, hunks=hunks))
            continue
        if not line.strip():
            idx += 1
            continue
        return [], f"unexpected patch directive: {line!r}"
    return ops, None


def _parse_unified_diff(lines: list[str]) -> tuple[list[_FilePatchOp], str | None]:
    ops: list[_FilePatchOp] = []
    idx = 0
    while idx < len(lines):
        line = lines[idx]
        if line.startswith(("diff --git ", "index ", "new file mode ", "deleted file mode ")):
            idx += 1
            continue
        if line.startswith("--- "):
            old_raw = line[4:].split("\t", 1)[0].strip()
            if idx + 1 >= len(lines) or not lines[idx + 1].startswith("+++ "):
                return [], f"expected +++ header after {line!r}"
            new_raw = lines[idx + 1][4:].split("\t", 1)[0].strip()
            idx += 2

            hunks: list[_PatchHunk] = []
            current: _PatchHunk | None = None
            while idx < len(lines):
                cur = lines[idx]
                if cur.startswith(("diff --git ", "--- ")):
                    break
                if cur.startswith("@@"):
                    m = _UNIFIED_HUNK_RE.match(cur)
                    if not m:
                        return [], f"invalid unified hunk header: {cur!r}"
                    current = _PatchHunk(old_start=int(m.group(1)))
                    hunks.append(current)
                    idx += 1
                    continue
                if cur.startswith("\\ No newline"):
                    idx += 1
                    continue
                if current is None:
                    idx += 1
                    continue
                prefix = cur[:1]
                body = cur[1:] if len(cur) > 0 else ""
                if prefix == " ":
                    current.expected.append(body)
                    current.replacement.append(body)
                elif prefix == "-":
                    current.expected.append(body)
                elif prefix == "+":
                    current.replacement.append(body)
                elif cur == "":
                    current.expected.append("")
                    current.replacement.append("")
                else:
                    break
                idx += 1

            if old_raw == "/dev/null":
                path = _strip_diff_prefix(new_raw)
                add_lines: list[str] = []
                for h in hunks:
                    add_lines.extend(h.replacement)
                ops.append(_FilePatchOp(op="create", path=path, add_lines=add_lines))
            elif new_raw == "/dev/null":
                path = _strip_diff_prefix(old_raw)
                ops.append(_FilePatchOp(op="delete", path=path))
            else:
                path = _strip_diff_prefix(new_raw)
                ops.append(_FilePatchOp(op="update", path=path, hunks=hunks))
            continue
        if not line.strip():
            idx += 1
            continue
        return [], f"unexpected diff line: {line!r}"
    return ops, None


def _parse_patch_text(patch: str) -> tuple[list[_FilePatchOp], str | None]:
    normalized = patch.replace("\r\n", "\n").replace("\r", "\n")
    lines = normalized.split("\n")
    if lines and lines[-1] == "":
        lines.pop()
    if any(ln.startswith("*** ") for ln in lines):
        ops, err = _parse_codex_patch(lines)
    else:
        ops, err = _parse_unified_diff(lines)
    if err:
        return [], err
    if not ops:
        return [], "empty patch: no file operations found"
    return ops, None


def _apply_hunk_to_lines(
    lines: list[str],
    hunk: _PatchHunk,
    *,
    path: str,
) -> tuple[list[str] | None, str | None]:
    expected = hunk.expected
    replacement = hunk.replacement
    if not expected:
        insert_at = max(0, min(len(lines), (hunk.old_start - 1) if hunk.old_start else len(lines)))
        return lines[:insert_at] + replacement + lines[insert_at:], None

    n = len(expected)
    matches = [i for i in range(len(lines) - n + 1) if lines[i : i + n] == expected]
    if not matches:
        preview = expected[0][:80] if expected else ""
        return None, f"hunk mismatch in {path}: expected block starting with {preview!r} not found"
    if len(matches) == 1:
        pos = matches[0]
        return lines[:pos] + replacement + lines[pos + n :], None
    if hunk.old_start is not None:
        hint = max(0, hunk.old_start - 1)
        ranked = sorted(matches, key=lambda idx: abs(idx - hint))
        if abs(ranked[0] - hint) < abs(ranked[1] - hint):
            pos = ranked[0]
            return lines[:pos] + replacement + lines[pos + n :], None
    return None, f"ambiguous hunk in {path}: matched {len(matches)} locations"


def _apply_patch(
    patch: str = "",
    *,
    sandbox_dir: str | None = None,
    max_bytes: int = _DEFAULT_MAX_BYTES,
    **_kw: Any,
) -> dict[str, Any]:
    """Validate and transactionally apply a multi-file patch inside sandbox_dir."""
    if not isinstance(patch, str) or not patch.strip():
        return {"error": "missing patch", "applied": False}

    ops, parse_err = _parse_patch_text(patch)
    if parse_err:
        return {"error": parse_err, "applied": False}

    # Phase 1: resolve every path, load baselines, and compute target bytes in memory.
    virtual_state: dict[Path, list[str] | None] = {}
    line_endings: dict[Path, str] = {}
    trailing_newlines: dict[Path, bool] = {}
    existed_initially: dict[Path, bool] = {}
    original_bytes: dict[Path, bytes] = {}
    op_kinds: dict[Path, str] = {}
    total_hunks = 0

    for item in ops:
        resolved, err = _ensure_sandbox(item.path, sandbox_dir)
        if err:
            return {"error": err, "failed_file": item.path, "applied": False}

        if resolved not in existed_initially:
            exists_now = resolved.exists()
            existed_initially[resolved] = exists_now
            if exists_now:
                try:
                    raw_bytes = resolved.read_bytes()
                    raw_text = raw_bytes.decode("utf-8")
                except (OSError, UnicodeDecodeError) as exc:
                    return {
                        "error": f"read_failed: {exc}",
                        "failed_file": item.path,
                        "applied": False,
                    }
                original_bytes[resolved] = raw_bytes
                eol = "\r\n" if "\r\n" in raw_text else "\n"
                norm_text = raw_text.replace("\r\n", "\n")
                had_nl = norm_text.endswith("\n")
                split_lines = norm_text.split("\n")
                if had_nl and split_lines and split_lines[-1] == "":
                    split_lines.pop()
                virtual_state[resolved] = split_lines
                line_endings[resolved] = eol
                trailing_newlines[resolved] = had_nl
            else:
                virtual_state[resolved] = None
                line_endings[resolved] = "\n"
                trailing_newlines[resolved] = True

        current_lines = virtual_state[resolved]
        if item.op == "create":
            if current_lines is not None:
                return {
                    "error": f"file already exists: {item.path}",
                    "failed_file": item.path,
                    "applied": False,
                }
            virtual_state[resolved] = list(item.add_lines)
            line_endings[resolved] = "\n"
            trailing_newlines[resolved] = bool(item.add_lines)
            op_kinds[resolved] = "update" if existed_initially[resolved] else "create"
        elif item.op == "delete":
            if current_lines is None:
                return {
                    "error": f"cannot delete missing file: {item.path}",
                    "failed_file": item.path,
                    "applied": False,
                }
            virtual_state[resolved] = None
            op_kinds[resolved] = "delete"
        elif item.op == "update":
            if current_lines is None:
                return {
                    "error": f"cannot update missing file: {item.path}",
                    "failed_file": item.path,
                    "applied": False,
                }
            if not item.hunks:
                return {
                    "error": f"update operation has no hunks: {item.path}",
                    "failed_file": item.path,
                    "applied": False,
                }
            updated = list(current_lines)
            for hunk in item.hunks:
                updated_next, hunk_err = _apply_hunk_to_lines(updated, hunk, path=item.path)
                if hunk_err or updated_next is None:
                    return {
                        "error": hunk_err or "hunk mismatch",
                        "failed_file": item.path,
                        "applied": False,
                    }
                updated = updated_next
                total_hunks += 1
            virtual_state[resolved] = updated
            op_kinds[resolved] = "create" if not existed_initially[resolved] else "update"

    planned_writes: dict[Path, bytes | None] = {}
    for resolved in op_kinds:
        final_lines = virtual_state[resolved]
        if final_lines is None:
            planned_writes[resolved] = None
            continue
        eol = line_endings.get(resolved, "\n")
        body = eol.join(final_lines)
        if trailing_newlines.get(resolved, True) and final_lines:
            body += eol
        encoded = body.encode("utf-8")
        if len(encoded) > max_bytes:
            return {
                "error": f"content too large: {len(encoded)} > {max_bytes}",
                "failed_file": str(resolved),
                "applied": False,
            }
        planned_writes[resolved] = encoded

    # Phase 2: commit all planned writes/deletes with full rollback on error.
    created_paths: list[Path] = []
    modified_paths: list[Path] = []
    deleted_paths: list[Path] = []
    written_so_far: list[Path] = []

    try:
        for resolved, payload in planned_writes.items():
            if payload is None:
                resolved.unlink()
                written_so_far.append(resolved)
                deleted_paths.append(resolved)
            else:
                existed = resolved in original_bytes
                resolved.parent.mkdir(parents=True, exist_ok=True)
                resolved.write_bytes(payload)
                written_so_far.append(resolved)
                on_disk = resolved.read_bytes()
                if on_disk != payload:
                    raise OSError(
                        f"read_back_mismatch on {resolved}: {len(on_disk)} != {len(payload)}"
                    )
                if existed:
                    modified_paths.append(resolved)
                else:
                    created_paths.append(resolved)
    except OSError as exc:
        for touched in reversed(written_so_far):
            try:
                if touched in original_bytes:
                    touched.parent.mkdir(parents=True, exist_ok=True)
                    touched.write_bytes(original_bytes[touched])
                elif touched.exists():
                    touched.unlink()
            except OSError as rollback_exc:
                _logger.debug("apply_patch rollback failed for %s: %s", touched, rollback_exc)
        return {
            "error": f"apply_patch_commit_failed: {exc}",
            "rolled_back": True,
            "applied": False,
        }

    file_changes = [
        *[file_change_entry(str(p), "create") for p in created_paths],
        *[file_change_entry(str(p), "update") for p in modified_paths],
        *[file_change_entry(str(p), "delete") for p in deleted_paths],
    ]
    return {
        "ok": True,
        "applied": True,
        "verified": True,
        "files_created": [str(p) for p in created_paths],
        "files_modified": [str(p) for p in modified_paths],
        "files_deleted": [str(p) for p in deleted_paths],
        "hunks_applied": total_hunks,
        "file_changes": file_changes,
    }
