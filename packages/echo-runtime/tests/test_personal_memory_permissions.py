"""Tests for 6-domain personal memory taxonomy, 3D consent, correction, and citations."""

from __future__ import annotations

from pathlib import Path

from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.memory.users import user_store
from runtime.memory.users._user_memory_schema import MemoryViewer, fact_visible_to
from runtime.memory.users.personal_memory_model import (
    MEMORY_DOMAINS,
    apply_fact_correction,
    evaluate_fact_access,
    infer_memory_domain,
    normalize_fact_permissions,
    recall_with_citations,
    summarize_memory_domains,
)
from runtime.sensing.gateway.memory_router import create_memory_router


def test_six_memory_domains_inference_and_summary() -> None:
    samples = {
        "identity": "我是光屿创始人，长期从事光学与光机研发",
        "preference": "我喜欢4K HDR电影与高对比度暗场画质",
        "relationship": "家人周末经常一起在客厅观影",
        "event": "上个月去了深圳参加光学显示行业会议",
        "project": "便携低价投影方案此前被否决，因为会稀释高端定位",
        "goal": "未来三年要把光屿做成国际顶级家庭影院品牌",
    }
    facts = []
    for expected_domain, text in samples.items():
        inferred = infer_memory_domain(text)
        assert inferred == expected_domain
        facts.append(
            {
                "id": f"f_{expected_domain}",
                "content": text,
                "memory_domain": inferred,
                "owner": "denghua",
                "status": "active",
                "visibility": "private",
            }
        )
    assert set(samples.keys()) == MEMORY_DOMAINS
    summary = summarize_memory_domains(facts, viewer=MemoryViewer(actor_id="denghua"))
    assert summary["total"] == 6
    assert all(summary["domains"][d] == 1 for d in MEMORY_DOMAINS)


def test_owner_private_memory_blocked_on_big_screen_without_consent() -> None:
    fact = {
        "id": "f_private_note",
        "content": "个人医疗与财务笔记",
        "owner": "denghua",
        "owner_person_id": "person_denghua",
        "visibility": "private",
        "permissions": normalize_fact_permissions({}, visibility="private"),
    }
    owner_personal = MemoryViewer(actor_id="denghua", person_id="person_denghua", surface="personal")
    owner_big_screen = MemoryViewer(actor_id="denghua", person_id="person_denghua", surface="big_screen")

    assert fact_visible_to(fact, owner_personal) is True
    decision_big = evaluate_fact_access(fact, owner_big_screen)
    assert decision_big["allowed"] is False
    assert decision_big["reason"] == "big_screen_consent_required"
    assert fact_visible_to(fact, owner_big_screen) is False


def test_couple_movie_rec_ai_use_only_redacts_raw_history() -> None:
    fact = {
        "id": "f_watch_history",
        "content": "已看过星际穿越和银翼杀手2049",
        "title": "私人观影记录",
        "owner": "alice",
        "owner_person_id": "person_alice",
        "visibility": "private",
        "memory_domain": "event",
        "permissions": normalize_fact_permissions(
            {
                "allow_ai_use": True,
                "allow_family_view": False,
                "allow_big_screen": False,
                "allowed_space_ids": ["space_family_1"],
            },
            visibility="private",
        ),
        "provenance": {"source_type": "playback", "source_id": "play_9", "evidence": "watched 2026"},
    }
    partner_view = MemoryViewer(
        actor_id="bob",
        person_id="person_bob",
        space_ids=frozenset({"space_family_1"}),
        surface="personal",
        purpose="member_view",
    )
    partner_ai = MemoryViewer(
        actor_id="bob",
        person_id="person_bob",
        space_ids=frozenset({"space_family_1"}),
        surface="personal",
        purpose="ai_reasoning",
    )
    partner_big_screen = MemoryViewer(
        actor_id="bob",
        person_id="person_bob",
        space_ids=frozenset({"space_family_1"}),
        surface="big_screen",
        purpose="ai_reasoning",
    )

    assert evaluate_fact_access(fact, partner_view)["allowed"] is False
    assert evaluate_fact_access(fact, partner_big_screen)["allowed"] is False

    ai_decision = evaluate_fact_access(fact, partner_ai)
    assert ai_decision["allowed"] is True
    assert ai_decision["redact_raw_text"] is True
    assert ai_decision["reason"] == "ai_use_only_redacted"

    recalled = recall_with_citations(
        [fact],
        "观影",
        viewer=partner_ai,
        purpose="ai_reasoning",
        surface="personal",
    )
    assert recalled["count"] == 1
    assert recalled["redacted_count"] == 1
    assert "星际穿越" not in recalled["citations"][0]["content"]
    assert recalled["citations"][0]["redacted"] is True


def test_two_account_isolation_and_revocation() -> None:
    alice_fact = {
        "id": "f_alice",
        "content": "Alice 私人预算文档密码提示",
        "owner": "alice",
        "tenant_id": "t1",
        "visibility": "private",
    }
    bob_fact = {
        "id": "f_bob",
        "content": "Bob 个人旅行计划",
        "owner": "bob",
        "tenant_id": "t1",
        "visibility": "private",
    }
    alice = MemoryViewer(actor_id="alice", tenant_id="t1")
    bob = MemoryViewer(actor_id="bob", tenant_id="t1")
    assert fact_visible_to(alice_fact, alice) is True
    assert fact_visible_to(alice_fact, bob) is False
    assert fact_visible_to(bob_fact, alice) is False

    # Revoking permission blocks AI reasoning and normal reads immediately.
    revoked_fact = {
        **alice_fact,
        "permissions": normalize_fact_permissions({"revoked": True}, visibility="private"),
    }
    assert evaluate_fact_access(revoked_fact, alice, purpose="ai_reasoning")["allowed"] is False
    assert evaluate_fact_access(revoked_fact, alice, purpose="member_view")["reason"] == "permission_revoked"
    assert evaluate_fact_access(revoked_fact, alice, purpose="owner_audit")["allowed"] is True


