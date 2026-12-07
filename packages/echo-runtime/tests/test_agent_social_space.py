# ruff: noqa: E402
"""Tests for per-agent social space store, API routes, and profile wire metadata."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

fastapi = pytest.importorskip("fastapi")
from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from runtime.core.graph_runtime import GraphRuntime
from runtime.execution.agents import (
    AgentRegistry,
    make_admin_agent,
    make_all_agent_presets,
    social_store,
)
from runtime.memory.learning.turn_scoring import TurnScore
from runtime.sensing.gateway.agents_router import create_agents_router


class _FakeExecutor:
    journal = None


def _rt() -> GraphRuntime:
    return GraphRuntime(executor=_FakeExecutor(), journal=None)


def _setup_agent_dir(root: Path, agent_id: str, *, with_diary: bool = False) -> Path:
    agent_dir = root / agent_id
    (agent_dir / "agent-core" / "diary").mkdir(parents=True, exist_ok=True)
    (agent_dir / "sessions").mkdir(parents=True, exist_ok=True)
    profile = {
        "id": agent_id,
        "name": agent_id.capitalize(),
        "description": f"{agent_id} description",
        "category": "coder",
        "tags": ["echo-universe", "engineering"],
        "character_profile": {
            "epithet": "Systems Architect",
            "quote": "Measure twice, cut once.",
            "intro": "Builds reliable systems.",
            "quirks": ["Always checks logs first."],
            "likes": ["Clean diffs"],
            "current_state": ["Watching CI gates."],
        },
    }
    (agent_dir / "profile.jsonc").write_text(json.dumps(profile), encoding="utf-8")
    if with_diary:
        (agent_dir / "agent-core" / "diary" / "2026-11-24.md").write_text(
            "## 14:20:05\n\nVerified end-to-end streaming receipts.\n",
            encoding="utf-8",
        )
    return agent_dir


class TestSocialStore:
    def test_seed_diary_and_zero_percent_metrics(self, tmp_path: Path, monkeypatch):
        storage_path = tmp_path / "social.json"
        agents_root = tmp_path / "agents"
        _setup_agent_dir(agents_root, "kane", with_diary=True)
        _setup_agent_dir(agents_root, "zero", with_diary=False)

        scores = [
            TurnScore(
                ts="2026-11-25T10:00:00Z",
                agent_id="kane",
                score=0.0,
                reason="tool_errors",
                soul_hash="abc12345",
                rounds=4,
                input_tokens=100,
                output_tokens=50,
                turn_id="turn_1",
            )
        ]
        monkeypatch.setattr(social_store, "read_recent_scores", lambda agent_id, limit=200: scores)

        space = social_store.get_agent_social_space(
            "kane",
            actor_id="user_a",
            equipped_skills_count=12,
            storage_path=storage_path,
            agents_root=agents_root,
        )
        assert space["metrics"]["turns_total"] == 1
        assert space["metrics"]["success_rate"] == 0.0
        assert space["metrics"]["equipped_skills_count"] == 12
        assert space["metrics"]["diary_count"] == 1
        assert any(m["source"] == "seed" for m in space["moments"])
        assert any(j["source"] == "diary" and j["readonly"] for j in space["journal"])
        assert any(j["source"] == "turn_score" and j["readonly"] for j in space["journal"])
        assert any(p["agent_id"] == "zero" for p in space["peers"])

        # Deleting seeded starter moment stays deleted across subsequent reads
        seed_id = space["moments"][0]["id"]
        assert social_store.delete_moment("kane", seed_id, storage_path=storage_path) is True
        space_after = social_store.get_agent_social_space(
            "kane",
            actor_id="user_a",
            storage_path=storage_path,
            agents_root=agents_root,
        )
        assert all(m["id"] != seed_id for m in space_after["moments"])

    def test_follow_moments_comments_and_journal_sync(self, tmp_path: Path, monkeypatch):
        storage_path = tmp_path / "social.json"
        agents_root = tmp_path / "agents"
        _setup_agent_dir(agents_root, "kane", with_diary=False)
        monkeypatch.setattr(social_store, "read_recent_scores", lambda agent_id, limit=200: [])

        updated = social_store.update_social_profile(
            "kane",
            actor_id="u1",
            status_text="Auditing code",
            mood="inspired",
            signature="Ship clean telemetry.",
            storage_path=storage_path,
            agents_root=agents_root,
        )
        assert updated["mood"] == "inspired"
        assert updated["status_text"] == "Auditing code"

        follow1 = social_store.toggle_follow(
            "kane", actor_id="u1", storage_path=storage_path, agents_root=agents_root
        )
        assert follow1 == {"following_by_me": True, "followers_count": 1}

        draft = social_store.auto_draft_moment(
            "kane", storage_path=storage_path, agents_root=agents_root
        )
        assert draft["content"]

        moment = social_store.create_moment(
            "kane",
            actor_id="u1",
            content="Debugged race condition.",
            mood="focused",
            tags=["rust", "debug"],
            pinned=True,
            storage_path=storage_path,
            agents_root=agents_root,
        )
        assert moment["pinned"] is True

        liked = social_store.toggle_moment_like(
            "kane", moment["id"], actor_id="u1", storage_path=storage_path
        )
        assert liked == {"id": moment["id"], "liked_by_me": True, "likes_count": 1}

        comment = social_store.add_moment_comment(
            "kane",
            moment["id"],
            actor_id="u1",
            content="Nice catch!",
            storage_path=storage_path,
            agents_root=agents_root,
        )
        assert comment["content"] == "Nice catch!"

        created_journal = social_store.create_journal_entry(
            "kane",
            actor_id="u1",
            title="Stabilized WebSocket",
            content="Added reconnect jitter.",
            category="milestone",
            tags=["ws"],
            share_to_moments=True,
            storage_path=storage_path,
            agents_root=agents_root,
        )
        assert created_journal["entry"]["linked_moment_id"] is not None
        assert created_journal["moment"]["kind"] == "milestone"

        space = social_store.get_agent_social_space(
            "kane",
            actor_id="u1",
            storage_path=storage_path,
            agents_root=agents_root,
        )
        assert space["profile"]["following_by_me"] is True
        assert len(space["journal"]) >= 1
        assert (
            social_store.delete_journal_entry(
                "kane",
                created_journal["entry"]["id"],
                storage_path=storage_path,
            )
            is True
        )


class TestAgentsSocialRouter:
    def test_profile_wire_and_social_endpoints(self, tmp_path: Path, monkeypatch):
        storage_path = tmp_path / "router_social.json"
        monkeypatch.setattr(
            social_store,
            "_default_storage_path",
            lambda p=None: storage_path if p is None else Path(p),
        )

        reg = AgentRegistry()
        reg.register_all(make_all_agent_presets(_rt()))
        reg.register(make_admin_agent(_rt()))

        app = FastAPI()
        app.include_router(create_agents_router(registry=reg))
        client = TestClient(app)

        detail_resp = client.get("/api/agents/kane")
        assert detail_resp.status_code == 200
        detail = detail_resp.json()
        assert detail["category"] == "coder"
        assert "echo-universe" in detail["tags"]
        assert detail["character_profile"]["epithet"]

        social_resp = client.get("/api/agents/kane/social")
        assert social_resp.status_code == 200
        social = social_resp.json()
        assert social["agent_id"] == "kane"
        assert len(social["moments"]) >= 1

        follow_resp = client.post("/api/agents/kane/social/follow")
        assert follow_resp.status_code == 200
        assert follow_resp.json()["following_by_me"] is True

        post_resp = client.post(
            "/api/agents/kane/social/moments",
            json={"content": "Router test moment", "mood": "focused", "tags": ["ci"]},
        )
        assert post_resp.status_code == 201
        moment_id = post_resp.json()["id"]

        like_resp = client.post(f"/api/agents/kane/social/moments/{moment_id}/like")
        assert like_resp.status_code == 200
        assert like_resp.json()["liked_by_me"] is True

        comment_resp = client.post(
            f"/api/agents/kane/social/moments/{moment_id}/comments",
            json={"content": "Looks solid"},
        )
        assert comment_resp.status_code == 201

        journal_resp = client.post(
            "/api/agents/kane/social/journal",
            json={
                "title": "Test Entry",
                "content": "Recorded milestone",
                "category": "milestone",
                "share_to_moments": True,
            },
        )
        assert journal_resp.status_code == 201
        entry_id = journal_resp.json()["entry"]["id"]

        assert client.delete(f"/api/agents/kane/social/moments/{moment_id}").status_code == 200
        assert client.delete(f"/api/agents/kane/social/journal/{entry_id}").status_code == 200
        assert client.get("/api/agents/..%2Fetc/social").status_code in (400, 404)
