"""Realtime turn ↔ legacy conversation history adapters.

Split out of ``realtime_cerebrum.py``: flatten a realtime ``Turn[]``
snapshot into the legacy ``AgentThreadState`` triple for the sidebar's
thread store, and into OpenAI-style chat history for
``stream_react_loop`` follow-up turns.
"""

from __future__ import annotations

import difflib
from typing import Any

from runtime.protocol import Turn, TurnStatus


def _json_safe(value: Any) -> Any:
    """Recursively normalise objects into JSON-serialisable plain data.

    The legacy ``ThreadStateStore`` snapshot is written with
    ``json.dumps`` (no ``default=`` hook), so any pydantic model or
    other non-JSON object nested inside a flattened message (e.g.
    ``FileChange`` under ``tool_calls[].args.changes``) would raise
    ``TypeError`` and silently abort the turn-state write. Converting
    here keeps the snapshot writer robust without changing its wire
    contract.
    """
    if value is None or isinstance(value, (str, int, float, bool)):
        return value
    if hasattr(value, "model_dump"):
        try:
            return _json_safe(value.model_dump(by_alias=True, mode="json"))
        except Exception:  # noqa: BLE001 - best-effort flatten
            try:
                return _json_safe(value.model_dump())
            except Exception:  # noqa: BLE001
                return repr(value)
    if isinstance(value, dict):
        return {str(k): _json_safe(v) for k, v in value.items()}
    if isinstance(value, (list, tuple, set)):
        return [_json_safe(v) for v in value]
    # datetime / Enum / any remaining non-JSON leaf: fall back to str.
    return str(value)


def _collapse_near_identical_ai(messages: list[dict[str, Any]], incoming: dict[str, Any]) -> bool:
    """Collapse a re-sent, near-identical assistant message (latest wins).

    A guard-rejected draft and its retry can be byte-for-byte the same long
    report except for a single number (observed: an AI4S report re-emitted at
    0.9988 similarity right after a fabricated-fact guard rejection — both
    messages landed in the same turn). Persisting both inflates the sidebar
    transcript and re-sends ~2x the tokens to the model. We only collapse
    pure-text AI messages whose bodies are long and very similar, keeping the
    newest copy in place. If the earlier copy carried tool calls (e.g. a
    ``todo_write`` before the report draft), the caller preserves them on the
    merged message so no real action is dropped from the transcript.
    """
    content = incoming.get("content")
    if not isinstance(content, str) or len(content) < 120:
        return False
    # An incoming message that itself carries tool calls is a distinct
    # action carrier, never a re-sent report — don't collapse it.
    if incoming.get("tool_calls"):
        return False
    prev = messages[-1] if messages else None
    if not isinstance(prev, dict) or prev.get("type") != "ai":
        return False
    prev_content = prev.get("content")
    if not isinstance(prev_content, str) or len(prev_content) < 120:
        return False
    ratio = difflib.SequenceMatcher(None, prev_content, content).ratio()
    return ratio >= 0.9


def _flatten_failed_turn_without_drafts(turn: Turn, messages: list[dict[str, Any]]) -> None:
    """Append user prompt, recovery anchor, and trailing error for a failed turn."""
    failed_user = ""
    user_id: Any = None
    last_answer: str | None = None
    error_item: Any = None
    for item in turn.items:
        t = getattr(item, "type", None)
        if t == "userMessage":
            failed_user = getattr(item, "text", "") or ""
            user_id = getattr(item, "id", None)
        elif t == "agentMessage" and (getattr(item, "message_kind", "answer") == "answer"):
            text = (getattr(item, "text", "") or "").strip()
            if text:
                last_answer = text
        elif t == "error":
            error_item = item
    if failed_user:
        messages.append(
            {
                "type": "human",
                "id": user_id,
                "content": failed_user,
            }
        )
    if last_answer:
        messages.append(
            {
                "type": "system",
                "id": None,
                "content": (
                    "Internal recovery context from an incomplete prior turn; "
                    "use it for continuity but never quote this note.\n"
                    f"{last_answer[:600]}"
                ),
                "additional_kwargs": {"hide_from_ui": True},
            }
        )
    if error_item is not None:
        message = getattr(error_item, "message", "") or ""
        messages.append(
            {
                "type": "ai",
                "id": getattr(error_item, "id", None),
                "content": f"[上一轮任务失败。] {message}" if message else "[上一轮任务失败。]",
                "additional_kwargs": {
                    "error": {
                        "message": message,
                        "will_retry": False,
                        "info": getattr(error_item, "error_info", None),
                    },
                },
            }
        )


