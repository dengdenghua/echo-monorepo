"""Tests for Organization full polish: updates, invites, blueprints, dept sync, and audit API."""

from __future__ import annotations

import json
import sqlite3
from pathlib import Path
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.sensing.gateway.org_router import create_org_router
from runtime.workspace.org_blueprints import apply_org_blueprint, list_org_blueprints
from runtime.workspace.org_store import OrgStore


class _Principal:
    def __init__(
        self, actor_id: str, display_name: str = "", roles: set[str] | None = None
    ) -> None:
        self.actor_id = actor_id
        self.tenant_id = "default"
        self.display_name = display_name or actor_id
        self.roles = set(roles or set())


def test_org_store_migration_updates_and_invites(tmp_path: Path) -> None:
    db = tmp_path / "org.db"
    store = OrgStore(db_path=db)

    # Verify v2 schema columns and org_invites table exist.
    with sqlite3.connect(db) as conn:
        cols = {row[1] for row in conn.execute("PRAGMA table_info(org_members)").fetchall()}
        assert {"department_id", "title"}.issubset(cols)
        tables = {
            row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")
        }
        assert "org_invites" in tables

    org = store.create_organization(name="Acme Labs", owner_id="alice")
    renamed_org = store.update_organization(org.id, name="Acme AI")
    assert renamed_org is not None
    assert renamed_org.name == "Acme AI"

    eng = store.create_department(org_id=org.id, name="Engineering")
    platform = store.create_department(org_id=org.id, name="Platform", parent_id=eng.id)

    # Reject hierarchy cycle (making eng a child of platform).
    with pytest.raises(ValueError, match="cycle"):
        store.update_department(eng.id, org_id=org.id, parent_id=platform.id)

    upd_dept = store.update_department(
        platform.id, org_id=org.id, name="Core Platform", parent_id=None
    )
    assert upd_dept is not None
    assert upd_dept.name == "Core Platform"
    assert upd_dept.parent_id is None

    # Member department + title persisted.
    agent_m = store.add_org_member(
        org.id,
        "engineer",
        kind="agent",
        role="member",
        display_name="Engineer",
        department_id=eng.id,
        title="全栈工程师",
    )
    assert agent_m.department_id == eng.id
    assert agent_m.title == "全栈工程师"

    # Channel update + delete department clears member department_id.
    ch = store.create_channel(org_id=org.id, name="general", department_id=eng.id)
    upd_ch = store.update_channel(ch.id, name="eng-core", department_id=upd_dept.id)
    assert upd_ch is not None
    assert upd_ch.name == "eng-core"
    assert upd_ch.department_id == upd_dept.id

    assert store.delete_department(eng.id, org_id=org.id) is True
    refreshed = {m.member_id: m for m in store.list_org_members(org.id)}
    assert refreshed["engineer"].department_id is None

    # Invites: create -> redeem -> usage limit -> revoke.
    inv = store.create_org_invite(
        org.id,
        created_by="alice",
        role="admin",
        department_id=upd_dept.id,
        max_uses=1,
        ttl_hours=24,
    )
    assert inv.token.startswith("org_inv_")
    joined_org, bob = store.redeem_org_invite(inv.token, member_id="bob", display_name="Bob")
    assert joined_org.id == org.id
    assert bob.role == "admin"
    assert bob.department_id == upd_dept.id

    with pytest.raises(ValueError, match="usage limit"):
        store.redeem_org_invite(inv.token, member_id="charlie")

    inv2 = store.create_org_invite(org.id, created_by="alice", role="member", max_uses=5)
    assert store.revoke_org_invite(org.id, inv2.token) is True
    with pytest.raises(ValueError, match="revoked"):
        store.redeem_org_invite(inv2.token, member_id="charlie")


def test_org_blueprints_and_idempotency(tmp_path: Path) -> None:
    store = OrgStore(db_path=tmp_path / "org.db")
    bps = list_org_blueprints()
    assert len(bps) >= 3

    org = store.create_organization(name="Solo Studio", owner_id="alice")
    first = apply_org_blueprint(store, org.id, "engineering_team", actor_id="alice")
    assert first["departments_created"] == 3
    assert first["channels_created"] == 3
    assert first["agents_added"] == 3

    second = apply_org_blueprint(store, org.id, "engineering_team", actor_id="alice")
    assert second["departments_created"] == 0
    assert second["channels_created"] == 0
    assert second["agents_added"] == 0


def test_org_router_full_polish_endpoints(tmp_path: Path, monkeypatch) -> None:
    store = OrgStore(db_path=tmp_path / "org.db")
    chain_path = tmp_path / "org_audit.jsonl"

    current = {"actor": "alice", "name": "Alice"}

    def _fake_resolve(request: Any, *_a: Any, **_kw: Any) -> _Principal:
        header_actor = request.headers.get("X-Test-Actor") or current["actor"]
        return _Principal(header_actor, header_actor.title())

    import runtime.safety.auth.principal as principal_mod

    monkeypatch.setattr(principal_mod, "resolve_principal", _fake_resolve)

    app = FastAPI()
    app.include_router(
        create_org_router(
            org_store=store,
            require_auth=False,
            audit_chain_path=str(chain_path),
            audit_chain_secret="test-org-audit-secret-hex",
        )
    )
    client = TestClient(app)

    bp_res = client.get("/api/orgs/blueprints")
    assert bp_res.status_code == 200
    assert len(bp_res.json()["blueprints"]) >= 3

    created = client.post("/api/orgs", json={"name": "Echo Corp", "owner_id": "alice"})
    assert created.status_code == 200
    org_id = created.json()["id"]

    assert (
        client.patch(f"/api/orgs/{org_id}", json={"name": "Echo Enterprise"}).json()["name"]
        == "Echo Enterprise"
    )

    dept = client.post(f"/api/orgs/{org_id}/departments", json={"name": "Product"}).json()
    assert (
        client.patch(
            f"/api/orgs/{org_id}/departments/{dept['id']}",
            json={"name": "Product & Design"},
        ).json()["name"]
        == "Product & Design"
    )

    client.post(
        f"/api/orgs/{org_id}/members",
        json={
            "member_id": "writer",
            "kind": "agent",
            "role": "member",
            "display_name": "Writer",
            "department_id": dept["id"],
            "title": "主笔策划",
        },
    )

    ch = client.post(
        f"/api/orgs/{org_id}/channels", json={"name": "launch", "department_id": dept["id"]}
    ).json()
    assert (
        client.patch(f"/api/channels/{ch['id']}", json={"name": "product-launch"}).json()["name"]
        == "product-launch"
    )

    synced = client.post(
        f"/api/channels/{ch['id']}/sync-department",
        json={"department_id": dept["id"], "role": "member"},
    )
    assert synced.status_code == 200
    assert "writer" in synced.json()["member_ids"]

    inv = client.post(
        f"/api/orgs/{org_id}/invites",
        json={"role": "member", "department_id": dept["id"], "max_uses": 3},
    )
    assert inv.status_code == 200
    token = inv.json()["invite"]["token"]

    joined = client.post(f"/api/orgs/invites/{token}/join", headers={"X-Test-Actor": "bob"})
    assert joined.status_code == 200
    assert joined.json()["member"]["department_id"] == dept["id"]

    audit = client.get(f"/api/orgs/{org_id}/audit")
    assert audit.status_code == 200
    body = json.loads(audit.text)
    assert body["integrity"]["ok"] is True
    event_types = {e["event_type"] for e in body["events"]}
    assert {
        "org_update",
        "org_department_update",
        "org_channel_update",
        "org_invite_create",
        "org_invite_redeem",
    }.issubset(event_types)
