#!/usr/bin/env bash
set -euo pipefail

PHASE="${1:---all}"
CHROOT="/opt/echo-trixie-builder"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
MONO_ROOT="${ECHO_MONOREPO_ROOT:-$(cd "$SCRIPT_DIR/.." && pwd)}"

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

# mkosi sandbox requires the chroot's / to itself be a mountpoint so MS_SLAVE | MS_REC on "/" succeeds.
if ! mountpoint -q "$CHROOT"; then
  for sub in dev/pts dev proc sys run tmp lib/modules; do
    if mountpoint -q "$CHROOT/$sub"; then
      umount "$CHROOT/$sub" || true
    fi
  done
  mount --bind "$CHROOT" "$CHROOT"
  mount --make-private "$CHROOT"
fi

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
if [[ ! -f "$CHROOT/lib/modules/$(uname -r)/modules.dep" ]]; then
  if mountpoint -q "$CHROOT/lib/modules"; then
    umount -R "$CHROOT/lib/modules" || true
  fi
  mount --rbind -o ro /lib/modules "$CHROOT/lib/modules"
fi

# Keep WSL2 page cache bounded so vmmemWSL stays comfortably within Windows host commit.
sysctl -q -w vm.dirty_background_bytes=33554432 vm.dirty_bytes=67108864 vm.vfs_cache_pressure=300 || true
sync
echo 3 > /proc/sys/vm/drop_caches || true

run_in_chroot() {
  local cmd="$1"
  local mem_high="${CGROUP_MEM_HIGH:-2500M}"
  local mem_max="${CGROUP_MEM_MAX:-4096M}"
  local mem_swap="${CGROUP_MEM_SWAP_MAX:-4096M}"
  local -a taskset_prefix=()
  if [[ -n "${CHROOT_TASKSET:-}" ]]; then
    taskset_prefix=(taskset -c "$CHROOT_TASKSET")
  fi
  systemd-run --scope -q \
    -p MemoryHigh="$mem_high" \
    -p MemoryMax="$mem_max" \
    -p MemorySwapMax="$mem_swap" \
    "${taskset_prefix[@]}" chroot "$CHROOT" /usr/bin/env -i \
    HOME=/root \
    CI=true \
    NODE_OPTIONS="--max-old-space-size=4096" \
    PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
    /bin/bash -lc "
      set -euo pipefail
      source /work/secrets/build.env
      cd /work/echo-os
      $cmd
    "
}

