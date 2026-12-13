"""Fault-injection regressions. Never drive the host to memory exhaustion."""

from __future__ import annotations

import json
import os
import subprocess
import sys
import threading
import time
from pathlib import Path
from unittest.mock import Mock, patch

import pytest

psutil = pytest.importorskip("psutil")

from scripts.echo_soak import capacity, monitor  # noqa: E402


def exhausted():
    error = OSError("simulated Windows commit exhaustion")
    error.winerror = 1455
    return error


def stub(tmp_path):
    board = monitor.Dashboard.__new__(monitor.Dashboard)
    board.root = tmp_path
    board.samples = []
    board.controller = psutil.Process()
    board.members = list
    board.worker = None
    board.last_cpu = {}
    board.last_at = time.monotonic()
    board.pressure = False
    board.lock = threading.RLock()
    board.event = Mock()
    board.stop = threading.Event()
    board.failure = None
    board.counts = dict.fromkeys(monitor.COUNTERS, 0)
    board.ready = True
    board.progress()
    board.retries = 0
    return board


def test_monitor_uses_only_registered_members_even_if_inventory_fails(tmp_path):
    board = stub(tmp_path)
    with patch.object(psutil.Process, "children", side_effect=exhausted()) as scan:
        board._sample()
    scan.assert_not_called()
    assert board.samples[0]["rss_mb"] > 0
    if os.name == "nt":
        assert board.samples[0]["private_mb"] > 0
        assert board.samples[0]["commit_free_mb"] is not None


def test_commit_pressure_differs_from_physical_availability(tmp_path):
    board = stub(tmp_path)
    with patch.object(monitor, "capacity", side_effect=[(3100, 256), (3100, 220), (3100, 1250)]):
        board._sample()
        board._sample()
        board._sample()
    assert board.event.call_count == 2
    assert board.samples[0]["free_mb"] == 3100
    assert board.samples[0]["commit_free_mb"] == 256
    assert not board.pressure


def test_low_commit_does_not_turn_missing_threads_into_zero(tmp_path):
    board = stub(tmp_path)
    with patch.object(psutil.Process, "num_threads", side_effect=exhausted()):
        board._sample()
    assert board.samples[0]["threads"] is None
    assert json.loads((tmp_path / "resource-warnings.jsonl").read_text())["missing"] == "threads"


def test_recover_transient_1455_and_report_retry(tmp_path):
    board = stub(tmp_path)
    board.stop.wait = Mock()
    board._sample = Mock(side_effect=[exhausted(), None])
    board._publish = Mock(side_effect=lambda **kw: board.stop.set())
    board._watch()
    assert board.failure is None
    assert board.retries == 1
    assert board._sample.call_count == 2
    assert json.loads((tmp_path / "resource-warnings.jsonl").read_text())["retry"] == 1


def test_continuous_1455_invalidates_measurement(tmp_path):
    board = stub(tmp_path)
    board._sample = Mock(side_effect=exhausted())
    board.stop.wait = Mock()
    with patch.object(monitor.time, "time", side_effect=range(0, 100, 5)):
        board._watch()
    assert board.counts["gaps"] == 1
    assert "60" in str(board.failure)
    assert not board.samples


def test_unrelated_failure_is_fatal(tmp_path):
    board = stub(tmp_path)
    board._sample = Mock(side_effect=PermissionError("storage"))
    board._watch()
    assert isinstance(board.failure, PermissionError)
    assert board.retries == 0


def test_stalled_loop_is_not_a_healthy_monitor(tmp_path):
    board = stub(tmp_path)
    board.last_progress -= 301
    board._watch()
    assert "5 分钟" in str(board.failure)
    assert board.stop.is_set()


def test_slow_last_sample_does_not_escape_continuity_check(tmp_path):
    board = stub(tmp_path)
    board._sample = Mock(side_effect=board.stop.set)
    board._publish = Mock()
    with patch.object(monitor.time, "time", side_effect=[0, 10, 61]):
        board._watch()
    assert board.counts["gaps"] == 1
    assert "60" in str(board.failure)


def test_stuck_monitor_cannot_report_a_pass_even_with_a_recent_sample(tmp_path):
    board = stub(tmp_path)
    board.thread = Mock()
    board.thread.is_alive.return_value = True
    board.http = Mock()
    board.last_sample = time.monotonic()
    with patch.object(monitor.time, "sleep"):
        board.close("passed", "completed")
    assert board.status == "failed"
    assert board.counts["gaps"] == 1
    board.http.server_close.assert_called_once()


def test_delay_does_not_relax_work_requirements():
    board = Mock()
    with patch.object(capacity, "capacity", side_effect=[(3212, 256), (3012, 800)]):
        capacity.await_capacity(board)
    board.wait.assert_called_once_with(5)
    assert board.event.call_count == 2
    with (
        patch.object(capacity, "capacity", return_value=(3212, 256)),
        pytest.raises(RuntimeError, match="系统提交"),
    ):
        capacity.await_capacity(board, limit=0)


def test_worker_timeout_releases_handle(tmp_path: Path):
    board = stub(tmp_path)
    seen = []

    def observe():
        while board.worker is None:
            time.sleep(0.003)
        seen.append(board.worker)

    thread = threading.Thread(target=observe, daemon=True)
    thread.start()
    with pytest.raises(subprocess.TimeoutExpired):
        capacity.run_worker(
            board,
            [sys.executable, "-c", "import time;time.sleep(30)"],
            capture_output=True,
            timeout=0.6,
            env=os.environ.copy(),
        )
    thread.join(timeout=2)
    assert board.worker is None
    assert len(seen) == 1 and not seen[0].is_running()


def test_transient_failure_before_spawn_never_replays_an_executed_worker():
    child = Mock()
    with (
        patch.object(subprocess, "Popen", side_effect=[exhausted(), child]) as launch,
        patch.object(capacity.time, "sleep") as delay,
    ):
        assert capacity.start_process(["test"]) is child
        delay.assert_called_once_with(3)
        assert launch.call_count == 2
    with (
        patch.object(subprocess, "Popen", side_effect=PermissionError) as launch,
        pytest.raises(PermissionError),
    ):
        capacity.start_process(["test"])
    launch.assert_called_once()


def test_lost_capacity_read_retries_without_fabricating_an_observation():
    board = Mock()
    with patch.object(capacity, "capacity", side_effect=[exhausted(), (3000, 1200)]):
        capacity.await_capacity(board)
    board.wait.assert_called_once_with(5)


def test_fast_exit_does_not_invalidate_a_real_receipt(tmp_path):
    board = stub(tmp_path)
    with patch.object(psutil, "Process", side_effect=psutil.NoSuchProcess(0)):
        result = capacity.run_worker(
            board,
            [sys.executable, "-c", "print('ok')"],
            capture_output=True,
            timeout=10,
            env=os.environ.copy(),
        )
    assert result.returncode == 0 and result.stdout.strip() == b"ok"
    assert board.worker is None
