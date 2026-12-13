"""Probe a pinned, trusted local trial ZIP over real HTTP. No real user data.

Each interval starts a private loopback service and closes it after verification.
This measures recurring cold starts and recovery, not continuous server uptime.
Create STOP inside the new output folder to cancel. Runs cannot be resumed.
"""

from __future__ import annotations

import argparse
import ctypes
import errno
import hashlib
import json
import math
import os
import re
import runpy
import secrets
import shutil
import socket
import stat
import subprocess
import sys
import tempfile
import threading
import time
import zipfile
from contextlib import ExitStack, suppress
from datetime import UTC, datetime
from pathlib import Path, PureWindowsPath
from uuid import uuid4

import httpx

HOST = "127.0.0.1"
BOX = "/api/comparison-handoffs"
DAY = 86400
RESTART_INTERVAL = 21600
MAX_GAP = 60
MAX_LATE = 300


class CheckFailed(Exception):
    """Only static diagnostics, never raw credentials, URLs or response bodies."""


class Stopped(Exception):
    pass


def require(condition, label):
    if not condition:
        raise CheckFailed(label)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def stamp():
    return datetime.now(UTC).isoformat(timespec="milliseconds")


def unpack(archive, sha256, root, *, checkpoint=None):
    """Verify the pinned archive before interpreting any member names or code."""
    with archive.open("rb") as stream:
        require(hashlib.file_digest(stream, "sha256").hexdigest() == sha256, "archive digest")
        stream.seek(0)
        with zipfile.ZipFile(stream) as z:
            members = z.infolist()
            require(sum(f.file_size for f in members) < 512 * 2**20, "oversize trial")
            seen = set()
            for f in members:
                name = f.filename
                parts = name.split("/")
                mode = stat.S_IFMT(f.external_attr >> 16)
                require(
                    mode in (0, stat.S_IFREG)
                    and f.orig_filename == name
                    and not re.search(r'[\\:*?"<>|\x00-\x1f]', name)
                    and all(part and not part.endswith((" ", ".")) for part in parts)
                    and not any(PureWindowsPath(p).is_reserved() for p in parts)
                    and name.casefold() not in seen
                    and parts[0].casefold() != "trial-data",
                    "unsafe member",
                )
                seen.add(name.casefold())
            manifest = json.loads(z.read("manifest.json"))
            expected = manifest["sha256"]
            require(
                manifest["synthetic"] is True
                and set(expected) | {"manifest.json"} == set(z.namelist())
                and "manifest.json" not in expected
                and {
                    "preview.py",
                    "web/index.html",
                    "receiver/index.html",
                    "packages/runtime/__init__.py",
                }
                <= set(expected),
                "trial manifest",
            )
            for name in expected:
                if checkpoint:
                    checkpoint()
                destination = root / name
                require(destination.resolve() == destination, "redirected extraction path")
                destination.parent.mkdir(parents=True, exist_ok=True)
                with z.open(name) as source, destination.open("xb") as target:
                    shutil.copyfileobj(source, target)
            verify_files(root, expected, checkpoint=checkpoint)
    return manifest


def verify_files(root, expected, *, checkpoint=None):
    """Before later cycles recheck every extracted asset, excluding private state."""
    for name, checksum in expected.items():
        if checkpoint:
            checkpoint()
        path = root / name
        require(
            path.resolve(strict=True) == path and path.stat().st_nlink == 1, "redirected member"
        )
        with path.open("rb") as source:
            require(hashlib.file_digest(source, "sha256").hexdigest() == checksum, "member digest")


def capacity():
    """Available RAM and remaining commit in MiB. Avoid third-party host agents."""
    if os.name == "nt":
        # MEMORYSTATUSEX. The third and fifth QWORD report total pagefile
        # capacity and virtual address space, not available physical memory.
        class Memory(ctypes.Structure):
            _fields_ = [
                ("size", ctypes.c_uint32),
                ("load", ctypes.c_uint32),
                ("fields", ctypes.c_uint64 * 7),
            ]

        info = Memory()
        info.size = ctypes.sizeof(info)
        require(ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(info)), "host memory")
        return info.fields[1] >> 20, info.fields[3] >> 20
    raw = Path("/proc/meminfo").read_text()
    data = {n: int(kb) for n, kb in re.findall(r"^(\w+):\s+(\d+) kB", raw, re.M)}
    return data["MemAvailable"] >> 10, max(0, data["CommitLimit"] - data["Committed_AS"]) >> 10


