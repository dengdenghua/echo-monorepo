"""Tests for portable Echo Identity store, multi-space model, and HTTP router."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.identity import (
    PORTABLE_IDENTITY_SCHEMA,
    EchoIdentityStore,
    is_membership_active,
)
from runtime.sensing.gateway.echo_identity_router import create_echo_identity_router


def test_single_person_multi_space_and_portable_export_import(tmp_path: Path) -> None:
    store_a = EchoIdentityStore(tmp_path / "station_a.db")
    founder = store_a.upsert_person(
        person_id="person_denghua",
        display_name="Denghua",
        handle="denghua",
        role_type="adult",
    )
    personal = store_a.create_space(
        space_id="space_personal",
        name="Personal",
        kind="personal",
        owner_person_id=founder.person_id,
    )
    household = store_a.create_space(
        space_id="space_home",
        name="Home",
        kind="household",
        owner_person_id=founder.person_id,
    )
    org = store_a.create_space(
        space_id="space_guangyu",
        name="Guangyu Optics",
        kind="organization",
        owner_person_id=founder.person_id,
    )
    collab = store_a.create_space(
        space_id="space_collab",
        name="Project X",
        kind="collaboration",
        owner_person_id="person_partner",
    )
    expired_at = (datetime.now(UTC) - timedelta(hours=1)).isoformat()
    active_until = (datetime.now(UTC) + timedelta(days=7)).isoformat()
    store_a.set_membership(
        space_id=collab.space_id,
        person_id=founder.person_id,
        role="collaborator",
        expires_at=active_until,
    )
    expired_space = store_a.create_space(
        space_id="space_expired",
        name="Expired Guest",
        kind="collaboration",
        owner_person_id="person_other",
    )
    expired_membership = store_a.set_membership(
        space_id=expired_space.space_id,
        person_id=founder.person_id,
        role="guest",
        expires_at=expired_at,
    )
    assert not is_membership_active(expired_membership)

    store_a.bind_identity(
        person_id=founder.person_id,
        binding_type="mobile_device",
        external_id="iphone-16-pro",
        label="Denghua iPhone",
    )
    store_a.bind_identity(
        person_id=founder.person_id,
        binding_type="nas_account",
        external_id="denghua_nas",
        issuer="station-a",
    )

    ctx = store_a.build_context(founder.person_id)
    assert {personal.space_id, household.space_id, org.space_id, collab.space_id} == ctx.active_space_ids
    assert expired_space.space_id not in ctx.active_space_ids
    assert ctx.is_admin is True

    viewer = ctx.to_memory_viewer(surface="big_screen", purpose="ai_reasoning")
    assert viewer.person_id == founder.person_id
    assert viewer.surface == "big_screen"
    assert viewer.purpose == "ai_reasoning"
    assert household.space_id in viewer.space_ids

    # Export from Station A and import into a fresh NAS-free store B.
    bundle = store_a.export_portable_identity(founder.person_id)
    assert bundle["schema"] == PORTABLE_IDENTITY_SCHEMA

    store_b = EchoIdentityStore(tmp_path / "laptop_no_nas.db")
    imported = store_b.import_portable_identity(bundle)
    assert imported.person.person_id == founder.person_id
    assert imported.person.display_name == "Denghua"
    assert household.space_id in imported.active_space_ids
    assert org.space_id in imported.active_space_ids
    assert len(imported.bindings) == 2

    # Revoking a binding removes it from active resolution.
    assert store_b.revoke_binding(binding_type="nas_account", external_id="denghua_nas", issuer="station-a")
    assert store_b.find_binding(binding_type="nas_account", external_id="denghua_nas", issuer="station-a") is None


def test_identity_validation_rejects_invalid_enums(tmp_path: Path) -> None:
    store = EchoIdentityStore(tmp_path / "val.db")
    with pytest.raises(ValueError):
        store.upsert_person(display_name="Bad", role_type="alien")
    with pytest.raises(ValueError):
        store.create_space(name="Bad", kind="planet", owner_person_id="p1")
    with pytest.raises(ValueError):
        store.bind_identity(person_id="p1", binding_type="fax_machine", external_id="123")


def test_echo_identity_router_endpoints(tmp_path: Path) -> None:
    store = EchoIdentityStore(tmp_path / "api.db")
    app = FastAPI()
    app.include_router(create_echo_identity_router(echo_identity_store=store))
    client = TestClient(app)

    me_resp = client.get("/api/identity/me")
    assert me_resp.status_code == 200
    me_id = me_resp.json()["person"]["person_id"]

    p_resp = client.post(
        "/api/identity/persons",
        json={"person_id": "person_kid", "display_name": "Kid", "role_type": "child"},
    )
    assert p_resp.status_code == 200
    assert p_resp.json()["role_type"] == "child"

    s_resp = client.post(
        "/api/identity/spaces",
        json={"space_id": "space_family", "name": "Family", "kind": "household"},
    )
    assert s_resp.status_code == 200

    m_resp = client.post(
        "/api/identity/spaces/space_family/members",
        json={"person_id": "person_kid", "role": "child", "guardian_person_id": me_id},
    )
    assert m_resp.status_code == 200
    assert m_resp.json()["guardian_person_id"] == me_id

    b_resp = client.post(
        "/api/identity/bindings",
        json={"binding_type": "tv_profile", "external_id": "owner", "label": "Living Room TV"},
    )
    assert b_resp.status_code == 200

    exp_resp = client.get("/api/identity/me/export")
    assert exp_resp.status_code == 200
    bundle = exp_resp.json()
    assert bundle["schema"] == PORTABLE_IDENTITY_SCHEMA

    imp_resp = client.post("/api/identity/import", json=bundle)
    assert imp_resp.status_code == 200
    assert imp_resp.json()["person"]["person_id"] == me_id

    del_m = client.delete("/api/identity/spaces/space_family/members/person_kid")
    assert del_m.status_code == 200
    assert del_m.json()["removed"] is True

    del_b = client.delete(
        "/api/identity/bindings",
        params={"binding_type": "tv_profile", "external_id": "owner"},
    )
    assert del_b.status_code == 200
    assert del_b.json()["revoked"] is True

    assert client.get("/api/identity/persons").json()["count"] >= 2
    assert client.get("/api/identity/spaces").json()["count"] >= 2
