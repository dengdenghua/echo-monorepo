#!/usr/bin/env bash
set -euo pipefail

CHROOT="/opt/echo-trixie-builder"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
SRC_REPO="${ECHO_MONOREPO_ROOT:-$(cd "$SCRIPT_DIR/.." && pwd)}"

if [[ ! -d "$SRC_REPO/.git" ]]; then
  echo "[stage] ERROR: $SRC_REPO is not a git repo" >&2
  exit 1
fi

echo "[stage] Staging $SRC_REPO onto ext4 ($CHROOT/work/echo-os)..."
mkdir -p "$CHROOT/work"
rm -rf "$CHROOT/work/secrets"
if [[ "${1:-}" == "--refresh" || ! -d "$CHROOT/work/echo-os/.git" ]]; then
  rm -rf "$CHROOT/work/echo-os"
  mkdir -p "$CHROOT/work/echo-os"
  if [[ -d "$SRC_REPO/apps/echo-os-desktop" && -d "$SRC_REPO/packages/echo-appliance" ]]; then
    tar -C "$SRC_REPO" \
      --exclude='./.git' \
      --exclude='./apps' \
      --exclude='./packages' \
      --exclude='./node_modules' \
      --exclude='./.venv' \
      --exclude='./__pycache__' \
      --exclude='*/__pycache__' \
      --exclude='./dist-portable' \
      --exclude='./packaging/image/mkosi.output' \
      --exclude='./packaging/recovery/mkosi.output' \
      --exclude='./packaging/image/mkosi.agent-runtime' \
      --exclude='./packaging/image/.mkosi.agent-runtime.*' \
      --exclude='./packaging/image/mkosi.echo-shell-runtime' \
      --exclude='./packaging/image/.mkosi.echo-shell-runtime.*' \
      -cf - . | tar -C "$CHROOT/work/echo-os" -xf -
    mkdir -p "$CHROOT/work/echo-os/frontend"
    tar -C "$SRC_REPO/apps/echo-os-desktop" \
      --exclude='./node_modules' \
      --exclude='./dist' \
      --exclude='./release' \
      -cf - . | tar -C "$CHROOT/work/echo-os/frontend" -xf -
    if [[ -d "$SRC_REPO/packages/electron-shared" ]]; then
      mkdir -p "$CHROOT/work/echo-os/frontend/electron"
      tar -C "$SRC_REPO/packages/electron-shared" --exclude='*/__pycache__' -cf - . | tar -C "$CHROOT/work/echo-os/frontend/electron" -xf -
      if [[ -d "$SRC_REPO/apps/echo-os-desktop/electron" ]]; then
        tar -C "$SRC_REPO/apps/echo-os-desktop/electron" -cf - . | tar -C "$CHROOT/work/echo-os/frontend/electron" -xf -
      fi
    fi
    for pair in \
      "packages/echo-appliance/appliance:appliance" \
      "packages/echo-appliance/deploy:deploy" \
      "packages/echo-runtime/runtime:runtime" \
      "packages/echo-runtime/agents:agents"; do
      src_sub="${pair%%:*}"
      dst_sub="${pair#*:}"
      if [[ -d "$SRC_REPO/$src_sub" ]]; then
        mkdir -p "$CHROOT/work/echo-os/$dst_sub"
        tar -C "$SRC_REPO/$src_sub" --exclude='__pycache__' --exclude='*/__pycache__' -cf - . | tar -C "$CHROOT/work/echo-os/$dst_sub" -xf -
      fi
    done
  else
    tar -C "$SRC_REPO" \
      --exclude='./frontend/node_modules' \
      --exclude='./frontend/dist' \
      --exclude='./frontend/release' \
      --exclude='./.venv' \
      --exclude='./__pycache__' \
      --exclude='*/__pycache__' \
      --exclude='./packaging/image/mkosi.output' \
      --exclude='./packaging/recovery/mkosi.output' \
      --exclude='./packaging/image/mkosi.agent-runtime' \
      --exclude='./packaging/image/.mkosi.agent-runtime.*' \
      -cf - . | tar -C "$CHROOT/work/echo-os" -xf -
  fi
else
  echo "[stage] Reusing existing staged ext4 copy at $CHROOT/work/echo-os"
fi

echo "[stage] Normalizing ext4 file modes & committing synced checkout inside staging..."
chroot "$CHROOT" /usr/bin/env -i \
  HOME=/root \
  PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
  /bin/bash -lc '
    set -euo pipefail
    cd /work/echo-os
    if [[ ! -d .git ]]; then
      git init -b main
    fi
    # Safe directory in case owner differs
    git config --global --add safe.directory /work/echo-os
    # Strip world/group write from DrvFs copy, keep dirs 0755 and restore git index modes
    find . -maxdepth 1 -mindepth 1 -not -name .git -exec chmod -R go-w {} +
    python3 - <<'"'"'PY'"'"'
