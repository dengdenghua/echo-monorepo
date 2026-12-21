"""Optional, user-scoped recovery of verified report bytes across Windows restarts.

Only an approved, fresh preview can open this cache. A file contains no user
instruction, permissions, serialized Python objects, URLs or filenames apart
from the contents of the verified deliverables. The current live run supplies
all paths, allowed filenames, values, Office order and source proofs.
"""

from __future__ import annotations

import hashlib
import os
import secrets
import stat
import struct
import sys
import time
from dataclasses import asdict, dataclass, field, replace
from pathlib import Path
from typing import TYPE_CHECKING, Any

from runtime.safety.auth.path_guard import check_path

from .office_checkpoint import _MAX_BYTES, _PHASES, OfficeCheckpoint, _Part, _Snapshot
from .research_contract import Finding, ResearchStop, RunLog, fingerprint

if TYPE_CHECKING:
    from .browser_research import ResearchState


def source_fingerprint(state: ResearchState) -> str:
    """Include all visited source and table proofs, even for rows filtered out."""
    evidence = replace(
        state,
        steps=0,
        sections=[],
        sides=(),
        office=OfficeCheckpoint(),
        report_preview=None,
        preview_shown=False,
        preview_approved=False,
        delivery=None,
    )
    # The per-display approval code must change across restarts. It is
    # neither website evidence nor a field in the persisted v1 identity.
    source = asdict(evidence)
    source.pop("preview_code")
    # The display diff depends on the preceding preview, not on source
    # evidence. Preserve the original v1 key and value on a fresh read.
    source.pop("preview_revision")
    source["preview_changed_rows"] = None
    return fingerprint([source, [source_fingerprint(side) for side in state.sides]])


_TTL = 1800
_MAGIC = b"EchoOffice\x01"
_LIMIT = _MAX_BYTES + 65536
_HEADER = struct.Struct(">Q32s32sB")
_ITEM = struct.Struct(">I32s")


def _require(ok: bool) -> None:
    if not ok:
        raise ResearchStop("local_recovery_mismatch", "verification_failed")


def _protect(data: bytes, owner: bytes, *, decrypt: bool = False) -> bytes:
    # Current user only. UI_FORBIDDEN prevents a password or consent prompt.
    import win32crypt

    try:
        if decrypt:
            return bytes(win32crypt.CryptUnprotectData(data, owner, None, None, 1)[1])
        return bytes(win32crypt.CryptProtectData(data, None, owner, None, None, 1))
    except Exception as exc:
        # pywin32 uses a platform-specific exception class. Never emit the bytes.
        raise ResearchStop(
            "local_recovery_mismatch" if decrypt else "local_recovery_unavailable",
            "verification_failed",
        ) from exc


def _drive_ok(path: Path) -> bool:
    if sys.platform != "win32" or not path.is_absolute() or len(path.drive) != 2:
        return False
    from win32file import GetDriveType

    return GetDriveType(path.anchor) == 3


def _regular(info: os.stat_result, *, directory: bool = False) -> bool:
    return bool(
        not (getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT)
        and (
            stat.S_ISDIR(info.st_mode)
            if directory
            else stat.S_ISREG(info.st_mode) and info.st_nlink == 1
        )
    )


def _packet(snapshot: _Snapshot, sources: str, started: int) -> bytes:
    _require(tuple(p.name for p in snapshot.parts) in _PHASES)
    _require(sum(len(p.data) for p in snapshot.parts) <= _MAX_BYTES)
    body = [
        _HEADER.pack(
            started, bytes.fromhex(snapshot.binding), bytes.fromhex(sources), len(snapshot.parts)
        )
    ]
    for part in snapshot.parts:
        _require(bool(part.data) and hashlib.sha256(part.data).hexdigest() == part.digest)
        body.extend((_ITEM.pack(len(part.data), bytes.fromhex(part.digest)), part.data))
    return b"".join(body)


def _unpack(
    data: bytes,
    binding: str,
    sources: str,
    expected: tuple[str, ...],
    rows: list[Finding],
    now: int,
) -> tuple[_Snapshot | None, int]:
    _require(_HEADER.size <= len(data) <= _LIMIT)
    started, old_binding, old_proof, size = _HEADER.unpack_from(data)
    _require(0 < started <= now and 1 <= size <= 5)
    if now - started >= _TTL or old_binding.hex() != binding or old_proof.hex() != sources:
        return None, 0
    _require(size <= len(expected) and expected[:size] in _PHASES)
    parts = []
    offset = _HEADER.size
    budget = _MAX_BYTES
    for name in expected[:size]:
        _require(offset + _ITEM.size <= len(data))
        length, digest = _ITEM.unpack_from(data, offset)
        offset += _ITEM.size
        _require(0 < length <= budget and offset + length <= len(data))
        content = data[offset : offset + length]
        _require(hashlib.sha256(content).digest() == digest)
        parts.append(_Part(name, digest.hex(), content))
        offset += length
        budget -= length
    _require(offset == len(data))
    return _Snapshot(binding, tuple(rows), tuple(parts)), started