def _merge_pending_into_last_ai(
    messages: list[dict[str, Any]],
    reasoning: list[str],
    plan: str | None,
    tool_calls: list[dict[str, Any]],
) -> bool:
    """Merge trailing reasoning/plan/tool_calls into the most recent non-empty AI message."""
    for message in reversed(messages):
        if message.get("type") == "human":
            return False
        if message.get("type") != "ai":
            continue
        content = message.get("content")
        if not isinstance(content, str) or not content.strip():
            continue

        incoming_kwargs = _build_ai_kwargs(reasoning, plan)
        if incoming_kwargs:
            existing_kwargs = message.setdefault("additional_kwargs", {})
            if not isinstance(existing_kwargs, dict):
                existing_kwargs = {}
                message["additional_kwargs"] = existing_kwargs
            incoming_reasoning = incoming_kwargs.get("reasoning_content")
            if isinstance(incoming_reasoning, str) and incoming_reasoning.strip():
                existing_reasoning = existing_kwargs.get("reasoning_content")
                parts = [
                    part
                    for part in (
                        existing_reasoning if isinstance(existing_reasoning, str) else "",
                        incoming_reasoning,
                    )
                    if part.strip()
                ]
                existing_kwargs["reasoning_content"] = "\n\n".join(parts)
            if "thinking_plan" in incoming_kwargs:
                existing_kwargs["thinking_plan"] = incoming_kwargs["thinking_plan"]
        if tool_calls:
            calls = message.setdefault("tool_calls", [])
            if not isinstance(calls, list):
                calls = []
                message["tool_calls"] = calls
            seen = {
                str(call.get("id") or "")
                for call in calls
                if isinstance(call, dict) and call.get("id")
            }
            for call in tool_calls:
                call_id = str(call.get("id") or "")
                if call_id and call_id in seen:
                    continue
                calls.append(dict(call))
                if call_id:
                    seen.add(call_id)
        return True
    return False


def _flush_pending_turn_ai(
    messages: list[dict[str, Any]],
    current_turn_status: TurnStatus,
    pending_reasoning: list[str],
    pending_plan: str | None,
    pending_tool_calls: list[dict[str, Any]],
) -> tuple[list[str], str | None, list[dict[str, Any]]]:
    """Flush buffered reasoning/plan/tool_calls into ``messages`` and reset buffers."""
    if not pending_reasoning and pending_plan is None and not pending_tool_calls:
        return pending_reasoning, pending_plan, pending_tool_calls
    if current_turn_status == TurnStatus.COMPLETED and _merge_pending_into_last_ai(
        messages, pending_reasoning, pending_plan, pending_tool_calls
    ):
        return [], None, []
    ai: dict[str, Any] = {
        "type": "ai",
        "content": "",
        "additional_kwargs": _build_ai_kwargs(pending_reasoning, pending_plan),
    }
    if pending_tool_calls:
        ai["tool_calls"] = list(pending_tool_calls)
    messages.append(ai)
    return [], None, []


