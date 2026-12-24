#!/usr/bin/env bash
# Orchestrator for Echo OS RK3588 (Debian 13 ARM64 + Ubuntu BSP overlay) inside WSL chroot.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
MONOREPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
WIN_REPO_SRC="${WIN_REPO_SRC:-$MONOREPO_ROOT}"
WIN_RK3588_SRC="${WIN_RK3588_SRC:-$MONOREPO_ROOT/packaging/rk3588}"
CHROOT="${ECHO_BUILDER_CHROOT:-/opt/echo-trixie-builder}"
NATIVE_DEBIAN=0
BUILD_HOST_DIR="${RK3588_BUILD_HOST_DIR:-/mnt/e/AGENT/.rk3588-build}"
WORK_IMG="$BUILD_HOST_DIR/rk3588-work.img"
if [[ ! -d "$CHROOT/usr" ]] && [[ -r /etc/os-release ]] && grep -qE '^VERSION_CODENAME=trixie$' /etc/os-release; then
  NATIVE_DEBIAN=1
  CHROOT=""
fi
WORK_MNT="${CHROOT}/work/rk3588-mkosi"
REPO_DST="${CHROOT}/work/echo-os"

DO_SETUP=0
DO_EXTRACT=0
DO_AGENT=0
DO_SHELL=0
DO_IMAGE=0
BSP_SOURCE=""
BOARD_NAME="rk3588-generic"

usage() {
  cat <<'EOF'
Usage: rk3588-build.sh [options]
  --setup-cross             Install ARM64 cross tools & binfmt_misc in chroot
  --extract-bsp             Extract kernel/DTB/modules/Mali/MPP/RGA/RKNN from BSP
  --bsp-source <path>       Ubuntu RK3588 rootfs directory or raw .img/.raw disk
  --board <name>            Board profile label (default: rk3588-generic)
  --agent-arm64             Cross-build Python 3.13 ARM64 Agent + Codex arm64 runtime
  --shell-arm64             Stage zero-Electron Echo Shell ARM64 runtime for RK3588
  --image-arm64             Build Debian 13 ARM64 disk image (.raw) via mkosi + sparse ext4 on E:
  --all                     Run setup-cross + agent-arm64 + shell-arm64 + image-arm64 (+ extract-bsp if --bsp-source set)
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --setup-cross) DO_SETUP=1; shift ;;
    --extract-bsp) DO_EXTRACT=1; shift ;;
    --bsp-source) BSP_SOURCE="${2:-}"; shift 2 ;;
    --board) BOARD_NAME="${2:-rk3588-generic}"; shift 2 ;;
    --agent-arm64) DO_AGENT=1; shift ;;
    --shell-arm64) DO_SHELL=1; shift ;;
    --image-arm64) DO_IMAGE=1; shift ;;
    --all)
      DO_SETUP=1
      DO_AGENT=1
      DO_SHELL=1
      DO_IMAGE=1
      shift
      ;;
    -h|--help) usage; exit 0 ;;
    *)
      echo "Unknown option: $1" >&2
      usage
      exit 2
      ;;
  esac
done

if [[ -n "$BSP_SOURCE" ]]; then
  DO_EXTRACT=1
fi

if [[ "$DO_SETUP$DO_EXTRACT$DO_AGENT$DO_SHELL$DO_IMAGE" == "00000" ]]; then
  usage
  exit 2
fi

if [[ "$(id -u)" -ne 0 ]]; then
  echo "rk3588-build.sh must run as root inside WSL" >&2
  exit 1
fi

if [[ "$NATIVE_DEBIAN" != "1" && ! -d "$CHROOT/usr" ]]; then
  echo "Expected Debian Trixie builder chroot missing: $CHROOT" >&2
  exit 1
fi

mkdir -p "$BUILD_HOST_DIR/output" "$BUILD_HOST_DIR/agent-arm64" "$BUILD_HOST_DIR/shell-arm64" "$BUILD_HOST_DIR/bsp-overlay"

