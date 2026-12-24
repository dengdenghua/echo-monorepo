"""Unified cross-device durable task pipeline with real post-action verification.

Wraps ``TaskSupervisor`` (persistent JSON store + lease epochs),
``EchoIdentityStore`` (portable person identity binding), and ``ActionVerifier``
(post-action state checks) into one idempotent lifecycle:

    received -> planned_and_authorized -> executing -> verifying -> delivered | recovery
"""

from __future__ import annotations

import contextlib
from collections.abc import Callable, Sequence
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from uuid import uuid4

from runtime.execution.action_verifier import (
    ActionVerificationResult,
    ActionVerifier,
    FileExistsVerifier,
)
from runtime.platform.process.paths import app_paths
from runtime.platform.process.task_supervisor import (
    TaskRunRecord,
    TaskRunStatus,
    TaskSupervisor,
    TaskSupervisorStore,
)

DURABLE_TASK_SCHEMA = "echo.durable_task.v1"
EXECUTION_STAGES = (
    "received",
    "planned_and_authorized",
    "executing",
    "verifying",
    "delivered",
    "recovery",
)
APPROVAL_POLICIES = frozenset({"auto_readonly", "draft_for_approval", "ask_before_action"})
_RECOVERABLE_STATUSES = frozenset(
    {TaskRunStatus.RUNNING, TaskRunStatus.VERIFYING, TaskRunStatus.REPAIRING}
)


def _now_iso() -> str:
    return datetime.now(UTC).isoformat().replace("+00:00", "Z")


def _resolve_person_id(
    actor_id: str,
    tenant_id: str = "",
    echo_identity_store: Any = None,
) -> str:
    if not actor_id:
        return ""
    with contextlib.suppress(Exception):
        store = echo_identity_store
        if store is None:
            from runtime.identity import get_default_identity_store

            store = get_default_identity_store()
        ctx = store.resolve_identity_context(
            binding_type="agent_actor",
            external_id=actor_id,
            issuer=tenant_id or "local",
            tenant_id=tenant_id,
            actor_id=actor_id,
        )
        if ctx is not None:
            return str(ctx.person.person_id)
    return ""


def _append_log(
    metadata: dict[str, Any],
    *,
    stage: str,
    status: str,
    message: str = "",
) -> list[dict[str, str]]:
    entries = list(metadata.get("execution_log") or [])
    entries.append(
        {
            "stage": stage,
            "status": status,
            "message": str(message or "")[:240],
            "at": _now_iso(),
        }
    )
    return entries[-40:]


def _progress_for(record: TaskRunRecord) -> float:
    meta = record.metadata or {}
    if isinstance(meta.get("progress"), (int, float)):
        return max(0.0, min(1.0, float(meta["progress"])))
    mapping = {
        TaskRunStatus.PENDING: 0.1,
        TaskRunStatus.WAITING_APPROVAL: 0.3,
        TaskRunStatus.PAUSED: 0.4,
        TaskRunStatus.RUNNING: 0.55,
        TaskRunStatus.VERIFYING: 0.85,
        TaskRunStatus.REPAIRING: 0.75,
        TaskRunStatus.COMPLETED: 1.0,
        TaskRunStatus.FAILED: 0.9,
        TaskRunStatus.CANCELLED: 1.0,
        TaskRunStatus.DISCONNECTED: 0.5,
    }
    return mapping.get(record.status, 0.0)


def serialize_durable_task(record: TaskRunRecord) -> dict[str, Any]:
    """Serialize a ``TaskRunRecord`` into the cross-device ``echo.durable_task.v1`` contract."""
    meta = dict(record.metadata or {})
    verification = meta.get("verification") if isinstance(meta.get("verification"), dict) else None
    result = meta.get("result") if isinstance(meta.get("result"), dict) else None
    artifacts = [str(p) for p in (meta.get("artifact_paths") or []) if str(p).strip()]
    verified = bool(meta.get("verified", False))
    if record.status != TaskRunStatus.COMPLETED:
        verified = False
    return {
        "schema": DURABLE_TASK_SCHEMA,
        "task_id": record.task_id,
        "kind": record.kind,
        "title": record.title,
        "goal": record.goal,
        "status": record.status.value,
        "stage": str(meta.get("stage") or "received"),
        "progress": _progress_for(record),
        "owner_id": record.owner_id or "",
        "owner_person_id": str(meta.get("owner_person_id") or ""),
        "space_id": str(meta.get("space_id") or ""),
        "source_device": str(meta.get("source_device") or ""),
        "target_device": str(meta.get("target_device") or ""),
        "idempotency_key": str(meta.get("idempotency_key") or ""),
        "deadline_at": str(meta.get("deadline_at") or ""),
        "approval_policy": str(meta.get("approval_policy") or "auto_readonly"),
        "verified": verified,
        "verification": verification,
        "result": result,
        "artifact_paths": artifacts,
        "recovery_action": str(meta.get("recovery_action") or ""),
        "error": str(meta.get("error") or ""),
        "execution_log": list(meta.get("execution_log") or []),
        "created_at": record.created_at,
        "updated_at": record.updated_at,
        "completed_at": record.completed_at,
    }