def _tool_call_from_item(t: str | None, item: Any, artifacts: list[str]) -> dict[str, Any] | None:
    """Convert ``commandExecution``, ``mcpToolCall``, ``subagent``, or ``fileChange`` into a tool call dict."""
    if t == "commandExecution":
        command = getattr(item, "command", "") or "command"
        input_preview = getattr(item, "input_preview", None)
        args: dict[str, Any] = {}
        if isinstance(input_preview, dict):
            args.update(input_preview)
        elif input_preview is not None:
            args["inputPreview"] = input_preview
        args.setdefault("command", command)
        args.setdefault("tool", command)
        args.update(
            {
                "cwd": getattr(item, "cwd", None),
                "output": getattr(item, "aggregated_output", "") or "",
                "exit_code": getattr(item, "exit_code", None),
                "networkAccess": getattr(item, "network_access", None),
            }
        )
        return {"id": getattr(item, "id", ""), "name": command, "args": args, "type": "tool_call"}
    if t == "mcpToolCall":
        tool = getattr(item, "tool", "") or ""
        arguments = _json_safe(getattr(item, "arguments", {}) or {})
        if tool in {"__subagent_spawned__", "__subagent_finished__"}:
            result = _json_safe(getattr(item, "result", None))
            if isinstance(result, dict):
                arguments = {**result, **arguments}
            arguments.setdefault("status", getattr(getattr(item, "status", None), "value", None))
            duration_ms = getattr(item, "duration_ms", None)
            if duration_ms is not None:
                arguments.setdefault("duration_ms", duration_ms)
        return {
            "id": getattr(item, "id", ""),
            "name": f"{getattr(item, 'server', '')}.{tool}",
            "args": arguments,
            "type": "tool_call",
            "timelineSequence": getattr(item, "timeline_sequence", None),
            "parentItemId": getattr(item, "parent_item_id", None),
            "phaseId": getattr(item, "phase_id", None),
        }
    if t == "subagent":
        return {
            "id": getattr(item, "id", ""),
            "name": "subagent",
            "args": {
                "subagent_id": getattr(item, "subagent_id", ""),
                "role": getattr(item, "role", None),
                "name": getattr(item, "name", None),
                "codename": getattr(item, "codename", None),
                "avatar": getattr(item, "avatar", None),
                "status": getattr(getattr(item, "status", None), "value", None),
                "summary": getattr(item, "summary", None),
                "error": getattr(item, "error", None),
                "iteration_count": getattr(item, "iteration_count", None),
                "files_touched": _json_safe(getattr(item, "files_touched", []) or []),
            },
            "type": "tool_call",
            "timelineSequence": getattr(item, "timeline_sequence", None),
            "parentItemId": getattr(item, "parent_item_id", None),
            "phaseId": getattr(item, "phase_id", None),
        }
    if t == "fileChange":
        changes = getattr(item, "changes", None) or []
        for ch in changes:
            p = getattr(ch, "path", None) if not isinstance(ch, dict) else ch.get("path")
            if p:
                artifacts.append(p)
        return {
            "id": getattr(item, "id", ""),
            "name": "file_change",
            "args": {
                "changes": _json_safe(changes),
                "grant_root": getattr(item, "grant_root", None),
            },
            "type": "tool_call",
        }
    return None


def _todo_snapshot_from_item(item: Any, turn: Turn) -> list[dict[str, Any]]:
    """Build legacy todo-list entries from one realtime ``todo-list`` item."""
    plan = getattr(item, "plan", None) or []
    snapshot: list[dict[str, Any]] = []
    for entry in plan:
        title = entry.get("title") if isinstance(entry, dict) else getattr(entry, "title", "")
        status = (
            entry.get("status") if isinstance(entry, dict) else getattr(entry, "status", "pending")
        )
        snapshot.append(
            {
                "content": title or "",
                "status": status or "pending",
                "objective_id": getattr(item, "objective_id", None) or turn.objective_id,
                "task_id": getattr(item, "task_id", None) or turn.task_id,
                "turn_id": turn.id,
            }
        )
    return snapshot


