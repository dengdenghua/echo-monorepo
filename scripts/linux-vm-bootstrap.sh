#!/usr/bin/env bash
set -euo pipefail

SRC_ROOT="/mnt/e/AGENT/echo-monorepo"
OPT_ROOT="/opt/echo-os-vm"
VAR_ROOT="/var/lib/echo-os-vm"
ETC_ROOT="/etc/echo-os-vm"
PY_BIN="/home/runner/echo-os/.venv/bin/python"
PORT="18100"

if [[ ! -x "$PY_BIN" ]]; then
  echo "[echo-vm] ERROR: Python venv not found at $PY_BIN" >&2
  exit 1
fi

if [[ ! -f "$SRC_ROOT/apps/echo-os-desktop/dist/index.html" ]]; then
  echo "[echo-vm] ERROR: Built frontend dist missing at $SRC_ROOT/apps/echo-os-desktop/dist/index.html" >&2
  exit 1
fi

echo "[echo-vm] Linux kernel: $(uname -a)"
echo "[echo-vm] Staging backend & frontend dist onto ext4 ($OPT_ROOT)..."
mkdir -p "$OPT_ROOT" "$VAR_ROOT/data" "$VAR_ROOT/nas" "$ETC_ROOT"

rm -rf "$OPT_ROOT/packages" "$OPT_ROOT/frontend-dist" "$OPT_ROOT/extensions" "$OPT_ROOT/agents"
mkdir -p "$OPT_ROOT/packages" "$OPT_ROOT/frontend-dist"

tar -C "$SRC_ROOT" \
  --exclude='__pycache__' \
  --exclude='.pytest_cache' \
  --exclude='.ruff_cache' \
  --exclude='tests' \
  --exclude='*.pyc' \
  -cf - packages/echo-runtime packages/echo-appliance extensions agents config.example.yaml | tar -C "$OPT_ROOT" -xf -

tar -C "$SRC_ROOT/apps/echo-os-desktop/dist" -cf - . | tar -C "$OPT_ROOT/frontend-dist" -xf -

if [[ ! -f "$ETC_ROOT/config.yaml" ]]; then
  cp "$OPT_ROOT/config.example.yaml" "$ETC_ROOT/config.yaml"
fi

if [[ ! -f "$VAR_ROOT/nas/ECHO-VM-Welcome.md" ]]; then
  cat > "$VAR_ROOT/nas/ECHO-VM-Welcome.md" <<'EOF'
# ECHO OS · Linux VM 真实运行实例

欢迎来到运行在 Hyper-V Ubuntu 24.04 Linux 虚拟机中的 **ECHO OS** 真实环境！

- **内核与存储**: 原生 Linux ext4 (`/var/lib/echo-os-vm/nas`)
- **后端控制面**: FastAPI + `appliance.extension` + Agent Runtime
- **快捷测试**: 选中本文件按 `Space` 可触发 AI QuickLook 即时预览。
EOF
fi

if [[ ! -f "$VAR_ROOT/nas/demo-report.json" ]]; then
  cat > "$VAR_ROOT/nas/demo-report.json" <<'EOF'
{
  "environment": "linux-vm",
  "distro": "Ubuntu 24.04 LTS",
  "storage_root": "/var/lib/echo-os-vm/nas",
  "status": "ready"
}
EOF
fi

# Generate stable local JWT secret once inside VM so sessions survive restarts
if [[ ! -f "$ETC_ROOT/vm.env" ]]; then
  SECRET="$("$PY_BIN" -c 'import secrets; print(secrets.token_urlsafe(36))')"
  cat > "$ETC_ROOT/vm.env" <<EOF
ECHO_LOCAL_JWT_SECRET=$SECRET
EOF
  chmod 600 "$ETC_ROOT/vm.env"
fi

cat > /etc/systemd/system/echo-os-vm.service <<EOF
[Unit]
Description=ECHO OS Appliance Real Linux VM Runtime
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=root
WorkingDirectory=$OPT_ROOT
EnvironmentFile=$ETC_ROOT/vm.env
Environment=PYTHONPATH=$OPT_ROOT/packages/echo-runtime:$OPT_ROOT/packages/echo-appliance
Environment=PYTHONUNBUFFERED=1
Environment=PYTHONUTF8=1
Environment=ECHO_APPLIANCE=1
Environment=ECHO_APP_EXTENSIONS=appliance.extension
Environment=ECHO_REQUIRED_APP_EXTENSIONS=1
Environment=ECHO_WEBUI_DIST=$OPT_ROOT/frontend-dist
Environment=ECHO_DATA_DIR=$VAR_ROOT/data
Environment=ECHO_NAS_ROOT=$VAR_ROOT/nas
Environment=ECHO_CONFIG=$ETC_ROOT/config.yaml
Environment=ECHO_APPLIANCE_DEV_PASSWORDLESS=1
Environment=ECHO_APPLIANCE_TRUSTED_ORIGINS=http://localhost:$PORT,http://127.0.0.1:$PORT
ExecStart=$PY_BIN -m runtime serve --config $ETC_ROOT/config.yaml --host 127.0.0.1 --port $PORT
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable echo-os-vm.service >/dev/null 2>&1 || true
systemctl restart echo-os-vm.service

echo "[echo-vm] Waiting for http://127.0.0.1:$PORT/ inside VM..."
for i in $(seq 1 40); do
  if "$PY_BIN" -c "import urllib.request; r = urllib.request.urlopen('http://127.0.0.1:$PORT/', timeout=2); body = r.read(2000).decode('utf-8', 'ignore'); assert r.status == 200 and 'ECHO OS' in body" 2>/dev/null; then
    echo "[echo-vm] READY after ${i}s"
    break
  fi
  if [[ "$i" -eq 40 ]]; then
    echo "[echo-vm] FAILED to become ready within 40s" >&2
    journalctl -u echo-os-vm.service -n 60 --no-pager >&2 || true
    exit 1
  fi
  sleep 1
done

echo "[echo-vm] Service state: $(systemctl is-active echo-os-vm.service)"
echo "[echo-vm] VM IP(s): $(hostname -I)"
