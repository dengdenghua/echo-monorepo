#!/usr/bin/env bash
set -euo pipefail

CHROOT=/opt/echo-trixie-builde
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
MONO_ROOT="${ECHO_MONOREPO_ROOT:-$(cd "$SCRIPT_DIR/.." && pwd)}"
NATIVE_DEBIAN=0
if [[ ! -d "$CHROOT/usr" ]] && [[ -r /etc/os-release ]] && grep -qE '^VERSION_CODENAME=trixie$' /etc/os-release; then
  NATIVE_DEBIAN=1
  CHROOT=""
fi
HOST_LIVE_DIR=/mnt/e/AGENT/.vm-live
QEMU_MEM_MB="${QEMU_MEM_MB:-4096}"
GUI_MEM_HIGH="${GUI_MEM_HIGH:-$((QEMU_MEM_MB + 200))M}"
GUI_MEM_MAX="${GUI_MEM_MAX:-$((QEMU_MEM_MB + 600))M}"
GUI_MEM_SWAP="${GUI_MEM_SWAP:-512M}"
mkdir -p "$HOST_LIVE_DIR"

ensure_bind() {
  local src="$1" dst="$2" opts="${3:-}"
  mkdir -p "$dst"
  if ! mountpoint -q "$dst"; then
    if [[ -n "$opts" ]]; then
      mount --bind -o "$opts" "$src" "$dst"
    else
      mount --bind "$src" "$dst"
    fi
  fi
}

if [[ "$NATIVE_DEBIAN" == "1" ]]; then
  ensure_bind "$HOST_LIVE_DIR" /work/live-disk
  mkdir -p /work/echo-os/deploy/data-protection /work/echo-os/packaging/image
  rsync -a "$MONO_ROOT/packages/echo-appliance/deploy/data-protection/" /work/echo-os/deploy/data-protection/
  chmod 0755 /work/echo-os/deploy/data-protection/echo-encrypted-image /work/echo-os/deploy/data-protection/echo-swtpm-ci || true
  if [[ ! -f /work/echo-os/packaging/image/mkosi.version && -f "$MONO_ROOT/packaging/image/mkosi.version" ]]; then
    cp -f "$MONO_ROOT/packaging/image/mkosi.version" /work/echo-os/packaging/image/mkosi.version
  fi
  if [[ -d /mnt/wslg/.X11-unix && ! -S /tmp/.X11-unix/X0 ]]; then
    ensure_bind /mnt/wslg/.X11-unix /tmp/.X11-unix
  fi
else
  # mkosi sandbox requires the chroot's / to itself be a mountpoint so MS_SLAVE | MS_REC on "/" succeeds.
  if ! mountpoint -q "$CHROOT"; then
    for sub in work/live-disk lib/modules tmp/.X11-unix tmp run sys proc dev/pts dev; do
      if mountpoint -q "$CHROOT/$sub"; then
        umount -R "$CHROOT/$sub" || true
      fi
    done
    mount --bind "$CHROOT" "$CHROOT"
    mount --make-private "$CHROOT"
  fi

  ensure_bind /dev "$CHROOT/dev"
  ensure_bind /dev/pts "$CHROOT/dev/pts"
  if ! mountpoint -q "$CHROOT/proc"; then
    mount -t proc proc "$CHROOT/proc"
  fi
  if ! mountpoint -q "$CHROOT/sys"; then
    mount -t sysfs sysfs "$CHROOT/sys"
  fi
  ensure_bind /run "$CHROOT/run"
  ensure_bind /tmp "$CHROOT/tmp"
  ensure_bind "$HOST_LIVE_DIR" "$CHROOT/work/live-disk"
  if [[ ! -f "$CHROOT/lib/modules/$(uname -r)/modules.dep" ]]; then
    if mountpoint -q "$CHROOT/lib/modules"; then
      umount -R "$CHROOT/lib/modules" || true
    fi
    mkdir -p "$CHROOT/lib/modules"
    mount --rbind -o ro /lib/modules "$CHROOT/lib/modules"
  fi
  if [[ -d /mnt/wslg/.X11-unix && ! -S "$CHROOT/tmp/.X11-unix/X0" ]]; then
    ensure_bind /mnt/wslg/.X11-unix "$CHROOT/tmp/.X11-unix"
  fi
fi

cp -f "$MONO_ROOT/packages/echo-appliance/deploy/data-protection/echo-encrypted-image" "${CHROOT}/work/echo-os/deploy/data-protection/echo-encrypted-image"
chmod 0755 "${CHROOT}/work/echo-os/deploy/data-protection/echo-encrypted-image"

