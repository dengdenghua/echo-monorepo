"""Tool-lifecycle, file-edit journal, and deliverable mixin for ``_ReactBridgeState``."""

from __future__ import annotations

import asyncio
import contextlib
import logging
import os
from collections.abc import Awaitable, Callable
from typing import TYPE_CHECKING, Any

from runtime.core.cerebrum.deliverable_rendering import finalize_deliverables
from runtime.core.cerebrum.file_edit_journal import (
    FileEditJournal,
    entries_from_file_change_item,
    journal_path_key,
    normalize_journal_path,
    read_text_bounded,
)
from runtime.memory.threads.event_log import EventLog
from runtime.protocol import (
    AgentMessageItem,
    AgentPhaseSnapshot,
    CommandExecutionItem,
    EvidenceReference,
    FileChangeItem,
    FileEditSummary,
    GroundingSource,
    ItemStatus,
    ServerMethod,
    ToolEffectSignal,
    Turn,
    WorkspaceFocus,
)
from runtime.sensing.gateway._event_bridge_tool_items import (
    _append_capped_output,
    _file_change_item_from_tool_evt,
    _tool_done_public_narrative,
    _tool_start_public_narrative,
    _verification_item_from_tool_evt,
)
from runtime.sensing.gateway.realtime_gateway import EventEmitter
from runtime.sensing.gateway.realtime_workbench import (
    _grounding_evidence,
    _phases_from_plan_md,
    _phases_from_todo_preview,
    _tool_evidence,
    _workspace_focus_for_file_change,
    _workspace_focus_for_tool,
)

_logger = logging.getLogger("runtime.sensing.gateway.realtime_event_bridge")

# Upper bound on the remembered produced-file list.  The section itself
# only ever renders ``DEFAULT_LIMIT`` entries; this cap just keeps a
# pathological turn from growing the per-turn bridge state without bound.
_PRODUCED_PATH_CAP = 500

# Re-emit ITEM_STARTED for a live tool-call preview at most once per
# this many accumulated argument chars (dsh ``tool-call-delta`` lane).
_TOOL_CALL_DELTA_EMIT_STRIDE = 64


def _journal_workspace_root(turn: Turn | None) -> str | None:
    """The directory a turn's file edits are resolved against, if known.

    ``execution_workspace_path`` is the only trusted spelling: the supervisor
    stamps it after authenticating the client's workspace, so a journal path
    can never be absolutised against a directory the caller invented.  The raw
    ``params.cwd`` is a fallback for embedding callers (tests, scripts) whose
    turns never went through that stamping -- never a substitute for it.
    """

    if turn is None:
        return None
    trusted = str(getattr(turn, "execution_workspace_path", None) or "").strip()
    if trusted:
        return trusted
    params = getattr(turn, "params", None)
    raw = str(getattr(params, "cwd", None) or "").strip()
    return raw or None


def _journal_read_path(path: Any, root: str | None = None) -> str:
    """Disk path to read a file the journal just wrote.

    ``normalize_journal_path`` produces the canonical ``/``-separated *journal
    key*, which is only sometimes a path the filesystem can open: an absolute
    result is usable as-is (forward slashes resolve fine on Windows), while a
    relative one has to be anchored back onto the workspace root the caller
    normalised against.
    """

    normalized = normalize_journal_path(path)
    if not normalized:
        return ""
    if normalized.startswith(("/", "//")) or os.path.isabs(normalized.replace("/", os.sep)):
        return normalized
    if not root:
        return normalized
    return os.path.join(str(root), *[part for part in normalized.split("/") if part])


async def _guarded_background_write(
    emitter: Any,
    thread_id: str,
    operation: Callable[[], Awaitable[None]],
) -> None:
    """Run one late log projection under the emitter's canonical guard.

    Guard acquisition/probe failures intentionally escape so the owning
    watcher stops forever. Transport or append failures retain the legacy
    best-effort behavior and are suppressed only after authority is held.
    """

    async def _run() -> None:
        with contextlib.suppress(ConnectionError, OSError, RuntimeError, TypeError):
            await operation()

    guard = getattr(emitter, "background_write_guard", None)
    if callable(guard):
        async with guard(thread_id):
            await _run()
        return
    await _run()


