"""Independent postconditions for a single Computer Use run.

Bind the expected state before dispatch. No action or planner reply is a
postcondition. Only read local files in the approved root or re-observe
the foreground accessibility tree. Never send document contents to the LLM.
"""

from __future__ import annotations

import csv
import hashlib
import io
import json
import re
import stat
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path, PureWindowsPath
from typing import Any

from runtime.safety.auth.path_guard import check_path

from .computer_documents import inspect_package, inspect_pdf, match_text
from .computer_row_evidence import Columns, Projections, RowCapture, RowDataError, markdown_rows

_MAX_BYTES = 32 * 1024 * 1024
_EXPORT = re.compile(
    r"\b(?:export|save|download|create|write|generate)\b|"
    r"(?:导出|下载|另存|保存|写入|生成|创建)(?:为|成|至|到)?",
    re.I,
)
_OUTPUT_NAME = re.compile(
    r"(?<![\w./\\:-])([\w][\w.-]{0,154}\.(?:csv|tsv|json|txt|md|pdf|png|xlsx|docx|pptx|zip))"
    r"(?![\w/\\-]|\.\w)",
    re.I,
)
_CSV_SUFFIXES = {".csv", ".tsv"}
_TEXT_SUFFIXES = _CSV_SUFFIXES | {".txt", ".md", ".pdf", ".xlsx", ".docx", ".pptx"}
_KNOWN_SUFFIXES = _TEXT_SUFFIXES | {".json", ".png", ".jpeg", ".jpg", ".zip"}


def _invalid_number(value: str) -> None:
    raise json.JSONDecodeError("non-finite number", value, 0)


@dataclass(frozen=True)
class Outcome:
    kind: str
    code: str
    verified: bool = False
    details: dict[str, Any] = field(default_factory=dict)
    # Kept local. Include the version in the stability check, never in the
    # public receipt or model input. A multi-file probe preserves check order.
    file_times: tuple[int, ...] = field(default=(), repr=False)
    # Transient row digests follow the same observation as the whole-file
    # digest and file version. They never cross the as_dict boundary.
    row_views: Projections = field(default=(), repr=False)

    def as_dict(self) -> dict[str, Any]:
        return {
            "kind": self.kind,
            "code": self.code,
            "verified": self.verified,
            "details": self.details,
        }


@dataclass(frozen=True)
class _Readback:
    code: str
    digest: str = ""
    size: int = 0
    rows: int | None = None
    modified_ns: int = 0
    row_views: Projections = field(default=(), repr=False)


def _file_path(root: Path, relative: str) -> Path:
    # Never reinterpret drive-relative, network or absolute paths as local names.
    parts = relative.replace("\\", "/").split("/")
    if (
        not relative
        or len(relative) > 512
        or PureWindowsPath(relative).anchor
        or any(p in {"", ".", ".."} or p.endswith((" ", ".")) for p in parts)
        or any(c in relative for c in '\x00:*?"<>|')
    ):
        raise ValueError("expected file must be a relative path inside the task root")
    path = root.joinpath(*parts)
    verdict = check_path(path, sandbox_dir=root)
    if not verdict.allow or not verdict.resolved or Path(verdict.resolved) != path:
        raise ValueError("expected file outside approved root or linked")
    return path


def _read_csv(
    handle: Any,
    suffix: str,
    columns: tuple[str, ...],
    minimum: int,
    missing: set[str],
    capture: RowCapture | None = None,
) -> tuple[str, int]:
    with io.TextIOWrapper(handle, encoding="utf-8-sig", newline="") as stream:
        reader = csv.reader(stream, delimiter="," if suffix == ".csv" else "\t", strict=True)
        header = [s.strip() for s in next(reader, [])]
        if (
            not header
            or not all(header)
            or len(header) != len(set(header))
            or any("\0" in field for field in header)
            or not set(columns).issubset(header)
        ):
            return "wrong_columns", 0
        rows = 0
        if capture:
            capture.row(header)
        for field in header:
            match_text(missing, field)
        for row in reader:
            if not row:
                continue
            if len(row) != len(header) or any("\0" in field for field in row):
                return "malformed_table", rows
            if any(field.strip() for field in row):
                rows += 1
                if capture:
                    capture.row(row)
                if missing:
                    for field in row:
                        match_text(missing, field)
        return ("valid" if rows >= minimum else "insufficient_rows"), rows


