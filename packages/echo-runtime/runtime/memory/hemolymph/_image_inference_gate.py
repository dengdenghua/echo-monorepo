"""Bounded in-process and cross-process model inference slot gating."""

from __future__ import annotations

import contextlib
import errno
import math
import os
import stat
import threading
import time
from collections.abc import Callable
from pathlib import Path

from runtime.platform.process.paths import app_paths


class ImageInferenceResourceBusy(RuntimeError):
    """The bounded local inference budget is currently occupied."""

    code = "image_inference_busy"


class ImageInferenceCancelled(RuntimeError):
    """A waiting inference request was cancelled before it acquired a slot."""

    code = "image_inference_cancelled"


class ImageInferencePaused(RuntimeError):
    """A waiting inference request was paused before it acquired a slot."""

    code = "image_inference_paused"


class _InferenceSlotBusy(Exception):
    """One cross-process inference slot is held by another worker."""


class _InferenceGateUnavailable(Exception):
    """The optional cross-process inference gate cannot be used safely."""


class _InferenceProcessLease:
    """An advisory OS lock held for the duration of one native model call."""

    __slots__ = ("_descriptor", "_windows")

    def __init__(self, descriptor: int, *, windows: bool) -> None:
        self._descriptor = descriptor
        self._windows = windows

    def release(self) -> None:
        descriptor = self._descriptor
        if descriptor < 0:
            return
        self._descriptor = -1
        try:
            if self._windows:
                import msvcrt

                os.lseek(descriptor, 0, os.SEEK_SET)
                msvcrt.locking(descriptor, msvcrt.LK_UNLCK, 1)
            else:
                import fcntl

                fcntl.flock(descriptor, fcntl.LOCK_UN)
        except (ImportError, OSError):  # best-effort: flock unlock before fd close
            pass
        finally:
            with contextlib.suppress(OSError):
                os.close(descriptor)


_INFERENCE_CONDITION = threading.Condition()
_INFERENCE_ACTIVE = 0
_INFERENCE_WAITERS = 0
_DEFAULT_INFERENCE_LIMIT = 1
_MAX_INFERENCE_LIMIT = 4
_DEFAULT_INFERENCE_WAIT_SECONDS = 2.0
_MAX_INFERENCE_WAIT_SECONDS = 30.0
_DEFAULT_IMAGE_EMBED_BATCH_SIZE = 8
_MAX_IMAGE_EMBED_BATCH_SIZE = 64


def _inference_limit() -> int:
    raw = os.environ.get("ECHO_IMAGE_MAX_CONCURRENT_INFERENCE", "").strip()
    try:
        value = int(raw) if raw else _DEFAULT_INFERENCE_LIMIT
    except ValueError:
        value = _DEFAULT_INFERENCE_LIMIT
    return max(1, min(value, _MAX_INFERENCE_LIMIT))


def _inference_wait_seconds() -> float:
    raw = os.environ.get("ECHO_IMAGE_INFERENCE_WAIT_SECONDS", "").strip()
    try:
        value = float(raw) if raw else _DEFAULT_INFERENCE_WAIT_SECONDS
    except ValueError:
        value = _DEFAULT_INFERENCE_WAIT_SECONDS
    if not math.isfinite(value):
        value = _DEFAULT_INFERENCE_WAIT_SECONDS
    return max(0.0, min(value, _MAX_INFERENCE_WAIT_SECONDS))


def image_embed_batch_size() -> int:
    """Return the bounded number of images sent to one CLIP call."""
    raw = os.environ.get("ECHO_IMAGE_EMBED_BATCH_SIZE", "").strip()
    try:
        value = int(raw) if raw else _DEFAULT_IMAGE_EMBED_BATCH_SIZE
    except ValueError:
        value = _DEFAULT_IMAGE_EMBED_BATCH_SIZE
    return max(1, min(value, _MAX_IMAGE_EMBED_BATCH_SIZE))


def _inference_gate_directory(*, create: bool = True) -> Path | None:
    """Return the trusted local gate directory, or ``None`` to fail open."""
    raw = os.environ.get("ECHO_IMAGE_INFERENCE_GATE_DIR", "").strip()
    try:
        directory = Path(raw).expanduser() if raw else app_paths().data_dir / "image-inference-gate"
        if directory.is_symlink():
            return None
        if create:
            directory.mkdir(parents=True, exist_ok=True)
        elif not directory.exists():
            return None
        if not directory.is_dir() or directory.is_symlink():
            return None
        if os.name != "nt":
            with contextlib.suppress(OSError):
                os.chmod(directory, 0o700)
        return directory
    except (OSError, RuntimeError, ValueError):
        return None


