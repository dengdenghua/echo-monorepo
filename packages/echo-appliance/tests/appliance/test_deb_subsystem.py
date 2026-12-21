"""Tests for Echo OS persistent containerized Debian (.deb) application subsystem."""

from __future__ import annotations

import io
import json
import runpy
import sys
import tarfile
from pathlib import Path
from typing import Any

import pytest
from appliance.audit import ApplianceAudit
from appliance.deb_subsystem import (
    DebInspectionError,
    DebSubsystemError,
    DebSubsystemService,
    create_deb_subsystem_router,
    inspect_deb_bytes,
)
from appliance.deb_subsystem.service import CommandResult
from fastapi import FastAPI
from fastapi.testclient import TestClient
from runtime.safety.auth.identity import encode_jwt_hs256


@pytest.fixture(autouse=True)
def _isolate_registries(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setenv("USERPROFILE", str(tmp_path))
    monkeypatch.setenv("ECHO_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("ECHO_DEB_DESKTOP_DIR", str(tmp_path / "applications"))
    monkeypatch.delenv("ECHO_DEB_STATE_DIR", raising=False)
    monkeypatch.delenv("ECHO_DEB_CONTAINER_NAME", raising=False)


def _ar_entry(name: str, payload: bytes) -> bytes:
    header = (f"{name:<16}{'0':<12}{'0':<6}{'0':<6}{'100644':<8}{len(payload):<10}`\n").encode(
        "ascii"
    )
    assert len(header) == 60
    pad = b"\n" if len(payload) % 2 == 1 else b""
    return header + payload + pad


def build_deb_bytes(
    *,
    package: str = "wechat",
    version: str = "4.0.1",
    architecture: str = "amd64",
    description: str = "WeChat for Linux\n Instant messaging desktop client.",
    depends: str = "libc6, libgtk-3-0",
    control_compression: str = "gz",
    debian_binary: bytes = b"2.0\n",
) -> bytes:
    control_text = (
        f"Package: {package}\n"
        f"Version: {version}\n"
        f"Architecture: {architecture}\n"
        "Maintainer: Tencent <linux@example.test>\n"
        "Section: net\n"
        f"Depends: {depends}\n"
        "Installed-Size: 204800\n"
        f"Description: {description}\n"
    ).encode()

    control_buf = io.BytesIO()
    tar_mode = {"gz": "w:gz", "xz": "w:xz", "none": "w:"}[control_compression]
    with tarfile.open(fileobj=control_buf, mode=tar_mode) as tf:
        info = tarfile.TarInfo("./control")
        info.size = len(control_text)
        tf.addfile(info, io.BytesIO(control_text))

    control_name = {
        "gz": "control.tar.gz",
        "xz": "control.tar.xz",
        "none": "control.tar",
    }[control_compression]

    data_buf = io.BytesIO()
    with tarfile.open(fileobj=data_buf, mode="w:gz") as tf:
        dummy = b"#!/bin/sh\necho hi\n"
        info = tarfile.TarInfo("./usr/bin/wechat")
        info.size = len(dummy)
        tf.addfile(info, io.BytesIO(dummy))

    return (
        b"!<arch>\n"
        + _ar_entry("debian-binary", debian_binary)
        + _ar_entry(control_name, control_buf.getvalue())
        + _ar_entry("data.tar.gz", data_buf.getvalue())
    )


class _FakeDockerRunner:
    def __init__(self, *, apt_fails: bool = False) -> None:
        self.apt_fails = apt_fails
        self.container_exists = False
        self.container_running = False
        self.installed: set[str] = set()
        self.installed_version = "4.0.1"
        self.query_failure = False
        self.calls: list[list[str]] = []

    def __call__(self, args: list[str], _timeout: float) -> CommandResult:
        self.calls.append(args)
        sub = args[1:]
        if sub[:1] == ["info"]:
            return CommandResult(0, "27.0.3\n", "")
        if sub[:1] == ["inspect"]:
            if not self.container_exists:
                return CommandResult(1, "", "Error: No such object")
            return CommandResult(0, "running\n" if self.container_running else "exited\n", "")
        if sub[:1] == ["run"]:
            self.container_exists = True
            self.container_running = True
            return CommandResult(0, "container-id-123\n", "")
        if sub[:1] == ["start"]:
            self.container_running = True
            return CommandResult(0, "echo-debian-apps\n", "")
        if sub[:1] == ["cp"]:
            return CommandResult(0, "", "")
        if sub[:1] == ["exec"]:
            if "apt-get" in sub:
                if self.apt_fails:
                    return CommandResult(100, "", "E: Unable to fetch archives (offline)")
                self.installed.add("wechat")
                return CommandResult(0, "Setting up wechat ...\n", "")
            if "dpkg-query" in sub:
                if self.query_failure:
                    return CommandResult(1, "", "cannot inspect dpkg database")
                rows = ["dpkg\tamd64\t1.22\tinstalled"]
                for package in self.installed:
                    rows.append(f"{package}\tamd64\t{self.installed_version}\tinstalled")
                return CommandResult(0, "\n".join(rows), "")
            if "dpkg" in sub and "-i" in sub:
                self.installed.add("wechat")
                return CommandResult(0, "Unpacking wechat ...\n", "")
            if "dpkg" in sub and "-L" in sub:
                return CommandResult(
                    0,
                    "/usr/bin/wechat\n/usr/share/applications/wechat.desktop\n",
                    "",
                )
            if "cat" in sub and "/usr/share/applications/wechat.desktop" in sub:
                return CommandResult(
                    0,
                    "[Desktop Entry]\n"
                    "Type=Application\n"
                    "Name=WeChat\n"
                    "Name[zh_CN]=微信\n"
                    "Comment[zh_CN]=微信桌面版\n"
                    "Exec=/usr/bin/wechat %U\n"
                    "Icon=wechat\n"
                    "Categories=Network;InstantMessaging;\n",
                    "",
                )
            if "dpkg" in sub and "--purge" in sub:
                pkg = sub[-1]
                self.installed.discard(pkg)
                return CommandResult(0, f"Purging {pkg}\n", "")
            if "rm" in sub:
                return CommandResult(0, "", "")
            if "-d" in sub:
                return CommandResult(0, "", "")
        return CommandResult(0, "", "")


def test_inspect_deb_bytes_parses_gz_and_xz_and_rejects_invalid_packages() -> None:
    gz_meta = inspect_deb_bytes(
        build_deb_bytes(
            package="wechat", version="4.0.1", architecture="amd64", control_compression="gz"
        ),
        filename="wechat_4.0.1_amd64.deb",
        host_arch="amd64",
    )
    assert gz_meta.package == "wechat"
    assert gz_meta.version == "4.0.1"
    assert gz_meta.architecture == "amd64"
    assert gz_meta.compatible is True
    assert gz_meta.summary == "WeChat for Linux"
    assert gz_meta.depends == ("libc6", "libgtk-3-0")
    assert len(gz_meta.sha256) == 64

    xz_meta = inspect_deb_bytes(
        build_deb_bytes(
            package="wps-office", version="11.1.0", architecture="arm64", control_compression="xz"
        ),
        host_arch="amd64",
    )
    assert xz_meta.package == "wps-office"
    assert xz_meta.compatible is False
    assert any("arm64" in warning for warning in xz_meta.warnings)

    with pytest.raises(DebInspectionError, match="ar 文件头"):
        inspect_deb_bytes(b"not-a-deb")

    with pytest.raises(DebInspectionError, match="版本"):
        inspect_deb_bytes(build_deb_bytes(debian_binary=b"9.9\n"))

    with pytest.raises(DebInspectionError, match="非法"):
        inspect_deb_bytes(build_deb_bytes(package="../evil"))


def test_deb_subsystem_service_installs_exports_launches_and_uninstalls(tmp_path: Path) -> None:
    runner = _FakeDockerRunner()
    desktop_dir = tmp_path / "applications"
    service = DebSubsystemService(
        tmp_path / "data",
        desktop_export_dir=desktop_dir,
        runner=runner,
        host_arch="amd64",
    )

    before = service.status()
    assert before["available"] is True
    assert before["containerState"] == "not-created"
    assert before["installedCount"] == 0

    record = service.install_bytes(build_deb_bytes(), filename="wechat_4.0.1_amd64.deb")
    assert record["package"] == "wechat"
    assert record["installMode"] == "apt"
    assert len(record["desktopEntries"]) == 1
    exported_path = Path(record["desktopEntries"][0]["path"])
    assert exported_path.is_file()
    desktop_text = exported_path.read_text(encoding="utf-8")
    assert "Name=微信" in desktop_text
    assert "Exec=/usr/bin/echo-deb-subsystem run -- /usr/bin/wechat" in desktop_text

    launched = service.launch("wechat")
    assert launched["status"] == "launched"
    assert launched["command"] == "/usr/bin/wechat"

    removed = service.uninstall("wechat")
    assert removed["status"] == "uninstalled"
    assert removed["removedDesktopEntries"] == 1
    assert not exported_path.exists()
    assert service.list_apps() == []


def test_registry_check_reports_drift_without_changing_data_or_starting_container(
    tmp_path: Path,
) -> None:
    runner = _FakeDockerRunner()
    service = DebSubsystemService(tmp_path / "data", runner=runner, host_arch="amd64")
    deb = tmp_path / "wechat.deb"
    deb.write_bytes(build_deb_bytes())
    record = service.install_file(deb, export_desktop=False)
    assert service.status()["registryCheck"] == {"checked": 1, "missing": [], "mismatches": []}
    runner.installed_version = "4.1.0"
    assert service.status()["registryCheck"]["mismatches"] == [
        {"package": "wechat", "reason": "version", "registered": "4.0.1", "installed": "4.1.0"}
    ]
    runner.installed.clear()
    assert service.status()["registryCheck"]["missing"] == ["wechat"]
    runner.query_failure = True
    assert service.status()["registryCheck"] is None
    runner.container_running = False
    runner.calls.clear()
    assert service.status()["registryCheck"] is None
    assert all(call[1] in ("info", "inspect") for call in runner.calls)
    assert service.list_apps() == [record]


def test_deb_subsystem_falls_back_to_dpkg_offline(tmp_path: Path) -> None:
    runner = _FakeDockerRunner(apt_fails=True)
    service = DebSubsystemService(
        tmp_path / "data",
        desktop_export_dir=tmp_path / "applications",
        runner=runner,
        host_arch="amd64",
    )
    record = service.install_bytes(build_deb_bytes(), filename="wechat.deb")
    assert record["installMode"] == "dpkg-offline"


def test_cli_and_hub_install_list_and_uninstall_each_others_packages(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    runner = _FakeDockerRunner()
    monkeypatch.setattr("appliance.deb_subsystem.service._default_command_runner", runner)
    monkeypatch.setattr(sys, "path", sys.path.copy())
    monkeypatch.delenv("DISPLAY", raising=False)
    monkeypatch.delenv("WAYLAND_DISPLAY", raising=False)
    cli = runpy.run_path(
        str(Path(__file__).resolve().parents[2] / "deploy/apps/echo-deb-subsystem")
    )
    hub = DebSubsystemService(tmp_path / "data")
    package = tmp_path / "desktop.deb"
    package.write_bytes(build_deb_bytes(architecture="all"))

    assert cli["main"](["open-file", str(package)]) == 0
    installed = json.loads(capsys.readouterr().out)
    assert installed["containerName"] == hub.container_name
    assert hub.list_apps() == [installed]
    assert hub.uninstall("wechat")["removedDesktopEntries"] == 1
    assert cli["main"](["list"]) == 0
    assert json.loads(capsys.readouterr().out)["apps"] == []
    assert package.exists()

    record = hub.install_bytes(package.read_bytes(), filename=package.name)
    assert cli["main"](["list"]) == 0
    assert json.loads(capsys.readouterr().out)["apps"] == [record]
    assert cli["main"](["uninstall", "wechat"]) == 0
    assert hub.list_apps() == []


@pytest.mark.parametrize("override", [False, True])
def test_legacy_registry_merge_preserves_hub_and_does_not_resurrect_apps(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, override: bool
) -> None:
    data = tmp_path / "data"
    legacy_root = tmp_path / ".local/share/echo-deb-apps"
    if override:
        legacy_root = tmp_path / "custom-deb"
        monkeypatch.setenv("ECHO_DEB_STATE_DIR", str(legacy_root))
    legacy_root.mkdir(parents=True)
    legacy = legacy_root / "registry.json"
    legacy.write_text(
        json.dumps(
            {
                "apps": {
                    "wechat": {"version": "3", "installedAt": "2026-03-01T00:00:00+00:00"},
                    "legacy": {"version": "1"},
                }
            }
        ),
        encoding="utf-8",
    )
    hub = data / "deb-subsystem/installed.json"
    hub.parent.mkdir(parents=True)
    hub.write_text(
        json.dumps(
            {
                "apps": {
                    "wechat": {"version": "2", "installedAt": "2026-02-01T00:00:00+00:00"},
                    "hub": {"version": "1"},
                }
            }
        ),
        encoding="utf-8",
    )
    service = DebSubsystemService(data, runner=_FakeDockerRunner())
    merged = {item["package"]: item for item in service.list_apps()}
    assert set(merged) == {"wechat", "legacy", "hub"}
    assert merged["wechat"]["version"] == "3"
    assert merged["legacy"]["containerName"] == service.container_name
    service.uninstall("wechat")
    assert legacy.is_file()
    assert {item["package"] for item in DebSubsystemService(data).list_apps()} == {"hub", "legacy"}


def test_local_package_keeps_cli_size_policy_and_no_export_option(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    package = tmp_path / "large.deb"
    package.write_bytes(build_deb_bytes(architecture="all"))
    monkeypatch.setattr("appliance.deb_subsystem.inspector.MAX_DEB_PACKAGE_BYTES", 128)
    service = DebSubsystemService(tmp_path / "data", runner=_FakeDockerRunner())
    with pytest.raises(DebInspectionError, match="超过最大限制"):
        service.install_bytes(package.read_bytes())
    record = service.install_file(package, export_desktop=False)
    assert record["desktopEntries"] == []
    assert record["sizeBytes"] == package.stat().st_size
    assert not (tmp_path / "applications").exists()


def test_unreadable_legacy_registry_blocks_writes_without_losing_originals(tmp_path: Path) -> None:
    legacy = tmp_path / ".local/share/echo-deb-apps/registry.json"
    legacy.parent.mkdir(parents=True)
    legacy.write_text('{"broken":', encoding="utf-8")
    runner = _FakeDockerRunner()
    service = DebSubsystemService(tmp_path / "data", runner=runner, host_arch="amd64")
    with pytest.raises(DebSubsystemError, match="应用清单"):
        service.install_bytes(build_deb_bytes())
    assert runner.calls == []
    assert legacy.read_text(encoding="utf-8") == '{"broken":'
    assert not (tmp_path / "data/deb-subsystem/installed.json").exists()


def test_deb_subsystem_router_enforces_auth_operator_role_and_streams_utf8_filename(
    tmp_path: Path,
) -> None:
    secret = "deb-subsystem-test-secret-0123456789abcdef"
    runner = _FakeDockerRunner()
    service = DebSubsystemService(
        tmp_path / "data",
        desktop_export_dir=tmp_path / "applications",
        runner=runner,
        host_arch="amd64",
    )
    audit = ApplianceAudit.from_data_dir(tmp_path / "audit", jwt_secret=secret)
    app = FastAPI()
    app.include_router(
        create_deb_subsystem_router(
            service,
            jwt_secret=secret,
            audit=audit,
        )
    )
    client = TestClient(app)

    member_token = encode_jwt_hs256(
        {"sub": "local:alice", "iat": 0, "exp": 9_999_999_999},
        secret=secret,
    )
    operator_token = encode_jwt_hs256(
        {"sub": "local:admin", "iat": 0, "exp": 9_999_999_999},
        secret=secret,
    )
    deb_bytes = build_deb_bytes()

    # Unauthenticated blocked
    assert client.get("/api/appliance/deb-apps/status").status_code == 401

    # Member can inspect & list, but cannot install
    inspected = client.post(
        "/api/appliance/deb-apps/inspect",
        headers={
            "Authorization": f"Bearer {member_token}",
            "Content-Type": "application/octet-stream",
            "X-Filename": "%E5%BE%AE%E4%BF%A1_4.0.1.deb",
        },
        content=deb_bytes,
    )
    assert inspected.status_code == 200
    meta: dict[str, Any] = inspected.json()["metadata"]
    assert meta["package"] == "wechat"
    assert meta["filename"] == "微信_4.0.1.deb"

    forbidden = client.post(
        "/api/appliance/deb-apps/install",
        headers={
            "Authorization": f"Bearer {member_token}",
            "Content-Type": "application/octet-stream",
            "X-Filename": "wechat.deb",
        },
        content=deb_bytes,
    )
    assert forbidden.status_code == 403

    # Operator installs via binary stream
    installed = client.post(
        "/api/appliance/deb-apps/install",
        headers={
            "Authorization": f"Bearer {operator_token}",
            "Content-Type": "application/octet-stream",
            "X-Filename": "%E5%BE%AE%E4%BF%A1_4.0.1.deb",
        },
        content=deb_bytes,
    )
    assert installed.status_code == 200
    assert installed.json()["app"]["package"] == "wechat"

    listed = client.get(
        "/api/appliance/deb-apps",
        headers={"Authorization": f"Bearer {operator_token}"},
    )
    assert listed.status_code == 200
    assert listed.json()["total"] == 1

    launched = client.post(
        "/api/appliance/deb-apps/wechat/launch",
        headers={"Authorization": f"Bearer {operator_token}"},
    )
    assert launched.status_code == 200

    deleted = client.delete(
        "/api/appliance/deb-apps/wechat",
        headers={"Authorization": f"Bearer {operator_token}"},
    )
    assert deleted.status_code == 200
    assert deleted.json()["status"] == "uninstalled"

    assert audit.verify().ok is True
    audit_text = audit.path.read_text(encoding="utf-8")
    assert "deb_subsystem.install" in audit_text
    assert "deb_subsystem.launch" in audit_text
    assert "deb_subsystem.uninstall" in audit_text
