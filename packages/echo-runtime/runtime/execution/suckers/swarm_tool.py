"""Native LLM Agent tool for in-conversation Swarm coordination.

Exposes the same ``SwarmSessionManager`` control plane as an underlying
tool (`swarm`) matching Antigravity / Claude Code / Codex: models can
spawn named/sharded/forked workers, post @mentions on the shared board,
wait for results, hot-swap models on stalled workers, and inspect or
enforce Land-before-Kill without any separate UI console.
"""

from __future__ import annotations

import threading
import time
from typing import Any

from runtime.execution.swarm.session_board import (
    SwarmSession,
    SwarmSessionManager,
    SwarmWorkerState,
    WorkspaceMode,
)
from runtime.platform.process.session import current_session

from .registry import Skill, SkillRegistry
from .testing import SkillExpect, SkillTestCase

_LOCK = threading.RLock()
_MANAGER: SwarmSessionManager | None = None
_ACTIVE_STATUSES = frozenset({"queued", "pending", "running", "stalled"})


def set_swarm_session_manager(manager: SwarmSessionManager | None) -> None:
    """Bind the process-wide SwarmSessionManager used by the ``swarm`` tool."""
    global _MANAGER
    with _LOCK:
        _MANAGER = manager


def get_swarm_session_manager() -> SwarmSessionManager:
    """Return the bound SwarmSessionManager, creating an orchestrator-backed fallback if needed."""
    global _MANAGER
    with _LOCK:
        if _MANAGER is None:
            from runtime.core.cerebrum.agent_auto_parallel import (
                get_auto_parallel_orchestrator,
            )

            _MANAGER = SwarmSessionManager(orchestrator=get_auto_parallel_orchestrator())
        return _MANAGER


def _current_coordinates() -> tuple[str | None, str | None]:
    session = current_session()
    if session is None:
        return None, None
    thread_id = str(getattr(session, "thread_id", "") or "").strip() or None
    owner_id = str(getattr(session, "actor", "") or "").strip() or None
    return thread_id, owner_id


def _worker_summary(worker: SwarmWorkerState) -> dict[str, Any]:
    return {
        "name": worker.name,
        "role": worker.role,
        "status": worker.status,
        "model": worker.model or None,
        "workspace_mode": worker.workspace_mode,
        "forked_from": worker.forked_from,
        "candidate_patch_hash": worker.candidate_patch_hash,
        "patch_applied": worker.patch_applied,
        "duration_seconds": worker.duration_seconds,
        "result_preview": worker.result_preview,
        "error": worker.error,
    }


def _session_snapshot(session: SwarmSession, *, message_limit: int = 10) -> dict[str, Any]:
    return {
        "session_id": session.session_id,
        "thread_id": session.thread_id,
        "title": session.title,
        "goal": session.goal,
        "status": session.status,
        "workers": [_worker_summary(w) for w in session.workers.values()],
        "recent_messages": [
            {
                "sender": msg.sender,
                "kind": msg.kind,
                "mentions": list(msg.mentions),
                "content": msg.content,
                "created_at": msg.created_at,
            }
            for msg in session.messages[-message_limit:]
        ],
    }


def _resolve_or_create_session(
    manager: SwarmSessionManager,
    *,
    session_id: str | None,
    title: str | None,
    goal: str | None,
    create_if_missing: bool,
) -> SwarmSession | None:
    explicit_sid = str(session_id or "").strip()
    if explicit_sid:
        found = manager.get_session(explicit_sid)
        if found is None:
            raise KeyError(f"swarm session not found: {explicit_sid}")
        return found
    thread_id, owner_id = _current_coordinates()
    existing = manager.list_sessions(owner_id=owner_id, thread_id=thread_id)
    if existing:
        return existing[0]
    if not create_if_missing:
        return None
    resolved_title = str(title or "").strip() or "Swarm 协同"
    resolved_goal = str(goal or title or "协同推进当前对话任务").strip()
    return manager.create_session(
        resolved_title,
        resolved_goal,
        owner_id=owner_id,
        thread_id=thread_id,
    )


