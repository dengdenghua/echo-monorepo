"""Thread maintenance operations for the realtime runtime.

Split out of ``realtime_cerebrum.py``: post-turn / manual thread
compaction (durable ``turn_compacted`` events plus the per-thread lock
that serializes them) and per-hunk accept/reject decisions on
``FileChange`` items.

Every function takes the owning ``CerebrumRuntime`` as its first
argument; cross-method calls go through the runtime so subclass
overrides keep working.
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
from pathlib import Path
from typing import TYPE_CHECKING, Any

from runtime.memory.threads.event_log import EventLog
from runtime.protocol import JsonRpcErrorCode, ServerMethod
from runtime.sensing.gateway.realtime_gateway import EventEmitter, _RpcError

if TYPE_CHECKING:
    from runtime.sensing.gateway.realtime_cerebrum import CerebrumRuntime

_logger = logging.getLogger(__name__)


def _engine_owns_summary(turns: list[Any]) -> bool:
    """Use the last actual execution receipt, never a UI engine preference."""
    for turn in reversed(turns):
        engine = getattr(turn, "execution_engine", None)
        if engine:
            return engine in {"codex", "opencode", "codebuddy", "antigravity", "dsh", "acp"}
    return False


def _active_thread_model(turns: list[Any]) -> str | None:
    """Resolve the active non-auto model id from the latest turn receipt."""
    for turn in reversed(turns):
        exec_model = getattr(turn, "execution_model", None)
        if isinstance(exec_model, dict):
            model = exec_model.get("model")
            if isinstance(model, str) and model.strip() and model.strip().lower() != "auto":
                return model.strip()
        model = getattr(turn, "model", None)
        if isinstance(model, str) and model.strip() and model.strip().lower() != "auto":
            return model.strip()
    return None


def _scope_policy_for_turns(policy: Any, turns: list[Any]) -> tuple[Any, int | None, int | None]:
    from runtime.memory.threads.compaction import (
        compaction_thresholds_for_model,
        policy_for_model,
        resolve_model_context_window,
    )

    active_model = _active_thread_model(turns)
    scoped = policy_for_model(policy, active_model)
    if resolve_model_context_window(active_model) is not None:
        th = compaction_thresholds_for_model(active_model)
        return scoped, th.keep_recent_token_budget, th.keep_recent_min
    return scoped, None, None


def _bind_compaction_summariser(
    runtime: CerebrumRuntime,
    turns: list[Any],
    policy: Any,
    *,
    focus: str | None = None,
) -> Any:
    if (
        runtime._summary_router is not None
        and policy.custom_summariser is None
        and not _engine_owns_summary(turns)
    ):
        from dataclasses import replace

        from runtime.memory.threads.compaction import _default_summariser
        from runtime.memory.threads.llm_summariser import make_llm_summariser

        return replace(
            policy,
            custom_summariser=make_llm_summariser(
                runtime._summary_router,
                fallback=_default_summariser,
                focus=focus,
            ),
        )
    return policy


async def _emit_compaction_events(
    emitter: EventEmitter,
    thread_id: str,
    result: Any,
    event_id: str,
    *,
    before_tokens: int,
    after_tokens: int,
) -> None:
    superseded_ids = list(result.superseded_ids)
    await emitter.notify(
        ServerMethod.TURN_COMPACTED,
        {
            "threadId": thread_id,
            "supersededTurnIds": superseded_ids,
            "supersededCount": len(superseded_ids),
            "beforeTokens": before_tokens,
            "afterTokens": after_tokens,
            "summaryTurn": result.summary_turn.model_dump(by_alias=True, mode="json"),
            "eventId": event_id,
        },
    )
    await emitter.notify(
        ServerMethod.THREAD_STATUS_CHANGED,
        {
            "threadId": thread_id,
            "status": {
                "type": "compacted",
                "supersededTurnIds": superseded_ids,
                "supersededCount": len(superseded_ids),
                "summaryTurnId": result.summary_turn.id,
                "beforeTokens": before_tokens,
                "afterTokens": after_tokens,
            },
        },
    )


async def _maybe_compact(
    runtime: CerebrumRuntime,
    thread_id: str,
    log: EventLog,
    emitter: EventEmitter,
) -> None:
    async with runtime._compaction_locks.hold(thread_id):
        await runtime._maybe_compact_locked(thread_id, log, emitter)


async def _maybe_compact_locked(
    runtime: CerebrumRuntime,
    thread_id: str,
    log: EventLog,
    emitter: EventEmitter,
) -> None:
    """After a turn completes, check whether the thread warrants
    compaction. If yes, build a summary (possibly via LLM, off the
    event loop) and append a ``turn_compacted`` event.

    Failure is swallowed: a failed compaction must never break the
    turn that just succeeded. The runtime will try again next
    turn, and in the meantime the extra turn stays live context.
    """
    if runtime._compaction_policy is None:
        return
    from dataclasses import replace

    from runtime.memory.threads.compaction import (
        CompactionPolicy,
        compact,
        estimate_turns_tokens,
        resolve_dynamic_keep_recent,
        should_compact,
    )

    policy: CompactionPolicy = runtime._compaction_policy
    # Replay walks the JSONL once; acceptable cost after a turn.
    try:
        turns = log.replay()
    except (OSError, ValueError, TypeError):
        _logger.exception("compaction: replay failed")
        return
    scoped_policy, keep_budget, keep_min = _scope_policy_for_turns(policy, turns)
    dynamic_keep = resolve_dynamic_keep_recent(
        turns,
        scoped_policy,
        keep_recent_budget_tokens=keep_budget,
        min_keep_override=keep_min,
    )
    if dynamic_keep != scoped_policy.keep_recent:
        scoped_policy = replace(scoped_policy, keep_recent=dynamic_keep)
    if not should_compact(turns, scoped_policy):
        return
    before_tokens = estimate_turns_tokens(turns)

    def do_compact() -> Any:
        # Bind LLM summariser at call time so a freshly-swapped
        # router is picked up without rebuilding the runtime.
        effective = _bind_compaction_summariser(runtime, turns, scoped_policy)
        return compact(thread_id, turns, effective)

    try:
        result = await asyncio.to_thread(do_compact)
    except (OSError, ValueError, TypeError):
        _logger.exception("compaction: summariser failed")
        return
    if result is None:
        return
    try:
        logged = log.turn_compacted(thread_id, result.summary_turn, result.superseded_ids)
    except (OSError, ValueError, TypeError):
        _logger.exception("compaction: failed to persist turn_compacted")
        return
    kept = turns[len(result.superseded_ids) :]
    after_tokens = estimate_turns_tokens([result.summary_turn, *kept])
    try:
        await _emit_compaction_events(
            emitter,
            thread_id,
            result,
            logged.event_id,
            before_tokens=before_tokens,
            after_tokens=after_tokens,
        )
    except (ConnectionError, OSError, RuntimeError, TypeError):
        # The compaction is durable on disk already; a failed
        # notification is recoverable via ``thread/resume``.
        _logger.debug("compaction: notify failed", exc_info=True)


async def compact_thread(
    runtime: CerebrumRuntime,
    thread_id: str,
    emitter: EventEmitter | None = None,
    *,
    force: bool = False,
    focus: str | None = None,
) -> dict[str, Any]:
    """Manually compact a thread using the same durable event-log path
    as automatic compaction.

    Conservative by default on low-token short threads (<= ``keep_recent``
    turns), while allowing dynamic shrinking when ``force=True`` or when
    estimated token volume reaches >= 50% of ``trigger_tokens``.
    """
    if runtime._compaction_policy is None:
        return {"threadId": thread_id, "compacted": False, "reason": "disabled"}

    from dataclasses import replace

    from runtime.memory.threads.compaction import (
        CompactionPolicy,
        compact,
        estimate_turns_tokens,
        resolve_dynamic_keep_recent,
    )

    log = runtime._log_for(thread_id)
    async with runtime._compaction_locks.hold(thread_id):
        turns = log.replay()
        policy: CompactionPolicy = runtime._compaction_policy
        scoped_policy, keep_budget, keep_min = _scope_policy_for_turns(policy, turns)
        before_tokens = estimate_turns_tokens(turns)
        high_volume = (
            scoped_policy.trigger_tokens is not None
            and before_tokens >= int(scoped_policy.trigger_tokens * 0.5)
        )
        allow_short = force or high_volume
        if len(turns) <= 1 or (len(turns) <= scoped_policy.keep_recent and not allow_short):
            return {
                "threadId": thread_id,
                "compacted": False,
                "reason": "below_keep_recent",
                "turnCount": len(turns),
                "keepRecent": scoped_policy.keep_recent,
            }

        dynamic_keep = resolve_dynamic_keep_recent(
            turns,
            scoped_policy,
            force=allow_short,
            keep_recent_budget_tokens=keep_budget,
            min_keep_override=keep_min,
        )
        effective = replace(
            scoped_policy,
            keep_recent=dynamic_keep,
            trigger_at=dynamic_keep + 1,
        )
        effective = _bind_compaction_summariser(runtime, turns, effective, focus=focus)

        result = await asyncio.to_thread(compact, thread_id, turns, effective)
        if result is None:
            return {"threadId": thread_id, "compacted": False, "reason": "no_stale_turns"}

        logged = log.turn_compacted(thread_id, result.summary_turn, result.superseded_ids)
        kept = turns[len(result.superseded_ids) :]
        after_tokens = estimate_turns_tokens([result.summary_turn, *kept])

    if emitter is not None:
        with contextlib.suppress(Exception):
            await _emit_compaction_events(
                emitter,
                thread_id,
                result,
                logged.event_id,
                before_tokens=before_tokens,
                after_tokens=after_tokens,
            )
    return {
        "threadId": thread_id,
        "compacted": True,
        "supersededTurnIds": list(result.superseded_ids),
        "supersededCount": len(result.superseded_ids),
        "summaryTurnId": result.summary_turn.id,
        "beforeTokens": before_tokens,
        "afterTokens": after_tokens,
    }


async def _handle_hunk_decide(
    runtime: CerebrumRuntime,
    params: dict[str, Any],
    emitter: EventEmitter,
) -> dict[str, Any]:
    thread_id = params.get("threadId")
    if isinstance(thread_id, str):
        thread_id = runtime._require_thread_id(thread_id)
        async with runtime._compaction_locks.hold(thread_id):
            return await _handle_hunk_decide_locked(runtime, params, emitter)
    return await _handle_hunk_decide_locked(runtime, params, emitter)


async def _handle_hunk_decide_locked(
    runtime: CerebrumRuntime,
    params: dict[str, Any],
    emitter: EventEmitter,
) -> dict[str, Any]:
    """Reject (revert) or accept a single hunk after a FileChange item.

    ``rejected`` reverse-applies just that hunk's diff against the
    current file content; ``accepted`` is informational — the file
    already contains the patched version. The decision is broadcast
    as ``item/fileChange/hunkDecision`` so other connected clients
    update their UI state.
    """
    path_value = params.get("path")
    decision = params.get("decision")
    diff_text = params.get("diff")
    thread_id_value = params.get("threadId")
    thread_id = (
        runtime._require_thread_id(thread_id_value) if isinstance(thread_id_value, str) else None
    )
    turn_id = params.get("turnId")
    item_id = params.get("itemId")
    hunk_id = params.get("hunkId")
    if not isinstance(path_value, str) or not path_value.strip():
        raise _RpcError(JsonRpcErrorCode.INVALID_PARAMS, "path is required")
    if decision not in ("accepted", "rejected"):
        raise _RpcError(
            JsonRpcErrorCode.INVALID_PARAMS,
            "decision must be 'accepted' or 'rejected'",
        )

    if decision == "rejected" and thread_id is None:
        raise _RpcError(JsonRpcErrorCode.INVALID_PARAMS, "threadId required")
    if thread_id is not None:
        runtime._require_thread_owner(
            runtime._log_for(thread_id), getattr(emitter, "actor_id", None)
        )
        file_path = runtime._resolve_hunk_path(thread_id, path_value)
    else:
        from pathlib import Path

        file_path = Path(path_value)
    reverted_bytes = 0
    if decision == "accepted" and thread_id is not None:
        if not isinstance(turn_id, str) or not isinstance(item_id, str):
            raise _RpcError(
                JsonRpcErrorCode.INVALID_PARAMS, "threadId, turnId and itemId are required"
            )
        from runtime.protocol.items import FileChangeItem

        log = runtime._log_for(thread_id)
        recorded = next(
            (
                item
                for turn in log.replay()
                if turn.id == turn_id
                for item in turn.items
                if item.id == item_id and isinstance(item, FileChangeItem)
            ),
            None,
        )
        if recorded is None:
            raise _RpcError(JsonRpcErrorCode.INVALID_PARAMS, "recorded file change is required")
        hunk = next(
            (
                hunk
                for change in recorded.changes
                if runtime._resolve_hunk_path(thread_id, change.path) == file_path
                for hunk in change.hunks
                if hunk.id == hunk_id
            ),
            None,
        )
        if hunk is None:
            raise _RpcError(JsonRpcErrorCode.INVALID_PARAMS, "recorded hunk is required")
        if hunk.decision == "rejected":
            raise _RpcError(
                JsonRpcErrorCode.INVALID_PARAMS,
                "a reverted hunk cannot be accepted without a new edit",
            )
        hunk.decision = "accepted"
        log.item_completed(thread_id, turn_id, recorded, durable=True)
    if decision == "rejected":
        if thread_id is None or not isinstance(turn_id, str) or not isinstance(item_id, str):
            raise _RpcError(
                JsonRpcErrorCode.INVALID_PARAMS, "threadId, turnId and itemId are required"
            )
        if not isinstance(diff_text, str) or not diff_text.strip():
            raise _RpcError(
                JsonRpcErrorCode.INVALID_PARAMS,
                "diff is required to reject a hunk",
            )
        from runtime.protocol.items import FileChangeItem, diff_is_truncated

        log = runtime._log_for(thread_id)
        captured = log.snapshot()
        if any(
            event.event == "thread_started" and turn_id in event.payload.get("forkedTurnIds", [])
            for _, event in captured.events
        ):
            raise _RpcError(
                JsonRpcErrorCode.INVALID_PARAMS,
                "inherited changes must be reverted in the original thread",
            )
        recorded = next(
            (
                item
                for turn in captured.replay()
                if turn.id == turn_id
                for item in turn.items
                if item.id == item_id and isinstance(item, FileChangeItem)
            ),
            None,
        )
        if recorded is None:
            raise _RpcError(JsonRpcErrorCode.INVALID_PARAMS, "recorded file change is required")
        change = next(
            (
                change
                for change in recorded.changes
                if runtime._resolve_hunk_path(thread_id, change.path) == file_path
            ),
            None,
        )
        hunk = next((h for h in change.hunks if h.id == hunk_id), None) if change else None
        if change is not None and change.hunks and hunk is None:
            raise _RpcError(JsonRpcErrorCode.INVALID_PARAMS, "recorded hunk is required")
        if change is None or change.diff_truncated or diff_is_truncated(change.diff):
            raise _RpcError(
                JsonRpcErrorCode.INVALID_PARAMS,
                "verified complete file-change evidence is required",
            )
        expected = change.diff
        if hunk is not None:
            # File headers do not affect application, but the hunk coordinates
            # and body must come from recorded execution, not client input.
            expected = f"@@ -{hunk.old_start},{hunk.old_lines} +{hunk.new_start},{hunk.new_lines} @@\n{hunk.body}"
            supplied = diff_text[diff_text.find("@@ ") :] if "@@ " in diff_text else ""
        else:
            supplied = diff_text
        if not expected or supplied.strip() != expected.strip():
            raise _RpcError(
                JsonRpcErrorCode.INVALID_PARAMS, "diff does not match recorded execution"
            )
        if hunk is not None and hunk.decision == "rejected":
            return {"decision": "rejected", "path": str(file_path), "bytes": 0}
        from runtime.sensing.gateway.fs_router import (
            _DiffApplyConflict,
            _DiffFormatError,
            _reverse_unified_diff,
        )

        try:
            current = file_path.read_text(encoding="utf-8") if file_path.exists() else ""
            reverted = _reverse_unified_diff(current, diff_text)
        except _DiffFormatError as exc:
            raise _RpcError(JsonRpcErrorCode.INVALID_PARAMS, str(exc)) from exc
        except _DiffApplyConflict as exc:
            raise _RpcError(
                JsonRpcErrorCode.APPROVAL_DENIED,
                f"hunk no longer applies cleanly: {exc}",
            ) from exc
        except OSError as exc:
            raise _RpcError(JsonRpcErrorCode.INTERNAL_ERROR, f"read failed: {exc}") from exc
        try:
            file_path.parent.mkdir(parents=True, exist_ok=True)
            file_path.write_text(reverted, encoding="utf-8")
            reverted_bytes = len(reverted.encode("utf-8"))
        except OSError as exc:
            raise _RpcError(JsonRpcErrorCode.INTERNAL_ERROR, f"write failed: {exc}") from exc
        if hunk is not None:
            hunk.decision = "rejected"
            log.item_completed(thread_id, turn_id, recorded, durable=True)

    await emitter.notify(
        ServerMethod.ITEM_FILE_CHANGE_HUNK_DECISION,
        {
            "threadId": thread_id,
            "turnId": turn_id,
            "itemId": item_id,
            "hunkId": hunk_id,
            "decision": decision,
            "path": str(file_path),
        },
    )
    return {
        "decision": decision,
        "path": str(file_path),
        "bytes": reverted_bytes,
    }


def _resolve_hunk_path(runtime: CerebrumRuntime, thread_id: str, path_value: str) -> Path:
    raw = Path(path_value).expanduser()
    if runtime._workspaces is None:
        return raw
    workspace_root = runtime._workspaces.layout(thread_id).root.resolve()
    candidate = raw if raw.is_absolute() else workspace_root / raw
    try:
        resolved = candidate.resolve(strict=False)
        # Reject symlinks that escape the workspace — a symlink
        # inside the tree can point outside, and relative_to alone
        # does not catch this because it operates on the
        # already-resolved path.
        if resolved.is_symlink():
            link_target = resolved.resolve()
            link_target.relative_to(workspace_root)
        resolved.relative_to(workspace_root)
    except (OSError, ValueError) as exc:
        raise _RpcError(
            JsonRpcErrorCode.INVALID_PARAMS,
            "path must stay within the thread workspace",
        ) from exc
    return resolved


# ── Drivers ───────────────────────────────────────────────
# Bodies live in ``realtime_react_stream`` / ``realtime_team_stream``;
# these thin methods keep the original call surface (and subclass
# override points) stable.
