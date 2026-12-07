#!/usr/bin/env python3
"""Extract and verify RK3588 Ubuntu BSP kernel, DTB, firmware, and user-space drivers."""

from __future__ import annotations

import argparse
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import shutil
import struct
import subprocess
import sys
import tempfile
from typing import Any, Iterator

ELF_MAGIC = b"\x7fELF"
ELF_CLASS_64 = 2
ELF_DATA_LSB = 1
ELF_MACHINE_AARCH64 = 183
FDT_MAGIC = b"\xd0\x0d\xfe\xed"
ARM64_IMAGE_MAGIC = b"ARM\x64"

DTB_PATTERNS = (
    "*rk3588*.dtb",
    "*rk3588s*.dtb",
)

FIRMWARE_SUBDIRS = (
    "arm/mali",
    "rockchip",
    "rknpu",
    "brcm",
    "rtl_bt",
)

FIRMWARE_FILES = (
    "mali_csffw.bin",
    "regulatory.db",
    "regulatory.db.p7s",
)

DRIVER_COMPONENTS: dict[str, tuple[str, ...]] = {
    "mali": (
        "libmali*",
        "libvulkan_mali*",
        "libGLES*mali*",
        "libEGL*mali*",
        "libOpenCL*",
    ),
    "mpp": (
        "librockchip_mpp*",
        "librockchip_vpu*",
    ),
    "rga": (
        "librga*",
    ),
    "rknn": (
        "librknnrt*",
        "librknn_api*",
        "rknn_server",
    ),
}

VENDOR_CONFIG_GLOBS = (
    "etc/OpenCL/vendors/*mali*.icd",
    "usr/share/vulkan/icd.d/*mali*.json",
    "etc/vulkan/icd.d/*mali*.json",
    "etc/modprobe.d/*rk*.conf",
    "etc/modprobe.d/*mali*.conf",
    "etc/modprobe.d/*panthor*.conf",
    "etc/modprobe.d/*rknpu*.conf",
    "etc/modprobe.d/*rockchip*.conf",
)


class BspExtractionError(RuntimeError):
    """Raised when BSP validation or extraction fails."""


def sha256_file(path: Path) -> str:
    """Return the SHA-256 hex digest of a regular file."""
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        while True:
            chunk = handle.read(65536)
            if not chunk:
                break
            digest.update(chunk)
    return digest.hexdigest()


def inspect_elf_header(path: Path) -> dict[str, Any]:
    """Read and validate an ELF header from disk."""
    with path.open("rb") as handle:
        header = handle.read(24)
    if len(header) < 20 or header[:4] != ELF_MAGIC:
        return {"is_elf": False}
    ei_class = header[4]
    ei_data = header[5]
    if ei_data == ELF_DATA_LSB:
        e_machine = struct.unpack("<H", header[18:20])[0]
    else:
        e_machine = struct.unpack(">H", header[18:20])[0]
    return {
        "is_elf": True,
        "elf_class": ei_class,
        "elf_data": ei_data,
        "e_machine": e_machine,
        "is_aarch64": (
            ei_class == ELF_CLASS_64
            and ei_data == ELF_DATA_LSB
            and e_machine == ELF_MACHINE_AARCH64
        ),
    }


def is_valid_dtb(path: Path) -> bool:
    """Return True when file starts with the Flattened Device Tree magic."""
    with path.open("rb") as handle:
        return handle.read(4) == FDT_MAGIC


def is_valid_arm64_kernel_image(path: Path) -> bool:
    """Return True for raw ARM64 Image header or standard compressed Linux kernel image."""
    with path.open("rb") as handle:
        head = handle.read(64)
    if len(head) >= 60 and head[0x38:0x3C] == ARM64_IMAGE_MAGIC:
        return True
    # Compressed vmlinuz/Image payloads (gzip, zstd, lz4, xz)
    if head.startswith(b"\x1f\x8b"):
        return True
    if head.startswith(b"\x28\xb5\x2f\xfd"):
        return True
    if head.startswith(b"\x04\x22\x4d\x18"):
        return True
    if head.startswith(b"\xfd7zXZ\x00"):
        return True
    return False