class _ReactBridgeToolsMixin:
    """Tool execution, background command tracking, evidence, and deliverable finalization."""

    if TYPE_CHECKING:
        agent_message: AgentMessageItem | None
        commentary_message: AgentMessageItem | None
        tools: dict[str, CommandExecutionItem]
        tool_call_queues: dict[str, list[str]]
        tool_public_narrative_started: dict[str, bool]
        _tool_call_delta_buffers: dict[str, dict[str, str]]
        _tool_call_delta_emitted: dict[str, int]
        phases: list[AgentPhaseSnapshot]
        evidence: list[EvidenceReference]
        produced_paths: list[str]
        file_edit_journal: FileEditJournal
        _deliverable_rewrite: tuple[AgentMessageItem, str] | None
        background_tasks: list[asyncio.Task[None]]
        _on_background_task_start: Callable[[asyncio.Task[None]], None] | None

        @staticmethod
        def _item_payload(turn: Turn, item: Any) -> dict[str, Any]: ...

        def _bind_timeline(self, item: Any, *, phase_id: str | None = None) -> None: ...

        async def _emit_started(
            self,
            turn: Turn,
            log: EventLog,
            emitter: EventEmitter,
            item: Any,
            *,
            durable: bool = False,
        ) -> None: ...

        async def _emit_completed(
            self, turn: Turn, log: EventLog, emitter: EventEmitter, item: Any
        ) -> None: ...

        async def _emit_turn_update(
            self,
            turn: Turn,
            log: EventLog,
            emitter: EventEmitter,
            *,
            workspace_focus: WorkspaceFocus | None = None,
        ) -> None: ...

        async def _emit_file_change_hunks(
            self,
            turn: Turn,
            log: EventLog,
            emitter: EventEmitter,
            item: FileChangeItem,
            *,
            workspace_focus: WorkspaceFocus | None = None,
        ) -> None: ...

        async def append_commentary(
            self,
            turn: Turn,
            log: EventLog,
            emitter: EventEmitter,
            delta: str,
            *,
            start_new_segment: bool = False,
        ) -> None: ...

        async def flush(
            self,
            turn: Turn,
            log: EventLog,
            emitter: EventEmitter,
            *,
            status: ItemStatus = ItemStatus.COMPLETED,
            close_tools: bool = True,
        ) -> None: ...

    async def append_tool_call_delta(
        self,
        turn: Turn,
        log: EventLog,
        emitter: EventEmitter,
        evt: dict[str, Any],
    ) -> None:
        """Merge one raw tool-call fragment into the live preview."""
        call_id = str(evt.get("tool_call_id") or evt.get("id") or "")
        if not call_id:
            return
        buf = self._tool_call_delta_buffers.setdefault(
            call_id,
            {"name": "", "arguments": ""},
        )
        name = str(evt.get("tool_name") or evt.get("name") or "")
        if name:
            buf["name"] = name
        args_delta = str(evt.get("argumentsDelta") or "")
        if args_delta:
            buf["arguments"] += args_delta
        if not buf["name"] and not buf["arguments"]:
            return
        call_key = self._resolve_open_tool_key(call_id)
        item = self.tools.get(call_key) if call_key is not None else None
        if item is None:
            return
        total = len(buf["arguments"])
        emitted = self._tool_call_delta_emitted.get(call_id, 0)
        if emitted > 0 and total - emitted < _TOOL_CALL_DELTA_EMIT_STRIDE:
            return
        preview = item.input_preview if isinstance(item.input_preview, dict) else {}
        item.input_preview = {
            **preview,
            "name": buf["name"],
            "arguments": buf["arguments"],
            "streaming": True,
        }
        self._tool_call_delta_emitted[call_id] = total
        await emitter.notify(
            ServerMethod.ITEM_STARTED,
            self._item_payload(turn, item),
        )

    async def start_tool(
        self,
        turn: Turn,
        log: EventLog,
        emitter: EventEmitter,
        evt: dict[str, Any],
    ) -> None:
        if self.agent_message is not None and str(self.agent_message.text or "").strip():
            self.agent_message.message_kind = "commentary"
        has_open_public_prose = bool(
            (
                self.commentary_message is not None
                and str(self.commentary_message.text or "").strip()
            )
            or (self.agent_message is not None and str(self.agent_message.text or "").strip())
        )
        provider_call_id = str(evt.get("tool_call_id") or "")
        call_id = provider_call_id
        if call_id and call_id in self.tools:
            suffix = 2
            while f"{call_id}#{suffix}" in self.tools:
                suffix += 1
            call_id = f"{call_id}#{suffix}"
        item = CommandExecutionItem(
            command=str(evt.get("tool_name", "tool")),
            input_preview=evt.get("input_preview"),
            **({"id": call_id} if call_id else {}),
        )
        call_key = call_id or item.id
        self.tool_call_queues.setdefault(provider_call_id, []).append(call_key)
        pending_delta = self._tool_call_delta_buffers.get(provider_call_id)
        if pending_delta and (pending_delta["arguments"] or pending_delta["name"]):
            preview = item.input_preview if isinstance(item.input_preview, dict) else {}
            item.input_preview = {
                **preview,
                "name": pending_delta["name"],
                "arguments": pending_delta["arguments"],
            }
            self._tool_call_delta_emitted[provider_call_id] = len(pending_delta["arguments"])
        start_narrative = None if has_open_public_prose else _tool_start_public_narrative(evt)
        self.tool_public_narrative_started[call_key] = bool(start_narrative)
        if start_narrative:
            await self.append_commentary(
                turn,
                log,
                emitter,
                start_narrative,
                start_new_segment=True,
            )
        await self.flush(turn, log, emitter, close_tools=False)
        self._bind_timeline(item)
        self.tools[call_key] = item
        turn.items.append(item)
        await self._emit_started(turn, log, emitter, item, durable=True)
        phases = _phases_from_todo_preview(item.input_preview, active_item_id=item.id)
        if phases is None:
            phases = _phases_from_plan_md(item.input_preview, active_item_id=item.id)
        if phases is not None:
            self.phases = phases
        await self._emit_turn_update(
            turn,
            log,
            emitter,
            workspace_focus=_workspace_focus_for_tool(item),
        )

    def _resolve_open_tool_key(self, provider_call_id: str) -> str | None:
        """Resolve a possibly duplicated/empty provider id to an open item."""

        queue = self.tool_call_queues.get(provider_call_id)
        if queue:
            while queue and queue[0] not in self.tools:
                queue.pop(0)
            if queue:
                return queue[0]
            self.tool_call_queues.pop(provider_call_id, None)
        if provider_call_id in self.tools:
            return provider_call_id
        return None

    def _consume_tool_alias(self, provider_call_id: str, call_key: str) -> None:
        queue = self.tool_call_queues.get(provider_call_id)
        if not queue:
            return
        with contextlib.suppress(ValueError):
            queue.remove(call_key)
        if not queue:
            self.tool_call_queues.pop(provider_call_id, None)

    async def append_tool_output(
        self,
        turn: Turn,
        log: EventLog,
        emitter: EventEmitter,
        evt: dict[str, Any],
    ) -> None:
        call_id = str(evt.get("tool_call_id") or "")
        call_key = self._resolve_open_tool_key(call_id)
        item = self.tools.get(call_key) if call_key is not None else None
        delta = evt.get("delta")
        if item is None or not isinstance(delta, str) or not delta:
            return
        item.aggregated_output = _append_capped_output(item.aggregated_output or "", delta)
        logged = log.item_delta(turn.thread_id, turn.id, item.id, "commandOutput", delta)
        await emitter.notify(
            ServerMethod.ITEM_COMMAND_OUTPUT_DELTA,
            {
                "threadId": turn.thread_id,
                "turnId": turn.id,
                "itemId": item.id,
                "delta": delta,
                "eventId": logged.event_id,
            },
        )

    async def track_background_tool(
        self,
        turn: Turn,
        log: EventLog,
        emitter: EventEmitter,
        evt: dict[str, Any],
    ) -> None:
        call_id = str(evt.get("tool_call_id") or "")
        task_id = str(evt.get("task_id") or "")
        call_key = self._resolve_open_tool_key(call_id)
        item = self.tools.get(call_key) if call_key is not None else None
        if item is None or not task_id:
            return

        preview = item.input_preview if isinstance(item.input_preview, dict) else {}
        snapshot = evt.get("snapshot")
        if not isinstance(snapshot, dict):
            snapshot = {}
        item.input_preview = {
            **preview,
            "background": True,
            "task_id": task_id,
            "status": "running",
            "argv": snapshot.get("argv"),
            "cwd": snapshot.get("cwd") or item.cwd,
        }
        item.process_id = task_id
        await emitter.notify(
            ServerMethod.ITEM_STARTED,
            self._item_payload(turn, item),
        )
        with contextlib.suppress(ConnectionError, OSError, RuntimeError, TypeError):
            await self.append_tool_output(
                turn,
                log,
                emitter,
                {
                    "tool_call_id": call_id,
                    "delta": f"background process started: {task_id}\n",
                },
            )

        async def _watch_background() -> None:
            last_stdout = ""
            last_stderr = ""
            try:
                from runtime.execution.suckers.write_skills import (
                    _kill_background_exec,
                    _read_background_output,
                )

                while True:
                    if emitter.is_turn_interrupted(turn.id):
                        snap = _kill_background_exec(task_id=task_id)
                    else:
                        snap = _read_background_output(task_id=task_id)
                    if not isinstance(snap, dict):
                        snap = {"status": "failed", "error": "invalid background snapshot"}

                    stdout = str(snap.get("stdout") or "")
                    stderr = str(snap.get("stderr") or "")
                    delta = ""
                    if len(stdout) > len(last_stdout):
                        delta += stdout[len(last_stdout) :]
                    if len(stderr) > len(last_stderr):
                        stderr_delta = stderr[len(last_stderr) :]
                        delta += stderr_delta if not delta else "\n[stderr]\n" + stderr_delta
                    last_stdout = stdout
                    last_stderr = stderr
                    if delta:

                        async def _append_delta(delta: str = delta) -> None:
                            await self.append_tool_output(
                                turn,
                                log,
                                emitter,
                                {"tool_call_id": call_id, "delta": delta},
                            )

                        await _guarded_background_write(
                            emitter,
                            turn.thread_id,
                            _append_delta,
                        )

                    status = str(snap.get("status") or "")
                    if status != "running":
                        if status == "cancelled":
                            end_status = "cancelled"
                        elif status == "completed":
                            end_status = "success"
                        else:
                            end_status = "error"

                        async def _complete(end_status: str = end_status) -> None:
                            await self.complete_tool(
                                turn,
                                log,
                                emitter,
                                {
                                    "tool_call_id": call_id,
                                    "tool_name": evt.get("tool_name") or item.command,
                                    "status": end_status,
                                    "output_preview": "",
                                    "duration_ms": evt.get("duration_ms"),
                                },
                            )

                        await _guarded_background_write(
                            emitter,
                            turn.thread_id,
                            _complete,
                        )
                        return
                    await asyncio.sleep(0.5)
            except Exception:  # noqa: BLE001
                with contextlib.suppress(Exception):
                    from runtime.execution.suckers.write_skills import (
                        _kill_background_exec,
                    )

                    _kill_background_exec(task_id=task_id)
                _logger.debug("background command watcher failed", exc_info=True)

        _bg_task = asyncio.create_task(_watch_background())
        with contextlib.suppress(Exception):
            _bg_task.set_name(f"echo-background:{str(item.command or '')[:200]}")
        self.background_tasks.append(_bg_task)
        if self._on_background_task_start is not None:
            with contextlib.suppress(Exception):
                self._on_background_task_start(_bg_task)

    async def complete_tool(
        self,
        turn: Turn,
        log: EventLog,
        emitter: EventEmitter,
        evt: dict[str, Any],
    ) -> None:
        call_id = str(evt.get("tool_call_id") or "")
        call_key = self._resolve_open_tool_key(call_id)
        item = self.tools.pop(call_key, None) if call_key is not None else None
        if item is None:
            return
        assert call_key is not None
        self._consume_tool_alias(call_id, call_key)
        self._tool_call_delta_buffers.pop(call_id, None)
        self._tool_call_delta_emitted.pop(call_id, None)
        emitted_start_narrative = self.tool_public_narrative_started.pop(call_key, False)
        status = evt.get("status", "success")
        if status == "rejected":
            item.status = ItemStatus.DECLINED
        elif status == "cancelled":
            item.status = ItemStatus.INTERRUPTED
        elif status == "error":
            item.status = ItemStatus.FAILED
        else:
            item.status = ItemStatus.COMPLETED
        if isinstance(evt.get("output_preview"), str) and not item.aggregated_output:
            item.aggregated_output = _append_capped_output("", evt["output_preview"])
        effect_receipt = evt.get("effect_receipt")
        if isinstance(effect_receipt, dict):
            with contextlib.suppress(TypeError, ValueError):
                item.effect_receipt = ToolEffectSignal.model_validate(effect_receipt)
        await self._emit_completed(turn, log, emitter, item)
        if item.status == ItemStatus.COMPLETED:
            structured_evidence: list[EvidenceReference] = []
            raw_evidence = evt.get("evidence")
            if isinstance(raw_evidence, list):
                for index, raw in enumerate(raw_evidence):
                    if not isinstance(raw, dict):
                        continue
                    payload = {
                        **raw,
                        "id": raw.get("id") or f"tool:{item.id}:{index}",
                        "sourceItemId": item.id,
                        "phaseId": item.phase_id,
                    }
                    with contextlib.suppress(TypeError, ValueError):
                        structured_evidence.append(EvidenceReference.model_validate(payload))
            self._record_evidence(
                structured_evidence or _tool_evidence(item, phase_id=item.phase_id)
            )
            related_change_item_ids: list[str] = []
            related_files: list[str] = []
            file_item = _file_change_item_from_tool_evt(evt)
            if file_item is not None:
                self._bind_timeline(file_item)
                related_change_item_ids.append(file_item.id)
                related_files = [change.path for change in file_item.changes]
                self._record_produced_paths(related_files)
                self._record_file_edits(file_item, turn)
                turn.items.append(file_item)
                started_file_item = FileChangeItem(
                    id=file_item.id,
                    changes=[],
                    grant_root=file_item.grant_root,
                    timeline_sequence=file_item.timeline_sequence,
                    parent_item_id=file_item.parent_item_id,
                    phase_id=file_item.phase_id,
                )
                await self._emit_started(turn, log, emitter, started_file_item)
                file_focus = _workspace_focus_for_file_change(file_item)
                await self._emit_turn_update(
                    turn,
                    log,
                    emitter,
                    workspace_focus=file_focus,
                )
                await self._emit_file_change_hunks(
                    turn,
                    log,
                    emitter,
                    file_item,
                    workspace_focus=file_focus,
                )
                file_item.status = ItemStatus.COMPLETED
                await self._emit_completed(turn, log, emitter, file_item)
                self._record_evidence(
                    [
                        EvidenceReference(
                            id=f"change:{file_item.id}:{path}",
                            kind="file",
                            title=path.replace("\\", "/").rsplit("/", 1)[-1],
                            uri=path,
                            status="passed",
                            origin="tool",
                            source_item_id=file_item.id,
                            phase_id=file_item.phase_id,
                        )
                        for path in related_files
                    ]
                )

            verification_item = _verification_item_from_tool_evt(
                item,
                evt,
                related_change_item_ids=related_change_item_ids,
                related_files=related_files,
            )
            if verification_item is not None:
                self._bind_timeline(verification_item)
                turn.items.append(verification_item)
                await self._emit_started(turn, log, emitter, verification_item)
                await self._emit_completed(turn, log, emitter, verification_item)
                self._record_verification_evidence(verification_item)
        else:
            verification_item = _verification_item_from_tool_evt(
                item,
                evt,
                related_change_item_ids=[],
                related_files=[],
            )
            if verification_item is not None:
                self._bind_timeline(verification_item)
                turn.items.append(verification_item)
                await self._emit_started(turn, log, emitter, verification_item)
                await self._emit_completed(turn, log, emitter, verification_item)
                self._record_verification_evidence(verification_item)
        if emitted_start_narrative:
            done_narrative = _tool_done_public_narrative(evt)
            if done_narrative:
                await self.append_commentary(
                    turn,
                    log,
                    emitter,
                    done_narrative,
                    start_new_segment=True,
                )
        await self._emit_turn_update(
            turn,
            log,
            emitter,
            workspace_focus=turn.workspace_focus,
        )

    async def update_grounding_evidence(
        self,
        turn: Turn,
        log: EventLog,
        emitter: EventEmitter,
        sources: list[GroundingSource],
    ) -> None:
        self._record_evidence(_grounding_evidence(sources))
        await self._emit_turn_update(
            turn,
            log,
            emitter,
            workspace_focus=turn.workspace_focus,
        )

    def _record_verification_evidence(self, item: Any) -> None:
        status = "passed" if item.status == ItemStatus.COMPLETED else "failed"
        title = item.summary or item.command
        self._record_evidence(
            [
                EvidenceReference(
                    id=f"verification:{item.id}",
                    kind="verification",
                    title=title,
                    status=status,
                    origin="verification",
                    source_item_id=item.id,
                    phase_id=item.phase_id,
                    detail=item.command if title != item.command else None,
                )
            ]
        )

    def _record_evidence(self, evidence: list[EvidenceReference]) -> None:
        by_id = {item.id: item for item in self.evidence}
        for item in evidence:
            by_id[item.id] = item
        self.evidence = list(by_id.values())[-200:]

    def _record_produced_paths(self, paths: list[str]) -> None:
        """Remember files this turn really wrote, in first-touch order."""

        if len(self.produced_paths) >= _PRODUCED_PATH_CAP:
            return
        for path in paths:
            entry = str(path or "").strip()
            if entry:
                self.produced_paths.append(entry)
        del self.produced_paths[_PRODUCED_PATH_CAP:]

    def _record_file_edits(self, file_item: FileChangeItem, turn: Turn | None) -> None:
        """Fold one write tool call into the turn's file-edit journal (P1-15)."""

        root = _journal_workspace_root(turn) or getattr(file_item, "grant_root", None)
        contents: dict[str, str | None] = {}
        for change in file_item.changes:
            if change.op == "delete":
                continue
            normalized = normalize_journal_path(change.path, root=root)
            if not normalized:
                continue
            key = journal_path_key(normalized)
            if key in contents:
                continue
            contents[key] = read_text_bounded(_journal_read_path(change.path, root))
        self.file_edit_journal.record_all(
            entries_from_file_change_item(file_item, contents=contents, root=root)
        )

    def _sync_turn_file_edits(self, turn: Turn) -> None:
        """Publish the merged file-edit view onto the turn frame."""

        if not self.file_edit_journal:
            return
        with contextlib.suppress(TypeError, ValueError):
            turn.file_edits = [
                FileEditSummary.model_validate(summary)
                for summary in self.file_edit_journal.to_summaries()
            ]

    def _finalize_agent_message_deliverables(self, status: ItemStatus) -> None:
        """Give the final answer its code-generated ``## 交付文件`` section."""

        message = self.agent_message
        if message is None or status != ItemStatus.COMPLETED:
            return
        if str(getattr(message, "message_kind", "answer") or "answer") != "answer":
            return
        if not self.produced_paths:
            return
        original = str(message.text or "")
        finalized = finalize_deliverables(original, self.produced_paths)
        if finalized == original:
            return
        message.text = finalized
        self._deliverable_rewrite = (message, original)

    async def _revert_finalized_deliverables(
        self,
        turn: Turn,
        log: EventLog,
        emitter: EventEmitter,
    ) -> None:
        """Put an already-published answer back to the text the model wrote."""

        rewrite = self._deliverable_rewrite
        if rewrite is None:
            return
        self._deliverable_rewrite = None
        message, original = rewrite
        if str(message.text or "") == original:
            return
        message.text = original
        await self._emit_completed(turn, log, emitter, message)
