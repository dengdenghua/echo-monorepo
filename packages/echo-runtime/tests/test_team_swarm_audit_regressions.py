"""Regression tests for all 12 Team / Swarm / Multi-Agent audit fixes."""

from __future__ import annotations

import asyncio
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest

from runtime.execution.agents.group_fanout import run_group_fanout
from runtime.execution.parallel_agents.orchestrator import ParallelAgentOrchestrator
from runtime.execution.subagents import bridge as sub_bridge
from runtime.execution.suckers import delegation_budget as db
from runtime.execution.suckers import delegation_skills as ds
from runtime.execution.suckers._delegation_skills_parallel import _call_agent_parallel
from runtime.execution.suckers._delegation_skills_pipeline import _run_pipeline
from runtime.execution.swarm.runtime import SwarmRuntime
from runtime.execution.tool_engine.coordination_guard import coordination_scope
from runtime.memory.cowork.async_runner import AsyncWorkRunner
from runtime.memory.cowork.async_work import AsyncWorkStore
from runtime.memory.cowork.collaboration_store import CollaborationStore
from runtime.memory.cowork.coordination_service import CoordinationService
from runtime.memory.cowork.group import MemberEvent
from runtime.memory.cowork.group_store import GroupStore
from runtime.platform.models import (
    ArmAssignment,
    ArmId,
    BudgetSpec,
    ParsedIntent,
    SkillId,
    TaskGraph,
    TaskNode,
    new_id,
    now_utc,
)
from runtime.platform.process.session import Session, current_session, session_scope
from runtime.protocol import ExecutionSnapshot, Turn, TurnStatus
from runtime.protocol.items import TurnParams
from runtime.safety.approval.cancellation import (
    CancellationSource,
    scoped_cancellation,
)
from runtime.safety.organization import AgentSpec, CoordinationProtocol, Role, TeamTopology
from runtime.safety.organization.team_runner import TeamRunner, TeamRunResult
from runtime.sensing.gateway._realtime_team_stream_mesh import _drive_swarm_mesh
from runtime.sensing.gateway._realtime_turn_lifecycle_helpers import _inject_cowork_turn_plan
from runtime.sensing.gateway._team_stream_group_fanout import _GroupFanoutController
from runtime.sensing.gateway._team_stream_topology import _drive_team_topology
from runtime.sensing.gateway.realtime_execution import select_turn_execution
from runtime.sensing.gateway.realtime_execution_context import RealtimeExecutionContext
from runtime.sensing.gateway.turn_session import _grant_adaptive_team_orchestration


class _StubLog:
    def __init__(self) -> None:
        self.events: list[tuple[str, str, str]] = []

    def item_started(self, tid: str, turn_id: str, item: Any, **_kw: Any) -> None:
        self.events.append(("started", item.id, getattr(item, "text", "")))

    def item_completed(self, tid: str, turn_id: str, item: Any, **_kw: Any) -> None:
        self.events.append(("completed", item.id, getattr(item, "text", "")))

    def iter_events(self) -> list[Any]:
        return []

    def execution_handoff(self, *_a: Any, **_kw: Any) -> None:
        pass


class _StubState:
    async def flush(self, *_a: Any, **_kw: Any) -> None:
        pass

    async def append_agent_message(self, *_a: Any, **_kw: Any) -> None:
        pass

    def prose_status_for_turn(self, _s: Any) -> str:
        return "completed"

    async def finalize_workbench(self, *_a: Any, **_kw: Any) -> None:
        pass


class _StubEmitter:
    def __init__(self, *, interrupted: bool = False) -> None:
        self.interrupted = interrupted
        self.notifications: list[tuple[Any, dict[str, Any]]] = []

    def is_turn_interrupted(self, _turn_id: str) -> bool:
        return self.interrupted

    async def notify(self, method: Any, payload: dict[str, Any]) -> None:
        self.notifications.append((method, payload))