def _copy_entry_preserving_symlink(src: Path, dst: Path) -> str:
    """Copy a regular file or symlink safely into dst, returning kind."""
    dst.parent.mkdir(parents=True, exist_ok=True)
    if dst.exists() or dst.is_symlink():
        dst.unlink()
    if src.is_symlink():
        target = os.readlink(src)
        os.symlink(target, dst)
        return "symlink"
    shutil.copy2(src, dst)
    return "file"


def _validate_extracted_elf_if_applicable(path: Path, component: str) -> dict[str, Any]:
    """Validate that regular ELF files extracted for user-space drivers are ELF64 AArch64."""
    if path.is_symlink() or not path.is_file():
        return {"checked": False}
    info = inspect_elf_header(path)
    if not info.get("is_elf"):
        return {"checked": False}
    if not info.get("is_aarch64"):
        raise BspExtractionError(
            f"Non-ARM64 ELF binary in {component}: {path} "
            f"(class={info.get('elf_class')}, data={info.get('elf_data')}, "
            f"e_machine={info.get('e_machine')}, expected EM_AARCH64={ELF_MACHINE_AARCH64})"
        )
    return {"checked": True, "arch": "aarch64"}


def _iter_source_roots(source_root: Path) -> list[Path]:
    """Return candidate root paths (handling optional separate /boot subdir layouts)."""
    return [source_root]


def _extract_kernels(source_root: Path, out_root: Path) -> list[dict[str, Any]]:
    records: list[dict[str, Any]] = []
    boot_dir = source_root / "boot"
    if not boot_dir.is_dir():
        return records

    patterns = ("vmlinuz*", "Image*", "config-*", "System.map-*")
    seen: set[Path] = set()
    for pattern in patterns:
        for src in sorted(boot_dir.glob(pattern)):
            if src in seen or src.is_dir():
                continue
            seen.add(src)
            if not src.is_symlink() and src.name.startswith(("Image", "vmlinuz")):
                if not is_valid_arm64_kernel_image(src):
                    raise BspExtractionError(f"Invalid ARM64 kernel image: {src}")
            rel = Path("boot") / src.name
            dst = out_root / rel
            kind = _copy_entry_preserving_symlink(src, dst)
            records.append(
                {
                    "component": "kernel",
                    "relpath": rel.as_posix(),
                    "kind": kind,
                    "sha256": sha256_file(dst) if kind == "file" else None,
                    "size": dst.stat().st_size if kind == "file" else 0,
                }
            )
    return records


def _extract_dtbs(source_root: Path, out_root: Path) -> list[dict[str, Any]]:
    records: list[dict[str, Any]] = []
    search_bases = [
        source_root / "boot",
        source_root / "usr/lib",
        source_root / "lib",
    ]
    matched: dict[str, Path] = {}
    for base in search_bases:
        if not base.is_dir():
            continue
        for pattern in DTB_PATTERNS:
            for candidate in sorted(base.rglob(pattern)):
                if not candidate.is_file() and not candidate.is_symlink():
                    continue
                if candidate.name not in matched:
                    matched[candidate.name] = candidate

    for name, src in sorted(matched.items()):
        if not src.is_symlink() and not is_valid_dtb(src):
            raise BspExtractionError(f"Invalid Flattened Device Tree (.dtb): {src}")
        rel = Path("boot/dtb/rockchip") / name
        dst = out_root / rel
        kind = _copy_entry_preserving_symlink(src, dst)
        records.append(
            {
                "component": "dtb",
                "relpath": rel.as_posix(),
                "kind": kind,
                "sha256": sha256_file(dst) if kind == "file" else None,
                "size": dst.stat().st_size if kind == "file" else 0,
            }
        )
    return records


