"""A confirmation belongs to one pending operation, not merely a task id."""

import os
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from threading import Barrier

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.platform.process._task_approval_identity import approval_request_version
from runtime.platform.process.task_supervisor import (
    TaskRunStatus,
    TaskSupervisor,
    task_lease_health,
)
from runtime.safety.auth.identity import Identity, IdentityStore
from runtime.sensing.gateway.task_runs_router import create_task_runs_router


def _waiting(supervisor, *, tool="apps.start", call="call-1"):
    return supervisor.transition(
        "task",
        TaskRunStatus.WAITING_APPROVAL,
        reason="review operation",
        metadata_patch={
            "approval_required": True,
            "approval_tool_name": tool,
            "approval_action": "confirm",
            "approval_hold": {"tool_call_id": call, "turn_id": "turn", "args_preview": "target"},
        },
    )


@pytest.mark.parametrize("next_tool", ["apps.start", "files.delete"])
def test_stale_consent_cannot_approve_next_operation(tmp_path, next_tool):
    supervisor = TaskSupervisor.from_path(tmp_path / "tasks.json", holder_id="worker")
    supervisor.start_task(task_id="task", kind="loop", owner_id="alice")
    first = _waiting(supervisor)
    version = approval_request_version(first)
    supervisor.record_approval_decision("task", approved=True, expected_approval_version=version)
    # Even if a provider repeats its call identifier and operation, the previous
    # committed decision distinguishes the next consent request.
    next_request = _waiting(supervisor, tool=next_tool)
    assert approval_request_version(next_request) != version
    before = supervisor.store.get("task")
    with pytest.raises(ValueError, match="approval request changed"):
        supervisor.record_approval_decision(
            "task", approved=True, expected_approval_version=version
        )
    assert supervisor.store.get("task") == before
    approved = supervisor.record_approval_decision(
        "task", approved=True, expected_approval_version=approval_request_version(before)
    )
    assert approved.metadata["approval_decisions"][-1]["tool_name"] == next_tool


def test_lease_renewal_does_not_invalidate_review(tmp_path):
    supervisor = TaskSupervisor.from_path(tmp_path / "tasks.json", holder_id="worker")
    supervisor.start_task(task_id="task", kind="loop")
    waiting = _waiting(supervisor)
    version = approval_request_version(waiting)
    supervisor.heartbeat("task")
    assert approval_request_version(supervisor.store.get("task")) == version
    assert (
        supervisor.record_approval_decision(
            "task", approved=False, expected_approval_version=version
        ).status
        == TaskRunStatus.PAUSED
    )


def test_http_consent_keeps_auth_and_rejects_changed_request(tmp_path):
    supervisor = TaskSupervisor.from_path(tmp_path / "tasks.json", holder_id="worker")
    supervisor.start_task(task_id="task", kind="loop", owner_id="alice")
    waiting = _waiting(supervisor)
    identities = IdentityStore()
    for actor in ("alice", "bob"):
        identities.add(Identity(actor_id=actor), api_key_plaintext=f"sk-{actor}")
    app = FastAPI()
    app.include_router(
        create_task_runs_router(supervisor=supervisor, identity_store=identities, require_auth=True)
    )
    client = TestClient(app)
    body = {"approved": True, "expected_approval_version": approval_request_version(waiting)}
    url = "/api/task-runs/task/approval-decision"
    assert client.post(url, json=body).status_code == 401
    assert (
        client.post(url, json=body, headers={"Authorization": "Bearer sk-bob"}).status_code == 404
    )
    alice = {"Authorization": "Bearer sk-alice"}
    supervisor.store.mutate(
        "task",
        lambda record: record.model_copy(
            update={"metadata": {**record.metadata, "approval_tool_name": "files.delete"}},
            deep=True,
        ),
    )
    before = supervisor.store.get("task")
    assert client.post(url, json=body, headers=alice).status_code == 409
    assert supervisor.store.get("task") == before
    assert (
        client.post(
            url, json={**body, "expected_approval_version": "bad"}, headers=alice
        ).status_code
        == 422
    )
    result = client.post(
        url,
        json={**body, "expected_approval_version": approval_request_version(before)},
        headers=alice,
    )
    assert result.status_code == 200
    assert (
        result.json()["task_run"]["metadata"]["approval_decisions"][-1]["tool_name"]
        == "files.delete"
    )


