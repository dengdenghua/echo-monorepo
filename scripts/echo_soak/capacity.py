"""Host capacity and child accounting without enumerating unrelated processes."""

from __future__ import annotations

import ctypes
import os
import subprocess
import sys
import time
from contextlib import suppress

import psutil


class _PerformanceInfo(ctypes.Structure):
    _fields_ = [
        ("size", ctypes.c_uint32),
        *[
            (name, ctypes.c_size_t)
            for name in (
                "commit_total",
                "commit_limit",
                "commit_peak",
                "physical_total",
                "physical_available",
                "system_cache",
                "kernel_total",
                "kernel_paged",
                "kernel_nonpaged",
                "page_size",
            )
        ],
        ("handles", ctypes.c_uint32),
        ("processes", ctypes.c_uint32),
        ("threads", ctypes.c_uint32),
    ]


if os.name == "nt":
    _get_info = ctypes.WinDLL("psapi", use_last_error=True).GetPerformanceInfo
    _get_info.argtypes = (ctypes.POINTER(_PerformanceInfo), ctypes.c_uint32)
    _get_info.restype = ctypes.c_int


def capacity():
    """Return available physical and remaining system commit in MiB, separately."""
    if os.name != "nt":
        return psutil.virtual_memory().available // 2**20, None
    data = _PerformanceInfo()
    data.size = ctypes.sizeof(data)
    if not _get_info(ctypes.byref(data), data.size):
        raise ctypes.WinError(ctypes.get_last_error())
    return (
        data.physical_available * data.page_size // 2**20,
        max(0, data.commit_limit - data.commit_total) * data.page_size // 2**20,
    )


def allocation_failure(exc):
    return (
        isinstance(exc, MemoryError)
        or isinstance(exc, OSError)
        and (getattr(exc, "winerror", None) in (8, 14, 1450, 1455) or exc.errno == 12)
    )


def await_capacity(board, *, minimum=768, limit=300):
    """Defer only expensive fault injections. Never count a deferred probe as successful."""
    start = time.monotonic()
    announced = False
    while True:
        try:
            _, left = capacity()
        except (OSError, MemoryError) as exc:
            if not allocation_failure(exc):
                raise
            if time.monotonic() - start >= limit:
                raise RuntimeError("无法读取系统提交余量") from exc
            board.event("内存压力导致系统指标暂不可用，稍后重试")
            board.progress()
            board.wait(5)
            continue
        if left is None or left >= minimum:
            if announced:
                board.event(f"系统提交余量恢复到 {left} MiB，继续测试", "ok")
            return
        if not announced:
            board.event(f"系统提交余量 {left} MiB，暂缓新增测试负载")
            announced = True
        if time.monotonic() - start >= limit:
            raise RuntimeError("系统提交余量持续不足，无法安全继续压测")
        board.progress()
        board.wait(5)


def start_process(*args, **kwargs):
    # Retry only process creation failures, never a child that already ran.
    for attempt in range(4):
        try:
            return subprocess.Popen(*args, **kwargs)
        except OSError as exc:
            if attempt == 3 or not allocation_failure(exc):
                raise
            time.sleep(3)
    raise AssertionError("unreachable")


def run_worker(board, args, *, capture_output, timeout, env, **kwargs):
    # Keep an exact Popen handle to the short-lived worker for both measurement and cleanup.
    if os.name == "nt":
        env["__PYVENV_LAUNCHER__"] = sys.executable
        args = [sys._base_executable, *args[1:]]
    if not capture_output:
        raise ValueError("captured worker output required")
    with start_process(
        args, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, **kwargs
    ) as child:
        try:
            with suppress(psutil.NoSuchProcess):
                board.worker = psutil.Process(child.pid)
            out, err = child.communicate(timeout=timeout)
            return subprocess.CompletedProcess(args, child.returncode, out, err)
        finally:
            board.worker = None
            if child.poll() is None:
                with suppress(ProcessLookupError):
                    child.kill()
                child.wait(timeout=8)