echo 3 > /proc/sys/vm/drop_caches || true

RUNNER_PREFIX=(chroot "$CHROOT")
if [[ "$NATIVE_DEBIAN" == "1" ]]; then
  RUNNER_PREFIX=()
fi

exec systemd-run --scope -q \
  -p MemoryHigh="$GUI_MEM_HIGH" \
  -p MemoryMax="$GUI_MEM_MAX" \
  -p MemorySwapMax="$GUI_MEM_SWAP" \
  "${RUNNER_PREFIX[@]}" /usr/bin/env -i \
  HOME=/root \
  DISPLAY=:0 \
  GDK_BACKEND=x11 \
  NO_AT_BRIDGE=1 \
  TMPDIR=/tmp \
  QEMU_MEM_MB="$QEMU_MEM_MB" \
  FORCE_REPROVISION="${FORCE_REPROVISION:-0}" \
  PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
  /bin/bash -lc '
    set -euo pipefail
    source /work/secrets/build.env
    cd /work/echo-os/packaging/image

    IMAGE_VERSION="$(tr -d "[:space:]" < mkosi.version)"
    SRC_DISK=/work/echo-os-installed.raw
    LIVE_DISK=/work/live-disk/echo-os-live-gui.raw
    RECOVERY_KEY=/work/secrets/echo-installed-recovery.key
    ENCRYPTED_IMAGE=/work/echo-os/deploy/data-protection/echo-encrypted-image
    SWTPM_HARNESS=/work/echo-os/deploy/data-protection/echo-swtpm-ci

    if [[ ! -f "$SRC_DISK" && -f "$LIVE_DISK" && "${FORCE_REPROVISION:-0}" != "1" ]]; then
      SRC_DISK="$LIVE_DISK"
    fi
    [[ -f "$SRC_DISK" ]] || { echo "missing $SRC_DISK" >&2; exit 1; }
    [[ -f "$RECOVERY_KEY" ]] || { echo "missing $RECOVERY_KEY" >&2; exit 1; }

    rm -f /run/echo-live-qmp.sock /work/live-disk/live-screen.ppm /work/live-disk/echo-os-native-vm-desktop.png
    : >/work/live-disk/live-vm.log
    if [[ "${FORCE_REPROVISION:-0}" == "1" || ! -f "$LIVE_DISK" || "$SRC_DISK" -nt "$LIVE_DISK" || "$(stat -c %s "$LIVE_DISK")" != "$(stat -c %s "$SRC_DISK")" ]]; then
      rm -f "$LIVE_DISK"
      cp --sparse=always "$SRC_DISK" "$LIVE_DISK"
      TMP_AUTO="$(mktemp)"
      printf "%s\n" "[Autologin]" "User=echo" "Session=echo.desktop" "Relogin=false" >"$TMP_AUTO"
      chmod 0644 "$TMP_AUTO"
      "$ENCRYPTED_IMAGE" copy-to "$LIVE_DISK" "$IMAGE_VERSION" "$RECOVERY_KEY" \
        "$TMP_AUTO" /etc/sddm.conf.d/99-echo-ci-autologin.conf
      rm -f "$TMP_AUTO"
    fi

    TMP_DBUS="$(mktemp)"
    cat >"$TMP_DBUS" <<'\''DBUS'\''
<?xml version="1.0"?>
<!DOCTYPE busconfig PUBLIC "-//freedesktop//DTD D-BUS Bus Configuration 1.0//EN"
        "https://www.freedesktop.org/standards/dbus/1.0/busconfig.dtd">
<busconfig>
  <policy user="root">
    <allow send_destination="org.freedesktop.locale1" send_interface="org.freedesktop.locale1" send_member="SetLocale"/>
    <allow send_destination="org.freedesktop.locale1" send_interface="org.freedesktop.locale1" send_member="SetVConsoleKeyboard"/>
    <allow send_destination="org.freedesktop.locale1" send_interface="org.freedesktop.locale1" send_member="SetX11Keyboard"/>
  </policy>
</busconfig>
DBUS
    chmod 0644 "$TMP_DBUS"
    "$ENCRYPTED_IMAGE" copy-to "$LIVE_DISK" "$IMAGE_VERSION" "$RECOVERY_KEY" \
      "$TMP_DBUS" /etc/dbus-1/system.d/99-echo-localed-root.conf
    rm -f "$TMP_DBUS"

    TMP_WAIT="$(mktemp)"
    cat >"$TMP_WAIT" <<'\''WAIT'\''