def _extract_modules(source_root: Path, out_root: Path) -> tuple[list[str], list[dict[str, Any]]]:
    records: list[dict[str, Any]] = []
    kernel_versions: list[str] = []
    seen_versions: set[str] = set()
    for candidate_root in (source_root / "usr/lib/modules", source_root / "lib/modules"):
        if not candidate_root.is_dir():
            continue
        for kdir in sorted(candidate_root.iterdir()):
            if not kdir.is_dir() or kdir.name in seen_versions:
                continue
            seen_versions.add(kdir.name)
            kernel_versions.append(kdir.name)
            for src in sorted(kdir.rglob("*")):
                if src.is_dir() and not src.is_symlink():
                    continue
                rel = Path("usr/lib/modules") / kdir.name / src.relative_to(kdir)
                dst = out_root / rel
                kind = _copy_entry_preserving_symlink(src, dst)
                records.append(
                    {
                        "component": "modules",
                        "relpath": rel.as_posix(),
                        "kind": kind,
                        "sha256": sha256_file(dst) if kind == "file" else None,
                        "size": dst.stat().st_size if kind == "file" else 0,
                    }
                )
    return kernel_versions, records


def _extract_firmware(source_root: Path, out_root: Path) -> list[dict[str, Any]]:
    records: list[dict[str, Any]] = []
    seen_rel: set[str] = set()
    for fw_base in (source_root / "usr/lib/firmware", source_root / "lib/firmware"):
        if not fw_base.is_dir():
            continue
        for subdir in FIRMWARE_SUBDIRS:
            subpath = fw_base / subdir
            if not subpath.is_dir():
                continue
            for src in sorted(subpath.rglob("*")):
                if src.is_dir() and not src.is_symlink():
                    continue
                rel = (Path("usr/lib/firmware") / subdir / src.relative_to(subpath)).as_posix()
                if rel in seen_rel:
                    continue
                seen_rel.add(rel)
                dst = out_root / rel
                kind = _copy_entry_preserving_symlink(src, dst)
                records.append(
                    {
                        "component": "firmware",
                        "relpath": rel,
                        "kind": kind,
                        "sha256": sha256_file(dst) if kind == "file" else None,
                        "size": dst.stat().st_size if kind == "file" else 0,
                    }
                )
        for fname in FIRMWARE_FILES:
            src = fw_base / fname
            if not (src.is_file() or src.is_symlink()):
                continue
            rel = (Path("usr/lib/firmware") / fname).as_posix()
            if rel in seen_rel:
                continue
            seen_rel.add(rel)
            dst = out_root / rel
            kind = _copy_entry_preserving_symlink(src, dst)
            records.append(
                {
                    "component": "firmware",
                    "relpath": rel,
                    "kind": kind,
                    "sha256": sha256_file(dst) if kind == "file" else None,
                    "size": dst.stat().st_size if kind == "file" else 0,
                }
            )
    return records


def _resolve_driver_target_rel(source_root: Path, src: Path) -> Path:
    """Normalize Ubuntu /lib or /usr/lib paths into Debian usrmerge /usr/lib layout."""
    rel = src.relative_to(source_root)
    parts = rel.parts
    if parts and parts[0] == "lib":
        return Path("usr") / rel
    return rel


def _extract_userspace_drivers(source_root: Path, out_root: Path) -> list[dict[str, Any]]:
    records: list[dict[str, Any]] = []
    seen_rel: set[str] = set()
    search_dirs = [
        source_root / "usr/lib/aarch64-linux-gnu",
        source_root / "usr/lib",
        source_root / "lib/aarch64-linux-gnu",
        source_root / "lib",
        source_root / "usr/bin",
        source_root / "usr/local/lib",
        source_root / "usr/local/bin",
    ]
    for component, patterns in DRIVER_COMPONENTS.items():
        for base in search_dirs:
            if not base.is_dir():
                continue
            for pattern in patterns:
                for src in sorted(base.glob(pattern)):
                    if src.is_dir() and not src.is_symlink():
                        continue
                    rel = _resolve_driver_target_rel(source_root, src).as_posix()
                    if rel in seen_rel:
                        continue
                    seen_rel.add(rel)
                    dst = out_root / rel
                    kind = _copy_entry_preserving_symlink(src, dst)
                    elf_meta = _validate_extracted_elf_if_applicable(dst, component)
                    records.append(
                        {
                            "component": component,
                            "relpath": rel,
                            "kind": kind,
                            "sha256": sha256_file(dst) if kind == "file" else None,
                            "size": dst.stat().st_size if kind == "file" else 0,
                            "elf": elf_meta,
                        }
                    )

    for glob_pat in VENDOR_CONFIG_GLOBS:
        for src in sorted(source_root.glob(glob_pat)):
            if src.is_dir() and not src.is_symlink():
                continue
            rel = src.relative_to(source_root).as_posix()
            if rel in seen_rel:
                continue
            seen_rel.add(rel)
            dst = out_root / rel
            kind = _copy_entry_preserving_symlink(src, dst)
            records.append(
                {
                    "component": "vendor_config",
                    "relpath": rel,
                    "kind": kind,
                    "sha256": sha256_file(dst) if kind == "file" else None,
                    "size": dst.stat().st_size if kind == "file" else 0,
                }
            )
    return records