@dataclass(repr=False)
class LocalReportCache:
    """One encrypted prefix. Protect each replacement against stale or redirected files."""

    path: Path
    owner: bytes
    sources: str
    permissions: Any
    directory: os.stat_result
    digest: bytes = field(default=b"", init=False)
    started: int = field(default=0, init=False)
    opened: bool = field(default=False, init=False)

    @classmethod
    def create(cls, root: Path, identity: str, sources: str, permissions: Any) -> LocalReportCache:
        try:
            if not _drive_ok(root):
                raise ResearchStop("local_recovery_unavailable", "needs_user_takeover")
            info = root.lstat()
            _require(_regular(info, directory=True) and root.resolve(strict=True) == root)
            owner = fingerprint(["echo-report-v1", identity, str(root), info.st_dev, info.st_ino])
            path = root / (".echo-recovery-" + owner + ".dpapi")
            cache = cls(path, _MAGIC + bytes.fromhex(owner), sources, permissions, info)
            cache._guard(path)
            return cache
        except (ImportError, OSError, ValueError) as exc:
            raise ResearchStop("local_recovery_unavailable", "needs_user_takeover") from exc

    def _guard(self, path: Path) -> None:
        root = self.path.parent
        current = root.lstat()
        _require(_regular(current, directory=True) and os.path.samestat(current, self.directory))
        _require(path.parent == root and root.resolve(strict=True) == root)
        check = check_path(path, sandbox_dir=root)
        if (
            not check.allow
            or not check.resolved
            or Path(check.resolved) != path
            or not self.permissions.allows_write(path)
        ):
            raise ResearchStop("local_recovery_unavailable", "needs_user_takeover")

    def _read(self) -> bytes:
        self._guard(self.path)
        try:
            info = self.path.lstat()
        except FileNotFoundError:
            return b""
        _require(_regular(info) and len(_MAGIC) < info.st_size <= _LIMIT)
        with self.path.open("rb") as f:
            _require(os.path.samestat(info, os.fstat(f.fileno())))
            data = f.read(_LIMIT + 1)
        _require(data.startswith(_MAGIC) and len(data) == info.st_size)
        return data

    def _check_current(self) -> None:
        raw = self._read()
        _require(self.opened and (hashlib.sha256(raw).digest() if raw else b"") == self.digest)

    def load(
        self, binding: str, rows: list[Finding], expected: tuple[str, ...], log: RunLog
    ) -> _Snapshot | None:
        log.gate()
        try:
            encrypted = self._read()
            if not encrypted:
                self.opened = True
                return None
            plain = _protect(encrypted[len(_MAGIC) :], self.owner, decrypt=True)
            snap, self.started = _unpack(
                plain, binding, self.sources, expected, rows, int(time.time())
            )
            self.digest = hashlib.sha256(encrypted).digest()
            self.opened = True
            if not snap:
                # Never delete unknown bytes. Only a matching owner and a
                # new, independently approved preview can retire stale data.
                self.discard()
                log.add("discard_stale_recovery")
            return snap
        except (OSError, ValueError, ImportError) as exc:
            raise ResearchStop("local_recovery_unavailable", "needs_user_takeover") from exc

    def save(self, snapshot: _Snapshot, log: RunLog) -> None:
        log.gate()
        try:
            self._check_current()
            now = int(time.time())
            if not self.started:
                self.started = now
            if not self.started <= now < self.started + _TTL:
                self.discard()
                return
            encrypted = _MAGIC + _protect(_packet(snapshot, self.sources, self.started), self.owner)
            _require(len(encrypted) <= _LIMIT)
            temp = self.path.with_suffix("." + secrets.token_hex(12) + ".tmp")
            self._guard(temp)
            claimed = None
            try:
                with temp.open("xb") as out:
                    claimed = os.fstat(out.fileno())
                    _require(out.write(encrypted) == len(encrypted))
                    out.flush()
                    os.fsync(out.fileno())
                log.gate()
                self._check_current()
                current = temp.lstat()
                _require(_regular(current) and os.path.samestat(current, claimed))
                if self.digest:
                    os.replace(temp, self.path)
                else:
                    # On Windows rename rejects a new destination created by another writer.
                    os.rename(temp, self.path)
                claimed = None
            finally:
                if claimed is not None and os.path.samestat(temp.lstat(), claimed):
                    temp.unlink()
            self.digest = hashlib.sha256(encrypted).digest()
            self._check_current()
            log.add("save_local_recovery", files=len(snapshot.parts))
        except (OSError, ValueError, ImportError) as exc:
            raise ResearchStop("local_recovery_unavailable", "needs_user_takeover") from exc

    def discard(self) -> None:
        if self.digest:
            self._check_current()
            self.path.unlink()
            self.digest = b""
