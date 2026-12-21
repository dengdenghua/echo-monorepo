"""One-use local receipts for user-selected Windows table review stops.

Only numeric plan positions and digests cross a process boundary. No UI
reference, path, instruction, screenshot or imported data is serialized.
The original grant, row rules and output list have to come from the host.
"""

from __future__ import annotations

import json
import os
import re
import time
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, Any

from runtime.execution.misc.desktop_request import MAX_DESKTOP_FILES
from runtime.safety.auth.path_guard import check_path

from .office_recovery import _drive_ok, _protect, _regular
from .research_contract import fingerprint

if TYPE_CHECKING:
    from .computer_workflow_resume import _Progress

_MAGIC = b"EchoDesktopReview\x01"
_MAX = 32768
_TTL = 1800
_ERROR = "desktop checkpoint missing or mismatched"


def _require(ok: object) -> None:
    if not ok:
        raise ValueError(_ERROR)


def process_stamp(window: tuple[int, int]) -> str:
    """Bind the launch of the app as well as its title, HWND and PID."""
    import win32api
    import win32process

    hwnd, pid = window
    try:
        thread, owner = win32process.GetWindowThreadProcessId(hwnd)
        _require(thread and owner == pid)
        # PROCESS_QUERY_LIMITED_INFORMATION
        handle = win32api.OpenProcess(0x1000, False, pid)
        try:
            stamp = win32process.GetProcessTimes(handle)["CreationTime"]
            _require(tuple(win32process.GetWindowThreadProcessId(hwnd)) == (thread, owner))
            return fingerprint([thread, pid, stamp.isoformat()])
        finally:
            handle.Close()
    except Exception as error:
        raise ValueError("desktop process could not be rechecked") from error


def _digest(x: Any) -> str:
    if not isinstance(x, str) or not re.fullmatch("[a-f0-9]{64}", x):
        raise ValueError(_ERROR)
    return x


def _integers(v: Any, allowed: set[int]) -> tuple[int, ...]:
    _require(
        isinstance(v, list)
        and len(v) <= len(allowed)
        and all(type(i) is int and i in allowed for i in v)
        and len(v) == len(set(v))
    )
    return tuple(v)


def _payload(progress: _Progress, *, import_after: int = 0) -> bytes:
    _require(
        progress.new_files
        and progress.mode == "model"
        and (
            progress.table is None
            or (
                type(import_after) is int
                and 0 < import_after <= 7
                and len(progress.table.positions) == import_after
                and len(progress.confirmed) == len(progress.order) - 1
            )
        )
        and progress.window_set
    )
    # No dictionaries with untrusted keys. Round-trip validation before
    # creating the new file also rejects stray metadata from future modes.
    items = [
        *(progress.issued or (int(time.time()), int(time.monotonic()))),
        progress.window,
        sorted(progress.window_set),
        progress.order,
        progress.proposal,
        progress.decisions,
        [progress.confirmed[i] for i in progress.order[: len(progress.confirmed)]],
        [[i, sorted(inputs)] for i, inputs in sorted(progress.model_inputs.items())],
        [[i, sorted(names)] for i, names in sorted(progress.windows.items())],
        [[i, h] for i, h in sorted(progress.survey_commands.items())],
    ]
    if progress.table is not None:
        # A source index must refer to an independently confirmed file.
        # Never persist cell contents, names or an application handle.
        entry: list[Any] = [progress.table.positions, progress.table.binding]
        if progress.table.blank:
            entry.extend([progress.table.blank, progress.table.emptied])
        if progress.table.snapshots or progress.table.retained:
            _require(progress.table.blank and progress.table.snapshots)
            entry.extend([progress.table.snapshots, progress.table.retained])
        items.append(entry)
    return json.dumps(items, separators=(",", ":"), allow_nan=False).encode("ascii")


def _pairs(raw: Any, allowed: set[int]) -> dict[int, Any]:
    _require(isinstance(raw, list) and len(raw) <= len(allowed))
    result = {}
    for pair in raw:
        _require(isinstance(pair, list) and len(pair) == 2)
        index, data = pair
        _require(type(index) is int and index in allowed and index not in result)
        result[index] = data
    return result


