"""Tests for Organization Enterprise Cloud Drive: shared/dept/channel files, mounts, ACL & audit."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.sensing.gateway import _org_drive_routes
from runtime.sensing.gateway.org_router import create_org_router
from runtime.workspace.org_drive_store import OrgDriveStore, sanitize_drive_rel_path
from runtime.workspace.org_store import OrgStore


class _Principal:
    def __init__(self, actor_id: str, roles: set[str] | None = None) -> None:
        self.actor_id = actor_id
        self.tenant_id = "default"
        self.display_name = actor_id.title()
        self.roles = set(roles or set())


def test_sanitize_drive_rel_path_blocks_traversal() -> None:
    assert sanitize_drive_rel_path("/shared/docs/q1.pdf") == "shared/docs/q1.pdf"
    assert sanitize_drive_rel_path(r"reports\2026\summary.md") == "reports/2026/summary.md"
    for bad in ("../secret", "a/../../etc/passwd", "C:\\Windows\\win.ini", "a\x00b"):
        with pytest.raises(ValueError):
            sanitize_drive_rel_path(bad)


def test_org_drive_mount_encryption_and_redaction(tmp_path: Path) -> None:
    dstore = OrgDriveStore(
        db_path=tmp_path / "org_drive.db",
        drive_root=tmp_path / "org_drive",
    )
    mount = dstore.create_mount(
        "org-1",
        name="Aliyun OSS",
        mount_type="s3",
        mount_target="s3://corp-bucket/docs",
        mount_options={
            "access_key": "AKID123",
            "secret_key": "SUPER-SECRET-KEY",
            "endpoint_url": "https://oss-cn-hangzhou.aliyuncs.com",
        },
        created_by="alice",
    )
    assert mount.mount_options["secret_key"] == "SUPER-SECRET-KEY"
    pub = mount.to_public_dict()
    assert pub["mount_options"]["secret_key"] is None
    assert "secret_key" in pub["secrets_set"]


def test_org_drive_routes_files_acl_mounts_and_audit(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    store = OrgStore(db_path=tmp_path / "org.db")
    chain_path = tmp_path / "org_audit.jsonl"

    def _fake_resolve(request: Any, *_a: Any, **_kw: Any) -> _Principal:
        actor = request.headers.get("X-Test-Actor") or "alice"
        return _Principal(actor)

    import runtime.safety.auth.principal as principal_mod

    monkeypatch.setattr(principal_mod, "resolve_principal", _fake_resolve)

    app = FastAPI()
    app.include_router(
        create_org_router(
            org_store=store,
            require_auth=False,
            audit_chain_path=str(chain_path),
            audit_chain_secret="test-org-drive-secret",
        )
    )
    client = TestClient(app)

    org_id = client.post(
        "/api/orgs",
        json={"name": "Cloud Corp", "owner_id": "alice"},
        headers={"X-Test-Actor": "alice"},
    ).json()["id"]
    dept_id = client.post(
        f"/api/orgs/{org_id}/departments",
        json={"name": "Product"},
        headers={"X-Test-Actor": "alice"},
    ).json()["id"]
    chan_id = client.post(
        f"/api/orgs/{org_id}/channels",
        json={"name": "release-war-room", "department_id": dept_id},
        headers={"X-Test-Actor": "alice"},
    ).json()["id"]

    # Add bob (member, not in channel) and carol (viewer, in channel)
    client.post(
        f"/api/orgs/{org_id}/members",
        json={"member_id": "bob", "kind": "human", "role": "member"},
        headers={"X-Test-Actor": "alice"},
    )
    client.post(
        f"/api/orgs/{org_id}/members",
        json={"member_id": "carol", "kind": "human", "role": "viewer"},
        headers={"X-Test-Actor": "alice"},
    )
    client.post(
        f"/api/channels/{chan_id}/members",
        json={"member_id": "carol", "role": "viewer"},
        headers={"X-Test-Actor": "alice"},
    )

    # Create folder & upload file into company shared drive
    mk = client.post(
        f"/api/orgs/{org_id}/drive/folders",
        json={"drive_id": "builtin", "space": "shared", "path": "specs"},
        headers={"X-Test-Actor": "alice"},
    )
    assert mk.status_code == 200

    up = client.post(
        f"/api/orgs/{org_id}/drive/upload",
        data={"drive_id": "builtin", "space": "shared", "path": "specs"},
        files={"file": ("roadmap.md", b"# Q3 Roadmap\nLaunch Org Drive\n", "text/markdown")},
        headers={"X-Test-Actor": "alice"},
    )
    assert up.status_code == 200

    # Bob uploads own file -> can delete own file, cannot delete Alice's file
    up_bob = client.post(
        f"/api/orgs/{org_id}/drive/upload",
        data={"drive_id": "builtin", "space": "shared", "path": "specs"},
        files={"file": ("bob-notes.txt", b"hello", "text/plain")},
        headers={"X-Test-Actor": "bob"},
    )
    assert up_bob.status_code == 200
    assert (
        client.delete(
            f"/api/orgs/{org_id}/drive/files",
            params={"drive_id": "builtin", "space": "shared", "path": "specs/roadmap.md"},
            headers={"X-Test-Actor": "bob"},
        ).status_code
        == 403
    )

    # Search works recursively from root
    search = client.get(
        f"/api/orgs/{org_id}/drive/files",
        params={"drive_id": "builtin", "space": "shared", "q": "roadmap"},
        headers={"X-Test-Actor": "bob"},
    )
    assert search.status_code == 200
    assert [e["path"] for e in search.json()["entries"]] == ["specs/roadmap.md"]
    assert search.json()["entries"][0]["uploaded_by"] == "alice"

    # Download works
    dl = client.get(
        f"/api/orgs/{org_id}/drive/download",
        params={"drive_id": "builtin", "space": "shared", "path": "specs/roadmap.md"},
        headers={"X-Test-Actor": "bob"},
    )
    assert dl.status_code == 200
    assert b"Launch Org Drive" in dl.content

    # Path traversal rejected
    assert (
        client.get(
            f"/api/orgs/{org_id}/drive/download",
            params={"drive_id": "builtin", "space": "shared", "path": "../secret"},
            headers={"X-Test-Actor": "alice"},
        ).status_code
        == 400
    )

    # Viewer cannot upload; non-channel-member bob cannot read channel files
    assert (
        client.post(
            f"/api/orgs/{org_id}/drive/upload",
            data={"drive_id": "builtin", "space": "shared", "path": ""},
            files={"file": ("x.txt", b"1", "text/plain")},
            headers={"X-Test-Actor": "carol"},
        ).status_code
        == 403
    )
    assert (
        client.get(
            f"/api/orgs/{org_id}/drive/files",
            params={"drive_id": "builtin", "space": "channel", "scope_id": chan_id},
            headers={"X-Test-Actor": "bob"},
        ).status_code
        == 403
    )

    # Channel upload & read by alice + read by carol
    up_ch = client.post(
        f"/api/orgs/{org_id}/drive/upload",
        data={"drive_id": "builtin", "space": "channel", "scope_id": chan_id, "path": ""},
        files={"file": ("meeting.txt", b"notes", "text/plain")},
        headers={"X-Test-Actor": "alice"},
    )
    assert up_ch.status_code == 200
    assert (
        client.get(
            f"/api/orgs/{org_id}/drive/files",
            params={"drive_id": "builtin", "space": "channel", "scope_id": chan_id},
            headers={"X-Test-Actor": "carol"},
        ).json()["entries"][0]["name"]
        == "meeting.txt"
    )

    # External mount CRUD + test_connection + secret redaction
    class _FakeMountRegistry:
        def invalidate(self, _key: str) -> None:
            return None

        def get_or_create(self, *_a: Any, **_kw: Any) -> Any:
            class _Backend:
                async def test_connection(self) -> bool:
                    return True

            return _Backend()

    monkeypatch.setattr(_org_drive_routes, "default_registry", _FakeMountRegistry())

    mnt = client.post(
        f"/api/orgs/{org_id}/drive/mounts",
        json={
            "name": "Company WebDAV",
            "mount_type": "webdav",
            "mount_target": "https://pan.example.com/dav",
            "mount_options": {"username": "ops", "password": "secret-password"},
            "scope": "shared",
        },
        headers={"X-Test-Actor": "alice"},
    )
    assert mnt.status_code == 200
    mnt_id = mnt.json()["mount"]["id"]
    assert mnt.json()["mount"]["mount_options"]["password"] is None

    tested = client.post(
        f"/api/orgs/{org_id}/drive/mounts/{mnt_id}/test",
        headers={"X-Test-Actor": "alice"},
    )
    assert tested.status_code == 200
    assert tested.json()["ok"] is True

    assert (
        client.delete(
            f"/api/orgs/{org_id}/drive/files",
            params={"drive_id": "builtin", "space": "shared", "path": "specs/bob-notes.txt"},
            headers={"X-Test-Actor": "bob"},
        ).status_code
        == 200
    )
    assert (
        client.delete(
            f"/api/orgs/{org_id}/drive/mounts/{mnt_id}",
            headers={"X-Test-Actor": "alice"},
        ).status_code
        == 200
    )

    audit_events = client.get(
        f"/api/orgs/{org_id}/audit?limit=30", headers={"X-Test-Actor": "alice"}
    ).json()["events"]
    kinds = {e["event_type"] for e in audit_events}
    assert {
        "org_drive_mkdir",
        "org_drive_upload",
        "org_drive_mount_create",
        "org_drive_mount_test",
        "org_drive_delete",
        "org_drive_mount_delete",
    }.issubset(kinds)
