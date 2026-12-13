"""Real, disposable, loopback-only Echo runtime for the endurance test."""

from __future__ import annotations

import contextlib
import json
import logging
import logging.handlers
import os
import socket
import subprocess
import sys
import threading
import time
from datetime import UTC, datetime
from pathlib import Path

import httpx
from websockets.sync.client import connect

if __package__:
    from .capacity import allocation_failure, start_process
    from .owned_service import ServiceGroup
else:
    from capacity import allocation_failure, start_process
    from owned_service import ServiceGroup

REPO = Path(__file__).resolve().parents[2]
DUTIES = "/api/assistant/duties"
PATROL = "echo_local_patrol"
PREF = "以后改用中文回复"
OLD = "始终用英文回复"
GOAL = "周五前核对上线清单和回滚方案"


def check(condition, detail):
    if not condition:
        raise RuntimeError(detail)


def _utc(value: str) -> datetime:
    parsed = datetime.fromisoformat(value)
    check(parsed.tzinfo is not None, "巡检时间缺少时区")
    return parsed.astimezone(UTC)


def _check_patrol_slot(item, slot):
    # The fixture is scheduled every minute. The receipt and cron checkpoint
    # use the very same tick, even if the HTTP request crosses a minute.
    created = _utc(item["created_at"])
    check(created.timestamp() <= time.time() + 2, "巡检回执生成时间在未来")
    check(
        slot == created.replace(second=0, microsecond=0),
        f"巡检回执未使用最新时间段 · 执行 {created.isoformat()} · 时段 {slot.isoformat()}",
    )


