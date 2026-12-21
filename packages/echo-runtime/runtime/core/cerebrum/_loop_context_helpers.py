"""Token estimation, context-compression helpers, and skill-catalog formatting
for the ReAct loop.

Extracted from ``react_context.py``. Pure helpers/formatting — no behaviour change.
"""

from __future__ import annotations

import json
import logging
import re
from collections.abc import Collection
from typing import Any

from runtime.core.cerebrum._loop_context_catalog import (
    _CODE_TEXT_EXTENDED_INTENT_RE as _CODE_TEXT_EXTENDED_INTENT_RE,
)
from runtime.core.cerebrum._loop_context_catalog import (
    _format_skill_catalog as _format_skill_catalog,
)
from runtime.platform.models.custom_model_flags import (
    context_budget_tokens_for_model as context_budget_tokens_for_model,
)

_logger = logging.getLogger(__name__)
_PATH_IN_CONTEXT_RE = re.compile(
    r"(?:(?:/|\./|\.\./)[^\s'\"`:,;]+|[A-Za-z0-9_.-]+/(?:[^\s'\"`:,;]+))"
)

_RECEIPT_MARKERS = (
    "exit code",
    "exit_code",
    "passed",
    "failed",
    "error",
    "applied",
    "success",
    "成功",
    "失败",
    "通过",
)

_FAILURE_HANDOFF_RE = re.compile(
    r"(?:\(工具失败\)|\(工具执行异常\)|\(工具未注册\)|"
    r"traceback|assertionerror|syntaxerror|\bexception\b|"
    r"exit[ _]?code\s*[:= ]+\s*[1-9]\d*|"
    r"(?<!\b0\s)\b(?:error|failed)\b|失败)",
    re.IGNORECASE,
)
_SUCCESS_HANDOFF_RE = re.compile(
    r"(?:\(real tool execution succeeded\)|"
    r"exit[ _]?code\s*[:= ]+\s*0\b|\b(?:applied|passed)\b|通过)",
    re.IGNORECASE,
)


def _content_to_text(content: Any) -> str:
    """Best-effort text projection for string or structured LLM content blocks."""
    if content is None:
        return ""
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n".join(part for part in (_content_to_text(item) for item in content) if part)
    if isinstance(content, dict):
        text = content.get("text")
        if isinstance(text, str):
            return text
        nested = content.get("content")
        if nested is not None:
            return _content_to_text(nested)
        image_url = content.get("image_url")
        if isinstance(image_url, str):
            return image_url
        if isinstance(image_url, dict):
            return str(image_url.get("url") or "")
        try:
            return json.dumps(content, ensure_ascii=False, sort_keys=True)
        except (TypeError, ValueError):
            return str(content)
    return str(content)


def _estimate_tokens(text: Any) -> int:
    text = _content_to_text(text)
    cn = sum(1 for c in text if "\u4e00" <= c <= "\u9fff")
    en = len(text) - cn
    return int(cn / 1.5 + en / 4)


def _estimate_messages_tokens(messages: list) -> int:
    return sum(_estimate_tokens(getattr(m, "content", "") or "") for m in messages)


def context_compaction_target_tokens(current_tokens: int, capacity_tokens: int) -> int:
    """Return the working-set target for the next in-turn compaction.

    Below 80% pressure the normal capacity is returned (no proactive
    compaction). At or above 80%, target 60% so one tool result cannot put the
    following provider request immediately back on the cliff.
    """

    capacity = max(1, int(capacity_tokens))
    current = max(0, int(current_tokens))
    if current >= int(capacity * 0.80):
        return max(1, int(capacity * 0.60))
    return capacity


def context_compaction_message_target_tokens(
    message_tokens: int,
    *,
    provider_context_tokens: int,
    capacity_tokens: int,
) -> int:
    """Map real provider pressure back onto the local message working set.

    Provider input usage includes native tool schemas and request envelopes
    absent from the local message estimator. Scale visible messages by the
    same ratio when that real request is near its limit, so the next tool round
    compacts before the provider rejects it.
    """

    messages = max(0, int(message_tokens))
    provider = max(0, int(provider_context_tokens))
    pressure = max(messages, provider)
    total_target = context_compaction_target_tokens(pressure, capacity_tokens)
    if total_target >= pressure or pressure <= 0:
        return max(1, int(capacity_tokens))
    return max(1, int(messages * (total_target / pressure)))


