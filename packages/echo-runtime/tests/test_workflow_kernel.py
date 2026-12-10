from __future__ import annotations

import subprocess
import time
from pathlib import Path
from typing import Any

import pytest

from runtime.execution.workflow_kernel import (
    ReplanRequired,
    StepResult,
    WorkflowContext,
    agent,
    parallel,
    phase,
    pipeline,
    workflow_team_runner,
)
from runtime.execution.workspace_isolation import WorkspaceIsolator
from runtime.projectos.engine import ProjectEngine
from runtime.projectos.model import Milestone, Task
from runtime.projectos.plan_execute import (
    ModelTierConfig,
    PlanExecuteCoordinator,
    ReplanDecision,
)
from runtime.projectos.store import ProjectStore


def test_agent_role_tier_and_workspace_routing(tmp_path: Path) -> None:
    ws = tmp_path / "repo"
    ws.mkdir()
    (ws / "main.py").write_text("print('hi')\n", encoding="utf-8")

    isolator = WorkspaceIsolator(base_dir=tmp_path / "iso")
    seen: list[dict[str, Any]] = []

    def runner(payload: dict[str, Any]) -> str:
        seen.append(payload)
        if payload["workspace_mode"] != "inherit":
            target = Path(payload["work_path"]) / "feature.txt"
            target.write_text("built\n", encoding="utf-8")
        return f"ok:{payload['name']}"

    ctx = WorkflowContext(
        source_workspace=ws,
        isolator=isolator,
        default_runner=runner,
        planner_model="planner-pro",
        executor_model="exec-fast",
    )

    with phase(ctx, "execute-demo"):
        p_res = agent(ctx, "architect", role="planner", prompt="Plan repo")
        assert isinstance(p_res, StepResult)
        assert p_res.model == "planner-pro"
        assert p_res.workspace_mode == "inherit"

        r_res = agent(ctx, "researcher", role="research", prompt="Inspect repo")
        assert isinstance(r_res, StepResult)
        assert r_res.model == "exec-fast"
        assert r_res.workspace_mode == "inherit"

        c_res = agent(ctx, "coder", role="code", prompt="Write feature.txt")
        assert isinstance(c_res, StepResult)
        assert c_res.model == "exec-fast"
        assert c_res.workspace_mode == "share"
        assert "feature.txt" in c_res.landed_files

    assert (ws / "feature.txt").read_text(encoding="utf-8") == "built\n"
    assert [e.kind for e in ctx.events[:2]] == ["phase_start", "step_start"]
    assert ctx.events[-1].kind == "phase_end"
    assert ctx.events[-1].detail["ok"] is True


def test_parallel_and_pipeline_compose_and_isolate_git_branches(tmp_path: Path) -> None:
    repo = tmp_path / "git_repo"
    repo.mkdir()
    subprocess.run(["git", "-C", str(repo), "init"], check=True, capture_output=True)
    subprocess.run(
        ["git", "-C", str(repo), "config", "user.email", "t@e.st"], check=True, capture_output=True
    )
    subprocess.run(
        ["git", "-C", str(repo), "config", "user.name", "Tester"], check=True, capture_output=True
    )
    (repo / "base.txt").write_text("base\n", encoding="utf-8")
    subprocess.run(["git", "-C", str(repo), "add", "."], check=True, capture_output=True)
    subprocess.run(
        ["git", "-C", str(repo), "commit", "-m", "init"], check=True, capture_output=True
    )

    isolator = WorkspaceIsolator(base_dir=tmp_path / "iso")
    ctx = WorkflowContext(
        source_workspace=repo,
        isolator=isolator,
        planner_model="planner-pro",
        executor_model="exec-fast",
        max_workers=2,
    )

    def make_writer(filename: str):
        def _fn(payload: dict[str, Any]) -> str:
            time.sleep(0.02)
            p = Path(payload["work_path"]) / filename
            p.write_text(
                f"written by {payload['name']} from {payload['upstream']}\n", encoding="utf-8"
            )
            return f"wrote:{filename}"

        return _fn

    with phase(ctx, "build-pipe"):
        par_res = parallel(
            ctx,
            [
                agent("scan-1", role="research", fn=lambda p: "ok-1"),
                agent("scan-2", role="research", fn=lambda p: "ok-2"),
            ],
        )
        assert [r.output for r in par_res] == ["ok-1", "ok-2"]

        final = pipeline(
            ctx,
            agent("plan", role="planner", fn=lambda p: "plan-v1"),
            [
                agent("coder-a", role="code", fn=make_writer("a.py")),
                agent("coder-b", role="code", fn=make_writer("b.py")),
            ],
            agent("synth", role="review", fn=lambda p: f"merged:{p['upstream']}"),
        )

    assert "wrote:a.py" in final and "wrote:b.py" in final
    assert (repo / "a.py").exists() and (repo / "b.py").exists()
    assert list((tmp_path / "iso").iterdir()) == []


