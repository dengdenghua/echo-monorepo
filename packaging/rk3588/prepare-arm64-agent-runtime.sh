#!/usr/bin/env bash
# Assemble the verified Python 3.13 / Linux ARM64 Agent runtime, resources, and Codex for RK3588.
set -euo pipefail

RK_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="${ECHO_OS_ROOT:-$(cd "$RK_DIR/../.." && pwd)}"
if [[ -d "$REPO_ROOT/packages/echo-appliance/deploy/appliance" ]]; then
  BUNDLE_ROOT="$REPO_ROOT/packages/echo-appliance/deploy/appliance"
else
  BUNDLE_ROOT="$REPO_ROOT/deploy/appliance"
fi
if [[ -d "$REPO_ROOT/apps/echo-os-desktop" ]]; then
  FRONTEND_DIR="$REPO_ROOT/apps/echo-os-desktop"
else
  FRONTEND_DIR="$REPO_ROOT/frontend"
fi
OUTPUT_ROOT="$RK_DIR/mkosi.agent-runtime"
BUNDLE_PYTHON="$BUNDLE_ROOT/bundle-python.sh"
AGENT_BUNDLE_TOOL="$BUNDLE_ROOT/agent_bundle.py"
CODEX_PREPARER="$REPO_ROOT/extras/desktop/prepare-codex-linux.cjs"
STAGE=""

cleanup() {
  cleanup_exit=$?
  if [[ -n "$STAGE" && -d "$STAGE" ]]; then
    find "$STAGE" -depth -delete || true
  fi
  return "$cleanup_exit"
}
trap cleanup EXIT INT TERM

for command_name in cp find mv node uv python3; do
  command -v "$command_name" >/dev/null 2>&1 || {
    echo "ARM64 Agent build dependency missing: $command_name" >&2
    exit 1
  }
done

[[ -x "$BUNDLE_PYTHON" && -f "$AGENT_BUNDLE_TOOL" && -f "$CODEX_PREPARER" ]] || {
  echo "Agent bundle tooling incomplete under $REPO_ROOT" >&2
  exit 1
}

if [[ ! -f "$BUNDLE_ROOT/agent-bundle.json" || ! -d "$BUNDLE_ROOT/agent-dist" ]]; then
  echo "== Materializing missing Agent bundle manifest and wheel =="
  if [[ ! -x "$REPO_ROOT/.venv/bin/python" ]]; then
    UV_NO_CONFIG=1 uv venv "$REPO_ROOT/.venv" --python 3.12
    UV_NO_CONFIG=1 uv pip install \
      -r "$BUNDLE_ROOT/build-requirements.lock" \
      -r "$BUNDLE_ROOT/runtime-requirements.lock" \
      --python "$REPO_ROOT/.venv/bin/python" \
      --require-hashes \
      --only-binary :all: \
      --no-config
  fi
  if [[ ! -d "$FRONTEND_DIR/node_modules" ]]; then
    (
      cd "$REPO_ROOT"
      pnpm install --frozen-lockfile
    )
  fi
  ECHO_AGENT_ALLOW_DIRTY=1 "$BUNDLE_ROOT/prepare-agent-bundle.sh"
fi

PYTHON="$("$BUNDLE_PYTHON" --print-interpreter)"
"$PYTHON" "$AGENT_BUNDLE_TOOL" verify \
  --bundle-root "$BUNDLE_ROOT" \
  --manifest "$BUNDLE_ROOT/agent-bundle.json"

STAGE="$(mktemp -d "$RK_DIR/.mkosi.agent-runtime.XXXXXX")"
RUNTIME_ROOT="$STAGE/opt/echo-agent"
SITE_PACKAGES="$RUNTIME_ROOT/site-packages"
install -d -m 0755 "$SITE_PACKAGES"

echo "== Materializing hash-locked CPython 3.13 / Linux aarch64 closure =="
UV_NO_CONFIG=1 uv pip sync "$BUNDLE_ROOT/agent-dist/runtime-requirements.lock" \
  --target "$SITE_PACKAGES" \
  --python-version 3.13 \
  --python-platform aarch64-unknown-linux-gnu \
  --require-hashes \
  --only-binary :all: \
  --no-config

WHEEL="$("$PYTHON" - "$BUNDLE_ROOT/agent-bundle.json" "$BUNDLE_ROOT/agent-dist" <<'PY'
import json, pathlib, sys
manifest = json.load(open(sys.argv[1], encoding="utf-8"))
name = manifest.get("wheel", {}).get("filename")
path = pathlib.Path(sys.argv[2]) / str(name or "")
if not path.is_file():
    raise SystemExit(f"Verified Agent wheel is missing: {path}")
print(path.resolve())
PY
)"

