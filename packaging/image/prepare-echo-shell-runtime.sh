#!/usr/bin/env bash
# Assemble the zero-Electron echo_shell v0.3.0 desktop runtime for Debian 13 (x86-64).
set -euo pipefail

IMAGE_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$IMAGE_DIR/../.." && pwd)"
WORKSPACE_ROOT="$(cd "$REPO_ROOT/.." && pwd)"
OUTPUT_ROOT="$IMAGE_DIR/mkosi.echo-shell-runtime"
STAGE=""

cleanup() {
  cleanup_exit=$?
  if [[ -n "$STAGE" && -d "$STAGE" ]]; then
    rm -rf -- "$STAGE"
  fi
  return "$cleanup_exit"
}
trap cleanup EXIT INT TERM

resolve_first_dir() {
  local check_file="$1"
  shift
  local di
  for dir in "$@"; do
    if [[ -n "$dir" && -f "$dir/$check_file" ]]; then
      printf '%s\n' "$dir"
      return 0
    fi
  done
  return 1
}

RUNTIME_DIR="$(resolve_first_dir "echo_shell" \
  "${ECHO_SHELL_RUNTIME_DIR:-}" \
  "$WORKSPACE_ROOT/echo-chromium/dist/echo-runtime-linux-x64" \
  "$REPO_ROOT/dist-portable/echo-os-linux-x64/echo-runtime" \
  "$WORKSPACE_ROOT/echo-monorepo/dist-portable/echo-os-linux-x64/echo-runtime" \
  "/mnt/e/AGENT/echo-chromium/dist/echo-runtime-linux-x64")" || {
  echo "Zero-Electron echo_shell linux-x64 binary not found" >&2
  exit 1
}

SDK_DIR="$(resolve_first_dir "index.mjs" \
  "${ECHO_SDK_DIR:-}" \
  "$WORKSPACE_ROOT/echo-chromium/packages/echo-sdk" \
  "$REPO_ROOT/dist-portable/echo-os-linux-x64/echo-sdk" \
  "$WORKSPACE_ROOT/echo-monorepo/dist-portable/echo-os-linux-x64/echo-sdk")" || {
  echo "echo-sdk/index.mjs not found" >&2
  exit 1
}

HOST_DIR="$(resolve_first_dir "echo-shell-host.mjs" \
  "${ECHO_HOST_DIR:-}" \
  "$REPO_ROOT/packages/electron-shared" \
  "$WORKSPACE_ROOT/echo-monorepo/packages/electron-shared" \
  "$REPO_ROOT/dist-portable/echo-os-linux-x64/runtime" \
  "$WORKSPACE_ROOT/echo-monorepo/dist-portable/echo-os-linux-x64/runtime")" || {
  echo "echo-shell-host.mjs runtime directory not found" >&2
  exit 1
}

DIST_DIR="$(resolve_first_dir "index.html" \
  "${ECHO_FRONTEND_DIST_DIR:-}" \
  "$REPO_ROOT/apps/echo-os-desktop/dist" \
  "$WORKSPACE_ROOT/echo-monorepo/apps/echo-os-desktop/dist" \
  "$REPO_ROOT/frontend/dist" \
  "$REPO_ROOT/dist-portable/echo-os-linux-x64/app-dist" \
  "$WORKSPACE_ROOT/echo-monorepo/dist-portable/echo-os-linux-x64/app-dist")" || {
  echo "Built Echo OS desktop dist/index.html not found" >&2
  exit 1
}

STAGE="$(mktemp -d "$IMAGE_DIR/.mkosi.echo-shell-runtime.XXXXXX")"
OPT_SHELL="$STAGE/opt/echo-shell"
OPT_FRONTEND="$STAGE/opt/echo-os/frontend"
mkdir -p "$OPT_SHELL/echo-sdk" "$OPT_FRONTEND/dist" "$OPT_FRONTEND/scripts/runtime"

cp -a "$RUNTIME_DIR/." "$OPT_SHELL/"
cp -a "$SDK_DIR/." "$OPT_SHELL/echo-sdk/"
cp -a "$DIST_DIR/." "$OPT_FRONTEND/dist/"

for host_file in echo-shell-host.mjs echo-shell-launcher.cjs backend-process.cjs; do
  [[ -f "$HOST_DIR/$host_file" ]] || {
    echo "Missing runtime host module: $HOST_DIR/$host_file" >&2
    exit 1
  }
  cp "$HOST_DIR/$host_file" "$OPT_FRONTEND/scripts/runtime/$host_file"
done

