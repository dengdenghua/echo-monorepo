"""Tests for P1+P2+P3 Swarm Control Tower, Shared Board, Watchdog & Worktree Mesh."""

from __future__ import annotations

import threading
import time
from pathlib import Path
from typing import Any

from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.execution.arms.base import ArmPool
from runtime.execution.suckers import Skill, SkillRegistry
from runtime.execution.swarm import SwarmRuntime, SwarmSessionManager
from runtime.execution.swarm.drive import build_arm_pool_from_registry
from runtime.platform.models import (
    ArmId,
    ArmResult,
    Budget,
    BudgetLimits,
    BudgetSpec,
    SkillId,
    TaskGraph,
    TaskNode,
    new_id,
)
from runtime.safety.chromatophores import SignalBus
from runtime.sensing.gateway.swarm_router import create_swarm_router


def _wait_until(predicate: Any, *, timeout: float = 3.0) -> None:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if predicate():
            return
        time.sleep(0.02)
    raise AssertionError("condition was not satisfied before timeout")


def test_session_board_mention_steering_model_switch_and_persistence(tmp_path: Path) -> None:
    storage = tmp_path / "sessions.json"
    prompts_seen: list[tuple[str, str, str]] = []

    def _runner(_session: Any, worker: Any, prompt: str) -> dict[str, Any]:
        prompts_seen.append((worker.name, worker.model, prompt))
        return {
            "status": "completed",
            "result": f"{worker.name} done with model={worker.model or 'default'}",
            "candidate_patch_hash": "a" * 64 if worker.workspace_mode == "worktree" else None,
        }

    mgr = SwarmSessionManager(storage_path=storage, worker_runner=_runner)
    session = mgr.create_session(
        "Repo Audit",
        "Check modules in parallel",
        fallback_models=["gpt-4o-mini"],
    )
    w1 = mgr.add_worker(
        session.session_id,
        name="coder-1",
        role="coder",
        brief="Fix parser bug",
        model="claude-3-7",
        workspace_mode="worktree",
    )
    assert w1.workspace_mode == "worktree"

    _wait_until(
        lambda: (
            (mgr.get_session(session.session_id) or session).workers["coder-1"].status
            == "completed"
        )
    )
    done = mgr.get_session(session.session_id)
    assert done is not None
    assert done.workers["coder-1"].candidate_patch_hash == "a" * 64

    # @mention on the shared board wakes a completed worker and injects context
    msg = mgr.post_message(
        session.session_id,
        sender="architect",
        content="@coder-1 请补充边界空值测试",
    )
    assert "coder-1" in msg.mentions
    _wait_until(lambda: len(prompts_seen) >= 2)
    assert "请补充边界空值测试" in prompts_seen[-1][2]

    # Steer + hot model switch
    mgr.steer_worker(session.session_id, "coder-1", "顺便跑 ruff check")
    _wait_until(lambda: len(prompts_seen) >= 3)
    switched = mgr.switch_worker_model(
        session.session_id, "coder-1", "gpt-4.1", reason="quota", retry=True
    )
    _wait_until(lambda: len(prompts_seen) >= 4)
    assert switched.model == "gpt-4.1"
    assert prompts_seen[-1][1] == "gpt-4.1"

    # Kill marks cancelled cleanly
    killed = mgr.kill_worker(session.session_id, "coder-1")
    assert killed.status == "cancelled"

    # Reload from disk preserves durable state
    reloaded = SwarmSessionManager(storage_path=storage)
    restored = reloaded.get_session(session.session_id)
    assert restored is not None
    assert "coder-1" in restored.workers
    assert len(restored.messages) >= 5