def _run_verifiers(
    verifier: Any,
    result_payload: dict[str, Any],
) -> ActionVerificationResult:
    if verifier is None:
        artifact_path = str(result_payload.get("artifact_path") or "").strip()
        if artifact_path:
            return FileExistsVerifier(Path(artifact_path), min_bytes=1).verify(
                tool_reported_ok=True
            )
        return ActionVerificationResult(
            status="unverified",
            verifier="none",
            expected="post-action verifier or artifact_path",
            observed="no verifier supplied",
            retry_hint="Attach an ActionVerifier or produce a verifiable artifact.",
            tool_reported_ok=True,
        )

    if isinstance(verifier, Sequence) and not isinstance(verifier, (str, bytes)):
        results: list[ActionVerificationResult] = []
        for item in verifier:
            outcome = (
                item.verify(tool_reported_ok=True)
                if hasattr(item, "verify")
                else item(result_payload)
            )
            results.append(outcome)
        failed = next((r for r in results if not r.verified), None)
        if failed is not None:
            return failed
        if results:
            return results[-1]
        return ActionVerificationResult(
            status="unverified",
            verifier="empty_sequence",
            expected="at least one verifier",
            observed="0 verifiers ran",
            tool_reported_ok=True,
        )

    if hasattr(verifier, "verify"):
        return verifier.verify(tool_reported_ok=True)
    if callable(verifier):
        return verifier(result_payload)
    raise TypeError(f"Unsupported verifier type: {type(verifier)!r}")


