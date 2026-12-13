"""Tests for Enterprise Drive hybrid semantic RAG, cross-org search-all, and @drive citation."""

from __future__ import annotations

import io
import zipfile
from pathlib import Path
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.sensing.gateway.org_router import create_org_router
from runtime.workspace.org_drive_reference import (
    decode_drive_reference_uri,
    encode_drive_reference_uri,
    format_drive_reference_mention,
    resolve_org_drive_mentions,
)
from runtime.workspace.org_drive_store import OrgDriveStore
from runtime.workspace.org_store import OrgStore


class _Principal:
    def __init__(self, actor_id: str, roles: set[str] | None = None) -> None:
        self.actor_id = actor_id
        self.tenant_id = "default"
        self.display_name = actor_id.title()
        self.roles = set(roles or set())


def _make_docx(text: str) -> bytes:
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


def _setup_client(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> tuple[OrgStore, OrgDriveStore, TestClient, str, str]:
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
            audit_chain_secret="test-semantic-drive-secret",
        )
    )
    client = TestClient(app)
    dstore = OrgDriveStore(db_path=tmp_path / "org_drive.db", drive_root=tmp_path / "org_drive")

    alice_h = {"X-Test-Actor": "alice"}
    org_id = client.post(
        "/api/orgs", json={"name": "瑞钡健康", "owner_id": "alice"}, headers=alice_h
    ).json()["id"]
    client.post(
        f"/api/orgs/{org_id}/members",
        json={"member_id": "bob", "kind": "human", "role": "member", "display_name": "Bob"},
        headers=alice_h,
    )
    dept_id = client.post(
        f"/api/orgs/{org_id}/departments", json={"name": "财务中心"}, headers=alice_h
    ).json()["id"]
    chan_id = client.post(
        f"/api/orgs/{org_id}/channels",
        json={"name": "高管保密群", "kind": "group", "department_id": dept_id},
        headers=alice_h,
    ).json()["id"]
    return store, dstore, client, org_id, chan_id


