"""Comprehensive tests for Echo Memory V2 upgrades."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from runtime.memory import user_store
from runtime.memory.users._memory_intelligence import (
    evaluate_write_gate,
    redact_sensitive_memory_text,
    run_memory_benchmark,
)
from runtime.memory.users.distill import distill_user_memory
from runtime.platform.ui.app import create_app


def test_write_gate_filters_noise_and_secrets_and_redacts_otp() -> None:
    assert evaluate_write_gate("好的", source="chat")[0] is False
    assert evaluate_write_gate("ok", source="chat")[0] is False
    assert evaluate_write_gate("今天天气怎么样", source="chat")[0] is False
    assert evaluate_write_gate("我的登录验证码是 482910，请勿转发", source="chat")[0] is False
    assert evaluate_write_gate("每次部署必须先运行 pytest 回归测试", source="chat")[0] is True
    scrubbed, changed = redact_sensitive_memory_text("银行动态码 991204 和 sk-secretkey123456")
    assert changed is True
    assert "991204" not in scrubbed
    assert "sk-secretkey123456" not in scrubbed


def test_conflict_superseding_bitemporal_and_distill_skip(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.chdir(tmp_path)

    old_arch = user_store.add_fact(
        "桌面端使用 Electron 封装壳",
        category="architecture",
        source="manual",
    )
    assert old_arch is not None

    new_arch = user_store.add_fact(
        "我们不要 Electron，改用 Echo-Shell 原生壳",
        category="architecture",
        source="manual",
    )
    assert new_arch is not None

    mem = user_store.read_memory()
    by_id = {f["id"]: f for f in mem["facts"]}
    assert by_id[old_arch["id"]]["status"] == "superseded"
    assert by_id[old_arch["id"]]["superseded_by"] == new_arch["id"]
    assert by_id[old_arch["id"]]["valid_until"]
    assert by_id[new_arch["id"]]["status"] == "active"

    # Active search only returns Echo-Shell, excludes superseded Electron note
    hits = user_store.search_facts("Electron Echo-Shell 桌面", semantic=True)
    assert len(hits) == 1
    assert hits[0]["id"] == new_arch["id"]

    # Bucket distillation skips superseded facts
    res = distill_user_memory()
    assert res["ok"] is True
    mem_after = user_store.read_memory()
    work_summary = mem_after["user"]["workContext"]["summary"]
    assert "Echo-Shell" in work_summary
    assert "使用 Electron 封装壳" not in work_summary


def test_l0_pinning_intent_routing_and_hit_reinforcement(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.chdir(tmp_path)

    rule = user_store.add_fact(
        "绝对禁忌：禁止直接 push 到 main 分支",
        category="rule",
        source="manual",
        pinned=True,
    )
    food = user_store.add_fact(
        "饮食偏好：不吃香菜也不喝冰水",
        category="personal",
        source="manual",
    )
    code_fact = user_store.add_fact(
        "代码部署统一在 echo-monorepo 运行 pytest",
        category="project",
        source="manual",
    )
    assert rule and food and code_fact

    retrieved = user_store.retrieve_tiered_memory(
        "echo-monorepo 代码部署流程",
        intent="auto",
        record_hits=True,
    )
    assert retrieved["intent"] == "coding"
    assert any(f["id"] == rule["id"] for f in retrieved["l0_facts"])
    assert retrieved["l1_facts"] and retrieved["l1_facts"][0]["id"] == code_fact["id"]

    # Hit count incremented on recalled facts
    refreshed = {f["id"]: f for f in user_store.read_memory()["facts"]}
    assert refreshed[rule["id"]]["hit_count"] == 1
    assert refreshed[code_fact["id"]]["hit_count"] == 1


def test_consolidation_and_mobile_sync_router_and_benchmark(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.chdir(tmp_path)

    # Seed one stale low-confidence unpinned note + conflicting pair written without conflict resolution
    stale_ts = (datetime.now(UTC) - timedelta(days=45)).isoformat()
    user_store.write_memory(
        {
            "version": "1",
            "facts": [
                {
                    "id": "stale_low",
                    "content": "临时查看过一次天气",
                    "category": "context",
                    "confidence": 0.3,
                    "hit_count": 0,
                    "createdAt": stale_ts,
                    "updatedAt": stale_ts,
                    "status": "active",
                },
                {
                    "id": "city_old",
                    "content": "目前住在上海",
                    "category": "profile",
                    "status": "active",
                },
                {
                    "id": "city_new",
                    "content": "已经搬去深圳定居",
                    "category": "profile",
                    "status": "active",
                },
            ],
        }
    )

    client = TestClient(create_app())

    con = client.post("/api/memory/consolidate")
    assert con.status_code == 200
    cbody = con.json()
    assert cbody["ok"] is True
    assert cbody["superseded_count"] == 1
    assert cbody["archived_count"] == 1
    assert cbody["active_count"] == 1

    # Pin city_new via endpoint
    pin_res = client.post("/api/memory/facts/city_new/pin", json={"pinned": True})
    assert pin_res.status_code == 200
    facts_map = {f["id"]: f for f in pin_res.json()["facts"]}
    assert facts_map["city_new"]["pinned"] is True
    assert facts_map["city_new"]["layer"] == "L0"

    # Cross-device sync from echo-mobile filters trivial noise + redacts OTP + returns delta
    sync_res = client.post(
        "/api/memory/sync",
        json={
            "device_id": "echo-mobile-pixel9",
            "cursor": "",
            "push_facts": [
                {"content": "好的", "category": "chat"},
                {"content": "快递验证码 519283 已签收", "category": "personal"},
                {"content": "每周五下午 4 点提醒提交周报", "category": "work"},
            ],
        },
    )
    assert sync_res.status_code == 200
    sbody = sync_res.json()
    assert sbody["ok"] is True
    assert sbody["pushed_accepted"] >= 1
    assert sbody["pushed_rejected"] >= 1
    assert any("每周五下午 4 点提醒提交周报" in f["content"] for f in sbody["pull_facts"])

    # Retrieve tiered via HTTP
    ret_res = client.post(
        "/api/memory/retrieve",
        json={"query": "每周五 周报", "record_hits": True},
    )
    assert ret_res.status_code == 200
    rbody = ret_res.json()
    assert any(f["id"] == "city_new" for f in rbody["l0_facts"])
    assert any("每周五" in f["content"] for f in rbody["l1_facts"])

    # Before vs After Benchmark via API & direct
    bench = client.post("/api/memory/benchmark/run")
    assert bench.status_code == 200
    bbody = bench.json()
    assert bbody["v2_passed"] == 8
    assert bbody["total"] == 8
    assert bbody["v2_passed"] > bbody["baseline_passed"]
    assert bbody["grade"] == "S+"
    assert run_memory_benchmark()["improvement_pp"] > 0

    status_res = client.get("/api/memory/status")
    assert status_res.status_code == 200
    st = status_res.json()
    assert st["version"] == "2.5"
    assert st["mobile_sync_ready"] is True
    assert "knowledge_graph" in st
    assert "embedding" in st


def test_dense_vector_cache_bilingual_and_kg_1hop(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.chdir(tmp_path)

    from runtime.memory.hemolymph import embedding_backend
    from runtime.memory.users._memory_kg_bridge import kg_stats

    embed_calls: list[list[str]] = []

    def _fake_embed_texts(texts: list[str]) -> list[list[float]]:
        embed_calls.append(list(texts))
        out: list[list[float]] = []
        for t in texts:
            low = t.lower()
            # 3-dim semantic space: [db/sql, deploy/ops, residence/life]
            out.append(
                [
                    1.0
                    if any(k in low for k in ("sqlite", "database", "lock", "数据库", "wal"))
                    else 0.0,
                    1.0 if any(k in low for k in ("deploy", "pytest", "部署")) else 0.0,
                    1.0
                    if any(k in low for k in ("live", "city", "shenzhen", "定居", "深圳"))
                    else 0.0,
                ]
            )
        return out

    monkeypatch.setattr(embedding_backend, "embed_texts", _fake_embed_texts)
    monkeypatch.setattr(embedding_backend, "available", lambda: True)

    f1 = user_store.add_fact(
        "本地 SQLite 数据库锁死时启用 WAL 模式排查", category="architecture", source="manual"
    )
    f2 = user_store.add_fact("张敏主要负责 Q4 商业化评审", category="project", source="manual")
    f3 = user_store.add_fact("张敏同时对接企业云盘审计交付", category="project", source="manual")
    assert f1 and f2 and f3

    # First search populates user_memory_vectors.json for the 3 facts + query
    hits = user_store.search_facts("database lock error", semantic=True)
    assert hits and hits[0]["id"] == f1["id"]
    vec_file = tmp_path / "data" / "user_memory_vectors.json"
    assert vec_file.is_file()
    assert len(embed_calls[-1]) == 4  # query + 3 uncached facts

    # Second search reuses cached fact vectors -> only embeds query!
    hits2 = user_store.search_facts("SQLite WAL", semantic=True)
    assert hits2 and hits2[0]["id"] == f1["id"]
    assert len(embed_calls[-1]) == 1  # only query needed embedding

    # Entity 1-hop links 张敏's audit delivery alongside Q4 review
    kg_hits = user_store.search_facts("Q4 商业化评审", semantic=True)
    kg_ids = [h["id"] for h in kg_hits]
    assert f2["id"] in kg_ids
    assert f3["id"] in kg_ids

    kg_file = tmp_path / "data" / "user_memory_kg.db"
    stats = kg_stats(kg_file)
    assert stats["active_triples"] >= 2

    status = user_store.get_memory_status()
    assert status["embedding"]["dense_available"] is True
    assert status["embedding"]["cached_vectors"] == 3
    assert status["knowledge_graph"]["active_triples"] >= 2