def _kill_swarm_worker(
    name: str, force: bool, manager: SwarmSessionManager, session: SwarmSession
) -> dict[str, Any]:
    if not str(name or "").strip():
        return {
            "success": False,
            "ok": False,
            "error": "name is required for swarm(action='kill')",
        }
    try:
        killed = manager.kill_worker(session.session_id, name.strip(), force=bool(force))
    except ValueError as exc:
        detail = str(exc)
        if detail.startswith("unapplied_candidate_patch:"):
            digest = detail.split(":", 1)[1]
            return {
                "success": False,
                "ok": False,
                "code": "unapplied_candidate_patch",
                "candidate_patch_hash": digest,
                "error": f"Worker @{name.strip()} has unapplied candidate patch {digest[:12]}; inspect/apply it or pass force=True.",
            }
        return {"success": False, "ok": False, "error": detail}
    latest = manager.get_session(session.session_id) or session
    return {
        "success": True,
        "ok": True,
        "worker": _worker_summary(killed),
        **_session_snapshot(latest),
    }


def _swarm_handler(
    action: str = "status",
    *,
    name: str = "",
    brief: str = "",
    role: str = "researcher",
    model: str = "",
    workspace: str = "inherit",
    fork: str | None = None,
    tasks: list[str] | None = None,
    n: int = 1,
    message: str = "",
    title: str = "",
    goal: str = "",
    reason: str = "",
    force: bool = False,
    timeout_s: float = 60.0,
    session_id: str | None = None,
    **_extra: Any,
) -> dict[str, Any]:
    """Operate a thread-bound Swarm session inline within a conversation turn."""
    op = str(action or "status").strip().lower()
    manager = get_swarm_session_manager()

    if op == "title":
        thread_id, owner_id = _current_coordinates()
        resolved_title = str(title or "").strip() or "Swarm 协同"
        resolved_goal = str(goal or title or "协同推进当前对话任务").strip()
        if session_id:
            existing = manager.get_session(session_id)
        else:
            sessions = manager.list_sessions(owner_id=owner_id, thread_id=thread_id)
            existing = sessions[0] if sessions else None
        if existing is None:
            created = manager.create_session(
                resolved_title,
                resolved_goal,
                owner_id=owner_id,
                thread_id=thread_id,
            )
            return {"success": True, "ok": True, **_session_snapshot(created)}
        if existing.owner_id not in (None, owner_id) or existing.thread_id not in (None, thread_id):
            return {"success": False, "ok": False, "error": "swarm session not found"}
        latest, msg = manager.update_session_title(
            existing.session_id, title=str(title or ""), goal=str(goal or "")
        )
        return {
            "success": True,
            "ok": True,
            "message_id": msg.id,
            **_session_snapshot(latest),
        }

    if op == "add":
        if not str(name or "").strip():
            return {
                "success": False,
                "ok": False,
                "error": "name is required for swarm(action='add')",
            }
        if not str(brief or "").strip() and not tasks:
            return {
                "success": False,
                "ok": False,
                "error": "brief or tasks is required for swarm(action='add')",
            }
        session = _resolve_or_create_session(
            manager,
            session_id=session_id,
            title=title,
            goal=goal or brief,
            create_if_missing=True,
        )
        assert session is not None
        workspace_mode: WorkspaceMode = (
            "worktree"
            if str(workspace or "").strip().lower() in {"worktree", "share", "branch"}
            else "inherit"
        )
        spawned = manager.add_workers_batch(
            session.session_id,
            name=name,
            brief=brief or "按分配分片推进并汇报结果",
            role=role or "researcher",
            model=model or "",
            workspace_mode=workspace_mode,
            fork_from=fork,
            tasks=tasks,
            count=max(1, int(n or 1)),
        )
        latest = manager.get_session(session.session_id) or session
        return {
            "success": True,
            "ok": True,
            "spawned": [_worker_summary(w) for w in spawned],
            **_session_snapshot(latest),
        }

    session = _resolve_or_create_session(
        manager,
        session_id=session_id,
        title=title,
        goal=goal,
        create_if_missing=False,
    )
    if session is None:
        return {
            "success": True,
            "ok": True,
            "session_id": None,
            "workers": [],
            "recent_messages": [],
        }

    if op == "post":
        if not str(message or "").strip():
            return {
                "success": False,
                "ok": False,
                "error": "message is required for swarm(action='post')",
            }
        posted = manager.post_message(
            session.session_id,
            sender="coordinator",
            content=message,
            kind="message",
            wake_mentioned=True,
        )
        latest = manager.get_session(session.session_id) or session
        return {
            "success": True,
            "ok": True,
            "posted": posted.model_dump(mode="json"),
            **_session_snapshot(latest),
        }

    if op == "model":
        if not str(name or "").strip() or not str(model or "").strip():
            return {
                "success": False,
                "ok": False,
                "error": "name and model are required for swarm(action='model')",
            }
        updated = manager.switch_worker_model(
            session.session_id,
            name.strip(),
            model.strip(),
            reason=reason,
            retry=True,
        )
        latest = manager.get_session(session.session_id) or session
        return {
            "success": True,
            "ok": True,
            "worker": _worker_summary(updated),
            **_session_snapshot(latest),
        }

    if op == "kill":
        return _kill_swarm_worker(name, force, manager, session)

    if op == "wait":
        bounded = max(0.5, min(180.0, float(timeout_s or 60.0)))
        deadline = time.monotonic() + bounded
        target_name = str(name or "").strip()
        while time.monotonic() < deadline:
            current = manager.get_session(session.session_id)
            if current is None:
                break
            targets = (
                [current.workers[target_name]]
                if target_name and target_name in current.workers
                else list(current.workers.values())
            )
            if targets and all(w.status not in _ACTIVE_STATUSES for w in targets):
                session = current
                break
            session = current
            time.sleep(0.25)
        return {"success": True, "ok": True, **_session_snapshot(session, message_limit=20)}

    if op == "status":
        return {"success": True, "ok": True, **_session_snapshot(session)}

    return {"success": False, "ok": False, "error": f"unknown swarm action: {op!r}"}