@contextmanager
def open_bsp_source(source: Path) -> Iterator[Path]:
    """Yield a readable directory tree from either a directory or a Linux disk image."""
    if source.is_dir():
        yield source
        return

    if not source.is_file():
        raise BspExtractionError(f"BSP source does not exist: {source}")
    if os.name != "posix" or os.geteuid() != 0:
        raise BspExtractionError(
            f"Extracting directly from raw disk image requires Linux root + losetup: {source}"
        )

    loop_dev = subprocess.check_output(
        ["losetup", "-fP", "--show", str(source)],
        text=True,
    ).strip()
    mounts: list[Path] = []
    try:
        with tempfile.TemporaryDirectory(prefix="echo-rk3588-bsp-") as tmpdir:
            tmp_root = Path(tmpdir)
            merged_root = tmp_root / "merged"
            part_infos = sorted(Path("/dev").glob(f"{Path(loop_dev).name}p*"))
            root_mount: Path | None = None
            boot_mount: Path | None = None

            for idx, part in enumerate(part_infos):
                mnt = tmp_root / f"p{idx}"
                mnt.mkdir(parents=True, exist_ok=True)
                res = subprocess.run(
                    ["mount", "-o", "ro", str(part), str(mnt)],
                    capture_output=True,
                    text=True,
                )
                if res.returncode != 0:
                    continue
                mounts.append(mnt)
                if (mnt / "usr/lib").is_dir() or (mnt / "lib/modules").is_dir():
                    root_mount = mnt
                elif any(mnt.glob("vmlinuz*")) or any(mnt.glob("Image*")) or (mnt / "dtb").is_dir():
                    boot_mount = mnt

            if root_mount is None:
                raise BspExtractionError(f"Could not find a Linux rootfs partition in {source}")

            if boot_mount is None:
                yield root_mount
                return

            # Symlink top-level directories from root_mount and overlay boot_mount into merged/boot
            merged_root.mkdir(parents=True, exist_ok=True)
            for entry in root_mount.iterdir():
                os.symlink(entry, merged_root / entry.name)
            boot_link = merged_root / "boot"
            if boot_link.is_symlink() or boot_link.exists():
                boot_link.unlink()
            os.symlink(boot_mount, boot_link)
            yield merged_root
    finally:
        for mnt in reversed(mounts):
            subprocess.run(["umount", str(mnt)], check=False)
        subprocess.run(["losetup", "-d", loop_dev], check=False)


