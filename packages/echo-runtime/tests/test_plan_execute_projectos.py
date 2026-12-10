from __future__ import annotations

from pathlib import Path
from typing import Any

from runtime.execution.workspace_isolation import WorkspaceIsolator
from runtime.projectos.engine import ProjectEngine
from runtime.projectos.model import Milestone, Task
from runtime.projectos.plan_execute import (
    ModelTierConfig,
    PlanExecuteCoordinator,
    ReplanDecision,
    ReplanTrigger,
    evaluate_replan_redlines,
)
from runtime.projectos.store import ProjectStore


def test_model_tier_config_from_env(monkeypatch: Any) -> None:
    monkeypatch.setenv("ECHO_PROJECTOS_PLANNER_MODEL", "strong-planner")
    monkeypatch.setenv("ECHO_PROJECTOS_EXECUTOR_MODEL", "fast-executor")
    monkeypatch.setenv("ECHO_PROJECTOS_REVIEW_CADENCE", "4")
    monkeypatch.setenv("ECHO_PROJECTOS_REPLAN_FAILURE_THRESHOLD", "3")

    cfg = ModelTierConfig.from_env("fallback")
    assert cfg.planner_model == "strong-planner"
    assert cfg.executor_model == "fast-executor"
    assert cfg.review_cadence_tasks == 4
    assert cfg.max_consecutive_failures_before_replan == 3

    monkeypatch.delenv("ECHO_PROJECTOS_EXECUTOR_MODEL", raising=False)
    cfg_default_exec = ModelTierConfig.from_env("fallback")
    assert cfg_default_exec.executor_model == "strong-planner"


def test_store_replan_milestone_tasks_preserves_done_and_archives_superseded(
    tmp_path: Path,
) -> None:
    store = ProjectStore(base_dir=tmp_path / "projectos")
    ms = Milestone(id="MS-1", name="Build", goal="Ship build", spec={"goal": "ship"})
    t_done = Task(
        id="T-done",
        milestone_id="MS-1",
        type="research",
        goal="Inspect schema",
        status="done",
        output="ok",
        replan_if=["schema missing"],
        workspace_mode="inherit",
    )
    t_old = Task(
        id="T-old",
        milestone_id="MS-1",
        type="code",
        goal="Old approach",
        status="pending",
        depends_on=["T-done"],
        replan_if=["build failed"],
        workspace_mode="share",
    )
    ms.task_ids = [t_done.id, t_old.id]
    from datetime import UTC, datetime

    from runtime.projectos.model import Project

    proj = Project(
        id="P-1",
        name="Proj",
        goal="Goal",
        milestone_ids=[ms.id],
        status="running",
        created_at=datetime.now(UTC).isoformat(),
        current_ms="MS-1",
    )
    store.create_project_plan(proj, [ms])
    store.save_task(t_done)
    store.save_task(t_old)

    # Verify new Task fields round-trip cleanly.
    reloaded = store.get_task("T-old")
    assert reloaded is not None
    assert reloaded.replan_if == ["build failed"]
    assert reloaded.workspace_mode == "share"

    # Re-plan replaces pending T-old with T-old (colliding id) + T-new, keeping T-done intact.
    revised = [
        Task(
            id="T-old",
            milestone_id="MS-1",
            type="code",
            goal="Clean approach",
            depends_on=["T-done"],
            replan_if=["test failed"],
            workspace_mode="share",
        ),
        Task(
            id="T-verify",
            milestone_id="MS-1",
            type="review",
            goal="Verify",
            depends_on=["T-old"],
            workspace_mode="inherit",
        ),
    ]
    updated_ms, revised_inserted = store.replan_milestone_tasks(
        "P-1",
        "MS-1",
        revised,
        reason="old approach hit dead end",
    )
    active_tasks = store.tasks_for_milestone("MS-1")
    assert len(revised_inserted) == 2
    assert [t.status for t in active_tasks if t.id == "T-done"] == ["done"]
    assert len(active_tasks) == 3
    new_goals = {t.goal: t for t in active_tasks}
    assert new_goals["Clean approach"].id != "T-old"  # Remapped on id collision
    assert new_goals["Verify"].depends_on == [new_goals["Clean approach"].id]
    superseded = updated_ms.spec.get("superseded_tasks") or []
    assert superseded and superseded[-1]["task_ids"] == ["T-old"]
    assert updated_ms.task_ids == [t.id for t in active_tasks]


