"""Unit tests for packaging/rk3588/echo-remote-gateway.py."""

from __future__ import annotations

import importlib.util
import json
from pathlib import Path
import sys

import pytest

MODULE_PATH = Path(__file__).with_name("echo-remote-gateway.py")
SPEC = importlib.util.spec_from_file_location("echo_remote_gateway", MODULE_PATH)
assert SPEC and SPEC.loader
gw_mod = importlib.util.module_from_spec(SPEC)
sys.modules["echo_remote_gateway"] = gw_mod
SPEC.loader.exec_module(gw_mod)


def test_init_wireguard_generates_server_client_configs_and_env(tmp_path: Path) -> None:
    wg_dir = tmp_path / "wireguard"
    env_file = tmp_path / "echo-os/remote-access.env"
    keys = iter([("SRV_PRIV", "SRV_PUB"), ("CLI_PRIV", "CLI_PUB")])

    res = gw_mod.init_wireguard(
        endpoint="home.example.org:51820",
        client_name="iphone",
        out_dir=wg_dir,
        env_file=env_file,
        keygen=lambda: next(keys),
    )

    assert res["ok"] is True
    assert res["provider"] == "native-wireguard"
    assert res["endpointUrl"] == "http://10.88.0.1:8765"
    assert res["mobilePwaUrl"] == "http://10.88.0.1:8765/#/mobile"
    assert res["webdavUrl"] == "http://10.88.0.1:8765/webdav"

    wg0 = (wg_dir / "wg0.conf").read_text(encoding="utf-8")
    cli = (wg_dir / "client-iphone.conf").read_text(encoding="utf-8")
    env_txt = env_file.read_text(encoding="utf-8")

    assert "PrivateKey = SRV_PRIV" in wg0
    assert "PublicKey = CLI_PUB" in wg0
    assert "PrivateKey = CLI_PRIV" in cli
    assert "PublicKey = SRV_PUB" in cli
    assert "Endpoint = home.example.org:51820" in cli
    assert "ECHO_REMOTE_ACCESS_PROVIDER=native-wireguard" in env_txt
    assert "ECHO_REMOTE_ACCESS_URL=http://10.88.0.1:8765" in env_txt


def test_enable_tailscale_dry_run_validates_hostname_and_authkey(tmp_path: Path) -> None:
    env_file = tmp_path / "echo-os/remote-access.env"
    key_file = tmp_path / "ts.key"
    key_file.write_text("tskey-auth-k1234567890-abcdef\n", encoding="utf-8")
    key_file.chmod(0o644)
    with pytest.raises(gw_mod.GatewayError, match="permissions"):
        gw_mod.enable_tailscale(
            hostname="NAS-RK3588.tailnet.ts.net",
            authkey_file=key_file,
            env_file=env_file,
            dry_run=True,
        )
    key_file.chmod(0o600)

    res = gw_mod.enable_tailscale(
        hostname="NAS-RK3588.tailnet.ts.net",
        authkey_file=key_file,
        env_file=env_file,
        dry_run=True,
    )

    assert res["ok"] is True
    assert res["endpointUrl"] == "https://nas-rk3588.tailnet.ts.net"
    assert res["mobilePwaUrl"] == "https://nas-rk3588.tailnet.ts.net/#/mobile"
    assert res["webdavUrl"] == "https://nas-rk3588.tailnet.ts.net/webdav"

    with pytest.raises(gw_mod.GatewayError, match="ts.net"):
        gw_mod.enable_tailscale(hostname="bad.example.com", env_file=env_file, dry_run=True)


def test_collect_status_projects_wireguard_and_lan_urls(tmp_path: Path) -> None:
    wg_dir = tmp_path / "wireguard"
    wg_dir.mkdir(parents=True)
    (wg_dir / "wg0.conf").write_text("[Interface]\n", encoding="utf-8")

    sys_net = tmp_path / "sys/class/net"
    (sys_net / "wg0").mkdir(parents=True)
    (sys_net / "wg0/operstate").write_text("unknown\n", encoding="utf-8")

    env_file = tmp_path / "remote-access.env"
    env_file.write_text(
        "ECHO_REMOTE_ACCESS_PROVIDER=native-wireguard\n"
        "ECHO_REMOTE_ACCESS_URL=http://10.88.0.1:8765\n",
        encoding="utf-8",
    )

    broker_sock = tmp_path / "broker.sock"
    broker_sock.write_text("", encoding="utf-8")

    status = gw_mod.collect_status(
        env_file=env_file,
        wg_dir=wg_dir,
        sys_net_root=sys_net,
        broker_socket=broker_sock,
        tailscale_probe=lambda: {"installed": False, "running": False, "backend_state": None, "dns_name": None},
        lan_ip_fn=lambda: ["192.168.1.88"],
        now_fn=lambda: 12345.0,
    )

    assert status["provider"] == "wireguard"
    assert status["mode"] == "native"
    assert status["available"] is True
    assert status["state"] == "connected"
    assert status["storageBrokerReady"] is True
    assert status["lanUrls"] == ["http://192.168.1.88:8765"]
    assert status["mobilePwaUrl"] == "http://10.88.0.1:8765/#/mobile"
    serialized = json.dumps(status)
    assert "PrivateKey" not in serialized