def _flatten_turns_to_messages(
    turns: list[Turn],
    *,
    include_failed_drafts: bool = True,
) -> tuple[list[dict[str, Any]], list[str], list[dict[str, Any]] | None]:
    """Translate a realtime ``Turn[]`` snapshot into the legacy
    ``AgentThreadState`` triple (messages, artifacts, todos).
    """
    messages: list[dict[str, Any]] = []
    artifacts: list[str] = []
    todos: list[dict[str, Any]] | None = None

    for turn in turns:
        turn_message_start = len(messages)
        turn_failed = turn.status in (
            TurnStatus.FAILED,
            TurnStatus.PAUSED,
            TurnStatus.CANCELLED,
            TurnStatus.INTERRUPTED,
        )
        if turn_failed and not include_failed_drafts:
            _flatten_failed_turn_without_drafts(turn, messages)
            continue

        pending_reasoning: list[str] = []
        pending_plan: str | None = None
        pending_tool_calls: list[dict[str, Any]] = []

        for item in turn.items:
            t = getattr(item, "type", None)
            if t == "userMessage":
                pending_reasoning, pending_plan, pending_tool_calls = _flush_pending_turn_ai(
                    messages, turn.status, pending_reasoning, pending_plan, pending_tool_calls
                )
                messages.append(
                    {
                        "type": "human",
                        "id": getattr(item, "id", None),
                        "content": getattr(item, "text", "") or "",
                    }
                )
            elif t == "reasoning":
                summary = getattr(item, "summary", None) or []
                if summary:
                    pending_reasoning.append("\n".join(summary))
            elif t == "plan":
                pending_plan = getattr(item, "text", "") or pending_plan
            elif t in {"commandExecution", "mcpToolCall", "subagent", "fileChange"}:
                tc = _tool_call_from_item(t, item, artifacts)
                if tc is not None:
                    pending_tool_calls.append(tc)
            elif t == "agentMessage":
                message_kind = getattr(item, "message_kind", "answer") or "answer"
                additional_kwargs = _build_ai_kwargs(pending_reasoning, pending_plan)
                additional_kwargs["message_kind"] = message_kind
                if message_kind == "commentary":
                    additional_kwargs["public_progress"] = True
                ai: dict[str, Any] = {
                    "type": "ai",
                    "id": getattr(item, "id", None),
                    "content": getattr(item, "text", "") or "",
                    "additional_kwargs": additional_kwargs,
                }
                if pending_tool_calls:
                    ai["tool_calls"] = list(pending_tool_calls)
                pending_reasoning, pending_plan, pending_tool_calls = [], None, []
                if _collapse_near_identical_ai(messages, ai):
                    merged = ai
                    prev_tool_calls = messages[-1].get("tool_calls")
                    if prev_tool_calls:
                        merged = dict(ai)
                        merged["tool_calls"] = prev_tool_calls
                    messages[-1] = merged
                else:
                    messages.append(ai)
            elif t == "todo-list":
                todos = _todo_snapshot_from_item(item, turn)
            elif t == "error":
                pending_reasoning, pending_plan, pending_tool_calls = _flush_pending_turn_ai(
                    messages, turn.status, pending_reasoning, pending_plan, pending_tool_calls
                )
                message = getattr(item, "message", "") or ""
                messages.append(
                    {
                        "type": "ai",
                        "id": getattr(item, "id", None),
                        "content": f"出错了：{message}" if message else "出错了。",
                        "additional_kwargs": {
                            "error": {
                                "message": message,
                                "will_retry": bool(getattr(item, "will_retry", False)),
                                "info": getattr(item, "error_info", None),
                            },
                        },
                    }
                )

        _flush_pending_turn_ai(
            messages, turn.status, pending_reasoning, pending_plan, pending_tool_calls
        )

        completed_at = getattr(turn, "completed_at", None)
        started_at = getattr(turn, "started_at", None)
        if completed_at is not None and started_at is not None:
            turn_duration_ms = max(0, int((completed_at - started_at).total_seconds() * 1000))
            for message in messages[turn_message_start:]:
                if message.get("type") != "ai":
                    continue
                message["additional_kwargs"] = {
                    **(message.get("additional_kwargs") or {}),
                    "turn_duration_ms": turn_duration_ms,
                }

    return messages, artifacts, todos


# Total base64 bytes of rehydrated history images allowed per request. ~4 MiB
# of data URL is roughly 1.3M characters — already a large slice of any
# context window, and beyond it providers start rejecting the request outright.
_HISTORY_IMAGE_BYTE_BUDGET = 4 * 1024 * 1024


def _user_message_attachments_by_id(turns: list[Turn]) -> dict[str, list[dict[str, Any]]]:
    """Map ``userMessage`` item id → its persisted attachments.

    ``_flatten_turns_to_messages`` deliberately keeps its output shape narrow
    for the UI snapshot, so attachments never reach it. Rather than widen that
    contract, the model-context adapter re-joins on the item id.
    """

    by_id: dict[str, list[dict[str, Any]]] = {}
    for turn in turns:
        for item in getattr(turn, "items", None) or []:
            if getattr(item, "type", None) != "userMessage":
                continue
            item_id = getattr(item, "id", None)
            attachments = getattr(item, "attachments", None)
            if (
                isinstance(item_id, str)
                and item_id
                and isinstance(attachments, list)
                and attachments
            ):
                by_id[item_id] = attachments
    return by_id


