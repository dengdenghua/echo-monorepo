"""Transcript/report prompt formatting and journal projection helpers for subagent sessions."""

from __future__ import annotations

import hashlib
import json
import logging
import os
import sys
from typing import TYPE_CHECKING, Any

from runtime.execution.subagents._sessions_models import (
    SubagentSession,
    SubagentSessionCheckpoint,
    SubagentSessionTurn,
)

if TYPE_CHECKING:
    import threading

logger = logging.getLogger(__name__)

MAX_TRANSCRIPT_TURNS = 6
MAX_TRANSCRIPT_CHARS = 6000
MAX_REPORTS_PROMPT_CHARS = 4000
# dsh session-reference projection: when enabled, the continuation transcript
# is a byte-bounded current-surface snapshot (exact ``[… omitted N bytes …]``
# notice + retention stats) instead of the per-turn head-truncated markdown.
# Off by default (dsh hosts opt into the session-reference service).
TRANSCRIPT_PROJECTION_ENABLED = os.environ.get("ECHO_SESSION_REFERENCE_BOUNDED", "0") != "0"
MAX_TRANSCRIPT_PROJECTION_BYTES = 16000


def _turn_prefix_digest(turns: list[SubagentSessionTurn]) -> str:
    payload = [
        {
            "prompt": turn.prompt,
            "output": turn.output,
            "success": turn.success,
            "rounds": turn.rounds,
            "error": turn.error,
            "timestamp": turn.timestamp,
        }
        for turn in turns
    ]
    encoded = json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(encoded.encode("utf-8")).hexdigest()


def _checkpoint_is_valid(
    session: SubagentSession,
    checkpoint: SubagentSessionCheckpoint,
) -> bool:
    return (
        0 < checkpoint.through_turn <= len(session.turns)
        and _turn_prefix_digest(session.turns[: checkpoint.through_turn])
        == checkpoint.source_digest
    )


def _summarize_turn_prefix(turns: list[SubagentSessionTurn], max_chars: int) -> str:
    """Deterministic goal/outcome ledger that keeps the first and newest facts."""

    blocks = [
        (
            f"- Turn {index + 1} ({'ok' if turn.success else 'failed'}): "
            f"request={_head_tail_truncate(turn.prompt, 220)!r}; "
            "outcome="
            f"{_head_tail_truncate(turn.output or turn.error or '(no output)', 360)!r}"
        )
        for index, turn in enumerate(turns)
    ]
    if not blocks:
        return "(no completed turns)"
    full = "\n".join(blocks)
    if len(full) <= max_chars:
        return full
    first = blocks[0]
    retained = [first]
    used = len(first)
    omitted = max(0, len(blocks) - 1)
    tail: list[str] = []
    for block in reversed(blocks[1:]):
        notice = f"\n- … {max(0, omitted - len(tail))} intermediate turns omitted …"
        if used + len(notice) + sum(len(item) + 1 for item in tail) + len(block) + 1 > max_chars:
            continue
        tail.append(block)
    tail.reverse()
    omitted = max(0, len(blocks) - len(tail) - 1)
    if omitted:
        retained.append(f"- … {omitted} intermediate turns omitted …")
    retained.extend(tail)
    return "\n".join(retained)[:max_chars]


def _surface_events_for_continuation(session: SubagentSession) -> list[dict[str, Any]]:
    checkpoint = session.checkpoint
    if checkpoint is None or not _checkpoint_is_valid(session, checkpoint):
        return _surface_events_prefer_journal(session)
    checkpoint_event = {
        "type": "user/message",
        "data": {
            "source": {"kind": "plugin", "plugin": "compact"},
            "content": [{"type": "text", "text": checkpoint.summary}],
        },
    }
    recent = SubagentSession(
        session_id=session.session_id,
        agent_id=session.agent_id,
        thread_id=session.thread_id,
        created_at=session.created_at,
        updated_at=session.updated_at,
        owner_actor_id=session.owner_actor_id,
        tenant_id=session.tenant_id,
        turns=session.turns[checkpoint.through_turn :],
    )
    return [checkpoint_event, *_surface_events_from_turns(recent)]


def _surface_events_from_turns(session: SubagentSession) -> list[dict[str, Any]]:
    """Project a subagent session's turns into the dsh surface event shape."""
    events: list[dict[str, Any]] = []
    for turn in session.turns:
        prompt = (turn.prompt or "").strip()
        output = (turn.output or turn.error or "(no output)").strip()
        events.append(
            {
                "type": "user/message",
                "data": {
                    "source": {"kind": "user"},
                    "content": [{"type": "text", "text": prompt}],
                },
            }
        )
        events.append(
            {
                "type": "assistant/message",
                "data": {
                    "message": {"content": [{"type": "text", "text": output}]},
                },
            }
        )
    return events


