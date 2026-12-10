from __future__ import annotations

import asyncio
import time
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.platform.ui._app_auth import _LEGACY_CONTROL_PLANE_PREFIXES
from runtime.safety.auth import Identity, IdentityStore
from runtime.sensing.gateway.automations_router import create_automations_router
from runtime.sensing.gateway.automations_runner import AutomationExecutor
from runtime.sensing.gateway.automations_store import AutomationsStore


class _FakeRuntime:
    def __init__(self, *, text: str = "巡检完成，无异常", fail: bool = False) -> None:
        self.calls: list[dict] = []
        self._text = text
        self._fail = fail

    async def start_turn(self, params: dict, emitter) -> SimpleNamespace:
        self.calls.append(params)
        await emitter.notify(
            "item/agentMessage/delta",
            {"itemId": "itm_1", "delta": self._text},
        )
        await emitter.notify(
            "item/completed",
            {
                "item": {
                    "id": "itm_fc",
                    "type": "fileChange",
                    "changes": [{"path": "src/app.py"}],
                }
            },
        )
        await emitter.notify(
            "item/completed",
            {"item": {"id": "itm_1", "type": "agentMessage", "text": self._text}},
        )
        return SimpleNamespace(
            id="trn_test_1",
            status="failed" if self._fail else "completed",
            items=[],
        )


def _build_client(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    *,
    runtime: _FakeRuntime | None = None,
    identity_store: IdentityStore | None = None,
    require_auth: bool = False,
):
    monkeypatch.setenv("ECHO_FS_ALLOWED_ROOTS", str(tmp_path))
    store = AutomationsStore(tmp_path / "automations.json")
    executor = AutomationExecutor(
        store,
        lambda: runtime,
        worktree_creator=lambda cwd: (str(Path(cwd) / ".wt-auto"), "echo/auto-test"),
    )
    app = FastAPI()
    app.include_router(
        create_automations_router(
            store=store,
            executor=executor,
            identity_store=identity_store,
            require_auth=require_auth,
        )
    )
    return TestClient(app), store, executor


def test_legacy_control_plane_includes_automations() -> None:
    assert "/api/automations" in _LEGACY_CONTROL_PLANE_PREFIXES


def test_automations_crud_manual_run_and_inbox_lifecycle(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    repo_dir = tmp_path / "repo"
    repo_dir.mkdir()
    runtime = _FakeRuntime(text="已跑通单测并生成报告")
    client, _store, _executor = _build_client(tmp_path, monkeypatch, runtime=runtime)

    with client:
        bad = client.post(
            "/api/automations",
            json={"name": "Bad", "prompt": "hi", "cron_expression": "not a cron"},
        )
        assert bad.status_code == 400

        created = client.post(
            "/api/automations",
            json={
                "name": "每日代码巡检",
                "prompt": "运行单测并总结改动",
                "cwd": str(repo_dir),
                "use_worktree": True,
                "execution_engine": "codex",
                "sandbox_mode": "workspaceWrite",
                "schedule_kind": "daily",
                "cron_expression": "0 9 * * *",
                "timezone": "Asia/Shanghai",
                "enabled": True,
            },
        )
        assert created.status_code == 201
        auto = created.json()["automation"]
        auto_id = auto["id"]
        assert auto["next_run_at"]

        listed = client.get("/api/automations")
        assert listed.status_code == 200
        assert len(listed.json()["automations"]) == 1
        assert listed.json()["summary"]["total"] == 1

        run_resp = client.post(f"/api/automations/{auto_id}/run")
        assert run_resp.status_code == 200
        run_id = run_resp.json()["run"]["id"]

        runs: list[dict] = []
        for _ in range(50):
            runs = client.get("/api/automations/runs").json()["runs"]
            if runs and runs[0]["status"] != "running":
                break
            time.sleep(0.02)
        assert len(runs) == 1
        assert runs[0]["id"] == run_id
        assert runs[0]["status"] == "completed"
        assert runs[0]["summary"] == "已跑通单测并生成报告"
        assert runs[0]["worktree_branch"] == "echo/auto-test"
        assert runs[0]["changed_files"] == ["src/app.py"]
        assert runtime.calls[0]["executionEngine"] == "codex"
        assert runtime.calls[0]["cwd"].endswith(".wt-auto")

        archived = client.patch(f"/api/automations/runs/{run_id}", json={"inbox_state": "archived"})
        assert archived.status_code == 200
        assert archived.json()["run"]["inbox_state"] == "archived"

        unread = client.get("/api/automations/runs", params={"inbox_state": "unread"}).json()[
            "runs"
        ]
        assert unread == []

        updated = client.patch(f"/api/automations/{auto_id}", json={"enabled": False})
        assert updated.status_code == 200
        assert updated.json()["automation"]["next_run_at"] is None

        assert client.delete(f"/api/automations/runs/{run_id}").status_code == 200
        assert client.delete(f"/api/automations/{auto_id}").status_code == 200


@pytest.mark.asyncio
async def test_scheduler_tick_once_triggers_due_automation_and_blocks_overlap(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    started = asyncio.Event()
    release = asyncio.Event()

    class _SlowRuntime(_FakeRuntime):
        async def start_turn(self, params: dict, emitter) -> SimpleNamespace:
            self.calls.append(params)
            started.set()
            await release.wait()
            return SimpleNamespace(id="trn_slow", status="completed", items=[])

    runtime = _SlowRuntime()
    store = AutomationsStore(tmp_path / "store.json")
    executor = AutomationExecutor(store, lambda: runtime)

    past_now = datetime.now(UTC) - timedelta(hours=2)
    created = store.create_automation(
        {
            "name": "Slow Job",
            "prompt": "do work",
            "cron_expression": "0 * * * *",
            "timezone": "UTC",
        },
        scope=None,
        now_utc=past_now,
    )
    triggered = await executor.tick_once()
    assert len(triggered) == 1
    await started.wait()

    with pytest.raises(RuntimeError, match="already_running"):
        await executor.trigger_run(created["id"])

    cancelled = await executor.cancel_run(triggered[0]["id"])
    assert cancelled is not None
    assert cancelled["status"] == "cancelled"
    release.set()


def test_automations_require_auth_and_isolate_tenants(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    identities = IdentityStore()
    identities.add(
        Identity(actor_id="alice", roles=("operator",)),
        api_key_plaintext="sk-alice-test",
    )
    identities.add(
        Identity(actor_id="bob", roles=("operator",)),
        api_key_plaintext="sk-bob-test",
    )
    runtime = _FakeRuntime()
    client, _store, _executor = _build_client(
        tmp_path,
        monkeypatch,
        runtime=runtime,
        identity_store=identities,
        require_auth=True,
    )

    assert client.get("/api/automations").status_code == 401
    alice = {"Authorization": "Bearer sk-alice-test"}
    bob = {"Authorization": "Bearer sk-bob-test"}

    res = client.post(
        "/api/automations",
        headers=alice,
        json={"name": "Alice Job", "prompt": "check"},
    )
    assert res.status_code == 201
    auto_id = res.json()["automation"]["id"]

    assert client.get("/api/automations", headers=bob).json()["automations"] == []
    assert client.post(f"/api/automations/{auto_id}/run", headers=bob).status_code == 404