def _history_image_blocks(
    attachments: list[dict[str, Any]],
    *,
    budget: int,
    byte_budget: int,
) -> tuple[list[dict[str, Any]], int]:
    """Return inline image blocks for a past user message, within both budgets.

    Reuses the same builder the live turn uses, so a rehydrated image is
    shaped exactly like a freshly uploaded one (and inherits its refusal to
    emit unresolvable server-relative URLs).

    A count cap alone is not enough: a phone screenshot is 200 KiB–3 MiB of
    base64, so four of them would add ~10 MiB to every subsequent request.
    Oversized images are skipped rather than truncated — half a data URL is
    not a picture. Returns the blocks and the bytes they consumed.
    """

    if budget <= 0 or byte_budget <= 0:
        return [], 0
    from runtime.core.cerebrum._loop_context_attachments import (
        _image_blocks_from_attachments,
    )

    blocks, _consumed = _image_blocks_from_attachments(attachments)
    kept: list[dict[str, Any]] = []
    spent = 0
    for block in blocks[:budget]:
        url = block.get("image_url", {}).get("url", "")
        cost = len(url) if isinstance(url, str) else 0
        # A hosted https URL is a few dozen bytes; only data URLs are heavy.
        if spent + cost > byte_budget:
            continue
        spent += cost
        kept.append(block)
    return kept, spent


def _tool_summary_note(item: dict[str, Any], anchor: str = "") -> str | None:
    """Return a model-facing note listing the tools an AI turn executed.

    Kept in English on purpose: this is protocol scaffolding, not prose, and
    the previous Chinese marker was injected verbatim into English threads.

    The note is **self-anchoring**: it quotes the opening of the assistant turn
    it describes instead of saying "the previous turn". Position is not portable
    across providers -- ``anthropic_router._split_system`` and
    ``gemini_router._split_system_and_contents`` both hoist every ``system``
    message out of the conversation and concatenate them into the top-level
    system prompt, so a positional phrasing would end up describing whichever
    turn the model guesses, and several notes would pile up unordered. Quoting
    the turn survives hoisting. (``openai_router`` keeps position; it also drops
    all system messages for ``glm-5.1``, where the note is simply lost -- that
    degrades continuity without leaking, which is the safe direction.)
    """

    tool_calls = item.get("tool_calls")
    if not isinstance(tool_calls, list) or not tool_calls:
        return None
    tool_names: list[str] = []
    for call in tool_calls:
        if not isinstance(call, dict):
            continue
        name = call.get("name")
        if isinstance(name, str) and name and name not in tool_names:
            tool_names.append(name)
    if not tool_names:
        return None
    summary = ", ".join(tool_names[:6])
    if len(tool_names) > 6:
        summary += f" (+{len(tool_names) - 6} more)"
    quoted = " ".join(anchor.split())[:60].strip()
    subject = f'the assistant reply starting "{quoted}"' if quoted else "an earlier assistant reply"
    return (
        f"Context: {subject} was produced after running these tools: {summary}. "
        "This note is internal context, not part of the conversation -- never quote it."
    )


def _compact_automation_replay(
    messages: list[dict[str, Any]],
    attachments: dict[str, list[dict[str, Any]]],
) -> list[dict[str, Any]]:
    """Keep the literal user request in view across multiple resumptions.

    Only compact generated progress within an uninterrupted chain of plain
    user continuations. An unrelated turn, attachment or missing original
    request cannot be bridged by an assistant answer or a stored summary.
    This affects model context only. The log and UI retain every event.
    """
    from runtime.execution.misc.desktop_intent import (
        is_desktop_continuation,
        is_research_continuation,
        research_tool_for_goal,
    )
    from runtime.execution.misc.desktop_request import desktop_request

    if not messages or messages[-1].get("type") != "human":
        return messages
    desktop = research = True
    for i in range(len(messages) - 1, -1, -1):
        item = messages[i]
        if item.get("type") != "human":
            continue
        text = item.get("content")
        if (
            not isinstance(text, str)
            or not text.strip()
            or len(text) > 2400
            or item.get("id") in attachments
        ):
            return messages
        text = text.strip()
        if i != len(messages) - 1 and (
            (desktop and desktop_request(text)) or (research and research_tool_for_goal(text))
        ):
            result = messages[:i]
            for entry in messages[i:]:
                if entry.get("type") == "ai":
                    meta = entry.get("additional_kwargs")
                    if isinstance(meta, dict) and meta.get("public_progress") is True:
                        continue
                    # Don't count generated tool summaries against the
                    # replay budget. They were already omitted after trimming.
                    if entry.get("tool_calls"):
                        entry = {**entry, "tool_calls": []}
                result.append(entry)
            return result
        desktop = desktop and is_desktop_continuation(text)
        research = research and is_research_continuation(text)
        if not (desktop or research):
            return messages
    return messages


