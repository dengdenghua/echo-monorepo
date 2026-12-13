"""Tests for Enterprise Drive v2: RAG search, ACL, preview, rename, versions, trash, shares, audit export."""

from __future__ import annotations

import io
import json
import time
import zipfile
from pathlib import Path
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.sensing.gateway.org_router import create_org_router
from runtime.workspace.org_store import OrgStore


class _Principal:
    def __init__(self, actor_id: str, roles: set[str] | None = None) -> None:
        self.actor_id = actor_id
        self.tenant_id = "default"
        self.display_name = actor_id.title()
        self.roles = set(roles or set())


def _make_minimal_docx(text: str) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr(
            "word/document.xml",
            (
                '<?xml version="1.0" encoding="UTF-8"?>'
                '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
                f"<w:body><w:p><w:r><w:t>{text}</w:t></w:r></w:p></w:body>"
                "</w:document>"
            ),
        )
    return buf.getvalue()


def _setup_org_app(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> tuple[OrgStore, TestClient, str, str, str]:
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
            audit_chain_secret="test-org-drive-v2-secret",
        )
    )
    client = TestClient(app)

    alice_h = {"X-Test-Actor": "alice"}
    org_id = client.post(
        "/api/orgs", json={"name": "TechCorp", "owner_id": "alice"}, headers=alice_h
    ).json()["id"]
    client.post(
        f"/api/orgs/{org_id}/members",
        json={"member_id": "bob", "kind": "human", "role": "member", "display_name": "Bob"},
        headers=alice_h,
    )
    client.post(
        f"/api/orgs/{org_id}/members",
        json={"member_id": "carol", "kind": "human", "role": "viewer", "display_name": "Carol"},
        headers=alice_h,
    )
    dept_id = client.post(
        f"/api/orgs/{org_id}/departments", json={"name": "研发部"}, headers=alice_h
    ).json()["id"]
    chan_id = client.post(
        f"/api/orgs/{org_id}/channels",
        json={"name": "机密项目组", "kind": "group", "department_id": dept_id},
        headers=alice_h,
    ).json()["id"]
    return store, client, org_id, dept_id, chan_id