def test_evaluate_replan_redlines_matches_marker_and_keywords() -> None:
    task = Task(
        id="T-1",
        milestone_id="MS-1",
        type="code",
        goal="Run migration",
        replan_if=["database schema lock timeout"],
    )
    assert (
        evaluate_replan_redlines(task, output="[REPLAN_REQUIRED] wrong api") == "[REPLAN_REQUIRED]"
    )
    assert (
        evaluate_replan_redlines(task, error="RuntimeError: database schema timeout during lock")
        == "database schema lock timeout"
    )
    assert evaluate_replan_redlines(task, output="all tests passed cleanly") is None


def test_engine_workspace_isolation_lands_only_on_qa_pass(tmp_path: Path) -> None:
    ws_dir = tmp_path / "workspace"
    ws_dir.mkdir()
    (ws_dir / "target.txt").write_text("before", encoding="utf-8")

    store = ProjectStore(base_dir=tmp_path / "projectos")
    isolator = WorkspaceIsolator(base_dir=tmp_path / "iso")
    seen_work_paths: list[str] = []
    attempts = {"count": 0}

    def execute(task: Task, context: dict[str, Any]) -> str:
        attempts["count"] += 1
        wp = Path(context["workspace_path"])
        seen_work_paths.append(str(wp))
        assert wp != ws_dir.resolve()
        (wp / "target.txt").write_text(f"attempt-{attempts['count']}", encoding="utf-8")
        return f"wrote attempt-{attempts['count']}"

    def qa(task: Task, ms: Milestone) -> dict[str, Any]:
        if attempts["count"] == 1:
            return {"approved": False, "reason": "first attempt rejected"}
        return {"approved": True, "reason": "verified"}

    engine = ProjectEngine(
        store,
        generate_milestones=lambda goal: [
            Milestone(
                id="MS-1", name="Ship", goal="Modify target", spec={"workspace_path": str(ws_dir)}
            )
        ],
        decompose_tasks=lambda ms: [
            Task(
                id="T-code",
                milestone_id=ms.id,
                type="code",
                goal="Edit target.txt",
                workspace_mode="share",
            )
        ],
        execute_task=execute,
        qa_task=qa,
        workspace_isolator=isolator,
    )
    proj = engine.plan("IsoProj", "Modify target cleanly")

    # Tick 1: activates + decomposes + runs attempt 1 -> QA rejects -> source untouched!
    res1 = engine.run(proj.id, max_ticks=1)
    assert res1["final_status"] == "running"
    assert (ws_dir / "target.txt").read_text(encoding="utf-8") == "before"
    assert list((tmp_path / "iso").iterdir()) == []

    # Tick 2: retries -> QA approves -> landed into ws_dir!
    res2 = engine.run(proj.id, max_ticks=5)
    assert res2["final_status"] == "done"
    assert (ws_dir / "target.txt").read_text(encoding="utf-8") == "attempt-2"
    assert list((tmp_path / "iso").iterdir()) == []
    assert len(seen_work_paths) == 2


