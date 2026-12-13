"""Synthetic inputs for the candidate trial monitor; never write campaign evidence."""

from __future__ import annotations

import asyncio
import errno
import io
import json
import stat
import subprocess
import sys
import tempfile
import time
import zipfile
from contextlib import nullcontext
from pathlib import Path
from types import SimpleNamespace

import pytest

from scripts.comparison_trial import endurance as probe


def _fixture(path, *, extra=None, bad=False, synthetic=True):
    payload = {
        "web/index.html": b"web",
        "receiver/index.html": b"receiver",
        "preview.py": b"# script",
        "packages/runtime/__init__.py": b"# stub",
    }
    hashes = {k: probe.digest(v) for k, v in payload.items()}
    if bad:
        hashes["preview.py"] = "0" * 64
    with zipfile.ZipFile(path, "w") as z:
        for name, data in payload.items():
            z.writestr(name, data)
        if extra is not None:
            z.writestr(extra, b"unexpected")
        z.writestr(
            "manifest.json",
            json.dumps(dict(sha256=hashes, synthetic=synthetic, wheel_sha256="1" * 64)),
        )
    return probe.digest(path.read_bytes())


def test_pinned_archive_required_before_extraction(tmp_path):
    archive = tmp_path / "fixture.zip"
    expected = _fixture(archive)
    dest = tmp_path / "out"
    dest.mkdir()
    with pytest.raises(probe.CheckFailed, match="archive digest"):
        probe.unpack(archive, "0" * 64, dest)
    assert not list(dest.iterdir())
    assert probe.unpack(archive, expected, dest)["synthetic"]
    assert (dest / "receiver/index.html").read_bytes() == b"receiver"
    (dest / "receiver/index.html").write_bytes(b"drift")
    with pytest.raises(probe.CheckFailed, match="member digest"):
        probe.verify_files(dest, {"receiver/index.html": probe.digest(b"receiver")})


@pytest.mark.parametrize(
    "name",
    [
        "../escape",
        "a/../../outside",
        "C:/windows/other",
        "a\\b",
        "/absolute",
        "a:stream",
        "trail.",
        "a /x",
        "sub/CON.txt",
        "Preview.py",
        "trial-data/signing-key",
        "a//b",
    ],
)
def test_unsafe_members_never_extracted(tmp_path, name):
    archive = tmp_path / "case.zip"
    expected = _fixture(archive, extra=name)
    if name == r"a\b":
        # Windows normalizes local separators when writing through ZipInfo.
        archive.write_bytes(archive.read_bytes().replace(b"a/b", b"a\\b"))
        expected = probe.digest(archive.read_bytes())
    dest = tmp_path / "root"
    dest.mkdir()
    with pytest.raises(probe.CheckFailed, match="unsafe member"):
        probe.unpack(archive, expected, dest)
    assert not list(dest.iterdir())
    assert not (tmp_path / "escape").exists()


def test_rejects_link_entries(tmp_path):
    link = zipfile.ZipInfo("link")
    link.create_system = 3
    link.external_attr = (stat.S_IFLNK | 0o777) << 16
    archive = tmp_path / "linked.zip"
    with pytest.raises(probe.CheckFailed, match="unsafe member"):
        probe.unpack(archive, _fixture(archive, extra=link), tmp_path)


@pytest.mark.parametrize("opts", [dict(bad=True), dict(synthetic=False), dict(extra="unexpected")])
def test_invalid_manifest_blocks_service(tmp_path, opts):
    archive = tmp_path / "manifest.zip"
    with pytest.raises(probe.CheckFailed):
        probe.unpack(archive, _fixture(archive, **opts), tmp_path)


@pytest.fixture
def schedule(tmp_path, monkeypatch):
    now = SimpleNamespace(tick=0.0, wall=1000.0)

    def sleep(delay):
        now.tick += delay
        now.wall += delay

    clock = SimpleNamespace(time=lambda: now.wall, monotonic=lambda: now.tick, sleep=sleep)
    monkeypatch.setattr(probe, "time", clock)
    monkeypatch.setattr(probe, "capacity", lambda: (4096, 4096))
    record = probe.Record(tmp_path, "1" * 64, probe.DAY, 1800)
    record.check()
    return record, now