class Runtime:
    def __init__(self, root: Path, port: int):
        self.root = root
        self.port = port
        self.process = None
        self.group = None
        self.group_lock = threading.Lock()
        self.logger = None
        self.socket = None
        self.client = None
        self.host = f"127.0.0.1:{port}"
        self.log = logging.getLogger("echo-soak-backend")
        self.log.setLevel(logging.INFO)
        self.log.addHandler(
            logging.handlers.RotatingFileHandler(
                root / "service.log", maxBytes=2_000_000, backupCount=2, encoding="utf-8"
            )
        )
        self.config = root / "fixture.yaml"
        self.config.write_text(
            (REPO / "config.e2e.yaml").read_text(encoding="utf-8")
            + "\ntentacle:\n  enabled: false\n",
            encoding="utf-8",
        )

    def start(self):
        check(self.process is None, "服务已存在")
        with socket.socket() as test:
            test.bind(("127.0.0.1", self.port))
        env = {
            k: v
            for k, v in os.environ.items()
            if not k.upper().startswith(
                ("ECHO_", "PYTHONPATH", "GATEWAY_", "CODEX_", "OPENAI_", "ANTHROPIC_")
            )
        }
        home = self.root / "state"
        data = home / "data"
        data.mkdir(parents=True, exist_ok=True)
        snapshot = self.root / "source"
        if snapshot.is_dir():
            env.update(PYTHONPATH=str(snapshot), PYTHONDONTWRITEBYTECODE="1")
        env.update(
            PYTHONUTF8="1",
            PYTHONUNBUFFERED="1",
            ECHO_ENV="development",
            ECHO_HOME=str(home),
            ECHO_DATA_DIR=str(data),
            ECHO_CODEX_STATE_DIR=str(home / "codex"),
            ECHO_CHANNEL_STATE=str(data / "channel_state.json"),
            ECHO_EMBED_URL="http://127.0.0.1:1/v1",
            ECHO_FF_REGENERATION_ENABLED="0",
            ECHO_FF_CAMOUFLAGE_ENABLED="0",
            ECHO_FF_UI_AMBIENT_SUGGESTIONS="0",
            GATEWAY_PORT=str(self.port),
            ECHO_INTERNAL_GATEWAY_BASE_URL="http://" + self.host,
            ECHO_CRON_EXECUTOR="1",
            ECHO_CRON_EXECUTOR_POLL_SECONDS="2",
        )
        exe = sys.executable
        if os.name == "nt":
            # Launch the interpreter directly with the current virtual environment.
            # An intermediary venv launcher could create an unmanaged child too early.
            env["__PYVENV_LAUNCHER__"] = sys.executable
            exe = sys._base_executable
        group = ServiceGroup()
        try:
            self.process = start_process(
                [
                    exe,
                    "-c",
                    "import sys,runpy; sys.stdin.buffer.read(1) == b'1' or sys.exit(2); "
                    "runpy.run_module('runtime',run_name='__main__',alter_sys=True)",
                    "serve",
                    "--config",
                    str(self.config),
                    "--host",
                    "127.0.0.1",
                    "--port",
                    str(self.port),
                ],
                cwd=REPO,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                encoding="utf-8",
                errors="replace",
                env=env,
                start_new_session=os.name != "nt",
                stdin=subprocess.PIPE,
            )
            group.attach(self.process)
            with self.group_lock:
                self.group = group
            with self.process.stdin as gate:
                gate.write("1")
        except BaseException:
            if self.process is not None:
                if self.process.poll() is None:
                    self.process.kill()
                self.process.wait(timeout=8)
                self.process = None
            group.close()
            raise
        self.logger = threading.Thread(target=self._logs, args=(self.process.stdout,), daemon=True)
        self.logger.start()
        self.client = httpx.Client(base_url=f"http://{self.host}", timeout=8, trust_env=False)
        deadline = time.monotonic() + 75
        while time.monotonic() < deadline:
            check(self.process.poll() is None, "服务启动失败，详见 service.log")
            try:
                response = self.client.get("/api/health")
                if response.is_success:
                    listeners = [
                        conn.laddr
                        for p in self.members()
                        for conn in p.net_connections(kind="tcp")
                        if conn.status == "LISTEN"
                    ]
                    check(("127.0.0.1", self.port) in listeners, "端口不属于本次测试进程")
                    check(
                        all(addr.ip in ("127.0.0.1", "::1") for addr in listeners),
                        "检测到非回环监听",
                    )
                    check(self.get(DUTIES).get("supports_local_patrol"), "服务缺少只读巡检接口")
                    self.connect()
                    return
            except httpx.TransportError:
                pass
            except (OSError, MemoryError) as exc:
                if not allocation_failure(exc):
                    raise
                self.log.warning("Startup validation deferred on memory pressure: %s", exc)
            time.sleep(0.5)
        raise TimeoutError("服务启动超时")

    def _logs(self, stream):
        with stream:
            for line in stream:
                self.log.info("%s", line.rstrip())

    def members(self):
        with self.group_lock:
            return self.group.members() if self.group else []

    def stop(self):
        if self.socket:
            with contextlib.suppress(Exception):
                self.socket.close()
            self.socket = None
        if self.client:
            with contextlib.suppress(Exception):
                self.client.close()
            self.client = None
        if self.process is not None:
            with self.group_lock:
                group, self.group = self.group, None
                if group:
                    group.close()
            self.process.wait(timeout=8)
            if self.logger:
                self.logger.join(timeout=3)
                self.logger = None
            self.process = None

    def get(self, path):
        check(self.process.poll() is None, "隔离服务异常退出")
        return self.client.get(path).raise_for_status().json()

    def post(self, path, **body):
        check(self.process.poll() is None, "隔离服务异常退出")
        return self.client.post(path, json=body).raise_for_status().json()

    def connect(self):
        self.socket = connect(
            f"ws://{self.host}/api/realtime",
            proxy=None,
            open_timeout=8,
            close_timeout=2,
            ping_interval=15,
            ping_timeout=10,
        )
        self.ping()

    def ping(self):
        check(self.socket.ping().wait(5), "实时连接无响应")

    def disconnect(self):
        self.ping()
        old = self.socket
        old.socket.shutdown(socket.SHUT_RDWR)
        old.socket.close()
        old.wait_closed(timeout=4)
        check(old.close_code == 1006, "未观察到非正常断开")
        self.socket = None
        time.sleep(2)
        self.connect()
        self.verify_memory()
        self.get("/api/assistant/pulse")

    def seed(self):
        check(not self.get(DUTIES)["duties"], "测试目录不是空白实例")
        for category, content in (("preference", OLD), ("preference", PREF), ("goal", GOAL)):
            self.post(
                "/api/memory/facts",
                category=category,
                content=content,
                visibility="private",
                scope="global",
                pinned=category == "preference",
                resolve_conflicts=True,
            )
        self.verify_memory()
        self.post(
            DUTIES,
            id=PATROL,
            title="本地巡检",
            instruction="echo:local-patrol:v1",
            schedule="* * * * *",
            approval_policy="auto_readonly",
            enabled=True,
            paused=False,
        )
        return self.receipt()

    def verify_memory(self):
        recall = self.post("/api/memory/retrieve", query="回复语言", record_hits=False)
        content = json.dumps(recall, ensure_ascii=False)
        check(PREF in content and OLD not in content, "偏好召回缺失或旧版本复活")

    def receipt(self, *, after=None):
        deadline = time.monotonic() + 24
        previous = _utc(after) if after else None
        retried_rollover = False
        while True:
            state = self.get(DUTIES)
            items = [x for x in state["briefing_items"] if x.get("source_duty_id") == PATROL]
            check(len(items) <= 1, "出现重复巡检回执")
            data = (items[0]["action_payload"] if items else {}) or {}
            slot = _utc(data["scheduled_for"]) if data.get("scheduled_for") else None
            if slot and (not previous or slot > previous):
                _check_patrol_slot(items[0], slot)
                check(
                    data.get("source") == "duty_patrol"
                    and type(data.get("catch_up")) is bool
                    and data.get("counts") == {"goals": 1, "pending": 0},
                    "目标或待确认事项计数错误",
                )
                cards = [x for x in self.get("/api/assistant/pulse")["cards"] if x.get("patrol")]
                check(len(cards) == 1, "巡检卡缺失或重复")
                card = cards[0]["patrol"]
                card_slot = _utc(card["scheduled_for"])
                # The scheduler may publish the next tick between our two GETs.
                # Re-read both snapshots once. Never accept a mismatch as success.
                if (
                    not retried_rollover
                    and (card_slot - slot).total_seconds() == 60
                    and card_slot.timestamp() <= time.time()
                    and time.monotonic() < deadline
                ):
                    retried_rollover = True
                    continue
                check(
                    card_slot == slot
                    and card.get("catch_up") is data["catch_up"]
                    and card.get("counts") == data["counts"],
                    "巡检卡与回执不一致",
                )
                return data
            check(time.monotonic() < deadline, "未收到定时巡检回执")
            time.sleep(1)