def append(path, **record):
    with path.open("a", encoding="utf8") as stream:
        print(json.dumps(dict(at=stamp(), **record), separators=(",", ":")), file=stream)


class Record:
    def __init__(self, out, sha256, duration, interval):
        self.out = out
        self.state = dict(
            status="preparing",
            week_passed=False,
            synthetic=True,
            smoke=duration == 0,
            mode="periodic loopback HTTP, service off between cycles",
            archive_sha256=sha256,
            script_sha256=digest(Path(__file__).read_bytes()),
            target_s=duration,
            interval_s=interval,
            expected_cycles=math.ceil(duration / interval) or 1,
            restart_interval_s=RESTART_INTERVAL,
            max_allowed_gap_s=MAX_GAP,
            max_allowed_delay_s=MAX_LATE,
            cycles=0,
            restarts=0,
            samples=0,
            gaps=0,
            max_gap_s=0,
            deferred_samples=0,
        )
        self.last_wall = self.last_tick = self.start = None
        self.save()

    def save(self):
        path = self.out / "summary.tmp"
        self.state.update(updated_at=stamp())
        path.write_text(json.dumps(self.state, indent=2) + "\n", encoding="utf8")
        path.replace(self.out / "summary.json")

    def check(self, force=False):
        if (self.out / "STOP").exists():
            raise Stopped
        now, wall = time.monotonic(), time.time()
        if self.start is None:
            self.start = now
            self.state.update(started_at=stamp(), status="running")
        elif max(now - self.last_tick, wall - self.last_wall) < 15 and not force:
            return
        gap = 0 if self.last_tick is None else now - self.last_tick
        jump = 0 if self.last_wall is None else wall - self.last_wall
        bad = gap > MAX_GAP or jump > MAX_GAP or abs(jump - gap) > 5
        self.last_tick, self.last_wall = now, wall
        ram, commit = capacity()
        append(
            self.out / "samples.jsonl",
            ram_mib=ram,
            commit_mib=commit,
            gap_s=round(gap, 3),
            wall_s=round(jump, 3),
        )
        self.state.update(
            elapsed_s=int(now - self.start),
            samples=self.state["samples"] + 1,
            gaps=self.state["gaps"] + int(bad),
            max_gap_s=max(self.state["max_gap_s"], round(max(gap, jump), 3)),
            free_ram_mib=ram,
            free_commit_mib=commit,
        )
        self.save()
        require(not bad, "sampling gap or clock jump")
        require(ram >= 384 and commit >= 256, "critical memory pressure")

    def until(self, deadline):
        while (left := deadline - time.monotonic()) > 0:
            self.check()
            time.sleep(min(2, left))
        self.check(force=True)

    def admit(self, due):
        self.check(force=True)
        while self.state["free_ram_mib"] < 1536 or self.state["free_commit_mib"] < 2048:
            require(time.monotonic() - due < MAX_LATE, "memory deferral timeout")
            self.state["deferred_samples"] += 1
            self.until(time.monotonic() + 15)
        require(time.monotonic() - due <= MAX_LATE, "missed interval")


def private_app(app, secret):
    """Additional outer boundary for a resident, synthetic local test only."""

    async def guarded(scope, receive, send):
        if scope["type"] == "websocket":
            await send({"type": "websocket.close", "code": 1008})
            return
        if scope["type"] == "http":
            header = b"x-echo-trial"
            keys = [v for k, v in scope["headers"] if k == header]
            if len(keys) != 1 or not secrets.compare_digest(keys[0], secret):
                await send({"type": "http.response.start", "status": 403, "headers": []})
                await send({"type": "http.response.body", "body": b""})
                return
            scope = {**scope, "headers": [(k, v) for k, v in scope["headers"] if k != header]}
        await app(scope, receive, send)

    return guarded


