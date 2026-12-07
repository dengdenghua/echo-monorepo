#!/usr/bin/env bash
# Cross-package the Electron native desktop shell for Linux ARM64 (RK3588).
set -euo pipefail

RK_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="${ECHO_OS_ROOT:-$(cd "$RK_DIR/../.." && pwd)}"
FRONTEND_DIR="$REPO_ROOT/frontend"
OUTPUT_ROOT="$RK_DIR/mkosi.shell-arm64"
TARGET_REL="$OUTPUT_ROOT/opt/echo-os/frontend/release/linux-arm64-unpacked"

for cmd in pnpm node python3; do
  command -v "$cmd" >/dev/null 2>&1 || {
    echo "ARM64 shell build dependency missing: $cmd" >&2
    exit 1
  }
done

[[ -d "$FRONTEND_DIR" ]] || {
  echo "Frontend directory missing: $FRONTEND_DIR" >&2
  exit 1
}

(
  cd "$FRONTEND_DIR"
  if [[ ! -d node_modules ]]; then
    echo "== Installing frontend dependencies (--frozen-lockfile) =="
    pnpm install --frozen-lockfile
  fi
  if [[ "${FORCE_VITE_BUILD:-0}" == "1" || ! -f dist/index.html ]]; then
    echo "== Building Vite frontend bundle =="
    pnpm build
  else
    echo "== Reusing existing frontend/dist bundle =="
  fi

  echo "== Packaging Electron linux-arm64-unpacked =="
  rm -rf release/linux-arm64-unpacked
  pnpm exec electron-builder --linux dir --arm64
)

UNPACKED="$FRONTEND_DIR/release/linux-arm64-unpacked"
DESKTOP_BIN="$UNPACKED/echo-os-desktop"
CHROME_SANDBOX="$UNPACKED/chrome-sandbox"
APP_ASAR="$UNPACKED/resources/app.asar"

rm -f "$UNPACKED/resources/app-update.yml"

[[ -x "$DESKTOP_BIN" && -f "$CHROME_SANDBOX" && -f "$APP_ASAR" ]] || {
  echo "ARM64 Electron directory package incomplete under $UNPACKED" >&2
  exit 1
}

echo "== Verifying ELF64 AArch64 headers on Electron native shell =="
python3 - "$DESKTOP_BIN" "$CHROME_SANDBOX" "$UNPACKED/libffmpeg.so" <<'PY'
import pathlib, struct, sys

for arg in sys.argv[1:]:
    p = pathlib.Path(arg)
    if not p.is_file():
        raise SystemExit(f"Missing expected ELF binary: {p}")
    with p.open("rb") as f:
        hdr = f.read(24)
    if len(hdr) < 20 or hdr[:4] != b"\x7fELF":
        raise SystemExit(f"Not an ELF file: {p}")
    ei_class, ei_data = hdr[4], hdr[5]
    e_machine = struct.unpack("<H" if ei_data == 1 else ">H", hdr[18:20])[0]
    if not (ei_class == 2 and ei_data == 1 and e_machine == 183):
        raise SystemExit(f"Non-AArch64 binary {p}: class={ei_class}, data={ei_data}, machine={e_machine}")
    print(f"Verified ELF64 AArch64: {p.name} (EM_AARCH64=183)")
PY

rm -rf "$OUTPUT_ROOT"
install -d -m 0755 "$(dirname "$TARGET_REL")"
cp -a "$UNPACKED" "$TARGET_REL"
chmod 4755 "$TARGET_REL/chrome-sandbox" || true

echo "Echo OS RK3588 ARM64 Electron shell staged: $TARGET_REL"