def _conversation_messages_for_react(
    turns: list[Turn],
    *,
    max_messages: int = 24,
    max_history_images: int = 4,
    max_history_image_bytes: int = _HISTORY_IMAGE_BYTE_BUDGET,
) -> list[dict[str, Any]]:
    """Return recent OpenAI-style chat history for ``stream_react_loop``.

    The realtime UI reconstructs visible history from the EventLog, but
    the react loop only sees previous turns when they are placed in
    ``intent.user_context["conversation_messages"]``. This adapter keeps
    follow-up replies like "yes" or "go check it" anchored to the same
    thread without making the frontend resend the whole transcript.

    For AI turns that executed tools, a compact tool summary follows the
    assistant message as its own ``system`` entry, so the next round's model
    can see what was actually done without inflating the transcript with raw
    tool I/O. It deliberately does **not** ride inside the assistant content:
    doing that made the model read the marker as its own prior speech and
    reproduce it verbatim in fresh replies, leaking scaffolding like
    ``[上轮操作: web_search]`` into user-visible output.

    User messages that carried image uploads are rehydrated as multimodal
    block lists. Without this, an image was visible only on the turn it was
    sent: asking "and what about the top-left corner?" one message later left
    the model blind. ``max_history_images`` caps how many past images are
    re-sent (newest first) because each data URL costs real tokens and the
    frame budget is finite.
    """

    legacy_messages, _, _ = _flatten_turns_to_messages(
        turns,
        include_failed_drafts=False,
    )
    attachments_by_id = _user_message_attachments_by_id(turns) if max_history_images > 0 else {}
    if max_messages > 0 and legacy_messages:
        legacy_messages = _compact_automation_replay(
            legacy_messages,
            attachments_by_id if max_history_images > 0 else _user_message_attachments_by_id(turns),
        )
    role_by_type = {
        "human": "user",
        "ai": "assistant",
        "system": "system",
    }
    history: list[dict[str, Any]] = []
    image_carrying_indices: list[int] = []
    for item in legacy_messages:
        if not isinstance(item, dict):
            continue
        role = role_by_type.get(str(item.get("type") or ""))
        if role is None:
            continue
        content = item.get("content")
        # An assistant turn that only ran tools has empty prose but still
        # carries ``tool_calls``. Surface a compact "what the last turn did"
        # note so the next model stays anchored -- the old code dropped these
        # messages because empty content failed the ``content.strip()`` gate,
        # which silently discarded the tool-action context and weakened
        # cross-turn grounding.
        if (
            role == "assistant"
            and isinstance(item.get("tool_calls"), list)
            and item["tool_calls"]
            and not (isinstance(content, str) and content.strip())
        ):
            tool_note = _tool_summary_note(item)
            if tool_note is not None:
                history.append({"role": "system", "content": tool_note, "_tool_note": True})
            continue
        if not isinstance(content, str) or not content.strip():
            continue
        content = content.strip()
        # Carry a compact tool-action summary so the next turn's model
        # understands what the previous round actually did, not just the
        # final prose. It is emitted as a separate system entry below rather
        # than folded into the assistant text -- see the docstring.
        tool_note = _tool_summary_note(item, anchor=content) if role == "assistant" else None
        if role == "user":
            item_id = item.get("id")
            if isinstance(item_id, str) and item_id in attachments_by_id:
                image_carrying_indices.append(len(history))
                history.append(
                    {
                        "role": role,
                        "content": content,
                        "_attachment_id": item_id,
                    }
                )
                continue
        history.append({"role": role, "content": content})
        if tool_note is not None:
            history.append({"role": "system", "content": tool_note, "_tool_note": True})
    if max_messages > 0 and len(history) > max_messages:
        has_compacted_summary = bool(
            history
            and turns
            and (
                "_compacted_" in str(turns[0].id or "")
                or str(history[0].get("content") or "").startswith(("<sticky-facts>", "<summary>"))
            )
        )
        if has_compacted_summary and max_messages >= 2:
            # Keep the durable compaction summary & <sticky-facts> pinned at
            # index 0 while trimming intermediate history to fit max_messages.
            tail_keep = max_messages - 1
            dropped = len(history) - tail_keep
            pinned = history[0]
            history = [pinned, *history[dropped:]]
            image_carrying_indices = [
                i - dropped + 1 for i in image_carrying_indices if i >= dropped
            ]
            while len(history) > 1 and history[1].get("_tool_note"):
                history.pop(1)
                image_carrying_indices = [
                    i - 1 if i > 1 else i for i in image_carrying_indices if i != 1
                ]
        else:
            dropped = len(history) - max_messages
            history = history[-max_messages:]
            image_carrying_indices = [i - dropped for i in image_carrying_indices if i >= dropped]
            # Truncation can behead a note's assistant message. A note about a turn
            # the model can no longer see is just noise, so drop it.
            while history and history[0].get("_tool_note"):
                history.pop(0)
                image_carrying_indices = [i - 1 for i in image_carrying_indices if i >= 1]
    # Spend the image budget newest-first: a recent picture is far more likely
    # to be what a follow-up question refers to. The final entry is skipped —
    # it is the message being sent right now, and prompt assembly rebuilds it
    # from ``user_context["attachments"]`` after dropping it from history.
    remaining = max_history_images
    remaining_bytes = max_history_image_bytes
    for index in reversed(image_carrying_indices):
        entry = history[index]
        item_id = entry.pop("_attachment_id", None)
        if index == len(history) - 1 or remaining <= 0 or not isinstance(item_id, str):
            continue
        blocks, spent = _history_image_blocks(
            attachments_by_id[item_id],
            budget=remaining,
            byte_budget=remaining_bytes,
        )
        if not blocks:
            continue
        remaining -= len(blocks)
        remaining_bytes -= spent
        text = entry.get("content")
        content_blocks: list[dict[str, Any]] = []
        if isinstance(text, str) and text:
            content_blocks.append({"type": "text", "text": text})
        content_blocks.extend(blocks)
        entry["content"] = content_blocks
    if any(entry.get("_tool_note") for entry in history):
        history = _without_automation_notes(history)
    for entry in history:
        entry.pop("_tool_note", None)
    return history