def test_replan_redline_prevents_landing_unverified_changes(tmp_path: Path) -> None:
    ws = tmp_path / "ws"
    ws.mkdir()
    (ws / "state.txt").write_text("clean\n", encoding="utf-8")

    isolator = WorkspaceIsolator(base_dir=tmp_path / "iso")
    ctx = WorkflowContext(source_workspace=ws, isolator=isolator, auto_land=True)

    def dirty_then_fail(payload: dict[str, Any]) -> str:
        (Path(payload["work_path"]) / "state.txt").write_text("corrupted\n", encoding="utf-8")
        return "[REPLAN_REQUIRED] migration checksum mismatch"

    with pytest.raises(ReplanRequired) as exc_info, phase(ctx, "risky"):
        agent(ctx, "migrator", role="code", fn=dirty_then_fail)

    assert exc_info.value.matched_redline == "[REPLAN_REQUIRED]"
    assert (ws / "state.txt").read_text(encoding="utf-8") == "clean\n"
    assert list((tmp_path / "iso").iterdir()) == []
    assert any(ev.kind == "replan_triggered" for ev in ctx.events)
    assert ctx.events[-1].kind == "phase_end" and ctx.events[-1].detail["ok"] is False


def test_workflow_team_runner_integrates_with_project_engine(tmp_path: Path) -> None:
    ws = tmp_path / "project_ws"
    ws.mkdir()
    (ws / "index.txt").write_text("init\n", encoding="utf-8")

    store = ProjectStore(base_dir=tmp_path / "projectos")
    isolator = WorkspaceIsolator(base_dir=tmp_path / "iso")
    observed_steps: list[tuple[str, str, str]] = []

    def sub_exec(task: Task, context: dict[str, Any]) -> str:
        step_name = str(context.get("workflow_step") or "")
        observed_steps.append(
            (step_name, task.assigned_role, str(context.get("execution_model") or ""))
        )
        if task.assigned_role == "engineer" and "work" in step_name:
            wp = Path(context["workspace_path"])
            (wp / "cluster_output.txt").write_text("verified artifact\n", encoding="utf-8")
        return f"step[{step_name}] ok"

    team_runner = workflow_team_runner(
        sub_exec,
        isolator=isolator,
        planner_model="planner-pro",
        executor_model="exec-fast",
    )
    coordinator = PlanExecuteCoordinator(
        ModelTierConfig(
            planner_model="planner-pro", executor_model="exec-fast", review_cadence_tasks=0
        )
    )

    engine = ProjectEngine(
        store,
        generate_milestones=lambda goal: [
            Milestone(
                id="MS-1",
                name="Team",
                goal="Run workflow team",
                spec={"workspace_path": str(ws)},
            )
        ],
        decompose_tasks=lambda ms: [
            Task(
                id="T-cluster",
                milestone_id=ms.id,
                type="code",
                goal="Build with cluster pipeline",
                team_mode="cluster",
                workspace_mode="share",
            ),
            Task(
                id="T-swarm",
                milestone_id=ms.id,
                type="research",
                goal="Swarm review",
                team_mode="swarm",
                depends_on=["T-cluster"],
            ),
        ],
        run_task_team=team_runner,
        qa_task=lambda task, ms: {"approved": True, "reason": "ok"},
        replan_milestone=lambda *args: ReplanDecision(action="continue"),
        plan_execute=coordinator,
        workspace_isolator=isolator,
    )

    proj = engine.plan("TeamWorkflow", "Verify workflow_team_runner inside ProjectEngine")
    done = engine.run(proj.id, max_ticks=15)

    assert done["final_status"] == "done"
    assert (ws / "cluster_output.txt").read_text(encoding="utf-8") == "verified artifact\n"
    assert list((tmp_path / "iso").iterdir()) == []

    by_step = {name: (role, model) for name, role, model in observed_steps}
    assert by_step["T-cluster-plan"] == ("planner", "planner-pro")
    assert by_step["T-cluster-work-engineer-0"][1] == "exec-fast"
    assert by_step["T-cluster-review"] == ("review", "planner-pro")
    assert "T-swarm-research-0" in by_step and "T-swarm-review-1" in by_step