def _decode(
    data: bytes, expected: dict[str, Any], points: tuple[int, ...], *, import_after: int = 0
) -> tuple[_Progress, bool]:
    from .computer_workflow_resume import _Progress

    _require(len(data) <= _MAX)
    items = json.loads(data)
    _require(isinstance(items, list) and len(items) in (11, 12))
    _require(type(import_after) is int and 0 <= import_after <= 7)
    partial = len(items) == 12
    if partial:
        _require(import_after)
    issued, tick, front, group, order, proposal, calls, verified, inputs, windows, survey = items[
        :11
    ]
    _require(type(issued) is int and type(tick) is int)
    live = 0 <= int(time.time()) - issued < _TTL and 0 <= int(time.monotonic()) - tick < _TTL
    files = expected["files"]
    n = len(files)
    _require(2 <= n <= MAX_DESKTOP_FILES and type(calls) is int and 1 <= calls <= 64)
    ids = set(range(1, n + 1))
    sequence = _integers(order, ids)
    first = _integers(proposal, ids)
    _require(
        len(first) == len(sequence) == n
        and isinstance(verified, list)
        and (
            (len(verified) == n - 1 and n - 1 not in points)
            if partial
            else (len(verified) in points and not (import_after and len(verified) == n - 1))
        )
        and 0 < len(verified) < n
    )
    confirmed = {j: _digest(s) for j, s in zip(sequence[: len(verified)], verified, strict=True)}
    pending = ids - set(confirmed)
    # Derive every hard edge from the fresh host envelope. A saved order
    # may never add, omit, reorder across or invent a row dependency.
    required = {
        i: set(_integers(spec.get("match_rows", {}).get("sources", []), ids))
        for i, spec in enumerate(files, 1)
    }
    _require(
        any(required.values())
        and all(required[j] <= set(sequence[:k]) for k, j in enumerate(sequence))
    )
    inferred = {i: set(_integers(src, required[i])) for i, src in _pairs(inputs, ids).items()}
    _require(isinstance(group, list) and 1 <= len(group) <= 32)
    owners = frozenset(_digest(item) for item in group)
    _require(len(owners) == len(group))
    bindings: dict[int, frozenset[str]] = {}
    for i, refs in _pairs(windows, pending).items():
        _require(isinstance(refs, list) and 1 <= len(refs) <= len(owners))
        bindings[i] = frozenset(_digest(item) for item in refs)
        _require(bindings[i] <= owners and len(bindings[i]) == len(refs))
    table = None
    if partial:
        from .computer_table_dialogs import TableCheckpoint

        entry = items[11]
        target = sequence[-1]
        _require(
            isinstance(entry, list)
            and len(entry) in (2, 4, 6)
            and import_after < len(required[target]) <= 8
            and {source for group_ids in required.values() for source in group_ids}
            == set(confirmed)
        )
        positions = _integers(entry[0], required[target])
        _require(len(positions) == import_after)
        table = TableCheckpoint(positions, _digest(entry[1]))
        if len(entry) >= 4:
            _require(type(entry[3]) is bool)
            snapshots: tuple[str, ...] = ()
            retained = 0
            if len(entry) == 6:
                _require(
                    isinstance(entry[4], list)
                    and len(entry[4]) == len(positions)
                    and type(entry[5]) is int
                    and 0 <= entry[5] < len(positions)
                    and not (entry[3] and entry[5])
                )
                snapshots = tuple(_digest(v) for v in entry[4])
                _require(len(set(snapshots)) == len(snapshots) and entry[2] not in snapshots)
                retained = entry[5]
            table = TableCheckpoint(
                positions, table.binding, _digest(entry[2]), entry[3], snapshots, retained
            )
    commands = {i: _digest(s) for i, s in _pairs(survey, pending).items()}
    return _Progress(
        window=_digest(front),
        order=sequence,
        confirmed=confirmed,
        prerequisites=required,
        model_inputs=inferred,
        proposal=first,
        mode="model",
        decisions=calls,
        windows=bindings,
        new_files=True,
        window_set=owners,
        survey_commands=commands,
        table=table,
        issued=(issued, tick),
    ), live


