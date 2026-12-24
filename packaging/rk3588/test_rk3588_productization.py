"""Productization checks for RK3588 ARM64 zero-Electron Echo Shell packaging."""

from __future__ import annotations

from pathlib import Path

RK_DIR = Path(__file__).resolve().parent


def test_rk3588_mkosi_conf_is_arm64_media_ready_and_has_no_hardcoded_password() -> None:
    text = (RK_DIR / "mkosi.conf").read_text(encoding="utf-8")
    assert "Architecture=arm64" in text
    assert "RootPassword=echo" not in text
    for pkg in ("mpv", "ffmpeg", "cec-utils", "edid-decode", "drm-info", "nodejs"):
        assert pkg in text, f"Missing RK3588 media/shell package: {pkg}"


def test_rk3588_build_and_session_use_monorepo_zero_electron_echo_shell() -> None:
    build_sh = (RK_DIR / "build-arm64-shell.sh").read_text(encoding="utf-8")
    assert "apps/echo-os-desktop" in build_sh
    assert "echo-shell-host.mjs" in build_sh
    assert "zeroElectron" in build_sh
    assert "electron-builder" not in build_sh

    prep_sh = (RK_DIR / "prepare-arm64-agent-runtime.sh").read_text(encoding="utf-8")
    assert "packages/echo-appliance/deploy/appliance" in prep_sh
    assert "apps/echo-os-desktop" in prep_sh

    session_sh = (RK_DIR / "mkosi.extra/usr/lib/echo-os/echo-rk3588-session.sh").read_text(encoding="utf-8")
    assert "/opt/echo-os/shell-arm64/launch-echo-os-rk3588.sh" in session_sh
    assert "ECHO_SHELL_RUNTIME=echo-shell" in session_sh
    assert "ECHO_MEDIA_HW_DECODER=\"rkmpp\"" in session_sh

    verify_sh = (RK_DIR / "verify-rk3588-image.sh").read_text(encoding="utf-8")
    for expected in (
        "opt/echo-os/shell-arm64/bin/echo_shell",
        "opt/echo-os/shell-arm64/rk3588-shell-manifest.json",
        "usr/bin/mpv",
        "usr/bin/ffmpeg",
        "usr/bin/cec-client",
        "usr/bin/node",
    ):
        assert expected in verify_sh