import os, subprocess
for repo in [".", "extensions/workbuddy-connectors"]:
    if not os.path.exists(os.path.join(repo, ".git")):
        continue
    subprocess.check_call(["git", "config", "--global", "--add", "safe.directory", os.path.abspath(repo)])
    out = subprocess.check_output(["git", "-C", repo, "ls-files", "--stage", "-z"])
    for entry in out.split(b"\0"):
        if not entry:
            continue
        meta, path_bytes = entry.split(b"\t", 1)
        mode_str = meta.split(b" ", 1)[0].decode()
        if mode_str == "160000":
            continue
        path = os.path.join(repo, path_bytes.decode("utf-8", "surrogateescape"))
        if os.path.isfile(path) and not os.path.islink(path):
            os.chmod(path, 0o755 if mode_str == "100755" else 0o644)
            with open(path, "rb") as f:
                raw = f.read()
            if raw.startswith(b"#!") and b"\r\n" in raw:
                with open(path, "wb") as f:
                    f.write(raw.replace(b"\r\n", b"\n"))
PY
    if [[ -e extensions/workbuddy-connectors/.git ]]; then
      git config --global --add safe.directory /work/echo-os/extensions/workbuddy-connectors
      git -C extensions/workbuddy-connectors reset -q --hard HEAD
    fi
    git config core.autocrlf false
    git config user.name "Echo OS Local Builder"
    git config user.email "builder@echo.local"
    git add -A
    if ! git diff --cached --quiet; then
      git commit --no-verify -q -m "chore: snapshot synced echo-os workspace for local UEFI image build"
    fi
    test -z "$(git status --porcelain)"
    COMMIT="$(git rev-parse HEAD)"
    echo "[stage] Clean staged commit: $COMMIT"

    SECRETS="/work/secrets"
    install -d -m 0700 "$SECRETS"
    python3 packaging/image/os_source_identity.py capture \
      --repo /work/echo-os \
      --expected-commit "$COMMIT" \
      --output "$SECRETS/echo-os-source-identity.json"
    python3 packaging/image/os_source_identity.py verify \
      --manifest "$SECRETS/echo-os-source-identity.json"

    SB_DIR="$SECRETS/secure-boot"
    install -d -m 0700 "$SB_DIR"
    openssl req -new -x509 -newkey rsa:3072 -sha256 -nodes -days 7 \
      -subj "/CN=Echo OS Local VM Secure Boot/" \
      -keyout "$SB_DIR/db.key" \
      -out "$SB_DIR/db.crt" 2>/dev/null
    openssl req -new -x509 -newkey rsa:3072 -sha256 -nodes -days 7 \
      -subj "/CN=Echo OS Local VM PCR policy/" \
      -keyout "$SB_DIR/pcr-policy.key" \
      -out "$SB_DIR/pcr-policy.crt" 2>/dev/null
    openssl pkey -in "$SB_DIR/pcr-policy.key" -pubout \
      -out "$SB_DIR/pcr-policy-public.pem"
    chmod 0600 "$SB_DIR/db.key" "$SB_DIR/pcr-policy.key"
    chmod 0644 "$SB_DIR/db.crt" "$SB_DIR/pcr-policy.crt" "$SB_DIR/pcr-policy-public.pem"

    INSTALL_GPG="$SECRETS/install-gnupg"
    install -d -m 0700 "$INSTALL_GPG"
    GNUPGHOME="$INSTALL_GPG" gpg --batch --passphrase "" \
      --quick-generate-key "Echo OS Local Installer <installer@echo.local>" ed25519 sign 7d
    INSTALL_FPR="$(GNUPGHOME="$INSTALL_GPG" gpg --batch --with-colons --list-secret-keys | awk -F: '"'"'$1 == "fpr" { print $10; exit }'"'"')"
    GNUPGHOME="$INSTALL_GPG" gpg --batch --export "$INSTALL_FPR" >"$SECRETS/echo-install-keyring.gpg"
    chmod 0644 "$SECRETS/echo-install-keyring.gpg"

    UPDATE_GPG="$SECRETS/update-gnupg"
    install -d -m 0700 "$UPDATE_GPG"
    GNUPGHOME="$UPDATE_GPG" gpg --batch --passphrase "" \
      --quick-generate-key "Echo OS Local Update <update@echo.local>" ed25519 sign 7d
    UPDATE_FPR="$(GNUPGHOME="$UPDATE_GPG" gpg --batch --with-colons --list-secret-keys | awk -F: '"'"'$1 == "fpr" { print $10; exit }'"'"')"
    GNUPGHOME="$UPDATE_GPG" gpg --batch --export "$UPDATE_FPR" >"$SECRETS/echo-update-keyring.gpg"
    chmod 0644 "$SECRETS/echo-update-keyring.gpg"

    openssl rand -hex 32 | tr -d "\n" >"$SECRETS/echo-factory-data.key"
    chmod 0600 "$SECRETS/echo-factory-data.key"

    SWTPM_STATE="$SECRETS/swtpm-state"
    install -d -m 0700 "$SWTPM_STATE"
    SRK_OUTPUT="$SECRETS/swtpm-srk.tpm2b-public"
    swtpm_setup --tpm2 --tpmstate "$SWTPM_STATE" --createek --lock-nvram --not-overwrite >/dev/null
    TPM_RT="$(mktemp -d /run/echo-swtpm-init.XXXXXX)"
    chmod 0700 "$TPM_RT"
    TPM_SOCK="$TPM_RT/tpm.sock"
    TPM_PID="$TPM_RT/swtpm.pid"
    swtpm socket \
      --tpm2 \
      --tpmstate "dir=$SWTPM_STATE,mode=0600" \
      --server "type=unixio,path=$TPM_SOCK,mode=0600" \
      --ctrl "type=unixio,path=${TPM_SOCK}.ctrl,mode=0600" \
      --flags not-need-init \
      --pid "file=$TPM_PID" \
      --daemon
    for _i in {1..100}; do
      [[ -S "$TPM_SOCK" && -S "${TPM_SOCK}.ctrl" && -s "$TPM_PID" ]] && break
      sleep 0.05
    done
    TCTI="swtpm:path=$TPM_SOCK"
    tpm2_startup -T "$TCTI" -c
    PRIMARY_CTX="$TPM_RT/srk.ctx"
    tpm2_createprimary \
      -T "$TCTI" \
      -C o \
      -G rsa2048:aes128cfb \
      -g sha256 \
      -a "restricted|decrypt|fixedtpm|fixedparent|sensitivedataorigin|userwithauth|noda" \
      -c "$PRIMARY_CTX" >/dev/null
    tpm2_evictcontrol -T "$TCTI" -C o -c "$PRIMARY_CTX" 0x81000001 >/dev/null
    tpm2_readpublic -T "$TCTI" -c 0x81000001 -f tss -o "$TPM_RT/tools-srk.pub" >/dev/null
    SYSTEMD_TPM2_DEVICE="swtpm:path=$TPM_SOCK" systemd-analyze srk >"$SRK_OUTPUT"
    cmp "$TPM_RT/tools-srk.pub" "$SRK_OUTPUT"
    tpm2_flushcontext -T "$TCTI" -t
    chmod 0644 "$SRK_OUTPUT"
    kill -TERM "$(tr -d "[:space:]" <"$TPM_PID")" >/dev/null 2>&1 || true
    sleep 0.2
    rm -rf -- "$TPM_RT"

    cat > "$SECRETS/build.env" <<EOF