class DurableTaskPipeline:
    """Idempotent, restart-recoverable, verified execution pipeline over ``TaskSupervisor``."""

    def __init__(
        self,
        *,
        supervisor: TaskSupervisor | None = None,
        echo_identity_store: Any = None,
    ) -> None:
        self.supervisor = supervisor or TaskSupervisor(
            TaskSupervisorStore(app_paths().task_runs_path)
        )
        self._echo_identity_store = echo_identity_store

    def find_by_idempotency_key(
        self,
        idempotency_key: str,
        *,
        owner_id: str | None = None,
    ) -> TaskRunRecord | None:
        clean_key = str(idempotency_key or "").strip()
        if not clean_key:
            return None
        records = self.supervisor.store.list(
            owner_id=owner_id,
            limit=500,
            include_unowned=owner_id is None,
        )
        for record in records:
            if str((record.metadata or {}).get("idempotency_key") or "") == clean_key:
                return record
        return None

    def dispatch_task(
        self,
        *,
        title: str,
        goal: str,
        kind: str = "cross_device",
        owner_id: str = "local-user",
        tenant_id: str = "",
        space_id: str = "",
        source_device: str = "desktop",
        target_device: str = "",
        idempotency_key: str | None = None,
        deadline_at: str = "",
        approval_policy: str = "auto_readonly",
        approved: bool = False,
        metadata: dict[str, Any] | None = None,
        executor: Callable[[TaskRunRecord], dict[str, Any]] | None = None,
        verifier: ActionVerifier
        | Callable[[dict[str, Any]], ActionVerificationResult]
        | Sequence[Any]
        | None = None,
    ) -> dict[str, Any]:
        policy = str(approval_policy or "auto_readonly").strip()
        if policy not in APPROVAL_POLICIES:
            raise ValueError(f"Unsupported approval_policy: {approval_policy!r}")

        clean_idem = str(idempotency_key or "").strip()
        if clean_idem:
            existing = self.find_by_idempotency_key(clean_idem, owner_id=owner_id)
            if existing is not None:
                return {
                    "task": serialize_durable_task(existing),
                    "deduplicated": True,
                    "executed": False,
                }

        task_id = f"task_{uuid4().hex[:16]}"
        person_id = _resolve_person_id(owner_id, tenant_id, self._echo_identity_store)
        base_meta = dict(metadata or {})
        base_meta.update(
            {
                "stage": "received",
                "progress": 0.1,
                "owner_person_id": person_id,
                "space_id": str(space_id or "").strip(),
                "source_device": str(source_device or "").strip(),
                "target_device": str(target_device or "").strip(),
                "idempotency_key": clean_idem,
                "deadline_at": str(deadline_at or "").strip(),
                "approval_policy": policy,
                "verified": False,
                "verification": None,
                "result": None,
                "artifact_paths": [],
                "recovery_action": "",
                "error": "",
                "execution_log": _append_log(
                    {}, stage="received", status=TaskRunStatus.PENDING.value, message="task accepted"
                ),
            }
        )
        record = self.supervisor.start_task(
            task_id=task_id,
            kind=kind,
            owner_id=owner_id,
            title=str(title or goal[:80]).strip(),
            goal=str(goal or title).strip(),
            metadata=base_meta,
            status=TaskRunStatus.PENDING,
        )

        if policy == "ask_before_action" and not approved:
            meta = dict(record.metadata or {})
            meta.update(
                {
                    "stage": "planned_and_authorized",
                    "progress": 0.3,
                    "recovery_action": "await_approval",
                    "execution_log": _append_log(
                        meta,
                        stage="planned_and_authorized",
                        status=TaskRunStatus.WAITING_APPROVAL.value,
                        message="awaiting user approval before execution",
                    ),
                }
            )
            waiting = self.supervisor.transition(
                task_id,
                TaskRunStatus.WAITING_APPROVAL,
                reason="approval_policy=ask_before_action",
                metadata_patch=meta,
            )
            return {
                "task": serialize_durable_task(waiting),
                "deduplicated": False,
                "executed": False,
            }

        done = self._execute_and_verify(record, executor=executor, verifier=verifier)
        return {
            "task": serialize_durable_task(done),
            "deduplicated": False,
            "executed": True,
        }

    def _execute_and_verify(
        self,
        record: TaskRunRecord,
        *,
        executor: Callable[[TaskRunRecord], dict[str, Any]] | None,
        verifier: Any,
    ) -> TaskRunRecord:
        exec_meta = dict(record.metadata or {})
        exec_meta.update(
            {
                "stage": "executing",
                "progress": 0.55,
                "recovery_action": "",
                "error": "",
                "execution_log": _append_log(
                    exec_meta,
                    stage="executing",
                    status=TaskRunStatus.RUNNING.value,
                    message="starting execution",
                ),
            }
        )
        running = self.supervisor.transition(
            record.task_id, TaskRunStatus.RUNNING, reason="executing", metadata_patch=exec_meta
        )
        try:
            if executor is None:
                raise RuntimeError("no executor attached for durable task")
            result_payload = dict(executor(running) or {})
        except Exception as exc:  # noqa: BLE001 - persist failure truthfully for recovery
            fail_meta = dict(running.metadata or {})
            err_msg = str(exc)[:400]
            fail_meta.update(
                {
                    "stage": "recovery",
                    "progress": 0.9,
                    "verified": False,
                    "error": err_msg,
                    "recovery_action": "retry",
                    "execution_log": _append_log(
                        fail_meta, stage="recovery", status=TaskRunStatus.FAILED.value, message=err_msg
                    ),
                }
            )
            return self.supervisor.transition(
                record.task_id,
                TaskRunStatus.FAILED,
                reason="execution_error",
                metadata_patch=fail_meta,
            )

        artifacts = list(exec_meta.get("artifact_paths") or [])
        if result_payload.get("artifact_path"):
            path_str = str(result_payload["artifact_path"]).strip()
            if path_str and path_str not in artifacts:
                artifacts.append(path_str)

        verify_meta = dict(running.metadata or {})
        verify_meta.update(
            {
                "stage": "verifying",
                "progress": 0.85,
                "result": result_payload,
                "artifact_paths": artifacts,
                "execution_log": _append_log(
                    verify_meta,
                    stage="verifying",
                    status=TaskRunStatus.VERIFYING.value,
                    message="verifying real outcome",
                ),
            }
        )
        verifying = self.supervisor.transition(
            record.task_id, TaskRunStatus.VERIFYING, reason="verifying", metadata_patch=verify_meta
        )
        verification = _run_verifiers(verifier, result_payload)
        final_meta = dict(verifying.metadata or {})
        final_meta["verification"] = verification.to_dict()
        if not verification.verified:
            recovery_action = "request_help" if verification.silent_noop else "retry"
            final_meta.update(
                {
                    "stage": "recovery",
                    "progress": 0.9,
                    "verified": False,
                    "error": f"verification_{verification.status}: {verification.observed}",
                    "recovery_action": recovery_action,
                    "execution_log": _append_log(
                        final_meta,
                        stage="recovery",
                        status=TaskRunStatus.FAILED.value,
                        message=f"{verification.verifier}: {verification.observed}",
                    ),
                }
            )
            return self.supervisor.transition(
                record.task_id,
                TaskRunStatus.FAILED,
                reason="verification_failed",
                metadata_patch=final_meta,
            )

        final_meta.update(
            {
                "stage": "delivered",
                "progress": 1.0,
                "verified": True,
                "recovery_action": "",
                "error": "",
                "execution_log": _append_log(
                    final_meta,
                    stage="delivered",
                    status=TaskRunStatus.COMPLETED.value,
                    message=f"verified by {verification.verifier}",
                ),
            }
        )
        return self.supervisor.transition(
            record.task_id,
            TaskRunStatus.COMPLETED,
            reason="verified_complete",
            metadata_patch=final_meta,
        )

    def approve_and_run(
        self,
        task_id: str,
        *,
        actor: str,
        approved: bool,
        executor: Callable[[TaskRunRecord], dict[str, Any]] | None = None,
        verifier: Any = None,
    ) -> dict[str, Any]:
        record = self.supervisor.store.get(task_id)
        if record is None:
            raise KeyError(f"task not found: {task_id}")
        if record.owner_id and record.owner_id != actor:
            raise PermissionError("only task owner may approve or reject")
        if record.status != TaskRunStatus.WAITING_APPROVAL:
            raise ValueError(f"task {task_id} is not waiting for approval ({record.status.value})")
        meta = dict(record.metadata or {})
        if not approved:
            meta.update(
                {
                    "stage": "recovery",
                    "progress": 1.0,
                    "verified": False,
                    "recovery_action": "",
                    "error": "rejected_by_user",
                    "execution_log": _append_log(
                        meta,
                        stage="recovery",
                        status=TaskRunStatus.CANCELLED.value,
                        message="rejected by user",
                    ),
                }
            )
            cancelled = self.supervisor.transition(
                task_id, TaskRunStatus.CANCELLED, reason="user_rejected", metadata_patch=meta
            )
            return {"task": serialize_durable_task(cancelled), "executed": False}
        meta["execution_log"] = _append_log(
            meta, stage="planned_and_authorized", status="approved", message=f"approved by {actor}"
        )
        record = self.supervisor.transition(
            task_id, TaskRunStatus.RUNNING, reason="user_approved", metadata_patch=meta
        )
        if executor is None:
            return {"task": serialize_durable_task(record), "executed": False}
        done = self._execute_and_verify(record, executor=executor, verifier=verifier)
        return {"task": serialize_durable_task(done), "executed": True}

    def recover_interrupted_tasks(
        self,
        *,
        owner_id: str | None = None,
        stale_after_seconds: float = 0.0,
    ) -> dict[str, Any]:
        records = self.supervisor.store.list(
            owner_id=owner_id,
            limit=500,
            include_unowned=owner_id is None,
        )
        recovered: list[dict[str, Any]] = []
        skipped_completed = 0
        for record in records:
            if record.status == TaskRunStatus.COMPLETED:
                skipped_completed += 1
                continue
            if record.status not in _RECOVERABLE_STATUSES:
                continue
            lease_expired = record.lease is None or record.lease.expired
            if stale_after_seconds > 0 and not lease_expired:
                continue
            meta = dict(record.metadata or {})
            prev = record.status.value
            meta.update(
                {
                    "stage": "recovery",
                    "recovery_action": "retry",
                    "recovered_from_status": prev,
                    "recovery_count": int(meta.get("recovery_count") or 0) + 1,
                    "error": f"interrupted_while_{prev}",
                    "execution_log": _append_log(
                        meta,
                        stage="recovery",
                        status=TaskRunStatus.PAUSED.value,
                        message=f"recovered from interrupted state {prev}",
                    ),
                }
            )
            paused = self.supervisor.store.mutate(
                record.task_id,
                lambda current, _meta=meta: current.model_copy(
                    update={
                        "status": TaskRunStatus.PAUSED,
                        "lease": None,
                        "metadata": _meta,
                    },
                    deep=True,
                ),
            )
            recovered.append(serialize_durable_task(paused))
        return {
            "recovered": recovered,
            "count": len(recovered),
            "skipped_completed": skipped_completed,
        }

    def list_tasks(self, *, owner_id: str | None = None, limit: int = 50) -> list[dict[str, Any]]:
        records = self.supervisor.store.list(
            owner_id=owner_id,
            limit=max(1, min(200, int(limit or 50))),
            include_unowned=owner_id is None,
        )
        serialized = [serialize_durable_task(r) for r in records]
        serialized.sort(key=lambda t: str(t.get("updated_at") or ""), reverse=True)
        return serialized

    def get_task(self, task_id: str) -> dict[str, Any] | None:
        record = self.supervisor.store.get(task_id)
        return serialize_durable_task(record) if record is not None else None


__all__ = [
    "APPROVAL_POLICIES",
    "DURABLE_TASK_SCHEMA",
    "EXECUTION_STAGES",
    "DurableTaskPipeline",
    "serialize_durable_task",
]