def extract_bsp(
    source: Path,
    out_dir: Path,
    *,
    board: str = "rk3588-generic",
    force: bool = False,
) -> dict[str, Any]:
    """Extract Ubuntu RK3588 BSP components into a clean Debian overlay directory."""
    if out_dir.exists() and any(out_dir.iterdir()):
        if not force:
            raise BspExtractionError(
                f"Output directory is non-empty (pass --force to overwrite): {out_dir}"
            )
        shutil.rmtree(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    with open_bsp_source(source) as source_root:
        kernel_records = _extract_kernels(source_root, out_dir)
        dtb_records = _extract_dtbs(source_root, out_dir)
        kernel_versions, module_records = _extract_modules(source_root, out_dir)
        firmware_records = _extract_firmware(source_root, out_dir)
        driver_records = _extract_userspace_drivers(source_root, out_dir)

    all_records = (
        kernel_records
        + dtb_records
        + module_records
        + firmware_records
        + driver_records
    )
    if not all_records:
        raise BspExtractionError(f"No RK3588 BSP artifacts found under {source}")

    components_present = sorted({item["component"] for item in all_records})
    manifest = {
        "schema_version": 1,
        "board": board,
        "architecture": "arm64",
        "source": str(source),
        "kernel_versions": kernel_versions,
        "components_present": components_present,
        "counts": {
            comp: sum(1 for item in all_records if item["component"] == comp)
            for comp in components_present
        },
        "files": all_records,
    }
    manifest_rel = Path("usr/share/echo-os/rk3588/bsp-manifest.json")
    manifest_path = out_dir / manifest_rel
    manifest_path.parent.mkdir(parents=True, exist_ok=True)
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return manifest


def verify_overlay(overlay_dir: Path, *, strict: bool = False) -> dict[str, Any]:
    """Verify integrity, hashes, DTBs, and ELF64 AArch64 headers of an extracted BSP overlay."""
    manifest_path = overlay_dir / "usr/share/echo-os/rk3588/bsp-manifest.json"
    if not manifest_path.is_file():
        raise BspExtractionError(f"Missing BSP manifest: {manifest_path}")

    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    errors: list[str] = []
    verified_files = 0
    verified_elf_arm64 = 0

    for entry in manifest.get("files", []):
        relpath = entry["relpath"]
        target = overlay_dir / relpath
        if entry["kind"] == "symlink":
            if not target.is_symlink():
                errors.append(f"Missing symlink: {relpath}")
                continue
            verified_files += 1
            continue

        if not target.is_file():
            errors.append(f"Missing file: {relpath}")
            continue
        actual_sha = sha256_file(target)
        if actual_sha != entry.get("sha256"):
            errors.append(f"SHA-256 mismatch for {relpath}")
            continue
        elf_info = inspect_elf_header(target)
        if elf_info.get("is_elf"):
            if not elf_info.get("is_aarch64"):
                errors.append(f"Non-AArch64 ELF binary detected: {relpath}")
                continue
            verified_elf_arm64 += 1
        if entry["component"] == "dtb" and not is_valid_dtb(target):
            errors.append(f"Invalid DTB magic in {relpath}")
            continue
        verified_files += 1

    if strict:
        required = {"kernel", "dtb", "modules"}
        present = set(manifest.get("components_present", []))
        missing_required = sorted(required - present)
        if missing_required:
            errors.append(f"Missing strict required components: {', '.join(missing_required)}")

    return {
        "ok": len(errors) == 0,
        "board": manifest.get("board"),
        "kernel_versions": manifest.get("kernel_versions", []),
        "components_present": manifest.get("components_present", []),
        "verified_files": verified_files,
        "verified_elf_arm64": verified_elf_arm64,
        "errors": errors,
    }


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    """Parse CLI arguments."""
    parser = argparse.ArgumentParser(description=__doc__)
    subparsers = parser.add_subparsers(dest="command", required=True)

    ext = subparsers.add_parser("extract", help="Extract RK3588 BSP drivers into overlay dir")
    ext.add_argument("--source", required=True, type=Path, help="Ubuntu BSP rootfs dir or .img/.raw")
    ext.add_argument("--out", required=True, type=Path, help="Destination Debian overlay dir")
    ext.add_argument("--board", default="rk3588-generic", help="Board profile label")
    ext.add_argument("--force", action="store_true", help="Overwrite existing output dir")

    ver = subparsers.add_parser("verify", help="Verify an extracted BSP overlay dir")
    ver.add_argument("--overlay", required=True, type=Path, help="Extracted overlay dir")
    ver.add_argument("--strict", action="store_true", help="Require kernel, dtb, and modules")

    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    """CLI entrypoint."""
    args = parse_args(argv)
    try:
        if args.command == "extract":
            manifest = extract_bsp(args.source, args.out, board=args.board, force=args.force)
            print(
                json.dumps(
                    {
                        "ok": True,
                        "board": manifest["board"],
                        "kernel_versions": manifest["kernel_versions"],
                        "counts": manifest["counts"],
                    },
                    indent=2,
                )
            )
            return 0
        result = verify_overlay(args.overlay, strict=args.strict)
        print(json.dumps(result, indent=2))
        return 0 if result["ok"] else 1
    except BspExtractionError as exc:
        print(json.dumps({"ok": False, "error": str(exc)}), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
