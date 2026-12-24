#!/usr/bin/env bash
# Read-only verification of built Debian 13 ARM64 RK3588 disk image.
set -euo pipefail

RAW_IMG="${1:-/mnt/e/AGENT/.rk3588-build/output/echo-os-rk3588_0.3.0.raw}"
[[ -f "$RAW_IMG" ]] || {
  echo "RK3588 raw image not found: $RAW_IMG" >&2
  exit 1
}

if [[ "$(id -u)" -ne 0 ]]; then
  echo "verify-rk3588-image.sh must run as root" >&2
  exit 1
fi

echo "== Image size =="
ls -lh "$RAW_IMG"
du -h "$RAW_IMG"

echo "== GPT partition table =="
sfdisk -l "$RAW_IMG"

TMP_MNT="$(mktemp -d /tmp/verify-rk3588.XXXXXX)"
LOOP_DEV=""
cleanup() {
  for sub in esp root; do
    if mountpoint -q "$TMP_MNT/$sub" 2>/dev/null; then
      umount "$TMP_MNT/$sub" || umount -l "$TMP_MNT/$sub" || true
    fi
  done
  if [[ -n "$LOOP_DEV" ]]; then
    losetup -d "$LOOP_DEV" || true
  fi
  rm -rf "$TMP_MNT" || true
}
trap cleanup EXIT INT TERM

LOOP_DEV="$(losetup -fP --show "$RAW_IMG")"
mkdir -p "$TMP_MNT/esp" "$TMP_MNT/root"

# Wait briefly for partition nodes
for _ in 1 2 3 4 5; do
  [[ -b "${LOOP_DEV}p1" && -b "${LOOP_DEV}p2" ]] && break
  partprobe "$LOOP_DEV" || true
  sleep 0.3
done

mount -o ro "${LOOP_DEV}p1" "$TMP_MNT/esp"
mount -o ro "${LOOP_DEV}p2" "$TMP_MNT/root"

echo "== Checking ARM64 ELF binaries inside echo-rk-root =="
python3 - "$TMP_MNT/root" <<'PY'
import pathlib, struct, sys

root = pathlib.Path(sys.argv[1])
targets = [
    "usr/bin/python3",
    "opt/echo-agent/codex/bin/codex",
    "opt/echo-os/shell-arm64/bin/echo_shell",
    "usr/bin/mpv",
    "usr/bin/ffmpeg",
    "usr/bin/cec-client",
    "usr/bin/node",
    "usr/sbin/smbd",
    "usr/sbin/mdadm",
    "usr/sbin/smartctl",
    "usr/bin/restic",
    "usr/bin/rclone",
    "usr/bin/docker",
    "usr/bin/wg",
    "usr/bin/qrencode",
    "usr/bin/btrfs",
]
for rel in targets:
    p = root / rel
    if not p.exists():
        raise SystemExit(f"Missing target binary in rootfs: /{rel}")
    real_p = p.resolve()
    # resolve() escapes root mount if symlink is absolute inside rootfs
    if p.is_symlink():
        link_target = p.readlink()
        real_p = (root / str(link_target).lstrip("/")) if link_target.is_absolute() else (p.parent / link_target)
    with real_p.open("rb") as f:
        hdr = f.read(24)
    if len(hdr) < 20 or hdr[:4] != b"\x7fELF":
        raise SystemExit(f"Not an ELF file: /{rel} -> {real_p}")
    ei_class, ei_data = hdr[4], hdr[5]
    e_machine = struct.unpack("<H" if ei_data == 1 else ">H", hdr[18:20])[0]
    if not (ei_class == 2 and ei_data == 1 and e_machine == 183):
        raise SystemExit(f"Not ELF64 AArch64: /{rel} (class={ei_class}, data={ei_data}, machine={e_machine})")
    print(f"OK ELF64 AArch64 (EM_AARCH64=183): /{rel}")
PY

file -L "$TMP_MNT/root/usr/bin/python3" \
  "$TMP_MNT/root/opt/echo-agent/codex/bin/codex" \
  "$TMP_MNT/root/opt/echo-os/shell-arm64/bin/echo_shell" \
  "$TMP_MNT/root/usr/bin/mpv" \
  "$TMP_MNT/root/usr/bin/ffmpeg"

