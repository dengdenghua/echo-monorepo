"""Full-stack E2E smoke test booting real ``create_app()`` across all P0-P2 routers."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from runtime.platform.ui.app import create_app


def test_full_stack_create_app_p0_through_p2_e2e(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("ECHO_DATA_DIR", str(tmp_path))
    monkeypatch.setenv("ECHO_HOME", str(tmp_path))

    app = create_app(journal_path=tmp_path / "journal.db")
    client = TestClient(app, base_url="http://127.0.0.1")

    # 1. Unified Echo Identity (portable export/import)
    me = client.get("/api/identity/me")
    assert me.status_code == 200
    person_id = me.json()["person"]["person_id"]

    sp = client.post(
        "/api/identity/spaces",
        json={"space_id": "space_e2e_home", "name": "E2E Home", "kind": "household"},
    )
    assert sp.status_code == 200
    bind = client.post(
        "/api/identity/bindings",
        json={"binding_type": "mobile_device", "external_id": "e2e-iphone"},
    )
    assert bind.status_code == 200
    bundle = client.get("/api/identity/me/export").json()
    assert bundle["schema"] == "echo.identity.portable.v1"
    assert client.post("/api/identity/import", json=bundle).status_code == 200

    # 2. 6-Domain Memory + 3D Consent + Time-Aware Correction + Citations
    fact_res = client.post(
        "/api/memory/facts",
        json={
            "content": "未来三年把光屿做成国际顶级家庭影院品牌",
            "category": "goal",
            "memory_domain": "goal",
            "owner_person_id": person_id,
            "permissions": {
                "allow_ai_use": True,
                "allow_family_view": False,
                "allow_big_screen": False,
                "allowed_space_ids": ["space_e2e_home"],
            },
        },
    )
    assert fact_res.status_code == 200
    fact_id = fact_res.json()["facts"][-1]["id"]
    assert client.get("/api/memory/domains").json()["domains"]["goal"] == 1

    # Blocked on big_screen until consented.
    big_blocked = client.post(
        "/api/memory/recall-with-citations",
        json={"query": "光屿", "surface": "big_screen", "purpose": "member_view"},
    )
    assert big_blocked.status_code == 200
    assert big_blocked.json()["count"] == 0

    assert (
        client.post(
            f"/api/memory/facts/{fact_id}/permissions",
            json={"permissions": {"allow_big_screen": True}},
        ).status_code
        == 200
    )
    corrected = client.post(
        f"/api/memory/facts/{fact_id}/correct",
        json={"content": "未来三年把光屿做成国际顶级激光家庭影院品牌", "reason": "E2E update"},
    )
    assert corrected.status_code == 200
    new_fid = corrected.json()["id"]
    cited = client.post(
        "/api/memory/recall-with-citations",
        json={"query": "激光家庭影院", "surface": "big_screen", "purpose": "ai_reasoning"},
    )
    assert cited.status_code == 200
    assert cited.json()["citations"][0]["fact_id"] == new_fid
    assert fact_id in cited.json()["citations"][0]["parent_ids"]

    # 3. Cross-Device Durable Task Pipeline (idempotency + approval + recovery)
    d1 = client.post(
        "/api/assistant/dispatch",
        json={"message": "E2E 影院检查", "idempotency_key": "e2e-k1", "source_device": "ios"},
    )
    assert d1.status_code == 200
    assert d1.json()["verified"] is True
    d2 = client.post(
        "/api/assistant/dispatch",
        json={"message": "E2E 影院检查", "idempotency_key": "e2e-k1", "source_device": "ios"},
    )
    assert d2.json()["deduplicated"] is True
    assert d2.json()["task_id"] == d1.json()["task_id"]

    wait = client.post(
        "/api/assistant/dispatch",
        json={"message": "E2E 审批执行", "approval_policy": "ask_before_action"},
    )
    assert wait.json()["status"] == "waiting_approval"
    approved = client.post(
        f"/api/assistant/tasks/{wait.json()['task_id']}/approve",
        json={"approved": True},
    )
    assert approved.json()["task"]["verified"] is True
    assert client.get("/api/assistant/tasks").json()["count"] >= 2
    assert client.post("/api/assistant/tasks/recover-interrupted").status_code == 200

    # 4. Proactive A0-A4 Engine + Continuous Personalization
    r_rule = client.post(
        "/api/proactive/rules",
        json={
            "rule_id": "r_e2e_a3",
            "title": "E2E 文件归档",
            "source": "file",
            "autonomy_level": "A3",
            "cooldown_seconds": 0,
        },
    )
    assert r_rule.status_code == 200
    evt = client.post(
        "/api/proactive/events",
        json={"source": "file", "title": "新光学规范.pdf"},
    )
    assert evt.status_code == 200
    assert evt.json()["actions"][0]["verified"] is True

    fb = client.post(
        "/api/personalization/feedback",
        json={"signal": "muted_topic", "topic": "广告"},
    )
    assert fb.status_code == 200
    assert client.get("/api/personalization/should-interrupt", params={"topic": "广告"}).json()["allow"] is False
    assert client.post("/api/personalization/unmute", json={"topic": "广告"}).status_code == 200
    assert client.get("/api/personalization/should-interrupt", params={"topic": "广告"}).json()["allow"] is True
