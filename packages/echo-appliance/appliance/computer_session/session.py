# Provenance: echo-tv, echo_tv/computer_plugin/session.py
"""Private local display and native work browser; no OS backend or model."""

import json
import os
import secrets
import signal
import socket
import threading
from pathlib import Path

try:
    import fcntl
except ImportError:  # pragma: no cover - Windows import compatibility
    fcntl = None  # type: ignore[assignment]
import contextlib
import subprocess
import sys
import time


class Worker:
    def __init__(self, argv, environment, root, log):
        self.command, self.environment = argv, environment
        self.socket = Path(environment["ECHO_TV_WORK_SOCKET"])
        self.log = log
        self.process = None
        self.lock = threading.RLock()

    def open(self):
        self.process = subprocess.Popen(
            self.command,
            env=self.environment,
            stdin=subprocess.PIPE,
            stdout=self.log,
            stderr=self.log,
            start_new_session=True,
        )
        until = time.monotonic() + 12
        while time.monotonic() < until:
            if self.process.poll() is not None:
                raise ValueError("工作桌面进程启动失败")
            try:
                if self.socket.exists():
                    self.action({"action": "ready"})
                    return
            except (OSError, ValueError):
                pass
            time.sleep(0.05)
        raise ValueError("工作桌面启动超时")

    def status(self):
        return {"running": bool(self.process and self.process.poll() is None)}

    def action(self, arguments):
        with self.lock, socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as client:
            client.settimeout(12)
            client.connect(str(self.socket))
            client.sendall((json.dumps(arguments) + "\n").encode())
            data = bytearray()
            while not data.endswith(b"\n"):
                chunk = client.recv(65536)
                if not chunk:
                    raise ValueError("工作桌面连接中断")
                data.extend(chunk)
                if len(data) > 4_000_000:
                    raise ValueError("工作桌面回复过大")
            message = json.loads(data)
            if "error" in message:
                raise ValueError(message["error"])
            return message["result"]

    def close(self):
        p = self.process
        if p:
            if p.stdin and not p.stdin.closed:
                p.stdin.close()
            try:
                p.wait(4)
            except subprocess.TimeoutExpired:
                os.killpg(p.pid, signal.SIGTERM)
                try:
                    p.wait(3)
                except subprocess.TimeoutExpired:
                    os.killpg(p.pid, signal.SIGKILL)
                    p.wait(3)
            # dbus/accessibility helpers can outlive the workspace leader.
            with contextlib.suppress(ProcessLookupError):
                os.killpg(p.pid, signal.SIGTERM)
        self.socket.unlink(missing_ok=True)
        self.process = None


class WorkSession:
    def __init__(self, base):
        self.base = Path(base)
        self.root = self.base / "plugins/computer"
        self.root.mkdir(parents=True, exist_ok=True, mode=0o700)
        self.display = None
        self.xvfb = None
        self.worker = None
        self.log = None
        self.guard = None

    def start(self):
        if fcntl is None:
            raise ValueError("私有 Linux 电脑会话仅支持 POSIX 系统")
        self.guard = (self.root / "session.lock").open("a+b")
        try:
            fcntl.flock(self.guard, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            self.guard.close()
            self.guard = None
            raise ValueError("该电脑工作会话已经打开") from None
        self.display = next(
            (
                f":{n}"
                for n in range(90, 110)
                if not Path(f"/tmp/.X11-unix/X{n}").exists()
                and not Path(f"/tmp/.X{n}-lock").exists()
            ),
            None,
        )
        if not self.display:
            raise ValueError("没有空闲的工作显示器")
        auth = self.root / "Xauthority"
        auth.touch(mode=0o600, exist_ok=True)
        auth.chmod(0o600)
        subprocess.run(
            ["xauth", "-f", str(auth), "add", self.display, ".", secrets.token_hex(16)],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        env = {
            k: v
            for k, v in os.environ.items()
            if k
            in {"PATH", "LANG", "LC_ALL", "TZ", "XDG_RUNTIME_DIR", "USER", "LOGNAME", "PYTHONPATH"}
        }
        home = self.root / "home"
        home.mkdir(exist_ok=True, mode=0o700)
        env.update(
            DISPLAY=self.display,
            XAUTHORITY=str(auth),
            HOME=str(home),
            SHELL="/bin/bash",
            GDK_BACKEND="x11",
            QT_QPA_PLATFORM="xcb",
            NO_AT_BRIDGE="1",
            GTK_A11Y="none",
            XDG_CONFIG_HOME=str(home / ".config"),
            XDG_DATA_HOME=str(home / ".local/share"),
            ECHO_TV_DATA_DIR=str(self.base),
            ECHO_TV_WORK_ROOT=str(self.root),
        )
        env["ECHO_TV_WORK_SOCKET"] = str(self.root / f"bridge-{os.getpid()}.sock")
        self.log = (self.root / "session.log").open("ab")
        try:
            self.xvfb = subprocess.Popen(
                [
                    "setpriv",
                    "--pdeathsig",
                    "TERM",
                    "--",
                    "Xvfb",
                    self.display,
                    "-screen",
                    "0",
                    "1280x720x24",
                    "-nolisten",
                    "tcp",
                    "-auth",
                    str(auth),
                ],
                env=env,
                stdout=self.log,
                stderr=self.log,
                start_new_session=True,
            )
            for _ in range(80):
                if self.xvfb.poll() is not None:
                    raise ValueError("工作显示器启动失败")
                if Path(f"/tmp/.X11-unix/X{self.display[1:]}").exists():
                    break
                time.sleep(0.05)
            else:
                raise ValueError("工作显示器启动超时")
            # Let dbus-run-session reap its bus after EOF/X-server exit. Killing
            # the wrapper on parent death would strand its bus grandchildren.
            self.worker = Worker(
                [
                    "dbus-run-session",
                    "--",
                    sys.executable,
                    "-m",
                    "appliance.computer_session.desktop",
                ],
                env,
                self.root,
                self.log,
            )
            self.worker.open()
            result = self.worker.action({"action": "ready"})
            if not result.get("ready"):
                raise ValueError("工作桌面未就绪")
            return self
        except Exception:
            self.close()
            raise

    def action(self, arguments):
        if not self.worker:
            raise ValueError("工作桌面未启动")
        return self.worker.action(arguments)

    def close(self):
        if self.worker:
            p = self.worker.process
            try:
                if p and p.poll() is None:
                    self.worker.action({"action": "shutdown"})
                    p.wait(4)
            except Exception:
                if p and p.poll() is None:
                    with contextlib.suppress(ProcessLookupError):
                        os.killpg(p.pid, signal.SIGTERM)
            self.worker.close()
            self.worker = None
        if self.xvfb:
            if self.xvfb.poll() is None:
                self.xvfb.terminate()
                try:
                    self.xvfb.wait(4)
                except subprocess.TimeoutExpired:
                    self.xvfb.kill()
                    self.xvfb.wait(3)
            self.xvfb = None
        if self.log:
            self.log.close()
            self.log = None
        if self.guard:
            self.guard.close()
            self.guard = None
