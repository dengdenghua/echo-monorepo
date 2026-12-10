"""Headless background turn executor and scheduler loop for Agent Automations."""

from __future__ import annotations

import asyncio
import contextlib
import logging
import os
import subprocess
import time
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from uuid import uuid4

from runtime.execution.subagents.worktree_loop import _GIT_HARDENING
from runtime.platform.process.paths import app_paths
from runtime.safety.auth.scope import TenantScope
from runtime.sensing.gateway._fs_router_paths import _assert_within_allowed_roots
from runtime.sensing.gateway.automations_store import AutomationsStore

_LOGGER = logging.getLogger(__name__)


def _git(root: Path, *args: str, timeout: int = 20) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ["git", "-C", str(root), *_GIT_HARDENING, *args],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        env={k: v for k, v in os.environ.items() if not k.startswith("GIT_")},
        timeout=timeout,
        check=False,
    )


def _create_automation_worktree(source_cwd: str) -> tuple[str, str]:
    candidate = _assert_within_allowed_roots(Path(source_cwd).expanduser())
    if not candidate.is_dir():
        raise OSError(f"Working directory does not exist: {candidate}")
    top_res = _git(candidate, "rev-parse", "--show-toplevel")
    if top_res.returncode != 0:
        raise OSError(top_res.stderr.strip() or "Working directory is not a Git repository")
    root = _assert_within_allowed_roots(Path(top_res.stdout.strip()))
    for flag in ("--absolute-git-dir", "--git-common-dir"):
        dir_res = _git(root, "rev-parse", "--path-format=absolute", flag)
        if dir_res.returncode == 0 and dir_res.stdout.strip():
            _assert_within_allowed_roots(Path(dir_res.stdout.strip()))
    commit_res = _git(root, "rev-parse", "--verify", "--end-of-options", "HEAD^{commit}")
    if commit_res.returncode != 0:
        raise OSError(commit_res.stderr.strip() or "Repository has no commits for worktree")
    managed_root = _assert_within_allowed_roots(app_paths().data_dir / "worktrees")
    managed_root.mkdir(parents=True, exist_ok=True)
    token = uuid4().hex[:12]
    dest = managed_root / f"auto-{token}"
    branch = f"echo/auto-{token}"
    add_res = _git(root, "worktree", "add", "-b", branch, str(dest), commit_res.stdout.strip())
    if add_res.returncode != 0:
        raise OSError(add_res.stderr.strip() or "Failed to create automation git worktree")
    return str(dest), branch


def _git_changed_files(worktree_path: str) -> list[str]:
    if not worktree_path:
        return []
    try:
        res = _git(Path(worktree_path), "status", "--porcelain", timeout=5)
    except (OSError, subprocess.SubprocessError):
        return []
    if res.returncode != 0:
        return []
    paths: list[str] = []
    for line in res.stdout.splitlines():
        if len(line) < 4:
            continue
        entry = line[3:].strip()
        if " -> " in entry:
            entry = entry.split(" -> ", 1)[1].strip()
        if entry and entry not in paths:
            paths.append(entry)
        if len(paths) >= 50:
            break
    return paths


