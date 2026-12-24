"""Tests for cross-device durable task pipeline, duty verification, and recovery."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.execution.action_verifier import ActionVerificationResult, FileExistsVerifier
from runtime.execution.durable_task_pipeline import DURABLE_TASK_SCHEMA, DurableTaskPipeline
from runtime.identity import EchoIdentityStore
from runtime.platform.assistant_actions import run_duty_now
from runtime.platform.assistant_duties import AssistantDutyStore
from runtime.platform.process.task_supervisor import (
    TaskRunStatus,
    TaskSupervisor,
    TaskSupervisorStore,
)
from runtime.safety.auth.identity import Identity, IdentityStore
from runtime.sensing.gateway.cross_device_tasks_router import create_cross_device_tasks_router


def _make_pipeline(tmp_path: Path, *, identity_store: EchoIdentityStore | None = None) -> DurableTaskPipeline:
    store = TaskSupervisorStore(tmp_path / "task_runs.json")
    supervisor = TaskSupervisor(store, holder_id="station-node-1")
    return DurableTaskPipeline(supervisor=supervisor, echo_identity_store=identity_store)


def test_full_six_stage_lifecycle_with_identity_and_verifier(tmp_path: Path) -> None:
    id_store = EchoIdentityStore(tmp_path / "identity.db")
    ctx = id_store.ensure_personal_identity("denghua", display_name="Denghua", tenant_id="t1")
    pipeline = _make_pipeline(tmp_path, identity_store=id_store)

    artifact = tmp_path / "report.md"

    def _exec(rec: Any) -> dict[str, Any]:
        artifact.write_text(f"# Report for {rec.task_id}\nverified content", encoding="utf-8")
        return {"artifact_path": str(artifact), "ok": True}

    res = pipeline.dispatch_task(
        title="影院片单准备",
        goal="挑选三部科幻片并生成清单",
        owner_id="denghua",
        tenant_id="t1",
        space_id="space_home",
        source_device="ios",
        target_device="station",
        idempotency_key="ios-req-001",
        executor=_exec,
        verifier=FileExistsVerifier(artifact, must_contain="verified content", min_bytes=10),
    )
    assert res["deduplicated"] is False
    assert res["executed"] is True
    task = res["task"]
    assert task["schema"] == DURABLE_TASK_SCHEMA
    assert task["status"] == "completed"
    assert task["stage"] == "delivered"
    assert task["verified"] is True
    assert task["progress"] == 1.0
    assert task["owner_person_id"] == ctx.person.person_id
    assert task["space_id"] == "space_home"
    stages = [entry["stage"] for entry in task["execution_log"]]
    assert stages == ["received", "executing", "verifying", "delivered"]

    # Idempotency: re-dispatching with same key must NOT re-execute.
    called = False

    def _should_not_run(_rec: Any) -> dict[str, Any]:
        nonlocal called
        called = True
        return {}

    dup = pipeline.dispatch_task(
        title="影院片单准备",
        goal="重复提交",
        owner_id="denghua",
        idempotency_key="ios-req-001",
        executor=_should_not_run,
    )
    assert dup["deduplicated"] is True
    assert dup["executed"] is False
    assert called is False
    assert dup["task"]["task_id"] == task["task_id"]


def test_silent_noop_cannot_be_marked_completed(tmp_path: Path) -> None:
    pipeline = _make_pipeline(tmp_path)
    missing = tmp_path / "never_created.md"

    res = pipeline.dispatch_task(
        title="静默失败检测",
        goal="假装成功但未落盘",
        owner_id="denghua",
        executor=lambda _rec: {"artifact_path": str(missing), "ok": True},
        verifier=FileExistsVerifier(missing, min_bytes=5),
    )
    task = res["task"]
    assert task["status"] == "failed"
    assert task["stage"] == "recovery"
    assert task["verified"] is False
    assert task["recovery_action"] == "request_help"
    assert task["verification"]["silent_noop"] is True


def test_restart_recovery_pauses_in_flight_and_preserves_completed(tmp_path: Path) -> None:
    task_file = tmp_path / "task_runs.json"
    sup_a = TaskSupervisor(TaskSupervisorStore(task_file), holder_id="station-before-crash")
    pipe_a = DurableTaskPipeline(supervisor=sup_a)

    # One completed task.
    art = tmp_path / "done.txt"
    art.write_text("ok", encoding="utf-8")
    completed = pipe_a.dispatch_task(
        title="已完成任务",
        goal="done",
        owner_id="denghua",
        executor=lambda _r: {"artifact_path": str(art)},
    )["task"]
    assert completed["status"] == "completed"

    # One task stuck mid-RUNNING after crash.
    sup_a.start_task(
        task_id="task_crashed_midway",
        kind="cross_device",
        owner_id="denghua",
        title="崩溃中断任务",
        goal="running",
        status=TaskRunStatus.RUNNING,
        metadata={"stage": "executing", "progress": 0.55, "execution_log": []},
    )

    # Fresh supervisor simulating Station restart.
    sup_b = TaskSupervisor(TaskSupervisorStore(task_file), holder_id="station-after-restart")
    pipe_b = DurableTaskPipeline(supervisor=sup_b)
    rec = pipe_b.recover_interrupted_tasks()
    assert rec["count"] == 1
    assert rec["skipped_completed"] == 1
    assert rec["recovered"][0]["task_id"] == "task_crashed_midway"
    assert rec["recovered"][0]["status"] == "paused"
    assert rec["recovered"][0]["recovery_action"] == "retry"
    assert pipe_b.get_task(completed["task_id"])["status"] == "completed"  # type: ignore[index]


def test_approval_gate_and_run_duty_now_verified_vs_failed(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("ECHO_HOME", str(tmp_path))
    monkeypatch.setenv("ECHO_DATA_DIR", str(tmp_path))
    duty_store = AssistantDutyStore()
    sup = TaskSupervisor(TaskSupervisorStore(tmp_path / "task_runs.json"), holder_id="test-node")

    # 1. ask_before_action waits for approval.
    gated_duty = duty_store.upsert_duty(
        title="高端投影竞品周报",
        instruction="整理本周海外发烧友反馈与器件动态",
        approval_policy="ask_before_action",
    )
    gated = run_duty_now(gated_duty["id"], duty_store=duty_store, task_supervisor=sup)
    assert gated["verified"] is False
    assert gated["task_run"]["status"] == "waiting_approval"
    assert gated["briefing"]["kind"] == "suggestion"

    # 2. Normal duty produces real Markdown artifact and passes verification.
    normal_duty = duty_store.upsert_duty(
        title="光屿市场周报",
        instruction="总结行业动态",
        approval_policy="draft_for_approval",
    )
    ok_res = run_duty_now(normal_duty["id"], duty_store=duty_store, task_supervisor=sup)
    assert ok_res["verified"] is True
    assert ok_res["task_run"]["status"] == "completed"
    artifact_path = Path(ok_res["briefing"]["action_payload"]["artifact_path"])
    assert artifact_path.is_file()
    assert "光屿市场周报" in artifact_path.read_text(encoding="utf-8")

    # 3. Failed verification MUST raise watch_alert and NOT mark verified.
    bad_res = run_duty_now(
        normal_duty["id"],
        duty_store=duty_store,
        task_supervisor=sup,
        executor=lambda _rec, _d: {"summary": "fake ok"},
        verifier=lambda _res: ActionVerificationResult(
            status="not_verified",
            verifier="custom_check",
            expected="report written",
            observed="nothing written",
            tool_reported_ok=True,
        ),
    )
    assert bad_res["verified"] is False
    assert bad_res["task_run"]["status"] == "failed"
    assert bad_res["briefing"]["kind"] == "watch_alert"


def test_cross_device_router_dispatch_approve_recover_and_isolation(
    tmp_path: Path, monkeypatch
) -> None:
    monkeypatch.setenv("ECHO_DATA_DIR", str(tmp_path))
    sup = TaskSupervisor(TaskSupervisorStore(tmp_path / "task_runs.json"), holder_id="api-node")
    echo_id = EchoIdentityStore(tmp_path / "echo_identity.db")
    auth_store = IdentityStore()
    auth_store.add(
        Identity(actor_id="alice", roles=("user",), metadata={"tenant_id": "t1"}),
        api_key_plaintext="alice-test-key",
    )
    auth_store.add(
        Identity(actor_id="bob", roles=("user",), metadata={"tenant_id": "t1"}),
        api_key_plaintext="bob-test-key",
    )

    app = FastAPI()
    app.include_router(
        create_cross_device_tasks_router(
            supervisor=sup,
            echo_identity_store=echo_id,
            identity_store=auth_store,
            require_auth=True,
        )
    )
    client = TestClient(app)
    h_alice = {"Authorization": "Bearer alice-test-key"}
    h_bob = {"Authorization": "Bearer bob-test-key"}

    # Dispatch with idempotency key.
    r1 = client.post(
        "/api/assistant/dispatch",
        headers=h_alice,
        json={"message": "整理今晚影院片单", "idempotency_key": "k1", "source_device": "ios"},
    )
    assert r1.status_code == 200
    assert r1.json()["verified"] is True
    assert r1.json()["status"] == "completed"
    tid = r1.json()["task_id"]

    # Bob cannot see Alice's task.
    assert client.get(f"/api/assistant/tasks/{tid}", headers=h_bob).status_code == 404
    assert client.get("/api/assistant/tasks", headers=h_bob).json()["count"] == 0

    # Duplicate dispatch returns deduplicated=True.
    r2 = client.post(
        "/api/assistant/dispatch",
        headers=h_alice,
        json={"message": "整理今晚影院片单", "idempotency_key": "k1", "source_device": "ios"},
    )
    assert r2.status_code == 200
    assert r2.json()["deduplicated"] is True
    assert r2.json()["task_id"] == tid

    # Approval-gated task parks then completes after approval.
    r_wait = client.post(
        "/api/assistant/dispatch",
        headers=h_alice,
        json={
            "message": "打开客厅投影并调暗灯光",
            "approval_policy": "ask_before_action",
            "source_device": "ios",
        },
    )
    assert r_wait.status_code == 200
    assert r_wait.json()["status"] == "waiting_approval"
    wait_id = r_wait.json()["task_id"]

    r_app = client.post(
        f"/api/assistant/tasks/{wait_id}/approve",
        headers=h_alice,
        json={"approved": True},
    )
    assert r_app.status_code == 200
    assert r_app.json()["task"]["status"] == "completed"
    assert r_app.json()["task"]["verified"] is True

    # Recover interrupted route works cleanly.
    r_rec = client.post("/api/assistant/tasks/recover-interrupted", headers=h_alice)
    assert r_rec.status_code == 200
    assert r_rec.json()["skipped_completed"] >= 2