def test_approval_block_reason_and_task_id_binding():
    from types import SimpleNamespace

    from runtime.platform.process._task_approval_identity import (
        APPROVAL_REQUEST_ID_KEY,
        approval_block_reason,
    )

    cap_denied = SimpleNamespace(task_id="t1", metadata={"capability_denied": True})
    assert approval_block_reason(cap_denied) == "task is blocked by disabled capability"
    pol_denied = SimpleNamespace(
        task_id="t2", metadata={"approval_denied": True, "approval_required": False}
    )
    assert approval_block_reason(pol_denied) == "task is blocked by approval policy"
    a = SimpleNamespace(task_id="t1", metadata={APPROVAL_REQUEST_ID_KEY: "req-1"})
    b = SimpleNamespace(task_id="t2", metadata={APPROVAL_REQUEST_ID_KEY: "req-1"})
    assert approval_request_version(a) != approval_request_version(b)


def _client(supervisor):
    identities = IdentityStore()
    identities.add(Identity(actor_id="alice"), api_key_plaintext="sk-alice")
    app = FastAPI()
    app.include_router(
        create_task_runs_router(supervisor=supervisor, identity_store=identities, require_auth=True)
    )
    return TestClient(app, headers={"Authorization": "Bearer sk-alice"})


_URL = "/api/task-runs/task/approval-decision"


def _set_deadline(supervisor, expires_at):
    def update(record):
        metadata = dict(record.metadata)
        metadata["approval_hold"] = {**metadata["approval_hold"], "expires_at": expires_at}
        return record.model_copy(update={"metadata": metadata})

    return supervisor.store.mutate("task", update)


def test_legacy_http_retry_cannot_approve_a_second_request(tmp_path):
    supervisor = TaskSupervisor.from_path(tmp_path / "tasks.json", holder_id="worker")
    supervisor.start_task(task_id="task", kind="loop", owner_id="alice")
    _waiting(supervisor)
    with _client(supervisor) as client:
        assert client.post(_URL, json={"approved": True}).status_code == 200
        second = _waiting(supervisor)
        retry = client.post(_URL, json={"approved": True})
        assert retry.status_code == 409
        assert "version" in retry.json()["detail"]
        assert supervisor.store.get("task") == second
        body = {"approved": False, "expected_approval_version": approval_request_version(second)}
        assert client.post(_URL, json=body).status_code == 200


@pytest.mark.parametrize("approved", [True, False])
@pytest.mark.parametrize(
    "deadline", ["2000-01-01T08:00:00+08:00", "bad", "2999-01-01T00:00:00", ""]
)
def test_live_lease_does_not_authorize_late_or_unverifiable_decisions(tmp_path, approved, deadline):
    supervisor = TaskSupervisor.from_path(tmp_path / "tasks.json", holder_id="worker")
    supervisor.start_task(task_id="task", kind="loop", owner_id="alice")
    _waiting(supervisor)
    waiting = _set_deadline(supervisor, deadline)
    assert not waiting.lease.expired
    assert task_lease_health(waiting)["recommended_action"] == "monitor"
    body = {"approved": approved, "expected_approval_version": approval_request_version(waiting)}
    with _client(supervisor) as client:
        response = client.post(_URL, json=body)
    assert response.status_code == 409
    assert "deadline" in response.json()["detail"]
    assert supervisor.store.get("task") == waiting


def test_changed_deadline_and_takeover_require_fresh_consent(tmp_path):
    path = tmp_path / "tasks.json"
    supervisor = TaskSupervisor.from_path(path, holder_id="worker")
    supervisor.start_task(task_id="task", kind="loop", owner_id="alice")
    _waiting(supervisor)
    first = _set_deadline(supervisor, (datetime.now(UTC) + timedelta(minutes=5)).isoformat())
    _set_deadline(supervisor, (datetime.now(UTC) + timedelta(minutes=10)).isoformat())
    with pytest.raises(ValueError, match="approval request changed"):
        supervisor.record_approval_decision(
            "task", approved=True, expected_approval_version=approval_request_version(first)
        )

    # An ordinary wait survives takeover. Freeze the visible reason as well,
    # so a new worker epoch is the only difference between the two requests.
    waiting = supervisor.transition(
        "task", TaskRunStatus.WAITING_APPROVAL, metadata_patch={"approval_reason": "review"}
    )
    assert waiting.lease is not None
    expired = waiting.lease.model_copy(update={"expires_at": 1.0})
    supervisor.store.mutate("task", lambda record: record.model_copy(update={"lease": expired}))
    other = TaskSupervisor.from_path(path, holder_id="worker-2")
    replacement = other.takeover_task("task")
    assert replacement.status == TaskRunStatus.WAITING_APPROVAL
    with pytest.raises(ValueError, match="approval request changed"):
        other.record_approval_decision(
            "task", approved=True, expected_approval_version=approval_request_version(waiting)
        )
    assert other.store.get("task") == replacement
    result = other.record_approval_decision(
        "task", approved=True, expected_approval_version=approval_request_version(replacement)
    )
    assert result.status == TaskRunStatus.RUNNING