def register_swarm_tool(registry: SkillRegistry) -> int:
    """Register the underlying ``swarm`` multi-agent coordination tool."""
    schema: dict[str, Any] = {
        "type": "object",
        "properties": {
            "action": {
                "type": "string",
                "enum": ["title", "add", "status", "post", "model", "kill", "wait"],
                "description": "Swarm action to run inside the current conversation.",
            },
            "name": {
                "type": "string",
                "description": "Worker roster name (or base name when tasks/n > 1).",
            },
            "brief": {
                "type": "string",
                "description": "Assignment brief and done criteria for the worker.",
            },
            "role": {
                "type": "string",
                "description": "Builtin or registered role, e.g. researcher, reviewer, worktree_writer.",
            },
            "model": {"type": "string", "description": "Optional pinned model override."},
            "workspace": {
                "type": "string",
                "enum": ["inherit", "worktree", "share", "branch"],
                "description": "Use worktree/share/branch for isolated file edits; inherit for readers/verifiers.",
            },
            "fork": {
                "type": "string",
                "description": "Optional parent worker name or 'coordinator' to fork context from.",
            },
            "tasks": {
                "type": "array",
                "items": {"type": "string"},
                "description": "Optional per-worker shard targets.",
            },
            "n": {
                "type": "integer",
                "minimum": 1,
                "maximum": 16,
                "description": "Optional homogeneous worker count.",
            },
            "message": {
                "type": "string",
                "description": "Board message (supports @worker or @all wakeups) for action='post'.",
            },
            "title": {
                "type": "string",
                "description": "Swarm title for action='title' or session creation.",
            },
            "goal": {
                "type": "string",
                "description": "Swarm goal for action='title' or session creation.",
            },
            "reason": {"type": "string", "description": "Reason when switching worker model."},
            "force": {
                "type": "boolean",
                "description": "Override Land-before-Kill guard when killing a worktree worker.",
            },
            "timeout_s": {
                "type": "number",
                "description": "Wait timeout in seconds (1-180) for action='wait'.",
            },
            "session_id": {
                "type": "string",
                "description": "Optional explicit swarm session ID (defaults to current thread).",
            },
        },
        "required": ["action"],
    }
    registry.register(
        Skill(
            name="swarm",
            summary="Coordinate multi-agent Swarm workers via shared board in chat.",
            description=(
                "Spawn, @mention, wait on, switch models for, or terminate parallel Swarm "
                "workers bound to the current conversation, with optional isolated worktrees "
                "and Land-before-Kill protection."
            ),
            affinity=["delegation", "subagent", "parallel", "swarm"],
            cost_profile="high",
            trusted_source="skill://public/swarm",
            input_schema=schema,
            handler=_swarm_handler,
            tests=[
                SkillTestCase(
                    name="status_returns_success",
                    tier="golden",
                    args={"action": "status"},
                    expect=SkillExpect(schema_keys=["success", "workers", "recent_messages"]),
                    custom_predicate=lambda r: isinstance(r, dict) and r.get("success") is True,
                )
            ],
        ),
        replace=True,
    )
    return 1


__all__ = [
    "get_swarm_session_manager",
    "register_swarm_tool",
    "set_swarm_session_manager",
]
