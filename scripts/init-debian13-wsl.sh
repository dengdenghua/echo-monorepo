#!/usr/bin/env bash
set -euo pipefail

PHASE="${1:-prepare}"

if [[ "$PHASE" == "prepare" ]]; then
  echo "== Writing /etc/wsl.conf for systemd + root =="
  cat >/etc/wsl.conf <<'EOF'
[boot]
systemd=true

[interop]
enabled=true
appendWindowsPath=true

[user]
default=root
EOF

  mkdir -p /proc /sys /dev /run /tmp /mnt /work/echo-os /work/live-disk /work/rk3588-mkosi
  chmod 1777 /tmp

  # Allow WSL to auto-generate /etc/resolv.conf on restart if currently a stale file/broken symlink
  if [[ -L /etc/resolv.conf && ! -e /etc/resolv.conf ]]; then
    rm -f /etc/resolv.conf
  fi
  exit 0
fi

if [[ "$PHASE" == "post-boot" ]]; then
  echo "== Checking network & installing WSL base net/proc packages =="
  cat /etc/os-release
  if ! getent hosts deb.debian.org >/dev/null 2>&1; then
    echo "DNS lookup for deb.debian.org failed inside Debian-13" >&2
    cat /etc/resolv.conf >&2 || true
    exit 1
  fi
  export DEBIAN_FRONTEND=noninteractive
  apt-get update
  apt-get install -y --no-install-recommends iproute2 iputils-ping procps less sudo
  echo "== Checking systemd & toolchain inside Debian-13 =="
  ps -p 1 -o pid=,comm=
  systemctl is-system-running --wait || systemctl is-system-running || true
  which mkosi qemu-system-x86_64 qemu-aarch64-static swtpm uv pnpm node python3 rsync sfdisk mkimage dtc ip ping
  exit 0
fi

echo "Usage: $0 [prepare|post-boot]" >&2
exit 2