def serve_child():
    """The private pipe is held only by the controller. EOF ends this server."""
    import _thread

    def watch():
        cmd = os.read(0, 1)
        if cmd == b"q":
            _thread.interrupt_main()
        else:
            os._exit(73 if cmd == b"!" else 74)

    if sys.argv[1] == "--private-child":
        import uvicorn

        # Only the controller knows this per-run value. Do not pass it as a
        # command-line argument, forward it to the product or put it on disk.
        key = os.read(0, 64)
        require(len(key) == 64, "missing private channel")
        launch = uvicorn.run

        def protected_run(app, **kwargs):
            require(kwargs.get("host") == HOST, "unexpected listen address")
            return launch(private_app(app, key), **kwargs)

        uvicorn.run = protected_run
    threading.Thread(target=watch, daemon=True).start()
    sys.argv[1] = "--port"
    with suppress(KeyboardInterrupt):
        runpy.run_path(str(Path.cwd() / "preview.py"), run_name="__main__")


class Server:
    def __init__(self, root, manifest, log, *, private=False):
        self.root, self.manifest, self.log = root, manifest, log
        self.child = None
        self.headers = {"x-echo-trial": secrets.token_hex(32)} if private else {}
        with socket.socket() as probe:
            probe.bind((HOST, 0))
            self.port = probe.getsockname()[1]
        self.url = f"http://{HOST}:{self.port}"

    def start(self):
        self.log.check()
        require(self.child is None, "service already started")
        require(
            digest((self.root / "preview.py").read_bytes())
            == self.manifest["sha256"]["preview.py"],
            "launcher drift",
        )
        require(
            digest(Path(__file__).read_bytes()) == self.log.state["script_sha256"], "probe drift"
        )
        env = {
            k: os.environ[k] for k in ("SystemRoot", "WINDIR", "LANG", "COMSPEC") if k in os.environ
        }
        env.update(TEMP=str(self.root), TMP=str(self.root), TMPDIR=str(self.root))
        exe = sys.executable
        if os.name == "nt":
            env["__PYVENV_LAUNCHER__"] = exe
            exe = sys._base_executable
        mode = "--private-child" if self.headers else "--serve-child"
        self.child = subprocess.Popen(
            [exe, "-I", "-B", str(Path(__file__).resolve()), mode, str(self.port)],
            env=env,
            cwd=self.root,
            stdin=subprocess.PIPE,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            start_new_session=os.name != "nt",
        )
        if self.headers:
            self.child.stdin.write(self.headers["x-echo-trial"].encode("ascii"))
            self.child.stdin.flush()
        began = time.monotonic()
        with httpx.Client(base_url=self.url, trust_env=False, timeout=4) as check:
            while time.monotonic() - began < 120:
                self.log.check()
                require(self.child.poll() is None, "unexpected server exit")
                try:
                    if self.headers:
                        require(check.get("/api/health").status_code == 403, "listener is public")
                    health = check.get("/api/health", headers=self.headers)
                except httpx.TransportError:
                    time.sleep(0.5)
                    continue
                require(
                    health.status_code == 200 and health.json()["status"] == "ok", "service health"
                )
                index = check.get("/receiver/index.html", headers=self.headers)
                require(
                    digest(index.content) == self.manifest["sha256"]["receiver/index.html"],
                    "wrong server",
                )
                append(
                    self.log.out / "events.jsonl",
                    event="ready",
                    startup_s=round(time.monotonic() - began, 3),
                )
                return
        raise CheckFailed("service startup timeout")

    def stop(self, crash=False):
        if self.child is None:
            return
        child, self.child = self.child, None
        try:
            with child.stdin as pipe:
                pipe.write(b"!" if crash else b"q")
            code = child.wait(timeout=20)
        finally:
            if child.poll() is None:
                child.kill()
                child.wait(timeout=10)
        require(code == (73 if crash else 0), "unexpected shutdown")
        with socket.socket() as check:
            check.settimeout(5)
            require(
                check.connect_ex((HOST, self.port)) in (errno.ECONNREFUSED, 10061),
                "listener closure not confirmed",
            )
        append(
            self.log.out / "events.jsonl",
            event="forced_exit" if crash else "stopped",
            exit_code=code,
        )

    def restart(self):
        self.stop(crash=True)
        self.log.state["restarts"] += 1
        self.start()