def test_engine_plan_execute_replan_guidance_and_periodic_review(tmp_path: Path) -> None:
    store = ProjectStore(base_dir=tmp_path / "projectos")
    tier_cfg = ModelTierConfig(
        planner_model="planner-pro",
        executor_model="exec-fast",
        review_cadence_tasks=2,
        max_consecutive_failures_before_replan=2,
    )
    coordinator = PlanExecuteCoordinator(tier_cfg)

    observed_models: list[tuple[str, str, str]] = []
    replan_triggers: list[ReplanTrigger] = []
    guidance_seen: list[str] = []

    def execute(task: Task, context: dict[str, Any]) -> str:
        observed_models.append(
            (task.id, context.get("planner_model", ""), context.get("execution_model", ""))
        )
        if task.id == "T-1" and not context.get("planner_guidance"):
            return "[REPLAN_REQUIRED] missing env key"
        if task.id == "T-1":
            guidance_seen.append(str(context.get("planner_guidance")))
            return "recovered with guidance"
        return f"done {task.id}"

    def replan_hook(
        project: Any,
        ms: Milestone,
        trigger: ReplanTrigger,
        tasks: list[Task],
    ) -> ReplanDecision:
        replan_triggers.append(trigger)
        if trigger.task_id == "T-1" and trigger.matched_redline:
            return ReplanDecision(
                action="retry_with_guidance",
                reason="use local fallback config",
                guidance="Read config/default.json instead of env",
            )
        return ReplanDecision(action="continue", reason="healthy cadence")

    engine = ProjectEngine(
        store,
        generate_milestones=lambda goal: [Milestone(id="MS-1", name="M1", goal="Test redlines")],
        decompose_tasks=lambda ms: [
            Task(
                id="T-1",
                milestone_id=ms.id,
                type="code",
                goal="Step 1",
                replan_if=["missing env key"],
            ),
            Task(
                id="T-2",
                milestone_id=ms.id,
                type="code",
                goal="Step 2",
                depends_on=["T-1"],
            ),
        ],
        execute_task=execute,
        qa_task=lambda task, ms: {"approved": True, "reason": "ok"},
        replan_milestone=replan_hook,
        plan_execute=coordinator,
    )
    proj = engine.plan("PlanExec", "Test redlines and periodic review")
    final_proj = engine.run(proj.id, max_ticks=15)

    assert final_proj["final_status"] == "done"
    assert guidance_seen == ["Read config/default.json instead of env"]
    assert all(p == "planner-pro" and e == "exec-fast" for _, p, e in observed_models)
    # One redline trigger on T-1 + one scheduled cadence review after T-2 completes
    assert len(replan_triggers) == 2
    assert replan_triggers[0].matched_redline == "[REPLAN_REQUIRED]"
    assert replan_triggers[1].reason == "scheduled_review"


def test_engine_replan_milestone_replaces_remaining_tasks(tmp_path: Path) -> None:
    store = ProjectStore(base_dir=tmp_path / "projectos")
    coordinator = PlanExecuteCoordinator(
        ModelTierConfig(
            planner_model="planner-pro", executor_model="exec-fast", review_cadence_tasks=0
        )
    )

    def execute(task: Task, context: dict[str, Any]) -> str:
        if task.id == "T-bad":
            return "[REPLAN_REQUIRED] old endpoint removed"
        return f"executed:{task.goal}"

    def replan_hook(
        project: Any,
        ms: Milestone,
        trigger: ReplanTrigger,
        tasks: list[Task],
    ) -> ReplanDecision:
        return ReplanDecision(
            action="replan_milestone",
            reason="switch to v2 endpoint",
            revised_tasks=[
                Task(
                    id="T-v2",
                    milestone_id=ms.id,
                    type="code",
                    goal="Call v2 endpoint",
                    depends_on=["T-ok"],
                )
            ],
        )

    engine = ProjectEngine(
        store,
        generate_milestones=lambda goal: [Milestone(id="MS-1", name="API", goal="Call API")],
        decompose_tasks=lambda ms: [
            Task(id="T-ok", milestone_id=ms.id, type="research", goal="Probe v1"),
            Task(
                id="T-bad",
                milestone_id=ms.id,
                type="code",
                goal="Call v1",
                depends_on=["T-ok"],
            ),
        ],
        execute_task=execute,
        qa_task=lambda task, ms: {"approved": True, "reason": "ok"},
        replan_milestone=replan_hook,
        plan_execute=coordinator,
    )
    proj = engine.plan("ReplanMS", "Recover by replanning milestone")
    done_proj = engine.run(proj.id, max_ticks=15)

    assert done_proj["final_status"] == "done"
    final_tasks = store.tasks_for_milestone("MS-1")
    goals = {t.goal: t.status for t in final_tasks}
    assert goals == {"Probe v1": "done", "Call v2 endpoint": "done"}
    ms_reloaded = store.get_milestone("MS-1")
    assert ms_reloaded is not None
    superseded = ms_reloaded.spec.get("superseded_tasks") or []
    assert superseded and superseded[-1]["task_ids"] == ["T-bad"]
