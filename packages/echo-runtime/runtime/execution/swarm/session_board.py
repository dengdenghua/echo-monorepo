"""Dynamic Shared Board Swarm session engine with Watchdog & Steering."""

from __future__ import annotations

import asyncio
import json
import logging
import re
import threading
import time
from collections.abc import AsyncIterator, Callable
from pathlib import Path
from typing import Any, Literal
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field

from runtime.platform.io import atomic_write_json
from runtime.platform.models import now_utc

_logger = logging.getLogger(__name__)

_WORKER_NAME_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,23}$")
_MENTION_RE = re.compile(r"@([a-z0-9][a-z0-9_-]{0,23}|all)\b")
_RESERVED_NAMES = frozenset({"all", "coordinator"})
_TERMINAL_WORKER_STATUSES = frozenset({"completed", "failed", "cancelled", "stalled"})
_RECENT_BOARD_CONTEXT = 12
_SUBSCRIBER_QUEUE_MAX = 256
_POLL_INTERVAL_S = 0.25


MessageKind = Literal["brief", "message", "steer", "status", "result", "watchdog"]
WorkspaceMode = Literal["inherit", "worktree"]
WorkerStatus = Literal[
    "queued",
    "running",
    "waiting",
    "completed",
    "failed",
    "cancelled",
    "stalled",
]
SessionStatus = Literal["active", "completed", "cancelled"]


class SwarmBoardMessage(BaseModel):
    model_config = ConfigDict(frozen=True)

    id: str
    seq: int = Field(ge=1)
    sender: str
    mentions: list[str] = Field(default_factory=list)
    content: str
    kind: MessageKind = "message"
    created_at: str


class SwarmWorkerState(BaseModel):
    model_config = ConfigDict(protected_namespaces=())

    name: str
    role: str = "general"
    brief: str
    model: str = ""
    workspace_mode: WorkspaceMode = "inherit"
    forked_from: str | None = None
    fork_context: str = ""
    patch_applied: bool = False
    status: WorkerStatus = "queued"
    task_id: str | None = None
    batch_id: str | None = None
    worktree_path: str | None = None
    candidate_patch_hash: str | None = None
    started_at: float | None = None
    completed_at: float | None = None
    last_heartbeat_at: float | None = None
    duration_seconds: float | None = None
    result_preview: str = ""
    error: str | None = None
    steering_notes: list[str] = Field(default_factory=list)
    retry_count: int = 0
    fallback_model: str = ""


class SwarmSession(BaseModel):
    model_config = ConfigDict(protected_namespaces=())

    session_id: str
    thread_id: str | None = None
    title: str
    goal: str
    owner_id: str | None = None
    status: SessionStatus = "active"
    created_at: str
    updated_at: str
    watchdog_timeout_s: float = Field(default=120.0, ge=1.0)
    fallback_models: list[str] = Field(default_factory=list)
    workers: dict[str, SwarmWorkerState] = Field(default_factory=dict)
    messages: list[SwarmBoardMessage] = Field(default_factory=list)


def extract_mentions(text: str) -> list[str]:
    """Extract normalized unique ``@worker`` / ``@all`` mentions in order."""
    seen: dict[str, None] = {}
    for match in _MENTION_RE.finditer(text or ""):
        seen.setdefault(match.group(1).lower(), None)
    return list(seen.keys())


def _validate_worker_name(name: str) -> str:
    cleaned = str(name or "").strip().lower()
    if cleaned in _RESERVED_NAMES or not _WORKER_NAME_RE.match(cleaned):
        raise ValueError(
            "worker name must match ^[a-z0-9][a-z0-9_-]{0,23}$ and not be all/coordinator"
        )
    return cleaned


def _iso_now() -> str:
    return now_utc().isoformat()


def _coerce_patch_hash(metadata: dict[str, Any] | None) -> str | None:
    if not isinstance(metadata, dict):
        return None
    for key in ("candidate_patch_hash", "patch_hash"):
        val = metadata.get(key)
        if isinstance(val, str) and val.strip():
            return val.strip()
    return None