@pytest.mark.parametrize("versioned", [False, True])
def test_owner_cannot_change_between_http_access_check_and_decision(
    tmp_path, monkeypatch, versioned
):
    supervisor = TaskSupervisor.from_path(tmp_path / "tasks.json", holder_id="worker")
    supervisor.start_task(task_id="task", kind="loop", owner_id="alice")
    waiting = _waiting(supervisor)
    body: dict[str, object] = {"approved": True}
    if versioned:
        body["expected_approval_version"] = approval_request_version(waiting)
    original = supervisor.store.mutate

    def reassign_before_write(task_id, mutate):
        original(task_id, lambda record: record.model_copy(update={"owner_id": "bob"}))
        return original(task_id, mutate)

    monkeypatch.setattr(supervisor.store, "mutate", reassign_before_write)
    with _client(supervisor) as client:
        response = client.post(_URL, json=body)
    assert response.status_code == 409
    task = supervisor.store.get("task")
    assert task is not None
    assert task.owner_id == "bob"
    assert task.status == TaskRunStatus.WAITING_APPROVAL
    assert "approval_decisions" not in task.metadata


@pytest.mark.parametrize("desktop_approves", [True, False])
def test_phone_and_desktop_can_commit_only_one_decision(tmp_path, desktop_approves):
    path = tmp_path / "tasks.json"
    phone = TaskSupervisor.from_path(path, holder_id="worker")
    desktop = TaskSupervisor.from_path(path, holder_id="worker")
    phone.start_task(task_id="task", kind="loop", owner_id="alice")
    waiting = _waiting(phone)
    version = approval_request_version(waiting)
    ready = Barrier(2, timeout=10)

    def submit(supervisor, approved, device):
        # Both clients have passed owner checks before either can take the
        # ledger lock. Separate stores do not share an in-process RLock.
        mutate = supervisor.store.mutate

        def synchronized_write(task_id, update):
            ready.wait()
            return mutate(task_id, update)

        supervisor.store.mutate = synchronized_write
        body = {"approved": approved, "expected_approval_version": version, "reason": device}
        with _client(supervisor) as client:
            return client.post(_URL, json=body)

    with ThreadPoolExecutor(max_workers=2) as pool:
        phone_result = pool.submit(submit, phone, True, "phone")
        desktop_result = pool.submit(submit, desktop, desktop_approves, "desktop")
        responses = [phone_result.result(), desktop_result.result()]
    assert sorted(response.status_code for response in responses) == [200, 409]
    winner = next(response.json()["task_run"] for response in responses if response.is_success)
    reopened = TaskSupervisor.from_path(path, holder_id="worker")
    committed = reopened.store.get("task")
    assert committed is not None
    assert committed.model_dump(mode="json") == winner
    assert len(committed.metadata["approval_decisions"]) == 1
    with _client(reopened) as client:
        replay = client.post(_URL, json={"approved": True, "expected_approval_version": version})
    assert replay.status_code == 409
    assert reopened.store.get("task") == committed


def test_unavailable_store_lock_cannot_silently_allow_unserialized_decisions(tmp_path, monkeypatch):
    path = tmp_path / "tasks.json"
    supervisor = TaskSupervisor.from_path(path, holder_id="worker")
    supervisor.start_task(task_id="task", kind="loop", owner_id="alice")
    waiting = _waiting(supervisor)
    body = {"approved": True, "expected_approval_version": approval_request_version(waiting)}
    real_open = os.open

    def unavailable(target, *args, **kwargs):
        if target == str(path) + ".rw.lock":
            raise OSError("ledger lock unavailable")
        return real_open(target, *args, **kwargs)

    with _client(supervisor) as client:
        with monkeypatch.context() as patch:
            patch.setattr(os, "open", unavailable)
            response = client.post(_URL, json=body)
        assert response.status_code == 503
        assert supervisor.store.get("task") == waiting
        assert client.post(_URL, json=body).status_code == 200