def _read_file(
    root: Path,
    relative: str,
    columns: tuple[str, ...],
    minimum: int,
    *,
    baseline: bool,
    required_text: tuple[str, ...] = (),
    row_fields: tuple[Columns, ...] = (),
) -> _Readback:
    try:
        path = _file_path(root, relative)
        before = path.lstat()
        if not stat.S_ISREG(before.st_mode) or before.st_nlink != 1:
            return _Readback("unsafe_target")
        if before.st_size > _MAX_BYTES:
            return _Readback("file_too_large")
        if not before.st_size:
            return _Readback("empty_file")
        code, rows = "valid", None
        projected: Projections = ()
        with path.open("rb") as handle:
            digest = hashlib.file_digest(handle, "sha256").hexdigest()
            if not baseline:
                handle.seek(0)
                missing = set(required_text)
                capture = RowCapture(row_fields) if row_fields else None
                suffix = path.suffix.lower()
                if suffix in _CSV_SUFFIXES:
                    code, rows = _read_csv(handle, suffix, columns, minimum, missing, capture)
                elif suffix == ".json":
                    json.load(handle, parse_constant=_invalid_number)
                elif suffix in {".txt", ".md"}:
                    text = handle.read().decode("utf-8-sig")
                    if "\0" in text:
                        code = "invalid_content"
                    elif not text.strip():
                        code = "empty_file"
                    else:
                        match_text(missing, text)
                        if capture:
                            markdown_rows(text, capture)
                elif suffix == ".pdf":
                    if handle.read(5) != b"%PDF-":
                        code = "invalid_pdf"
                    handle.seek(max(0, before.st_size - 1024))
                    if b"%%EOF" not in handle.read():
                        code = "invalid_pdf"
                    if code == "valid":
                        handle.seek(0)
                        code = inspect_pdf(handle, missing)
                elif suffix in {".jpg", ".jpeg", ".png"}:
                    from PIL import Image

                    png = suffix == ".png"
                    try:
                        with Image.open(handle, formats=("PNG" if png else "JPEG",)) as image:
                            if image.width * image.height > 32_000_000:
                                code = "file_too_large"
                            elif png:
                                image.verify()
                            else:
                                image.load()
                    except Image.DecompressionBombError:
                        code = "file_too_large"
                elif suffix in {".xlsx", ".docx", ".pptx", ".zip"}:
                    code, rows = inspect_package(handle, suffix, columns, minimum, missing, capture)
                if code == "valid" and missing:
                    code = "required_text_missing"
                if code == "valid" and capture:
                    projected = capture.finish()
        after = _file_path(root, relative).lstat()
        if (before.st_ino, before.st_size, before.st_mtime_ns) != (
            after.st_ino,
            after.st_size,
            after.st_mtime_ns,
        ):
            return _Readback("file_changing")
        return _Readback(code, digest, before.st_size, rows, before.st_mtime_ns, projected)
    except RowDataError:
        return _Readback("row_evidence_invalid")
    except FileNotFoundError:
        return _Readback("file_missing")
    except (csv.Error, UnicodeError, json.JSONDecodeError, RecursionError):
        return _Readback("invalid_content")
    except (OSError, ValueError, SyntaxError):
        return _Readback("unreadable_file")


def _foreground_match(kind: str, text: str, automation_id: str) -> str:
    if kind == "window":
        from .computer_skills import _list_windows

        observed = _list_windows()
        if not observed.get("ok"):
            return "observer_unavailable"
        windows = [w for w in observed["windows"] if w.get("frontmost") and not w.get("minimized")]
        return "matched" if len(windows) == 1 and windows[0].get("title") == text else "not_matched"

    from .computer_uia_skills import _computer_uia_find

    observed = _computer_uia_find(query=text, exact=True, root="foreground")
    if not observed.get("ok"):
        return "observer_unavailable"
    matches = [
        node
        for node in observed["matches"]
        if node.get("name") == text
        and not node.get("offscreen")
        and (not automation_id or node.get("automation_id") == automation_id)
    ]
    if len(matches) > 1 or observed.get("truncated"):
        return "ambiguous_control"
    return "matched" if matches else "not_matched"


def _inferred_output(goal: str) -> str:
    if not _EXPORT.search(goal):
        return ""
    # Chinese text commonly attaches a verb directly to the filename.
    separated = _EXPORT.sub(" ", goal)
    names = _OUTPUT_NAME.findall(separated)
    return names[0] if len(names) == 1 else ""


@dataclass(frozen=True)
class OutcomeProbe:
    kind: str
    observe: Callable[[], Outcome]
    # Only an exact filename already present in the user's goal can reach
    # a recovery prompt. Do not expose workspace paths or existing files.
    new_output: str = field(default="", repr=False)

    def check(
        self,
        *,
        wait: Callable[[float], bool],
        cancelled: Callable[[], bool],
        timeout_ms: int,
    ) -> Outcome:
        """Retry observation only. Never replay a click on a slow or uncertain outcome."""
        deadline = time.monotonic() + timeout_ms / 1000
        previous: Outcome | None = None
        attempts = 0
        while not cancelled():
            attempts += 1
            try:
                current = self.observe()
            except Exception:  # A broken independent observer cannot confer success.
                return Outcome(self.kind, "observer_error")
            if cancelled():
                break
            if current.verified and current == previous:
                return Outcome(
                    self.kind,
                    current.code,
                    True,
                    {**current.details, "checks": attempts},
                    current.file_times,
                    current.row_views,
                )
            remaining = deadline - time.monotonic()
            if remaining <= 0 or current.code in {
                "observer_unavailable",
                "unsafe_target",
                "file_too_large",
                "ambiguous_control",
                "preexisting_state",
            }:
                if current.verified:
                    return Outcome(self.kind, "state_unstable")
                return Outcome(self.kind, current.code, False, {"checks": attempts})
            previous = current
            if not wait(min(0.06 if current.verified else 0.1, remaining)):
                break
        return Outcome(self.kind, "cancelled")


