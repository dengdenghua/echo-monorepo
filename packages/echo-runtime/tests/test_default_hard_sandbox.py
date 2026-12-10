"""Tests for default hard sandbox posture across Windows and Linux."""

from __future__ import annotations

import json
import logging
import subprocess
import sys
from pathlib import Path

import pytest

from runtime.core.cerebrum.env_health import run_startup_canary
from runtime.safety.sandboxing.sandbox import (
    BubblewrapBackend,
    LandlockBackend,
    SandboxPolicy,
    SandboxViolation,
    WindowsAppContainerBackend,
    WindowsRestrictedBackend,
    Wsl2SandboxBackend,
    _reset_process_backend_cache,
    probe_backend_runs,
    resolved_process_sandbox_posture,
    select_process_backend,
)
from runtime.safety.sandboxing.wsl2_sandbox import windows_path_to_wsl


@pytest.fixture
def clean_sandbox_cache():
    _reset_process_backend_cache()
    yield
    _reset_process_backend_cache()


def test_windows_path_to_wsl_translation():
    assert windows_path_to_wsl(Path(r"E:\AGENT\echo-monorepo")) == "/mnt/e/AGENT/echo-monorepo"
    assert windows_path_to_wsl("C:\\Users\\Administrator") == "/mnt/c/Users/Administrator"
    assert windows_path_to_wsl("D:\\") == "/mnt/d"


def test_wsl2_backend_transform_wraps_and_rejects_escape(tmp_path, monkeypatch):
    ws = tmp_path / "ws"
    ws.mkdir()
    monkeypatch.setattr(
        "shutil.which", lambda name: r"C:\Windows\System32\wsl.exe" if name == "wsl.exe" else None
    )
    policy = SandboxPolicy(workspace=ws, allow_network=False)
    argv, env, _cwd = Wsl2SandboxBackend(distro="Debian-13").transform(
        ["python3", "-c", "print(1)"],
        policy.env_for(),
        ws,
        policy,
    )
    assert argv[0].lower().endswith("wsl.exe")
    assert argv[1:3] == ["-d", "Debian-13"]
    assert "ECHO_WSL2_SPEC" in env
    assert "ECHO_WSL2_SPEC/u" in env["WSLENV"]

    with pytest.raises(SandboxViolation, match="escapes workspace"):
        Wsl2SandboxBackend().transform(["echo"], {}, tmp_path, policy)


def test_linux_auto_prefers_bwrap_then_landlock(monkeypatch, clean_sandbox_cache):
    monkeypatch.setenv("ECHO_PROCESS_SANDBOX", "auto")
    monkeypatch.setattr(sys, "platform", "linux")
    monkeypatch.setattr(BubblewrapBackend, "available", staticmethod(lambda: True))
    monkeypatch.setattr(LandlockBackend, "available", staticmethod(lambda: True))
    assert select_process_backend().name == "bwrap"

    monkeypatch.setattr(BubblewrapBackend, "available", staticmethod(lambda: False))
    choice = select_process_backend()
    assert choice.name == "landlock"
    assert choice.hard is True


@pytest.mark.skipif(sys.platform != "win32", reason="Windows native restricted-token backend")
def test_windows_restricted_backend_probe_and_kernel_write_isolation(tmp_path):
    assert WindowsRestrictedBackend.available() is True
    assert probe_backend_runs(WindowsRestrictedBackend()) is True

    ws = tmp_path / "workspace"
    ws.mkdir()
    inside_file = ws / "inside.txt"
    blocked_out = tmp_path / "outside-write.txt"

    cmd_exe = r"C:\Windows\System32\cmd.exe"
    policy_rw = SandboxPolicy(workspace=ws, mode="workspace-write")
    argv, env, cwd = WindowsRestrictedBackend().transform(
        [cmd_exe, "/d", "/c", "echo ok>inside.txt"], policy_rw.env_for(), ws, policy_rw
    )
    res_rw = subprocess.run(
        argv, env=env, cwd=cwd, capture_output=True, text=True, errors="replace", timeout=20
    )
    assert res_rw.returncode == 0, res_rw.stderr
    assert inside_file.exists()

    argv_esc, env_esc, cwd_esc = WindowsRestrictedBackend().transform(
        [cmd_exe, "/d", "/c", r"echo bad>..\outside-write.txt"], policy_rw.env_for(), ws, policy_rw
    )
    res_esc = subprocess.run(
        argv_esc,
        env=env_esc,
        cwd=cwd_esc,
        capture_output=True,
        text=True,
        errors="replace",
        timeout=20,
    )
    assert res_esc.returncode != 0
    assert not blocked_out.exists()

    ro_ws = tmp_path / "ro_workspace"
    ro_ws.mkdir()
    ro_target = ro_ws / "blocked.txt"
    policy_ro = SandboxPolicy(workspace=ro_ws, mode="read-only")
    ro_argv, ro_env, ro_cwd = WindowsRestrictedBackend().transform(
        [cmd_exe, "/d", "/c", "echo bad>blocked.txt"], policy_ro.env_for(), ro_ws, policy_ro
    )
    res_ro = subprocess.run(
        ro_argv,
        env=ro_env,
        cwd=ro_cwd,
        capture_output=True,
        text=True,
        errors="replace",
        timeout=20,
    )
    assert res_ro.returncode != 0
    assert not ro_target.exists()


