"""Unit tests for engine verification retry, exit formatting, and Windows ACL normalization."""

from __future__ import annotations

import shutil
import subprocess
from pathlib import Path
from unittest.mock import patch

import pytest

from runtime.execution.engine_packages import installer, releases


def test_verify_formats_windows_unsigned_and_signed_exit_codes(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(releases.os, "name", "nt")
    monkeypatch.setattr(releases.time, "sleep", lambda _s: None)
    monkeypatch.setattr(releases, "_repair_windows_binary_acl", lambda _cmd: None)

    for rc in (3221225794, -1073741502):
        completed = subprocess.CompletedProcess(
            args=["codex.exe", "--version"],
            returncode=rc,
            stdout=b"",
            stderr=b"DLL init failed",
        )
        with (
            patch.object(releases.subprocess, "run", return_value=completed),
            pytest.raises(ValueError) as exc_info,
        ):
            releases.verify(["codex.exe"], "0.174.0")
        msg = str(exc_info.value)
        assert f"exit {rc} (0xC0000142)" in msg
        assert "DLL init failed" in msg


def test_verify_retries_once_on_transient_windows_failure(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(releases.os, "name", "nt")
    sleeps: list[float] = []
    repaired: list[list[str]] = []
    monkeypatch.setattr(releases.time, "sleep", lambda sec: sleeps.append(sec))
    monkeypatch.setattr(
        releases, "_repair_windows_binary_acl", lambda cmd: repaired.append(list(cmd))
    )

    exe = tmp_path / "codex.exe"
    exe.write_bytes(b"MZ")

    ok = subprocess.CompletedProcess(
        args=[str(exe), "--version"],
        returncode=0,
        stdout=b"codex-cli 0.174.0\n",
        stderr=b"",
    )
    fail = subprocess.CompletedProcess(
        args=[str(exe), "--version"],
        returncode=3221225794,
        stdout=b"",
        stderr=b"",
    )

    with patch.object(
        releases.subprocess, "run", side_effect=[PermissionError("locked"), ok]
    ) as run_mock:
        releases.verify([str(exe)], "0.174.0")
    assert run_mock.call_count == 2
    assert sleeps == [0.4]
    assert len(repaired) == 1

    sleeps.clear()
    repaired.clear()
    with patch.object(releases.subprocess, "run", side_effect=[fail, ok]) as run_mock:
        releases.verify([str(exe)], "0.174.0")
    assert run_mock.call_count == 2
    assert sleeps == [0.4]
    assert len(repaired) == 1


def test_classify_install_error_preserves_verify_failed_detail() -> None:
    err = ValueError("engine version smoke test failed (exit 3221225794 (0xC0000142))")
    code, detail = installer._classify_install_error(err)
    assert code == "verify_failed"
    assert detail == "engine version smoke test failed (exit 3221225794 (0xC0000142))"


def test_ensure_windows_medium_integrity_file_vs_dir_fallback(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(installer.os, "name", "nt")

    missing = tmp_path / "missing.exe"
    installer._ensure_windows_medium_integrity(missing)  # Must be a silent no-op

    target_dir = tmp_path / "engine"
    target_dir.mkdir()
    target_file = target_dir / "codex.exe"
    target_file.write_bytes(b"MZ")

    recorded_cmds: list[list[str]] = []

    def fake_run(cmd, **_kwargs):
        recorded_cmds.append(list(cmd))
        return subprocess.CompletedProcess(args=cmd, returncode=0, stdout=b"", stderr=b"")

    import ctypes

    monkeypatch.setattr(
        ctypes, "WinDLL", lambda *_args, **_kwargs: (_ for _ in ()).throw(OSError("no advapi"))
    )
    monkeypatch.setattr(shutil, "which", lambda name: "icacls.exe" if name == "icacls" else None)
    monkeypatch.setattr(subprocess, "run", fake_run)

    installer._ensure_windows_medium_integrity(target_dir)
    installer._ensure_windows_medium_integrity(target_file)

    assert recorded_cmds == [
        ["icacls.exe", str(target_dir), "/setintegritylevel", "(OI)(CI)M"],
        ["icacls.exe", str(target_file), "/setintegritylevel", "M"],
    ]


def test_antigravity_and_codebuddy_respect_strict_engine_mode(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from runtime.execution import antigravity_backend, codebuddy_backend

    agy_host = tmp_path / "agy.exe"
    agy_host.write_bytes(b"MZ")
    cb_host = tmp_path / "codebuddy.cmd"
    cb_host.write_text("@echo off\r\n", encoding="utf-8")

    monkeypatch.setattr(antigravity_backend, "installed_executable", lambda _id: None)
    monkeypatch.setattr(codebuddy_backend, "installed_executable", lambda _id: None)
    monkeypatch.delenv("ECHO_ANTIGRAVITY_BIN", raising=False)
    monkeypatch.delenv("ECHO_CODEBUDDY_BIN", raising=False)
    monkeypatch.setattr(
        antigravity_backend.shutil,
        "which",
        lambda name: str(agy_host) if "agy" in name else None,
    )
    monkeypatch.setattr(
        codebuddy_backend.shutil,
        "which",
        lambda name: str(cb_host) if "codebuddy" in name else None,
    )

    monkeypatch.setenv("ECHO_ENGINES_STRICT", "1")
    assert antigravity_backend.executable() is None
    assert codebuddy_backend.executable() is None

    # Explicit ECHO_*_BIN overrides still resolve even in strict mode.
    monkeypatch.setenv("ECHO_ANTIGRAVITY_BIN", str(agy_host))
    monkeypatch.setenv("ECHO_CODEBUDDY_BIN", str(cb_host))
    assert antigravity_backend.executable() == str(agy_host.resolve())
    assert codebuddy_backend.executable() == str(cb_host.resolve())


def test_installer_persists_last_failure_across_instances_and_clears_on_ttl_or_success(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(
        "runtime.execution.engine_packages.baseline.capture",
        lambda *_args, **_kwargs: None,
    )
    first = installer.EngineInstaller(root=lambda: tmp_path)
    failed_job = installer.InstallJob(
        engine="antigravity",
        version="1.5.25",
        state="checking",
    )
    monkeypatch.setattr(
        "runtime.execution.engine_packages.releases.latest",
        lambda _engine: (_ for _ in ()).throw(ValueError("engine version smoke test failed")),
    )
    first._prepare(failed_job, update=True)
    assert failed_job.state == "failed"

    # A brand new EngineInstaller (simulating backend restart) reads the persisted error.
    restarted = installer.EngineInstaller(root=lambda: tmp_path)
    restored = restarted.job("antigravity")
    assert restored is not None
    assert restored.state == "failed"
    assert restored.error == "verify_failed"
    assert restored.error_detail == "engine version smoke test failed"

    # Expired TTL automatically clears the stale error file.
    err_path = installer._last_error_path(tmp_path, "antigravity")
    assert err_path.is_file()
    stale_payload = restored.snapshot()
    stale_payload["finished_at"] = 1.0
    err_path.write_text(__import__("json").dumps(stale_payload), encoding="utf-8")
    assert restarted.job("antigravity") is None
    assert not err_path.exists()

    # Persisted error is also cleared on success.
    installer._write_persisted_error(tmp_path, restored)
    assert err_path.is_file()
    installer._clear_persisted_error(tmp_path, "antigravity")
    assert not err_path.exists()
