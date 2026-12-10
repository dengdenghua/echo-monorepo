"""Post-action real-state verification & consecutive failure circuit breaker.

Distinguishes "a tool returned exit code 0 / reported success" from
"the intended state change actually took place on disk or in external state",
closing silent no-op loops across local/server agent execution.
"""

from __future__ import annotations

import hashlib
import json
import threading
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal, Protocol

VerificationStatus = Literal["verified", "not_verified", "unverified"]


def file_sha256(path: Path) -> str | None:
    """Return hex SHA-256 of ``path`` or ``None`` if absent or unreadable."""
    try:
        if not path.is_file():
            return None
        digest = hashlib.sha256()
        with path.open("rb") as fh:
            for chunk in iter(lambda: fh.read(65536), b""):
                digest.update(chunk)
        return digest.hexdigest()
    except OSError:
        return None


@dataclass(frozen=True, slots=True)
class ActionVerificationResult:
    status: VerificationStatus
    verifier: str
    expected: str
    observed: str
    evidence: dict[str, Any] = field(default_factory=dict)
    retry_hint: str = ""
    tool_reported_ok: bool = True

    @property
    def verified(self) -> bool:
        return self.status == "verified"

    @property
    def silent_noop(self) -> bool:
        return self.tool_reported_ok and self.status == "not_verified"

    def to_dict(self) -> dict[str, Any]:
        return {
            "status": self.status,
            "verifier": self.verifier,
            "expected": self.expected,
            "observed": self.observed,
            "evidence": dict(self.evidence),
            "retry_hint": self.retry_hint,
            "tool_reported_ok": self.tool_reported_ok,
            "silent_noop": self.silent_noop,
        }


class ActionVerifier(Protocol):
    @property
    def name(self) -> str: ...

    def verify(self, *, tool_reported_ok: bool = True) -> ActionVerificationResult: ...


class FileExistsVerifier:
    name = "file_exists"

    def __init__(
        self,
        path: Path,
        *,
        must_contain: str | None = None,
        min_bytes: int = 0,
    ) -> None:
        self._path = Path(path)
        self._must_contain = must_contain
        self._min_bytes = max(0, min_bytes)

    def verify(self, *, tool_reported_ok: bool = True) -> ActionVerificationResult:
        if not self._path.is_file():
            return ActionVerificationResult(
                status="not_verified",
                verifier=self.name,
                expected=f"file exists: {self._path.name}",
                observed="file missing",
                evidence={"path": str(self._path), "exists": False},
                retry_hint="Ensure the target path was created before reporting success.",
                tool_reported_ok=tool_reported_ok,
            )
        size = self._path.stat().st_size
        if size < self._min_bytes:
            return ActionVerificationResult(
                status="not_verified",
                verifier=self.name,
                expected=f"size >= {self._min_bytes} bytes",
                observed=f"size={size} bytes",
                evidence={"path": str(self._path), "size": size},
                retry_hint="File is smaller than expected; check whether write completed.",
                tool_reported_ok=tool_reported_ok,
            )
        if self._must_contain is not None:
            text = self._path.read_text(encoding="utf-8", errors="replace")
            if self._must_contain not in text:
                return ActionVerificationResult(
                    status="not_verified",
                    verifier=self.name,
                    expected=f"contains substring {self._must_contain!r}",
                    observed="substring absent",
                    evidence={"path": str(self._path), "size": size},
                    retry_hint="Verify the written file contains the expected update.",
                    tool_reported_ok=tool_reported_ok,
                )
        return ActionVerificationResult(
            status="verified",
            verifier=self.name,
            expected=f"file exists: {self._path.name}",
            observed=f"present ({size} bytes)",
            evidence={"path": str(self._path), "size": size, "sha256": file_sha256(self._path)},
            tool_reported_ok=tool_reported_ok,
        )


class FileChangedVerifier:
    """Detects silent no-op edits by comparing pre-action and post-action SHA-256 digests."""

    name = "file_changed"

    def __init__(self, path: Path, *, before_digest: str | None) -> None:
        self._path = Path(path)
        self._before = before_digest

    def verify(self, *, tool_reported_ok: bool = True) -> ActionVerificationResult:
        after = file_sha256(self._path)
        if after is None:
            return ActionVerificationResult(
                status="not_verified",
                verifier=self.name,
                expected="target file exists and digest changed",
                observed="target file missing",
                evidence={"before": self._before, "after": None},
                retry_hint="File was not written or was deleted.",
                tool_reported_ok=tool_reported_ok,
            )
        if after == self._before:
            return ActionVerificationResult(
                status="not_verified",
                verifier=self.name,
                expected=f"digest != {self._before or 'none'}",
                observed=f"unchanged digest {after}",
                evidence={"before": self._before, "after": after},
                retry_hint="Tool reported success but file contents did not change; inspect target match/diff.",
                tool_reported_ok=tool_reported_ok,
            )
        return ActionVerificationResult(
            status="verified",
            verifier=self.name,
            expected=f"digest != {self._before or 'none'}",
            observed=f"updated digest {after}",
            evidence={"before": self._before, "after": after},
            tool_reported_ok=tool_reported_ok,
        )