def _lock_error_is_busy(exc: OSError) -> bool:
    return exc.errno in {errno.EACCES, errno.EAGAIN, errno.EDEADLK} or getattr(
        exc, "winerror", None
    ) in {33, 36}


def _acquire_process_slot(path: Path) -> _InferenceProcessLease:
    if path.is_symlink():
        raise _InferenceGateUnavailable("unsafe inference gate slot")
    flags = os.O_RDWR | os.O_CREAT
    if hasattr(os, "O_NOFOLLOW"):
        flags |= os.O_NOFOLLOW
    try:
        descriptor = os.open(path, flags, 0o600)
    except OSError as exc:
        raise _InferenceGateUnavailable("inference gate slot unavailable") from exc
    try:
        if not stat.S_ISREG(os.fstat(descriptor).st_mode):
            raise _InferenceGateUnavailable("inference gate slot is not a file")
        if os.name == "nt":
            import msvcrt

            os.lseek(descriptor, 0, os.SEEK_SET)
            msvcrt.locking(descriptor, msvcrt.LK_NBLCK, 1)
        else:
            import fcntl

            fcntl.flock(descriptor, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except _InferenceGateUnavailable:
        with contextlib.suppress(OSError):
            os.close(descriptor)
        raise
    except ImportError as exc:
        with contextlib.suppress(OSError):
            os.close(descriptor)
        raise _InferenceGateUnavailable("inference gate locking unavailable") from exc
    except OSError as exc:
        with contextlib.suppress(OSError):
            os.close(descriptor)
        if _lock_error_is_busy(exc):
            raise _InferenceSlotBusy from exc
        raise _InferenceGateUnavailable("inference gate locking failed") from exc
    return _InferenceProcessLease(descriptor, windows=os.name == "nt")


def _try_process_slot(limit: int) -> tuple[bool, _InferenceProcessLease | None]:
    """Try each local OS slot; return ``(shared, lease)``."""
    directory = _inference_gate_directory()
    if directory is None:
        return False, None
    for index in range(limit):
        try:
            return True, _acquire_process_slot(directory / f"slot-{index}.lock")
        except _InferenceSlotBusy:
            continue
        except _InferenceGateUnavailable:
            return False, None
    return True, None


def image_inference_status() -> dict[str, int | float | bool]:
    """Return bounded, non-secret local inference resource observations."""
    with _INFERENCE_CONDITION:
        active = _INFERENCE_ACTIVE
        waiting = _INFERENCE_WAITERS
    limit = _inference_limit()
    return {
        "maxConcurrent": limit,
        "active": active,
        "waiting": waiting,
        "available": max(0, limit - active),
        "processShared": _inference_gate_directory(create=False) is not None,
    }


@contextlib.contextmanager
def inference_slot(
    *,
    should_cancel: Callable[[], bool] | None = None,
    should_pause: Callable[[], bool] | None = None,
    timeout: float | None = None,
):
    """Acquire one bounded model-inference slot with cooperative backoff."""
    global _INFERENCE_ACTIVE, _INFERENCE_WAITERS
    wait_seconds = _inference_wait_seconds() if timeout is None else max(0.0, float(timeout))
    wait_seconds = min(wait_seconds, _MAX_INFERENCE_WAIT_SECONDS)
    deadline = time.monotonic() + wait_seconds
    process_lease: _InferenceProcessLease | None = None
    with _INFERENCE_CONDITION:
        _INFERENCE_WAITERS += 1
        try:
            while True:
                if should_cancel is not None and should_cancel():
                    raise ImageInferenceCancelled(ImageInferenceCancelled.code)
                if should_pause is not None and should_pause():
                    raise ImageInferencePaused(ImageInferencePaused.code)
                limit = _inference_limit()
                if limit > _INFERENCE_ACTIVE:
                    process_shared, candidate = _try_process_slot(limit)
                    if not process_shared or candidate is not None:
                        process_lease = candidate
                        _INFERENCE_ACTIVE += 1
                        break
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise ImageInferenceResourceBusy(ImageInferenceResourceBusy.code)
                _INFERENCE_CONDITION.wait(min(0.25, remaining))
        finally:
            _INFERENCE_WAITERS -= 1
    try:
        yield
    finally:
        if process_lease is not None:
            process_lease.release()
        with _INFERENCE_CONDITION:
            _INFERENCE_ACTIVE -= 1
            _INFERENCE_CONDITION.notify_all()
