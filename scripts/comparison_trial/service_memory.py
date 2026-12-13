"""Sample a single owned service process, excluding its controller and descendants."""

from __future__ import annotations

import os
import subprocess
import sys

if sys.platform == "win32":
    import ctypes as ct
    from ctypes import wintypes as wt

    class _MemoryCounters(ct.Structure):
        """PROCESS_MEMORY_COUNTERS_EX, including the final private commit field."""

        _fields_ = [
            ("cb", wt.DWORD),
            ("page_faults", wt.DWORD),
            ("peak_working_set", ct.c_size_t),
            ("working_set", ct.c_size_t),
            ("peak_paged_pool", ct.c_size_t),
            ("paged_pool", ct.c_size_t),
            ("peak_nonpaged_pool", ct.c_size_t),
            ("nonpaged_pool", ct.c_size_t),
            ("pagefile", ct.c_size_t),
            ("peak_pagefile", ct.c_size_t),
            ("private_usage", ct.c_size_t),
        ]

    _kernel = ct.WinDLL("kernel32", use_last_error=True)
    _process_id = _kernel.GetProcessId
    _process_id.argtypes = (wt.HANDLE,)
    _process_id.restype = wt.DWORD
    _memory = ct.WinDLL("psapi", use_last_error=True).GetProcessMemoryInfo
    _memory.argtypes = (wt.HANDLE, ct.POINTER(_MemoryCounters), wt.DWORD)
    _memory.restype = wt.BOOL
    _handles = _kernel.GetProcessHandleCount
    _handles.argtypes = (wt.HANDLE, ct.POINTER(wt.DWORD))
    _handles.restype = wt.BOOL
    _times = _kernel.GetProcessTimes
    _times.argtypes = (wt.HANDLE, *([ct.POINTER(wt.FILETIME)] * 4))
    _times.restype = wt.BOOL

    def _windows_sample(child: subprocess.Popen) -> tuple[int, int, int, float]:
        # Borrow the original kernel handle. Never reopen by PID or close Popen's handle.
        handle = int(child._handle)
        pid = _process_id(handle)
        if not pid:
            raise ct.WinError(ct.get_last_error())
        if pid != child.pid:
            raise RuntimeError("Service handle does not match the child PID")
        memory = _MemoryCounters()
        memory.cb = ct.sizeof(memory)
        handles = wt.DWORD()
        created, exited, kernel, user = (wt.FILETIME() for _ in range(4))
        if not _memory(handle, ct.byref(memory), memory.cb):
            raise ct.WinError(ct.get_last_error())
        if not _handles(handle, ct.byref(handles)):
            raise ct.WinError(ct.get_last_error())
        if not _times(
            handle, ct.byref(created), ct.byref(exited), ct.byref(kernel), ct.byref(user)
        ):
            raise ct.WinError(ct.get_last_error())
        ticks = sum((t.dwHighDateTime << 32) | t.dwLowDateTime for t in (kernel, user))
        return memory.working_set, memory.private_usage, handles.value, ticks / 10_000_000


def _require_live(child: subprocess.Popen) -> None:
    if child.poll() is not None:
        raise RuntimeError("Service process exited during sampling")


def _linux_counters(raw: bytes, pid: int) -> tuple[int, int]:
    # The comm field can contain spaces and parentheses. State is field 3,
    # utime/stime are fields 14/15 (excluding child times), and RSS is field 24.
    name, separator, tail = raw.rpartition(b") ")
    fields = tail.split()
    if not separator or not name.startswith(f"{pid} (".encode()) or len(fields) < 22:
        raise RuntimeError("Invalid service process statistics")
    if fields[0] in (b"Z", b"X", b"x"):
        raise RuntimeError("Service process exited during sampling")
    return int(fields[21]), int(fields[11]) + int(fields[12])


def _linux_sample(child: subprocess.Popen) -> tuple[int, None, int, float]:
    # Pin this procfs directory before inspecting it, including across reaping
    # by another thread. No command line, environment or fd targets are read.
    proc = os.open(f"/proc/{child.pid}", os.O_RDONLY | os.O_DIRECTORY)
    try:
        _require_live(child)
        with os.fdopen(os.open("stat", os.O_RDONLY, dir_fd=proc), "rb") as stream:
            raw = stream.read()
        fds = os.open("fd", os.O_RDONLY | os.O_DIRECTORY, dir_fd=proc)
        try:
            handles = len(os.listdir(fds))
        finally:
            os.close(fds)
    finally:
        os.close(proc)
    pages, ticks = _linux_counters(raw, child.pid)
    rss = pages * os.sysconf("SC_PAGE_SIZE")
    cpu = ticks / os.sysconf("SC_CLK_TCK")
    return rss, None, handles, cpu


def sample_service(child: subprocess.Popen) -> dict[str, int | float | None]:
    """Read one live child's RSS, private commit, handles and cumulative CPU seconds.

    Linux reports open descriptor count and has no equivalent Windows private
    commit counter. A stopped or unmeasurable child raises instead of returning zeros.
    """
    if not isinstance(child, subprocess.Popen):
        raise TypeError("Expected a service Popen instance")
    _require_live(child)
    if sys.platform == "win32":
        rss, private, handles, cpu = _windows_sample(child)
    elif sys.platform == "linux":
        rss, private, handles, cpu = _linux_sample(child)
    else:
        raise NotImplementedError("Service sampling requires Windows or Linux")
    _require_live(child)
    return {
        "pid": child.pid,
        "rss_bytes": rss,
        "private_bytes": private,
        "handles": handles,
        "child_cpu_s": cpu,
    }
