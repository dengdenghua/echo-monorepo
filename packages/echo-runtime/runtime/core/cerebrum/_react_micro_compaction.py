"""Zero-LLM L1/L2 micro-compaction for ReAct hot-path message histories.

Applied before L3 full middle-slice folding or LLM summarisation inside
:func:`runtime.core.cerebrum._react_context_helpers._compress_context`:

* **L2 (Duplicate file-read folding):** When the same file path is read
  multiple times via ``tool_use``/``tool_result`` blocks, earlier copies outside
  the recent ``protect_tail`` window are folded into a short pointer noting the
  later read index.
* **L1 (Stale large observation pruning):** Oversized ``tool_result`` blocks or
  ``tool`` messages outside the protected tail are condensed into head+tail
  excerpts with explicit omission counts, keeping error signals buffered slightly
  wider so tracebacks remain diagnosable.
"""

from __future__ import annotations

import re
from typing import Any

_READ_TOOL_NAMES: frozenset[str] = frozenset(
    {"read_file", "view_file", "file_read", "read", "cat", "open_file"}
)
_PATH_KEYS: tuple[str, ...] = ("path", "file_path", "target_file", "filepath", "file")
_STALE_TOOL_CHAR_THRESHOLD = 1_200
_NORMAL_HEAD_CHARS = 220
_NORMAL_TAIL_CHARS = 160
_ERROR_HEAD_CHARS = 380
_ERROR_TAIL_CHARS = 360
_ERROR_SIGNAL_RE = re.compile(
    r"(?:traceback|exception|error:|failed|assertionerror|syntaxerror)",
    re.IGNORECASE,
)


def _msg_role(msg: Any) -> str:
    if isinstance(msg, dict):
        return str(msg.get("role") or "")
    return str(getattr(msg, "role", "") or "")


def _msg_content(msg: Any) -> Any:
    if isinstance(msg, dict):
        return msg.get("content")
    return getattr(msg, "content", None)


def _with_content(msg: Any, new_content: Any) -> Any:
    if isinstance(msg, dict):
        return {**msg, "content": new_content}
    model_copy = getattr(msg, "model_copy", None)
    if callable(model_copy):
        return model_copy(update={"content": new_content})
    return msg


def _content_text(content: Any) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts: list[str] = []
        for item in content:
            if isinstance(item, dict) and item.get("text"):
                parts.append(str(item["text"]))
            elif isinstance(item, str):
                parts.append(item)
        return "\n".join(parts)
    return str(content or "")


def _extract_read_target(block: dict[str, Any]) -> tuple[str, str] | None:
    if block.get("type") != "tool_use":
        return None
    name = str(block.get("name") or "").strip().lower()
    if name not in _READ_TOOL_NAMES:
        return None
    call_id = str(block.get("id") or "").strip()
    tool_input = block.get("input")
    if not call_id or not isinstance(tool_input, dict):
        return None
    for key in _PATH_KEYS:
        raw_path = tool_input.get(key)
        if isinstance(raw_path, str) and raw_path.strip():
            norm = raw_path.strip().replace("\\", "/").lower()
            start = tool_input.get("start_line") or tool_input.get("StartLine") or ""
            end = tool_input.get("end_line") or tool_input.get("EndLine") or ""
            range_key = f"{norm}:{start}-{end}" if (start or end) else norm
            return call_id, f"{range_key}|{raw_path.strip()}"
    return None


def _condense_stale_text(text: str) -> str:
    has_error = bool(_ERROR_SIGNAL_RE.search(text))
    head_n = _ERROR_HEAD_CHARS if has_error else _NORMAL_HEAD_CHARS
    tail_n = _ERROR_TAIL_CHARS if has_error else _NORMAL_TAIL_CHARS
    if len(text) <= head_n + tail_n + 80:
        return text
    lines_count = text.count("\n") + 1
    omitted = len(text) - head_n - tail_n
    return (
        f"{text[:head_n].rstrip()}\n"
        f"… [{omitted} chars / {lines_count} lines truncated from older tool output] …\n"
        f"{text[-tail_n:].lstrip()}"
    )


def micro_compact_messages(
    messages: list,
    *,
    protect_tail: int = 8,
) -> tuple[list, int]:
    """Apply L2 duplicate file-read folding and L1 stale output pruning.

    Returns ``(compacted_messages, chars_saved)``. Never mutates caller message
    objects in place and always preserves leading ``system`` messages plus the
    newest ``protect_tail`` messages verbatim.
    """
    if len(messages) <= protect_tail + 2:
        return messages, 0

    head_end = 0
    for idx, msg in enumerate(messages):
        if _msg_role(msg) == "system":
            head_end = idx + 1
        else:
            break

    editable_end = len(messages) - max(1, protect_tail)
    if editable_end <= head_end:
        return messages, 0

    # Map each read tool_use_id to (dedup_key, display_path) and track latest occurrence.
    call_to_read: dict[str, tuple[str, str]] = {}
    latest_msg_for_key: dict[str, int] = {}
    for idx, msg in enumerate(messages):
        content = _msg_content(msg)
        if not isinstance(content, list):
            continue
        for block in content:
            if not isinstance(block, dict):
                continue
            parsed = _extract_read_target(block)
            if parsed is None:
                continue
            call_id, packed = parsed
            dedup_key, display_path = packed.split("|", 1)
            call_to_read[call_id] = (dedup_key, display_path)
            latest_msg_for_key[dedup_key] = idx

    chars_saved = 0
    updated: list[Any] = list(messages)

    for idx in range(head_end, editable_end):
        msg = updated[idx]
        role = _msg_role(msg)
        content = _msg_content(msg)

        if isinstance(content, list):
            new_blocks: list[Any] = []
            changed = False
            for block in content:
                if isinstance(block, dict) and block.get("type") == "tool_result":
                    tool_use_id = str(block.get("tool_use_id") or "")
                    body = _content_text(block.get("content"))
                    read_info = call_to_read.get(tool_use_id)
                    if (
                        read_info is not None
                        and latest_msg_for_key.get(read_info[0], -1) > idx
                        and len(body) > 200
                    ):
                        latest_idx = latest_msg_for_key[read_info[0]]
                        stub = (
                            f"[Superseded read of {read_info[1]} — "
                            f"newer read appears at message #{latest_idx}]"
                        )
                        if len(stub) < len(body):
                            chars_saved += len(body) - len(stub)
                            new_blocks.append({**block, "content": stub})
                            changed = True
                            continue
                    if len(body) > _STALE_TOOL_CHAR_THRESHOLD:
                        condensed = _condense_stale_text(body)
                        if len(condensed) < len(body):
                            chars_saved += len(body) - len(condensed)
                            new_blocks.append({**block, "content": condensed})
                            changed = True
                            continue
                new_blocks.append(block)
            if changed:
                updated[idx] = _with_content(msg, new_blocks)
        elif role == "tool" and isinstance(content, str) and len(content) > _STALE_TOOL_CHAR_THRESHOLD:
            condensed = _condense_stale_text(content)
            if len(condensed) < len(content):
                chars_saved += len(content) - len(condensed)
                updated[idx] = _with_content(msg, condensed)

    return (updated if chars_saved > 0 else messages), chars_saved


__all__ = ["micro_compact_messages"]