def test_session_watchdog_stalls_and_degraded_retries(tmp_path: Path) -> None:
    gate = threading.Event()
    calls: list[str] = []

    def _runner(_session: Any, worker: Any, _prompt: str) -> dict[str, Any]:
        calls.append(worker.model)
        if len(calls) == 1:
            gate.wait(timeout=1.5)
            return {"status": "completed", "result": "late"}
        return {"status": "completed", "result": f"recovered on {worker.model}"}

    mgr = SwarmSessionManager(storage_path=tmp_path / "watchdog.json", worker_runner=_runner)
    session = mgr.create_session(
        "Watchdog Test",
        "Detect stall and downgrade model",
        watchdog_timeout_s=5.0,
        fallback_models=["gpt-4o-mini"],
    )
    mgr.add_worker(
        session.session_id,
        name="worker-a",
        role="researcher",
        brief="Slow primary task",
        model="primary-pro",
    )
    _wait_until(lambda: len(calls) == 1)

    future_ts = time.time() + 10.0
    alerts = mgr.check_watchdogs(session.session_id, now=future_ts)
    assert len(alerts) == 1
    assert alerts[0]["worker"] == "worker-a"
    assert alerts[0]["auto_retried"] is True
    assert alerts[0]["fallback_model"] == "gpt-4o-mini"

    _wait_until(lambda: len(calls) == 2)
    _wait_until(
        lambda: (
            (mgr.get_session(session.session_id) or session).workers["worker-a"].status
            == "completed"
        )
    )
    gate.set()
    final = mgr.get_session(session.session_id)
    assert final is not None
    assert final.workers["worker-a"].model == "gpt-4o-mini"
    assert any(m.kind == "watchdog" for m in final.messages)


class _HungArm:
    def __init__(self, arm_id: str, release: threading.Event) -> None:
        self.arm_id = ArmId(arm_id)
        self.affinity = ["general"]
        self.allowed_skills = [SkillId("slow_skill")]
        self._release = release

    def can_handle(self, _task: Any) -> bool:
        return True

    def handle(self, assignment: Any, _budget: Any) -> ArmResult:
        self._release.wait(timeout=2.0)
        return ArmResult(arm_id=self.arm_id, task_id=assignment.subgraph.task_id, status="success")


def test_runtime_watchdog_and_worktree_arm_pool() -> None:
    registry = SkillRegistry()
    for name in ("write_file", "shell_exec", "computer_click"):
        registry.register(
            Skill(
                name=name,
                trusted_source=f"skill://public/{name}",
                handler=lambda **_kw: {"ok": True},
                affinity=["dangerous"],
            ),
            verify_tests=False,
        )

    isolated_pool = build_arm_pool_from_registry(registry, runtime=None, worktree_isolated=True)
    allowed_names = {str(skill) for arm in isolated_pool.all_arms() for skill in arm.allowed_skills}
    assert "write_file" in allowed_names
    assert "shell_exec" in allowed_names
    assert "computer_click" not in allowed_names

    release = threading.Event()
    bus = SignalBus()
    signals: list[Any] = []
    stalls: list[dict[str, Any]] = []
    bus.subscribe("arm.stalled", signals.append)

    rt = SwarmRuntime(
        arm_pool=ArmPool([_HungArm("hung_arm", release)]),
        signal_bus=bus,
        worker_watchdog_s=0.1,
        on_stall=stalls.append,
    )
    tid = new_id()
    spec = BudgetSpec(tokens=100, latency_ms=5000, usd=0.1)
    graph = TaskGraph(
        task_id=tid,
        goal="test watchdog",
        budget=spec,
        nodes=[
            TaskNode(
                node_id="n1",
                skill_ref=SkillId("slow_skill"),
            )
        ],
    )
    budget = Budget(task_id=tid, limits=BudgetLimits(tokens=100, latency_ms=5000, usd=0.1))
    result = rt.run(graph, budget)
    release.set()

    assert result.all_successful is False
    assert "watchdog_stalled" in result.arm_results[0].reason
    assert len(stalls) == 1
    assert len(signals) == 1


