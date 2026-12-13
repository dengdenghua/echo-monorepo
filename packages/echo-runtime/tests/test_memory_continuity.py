"""Regression coverage for durable preference corrections and forget operations."""

from __future__ import annotations

import json
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

import pytest
from fastapi import FastAPI, Request
from fastapi.testclient import TestClient

from runtime.memory.runtime_state.hub import MemoryHub, MemoryQuery, format_records_for_prompt
from runtime.memory.semantics import MemoryAuthor
from runtime.memory.users import distill, user_store
from runtime.memory.users._memory_dense import _content_hash
from runtime.memory.users._memory_intelligence import estimate_tokens
from runtime.memory.users._memory_kg_bridge import kg_1hop_fact_boost
from runtime.safety.auth.scope import TenantScope
from runtime.sensing.gateway.memory_router import create_memory_router
from runtime.sensing.gateway.openai_gateway_router import _collect_profile_memories


@pytest.fixture(autouse=True)
def memory_home(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("ECHO_HOME", str(tmp_path))
    monkeypatch.setenv("ECHO_DATA_DIR", str(tmp_path / "data"))


@pytest.fixture
def client() -> TestClient:
    app = FastAPI()
    app.include_router(create_memory_router())
    return TestClient(app)


def _create(client: TestClient, content: str) -> dict[str, Any]:
    response = client.post(
        "/api/memory/facts",
        json={"content": content, "category": "preference", "pinned": True},
    )
    assert response.status_code == 200, response.text
    return response.json()["facts"][-1]


def test_preference_correction_and_forget_survive_restart(client: TestClient) -> None:
    original = _create(client, "始终用英文回复")
    correction = _create(client, "以后改用中文回复")
    result = client.post("/api/memory/retrieve", json={"query": "回复语言"}).json()
    assert [f["id"] for f in result["items"]] == [correction["id"]]
    old = client.get("/api/memory").json()["facts"][0]
    assert old["id"] == original["id"] and old["superseded_by"] == correction["id"]

    # A fresh interpreter must use the same durable file, without any server or model.
    def new_session() -> str:
        command = """
import json, os
from runtime.memory.runtime_state.hub import MemoryHub, MemoryQuery, format_records_for_prompt
hub = MemoryHub(repo_root=os.environ["ECHO_DATA_DIR"])
records = hub.retrieve(MemoryQuery(text="安排例会"))
print(json.dumps(format_records_for_prompt(records)))
"""
        output = subprocess.run(
            [sys.executable, "-c", command],
            cwd=Path(__file__).resolve().parents[1],
            check=True,
            capture_output=True,
            timeout=30,
        )
        return json.loads(output.stdout)

    prompt = new_session()
    assert "以后改用中文回复" in prompt and "英文" not in prompt
    assert client.delete(f"/api/memory/facts/{correction['id']}").status_code == 200
    assert new_session() == ""
    assert not user_store.relevant_memory_texts("英文回复")


def test_edit_refreshes_title_slot_conflicts_and_pin(client: TestClient) -> None:
    _create(client, "始终用英文回复")
    updated = _create(client, "叫我小陈")
    response = client.patch(
        f"/api/memory/facts/{updated['id']}",
        json={"content": "以后用中文回复", "pinned": False},
    )
    assert response.status_code == 200
    old, edited = response.json()["facts"]
    assert edited["title"] == edited["content"] == "以后用中文回复"
    assert edited["slot_key"] == "preferred_language"
    assert not edited["pinned"] and edited["layer"] == "L1"
    assert old["superseded_by"] == edited["id"]


@pytest.mark.parametrize(
    "metadata",
    [
        {"status": "superseded"},
        {"status": "archived"},
        {"status": "draft"},
        {"status": "rejected"},
        {"status": "invalid-state"},
        {"valid_until": "2000-01-01T00:00:00Z"},
        {"valid_from": "2099-01-01T00:00:00+08:00"},
        {"valid_until": "invalid-time"},
        {"superseded_by": "replacement"},
    ],
)
def test_inactive_facts_never_enter_context(metadata: dict[str, str], tmp_path: Path) -> None:
    fact = {"content": "confidential record", "pinned": True, **metadata}
    user_store.write_memory({"facts": [fact]})
    query = MemoryQuery(text="confidential")
    assert not MemoryHub(repo_root=tmp_path).retrieve(query)
    assert not user_store.relevant_memory_texts(query.text)
    assert not user_store.visible_facts_for_viewer(user_store.MemoryViewer(actor_id="local-user"))
    assert not distill.distill_user_memory()["buckets_written"]
    assert not user_store.get_memory_status()["active_facts"]


def _chat(messages: list[dict[str, str]]) -> tuple[list[str], int]:
    result = _collect_profile_memories(
        {}, Request({"type": "http"}), messages, None, agent_registry=None, require_auth=False
    )
    return result[4], result[5]


def test_old_turn_not_recaptured_after_forget(client: TestClient) -> None:
    history = [{"role": "user", "content": "请记住，始终用英文回复"}]
    assert _chat(history)[1] == 1
    assert client.delete("/api/memory").status_code == 200
    history.extend(
        [
            {"role": "assistant", "content": "OK"},
            {"role": "user", "content": "整理日程"},
        ]
    )
    assert _chat(history) == ([], 0)
    assert not user_store.read_memory()["facts"]


def test_untrusted_correction_cannot_replace_user_assertion(tmp_path: Path) -> None:
    scope = TenantScope("tenant-one", "actor")
    other = TenantScope("tenant-two", "actor")
    user_store.add_fact("始终用中文回复", tenant_scope=scope, author=MemoryAuthor.USER, pinned=True)
    user_store.add_fact("始终用英文回复", tenant_scope=scope, author=MemoryAuthor.MODEL)
    user_store.add_fact("始终用英文回复", tenant_scope=other, author=MemoryAuthor.USER, pinned=True)
    hub = MemoryHub(repo_root=tmp_path)
    for owner, expected in [(scope, "始终用中文回复"), (other, "始终用英文回复")]:
        records = hub.retrieve(MemoryQuery(text="回复", tenant_scope=owner))
        assert [r.content for r in records] == [expected]


def test_distillation_cannot_restore_forgotten_fact(monkeypatch: pytest.MonkeyPatch) -> None:
    user_store.add_fact("This preference is now stale")

    def delayed_summary(*args: Any) -> str:
        user_store.write_memory(user_store.empty_memory())
        return "stale summary"

    monkeypatch.setattr(distill, "_llm_summary", delayed_summary)
    distill.distill_user_memory(router=object())
    assert not user_store.read_memory()["facts"]
    assert "stale" not in json.dumps(user_store.read_memory())


def test_concurrent_updates_preserve_distinct_facts() -> None:
    texts = [f"Independent detail number {i}" for i in range(12)]
    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(user_store.add_fact, texts))
    assert sorted(f["content"] for f in user_store.read_memory()["facts"]) == sorted(texts)


