"""Tests for Workstream 5: HA/CEC device control state readback verification and retry recovery."""

from __future__ import annotations

import asyncio
from pathlib import Path
import subprocess

import httpx
from fastapi import FastAPI
from fastapi.testclient import TestClient

from appliance.tv_os import TVOSService, create_tv_os_router
from appliance.tv_os.device_control_verify import verify_cec_action_with_readback
from appliance.tv_os.home_assistant import execute_scene_webhooks_and_ha


class _StubAuth:
    def dependency(self):
        async def _dep() -> str:
            return "local:admin"

        return _dep

    def operator_dependency(self):
        async def _dep() -> str:
            return "local:admin"

        return _dep


def test_ha_action_readback_verifies_converged_state_and_reports_partial_failure(tmp_path: Path) -> None:
    service = TVOSService(tmp_path)
    service.update_ha_config(ha_url="http://192.168.1.50:8123", ha_token="ha-secret")
    service.update_scene(
        "cinema",
        ha_actions=[
            {"domain": "light", "service": "turn_off", "entity_id": "light.main"},
            {"domain": "cover", "service": "close_cover", "entity_id": "cover.curtain"},
        ],
    )

    state_map = {"light.main": "on", "cover.curtain": "open"}
    post_counts = {"light.main": 0, "cover.curtain": 0}
    curtain_recovered = {"value": False}

    def _handler(req: httpx.Request) -> httpx.Response:
        if req.url.path == "/api/services/light/turn_off":
            post_counts["light.main"] += 1
            state_map["light.main"] = "off"
            return httpx.Response(200, json=[])
        if req.url.path == "/api/services/cover/close_cover":
            post_counts["cover.curtain"] += 1
            if curtain_recovered["value"]:
                state_map["cover.curtain"] = "closed"
            return httpx.Response(200, json=[])
        if req.url.path.startswith("/api/states/"):
            entity = req.url.path.split("/api/states/", 1)[1]
            if entity in state_map:
                return httpx.Response(200, json={"entity_id": entity, "state": state_map[entity]})
        return httpx.Response(404)

    async def _run() -> None:
        async with httpx.AsyncClient(transport=httpx.MockTransport(_handler)) as client:
            # First run: light verifies off, curtain stays open -> partial_failure
            res = await service.trigger_scene("cinema", client=client)
            assert res["ok"] is False
            assert res["verified"] is False
            assert res["partial_failure"] is True
            ha = res["home_assistant"]
            assert ha["verified_count"] == 1
            assert ha["failed_count"] == 1
            assert len(ha["failed_actions"]) == 1
            assert ha["failed_actions"][0]["entity_id"] == "cover.curtain"
            assert post_counts["light.main"] == 1
            assert post_counts["cover.curtain"] == 3  # 1 initial + 2 retries

            # Recovery: curtain now closes cleanly, retry runs ONLY failed action
            curtain_recovered["value"] = True
            retried = await service.retry_scene_failed_actions("cinema", client=client)
            assert retried["ok"] is True
            assert retried["verified"] is True
            assert retried["retried"] is True
            assert retried["home_assistant"]["verified_count"] == 1
            assert post_counts["light.main"] == 1  # untouched!

    asyncio.run(_run())


def test_ha_action_readback_handles_unavailable_device_truthfully() -> None:
    def _handler(req: httpx.Request) -> httpx.Response:
        if req.url.path.startswith("/api/services/"):
            return httpx.Response(200, json=[])
        if req.url.path == "/api/states/light.offline":
            return httpx.Response(200, json={"entity_id": "light.offline", "state": "unavailable"})
        return httpx.Response(404)

    async def _run() -> None:
        async with httpx.AsyncClient(transport=httpx.MockTransport(_handler)) as client:
            _, ha = await execute_scene_webhooks_and_ha(
                raw_url="",
                method="POST",
                token="",
                body={},
                ha_actions=[{"domain": "light", "service": "turn_on", "entity_id": "light.offline"}],
                ha_url="http://192.168.1.50:8123",
                ha_token="tok",
                client=client,
                max_retries=1,
                readback_timeout_s=0.05,
                poll_interval_s=0.01,
            )
            assert ha["ok"] is False
            assert ha["verified_count"] == 0
            assert ha["failed_count"] == 1
            assert ha["action_results"][0]["status"] == "device_unavailable"

    asyncio.run(_run())


def test_cec_action_readback_verifies_power_state_and_route(tmp_path: Path, monkeypatch) -> None:
    calls: list[str] = []

    def _fake_run(*_a, **kw):
        cmd = kw.get("input", "").strip()
        calls.append(cmd)
        if cmd == "pow 0":
            # First probe still standby, second probe reports on
            if calls.count("pow 0") == 1:
                return subprocess.CompletedProcess([], 0, stdout="power status: standby\n", stderr="")
            return subprocess.CompletedProcess([], 0, stdout="power status: on\n", stderr="")
        return subprocess.CompletedProcess([], 0, stdout="", stderr="")

    res = verify_cec_action_with_readback(
        "power_on",
        cec_client_path="/usr/bin/cec-client",
        run_fn=_fake_run,
        max_retries=1,
    )
    assert res["ok"] is True
    assert res["verified"] is True
    assert res["observed_state"] == "on"
    assert res["attempts"] == 2

    service = TVOSService(tmp_path)
    monkeypatch.setattr("appliance.tv_os.service.shutil.which", lambda _name: None)
    app = FastAPI()
    app.include_router(create_tv_os_router(service=service, authenticator=_StubAuth()))
    client = TestClient(app)
    api_res = client.post("/api/appliance/tv-os/devices/cec", json={"action": "power_on"})
    assert api_res.status_code == 200
    assert api_res.json()["ok"] is False
    assert api_res.json()["verified"] is False
