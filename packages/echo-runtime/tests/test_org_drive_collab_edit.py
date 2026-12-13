"""Tests for Enterprise Drive inline edit, optimistic SHA-256 locking, and version diff."""

from __future__ import annotations

import asyncio
import hashlib
import multiprocessing
from concurrent.futures import ProcessPoolExecutor
from multiprocessing.connection import Connection
from pathlib import Path
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.platform.io import atomic
from runtime.sensing.gateway import _org_drive_routes
from runtime.sensing.gateway.org_router import create_org_router
from runtime.sensing.server.mount_backend import LocalMountBackend
from runtime.workspace import org_drive_features
from runtime.workspace.org_drive_store import OrgDriveStore
from runtime.workspace.org_store import OrgStore


class _Principal:
    def __init__(self, actor_id: str) -> None:
        self.actor_id = actor_id
        self.tenant_id = "default"
        self.display_name = actor_id
        self.roles = set()


def _drive_client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    store = OrgStore(db_path=tmp_path / "org.db")

    def _fake_resolve(request, *_a, **_kw):
        return _Principal(request.headers.get("X-Test-Actor") or "alice")

    import runtime.safety.auth.principal as principal_mod

    monkeypatch.setattr(principal_mod, "resolve_principal", _fake_resolve)

    app = FastAPI()
    app.include_router(
        create_org_router(
            org_store=store,
            require_auth=False,
            audit_chain_path=str(tmp_path / "org_audit.jsonl"),
            audit_chain_secret="secret-drive-collab",
        )
    )
    return TestClient(app)