def test_swarm_router_endpoints(tmp_path: Path, monkeypatch: Any) -> None:
    mgr = SwarmSessionManager(
        storage_path=tmp_path / "router.json",
        worker_runner=lambda _s, w, _p: {"status": "completed", "result": f"ok:{w.name}"},
    )
    app = FastAPI()
    app.include_router(create_swarm_router(session_manager=mgr))
    client = TestClient(app)

    created = client.post(
        "/api/swarm/sessions",
        json={
            "title": "API Swarm",
            "goal": "Test control tower endpoints",
            "fallback_models": ["gpt-4o-mini"],
        },
    )
    assert created.status_code == 200
    sid = created.json()["session_id"]

    added = client.post(
        f"/api/swarm/sessions/{sid}/workers",
        json={
            "name": "coder-1",
            "role": "coder",
            "brief": "Implement endpoint tests",
            "workspace_mode": "worktree",
        },
    )
    assert added.status_code == 200
    assert added.json()["workspace_mode"] == "worktree"

    steered = client.post(
        f"/api/swarm/sessions/{sid}/workers/coder-1/steer",
        json={"instruction": "Focus on edge cases"},
    )
    assert steered.status_code == 200

    switched = client.post(
        f"/api/swarm/sessions/{sid}/workers/coder-1/model",
        json={"model": "gpt-4.1", "reason": "upgrade"},
    )
    assert switched.status_code == 200
    assert switched.json()["model"] == "gpt-4.1"

    posted = client.post(
        f"/api/swarm/sessions/{sid}/messages",
        json={"sender": "user", "content": "@all report status"},
    )
    assert posted.status_code == 200
    assert posted.json()["mentions"] == ["all"]

    wd = client.post(f"/api/swarm/sessions/{sid}/watchdog")
    assert wd.status_code == 200
    assert "alerts" in wd.json()

    killed = client.post(f"/api/swarm/sessions/{sid}/workers/coder-1/kill")
    assert killed.status_code == 200
    assert killed.json()["status"] == "cancelled"

    listed = client.get("/api/swarm/sessions")
    assert listed.status_code == 200
    assert len(listed.json()["sessions"]) == 1

    # Candidate patch inspection forwards structured patch result cleanly
    import runtime.execution.subagents.candidate_patch as cp

    monkeypatch.setattr(
        cp,
        "inspect_candidate_patch",
        lambda sha: {
            "ok": True,
            "status": "inspected",
            "inspection_id": "inspection-123",
            "candidate_sha256": sha,
            "files": ["foo.py"],
            "diff": "+hello",
        },
    )
    inspected = client.post("/api/swarm/patches/inspect", json={"patch_hash": "b" * 64})
    assert inspected.status_code == 200
    assert inspected.json()["inspection_id"] == "inspection-123"