class JsonKeyVerifier:
    name = "json_key"

    def __init__(self, path: Path, *, key_path: str, expected_value: Any) -> None:
        self._path = Path(path)
        self._key_path = key_path
        self._expected = expected_value

    def verify(self, *, tool_reported_ok: bool = True) -> ActionVerificationResult:
        if not self._path.is_file():
            return ActionVerificationResult(
                status="not_verified",
                verifier=self.name,
                expected=f"{self._key_path} == {self._expected!r}",
                observed="json file missing",
                evidence={"path": str(self._path)},
                retry_hint="Create or persist the JSON state file first.",
                tool_reported_ok=tool_reported_ok,
            )
        try:
            current: Any = json.loads(self._path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as exc:
            return ActionVerificationResult(
                status="not_verified",
                verifier=self.name,
                expected=f"{self._key_path} == {self._expected!r}",
                observed=f"invalid json: {exc}",
                evidence={"path": str(self._path)},
                retry_hint="Fix invalid JSON syntax before verifying state.",
                tool_reported_ok=tool_reported_ok,
            )
        for segment in self._key_path.split("."):
            if isinstance(current, dict) and segment in current:
                current = current[segment]
            else:
                current = None
                break
        if current != self._expected:
            return ActionVerificationResult(
                status="not_verified",
                verifier=self.name,
                expected=f"{self._key_path} == {self._expected!r}",
                observed=f"{self._key_path} == {current!r}",
                evidence={"key_path": self._key_path, "actual": current},
                retry_hint=f"Update {self._key_path!r} to match expected state.",
                tool_reported_ok=tool_reported_ok,
            )
        return ActionVerificationResult(
            status="verified",
            verifier=self.name,
            expected=f"{self._key_path} == {self._expected!r}",
            observed=f"{self._key_path} == {current!r}",
            evidence={"key_path": self._key_path, "actual": current},
            tool_reported_ok=tool_reported_ok,
        )


class PredicateVerifier:
    def __init__(
        self,
        name: str,
        predicate: Callable[[], bool],
        expected_description: str,
        *,
        retry_hint: str = "",
    ) -> None:
        self.name = name
        self._predicate = predicate
        self._expected = expected_description
        self._retry_hint = retry_hint

    def verify(self, *, tool_reported_ok: bool = True) -> ActionVerificationResult:
        try:
            ok = bool(self._predicate())
        except Exception as exc:  # noqa: BLE001 — verification check must stay fail-safe
            return ActionVerificationResult(
                status="unverified",
                verifier=self.name,
                expected=self._expected,
                observed=f"verifier raised {type(exc).__name__}: {exc}",
                retry_hint=self._retry_hint,
                tool_reported_ok=tool_reported_ok,
            )
        if not ok:
            return ActionVerificationResult(
                status="not_verified",
                verifier=self.name,
                expected=self._expected,
                observed="predicate returned False",
                retry_hint=self._retry_hint
                or "State check did not pass; retry with an alternate approach.",
                tool_reported_ok=tool_reported_ok,
            )
        return ActionVerificationResult(
            status="verified",
            verifier=self.name,
            expected=self._expected,
            observed="predicate returned True",
            tool_reported_ok=tool_reported_ok,
        )


class CompositeActionVerifier:
    name = "composite"

    def __init__(self, verifiers: Sequence[ActionVerifier]) -> None:
        self._verifiers = list(verifiers)

    def verify(self, *, tool_reported_ok: bool = True) -> ActionVerificationResult:
        if not self._verifiers:
            return ActionVerificationResult(
                status="unverified",
                verifier=self.name,
                expected="at least one verifier",
                observed="empty verifier list",
                tool_reported_ok=tool_reported_ok,
            )
        passed: list[str] = []
        for verifier in self._verifiers:
            res = verifier.verify(tool_reported_ok=tool_reported_ok)
            if not res.verified:
                return res
            passed.append(res.verifier)
        return ActionVerificationResult(
            status="verified",
            verifier=self.name,
            expected=f"all {len(passed)} checks pass",
            observed=", ".join(passed),
            evidence={"checks": passed},
            tool_reported_ok=tool_reported_ok,
        )


class VerificationCircuitBreaker:
    """Trips after N consecutive unmet verifications even when tools reported success."""

    def __init__(
        self,
        *,
        max_consecutive_unmet: int = 3,
        on_trip: Callable[[str, ActionVerificationResult], None] | None = None,
    ) -> None:
        if max_consecutive_unmet < 1:
            raise ValueError("max_consecutive_unmet must be >= 1")
        self._limit = max_consecutive_unmet
        self._on_trip = on_trip
        self._lock = threading.RLock()
        self._counts: dict[str, int] = {}

    def record(self, run_id: str, result: ActionVerificationResult) -> dict[str, Any]:
        with self._lock:
            if result.status == "verified":
                self._counts[run_id] = 0
                return {
                    "tripped": False,
                    "consecutive_unmet": 0,
                    "status": result.status,
                    "retry_hint": "",
                }
            count = self._counts.get(run_id, 0) + 1
            self._counts[run_id] = count
            tripped = count >= self._limit
        if tripped and self._on_trip is not None:
            self._on_trip(run_id, result)
        return {
            "tripped": tripped,
            "consecutive_unmet": count,
            "status": result.status,
            "retry_hint": result.retry_hint,
        }


__all__ = [
    "ActionVerificationResult",
    "ActionVerifier",
    "CompositeActionVerifier",
    "FileChangedVerifier",
    "FileExistsVerifier",
    "JsonKeyVerifier",
    "PredicateVerifier",
    "VerificationCircuitBreaker",
    "VerificationStatus",
    "file_sha256",
]