def test_interrupt_and_sample_gaps_are_distinct(schedule):
    log, now = schedule
    now.tick += 61
    now.wall += 61
    with pytest.raises(probe.CheckFailed, match="sampling gap"):
        log.check()
    assert log.state["gaps"] == 1 and log.state["max_gap_s"] == 61
    (log.out / "STOP").touch()
    with pytest.raises(probe.Stopped):
        log.check()
    assert log.state["week_passed"] is False


@pytest.mark.parametrize("delta", [-90, 90])
def test_wall_clock_jump_never_counts_as_elapsed(schedule, delta):
    log, now = schedule
    now.wall += delta
    now.tick += 15
    with pytest.raises(probe.CheckFailed, match="clock jump"):
        log.check()
    assert log.state["elapsed_s"] == 15


def test_low_memory_deferral_times_out_without_earning_a_cycle(schedule, monkeypatch):
    log, _ = schedule
    monkeypatch.setattr(probe, "capacity", lambda: (2048, 1024))
    with pytest.raises(probe.CheckFailed, match="memory deferral timeout"):
        log.admit(0)
    assert log.state["cycles"] == log.state["restarts"] == 0
    assert log.state["deferred_samples"] > 0 and not log.state["week_passed"]


def test_critical_pressure_is_fatal(schedule, monkeypatch):
    log, _ = schedule
    monkeypatch.setattr(probe, "capacity", lambda: (280, 8192))
    with pytest.raises(probe.CheckFailed, match="critical memory"):
        log.check(force=True)


def test_simulated_schedule_checks_all_intervals_without_claiming_a_week(schedule, monkeypatch):
    # Simulate just the scheduler. Never persist the simulated samples as results.
    class NoFiles:
        def __truediv__(self, name):
            return self

        def exists(self):
            return False

    log, now = schedule
    log.out = NoFiles()
    log.state.update(expected_cycles=336, target_s=7 * probe.DAY)
    monkeypatch.setattr(log, "save", lambda: None)
    monkeypatch.setattr(probe, "append", lambda *args, **opts: None)
    monkeypatch.setattr(probe, "Server", lambda *args: SimpleNamespace(stop=lambda: None))
    scheduled = []

    def visit(server, index, faults):
        assert now.tick == index * 1800
        scheduled.append(index)
        assert faults == (index % 12 == 0)
        log.state["restarts"] += 2 if faults else 0
        return {}

    monkeypatch.setattr(probe, "cycle", visit)
    probe.exercise(log.out, {"sha256": {}}, log)
    assert scheduled == list(range(336))
    assert log.state["elapsed_s"] == 604800 and log.state["restarts"] == 56
    assert not log.state["week_passed"]


def test_late_cycle_is_rejected_even_when_sampling_continues(schedule):
    log, _ = schedule
    log.until(probe.MAX_LATE + 1)
    with pytest.raises(probe.CheckFailed, match="missed interval"):
        log.admit(0)
    assert not log.state["gaps"] and not log.state["cycles"]


def test_failed_preflight_logs_no_credentials(tmp_path, monkeypatch):
    archive = tmp_path / "test.zip"
    sha = _fixture(archive)
    out = tmp_path / "out"

    def fail(*args):
        raise RuntimeError("do not log this response")

    monkeypatch.setattr(probe, "exercise", fail)
    args = ["--archive", str(archive), "--out", str(out), "--sha256", sha, "--smoke"]
    assert probe.main(args) == 1
    raw = (out / "summary.json").read_text(encoding="utf8")
    record = json.loads(raw)
    assert record["status"] == "failed" and not record["week_passed"]
    assert "do not log" not in raw
    with pytest.raises(SystemExit):
        probe.main(args)
    assert (out / "summary.json").read_text(encoding="utf8") == raw


def test_server_exits_when_controller_pipe_is_lost(tmp_path):
    ready = tmp_path / "ready"
    (tmp_path / "preview.py").write_text(
        "from pathlib import Path\nimport time\nPath('ready').touch()\ntime.sleep(20)\n",
        encoding="utf8",
    )
    server = subprocess.Popen(
        [sys.executable, "-I", "-B", probe.__file__, "--serve-child", "0"],
        cwd=tmp_path,
        stdin=subprocess.PIPE,
    )
    try:
        deadline = time.monotonic() + 8
        while not ready.exists() and time.monotonic() < deadline and server.poll() is None:
            time.sleep(0.05)
        assert ready.exists() and server.poll() is None
        server.stdin.close()
        assert server.wait(timeout=6) == 74
    finally:
        if server.poll() is None:
            server.kill()
            server.wait(timeout=5)