class SwarmSessionManager:
    """Thread-safe manager for dynamic Swarm sessions, Shared Board, and Watchdog."""

    def __init__(
        self,
        *,
        orchestrator: Any = None,
        storage_path: Path | None = None,
        worker_runner: Callable[[SwarmSession, SwarmWorkerState, str], dict[str, Any]]
        | None = None,
    ) -> None:
        self._orchestrator = orchestrator
        self._storage_path = storage_path or (Path.home() / ".echo" / "swarm" / "sessions.json")
        self._worker_runner = worker_runner
        self._lock = threading.RLock()
        self._sessions: dict[str, SwarmSession] = {}
        self._subscribers: dict[
            str, list[tuple[asyncio.AbstractEventLoop, asyncio.Queue[dict[str, Any]]]]
        ] = {}
        self._load_sessions()

    # ─── persistence & pub/sub ──────────────────────────────

    def _load_sessions(self) -> None:
        if not self._storage_path.exists():
            return
        try:
            raw = json.loads(self._storage_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as exc:
            _logger.warning("Failed to load swarm sessions from %s: %s", self._storage_path, exc)
            return
        items = raw.get("sessions") if isinstance(raw, dict) else None
        if not isinstance(items, list):
            return
        for item in items:
            try:
                session = SwarmSession.model_validate(item)
                self._sessions[session.session_id] = session
            except ValueError as exc:
                _logger.warning("Skipping invalid persisted swarm session: %s", exc)

    def _persist_locked(self) -> None:
        try:
            self._storage_path.parent.mkdir(parents=True, exist_ok=True)
            payload = {
                "sessions": [s.model_dump(mode="json") for s in self._sessions.values()],
            }
            atomic_write_json(self._storage_path, payload)
        except (OSError, ValueError) as exc:
            _logger.warning("Failed to persist swarm sessions: %s", exc)

    def _publish_locked(self, session_id: str, event_type: str, data: dict[str, Any]) -> None:
        subs = list(self._subscribers.get(session_id, []))
        if not subs:
            return
        envelope = {"event": event_type, "session_id": session_id, "data": data, "ts": _iso_now()}
        for loop, queue in subs:
            try:
                loop.call_soon_threadsafe(self._enqueue_bounded, queue, envelope)
            except RuntimeError as exc:
                _logger.debug("Swarm SSE subscriber loop closed: %s", exc)

    @staticmethod
    def _enqueue_bounded(queue: asyncio.Queue[dict[str, Any]], item: dict[str, Any]) -> None:
        if queue.full():
            try:
                queue.get_nowait()
            except asyncio.QueueEmpty:
                _logger.debug("Swarm SSE queue empty during eviction")
        try:
            queue.put_nowait(item)
        except asyncio.QueueFull:
            _logger.debug("Swarm SSE queue full; dropping event %s", item.get("event"))

    async def subscribe(self, session_id: str) -> AsyncIterator[dict[str, Any]]:
        session = self.get_session(session_id)
        if session is None:
            raise KeyError(f"swarm session not found: {session_id}")
        loop = asyncio.get_running_loop()
        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=_SUBSCRIBER_QUEUE_MAX)
        entry = (loop, queue)
        with self._lock:
            self._subscribers.setdefault(session_id, []).append(entry)
        try:
            yield {
                "event": "session_snapshot",
                "session_id": session_id,
                "data": session.model_dump(mode="json"),
                "ts": _iso_now(),
            }
            while True:
                yield await queue.get()
        finally:
            with self._lock:
                bucket = self._subscribers.get(session_id, [])
                if entry in bucket:
                    bucket.remove(entry)
                if not bucket and session_id in self._subscribers:
                    self._subscribers.pop(session_id, None)

    # ─── session & board CRUD ───────────────────────────────

    def _require_session_locked(self, session_id: str) -> SwarmSession:
        session = self._sessions.get(session_id)
        if session is None:
            raise KeyError(f"swarm session not found: {session_id}")
        return session

    def _append_message_locked(
        self,
        session: SwarmSession,
        *,
        sender: str,
        content: str,
        kind: MessageKind,
    ) -> SwarmBoardMessage:
        now_iso = _iso_now()
        msg = SwarmBoardMessage(
            id=f"msg-{uuid4().hex[:10]}",
            seq=len(session.messages) + 1,
            sender=sender,
            mentions=extract_mentions(content),
            content=content,
            kind=kind,
            created_at=now_iso,
        )
        session.messages.append(msg)
        session.updated_at = now_iso
        self._persist_locked()
        self._publish_locked(session.session_id, "board_message", msg.model_dump(mode="json"))
        return msg

    def create_session(
        self,
        title: str,
        goal: str,
        *,
        owner_id: str | None = None,
        thread_id: str | None = None,
        watchdog_timeout_s: float = 120.0,
        fallback_models: list[str] | None = None,
        workers: list[dict[str, Any]] | None = None,
    ) -> SwarmSession:
        cleaned_goal = str(goal or "").strip()
        if not cleaned_goal:
            raise ValueError("swarm goal cannot be empty")
        now_iso = _iso_now()
        cleaned_thread_id = str(thread_id).strip() if thread_id else None
        session = SwarmSession(
            session_id=f"swm-{uuid4().hex[:10]}",
            thread_id=cleaned_thread_id or None,
            title=str(title or "").strip() or cleaned_goal[:48],
            goal=cleaned_goal,
            owner_id=owner_id,
            created_at=now_iso,
            updated_at=now_iso,
            watchdog_timeout_s=max(1.0, float(watchdog_timeout_s)),
            fallback_models=[m.strip() for m in (fallback_models or []) if str(m).strip()],
        )
        with self._lock:
            self._sessions[session.session_id] = session
            self._append_message_locked(
                session,
                sender="coordinator",
                content=f"Swarm 会话已启动：{cleaned_goal}",
                kind="status",
            )
            for spec in workers or []:
                self.add_worker(
                    session.session_id,
                    name=str(spec.get("name") or ""),
                    brief=str(spec.get("brief") or cleaned_goal),
                    role=str(spec.get("role") or "general"),
                    model=str(spec.get("model") or ""),
                    workspace_mode=spec.get("workspace_mode") or "inherit",
                    fallback_model=str(spec.get("fallback_model") or ""),
                    auto_start=bool(spec.get("auto_start", True)),
                    fork_from=(
                        str(spec.get("fork_from")).strip() if spec.get("fork_from") else None
                    ),
                )
            self._persist_locked()
            return session.model_copy(deep=True)

    def list_sessions(
        self,
        owner_id: str | None = None,
        *,
        thread_id: str | None = None,
    ) -> list[SwarmSession]:
        cleaned_thread_id = str(thread_id).strip() if thread_id else None
        with self._lock:
            sessions = [
                s.model_copy(deep=True)
                for s in self._sessions.values()
                if (owner_id is None or s.owner_id in (None, owner_id))
                and (cleaned_thread_id is None or s.thread_id == cleaned_thread_id)
            ]
        sessions.sort(key=lambda s: s.updated_at, reverse=True)
        return sessions

    def get_session(self, session_id: str) -> SwarmSession | None:
        with self._lock:
            session = self._sessions.get(session_id)
            return session.model_copy(deep=True) if session is not None else None

    def update_session_title(
        self, session_id: str, *, title: str, goal: str
    ) -> tuple[SwarmSession, SwarmBoardMessage]:
        """Publish the new title and goal with the matching board receipt."""
        with self._lock:
            session = self._require_session_locked(session_id)
            session.title = title.strip() or session.title
            session.goal = goal.strip() or session.goal
            message = self._append_message_locked(
                session,
                sender="coordinator",
                content=f"[会话目标] {session.title}: {session.goal}",
                kind="status",
            )
            return session.model_copy(deep=True), message

    def _build_fork_context_locked(
        self, session: SwarmSession, fork_from: str | None
    ) -> tuple[str | None, str]:
        source = str(fork_from or "").strip().lower()
        if not source:
            return None, ""
        lines = [f"Swarm Goal: {session.goal}"]
        if source == "coordinator":
            recent = [f"[{m.sender}] {m.content}" for m in session.messages[-8:]]
            if recent:
                lines.append("Coordinator Board Snapshot:\n" + "\n".join(recent))
            return "coordinator", "\n\n".join(lines)
        parent_worker = session.workers.get(source)
        if parent_worker is None:
            raise KeyError(f"fork_from source not found: {source}")
        lines.append(
            f"Parent Worker @{parent_worker.name} ({parent_worker.role}) Brief: {parent_worker.brief}"
        )
        if parent_worker.result_preview:
            lines.append(f"Parent Output Preview:\n{parent_worker.result_preview[:1000]}")
        parent_msgs = [
            f"[{m.sender}] {m.content}"
            for m in session.messages
            if m.sender == parent_worker.name or parent_worker.name in m.mentions
        ][-6:]
        if parent_msgs:
            lines.append("Parent Board History:\n" + "\n".join(parent_msgs))
        return parent_worker.name, "\n\n".join(lines)

    def add_worker(
        self,
        session_id: str,
        *,
        name: str,
        brief: str,
        role: str = "general",
        model: str = "",
        workspace_mode: WorkspaceMode = "inherit",
        fallback_model: str = "",
        auto_start: bool = True,
        fork_from: str | None = None,
    ) -> SwarmWorkerState:
        worker_name = _validate_worker_name(name)
        cleaned_brief = str(brief or "").strip()
        if not cleaned_brief:
            raise ValueError("worker brief cannot be empty")
        with self._lock:
            session = self._require_session_locked(session_id)
            if worker_name in session.workers:
                raise ValueError(f"worker already exists: {worker_name}")
            resolved_fork, fork_context = self._build_fork_context_locked(session, fork_from)
            worker = SwarmWorkerState(
                name=worker_name,
                role=str(role or "general").strip() or "general",
                brief=cleaned_brief,
                model=str(model or "").strip(),
                workspace_mode="worktree" if workspace_mode == "worktree" else "inherit",
                forked_from=resolved_fork,
                fork_context=fork_context,
                status="queued" if auto_start else "waiting",
                fallback_model=str(fallback_model or "").strip(),
            )
            session.workers[worker_name] = worker
            fork_tag = f" (forked from @{resolved_fork})" if resolved_fork else ""
            self._append_message_locked(
                session,
                sender="coordinator",
                content=f"@{worker_name} [{worker.role}]{fork_tag} {cleaned_brief}",
                kind="brief",
            )
            self._publish_worker_locked(session_id, worker)
            if auto_start:
                self._launch_worker_locked(session, worker)
            self._persist_locked()
            return worker.model_copy(deep=True)

    def add_workers_batch(
        self,
        session_id: str,
        *,
        name: str,
        brief: str,
        role: str = "general",
        model: str = "",
        workspace_mode: WorkspaceMode = "inherit",
        fallback_model: str = "",
        auto_start: bool = True,
        fork_from: str | None = None,
        tasks: list[str] | None = None,
        count: int = 1,
    ) -> list[SwarmWorkerState]:
        cleaned_tasks = [str(t).strip() for t in (tasks or []) if str(t).strip()]
        total = len(cleaned_tasks) if cleaned_tasks else max(1, int(count))
        base = _validate_worker_name(name)
        if total == 1 and not cleaned_tasks:
            return [
                self.add_worker(
                    session_id,
                    name=base,
                    brief=brief,
                    role=role,
                    model=model,
                    workspace_mode=workspace_mode,
                    fallback_model=fallback_model,
                    auto_start=auto_start,
                    fork_from=fork_from,
                )
            ]
        slices = (
            cleaned_tasks if cleaned_tasks else [f"分片 {i}/{total}" for i in range(1, total + 1)]
        )
        created: list[SwarmWorkerState] = []
        with self._lock:
            for idx, slice_target in enumerate(slices, start=1):
                shard_name = f"{base}-{idx}"
                shard_brief = (
                    f"{brief.strip()} — [分片任务: {slice_target}]"
                    if brief.strip()
                    else slice_target
                )
                created.append(
                    self.add_worker(
                        session_id,
                        name=shard_name,
                        brief=shard_brief,
                        role=role,
                        model=model,
                        workspace_mode=workspace_mode,
                        fallback_model=fallback_model,
                        auto_start=auto_start,
                        fork_from=fork_from,
                    )
                )
        return created

    def post_message(
        self,
        session_id: str,
        *,
        sender: str = "user",
        content: str,
        kind: MessageKind = "message",
        wake_mentioned: bool = True,
    ) -> SwarmBoardMessage:
        body = str(content or "").strip()
        if not body:
            raise ValueError("message content cannot be empty")
        with self._lock:
            session = self._require_session_locked(session_id)
            msg = self._append_message_locked(
                session,
                sender=str(sender or "user").strip() or "user",
                content=body,
                kind=kind,
            )
            if wake_mentioned and msg.mentions:
                targets = (
                    list(session.workers.keys())
                    if "all" in msg.mentions
                    else [m for m in msg.mentions if m in session.workers]
                )
                for target_name in targets:
                    worker = session.workers[target_name]
                    if worker.name == sender or worker.status == "cancelled":
                        continue
                    worker.steering_notes.append(f"[{msg.sender}] {body}")
                    if worker.status in {"waiting", "completed", "failed", "stalled"}:
                        self._launch_worker_locked(session, worker)
            self._persist_locked()
            return msg

    def steer_worker(
        self,
        session_id: str,
        worker_name: str,
        instruction: str,
        *,
        interrupt: bool = False,
    ) -> SwarmWorkerState:
        text = str(instruction or "").strip()
        if not text:
            raise ValueError("steering instruction cannot be empty")
        with self._lock:
            session = self._require_session_locked(session_id)
            worker = session.workers.get(worker_name)
            if worker is None:
                raise KeyError(f"worker not found: {worker_name}")
            worker.steering_notes.append(text)
            self._append_message_locked(
                session,
                sender="coordinator",
                content=f"@{worker_name} [纠偏] {text}",
                kind="steer",
            )
            if interrupt and worker.status == "running" and worker.task_id and self._orchestrator:
                self._orchestrator.cancel_task(worker.task_id, batch_id=worker.batch_id)
                worker.status = "queued"
            if worker.status != "running":
                self._launch_worker_locked(session, worker)
            else:
                self._publish_worker_locked(session_id, worker)
            self._persist_locked()
            return worker.model_copy(deep=True)

    def switch_worker_model(
        self,
        session_id: str,
        worker_name: str,
        model: str,
        *,
        reason: str = "",
        retry: bool = False,
    ) -> SwarmWorkerState:
        new_model = str(model or "").strip()
        if not new_model:
            raise ValueError("model cannot be empty")
        with self._lock:
            session = self._require_session_locked(session_id)
            worker = session.workers.get(worker_name)
            if worker is None:
                raise KeyError(f"worker not found: {worker_name}")
            old_model = worker.model or "default"
            worker.model = new_model
            note = f" ({reason.strip()})" if reason.strip() else ""
            self._append_message_locked(
                session,
                sender="coordinator",
                content=f"@{worker_name} 模型热切换：{old_model} -> {new_model}{note}",
                kind="status",
            )
            self._publish_worker_locked(session_id, worker)
            if retry or worker.status in {"stalled", "failed"}:
                return self.retry_worker(session_id, worker_name, model_override=new_model)
            self._persist_locked()
            return worker.model_copy(deep=True)

    def retry_worker(
        self,
        session_id: str,
        worker_name: str,
        *,
        model_override: str | None = None,
    ) -> SwarmWorkerState:
        with self._lock:
            session = self._require_session_locked(session_id)
            worker = session.workers.get(worker_name)
            if worker is None:
                raise KeyError(f"worker not found: {worker_name}")
            if model_override is not None:
                worker.model = str(model_override).strip()
            worker.retry_count += 1
            worker.error = None
            worker.completed_at = None
            worker.status = "queued"
            self._launch_worker_locked(session, worker)
            self._persist_locked()
            return worker.model_copy(deep=True)

    def kill_worker(
        self, session_id: str, worker_name: str, *, force: bool = True
    ) -> SwarmWorkerState:
        with self._lock:
            session = self._require_session_locked(session_id)
            worker = session.workers.get(worker_name)
            if worker is None:
                raise KeyError(f"worker not found: {worker_name}")
            if (
                not force
                and worker.workspace_mode == "worktree"
                and worker.candidate_patch_hash
                and not worker.patch_applied
            ):
                raise ValueError(f"unapplied_candidate_patch:{worker.candidate_patch_hash}")
            if worker.task_id and self._orchestrator is not None:
                self._orchestrator.cancel_task(worker.task_id, batch_id=worker.batch_id)
            now_ts = time.time()
            worker.status = "cancelled"
            worker.completed_at = now_ts
            if worker.started_at is not None:
                worker.duration_seconds = round(max(0.0, now_ts - worker.started_at), 3)
            self._append_message_locked(
                session,
                sender="coordinator",
                content=f"已终止 Worker @{worker_name}",
                kind="status",
            )
            self._publish_worker_locked(session_id, worker)
            self._persist_locked()
            return worker.model_copy(deep=True)

    def mark_patch_applied(self, patch_hash: str) -> int:
        digest = str(patch_hash or "").strip()
        if not digest:
            return 0
        updated_count = 0
        with self._lock:
            for session in self._sessions.values():
                for worker in session.workers.values():
                    if worker.candidate_patch_hash == digest and not worker.patch_applied:
                        worker.patch_applied = True
                        updated_count += 1
                        self._append_message_locked(
                            session,
                            sender="coordinator",
                            content=f"@{worker.name} 候选补丁 {digest[:12]} 已审阅并合入工作区。",
                            kind="status",
                        )
                        self._publish_worker_locked(session.session_id, worker)
            if updated_count > 0:
                self._persist_locked()
        return updated_count

    # ─── Watchdog stall detection & degraded retry ──────────

    def _pick_fallback_model_locked(
        self, session: SwarmSession, worker: SwarmWorkerState
    ) -> str | None:
        candidates = [worker.fallback_model, *session.fallback_models]
        for candidate in candidates:
            cleaned = str(candidate or "").strip()
            if cleaned and cleaned != worker.model:
                return cleaned
        return None

    def check_watchdogs(
        self,
        session_id: str | None = None,
        *,
        now: float | None = None,
    ) -> list[dict[str, Any]]:
        now_ts = time.time() if now is None else now
        alerts: list[dict[str, Any]] = []
        with self._lock:
            targets = (
                [self._sessions[session_id]]
                if session_id is not None and session_id in self._sessions
                else list(self._sessions.values())
            )
            for session in targets:
                for worker in list(session.workers.values()):
                    if worker.status != "running":
                        continue
                    ref = worker.last_heartbeat_at or worker.started_at or now_ts
                    elapsed = now_ts - ref
                    if elapsed < session.watchdog_timeout_s:
                        continue
                    if worker.task_id and self._orchestrator is not None:
                        self._orchestrator.cancel_task(worker.task_id, batch_id=worker.batch_id)
                    worker.status = "stalled"
                    worker.error = f"watchdog stalled after {elapsed:.1f}s"
                    fallback = (
                        self._pick_fallback_model_locked(session, worker)
                        if worker.retry_count < 1
                        else None
                    )
                    self._append_message_locked(
                        session,
                        sender="watchdog",
                        content=(
                            f"@{worker.name} 疑似僵死（{elapsed:.1f}s 无心跳）"
                            + (
                                f"，自动切换至降级模型 {fallback} 重试。"
                                if fallback
                                else "，等待人工接管。"
                            )
                        ),
                        kind="watchdog",
                    )
                    alert = {
                        "session_id": session.session_id,
                        "worker": worker.name,
                        "elapsed_seconds": round(elapsed, 2),
                        "auto_retried": bool(fallback),
                        "fallback_model": fallback,
                    }
                    alerts.append(alert)
                    self._publish_locked(session.session_id, "watchdog_alert", alert)
                    if fallback:
                        self.retry_worker(session.session_id, worker.name, model_override=fallback)
                    else:
                        self._publish_worker_locked(session.session_id, worker)
                self._persist_locked()
        return alerts

    # ─── execution bridge ───────────────────────────────────

    def _publish_worker_locked(self, session_id: str, worker: SwarmWorkerState) -> None:
        self._publish_locked(session_id, "worker_updated", worker.model_dump(mode="json"))

    def _build_worker_prompt_locked(self, session: SwarmSession, worker: SwarmWorkerState) -> str:
        relevant = [
            f"[{m.sender}] {m.content}"
            for m in session.messages[-_RECENT_BOARD_CONTEXT:]
            if not m.mentions or worker.name in m.mentions or "all" in m.mentions
        ]
        parts = [
            f"Swarm Goal: {session.goal}",
            f"Assigned Worker: @{worker.name} (role={worker.role}, workspace={worker.workspace_mode})",
            f"Brief: {worker.brief}",
        ]
        if worker.fork_context:
            parts.append(
                f"Inherited Context (forked from @{worker.forked_from or 'parent'}):\n{worker.fork_context}"
            )
        if relevant:
            parts.append("Shared Board Context:\n" + "\n".join(relevant))
        if worker.steering_notes:
            parts.append(
                "Steering Instructions:\n" + "\n".join(f"- {n}" for n in worker.steering_notes[-5:])
            )
        return "\n\n".join(parts)

    def _launch_worker_locked(self, session: SwarmSession, worker: SwarmWorkerState) -> None:
        now_ts = time.time()
        worker.status = "running"
        worker.started_at = now_ts
        worker.last_heartbeat_at = now_ts
        worker.completed_at = None
        worker.error = None
        prompt = self._build_worker_prompt_locked(session, worker)
        session.updated_at = _iso_now()
        self._publish_worker_locked(session.session_id, worker)

        if self._worker_runner is not None:
            snapshot = session.model_copy(deep=True)
            worker_copy = worker.model_copy(deep=True)
            threading.Thread(
                target=self._run_custom_worker,
                args=(session.session_id, worker.name, snapshot, worker_copy, prompt),
                name=f"swarm-worker-{worker.name}",
                daemon=True,
            ).start()
            return

        if self._orchestrator is None:
            return

        from runtime.execution.parallel_agents.models import DispatchTaskInput

        batch = self._orchestrator.dispatch(
            [
                DispatchTaskInput(
                    description=prompt,
                    subagent_name=worker.role or "general-purpose",
                )
            ],
            model_name=worker.model or None,
            context={
                "swarm_session_id": session.session_id,
                "swarm_worker": worker.name,
                "thread_id": session.thread_id or session.session_id,
                "owner_id": session.owner_id,
                "workspace_mode": worker.workspace_mode,
                "isolate": worker.workspace_mode == "worktree",
                "subagent_worker_isolation": "thread",
            },
            owner_id=session.owner_id,
        )
        worker.batch_id = batch.batch_id
        worker.task_id = batch.results[0].task_id if batch.results else None
        self._publish_worker_locked(session.session_id, worker)
        threading.Thread(
            target=self._watch_orchestrator_batch,
            args=(session.session_id, worker.name, batch.batch_id),
            name=f"swarm-watch-{worker.name}",
            daemon=True,
        ).start()

    def _apply_worker_outcome(
        self,
        session_id: str,
        worker_name: str,
        *,
        status: WorkerStatus,
        result_text: str = "",
        error: str | None = None,
        worktree_path: str | None = None,
        candidate_patch_hash: str | None = None,
    ) -> None:
        with self._lock:
            session = self._sessions.get(session_id)
            if session is None:
                return
            worker = session.workers.get(worker_name)
            if worker is None or worker.status == "cancelled":
                return
            now_ts = time.time()
            worker.status = status
            worker.completed_at = now_ts
            worker.last_heartbeat_at = now_ts
            if worker.started_at is not None:
                worker.duration_seconds = round(max(0.0, now_ts - worker.started_at), 3)
            if result_text:
                worker.result_preview = result_text[:2000]
            if error:
                worker.error = error
            if worktree_path:
                worker.worktree_path = worktree_path
            if candidate_patch_hash:
                worker.candidate_patch_hash = candidate_patch_hash
            summary = result_text[:500] if status == "completed" else (error or status)
            self._append_message_locked(
                session,
                sender=worker_name,
                content=f"[{status}] {summary}",
                kind="result",
            )
            self._publish_worker_locked(session_id, worker)
            self._persist_locked()

    def _run_custom_worker(
        self,
        session_id: str,
        worker_name: str,
        session_snapshot: SwarmSession,
        worker_snapshot: SwarmWorkerState,
        prompt: str,
    ) -> None:
        assert self._worker_runner is not None
        try:
            outcome = self._worker_runner(session_snapshot, worker_snapshot, prompt) or {}
            status_raw = str(outcome.get("status") or "completed").strip().lower()
            status: WorkerStatus = (
                status_raw  # type: ignore[assignment]
                if status_raw in _TERMINAL_WORKER_STATUSES | {"waiting"}
                else "completed"
            )
            self._apply_worker_outcome(
                session_id,
                worker_name,
                status=status,
                result_text=str(outcome.get("result") or outcome.get("output") or ""),
                error=outcome.get("error"),
                worktree_path=outcome.get("worktree_path"),
                candidate_patch_hash=outcome.get("candidate_patch_hash"),
            )
        except Exception as exc:  # noqa: BLE001 — worker exception must surface on board instead of killing thread silently
            self._apply_worker_outcome(
                session_id,
                worker_name,
                status="failed",
                error=f"{type(exc).__name__}: {exc}",
            )

    def _watch_orchestrator_batch(self, session_id: str, worker_name: str, batch_id: str) -> None:
        while True:
            time.sleep(_POLL_INTERVAL_S)
            with self._lock:
                session = self._sessions.get(session_id)
                worker = session.workers.get(worker_name) if session else None
                if session is None or worker is None or worker.batch_id != batch_id:
                    return
                if worker.status in _TERMINAL_WORKER_STATUSES:
                    return
            batch = self._orchestrator.get_batch(batch_id) if self._orchestrator else None
            if batch is None:
                return
            task = batch.results[0] if batch.results else None
            if task is not None and task.status in {"pending", "running"}:
                with self._lock:
                    if (
                        session_id in self._sessions
                        and worker_name in self._sessions[session_id].workers
                    ):
                        self._sessions[session_id].workers[
                            worker_name
                        ].last_heartbeat_at = time.time()
                continue
            final_status: WorkerStatus = (
                "completed"
                if (task and task.status == "completed") or batch.status == "completed"
                else "cancelled"
                if (task and task.status == "cancelled") or batch.status == "cancelled"
                else "failed"
            )
            patch_hash = _coerce_patch_hash(getattr(batch, "completion_receipt", None))
            self._apply_worker_outcome(
                session_id,
                worker_name,
                status=final_status,
                result_text=(
                    task.result if task and task.result else (batch.aggregated_content or "")
                ),
                error=(task.error if task else None),
                candidate_patch_hash=patch_hash,
            )
            return
