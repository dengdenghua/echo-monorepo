"""Resume-intent persistence for the realtime turn lifecycle.

Unit: the pending resume-intent store — recording a pending resume
intent (``_record_pending_resume_intent``) and consuming a confirmed
resume intent (``_consume_confirmed_resume_intent``).

Split out of ``realtime_turn_lifecycle.py`` so that orchestrator stays
under the god-file line budget.
"""

from __future__ import annotations

import contextlib
import re
from typing import TYPE_CHECKING, Any

from runtime.sensing.gateway.realtime_turn_input import (
    _execution_resume_intent,
    _parse_resume_confirmation,
    _safe_int,
)

if TYPE_CHECKING:
    from runtime.sensing.gateway.realtime_cerebrum import CerebrumRuntime


_PLAIN_RESUME_RE = re.compile(
    r"^\s*(?:继续(?:吧|任务|执行)?|接着(?:做)?|然后呢|往下(?:做)?|恢复|resume|continue|[?？]{1,4})\s*[。.!！]?\s*$",
    re.IGNORECASE,
)
_UI_RESUME_PROMPTS: frozenset[str] = frozenset(
    {
        "继续当前任务：保留此前完成的工作，先检查中断位置和现有结果，从未完成部分继续，不要重复已成功的操作。",
        "Continue the current task: keep the work already done, check where it stopped and what it produced, continue from the unfinished part, and do not repeat steps that already succeeded.",
        "現在のタスクを続けてください。これまでの作業は残したまま、中断した位置と既存の結果を確認し、未完了の部分から続行し、成功した操作は繰り返さないでください。",
        "현재 작업을 이어서 하세요. 이미 끝난 작업은 그대로 두고, 멈춘 위치와 기존 결과를 먼저 확인한 뒤 끝나지 않은 부분부터 계속하고, 이미 성공한 단계는 반복하지 마세요.",
    }
)
_DEFAULT_RESUME_ITERATION_GRANT = 15
_DEFAULT_RESUME_TOKEN_GRANT = 100_000


def _is_resume_trigger(text: str, *, user_item_id: str | None = None) -> bool:
    if isinstance(user_item_id, str) and (
        user_item_id.startswith("itm_ui_resume_") or user_item_id.startswith("ui-resume-")
    ):
        return True
    stripped = (text or "").strip()
    if stripped in _UI_RESUME_PROMPTS:
        return True
    return _PLAIN_RESUME_RE.fullmatch(text or "") is not None


def _resumable_requests(controller: Any) -> list[Any]:
    if hasattr(controller, "list_resumable"):
        return list(controller.list_resumable())
    return list(controller.list_paused())


async def _record_pending_resume_intent(
    runtime: CerebrumRuntime,
    thread_id: str,
    resume_intent: dict[str, Any],
) -> None:
    async with runtime._resume_intents_lock:
        runtime._pending_resume_intents[thread_id] = dict(resume_intent)
    if runtime._trace_store is None:
        return
    with contextlib.suppress(Exception):
        runtime._trace_store.record_resume_request(
            thread_id=thread_id,
            checkpoint_id=int(resume_intent.get("checkpoint_id") or 0),
            task_id=resume_intent.get("task_id"),
            status="pending",
            intent=resume_intent,
        )