def test_smoke_never_claims_week(tmp_path, monkeypatch):
    archive = tmp_path / "test.zip"
    out = tmp_path / "out"
    args = ["--archive", str(archive), "--out", str(out), "--sha256", _fixture(archive)]
    with pytest.raises(SystemExit):
        probe.main(args)
    monkeypatch.setattr(probe, "exercise", lambda *_args: None)
    assert probe.main([*args, "--smoke"]) == 0
    state = json.loads((out / "summary.json").read_text(encoding="utf8"))
    assert state["smoke"] and not state["week_passed"]


def _private_request(kind, headers):
    forwarded, responses = [], []

    async def app(scope, receive, send):
        forwarded.append(scope)

    async def send(event):
        responses.append(event)

    guard = probe.private_app(app, b"f" * 64)
    asyncio.run(guard({"type": kind, "headers": headers}, None, send))
    return forwarded, responses


@pytest.mark.parametrize("keys", [[], [b""], [b"0" * 64], [b"f" * 64, b"f" * 64]])
def test_private_http_requires_a_single_matching_header(keys):
    forwarded, responses = _private_request("http", [(b"x-echo-trial", key) for key in keys])
    assert not forwarded
    assert responses == [
        {"type": "http.response.start", "status": 403, "headers": []},
        {"type": "http.response.body", "body": b""},
    ]


def test_private_gate_strips_its_header_and_preserves_session_and_lifespan():
    cookie = (b"cookie", b"echo_session=synthetic")
    forwarded, responses = _private_request("http", [(b"x-echo-trial", b"f" * 64), cookie])
    assert forwarded == [{"type": "http", "headers": [cookie]}]
    assert not responses
    assert _private_request("lifespan", []) == ([{"type": "lifespan", "headers": []}], [])
    assert _private_request("websocket", [(b"x-echo-trial", b"f" * 64)]) == (
        [],
        [{"type": "websocket.close", "code": 1008}],
    )


@pytest.mark.parametrize(("command", "code"), [(b"", 74), (b"!", 73)])
def test_private_child_exits_on_pipe_loss_or_controlled_crash(command, code):
    # No listener or product import. Only the control protocol uses a real process.
    with tempfile.TemporaryDirectory(prefix="private-child-") as work:
        ready = Path(work) / "ready"
        (Path(work) / "preview.py").write_text(
            "from pathlib import Path\nimport time\nPath('ready').touch()\ntime.sleep(20)\n",
            encoding="utf8",
        )
        args = [sys.executable, "-I", "-B", probe.__file__, "--private-child", "0"]
        with subprocess.Popen(args, cwd=work, stdin=subprocess.PIPE) as child:
            try:
                child.stdin.write(b"f" * 64)
                child.stdin.flush()
                deadline = time.monotonic() + 8
                while not ready.exists() and time.monotonic() < deadline and child.poll() is None:
                    time.sleep(0.05)
                assert ready.exists() and child.poll() is None
                child.stdin.write(command)
                child.stdin.close()
                assert child.wait(timeout=6) == code
            finally:
                if child.poll() is None:
                    child.kill()
                    child.wait(timeout=5)


def test_private_child_never_runs_the_launcher_after_a_short_handshake():
    with tempfile.TemporaryDirectory(prefix="private-child-") as work:
        (Path(work) / "preview.py").write_text(
            "from pathlib import Path\nPath('started').touch()\n", encoding="utf8"
        )
        child = subprocess.run(
            [sys.executable, "-I", "-B", probe.__file__, "--private-child", "0"],
            cwd=work,
            input=b"f" * 63,
            capture_output=True,
            timeout=10,
            check=False,
        )
        assert child.returncode != 0 and not (Path(work) / "started").exists()
        assert b"f" * 63 not in child.stderr + child.stdout


def test_private_stop_does_not_treat_connect_timeout_as_port_release(monkeypatch):
    child = SimpleNamespace(stdin=io.BytesIO(), wait=lambda timeout: 0, poll=lambda: 0)
    server = SimpleNamespace(child=child, port=0)
    check = SimpleNamespace(settimeout=lambda _: None, connect_ex=lambda _: errno.ETIMEDOUT)
    monkeypatch.setattr(probe, "socket", SimpleNamespace(socket=lambda: nullcontext(check)))
    with pytest.raises(probe.CheckFailed, match="listener closure"):
        probe.Server.stop(server)
