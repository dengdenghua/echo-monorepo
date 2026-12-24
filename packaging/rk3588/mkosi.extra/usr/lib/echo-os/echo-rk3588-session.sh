#!/usr/bin/env bash
set -euo pipefail

MODE="${1:-wayland}"
SHELL_LAUNCHER="/opt/echo-os/shell-arm64/launch-echo-os-rk3588.sh"
LEGACY_DESKTOP_BIN="/opt/echo-os/frontend/release/linux-arm64-unpacked/echo-os-desktop"
HEALTH_BIN="/usr/lib/echo-os/rk3588-hardware-health"
HW_REPORT="/run/echo-os/rk3588-hardware.json"

export ECHO_HW_PLATFORM=rk3588
export ECHO_SHELL_RUNTIME=echo-shell
export ECHO_OS_AGENT_URL="${ECHO_OS_AGENT_URL:-http://127.0.0.1:8765}"

if [[ -x "$HEALTH_BIN" ]] && [[ ! -r "$HW_REPORT" ]]; then
  /usr/bin/python3 "$HEALTH_BIN" --json >"/tmp/echo-rk3588-hw-${UID}.json" 2>/dev/null || true
  HW_REPORT="/tmp/echo-rk3588-hw-${UID}.json"
fi

EXTRA_FLAGS=(
  "--ozone-platform-hint=auto"
  "--enable-gpu-rasterization"
  "--enable-zero-copy"
  "--ignore-gpu-blocklist"
)

if [[ -r "$HW_REPORT" ]] && /usr/bin/python3 - "$HW_REPORT" <<'PY' 2>/dev/null
import json, sys
data = json.load(open(sys.argv[1], encoding="utf-8"))
sys.exit(0 if data.get("gpu", {}).get("ready") else 1)
PY
then
  export ECHO_MEDIA_HW_DECODER="rkmpp"
  EXTRA_FLAGS+=("--use-gl=egl" "--enable-features=UseOzonePlatform,VaapiVideoDecoder")
fi

launch_desktop() {
  if [[ -x "$SHELL_LAUNCHER" ]]; then
    exec "$SHELL_LAUNCHER" "${EXTRA_FLAGS[@]}"
  fi
  if [[ -x "$LEGACY_DESKTOP_BIN" ]]; then
    exec "$LEGACY_DESKTOP_BIN" "--no-sandbox" "${EXTRA_FLAGS[@]}"
  fi
  echo "Echo OS RK3588 zero-Electron shell launcher missing: $SHELL_LAUNCHER" >&2
  exec /bin/sleep infinity
}

if [[ "$MODE" == "wayland" ]] && command -v kwin_wayland >/dev/null 2>&1; then
  exec dbus-run-session -- kwin_wayland --xwayland --exit-with-session="$0 desktop-only"
elif [[ "$MODE" == "desktop-only" ]]; then
  launch_desktop
else
  if command -v kwin_x11 >/dev/null 2>&1; then
    dbus-launch kwin_x11 --replace &
  fi
  launch_desktop
fi