def _surface_events_prefer_journal(session: SubagentSession) -> list[dict[str, Any]]:
    """Build the dsh surface from the real session journal when it has rows.

    The journal now carries the session's true story (``user/message`` +
    ``sub_text_delta`` rows, section 36/41) — the streamed prose the model
    actually produced, not the coarser Q/A pair. Prefer that as the
    projection source (dsh checkpoint-event posture: feed real session
    journal events to the projection instead of rebuilding from turn
    records); fall back to the turn-store reconstruction when no journal is
    reachable or the journal has no rows for this session (legacy/one-shot).
    """
    journal = _current_journal()
    if journal is not None and _journal_has_session_rows(journal, session.session_id):
        try:
            from runtime.memory.journal.derive import surface_events_from_journal

            events = surface_events_from_journal(
                journal,
                session_id=session.session_id,
                prompts=[(turn.prompt or "").strip() for turn in session.turns],
            )
            if events:
                return events
        except Exception:  # noqa: BLE001 — best-effort, fall back to turns
            logger.debug("journal surface projection failed", exc_info=True)
    return _surface_events_from_turns(session)


def _journal_has_session_rows(journal: Any, session_id: str) -> bool:
    """True when the journal already carries this session's prose lanes.

    Audit P-04: probe only the session's rows (read_by_session) instead of
    scanning the whole journal on every projection.
    """
    try:
        for event in journal.read_by_session(session_id):
            if getattr(event, "event_type", "") in ("user/message", "sub_text_delta"):
                return True
    except Exception:  # noqa: BLE001 — a broken read falls back to turns
        logger.debug("journal session-row scan failed", exc_info=True)
        return False
    return False


def _current_journal() -> Any | None:
    """Best-effort journal bound to the current process session (or None)."""
    try:
        from runtime.platform.process.session import current_session

        sess = current_session()
    except Exception:  # noqa: BLE001 — optional, never breaks transcripts
        return None
    if sess is None:
        return None
    meta = getattr(sess, "metadata", None) or {}
    if not isinstance(meta, dict):
        return None
    journal = meta.get("journal")
    if journal is None:
        try:
            stack = meta.get("stack")
            if stack is not None:
                journal = getattr(stack, "journal", None)
        except (AttributeError, TypeError):  # noqa: BLE001
            journal = None
    return journal


def _truncate(text: str, max_chars: int) -> str:
    text = (text or "").strip()
    if len(text) <= max_chars:
        return text
    return text[: max_chars - 3] + "…"


