"""Bounded in-memory recovery for outputs produced by a private Office instance.

The enclosing one-use research checkpoint owns the lifetime and identity. There
are no persisted handles, model-supplied paths or calls to open a saved document
in an Office process. Both capture and restore run in the private staging area.
"""

from __future__ import annotations

import hashlib
import os
import stat
from dataclasses import dataclass, field
from pathlib import Path
from typing import TYPE_CHECKING

from .research_contract import Finding, Inquiry, ResearchStop, RunLog, fingerprint
from .research_delivery import DECK, DOCUMENT, PDF, SHEET, STANDARD, Delivery
from .review_checklist import CHECKLIST

if TYPE_CHECKING:
    from .office_recovery import LocalReportCache

_MAX_BYTES = 2 * 1024 * 1024
_PHASES = frozenset(
    {
        (SHEET,),
        (SHEET, DECK),
        STANDARD,
        (*STANDARD, DECK),
        (SHEET, DECK, DOCUMENT, PDF),
        (*STANDARD, DECK, CHECKLIST),
        (SHEET, DECK, DOCUMENT, PDF, CHECKLIST),
    }
)


def office_binding(
    target: Path, engine: str, plan: Inquiry, digest: str, delivery: Delivery | None
) -> str:
    return fingerprint(
        [str(target), engine, plan.as_dict(), digest, delivery.data() if delivery else None]
    )


def _require(ok: bool) -> None:
    if not ok:
        raise ResearchStop("office_checkpoint_mismatch", "verification_failed")


def _private_directory(folder: Path) -> None:
    info = folder.lstat()
    _require(
        stat.S_ISDIR(info.st_mode)
        and not (getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT)
    )


@dataclass(frozen=True, repr=False)
class _Part:
    name: str
    digest: str
    data: bytes


@dataclass(frozen=True, repr=False)
class _Snapshot:
    binding: str
    rows: tuple[Finding, ...]
    parts: tuple[_Part, ...]


@dataclass
class OfficeCheckpoint:
    """At most one verified prefix, discarded with the owning research state."""

    _saved: _Snapshot | None = field(default=None, init=False, repr=False)
    local: LocalReportCache | None = field(default=None, init=False, repr=False, compare=False)

    @property
    def empty(self) -> bool:
        return self._saved is None and self.local is None

    def capture(
        self,
        stage: Path,
        binding: str,
        readback: list[Finding],
        proofs: dict[str, str],
        log: RunLog,
        *,
        announce: bool = False,
    ) -> None:
        log.gate()
        _require(tuple(proofs) in _PHASES)
        _private_directory(stage)
        parts = []
        remaining = _MAX_BYTES
        for name, digest in proofs.items():
            log.gate()
            path = stage / name
            info = path.lstat()
            _require(
                stat.S_ISREG(info.st_mode)
                and info.st_nlink == 1
                and not (getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT)
            )
            if info.st_size > remaining:
                # Retain the smaller verified prefix, if any. A large report
                # can still be published, or regenerated after interruption.
                return
            with path.open("rb") as handle:
                _require(os.path.samestat(info, os.fstat(handle.fileno())))
                data = handle.read(remaining + 1)
            _require(0 < len(data) == info.st_size and hashlib.sha256(data).hexdigest() == digest)
            remaining -= len(data)
            parts.append(_Part(name, digest, data))
        log.gate()
        self._saved = _Snapshot(binding, tuple(readback), tuple(parts))
        if self.local is not None:
            self.local.save(self._saved, log)
        if announce:
            # A completed COM save alone cannot be resumed. Report the
            # boundary only after the verified bytes are in this session.
            log.add("office_stage_verified", files=len(parts), rows=len(readback))
            log.gate()

    def restore(
        self,
        stage: Path,
        binding: str,
        rows: list[Finding],
        expected: tuple[str, ...],
        log: RunLog,
    ) -> tuple[list[Finding], dict[str, str]] | None:
        saved = self._saved
        if self.local is not None:
            cached = self.local.load(binding, rows, expected, log)
            if cached is not None:
                _require(saved is None or saved == cached)
                if saved is None:
                    log.add("load_local_recovery", files=len(cached.parts))
                saved = self._saved = cached
        if not saved:
            return None
        log.gate()
        names = tuple(part.name for part in saved.parts)
        _require(
            saved.binding == binding
            and saved.rows == tuple(rows)
            and names in _PHASES
            and names == expected[: len(names)]
            and sum(len(part.data) for part in saved.parts) <= _MAX_BYTES
            and all(hashlib.sha256(part.data).hexdigest() == part.digest for part in saved.parts)
        )
        _private_directory(stage)
        _require(not any(stage.iterdir()))
        for part in saved.parts:
            log.gate()
            with (stage / part.name).open("xb") as handle:
                _require(handle.write(part.data) == len(part.data))
        log.gate()
        return list(saved.rows), {p.name: p.digest for p in saved.parts}

    def clear(self) -> None:
        self._saved = None