def test_zero_injection_budget_disables_even_pinned_memory(tmp_path: Path) -> None:
    user_store.add_fact("Pinned detail", author=MemoryAuthor.USER, pinned=True)
    user_store.write_config({"max_injection_tokens": 0})
    assert user_store.relevant_memory_texts("detail") == []
    assert not format_records_for_prompt(
        MemoryHub(repo_root=tmp_path).retrieve(MemoryQuery("detail"))
    )


def test_forget_purges_summary_and_derived_indexes(client: TestClient, tmp_path: Path) -> None:
    secret = _create(client, "Call me withdrawnword")
    keep = _create(client, "retainedword")
    assert distill.distill_user_memory()["buckets_written"] > 0
    data = tmp_path / "data"
    cache = data / "user_memory_vectors.json"
    vectors = {_content_hash(f["content"]): [1.0] for f in (secret, keep)}
    cache.write_text(json.dumps({"vectors": vectors}), encoding="utf-8")
    kg = data / "user_memory_kg.db"
    assert secret["id"] in kg_1hop_fact_boost("withdrawnword", kg_path=kg)
    assert client.delete(f"/api/memory/facts/{secret['id']}").status_code == 200
    assert "withdrawnword" not in json.dumps(user_store.read_memory())
    assert "withdrawnword" not in (data / "user_memory.json.bak").read_text(encoding="utf-8")
    assert set(json.loads(cache.read_text())["vectors"]) == {_content_hash(keep["content"])}
    assert not kg_1hop_fact_boost("withdrawnword", kg_path=kg)
    assert keep["id"] in kg_1hop_fact_boost("retainedword", kg_path=kg)
    assert client.delete("/api/memory").status_code == 200
    assert not kg_1hop_fact_boost("retainedword", kg_path=kg)


