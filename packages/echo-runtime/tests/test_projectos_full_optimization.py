"""Tests for full Project OS optimization: autonomy modes, persistent depth, cross-milestone replan, steering, and 1-click auto_run."""

from __future__ import annotations

from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.memory.cowork import service
from runtime.memory.cowork.group_store import GroupStore
from runtime.projectos._default_plan import stub_decompose_tasks, stub_generate_milestones
from runtime.projectos.engine import MAX_PERSISTENT_TASK_ATTEMPTS, ProjectEngine
from runtime.projectos.governance import governed_milestone_spec
from runtime.projectos.model import Milestone, Project, Task
from runtime.projectos.owner_decisions import governance_view
from runtime.projectos.plan_execute import ReplanDecision, resolve_model_tier_preset
from runtime.projectos.store import ProjectStore
from runtime.sensing.gateway.projects_router import create_projects_router


def test_resolve_model_tier_preset_profiles(monkeypatch) -> None:
    monkeypatch.delenv("ECHO_PROJECTOS_REVIEW_CADENCE", raising=False)
    monkeypatch.delenv("ECHO_PROJECTOS_REPLAN_FAILURE_THRESHOLD", raising=False)

    fast = resolve_model_tier_preset("fast", "gpt-5")
    frontier = resolve_model_tier_preset("frontier", "gpt-5")
    assert fast.review_cadence_tasks == 0
    assert fast.replan_on_qa_reject is False
    assert frontier.review_cadence_tasks == 2
    assert frontier.max_consecutive_failures_before_replan == 3
    assert frontier.replan_on_qa_reject is True


def test_autopilot_runs_through_milestones_without_pausing_while_honoring_budget(
    tmp_path,
) -> None:
    store = ProjectStore(tmp_path / "proj.db")
    seen_contexts: list[dict] = []

    def execute(task: Task, context: dict) -> str:
        seen_contexts.append(dict(context))
        context["emit_heartbeat"]("running check", {"step": 1})
        context["record_project_usage"]({"governance": {"root_id": task.id, "cost_usd": 0.01}})
        return f"done:{task.id}"

    eng = ProjectEngine(
        store,
        generate_milestones=stub_generate_milestones,
        decompose_tasks=stub_decompose_tasks,
        execute_task=execute,
        assign_agent=lambda _t: "general",
        require_initiation_approval=True,
    )
    project = eng.plan(
        "Autopilot Demo",
        "deliver end to end",
        origin="app",
        milestone_spec=governed_milestone_spec(["general"], ai_budget_usd=5.0),
        autonomy_mode="autopilot",
        model_tier_preset="frontier",
    )
    res = eng.run(project.id, max_ticks=30)
    assert res["final_status"] == "done"
    assert any(ctx.get("autonomy_mode") == "autopilot" for ctx in seen_contexts)
    assert any(ev["kind"] == "task.heartbeat" for ev in store.events_for_project(project.id))


def test_autopilot_still_fail_closes_on_human_nodes(tmp_path) -> None:
    store = ProjectStore(tmp_path / "proj.db")

    def decompose(ms: Milestone) -> list[Task]:
        return [
            Task(
                id=f"{ms.id}-human",
                milestone_id=ms.id,
                type="review",
                goal="owner final signoff",
                team_mode="human",
            )
        ]

    eng = ProjectEngine(
        store,
        generate_milestones=stub_generate_milestones,
        decompose_tasks=decompose,
        assign_agent=lambda _t: "general",
        require_initiation_approval=True,
    )
    project = eng.plan(
        "Human Guard",
        "human checkpoint test",
        origin="app",
        milestone_spec=governed_milestone_spec(["general"]),
        autonomy_mode="autopilot",
    )
    res = eng.run(project.id, max_ticks=10)
    assert res["final_status"] == "blocked"
    tasks = store.tasks_for_milestone(store.milestones_for(project.id)[0].id)
    assert tasks[0].status == "blocked"


def test_persistent_task_depth_allows_extended_attempts(tmp_path) -> None:
    store = ProjectStore(tmp_path / "proj.db")
    calls = {"count": 0}

    def flaky_exec(task: Task, context: dict) -> str:
        calls["count"] += 1
        assert context["execution_depth"] == "persistent"
        return f"attempt-{calls['count']}"

    def qa(task: Task, _ms: Milestone) -> dict:
        if calls["count"] < MAX_PERSISTENT_TASK_ATTEMPTS:
            return {"approved": False, "reason": "keep iterating"}
        return {"approved": True, "reason": "converged"}

    eng = ProjectEngine(
        store,
        generate_milestones=lambda _g: [
            Milestone(id="MS1", name="Deep Dive", goal="solve hard bug")
        ],
        decompose_tasks=lambda ms: [
            Task(
                id="T-deep",
                milestone_id=ms.id,
                type="code",
                goal="deep fix",
                execution_depth="persistent",
            )
        ],
        execute_task=flaky_exec,
        qa_task=qa,
    )
    project = eng.plan("Persistent Test", "fix hard bug")
    res = eng.run(project.id, max_ticks=20)
    assert res["final_status"] == "done"
    assert calls["count"] == MAX_PERSISTENT_TASK_ATTEMPTS