case "$PHASE" in
  --sync-frontend)
    echo "[build] Syncing $MONO_ROOT/apps/echo-os-desktop/src into staged ext4 checkout..."
    tar -C "$MONO_ROOT/apps/echo-os-desktop" -cf - src | tar -C "$CHROOT/work/echo-os/frontend" -xf -
    find "$CHROOT/work/echo-os/frontend/src" -type d -exec chmod 0755 {} +
    find "$CHROOT/work/echo-os/frontend/src" -type f -exec chmod 0644 {} +
    run_in_chroot '
      git add frontend/src
      if ! git diff --cached --quiet; then
        git commit --no-verify -q -m "perf(frontend): split macos-shell and lazy-load desktop overlays"
      fi
      test -z "$(git status --porcelain)"
      rm -f "$ECHO_OS_SOURCE_MANIFEST"
      python3 packaging/image/os_source_identity.py capture \
        --repo /work/echo-os \
        --expected-commit "$(git rev-parse HEAD)" \
        --output "$ECHO_OS_SOURCE_MANIFEST"
      ./deploy/appliance/prepare-agent-bundle.sh
    '
    ;;
  --sync-monorepo-desktop)
    echo "[build] Syncing $MONO_ROOT echo-os-desktop companion/public/dist & continuity API into staged ext4 checkout..."
    mkdir -p "$CHROOT/work/echo-os/frontend/electron/companion-assets"
    cp -f "$MONO_ROOT/packages/electron-shared/companion-assets/"* "$CHROOT/work/echo-os/frontend/electron/companion-assets/"
    for f in preload.cjs companion.html companion.css companion-renderer.js companion-animation.js companion-player.js companion-preload.cjs companion-source.cjs companion-state.cjs desktop-companion.cjs pet-sidecar.cjs; do
      if [[ -f "$MONO_ROOT/apps/echo-os-desktop/electron/$f" ]]; then
        cp -f "$MONO_ROOT/apps/echo-os-desktop/electron/$f" "$CHROOT/work/echo-os/frontend/electron/$f"
      elif [[ -f "$MONO_ROOT/packages/electron-shared/$f" ]]; then
        cp -f "$MONO_ROOT/packages/electron-shared/$f" "$CHROOT/work/echo-os/frontend/electron/$f"
      fi
    done
    chmod 0755 "$CHROOT/work/echo-os/frontend/electron/companion-assets"
    find "$CHROOT/work/echo-os/frontend/electron" -type f -exec chmod 0644 {} +

    rm -rf "$CHROOT/work/echo-os/frontend/public"
    mkdir -p "$CHROOT/work/echo-os/frontend/public"
    tar -C "$MONO_ROOT/apps/echo-os-desktop/public" -cf - . | tar -C "$CHROOT/work/echo-os/frontend/public" -xf -
    find "$CHROOT/work/echo-os/frontend/public" -type d -exec chmod 0755 {} +
    find "$CHROOT/work/echo-os/frontend/public" -type f -exec chmod 0644 {} +

    rm -rf "$CHROOT/work/echo-os/frontend/dist"
    mkdir -p "$CHROOT/work/echo-os/frontend/dist"
    tar -C "$MONO_ROOT/apps/echo-os-desktop/dist" -cf - . | tar -C "$CHROOT/work/echo-os/frontend/dist" -xf -
    find "$CHROOT/work/echo-os/frontend/dist" -type d -exec chmod 0755 {} +
    find "$CHROOT/work/echo-os/frontend/dist" -type f -exec chmod 0644 {} +

    cp -f "$MONO_ROOT/packages/echo-appliance/appliance/continuity.py" "$CHROOT/work/echo-os/appliance/continuity.py"
    cp -f "$MONO_ROOT/packages/echo-appliance/appliance/extension.py" "$CHROOT/work/echo-os/appliance/extension.py"
    chmod 0644 "$CHROOT/work/echo-os/appliance/continuity.py" "$CHROOT/work/echo-os/appliance/extension.py"

    run_in_chroot '
      git add frontend/electron frontend/public appliance/continuity.py appliance/extension.py deploy/data-protection/echo-encrypted-image packaging/image/smoke-boot-image.sh packaging/image/verify-image.sh
      if ! git diff --cached --quiet; then
        git commit --no-verify -q -m "feat(frontend): sync latest monorepo companion pet, continuity API and public assets"
      fi
      test -z "$(git status --porcelain)"
      rm -f "$ECHO_OS_SOURCE_MANIFEST"
      python3 packaging/image/os_source_identity.py capture \
        --repo /work/echo-os \
        --expected-commit "$(git rev-parse HEAD)" \
        --output "$ECHO_OS_SOURCE_MANIFEST"
      cd /work/echo-os/frontend
      rm -rf release/linux-unpacked
      pnpm exec electron-builder --linux dir --x64
      rm -f release/linux-unpacked/resources/app-update.yml
      node /work/echo-os/packaging/image/verify-native-shell-package.cjs /work/echo-os/frontend/release/linux-unpacked
    '
    ;;
  --agent)
    cp -f "$MONO_ROOT/pyproject.toml" "$CHROOT/work/echo-os/pyproject.toml"
    chmod 0644 "$CHROOT/work/echo-os/pyproject.toml"
    run_in_chroot '
      python3 deploy/appliance/dependency_lock.py refresh \
        --os-project pyproject.toml \
        --agent-project pyproject.toml \
        --build-lock deploy/appliance/build-requirements.lock \
        --runtime-lock deploy/appliance/runtime-requirements.lock \
        --metadata deploy/appliance/python-dependency-lock.json
      python3 deploy/appliance/dependency_lock.py verify \
        --os-project pyproject.toml \
        --agent-project pyproject.toml \
        --build-lock deploy/appliance/build-requirements.lock \
        --runtime-lock deploy/appliance/runtime-requirements.lock \
        --metadata deploy/appliance/python-dependency-lock.json
      git add pyproject.toml deploy/appliance/build-requirements.lock deploy/appliance/runtime-requirements.lock deploy/appliance/python-dependency-lock.json
      if ! git diff --cached --quiet; then
        git commit --no-verify -q -m "chore: refresh appliance python locks for local UEFI image build"
      fi
      test -z "$(git status --porcelain)"
      rm -f "$ECHO_OS_SOURCE_MANIFEST"
      python3 packaging/image/os_source_identity.py capture \
        --repo /work/echo-os \
        --expected-commit "$(git rev-parse HEAD)" \
        --output "$ECHO_OS_SOURCE_MANIFEST"
      if [[ ! -x /work/echo-os/.venv/bin/python ]]; then
        echo "[build] Creating hash-locked .venv for verify-agent-api..."
        uv venv /work/echo-os/.venv --python 3.12
      fi
      UV_NO_CONFIG=1 uv pip install --python /work/echo-os/.venv/bin/python \
        -r deploy/appliance/runtime-requirements.lock \
        -r deploy/appliance/build-requirements.lock \
        --require-hashes --no-config
      ./deploy/appliance/prepare-agent-bundle.sh
    '
    ;;
  --image)
    run_in_chroot './packaging/image/build-image.sh'
    ;;
  --image-skip-frontend)
    echo "[build] Syncing image build & verifier updates from $MONO_ROOT into staged ext4 checkout..."
    cp -f "$MONO_ROOT/packaging/image/verify-image.sh" "$CHROOT/work/echo-os/packaging/image/verify-image.sh"
    cp -f "$MONO_ROOT/packaging/recovery/mkosi.conf" "$CHROOT/work/echo-os/packaging/recovery/mkosi.conf"
    cp -f "$MONO_ROOT/packaging/image/.gitignore" "$CHROOT/work/echo-os/packaging/image/.gitignore"
    cp -f "$MONO_ROOT/packaging/image/build-image.sh" "$CHROOT/work/echo-os/packaging/image/build-image.sh"
    cp -f "$MONO_ROOT/packaging/image/prepare-echo-shell-runtime.sh" "$CHROOT/work/echo-os/packaging/image/prepare-echo-shell-runtime.sh"
    cp -f "$MONO_ROOT/packaging/image/mkosi.conf" "$CHROOT/work/echo-os/packaging/image/mkosi.conf"
    cp -f "$MONO_ROOT/packaging/image/mkosi.build" "$CHROOT/work/echo-os/packaging/image/mkosi.build"
    cp -f "$MONO_ROOT/packaging/image/mkosi.postinst.chroot" "$CHROOT/work/echo-os/packaging/image/mkosi.postinst.chroot"
    cp -f "$MONO_ROOT/packaging/image/verify-native-agent-runtime.py" "$CHROOT/work/echo-os/packaging/image/verify-native-agent-runtime.py"
    cp -f "$MONO_ROOT/packages/echo-appliance/deploy/scanning/echo-scanning-health" "$CHROOT/work/echo-os/deploy/scanning/echo-scanning-health"
    cp -f "$MONO_ROOT/packages/echo-appliance/deploy/oem/echo-wayland.desktop" "$CHROOT/work/echo-os/deploy/oem/echo-wayland.desktop"
    cp -f "$MONO_ROOT/packaging/image/mkosi.repart/12-root-verity-sig.conf" "$CHROOT/work/echo-os/packaging/image/mkosi.repart/12-root-verity-sig.conf"
    cp -f "$MONO_ROOT/packaging/image/mkosi.repart/00-esp.conf" "$CHROOT/work/echo-os/packaging/image/mkosi.repart/00-esp.conf"
    cp -f "$MONO_ROOT/packages/echo-appliance/deploy/installer/repart.d/00-esp.conf" "$CHROOT/work/echo-os/deploy/installer/repart.d/00-esp.conf"
    cp -f "$MONO_ROOT/packages/echo-appliance/deploy/update/verify-verity-set.py" "$CHROOT/work/echo-os/deploy/update/verify-verity-set.py"
    cp -f "$MONO_ROOT/packages/echo-appliance/deploy/update/verify-update-bundle.py" "$CHROOT/work/echo-os/deploy/update/verify-update-bundle.py"
    cp -f "$MONO_ROOT/packages/echo-appliance/deploy/installer/create-install-bundle.sh" "$CHROOT/work/echo-os/deploy/installer/create-install-bundle.sh"
    cp -f "$MONO_ROOT/packaging/image/mkosi.extra/usr/lib/systemd/system-preset/80-echo-os.preset" "$CHROOT/work/echo-os/packaging/image/mkosi.extra/usr/lib/systemd/system-preset/80-echo-os.preset"
    cp -f "$MONO_ROOT/packages/echo-appliance/deploy/machine-state/echo-region-state-capture.path" "$CHROOT/work/echo-os/deploy/machine-state/echo-region-state-capture.path"
    cp -f "$MONO_ROOT/packages/echo-appliance/deploy/installer/echo-os-installer" "$CHROOT/work/echo-os/deploy/installer/echo-os-installer"
    cp -f "$MONO_ROOT/packages/echo-appliance/deploy/installer/smoke-installer-disk.sh" "$CHROOT/work/echo-os/deploy/installer/smoke-installer-disk.sh"
    cp -f "$MONO_ROOT/packages/echo-appliance/deploy/data-protection/echo_data_protection.py" "$CHROOT/work/echo-os/deploy/data-protection/echo_data_protection.py"
    cp -f "$MONO_ROOT/packaging/image/smoke-boot-image.sh" "$CHROOT/work/echo-os/packaging/image/smoke-boot-image.sh"
    cp -f "$MONO_ROOT/packages/echo-appliance/deploy/machine-state/echo-machine-id" "$CHROOT/work/echo-os/deploy/machine-state/echo-machine-id"
    cp -f "$MONO_ROOT/packages/echo-appliance/deploy/data-protection/echo-encrypted-image" "$CHROOT/work/echo-os/deploy/data-protection/echo-encrypted-image"
    cp -f "$MONO_ROOT/packages/echo-appliance/appliance/native_docker_health.py" "$CHROOT/work/echo-os/appliance/native_docker_health.py"
    cp -f "$MONO_ROOT/packaging/image/prepare-native-agent-runtime.sh" "$CHROOT/work/echo-os/packaging/image/prepare-native-agent-runtime.sh"
    cp -f "$MONO_ROOT/packages/echo-runtime/runtime/platform/ui/_app_stack.py" "$CHROOT/work/echo-os/runtime/platform/ui/_app_stack.py"
    cp -f "$MONO_ROOT/packages/echo-appliance/deploy/desktop-session/echo-desktop-session.sh" "$CHROOT/work/echo-os/deploy/desktop-session/echo-desktop-session.sh"
    chmod 0755 "$CHROOT/work/echo-os/packaging/image/verify-image.sh" "$CHROOT/work/echo-os/packaging/image/build-image.sh" "$CHROOT/work/echo-os/packaging/image/prepare-echo-shell-runtime.sh" "$CHROOT/work/echo-os/packaging/image/mkosi.build" "$CHROOT/work/echo-os/packaging/image/mkosi.postinst.chroot" "$CHROOT/work/echo-os/packaging/image/verify-native-agent-runtime.py" "$CHROOT/work/echo-os/packaging/image/prepare-native-agent-runtime.sh" "$CHROOT/work/echo-os/deploy/scanning/echo-scanning-health" "$CHROOT/work/echo-os/deploy/update/verify-verity-set.py" "$CHROOT/work/echo-os/deploy/update/verify-update-bundle.py" "$CHROOT/work/echo-os/deploy/installer/create-install-bundle.sh" "$CHROOT/work/echo-os/deploy/installer/echo-os-installer" "$CHROOT/work/echo-os/deploy/installer/smoke-installer-disk.sh" "$CHROOT/work/echo-os/deploy/data-protection/echo_data_protection.py" "$CHROOT/work/echo-os/packaging/image/smoke-boot-image.sh" "$CHROOT/work/echo-os/deploy/machine-state/echo-machine-id" "$CHROOT/work/echo-os/deploy/data-protection/echo-encrypted-image" "$CHROOT/work/echo-os/deploy/desktop-session/echo-desktop-session.sh"
    chmod 0644 "$CHROOT/work/echo-os/packaging/image/.gitignore" "$CHROOT/work/echo-os/packaging/recovery/mkosi.conf" "$CHROOT/work/echo-os/packaging/image/mkosi.conf" "$CHROOT/work/echo-os/deploy/oem/echo-wayland.desktop" "$CHROOT/work/echo-os/packaging/image/mkosi.repart/12-root-verity-sig.conf" "$CHROOT/work/echo-os/packaging/image/mkosi.repart/00-esp.conf" "$CHROOT/work/echo-os/deploy/installer/repart.d/00-esp.conf" "$CHROOT/work/echo-os/packaging/image/mkosi.extra/usr/lib/systemd/system-preset/80-echo-os.preset" "$CHROOT/work/echo-os/deploy/machine-state/echo-region-state-capture.path" "$CHROOT/work/echo-os/appliance/native_docker_health.py" "$CHROOT/work/echo-os/runtime/platform/ui/_app_stack.py"
    run_in_chroot '
      git add packaging/image/.gitignore packaging/image/build-image.sh packaging/image/prepare-echo-shell-runtime.sh packaging/image/verify-image.sh packaging/recovery/mkosi.conf packaging/image/mkosi.conf packaging/image/mkosi.build packaging/image/mkosi.postinst.chroot packaging/image/verify-native-agent-runtime.py packaging/image/prepare-native-agent-runtime.sh deploy/scanning/echo-scanning-health deploy/oem/echo-wayland.desktop packaging/image/mkosi.repart/12-root-verity-sig.conf packaging/image/mkosi.repart/00-esp.conf deploy/installer/repart.d/00-esp.conf deploy/update/verify-verity-set.py deploy/update/verify-update-bundle.py deploy/installer/create-install-bundle.sh packaging/image/mkosi.extra/usr/lib/systemd/system-preset/80-echo-os.preset deploy/machine-state/echo-region-state-capture.path deploy/installer/echo-os-installer deploy/installer/smoke-installer-disk.sh deploy/data-protection/echo_data_protection.py packaging/image/smoke-boot-image.sh deploy/machine-state/echo-machine-id deploy/data-protection/echo-encrypted-image appliance/native_docker_health.py runtime/platform/ui/_app_stack.py deploy/desktop-session/echo-desktop-session.sh
      if ! git diff --cached --quiet; then
        git commit --no-verify -q -m "fix(image): update verify-image.sh and include systemd-boot-efi in mkosi"
      fi
      test -z "$(git status --porcelain)"
      rm -f "$ECHO_OS_SOURCE_MANIFEST"
      python3 packaging/image/os_source_identity.py capture \
        --repo /work/echo-os \
        --expected-commit "$(git rev-parse HEAD)" \
        --output "$ECHO_OS_SOURCE_MANIFEST"
      ./packaging/image/verify-image.sh --static >/dev/null
      ./deploy/appliance/prepare-agent-bundle.sh
      rm -rf /var/tmp/mkosi-workspace-* packaging/image/mkosi.output
      ./packaging/image/build-image.sh --skip-frontend
    '
    ;;
  --image-from-chroot)
    CGROUP_MEM_HIGH=1200M
    CGROUP_MEM_MAX=1800M
    CGROUP_MEM_SWAP_MAX=256M
    CHROOT_TASKSET="0-1"
    sysctl -q -w vm.dirty_background_bytes=16777216 vm.dirty_bytes=33554432 vm.vfs_cache_pressure=1000 || true
    sync
    echo 3 > /proc/sys/vm/drop_caches || true
    (while sleep 5; do echo 3 > /proc/sys/vm/drop_caches 2>/dev/null || true; done) &
    DROP_PID=$!
    trap 'kill "$DROP_PID" 2>/dev/null || true' EXIT INT TERM
    run_in_chroot '
      test -z "$(git status --porcelain)"
      rm -f "$ECHO_OS_SOURCE_MANIFEST"
      python3 packaging/image/os_source_identity.py capture \
        --repo /work/echo-os \
        --expected-commit "$(git rev-parse HEAD)" \
        --output "$ECHO_OS_SOURCE_MANIFEST"
      ./packaging/image/verify-image.sh --static >/dev/null
      ./deploy/appliance/prepare-agent-bundle.sh
      rm -rf /var/tmp/mkosi-workspace-* packaging/image/mkosi.output
      ./packaging/image/build-image.sh --skip-frontend
    '
    kill "$DROP_PID" 2>/dev/null || true
    wait "$DROP_PID" 2>/dev/null || true
    trap - EXIT INT TERM
    ;;
  --finalize-image)
    echo "[build] Syncing verity/bundle/verify scripts into staged ext4 checkout (preserving built image)..."
    cp -f "$MONO_ROOT/packages/echo-appliance/deploy/update/verify-verity-set.py" "$CHROOT/work/echo-os/deploy/update/verify-verity-set.py"
    cp -f "$MONO_ROOT/packages/echo-appliance/deploy/update/verify-update-bundle.py" "$CHROOT/work/echo-os/deploy/update/verify-update-bundle.py"
    cp -f "$MONO_ROOT/packaging/image/verify-image.sh" "$CHROOT/work/echo-os/packaging/image/verify-image.sh"
    cp -f "$MONO_ROOT/packages/echo-appliance/deploy/installer/create-install-bundle.sh" "$CHROOT/work/echo-os/deploy/installer/create-install-bundle.sh"
    chmod 0755 \
      "$CHROOT/work/echo-os/deploy/update/verify-verity-set.py" \
      "$CHROOT/work/echo-os/deploy/update/verify-update-bundle.py" \
      "$CHROOT/work/echo-os/packaging/image/verify-image.sh" \
      "$CHROOT/work/echo-os/deploy/installer/create-install-bundle.sh"
    run_in_chroot '
      IMAGE_VERSION="$(tr -d "[:space:]" < packaging/image/mkosi.version)"
      IMAGE_PATH="packaging/image/mkosi.output/echo-os_${IMAGE_VERSION}.raw"
      ROOT_PAYLOAD="$(find packaging/image/mkosi.output -maxdepth 1 -type f -name "echo-os_${IMAGE_VERSION}.root.*.raw" | head -n1)"
      VERITY_PAYLOAD="$(find packaging/image/mkosi.output -maxdepth 1 -type f -name "echo-os_${IMAGE_VERSION}.root-verity.*.raw" | head -n1)"
      VERITY_SIG_PAYLOAD="$(find packaging/image/mkosi.output -maxdepth 1 -type f -name "echo-os_${IMAGE_VERSION}.root-verity-sig.*.raw" | head -n1)"
      UKI_PAYLOAD="packaging/image/mkosi.output/echo-os_${IMAGE_VERSION}.efi"
      RECOVERY_UKI="packaging/recovery/mkosi.output/echo-recovery_${IMAGE_VERSION}.efi"
      CHECKSUM_FILE="packaging/image/mkosi.output/echo-os_${IMAGE_VERSION}.SHA256SUMS"
      python3 deploy/update/verify-verity-set.py \
        "$ROOT_PAYLOAD" "$VERITY_PAYLOAD" "$VERITY_SIG_PAYLOAD" \
        "$ECHO_SECURE_BOOT_CERTIFICATE" --uki "$UKI_PAYLOAD"
      ./packaging/image/verify-image.sh --artifact "$IMAGE_PATH"
    '
    ;;
  --install)
    CGROUP_MEM_HIGH=1200M
    CGROUP_MEM_MAX=1800M
    CGROUP_MEM_SWAP_MAX=256M
    CHROOT_TASKSET="0-1"
    sysctl -q -w vm.dirty_background_bytes=16777216 vm.dirty_bytes=33554432 vm.vfs_cache_pressure=1000 || true
    sync
    echo 3 > /proc/sys/vm/drop_caches || true
    (while sleep 5; do echo 3 > /proc/sys/vm/drop_caches 2>/dev/null || true; done) &
    DROP_PID=$!
    cleanup_install() {
      kill "$DROP_PID" 2>/dev/null || true
      umount "$CHROOT/work/install-bundle-mnt" 2>/dev/null || true
      rm -f /mnt/e/AGENT/.vm-live/install-bundle-fs.img
    }
    trap cleanup_install EXIT INT TERM
    umount "$CHROOT/work/install-bundle-mnt" 2>/dev/null || true
    rm -f /mnt/e/AGENT/.vm-live/install-bundle-fs.img
    rm -rf "$CHROOT/usr/lib/echo-os" "$CHROOT/usr/lib/systemd/tpm2-pcr-public-key.pem"
    mkdir -p /mnt/e/AGENT/.vm-live "$CHROOT/work/install-bundle-mnt"
    truncate -s 9G /mnt/e/AGENT/.vm-live/install-bundle-fs.img
    mkfs.ext4 -q -F /mnt/e/AGENT/.vm-live/install-bundle-fs.img
    mount -o loop /mnt/e/AGENT/.vm-live/install-bundle-fs.img "$CHROOT/work/install-bundle-mnt"
    run_in_chroot '
      rm -rf packaging/image/mkosi.output/install-bundle packaging/image/mkosi.output/.install-bundle.tmp.* /work/install-bundle-mnt/install-bundle /work/install-bundle-mnt/.install-bundle.tmp.* /work/echo-os-installed.raw "$ECHO_INSTALL_RECOVERY_KEY_OUTPUT"
      ./deploy/installer/create-install-bundle.sh /work/install-bundle-mnt/install-bundle
      sync
      echo 3 > /proc/sys/vm/drop_caches || true
      ./deploy/installer/smoke-installer-install.sh /work/install-bundle-mnt/install-bundle "$ECHO_INSTALL_KEYRING" /work/echo-os-installed.raw
      rm -rf /work/install-bundle-mnt/install-bundle
    '
    cleanup_install
    wait "$DROP_PID" 2>/dev/null || true
    trap - EXIT INT TERM
    ;;
  --install-from-staged-bundle)
    CGROUP_MEM_HIGH=1200M
    CGROUP_MEM_MAX=1800M
    CGROUP_MEM_SWAP_MAX=256M
    CHROOT_TASKSET="0-1"
    sysctl -q -w vm.dirty_background_bytes=16777216 vm.dirty_bytes=33554432 vm.vfs_cache_pressure=1000 || true
    sync
    echo 3 > /proc/sys/vm/drop_caches || true
    (while sleep 5; do echo 3 > /proc/sys/vm/drop_caches 2>/dev/null || true; done) &
    DROP_PID=$!
    cleanup_install_staged() {
      kill "$DROP_PID" 2>/dev/null || true
      umount "$CHROOT/work/install-bundle-mnt" 2>/dev/null || true
      rm -f /mnt/e/AGENT/.vm-live/install-bundle-fs.img
    }
    trap cleanup_install_staged EXIT INT TERM
    umount "$CHROOT/work/install-bundle-mnt" 2>/dev/null || true
    rm -f /mnt/e/AGENT/.vm-live/install-bundle-fs.img
    rm -rf "$CHROOT/usr/lib/echo-os" "$CHROOT/usr/lib/systemd/tpm2-pcr-public-key.pem"
    mkdir -p /mnt/e/AGENT/.vm-live "$CHROOT/work/install-bundle-mnt"
    truncate -s 9G /mnt/e/AGENT/.vm-live/install-bundle-fs.img
    mkfs.ext4 -q -F /mnt/e/AGENT/.vm-live/install-bundle-fs.img
    mount -o loop /mnt/e/AGENT/.vm-live/install-bundle-fs.img "$CHROOT/work/install-bundle-mnt"
    mkdir -m 0755 "$CHROOT/work/install-bundle-mnt/install-bundle"
    cp -f /mnt/e/AGENT/.vm-live/install-bundle/* "$CHROOT/work/install-bundle-mnt/install-bundle/"
    chown -R 0:0 "$CHROOT/work/install-bundle-mnt/install-bundle"
    chmod 0755 "$CHROOT/work/install-bundle-mnt/install-bundle"
    chmod 0444 "$CHROOT/work/install-bundle-mnt/install-bundle"/*
    rm -rf /mnt/e/AGENT/.vm-live/install-bundle
    sync
    echo 3 > /proc/sys/vm/drop_caches || true
    run_in_chroot '
      rm -rf /work/echo-os-installed.raw "$ECHO_INSTALL_RECOVERY_KEY_OUTPUT"
      ./deploy/installer/smoke-installer-install.sh /work/install-bundle-mnt/install-bundle "$ECHO_INSTALL_KEYRING" /work/echo-os-installed.raw
    '
    cleanup_install_staged
    wait "$DROP_PID" 2>/dev/null || true
    trap - EXIT INT TERM
    ;;
  --install-disk)
    cp -f "$MONO_ROOT/packages/echo-appliance/deploy/installer/smoke-installer-disk.sh" "$CHROOT/work/echo-os/deploy/installer/smoke-installer-disk.sh"
    cp -f "$MONO_ROOT/packages/echo-appliance/deploy/installer/echo-os-installer" "$CHROOT/work/echo-os/deploy/installer/echo-os-installer"
    cp -f "$MONO_ROOT/packages/echo-appliance/deploy/data-protection/echo_data_protection.py" "$CHROOT/work/echo-os/deploy/data-protection/echo_data_protection.py"
    chmod 0755 \
      "$CHROOT/work/echo-os/deploy/installer/smoke-installer-disk.sh" \
      "$CHROOT/work/echo-os/deploy/installer/echo-os-installer" \
      "$CHROOT/work/echo-os/deploy/data-protection/echo_data_protection.py"
    rm -rf "$CHROOT/usr/lib/echo-os" "$CHROOT/usr/lib/systemd/tpm2-pcr-public-key.pem"
    run_in_chroot '
      rm -rf /work/echo-os-installed.raw "$ECHO_INSTALL_RECOVERY_KEY_OUTPUT"
      ./deploy/installer/smoke-installer-install.sh packaging/image/mkosi.output/install-bundle "$ECHO_INSTALL_KEYRING" /work/echo-os-installed.raw
    '
    ;;
  --smoke)
    CGROUP_MEM_HIGH=4500M
    CGROUP_MEM_MAX=5600M
    cp -f "$MONO_ROOT/packaging/image/smoke-boot-image.sh" "$CHROOT/work/echo-os/packaging/image/smoke-boot-image.sh"
    chmod 0755 "$CHROOT/work/echo-os/packaging/image/smoke-boot-image.sh"
    run_in_chroot '
      rm -rf /work/boot-logs /work/initrd /work/initrd.cpio.zst /work/smoke-swtpm-state
      mkdir -p /work/boot-logs
      cp -a /work/secrets/swtpm-state /work/smoke-swtpm-state
      chmod 0700 /work/smoke-swtpm-state
      ln -sfn echo-os-installed.raw /work/echo-os-installed
      ECHO_VM_FIRMWARE=uefi \
      ECHO_SWTPM_STATE_DIR=/work/smoke-swtpm-state \
      ECHO_BOOT_LOG_DIR=/work/boot-logs \
      ECHO_BOOT_TIMEOUT_SECONDS=480 \
        ./packaging/image/smoke-boot-image.sh /work/echo-os-installed.raw
    '
    ;;
  --all)
    run_in_chroot './deploy/appliance/prepare-agent-bundle.sh'
    run_in_chroot './packaging/image/build-image.sh'
    run_in_chroot '
      rm -rf packaging/image/mkosi.output/install-bundle /work/echo-os-installed.raw "$ECHO_INSTALL_RECOVERY_KEY_OUTPUT"
      ./deploy/installer/create-install-bundle.sh packaging/image/mkosi.output/install-bundle
      ./deploy/installer/smoke-installer-install.sh packaging/image/mkosi.output/install-bundle "$ECHO_INSTALL_KEYRING" /work/echo-os-installed.raw
    '
    ;;
  *)
    echo "usage: $0 [--agent|--image|--install|--all]" >&2
    exit 2
    ;;
esac