def bind_outcome(
    goal: str,
    expected: dict[str, Any] | None,
    root: Path,
    *,
    _confirmed_digest: str = "",
    _row_fields: tuple[Columns, ...] = (),
) -> OutcomeProbe | None:
    """Compile a narrow, read-only task contract before the first screenshot."""
    inferred = _inferred_output(goal)
    if expected is None:
        if not inferred:
            return None
        expected = {"kind": "file", "path": inferred}
    if not isinstance(expected, dict):
        raise ValueError("expected must be an object")
    kind = expected.get("kind")
    if kind == "file":
        if set(expected) - {"kind", "path", "columns", "min_rows", "sha256", "required_text"}:
            raise ValueError("unsupported file condition")
        relative = expected.get("path")
        if not isinstance(relative, str):
            raise ValueError("expected file path is required")
        # Canonicalize the task root once (e.g. Windows 8.3 TEMP paths). Keep
        # the relative target un-resolved so a later link change is rejected.
        root = root.resolve()
        path = _file_path(root, relative)
        if inferred and inferred.casefold() != path.name.casefold():
            raise ValueError("expected file differs from the named output")
        columns = expected.get("columns", [])
        suffix = path.suffix.lower()
        minimum = expected.get("min_rows", 1 if columns or suffix in _CSV_SUFFIXES else 0)
        terms = expected.get("required_text", [])
        sha = expected.get("sha256", "")
        if (
            not isinstance(columns, list)
            or len(columns) > 128
            or any(not isinstance(col, str) or not col.strip() for col in columns)
            or len(set(columns)) != len(columns)
            or (path.suffix.lower() not in _KNOWN_SUFFIXES and not sha)
            or type(minimum) is not int
            or minimum < 0
            or (
                suffix not in _CSV_SUFFIXES | {".xlsx"}
                and {"columns", "min_rows"} & expected.keys()
            )
            or not isinstance(terms, list)
            or len(terms) > 12
            or ("required_text" in expected and (not terms or suffix not in _TEXT_SUFFIXES))
            or any(
                not isinstance(v, str) or not v.strip() or len(v) > 160 or "\x00" in v
                for v in terms
            )
            or not isinstance(sha, str)
            or (sha and not re.fullmatch("[0-9a-fA-F]{64}", sha))
        ):
            raise ValueError("invalid file verification options")
        pinned = tuple(columns)
        required = tuple(" ".join(v.split()) for v in terms)
        if len(set(required)) != len(required):
            raise ValueError("repeated required text")
        before = _read_file(root, relative, pinned, minimum, baseline=True)
        if _confirmed_digest and (before.code != "valid" or before.digest != _confirmed_digest):
            # This digest comes only from an internally verified checkpoint.
            # A user-supplied expected sha256 never relaxes the change check.
            raise ValueError("confirmed output changed before resume")
        if before.code not in {"file_missing", "empty_file", "valid"}:
            raise ValueError(f"cannot establish output baseline ({before.code})")

        def verify_file() -> Outcome:
            after = _read_file(
                root,
                relative,
                pinned,
                minimum,
                baseline=False,
                required_text=required,
                row_fields=_row_fields,
            )
            if after.code != "valid":
                return Outcome("file", after.code)
            if _confirmed_digest and after.digest != _confirmed_digest:
                return Outcome("file", "confirmed_output_changed")
            if not _confirmed_digest and after.digest == before.digest:
                return Outcome("file", "file_unchanged")
            if sha and after.digest != sha.lower():
                return Outcome("file", "digest_mismatch")
            details: dict[str, Any] = {"bytes": after.size, "sha256": after.digest}
            if after.rows is not None:
                details["rows"] = after.rows
            if required:
                details["matched_text_count"] = len(required)
            return Outcome(
                "file", "file_verified", True, details, (after.modified_ns,), after.row_views
            )

        return OutcomeProbe("file", verify_file, inferred if before.code == "file_missing" else "")

    if kind not in ("window", "uia") or set(expected) - {"kind", "text", "automation_id"}:
        raise ValueError("expected.kind must be file, window or uia")
    if inferred:
        raise ValueError("a named export requires file verification")
    text = expected.get("text")
    aid = expected.get("automation_id", "")
    if (
        not isinstance(text, str)
        or not text.strip()
        or len(text) > 300
        or not isinstance(aid, str)
        or len(aid) > 120
        or (aid and kind != "uia")
    ):
        raise ValueError("invalid foreground condition")
    initial = _foreground_match(kind, text, aid)
    if initial not in ("matched", "not_matched"):
        raise ValueError(f"cannot establish foreground baseline ({initial})")

    def verify_foreground() -> Outcome:
        if initial == "matched":
            return Outcome(kind, "preexisting_state")
        code = _foreground_match(kind, text, aid)
        return Outcome(kind, code, code == "matched")

    return OutcomeProbe(kind, verify_foreground)