def cycle(server, index, faults):
    record = server.log

    def stage(name):
        append(record.out / "events.jsonl", event=name, cycle=index)
        if faults and name in ("pending", "sent_offline"):
            server.restart()

    server.start()
    result = transaction(server, index, record.check, stage)
    return dict(result, forced_exits=2 if faults else 0)


def transaction(server, index, check, stage, *, observe=None):
    """One isolated journey. Only the controller may restart the service."""
    count = 0

    def call(client, method, path, status=200, **kwargs):
        nonlocal count
        check()
        require(server.child.poll() is None, "server died during request")
        start = time.perf_counter_ns()
        response = None
        try:
            response = client.request(method, path, **kwargs)
        finally:
            if observe:
                observe(
                    start,
                    time.perf_counter_ns(),
                    response.status_code if response is not None else 0,
                )
        count += 1
        require(
            response.status_code == status,
            f"request {count} expected {status}, got {response.status_code}",
        )
        if status == 200:
            return response.json()
        return None

    with ExitStack() as stack:

        def client():
            return stack.enter_context(
                httpx.Client(
                    base_url=server.url, timeout=12, trust_env=False, headers=server.headers
                )
            )

        def login(name):
            session = client()
            data = call(session, "POST", "/api/auth/local/login", json={"username": name})
            require(
                data["actor_id"] == "local:" + name and session.cookies.get("echo_session"),
                "wrong identity",
            )
            return session

        sender, receiver, visitor = login("owner"), login("owner"), login("visitor")
        require(
            sender.cookies.get("echo_session") != receiver.cookies.get("echo_session"),
            "same credential",
        )
        # Authenticated deletion requires a managed workspace provisioned by the API.
        base = "/api/threads/" + call(sender, "POST", "/api/threads", json={})["thread_id"]
        # Exercise positive and negative differences without relying on a model.
        a, b = (359, 322) if index % 2 else (322, 359)
        inputs = [json.dumps({"shipped": value}).encode() for value in (a, b)]
        files = [
            ("files", (name, data, "application/json"))
            for name, data in zip(("warehouse.json", "dispatch.json"), inputs, strict=True)
        ]
        uploads = call(sender, "POST", base + "/uploads", files=files)["files"]
        reviews = base + "/comparisons"
        draft = call(
            sender,
            "POST",
            reviews,
            json=dict(
                client_id=str(uuid4()),
                field="shipped",
                left=uploads[0]["artifact_url"],
                right=uploads[1]["artifact_url"],
            ),
        )
        require(draft["status"] == "pending" and draft["difference"] == str(a - b), "draft")
        item = reviews + "/" + draft["id"]
        call(sender, "GET", item + "/report", 404)
        call(visitor, "GET", reviews, 404)
        stage("pending")
        require(call(sender, "GET", reviews) == {"items": [draft]}, "draft recovery")
        approved = call(
            sender,
            "POST",
            item + "/decision",
            json=dict(decision="approve", expected_fingerprint=draft["fingerprint"]),
        )
        report = call(sender, "GET", item + "/report")
        checksum = digest(report["markdown"].encode())
        require(
            approved["status"] == "approved"
            and checksum == approved["report_sha256"] == report["sha256"]
            and f"    A - B = {a - b}" in report["markdown"].splitlines()
            and all(digest(blob) in report["markdown"] for blob in inputs),
            "approved report",
        )

        code = call(receiver, "POST", BOX + "/pairing")["code"]
        cookies = httpx.Cookies(receiver.cookies)
        receiver.close()
        receipt = {"report_sha256": checksum}
        send = dict(receipt, client_id=str(uuid4()), code=code)
        history = item + "/handoffs"
        sent = call(sender, "POST", history, json=send)
        require(
            sent["status"] == "sent"
            and sent["thread_id"] == base.rsplit("/", 1)[1]
            and sent["comparison_id"] == draft["id"]
            and sent["fingerprint"] == draft["fingerprint"] == approved["fingerprint"]
            and sent["report_sha256"] == checksum
            and not sent["acknowledged_at"],
            "delivery",
        )
        stage("sent_offline")
        require(call(sender, "POST", history, json=send) == sent, "retry replay")
        call(sender, "POST", history, 409, json=dict(send, client_id=str(uuid4())))
        target = BOX + "/" + sent["id"]
        for stranger in (sender, visitor):
            call(stranger, "GET", target + "/report", 404)
            call(stranger, "POST", target + "/acknowledge", 404, json=receipt)
        tv = client()
        tv.cookies.update(cookies)
        require(call(tv, "GET", BOX + "/inbox") == {"items": [sent]}, "pending inbox")
        ack = target + "/acknowledge"
        call(tv, "POST", ack, 409, json=receipt)
        require(call(tv, "GET", target + "/report") == report, "report changed")
        call(tv, "POST", ack, 409, json={"report_sha256": "0" * 64})
        require(call(sender, "GET", history) == {"items": [sent]}, "automatic receipt")
        stage("read_verified")
        confirmed = call(tv, "POST", ack, json=receipt)
        require(
            confirmed["id"] == sent["id"]
            and confirmed["status"] == "acknowledged"
            and confirmed["acknowledged_at"]
            and call(tv, "POST", ack, json=receipt) == confirmed
            and call(sender, "GET", history) == {"items": [confirmed]},
            "explicit receipt",
        )
        stage("acknowledged")
        call(sender, "DELETE", base, 204)
        require(call(tv, "GET", BOX + "/inbox") == {"items": []}, "stale delivery")
        call(tv, "GET", target + "/report", 404)
        call(tv, "POST", ack, 404, json=receipt)
        call(sender, "GET", item + "/report", 404)
        call(sender, "GET", history, 404)
        return dict(cycle=index, requests=count, report_sha256=checksum)


