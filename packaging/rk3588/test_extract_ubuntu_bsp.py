"""Unit tests for packaging/rk3588/extract-ubuntu-bsp.py."""

from __future__ import annotations

import importlib.util
import json
from pathlib import Path
import struct
import sys

import pytest

MODULE_PATH = Path(__file__).with_name("extract-ubuntu-bsp.py")
SPEC = importlib.util.spec_from_file_location("extract_ubuntu_bsp", MODULE_PATH)
assert SPEC and SPEC.loader
extract_mod = importlib.util.module_from_spec(SPEC)
sys.modules["extract_ubuntu_bsp"] = extract_mod
SPEC.loader.exec_module(extract_mod)


def _make_elf64(machine: int) -> bytes:
    """Build a minimal valid 64-byte ELF64 LSB header with the given e_machine."""
    header = bytearray(64)
    header[0:4] = b"\x7fELF"
    header[4] = 2  # ELFCLASS64
    header[5] = 1  # ELFDATA2LSB
    header[6] = 1  # EV_CURRENT
    struct.pack_into("<HHI", header, 16, 3, machine, 1)  # ET_DYN, e_machine, EV_CURRENT
    return bytes(header)


def _make_arm64_kernel() -> bytes:
    buf = bytearray(64)
    buf[0x38:0x3C] = b"ARM\x64"
    return bytes(buf)


def _make_dtb() -> bytes:
    return b"\xd0\x0d\xfe\xed" + b"\x00" * 60


def _build_fake_ubuntu_bsp(root: Path) -> None:
    (root / "boot").mkdir(parents=True, exist_ok=True)
    (root / "boot/Image-6.1.75-rockchip-rk3588").write_bytes(_make_arm64_kernel())
    (root / "boot/config-6.1.75-rockchip-rk3588").write_text("CONFIG_ARCH_ROCKCHIP=y\n", encoding="utf-8")
    (root / "boot/dtb/rockchip").mkdir(parents=True, exist_ok=True)
    (root / "boot/dtb/rockchip/rk3588-orangepi-5-plus.dtb").write_bytes(_make_dtb())

    kmods = root / "lib/modules/6.1.75-rockchip-rk3588"
    (kmods / "kernel/drivers/gpu/drm").mkdir(parents=True, exist_ok=True)
    (kmods / "modules.dep").write_text("kernel/drivers/gpu/drm/panthor.ko:\n", encoding="utf-8")
    (kmods / "kernel/drivers/gpu/drm/panthor.ko").write_bytes(b"MOD")

    fw = root / "lib/firmware/arm/mali/arch10.8"
    fw.mkdir(parents=True, exist_ok=True)
    (fw / "mali_csffw.bin").write_bytes(b"CSF_FW")

    lib_dir = root / "usr/lib/aarch64-linux-gnu"
    lib_dir.mkdir(parents=True, exist_ok=True)
    (lib_dir / "libmali-valhall-g610-g13p0-wayland-gbm.so").write_bytes(_make_elf64(183))
    (lib_dir / "librockchip_mpp.so.1").write_bytes(_make_elf64(183))
    (lib_dir / "librga.so.2").write_bytes(_make_elf64(183))
    (lib_dir / "librknnrt.so").write_bytes(_make_elf64(183))

    (root / "etc/OpenCL/vendors").mkdir(parents=True, exist_ok=True)
    (root / "etc/OpenCL/vendors/mali.icd").write_text("libmali.so.1\n", encoding="utf-8")


def test_extract_and_verify_fake_ubuntu_bsp(tmp_path: Path) -> None:
    bsp_root = tmp_path / "ubuntu-bsp"
    overlay_dir = tmp_path / "overlay"
    _build_fake_ubuntu_bsp(bsp_root)

    manifest = extract_mod.extract_bsp(bsp_root, overlay_dir, board="orangepi-5-plus")
    assert manifest["board"] == "orangepi-5-plus"
    assert manifest["kernel_versions"] == ["6.1.75-rockchip-rk3588"]
    assert {"kernel", "dtb", "modules", "firmware", "mali", "mpp", "rga", "rknn"}.issubset(
        set(manifest["components_present"])
    )

    assert (overlay_dir / "boot/dtb/rockchip/rk3588-orangepi-5-plus.dtb").is_file()
    assert (overlay_dir / "usr/lib/modules/6.1.75-rockchip-rk3588/modules.dep").is_file()
    assert (overlay_dir / "usr/lib/firmware/arm/mali/arch10.8/mali_csffw.bin").is_file()
    assert (overlay_dir / "usr/lib/aarch64-linux-gnu/librknnrt.so").is_file()
    assert (overlay_dir / "etc/OpenCL/vendors/mali.icd").is_file()

    result = extract_mod.verify_overlay(overlay_dir, strict=True)
    assert result["ok"] is True
    assert result["verified_elf_arm64"] == 4
    assert result["errors"] == []


def test_extract_rejects_x86_64_driver_binary(tmp_path: Path) -> None:
    bsp_root = tmp_path / "bad-bsp"
    overlay_dir = tmp_path / "overlay"
    _build_fake_ubuntu_bsp(bsp_root)
    (bsp_root / "usr/lib/aarch64-linux-gnu/librknnrt.so").write_bytes(_make_elf64(62))  # EM_X86_64

    with pytest.raises(extract_mod.BspExtractionError, match="Non-ARM64 ELF binary"):
        extract_mod.extract_bsp(bsp_root, overlay_dir)


def test_verify_detects_tampered_file_hash(tmp_path: Path) -> None:
    bsp_root = tmp_path / "ubuntu-bsp"
    overlay_dir = tmp_path / "overlay"
    _build_fake_ubuntu_bsp(bsp_root)
    extract_mod.extract_bsp(bsp_root, overlay_dir)

    (overlay_dir / "usr/lib/aarch64-linux-gnu/librga.so.2").write_bytes(_make_elf64(183) + b"tamper")
    res = extract_mod.verify_overlay(overlay_dir, strict=True)
    assert res["ok"] is False
    assert any("SHA-256 mismatch" in err for err in res["errors"])


def test_extract_rejects_nonempty_output_without_force(tmp_path: Path) -> None:
    bsp_root = tmp_path / "ubuntu-bsp"
    overlay_dir = tmp_path / "overlay"
    _build_fake_ubuntu_bsp(bsp_root)
    overlay_dir.mkdir(parents=True)
    (overlay_dir / "existing.txt").write_text("keep", encoding="utf-8")

    with pytest.raises(extract_mod.BspExtractionError, match="non-empty"):
        extract_mod.extract_bsp(bsp_root, overlay_dir, force=False)

    manifest = extract_mod.extract_bsp(bsp_root, overlay_dir, force=True)
    assert manifest["architecture"] == "arm64"
    manifest_disk = json.loads(
        (overlay_dir / "usr/share/echo-os/rk3588/bsp-manifest.json").read_text(encoding="utf-8")
    )
    assert manifest_disk["schema_version"] == 1
