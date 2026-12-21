"""Persistent containerized Debian (.deb) application subsystem for Echo OS.

Echo OS keeps its root filesystem read-only with dm-verity and A/B slots.
Installing third-party ``.deb`` packages (e.g. WeChat, QQ, WPS, Chrome) directly
into ``/usr`` would fail or be wiped on the next A/B OS upgrade.

This subsystem runs one persistent, isolated Debian container
(``echo-debian-apps``) backed by persistent storage, installs ``.deb`` packages
inside that container, and exports wrapped freedesktop ``.desktop`` entries into
the user's persistent ``~/.local/share/applications`` directory so installed
apps survive A/B updates and launch natively with Wayland/X11/audio/fcitx5.
"""

from __future__ import annotations

import configparser
import json
import os
import re
import shlex
import shutil
import subprocess
import threading
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from appliance.deb_subsystem.inspector import (
    DebInspectionError,
    DebPackageMetadata,
    current_debian_architecture,
    inspect_deb_bytes,
    inspect_deb_file,
)

DEFAULT_CONTAINER_NAME = "echo-debian-apps"
DEFAULT_BASE_IMAGE = "debian:trixie"
_PACKAGE_RE = re.compile(r"^[a-z0-9][a-z0-9+.-]{0,127}$")
_SAFE_DESKTOP_ID_RE = re.compile(r"^[A-Za-z0-9._-]{1,128}$")
_SAFE_EXEC_TOKEN_RE = re.compile(r"^[A-Za-z0-9_./:@%+=,-]+$")
_FIELD_CODE_RE = re.compile(r"%[fFuUdDnNickvm]")


class DebSubsystemError(RuntimeError):
    """Raised when the containerized Debian app subsystem cannot fulfill an action."""


class DebSubsystemUnavailable(DebSubsystemError):
    """Raised when the local Docker container engine is not available."""


@dataclass(frozen=True)
class CommandResult:
    returncode: int
    stdout: str
    stderr: str


CommandRunner = Callable[[list[str], float], CommandResult]


def _default_command_runner(args: list[str], timeout: float) -> CommandResult:
    try:
        completed = subprocess.run(
            args,
            check=False,
            capture_output=True,
            text=True,
            timeout=timeout,
        )
    except FileNotFoundError as exc:
        raise DebSubsystemUnavailable("Docker 容器引擎未安装，无法启动 Debian 应用子系统") from exc
    except subprocess.TimeoutExpired as exc:
        raise DebSubsystemError(f"Debian 应用子系统命令执行超时 ({int(timeout)}s)") from exc
    return CommandResult(
        returncode=completed.returncode,
        stdout=completed.stdout or "",
        stderr=completed.stderr or "",
    )


def _sanitize_desktop_exec(raw_exec: str) -> str:
    """Strip freedesktop %f/%U field codes and verify the command contains no shell tricks."""
    cleaned = _FIELD_CODE_RE.sub("", raw_exec or "").strip()
    if not cleaned:
        return ""
    try:
        parts = shlex.split(cleaned)
    except ValueError:
        return ""
    if not parts:
        return ""
    # Skip leading env prefixes like `env FOO=bar /usr/bin/app`
    if parts[0] == "env":
        idx = 1
        while idx < len(parts) and "=" in parts[idx]:
            idx += 1
        parts = parts[idx:]
    if not parts:
        return ""
    for token in parts:
        if any(ch in token for ch in (";", "&", "|", "`", "$", "\n", "\r")):
            return ""
        if not _SAFE_EXEC_TOKEN_RE.fullmatch(token):
            return ""
    return " ".join(parts)


def parse_desktop_entry(text: str) -> dict[str, str]:
    parser = configparser.ConfigParser(interpolation=None, strict=False)
    parser.optionxform = str
    try:
        parser.read_string(text)
    except configparser.Error:
        return {}
    if not parser.has_section("Desktop Entry"):
        return {}
    section = parser["Desktop Entry"]
    if section.get("Type", "").strip() != "Application":
        return {}
    if section.get("NoDisplay", "").strip().lower() == "true":
        return {}
    if section.get("Hidden", "").strip().lower() == "true":
        return {}
    exec_cmd = _sanitize_desktop_exec(section.get("Exec", ""))
    if not exec_cmd:
        return {}
    return {
        "name": (section.get("Name[zh_CN]") or section.get("Name") or "").strip(),
        "comment": (section.get("Comment[zh_CN]") or section.get("Comment") or "").strip(),
        "exec": exec_cmd,
        "icon": section.get("Icon", "").strip(),
        "categories": section.get("Categories", "Utility;").strip(),
    }