CHROOT_MOUNTS_ACTIVE=0
WORK_LOOP_MOUNTED=0

cleanup_mounts() {
  if [[ "$WORK_LOOP_MOUNTED" == "1" ]] && mountpoint -q "$WORK_MNT" 2>/dev/null; then
    umount "$WORK_MNT" || umount -l "$WORK_MNT" || true
  fi
  if [[ "$CHROOT_MOUNTS_ACTIVE" == "1" ]]; then
    for sub in proc/sys/fs/binfmt_misc dev/pts dev proc sys run tmp; do
      if mountpoint -q "$CHROOT/$sub" 2>/dev/null; then
        umount "$CHROOT/$sub" || umount -l "$CHROOT/$sub" || true
      fi
    done
  fi
}
trap cleanup_mounts EXIT INT TERM

ensure_chroot_mounts() {
  if [[ "$NATIVE_DEBIAN" == "1" ]]; then
    mkdir -p /work
    if [[ -d /proc/sys/fs/binfmt_misc ]]; then
      mountpoint -q /proc/sys/fs/binfmt_misc || mount -t binfmt_misc binfmt_misc /proc/sys/fs/binfmt_misc || true
    fi
    return 0
  fi
  mkdir -p "$CHROOT/dev/pts" "$CHROOT/proc" "$CHROOT/sys" "$CHROOT/run" "$CHROOT/tmp" "$CHROOT/work"
  mountpoint -q "$CHROOT/dev" || mount --bind /dev "$CHROOT/dev"
  mountpoint -q "$CHROOT/dev/pts" || mount --bind /dev/pts "$CHROOT/dev/pts"
  mountpoint -q "$CHROOT/proc" || mount -t proc proc "$CHROOT/proc"
  mountpoint -q "$CHROOT/sys" || mount -t sysfs sysfs "$CHROOT/sys"
  mountpoint -q "$CHROOT/run" || mount --bind /run "$CHROOT/run"
  mountpoint -q "$CHROOT/tmp" || mount --bind /tmp "$CHROOT/tmp"
  if [[ -d /proc/sys/fs/binfmt_misc ]]; then
    mountpoint -q /proc/sys/fs/binfmt_misc || mount -t binfmt_misc binfmt_misc /proc/sys/fs/binfmt_misc || true
    mkdir -p "$CHROOT/proc/sys/fs/binfmt_misc" || true
    mountpoint -q "$CHROOT/proc/sys/fs/binfmt_misc" || mount --bind /proc/sys/fs/binfmt_misc "$CHROOT/proc/sys/fs/binfmt_misc" || true
  fi
  CHROOT_MOUNTS_ACTIVE=1
}