def test_org_drive_inline_edit_conflict_and_version_diff(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    client = _drive_client(tmp_path, monkeypatch)

    alice_h = {"X-Test-Actor": "alice"}
    org_res = client.post(
        "/api/orgs",
        json={"name": "Collab Org", "owner_id": "alice"},
        headers=alice_h,
    )
    assert org_res.status_code in (200, 201)
    org_id = org_res.json()["id"]

    up = client.post(
        f"/api/orgs/{org_id}/drive/upload",
        data={"space": "shared", "scope_id": "", "path": "docs"},
        files={"file": ("notes.md", b"# V1\nline one\n", "text/markdown")},
        headers=alice_h,
    )
    assert up.status_code == 200

    prev1 = client.get(
        f"/api/orgs/{org_id}/drive/preview",
        params={"space": "shared", "path": "docs/notes.md"},
        headers=alice_h,
    )
    assert prev1.status_code == 200
    pbody = prev1.json()
    assert pbody["editable"] is True
    sha1 = pbody["sha256"]
    assert len(sha1) == 64

    # Edit v1 -> v2 with matching expected_sha256
    save1 = client.put(
        f"/api/orgs/{org_id}/drive/content",
        json={
            "space": "shared",
            "path": "docs/notes.md",
            "content": "# V2\nline one\nline two\n",
            "expected_sha256": sha1,
        },
    )
    assert save1.status_code == 200
    s1 = save1.json()
    assert s1["ok"] is True
    assert s1["version_id"]
    sha2 = s1["sha256"]
    assert sha2 != sha1

    # Stale sha1 triggers 409 revision_conflict
    conflict = client.put(
        f"/api/orgs/{org_id}/drive/content",
        json={
            "space": "shared",
            "path": "docs/notes.md",
            "content": "# Stale\n",
            "expected_sha256": sha1,
        },
    )
    assert conflict.status_code == 409
    detail = conflict.json()["detail"]
    assert detail["code"] == "revision_conflict"
    assert detail["current_sha256"] == sha2

    # A serialized false must never grant permission to discard a newer edit.
    stale = {
        "space": "shared",
        "path": "docs/notes.md",
        "content": "# Stale\n",
        "expected_sha256": sha1,
    }
    content_url = f"/api/orgs/{org_id}/drive/content"
    assert client.put(content_url, json={**stale, "force": "false"}).status_code == 400
    assert client.put(content_url, json={**stale, "space": "unknown"}).status_code == 400
    assert client.put(content_url, json={**stale, "path": "docs/deleted.md"}).status_code == 409
    assert (
        client.put(content_url, json={**stale, "force": False}).json()["detail"]["current_sha256"]
        == sha2
    )

    # Force overwrite succeeds
    forced = client.put(
        f"/api/orgs/{org_id}/drive/content",
        json={
            "space": "shared",
            "path": "docs/notes.md",
            "content": "# V3 Forced\nline two\n",
            "expected_sha256": sha1,
            "force": True,
        },
    )
    assert forced.status_code == 200

    # Diff old version against current
    diff_res = client.get(
        f"/api/orgs/{org_id}/drive/versions/{s1['version_id']}/diff",
    )
    assert diff_res.status_code == 200
    diff_body = diff_res.json()
    assert diff_body["ok"] is True
    assert diff_body["added_lines"] >= 1
    assert diff_body["removed_lines"] >= 1
    assert "# V3 Forced" in diff_body["diff"]

    audit_res = client.get(
        f"/api/orgs/{org_id}/audit",
        params={"event_type": "org_drive_edit"},
        headers=alice_h,
    )
    assert audit_res.status_code == 200
    audit_body = audit_res.json()
    assert audit_body["integrity"]["ok"] is True
    assert any(ev.get("event_type") == "org_drive_edit" for ev in audit_body["events"])


def _edit_in_peer_process(
    root: Path, url: str, edit: dict[str, str], ready: Connection
) -> tuple[int, dict[str, Any]]:
    """Let the second worker submit a stale revision while this one is still saving."""
    original_read = LocalMountBackend.read_file

    async def slow_read(self: LocalMountBackend, path: str) -> bytes:
        data = await original_read(self, path)
        ready.send(True)
        await asyncio.sleep(0.45)
        return data

    with pytest.MonkeyPatch.context() as patch, _drive_client(root, patch) as client:
        patch.setattr(LocalMountBackend, "read_file", slow_read)
        response = client.put(url, json=edit, headers={"X-Test-Actor": "bob"})
        return response.status_code, response.json()


def _shared_drive(client: TestClient) -> str:
    org = client.post("/api/orgs", json={"name": "Editors", "owner_id": "alice"}).json()
    url = f"/api/orgs/{org['id']}"
    member = client.post(
        f"{url}/members",
        json={"member_id": "bob", "role": "member", "kind": "human", "display_name": "Bob"},
    )
    assert member.is_success, member.text
    return f"{url}/drive"


@pytest.mark.parametrize("mounted", [False, True], ids=["builtin", "local-mount"])
def test_same_revision_has_one_winner_across_processes(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, mounted: bool
) -> None:
    with _drive_client(tmp_path, monkeypatch) as client:
        base = _shared_drive(client)
        drive_id = "builtin"
        if mounted:
            target = tmp_path / "mount"
            target.mkdir()
            mount = client.post(
                f"{base}/mounts",
                json={"name": "Local", "mount_type": "local", "mount_target": str(target)},
            )
            assert mount.is_success, mount.text
            drive_id = mount.json()["mount"]["id"]
        file = {"drive_id": drive_id, "path": "doc.md"}
        original = client.put(f"{base}/content", json={**file, "content": "original"})
        assert original.is_success, original.text
        edit = {**file, "expected_sha256": original.json()["sha256"]}
        ctx = multiprocessing.get_context("spawn")
        reader, writer = ctx.Pipe(duplex=False)
        with reader, writer, ProcessPoolExecutor(max_workers=1, mp_context=ctx) as pool:
            result = pool.submit(
                _edit_in_peer_process,
                tmp_path,
                f"{base}/content",
                {**edit, "content": "Bob"},
                writer,
            )
            assert reader.poll(40) and reader.recv()
            stale = client.put(f"{base}/content", json={**edit, "content": "Alice"})
            status, accepted = result.result(timeout=30)
        assert status == 200, accepted
        assert stale.status_code == 409, stale.text
        detail = stale.json()["detail"]
        assert detail["code"] == "revision_conflict"
        assert detail["current_sha256"] == accepted["sha256"]
        assert detail["current_content"] == "Bob"
        assert client.get(f"{base}/download", params=file).content == b"Bob"
        versions = client.get(f"{base}/versions", params=file).json()["versions"]
        if mounted:
            assert versions == []
        else:
            assert len(versions) == 1
            assert versions[0]["version_num"] == 1
            assert versions[0]["sha256"] == hashlib.sha256(b"original").hexdigest()
            assert versions[0]["version_id"] == accepted["version_id"]


@pytest.mark.parametrize("failure", ["replace", "metadata"])
def test_failed_save_preserves_head_index_and_history_at_limit(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, failure: str
) -> None:
    monkeypatch.setattr(org_drive_features, "_MAX_VERSIONS_PER_FILE", 1)
    with _drive_client(tmp_path, monkeypatch) as client:
        base = _shared_drive(client)
        file = {"path": "doc.md"}
        client.put(f"{base}/content", json={**file, "content": "original"}).raise_for_status()
        saved = client.put(f"{base}/content", json={**file, "content": "published"}).json()
        edit = {**file, "content": "replacement", "expected_sha256": saved["sha256"]}
        root = tmp_path / "org_drive" / base.split("/")[3]
        head = root / "shared" / "doc.md"
        db = OrgDriveStore(db_path=tmp_path / "org_drive.db", drive_root=tmp_path / "org_drive")
        original_replace = atomic._replace_with_retry

        def fail_replace(src: Path, dst: Path, **kwargs: Any) -> None:
            if dst == head:
                raise OSError("replacement failed")
            original_replace(src, dst, **kwargs)

        def fail_meta(*args: Any, **kwargs: Any) -> None:
            raise OSError("metadata transaction failed")

        with monkeypatch.context() as fault:
            if failure == "replace":
                fault.setattr(atomic, "_replace_with_retry", fail_replace)
            else:
                fault.setattr(OrgDriveStore, "upsert_file_meta", fail_meta)
            failed = client.put(f"{base}/content", json=edit)
            assert failed.status_code == 500
        assert head.read_bytes() == b"published"
        assert not head.with_suffix(".md.bak").exists()
        assert not list(head.parent.glob("*.tmp-*"))
        assert [p.name for p in (root / ".versions").iterdir()] == [saved["version_id"]]
        retained = client.get(f"{base}/versions", params=file).json()["versions"]
        assert [v["version_id"] for v in retained] == [saved["version_id"]]
        assert (root / ".versions" / saved["version_id"]).read_bytes() == b"original"
        with db.connect() as conn:
            assert conn.execute("SELECT content_text FROM org_drive_index").fetchone() == (
                "published",
            )
            assert conn.execute("SELECT size FROM org_drive_files").fetchone() == (
                len(b"published"),
            )
        retry = client.put(f"{base}/content", json=edit)
        assert retry.is_success
        versions = client.get(f"{base}/versions", params=file).json()["versions"]
        assert [v["version_num"] for v in versions] == [2]
        assert [p.name for p in (root / ".versions").iterdir()] == [retry.json()["version_id"]]


def test_upload_restore_and_edit_share_revision_preconditions(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    with _drive_client(tmp_path, monkeypatch) as client:
        base = _shared_drive(client)
        file = {"path": "doc.md"}
        sha = client.put(f"{base}/content", json={**file, "content": "first"}).json()["sha256"]
        upload = {"file": ("doc.md", b"second", "text/markdown")}
        check = {"expected_sha256": sha}
        saved = client.post(f"{base}/upload", data=check, files=upload)
        assert saved.is_success, saved.text
        restore = f"{base}/versions/{saved.json()['version_saved']['version_id']}/restore"
        for stale in (
            client.post(f"{base}/upload", data=check, files=upload),
            client.post(restore, json=check),
        ):
            assert stale.status_code == 409
            assert stale.json()["detail"]["current_content"] == "second"
        assert len(client.get(f"{base}/versions", params=file).json()["versions"]) == 1
        expected = {"expected_sha256": hashlib.sha256(b"second").hexdigest()}
        assert client.post(restore, json=expected).is_success
        assert client.get(f"{base}/download", params=file).content == b"first"
        assert (
            client.put(f"{base}/content", json={**file, **expected, "content": "stale"}).status_code
            == 409
        )
        versions = client.get(f"{base}/versions", params=file).json()["versions"]
        assert [v["version_num"] for v in versions] == [2, 1]


def test_lock_failure_and_unreadable_head_never_turn_into_unprotected_uploads(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    with _drive_client(tmp_path, monkeypatch) as client:
        base = _shared_drive(client)
        file = {"path": "doc.md"}
        client.put(f"{base}/content", json={**file, "content": "first"}).raise_for_status()
        upload = {"file": ("doc.md", b"replacement", "text/markdown")}

        async def fail_read(self: LocalMountBackend, path: str) -> bytes:
            raise PermissionError("cannot read existing content")

        with monkeypatch.context() as fault:
            fault.setattr(LocalMountBackend, "read_file", fail_read)
            assert client.post(f"{base}/upload", files=upload).status_code == 400
        monkeypatch.setattr(_org_drive_routes, "_WRITE_TIMEOUT", 0)
        lock = next((tmp_path / "org_drive" / ".write-locks").glob("*.lock"))
        with atomic._cross_process_lock(lock.with_suffix(""), required=True, timeout_s=1):
            assert client.post(f"{base}/upload", files=upload).status_code == 503
        assert client.get(f"{base}/download", params=file).content == b"first"
        assert client.get(f"{base}/versions", params=file).json()["versions"] == []


def test_restore_after_folder_rename_uses_the_new_path_and_verifies_snapshot(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    with _drive_client(tmp_path, monkeypatch) as client:
        base = _shared_drive(client)
        file = {"path": "old_folder/doc.md"}
        client.put(f"{base}/content", json={**file, "content": "first"}).raise_for_status()
        current = client.put(f"{base}/content", json={**file, "content": "second"}).json()
        vid = current["version_id"]
        new_file = {"path": "renamed/doc.md"}
        client.post(
            f"{base}/rename", json={"old_path": "old_folder", "new_path": "renamed"}
        ).raise_for_status()
        versions = client.get(f"{base}/versions", params=new_file).json()["versions"]
        assert [v["version_id"] for v in versions] == [vid]
        restore = f"{base}/versions/{vid}/restore"
        payload = tmp_path / "org_drive" / base.split("/")[3] / ".versions" / vid
        payload.write_bytes(b"wrong")
        assert client.post(restore).status_code == 409
        assert client.get(f"{base}/download", params=new_file).content == b"second"
        payload.write_bytes(b"first")
        assert client.post(restore).is_success
        assert client.get(f"{base}/download", params=new_file).content == b"first"
        assert client.get(f"{base}/download", params=file).status_code == 404
