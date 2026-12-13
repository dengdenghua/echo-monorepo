"""Sampler checks using an isolated Python pipe helper, without opening any listener."""

from __future__ import annotations

import io
import os
import subprocess
import sys
from types import SimpleNamespace

import pytest

from scripts.comparison_trial import service_memory as memory

_HELPER = """
import os
import sys
import time

print("ready", flush=True)
if sys.stdin.buffer.read(1) == b"m":
    files = [open(os.devnull, "rb") for _ in range(8)]
    data = bytearray(4 * 1024 * 1024)
    for i in range(0, len(data), 4096):
        data[i] = 42
    until = time.process_time() + 0.05
    while time.process_time() < until:
        pass
    print("allocated", flush=True)
    sys.stdin.buffer.read(1)
"""


@pytest.fixture
def helper():
    if sys.platform not in {"win32", "linux"}:
        pytest.skip("Windows or Linux only")
    exe = sys._base_executable if sys.platform == "win32" else sys.executable
    with subprocess.Popen(
        [exe, "-I", "-B", "-c", _HELPER],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        env={key: os.environ[key] for key in ("SystemRoot", "WINDIR") if key in os.environ},
    ) as child:
        try:
            assert child.stdout.readline().strip() == b"ready"
            yield child
        finally:
            child.stdin.close()
            child.wait(timeout=10)


def test_single_child_counters_have_expected_units_and_respond_to_work(helper):
    before = memory.sample_service(helper)
    assert set(before) == {"pid", "rss_bytes", "private_bytes", "handles", "child_cpu_s"}
    assert before["pid"] == helper.pid
    assert isinstance(before["rss_bytes"], int) and before["rss_bytes"] > 0
    assert isinstance(before["handles"], int) and before["handles"] >= 3
    assert isinstance(before["child_cpu_s"], float) and before["child_cpu_s"] >= 0
    helper.stdin.write(b"m")
    helper.stdin.flush()
    assert helper.stdout.readline().strip() == b"allocated"
    after = memory.sample_service(helper)
    assert after["child_cpu_s"] > before["child_cpu_s"]
    assert after["handles"] >= before["handles"] + 8
    if sys.platform == "win32":
        assert isinstance(before["private_bytes"], int) and before["private_bytes"] > 0
        assert after["private_bytes"] >= before["private_bytes"] + 2**21
    else:
        assert before["private_bytes"] is after["private_bytes"] is None
    assert helper.poll() is None


def test_rejects_a_pid_instead_of_an_owned_popen():
    with pytest.raises(TypeError, match="Popen"):
        memory.sample_service(1000)


def test_stopped_child_is_never_reported_as_zero_usage(helper):
    helper.stdin.close()
    assert helper.wait(timeout=10) == 0
    with pytest.raises(RuntimeError, match="exited"):
        memory.sample_service(helper)


def test_discard_sample_if_exit_races_collection(helper, monkeypatch):
    name = "_windows_sample" if sys.platform == "win32" else "_linux_sample"
    read = getattr(memory, name)

    def finish(child):
        result = read(child)
        child.stdin.close()
        assert child.wait(timeout=10) == 0
        return result

    monkeypatch.setattr(memory, name, finish)
    with pytest.raises(RuntimeError, match="exited"):
        memory.sample_service(helper)


@pytest.mark.skipif(sys.platform != "win32", reason="Windows handle API")
def test_query_uses_only_the_original_kernel_handle_and_rejects_pid_mismatch(helper, monkeypatch):
    queried = []

    def wrong_pid(handle):
        queried.append(handle)
        return helper.pid + 1

    monkeypatch.setattr(memory, "_process_id", wrong_pid)
    with pytest.raises(RuntimeError, match="PID"):
        memory.sample_service(helper)
    assert queried == [int(helper._handle)]


@pytest.mark.skipif(sys.platform != "win32", reason="Windows handle API")
@pytest.mark.parametrize("api", ["_process_id", "_memory", "_handles", "_times"])
def test_native_read_failures_propagate_without_stopping_the_child(helper, monkeypatch, api):
    monkeypatch.setattr(memory, api, lambda *_: 0)
    with pytest.raises(OSError):
        memory.sample_service(helper)
    assert helper.poll() is None


def test_linux_stat_offsets_ignore_parentheses_and_descendant_cpu():
    # Fields 3 through 24 include utime=7, stime=11, cutime=100 and cstime=200.
    raw = b"123 (a ) strange name) S 4 5 6 7 8 9 10 11 12 13 7 11 100 200 18 19 20 21 22 23 42"
    assert memory._linux_counters(raw, 123) == (42, 18)
    for invalid in [raw[:15], raw.replace(b"123 (", b"124 ("), raw.replace(b") ", b""), b""]:
        with pytest.raises(RuntimeError, match="Invalid"):
            memory._linux_counters(invalid, 123)
    with pytest.raises(RuntimeError, match="exited"):
        memory._linux_counters(raw.replace(b") S", b") Z"), 123)


@pytest.mark.parametrize("unreadable", [False, True])
def test_linux_proc_directory_is_pinned_and_descriptors_are_closed(monkeypatch, unreadable):
    stat = io.BytesIO(b"123 (svc) S 4 5 6 7 8 9 10 11 12 13 7 11 0 0 18 19 20 21 22 23 42")
    closed = []

    def open_at(name, flags, *, dir_fd=None):
        return {("/proc/123", None): 7, ("stat", 7): 8, ("fd", 7): 9}[(name, dir_fd)]

    def descriptors(fd):
        assert fd == 9
        if unreadable:
            raise PermissionError
        return ["0", "1", "2"]

    fake_os = SimpleNamespace(
        O_RDONLY=0,
        O_DIRECTORY=1,
        open=open_at,
        fdopen=lambda fd, mode: stat,
        listdir=descriptors,
        close=closed.append,
        sysconf={"SC_PAGE_SIZE": 4096, "SC_CLK_TCK": 100}.__getitem__,
    )
    monkeypatch.setattr(memory, "os", fake_os)
    child = SimpleNamespace(pid=123, poll=lambda: None)
    if unreadable:
        with pytest.raises(PermissionError):
            memory._linux_sample(child)
    else:
        assert memory._linux_sample(child) == (42 * 4096, None, 3, 0.18)
    assert stat.closed
    assert closed == [9, 7]
