"""Private, host-owned knowledge service. Immutable binaries, persistent data."""

from __future__ import annotations

import atexit
import contextlib
import importlib.util
import json
import logging
import os
import subprocess
import sys
import threading
import time
import urllib.request
import uuid
from pathlib import Path
from typing import Any

from runtime.platform.process.paths import extensions_root

PLUGIN_ID = "knowledge_storage"


def _venv_has_package(python_exe: Path, package: str) -> bool:
    venv_root = python_exe.parent.parent
    if (venv_root / "Lib" / "site-packages" / package).exists():
        return True
    lib_dir = venv_root / "lib"
    return lib_dir.is_dir() and any(lib_dir.glob(f"python*/site-packages/{package}"))


def _env_with_pythonpath(source: Path) -> dict[str, str]:
    env = dict(os.environ)
    existing = env.get("PYTHONPATH", "")
    env["PYTHONPATH"] = f"{source}{os.pathsep}{existing}" if existing else str(source)
    return env


def _service_launch_spec() -> tuple[list[str], dict[str, str] | None]:
    """Resolve the storage command + optional env while ignoring unrelated PATH bins."""
    executable = "echo-storage.exe" if os.name == "nt" else "echo-storage"
    # Native Linux OS sessions use an isolated venv shipped beside resources.
    # This is the host's resource root, never a value supplied by a web request.
    resources = os.environ.get("ECHO_RESOURCES_DIR")
    if resources and not getattr(sys, "frozen", False):
        candidate = (
            Path(resources)
            / "knowledge-storage"
            / ("Scripts" if os.name == "nt" else "bin")
            / executable
        )
        if candidate.is_file():
            return [str(candidate)], None
    if getattr(sys, "frozen", False):
        candidate = Path(sys.executable).parent.parent / "knowledge-storage" / executable
        if candidate.is_file():
            return [str(candidate)], None
        raise RuntimeError("知识库运行组件缺失，请修复安装或升级桌面包")
    resolved_file = Path(__file__).resolve()
    candidate_roots = list(
        dict.fromkeys([extensions_root(), resolved_file.parents[4], resolved_file.parents[3]])
    )
    for candidate_root in candidate_roots:
        source = candidate_root.parent / "echo-storage"
        if not (source / "octopus_storage/cli.py").is_file():
            continue
        python = source / ".venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
        launch_env = _env_with_pythonpath(source)
        if python.is_file() and _venv_has_package(python, "uvicorn"):
            return [str(python), "-m", "octopus_storage.cli"], launch_env
        if importlib.util.find_spec("uvicorn") is not None:
            return [sys.executable, "-m", "octopus_storage.cli"], launch_env
        if python.is_file():
            return [str(python), "-m", "octopus_storage.cli"], launch_env
    raise RuntimeError("知识库开发运行环境缺失，请安装 echo-storage")


def service_command() -> list[str]:
    """Never select the unrelated OS file-browser's echo-storage command."""
    return _service_launch_spec()[0]


