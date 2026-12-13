"""Constrain one disposable Echo server and its descendants to an OS-owned group."""

from __future__ import annotations

import contextlib
import os
import signal
import subprocess
import sys
import threading
from typing import Any

import psutil

if sys.platform == "win32":
    import ctypes as ct
    from ctypes import wintypes as wt

    # Windows SDK: JOBOBJECT_EXTENDED_LIMIT_INFORMATION. Keep native DWORD
    # versus ULONG_PTR/SIZE_T alignment, including on 64-bit interpreters.
    class _BasicLimits(ct.Structure):
        _fields_ = [
            ("PerProcessUserTimeLimit", ct.c_int64),
            ("PerJobUserTimeLimit", ct.c_int64),
            ("LimitFlags", wt.DWORD),
            ("MinimumWorkingSetSize", ct.c_size_t),
            ("MaximumWorkingSetSize", ct.c_size_t),
            ("ActiveProcessLimit", wt.DWORD),
            ("Affinity", ct.c_size_t),
            ("PriorityClass", wt.DWORD),
            ("SchedulingClass", wt.DWORD),
        ]

    class _ExtendedLimits(ct.Structure):
        _fields_ = [
            ("BasicLimitInformation", _BasicLimits),
            ("IoInfo", ct.c_uint64 * 6),
            ("ProcessMemoryLimit", ct.c_size_t),
            ("JobMemoryLimit", ct.c_size_t),
            ("PeakProcessMemoryUsed", ct.c_size_t),
            ("PeakJobMemoryUsed", ct.c_size_t),
        ]

    _kernel = ct.WinDLL("kernel32", use_last_error=True)
    _create = _kernel.CreateJobObjectW
    _create.argtypes = [wt.LPVOID, wt.LPCWSTR]
    _create.restype = wt.HANDLE
    _configure = _kernel.SetInformationJobObject
    _configure.argtypes = [wt.HANDLE, ct.c_int, wt.LPVOID, wt.DWORD]
    _configure.restype = wt.BOOL
    _assign = _kernel.AssignProcessToJobObject
    _assign.argtypes = [wt.HANDLE, wt.HANDLE]
    _assign.restype = wt.BOOL
    _query = _kernel.QueryInformationJobObject
    _query.argtypes = [wt.HANDLE, ct.c_int, wt.LPVOID, wt.DWORD, wt.LPDWORD]
    _query.restype = wt.BOOL
    _close = _kernel.CloseHandle
    _close.argtypes = [wt.HANDLE]
    _close.restype = wt.BOOL

    _EXTENDED_LIMIT_INFORMATION = 9
    _KILL_ON_JOB_CLOSE = 0x2000
    _BASIC_PROCESS_ID_LIST = 3
    _ERROR_MORE_DATA = 234

    def _new_job() -> int:
        limits = _ExtendedLimits()
        limits.BasicLimitInformation.LimitFlags = _KILL_ON_JOB_CLOSE
        # Anonymous and non-inheritable. Even abrupt controller termination
        # closes the only handle to this job, including after its leader exits.
        job = _create(None, None)
        if not job:
            raise ct.WinError(ct.get_last_error())
        if not _configure(job, _EXTENDED_LIMIT_INFORMATION, ct.byref(limits), ct.sizeof(limits)):
            error = ct.get_last_error()
            _close(job)
            raise ct.WinError(error)
        return job

    def _job_pids(job: int) -> set[int]:
        # JOBOBJECT_BASIC_PROCESS_ID_LIST starts with two DWORD counts
        # followed by a variable-length ULONG_PTR array. Never scan all PIDs.
        capacity = 8
        offset = 2 * ct.sizeof(wt.DWORD)
        while True:
            size = offset + capacity * ct.sizeof(ct.c_size_t)
            buf = ct.create_string_buffer(size)
            if _query(job, _BASIC_PROCESS_ID_LIST, buf, size, None):
                count = wt.DWORD.from_buffer(buf, ct.sizeof(wt.DWORD)).value
                if count <= capacity:
                    return set((ct.c_size_t * count).from_buffer(buf, offset))
            elif (error := ct.get_last_error()) != _ERROR_MORE_DATA:
                raise ct.WinError(error)
            capacity = max(capacity * 2, wt.DWORD.from_buffer(buf).value)


class ServiceGroup:
    """Single-use ownership boundary for one start/stop of a service.

    On Windows the caller starts the real interpreter (no venv redirector)
    blocked on stdin. Release that gate *only after* attach succeeds. On POSIX
    the caller must pass start_new_session=True to Popen.
    """

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._child: subprocess.Popen[Any] | None = None
        self._job: int | None = None
        self._closed = False

    def attach(self, child: subprocess.Popen[Any]) -> None:
        with self._lock:
            if self._closed or self._child is not None:
                raise RuntimeError("ServiceGroup cannot be reused")
            if child.poll() is not None:
                raise RuntimeError("Service exited before attachment")
            try:
                if sys.platform == "win32":
                    self._job = _new_job()
                    # Use the original Popen handle, never reopen a numeric PID.
                    handle = getattr(child, "_handle", None)
                    if handle is None:
                        raise RuntimeError("Popen did not provide a native process handle")
                    if not _assign(self._job, int(handle)):
                        raise ct.WinError(ct.get_last_error())
                    if child.pid not in _job_pids(self._job):
                        raise RuntimeError("Service did not join the job")
                elif os.getsid(child.pid) != child.pid or os.getpgid(child.pid) != child.pid:
                    raise RuntimeError("Service requires start_new_session=True")
                self._child = child
            except BaseException:
                # There cannot be descendants outside the job while the gate
                # is held. Kill only the exact Popen if assignment itself failed.
                try:
                    self.stop()
                finally:
                    if child.poll() is None:
                        child.kill()
                    child.wait(timeout=8)
                raise

    def members(self) -> list[psutil.Process]:
        with self._lock:
            if self._child is None:
                return []
            if sys.platform == "win32":
                assert self._job is not None
                processes = []
                for pid in _job_pids(self._job):
                    with contextlib.suppress(psutil.NoSuchProcess):
                        processes.append(psutil.Process(pid))
                # A short-lived member can disappear while psutil opens it.
                current = _job_pids(self._job)
                return [p for p in processes if p.pid in current]
            leader = self._child.pid
            result = []
            for process in psutil.process_iter():
                with contextlib.suppress(ProcessLookupError, PermissionError):
                    if os.getpgid(process.pid) == leader and os.getsid(process.pid) == leader:
                        result.append(process)
            return result

    def stop(self) -> None:
        with self._lock:
            self._closed = True
            child = self._child
            if sys.platform == "win32":
                # This is the critical low-commit path: no psutil calls,
                # process snapshots, per-member opens or helper processes.
                if self._job is not None:
                    if not _close(self._job):
                        raise ct.WinError(ct.get_last_error())
                    self._job = None
            elif child is not None:
                # A reaped leader's numeric PID could already have been reused.
                if child.poll() is not None and psutil.pid_exists(child.pid):
                    raise RuntimeError("Refusing to signal a reused service PID")
                with contextlib.suppress(ProcessLookupError):
                    os.killpg(child.pid, signal.SIGKILL)
            if child is not None:
                child.wait(timeout=8)
                self._child = None

    close = stop