UV_NO_CONFIG=1 uv pip install "$WHEEL" \
  --target "$SITE_PACKAGES" \
  --python-version 3.13 \
  --python-platform aarch64-unknown-linux-gnu \
  --no-deps \
  --no-config

find "$SITE_PACKAGES" -type d -name __pycache__ -depth -exec find {} -depth -delete \;
find "$SITE_PACKAGES" -type f \( -name '*.pyc' -o -name '*.pyo' \) -delete

echo "== Materializing locked Linux arm64 Codex binary =="
ECHO_LINUX_ARCH=arm64 node "$CODEX_PREPARER"
[[ -x "$REPO_ROOT/extras/desktop/build/codex/bin/codex" ]] || {
  echo "Expected ARM64 Codex binary missing under extras/desktop/build/codex/bin/codex" >&2
  exit 1
}

cp -a "$BUNDLE_ROOT/agent-resources" "$RUNTIME_ROOT/resources"
cp -a "$REPO_ROOT/extras/desktop/build/codex" "$RUNTIME_ROOT/codex"
if [[ -f "$REPO_ROOT/packages/echo-appliance/deploy/agent/echo-agent-native.yaml" ]]; then
  cp "$REPO_ROOT/packages/echo-appliance/deploy/agent/echo-agent-native.yaml" "$RUNTIME_ROOT/native-config.yaml"
else
  cp "$REPO_ROOT/deploy/agent/echo-agent-native.yaml" "$RUNTIME_ROOT/native-config.yaml"
fi
cp "$BUNDLE_ROOT/agent-bundle.json" "$RUNTIME_ROOT/agent-bundle.json"
cp "$BUNDLE_ROOT/agent-dist/runtime-requirements.lock" "$RUNTIME_ROOT/runtime-requirements.lock"
cp "$BUNDLE_ROOT/agent-dist/python-dependency-lock.json" "$RUNTIME_ROOT/python-dependency-lock.json"

install -d -m 0755 "$RUNTIME_ROOT/runners"
for runner in \
  disk_idle_runner.py \
  smart_schedule_runner.py \
  mdraid_check_schedule_runner.py \
  nas_data_backup.py \
  nas_data_backup_support.py \
  nas_data_backup_schedule_runner.py; do
  if [[ -f "$BUNDLE_ROOT/$runner" ]]; then
    cp "$BUNDLE_ROOT/$runner" "$RUNTIME_ROOT/runners/$runner"
  fi
done

chmod 0755 "$STAGE" "$STAGE/opt"
find "$RUNTIME_ROOT" -type d -exec chmod 0755 {} +
find "$RUNTIME_ROOT" -type f -exec chmod go-w,a+r {} +
chmod 0755 "$RUNTIME_ROOT/codex/bin/codex"

echo "== Verifying zero non-ARM64 ELF binaries in Agent runtime =="
"$PYTHON" - "$RUNTIME_ROOT" <<'PY'
import json, pathlib, struct, sys

root = pathlib.Path(sys.argv[1])
arm64_files = []
bad_files = []

for path in sorted(root.rglob("*")):
    if path.is_symlink() or not path.is_file():
        continue
    with path.open("rb") as f:
        hdr = f.read(24)
    if len(hdr) < 20 or hdr[:4] != b"\x7fELF":
        continue
    ei_class, ei_data = hdr[4], hdr[5]
    e_machine = struct.unpack("<H" if ei_data == 1 else ">H", hdr[18:20])[0]
    if ei_class == 2 and ei_data == 1 and e_machine == 183:
        arm64_files.append(path.relative_to(root).as_posix())
    else:
        bad_files.append(f"{path.relative_to(root)} (class={ei_class}, data={ei_data}, machine={e_machine})")

if bad_files:
    raise SystemExit("Non-ARM64 ELF binaries found:\n  " + "\n  ".join(bad_files))

codex_rel = "codex/bin/codex"
if codex_rel not in arm64_files:
    raise SystemExit(f"{codex_rel} was not verified as ELF64 AArch64")

summary = {
    "architecture": "arm64",
    "python_platform": "aarch64-unknown-linux-gnu",
    "verified_arm64_elf_count": len(arm64_files),
    "codex_elf_verified": True,
    "sample_elfs": arm64_files[:12],
}
(root / "rk3588-runtime.json").write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
print(json.dumps(summary, indent=2))
PY

if [[ -e "$OUTPUT_ROOT" || -L "$OUTPUT_ROOT" ]]; then
  find "$OUTPUT_ROOT" -depth -delete
fi
mv "$STAGE" "$OUTPUT_ROOT"
STAGE=""
echo "Echo OS RK3588 ARM64 Agent runtime ready: $OUTPUT_ROOT/opt/echo-agent"
