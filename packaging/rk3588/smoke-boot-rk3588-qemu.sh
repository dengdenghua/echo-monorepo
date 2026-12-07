#!/usr/bin/env bash
# Non-destructive (-snapshot) qemu-system-aarch64 serial boot test for Echo OS RK3588 image.
set -euo pipefail

RAW_IMG="${1:-/mnt/e/AGENT/.rk3588-build/output/echo-os-rk3588_0.3.0.raw}"
BOOT_LOG="${BOOT_LOG:-/mnt/e/AGENT/.rk3588-build/qemu-arm64-boot.log}"

[[ -f "$RAW_IMG" ]] || {
  echo "Missing RK3588 raw image: $RAW_IMG" >&2
  exit 1
}

if [[ "$(id -u)" -ne 0 ]]; then
  echo "smoke-boot-rk3588-qemu.sh must run as root" >&2
  exit 1
fi

if ! command -v qemu-system-aarch64 >/dev/null 2>&1; then
  echo "== Installing qemu-system-arm in Debian-13 =="
  export DEBIAN_FRONTEND=noninteractive
  apt-get update
  apt-get install -y --no-install-recommends qemu-system-arm
fi

WORK_TMP="$(mktemp -d /tmp/rk3588-qemu-boot.XXXXXX)"
LOOP_DEV=""
QEMU_PID=""

cleanup() {
  if [[ -n "$QEMU_PID" ]] && kill -0 "$QEMU_PID" 2>/dev/null; then
    kill -TERM "$QEMU_PID" 2>/dev/null || true
    wait "$QEMU_PID" 2>/dev/null || true
  fi
  if mountpoint -q "$WORK_TMP/esp" 2>/dev/null; then
    umount "$WORK_TMP/esp" || umount -l "$WORK_TMP/esp" || true
  fi
  if [[ -n "$LOOP_DEV" ]]; then
    losetup -d "$LOOP_DEV" || true
  fi
  rm -rf "$WORK_TMP" || true
}
trap cleanup EXIT INT TERM

mkdir -p "$WORK_TMP/esp" "$(dirname "$BOOT_LOG")"
LOOP_DEV="$(losetup -fP --show "$RAW_IMG")"
for _ in 1 2 3 4 5; do
  [[ -b "${LOOP_DEV}p1" ]] && break
  partprobe "$LOOP_DEV" || true
  sleep 0.3
done

mount -o ro "${LOOP_DEV}p1" "$WORK_TMP/esp"
cp "$WORK_TMP/esp/Image" "$WORK_TMP/Image"
INITRD_SRC="$(find "$WORK_TMP/esp" -maxdepth 1 -name 'initrd.img-*' | head -n1)"
[[ -n "$INITRD_SRC" ]] || {
  echo "Missing initrd.img-* on ECHO-RK-ESP" >&2
  exit 1
}
cp "$INITRD_SRC" "$WORK_TMP/initrd.img"
umount "$WORK_TMP/esp"
losetup -d "$LOOP_DEV"
LOOP_DEV=""

: >"$BOOT_LOG"
echo "== Booting echo-os-rk3588_0.3.0.raw under qemu-system-aarch64 (-snapshot) =="
qemu-system-aarch64 \
  -M virt \
  -cpu cortex-a57 \
  -smp 4 \
  -m 2048M \
  -nographic \
  -no-reboot \
  -snapshot \
  -kernel "$WORK_TMP/Image" \
  -initrd "$WORK_TMP/initrd.img" \
  -append "root=LABEL=echo-rk-root rootwait rw console=ttyAMA0 systemd.unit=multi-user.target" \
  -drive "if=none,id=hd0,file=$RAW_IMG,format=raw,file.locking=off" \
  -device virtio-blk-pci,drive=hd0 \
  >"$BOOT_LOG" 2>&1 &
QEMU_PID=$!

DEADLINE=$((SECONDS + 150))
BOOTED=0
while (( SECONDS < DEADLINE )); do
  if grep -qE "echo-rk3588 login:|Reached target multi-user\.target" "$BOOT_LOG" 2>/dev/null; then
    BOOTED=1
    sleep 2
    break
  fi
  if ! kill -0 "$QEMU_PID" 2>/dev/null; then
    break
  fi
  sleep 1
done

kill -TERM "$QEMU_PID" 2>/dev/null || true
wait "$QEMU_PID" 2>/dev/null || true
QEMU_PID=""

if [[ "$BOOTED" != "1" ]]; then
  echo "RK3588 QEMU boot test did not reach login/multi-user.target within timeout; log tail:" >&2
  tail -n 60 "$BOOT_LOG" >&2 || true
  exit 1
fi

echo "== Verified RK3588 ARM64 QEMU boot markers =="
grep -E "Linux version |Mounted |echo-rk-root|echo-rk3588-hardware-health|echo-agent-rk3588|Reached target |echo-rk3588 login:" "$BOOT_LOG" | head -n 40 || true
echo "RK3588_ARM64_QEMU_BOOT_OK log=$BOOT_LOG"