def test_rag_search_acl_and_preview_docx(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    _store, client, org_id, _dept_id, chan_id = _setup_org_app(tmp_path, monkeypatch)
    alice_h = {"X-Test-Actor": "alice"}
    bob_h = {"X-Test-Actor": "bob"}

    # Upload markdown in shared, docx in private channel
    r1 = client.post(
        f"/api/orgs/{org_id}/drive/upload",
        data={"drive_id": "builtin", "space": "shared", "scope_id": "", "path": "docs"},
        files={
            "file": (
                "roadmap.md",
                b"# 2027 Roadmap\nMilestone: Quantum Mesh deployment\n",
                "text/markdown",
            )
        },
        headers=alice_h,
    )
    assert r1.status_code == 200

    docx_bytes = _make_minimal_docx("Secret Launch Keyword OmegaNine inside channel")
    r2 = client.post(
        f"/api/orgs/{org_id}/drive/upload",
        data={"drive_id": "builtin", "space": "channel", "scope_id": chan_id, "path": ""},
        files={
            "file": (
                "plan.docx",
                docx_bytes,
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            )
        },
        headers=alice_h,
    )
    assert r2.status_code == 200

    # Alice sees both shared & private channel hits
    sr_alice = client.get(
        f"/api/orgs/{org_id}/drive/search",
        params={"q": "OmegaNine"},
        headers=alice_h,
    )
    assert sr_alice.status_code == 200
    assert len(sr_alice.json()["hits"]) == 1
    assert "OmegaNine" in sr_alice.json()["hits"][0]["snippet"]

    # Bob is NOT in chan_id -> 0 hits for OmegaNine, but sees Quantum in shared
    sr_bob_private = client.get(
        f"/api/orgs/{org_id}/drive/search",
        params={"q": "OmegaNine"},
        headers=bob_h,
    )
    assert sr_bob_private.status_code == 200
    assert sr_bob_private.json()["hits"] == []

    sr_bob_shared = client.get(
        f"/api/orgs/{org_id}/drive/search",
        params={"q": "Quantum"},
        headers=bob_h,
    )
    assert sr_bob_shared.status_code == 200
    assert len(sr_bob_shared.json()["hits"]) == 1

    # Inline preview for .md, .docx, .png, .pdf, .bin
    pv_md = client.get(
        f"/api/orgs/{org_id}/drive/preview",
        params={"space": "shared", "path": "docs/roadmap.md"},
        headers=bob_h,
    )
    assert pv_md.status_code == 200
    assert pv_md.json()["kind"] == "text"
    assert "Quantum Mesh" in pv_md.json()["content"]

    pv_docx = client.get(
        f"/api/orgs/{org_id}/drive/preview",
        params={"space": "channel", "scope_id": chan_id, "path": "plan.docx"},
        headers=alice_h,
    )
    assert pv_docx.status_code == 200
    assert pv_docx.json()["kind"] == "text"
    assert pv_docx.json()["docx_extracted"] is True
    assert "OmegaNine" in pv_docx.json()["content"]

    for fname, expected_kind in (("logo.png", "image"), ("deck.pdf", "pdf"), ("fw.bin", "binary")):
        client.post(
            f"/api/orgs/{org_id}/drive/upload",
            data={"drive_id": "builtin", "space": "shared", "scope_id": "", "path": ""},
            files={"file": (fname, b"\x00\x01\x02\x03", "application/octet-stream")},
            headers=alice_h,
        )
        pv = client.get(
            f"/api/orgs/{org_id}/drive/preview",
            params={"space": "shared", "path": fname},
            headers=bob_h,
        )
        assert pv.status_code == 200
        assert pv.json()["kind"] == expected_kind


def test_rename_versions_and_trash_lifecycle(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _store, client, org_id, _dept_id, _chan_id = _setup_org_app(tmp_path, monkeypatch)
    alice_h = {"X-Test-Actor": "alice"}
    bob_h = {"X-Test-Actor": "bob"}

    # Upload v1 by Alice, overwrite v2 by Bob -> snapshots v1
    client.post(
        f"/api/orgs/{org_id}/drive/upload",
        data={"drive_id": "builtin", "space": "shared", "scope_id": "", "path": ""},
        files={"file": ("spec.txt", b"version-1-alpha-keyword", "text/plain")},
        headers=alice_h,
    )
    up2 = client.post(
        f"/api/orgs/{org_id}/drive/upload",
        data={"drive_id": "builtin", "space": "shared", "scope_id": "", "path": ""},
        files={"file": ("spec.txt", b"version-2-beta-keyword", "text/plain")},
        headers=bob_h,
    )
    assert up2.status_code == 200
    assert up2.json()["version_saved"]["version_num"] == 1

    # Restore v1
    vers = client.get(
        f"/api/orgs/{org_id}/drive/versions",
        params={"space": "shared", "path": "spec.txt"},
        headers=alice_h,
    ).json()["versions"]
    assert len(vers) == 1
    res_restore_ver = client.post(
        f"/api/orgs/{org_id}/drive/versions/{vers[0]['version_id']}/restore",
        headers=alice_h,
    )
    assert res_restore_ver.status_code == 200
    assert res_restore_ver.json()["restored_version"] == 1
    dl = client.get(
        f"/api/orgs/{org_id}/drive/download",
        params={"space": "shared", "path": "spec.txt"},
        headers=alice_h,
    )
    assert dl.content == b"version-1-alpha-keyword"

    # Rename file & check 409 collision
    client.post(
        f"/api/orgs/{org_id}/drive/upload",
        data={"drive_id": "builtin", "space": "shared", "scope_id": "", "path": ""},
        files={"file": ("occupied.txt", b"busy", "text/plain")},
        headers=alice_h,
    )
    conflict = client.post(
        f"/api/orgs/{org_id}/drive/rename",
        json={"space": "shared", "old_path": "spec.txt", "new_path": "occupied.txt"},
        headers=alice_h,
    )
    assert conflict.status_code == 409

    ok_ren = client.post(
        f"/api/orgs/{org_id}/drive/rename",
        json={"space": "shared", "old_path": "spec.txt", "new_path": "spec_final.txt"},
        headers=alice_h,
    )
    assert ok_ren.status_code == 200
    sr = client.get(
        f"/api/orgs/{org_id}/drive/search",
        params={"q": "alpha-keyword"},
        headers=alice_h,
    ).json()["hits"]
    assert len(sr) == 1 and sr[0]["rel_path"] == "spec_final.txt"

    # Soft delete moves to trash -> hidden from search & listing -> visible in trash
    del_res = client.delete(
        f"/api/orgs/{org_id}/drive/files",
        params={"space": "shared", "path": "spec_final.txt"},
        headers=alice_h,
    )
    assert del_res.status_code == 200
    assert del_res.json()["trashed"] is True
    trash_id = del_res.json()["trash_id"]

    assert (
        client.get(
            f"/api/orgs/{org_id}/drive/search",
            params={"q": "alpha-keyword"},
            headers=alice_h,
        ).json()["hits"]
        == []
    )
    trash_items = client.get(f"/api/orgs/{org_id}/drive/trash", headers=bob_h).json()["items"]
    assert any(it["trash_id"] == trash_id for it in trash_items)

    # Bob is non-admin and did NOT delete -> purge 403
    assert (
        client.delete(f"/api/orgs/{org_id}/drive/trash/{trash_id}", headers=bob_h).status_code
        == 403
    )

    # Restore from trash -> re-indexed & downloadable
    assert (
        client.post(
            f"/api/orgs/{org_id}/drive/trash/{trash_id}/restore", headers=alice_h
        ).status_code
        == 200
    )
    sr_after = client.get(
        f"/api/orgs/{org_id}/drive/search",
        params={"q": "alpha-keyword"},
        headers=bob_h,
    ).json()["hits"]
    assert len(sr_after) == 1

    # Soft-delete again, then Alice permanently purges
    trash_id_2 = client.delete(
        f"/api/orgs/{org_id}/drive/files",
        params={"space": "shared", "path": "spec_final.txt"},
        headers=alice_h,
    ).json()["trash_id"]
    assert (
        client.delete(f"/api/orgs/{org_id}/drive/trash/{trash_id_2}", headers=alice_h).status_code
        == 200
    )
    assert client.get(f"/api/orgs/{org_id}/drive/trash", headers=alice_h).json()["items"] == []


def test_share_links_and_audit_export(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    _store, client, org_id, _dept_id, _chan_id = _setup_org_app(tmp_path, monkeypatch)
    alice_h = {"X-Test-Actor": "alice"}
    bob_h = {"X-Test-Actor": "bob"}
    carol_h = {"X-Test-Actor": "carol"}

    client.post(
        f"/api/orgs/{org_id}/drive/upload",
        data={"drive_id": "builtin", "space": "shared", "scope_id": "", "path": ""},
        files={"file": ("handbook.txt", b"Welcome to Echo Enterprise", "text/plain")},
        headers=alice_h,
    )

    # Create password-protected share with max_downloads=1
    shr_res = client.post(
        f"/api/orgs/{org_id}/drive/shares",
        json={
            "space": "shared",
            "path": "handbook.txt",
            "ttl_hours": 24,
            "password": "s3cret",
            "max_downloads": 1,
        },
        headers=alice_h,
    )
    assert shr_res.status_code == 200
    token = shr_res.json()["share"]["token"]
    assert shr_res.json()["share"]["has_password"] is True
    assert "password_hash" not in shr_res.json()["share"]

    meta_res = client.get(f"/api/org-drive/shares/{token}")
    assert meta_res.status_code == 200
    assert meta_res.json()["has_password"] is True

    # Wrong password -> 403
    assert (
        client.post(
            f"/api/org-drive/shares/{token}/download", json={"password": "wrong"}
        ).status_code
        == 403
    )

    # Right password -> 200
    ok_dl = client.post(f"/api/org-drive/shares/{token}/download", json={"password": "s3cret"})
    assert ok_dl.status_code == 200
    assert ok_dl.content == b"Welcome to Echo Enterprise"

    # Max downloads exceeded -> 410
    assert (
        client.post(
            f"/api/org-drive/shares/{token}/download", json={"password": "s3cret"}
        ).status_code
        == 410
    )

    # Create second share and revoke -> 410
    tok2 = client.post(
        f"/api/orgs/{org_id}/drive/shares",
        json={"space": "shared", "path": "handbook.txt", "ttl_hours": 24},
        headers=bob_h,
    ).json()["share"]["token"]
    assert (
        client.delete(f"/api/orgs/{org_id}/drive/shares/{tok2}", headers=bob_h).status_code == 200
    )
    assert client.post(f"/api/org-drive/shares/{tok2}/download", json={}).status_code == 410

    # Create third share already expired via negative tiny ttl? Let's test past expiry via sqlite
    tok3 = client.post(
        f"/api/orgs/{org_id}/drive/shares",
        json={"space": "shared", "path": "handbook.txt", "ttl_hours": 0.0001},
        headers=alice_h,
    ).json()["share"]["token"]
    time.sleep(0.45)
    assert client.post(f"/api/org-drive/shares/{tok3}/download", json={}).status_code == 410

    # Audit compliance export: non-admin 403, admin JSON + CSV
    assert (
        client.get(
            f"/api/orgs/{org_id}/audit/export", params={"format": "json"}, headers=carol_h
        ).status_code
        == 403
    )
    exp_json = client.get(
        f"/api/orgs/{org_id}/audit/export", params={"format": "json"}, headers=alice_h
    )
    assert exp_json.status_code == 200
    bundle = json.loads(exp_json.content.decode("utf-8"))
    assert bundle["org_id"] == org_id
    assert bundle["integrity"]["ok"] is True
    assert any(ev["event_type"] == "org_drive_share_create" for ev in bundle["org_events"])

    exp_csv = client.get(
        f"/api/orgs/{org_id}/audit/export", params={"format": "csv"}, headers=alice_h
    )
    assert exp_csv.status_code == 200
    csv_text = exp_csv.content.decode("utf-8")
    assert csv_text.startswith("\ufeffid,applied_at,event_type")
    assert "org_drive_share_download" in csv_text