def test_local_files_do_not_leak_into_named_tenant() -> None:
    user_store.add_fact("Local private reminder", owner="shared-name", pinned=True)
    viewer = user_store.MemoryViewer(actor_id="shared-name", tenant_id="named-tenant")
    assert not user_store.visible_facts_for_viewer(viewer)
    assert not user_store.relevant_memory_texts("reminder", viewer=viewer)
    Path("MEMORY.md").write_text("- Local private reminder", encoding="utf-8")
    hub = MemoryHub(repo_root=Path.cwd())
    assert not hub.retrieve(
        MemoryQuery("reminder", tenant_scope=TenantScope("named-tenant", "shared-name"))
    )


def test_preference_changes_respect_project_boundaries(client: TestClient) -> None:
    global_fact = _create(client, "始终用英文回复")
    scoped = user_store.add_fact(
        "以后改用中文回复", author=MemoryAuthor.USER, scope="project", project="one", pinned=True
    )
    assert scoped is not None
    assert (
        user_store.retrieve_tiered_memory("回复", project="two")["items"][0]["id"]
        == global_fact["id"]
    )
    assert [f["id"] for f in user_store.retrieve_tiered_memory("回复", project="one")["items"]] == [
        scoped["id"]
    ]


def test_same_batch_keeps_only_latest_instruction_and_respects_disabled_injection() -> None:
    messages = [
        {"role": "user", "content": "记住始终用英文回复"},
        {"role": "user", "content": "记住以后改用中文回复"},
    ]
    recalled, written = _chat(messages)
    assert written == 1 and len(recalled) == 1
    assert "中文" in recalled[0] and "英文" not in recalled[0]
    user_store.write_config({"injection_enabled": False})
    assert _chat(messages)[0] == []


def test_positive_injection_budget_is_a_total_limit(tmp_path: Path) -> None:
    for item in ("weekly meeting", "weekly review", "weekly updates"):
        user_store.add_fact(item, author=MemoryAuthor.USER, pinned=True)
    user_store.write_config({"max_injection_tokens": 6})
    records = MemoryHub(repo_root=tmp_path).retrieve(MemoryQuery("weekly"))
    assert len(records) == 1
    assert sum(estimate_tokens(record.content) for record in records) <= 6
    assert not user_store.relevant_memory_texts("weekly")


def test_concurrent_edits_with_same_snapshot_only_apply_once(client: TestClient) -> None:
    fact = _create(client, "原始偏好")
    url = f"/api/memory/facts/{fact['id']}"
    snapshot = {"expected_content": fact["content"], "expected_updated_at": fact["updatedAt"]}

    def update(value: str) -> int:
        return client.patch(url, json={**snapshot, "content": value}).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        statuses = list(pool.map(update, ("第一次更新", "第二次更新")))
    assert sorted(statuses) == [200, 409]
    persisted = client.get("/api/memory").json()["facts"][0]
    assert persisted["content"] == ("第一次更新" if statuses[0] == 200 else "第二次更新")
    assert persisted["asset_version"] == fact["asset_version"] + 1


def test_each_edit_precondition_and_inactive_state_returns_conflict(client: TestClient) -> None:
    fact = _create(client, "Current value")
    url = f"/api/memory/facts/{fact['id']}"
    for guard in [{"expected_content": "outdated"}, {"expected_updated_at": "stale"}]:
        assert client.patch(url, json={**guard, "content": "changed"}).status_code == 409
    assert client.patch(url, json={"status": "archived"}).status_code == 200
    body = {"expected_content": fact["content"], "content": "changed"}
    assert client.patch(url, json=body).status_code == 409
    assert client.delete(url).status_code == 200
    assert client.patch(url, json=body).status_code == 409
    assert client.patch(url, json={"content": "legacy"}).status_code == 404
