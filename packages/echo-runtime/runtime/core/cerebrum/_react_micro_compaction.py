"""Zero-LLM L1/L2 micro-compaction for ReAct hot-path message histories.

Applied before L3 full middle-slice folding or LLM summarisation inside
:func:`runtime.core.cerebrum._react_context_helpers._compress_context` and
proactively in code mode via :func:`evict_superseded_file_reads`:

* **L2 (Superseded file-read folding):** When the same file path is read and
  later re-read or edited (via ``tool_use``/``tool_result`` OR text-ReAct
  ``Action:``/``Observation:``), earlier reads outside the recent
  ``protect_tail`` window are folded into a short pointer noting the later
  read/edit message index.
* **L1 (Stale large observation pruning):** Oversized ``tool_result`` blocks or
  ``tool`` messages outside the protected tail are condensed into head+tail
  excerpts with explicit omission counts, keeping error signals buffered
  wider so tracebacks remain diagnosable.
"""

from __future__ import annotations

import re
from typing import Any

from runtime.core.cerebrum._react_parsing_tools import _parse_action

_READ_TOOL_NAMES: frozenset[str] = frozenset(
    {"read_file", "read_file_range", "view_file", "file_read", "read", "cat", "open_file"}
)
_WRITE_TOOL_NAMES: frozenset[str] = frozenset(
    {
        "write_text_file",
        "edit_file",
        "multi_edit_file",
        "edit_text_file",
        "edit_code",
        "str_replace",
        "write_file",
        "create_file",
        "apply_patch",
    }
)
_PATH_KEYS: tuple[str, ...] = ("path", "file_path", "target_file", "filepath", "file")
_STALE_TOOL_CHAR_THRESHOLD = 1_200
_SUPERSEDED_TEXT_OBS_MIN_CHARS = 250
_NORMAL_HEAD_CHARS = 220
_NORMAL_TAIL_CHARS = 160
_ERROR_HEAD_CHARS = 380
_ERROR_TAIL_CHARS = 360
_ERROR_SIGNAL_RE = re.compile(
    r"(?:traceback|exception|error:|failed|assertionerror|syntaxerror)",
    re.IGNORECASE,
)
_TEXT_ACTION_LINE_RE = re.compile(r"^(?:Action|动作)\s*[:：]\s*(.+)$", re.MULTILINE)
_PATCH_PATH_RE = re.compile(
    r"^(?:\*\*\*\s+(?:Update|Add|Delete)\s+File:\s*|\+\+\+\s+(?:b/)?)(.+?)\s*$",
    re.MULTILINE,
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


def _norm_path(raw: str) -> str:
    return raw.strip().replace("\\", "/").lstrip("./").lower()


def _extract_path_from_args(args: Any) -> str | None:
    if not isinstance(args, dict):
        return None
    for key in _PATH_KEYS:
        raw_path = args.get(key)
        if isinstance(raw_path, str) and raw_path.strip():
            return raw_path.strip()
    return None


def _extract_patch_paths(patch_text: Any) -> list[str]:
    if not isinstance(patch_text, str) or not patch_text:
        return []
    paths: list[str] = []
    for match in _PATCH_PATH_RE.finditer(patch_text):
        candidate = match.group(1).strip()
        if candidate and candidate != "/dev/null":
            paths.append(candidate)
    return paths


def _extract_read_target(block: dict[str, Any]) -> tuple[str, str, str, str] | None:
    if block.get("type") != "tool_use":
        return None
    name = str(block.get("name") or "").strip().lower()
    if name not in _READ_TOOL_NAMES:
        return None
    call_id = str(block.get("id") or "").strip()
    tool_input = block.get("input")
    raw_path = _extract_path_from_args(tool_input)
    if not call_id or not raw_path or not isinstance(tool_input, dict):
        return None
    norm = _norm_path(raw_path)
    start = tool_input.get("start_line") or tool_input.get("StartLine") or ""
    end = tool_input.get("end_line") or tool_input.get("EndLine") or ""
    range_key = f"{norm}:{start}-{end}" if (start or end) else norm
    return call_id, norm, range_key, raw_path


def _extract_write_norm_paths(name: str, args: Any) -> list[str]:
    lower = name.strip().lower()
    if lower not in _WRITE_TOOL_NAMES or not isinstance(args, dict):
        return []
    if lower == "apply_patch":
        return [_norm_path(p) for p in _extract_patch_paths(args.get("patch"))]
    raw_path = _extract_path_from_args(args)
    return [_norm_path(raw_path)] if raw_path else []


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


def _superseded_info(
    *,
    idx: int,
    norm_path: str,
    range_key: str,
    latest_edit_for_path: dict[str, int],
    latest_read_for_key: dict[str, int],
) -> tuple[int, str] | None:
    edit_idx = latest_edit_for_path.get(norm_path, -1)
    read_idx = max(latest_read_for_key.get(range_key, -1), latest_read_for_key.get(norm_path, -1))
    if edit_idx > idx and edit_idx >= read_idx:
        return edit_idx, "edit"
    if read_idx > idx:
        return read_idx, "read"
    return None


def micro_compact_messages(
    messages: list,
    *,
    protect_tail: int = 8,
    evict_only: bool = False,
) -> tuple[list, int]:
    """Apply L2 superseded file-read folding and (optionally) L1 stale output pruning.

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

    # Map each read tool_use_id -> (norm_path, range_key, display_path), plus text-ReAct obs indices.
    call_to_read: dict[str, tuple[str, str, str]] = {}
    text_obs_to_read: dict[int, tuple[str, str, str]] = {}
    latest_read_for_key: dict[str, int] = {}
    latest_edit_for_path: dict[str, int] = {}

    for idx, msg in enumerate(messages):
        content = _msg_content(msg)
        if isinstance(content, list):
            for block in content:
                if not isinstance(block, dict):
                    continue
                parsed = _extract_read_target(block)
                if parsed is not None:
                    call_id, norm, range_key, display_path = parsed
                    call_to_read[call_id] = (norm, range_key, display_path)
                    latest_read_for_key[range_key] = idx
                    continue
                if block.get("type") == "tool_use":
                    bname = str(block.get("name") or "")
                    for wpath in _extract_write_norm_paths(bname, block.get("input")):
                        latest_edit_for_path[wpath] = idx
            continue

        if _msg_role(msg) == "assistant" and isinstance(content, str) and content:
            read_targets: list[tuple[str, str, str]] = []
            for m in _TEXT_ACTION_LINE_RE.finditer(content):
                act = _parse_action(m.group(1).strip())
                if act is None:
                    continue
                aname, aargs = act
                lower = aname.strip().lower()
                if lower in _READ_TOOL_NAMES:
                    raw_path = _extract_path_from_args(aargs)
                    if raw_path:
                        norm = _norm_path(raw_path)
                        start = aargs.get("start_line") or aargs.get("StartLine") or ""
                        end = aargs.get("end_line") or aargs.get("EndLine") or ""
                        rkey = f"{norm}:{start}-{end}" if (start or end) else norm
                        latest_read_for_key[rkey] = idx
                        read_targets.append((norm, rkey, raw_path))
                else:
                    for wpath in _extract_write_norm_paths(lower, aargs):
                        latest_edit_for_path[wpath] = idx
            if len(read_targets) == 1 and idx + 1 < len(messages):
                nxt = messages[idx + 1]
                nxt_txt = _msg_content(nxt)
                if (
                    _msg_role(nxt) == "user"
                    and isinstance(nxt_txt, str)
                    and nxt_txt.lstrip().startswith(("Observation:", "观察:"))
                ):
                    text_obs_to_read[idx + 1] = read_targets[0]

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
                    if read_info is not None and len(body) > 200:
                        sup = _superseded_info(
                            idx=idx,
                            norm_path=read_info[0],
                            range_key=read_info[1],
                            latest_edit_for_path=latest_edit_for_path,
                            latest_read_for_key=latest_read_for_key,
                        )
                        if sup is not None:
                            latest_idx, touch_kind = sup
                            stub = (
                                f"[Superseded read of {read_info[2]} — "
                                f"newer {touch_kind} appears at message #{latest_idx}]"
                            )
                            if len(stub) < len(body):
                                chars_saved += len(body) - len(stub)
                                new_blocks.append({**block, "content": stub})
                                changed = True
                                continue
                    if not evict_only and len(body) > _STALE_TOOL_CHAR_THRESHOLD:
                        condensed = _condense_stale_text(body)
                        if len(condensed) < len(body):
                            chars_saved += len(body) - len(condensed)
                            new_blocks.append({**block, "content": condensed})
                            changed = True
                            continue
                new_blocks.append(block)
            if changed:
                updated[idx] = _with_content(msg, new_blocks)
        elif idx in text_obs_to_read and isinstance(content, str):
            if len(content) > _SUPERSEDED_TEXT_OBS_MIN_CHARS:
                norm_path, range_key, display_path = text_obs_to_read[idx]
                sup = _superseded_info(
                    idx=idx,
                    norm_path=norm_path,
                    range_key=range_key,
                    latest_edit_for_path=latest_edit_for_path,
                    latest_read_for_key=latest_read_for_key,
                )
                if sup is not None:
                    latest_idx, touch_kind = sup
                    stub = (
                        f"Observation: [Superseded read of {display_path} — "
                        f"newer {touch_kind} appears at message #{latest_idx}]"
                    )
                    if len(stub) < len(content):
                        chars_saved += len(content) - len(stub)
                        updated[idx] = _with_content(msg, stub)
        elif (
            not evict_only
            and role == "tool"
            and isinstance(content, str)
            and len(content) > _STALE_TOOL_CHAR_THRESHOLD
        ):
            condensed = _condense_stale_text(content)
            if len(condensed) < len(content):
                chars_saved += len(content) - len(condensed)
                updated[idx] = _with_content(msg, condensed)

    return (updated if chars_saved > 0 else messages), chars_saved


def evict_superseded_file_reads(
    messages: list,
    *,
    protect_tail: int = 4,
) -> tuple[list, int]:
    """Fold only file reads superseded by a later edit or re-read."""
    return micro_compact_messages(messages, protect_tail=protect_tail, evict_only=True)


__all__ = ["evict_superseded_file_reads", "micro_compact_messages"]