def exercise(root, manifest, log):
    state = log.state
    log.check(force=True)
    for index in range(state["expected_cycles"]):
        offset = index * state["interval_s"]
        log.until(log.start + offset)
        log.admit(log.start + offset)
        if index:
            verify_files(root, manifest["sha256"])
        server = Server(root, manifest, log)
        try:
            result = cycle(server, index, offset % RESTART_INTERVAL == 0)
        finally:
            server.stop()
        append(log.out / "events.jsonl", event="verified", **result)
        state["cycles"] += 1
        log.check(force=True)
    log.until(log.start + state["target_s"])
    require(
        state["cycles"] == state["expected_cycles"]
        and state["gaps"] == 0
        and state["elapsed_s"] >= state["target_s"]
        and state["restarts"] == 2 * max(1, math.ceil(state["target_s"] / RESTART_INTERVAL)),
        "incomplete coverage",
    )


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", required=True, type=Path)
    parser.add_argument("--sha256", required=True)
    parser.add_argument("--out", required=True, type=Path)
    modes = parser.add_mutually_exclusive_group(required=True)
    modes.add_argument("--days", type=int, choices=range(1, 31))
    modes.add_argument("--smoke", action="store_true")
    parser.add_argument(
        "--interval-seconds", type=int, choices=(600, 900, 1800, 3600), default=1800
    )
    args = parser.parse_args(argv)
    if not re.fullmatch("[a-fA-F0-9]{64}", args.sha256):
        parser.error("Supply the known SHA-256 of a trusted local trial archive")
    if not args.archive.is_file() or args.out.exists() or args.out.is_symlink():
        parser.error("Use an existing archive and an unused output directory")
    args.out.mkdir(mode=0o700, parents=True, exist_ok=False)
    duration = 0 if args.smoke else args.days * DAY
    log = Record(args.out, args.sha256.lower(), duration, args.interval_seconds)
    try:
        with tempfile.TemporaryDirectory(prefix="echo-trial-soak-") as temp:
            root = Path(temp).resolve()
            manifest = unpack(args.archive, args.sha256.lower(), root)
            log.state.update(
                verified_files=len(manifest["sha256"]), wheel_sha256=manifest["wheel_sha256"]
            )
            exercise(root, manifest, log)
        log.state.update(status="passed", week_passed=duration >= 7 * DAY)
    except (Stopped, KeyboardInterrupt):
        log.state.update(status="stopped")
    except Exception as exc:
        reason = str(exc) if isinstance(exc, CheckFailed) else type(exc).__name__
        log.state.update(status="failed", failure=reason)
    log.save()
    print(json.dumps(log.state))
    return 0 if log.state["status"] == "passed" else 1


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] in ("--serve-child", "--private-child"):
        serve_child()
    else:
        raise SystemExit(main())