def test_swarm_thread_binding_fork_sharding_and_land_before_kill(
    tmp_path: Path, monkeypatch: Any
) -> None:
    prompts: list[tuple[str, str]] = []

    def _runner(_s: Any, w: Any, prompt: str) -> dict[str, Any]:
        prompts.append((w.name, prompt))
        return {
            "status": "completed",
            "result": f"{w.name} result summary",
            "candidate_patch_hash": "d" * 64 if w.workspace_mode == "worktree" else None,
        }

    mgr = SwarmSessionManager(storage_path=tmp_path / "adv.json", worker_runner=_runner)
    app = FastAPI()
    app.include_router(create_swarm_router(session_manager=mgr))
    client = TestClient(app)

    s1 = client.post(
        "/api/swarm/sessions",
        json={"title": "Thread A", "goal": "Audit API", "thread_id": "thread-a"},
    ).json()
    client.post(
        "/api/swarm/sessions",
        json={"title": "Thread B", "goal": "Audit UI", "thread_id": "thread-b"},
    )
    filtered = client.get("/api/swarm/sessions", params={"thread_id": "thread-a"}).json()
    assert [s["session_id"] for s in filtered["sessions"]] == [s1["session_id"]]

    # Create primary worktree worker and await completion with candidate patch hash
    w_lead = client.post(
        f"/api/swarm/sessions/{s1['session_id']}/workers",
        json={
            "name": "coder",
            "role": "coder",
            "brief": "Implement fix",
            "workspace_mode": "worktree",
        },
    )
    assert w_lead.status_code == 200
    _wait_until(
        lambda: (mgr.get_session(s1["session_id"]) or s1).workers["coder"].status == "completed"
    )

    # Fork + shard batch spawns <name>-1 and <name>-2 inheriting parent's output preview
    sharded = client.post(
        f"/api/swarm/sessions/{s1['session_id']}/workers",
        json={
            "name": "auditor",
            "role": "reviewer",
            "brief": "Verify subsystem",
            "fork_from": "coder",
            "tasks": ["auth", "cache"],
        },
    )
    assert sharded.status_code == 200
    shard_workers = sharded.json()["workers"]
    assert [w["name"] for w in shard_workers] == ["auditor-1", "auditor-2"]
    assert all(w["forked_from"] == "coder" for w in shard_workers)
    _wait_until(lambda: len(prompts) >= 3)
    assert any("coder result summary" in p for name, p in prompts if name.startswith("auditor-"))

    # Land-before-Kill: HTTP kill without force on worktree worker with unapplied patch returns 409
    blocked = client.post(f"/api/swarm/sessions/{s1['session_id']}/workers/coder/kill")
    assert blocked.status_code == 409
    assert blocked.json()["detail"]["code"] == "unapplied_candidate_patch"

    # Applying the candidate patch unlocks clean kill (or force=True overrides)
    import runtime.execution.subagents.candidate_patch as cp

    monkeypatch.setattr(
        cp,
        "inspect_candidate_patch",
        lambda sha: {
            "ok": True,
            "status": "inspected",
            "inspection_id": "insp-1",
            "candidate_sha256": sha,
        },
    )
    monkeypatch.setattr(
        cp,
        "apply_candidate_patch",
        lambda *_args, **_kw: {"ok": True, "status": "applied", "candidate_sha256": "d" * 64},
    )
    applied = client.post("/api/swarm/patches/apply", json={"patch_hash": "d" * 64})
    assert applied.status_code == 200

    unlocked = client.post(f"/api/swarm/sessions/{s1['session_id']}/workers/coder/kill")
    assert unlocked.status_code == 200
    assert unlocked.json()["status"] == "cancelled"


def test_subagent_task_runner_surfaces_errors_and_falls_back_from_unknown_role(
    monkeypatch: Any,
) -> None:
    import pytest

    import runtime.execution.subagents.bridge as bridge
    from runtime.core.cerebrum.agent_auto_parallel import _subagent_task_runner
    from runtime.execution.request import ExecutionTask

    calls: list[tuple[str, bool, Any]] = []

    def _fake_call_subagent(**kwargs: Any) -> dict[str, Any]:
        agent_id = str(kwargs.get("agent_id") or "")
        isolate = bool(kwargs.get("isolate"))
        session = kwargs.get("session")
        calls.append((agent_id, isolate, session))
        if agent_id == "nonexistent-role":
            return {"agent_id": agent_id, "output": "", "success": False, "error": "unknown agent"}
        if agent_id == "failing-role":
            return {
                "agent_id": agent_id,
                "output": "",
                "success": False,
                "error": "upstream timeout",
            }
        return {
            "agent_id": agent_id,
            "output": "fallback succeeded",
            "success": True,
            "error": None,
        }

    monkeypatch.setattr(bridge, "call_subagent", _fake_call_subagent)

    out = _subagent_task_runner("Inspect files", subagent_name="nonexistent-role")
    assert out == "fallback succeeded"
    assert [c[0] for c in calls] == ["nonexistent-role", "researcher"]
    synthesized_session = calls[0][2]
    assert synthesized_session is not None
    task = synthesized_session.metadata.get("_execution_task")
    assert isinstance(task, ExecutionTask)
    assert Path(synthesized_session.metadata["workspace_path"]).is_absolute()
    assert Path(synthesized_session.metadata["workspace_path"]).is_dir()
    assert task.environment is not None
    assert task.environment.check(task.permissions)["ready"] is True

    calls.clear()
    from runtime.execution.subagents import (
        SubagentRegistry,
        get_subagent_registry,
        set_subagent_registry,
    )

    prev_reg = get_subagent_registry()
    set_subagent_registry(SubagentRegistry())
    try:
        _subagent_task_runner(
            "Collect sources", subagent_name="researcher", context={"thread_id": "thr-swarm"}
        )
        _subagent_task_runner(
            "Review diff", subagent_name="critic", context={"thread_id": "thr-swarm"}
        )
        _subagent_task_runner(
            "Write patch",
            subagent_name="coder",
            context={"isolate": True, "thread_id": "thr-swarm"},
        )
    finally:
        set_subagent_registry(prev_reg)
    assert [c[0] for c in calls] == ["researcher", "reviewer", "worktree_writer"]
    assert calls[2][1] is True

    with pytest.raises(RuntimeError, match="upstream timeout"):
        _subagent_task_runner("Inspect files", subagent_name="failing-role")