@dataclass(frozen=True, repr=False)
class LocalReview:
    path: Path
    identity: str
    directory: os.stat_result
    permissions: Any
    expected: dict[str, Any]
    points: tuple[int, ...]
    import_after: int = 0

    @classmethod
    def create(
        cls,
        root: Path,
        owner: str,
        scope: str,
        permissions: Any,
        expected: dict[str, Any],
        points: tuple[int, ...],
        *,
        import_after: int = 0,
    ) -> LocalReview:
        try:
            _require(
                _drive_ok(root)
                and (points or import_after)
                and permissions
                and type(import_after) is int
                and 0 <= import_after <= 7
            )
            info = root.lstat()
            key = fingerprint(
                [
                    "desktop-review",
                    _digest(owner),
                    _digest(scope),
                    str(root),
                    info.st_dev,
                    info.st_ino,
                ]
            )
            receipt = cls(
                root / (".echo-desktop-" + key + ".dpapi"),
                key,
                info,
                permissions,
                expected,
                points,
                import_after,
            )
            receipt._guard()
            return receipt
        except Exception as error:
            raise ValueError(_ERROR) from error

    def _guard(self) -> None:
        root = self.path.parent
        current = root.lstat()
        _require(
            _regular(current, directory=True)
            and os.path.samestat(current, self.directory)
            and root.resolve(strict=True) == root
        )
        check = check_path(self.path, sandbox_dir=root)
        _require(
            check.allow
            and check.resolved
            and Path(check.resolved) == self.path
            and self.permissions.allows_write(self.path)
        )

    def _entropy(self, handle: Any, *, deleting: bool = False) -> bytes:
        import win32file

        self._guard()
        info = win32file.GetFileInformationByHandle(handle)
        # BY_HANDLE_FILE_INFORMATION. Reject aliases and bind the bytes
        # to the actual file. Pending deletion changes the Windows link
        # count, so the handle must first pass the live-link check.
        _require(info[7] == (0 if deleting else 1) and not info[0] & 0x410 and (info[8] or info[9]))
        _require(info[5] == 0 and 0 <= info[6] <= _MAX)
        return _MAGIC + bytes.fromhex(
            fingerprint([self.identity, info[4], info[8], info[9], info[1].isoformat()])
        )

    def save(self, progress: _Progress) -> None:
        import win32con
        import win32file as wf

        try:
            raw = _payload(progress, import_after=self.import_after)
            parsed, live = _decode(raw, self.expected, self.points, import_after=self.import_after)
            _require(live and parsed == progress)
            self._guard()
            handle = wf.CreateFile(
                str(self.path),
                wf.GENERIC_READ | wf.GENERIC_WRITE | win32con.DELETE,
                0,
                None,
                wf.CREATE_NEW,
                wf.FILE_FLAG_OPEN_REPARSE_POINT,
                None,
            )
            try:
                # Delete on close until the *same handle* passed readback.
                entropy = self._entropy(handle)
                wf.SetFileInformationByHandle(handle, wf.FileDispositionInfo, True)
                blob = _MAGIC + _protect(raw, entropy)
                _require(len(blob) <= _MAX and wf.WriteFile(handle, blob) == (0, len(blob)))
                wf.FlushFileBuffers(handle)
                wf.SetFilePointer(handle, 0, wf.FILE_BEGIN)
                _require(
                    wf.ReadFile(handle, _MAX + 1) == (0, blob)
                    and self._entropy(handle, deleting=True) == entropy
                )
                wf.SetFileInformationByHandle(handle, wf.FileDispositionInfo, False)
            finally:
                handle.Close()
        except Exception as error:
            raise ValueError(_ERROR) from error

    def load(
        self,
        *,
        claim: bool = False,
        foreground: str = "",
        require_empty: bool = False,
        require_missing: int = 0,
    ) -> _Progress:
        """Read under an exclusive handle. Consume exactly once on claim."""
        import win32con
        import win32file as wf

        try:
            self._guard()
            handle = wf.CreateFile(
                str(self.path),
                wf.GENERIC_READ | (win32con.DELETE if claim else 0),
                0,
                None,
                wf.OPEN_EXISTING,
                wf.FILE_FLAG_OPEN_REPARSE_POINT,
                None,
            )
            try:
                entropy = self._entropy(handle)
                code, blob = wf.ReadFile(handle, _MAX + 1)
                _require(code == 0 and blob.startswith(_MAGIC) and len(blob) <= _MAX)
                raw = _protect(blob[len(_MAGIC) :], entropy, decrypt=True)
                progress, live = _decode(
                    raw, self.expected, self.points, import_after=self.import_after
                )
                _require(self._entropy(handle) == entropy)
                if (require_empty or require_missing) and live:
                    mark = progress.table
                    _require(
                        mark
                        and mark.blank
                        and type(require_missing) is int
                        and (
                            mark.emptied and not require_missing
                            if require_empty
                            else mark.retained > 0
                            and len(mark.positions) - mark.retained == require_missing
                        )
                    )
                if claim and (not live or not foreground or foreground == progress.window):
                    wf.SetFileInformationByHandle(handle, wf.FileDispositionInfo, True)
            finally:
                handle.Close()
            _require(live)
        except Exception as error:
            raise ValueError(_ERROR) from error
        if foreground and foreground != progress.window:
            raise ValueError("desktop refocus permission required")
        return progress