sync_packaging_to_chroot() {
  mkdir -p "$REPO_DST/packaging/rk3588"
  if [[ -d "$WIN_REPO_SRC/apps/echo-os-desktop" && -d "$WIN_REPO_SRC/packages/echo-appliance" ]]; then
    if [[ ! -d "$REPO_DST/frontend" || ! -d "$REPO_DST/deploy" ]]; then
      echo "== Bootstrapping $REPO_DST from monorepo $WIN_REPO_SRC =="
      mkdir -p "$REPO_DST/frontend/electron" "$REPO_DST/packaging"
      [[ -f "$WIN_REPO_SRC/pyproject.toml" ]] && cp -f "$WIN_REPO_SRC/pyproject.toml" "$REPO_DST/pyproject.toml"
      rsync -a --delete \
        --exclude 'node_modules' \
        --exclude 'release' \
        --exclude 'dist' \
        "$WIN_REPO_SRC/apps/echo-os-desktop/" "$REPO_DST/frontend/"
      if [[ -d "$WIN_REPO_SRC/packages/electron-shared" ]]; then
        rsync -a "$WIN_REPO_SRC/packages/electron-shared/" "$REPO_DST/frontend/electron/"
        [[ -d "$WIN_REPO_SRC/apps/echo-os-desktop/electron" ]] && \
          rsync -a "$WIN_REPO_SRC/apps/echo-os-desktop/electron/" "$REPO_DST/frontend/electron/"
      fi
      rsync -a --delete --exclude '__pycache__' "$WIN_REPO_SRC/packages/echo-appliance/appliance/" "$REPO_DST/appliance/"
      rsync -a --delete --exclude '__pycache__' "$WIN_REPO_SRC/packages/echo-appliance/deploy/" "$REPO_DST/deploy/"
      rsync -a --delete --exclude '__pycache__' "$WIN_REPO_SRC/packages/echo-runtime/runtime/" "$REPO_DST/runtime/"
      rsync -a --delete --exclude '__pycache__' "$WIN_REPO_SRC/packages/echo-runtime/agents/" "$REPO_DST/agents/"
      rsync -a --delete \
        --exclude 'mkosi.output' \
        --exclude 'mkosi.agent-runtime' \
        --exclude 'mkosi.echo-shell-runtime' \
        --exclude '.mkosi*' \
        --exclude '__pycache__' \
        "$WIN_REPO_SRC/packaging/" "$REPO_DST/packaging/"
    fi
    if [[ -d "$REPO_DST/frontend/electron" ]]; then
      [[ -d "$WIN_REPO_SRC/packages/electron-shared" ]] && \
        rsync -a "$WIN_REPO_SRC/packages/electron-shared/" "$REPO_DST/frontend/electron/"
      [[ -d "$WIN_REPO_SRC/apps/echo-os-desktop/electron" ]] && \
        rsync -a "$WIN_REPO_SRC/apps/echo-os-desktop/electron/" "$REPO_DST/frontend/electron/"
    fi
    if [[ -f "$WIN_REPO_SRC/packages/echo-appliance/appliance/remote_access.py" && -d "$REPO_DST/appliance" ]]; then
      if ! cmp -s "$WIN_REPO_SRC/packages/echo-appliance/appliance/remote_access.py" "$REPO_DST/appliance/remote_access.py"; then
        cp -f "$WIN_REPO_SRC/packages/echo-appliance/appliance/remote_access.py" "$REPO_DST/appliance/remote_access.py"
        rm -f "$REPO_DST/deploy/appliance/agent-bundle.json"
      fi
    fi
  else
    if [[ ! -d "$REPO_DST/frontend" || ! -d "$REPO_DST/deploy" ]]; then
      echo "== Bootstrapping $REPO_DST from $WIN_REPO_SRC =="
      rsync -a --delete \
        --exclude '/.venv' \
        --exclude '/.workbuddy' \
        --exclude '/data' \
        --exclude '/artifacts' \
        --exclude '/.mypy_cache' \
        --exclude '/.ruff_cache' \
        --exclude '/.pytest_cache' \
        --exclude '/.pytest-tmp' \
        --exclude '/.echo-data' \
        --exclude '/.echo-cache' \
        --exclude '/.echo-tmp' \
        --exclude '/node_modules' \
        --exclude '/frontend/node_modules' \
        --exclude '/frontend/release' \
        --exclude '/packaging/image/mkosi.agent-runtime' \
        --exclude '/packaging/image/.mkosi*' \
        "$WIN_REPO_SRC/" "$REPO_DST/"
    fi
    # Sync updated Electron companion/shell & backend remote_access modules without wiping venv/node_modules
    if [[ -d "$WIN_REPO_SRC/frontend/electron" && -d "$REPO_DST/frontend/electron" ]]; then
      rsync -a "$WIN_REPO_SRC/frontend/electron/" "$REPO_DST/frontend/electron/"
    fi
    if [[ -f "$WIN_REPO_SRC/appliance/remote_access.py" && -d "$REPO_DST/appliance" ]]; then
      if ! cmp -s "$WIN_REPO_SRC/appliance/remote_access.py" "$REPO_DST/appliance/remote_access.py"; then
        cp -f "$WIN_REPO_SRC/appliance/remote_access.py" "$REPO_DST/appliance/remote_access.py"
        rm -f "$REPO_DST/deploy/appliance/agent-bundle.json"
      fi
    fi
  fi

  # Sync updated RK3588 packaging without wiping staged ARM64 outputs unless replaced
  rsync -a \
    --exclude 'mkosi.agent-runtime' \
    --exclude 'mkosi.shell-arm64' \
    --exclude 'mkosi.bsp-overlay' \
    --exclude '.mkosi*' \
    --exclude '__pycache__' \
    "$WIN_RK3588_SRC/" "$REPO_DST/packaging/rk3588/"

  chmod 0644 "$REPO_DST"/packaging/rk3588/mkosi.repart/*.conf || true
  find "$REPO_DST/packaging/rk3588/mkosi.extra/usr/lib/systemd/system" -type f -exec chmod 0644 {} + 2>/dev/null || true
  find "$REPO_DST/packaging/rk3588/mkosi.extra/etc" -type f -exec chmod 0644 {} + 2>/dev/null || true

  if [[ -d "$REPO_DST/.git" ]]; then
    git -C "$REPO_DST" config core.filemode false || true
    git -C "$REPO_DST" config diff.ignoreSubmodules dirty || true
    git -C "$REPO_DST" config submodule.extensions/workbuddy-connectors.ignore dirty || true
    if [[ -e "$REPO_DST/extensions/workbuddy-connectors/.git" ]]; then
      git -C "$REPO_DST/extensions/workbuddy-connectors" config core.filemode false || true
    fi
    mkdir -p "$REPO_DST/.git/info"
    for excl in '/.venv/' '/packaging/rk3588/' '/frontend/node_modules/' '/frontend/release/' '/deploy/appliance/agent-*' '/extras/desktop/build/'; do
      grep -qxF "$excl" "$REPO_DST/.git/info/exclude" 2>/dev/null || echo "$excl" >>"$REPO_DST/.git/info/exclude"
    done
    if [[ -n "$(git -C "$REPO_DST" status --porcelain)" ]]; then
      git -C "$REPO_DST" add -A
      git -C "$REPO_DST" -c user.name="Echo Builder" -c user.email="builder@echo.local" commit --no-verify -m "rk3588-local-stage" >/dev/null
    fi
  fi

  install -d -m 0755 "$REPO_DST/packaging/rk3588/mkosi.extra/usr/lib/echo-os"
  cp "$WIN_RK3588_SRC/rk3588-hardware-health.py" \
    "$REPO_DST/packaging/rk3588/mkosi.extra/usr/lib/echo-os/rk3588-hardware-health"
  cp "$WIN_RK3588_SRC/echo-remote-gateway.py" \
    "$REPO_DST/packaging/rk3588/mkosi.extra/usr/lib/echo-os/echo-remote-gateway"
  chmod 0755 \
    "$REPO_DST/packaging/rk3588/mkosi.extra/usr/lib/echo-os/rk3588-hardware-health" \
    "$REPO_DST/packaging/rk3588/mkosi.extra/usr/lib/echo-os/echo-remote-gateway"
  chmod 0755 \
    "$REPO_DST/packaging/rk3588/extract-ubuntu-bsp.py" \
    "$REPO_DST/packaging/rk3588/prepare-arm64-agent-runtime.sh" \
    "$REPO_DST/packaging/rk3588/build-arm64-shell.sh" \
    "$REPO_DST/packaging/rk3588/mkosi.postinst.chroot" \
    "$REPO_DST/packaging/rk3588/mkosi.extra/usr/lib/echo-os/echo-rk3588-session.sh"

  mkdir -p \
    "$REPO_DST/packaging/rk3588/mkosi.agent-runtime" \
    "$REPO_DST/packaging/rk3588/mkosi.shell-arm64" \
    "$REPO_DST/packaging/rk3588/mkosi.bsp-overlay"
}

run_in_chroot() {
  if [[ "$NATIVE_DEBIAN" == "1" ]]; then
    /usr/bin/env -i \
      HOME=/root \
      PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
      DEBIAN_FRONTEND=noninteractive \
      TERM="${TERM:-xterm-256color}" \
      /bin/bash -lc "$*"
    return
  fi
  chroot "$CHROOT" /usr/bin/env -i \
    HOME=/root \
    PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
    DEBIAN_FRONTEND=noninteractive \
    TERM="${TERM:-xterm-256color}" \
    /bin/bash -lc "$*"
}

register_aarch64_binfmt() {
  if [[ ! -d /proc/sys/fs/binfmt_misc ]]; then
    echo "Kernel binfmt_misc missing" >&2
    exit 1
  fi
  mountpoint -q /proc/sys/fs/binfmt_misc || mount -t binfmt_misc binfmt_misc /proc/sys/fs/binfmt_misc
  local qbin_chroot="${CHROOT}/usr/bin/qemu-aarch64-static"
  local qbin_host="/usr/local/bin/qemu-aarch64-static"
  [[ -x "$qbin_chroot" ]] || {
    echo "Missing qemu-aarch64-static in chroot: $qbin_chroot" >&2
    exit 1
  }
  mkdir -p /usr/local/bin
  cp -f "$qbin_chroot" "$qbin_host"
  chmod 0755 "$qbin_host"

  if [[ -e /proc/sys/fs/binfmt_misc/qemu-aarch64 ]]; then
    echo -1 >/proc/sys/fs/binfmt_misc/qemu-aarch64 || true
  fi
  printf '%s' ':qemu-aarch64:M::\x7fELF\x02\x01\x01\x00\x00\x00\x00\x00\x00\x00\x00\x00\x02\x00\xb7\x00:\xff\xff\xff\xff\xff\xff\xff\x00\xff\xff\xff\xff\xff\xff\xff\xff\xfe\xff\xff\xff:/usr/local/bin/qemu-aarch64-static:OCF' \
    >/proc/sys/fs/binfmt_misc/registe
  grep -q "enabled" /proc/sys/fs/binfmt_misc/qemu-aarch64
  echo "Registered binfmt_misc qemu-aarch64 with F (fix-binary) flag."
}

ensure_work_loopback() {
  if [[ ! -f "$WORK_IMG" ]]; then
    echo "== Creating 24G sparse ext4 workspace on E: ($WORK_IMG) =="
    truncate -s 24G "$WORK_IMG"
    mkfs.ext4 -F -L echo-rk3588-work "$WORK_IMG"
  fi
  mkdir -p "$WORK_MNT"
  if ! mountpoint -q "$WORK_MNT"; then
    mount -o loop,noatime "$WORK_IMG" "$WORK_MNT"
  fi
  WORK_LOOP_MOUNTED=1
  mkdir -p "$WORK_MNT/output" "$WORK_MNT/cache" "$WORK_MNT/workspace"
}

ensure_chroot_mounts
sync_packaging_to_chroot

if [[ "$DO_SETUP" == "1" ]]; then
  echo "== Step: Installing ARM64 cross tools in chroot =="
  run_in_chroot "apt-get update && apt-get install -y --no-install-recommends qemu-user-static qemu-user-binfmt u-boot-tools device-tree-compiler dosfstools parted e2fsprogs python3 rsync"
  register_aarch64_binfmt
fi

if [[ "$DO_EXTRACT" == "1" ]]; then
  [[ -n "$BSP_SOURCE" ]] || {
    echo "--extract-bsp requires --bsp-source <dir_or_img>" >&2
    exit 2
  }
  echo "== Step: Extracting Ubuntu RK3588 BSP overlay ($BOARD_NAME) from $BSP_SOURCE =="
  # Resolve BSP source inside chroot or copy/bind under /work if host-only path
  CHROOT_BSP="/work/bsp-source-input"
  rm -rf "$CHROOT$CHROOT_BSP"
  if [[ -d "$BSP_SOURCE" ]]; then
    mkdir -p "$CHROOT$CHROOT_BSP"
    mount --bind "$BSP_SOURCE" "$CHROOT$CHROOT_BSP"
    trap 'umount -l "$CHROOT$CHROOT_BSP" 2>/dev/null || true; cleanup_mounts' EXIT INT TERM
  elif [[ -f "$BSP_SOURCE" ]]; then
    mkdir -p "$(dirname "$CHROOT$CHROOT_BSP")"
    cp -f "$BSP_SOURCE" "$CHROOT$CHROOT_BSP"
  else
    echo "BSP source not found: $BSP_SOURCE" >&2
    exit 1
  fi
  run_in_chroot "python3 /work/echo-os/packaging/rk3588/extract-ubuntu-bsp.py extract --source '$CHROOT_BSP' --out /work/echo-os/packaging/rk3588/mkosi.bsp-overlay --board '$BOARD_NAME' --force"
  run_in_chroot "python3 /work/echo-os/packaging/rk3588/extract-ubuntu-bsp.py verify --overlay /work/echo-os/packaging/rk3588/mkosi.bsp-overlay --strict"
  rsync -a --delete "$REPO_DST/packaging/rk3588/mkosi.bsp-overlay/" "$BUILD_HOST_DIR/bsp-overlay/"
fi

if [[ "$DO_AGENT" == "1" ]]; then
  echo "== Step: Building ARM64 Agent runtime + Codex arm64 =="
  run_in_chroot "ECHO_OS_ROOT=/work/echo-os /work/echo-os/packaging/rk3588/prepare-arm64-agent-runtime.sh"
  cp "$REPO_DST/packaging/rk3588/mkosi.agent-runtime/opt/echo-agent/rk3588-runtime.json" "$BUILD_HOST_DIR/agent-arm64/rk3588-runtime.json"
fi

if [[ "$DO_SHELL" == "1" ]]; then
  echo "== Step: Cross-building ARM64 Electron native shell =="
  run_in_chroot "ECHO_OS_ROOT=/work/echo-os /work/echo-os/packaging/rk3588/build-arm64-shell.sh"
  file "$REPO_DST/packaging/rk3588/mkosi.shell-arm64/opt/echo-os/frontend/release/linux-arm64-unpacked/echo-os-desktop" \
    >"$BUILD_HOST_DIR/shell-arm64/echo-os-desktop.file.txt" || true
fi

if [[ "$DO_IMAGE" == "1" ]]; then
  echo "== Step: Building Debian 13 ARM64 RK3588 disk image =="
  register_aarch64_binfmt
  ensure_work_loopback

  # Background page-cache reclamation to avoid WSL2 memory ballooning
  (
    while true; do
      sleep 5
      sysctl -qw vm.drop_caches=1 >/dev/null 2>&1 || true
    done
  ) &
  CACHE_REAPER_PID=$!
  trap 'kill "$CACHE_REAPER_PID" 2>/dev/null || true; cleanup_mounts' EXIT INT TERM

  run_in_chroot "rm -rf /work/rk3588-mkosi/output/* && mkosi --directory=/work/echo-os/packaging/rk3588 --output-directory=/work/rk3588-mkosi/output --package-cache-directory=/work/rk3588-mkosi/cache --workspace-directory=/work/rk3588-mkosi/workspace --force build"

  kill "$CACHE_REAPER_PID" 2>/dev/null || true
  OUT_RAW="$WORK_MNT/output/echo-os-rk3588_0.3.0.raw"
  [[ -f "$OUT_RAW" ]] || {
    echo "Expected mkosi disk output missing: $OUT_RAW" >&2
    ls -la "$WORK_MNT/output" >&2 || true
    exit 1
  }
  echo "== Exporting RK3588 disk image to $BUILD_HOST_DIR/output/echo-os-rk3588_0.3.0.raw =="
  cp --sparse=always -f "$OUT_RAW" "$BUILD_HOST_DIR/output/echo-os-rk3588_0.3.0.raw"
  ls -lh "$BUILD_HOST_DIR/output/echo-os-rk3588_0.3.0.raw"
fi
