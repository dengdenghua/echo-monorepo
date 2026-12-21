"""Decoupled native-loop checkpoint serialization and journal persistence.

Stores native checkpoints as standard ``react_checkpoint`` journal events with
``current_phase="echo-native"`` (and serialized ``native_messages`` /
``tool_receipts`` inside ``messages_snapshot`` / ``working_set_snapshot``), so
existing ``resume_cli`` inspection commands and crash-recovery mirrors work
across both engines without a parallel journal schema.
"""

from __future__ import annotations

import contextlib
import json
import logging
from contextvars import ContextVar
from dataclasses import dataclass, field
from pathlib import Path
from threading import Lock
from typing import Any
from uuid import UUID

from runtime.core.cerebrum.checkpoint_integrity import validate_checkpoint_state
from runtime.memory.journal.journal_context import (
    current_agent_id,
    current_conversation_id,
    current_owner_actor_id,
    current_tenant_id,
    journal_context,
)
from runtime.platform.models import ParsedIntent, TaskId
from runtime.platform.models.llm import Message

_NATIVE_CHECKPOINT_MARKER = "echo-native"
_logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class NativeExecution:
    """Trusted turn identity, shared by the driver and its tool workers only."""

    intent: ParsedIntent
    task_id: TaskId
    next_step: int


native_execution: ContextVar[NativeExecution | None] = ContextVar("native_execution", default=None)


@dataclass
class NativeCheckpoint:
    """Resumable snapshot of one ``echo-native`` turn."""

    task_id: str
    thread_id: str = ""
    goal: str = ""
    round_index: int = 0
    max_rounds: int = 30
    messages: list[dict[str, Any]] = field(default_factory=list)
    tool_receipts: list[dict[str, Any]] = field(default_factory=list)
    pause_reason: str = ""
    has_final_answer: bool = False
    final_answer: str = ""
    engine: str = _NATIVE_CHECKPOINT_MARKER


def serialize_native_messages(messages: list[Any]) -> list[dict[str, Any]]:
    """Convert ``Message`` objects or dicts into JSON-safe checkpoint dicts."""
    out: list[dict[str, Any]] = []
    for msg in messages:
        if isinstance(msg, dict):
            role = str(msg.get("role") or "user")
            content = msg.get("content")
            volatile = bool(msg.get("cache_volatile", False))
        else:
            role = str(getattr(msg, "role", "user") or "user")
            content = getattr(msg, "content", "")
            volatile = bool(getattr(msg, "cache_volatile", False))
        # Ensure content is JSON-serializable without losing structured tool blocks.
        safe_content = json.loads(json.dumps(content, ensure_ascii=False, default=str))
        out.append(
            {
                "role": role,
                "content": safe_content,
                "cache_volatile": volatile,
            }
        )
    return out


def deserialize_native_messages(raw: list[Any]) -> list[Message]:
    """Rehydrate serialized checkpoint entries back into ``Message`` objects."""
    restored: list[Message] = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        role = str(item.get("role") or "user")
        if role not in {"system", "user", "assistant", "tool"}:
            role = "user"
        restored.append(
            Message(
                role=role,  # type: ignore[arg-type]
                content=item.get("content", ""),
                cache_volatile=bool(item.get("cache_volatile", False)),
            )
        )
    return restored


def normalize_checkpoint_id(task_id: TaskId | str) -> str:
    """Treat hex and hyphenated UUIDs as one task, preserving legacy named IDs."""
    raw = str(task_id).strip()
    try:
        return str(UUID(raw))
    except ValueError:
        return raw


def save_native_checkpoint(journal: Any, checkpoint: NativeCheckpoint) -> None:
    """Persist ``checkpoint`` into ``journal`` via ``write_react_checkpoint``."""
    if journal is None or not hasattr(journal, "write_react_checkpoint"):
        return
    task_id = UUID(str(checkpoint.task_id))
    meta_entry: dict[str, Any] = {
        "_engine": _NATIVE_CHECKPOINT_MARKER,
        "task_id": str(task_id),
        "thread_id": checkpoint.thread_id,
        "pause_reason": checkpoint.pause_reason,
    }
    working_set = [meta_entry, *checkpoint.tool_receipts]
    # Pause recovery uses the journal envelope, including for standalone CLI turns.
    with journal_context(
        conversation_id=current_conversation_id() or checkpoint.thread_id or None,
        agent_id=current_agent_id(),
        tenant_id=current_tenant_id(),
        owner_actor_id=current_owner_actor_id(),
    ):
        journal.write_react_checkpoint(
            task_id=task_id,
            iteration_completed=checkpoint.round_index,
            max_iterations=checkpoint.max_rounds,
            messages_snapshot=list(checkpoint.messages),
            steps_snapshot=list(checkpoint.tool_receipts),
            has_final_answer=checkpoint.has_final_answer,
            final_answer=checkpoint.final_answer,
            working_set_snapshot=working_set,
            progress_summary=checkpoint.goal,
            current_phase=_NATIVE_CHECKPOINT_MARKER,
        )


def _is_native_checkpoint_record(record: dict[str, Any]) -> bool:
    if record.get("current_phase") == _NATIVE_CHECKPOINT_MARKER:
        return True
    working_set = record.get("working_set_snapshot")
    if not isinstance(working_set, list):
        return False
    for entry in working_set:
        if isinstance(entry, dict) and entry.get("_engine") == _NATIVE_CHECKPOINT_MARKER:
            return True
    return False


