"""Tests for Organization SSH bindings: store CRUD, validation, RBAC, probe, and remote sync."""

from __future__ import annotations

import sqlite3
from contextlib import contextmanager
from pathlib import Path
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.sensing.gateway import _org_ssh_routes
from runtime.sensing.gateway.org_router import create_org_router
from runtime.sensing.gateway.remote_transport import BackendRegistry
from runtime.workspace.org_store import OrgStore


class _Principal:
    def __init__(self, actor_id: str, roles: set[str] | None = None) -> None:
        self.actor_id = actor_id
        self.tenant_id = "default"
        self.display_name = actor_id.title()
        self.roles = set(roles or set())


def test_org_ssh_store_crud_validation_default_and_cascade(tmp_path: Path) -> None:
    db = tmp_path / "org.db"
    store = OrgStore(db_path=db)

    with sqlite3.connect(db) as conn:
        tables = {
            row[0]
            for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")
        }
        assert "org_ssh_bindings" in tables

    org = store.create_organization(name="Infra Org", owner_id="alice")
    dept = store.create_department(org_id=org.id, name="Platform")
    chan = store.create_channel(org_id=org.id, name="ops", department_id=dept.id)

    with pytest.raises(ValueError, match="host"):
        store.create_org_ssh_binding(org.id, name="Bad", host="-oProxyCommand=evil")
    with pytest.raises(ValueError, match="username"):
        store.create_org_ssh_binding(
            org.id, name="BadUser", host="10.0.0.5", username="-root"
        )
    with pytest.raises(ValueError, match="port"):
        store.create_org_ssh_binding(
            org.id, name="BadPort", host="10.0.0.5", port=70000
        )

    b1 = store.create_org_ssh_binding(
        org.id,
        name="GPU Cluster",
        host="10.0.1.24",
        port=2222,
        username="deploy",
        workspace_path="/srv/work",
        department_id=dept.id,
        channel_id=chan.id,
        is_default=True,
        created_by="alice",
    )
    assert b1.is_default is True

    b2 = store.create_org_ssh_binding(
        org.id,
        name="Staging Host",
        host="staging.internal",
        username="ubuntu",
        is_default=True,
        created_by="alice",
    )
    items = {b.id: b for b in store.list_org_ssh_bindings(org.id)}
    assert items[b1.id].is_default is False
    assert items[b2.id].is_default is True

    # Delete department clears department_id & cascades channel deletion -> clears channel_id.
    assert store.delete_department(dept.id, org_id=org.id) is True
    refreshed = store.get_org_ssh_binding(org.id, b1.id)
    assert refreshed is not None
    assert refreshed.department_id is None
    assert refreshed.channel_id is None

    # Delete organization cascades all SSH bindings.
    assert store.delete_organization(org.id) is True
    assert store.list_org_ssh_bindings(org.id) == []


