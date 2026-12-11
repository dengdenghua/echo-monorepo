"""Tests for hotspot polish: allowlists, renewal, pre-upstream guard, cache & log rotation."""

from __future__ import annotations

import httpx
import pytest
from fastapi.testclient import TestClient

from runtime.sensing.gateway import _codex_hotspot_responses
from runtime.sensing.gateway.codex_hotspot import create_hotspot
from runtime.sensing.gateway.hotspot_local import rotate_service_log
from runtime.sensing.gateway.hotspot_store import HotspotStore
from tests.test_codex_hotspot import Auth, activate


def test_allowed_models_enforces_whitelist_without_charging_rejected_model(tmp_path):
    upstream_calls = 0

    def upstream(_):
        nonlocal upstream_calls
        upstream_calls += 1
        return httpx.Response(
            200,
            content=b'data: {"type":"response.completed","response":{}}\n\n',
            headers={"content-type": "text/event-stream"},
        )

    app = create_hotspot(tmp_path, auth=Auth(tmp_path), transport=httpx.MockTransport(upstream))
    with TestClient(app, base_url="http://127.0.0.1:8322") as client:
        grant, headers, owner = activate(
            client, tmp_path, max_requests=2, allowed_models=["gpt-5.4"]
        )
        assert grant["allowed_models"] == ["gpt-5.4"]
        denied = client.post(
            "/v1/responses",
            headers={**headers, "Idempotency-Key": "req-disallowed"},
            json={"model": "gpt-4.1", "input": "hi"},
        )
        assert denied.status_code == 403
        assert upstream_calls == 0

        # Rejected model neither consumed quota nor poisoned Idempotency-Key.
        status_before = client.get("/admin/status", headers=owner).json()["members"][0]
        assert status_before["used"] == 0
        assert status_before["allowed_models"] == ["gpt-5.4"]
        assert status_before["task_engine"] == "codex"

        allowed = client.post(
            "/v1/responses",
            headers={**headers, "Idempotency-Key": "req-disallowed"},
            json={"model": "gpt-5.4", "input": "hi"},
        )
        assert allowed.status_code == 200
        assert upstream_calls == 1


def test_extend_member_budget_and_update_models_via_patch(tmp_path):
    app = create_hotspot(tmp_path, auth=Auth(tmp_path))
    with TestClient(app, base_url="http://127.0.0.1:8322") as client:
        grant, _, owner = activate(client, tmp_path, hours=1, max_requests=5)
        before_expires = client.get("/admin/status", headers=owner).json()["members"][0]["expires"]
        patched = client.patch(
            f"/admin/members/{grant['id']}",
            headers=owner,
            json={"add_hours": 4, "add_requests": 25, "allowed_models": ["m1", "m2"]},
        )
        assert patched.status_code == 200, patched.text
        data = patched.json()
        assert data["max_requests"] == 30
        assert data["expires"] >= before_expires + 3.9 * 3600
        assert data["allowed_models"] == ["m1", "m2"]


def test_pre_upstream_auth_failure_does_not_spend_quota_or_poison_idempotency(tmp_path):
    class FlakyAuth(Auth):
        fail = False

        async def refresh(self, **kwargs):
            if self.fail:
                raise RuntimeError("请先登录本机 Codex")

    auth = FlakyAuth(tmp_path)

    def upstream(_):
        return httpx.Response(
            200,
            content=b'data: {"type":"response.completed","response":{}}\n\n',
            headers={"content-type": "text/event-stream"},
        )

    app = create_hotspot(tmp_path, auth=auth, transport=httpx.MockTransport(upstream))
    with TestClient(app, base_url="http://127.0.0.1:8322") as client:
        _, headers, owner = activate(client, tmp_path, max_requests=1)
        auth.fail = True
        req_headers = {**headers, "Idempotency-Key": "retry-after-local-auth"}
        first = client.post(
            "/v1/responses", headers=req_headers, json={"model": "m", "input": "hi"}
        )
        assert first.status_code == 409
        assert client.get("/admin/status", headers=owner).json()["members"][0]["used"] == 0

        auth.fail = False
        second = client.post(
            "/v1/responses", headers=req_headers, json={"model": "m", "input": "hi"}
        )
        assert second.status_code == 200
        assert client.get("/admin/status", headers=owner).json()["members"][0]["used"] == 1


def test_revoke_prunes_mounted_member_route(tmp_path):
    app = create_hotspot(tmp_path, auth=Auth(tmp_path))
    with TestClient(app, base_url="http://127.0.0.1:8322") as client:
        grant, _, owner = activate(client, tmp_path)
        mount_path = f"/members/{grant['id']}"
        assert any(getattr(r, "path", None) == mount_path for r in app.router.routes)
        assert client.delete(f"/admin/members/{grant['id']}", headers=owner).status_code == 200
        assert not any(getattr(r, "path", None) == mount_path for r in app.router.routes)


@pytest.mark.asyncio
async def test_model_list_cache_avoids_repeated_cli_spawns(tmp_path, monkeypatch):
    calls = 0

    class FakeClient:
        def __init__(self, *_a, **_kw):
            pass

        async def __aenter__(self):
            nonlocal calls
            calls += 1
            return self

        async def __aexit__(self, *_a):
            return None

        async def list_models(self):
            return {"data": [{"model": "gpt-5.4"}, {"model": "gpt-5.4-mini"}]}

    from runtime.execution.codex_backend import client as client_mod
    from runtime.execution.codex_backend import command as cmd_mod

    monkeypatch.setattr(client_mod, "CodexAppServerClient", FakeClient)
    monkeypatch.setattr(cmd_mod, "resolve_codex_app_server_command", lambda: ["codex"])

    cache = _codex_hotspot_responses.ModelListCache(ttl_seconds=30.0)
    auth = Auth(tmp_path)
    first = await cache.get_envelope(auth)
    second = await cache.get_envelope(auth)
    assert first == second
    assert [row["id"] for row in first["data"]] == ["gpt-5.4", "gpt-5.4-mini"]
    assert calls == 1


def test_store_single_query_active_and_log_rotation(tmp_path):
    store = HotspotStore(tmp_path)
    member = store.invite("dev")
    assert store.active(member["id"]) is False
    store.set_enabled(True)
    assert store.active(member["id"]) is True

    log_path = tmp_path / "service.log"
    log_path.write_bytes(b"x" * 128)
    rotate_service_log(log_path, max_bytes=64)
    assert not log_path.exists()
    assert (tmp_path / "service.log.1").read_bytes() == b"x" * 128
