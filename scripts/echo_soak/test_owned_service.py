"""Real, bounded helper processes only. No Echo service, sockets or live accounts."""

from __future__ import annotations

import contextlib
import json
import os
import subprocess
import sys
import time
from collections.abc import Iterator
from pathlib import Path
from unittest.mock import patch

import pytest

psutil = pytest.importorskip("psutil")

from scripts.echo_soak import owned_service  # noqa: E402
from scripts.echo_soak.owned_service import ServiceGroup  # noqa: E402

_HELPER = """
import json, os, subprocess, sys, time
count, exit_early = sys.argv[1:]
if sys.stdin.buffer.read(1) != b'1':
    sys.exit(2)
children = [subprocess.Popen(
    [sys._base_executable, '-I', '-S', '-c', 'import time; time.sleep(15)'],
    stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
) for _ in range(int(count))]
print(json.dumps([sys.prefix, os.getpid(), *[p.pid for p in children]]), flush=True)
if exit_early == 'no':
    time.sleep(15)
"""


@contextlib.contextmanager
def _helper(count: int = 0, *, exit_early: bool = False) -> Iterator[subprocess.Popen[bytes]]:
    env = os.environ.copy()
    executable = sys.executable
    if sys.platform == "win32":
        env["__PYVENV_LAUNCHER__"] = sys.executable
        interpreter = getattr(sys, "_base_executable", None)
        assert interpreter
        executable = interpreter
    with subprocess.Popen(
        [executable, "-B", "-c", _HELPER, str(count), "yes" if exit_early else "no"],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        start_new_session=sys.platform != "win32",
        env=env,
    ) as child:
        try:
            yield child
        finally:
            if child.poll() is None:
                child.kill()


def _start(child: subprocess.Popen[bytes], group: ServiceGroup) -> list[psutil.Process]:
    group.attach(child)
    assert {p.pid for p in group.members()} == {child.pid}
    assert child.stdin
    with child.stdin:
        child.stdin.write(b"1")
    # A pipe delivers the complete readiness record without racing Windows
    # file sharing checks between a rename and a second process opening it.
    assert child.stdout
    prefix, leader, *pids = json.loads(child.stdout.readline())
    assert Path(prefix) == Path(sys.prefix)
    assert leader == child.pid
    return [psutil.Process(pid) for pid in pids]


def _assert_stopped(processes: list[psutil.Process]) -> None:
    deadline = time.monotonic() + 5
    for proc in processes:
        with contextlib.suppress(psutil.NoSuchProcess):
            while proc.is_running() and proc.status() != psutil.STATUS_ZOMBIE:
                assert time.monotonic() < deadline, f"helper {proc.pid} survived"
                time.sleep(0.01)


def test_members_and_stop_survive_process_snapshot_failure() -> None:
    group = ServiceGroup()
    snapshot_error = OSError(1455, "simulated system commit exhaustion")
    with (
        _helper() as unrelated,
        _helper(1) as child,
        contextlib.closing(group),
        patch.object(psutil.Process, "children", side_effect=snapshot_error),
    ):
        descendants = _start(child, group)
        assert {p.pid for p in group.members()} == {child.pid, descendants[0].pid}
        with patch.object(psutil, "process_iter", side_effect=snapshot_error):
            group.stop()
        group.stop()
        assert child.poll() is not None
        _assert_stopped(descendants)
        assert not group.members()
        assert unrelated.poll() is None


def test_leader_exit_does_not_release_descendants() -> None:
    group = ServiceGroup()
    with _helper(1, exit_early=True) as child, contextlib.closing(group):
        descendants = _start(child, group)
        assert child.wait(timeout=5) == 0
        assert {p.pid for p in group.members()} == {descendants[0].pid}
        group.close()
        _assert_stopped(descendants)


def test_no_reassignment_after_attachment_or_close() -> None:
    group = ServiceGroup()
    with _helper() as one, _helper() as two:
        with contextlib.closing(group):
            group.attach(one)
            with pytest.raises(RuntimeError, match="reused"):
                group.attach(two)
        with pytest.raises(RuntimeError, match="reused"):
            group.attach(two)
        assert one.poll() is not None
        assert two.poll() is None


if sys.platform == "win32":

    def test_job_members_expand_without_global_enumeration() -> None:
        group = ServiceGroup()
        error = OSError(1455, "simulated system commit exhaustion")
        with (
            _helper(9) as child,
            contextlib.closing(group),
            patch.object(psutil, "process_iter", side_effect=error),
            patch.object(psutil, "pids", side_effect=error),
        ):
            descendants = _start(child, group)
            expected = {child.pid, *(p.pid for p in descendants)}
            assert len(expected) == 10
            assert {p.pid for p in group.members()} == expected
            with (
                patch.object(owned_service, "_job_pids", side_effect=error),
                patch.object(psutil, "Process", side_effect=error),
            ):
                group.stop()
        _assert_stopped(descendants)

    @pytest.mark.parametrize("operation", ["_assign", "_job_pids"])
    def test_failed_attachment_stops_gated_child(operation: str) -> None:
        group = ServiceGroup()
        with _helper(1) as child, contextlib.closing(group):
            with (
                patch.object(owned_service, operation, side_effect=OSError(1455, "low commit")),
                pytest.raises(OSError, match="low commit"),
            ):
                group.attach(child)
            assert child.poll() is not None
            assert not group.members()
            assert child.stdout and child.stdout.read() == b""

    def test_controller_abrupt_exit_closes_the_job() -> None:
        controller = """
import json, os
from scripts.echo_soak.test_owned_service import ServiceGroup, _helper, _start
group = ServiceGroup()
with _helper(1) as child:
    descendants = _start(child, group)
    print(json.dumps([child.pid, *(p.pid for p in descendants)]), flush=True)
    os._exit(73)
"""
        result = subprocess.run(
            [sys.executable, "-B", "-c", controller],
            cwd=Path(__file__).resolve().parents[2],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            timeout=10,
        )
        assert result.returncode == 73
        pids = json.loads(result.stdout)
        assert len(pids) == 2
        for pid in pids:
            with contextlib.suppress(psutil.NoSuchProcess):
                _assert_stopped([psutil.Process(pid)])

else:

    def test_rejects_parent_session_without_signalling_it() -> None:
        with (
            subprocess.Popen([sys.executable, "-c", "import time;time.sleep(2)"]) as child,
            contextlib.closing(ServiceGroup()) as group,
        ):
            with pytest.raises(RuntimeError, match="start_new_session"):
                group.attach(child)
            assert child.poll() is not None
