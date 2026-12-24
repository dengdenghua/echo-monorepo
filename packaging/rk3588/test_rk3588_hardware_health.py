"""Unit tests for packaging/rk3588/rk3588-hardware-health.py."""

from __future__ import annotations

import importlib.util
import json
from pathlib import Path
import sys

MODULE_PATH = Path(__file__).with_name("rk3588-hardware-health.py")
SPEC = importlib.util.spec_from_file_location("rk3588_hardware_health", MODULE_PATH)
assert SPEC and SPEC.loader
probe_mod = importlib.util.module_from_spec(SPEC)
sys.modules["rk3588_hardware_health"] = probe_mod
SPEC.loader.exec_module(probe_mod)


def test_probe_rk3588_full_hardware_tree(tmp_path: Path) -> None:
    sysfs = tmp_path / "sys"
    dev = tmp_path / "dev"
    proc = tmp_path / "proc"
    fw = tmp_path / "fw"
    lib_dir = tmp_path / "lib"

    (proc / "device-tree").mkdir(parents=True)
    (proc / "device-tree/compatible").write_bytes(b"orangepi,5-plus\x00rockchip,rk3588\x00")
    (proc / "device-tree/model").write_text("OrangePi 5 Plus\x00", encoding="utf-8")

    (dev / "dri").mkdir(parents=True)
    (dev / "dri/card0").write_text("", encoding="utf-8")
    (dev / "dri/renderD128").write_text("", encoding="utf-8")
    (dev / "rknpu").write_text("", encoding="utf-8")
    (dev / "mpp_service").write_text("", encoding="utf-8")
    (dev / "rga").write_text("", encoding="utf-8")

    (sysfs / "class/drm/card0/device").mkdir(parents=True)
    drv_target = sysfs / "bus/platform/drivers/panthor"
    drv_target.mkdir(parents=True)
    (sysfs / "class/drm/card0/device/driver").symlink_to(drv_target)

    (sysfs / "class/thermal/thermal_zone0").mkdir(parents=True)
    (sysfs / "class/thermal/thermal_zone0/type").write_text("soc-thermal\n", encoding="utf-8")
    (sysfs / "class/thermal/thermal_zone0/temp").write_text("48500\n", encoding="utf-8")

    (fw / "arm/mali/arch10.8").mkdir(parents=True)
    (fw / "arm/mali/arch10.8/mali_csffw.bin").write_bytes(b"FW")

    lib_dir.mkdir(parents=True)
    for lib_name in ("libmali-valhall.so", "librknnrt.so", "librockchip_mpp.so.1", "librga.so.2"):
        (lib_dir / lib_name).write_bytes(b"SO")

    report = probe_mod.probe_rk3588_hardware(
        sysfs_root=sysfs,
        dev_root=dev,
        proc_root=proc,
        firmware_root=fw,
        lib_roots=[lib_dir],
        machine="aarch64",
    )

    assert report["architecture"] == "aarch64"
    assert report["soc"]["is_rk3588"] is True
    assert report["soc"]["board_model"] == "OrangePi 5 Plus"
    assert report["gpu"]["ready"] is True
    assert report["gpu"]["drm_drivers"] == ["panthor"]
    assert report["gpu"]["mali_firmware_present"] is True
    assert report["npu"]["ready"] is True
    assert report["multimedia"]["vpu_ready"] is True
    assert report["multimedia"]["rga_ready"] is True
    assert report["multimedia"]["rkmpp_encoders"] == ["h264_rkmpp", "hevc_rkmpp"]
    assert report["shell_runtime"]["zero_electron"] is True
    assert report["shell_runtime"]["runtime"] == "echo-shell"
    assert report["thermal_c"] == {"soc-thermal": 48.5}
    assert "--use-gl=egl" in report["recommended_chromium_flags"]


def test_probe_handles_missing_rk3588_hardware_gracefully(tmp_path: Path) -> None:
    report = probe_mod.probe_rk3588_hardware(
        sysfs_root=tmp_path / "missing_sys",
        dev_root=tmp_path / "missing_dev",
        proc_root=tmp_path / "missing_proc",
        firmware_root=tmp_path / "missing_fw",
        lib_roots=[tmp_path / "missing_lib"],
        machine="aarch64",
    )

    assert report["soc"]["is_rk3588"] is False
    assert report["gpu"]["ready"] is False
    assert report["npu"]["ready"] is False
    assert report["multimedia"]["vpu_ready"] is False
    assert report["multimedia"]["rga_ready"] is False


def test_cli_writes_output_and_exit_codes(tmp_path: Path) -> None:
    out_file = tmp_path / "hw.json"
    code = probe_mod.main(
        [
            "--sysfs-root",
            str(tmp_path / "sys"),
            "--dev-root",
            str(tmp_path / "dev"),
            "--proc-root",
            str(tmp_path / "proc"),
            "--firmware-root",
            str(tmp_path / "fw"),
            "--output",
            str(out_file),
            "--require-npu",
        ]
    )
    assert code == 3
    parsed = json.loads(out_file.read_text(encoding="utf-8"))
    assert parsed["npu"]["ready"] is False


def test_probe_nas_and_remote_gateway_status(tmp_path: Path) -> None:
    run_root = tmp_path / "run"
    (run_root / "echo-storage-broker").mkdir(parents=True)
    (run_root / "echo-storage-broker/broker.sock").write_text("", encoding="utf-8")
    (run_root / "echo-os").mkdir(parents=True)
    (run_root / "echo-os/remote-access.json").write_text(
        json.dumps({"provider": "wireguard", "state": "connected"}),
        encoding="utf-8",
    )

    report = probe_mod.probe_rk3588_hardware(
        sysfs_root=tmp_path / "sys",
        dev_root=tmp_path / "dev",
        proc_root=tmp_path / "proc",
        firmware_root=tmp_path / "fw",
        lib_roots=[tmp_path / "lib"],
        run_root=run_root,
        which_fn=lambda tool: f"/usr/sbin/{tool}" if tool in {"smbd", "smartctl", "wg"} else None,
        machine="aarch64",
    )

    nas = report["nas_and_remote"]
    assert nas["storage_broker_socket_present"] is True
    assert nas["remote_status_present"] is True
    assert nas["remote_state"] == "connected"
    assert nas["remote_provider"] == "wireguard"
    assert nas["tools"]["smbd"] is True
    assert nas["tools"]["smartctl"] is True
    assert nas["tools"]["wg"] is True
    assert nas["tools"]["docker"] is False

