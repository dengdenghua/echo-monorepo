#!/usr/bin/env bash
set -euo pipefail

CHROOT="/opt/echo-trixie-builder"
DEBIAN_MIRROR="${ECHO_DEBIAN_MIRROR:-https://mirrors.tuna.tsinghua.edu.cn/debian}"
KEYRING="/usr/share/keyrings/debian-archive-keyring.gpg"

if [[ ! -f "$KEYRING" ]]; then
  echo "[builder] Installing debian-archive-keyring on Ubuntu host..."
  apt-get update
  DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends debian-archive-keyring
fi

if [[ ! -x "$CHROOT/usr/bin/apt-get" ]]; then
  echo "[builder] Running debootstrap for Debian 13 (trixie) at $CHROOT..."
  mkdir -p "$CHROOT"
  debootstrap --arch=amd64 --variant=minbase --keyring="$KEYRING" trixie "$CHROOT" "$DEBIAN_MIRROR"
else
  echo "[builder] Existing Debian chroot found at $CHROOT"
fi

cat > "$CHROOT/etc/apt/sources.list" <<EOF
deb $DEBIAN_MIRROR trixie main contrib non-free-firmware
EOF

install -d -m 0755 "$CHROOT/etc" "$CHROOT/usr/local/bin" "$CHROOT/lib/modules" "$CHROOT/work"
cp -L /etc/resolv.conf "$CHROOT/etc/resolv.conf"
if [[ -x /usr/local/bin/uv ]]; then
  cp -f /usr/local/bin/uv "$CHROOT/usr/local/bin/uv"
  chmod 0755 "$CHROOT/usr/local/bin/uv"
fi

mount_bind() {
  local src="$1" dst="$2" opts="${3:-}"
  mkdir -p "$dst"
  if ! mountpoint -q "$dst"; then
    if [[ -n "$opts" ]]; then
      mount --bind "$opts" "$src" "$dst"
    else
      mount --bind "$src" "$dst"
    fi
  fi
}

mount_bind /dev "$CHROOT/dev"
mount_bind /dev/pts "$CHROOT/dev/pts"
if ! mountpoint -q "$CHROOT/proc"; then
  mount -t proc proc "$CHROOT/proc"
fi
if ! mountpoint -q "$CHROOT/sys"; then
  mount -t sysfs sysfs "$CHROOT/sys"
fi
mount_bind /run "$CHROOT/run"
mount_bind /tmp "$CHROOT/tmp"
if ! mountpoint -q "$CHROOT/lib/modules"; then
  mount --bind -o ro /lib/modules "$CHROOT/lib/modules"
fi

echo "[builder] Installing Echo OS image & QEMU build dependencies inside Debian 13 chroot..."
chroot "$CHROOT" /usr/bin/env -i \
  HOME=/root \
  PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
  DEBIAN_FRONTEND=noninteractive \
  /bin/bash -lc '
    set -euo pipefail
    apt-get update
    apt-get -o Acquire::Retries=5 install -y --no-install-recommends \
      ca-certificates curl git xz-utils file python3 debian-archive-keyring \
      mkosi systemd-container systemd-boot-efi systemd-repart systemd-ukify \
      qemu-system-x86 qemu-system-gui ovmf dosfstools mtools e2fsprogs fdisk gdisk zstd \
      gnupg gpgv initramfs-tools-core kmod openssl qemu-utils sbsigntool udev util-linux \
      python3-virt-firmware cryptsetup-bin dmsetup systemd-cryptsetup \
      swtpm swtpm-tools tpm2-tools libtss2-tcti-swtpm0t64 \
      nodejs npm locales policycoreutils jq util-linux-extra
    if ! command -v pnpm >/dev/null 2>&1 || [[ "$(pnpm --version 2>/dev/null || true)" != "10.26.2" ]]; then
      npm install -g pnpm@10.26.2 || npm install -g --registry=https://registry.npmmirror.com pnpm@10.26.2
    fi
    echo "=== Builder Toolchain Versions ==="
    mkosi --version
    systemd-repart --version
    node --version
    pnpm --version
    uv --version
    qemu-system-x86_64 --version | head -n 1
    swtpm --version
  '