def test_hybrid_semantic_synonym_search_and_cross_org_acl(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _store, _dstore, client, org_id, chan_id = _setup_client(tmp_path, monkeypatch)
    alice_h = {"X-Test-Actor": "alice"}
    bob_h = {"X-Test-Actor": "bob"}
    outsider_h = {"X-Test-Actor": "stranger"}

    # Upload multi-line pure Chinese finance report (even WITHOUT "finance" in path or body)
    client.post(
        f"/api/orgs/{org_id}/drive/upload",
        data={"drive_id": "builtin", "space": "shared", "scope_id": "", "path": ""},
        files={
            "file": (
                "Q4财务预算报告.md",
                (
                    "# Q4 财务预算核算报告\n\n"
                    "本报告用于核定企业第四季度研发财务预算、算力采购经费与基础设施运营成本上限。\n"
                    "- 研发预算额度：480 万元\n"
                    "- 财务审核节点：12 月 25 日\n"
                ).encode(),
                "text/markdown",
            )
        },
        headers=alice_h,
    )
    # Upload unrelated onboarding doc
    client.post(
        f"/api/orgs/{org_id}/drive/upload",
        data={"drive_id": "builtin", "space": "shared", "scope_id": "", "path": "hr"},
        files={
            "file": (
                "食堂指南.txt",
                "二楼餐厅每日十一点半开放午餐，提供水果酸奶。".encode(),
                "text/plain",
            )
        },
        headers=alice_h,
    )
    # Upload secret contract docx inside private channel (alice only, bob NOT in channel)
    client.post(
        f"/api/orgs/{org_id}/drive/upload",
        data={"drive_id": "builtin", "space": "channel", "scope_id": chan_id, "path": ""},
        files={
            "file": (
                "并购保密协议.docx",
                _make_docx("核心法律条款 NDA compliance contract secret terms"),
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            )
        },
        headers=alice_h,
    )

    # Cross-lingual semantic query: "finance cost" matches Chinese finance doc!
    sem_res = client.get(
        f"/api/orgs/{org_id}/drive/search",
        params={"q": "finance cost", "mode": "hybrid"},
        headers=bob_h,
    )
    assert sem_res.status_code == 200
    hits = sem_res.json()["hits"]
    assert any(h["file_name"] == "Q4财务预算报告.md" for h in hits)
    fin_hit = next(h for h in hits if h["file_name"] == "Q4财务预算报告.md")
    assert fin_hit["match_mode"] in ("semantic", "hybrid")
    assert fin_hit["semantic_score"] >= 0.25
    assert all(h["file_name"] != "食堂指南.txt" for h in hits)

    # Cross-org /api/org-drive/search-all:
    # - alice sees private channel contract with query "legal contract"
    all_alice = client.get(
        "/api/org-drive/search-all",
        params={"q": "legal contract"},
        headers=alice_h,
    )
    assert all_alice.status_code == 200
    assert any(h["file_name"] == "并购保密协议.docx" for h in all_alice.json()["hits"])

    # - bob is NOT in private channel -> never sees 并购保密协议.docx
    all_bob = client.get(
        "/api/org-drive/search-all",
        params={"q": "legal contract"},
        headers=bob_h,
    )
    assert all_bob.status_code == 200
    assert all(h["file_name"] != "并购保密协议.docx" for h in all_bob.json()["hits"])

    # - outsider sees 0 files even on empty recent query
    all_outsider = client.get(
        "/api/org-drive/search-all",
        params={"q": ""},
        headers=outsider_h,
    )
    assert all_outsider.status_code == 200
    assert all_outsider.json()["hits"] == []


def test_resolve_org_drive_mentions_uri_and_acl(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    store, dstore, client, org_id, chan_id = _setup_client(tmp_path, monkeypatch)
    alice_h = {"X-Test-Actor": "alice"}

    client.post(
        f"/api/orgs/{org_id}/drive/upload",
        data={"drive_id": "builtin", "space": "shared", "scope_id": "", "path": "reports"},
        files={
            "file": (
                "年度规划.md",
                "核心目标：2027 实现全自动智能研发平台上线。".encode(),
                "text/markdown",
            )
        },
        headers=alice_h,
    )
    client.post(
        f"/api/orgs/{org_id}/drive/upload",
        data={"drive_id": "builtin", "space": "channel", "scope_id": chan_id, "path": ""},
        files={
            "file": (
                "绝密条款.docx",
                _make_docx("Project Titan Acquisition Value 900M"),
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            )
        },
        headers=alice_h,
    )

    shared_uri = encode_drive_reference_uri(
        org_id=org_id, drive_id="builtin", space="shared", scope_id="", path="reports/年度规划.md"
    )
    decoded = decode_drive_reference_uri(shared_uri)
    assert decoded is not None and decoded["path"] == "reports/年度规划.md"

    shared_mention = format_drive_reference_mention(
        "年度规划.md",
        org_id=org_id,
        space="shared",
        path="reports/年度规划.md",
    )
    secret_mention = format_drive_reference_mention(
        "绝密条款.docx",
        org_id=org_id,
        space="channel",
        scope_id=chan_id,
        path="绝密条款.docx",
    )
    prompt = f"请对比分析 {shared_mention} 和 {secret_mention}"

    # Alice (owner + channel creator) reads BOTH files including extracted DOCX text
    _, alice_frame = resolve_org_drive_mentions(
        prompt, actor="alice", org_store=store, drive_store=dstore
    )
    assert alice_frame is not None
    assert "2027 实现全自动智能研发平台上线" in alice_frame
    assert "Project Titan Acquisition Value 900M" in alice_frame

    # Bob (org member, NOT channel member) reads shared file but is blocked on secret channel file
    _, bob_frame = resolve_org_drive_mentions(
        prompt, actor="bob", org_store=store, drive_store=dstore
    )
    assert bob_frame is not None
    assert "2027 实现全自动智能研发平台上线" in bob_frame
    assert "Project Titan Acquisition Value 900M" not in bob_frame
    assert "无权读取该企业云盘文件" in bob_frame

    # Stranger (non-org-member) cannot read either file
    _, stranger_frame = resolve_org_drive_mentions(
        prompt, actor="stranger", org_store=store, drive_store=dstore
    )
    assert stranger_frame is not None
    assert "2027 实现全自动智能研发平台上线" not in stranger_frame
    assert "Project Titan Acquisition Value 900M" not in stranger_frame