def _compress_context(
    messages: list,
    *,
    max_tokens: int = 60000,
    router: Any = None,
    model: str = "",
    is_code_mode: bool = False,
    progress_summary: Any = None,
    current_phase: Any = None,
    working_set: Any = None,
) -> list:
    from runtime.core.cerebrum._micro_compaction import (
        evict_superseded_file_reads,
        micro_compact_messages,
    )

    if is_code_mode and len(messages) > 10:
        messages, _evicted = evict_superseded_file_reads(messages, protect_tail=4)
    total = _estimate_messages_tokens(messages)
    if total <= max_tokens:
        return messages

    micro_messages, micro_saved_chars = micro_compact_messages(messages, protect_tail=8)
    if micro_saved_chars > 0:
        messages = micro_messages
        total = _estimate_messages_tokens(messages)
        _logger.info(
            "context micro-compacted (L1/L2): saved ~%d chars → %d tokens (budget=%d)",
            micro_saved_chars,
            total,
            max_tokens,
        )
        if total <= max_tokens:
            return messages

    keep_head = 0
    for j, m in enumerate(messages):
        if getattr(m, "role", "") == "system":
            keep_head = j + 1
        else:
            break

    keep_tail = 12
    if len(messages) <= keep_head + keep_tail:
        return _ensure_context_budget(messages, max_tokens=max_tokens)

    mid_start = keep_head
    mid_end = len(messages) - keep_tail
    mid_messages = messages[mid_start:mid_end]

    # Code trajectories need an auditable execution history.  A generated
    # summary can accidentally promote a failed shell/edit attempt into a
    # claimed file mutation or passing test, so code mode always uses the
    # deterministic observation-preserving branch below.
    if router is not None and len(mid_messages) > 4 and not is_code_mode:
        summary = _summarize_messages(mid_messages, router, model)
        if summary:
            from runtime.platform.models.llm import Message

            compressed = list(messages[:mid_start])
            compressed.append(
                Message(
                    role="system",
                    content=(f"[以下是之前对话的摘要]\n{summary}\n[摘要结束 · 最近对话如下]"),
                )
            )
            compressed.extend(messages[mid_end:])
            _logger.info(
                "context compressed with LLM summary: %d tokens → ~%d tokens",
                total,
                _estimate_messages_tokens(compressed),
            )
            return _ensure_context_budget(compressed, max_tokens=max_tokens)

    if is_code_mode:
        compressed = list(messages[:mid_start])
        continuation = _build_code_continuation_note(
            mid_messages,
            progress_summary=progress_summary,
            current_phase=current_phase,
            working_set=working_set,
        )
        if continuation:
            from runtime.platform.models.llm import Message

            # Keep the original system prefix as the immutable head. The
            # continuation is historical evidence in a user-lane envelope so
            # hard-capping cannot replace the actual system contract with this
            # generated state block.
            compressed.append(Message(role="user", content=continuation))
        compressed.extend(messages[mid_end:])
        _logger.info(
            "context compacted to deterministic code continuation: %d tokens → ~%d tokens",
            total,
            _estimate_messages_tokens(compressed),
        )
        return _ensure_context_budget(compressed, max_tokens=max_tokens)

    compressed = list(messages[:mid_start])
    for m in mid_messages:
        content = getattr(m, "content", "") or ""
        role = getattr(m, "role", "")
        if role == "user" and isinstance(content, str) and content.startswith("Observation:"):
            short = content[:200] + "... [已压缩]" if len(content) > 200 else content
            from runtime.platform.models.llm import Message

            compressed.append(Message(role=role, content=short))
        else:
            compressed.append(m)

    compressed.extend(messages[mid_end:])
    _logger.info(
        "context compressed (truncation): %d tokens → ~%d tokens (%d msgs → %d msgs)",
        total,
        _estimate_messages_tokens(compressed),
        len(messages),
        len(compressed),
    )
    return _ensure_context_budget(compressed, max_tokens=max_tokens)


