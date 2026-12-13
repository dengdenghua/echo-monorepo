"""The packaged desktop only exposes a loopback, per-user handoff channel."""

from __future__ import annotations

import pytest
from appliance import agent_ui, native_extension
from fastapi import FastAPI
from fastapi.testclient import TestClient
from runtime.platform.extensions import AppExtensionContext
from runtime.safety.auth.identity import Identity, IdentityStore, encode_jwt_hs256

TV = "/api/appliance/tv-os"
HANDOFF = {"handoffId": "h1", "title": "Continue", "threadId": "thread1"}
SECRET = "test-only-native-tv-transport-signing-key"
LOOPBACK = ("127.0.0.1", 51123)


def headers(actor: str = "local:owner") -> dict[str, str]:
    token = encode_jwt_hs256(
        {"sub": actor, "iat": 0, "exp": 9_999_999_999, "iss": "echo-agent", "aud": "desktop"},
        secret=SECRET,
    )
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def desktop(tmp_path, monkeypatch):
    monkeypatch.setenv("ECHO_NATIVE_OS", "1")
    monkeypatch.setenv("ECHO_DESKTOP", "1")
    monkeypatch.setenv("ECHO_DATA_DIR", str(tmp_path))
    monkeypatch.delenv("ECHO_APPLIANCE", raising=False)
    monkeypatch.setattr(agent_ui, "mount_agent_ui", lambda app: True)
    identities = IdentityStore()
    for actor in ("local:owner", "local:other"):
        identities.add(Identity(actor, ("user",)))
    return AppExtensionContext(
        identity_store=identities,
        require_auth=True,
        jwt_secret=SECRET,
        jwt_issuer="echo-agent",
        jwt_audience="desktop",
    )


def create_app(context) -> FastAPI:
    app = FastAPI()
    native_extension.register_app(app, context)
    return app


def test_desktop_only_mounts_transport_routes(desktop):
    app = create_app(desktop)
    assert {
        (path.removeprefix(TV), method.upper())
        for path, operations in app.openapi()["paths"].items()
        if path.startswith(TV)
        for method in operations
    } == {
        ("/handoffs", "POST"),
        ("/commands/pending", "GET"),
        ("/commands/{command_id}/receipt", "GET"),
        ("/commands/{command_id}/receipt", "POST"),
        ("/events", "GET"),
    }
    with TestClient(app, client=LOOPBACK, headers=headers()) as owner:
        response = owner.post(f"{TV}/handoffs", json=HANDOFF)
        assert response.status_code == 200
        command = response.json()["command"]
        assert command["actor"] == "local:owner"
        receipt = f"{TV}/commands/{command['id']}/receipt"
        assert owner.get(f"{TV}/commands/pending").json()["commands"] == [command]
        assert "local:owner" in owner.get(f"{TV}/events?once=true").text
        with TestClient(app, client=("::1", 50123), headers=headers("local:other")) as other:
            assert other.get(f"{TV}/commands/pending").json()["commands"] == []
            assert other.get(receipt).status_code == other.post(receipt).status_code == 404
            assert "local:owner" not in other.get(f"{TV}/events?once=true").text
        assert owner.post(receipt).json()["received"] is True
        assert owner.get(f"{TV}/commands/pending").json()["commands"] == []


def test_transport_requires_local_registered_identity(desktop):
    app = create_app(desktop)
    with TestClient(app, client=LOOPBACK) as local:
        assert local.post(f"{TV}/handoffs", json=HANDOFF).status_code == 401
        assert local.get(f"{TV}/events?once=true", headers=headers("unknown")).status_code == 401
        desktop.identity_store.remove("local:owner")
        assert local.get(f"{TV}/commands/pending", headers=headers()).status_code == 401
    with TestClient(app, client=("192.0.2.4", 45678), headers=headers("local:other")) as remote:
        assert remote.post(f"{TV}/handoffs", json=HANDOFF).status_code == 403
        assert remote.get(f"{TV}/commands/pending").status_code == 403
        assert remote.get(f"{TV}/commands/a/receipt").status_code == 403
        assert remote.get(f"{TV}/events?once=true").status_code == 403


@pytest.mark.parametrize("flag", ("ECHO_NATIVE_OS", "ECHO_DESKTOP"))
def test_transport_requires_both_desktop_flags(desktop, monkeypatch, flag):
    monkeypatch.delenv(flag, raising=False)
    app = create_app(desktop)
    assert not any(path.startswith(TV) for path in app.openapi()["paths"])