[Unit]
Description=Wait for Network to be Configured (Echo Fast Boot)
Documentation=man:systemd-networkd-wait-online.service(8)
DefaultDependencies=no
Conflicts=shutdown.target
Requires=systemd-networkd.service
After=systemd-networkd.service
Before=network-online.target shutdown.target

[Service]
Type=oneshot
ExecStart=-/usr/lib/systemd/systemd-networkd-wait-online --any --timeout=5
RemainAfterExit=yes

[Install]
WantedBy=network-online.target
WAIT
    chmod 0644 "$TMP_WAIT"
    "$ENCRYPTED_IMAGE" copy-to "$LIVE_DISK" "$IMAGE_VERSION" "$RECOVERY_KEY" \
      "$TMP_WAIT" /etc/systemd/system/systemd-networkd-wait-online.service
    rm -f "$TMP_WAIT"

    sync
    echo 3 > /proc/sys/vm/drop_caches || true

    mkdir -p /work/live-oem
    chmod 0700 /work/live-oem
    cat >/work/live-oem/echo.os.oem <<OEM
{"schema":1,"display_name":"Echo User","hostname":"echo-os","password":"Admin-Local-2026!","locale":"zh_CN.UTF-8","keymap":"us","timezone":"Asia/Shanghai"}
OEM
    chmod 0600 /work/live-oem/echo.os.oem

    pkill -f "[f]ile=/work/live-disk/echo-os-live-gui.raw" >/dev/null 2>&1 || true
    pkill -f "tpmstate dir=[/]work/live-swtpm-state" >/dev/null 2>&1 || true
    sleep 1

    OEM_B64="$(base64 -w 0 /work/live-oem/echo.os.oem)"
    OVMF_VARS="$(mktemp /tmp/echo-live-ovmf-vars.XXXXXX.fd)"
    cp -f /usr/share/OVMF/OVMF_VARS_4M.fd "$OVMF_VARS"
    chmod 0600 "$OVMF_VARS"

    rm -rf /work/live-swtpm-state
    cp -a /work/secrets/swtpm-state /work/live-swtpm-state
    chmod 0700 /work/live-swtpm-state
    SWTPM_RUNTIME_DIR="$(mktemp -d /run/echo-swtpm-live.XXXXXX)"
    chmod 0700 "$SWTPM_RUNTIME_DIR"
    SWTPM_CONTROL_SOCKET="$("$SWTPM_HARNESS" start /work/live-swtpm-state "$SWTPM_RUNTIME_DIR")"

    cleanup() {
      "$SWTPM_HARNESS" stop "$SWTPM_RUNTIME_DIR" >/dev/null 2>&1 || true
      rm -rf -- "$SWTPM_RUNTIME_DIR" /run/echo-live-qmp.sock "$OVMF_VARS"
    }
    trap cleanup EXIT INT TERM

    /usr/bin/qemu-system-x86_64 \
      -name "Echo OS Native Desktop (KVM)" \
      -machine type=q35,smm=off \
      -accel kvm \
      -cpu host \
      -smp 4 \
      -m "${QEMU_MEM_MB}M" \
      -nodefaults \
      -no-user-config \
      -drive "if=pflash,format=raw,readonly=on,file=/usr/share/OVMF/OVMF_CODE_4M.fd" \
      -drive "if=pflash,format=raw,file=$OVMF_VARS" \
      -device virtio-scsi-pci,id=scsi0 \
      -drive "if=none,id=hd0,file=$LIVE_DISK,format=raw,cache=writeback,aio=threads,file.locking=off" \
      -device scsi-hd,drive=hd0,bus=scsi0.0,bootindex=1 \
      -snapshot \
      -object rng-random,filename=/dev/urandom,id=rng0 \
      -device virtio-rng-pci,rng=rng0,id=rng-device0 \
      -device virtio-balloon,free-page-reporting=on \
      -nic user,model=virtio-net-pci \
      -device qemu-xhci \
      -device usb-kbd \
      -device usb-tablet \
      -device VGA,vgamem_mb=64,edid=on,xres=1440,yres=900 \
      -audiodev none,id=snd0 \
      -display gtk,gl=off,window-close=on \
      -serial file:/work/live-disk/live-vm.log \
      -qmp unix:/run/echo-live-qmp.sock,server=on,wait=off \
      -smbios "type=11,value=io.systemd.credential.binary:echo.os.oem=$OEM_B64" \
      -chardev "socket,id=chrtpm,path=$SWTPM_CONTROL_SOCKET" \
      -tpmdev "emulator,id=tpm0,chardev=chrtpm" \
      -device "tpm-tis,tpmdev=tpm0"
  '