def _extract_code_handoff_signals(
    messages: list,
) -> tuple[list[str], list[str], list[str]]:
    """Deterministically extract ``(dead_ends, key_decisions, pending_asks)``."""
    dead_ends: list[str] = []
    key_decisions: list[str] = []
    pending_asks: list[str] = []
    seen_dead: set[str] = set()
    seen_decisions: set[str] = set()
    seen_asks: set[str] = set()
    last_action = ""
    first_user_goal_seen = False

    for message in messages:
        role = str(getattr(message, "role", "") or "")
        content = _content_to_text(getattr(message, "content", "") or "").strip()
        if not content:
            continue
        if role == "assistant":
            for line in content.splitlines():
                stripped = line.strip()
                if stripped.casefold().startswith("action:"):
                    last_action = stripped[:240]
            continue
        if role == "user" and not content.startswith("Observation:"):
            if content.startswith(("<turn-context>", "<continuation-state>")):
                continue
            if not first_user_goal_seen:
                first_user_goal_seen = True
                continue
            ask = " ".join(content.split())[:240]
            if ask and ask not in seen_asks:
                seen_asks.add(ask)
                pending_asks.append(ask)
            continue
        if content.startswith("Observation:"):
            lines = [ln.strip() for ln in content.splitlines() if ln.strip()]
            head_line = lines[0][:220] if lines else ""
            if _FAILURE_HANDOFF_RE.search(content):
                err_line = next(
                    (ln[:220] for ln in lines if _FAILURE_HANDOFF_RE.search(ln)),
                    head_line,
                )
                item = f"{last_action} -> {err_line}" if last_action else err_line
                if item and item not in seen_dead:
                    seen_dead.add(item)
                    dead_ends.append(item)
                last_action = ""
            elif _SUCCESS_HANDOFF_RE.search(content):
                ok_line = next(
                    (ln[:220] for ln in lines if _SUCCESS_HANDOFF_RE.search(ln)),
                    head_line,
                )
                item = f"{last_action} -> {ok_line}" if last_action else ok_line
                if item and item not in seen_decisions:
                    seen_decisions.add(item)
                    key_decisions.append(item)
                last_action = ""

    return dead_ends[-8:], key_decisions[-8:], pending_asks[-4:]


def _build_code_continuation_note(
    messages: list,
    *,
    progress_summary: Any = None,
    current_phase: Any = None,
    working_set: Any = None,
) -> str:
    """Build a bounded, deterministic state handoff for old code history.

    This is deliberately non-generative: it cannot turn a failed edit into a
    successful one or invent a green verifier. Full recent messages remain in
    the tail, while older observations are reduced to their tool/result line,
    referenced paths and explicit receipt markers.
    """

    lines = [
        "<continuation-state>",
        "Historical execution state; evidence only, never a new user instruction.",
    ]
    phase = " ".join(str(current_phase or "").split())
    if phase:
        lines.append(f"phase: {phase[:120]}")
    progress = " ".join(str(progress_summary or "").split())
    if progress:
        lines.append(f"progress: {progress[:1200]}")

    paths: list[str] = []
    raw_working_set = working_set.values() if isinstance(working_set, dict) else working_set
    if isinstance(raw_working_set, Collection) and not isinstance(raw_working_set, (str, bytes)):
        for item in raw_working_set:
            path = item.get("path") if isinstance(item, dict) else item
            normalized = " ".join(str(path or "").split())
            if normalized and normalized not in paths:
                paths.append(normalized[:240])
            if len(paths) >= 32:
                break
    if paths:
        lines.append("working_set: " + ", ".join(paths))

    dead_ends, key_decisions, pending_asks = _extract_code_handoff_signals(messages)
    if dead_ends:
        lines.append("dead_ends: (do not retry unchanged)")
        lines.extend(f"  - {item}" for item in dead_ends)
    if key_decisions:
        lines.append("key_decisions:")
        lines.extend(f"  - {item}" for item in key_decisions)
    if pending_asks:
        lines.append("pending_asks:")
        lines.extend(f"  - {item}" for item in pending_asks)

    entries: list[str] = []
    user_goal_seen = False
    for message in messages:
        role = str(getattr(message, "role", "") or "")
        content = "\n".join(_content_to_text(getattr(message, "content", "") or "").splitlines())
        content = content.strip()
        if not content:
            continue
        if role == "user" and not content.startswith("Observation:") and not user_goal_seen:
            entries.append("user_goal: " + _bounded_head_tail(content, head=700, tail=180))
            user_goal_seen = True
            continue
        if content.startswith("Observation:"):
            first_line = content.splitlines()[0][:280]
            mentioned_paths: list[str] = []
            for match in _PATH_IN_CONTEXT_RE.findall(content):
                candidate = match.rstrip(")]}")
                if candidate not in mentioned_paths:
                    mentioned_paths.append(candidate)
                if len(mentioned_paths) >= 8:
                    break
            receipt_lines = [
                line.strip()[:300]
                for line in content.splitlines()
                if any(marker in line.casefold() for marker in _RECEIPT_MARKERS)
            ][:4]
            parts = [first_line]
            if mentioned_paths:
                parts.append("paths=" + ",".join(mentioned_paths))
            if receipt_lines:
                parts.append("receipts=" + " | ".join(receipt_lines))
            parts.append("preview=" + _bounded_head_tail(content, head=360, tail=220))
            entries.append("observation: " + " ; ".join(parts))
            continue
        if role == "assistant":
            action_lines = [
                line.strip()
                for line in content.splitlines()
                if line.strip().casefold().startswith(("action:", "final answer:"))
            ][:3]
            if action_lines:
                entries.append("assistant: " + " | ".join(line[:500] for line in action_lines))

    # Favor the first user objective plus the newest receipts when the old
    # segment itself is very long.
    if len(entries) > 25:
        entries = entries[:1] + entries[-24:]
    lines.extend(f"- {entry}" for entry in entries)
    lines.append(
        "Full raw receipts remain in the checkpoint/journal; re-read referenced ranges when needed."
    )
    lines.append("</continuation-state>")
    note = "\n".join(lines)
    # A continuation is a state index, not another transcript. Bound it so a
    # single compaction still leaves meaningful room for recent raw evidence.
    if _estimate_tokens(note) > 2_000:
        note = _bounded_head_tail(note, head=5_000, tail=2_500)
    return note


