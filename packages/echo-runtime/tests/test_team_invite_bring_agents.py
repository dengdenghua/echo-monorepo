"""Tests for Bring Your Own AI when accepting a Team Room invitation."""

from __future__ import annotations

from pathlib import Path

import pytest

fastapi = pytest.importorskip("fastapi")
from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from starlette.requests import Request  # noqa: E402

from runtime.memory.cowork.group_store import GroupStore  # noqa: E402
from runtime.sensing.gateway.team_rooms_router import create_team_rooms_router  # noqa: E402


def _make_agent(name: str, display_name: str | None = None) -> dict:
    return {
        "name": name,
        "display_name": display_name or name.title(),
        "description": f"{name} specialist",
        "model": None,
        "tool_groups": None,
    }


def _dummy_request() -> Request:
    return Request({"type": "http", "headers": [], "query_string": b""})


def _client_with_group_store(tmp_path: Path):
    group_store = GroupStore(base_dir=tmp_path / "group")
    app = FastAPI()
    team_router = create_team_rooms_router(
        state_path=tmp_path / "team_rooms.json",
        group_store=group_store,
    )
    app.include_router(team_router)
    return TestClient(app), group_store, team_router


def test_member_invite_enrolls_brought_agents_with_from_join(tmp_path: Path) -> None:
    client, group_store, team_router = _client_with_group_store(tmp_path)
    team = team_router.create_team_from_payload(
        _dummy_request(),
        {
            "name": "Engineering",
            "members": [_make_agent("general", "Echo")],
            "leaderId": "general",
            "thread_id": "thread-join-1",
        },
    )

    invite = client.post(
        f"/api/teams/{team['id']}/invite",
        json={"role": "member"},
    ).json()

    joined = client.post(
        f"/api/team-invites/{invite['invite_token']}/join",
        json={
            "display_name": "Bob",
            "participant_id": "bob",
            "bring_agents": [
                _make_agent("general", "Duplicate"),
                _make_agent("reviewer", "Reviewer"),
                _make_agent("tester", "Tester"),
                _make_agent("docs", "Docs"),
            ],
        },
    )
    assert joined.status_code == 200, joined.text
    payload = joined.json()
    assert payload["brought_agents"] == ["reviewer", "tester", "docs"]

    members = payload["team"]["members"]
    brought = {m["name"]: m for m in members if m["name"] in {"reviewer", "tester", "docs"}}
    assert set(brought) == {"reviewer", "tester", "docs"}
    assert all(m["brought_by"] == "bob" for m in brought.values())

    state = group_store.state("thread-join-1")
    for agent_name in ("reviewer", "tester", "docs"):
        enrolled = state.member(agent_name)
        assert enrolled is not None
        assert enrolled.kind == "agent"
        assert enrolled.grant.scope == "from_join"

    too_many = client.post(
        f"/api/team-invites/{invite['invite_token']}/join",
        json={
            "display_name": "Carol",
            "participant_id": "carol",
            "bring_agents": [_make_agent(f"extra_{idx}") for idx in range(6)],
        },
    )
    assert too_many.status_code == 422


def test_viewer_invite_ignores_brought_agents(tmp_path: Path) -> None:
    client, group_store, team_router = _client_with_group_store(tmp_path)
    team = team_router.create_team_from_payload(
        _dummy_request(),
        {
            "name": "Readonly Room",
            "members": [_make_agent("general", "Echo")],
            "leaderId": "general",
            "thread_id": "thread-viewer-1",
        },
    )

    invite = client.post(
        f"/api/teams/{team['id']}/invite",
        json={"role": "viewer"},
    ).json()

    joined = client.post(
        f"/api/team-invites/{invite['invite_token']}/join",
        json={
            "display_name": "Viewer Eve",
            "participant_id": "eve",
            "bring_agents": [_make_agent("spy", "Spy")],
        },
    )
    assert joined.status_code == 200, joined.text
    payload = joined.json()
    assert payload["brought_agents"] == []
    assert [m["name"] for m in payload["team"]["members"]] == ["general"]
    assert group_store.state("thread-viewer-1").member("spy") is None