class _AutomationTurnEmitter:
    """Headless EventEmitter capturing turn output and declining interactive prompts."""

    def __init__(self, *, actor_id: str | None = None, tenant_id: str | None = None) -> None:
        self._actor_id = actor_id
        self._tenant_id = tenant_id
        self._interrupted_turns: dict[str, str | None] = {}
        self._active_turn_ids: set[str] = set()
        self._deltas: dict[str, list[str]] = {}
        self._completed_texts: list[str] = []
        self.changed_files: list[str] = []
        self.error_message: str | None = None

    @property
    def actor_id(self) -> str | None:
        return self._actor_id

    @property
    def tenant_id(self) -> str | None:
        return self._tenant_id

    def mark_interrupted(self, reason: str = "Cancelled by user") -> None:
        for turn_id in list(self._active_turn_ids) or ["*"]:
            self._interrupted_turns[turn_id] = reason
        self._interrupted_turns["*"] = reason

    async def notify(self, method: str, params: dict[str, Any]) -> None:
        if method == "item/agentMessage/delta":
            item_id = str(params.get("itemId") or "default")
            delta = str(params.get("delta") or "")
            if delta:
                self._deltas.setdefault(item_id, []).append(delta)
            return
        if method != "item/completed":
            return
        item = params.get("item")
        if not isinstance(item, dict):
            return
        item_type = item.get("type")
        if item_type == "agentMessage":
            item_id = str(item.get("id") or "default")
            text = (
                str(item.get("text") or "").strip()
                or "".join(self._deltas.pop(item_id, [])).strip()
            )
            if text:
                self._completed_texts.append(text)
        elif item_type == "fileChange":
            for change in item.get("changes") or []:
                path = str(change.get("path") or "").strip() if isinstance(change, dict) else ""
                if path and path not in self.changed_files:
                    self.changed_files.append(path)
        elif item_type == "error":
            message = str(item.get("message") or "").strip()
            if message:
                self.error_message = message

    async def request_approval(
        self,
        method: str,
        params: dict[str, Any],
        *,
        timeout: float | None = None,
    ) -> dict[str, Any]:
        del method, params, timeout
        return {
            "decision": "decline",
            "reason": "Unattended automation cannot prompt interactively.",
        }

    def is_turn_interrupted(self, turn_id: str) -> bool:
        return turn_id in self._interrupted_turns or "*" in self._interrupted_turns

    def get_interrupt_reason(self, turn_id: str) -> str | None:
        return self._interrupted_turns.get(turn_id) or self._interrupted_turns.get("*")

    def register_turn(self, turn_id: str) -> None:
        self._active_turn_ids.add(turn_id)

    def unregister_turn(self, turn_id: str) -> None:
        self._active_turn_ids.discard(turn_id)

    def final_text(self, turn: Any = None) -> str:
        if self._completed_texts:
            return "\n\n".join(self._completed_texts).strip()
        buffered = ["".join(parts).strip() for parts in self._deltas.values() if parts]
        if any(buffered):
            return "\n\n".join(text for text in buffered if text).strip()
        items = getattr(turn, "items", None) or []
        parts = []
        for item in items:
            if getattr(item, "type", None) == "agentMessage" and getattr(item, "text", None):
                parts.append(str(item.text).strip())
        return "\n\n".join(p for p in parts if p).strip()