echo "== Checking Echo OS RK3588 configs & services inside echo-rk-root =="
required_root_files=(
  "etc/os-release"
  "etc/dbus-1/system.d/99-echo-localed-root.conf"
  "etc/udev/rules.d/99-rk3588-hardware.rules"
  "etc/sddm.conf.d/10-echo-rk3588.conf"
  "etc/environment.d/60-echo-rk3588.conf"
  "usr/lib/echo-os/rk3588-hardware-health"
  "usr/lib/echo-os/echo-remote-gateway"
  "usr/lib/echo-os/echo-rk3588-session.sh"
  "usr/lib/systemd/system/echo-agent-rk3588.service"
  "usr/lib/systemd/system/echo-rk3588-hardware-health.service"
  "usr/lib/systemd/system/echo-native-storage-broker-rk3588.service"
  "usr/lib/systemd/system/echo-disk-idle-rk3588.service"
  "usr/lib/systemd/system/echo-remote-gateway-status.service"
  "usr/lib/systemd/system/echo-smart-self-test-rk3588.service"
  "usr/lib/systemd/system/echo-smart-self-test-rk3588.timer"
  "usr/lib/systemd/system/echo-nas-data-backup-rk3588.service"
  "usr/lib/systemd/system/echo-nas-data-backup-rk3588.timer"
  "usr/lib/systemd/system/echo-mdraid-check-rk3588.service"
  "usr/lib/systemd/system/echo-mdraid-check-rk3588.timer"
  "etc/systemd/system/systemd-networkd-wait-online.service.d/10-echo-fast-boot.conf"
  "etc/systemd/system/NetworkManager-wait-online.service.d/10-echo-fast-boot.conf"
  "etc/tmpfiles.d/echo-rk3588-storage.conf"
  "etc/echo-os/hdd-isolation.conf"
  "opt/echo-agent/runners/disk_idle_runner.py"
  "opt/echo-agent/rk3588-runtime.json"
  "opt/echo-os/shell-arm64/rk3588-shell-manifest.json"
  "opt/echo-os/shell-arm64/launch-echo-os-rk3588.sh"
)
for rel in "${required_root_files[@]}"; do
  [[ -s "$TMP_MNT/root/$rel" ]] || {
    echo "Missing or empty rootfs file: /$rel" >&2
    exit 1
  }
  echo "OK /$rel"
done

[[ -L "$TMP_MNT/root/usr/bin/echo-remote-gateway" ]] || {
  echo "Missing symlink: /usr/bin/echo-remote-gateway" >&2
  exit 1
}
echo "OK symlink /usr/bin/echo-remote-gateway -> $(readlink "$TMP_MNT/root/usr/bin/echo-remote-gateway")"

for unit_rel in \
  "usr/lib/systemd/system/echo-agent-rk3588.service" \
  "usr/lib/systemd/system/echo-rk3588-hardware-health.service" \
  "usr/lib/systemd/system/echo-native-storage-broker-rk3588.service" \
  "usr/lib/systemd/system/echo-disk-idle-rk3588.service" \
  "usr/lib/systemd/system/echo-remote-gateway-status.service" \
  "usr/lib/systemd/system/echo-smart-self-test-rk3588.timer" \
  "usr/lib/systemd/system/echo-nas-data-backup-rk3588.timer" \
  "usr/lib/systemd/system/echo-mdraid-check-rk3588.timer"; do
  mode="$(stat -c '%a' "$TMP_MNT/root/$unit_rel")"
  [[ "$mode" == "644" ]] || {
    echo "Expected mode 644 on /$unit_rel, got $mode" >&2
    exit 1
  }
  echo "OK mode=$mode /$unit_rel"
done

echo "== Checking /etc/os-release =="
cat "$TMP_MNT/root/etc/os-release"

echo "== Checking ECHO-RK-ESP boot artifacts =="
[[ -s "$TMP_MNT/esp/extlinux/extlinux.conf" ]] || {
  echo "Missing extlinux.conf on ECHO-RK-ESP" >&2
  exit 1
}
cat "$TMP_MNT/esp/extlinux/extlinux.conf"

ls -lh "$TMP_MNT/esp/"
DTB_COUNT="$(find "$TMP_MNT/esp" -name '*rk3588*.dtb' | wc -l)"
echo "RK3588 DTB count on ECHO-RK-ESP: $DTB_COUNT"
find "$TMP_MNT/esp" -name '*rk3588*.dtb' | sort
[[ "$DTB_COUNT" -ge 1 ]] || {
  echo "No RK3588 DTB found on ECHO-RK-ESP" >&2
  exit 1
}

echo "ALL RK3588 IMAGE CHECKS PASSED"
