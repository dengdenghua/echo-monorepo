#!/usr/bin/env bash
# cage 全屏托起它 -> 优先走 Chromium 159 echo_shell 零 Electron 原生运行时，
# 若 echo_shell 尚未安装或显式设 ECHO_FORCE_ELECTRON=1，则平滑回退到 Electron。
# 由 echo-shell.service 经 `cage -- 此脚本` 调起; 勿直接当登录 shell 跑。
set -euo pipefail

OS_DIR="${ECHO_OS_DIR:-/opt/echo-os}"
APP_DIR="$OS_DIR/frontend"

export ECHO_NATIVE_SHELL=1
export ECHO_BACKEND_URL="${ECHO_BACKEND_URL:-http://127.0.0.1:8000}"

cd "$APP_DIR"

# 1. 优先启动 Chromium 159 echo_shell 原生运行时 (zero-Electron)
SHELL_BIN=""
for candidate in \
  "${ECHO_SHELL_EXE:-}" \
  "/opt/echo-shell/echo_shell" \
  "$OS_DIR/runtime/echo-shell/echo_shell"; do
  if [ -n "$candidate" ] && [ -x "$candidate" ]; then
    SHELL_BIN="$candidate"
    break
  fi
done

MAIN_SCRIPT="$APP_DIR/scripts/echo-shell-main.mjs"
if [ "${ECHO_FORCE_ELECTRON:-0}" != "1" ] \
  && [ -n "$SHELL_BIN" ] \
  && [ -f "$MAIN_SCRIPT" ] \
  && command -v node >/dev/null 2>&1; then
  export ECHO_SHELL_EXE="$SHELL_BIN"
  if [ -z "${OZONE_PLATFORM:-}" ]; then
    if [ -n "${DISPLAY:-}" ]; then
      export OZONE_PLATFORM="x11"
    elif [ -n "${WAYLAND_DISPLAY:-}" ]; then
      export OZONE_PLATFORM="wayland"
    fi
  fi
  exec node "$MAIN_SCRIPT" "$@"
fi

# 2. 回退到 Electron on Wayland (cage 提供 Wayland)
EXTRA=()
if [ -n "${ECHO_ELECTRON_DEBUG_PORT:-}" ]; then
  EXTRA+=(--remote-debugging-port="$ECHO_ELECTRON_DEBUG_PORT")
  EXTRA+=(--remote-allow-origins='*')
fi
exec npx --no-install electron electron/main.cjs \
  --ozone-platform-hint=auto \
  --enable-features=UseOzonePlatform \
  --disable-gpu-compositing \
  "${EXTRA[@]}"