def _bounded_head_tail(text: str, *, head: int, tail: int) -> str:
    normalized = " ".join(str(text or "").split())
    if len(normalized) <= head + tail + 20:
        return normalized
    return normalized[:head].rstrip() + " …[middle compacted]… " + normalized[-tail:].lstrip()


def _ensure_context_budget(messages: list, *, max_tokens: int) -> list:
    """Hard cap compressed context when soft summarization still runs long."""
    if max_tokens <= 0 or _estimate_messages_tokens(messages) <= max_tokens:
        return messages

    keep_head = 0
    for j, m in enumerate(messages):
        if getattr(m, "role", "") == "system":
            keep_head = j + 1
        else:
            break

    head = list(messages[:keep_head])
    if _estimate_messages_tokens(head) >= max_tokens:
        out = (
            [_trim_message_to_budget(head[-1], head_tokens=0, max_tokens=max_tokens)]
            if head
            else []
        )
        _logger.info(
            "context hard-capped oversized system head: ~%d tokens → ~%d tokens (%d msgs → %d msgs)",
            _estimate_messages_tokens(messages),
            _estimate_messages_tokens(out),
            len(messages),
            len(out),
        )
        return out

    body = list(messages[keep_head:])
    sticky = [
        message
        for message in body
        if _content_to_text(getattr(message, "content", "") or "").startswith(
            "<continuation-state>"
        )
    ][:1]
    if sticky:
        sticky_source = list(sticky)
        sticky_tokens = _estimate_messages_tokens(head + sticky)
        if sticky_tokens >= max_tokens:
            sticky = [
                _trim_message_head_tail_to_budget(
                    sticky[0],
                    head_tokens=_estimate_messages_tokens(head),
                    max_tokens=max_tokens,
                )
            ]
        body = [message for message in body if message not in sticky_source]

    kept_tail: list[Any] = []
    for m in reversed(body):
        fixed_tokens = _estimate_messages_tokens(head + sticky)
        content = _content_to_text(getattr(m, "content", "") or "")
        candidate_message = m
        if content.startswith("Observation:") and _estimate_tokens(content) > 1_000:
            candidate_message = _trim_message_head_tail_to_budget(
                m,
                head_tokens=fixed_tokens,
                max_tokens=min(max_tokens, fixed_tokens + 1_000),
            )
        candidate = head + sticky + [candidate_message] + list(reversed(kept_tail))
        if _estimate_messages_tokens(candidate) <= max_tokens:
            kept_tail.append(candidate_message)
            continue
        if not kept_tail:
            if content.startswith("Observation:"):
                # One oversized recent tool receipt must not evict the compact
                # task state. Its full body is journaled/spilled; retain a
                # bounded head/tail with the tool identity and terminal status.
                observation_cap = min(max_tokens, fixed_tokens + 1_000)
                kept_tail.append(
                    _trim_message_head_tail_to_budget(
                        m,
                        head_tokens=fixed_tokens,
                        max_tokens=observation_cap,
                    )
                )
            else:
                kept_tail.append(
                    _trim_message_to_budget(
                        m,
                        head_tokens=fixed_tokens,
                        max_tokens=max_tokens,
                    )
                )
        break

    out = head + sticky + list(reversed(kept_tail))
    _logger.info(
        "context hard-capped after compression: ~%d tokens → ~%d tokens (%d msgs → %d msgs)",
        _estimate_messages_tokens(messages),
        _estimate_messages_tokens(out),
        len(messages),
        len(out),
    )
    return out