def test_cross_milestone_replan_preserves_done_and_replaces_pending(tmp_path) -> None:
    store = ProjectStore(tmp_path / "proj.db")

    def gen(_goal: str) -> list[Milestone]:
        return [
            Milestone(id="MS1", name="Phase 1", goal="explore"),
            Milestone(id="MS2", name="Old Phase 2", goal="old route", dependencies=["MS1"]),
        ]

    def dec(ms: Milestone) -> list[Task]:
        return [
            Task(
                id=f"{ms.id}-T1", milestone_id=ms.id, type="code", goal="work", replan_if=["PIVOT"]
            )
        ]

    def exec_task(task: Task, _ctx: dict) -> str:
        if task.id == "MS1-T1":
            return "PIVOT: switch architecture"
        return f"ok:{task.id}"

    def replanner(_proj: Project, _ms: Milestone, _trigger, _tasks: list[Task]) -> ReplanDecision:
        return ReplanDecision(
            action="replan_project",
            reason="PIVOT requested",
            revised_milestones=[
                Milestone(id="MS-NEW", name="New Phase 2", goal="new architecture"),
            ],
        )

    eng = ProjectEngine(
        store,
        generate_milestones=gen,
        decompose_tasks=dec,
        execute_task=exec_task,
        replan_milestone=replanner,
    )
    project = eng.plan("Pivot Project", "explore and build")
    res = eng.tick(project.id)
    assert f"project_replanned:{project.id}" in res["events"]
    milestones = store.milestones_for(project.id)
    assert [m.name for m in milestones] == ["Phase 1", "New Phase 2"]


def test_intervene_configure_and_steer(tmp_path) -> None:
    store = ProjectStore(tmp_path / "proj.db")
    eng = ProjectEngine(
        store,
        generate_milestones=lambda _g: [Milestone(id="MS1", name="Build", goal="build")],
        decompose_tasks=lambda ms: [
            Task(
                id="T1", milestone_id=ms.id, type="code", goal="implement", assigned_agent="general"
            )
        ],
    )
    project = eng.plan("Steer Project", "implement")
    eng.tick(project.id)

    cfg = eng.intervene_task(
        project.id,
        "T1",
        action="configure",
        team_mode="swarm",
        execution_depth="persistent",
    )
    assert "task_configured:T1" in cfg["events"]
    task = store.get_task("T1")
    assert task is not None
    assert task.team_mode == "swarm"
    assert task.execution_depth == "persistent"

    steer = eng.intervene_task(
        project.id,
        "T1",
        action="steer",
        steering_note="Prioritize backward compatibility",
    )
    assert "task_steered:T1" in steer["events"]
    assert store.get_task("T1").steering_notes == ["Prioritize backward compatibility"]  # type: ignore[union-attr]

    human_cfg = eng.intervene_task(project.id, "T1", action="configure", team_mode="human")
    assert "task_configured:T1" in human_cfg["events"]
    assert store.get_task("T1").assigned_agent == ""  # type: ignore[union-attr]


def test_http_policy_deliverables_and_autorun(tmp_path) -> None:
    p_store = ProjectStore(tmp_path / "proj.db")
    g_store = GroupStore(base_dir=tmp_path / "groups")
    service.invite_member(g_store, "thread-1", actor="u", target_id="general", kind="agent")
    app = FastAPI()
    app.include_router(create_projects_router(store=p_store, group_store=g_store))
    client = TestClient(app)

    created = client.post(
        "/api/projects",
        json={
            "name": "Optimized UI Flow",
            "goal": "ship it",
            "autonomy_mode": "milestone_gate",
            "model_tier_preset": "frontier",
        },
    )
    assert created.status_code == 200
    body = created.json()
    pid = body["project"]["id"]
    assert body["project"]["autonomy_mode"] == "milestone_gate"
    assert body["project"]["model_tier_preset"] == "frontier"

    attached = client.post(
        "/api/projects/move",
        json={"thread_id": "thread-1", "project_id": pid},
    )
    assert attached.status_code == 200

    patched = client.patch(
        f"/api/projects/{pid}/policy",
        json={"autonomy_mode": "autopilot", "model_tier_preset": "fast"},
    )
    assert patched.status_code == 200
    assert patched.json()["project"]["autonomy_mode"] == "autopilot"
    assert patched.json()["project"]["model_tier_preset"] == "fast"

    # Enriched deliverables preview in governance_view
    ms = p_store.milestones_for(pid)[0]
    ms.spec["requires_owner_acceptance"] = True
    ms.spec["phase_agents"] = ["general"]
    p_store.save_milestone(pid, ms)
    t1 = Task(
        id=f"{ms.id}-deliv",
        milestone_id=ms.id,
        type="code",
        goal="write report",
        status="done",
        output="Final detailed architecture report output",
        qa_verdict={"approved": True, "reason": "verified"},
    )
    p_store.save_task(t1)
    gov = governance_view(p_store, p_store.get_project(pid))  # type: ignore[arg-type]
    assert gov["acceptance"]
    assert gov["acceptance"][0]["deliverables"][0]["task_id"] == t1.id
    assert (
        "Final detailed architecture" in gov["acceptance"][0]["deliverables"][0]["output_preview"]
    )

    # 1-click auto_run acceptance advances without separate authorize/run calls
    accept_resp = client.post(
        f"/api/projects/{pid}/milestones/{ms.id}/accept",
        json={"expected_fingerprint": gov["acceptance"][0]["fingerprint"], "auto_run": True},
    )
    assert accept_resp.status_code in {200, 202}
    assert accept_resp.json()["ok"] is True
