"""Tests for scripts/stage_mobile_apks.py."""

from __future__ import annotations

import zipfile
from pathlib import Path

import pytest

from scripts.stage_mobile_apks import stage_mobile_apks, verify_apk_archive


def _write_fake_apk(path: Path, *, include_dex: bool = True) -> None:
    with zipfile.ZipFile(path, "w") as zf:
        zf.writestr("AndroidManifest.xml", b"manifest")
        if include_dex:
            zf.writestr("classes.dex", b"dex035")


def test_stage_mobile_apks_prefers_slim_and_writes_checksums(tmp_path: Path) -> None:
    src = tmp_path / "src"
    dst = tmp_path / "dst"
    src.mkdir()

    _write_fake_apk(src / "EchoMobile_v1.2.0_vc19_universal.apk")
    _write_fake_apk(src / "EchoMobile_v1.2.0_vc19_slim_universal.apk")
    _write_fake_apk(src / "EchoMobile_v1.2.0_vc19_slim_arm64-v8a.apk")

    staged = stage_mobile_apks(src, dst)
    filenames = [item.filename for item in staged]
    assert filenames == [
        "EchoMobile_v1.2.0_vc19_slim_arm64-v8a.apk",
        "EchoMobile_v1.2.0_vc19_slim_universal.apk",
    ]
    assert all(item.is_slim for item in staged)
    sums = (dst / "SHA256SUMS.txt").read_text(encoding="utf-8")
    assert "EchoMobile_v1.2.0_vc19_slim_arm64-v8a.apk" in sums
    assert "EchoMobile_v1.2.0_vc19_slim_universal.apk" in sums


def test_verify_apk_archive_rejects_missing_dex(tmp_path: Path) -> None:
    bad = tmp_path / "EchoMobile_v1.2.0_vc19_slim_universal.apk"
    _write_fake_apk(bad, include_dex=False)
    with pytest.raises(ValueError, match="missing compiled .dex"):
        verify_apk_archive(bad)