def _head_tail_truncate(text: str, max_chars: int) -> str:
    """Keep both context provenance at the head and the actual task at the tail."""

    clean = (text or "").strip()
    if len(clean) <= max_chars:
        return clean
    notice = "\n[… earlier prompt middle omitted …]\n"
    available = max(0, max_chars - len(notice))
    head = max(1, available // 3)
    tail = max(1, available - head)
    return clean[:head] + notice + clean[-tail:]


class _SubagentSessionPromptMixin:
    """Prompt, mention-resolution, and continuation-transcript rendering mixin."""

    if TYPE_CHECKING:
        _lock: threading.RLock

        def _reference_records_locked(self, *, scope_thread_id: str | None = None) -> list[Any]: ...

        def surface_events(
            self, session_id: str, *, scope_thread_id: str | None = None
        ) -> list[dict[str, Any]]: ...

    def reports_prompt(self, session: SubagentSession) -> str:
        """Bounded markdown of undelivered reports for the parent's context.

        This is the child→parent lane: a continuable child shares the
        workspace but the parent does not automatically see its transcript,
        so an explicit report is what the parent can actually act on (dsh
        ``report`` tool guidance).
        """
        start = max(0, session.reports_delivered_up_to)
        pending = list(enumerate(session.reports))[start:]
        if not pending:
            return ""
        lines: list[str] = ["## Subagent reports (child → parent)"]
        total = 0
        for index, report in pending:
            block = (
                f"\n### Report #{index + 1} ({report.delivery})\n{_truncate(report.content, 1500)}"
            )
            if total + len(block) > MAX_REPORTS_PROMPT_CHARS:
                break
            lines.append(block)
            total += len(block)
        return "\n".join(lines)

    def resolve_session_mentions(
        self,
        prompt: str,
        *,
        target_id: str,
        max_references: int | None = None,
        strip_mentions: bool = True,
    ) -> Any:
        """Resolve ``@session:<id>`` / ``@subagent:<id>`` mentions in a prompt.

        Thin store adapter over the resolver's host mention wiring: builds
        the candidate record list from the in-memory store and reads each
        referenced session's surface via ``self.surface_events``. Returns
        the resolver's ``PreparedReferencedMessage``; stale / self mentions
        are skipped, read/budget failures raise ``SessionReferenceError``.
        """
        from runtime.execution.tool_engine.session_reference import (
            SessionReferenceResolver,
        )

        with self._lock:
            records = self._reference_records_locked(scope_thread_id=target_id)
        kwargs: dict[str, Any] = {}
        if max_references is not None:
            kwargs["max_references"] = max_references
        resolver = SessionReferenceResolver(**kwargs)

        def _scoped_surface(session_id: str) -> list[dict[str, Any]]:
            return self.surface_events(session_id, scope_thread_id=target_id)

        return resolver.resolve_mentions(
            prompt,
            target_id=target_id,
            read_surface=_scoped_surface,
            sessions=records,
            strip_mentions=strip_mentions,
        )

    def transcript_prompt(
        self,
        session: SubagentSession,
        *,
        bounded: bool | None = None,
        max_projection_bytes: int | None = None,
    ) -> str:
        """Bounded markdown summary of the prior turns for a continuation call.

        ``bounded`` (default: the ``ECHO_SESSION_REFERENCE_BOUNDED`` switch)
        selects the dsh session-reference projection — an exact byte-bounded
        current-surface snapshot with retention stats — over the legacy
        per-turn head truncation.
        """
        if not session.turns:
            return ""
        if bounded is None:
            sessions_mod = sys.modules.get(f"{__package__}.sessions")
            bounded = bool(
                getattr(
                    sessions_mod,
                    "TRANSCRIPT_PROJECTION_ENABLED",
                    TRANSCRIPT_PROJECTION_ENABLED,
                )
            )
        if bounded:
            return self._bounded_transcript_prompt(session, max_projection_bytes)
        checkpoint = session.checkpoint
        checkpoint_valid = checkpoint is not None and _checkpoint_is_valid(session, checkpoint)
        lines: list[str] = ["## Previous turns in this subagent session"]
        total = 0
        start = max(0, len(session.turns) - MAX_TRANSCRIPT_TURNS)
        if checkpoint_valid and checkpoint is not None:
            checkpoint_block = (
                f"\n### Compacted checkpoint (turns 1-{checkpoint.through_turn})\n"
                f"{checkpoint.summary}"
            )
            lines.append(checkpoint_block)
            total += len(checkpoint_block)
            start = checkpoint.through_turn
        blocks: list[str] = []
        for turn in session.turns[start:]:
            block = (
                f"\n### Turn ({'ok' if turn.success else 'failed'})\n"
                f"**User asked**: {_head_tail_truncate(turn.prompt, 300)}\n"
                "**Subagent answered**: "
                f"{_head_tail_truncate(turn.output or turn.error or '(no output)', 700)}"
            )
            blocks.append(block)
        # Keep the newest recent turns when unusually large outputs still
        # exceed the prompt cap. The checkpoint preserves the old objective.
        retained: list[str] = []
        for block in reversed(blocks):
            if total + len(block) > MAX_TRANSCRIPT_CHARS:
                continue
            retained.append(block)
            total += len(block)
        lines.extend(reversed(retained))
        return "\n".join(lines)

    def _bounded_transcript_prompt(
        self,
        session: SubagentSession,
        max_projection_bytes: int | None,
    ) -> str:
        """Byte-bounded session-reference projection of the prior turns."""
        from runtime.execution.tool_engine.session_projection import (
            retain_session_reference,
        )

        checkpoint = session.checkpoint
        checkpoint_valid = checkpoint is not None and _checkpoint_is_valid(session, checkpoint)
        events = (
            _surface_events_for_continuation(session)
            if checkpoint_valid
            else _surface_events_prefer_journal(session)
        )
        result = retain_session_reference(
            events,
            session_id=session.session_id,
            label=f"{session.agent_id or 'subagent'} session",
            max_bytes=max_projection_bytes or MAX_TRANSCRIPT_PROJECTION_BYTES,
        )
        if result is None:
            # Fixed fields cannot fit even at minimum · never emit a partial
            # context (dsh budget contract).
            return (
                "## Referenced session (projected)\n"
                "(conversation exceeds the projection budget; use the report "
                "lane for a bounded summary.)"
            )
        data, stats = result
        lines = [
            "## Referenced session (projected)",
            f"- label: {data.label}",
            f"- session: {data.session_id}",
        ]
        for item in data.conversation:
            role = item.get("role", "")
            text = item.get("text", "")
            lines.append(f"\n**{role}**: {text}")
        if stats.truncated:
            lines.append(
                f"\n_(projected: kept {stats.retained_messages}/"
                f"{stats.original_messages} messages, "
                f"omitted {stats.omitted_bytes} UTF-8 bytes)_"
            )
        if checkpoint_valid and checkpoint is not None:
            lines.append(
                f"\n_(compacted checkpoint through turn {checkpoint.through_turn}; "
                f"{len(session.turns)} raw turns retained for audit)_"
            )
        return "\n".join(lines)