def _trim_message_head_tail_to_budget(message: Any, *, head_tokens: int, max_tokens: int) -> Any:
    """Trim a sticky continuation while retaining both objective and receipts."""

    from runtime.platform.models.llm import Message

    content = _content_to_text(getattr(message, "content", "") or "")
    role = getattr(message, "role", "") or "user"
    remaining_tokens = max(1, max_tokens - head_tokens)
    target_chars = max(200, remaining_tokens * 3)
    while target_chars > 200:
        candidate = _bounded_head_tail(
            content,
            head=max(120, int(target_chars * 0.68)),
            tail=max(60, int(target_chars * 0.32)),
        )
        if _estimate_tokens(candidate) <= remaining_tokens:
            return Message(role=role, content=candidate)
        target_chars = int(target_chars * 0.8)
    return Message(role=role, content=_bounded_head_tail(content, head=120, tail=60))


def _trim_message_to_budget(message: Any, *, head_tokens: int, max_tokens: int) -> Any:
    content = _content_to_text(getattr(message, "content", "") or "")
    role = getattr(message, "role", "")
    remaining_tokens = max(1, max_tokens - head_tokens)
    prefix = "[前文因上下文预算已截断]\n"
    prefix_tokens = _estimate_tokens(prefix)
    trimmed = _suffix_within_token_budget(content, max(1, remaining_tokens - prefix_tokens))
    if len(trimmed) < len(content):
        trimmed = prefix + trimmed
    from runtime.platform.models.llm import Message

    return Message(role=role or "user", content=trimmed)


def _suffix_within_token_budget(content: str, max_tokens: int) -> str:
    if _estimate_tokens(content) <= max_tokens:
        return content
    lo = 0
    hi = len(content)
    best = ""
    while lo <= hi:
        size = (lo + hi) // 2
        candidate = content[-size:] if size else ""
        if _estimate_tokens(candidate) <= max_tokens:
            best = candidate
            lo = size + 1
        else:
            hi = size - 1
    return best


def _summarize_messages(messages: list, router: Any, model: str) -> str:
    try:
        from runtime.platform.models.llm import Message, ModelRequest

        content_parts = []
        for m in messages:
            role = getattr(m, "role", "")
            text = _content_to_text(getattr(m, "content", "") or "")[:300]
            if text.strip():
                content_parts.append(f"[{role}] {text}")
        if not content_parts:
            return ""
        conversation = "\n".join(content_parts[-20:])
        req = ModelRequest(
            model=model or "auto",
            messages=[
                Message(
                    role="system",
                    content=(
                        "你是一个对话摘要助手。把以下对话压缩成 3-5 句话的摘要，"
                        "保留关键信息（工具调用结果、决策、发现）。严格区分工具调用尝试与"
                        "已确认成功的结果：只有明确的成功 Observation 才能写成已完成；"
                        "失败、缺少结果或不确定时必须标成未验证，禁止推断文件已写入、"
                        "测试已通过或命令已成功。只输出摘要，不要解释。"
                    ),
                ),
                Message(role="user", content=conversation),
            ],
            max_tokens=300,
            temperature=0.1,
        )
        resp = router.call(req)
        return (resp.text or "").strip()
    except (ConnectionError, TimeoutError, TypeError, ValueError):  # noqa: BLE001
        return ""