def test_swarm_and_auto_parallel_run_in_host_thread_isolation(
    tmp_path: Path,
    monkeypatch: Any,
) -> None:
    import runtime.core.cerebrum.agent_auto_parallel as auto_parallel
    import runtime.execution.subagents.bridge as bridge
    from runtime.execution.parallel_agents.orchestrator import ParallelAgentOrchestrator
    from runtime.execution.swarm.session_board import SwarmSessionManager

    previous_orch = auto_parallel._ORCHESTRATOR
    auto_parallel.set_auto_parallel_orchestrator(None)
    try:
        default_orch = auto_parallel.get_auto_parallel_orchestrator()
        assert default_orch._default_worker_isolation == "thread"
    finally:
        auto_parallel.set_auto_parallel_orchestrator(previous_orch)

    monkeypatch.setattr(
        bridge,
        "call_subagent",
        lambda **kwargs: {
            "agent_id": str(kwargs.get("agent_id") or "general-purpose"),
            "output": "in-process worker reply",
            "success": True,
            "error": None,
        },
    )

    # Even if an orchestrator defaults to worker_isolation="auto", Swarm forces thread
    # isolation so workers reuse the host's bootstrapped subagent/ephemeral runners.
    orchestrator = ParallelAgentOrchestrator(task_runner=auto_parallel._subagent_task_runner)
    manager = SwarmSessionManager(
        storage_path=tmp_path / "swarm-thread-isolation.json",
        orchestrator=orchestrator,
    )
    session = manager.create_session(
        title="Thread isolation",
        goal="Verify in-process swarm worker execution",
    )
    worker = manager.add_worker(
        session.session_id,
        name="researcher",
        role="researcher",
        brief="Inspect repo",
    )

    _wait_until(
        lambda: (
            (manager.get_session(session.session_id) or session).workers["researcher"].status
            in {"completed", "failed"}
        )
    )
    final_worker = manager.get_session(session.session_id).workers["researcher"]  # type: ignore[union-attr]
    assert final_worker.status == "completed"
    assert "in-process worker reply" in final_worker.result_preview
    batch = orchestrator.get_batch(worker.batch_id or "")
    assert batch is not None
    assert batch.results[0].worker_isolation == "thread"
    orchestrator.shutdown()