class ManagedStorage:
    def __init__(self, data_dir: Path) -> None:
        self.data_dir = data_dir.resolve()
        self._process: subprocess.Popen | None = None
        self._lock = threading.RLock()
        self._lease: Any = None
        self._url = ""
        self._token = ""
        self.error: str | None = None
        atexit.register(self.stop)

    @property
    def running(self) -> bool:
        return bool(self._process and self._process.poll() is None and self._url)

    def endpoint(self) -> tuple[str, str]:
        if not self.running:
            raise RuntimeError("知识库已停止，请在知识库中启动插件")
        return self._url, self._token

    def request(self, method: str, path: str, payload: dict | None = None) -> Any:
        url, token = self.endpoint()
        req = urllib.request.Request(
            url + path,
            data=json.dumps(payload).encode() if payload is not None else None,
            headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
            method=method,
        )
        # This private endpoint is always literal loopback HTTP. Building the
        # default opener also initializes HTTPS trust stores (which can be
        # unavailable in frozen hosts), even for an HTTP-only request. Admit
        # only HTTP here, without ambient proxies or credentialed redirects.
        opener = urllib.request.OpenerDirector()
        for handler in (
            urllib.request.HTTPHandler(),
            urllib.request.HTTPDefaultErrorHandler(),
            urllib.request.HTTPErrorProcessor(),
        ):
            opener.add_handler(handler)
        with opener.open(req, timeout=10) as response:
            return json.load(response)

    def _acquire_lease(self) -> None:
        handle = (self.data_dir / ".service.lock").open("a+b")
        try:
            handle.seek(0)
            if os.name == "nt":
                import msvcrt

                msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl

                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as exc:
            handle.close()
            raise RuntimeError("此知识库数据目录正在由另一个应用使用") from exc
        self._lease = handle

    def start(self) -> None:
        with self._lock:
            if self.running:
                return
            self.stop()
            command, launch_env = _service_launch_spec()
            self.data_dir.mkdir(parents=True, exist_ok=True)
            self._acquire_lease()
            record = self.data_dir / "service-runtime.json"
            record.unlink(missing_ok=True)
            # Keep one previous bounded diagnostic log, never a pipe that can fill.
            log = self.data_dir / "service.log"
            if log.exists() and log.stat().st_size > 2 * 1024 * 1024:
                log.replace(self.data_dir / "service.previous.log")
            try:
                instance_id = uuid.uuid4().hex
                with log.open("ab") as output:
                    self._process = subprocess.Popen(
                        [
                            *command,
                            "serve",
                            "--host",
                            "127.0.0.1",
                            "--port",
                            "0",
                            "--db",
                            str(self.data_dir / "storage.sqlite3"),
                            "--connection-file",
                            str(record),
                            "--managed-stdin",
                            "--instance-id",
                            instance_id,
                        ],
                        stdin=subprocess.PIPE,
                        stdout=output,
                        stderr=output,
                        env=launch_env,
                        creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
                    )
                deadline = time.monotonic() + 25
                last_probe_error = None
                while time.monotonic() < deadline:
                    if self._process.poll() is not None:
                        raise RuntimeError("知识库启动失败，请查看知识库服务日志")
                    try:
                        data = json.loads(record.read_text(encoding="utf-8"))
                        if data.get("instance_id") != instance_id:
                            raise ValueError("unexpected service owner")
                        port = int(data["port"])
                        if not 0 < port < 65536:
                            raise ValueError("invalid port")
                        self._url = f"http://127.0.0.1:{port}"
                        self._token = (self.data_dir / "api_token").read_text().strip()
                        manifest = self.request("GET", "/v1/manifest")
                        if manifest.get(
                            "service"
                        ) != "echo-storage" or "local.index_jobs" not in manifest.get(
                            "capabilities", []
                        ):
                            raise RuntimeError("知识库组件版本不兼容")
                        self.error = None
                        return
                    except (OSError, ValueError, KeyError) as exc:
                        last_probe_error = exc
                        time.sleep(0.1)
                logging.getLogger(__name__).warning(
                    "Knowledge readiness probe failed: %s: %s",
                    type(last_probe_error).__name__,
                    last_probe_error,
                )
                raise RuntimeError("知识库启动超时，请查看知识库服务日志")
            except Exception as exc:
                self.error = str(exc)
                self.stop()
                raise

    def stop(self) -> None:
        with self._lock:
            process, self._process = self._process, None
            self._url = self._token = ""
            try:
                if process:
                    if process.stdin:
                        with contextlib.suppress(OSError):
                            process.stdin.close()  # EOF requests graceful child shutdown.
                    try:
                        process.wait(timeout=8)
                    except subprocess.TimeoutExpired:
                        process.terminate()
                        try:
                            process.wait(timeout=5)
                        except subprocess.TimeoutExpired:
                            process.kill()
                            with contextlib.suppress(subprocess.TimeoutExpired, OSError):
                                process.wait(timeout=3)
            finally:
                if self._lease:
                    with contextlib.suppress(Exception):
                        self._lease.close()
                    self._lease = None


def managed_service(request: Any) -> ManagedStorage | None:
    """None means a legacy embedder; managed hosts fail closed when disabled."""
    hub = getattr(request.app.state, "plugin_hub", None)
    if hub is None:
        return None
    plugin = hub.get_plugin(PLUGIN_ID)
    if plugin is None or not plugin.active:
        raise RuntimeError("请先安装并启用知识库插件")
    plugin.service.endpoint()
    return plugin.service
