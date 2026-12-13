"""One mutation boundary for cooperating Echo writers on the same host.

Locks share one per-user namespace outside instance data directories, so
separate ECHO_HOME/ECHO_DATA_DIR settings do not split ownership of a shared
file. The OS releases handles on process death. Canonical paths resolve local
symlinks; this is not a distributed lock or coordination with unrelated writers.
"""

from __future__ import annotations

import asyncio
import hashlib
import os
import threading
from collections.abc import AsyncIterator, Iterable, Iterator
from contextlib import ExitStack, asynccontextmanager, contextmanager
from pathlib import Path

from runtime.platform.io.atomic import AtomicWriteError, _cross_process_lock

_HELD = threading.local()


class FileCoordinationConflict(PermissionError):
    pass


def _lock_root() -> Path:
    override = os.environ.get("ECHO_FILE_LOCK_DIR")
    if override is not None:
        root = Path(override).expanduser()
        if not override.strip() or not root.is_absolute():
            raise FileCoordinationConflict("ECHO_FILE_LOCK_DIR must be an absolute directory")
        return root.resolve()
    return Path.home() / ".echo" / "coordination" / "file-locks-v1"


def mount_write_lock_target(path: Path) -> Path:
    """Keep atomic-write sidecars outside user files and shared across mount aliases.

    A workspace editor can already hold the mutation lock in another thread.
    A separate namespace lets the inner rename lock also protect direct mount
    callers without trying to reacquire the editor's own transaction lock.
    """
    canonical = os.path.normcase(str(path.resolve()))
    return _lock_root() / "mount-writes-v1" / hashlib.sha256(canonical.encode()).hexdigest()


@contextmanager
def coordinate_file_mutations(
    paths: Iterable[str | Path], *, timeout_s: float = 0.0
) -> Iterator[None]:
    keys = sorted({os.path.normcase(str(Path(path).resolve())) for path in paths})
    try:
        owner = id(asyncio.current_task())
    except RuntimeError:
        owner = 0
    owners: dict[int, set[str]] = getattr(_HELD, "owners", {})
    _HELD.owners = owners
    held = owners.setdefault(owner, set())
    added: list[str] = []
    try:
        with ExitStack() as stack:
            for key in keys:
                if key in held:
                    continue
                target = _lock_root() / hashlib.sha256(key.encode()).hexdigest()
                try:
                    stack.enter_context(
                        _cross_process_lock(target, required=True, timeout_s=timeout_s)
                    )
                except AtomicWriteError as exc:
                    raise FileCoordinationConflict(
                        f"File is busy or cannot be locked: {key}"
                    ) from exc
                held.add(key)
                added.append(key)
            yield
    finally:
        held.difference_update(added)
        if not held:
            owners.pop(owner, None)


@asynccontextmanager
async def async_coordinate_file_mutations(paths: Iterable[str | Path]) -> AsyncIterator[None]:
    """Try to reserve the paths for the current asyncio task without waiting.

    Enter and unwind on the task's thread. A worker thread would lose task
    identity and could acquire a lock after its caller was cancelled. The
    synchronous context shares the process lock protocol and releases every
    handle before cancellation propagates, with no await during cleanup.
    """
    if asyncio.current_task() is None:
        raise RuntimeError("file coordination requires an asyncio task")
    with coordinate_file_mutations(paths, timeout_s=0.0):
        yield