async def _consume_confirmed_resume_intent(
    runtime: CerebrumRuntime,
    thread_id: str,
    text: str,
) -> dict[str, Any] | None:
    checkpoint_id = _parse_resume_confirmation(text)
    if checkpoint_id is None:
        return None
    async with runtime._resume_intents_lock:
        pending = runtime._pending_resume_intents.get(thread_id)
        pending_request_id: int | None = None
        if not isinstance(pending, dict) and runtime._trace_store is not None:
            with contextlib.suppress(Exception):
                request = runtime._trace_store.latest_pending_resume_request(thread_id=thread_id)
                if isinstance(request, dict):
                    pending = request.get("intent")
                    pending_request_id = _safe_int(request.get("id"))
        if not isinstance(pending, dict):
            return None
        if _safe_int(pending.get("checkpoint_id")) != checkpoint_id:
            return None
        runtime._pending_resume_intents.pop(thread_id, None)
    if runtime._trace_store is not None:
        with contextlib.suppress(Exception):
            confirmed = runtime._trace_store.confirm_resume_request(
                thread_id=thread_id,
                checkpoint_id=checkpoint_id,
                confirmation_text=f"确认恢复 checkpoint #{checkpoint_id}",
            )
            if isinstance(confirmed, dict):
                confirmed_intent = confirmed.get("intent")
                pending = confirmed_intent if isinstance(confirmed_intent, dict) else pending
                pending_request_id = _safe_int(confirmed.get("id")) or pending_request_id
            if pending_request_id is not None:
                runtime._trace_store.consume_resume_request(pending_request_id)
    return _execution_resume_intent(pending, checkpoint_id)


def _latest_paused_task_for_thread(thread_id: str) -> Any | None:
    """Return the newest durable pause for one realtime thread.

    A thread normally has one resumable task. Older builds accidentally
    created a fresh task for every ``继续`` message, though, so production
    state can contain several paused task ids for the same thread. Selecting
    by ``requested_at`` makes the handoff deterministic and resumes the most
    recent checkpoint instead of an arbitrary dict insertion.
    """

    from runtime.core.cerebrum.pause_control import get_pause_controller

    controller = get_pause_controller()
    candidates = [
        request for request in _resumable_requests(controller) if request.thread_id == thread_id
    ]
    if not candidates:
        return None
    return max(candidates, key=lambda request: request.requested_at)


def _unambiguous_paused_task_for_thread(thread_id: str) -> Any | None:
    """Return the only resumable objective, never guess among manual pauses."""

    from runtime.core.cerebrum.pause_control import get_pause_controller

    candidates = [
        request
        for request in _resumable_requests(get_pause_controller())
        if request.thread_id == thread_id
    ]
    if len(candidates) == 1:
        return candidates[0]
    return None


def _resume_checkpoint_metadata(
    runtime: CerebrumRuntime,
    task_id: str,
    *,
    scope: Any = None,
) -> dict[str, Any] | None:
    """Read only the sanitized fields needed to resume a ReAct checkpoint."""

    trace_store = runtime._trace_store
    if trace_store is not None and hasattr(trace_store, "latest_checkpoint"):
        with contextlib.suppress(Exception):
            kwargs: dict[str, Any] = {
                "task_id": task_id,
                "checkpoint_type": "react",
            }
            if scope is not None:
                kwargs["scope"] = scope
            checkpoint = trace_store.latest_checkpoint(**kwargs)
            if isinstance(checkpoint, dict):
                state = checkpoint.get("state")
                state = state if isinstance(state, dict) else {}
                return {
                    "checkpoint_id": _safe_int(checkpoint.get("id")) or 0,
                    "iteration": _safe_int(
                        state.get("iteration_completed") or checkpoint.get("iteration"),
                    ),
                    "max_iterations": _safe_int(state.get("max_iterations")) or 0,
                    "phase": str(state.get("current_phase") or ""),
                    "working_set": [
                        str(item.get("path"))
                        for item in state.get("working_set_snapshot", [])
                        if isinstance(item, dict) and item.get("path")
                    ][:32],
                }

    journal = getattr(runtime._stack, "journal", None)
    if journal is None or not hasattr(journal, "read_by_type"):
        return None
    with contextlib.suppress(Exception):
        checkpoints = [
            event
            for event in journal.read_by_type("react_checkpoint")
            if str(getattr(event, "task_id", "") or "") == task_id
        ]
        if checkpoints:
            checkpoint = checkpoints[-1]
            return {
                "checkpoint_id": 0,
                "iteration": int(getattr(checkpoint, "iteration_completed", 0) or 0),
                "max_iterations": int(getattr(checkpoint, "max_iterations", 0) or 0),
                "phase": str(getattr(checkpoint, "current_phase", "") or ""),
                "working_set": [
                    str(item.get("path"))
                    for item in (getattr(checkpoint, "working_set_snapshot", []) or [])
                    if isinstance(item, dict) and item.get("path")
                ][:32],
            }
    return None


