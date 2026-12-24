#!/usr/bin/env python3
"""Probe RK3588 SoC hardware subsystems (GPU/Mali, NPU/RKNN, VPU/MPP, RGA, DT)."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
import platform
import shutil
from typing import Any, Callable

NAS_TOOLS = ("smbd", "mdadm", "smartctl", "hdparm", "restic", "rclone", "wg", "docker")
MEDIA_TOOLS = ("mpv", "ffmpeg", "ffprobe", "cec-client")


def _read_null_separated(path: Path) -> list[str]:
    if not path.is_file():
        return []
    raw = path.read_bytes()
    return [item.decode("utf-8", errors="replace").strip() for item in raw.split(b"\x00") if item]


def _read_text_safe(path: Path) -> str | None:
    if not path.is_file():
        return None
    return path.read_text(encoding="utf-8", errors="replace").strip("\x00\r\n\t ")


def _find_matching_libs(lib_roots: list[Path], patterns: tuple[str, ...]) -> list[str]:
    found: list[str] = []
    seen: set[str] = set()
    for root in lib_roots:
        if not root.is_dir():
            continue
        for pat in patterns:
            for item in sorted(root.glob(pat)):
                resolved = item.as_posix()
                if resolved not in seen:
                    seen.add(resolved)
                    found.append(resolved)
    return found


def probe_rk3588_hardware(
    *,
    sysfs_root: Path = Path("/sys"),
    dev_root: Path = Path("/dev"),
    proc_root: Path = Path("/proc"),
    firmware_root: Path = Path("/usr/lib/firmware"),
    lib_roots: list[Path] | None = None,
    run_root: Path = Path("/run"),
    which_fn: Callable[[str], str | None] | None = None,
    machine: str | None = None,
) -> dict[str, Any]:
    """Collect structured RK3588 SoC hardware and driver readiness status."""
    resolved_libs = lib_roots or [
        Path("/usr/lib/aarch64-linux-gnu"),
        Path("/usr/lib"),
        Path("/usr/local/lib"),
    ]
    arch = machine or platform.machine()

    compat_paths = (
        proc_root / "device-tree/compatible",
        sysfs_root / "firmware/devicetree/base/compatible",
    )
    compatible: list[str] = []
    for cpath in compat_paths:
        compatible = _read_null_separated(cpath)
        if compatible:
            break

    model_paths = (
        proc_root / "device-tree/model",
        sysfs_root / "firmware/devicetree/base/model",
    )
    board_model = None
    for mpath in model_paths:
        board_model = _read_text_safe(mpath)
        if board_model:
            break

    is_rk3588 = any("rockchip,rk3588" in item for item in compatible)

    dri_cards = sorted(p.name for p in (dev_root / "dri").glob("card*")) if (dev_root / "dri").is_dir() else []
    dri_renders = sorted(p.name for p in (dev_root / "dri").glob("renderD*")) if (dev_root / "dri").is_dir() else []
    mali_devs = sorted(p.name for p in dev_root.glob("mali*")) if dev_root.is_dir() else []

    drm_drivers: list[str] = []
    drm_class = sysfs_root / "class/drm"
    if drm_class.is_dir():
        for card in sorted(drm_class.glob("card*")):
            drv_link = card / "device/driver"
            if drv_link.is_symlink() or drv_link.exists():
                drv_name = drv_link.resolve().name if drv_link.is_symlink() else drv_link.name
                if drv_name not in drm_drivers:
                    drm_drivers.append(drv_name)

    mali_libs = _find_matching_libs(
        resolved_libs, ("libmali*.so*", "libvulkan_mali*.so*", "libEGL*mali*.so*")
    )
    mali_fw_exists = any(
        [
            (firmware_root / "arm/mali/arch10.8/mali_csffw.bin").is_file(),
            (firmware_root / "mali_csffw.bin").is_file(),
        ]
    )

    npu_devs = sorted(p.name for p in dev_root.glob("rknpu*")) if dev_root.is_dir() else []
    if not npu_devs and (dev_root / "dri").is_dir():
        npu_devs = sorted(p.name for p in (dev_root / "dri").glob("accel*"))
    rknn_libs = _find_matching_libs(resolved_libs, ("librknnrt*.so*", "librknn_api*.so*"))

    mpp_devs = []
    for candidate in ("mpp_service", "rga"):
        if (dev_root / candidate).exists():
            mpp_devs.append(candidate)
    if dev_root.is_dir():
        mpp_devs.extend(sorted(p.name for p in dev_root.glob("video-dec*")))
        mpp_devs.extend(sorted(p.name for p in dev_root.glob("video-enc*")))

    mpp_libs = _find_matching_libs(resolved_libs, ("librockchip_mpp*.so*", "librga*.so*"))

    thermal_zones: dict[str, float] = {}
    thermal_dir = sysfs_root / "class/thermal"
    if thermal_dir.is_dir():
        for zone in sorted(thermal_dir.glob("thermal_zone*")):
            ztype = _read_text_safe(zone / "type") or zone.name
            ztemp = _read_text_safe(zone / "temp")
            if ztemp and ztemp.lstrip("-").isdigit():
                thermal_zones[ztype] = round(int(ztemp) / 1000.0, 1)

    gpu_ready = bool(dri_renders or mali_devs) and bool(mali_libs or any(d in drm_drivers for d in ("panthor", "panfrost", "mali_kbase")))
    npu_ready = bool(npu_devs) and bool(rknn_libs)
    vpu_ready = ("mpp_service" in mpp_devs or any(d.startswith("video-") for d in mpp_devs)) and bool(
        any("librockchip_mpp" in lib for lib in mpp_libs)
    )
    rga_ready = ("rga" in mpp_devs) and bool(any("librga" in lib for lib in mpp_libs))

    chromium_flags = [
        "--ozone-platform-hint=auto",
        "--enable-gpu-rasterization",
        "--enable-zero-copy",
        "--ignore-gpu-blocklist",
    ]
    if gpu_ready:
        chromium_flags.extend(["--use-gl=egl", "--enable-features=UseOzonePlatform,VaapiVideoDecoder"])

    resolver = which_fn or shutil.which
    broker_sock = run_root / "echo-storage-broker/broker.sock"
    remote_status_file = run_root / "echo-os/remote-access.json"
    tools_present = {tool: bool(resolver(tool)) for tool in NAS_TOOLS}
    media_tools = {tool: bool(resolver(tool)) for tool in MEDIA_TOOLS}
    cec_devs = sorted(p.name for p in dev_root.glob("cec*")) if dev_root.is_dir() else []
    cec_ready = bool(cec_devs) and media_tools["cec-client"]
    rkmpp_encoders = ["h264_rkmpp", "hevc_rkmpp"] if vpu_ready else []
    hdmi_hdr_ready = False
    if drm_class.is_dir():
        for conn in sorted(drm_class.glob("card*-*")):
            st_file = conn / "status"
            hdr_file = conn / "hdr_output_metadata"
            if st_file.is_file() and _read_text_safe(st_file) == "connected" and hdr_file.is_file():
                hdmi_hdr_ready = True
                break
    shell_manifest = Path("/opt/echo-os/shell-arm64/rk3588-shell-manifest.json")
    remote_payload: dict[str, Any] | None = None
    if remote_status_file.is_file():
        try:
            remote_payload = json.loads(remote_status_file.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            remote_payload = None

    return {
        "architecture": arch,
        "soc": {
            "is_rk3588": is_rk3588,
            "board_model": board_model,
            "compatible": compatible,
        },
        "gpu": {
            "ready": gpu_ready,
            "dri_cards": dri_cards,
            "dri_renders": dri_renders,
            "mali_devices": mali_devs,
            "drm_drivers": drm_drivers,
            "mali_firmware_present": mali_fw_exists,
            "libraries": mali_libs,
        },
        "npu": {
            "ready": npu_ready,
            "devices": npu_devs,
            "libraries": rknn_libs,
        },
        "multimedia": {
            "vpu_ready": vpu_ready,
            "rga_ready": rga_ready,
            "devices": mpp_devs,
            "libraries": mpp_libs,
            "rkmpp_encoders": rkmpp_encoders,
            "cec_devices": cec_devs,
            "cec_ready": cec_ready,
            "hdmi_hdr_ready": hdmi_hdr_ready,
            "tools": media_tools,
        },
        "shell_runtime": {
            "zero_electron": True,
            "runtime": "echo-shell",
            "manifest_present": shell_manifest.is_file(),
            "node_present": bool(resolver("node")),
        },
        "nas_and_remote": {
            "storage_broker_socket_present": broker_sock.exists(),
            "remote_status_present": remote_status_file.is_file(),
            "remote_state": (remote_payload or {}).get("state"),
            "remote_provider": (remote_payload or {}).get("provider"),
            "tools": tools_present,
        },
        "thermal_c": thermal_zones,
        "recommended_chromium_flags": chromium_flags,
    }


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    """Parse CLI arguments."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sysfs-root", type=Path, default=Path("/sys"))
    parser.add_argument("--dev-root", type=Path, default=Path("/dev"))
    parser.add_argument("--proc-root", type=Path, default=Path("/proc"))
    parser.add_argument("--firmware-root", type=Path, default=Path("/usr/lib/firmware"))
    parser.add_argument("--output", type=Path, help="Optional JSON output file path")
    parser.add_argument("--require-gpu", action="store_true")
    parser.add_argument("--require-npu", action="store_true")
    parser.add_argument("--json", action="store_true", help="Print JSON report to stdout")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    """CLI entrypoint."""
    args = parse_args(argv)
    report = probe_rk3588_hardware(
        sysfs_root=args.sysfs_root,
        dev_root=args.dev_root,
        proc_root=args.proc_root,
        firmware_root=args.firmware_root,
    )
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    if args.json or not args.output:
        print(json.dumps(report, indent=2))
    if args.require_gpu and not report["gpu"]["ready"]:
        return 2
    if args.require_npu and not report["npu"]["ready"]:
        return 3
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