def render_exported_desktop_file(
    *,
    package: str,
    name: str,
    comment: str,
    exec_cmd: str,
    icon: str,
    categories: str,
    launcher_bin: str = "/usr/bin/echo-deb-subsystem",
) -> str:
    safe_name = (name or package).replace("\n", " ").strip()
    safe_comment = (comment or f"{safe_name} (Echo Debian 容器应用)").replace("\n", " ").strip()
    safe_icon = (icon or "application-x-executable").replace("\n", " ").strip()
    safe_categories = (categories or "Utility;").replace("\n", " ").strip()
    if not safe_categories.endswith(";"):
        safe_categories += ";"
    return (
        "[Desktop Entry]\n"
        "Type=Application\n"
        f"Name={safe_name}\n"
        f"Comment={safe_comment}\n"
        f"Exec={launcher_bin} run -- {exec_cmd}\n"
        f"Icon={safe_icon}\n"
        "Terminal=false\n"
        f"Categories={safe_categories}\n"
        f"X-Echo-Deb-Package={package}\n"
        "X-Echo-Subsystem=debian-container\n"
    )


class DebSubsystemService:
    """Manages persistent containerized Debian (.deb) apps outside the A/B root."""

    def __init__(
        self,
        data_dir: str | Path,
        *,
        container_name: str | None = None,
        base_image: str | None = None,
        desktop_export_dir: str | Path | None = None,
        docker_bin: str | None = None,
        runner: CommandRunner | None = None,
        host_arch: str | None = None,
    ) -> None:
        hub_root = Path(data_dir).expanduser().resolve(strict=False) / "deb-subsystem"
        override = os.environ.get("ECHO_DEB_STATE_DIR")
        self._root = Path(override).expanduser().resolve() if override else hub_root
        self._staging_dir = self._root / "staging"
        self._registry_path = self._root / "installed.json"
        cli_root = self._root if override else Path.home() / ".local" / "share" / "echo-deb-apps"
        self._legacy_registries = [
            path
            for path in (hub_root / "installed.json", cli_root / "registry.json")
            if path != self._registry_path
        ]
        self._container_name = (
            container_name or os.environ.get("ECHO_DEB_CONTAINER_NAME") or DEFAULT_CONTAINER_NAME
        ).strip()
        self._base_image = (
            base_image or os.environ.get("ECHO_DEB_BASE_IMAGE") or DEFAULT_BASE_IMAGE
        ).strip()
        self._desktop_export_dir = Path(
            desktop_export_dir
            or os.environ.get("ECHO_DEB_DESKTOP_DIR")
            or Path.home() / ".local" / "share" / "applications"
        ).expanduser()
        self._docker_bin = docker_bin or os.environ.get("ECHO_DEB_DOCKER_BIN") or "docker"
        self._runner = runner or _default_command_runner
        self._host_arch = current_debian_architecture(host_arch)
        self._lock = threading.RLock()

    @property
    def container_name(self) -> str:
        return self._container_name

    @property
    def base_image(self) -> str:
        return self._base_image

    @property
    def desktop_export_dir(self) -> Path:
        return self._desktop_export_dir

    def _run_docker(self, subargs: list[str], *, timeout: float = 120.0) -> CommandResult:
        return self._runner([self._docker_bin, *subargs], timeout)

    @contextmanager
    def _registry_lock(self) -> Iterator[None]:
        """Coordinate the Linux file manager process and the running Hub."""
        with self._lock:
            self._root.mkdir(parents=True, exist_ok=True)
            with (self._root / "registry.lock").open("a+b") as lock:
                if os.name == "posix":
                    import fcntl

                    fcntl.flock(lock, fcntl.LOCK_EX)
                yield  # Closing the handle releases the advisory lock.

    def _read_registry(self, path: Path) -> dict[str, Any]:
        if not path.is_file():
            return {"apps": {}}
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError, UnicodeDecodeError) as exc:
            raise DebSubsystemError(f"无法读取 Debian 应用清单: {path.name}") from exc
        if not isinstance(raw, dict) or not isinstance(raw.get("apps"), dict):
            raise DebSubsystemError(f"Debian 应用清单格式错误: {path.name}")
        return raw

    def _load_registry(self) -> dict[str, dict[str, Any]]:
        current = self._read_registry(self._registry_path)
        sources = [current]
        if not current.get("legacyImported"):
            sources.extend(
                self._read_registry(path) for path in self._legacy_registries if path.is_file()
            )
        apps: dict[str, dict[str, Any]] = {}
        for source in sources:
            for package, entry in source["apps"].items():
                if not _PACKAGE_RE.fullmatch(package) or not isinstance(entry, dict):
                    raise DebSubsystemError("Debian 应用清单包含无效记录")
                if package in apps and str(entry.get("installedAt", "")) <= str(
                    apps[package].get("installedAt", "")
                ):
                    continue
                apps[package] = {
                    **entry,
                    "package": package,
                    "containerName": entry.get("containerName")
                    or source.get("containerName")
                    or self._container_name,
                    "desktopEntries": entry.get("desktopEntries") or [],
                }
        if len(sources) > 1:
            # Preserve legacy files for recovery. The marker prevents a later
            # uninstall from being undone by re-importing a stale CLI entry.
            self._save_registry(apps)
        return apps

    def _save_registry(self, apps: dict[str, dict[str, Any]]) -> None:
        self._root.mkdir(parents=True, exist_ok=True)
        payload = {
            "schema": "echo.deb-subsystem.registry.v1",
            "legacyImported": True,
            "containerName": self._container_name,
            "baseImage": self._base_image,
            "updatedAt": datetime.now(UTC).isoformat(),
            "apps": apps,
        }
        tmp = self._registry_path.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        tmp.replace(self._registry_path)

    def _check_registry(self) -> dict[str, Any] | None:
        """Compare managed records with dpkg without starting or changing the container."""
        with self._registry_lock():
            apps = self._load_registry()
            if not apps:
                return {"checked": 0, "missing": [], "mismatches": []}
            result = self._run_docker(
                [
                    "exec",
                    self._container_name,
                    "dpkg-query",
                    "--show",
                    r"--showformat=${Package}\t${Architecture}\t${Version}\t${db:Status-Status}\n",
                ],
                timeout=5.0,
            )
        if result.returncode or not result.stdout.strip():
            return None
        versions: dict[tuple[str, str], str] = {}
        for line in result.stdout.splitlines():
            fields = line.split("\t")
            if len(fields) != 4:
                return None
            package, arch, version, state = fields
            if state == "installed":
                versions[(package, arch)] = version
        names = {name for name, _ in versions}
        missing = []
        mismatches = []
        for package, item in sorted(apps.items()):
            if item.get("containerName") != self._container_name:
                mismatches.append({"package": package, "reason": "different-container"})
                continue
            version = versions.get((package, str(item.get("architecture") or "")))
            if version is None:
                if package in names:
                    mismatches.append({"package": package, "reason": "architecture"})
                else:
                    missing.append(package)
            elif version != item.get("version"):
                mismatches.append(
                    {
                        "package": package,
                        "reason": "version",
                        "registered": item.get("version"),
                        "installed": version,
                    }
                )
        return {"checked": len(apps), "missing": missing, "mismatches": mismatches}

    def status(self) -> dict[str, Any]:
        installed = self.list_apps()
        registry_check = None
        docker_available = False
        container_state = "missing"
        error: str | None = None

        try:
            info = self._run_docker(["info", "--format", "{{.ServerVersion}}"], timeout=8.0)
            if info.returncode == 0:
                docker_available = True
                inspected = self._run_docker(
                    ["inspect", "-f", "{{.State.Status}}", self._container_name],
                    timeout=8.0,
                )
                if inspected.returncode == 0:
                    container_state = inspected.stdout.strip() or "created"
                    if container_state == "running":
                        registry_check = self._check_registry()
                else:
                    container_state = "not-created"
            else:
                error = (info.stderr or info.stdout or "Docker 服务未启动").strip()[:240]
        except DebSubsystemUnavailable as exc:
            error = str(exc)
        except DebSubsystemError as exc:
            error = str(exc)

        return {
            "schema": "echo.deb-subsystem.status.v1",
            "available": docker_available,
            "containerName": self._container_name,
            "containerState": container_state,
            "baseImage": self._base_image,
            "hostArchitecture": self._host_arch,
            "persistentDataDir": str(self._root),
            "desktopExportDir": str(self._desktop_export_dir),
            "installedCount": len(installed)
            if registry_check is None
            else registry_check["checked"],
            "registryCheck": registry_check,
            "error": error,
        }

    def list_apps(self) -> list[dict[str, Any]]:
        with self._registry_lock():
            apps = self._load_registry()
        return sorted(
            apps.values(), key=lambda item: str(item.get("installedAt") or ""), reverse=True
        )

    def inspect_bytes(self, data: bytes, *, filename: str = "") -> DebPackageMetadata:
        return inspect_deb_bytes(data, filename=filename, host_arch=self._host_arch)

    def _ensure_container_running(self) -> None:
        info = self._run_docker(["info", "--format", "{{.ServerVersion}}"], timeout=10.0)
        if info.returncode != 0:
            raise DebSubsystemUnavailable(
                "Docker 容器服务暂不可用，请确认 docker 服务已启动后再安装 .deb 软件"
            )

        inspected = self._run_docker(
            ["inspect", "-f", "{{.State.Status}}", self._container_name],
            timeout=10.0,
        )
        if inspected.returncode == 0:
            state = inspected.stdout.strip()
            if state != "running":
                started = self._run_docker(["start", self._container_name], timeout=30.0)
                if started.returncode != 0:
                    raise DebSubsystemError(
                        f"无法启动持久化 Debian 容器: {(started.stderr or started.stdout).strip()[:240]}"
                    )
            return

        # Create persistent container with desktop integration mounts (Wayland/X11/audio/GPU/home).
        home_dir = str(Path.home())
        runtime_dir = os.environ.get("XDG_RUNTIME_DIR", "")
        display = os.environ.get("DISPLAY", ":0")
        wayland_display = os.environ.get("WAYLAND_DISPLAY", "")
        create_args = [
            "run",
            "-d",
            "--name",
            self._container_name,
            "--hostname",
            "echo-debian-apps",
            "--restart",
            "unless-stopped",
            "--network",
            "host",
            "--ipc",
            "host",
            "-e",
            f"DISPLAY={display}",
            "-e",
            f"WAYLAND_DISPLAY={wayland_display}",
            "-e",
            "GTK_IM_MODULE=fcitx",
            "-e",
            "QT_IM_MODULE=fcitx",
            "-e",
            "XMODIFIERS=@im=fcitx",
            "-v",
            f"{home_dir}:{home_dir}",
        ]
        if Path("/tmp/.X11-unix").exists():
            create_args.extend(["-v", "/tmp/.X11-unix:/tmp/.X11-unix"])
        if runtime_dir and Path(runtime_dir).exists():
            create_args.extend(
                ["-e", f"XDG_RUNTIME_DIR={runtime_dir}", "-v", f"{runtime_dir}:{runtime_dir}"]
            )
        if Path("/dev/dri").exists():
            create_args.extend(["--device", "/dev/dri:/dev/dri"])
        create_args.extend([self._base_image, "sleep", "infinity"])

        created = self._run_docker(create_args, timeout=180.0)
        if created.returncode != 0:
            raise DebSubsystemError(
                f"创建持久化 Debian 容器 ({self._base_image}) 失败: "
                f"{(created.stderr or created.stdout).strip()[:300]}"
            )

    def _export_desktop_entries(self, package: str) -> list[dict[str, str]]:
        listed = self._run_docker(
            ["exec", self._container_name, "dpkg", "-L", package],
            timeout=20.0,
        )
        if listed.returncode != 0:
            return []

        desktop_paths = [
            line.strip()
            for line in listed.stdout.splitlines()
            if line.strip().startswith("/usr/share/applications/")
            and line.strip().endswith(".desktop")
        ][:12]
        if not desktop_paths:
            return []

        self._desktop_export_dir.mkdir(parents=True, exist_ok=True)
        exported: list[dict[str, str]] = []
        for container_desktop in desktop_paths:
            stem = Path(container_desktop).name
            if not _SAFE_DESKTOP_ID_RE.fullmatch(stem):
                continue
            read_res = self._run_docker(
                ["exec", self._container_name, "cat", container_desktop],
                timeout=10.0,
            )
            if read_res.returncode != 0 or not read_res.stdout.strip():
                continue
            parsed = parse_desktop_entry(read_res.stdout)
            if not parsed:
                continue
            export_name = f"echo-deb-{package}-{stem}"
            export_path = (self._desktop_export_dir / export_name).resolve(strict=False)
            try:
                export_path.relative_to(self._desktop_export_dir.resolve(strict=False))
            except ValueError:
                continue
            export_path.write_text(
                render_exported_desktop_file(
                    package=package,
                    name=parsed["name"] or package,
                    comment=parsed["comment"],
                    exec_cmd=parsed["exec"],
                    icon=parsed["icon"],
                    categories=parsed["categories"],
                ),
                encoding="utf-8",
            )
            export_path.chmod(0o644)
            exported.append(
                {
                    "desktopId": export_name,
                    "name": parsed["name"] or package,
                    "exec": parsed["exec"],
                    "icon": parsed["icon"],
                    "path": str(export_path),
                }
            )
        return exported

    def install_bytes(
        self,
        data: bytes,
        *,
        filename: str = "",
        allow_incompatible_arch: bool = False,
    ) -> dict[str, Any]:
        """Inspect and install a ``.deb`` package into the persistent Debian container."""
        meta = self.inspect_bytes(data, filename=filename)
        return self._install(meta, data, allow_incompatible_arch=allow_incompatible_arch)

    def install_file(self, path: Path, *, export_desktop: bool = True) -> dict[str, Any]:
        """Use the same install transaction for a local file, without uploading it."""
        meta = inspect_deb_file(path, host_arch=self._host_arch, local_cli=True)
        return self._install(meta, path.resolve(), export_desktop=export_desktop)

    def _install(
        self,
        meta: DebPackageMetadata,
        data: bytes | Path,
        *,
        allow_incompatible_arch: bool = False,
        export_desktop: bool = True,
    ) -> dict[str, Any]:
        if not meta.compatible and not allow_incompatible_arch:
            raise DebInspectionError(
                f"架构不匹配：{meta.package} 需要 {meta.architecture}，当前设备为 {meta.host_architecture}"
            )

        with self._registry_lock():
            apps = self._load_registry()
            self._ensure_container_running()
            safe_stage_name = f"{meta.package}_{meta.sha256[:12]}.deb"
            staged_host = self._staging_dir / safe_stage_name
            container_deb = f"/tmp/{safe_stage_name}"
            try:
                if isinstance(data, bytes):
                    self._staging_dir.mkdir(parents=True, exist_ok=True)
                    staged_host.write_bytes(data)
                    source_path = staged_host
                else:
                    source_path = data
                copied = self._run_docker(
                    ["cp", str(source_path), f"{self._container_name}:{container_deb}"],
                    timeout=60.0,
                )
                if copied.returncode != 0:
                    raise DebSubsystemError(
                        f"复制 .deb 到容器失败: {(copied.stderr or copied.stdout).strip()[:240]}"
                    )

                # Prefer apt-get install so dependencies auto-resolve when online;
                # fall back to direct dpkg -i in fully offline environments.
                install_mode = "apt"
                installed = self._run_docker(
                    [
                        "exec",
                        "-e",
                        "DEBIAN_FRONTEND=noninteractive",
                        self._container_name,
                        "apt-get",
                        "install",
                        "-y",
                        "--no-install-recommends",
                        container_deb,
                    ],
                    timeout=300.0,
                )
                if installed.returncode != 0:
                    install_mode = "dpkg-offline"
                    fallback = self._run_docker(
                        [
                            "exec",
                            "-e",
                            "DEBIAN_FRONTEND=noninteractive",
                            self._container_name,
                            "dpkg",
                            "-i",
                            container_deb,
                        ],
                        timeout=180.0,
                    )
                    if fallback.returncode != 0:
                        detail = (fallback.stderr or installed.stderr or fallback.stdout).strip()[
                            :400
                        ]
                        raise DebSubsystemError(
                            f"容器内安装 {meta.package} 失败（可能缺少离线依赖）: {detail}"
                        )
            finally:
                if isinstance(data, bytes):
                    staged_host.unlink(missing_ok=True)
                self._run_docker(
                    ["exec", self._container_name, "rm", "-f", container_deb],
                    timeout=15.0,
                )

            exported = self._export_desktop_entries(meta.package) if export_desktop else []
            record = {
                "package": meta.package,
                "version": meta.version,
                "architecture": meta.architecture,
                "summary": meta.summary,
                "description": meta.description,
                "maintainer": meta.maintainer,
                "sha256": meta.sha256,
                "sizeBytes": meta.size_bytes,
                "installMode": install_mode,
                "containerName": self._container_name,
                "desktopEntries": exported,
                "installedAt": datetime.now(UTC).isoformat(),
            }
            apps[meta.package] = record
            self._save_registry(apps)
            return record

    def uninstall(self, package: str) -> dict[str, Any]:
        if not _PACKAGE_RE.fullmatch(package):
            raise DebInspectionError(f"非法的 Debian 包名: {package}")
        with self._registry_lock():
            apps = self._load_registry()
            existing = apps.get(package)
            if existing is None:
                raise KeyError(package)

            self._ensure_container_running()
            removed = self._run_docker(
                [
                    "exec",
                    "-e",
                    "DEBIAN_FRONTEND=noninteractive",
                    self._container_name,
                    "dpkg",
                    "--purge",
                    package,
                ],
                timeout=120.0,
            )
            if removed.returncode != 0:
                raise DebSubsystemError(
                    f"容器内卸载 {package} 失败: {(removed.stderr or removed.stdout).strip()[:300]}"
                )

            removed_desktop_files = 0
            for entry in existing.get("desktopEntries") or ():
                path_str = str(entry.get("path") or "")
                if not path_str:
                    continue
                target = Path(path_str).resolve(strict=False)
                try:
                    target.relative_to(self._desktop_export_dir.resolve(strict=False))
                except ValueError:
                    continue
                if target.is_file() and not target.is_symlink():
                    target.unlink()
                    removed_desktop_files += 1

            apps.pop(package, None)
            self._save_registry(apps)
            return {
                "package": package,
                "status": "uninstalled",
                "removedDesktopEntries": removed_desktop_files,
            }

    def run_desktop_command(self, command: list[str]) -> int:
        """Run the exported launcher in the user's current graphical session."""
        self._ensure_container_running()
        args = [self._docker_bin, "exec"]
        for key in ("DISPLAY", "WAYLAND_DISPLAY", "XDG_RUNTIME_DIR"):
            if os.environ.get(key):
                args.extend(["-e", f"{key}={os.environ[key]}"])
        return subprocess.run([*args, self._container_name, *command], check=False).returncode

    def launch(self, package: str) -> dict[str, Any]:
        if not _PACKAGE_RE.fullmatch(package):
            raise DebInspectionError(f"非法的 Debian 包名: {package}")
        with self._registry_lock():
            apps = self._load_registry()
            record = apps.get(package)
        if record is None:
            raise KeyError(package)

        entries = record.get("desktopEntries") or []
        exec_cmd = str(entries[0].get("exec") or "") if entries else ""
        if not exec_cmd:
            raise DebSubsystemError(f"{package} 未导出图形桌面启动入口（可能为命令行工具）")
        parts = shlex.split(exec_cmd)
        self._ensure_container_running()
        launched = self._run_docker(
            ["exec", "-d", self._container_name, *parts],
            timeout=15.0,
        )
        if launched.returncode != 0:
            raise DebSubsystemError(
                f"启动 {package} 失败: {(launched.stderr or launched.stdout).strip()[:240]}"
            )
        return {
            "package": package,
            "status": "launched",
            "command": exec_cmd,
        }


def cleanup_staging(data_dir: str | Path) -> None:
    staging = Path(data_dir) / "deb-subsystem" / "staging"
    if staging.is_dir():
        shutil.rmtree(staging, ignore_errors=True)
