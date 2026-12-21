"""Guard the one task-created input chosen for a Windows import dialog.

A row check alone never grants read access. These files stay inside the task
workspace. No file contents or host paths go to the control planner.
"""

from __future__ import annotations

import csv
import hashlib
import os
import re
import stat
import unicodedata
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path

from runtime.execution.misc.desktop_request import is_desktop_filename
from runtime.execution.misc.desktop_rows import MAX_ROWS
from runtime.safety.auth.path_guard import check_path

_LIMIT = 2_000_000
Window = tuple[int, int]


def dialog_path(root: Path, name: str) -> Path:
    if (
        not root.is_absolute()
        or not re.fullmatch(r"[a-zA-Z]:", root.drive)
        or root.resolve(strict=True) != root
        or not root.is_dir()
        or not is_desktop_filename(name)
    ):
        raise ValueError("unbound file dialog")
    path = root / name
    decision = check_path(path, sandbox_dir=root)
    if (
        not decision.allow
        or not decision.resolved
        or Path(decision.resolved) != path
        or "%" in str(path)
        or not str(path).isprintable()
    ):
        raise ValueError("unavailable dialog target")
    return path


def _literal_rows(data: bytes, extension: str) -> bool:
    """Only plain delimited data. Inspect *every* cell, including unchecked fields."""
    if not 0 < len(data) <= _LIMIT or extension not in {".csv", ".tsv", ".md"}:
        return False
    try:
        text = data.decode("utf-8-sig")
        if re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u0085\u2028\u2029]|\r(?!\n)", text):
            return False
        lines = text.splitlines()
        if not 2 <= len(lines) <= MAX_ROWS + 2:
            return False
        width = 0
        header: set[str] = set()
        for i, line in enumerate(lines):
            if extension == ".md":
                if not line.startswith("|") or not line.endswith("|"):
                    return False
                fields = [value.strip(" ") for value in line[1:-1].split("|")]
            else:
                fields = next(
                    csv.reader([line], delimiter="," if extension == ".csv" else "\t", strict=True)
                )
            if not fields or len(fields) > 128 or (width and len(fields) != width):
                return False
            width = len(fields)
            if extension == ".md" and i == 1:
                if not all(re.fullmatch(r":?-{3,}:?", s) for s in fields):
                    return False
                continue
            for field in fields:
                value = unicodedata.normalize("NFKC", field).strip(" ")
                if not re.fullmatch(r"[\w][\w .,%-]{0,255}", value) or re.search(
                    r"[^\W\d_]\.[^\W\d_]", value
                ):
                    return False
                if i == 0:
                    if "," in value or value.casefold() in header:
                        return False
                    header.add(value.casefold())
        return 1 <= len(lines) - 1 - int(extension == ".md") <= MAX_ROWS
    except (csv.Error, UnicodeError, StopIteration):
        return False


@dataclass(frozen=True, repr=False)
class TableSource:
    owner: Window
    title: str
    root: Path
    name: str
    digest: str

    def destination(self) -> Path:
        path = dialog_path(self.root, self.name)
        info = path.lstat()
        if (
            path.resolve(strict=True) != path
            or not stat.S_ISREG(info.st_mode)
            or info.st_nlink != 1
            or getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
            or not 0 < info.st_size <= _LIMIT
            or not re.fullmatch(r"[a-f0-9]{64}", self.digest)
        ):
            raise ValueError("invalid table source")
        with path.open("rb") as stream:
            if not os.path.samestat(info, os.fstat(stream.fileno())):
                raise ValueError("file identity changed")
            data = stream.read(_LIMIT + 1)
        if (
            len(data) != info.st_size
            or hashlib.sha256(data).hexdigest() != self.digest
            or not _literal_rows(data, path.suffix.casefold())
        ):
            raise ValueError("unverified source table")
        return path

    @contextmanager
    def reading(self) -> Iterator[None]:
        """Block writes and replacement from the final recheck to the acknowledgement."""
        import win32con
        import win32file

        path = self.destination()
        handle = win32file.CreateFile(
            str(path),
            win32con.GENERIC_READ,
            win32con.FILE_SHARE_READ,
            None,
            win32con.OPEN_EXISTING,
            win32file.FILE_FLAG_OPEN_REPARSE_POINT,
            None,
        )
        try:
            self.destination()
            yield
            self.destination()
        finally:
            handle.Close()
