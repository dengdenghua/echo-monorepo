"""Read-only, loopback-only console and persistent telemetry."""

from __future__ import annotations

import json
import os
import threading
import time
from contextlib import suppress
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import psutil

if __package__:
    from .capacity import allocation_failure, capacity
else:
    from capacity import allocation_failure, capacity

COUNTERS = [
    "reconnects",
    "restarts",
    "cycles",
    "enqueued",
    "processed",
    "peak",
    "pending",
    "duplicates",
    "lost",
    "catchups",
    "checks",
    "failures",
    "gaps",
]


def stamp():
    return datetime.now().astimezone().isoformat(timespec="seconds")


class Dashboard:
    def __init__(self, root: Path, port: int, duration: int):
        self.root = root
        self.start = time.monotonic()
        self.ready = False
        self.last_progress = self.start
        self.last_sample = self.start
        self.stop = threading.Event()
        self.lock = threading.RLock()
        self.counts = dict.fromkeys(COUNTERS, 0)
        self.samples = []
        self.events = []
        self.phase = "准备隔离服务"
        self.status = "running"
        self.duration = duration
        self.first = stamp()
        self.failure = None
        self.last_cpu = {}
        self.last_at = self.start
        self.controller = psutil.Process()
        self.members = list
        self.worker = None
        self.pressure = False
        self.retries = 0
        self.html = Path(__file__).with_name("dashboard.html").read_bytes()
        self.body = b"{}"
        monitor = self

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                if self.path not in ("/", "/status", "/favicon.ico"):
                    self.send_error(404)
                    return
                if self.path == "/favicon.ico":
                    self.send_response(204)
                    self.end_headers()
                    return
                html = self.path == "/"
                body = monitor.html if html else monitor.body
                self.send_response(200)
                self.send_header(
                    "Content-Type",
                    ("text/html" if html else "application/json") + "; charset=utf-8",
                )
                self.send_header("Content-Length", str(len(body)))
                self.send_header("Cache-Control", "no-store")
                self.send_header("X-Content-Type-Options", "nosniff")
                self.send_header("X-Frame-Options", "DENY")
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *_args):
                pass

        self.http = ThreadingHTTPServer(("127.0.0.1", port), Handler)
        self._publish()
        threading.Thread(target=self.http.serve_forever, daemon=True).start()
        self.thread = threading.Thread(target=self._watch, daemon=True)
        self.thread.start()
        print(f"Echo | http://127.0.0.1:{port}/  ·  Ctrl+C 结束测试", flush=True)

    def begin(self):
        with self.lock:
            if self.ready:
                raise RuntimeError("计时不能重置")
            self.start = time.monotonic()
            self.first = stamp()
            self.ready = True
            self.progress()
            self.samples = []

    def progress(self):
        self.last_progress = time.monotonic()

    def elapsed(self):
        return time.monotonic() - self.start if self.ready else 0.0

    def _record(self, name, item):
        with (self.root / (name + ".jsonl")).open("a", encoding="utf-8") as f:
            print(json.dumps(item, ensure_ascii=False), file=f)

    def event(self, text, level="info", **delta):
        with self.lock:
            for k, v in delta.items():
                self.counts[k] += v
            self.phase = text
            item = dict(at=stamp(), level=level, text=text)
            self.events = [*self.events[-19:], item]
            self._record("events", {**item, "counts": self.counts})
            self._publish()
        with suppress(OSError):
            print(item["at"], level, text, flush=True)

    def _publish(self, *, persist=True):
        with self.lock:
            report = dict(
                resource_retries=self.retries,
                ready=self.ready,
                status=self.status,
                started_at=self.first,
                updated_at=stamp(),
                elapsed_s=int(self.elapsed()),
                target_s=self.duration,
                phase=self.phase,
                counts=self.counts,
                samples=self.samples,
                events=self.events,
            )
            self.body = json.dumps(report, ensure_ascii=False, separators=(",", ":")).encode()
            if not persist:
                return
            tmp = self.root / ".summary.tmp"
            tmp.write_bytes(self.body)
            for attempt in range(21):
                try:
                    os.replace(tmp, self.root / "summary.json")
                    break
                except PermissionError:
                    if attempt == 20:
                        raise
                    time.sleep(0.1)

    def _sample(self):
        cpu = {}
        rss = handles = threads = private = 0
        free, commit = capacity()
        partial = False
        at = time.monotonic()
        worker = self.worker
        tracked = [self.controller, *self.members()]
        if worker is not None:
            tracked.append(worker)
        for proc in tracked:
            try:
                with proc.oneshot():
                    if not proc.is_running():
                        continue
                    times = proc.cpu_times()
                    cpu[(proc.pid, proc.create_time())] = times.user + times.system
                    memory = proc.memory_info()
                    rss += memory.rss
                    private += getattr(memory, "private", 0)
                    handles += proc.num_handles() if os.name == "nt" else proc.num_fds()
                    try:
                        threads += proc.num_threads()
                    except (OSError, MemoryError) as exc:
                        if not allocation_failure(exc):
                            raise
                        partial = True
            except psutil.NoSuchProcess:
                continue
        used = sum(max(0, v - self.last_cpu.get(k, v)) for k, v in cpu.items())
        pct = 100 * used / max(0.01, at - self.last_at) / (psutil.cpu_count() or 1)
        self.last_cpu, self.last_at = cpu, at
        sample = dict(
            at=stamp(),
            rss_mb=round(rss / 2**20, 1),
            cpu_pct=round(pct, 2),
            handles=handles,
            threads=None if partial else threads,
            private_mb=round(private / 2**20, 1) if os.name == "nt" else None,
            free_mb=free,
            commit_free_mb=commit,
            disk_free_gb=round(psutil.disk_usage(str(self.root)).free / 2**30, 2),
        )
        with self.lock:
            self.samples = [*self.samples[-239:], sample]
            self._record("samples", sample)
            self.last_sample = time.monotonic()
        is_low = commit is not None and commit < 768
        if is_low != self.pressure:
            self.pressure = is_low
            self.event(f"系统提交余量{'偏低' if is_low else '已恢复'} · {commit} MiB")
        if partial:
            self._record(
                "resource-warnings", dict(at=stamp(), missing="threads", commit_free_mb=commit)
            )
        if sample["disk_free_gb"] < 1 or sample["free_mb"] < 384:
            raise RuntimeError("可用资源过低，保护性停止")
        if len(self.samples) >= 12 and all(
            p["rss_mb"] > 2048
            or p["handles"] > 6000
            or (p["threads"] or 0) > 500
            or p["cpu_pct"] > 75
            for p in self.samples[-12:]
        ):
            raise RuntimeError("连续 12 次采样超过资源上限")

    def _watch(self):
        previous = time.time()
        next_sample = 0
        sampled_at = previous
        try:
            while not self.stop.is_set():
                now = time.time()
                if self.ready and time.monotonic() - self.last_progress > 300:
                    raise RuntimeError("主测试循环 5 分钟未推进")
                if not -1 < now - previous <= 60:
                    with self.lock:
                        self.counts["gaps"] += 1
                    raise RuntimeError(f"心跳出现 {now - previous:.1f} 秒时间跳变，连续性无效")
                previous = now
                sampled = time.monotonic() >= next_sample
                if sampled:
                    if now - sampled_at > 60:
                        self.counts["gaps"] += 1
                        raise RuntimeError("资源采样间隔超过 60 秒，连续性无效")
                    try:
                        self._sample()
                    except (OSError, MemoryError) as exc:
                        if not allocation_failure(exc):
                            raise
                        self.retries += 1
                        self._record(
                            "resource-warnings",
                            dict(at=stamp(), retry=self.retries, error=str(exc)),
                        )
                        self.stop.wait(3)
                        continue
                    # A slow sample can itself cross the limit, even if the
                    # controller closes before the next watchdog iteration.
                    completed = time.time()
                    if completed - sampled_at > 60:
                        self.counts["gaps"] += 1
                        raise RuntimeError("资源采样间隔超过 60 秒，连续性无效")
                    sampled_at = completed
                    next_sample = time.monotonic() + 15
                self._publish(persist=sampled)
                self.stop.wait(5)
        except Exception as exc:
            self.failure = exc
            self.stop.set()

    def wait(self, seconds=0):
        if self.stop.wait(max(0, seconds)):
            raise self.failure or RuntimeError("监测已停止")

    def close(self, status, text):
        self.stop.set()
        self.thread.join(10)
        if self.failure:
            status, text = "failed", str(self.failure)
        elif status == "passed" and self.thread.is_alive():
            self.counts["gaps"] += 1
            status, text = "failed", "资源采样线程未按时结束，结果无效"
        elif status == "passed" and time.monotonic() - self.last_sample > 45:
            self.counts["gaps"] += 1
            status, text = "failed", "最终资源样本过期，结果无效"
        self.status = status
        self.event(
            text, "error" if status == "failed" else "info", failures=int(status == "failed")
        )
        # Preserve the last banner in already open tabs before closing the socket.
        time.sleep(5)
        self.http.shutdown()
        self.http.server_close()
