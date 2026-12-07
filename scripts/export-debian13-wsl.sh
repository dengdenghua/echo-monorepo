#!/usr/bin/env bash
set -euo pipefail

CHROOT="/opt/echo-trixie-builder"
OUT_DIR="/mnt/e/WSL"
OUT_TAR="$OUT_DIR/debian13-trixie-rootfs.tar.gz"
TMP_TAR="$OUT_DIR/.debian13-trixie-rootfs.tar.gz.part"

mkdir -p "$OUT_DIR"
rm -f "$TMP_TAR" "$OUT_TAR"

echo "== Exporting $CHROOT to $OUT_TAR =="
tar --one-file-system --numeric-owner -czf "$TMP_TAR" -C "$CHROOT" \
  --exclude='./proc/*' \
  --exclude='./sys/*' \
  --exclude='./dev/*' \
  --exclude='./run/*' \
  --exclude='./tmp/*' \
  --exclude='./mnt/*' \
  --exclude='./usr/lib/modules/*' \
  --exclude='./var/cache/apt/archives/*' \
  --exclude='./root/.cache/*' \
  --exclude='./work/echo-os' \
  --exclude='./work/echo-os-installed.raw' \
  --exclude='./work/live-disk/*' \
  --exclude='./work/rk3588-mkosi/*' \
  .

mv "$TMP_TAR" "$OUT_TAR"
ls -lh "$OUT_TAR"