def test_team_topology_normal_completion_single_marker_log_and_replicas(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    topo = TeamTopology(
        name="t-norm",
        protocol=CoordinationProtocol.PARALLEL,
        agents={
            Role.PLANNER: AgentSpec(agent_id="planner"),
            Role.RESEARCHER: AgentSpec(agent_id="researcher", parallel_replicas=2),
            Role.SYNTHESIZER: AgentSpec(agent_id="synthesizer"),
        },
    )

    class _ReplicaRunner:
        def __init__(self, *_a: Any, event_emitter: Any = None, **_kw: Any) -> None:
            self._emit = event_emitter

        def run(
            self, topology: Any, _text: str, context: dict[str, Any] | None = None
        ) -> TeamRunResult:
            del context
            for idx in (1, 2):
                self._emit(
                    {
                        "type": "subagent_spawned",
                        "agent_id": "researcher",
                        "replica_index": idx,
                        "codename": f"R{idx}",
                    }
                )
                self._emit(
                    {
                        "type": "subagent_finished",
                        "agent_id": "researcher",
                        "replica_index": idx,
                        "ok": True,
                        "status": f"ok-{idx}",
                    }
                )
            return TeamRunResult(
                topology_name=topology.name,
                topology_fingerprint=topology.fingerprint,
                task_bucket=topology.task_bucket,
                success=True,
                final_output="done",
            )

    monkeypatch.setattr("runtime.safety.organization.forge.load_registry", lambda: {"t-norm": topo})
    monkeypatch.setattr("runtime.safety.organization.team_runner.TeamRunner", _ReplicaRunner)
    monkeypatch.setattr(
        "runtime.safety.organization.performance_log.record_run", lambda *_a, **_kw: None
    )

    turn = Turn(id="t1", thread_id="th1", status=TurnStatus.IN_PROGRESS)
    log = _StubLog()
    rt = SimpleNamespace(
        _max_iterations=5,
        _make_bridge_state=lambda _tid: _StubState(),
        _workspaces=None,
        _trace_store=None,
        _wrap_with_policy=lambda p: p,
    )
    intent = ParsedIntent(
        intent_type="query",
        raw="go",
        normalized_goal="go",
        user_context={"adaptive_team_orchestration": True, "agent_roster": ["a", "b"]},
    )
    asyncio.run(
        _drive_team_topology(rt, turn, log, _StubEmitter(), intent, text="go", topology_id="t-norm")
    )
    assert turn.status == TurnStatus.COMPLETED
    assert turn.outcome_reason is None
    marker_starts = [e for e in log.events if e[0] == "started" and "动态编排" in e[2]]
    assert len(marker_starts) == 1
    sub_items = [it for it in turn.items if getattr(it, "type", None) == "subagent"]
    assert len(sub_items) == 2


def test_team_topology_fallback_supports_dsh_engine(monkeypatch: pytest.MonkeyPatch) -> None:
    called = {"dsh": 0}

    async def _fake_dsh(*_a: Any, **_kw: Any) -> None:
        called["dsh"] += 1

    monkeypatch.setattr("runtime.safety.organization.forge.load_registry", lambda: {})
    monkeypatch.setattr("runtime.sensing.gateway.realtime_dsh_backend.drive_dsh", _fake_dsh)

    rt = SimpleNamespace(
        _trace_store=None,
        _wrap_with_policy=lambda p: p,
        _resolve_agent=lambda *_a: None,
    )
    turn = Turn(
        id="t-dsh",
        thread_id="th-dsh",
        execution=ExecutionSnapshot(
            engine="dsh", driver="react", reason="test", phase="primary", invocation=1
        ),
    )
    intent = ParsedIntent(intent_type="query", raw="hi", normalized_goal="hi", user_context={})
    asyncio.run(
        _drive_team_topology(
            rt, turn, _StubLog(), _StubEmitter(), intent, text="hi", topology_id="missing"
        )
    )
    assert called["dsh"] == 1


def test_cowork_coordinator_contract_fields_accepted_in_parallel_group_delegation(
    tmp_path: Path,
) -> None:
    gs = GroupStore(tmp_path)
    gs.append("g1", MemberEvent(action="invite", actor="u", target_id="tl"))
    gs.append("g1", MemberEvent(action="invite", actor="u", target_id="worker"))
    gs.append("g1", MemberEvent(action="mode", actor="u", mode="cluster"))
    svc = CoordinationService(gs, CollaborationStore(tmp_path), AsyncWorkStore(tmp_path, gs))

    with (
        session_scope(
            Session(thread_id="g1", agent=SimpleNamespace(agent_id="tl"), turn_id="t1", actor="u")
        ),
        coordination_scope(svc),
    ):
        res = _call_agent_parallel(
            [
                {
                    "agent_id": "worker",
                    "prompt": "collect telemetry",
                    "task_id": "step-1",
                    "objective": "collect telemetry",
                    "inputs": ["logs/app.log"],
                    "deliverable": "summary.md",
                    "dependencies": [],
                    "acceptance_criteria": ["has timestamps"],
                },
                {
                    "agent_id": "worker",
                    "prompt": "verify telemetry",
                    "task_id": "step-2",
                    "objective": "verify telemetry",
                    "inputs": ["summary.md"],
                    "deliverable": "verdict.md",
                    "dependencies": ["step-1"],
                    "acceptance_criteria": ["no gaps"],
                },
            ]
        )
        assert res["accepted"] is True
        assert len(res["results"]) == 2
        t1_id = res["results"][0]["task_id"]
        t2_rec = res["results"][1]["task"]
        assert t1_id in t2_rec["dependencies"]
        with pytest.raises(ValueError, match="Unsupported group task fields"):
            _call_agent_parallel([{"agent_id": "worker", "prompt": "x", "isolate": True}])


def test_agent_graph_6_nodes_no_double_count_and_all_fail_returns_ok_false(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db._TURN_DELEGATIONS.clear()
    db._TURN_FAILED_FINGERPRINTS.clear()
    monkeypatch.setattr(ds, "_allowed_agent_ids", lambda: {"researcher"})
    monkeypatch.setattr(
        "runtime.execution.subagents.call_subagent",
        lambda **kw: {"agent_id": kw.get("agent_id"), "output": "ok", "success": True},
    )
    with session_scope(Session(thread_id="th-g", turn_id="turn-g6", actor="u")):
        res6 = ds._run_agent_graph(nodes=[{"id": f"n{i}", "prompt": f"p{i}"} for i in range(6)])
    assert res6["ok"] is True
    assert res6["success_count"] == 6
    assert db._TURN_DELEGATIONS.get("turn-g6") == 1

    orig_parallel = ds._call_agent_parallel
    monkeypatch.setattr(
        ds,
        "_call_agent_parallel",
        lambda specs=None, **_kw: {
            "ok": False,
            "successes": [],
            "failures": [
                {"bb_key": s["bb_key"], "agent_id": s["agent_id"], "error": "boom"}
                for s in (specs or [])
            ],
            "success_count": 0,
        },
    )
    fail_res = ds._run_agent_graph(nodes=[{"id": "a", "prompt": "x"}, {"id": "b", "prompt": "y"}])
    assert fail_res["ok"] is False
    assert fail_res["failure_count"] == 2
    monkeypatch.setattr(ds, "_call_agent_parallel", orig_parallel)


def test_team_runner_pinned_model_cancel_typeerror_and_critic_revision() -> None:
    topo = TeamTopology(
        name="t-seq",
        protocol=CoordinationProtocol.SEQUENTIAL,
        agents={
            Role.PLANNER: AgentSpec(agent_id="p"),
            Role.RESEARCHER: AgentSpec(agent_id="r", model="claude-opus-4"),
            Role.SYNTHESIZER: AgentSpec(agent_id="s"),
        },
    )
    cs = CancellationSource()
    seen_roles: list[str] = []
    captured_r: dict[str, Any] = {}

    def _caller_cancel(
        agent_id: str,
        prompt: str,
        context: dict[str, Any],
        timeout_seconds: int | None,
        use_cheap_model: bool = False,
        event_emitter: Any = None,
    ) -> dict[str, Any]:
        del prompt, timeout_seconds, event_emitter
        seen_roles.append(agent_id)
        if agent_id == "p":
            cs.cancel(reason="stop")
            return {"output": "", "success": False, "error": "cancelled"}
        captured_r["ctx"] = dict(context)
        captured_r["cheap"] = use_cheap_model
        return {"output": "ok", "success": True}

    with scoped_cancellation(cs.token):
        TeamRunner(role_caller=_caller_cancel).run(topo, "go")
    assert seen_roles == ["p"]

    seen_roles.clear()
    TeamRunner(role_caller=_caller_cancel).run(
        TeamTopology(
            name="t-model",
            protocol=CoordinationProtocol.SEQUENTIAL,
            agents={
                Role.PLANNER: AgentSpec(agent_id="p_ok"),
                Role.RESEARCHER: AgentSpec(agent_id="r", model="claude-opus-4"),
            },
        ),
        "go",
    )
    assert captured_r["ctx"].get("model_name") == "claude-opus-4"
    assert captured_r["cheap"] is False

    te_calls = 0

    def _te_caller(*_a: Any, **_kw: Any) -> dict[str, Any]:
        nonlocal te_calls
        te_calls += 1
        raise TypeError("internal bug")

    TeamRunner(role_caller=_te_caller).run(
        TeamTopology(
            name="t-te",
            protocol=CoordinationProtocol.SEQUENTIAL,
            agents={Role.PLANNER: AgentSpec(agent_id="p")},
        ),
        "go",
    )
    assert te_calls == 1

    # Generator + Critic without Synthesizer must still revise when critic finds issues.
    gen_calls = 0

    def _rev_caller(agent_id: str, *_a: Any, **_kw: Any) -> dict[str, Any]:
        nonlocal gen_calls
        if agent_id == "g":
            gen_calls += 1
            return {"output": f"draft-{gen_calls}", "success": True}
        return {"output": "问题: 缺少边界测试" if gen_calls == 1 else "未发现问题", "success": True}

    rev_res = TeamRunner(role_caller=_rev_caller).run(
        TeamTopology(
            name="t-rev",
            protocol=CoordinationProtocol.SEQUENTIAL,
            agents={Role.GENERATOR: AgentSpec(agent_id="g"), Role.CRITIC: AgentSpec(agent_id="c")},
        ),
        "build",
    )
    assert rev_res.revision_rounds >= 1
    assert gen_calls == 2


def test_group_fanout_cancellation_contextvar_propagation_and_member_order() -> None:
    rt = SimpleNamespace(
        _trace_store=None,
        _wrap_with_policy=lambda p: p,
        _collaboration_store=None,
        _app_state=None,
    )
    emitter = _StubEmitter(interrupted=True)
    intent = ParsedIntent(
        intent_type="query",
        raw="@Bob hi",
        normalized_goal="@Bob hi",
        user_context={
            "agent_roster": [
                {"agent_id": "alice", "display_name": "Alice"},
                {"agent_id": "bob", "display_name": "Bob"},
            ],
            "team_pattern": {"id": "adversarial_review", "execution": "fanout", "debate_rounds": 2},
        },
    )

    async def _build_and_check() -> None:
        ctrl = _GroupFanoutController(
            rt, Turn(id="tf", thread_id="thf"), _StubLog(), emitter, intent, text="@Bob hi"
        )
        assert ctrl._group_fanout_cancelled() is True
        # Bob was @-mentioned, so Bob is sorted first and gets "proposer" -> "isolated".
        assert ctrl.members[0]["name"] == "bob"
        assert ctrl.members[0]["context_mode"] == "isolated"

    asyncio.run(_build_and_check())

    seen_actors: list[str | None] = []

    def _caller(agent_id: str, prompt: str, timeout_s: int = 90) -> dict[str, Any]:
        del prompt, timeout_s
        sess = current_session()
        seen_actors.append(getattr(sess, "actor", None))
        return {"success": True, "output": f"结论：{agent_id} 已完成检查"}

    with session_scope(Session(thread_id="th-ctx", turn_id="t-ctx", actor="alice-human")):
        out = run_group_fanout(
            "请分析",
            [{"name": "a1", "display_name": "A1"}, {"name": "a2", "display_name": "A2"}],
            agent_caller=_caller,
        )
    assert out["ok"] is True
    assert seen_actors == ["alice-human", "alice-human"]


def test_swarm_mesh_serve_mesh_cluster_interrupt_and_resource_ordering(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    called = {"topology": 0, "react": 0}

    async def _fake_topo(*_a: Any, **_kw: Any) -> None:
        called["topology"] += 1

    async def _fake_react(*_a: Any, **_kw: Any) -> None:
        called["react"] += 1

    monkeypatch.setattr(
        "runtime.sensing.gateway.realtime_team_stream._drive_team_topology", _fake_topo
    )
    rt = SimpleNamespace(
        _stack=None, _trace_store=None, _wrap_with_policy=lambda p: p, _drive_react=_fake_react
    )

    turn_cluster = Turn(id="tc", thread_id="thc", status=TurnStatus.IN_PROGRESS)
    intent_cluster = ParsedIntent(
        intent_type="query",
        raw="hi",
        normalized_goal="hi",
        user_context={"serve_mesh": "cluster"},
    )
    asyncio.run(
        _drive_swarm_mesh(rt, turn_cluster, _StubLog(), _StubEmitter(), intent_cluster, text="hi")
    )
    assert called["topology"] == 1

    turn_cancelled = Turn(id="ti", thread_id="thi", status=TurnStatus.IN_PROGRESS)
    asyncio.run(
        _drive_swarm_mesh(
            rt,
            turn_cancelled,
            _StubLog(),
            _StubEmitter(interrupted=True),
            ParsedIntent(
                intent_type="query",
                raw="hi",
                normalized_goal="hi",
                user_context={"serve_mesh": "1"},
            ),
            text="hi",
        )
    )
    assert turn_cancelled.status == TurnStatus.CANCELLED
    assert called["react"] == 0

    class _DummyPool:
        def pick_for(self, _a: Any) -> Any:
            return None

    swarm = SwarmRuntime(
        arm_pool=_DummyPool(),
        skill_resources=lambda ref: ["res:z"] if ref == "s_z" else ["res:a"],
    )
    assignment = ArmAssignment(
        arm_id=ArmId("arm-1"),
        context_ref={"packet_id": new_id(), "budget_tokens": 100},
        deadline=now_utc(),
        subgraph=TaskGraph(
            task_id=new_id(),
            nodes=[
                TaskNode(node_id="n1", skill_ref=SkillId("s_z")),
                TaskNode(node_id="n2", skill_ref=SkillId("s_a")),
            ],
            budget=BudgetSpec(tokens=1000, usd=1.0),
        ),
    )
    assert swarm._with_resources(assignment).exclusive_resources == ["res:a", "res:z"]


def test_wall_time_adaptive_grant_and_bot_member_parity(tmp_path: Path) -> None:
    rec = RealtimeExecutionContext()
    rec._initialize(
        SimpleNamespace(_stack=None, _workspaces=None),
        Turn(id="t0", thread_id="th0", params=TurnParams(threadId="th0", input=[])),
        None,
        ParsedIntent(
            intent_type="query",
            raw="hi",
            normalized_goal="hi",
            user_context={"team_mode": "chat", "serve_mesh": "0"},
        ),
    )
    assert rec.task is not None
    assert round(rec.task.resources.remaining_seconds()) <= 7205

    meta = {"agent_roster": ["a", "b"], "serve_mesh": "1", "mode": "chat"}
    _grant_adaptive_team_orchestration(meta)
    assert meta.get("adaptive_team_orchestration") is True

    t_bot = Turn(
        id="tb",
        thread_id="thb",
        params=TurnParams(threadId="thb", input=[], execution_engine="echo"),
    )
    intent_bot = ParsedIntent(
        intent_type="query",
        raw="@bot_1 hi",
        normalized_goal="@bot_1 hi",
        user_context={"cowork_group": True, "cowork_responders": ["bot_1"]},
    )
    route_bot = asyncio.run(
        select_turn_execution(
            SimpleNamespace(_stack=SimpleNamespace(config=None)),
            t_bot,
            SimpleNamespace(capabilities={}),
            intent_bot,
            project_command=False,
            group_fanout=False,
            topology_id=None,
            codex_partner=False,
            reflection_fast_path=False,
        )
    )
    assert route_bot.driver == "group_fanout"
    assert route_bot.reason == "remote_group_member"

    gs = GroupStore(tmp_path)
    gs.append("th-bot", MemberEvent(action="invite", actor="u", target_id="bot_1"))
    gs.append("th-bot", MemberEvent(action="mode", actor="u", mode="cluster"))
    rt_plan = SimpleNamespace(
        _cowork_group_store=gs, _collaboration_store=None, _project_store=None
    )
    intent_plan = ParsedIntent(
        intent_type="query", raw="hello", normalized_goal="hello", user_context={}
    )
    _inject_cowork_turn_plan(rt_plan, thread_id="th-bot", text="hello", intent=intent_plan)
    assert intent_plan.user_context["cowork_waiting_for_mention"] is True
    assert intent_plan.user_context["agent_roster"] == []


def test_pipeline_timeout_does_not_block_and_budget_is_thread_safe(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    release = threading.Event()
    monkeypatch.setattr(ds, "_check_absolute_cap", lambda *_a, **_kw: (0, True))
    monkeypatch.setattr(ds, "_record_delegation", lambda *_a, **_kw: None)
    monkeypatch.setattr(
        "runtime.execution.suckers._delegation_skills_pipeline._coerce_timeout_s",
        lambda _v: 0.05,
    )

    def _hung_sub(**_kw: Any) -> dict[str, Any]:
        release.wait(timeout=5.0)
        return {"output": "late", "success": True}

    monkeypatch.setattr("runtime.execution.subagents.call_subagent", _hung_sub)
    # Wait up to 30.05s? Wait: _execute_pipeline_pool uses timeout_s * num_stages + 30;
    # patch _execute_pipeline_pool's _cf.wait timeout? Test _execute_pipeline_pool directly for fast return.
    from runtime.execution.suckers import _delegation_skills_pipeline as pipe_mod

    orig_wait = pipe_mod._cf.wait
    monkeypatch.setattr(
        pipe_mod._cf,
        "wait",
        lambda futs, timeout=None, return_when=None: orig_wait(
            futs, timeout=0.05, return_when=return_when
        ),
    )
    t0 = time.monotonic()
    res = _run_pipeline(items=["item1"], stages=[{"prompt_template": "do {item}"}])
    elapsed = time.monotonic() - t0
    release.set()
    assert elapsed < 1.5
    assert res["ok"] is False
    assert res["results"][0]["error"] == "timeout"

    db._TURN_DELEGATIONS.clear()
    db._TURN_FAILED_FINGERPRINTS.clear()

    def _charge(i: int) -> None:
        db.record_delegation("turn-race", f"fp-{i}", succeeded=True)

    with ThreadPoolExecutor(max_workers=8) as pool:
        list(pool.map(_charge, range(40)))
    assert db._TURN_DELEGATIONS["turn-race"] == 40


def test_async_runner_permission_notify_sync_waiting_bridge_leak_and_orch_cancel(
    tmp_path: Path,
) -> None:
    gs = GroupStore(tmp_path)
    gs.append("g2", MemberEvent(action="invite", actor="u", target_id="a"))
    gs.append("g2", MemberEvent(action="invite", actor="u", target_id="b"))
    svc = CoordinationService(gs, CollaborationStore(tmp_path), AsyncWorkStore(tmp_path, gs))
    t1 = svc.create_task("g2", "u", "a", "step1", "r1")
    t2 = svc.create_task("g2", "u", "b", "step2", "r2", [t1["id"]])
    svc.queue.claim(t1["id"])
    svc.queue.fail(t1["id"], "err")
    assert svc.admission(svc.queue.get(t2["id"])) is False
    svc.sync("g2")
    after_sync = svc.ledger.get(t2["id"])
    assert after_sync["status"] == "waiting"
    assert "上游任务失败或取消" in after_sync["result"]

    notified: list[tuple[Any, bool, str]] = []
    t3 = svc.create_task("g2", "u", "a", "step3", "r3", policy={"expires_at": 1})
    runner = AsyncWorkRunner(
        svc.queue,
        gs,
        lambda *_a: "ok",
        admission=svc.admission,
        completion_observer=lambda t, s, r: notified.append((t, s, r)),
    )
    runner.run_one(svc.queue.get(t3["id"]))
    assert len(notified) == 1
    assert notified[0][1] is False

    # Rejected bridge call must not leak parent CancellationSource callback.
    cs = CancellationSource()
    orig_max = sub_bridge.MAX_ACTIVE_SUBAGENTS
    sub_bridge.MAX_ACTIVE_SUBAGENTS = 0
    try:
        with scoped_cancellation(cs.token):
            rej = sub_bridge.call_subagent(agent_id="researcher", prompt="hi")
        assert rej.get("governance_error") == "concurrency_exhausted"
        assert len(getattr(cs, "_callbacks", ())) == 0
    finally:
        sub_bridge.MAX_ACTIVE_SUBAGENTS = orig_max

    # Orchestrator cancelled task raising exception stays "cancelled" and TypeError runs once.
    started = threading.Event()

    def _cancel_runner(
        _desc: str, subagent_name: str, context: dict[str, Any], cancel_event: threading.Event
    ) -> str:
        del subagent_name, context
        started.set()
        cancel_event.wait(timeout=2.0)
        raise RuntimeError("cancelled by user")

    orch = ParallelAgentOrchestrator(
        max_concurrency=2, task_runner=_cancel_runner, worker_isolation="thread"
    )
    try:
        batch = orch.dispatch([{"task_id": "tk1", "description": "work", "subagent_name": "r"}])
        assert started.wait(timeout=2.0)
        orch.cancel_task("tk1")
        for _ in range(40):
            snap = orch.get_batch(batch.batch_id)
            if snap and snap.results[0].status == "cancelled":
                break
            time.sleep(0.05)
        snap = orch.get_batch(batch.batch_id)
        assert snap is not None
        assert snap.results[0].status == "cancelled"
    finally:
        orch.shutdown(wait=False)