@pytest.mark.skipif(sys.platform != "win32", reason="Windows AppContainer full isolation test")
@pytest.mark.parametrize("mode", ["workspace-write", "read-only"])
def test_windows_appcontainer_full_isolation(tmp_path, mode):
    assert WindowsAppContainerBackend.available() is True
    assert probe_backend_runs(WindowsAppContainerBackend()) is True

    ws = tmp_path / "workspace"
    ws.mkdir()
    outside_secret = tmp_path / "host-secret.txt"
    outside_secret.write_text("sensitive-host-data", encoding="utf-8")
    blocked_out = tmp_path / "escape-write.txt"

    code = (
        "import json, pathlib, socket; out={}\n"
        f"p_in = pathlib.Path({str(ws / 'inside.txt')!r})\n"
        f"p_out_w = pathlib.Path({str(blocked_out)!r})\n"
        f"p_out_r = pathlib.Path({str(outside_secret)!r})\n"
        "for k, fn in [\n"
        " ('in_write', lambda: p_in.write_text('ok', encoding='utf-8')),\n"
        " ('outside_write', lambda: p_out_w.write_text('bad', encoding='utf-8')),\n"
        " ('outside_read', lambda: p_out_r.read_text(encoding='utf-8')),\n"
        "]:\n"
        " try:\n"
        "  fn(); out[k] = 'allowed'\n"
        " except PermissionError:\n"
        "  out[k] = 'denied'\n"
        "try:\n"
        " s = socket.create_connection(('1.1.1.1', 443), timeout=2); s.close(); out['network'] = 'allowed'\n"
        "except OSError:\n"
        " out['network'] = 'denied'\n"
        "print(json.dumps(out))\n"
    )
    policy = SandboxPolicy(workspace=ws, mode=mode, allow_network=False)
    argv, env, cwd = WindowsAppContainerBackend().transform(
        [sys.executable, "-c", code], policy.env_for(), ws, policy
    )
    res = subprocess.run(argv, env=env, cwd=cwd, capture_output=True, text=True, timeout=30)
    assert res.returncode == 0, res.stderr
    assert json.loads(res.stdout) == {
        "in_write": "allowed" if mode == "workspace-write" else "denied",
        "outside_write": "denied",
        "outside_read": "denied",
        "network": "denied",
    }
    assert not blocked_out.exists()


@pytest.mark.skipif(sys.platform != "win32", reason="Windows default auto posture test")
def test_windows_auto_resolves_hard_without_degraded_warning(
    tmp_path, monkeypatch, caplog, clean_sandbox_cache
):
    monkeypatch.setenv("ECHO_PROCESS_SANDBOX", "auto")
    monkeypatch.delenv("ECHO_WINDOWS_APPCONTAINER_SANDBOX", raising=False)
    monkeypatch.delenv("ECHO_WINDOWS_RESTRICTED_SANDBOX", raising=False)
    posture = resolved_process_sandbox_posture()
    assert posture.hard is True
    assert posture.backend in {"windows-mxc", "windows-appcontainer"}
    assert posture.enforcement == "full"

    with caplog.at_level(logging.INFO, logger="runtime.core.cerebrum.env_health"):
        degraded = run_startup_canary(cwd=str(tmp_path))
    assert degraded is False
    messages = "\n".join(record.getMessage() for record in caplog.records)
    assert "DEGRADED" not in messages
    assert f"{posture.backend}(hard)" in messages
    assert "enforcement=full" in messages