def _checkpoint_from_record(task_id: str, latest: dict[str, Any]) -> NativeCheckpoint | None:
    if not _is_native_checkpoint_record(latest):
        return None
    # A corrupt snapshot must never turn into a fresh run of a previous write.
    try:
        iteration = int(latest.get("iteration_completed", 0))
        limit = int(latest.get("max_iterations", 30))
        integrity = validate_checkpoint_state(latest, iteration=iteration)
    except (TypeError, ValueError, OverflowError) as exc:
        raise ValueError("invalid native checkpoint structure") from exc
    if not integrity.resume_safe or iteration < 0 or limit < 1:
        raise ValueError("invalid native checkpoint state")
    messages = latest.get("messages_snapshot") or []
    if any("content" not in msg for msg in messages):
        raise ValueError("invalid native checkpoint message")
    working_set = [
        item for item in (latest.get("working_set_snapshot") or ()) if isinstance(item, dict)
    ]
    meta = next(
        (item for item in working_set if item.get("_engine") == _NATIVE_CHECKPOINT_MARKER), {}
    )
    if meta.get("task_id") and normalize_checkpoint_id(meta["task_id"]) != task_id:
        raise ValueError("invalid native checkpoint task identity")
    receipts = [
        dict(item)
        for item in (latest.get("steps_snapshot") or working_set)
        if isinstance(item, dict) and item.get("_engine") != _NATIVE_CHECKPOINT_MARKER
    ]
    return NativeCheckpoint(
        task_id=normalize_checkpoint_id(task_id),
        thread_id=str(meta.get("thread_id") or ""),
        goal=str(latest.get("progress_summary") or ""),
        round_index=iteration,
        max_rounds=limit,
        messages=messages,
        tool_receipts=receipts,
        pause_reason=str(meta.get("pause_reason") or ""),
        has_final_answer=bool(latest.get("has_final_answer", False)),
        final_answer=str(latest.get("final_answer") or ""),
        engine=_NATIVE_CHECKPOINT_MARKER,
    )


def load_native_checkpoint(journal_source: Any, task_id: TaskId | str) -> NativeCheckpoint | None:
    """Load the latest ``echo-native`` checkpoint for ``task_id`` from a journal or path."""
    if not task_id:
        return None
    path: Path | None = None
    if isinstance(journal_source, (str, Path)):
        path = Path(journal_source)
    else:
        raw_path = getattr(journal_source, "path", None) or getattr(journal_source, "_path", None)
        if raw_path is not None:
            path = Path(raw_path)

    if path is None or not path.is_file():
        return None

    target = normalize_checkpoint_id(task_id)
    latest: dict[str, Any] | None = None
    with path.open("r", encoding="utf-8") as fh:
        for line in fh:
            text = line.strip()
            if not text:
                continue
            with contextlib.suppress(json.JSONDecodeError):
                row = json.loads(text)
                if (
                    isinstance(row, dict)
                    and row.get("event_type") == "react_checkpoint"
                    and normalize_checkpoint_id(str(row.get("task_id") or "")) == target
                ):
                    latest = row
    if latest is None:
        return None
    return _checkpoint_from_record(target, latest)


@dataclass
class NativeCheckpointWriter:
    """Hold a candidate answer until the driver accepts or interrupts the turn."""

    journal: Any
    pending: NativeCheckpoint | None = None
    accepted_answer: str = ""

    def record(self, checkpoint: NativeCheckpoint) -> None:
        self.pending = checkpoint
        if not checkpoint.has_final_answer:
            self.close()

    def close(self) -> None:
        checkpoint, self.pending = self.pending, None
        if checkpoint is None:
            return
        checkpoint.final_answer = self.accepted_answer
        checkpoint.has_final_answer = bool(self.accepted_answer)
        try:
            save_native_checkpoint(self.journal, checkpoint)
        except Exception:  # noqa: BLE001 — journal errors must not mask driver failure
            _logger.warning("Could not save checkpoint for %s", checkpoint.task_id, exc_info=True)


def make_native_checkpoint_hooks(
    *,
    journal: Any,
    task_id: str,
    thread_id: str,
    goal: str,
    max_rounds: int,
    receipt_sink: list[dict[str, Any]] | None = None,
    writer: NativeCheckpointWriter | None = None,
    restored: NativeCheckpoint | None = None,
) -> dict[str, Any]:
    """Return ``before_model`` / ``after_model`` hook handlers that snapshot checkpoints."""
    from runtime.safety.hooks import AfterModelEvent, BeforeModelEvent, HookDecision

    state_lock = Lock()
    latest_messages: list[dict[str, Any]] = []

    def _on_before_model(event: BeforeModelEvent) -> HookDecision:
        serialized = serialize_native_messages(list(event.messages or ()))
        with state_lock:
            latest_messages.clear()
            latest_messages.extend(serialized)
        return HookDecision.pass_through()

    def _on_after_model(event: AfterModelEvent) -> HookDecision:
        with state_lock:
            msgs = list(latest_messages)
        if event.text:
            msgs.append({"role": "assistant", "content": str(event.text), "cache_volatile": False})
        has_final = bool(event.text and not event.tool_calls)
        receipts = list(restored.tool_receipts) if restored is not None else []
        receipts.extend(receipt_sink or ())
        previous_rounds = restored.round_index if restored is not None else 0
        ckpt = NativeCheckpoint(
            task_id=str(task_id),
            thread_id=str(thread_id or event.thread_id or ""),
            goal=str(goal or ""),
            round_index=previous_rounds + int(event.round_index) + 1,
            max_rounds=previous_rounds + int(max_rounds),
            messages=msgs,
            tool_receipts=receipts,
            has_final_answer=has_final,
            final_answer=str(event.text or "") if has_final else "",
        )
        if writer is not None:
            writer.record(ckpt)
        else:
            save_native_checkpoint(journal, ckpt)
        return HookDecision.pass_through()

    return {
        "before_model": _on_before_model,
        "after_model": _on_after_model,
    }