def test_native_swarm_title_updates_existing_session(tmp_path: Path, monkeypatch: Any) -> None:
    from runtime.execution.suckers import swarm_tool

    storage = tmp_path / "sessions.json"
    manager = SwarmSessionManager(storage_path=storage)
    monkeypatch.setattr(swarm_tool, "get_swarm_session_manager", lambda: manager)
    monkeypatch.setattr(swarm_tool, "_current_coordinates", lambda: ("thread-a", "eve"))
    registry = SkillRegistry()
    swarm_tool.register_swarm_tool(registry)
    handler = registry.get("swarm").handler

    created = handler(action="title", title="初审", goal="排查故障")
    sid = created["session_id"]
    renamed = handler(action="title", session_id=sid, title="复测")
    assert renamed["session_id"] == sid
    assert (renamed["title"], renamed["goal"]) == ("复测", "排查故障")
    updated = handler(action="title", goal="验证修复")
    assert updated["session_id"] == sid
    assert (updated["title"], updated["goal"]) == ("复测", "验证修复")

    monkeypatch.setattr(swarm_tool, "_current_coordinates", lambda: ("thread-b", "eve"))
    assert not handler(action="title", session_id=sid, title="其他会话")["ok"]
    monkeypatch.setattr(swarm_tool, "_current_coordinates", lambda: ("thread-a", "kane"))
    assert not handler(action="title", session_id=sid, title="其他用户")["ok"]

    saved = SwarmSessionManager(storage_path=storage).get_session(sid)
    assert saved is not None
    assert (saved.title, saved.goal) == ("复测", "验证修复")
    assert len(saved.messages) == 3
    assert saved.messages[-2].id == renamed["message_id"]
    assert saved.messages[-1].id == updated["message_id"]


def test_native_swarm_tool_lifecycle_and_catalog_wiring(tmp_path: Path) -> None:
    from runtime.execution.all_skills import skill_group
    from runtime.execution.suckers.swarm_tool import (
        get_swarm_session_manager,
        register_swarm_tool,
        set_swarm_session_manager,
    )
    from runtime.execution.tool_spec_builder import PRIORITY_SKILLS
    from runtime.platform.process.session import Session, _current_session

    assert "swarm" in PRIORITY_SKILLS
    assert skill_group("swarm") == "delegation"

    prompts: list[tuple[str, str]] = []

    def _runner(_session: Any, worker: Any, prompt: str) -> dict[str, Any]:
        prompts.append((worker.name, prompt))
        return {
            "status": "completed",
            "result": f"{worker.name} ok",
            "candidate_patch_hash": "e" * 64 if worker.workspace_mode == "worktree" else None,
        }

    mgr = SwarmSessionManager(
        storage_path=tmp_path / "swarm-tool-sessions.json",
        worker_runner=_runner,
    )
    prev_mgr = get_swarm_session_manager()
    set_swarm_session_manager(mgr)
    reg = SkillRegistry()
    assert register_swarm_tool(reg) == 1
    handler = reg.get("swarm").handler

    session = Session(actor="alice", thread_id="thr-tool-1")
    token = _current_session.set(session)
    try:
        titled = handler(action="title", title="架构改造", goal="并行修复并产出补丁")
        assert titled["ok"] is True
        assert titled["thread_id"] == "thr-tool-1"

        added = handler(
            action="add",
            name="worker",
            brief="实现模块拆分",
            role="worktree_writer",
            workspace="worktree",
            tasks=["a", "b"],
        )
        assert added["ok"] is True
        assert [w["name"] for w in added["spawned"]] == ["worker-1", "worker-2"]

        waited = handler(action="wait", timeout_s=5.0)
        assert waited["ok"] is True
        assert all(w["status"] == "completed" for w in waited["workers"])

        status = handler(action="status")
        assert status["ok"] is True
        assert len(status["workers"]) == 2

        posted = handler(action="post", message="@worker-1 请补充说明")
        assert posted["ok"] is True
        assert posted["posted"]["mentions"] == ["worker-1"]
        _wait_until(lambda: any("请补充说明" in p for name, p in prompts if name == "worker-1"))

        blocked_kill = handler(action="kill", name="worker-1", force=False)
        assert blocked_kill["ok"] is False
        assert blocked_kill["code"] == "unapplied_candidate_patch"

        forced_kill = handler(action="kill", name="worker-1", force=True)
        assert forced_kill["ok"] is True
        assert forced_kill["worker"]["status"] == "cancelled"
    finally:
        _current_session.reset(token)
        set_swarm_session_manager(prev_mgr)