export ECHO_OS_SOURCE_MANIFEST="$SECRETS/echo-os-source-identity.json"
export ECHO_SECURE_BOOT_KEY="$SB_DIR/db.key"
export ECHO_SECURE_BOOT_CERTIFICATE="$SB_DIR/db.crt"
export ECHO_PCR_POLICY_KEY="$SB_DIR/pcr-policy.key"
export ECHO_PCR_POLICY_CERTIFICATE="$SB_DIR/pcr-policy.crt"
export ECHO_TPM2_PCR_PUBLIC_KEY="$SB_DIR/pcr-policy-public.pem"
export ECHO_INSTALL_KEYRING="$SECRETS/echo-install-keyring.gpg"
export ECHO_INSTALL_SIGNING_KEY="$INSTALL_FPR"
export ECHO_UPDATE_KEYRING="$SECRETS/echo-update-keyring.gpg"
export ECHO_UPDATE_TRUST_GENERATION=1
export ECHO_FACTORY_DATA_KEY="$SECRETS/echo-factory-data.key"
export ECHO_SWTPM_STATE_DIR="$SWTPM_STATE"
export ECHO_INSTALL_TPM2_DEVICE_KEY="$SRK_OUTPUT"
export ECHO_INSTALL_RECOVERY_KEY_OUTPUT="$SECRETS/echo-installed-recovery.key"
export ECHO_DATA_RECOVERY_KEY="$SECRETS/echo-installed-recovery.key"
export GNUPGHOME="$INSTALL_GPG"
EOF
    chmod 0600 "$SECRETS/build.env"
    echo "[stage] Secrets and build.env created cleanly at $SECRETS"
  '