async def _consume_paused_task_resume_intent(
    runtime: CerebrumRuntime,
    thread_id: str,
    text: str,
    *,
    user_item_id: str | None = None,
) -> dict[str, Any] | None:
    """Turn a strict short Continue message into a durable task resume.

    Resume-proposal confirmations keep their existing explicit checkpoint
    flow. This path is only for a task already paused by the runtime (or
    selected through the paused-task banner), so ordinary mentions of the
    word "继续" inside a longer instruction cannot hijack a new turn.
    """

    if not _is_resume_trigger(text, user_item_id=user_item_id):
        return None

    from runtime.core.cerebrum.pause_control import get_pause_controller

    controller = get_pause_controller()
    task_id = controller.consume_pending_resume(thread_id)
    selected_from_banner = bool(task_id)
    pause_request = controller.get_request(task_id) if task_id else None
    if pause_request is not None and pause_request.thread_id != thread_id:
        task_id = None
        pause_request = None
        selected_from_banner = False

    if not task_id:
        pause_request = _unambiguous_paused_task_for_thread(thread_id)
        task_id = pause_request.task_id if pause_request is not None else None
    if not task_id:
        return None

    checkpoint = _resume_checkpoint_metadata(runtime, task_id)
    if checkpoint is None:
        # A banner click can race the loop's checkpoint write. Preserve the
        # explicit handoff instead of consuming it irreversibly.
        if selected_from_banner:
            controller.set_pending_resume(thread_id, task_id)
        return None

    if not selected_from_banner:
        pause_reason = getattr(pause_request, "reason", "")
        ckpt_max_iters = _safe_int(checkpoint.get("max_iterations")) or 0
        ckpt_iter = _safe_int(checkpoint.get("iteration")) or 0
        if pause_reason == "iteration_near_limit" or (
            pause_reason in {"external", "user_request", "approval_required", "client_disconnect"}
            and ckpt_max_iters > 0
            and (ckpt_max_iters - ckpt_iter) <= 3
        ):
            controller.set_grant(
                task_id,
                extra_iterations=_DEFAULT_RESUME_ITERATION_GRANT,
            )
        elif pause_reason == "budget_near_limit":
            # A plain Continue is permission to extend cumulative processing
            # runway, not permission to raise a monetary limit. If cost was the
            # actual limiting dimension this token grant is harmless and the
            # explicit USD approval path remains required.
            controller.set_grant(
                task_id,
                extra_tokens=_DEFAULT_RESUME_TOKEN_GRANT,
            )

    # Clean up duplicate system auto-pauses left by the old "继续 creates a
    # new task" bug. User-requested pauses remain independent.
    for stale in _resumable_requests(controller):
        if (
            stale.thread_id == thread_id
            and stale.task_id != task_id
            and stale.requested_by == "system"
            and stale.reason in {"iteration_near_limit", "budget_near_limit", "model_spinning"}
        ):
            controller.clear(stale.task_id)

    iteration = _safe_int(checkpoint.get("iteration"))
    return {
        "schema": "echo.resume_intent.v1",
        "requires_confirmation": False,
        "confirmed": True,
        "source": "paused_task_continue",
        "checkpoint_id": _safe_int(checkpoint.get("checkpoint_id")) or 0,
        "task_id": task_id,
        "checkpoint_type": "react",
        "iteration": iteration,
        "continue_from_iteration": iteration,
        "phase": str(checkpoint.get("phase") or ""),
        "working_set": list(checkpoint.get("working_set") or []),
        "resume_plan": [],
        "safety": {
            "raw_state_included": False,
            "raw_message_snapshots_included": False,
        },
        "confirmation_text": text.strip(),
    }