def test_time_aware_correction_and_guangyu_strategic_citations() -> None:
    memory: dict[str, object] = {
        "facts": [
            {
                "id": "goal_v1",
                "content": "未来三年，我要把光屿做成国际顶级家庭影院品牌",
                "title": "光屿三年战略目标",
                "category": "goal",
                "memory_domain": "goal",
                "owner": "denghua",
                "status": "active",
                "visibility": "private",
                "createdAt": "2026-01-01T00:00:00+00:00",
                "updatedAt": "2026-01-01T00:00:00+00:00",
                "valid_from": "2026-01-01T00:00:00+00:00",
                "valid_until": "",
                "provenance": {
                    "source_type": "founder_memo",
                    "source_id": "memo_001",
                    "source_uri": "echo://notes/guangyu-strategy",
                    "captured_at": "2026-01-01T00:00:00+00:00",
                    "parent_ids": [],
                    "evidence": "2026 年度战略会",
                },
            },
            {
                "id": "proj_reject_1",
                "content": "曾否决开发低价便携投影仪方案，避免稀释光屿高端品牌与光机研发资源",
                "title": "低价便携投影否决决议",
                "category": "project",
                "memory_domain": "project",
                "owner": "denghua",
                "status": "active",
                "visibility": "private",
                "createdAt": "2026-02-01T00:00:00+00:00",
                "updatedAt": "2026-02-01T00:00:00+00:00",
                "valid_from": "2026-02-01T00:00:00+00:00",
                "valid_until": "",
                "provenance": {
                    "source_type": "meeting_note",
                    "source_id": "mtg_042",
                    "parent_ids": [],
                    "evidence": "评审委员会决议",
                },
            },
        ]
    }
    new_fact, status = apply_fact_correction(
        memory,
        "goal_v1",
        new_content="未来三年，我要把光屿做成国际顶级激光家庭影院品牌，聚焦高画质光机",
        actor="denghua",
        reason="聚焦核心光学护城河",
        valid_until="2026-06-01T00:00:00+00:00",
    )
    assert status == "ok" and new_fact is not None
    assert "goal_v1" in new_fact["provenance"]["parent_ids"]
    facts = memory["facts"]  # type: ignore[assignment]
    owner = MemoryViewer(actor_id="denghua")

    # Query as of March returns v1 goal; current query returns v2 goal + rejected project.
    early = recall_with_citations(facts, "光屿 家庭影院", viewer=owner, as_of="2026-03-01T00:00:00+00:00")
    early_ids = {c["fact_id"] for c in early["citations"]}
    assert "goal_v1" in early_ids
    assert new_fact["id"] not in early_ids

    current = recall_with_citations(
        facts,
        "低价便携投影 光屿 品牌",
        viewer=owner,
        domains={"goal", "project"},
    )
    current_ids = {c["fact_id"] for c in current["citations"]}
    assert new_fact["id"] in current_ids
    assert "proj_reject_1" in current_ids
    goal_citation = next(c for c in current["citations"] if c["fact_id"] == new_fact["id"])
    assert goal_citation["parent_ids"] == ["goal_v1"]
    assert goal_citation["memory_domain"] == "goal"


def test_memory_router_new_consent_and_citation_endpoints(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("ECHO_DATA_DIR", str(tmp_path))
    user_store.clear_memory()
    app = FastAPI()
    app.include_router(create_memory_router())
    client = TestClient(app)

    create_resp = client.post(
        "/api/memory/facts",
        json={
            "content": "未来三年把光屿做成国际顶级家庭影院品牌",
            "category": "goal",
            "memory_domain": "goal",
            "owner_person_id": "person_denghua",
            "permissions": {
                "allow_ai_use": True,
                "allow_family_view": False,
                "allow_big_screen": False,
                "allowed_space_ids": ["space_home"],
            },
        },
    )
    assert create_resp.status_code == 200
    fact_id = create_resp.json()["facts"][-1]["id"]
    assert create_resp.json()["facts"][-1]["memory_domain"] == "goal"

    domains_resp = client.get("/api/memory/domains")
    assert domains_resp.status_code == 200
    assert domains_resp.json()["domains"]["goal"] == 1

    # Owner cannot see it on big_screen until allowed.
    big_resp = client.post(
        "/api/memory/recall-with-citations",
        json={"query": "光屿", "surface": "big_screen", "purpose": "member_view"},
    )
    assert big_resp.status_code == 200
    assert big_resp.json()["count"] == 0

    perm_resp = client.post(
        f"/api/memory/facts/{fact_id}/permissions",
        json={"permissions": {"allow_big_screen": True}},
    )
    assert perm_resp.status_code == 200
    assert perm_resp.json()["permissions"]["allow_big_screen"] is True

    corr_resp = client.post(
        f"/api/memory/facts/{fact_id}/correct",
        json={
            "content": "未来三年把光屿做成国际顶级激光家庭影院品牌",
            "reason": "补充核心技术路线",
        },
    )
    assert corr_resp.status_code == 200
    new_fact_id = corr_resp.json()["id"]
    assert fact_id in corr_resp.json()["provenance"]["parent_ids"]

    recall_resp = client.post(
        "/api/memory/recall-with-citations",
        json={"query": "激光家庭影院", "surface": "big_screen", "purpose": "ai_reasoning"},
    )
    assert recall_resp.status_code == 200
    assert recall_resp.json()["count"] == 1
    assert recall_resp.json()["citations"][0]["fact_id"] == new_fact_id