def test_org_ssh_router_rbac_probe_and_remote_sync(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    store = OrgStore(db_path=tmp_path / "org.db")
    chain_path = tmp_path / "org_audit.jsonl"
    reg_path = tmp_path / "remote_backends.json"

    def _fake_resolve(request: Any, *_a: Any, **_kw: Any) -> _Principal:
        actor = request.headers.get("X-Test-Actor") or "alice"
        return _Principal(actor)

    import runtime.safety.auth.principal as principal_mod

    monkeypatch.setattr(principal_mod, "resolve_principal", _fake_resolve)
    monkeypatch.setattr(
        _org_ssh_routes, "_remote_registry", lambda: BackendRegistry(reg_path)
    )

    probe_calls: list[tuple[str, str | None, int, str | None]] = []

    class _FakeSshBackend:
        def __init__(
            self,
            *,
            host: str,
            user: str | None = None,
            port: int = 22,
            identity_file: str | None = None,
            **_kw: Any,
        ) -> None:
            probe_calls.append((host, user, port, identity_file))

        @contextmanager
        def sandbox(self, _arm_id: str):
            class _Box:
                @staticmethod
                def run_command(_argv: list[str], **_kw: Any) -> dict[str, Any]:
                    return {"exit_code": 0, "stdout": "echo-ssh-ok\n", "stderr": ""}

            yield _Box()

    monkeypatch.setattr(_org_ssh_routes, "SshBackend", _FakeSshBackend)

    app = FastAPI()
    app.include_router(
        create_org_router(
            org_store=store,
            require_auth=False,
            audit_chain_path=str(chain_path),
            audit_chain_secret="test-org-ssh-secret",
        )
    )
    client = TestClient(app)

    org_id = client.post(
        "/api/orgs",
        json={"name": "Echo Infra", "owner_id": "alice"},
        headers={"X-Test-Actor": "alice"},
    ).json()["id"]
    client.post(
        f"/api/orgs/{org_id}/members",
        json={"member_id": "bob", "kind": "human", "role": "member"},
        headers={"X-Test-Actor": "alice"},
    )

    # Create binding as owner
    created = client.post(
        f"/api/orgs/{org_id}/ssh-bindings",
        json={
            "name": "Build Server",
            "host": "build.internal",
            "port": 2222,
            "username": "ci",
            "workspace_path": "/workspace",
            "echo_port": 18310,
            "is_default": True,
        },
        headers={"X-Test-Actor": "alice"},
    )
    assert created.status_code == 200
    bid = created.json()["binding"]["id"]

    # Non-member cannot read bindings (404)
    assert (
        client.get(
            f"/api/orgs/{org_id}/ssh-bindings", headers={"X-Test-Actor": "outsider"}
        ).status_code
        == 404
    )
    # Regular member can read, cannot mutate or probe
    list_res = client.get(
        f"/api/orgs/{org_id}/ssh-bindings", headers={"X-Test-Actor": "bob"}
    )
    assert list_res.status_code == 200
    assert len(list_res.json()["bindings"]) == 1
    assert (
        client.post(
            f"/api/orgs/{org_id}/ssh-bindings/{bid}/test",
            headers={"X-Test-Actor": "bob"},
        ).status_code
        == 403
    )

    # Admin probes connectivity -> persists health ok
    probe = client.post(
        f"/api/orgs/{org_id}/ssh-bindings/{bid}/test",
        headers={"X-Test-Actor": "alice"},
    )
    assert probe.status_code == 200
    assert probe.json()["ok"] is True
    assert probe.json()["binding"]["last_status"] == "ok"
    assert probe_calls == [("build.internal", "ci", 2222, None)]

    # Register binding to remote backends registry
    reg_res = client.post(
        f"/api/orgs/{org_id}/ssh-bindings/{bid}/register-remote",
        headers={"X-Test-Actor": "alice"},
    )
    assert reg_res.status_code == 200
    assert reg_res.json()["backend"]["name"] == "[Echo Infra] Build Server"
    assert reg_res.json()["backend"]["url"] == "http://127.0.0.1:18310"

    saved_backends = BackendRegistry(reg_path).list()
    assert len(saved_backends) == 1
    assert saved_backends[0].ssh is not None
    assert saved_backends[0].ssh.host == "build.internal"

    # Update & delete
    upd = client.patch(
        f"/api/orgs/{org_id}/ssh-bindings/{bid}",
        json={"name": "Build Server V2"},
        headers={"X-Test-Actor": "alice"},
    )
    assert upd.status_code == 200
    assert upd.json()["binding"]["name"] == "Build Server V2"

    deleted = client.delete(
        f"/api/orgs/{org_id}/ssh-bindings/{bid}",
        headers={"X-Test-Actor": "alice"},
    )
    assert deleted.status_code == 200

    audit_events = client.get(
        f"/api/orgs/{org_id}/audit?limit=20", headers={"X-Test-Actor": "alice"}
    ).json()["events"]
    kinds = {ev["event_type"] for ev in audit_events}
    assert {
        "org_ssh_create",
        "org_ssh_test",
        "org_ssh_register_remote",
        "org_ssh_update",
        "org_ssh_delete",
    }.issubset(kinds)
