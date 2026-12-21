"""Tests for bidirectional UDP device & ECHO OS host beacon discovery."""

from __future__ import annotations

import json
import time

from runtime.tentacle.discovery import DeviceDiscovery


def test_accepts_octopus_and_echo_beacons_with_unicast_reply() -> None:
    discovery = DeviceDiscovery()
    sent: list[tuple[bytes, tuple[str, int]]] = []

    class _DummyTransport:
        def sendto(self, data: bytes, addr: tuple[str, int]) -> None:
            sent.append((data, addr))

        def close(self) -> None:
            pass

    discovery.transport = _DummyTransport()  # type: ignore[assignment]
    discovery._ws_port = 8765
    discovery._host_name = "ECHO OS Studio"
    discovery._broadcast_host = True

    discovery.datagram_received(
        json.dumps(
            {
                "type": "octopus-beacon",
                "deviceId": "phone-1",
                "deviceName": "Find X8",
                "brand": "OPPO",
                "model": "Find X8",
            }
        ).encode("utf-8"),
        ("192.168.1.42", 9528),
    )
    discovery.datagram_received(
        json.dumps(
            {
                "type": "echo-beacon",
                "deviceId": "phone-2",
                "deviceName": "Pixel 9",
            }
        ).encode("utf-8"),
        ("10.0.0.18", 9528),
    )
    # Public IPs must be rejected.
    discovery.datagram_received(
        json.dumps({"type": "echo-beacon", "deviceId": "bad-public"}).encode("utf-8"),
        ("8.8.8.8", 9528),
    )

    snap = discovery.snapshot()
    assert snap["available"] is True
    assert snap["scanning"] is True
    assert {d["id"] for d in snap["devices"]} == {"phone-1", "phone-2"}
    by_id = {d["id"]: d for d in snap["devices"]}
    assert by_id["phone-1"]["brand"] == "OPPO"

    # Both valid private devices received a unicast echo-host-beacon reply.
    assert len(sent) == 2
    reply_payload = json.loads(sent[0][0].decode("utf-8"))
    assert reply_payload["type"] == "echo-host-beacon"
    assert reply_payload["wsPort"] == 8765
    assert reply_payload["hostName"] == "ECHO OS Studio"
    assert sent[0][1] == ("192.168.1.42", 9528)


def test_discovery_prunes_stale_devices_after_20s() -> None:
    discovery = DeviceDiscovery()
    discovery.devices["old-phone"] = {
        "id": "old-phone",
        "name": "Old",
        "platform": "android",
        "address": "192.168.1.10",
        "seen": time.monotonic() - 25.0,
    }
    snap = discovery.snapshot()
    assert snap["devices"] == []


def test_discovery_host_beacon_carries_http_role_and_remote() -> None:
    discovery = DeviceDiscovery()
    discovery._ws_port = 8765
    discovery._http_port = 8010
    discovery._host_name = "Study-PC"
    discovery._role = "echo-ai"
    discovery._remote_url = "https://nas.example.ts.net"

    payload = json.loads(discovery._build_host_beacon().decode("utf-8"))
    assert payload["type"] == "echo-host-beacon"
    assert payload["hostName"] == "Study-PC"
    assert payload["wsPort"] == 8765
    assert payload["httpPort"] == 8010
    assert payload["role"] == "echo-ai"
    assert payload["os"] == "ECHO AI"
    assert payload["remoteUrl"] == "https://nas.example.ts.net"
