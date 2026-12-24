#!/usr/bin/env bash
# Build & stage the zero-Electron Echo OS Shell bundle for Linux ARM64 (RK3588).
set -euo pipefail

RK_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="${ECHO_OS_ROOT:-$(cd "$RK_DIR/../.." && pwd)}"
APP_DIR="$REPO_ROOT/apps/echo-os-desktop"
HOST_DIR="$REPO_ROOT/packages/electron-shared"
OUTPUT_ROOT="$RK_DIR/mkosi.shell-arm64"
TARGET_ROOT="$OUTPUT_ROOT/opt/echo-os/shell-arm64"
ECHO_SHELL_ARM64_BIN="${ECHO_SHELL_ARM64_BIN:-$REPO_ROOT/../echo-chromium/dist-arm64/echo-runtime/echo_shell}"

for cmd in pnpm node python3; do
  command -v "$cmd" >/dev/null 2>&1 || {
    echo "ARM64 Echo Shell build dependency missing: $cmd" >&2
    exit 1
  }
done

[[ -d "$APP_DIR" ]] || {
  echo "Echo OS desktop app directory missing: $APP_DIR" >&2
  exit 1
}
[[ -f "$HOST_DIR/echo-shell-host.mjs" ]] || {
  echo "Echo Shell host missing: $HOST_DIR/echo-shell-host.mjs" >&2
  exit 1
}

if [[ "${FORCE_VITE_BUILD:-0}" == "1" || ! -f "$APP_DIR/dist/index.html" ]]; then
  echo "== Building @echo/os-desktop Vite bundle =="
  (
    cd "$REPO_ROOT"
    pnpm --filter @echo/os-desktop run build
  )
else
  echo "== Reusing existing apps/echo-os-desktop/dist bundle =="
fi

[[ -f "$APP_DIR/dist/index.html" ]] || {
  echo "Missing built Echo OS renderer bundle: $APP_DIR/dist/index.html" >&2
  exit 1
}

rm -rf "$OUTPUT_ROOT"
install -d -m 0755 \
  "$TARGET_ROOT/dist" \
  "$TARGET_ROOT/scripts" \
  "$TARGET_ROOT/packages/electron-shared" \
  "$TARGET_ROOT/bin"

cp -a "$APP_DIR/dist/." "$TARGET_ROOT/dist/"
cp -a "$APP_DIR/scripts/echo-shell-main.mjs" "$TARGET_ROOT/scripts/echo-shell-main.mjs"
cp -a "$HOST_DIR/." "$TARGET_ROOT/packages/electron-shared/"

HAS_SHELL_BIN=false
if [[ -f "$ECHO_SHELL_ARM64_BIN" ]]; then
  echo "== Verifying ELF64 AArch64 header on echo_shell binary =="
  python3 - "$ECHO_SHELL_ARM64_BIN" <<'PY'
import pathlib, struct, sys

p = pathlib.Path(sys.argv[1])
hdr = p.read_bytes()[:24]
if len(hdr) < 20 or hdr[:4] != b"\x7fELF":
    raise SystemExit(f"Not an ELF file: {p}")
ei_class, ei_data = hdr[4], hdr[5]
e_machine = struct.unpack("<H" if ei_data == 1 else ">H", hdr[18:20])[0]
if not (ei_class == 2 and ei_data == 1 and e_machine == 183):
    raise SystemExit(f"Non-AArch64 binary {p}: class={ei_class}, data={ei_data}, machine={e_machine}")
print(f"Verified ELF64 AArch64: {p.name} (EM_AARCH64=183)")
PY
  install -m 0755 "$ECHO_SHELL_ARM64_BIN" "$TARGET_ROOT/bin/echo_shell"
  HAS_SHELL_BIN=true
elif [[ "${ALLOW_MISSING_ECHO_SHELL_BIN:-0}" != "1" ]]; then
  echo "ARM64 echo_shell binary missing: $ECHO_SHELL_ARM64_BIN (set ECHO_SHELL_ARM64_BIN or ALLOW_MISSING_ECHO_SHELL_BIN=1)" >&2
  exit 1
fi

cat >"$TARGET_ROOT/launch-echo-os-rk3588.sh" <<'SH'
#!/usr/bin/env bash
set -euo pipefail

ROOT="/opt/echo-os/shell-arm64"
export ECHO_SHELL_RUNTIME="echo-shell"
export ECHO_HW_PLATFORM="rk3588"
export ECHO_MEDIA_HW_DECODER="${ECHO_MEDIA_HW_DECODER:-rkmpp}"
export ECHO_SHELL_EXECUTABLE="${ECHO_SHELL_EXECUTABLE:-$ROOT/bin/echo_shell}"
export ECHO_APP_DIST="${ECHO_APP_DIST:-$ROOT/dist}"

exec /usr/bin/node "$ROOT/scripts/echo-shell-main.mjs" "$@"
SH
chmod 0755 "$TARGET_ROOT/launch-echo-os-rk3588.sh"

python3 - "$TARGET_ROOT/rk3588-shell-manifest.json" "$HAS_SHELL_BIN" <<'PY'
import json, pathlib, sys
manifest = {
    "schema": "echo.rk3588.shell/v1",
    "architecture": "arm64",
    "runtime": "echo-shell",
    "zeroElectron": True,
    "echoShellBinaryPresent": sys.argv[2] == "true",
    "entryScript": "scripts/echo-shell-main.mjs",
    "launcher": "launch-echo-os-rk3588.sh",
}
pathlib.Path(sys.argv[1]).write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
PY

echo "Echo OS RK3588 ARM64 zero-Electron Echo Shell staged: $TARGET_ROOT"
