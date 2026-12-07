#!/usr/bin/env python3
"""Zero-config WireGuard / Tailscale remote gateway and mobile/WebDAV entrypoint for Echo OS RK3588."""

from __future__ import annotations

import argparse
import ipaddress
import json
import os
from pathlib import Path
import re
import socket
import stat
import subprocess
import sys
import time
from typing import Any, Callable

SCHEMA = "echo.remote-access.v1"
_DNS_LABEL = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$")
_CLIENT_NAME_RE = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,31}$")


class GatewayError(RuntimeError):
    """Raised when remote gateway configuration or validation fails."""


def _parse_env_file(path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    if not path.is_file():
        return values
    for raw_line in path.read_text(encoding="utf-8", errors="replace").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = line.split("=", 1)
        values[key.strip()] = val.strip().strip('"').strip("'")
    return values


def _write_env_file(path: Path, updates: dict[str, str]) -> None:
    existing = _parse_env_file(path)
    existing.update(updates)
    path.parent.mkdir(parents=True, exist_ok=True)
    content = "".join(f"{k}={v}\n" for k, v in sorted(existing.items()))
    path.write_text(content, encoding="utf-8")
    if os.name == "posix":
        os.chmod(path, 0o600)


def validate_tailscale_hostname(hostname: str) -> str:
    """Validate and normalize a *.ts.net MagicDNS hostname."""
    cleaned = hostname.strip().rstrip(".").casefold()
    if (
        len(cleaned) > 253
        or cleaned == "ts.net"
        or not cleaned.endswith(".ts.net")
        or any(_DNS_LABEL.fullmatch(part) is None for part in cleaned.split("."))
    ):
        raise GatewayError("Tailscale hostname must be a valid *.ts.net DNS name")
    return cleaned


def generate_wg_keypair() -> tuple[str, str]:
    """Generate a WireGuard private/public keypair via wg(8)."""
    try:
        priv = subprocess.check_output(["wg", "genkey"], text=True).strip()
        pub = subprocess.check_output(["wg", "pubkey"], input=f"{priv}\n", text=True).strip()
    except (OSError, subprocess.CalledProcessError) as exc:
        raise GatewayError(f"Failed to invoke wg key generation: {exc}") from exc
    if not priv or not pub:
        raise GatewayError("wg key generation returned empty key")
    return priv, pub


def _discover_lan_ipv4s() -> list[str]:
    ips: list[str] = []
    seen: set[str] = set()
    try:
        hostname = socket.gethostname()
        for info in socket.getaddrinfo(hostname, None, socket.AF_INET):
            addr = info[4][0]
            if not addr.startswith("127.") and addr not in seen:
                seen.add(addr)
                ips.append(addr)
    except OSError:
        pass
    return sorted(ips)


def _probe_tailscale_cli() -> dict[str, Any]:
    try:
        out = subprocess.check_output(
            ["tailscale", "status", "--json"],
            stderr=subprocess.DEVNULL,
            text=True,
            timeout=3,
        )
        data = json.loads(out)
        backend_state = str(data.get("BackendState") or "")
        self_node = data.get("Self") or {}
        dns_name = str(self_node.get("DNSName") or "").rstrip(".")
        return {
            "installed": True,
            "running": backend_state == "Running",
            "backend_state": backend_state,
            "dns_name": dns_name or None,
        }
    except (OSError, subprocess.SubprocessError, ValueError):
        return {"installed": False, "running": False, "backend_state": None, "dns_name": None}


def collect_status(
    *,
    env_file: Path = Path("/etc/echo-os/remote-access.env"),
    wg_dir: Path = Path("/etc/wireguard"),
    sys_net_root: Path = Path("/sys/class/net"),
    broker_socket: Path = Path("/run/echo-storage-broker/broker.sock"),
    tailscale_probe: Callable[[], dict[str, Any]] = _probe_tailscale_cli,
    lan_ip_fn: Callable[[], list[str]] = _discover_lan_ipv4s,
    now_fn: Callable[[], float] = time.time,
) -> dict[str, Any]:
    """Inspect WireGuard, Tailscale, LAN PWA/WebDAV URLs, and storage broker readiness."""
    env_vals = _parse_env_file(env_file)
    configured_provider = env_vals.get("ECHO_REMOTE_ACCESS_PROVIDER", "").casefold()
    configured_url = env_vals.get("ECHO_REMOTE_ACCESS_URL") or None

    wg_conf = wg_dir / "wg0.conf"
    wg_operstate_path = sys_net_root / "wg0" / "operstate"
    wg_up = False
    if wg_operstate_path.is_file():
        state_val = wg_operstate_path.read_text(encoding="utf-8", errors="replace").strip().casefold()
        wg_up = state_val in {"up", "unknown"}

    ts_info = tailscale_probe()
    lan_ips = lan_ip_fn()
    lan_urls = [f"http://{ip}:8765" for ip in lan_ips]
    storage_broker_ready = broker_socket.exists()

    provider = "none"
    mode = "not-configured"
    configured = False
    available = False
    state = "not-configured"
    endpoint = configured_url
    protocol = "none"
    tailnet_only = False
    reason = "private network or relay is not configured"

    if configured_provider == "native-wireguard" or wg_conf.is_file():
        provider = "wireguard"
        mode = "native"
        configured = True
        available = wg_up
        state = "connected" if wg_up else "connecting"
        protocol = "wireguard"
        tailnet_only = False
        reason = (
            "Native WireGuard tunnel wg0 is active"
            if wg_up
            else "WireGuard configured; waiting for wg0 interface"
        )
    elif configured_provider == "native-tailscale" or ts_info.get("running"):
        provider = "tailscale"
        mode = "native"
        configured = True
        available = bool(ts_info.get("running"))
        state = "connected" if available else "connecting"
        if not endpoint and ts_info.get("dns_name"):
            endpoint = f"https://{ts_info['dns_name']}"
        protocol = "wireguard+https"
        tailnet_only = True
        reason = (
            "Native Tailscale Serve gateway is connected"
            if available
            else "Tailscale configured; waiting for connection"
        )

    primary_base = endpoint or (lan_urls[0] if lan_urls else "http://127.0.0.1:8765")
    mobile_pwa_url = f"{primary_base.rstrip('/')}/#/mobile"
    webdav_url = f"{primary_base.rstrip('/')}/webdav"

    return {
        "schema": SCHEMA,
        "provider": provider,
        "mode": mode,
        "configured": configured,
        "available": available,
        "state": state,
        "endpoint": endpoint,
        "lastCheckedAt": int(now_fn()),
        "transport": {
            "protocol": protocol,
            "encrypted": provider != "none",
            "tailnetOnly": tailnet_only,
        },
        "storageBrokerReady": storage_broker_ready,
        "lanUrls": lan_urls,
        "mobilePwaUrl": mobile_pwa_url,
        "webdavUrl": webdav_url,
        "wireguard": {
            "configured": wg_conf.is_file(),
            "interfaceUp": wg_up,
        },
        "tailscale": ts_info,
        "reason": reason,
    }


def init_wireguard(
    *,
    endpoint: str,
    client_name: str,
    out_dir: Path = Path("/etc/wireguard"),
    env_file: Path = Path("/etc/echo-os/remote-access.env"),
    server_cidr: str = "10.88.0.1/24",
    client_cidr: str = "10.88.0.2/32",
    listen_port: int = 51820,
    keygen: Callable[[], tuple[str, str]] = generate_wg_keypair,
    emit_qr: bool = False,
) -> dict[str, Any]:
    """Generate a split-tunnel WireGuard server + client config pair and env file."""
    if not endpoint.strip() or ":" not in endpoint:
        raise GatewayError("--endpoint must include host:port, e.g. mynas.example.com:51820")
    if not _CLIENT_NAME_RE.fullmatch(client_name):
        raise GatewayError(f"Invalid client name: {client_name!r}")
    server_iface = ipaddress.IPv4Interface(server_cidr)
    client_iface = ipaddress.IPv4Interface(client_cidr)

    srv_priv, srv_pub = keygen()
    cli_priv, cli_pub = keygen()

    out_dir.mkdir(parents=True, exist_ok=True)
    server_conf = out_dir / "wg0.conf"
    client_conf = out_dir / f"client-{client_name}.conf"

    server_body = (
        "[Interface]\n"
        f"Address = {server_iface}\n"
        f"ListenPort = {listen_port}\n"
        f"PrivateKey = {srv_priv}\n\n"
        f"[Peer]\n"
        f"# {client_name}\n"
        f"PublicKey = {cli_pub}\n"
        f"AllowedIPs = {client_iface.ip}/32\n"
    )
    client_body = (
        "[Interface]\n"
        f"Address = {client_iface}\n"
        f"PrivateKey = {cli_priv}\n\n"
        "[Peer]\n"
        f"PublicKey = {srv_pub}\n"
        f"Endpoint = {endpoint.strip()}\n"
        f"AllowedIPs = {server_iface.network}\n"
        "PersistentKeepalive = 25\n"
    )

    server_conf.write_text(server_body, encoding="utf-8")
    client_conf.write_text(client_body, encoding="utf-8")
    if os.name == "posix":
        os.chmod(server_conf, 0o600)
        os.chmod(client_conf, 0o600)

    vpn_url = f"http://{server_iface.ip}:8765"
    _write_env_file(
        env_file,
        {
            "ECHO_REMOTE_ACCESS_PROVIDER": "native-wireguard",
            "ECHO_REMOTE_ACCESS_URL": vpn_url,
        },
    )

    qr_rendered = False
    if emit_qr:
        subprocess.run(["qrencode", "-t", "ansiutf8"], input=client_body, text=True, check=False)
        qr_rendered = True

    return {
        "ok": True,
        "provider": "native-wireguard",
        "serverConfig": str(server_conf),
        "clientConfig": str(client_conf),
        "endpointUrl": vpn_url,
        "mobilePwaUrl": f"{vpn_url}/#/mobile",
        "webdavUrl": f"{vpn_url}/webdav",
        "qrRendered": qr_rendered,
    }


def enable_tailscale(
    *,
    hostname: str,
    authkey_file: Path | None = None,
    env_file: Path = Path("/etc/echo-os/remote-access.env"),
    dry_run: bool = False,
) -> dict[str, Any]:
    """Validate and configure native Tailscale Serve HTTPS access for Echo OS."""
    fqdn = validate_tailscale_hostname(hostname)
    authkey = None
    if authkey_file is not None:
        if not authkey_file.is_file() or authkey_file.is_symlink():
            raise GatewayError(f"Authkey file must be a regular non-symlink file: {authkey_file}")
        if os.name == "posix":
            mode = stat.S_IMODE(authkey_file.stat().st_mode)
            if mode not in {0o400, 0o600}:
                raise GatewayError(f"Authkey file must have 0400 or 0600 permissions, got {oct(mode)}")
        authkey = authkey_file.read_text(encoding="utf-8").strip()
        if not authkey.startswith("tskey-auth-") or len(authkey) < 20:
            raise GatewayError("Invalid Tailscale auth key format")

    url = f"https://{fqdn}"
    _write_env_file(
        env_file,
        {
            "ECHO_REMOTE_ACCESS_PROVIDER": "native-tailscale",
            "ECHO_REMOTE_ACCESS_URL": url,
        },
    )

    if not dry_run:
        up_cmd = ["tailscale", "up", f"--hostname={fqdn.split('.')[0]}"]
        if authkey is not None:
            up_cmd.append(f"--authkey={authkey}")
        subprocess.run(up_cmd, check=True)
        subprocess.run(["tailscale", "serve", "--bg", "http://127.0.0.1:8765"], check=True)

    return {
        "ok": True,
        "provider": "native-tailscale",
        "endpointUrl": url,
        "mobilePwaUrl": f"{url}/#/mobile",
        "webdavUrl": f"{url}/webdav",
        "dryRun": dry_run,
    }


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    """Parse CLI arguments."""
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)

    st = sub.add_parser("status", help="Emit remote-access + PWA + WebDAV status JSON")
    st.add_argument("--output", type=Path, help="Optional JSON file path")
    st.add_argument("--json", action="store_true")

    wg = sub.add_parser("init-wireguard", help="Generate split-tunnel WireGuard server + client config")
    wg.add_argument("--endpoint", required=True, help="Public DDNS or IP:port, e.g. home.ddns:51820")
    wg.add_argument("--client-name", default="phone", help="Client peer name")
    wg.add_argument("--out-dir", type=Path, default=Path("/etc/wireguard"))
    wg.add_argument("--env-file", type=Path, default=Path("/etc/echo-os/remote-access.env"))
    wg.add_argument("--server-ip", default="10.88.0.1/24")
    wg.add_argument("--client-ip", default="10.88.0.2/32")
    wg.add_argument("--qr", action="store_true", help="Print ANSI UTF-8 QR code for phone scan")

    ts = sub.add_parser("enable-tailscale", help="Configure native Tailscale Serve HTTPS access")
    ts.add_argument("--hostname", required=True, help="Full *.ts.net MagicDNS hostname")
    ts.add_argument("--authkey-file", type=Path)
    ts.add_argument("--env-file", type=Path, default=Path("/etc/echo-os/remote-access.env"))
    ts.add_argument("--dry-run", action="store_true")

    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    """CLI entrypoint."""
    args = parse_args(argv)
    try:
        if args.command == "status":
            report = collect_status()
            if args.output:
                args.output.parent.mkdir(parents=True, exist_ok=True)
                args.output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
            if args.json or not args.output:
                print(json.dumps(report, indent=2))
            return 0
        if args.command == "init-wireguard":
            res = init_wireguard(
                endpoint=args.endpoint,
                client_name=args.client_name,
                out_dir=args.out_dir,
                env_file=args.env_file,
                server_cidr=args.server_ip,
                client_cidr=args.client_ip,
                emit_qr=args.qr,
            )
            print(json.dumps(res, indent=2))
            return 0
        res = enable_tailscale(
            hostname=args.hostname,
            authkey_file=args.authkey_file,
            env_file=args.env_file,
            dry_run=args.dry_run,
        )
        print(json.dumps(res, indent=2))
        return 0
    except (GatewayError, ValueError, subprocess.CalledProcessError) as exc:
        print(json.dumps({"ok": False, "error": str(exc)}), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