for native_cjs in system-controls.cjs system-actions.cjs system-update.cjs native-player.cjs; do
  NATIVE_CJS_DIR="$(resolve_first_dir "$native_cjs" \
    "${ECHO_NATIVE_CJS_DIR:-}" \
    "$REPO_ROOT/apps/echo-os-desktop/electron" \
    "$REPO_ROOT/packages/electron-shared" \
    "$REPO_ROOT/dist-portable/echo-os-linux-x64/runtime" \
    "$REPO_ROOT/frontend/electron" \
    "$WORKSPACE_ROOT/echo-monorepo/apps/echo-os-desktop/electron" \
    "$WORKSPACE_ROOT/echo-monorepo/dist-portable/echo-os-linux-x64/runtime")" || {
    echo "Missing native system module: $native_cjs" >&2
    exit 1
  }
  cp "$NATIVE_CJS_DIR/$native_cjs" "$OPT_FRONTEND/scripts/runtime/$native_cjs"
done

cat >"$OPT_FRONTEND/scripts/echo-shell-main.mjs" <<'EOF'
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_FRONTEND_ROOT = path.resolve(__dirname, "..");
const STAGE_OPT_ROOT = path.resolve(APP_FRONTEND_ROOT, "..", "..");

const sdkCandidates = [
  process.env.ECHO_SDK_PATH,
  path.join(STAGE_OPT_ROOT, "echo-shell", "echo-sdk", "index.mjs"),
  "/opt/echo-shell/echo-sdk/index.mjs",
].filter(Boolean);
const resolvedSdk = sdkCandidates.find((p) => fs.existsSync(p));
if (resolvedSdk) {
  process.env.ECHO_SDK_PATH = resolvedSdk;
}

const exeCandidates = [
  process.env.ECHO_SHELL_EXE,
  path.join(STAGE_OPT_ROOT, "echo-shell", "echo_shell"),
  "/opt/echo-shell/echo_shell",
].filter(Boolean);
const resolvedExe = exeCandidates.find((p) => fs.existsSync(p));
if (resolvedExe) {
  process.env.ECHO_SHELL_EXE = resolvedExe;
  const runtimeDir = path.dirname(resolvedExe);
  process.env.LD_LIBRARY_PATH = process.env.LD_LIBRARY_PATH
    ? `${runtimeDir}:${process.env.LD_LIBRARY_PATH}`
    : runtimeDir;
}

const { launchEchoShellApp } = await import("./runtime/echo-shell-host.mjs");

const args = process.argv.slice(2);
const smoke = args.includes("--smoke");
const urlArg = args.find((a) => a.startsWith("--url="));
const devUrl = urlArg ? urlArg.slice("--url=".length) : "";

const result = await launchEchoShellApp({
  appName: "ECHO OS",
  appVersion: "0.3.0",
  distDir: path.join(APP_FRONTEND_ROOT, "dist"),
  devUrl,
  smoke,
  searchRoots: [path.join(STAGE_OPT_ROOT, "echo-shell"), APP_FRONTEND_ROOT],
});

if (smoke) {
  console.log(JSON.stringify(result, null, 2));
}
EOF

chmod 0755 "$OPT_SHELL/echo_shell"
chmod 0644 "$OPT_SHELL/echo-sdk/index.mjs" "$OPT_FRONTEND/scripts/echo-shell-main.mjs"

python3 - "$OPT_SHELL/echo_shell" "$OPT_SHELL/echo-shell-runtime.json" <<'PY'
import hashlib
import json
import struct
import sys
from pathlib import Path

exe_path = Path(sys.argv[1])
manifest_path = Path(sys.argv[2])
data = exe_path.read_bytes()
if len(data) < 20 or data[:4] != b"\x7fELF":
    raise SystemExit(f"echo_shell is not a valid ELF binary: {exe_path}")
ei_class = data[4]
ei_data = data[5]
e_machine = struct.unpack("<H", data[18:20])[0]
if ei_class != 2 or ei_data != 1 or e_machine != 62:
    raise SystemExit(
        f"echo_shell must be 64-bit little-endian x86-64 ELF (got class={ei_class}, data={ei_data}, machine={e_machine})"
    )

sha256 = hashlib.sha256(data).hexdigest()
manifest = {
    "schema": "echo.shell_runtime.v1",
    "runtimeVersion": "v0.3.0",
    "zeroElectron": True,
    "arch": "x86_64",
    "echoShellPath": "/opt/echo-shell/echo_shell",
    "echoShellSha256": sha256,
    "echoShellBytes": len(data),
}
manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
PY

[[ -x "$OPT_SHELL/echo_shell" && \
   -f "$OPT_SHELL/echo-sdk/index.mjs" && \
   -f "$OPT_SHELL/echo-shell-runtime.json" && \
   -f "$OPT_FRONTEND/dist/index.html" && \
   -f "$OPT_FRONTEND/scripts/echo-shell-main.mjs" ]] || {
  echo "Zero-Electron staging verification failed" >&2
  exit 1
}

if [[ -e "$OUTPUT_ROOT" || -L "$OUTPUT_ROOT" ]]; then
  rm -rf -- "$OUTPUT_ROOT"
fi
mv "$STAGE" "$OUTPUT_ROOT"
STAGE=""
echo "Echo OS zero-Electron echo_shell v0.3.0 runtime ready: $OUTPUT_ROOT/opt/echo-shell/echo_shell"