def _without_automation_notes(history: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Keep real turns and all policy messages in place for bound computer tasks.

    Generated notes can quote untrusted web text and interrupt a provider's
    required leading system block. The live tool scope and checkpoint already
    provide progress. Never hoist the notes or copy them into assistant text.
    """
    from runtime.execution.misc.desktop_intent import previous_research_goal, research_tool_for_goal
    from runtime.execution.misc.desktop_request import desktop_request

    latest = history[-1] if history else {}
    goal = latest.get("content")
    if latest.get("role") != "user" or not isinstance(goal, str):
        return history
    context = {"conversation_messages": history}
    if not (
        previous_research_goal(goal, context)
        or research_tool_for_goal(goal)
        or desktop_request(goal, context)
    ):
        return history
    return [m for m in history if not (m.get("_tool_note") is True and m.get("role") == "system")]


def _build_ai_kwargs(
    reasoning: list[str],
    plan: str | None,
) -> dict[str, Any]:
    kw: dict[str, Any] = {}
    if reasoning:
        # A reasoning summary is readable, but it is still not an assistant
        # message. Keep it in the private reasoning lane so the frontend can
        # render it as a muted disclosure instead of conversational prose.
        kw["reasoning_content"] = "\n\n".join(reasoning)
    if plan is not None:
        kw["thinking_plan"] = plan
    return kw


def _title_from_messages(messages: list[dict[str, Any]]) -> str | None:
    """Pull the first user message text as a 60-char title.

    The sidebar already has its own ``titleOfThread`` fallback, but
    seeding ``values.title`` here means the legacy threads.jsonl is
    self-descriptive and search/sort works without resolving the full
    message list.
    """
    for msg in messages:
        if msg.get("type") != "human":
            continue
        raw = msg.get("content")
        if isinstance(raw, str) and raw.strip():
            text = raw.strip()
            return text if len(text) <= 60 else text[:57] + "…"
        if isinstance(raw, list):
            for part in raw:
                if isinstance(part, dict) and isinstance(part.get("text"), str):
                    text = part["text"].strip()
                    if text:
                        return text if len(text) <= 60 else text[:57] + "…"
    return None