class AutomationExecutor:
    """Runs scheduled and manual Agent Automations against RealtimeRuntime."""

    def __init__(
        self,
        store: AutomationsStore,
        runtime_getter: Callable[[], Any],
        *,
        allow_local_workspace_access: bool = True,
        poll_interval_s: float = 20.0,
        worktree_creator: Callable[[str], tuple[str, str]] | None = None,
    ) -> None:
        self._store = store
        self._runtime_getter = runtime_getter
        self._allow_local_workspace_access = bool(allow_local_workspace_access)
        self._poll_interval_s = max(1.0, float(poll_interval_s))
        self._worktree_creator = worktree_creator or _create_automation_worktree
        self._active_runs: dict[str, tuple[asyncio.Task[None], _AutomationTurnEmitter]] = {}
        self._loop_task: asyncio.Task[None] | None = None
        self._stop_event: asyncio.Event | None = None

    async def trigger_run(
        self,
        automation_id: str,
        *,
        trigger: str = "manual",
        scope: TenantScope | None = None,
    ) -> dict[str, Any]:
        automation = self._store.get_automation(
            automation_id,
            scope,
            internal=(trigger == "schedule"),
        )
        if automation is None:
            raise KeyError(automation_id)
        if self._store.has_running_run(automation_id):
            raise RuntimeError("already_running")
        runtime = self._runtime_getter()
        if runtime is None:
            raise RuntimeError("runtime_unavailable")

        worktree_path = ""
        worktree_branch = ""
        source_cwd = str(automation.get("cwd") or "").strip()
        if automation.get("use_worktree") and source_cwd:
            if not self._allow_local_workspace_access:
                raise PermissionError("Worktree automations require local workspace access")
            worktree_path, worktree_branch = await asyncio.to_thread(
                self._worktree_creator, source_cwd
            )

        run_id = f"arun_{uuid4().hex[:12]}"
        thread_id = f"auto-{uuid4().hex[:12]}"
        run_record: dict[str, Any] = {
            "id": run_id,
            "automation_id": automation_id,
            "automation_name": automation.get("name") or "",
            "trigger": trigger,
            "thread_id": thread_id,
            "turn_id": None,
            "status": "running",
            "inbox_state": "unread",
            "execution_engine": automation.get("execution_engine") or "auto",
            "model": automation.get("model") or "",
            "cwd": worktree_path or source_cwd,
            "worktree_path": worktree_path,
            "worktree_branch": worktree_branch,
            "summary": "",
            "changed_files": [],
            "error": None,
            "duration_ms": None,
            "started_at": datetime.now(UTC).isoformat(),
            "finished_at": None,
        }
        for key in ("tenant_id", "owner_actor_id"):
            if automation.get(key):
                run_record[key] = automation[key]

        created = self._store.create_run(run_record)
        emitter = _AutomationTurnEmitter(
            actor_id=automation.get("owner_actor_id") or (scope.actor_id if scope else None),
            tenant_id=automation.get("tenant_id") or (scope.tenant_id if scope else None),
        )
        task = asyncio.create_task(
            self._execute_run(automation, run_record, runtime, emitter),
            name=f"automation-run-{run_id}",
        )
        self._active_runs[run_id] = (task, emitter)

        def _clear_active_run(_t: asyncio.Task[None], rid: str = run_id) -> None:
            self._active_runs.pop(rid, None)

        task.add_done_callback(_clear_active_run)
        return created

    async def _execute_run(
        self,
        automation: dict[str, Any],
        run: dict[str, Any],
        runtime: Any,
        emitter: _AutomationTurnEmitter,
    ) -> None:
        started = time.monotonic()
        params: dict[str, Any] = {
            "threadId": run["thread_id"],
            "input": [{"type": "text", "text": str(automation.get("prompt") or "")}],
            "executionEngine": automation.get("execution_engine") or "auto",
            "approvalPolicy": "on-request",
            "sandboxPolicy": {
                "type": automation.get("sandbox_mode") or "workspaceWrite",
                "networkAccess": False,
            },
        }
        if run.get("cwd"):
            params["cwd"] = run["cwd"]
        if automation.get("model"):
            params["model"] = automation["model"]

        status = "completed"
        error_msg: str | None = None
        turn: Any = None
        try:
            turn = await runtime.start_turn(params, emitter)
            turn_status = str(getattr(turn, "status", "") or "")
            if emitter.is_turn_interrupted(str(getattr(turn, "id", "") or "*")):
                status = "cancelled"
            elif turn_status == "failed" or emitter.error_message:
                status = "failed"
                error_msg = emitter.error_message or "Automation turn failed"
        except asyncio.CancelledError:
            status = "cancelled"
            error_msg = "Automation run cancelled"
        except Exception as exc:  # noqa: BLE001 — isolate background turn failure per run
            _LOGGER.warning("automation run %s failed: %s", run["id"], exc)
            status = "failed"
            error_msg = str(exc) or type(exc).__name__

        changed_files = list(emitter.changed_files)
        if run.get("worktree_path"):
            for path in await asyncio.to_thread(_git_changed_files, str(run["worktree_path"])):
                if path not in changed_files:
                    changed_files.append(path)

        summary = emitter.final_text(turn)
        if not summary and error_msg:
            summary = error_msg
        self._store.update_run(
            run["id"],
            {
                "turn_id": getattr(turn, "id", None),
                "status": status,
                "summary": summary[:8000],
                "changed_files": changed_files,
                "error": error_msg,
                "duration_ms": int((time.monotonic() - started) * 1000),
                "finished_at": datetime.now(UTC).isoformat(),
            },
        )

    async def cancel_run(
        self, run_id: str, scope: TenantScope | None = None
    ) -> dict[str, Any] | None:
        existing = self._store.get_run(run_id, scope)
        if existing is None:
            return None
        active = self._active_runs.get(run_id)
        if active is not None:
            task, emitter = active
            emitter.mark_interrupted("Cancelled by user")
            task.cancel()
        if existing.get("status") == "running":
            return self._store.update_run(
                run_id,
                {
                    "status": "cancelled",
                    "error": "Cancelled by user",
                    "finished_at": datetime.now(UTC).isoformat(),
                },
                scope,
                internal=False,
            )
        return existing

    async def tick_once(self) -> list[dict[str, Any]]:
        triggered: list[dict[str, Any]] = []
        for item in self._store.due_automations():
            auto_id = str(item.get("id") or "")
            if not auto_id:
                continue
            self._store.mark_scheduled_dispatched(auto_id)
            try:
                run = await self.trigger_run(auto_id, trigger="schedule")
                triggered.append(run)
            except (KeyError, RuntimeError, PermissionError, OSError) as exc:
                _LOGGER.warning("scheduled automation %s skipped: %s", auto_id, exc)
        return triggered

    async def _run_loop(self) -> None:
        assert self._stop_event is not None
        while not self._stop_event.is_set():
            try:
                await self.tick_once()
            except Exception as exc:  # noqa: BLE001 — keep scheduler loop alive
                _LOGGER.warning("automation scheduler tick failed: %s", exc)
            try:
                await asyncio.wait_for(self._stop_event.wait(), timeout=self._poll_interval_s)
            except TimeoutError:
                continue

    async def start(self) -> None:
        if self._loop_task is not None and not self._loop_task.done():
            return
        self._stop_event = asyncio.Event()
        self._loop_task = asyncio.create_task(self._run_loop(), name="echo-automations-scheduler")

    async def stop(self) -> None:
        if self._stop_event is not None:
            self._stop_event.set()
        if self._loop_task is not None:
            self._loop_task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self._loop_task
            self._loop_task = None
        for task, emitter in list(self._active_runs.values()):
            emitter.mark_interrupted("Server shutting down")
            task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await task
        self._active_runs.clear()
