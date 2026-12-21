"""Reduce official CodeBuddy stream-json messages into Echo turn events."""

from __future__ import annotations

import asyncio
import hashlib
import json
import math
import re
from dataclasses import dataclass, field
from typing import Any

from runtime.execution.turn_governance import strip_control_tags_outside_fences

_DSML_FULL_TAG_RE = re.compile(
    r"^(</?)([|｜][^<>\n]{0,16}DSML[^<>\n]*)(>)",
    re.IGNORECASE,
)
_DSML_CONTAINER_NAME_RE = re.compile(
    r"(function_calls|tool_calls|calls|invoke)\b",
    re.IGNORECASE,
)
_DSML_PARTIAL_PREFIX_RE = re.compile(r"^<(?:|/|/?[|｜][^<>\n]{0,48})$")


class CodeBuddyError(RuntimeError):
    """An engine failure safe to display without raw upstream output."""


def reported_credits(usage: Any) -> float | None:
    value = usage.get("credit") if isinstance(usage, dict) else None
    return value if type(value) in (int, float) and math.isfinite(value) and value >= 0 else None


def _usage_tokens(usage: Any) -> dict[str, Any] | None:
    if not isinstance(usage, dict):
        return None

    def count(*keys: str) -> int:
        for key in keys:
            value = usage.get(key)
            if type(value) is int and value >= 0:
                return value
        return 0

    inp = count("input_tokens", "prompt_tokens", "inputTokens")
    out = count("output_tokens", "completion_tokens", "outputTokens")
    if not (inp or out):
        return None
    return {
        "input": inp,
        "output": out,
        **({"charged_credits": credit} if (credit := reported_credits(usage)) is not None else {}),
        "cache": {
            "read": count("cache_read_input_tokens", "cache_read_tokens", "cacheReadInputTokens"),
            "write": count("cache_creation_input_tokens", "cache_write_tokens"),
        },
    }


def tool_result_failed(value: Any, depth: int = 0) -> bool:
    """The CLI may omit is_error while preserving an MCP failure envelope."""
    from runtime.execution.tool_engine.tool_protocol import output_signals_error

    if depth > 8:
        return False
    if isinstance(value, str):
        try:
            return tool_result_failed(json.loads(value), depth + 1)
        except (ValueError, TypeError):
            return False
    if isinstance(value, list):
        return any(tool_result_failed(part, depth + 1) for part in value)
    if isinstance(value, dict):
        return bool(value.get("isError") is True or output_signals_error(value)) or any(
            tool_result_failed(value[key], depth + 1) for key in ("text", "content") if key in value
        )
    return False


def _shrink_json_strings(value: Any, *, max_str_len: int, depth: int = 0) -> Any:
    """Recursively copy a JSON-like structure, capping strings cleanly."""
    if depth > 6:
        return "…"
    if isinstance(value, str):
        if len(value) <= max_str_len:
            return value
        keep = max(0, max_str_len - 1)
        return value[:keep].rstrip() + "…"
    if isinstance(value, list):
        return [
            _shrink_json_strings(item, max_str_len=max_str_len, depth=depth + 1)
            for item in value[:10]
        ]
    if isinstance(value, dict):
        return {
            key: _shrink_json_strings(val, max_str_len=max_str_len, depth=depth + 1)
            for key, val in value.items()
        }
    return value


def _serialize_bounded_json(payload: Any, *, limit: int = 2000) -> str:
    """Serialize *payload* as valid, complete JSON within *limit* characters."""
    encoded = json.dumps(payload, ensure_ascii=False, default=str)
    if len(encoded) <= limit:
        return encoded
    if isinstance(payload, dict):
        # Shrink prose-heavy fields first, then all strings if needed.
        candidate: Any = dict(payload)
        for text_limit in (900, 600, 350, 180, 80, 32):
            shrunk = dict(candidate)
            for key in ("output", "result", "summary", "error"):
                if isinstance(shrunk.get(key), str):
                    val = shrunk[key]
                    if len(val) > text_limit:
                        shrunk[key] = val[: max(0, text_limit - 1)].rstrip() + "…"
            for list_key in ("results", "successes", "failures", "outputs"):
                if isinstance(shrunk.get(list_key), list):
                    shrunk[list_key] = _shrink_json_strings(
                        shrunk[list_key], max_str_len=max(40, text_limit // 2)
                    )
            encoded = json.dumps(shrunk, ensure_ascii=False, default=str)
            if len(encoded) <= limit:
                return encoded
        for global_limit in (400, 200, 100, 48, 24):
            shrunk_all = _shrink_json_strings(candidate, max_str_len=global_limit)
            encoded = json.dumps(shrunk_all, ensure_ascii=False, default=str)
            if len(encoded) <= limit:
                return encoded
        # Last resort: keep only compact scalar identity/status keys.
        minimal = {
            key: candidate[key]
            for key in ("agent_id", "success", "status", "session_id", "display_name")
            if key in candidate
        }
        if minimal:
            minimal_encoded = json.dumps(minimal, ensure_ascii=False, default=str)
            if len(minimal_encoded) <= limit:
                return minimal_encoded
        return "{}"
    for global_limit in (400, 200, 100, 48, 24):
        shrunk = _shrink_json_strings(payload, max_str_len=global_limit)
        encoded = json.dumps(shrunk, ensure_ascii=False, default=str)
        if len(encoded) <= limit:
            return encoded
    return json.dumps(str(payload)[: max(0, limit - 10)], ensure_ascii=False)


def tool_result_preview(value: Any, depth: int = 0) -> str:
    """Unwrap text transports before bounding the user-visible preview."""
    if depth > 8 or value is None:
        return ""
    if isinstance(value, str):
        try:
            parsed = json.loads(value)
        except (ValueError, TypeError):
            return value[:2000]
        return tool_result_preview(parsed, depth + 1)
    if isinstance(value, list):
        parts = [tool_result_preview(part, depth + 1) for part in value]
        parts = [p for p in parts if p]
        if len(parts) == 1:
            return parts[0][:2000] if not parts[0].startswith("{") else parts[0]
        joined = "\n".join(parts)
        return joined[:2000]
    if isinstance(value, dict):
        if "agent_id" in value and "success" in value:
            # Continuation identity and failure receipts must reach the UI.
            # Flattening a delegated result to its prose loses session_id and
            # makes a successful worker impossible to follow up with.
            receipt: dict[str, Any] = {
                key: value[key]
                for key in (
                    "agent_id",
                    "success",
                    "status",
                    "session_id",
                    "display_name",
                    "role_display_name",
                    "avatar",
                    "avatar_url",
                    "iteration_count",
                )
                if key in value
            }
            for key in ("output", "error", "summary"):
                val = value.get(key)
                if isinstance(val, str):
                    receipt[key] = val if len(val) <= 1200 else (val[:1199].rstrip() + "…")
            if isinstance(value.get("files_touched"), list):
                receipt["files_touched"] = value["files_touched"][:5]
            return _serialize_bounded_json(receipt, limit=2000)
        parts = [
            tool_result_preview(value[key], depth + 1)
            for key in ("stdout", "stderr", "error", "output", "text", "content")
            if key in value
        ]
        parts = [part for part in parts if part]
        if len(parts) == 1:
            single = parts[0]
            if single.startswith("{") and len(single) <= 2000:
                return single
            return single[:2000]
        if parts:
            return "\n".join(parts)[:2000]
    return _serialize_bounded_json(value, limit=2000)


_AUTH_FAILURE_SEQ = 0


def auth_failure_seq() -> int:
    """Counter bumped whenever a real call is rejected for authentication.

    A counter (not a timestamp) so ordering stays exact even when a probe and a
    failure land in the same coarse clock tick on Windows.
    """
    return _AUTH_FAILURE_SEQ


def note_auth_failure() -> None:
    global _AUTH_FAILURE_SEQ
    _AUTH_FAILURE_SEQ += 1


def failure_message(detail: str) -> str:
    """Classify failures into fixed copy; raw provider output may contain secrets."""
    detail = detail.lower()
    if any(
        term in detail
        for term in (
            "no available channel",
            "model_not_found",
            "model not found",
            "service info not found",
            "unknown model",
        )
    ):
        return "CodeBuddy 当前接口无法调用所选模型，请选择 CLI 默认模型或检查模型配置。"
    if re.search(r"\b401\b|unauthorized|invalid.api.key|authentication", detail):
        # A real call is stronger evidence than the cached account probe.
        note_auth_failure()
        return (
            "CodeBuddy 官方账号验证失败，请在 设置 → 模型 → 账号与本地 中"
            "点击「登录 / 重新授权」后重试。"
        )
    if any(term in detail for term in ("insufficient", "quota exceeded", "credit balance")):
        return "CodeBuddy 当前接口额度不足，请检查该接口的余额或配额。"
    if re.search(r"\b429\b|rate.limit", detail):
        return "CodeBuddy 当前接口请求过于频繁，请稍后重试。"
    return "CodeBuddy 执行失败，请检查当前接口和模型配置后重试。"


@dataclass
class _StreamingDsmlFilter:
    """Suppress unexecuted DSML tool-call markup during token streaming."""

    _pending: str = ""
    _suppressing_tag: str | None = None
    _saw_dsml: bool = False
    _fence: str = ""
    _at_line_start: bool = True

    def _advance_fence_state(self, emitted: str) -> None:
        for line in emitted.splitlines(keepends=True):
            if self._at_line_start:
                marker = re.match(r"^\s*(`{3,}|~{3,})", line)
                if marker:
                    tok = marker.group(1)
                    if not self._fence:
                        self._fence = tok
                    elif tok[0] == self._fence[0] and len(tok) >= len(self._fence):
                        self._fence = ""
            self._at_line_start = line.endswith(("\n", "\r"))

    def feed(self, delta: str) -> str:
        if not delta:
            return ""
        self._pending += delta
        out: list[str] = []
        while self._pending:
            if self._suppressing_tag is not None:
                close_re = re.compile(
                    rf"</[|｜][^<>\n]{{0,16}}DSML[^<>\n]{{0,16}}{self._suppressing_tag}\s*>",
                    re.IGNORECASE,
                )
                close_match = close_re.search(self._pending)
                if close_match is None:
                    self._pending = self._pending[-64:]
                    break
                self._pending = self._pending[close_match.end() :]
                self._suppressing_tag = None
                continue
            if self._fence:
                nl = self._pending.find("\n")
                if nl == -1:
                    break
                line = self._pending[: nl + 1]
                self._pending = self._pending[nl + 1 :]
                out.append(line)
                self._advance_fence_state(line)
                continue
            lt = self._pending.find("<")
            if lt == -1:
                out.append(self._pending)
                self._advance_fence_state(self._pending)
                self._pending = ""
                break
            if lt > 0:
                prefix = self._pending[:lt]
                out.append(prefix)
                self._advance_fence_state(prefix)
                self._pending = self._pending[lt:]
            tag_match = _DSML_FULL_TAG_RE.match(self._pending)
            if tag_match is not None:
                self._saw_dsml = True
                is_closing = tag_match.group(1) == "</"
                body = tag_match.group(2)
                self._pending = self._pending[tag_match.end() :]
                if not is_closing:
                    name_match = _DSML_CONTAINER_NAME_RE.search(body)
                    if name_match is not None:
                        self._suppressing_tag = name_match.group(1).lower()
                continue
            if len(self._pending) < 64 and _DSML_PARTIAL_PREFIX_RE.match(self._pending):
                break
            out.append(self._pending[0])
            self._advance_fence_state(self._pending[0])
            self._pending = self._pending[1:]
        return "".join(out)

    def flush(self) -> str:
        if self._suppressing_tag is not None:
            self._pending = ""
            return ""
        tail = self._pending
        self._pending = ""
        if tail:
            self._advance_fence_state(tail)
        return tail


@dataclass
class CodeBuddyEvents:
    tool_names: dict[str, str] = field(default_factory=dict)
    tool_aliases: dict[str, str] = field(default_factory=dict, init=False)
    messages: set[str] = field(default_factory=set)
    snapshots: dict[str, str] = field(default_factory=dict)
    tools: dict[str, str] = field(default_factory=dict)
    ended: set[str] = field(default_factory=set)
    text: str = ""
    partial: str = ""
    partial_by_message: dict[str, str] = field(default_factory=dict)
    active_message_id: str = ""
    completed: bool = False
    compaction_count: int = 0
    compacting: bool = False
    model: str = "auto"
    _dsml_filter: _StreamingDsmlFilter = field(default_factory=_StreamingDsmlFilter, init=False)

    def __post_init__(self) -> None:
        owners: dict[str, str] = {}
        for native, skill in self.tool_names.items():
            aliases = {native}
            if native.startswith("mcp__echo__"):
                # The official CLI replaces non-alphanumeric MCP-name
                # characters with underscores before sending model calls.
                aliases.add(re.sub(r"[^A-Za-z0-9_]", "_", native))
            for alias in aliases:
                if alias in owners and owners[alias] != native:
                    raise CodeBuddyError("当前角色的工具名称转换后发生冲突，请修复工具目录后重试。")
                owners[alias] = native
                self.tool_aliases[alias] = skill

    def consume(self, message: dict[str, Any]) -> list[dict[str, Any]]:
        kind = message.get("type")
        if self.completed and message.get("type") == "system":
            return []  # The official CLI repeats init metadata while shutting down.
        if self.completed:
            raise CodeBuddyError("CodeBuddy 在回合结束后发送了额外消息。")
        if message.get("parent_tool_use_id"):
            raise CodeBuddyError("CodeBuddy 返回了未授权的内置子代理消息。")
        if kind == "system" and message.get("subtype") == "status":
            if message.get("status") == "compacting" and not self.compacting:
                self.compaction_count += 1
                self.compacting = True
            elif message.get("status") is None:
                self.compacting = False
            return []
        if kind == "stream_event":
            event = message.get("event") or {}
            if event.get("type") == "message_start":
                self.active_message_id = str((event.get("message") or {}).get("id") or "")
            delta = event.get("delta") or {}
            if event.get("type") == "content_block_delta" and delta.get("type") == "text_delta":
                value = delta.get("text", "")
                if isinstance(value, str) and value:
                    identity = str(message.get("_messageId") or self.active_message_id)
                    if identity:
                        self.partial_by_message[identity] = (
                            self.partial_by_message.get(identity, "") + value
                        )
                    else:
                        self.partial += value
                    self.text += value
                    filtered = self._dsml_filter.feed(value)
                    return [{"type": "text_delta", "delta": filtered}] if filtered else []
            return []
        if kind in {"assistant", "user"}:
            return self._message(message)
        if kind == "result":
            return self._result(message)
        if kind == "system" and message.get("subtype") == "init":
            if isinstance(message.get("model"), str):
                self.model = message["model"]
            for server in message.get("mcp_servers", []):
                if server.get("name") == "echo" and server.get("status") != "connected":
                    raise CodeBuddyError("CodeBuddy 未能连接 Echo 工具。")
        return []

    def _message(self, envelope: dict[str, Any]) -> list[dict[str, Any]]:
        message = envelope.get("message") or {}
        # The CLI emits separate content blocks with one shared message.id.
        # Its envelope UUID identifies the block; message.id is only a fallback
        # for producers that deliver cumulative message snapshots.
        identity = str(envelope.get("uuid") or message.get("id") or "")
        fingerprint = hashlib.sha256(
            json.dumps([identity, message], sort_keys=True).encode()
        ).hexdigest()
        if fingerprint in self.messages:
            return []
        self.messages.add(fingerprint)
        events = []
        content = message.get("content") or []
        if not isinstance(content, list) or any(not isinstance(block, dict) for block in content):
            raise CodeBuddyError("CodeBuddy 返回了无效的消息内容。")
        if envelope["type"] == "assistant":
            text = "".join(
                str(block.get("text") or "") for block in content if block.get("type") == "text"
            )
            if envelope.get("isApiErrorMessage"):
                raise CodeBuddyError(failure_message(text))
            old = self.snapshots.get(identity, "") if identity else ""
            has_text = any(block.get("type") == "text" for block in content)
            if has_text and not text.startswith(old):
                raise CodeBuddyError("CodeBuddy 回答快照不一致。")
            if has_text:
                self.snapshots[identity] = text
            novel = text[len(old) :] if has_text else ""
            # A complete assistant snapshot repeats preceding stream deltas.
            stream_identity = str(envelope.get("_messageId") or message.get("id") or "")
            partial = self.partial_by_message.get(stream_identity, "") or self.partial
            if partial and novel:
                if not novel.startswith(partial):
                    raise CodeBuddyError("CodeBuddy 流式回答与最终消息不一致。")
                novel = novel[len(partial) :]
                if stream_identity in self.partial_by_message:
                    del self.partial_by_message[stream_identity]
                else:
                    self.partial = ""
            if novel:
                self.text += novel
                filtered = self._dsml_filter.feed(novel)
                if filtered:
                    events.append({"type": "text_delta", "delta": filtered})
        for block in content:
            if block.get("type") == "tool_use":
                call_id, native = str(block.get("id") or ""), str(block.get("name") or "")
                if not call_id or native not in self.tool_aliases:
                    label = (
                        native
                        if re.fullmatch(r"[A-Za-z][A-Za-z0-9_:-]{0,127}", native)
                        else "未知工具"
                    )
                    raise CodeBuddyError(f"CodeBuddy 请求了未授权的工具（{label}），本轮已停止。")
                if call_id not in self.tools:
                    self.tools[call_id] = self.tool_aliases[native]
                    events.append(
                        {
                            "type": "tool_start",
                            "tool_name": self.tools[call_id],
                            "tool_call_id": call_id,
                            "input_preview": block.get("input", {}),
                        }
                    )
            elif block.get("type") == "tool_result":
                call_id = str(block.get("tool_use_id") or "")
                if call_id in self.tools and call_id not in self.ended:
                    self.ended.add(call_id)
                    success = not block.get("is_error", False) and not tool_result_failed(
                        block.get("content")
                    )
                    events.append(
                        {
                            "type": "tool_end",
                            "tool_name": self.tools[call_id],
                            "tool_call_id": call_id,
                            "success": success,
                            "status": "success" if success else "error",
                            "output_preview": tool_result_preview(block.get("content")),
                        }
                    )
        return events

    def _result(self, message: dict[str, Any]) -> list[dict[str, Any]]:
        if message.get("is_error") or message.get("subtype") != "success":
            detail = json.dumps(message, ensure_ascii=False) + self.text
            raise CodeBuddyError(failure_message(detail))
        if self.tools.keys() - self.ended:
            raise CodeBuddyError("CodeBuddy 仍有未完成的工具调用，本轮未完成。")
        events = []
        if not self.text.strip() and isinstance(message.get("result"), str):
            self.text = message["result"]
            filtered = self._dsml_filter.feed(self.text)
            tail = self._dsml_filter.flush()
            combined = filtered + tail
            if combined:
                events.append({"type": "text_delta", "delta": combined})
        else:
            tail = self._dsml_filter.flush()
            if tail:
                events.append({"type": "text_delta", "delta": tail})
        cleaned = strip_control_tags_outside_fences(self.text)
        if (
            (self._dsml_filter._saw_dsml or cleaned != self.text.strip())
            and not cleaned
            and not self.tools
        ):
            raise CodeBuddyError(
                "模型输出了未执行的内部工具调用标签（DSML），未返回有效回答；请重试或切换其他模型。"
            )
        self.text = cleaned
        if not self.text.strip():
            raise CodeBuddyError("CodeBuddy 没有返回回答。")
        self.completed = True
        events.append(
            {
                "type": "react_completed",
                "success": True,
                "terminated_reason": "completed",
                "completion_receipt": {
                    "engine": "codebuddy",
                    "model": self.model,
                    "tokens": _usage_tokens(message.get("usage")),
                    "compaction_count": self.compaction_count,
                },
            }
        )
        return events


def _safe_acp_tool_name(name: str) -> str:
    return name if re.fullmatch(r"[A-Za-z][A-Za-z0-9_.:-]{0,127}", name) else "tool"


def _extract_acp_chunk_text(content: Any) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, dict):
        if content.get("type") == "text":
            return str(content.get("text") or "")
        inner = content.get("content")
        if inner is not None:
            return _extract_acp_chunk_text(inner)
    if isinstance(content, list):
        return "".join(_extract_acp_chunk_text(item) for item in content)
    return ""


@dataclass
class CodeBuddyAcpEvents:
    """Consume CodeBuddy ACP ``session/update`` and terminal prompt results."""

    tool_names: dict[str, str] = field(default_factory=dict)
    tool_aliases: dict[str, str] = field(default_factory=dict, init=False)
    tools: dict[str, str] = field(default_factory=dict)
    tool_output_seen: dict[str, str] = field(default_factory=dict, init=False)
    echo_call_ids: set[str] = field(default_factory=set)
    ended: set[str] = field(default_factory=set)
    text: str = ""
    # One provider call can publish both normalized and raw usage snapshots.
    usage_by_message: dict[tuple[str, str], dict[str, Any]] = field(default_factory=dict)
    completed: bool = False
    model: str = "auto"
    _dsml_filter: _StreamingDsmlFilter = field(default_factory=_StreamingDsmlFilter, init=False)

    def __post_init__(self) -> None:
        owners: dict[str, str] = {}
        bare_candidates: dict[str, list[tuple[str, str]]] = {}
        for native, skill in self.tool_names.items():
            aliases = {native, re.sub(r"[^A-Za-z0-9_]", "_", native)}
            if native.startswith("mcp_echo_"):
                bare = native.removeprefix("mcp_echo_")
                aliases.add(f"mcp__echo__{bare}")
                bare_candidates.setdefault(bare, []).append((native, skill))
            elif native.startswith("mcp__echo__"):
                bare = native.removeprefix("mcp__echo__")
                aliases.add(f"mcp_echo_{bare}")
                bare_candidates.setdefault(bare, []).append((native, skill))
            for alias in aliases:
                if alias in owners and owners[alias] != native:
                    raise CodeBuddyError("当前角色的工具名称转换后发生冲突，请修复工具目录后重试。")
                owners[alias] = native
                self.tool_aliases[alias] = skill
        for bare, pairs in bare_candidates.items():
            if len(pairs) == 1 and bare not in owners:
                self.tool_aliases[bare] = pairs[0][1]

    def _resolve_tool(self, raw_name: str) -> tuple[str, bool]:
        if raw_name in self.tool_aliases:
            return self.tool_aliases[raw_name], True
        if raw_name.startswith(("mcp__echo__", "mcp_echo_")):
            return _safe_acp_tool_name(raw_name), True
        return (_safe_acp_tool_name(raw_name) if raw_name else "tool"), False

    def is_echo_tool_call(self, call_id: str) -> bool:
        return call_id in self.echo_call_ids

    def observe_tool_call_hint(self, update: dict[str, Any]) -> None:
        """Record Echo MCP ownership eagerly from ``session/update`` before queue drain."""
        if str(update.get("sessionUpdate") or "").strip().lower() != "tool_call":
            return
        call_id = str(update.get("toolCallId") or "").strip()
        raw_name = str(update.get("title") or "").strip()
        if call_id and self._resolve_tool(raw_name)[1]:
            self.echo_call_ids.add(call_id)

    def consume_update(self, update: dict[str, Any]) -> list[dict[str, Any]]:
        if self.completed:
            raise CodeBuddyError("CodeBuddy 在回合结束后发送了额外消息。")
        kind = str(update.get("sessionUpdate") or "").strip().lower()
        if kind == "agent_thought_chunk":
            delta = _extract_acp_chunk_text(update.get("content"))
            return [{"type": "thinking_delta", "delta": delta}] if delta else []
        if kind == "agent_message_chunk":
            delta = _extract_acp_chunk_text(update.get("content"))
            if delta:
                self.text += delta
                filtered = self._dsml_filter.feed(delta)
                return [{"type": "text_delta", "delta": filtered}] if filtered else []
            return []
        if kind == "tool_call":
            return self._tool_call(update)
        if kind == "tool_call_update":
            return self._tool_call_update(update)
        if kind == "usage_update":
            meta = update.get("_meta")
            if isinstance(meta, dict):
                tokens = _usage_tokens(meta.get("usage"))
                request_id = meta.get("codebuddy.ai/requestId")
                message_id = meta.get("codebuddy.ai/messageId")
                if tokens and isinstance(request_id, str) and isinstance(message_id, str):
                    prior = self.usage_by_message.get((request_id, message_id), {})
                    if "charged_credits" in prior:
                        tokens.setdefault("charged_credits", prior["charged_credits"])
                    self.usage_by_message[request_id, message_id] = tokens
            return []
        return []

    def _tool_call(self, update: dict[str, Any]) -> list[dict[str, Any]]:
        call_id = str(update.get("toolCallId") or "").strip()
        if not call_id:
            return []
        raw_name = str(update.get("title") or "").strip()
        raw_input = update.get("rawInput")
        canonical, is_echo = self._resolve_tool(raw_name)
        if is_echo:
            self.echo_call_ids.add(call_id)
        if call_id in self.tools:
            return []
        self.tools[call_id] = canonical
        return [
            {
                "type": "tool_start",
                "tool_name": canonical,
                "tool_call_id": call_id,
                "input_preview": raw_input if isinstance(raw_input, dict) else {},
            }
        ]

    def _tool_call_update(self, update: dict[str, Any]) -> list[dict[str, Any]]:
        call_id = str(update.get("toolCallId") or "").strip()
        if not call_id:
            return []
        status = str(update.get("status") or "").strip().lower()
        canonical = self.tools.setdefault(call_id, "tool")
        content = update.get("content")
        if status not in {"completed", "failed"}:
            if call_id in self.ended or content is None:
                return []
            chunk = _extract_acp_chunk_text(content)
            if not chunk:
                return []
            prev = self.tool_output_seen.get(call_id, "")
            if prev and chunk.startswith(prev):
                delta = chunk[len(prev) :]
                self.tool_output_seen[call_id] = chunk
            else:
                delta = chunk
                self.tool_output_seen[call_id] = prev + chunk
            if not delta:
                return []
            return [
                {
                    "type": "tool_output_delta",
                    "tool_name": canonical,
                    "tool_call_id": call_id,
                    "delta": delta,
                }
            ]
        if call_id in self.ended:
            return []
        self.ended.add(call_id)
        self.tool_output_seen.pop(call_id, None)
        preview_raw = _extract_acp_chunk_text(content) if content is not None else ""
        success = status != "failed" and not tool_result_failed(content)
        return [
            {
                "type": "tool_end",
                "tool_name": canonical,
                "tool_call_id": call_id,
                "success": success,
                "status": "success" if success else "error",
                "output_preview": tool_result_preview(preview_raw or content),
            }
        ]

    def finish(
        self,
        result: dict[str, Any],
        effective_controls: dict[str, Any] | None = None,
    ) -> list[dict[str, Any]]:
        stop_reason = str(result.get("stopReason") or "end_turn").strip().lower()
        if stop_reason == "cancelled":
            raise asyncio.CancelledError()
        if result.get("isError") or result.get("error") or stop_reason == "error":
            detail = json.dumps(result, ensure_ascii=False, default=str) + self.text
            raise CodeBuddyError(failure_message(detail))
        if self.tools.keys() - self.ended:
            raise CodeBuddyError("CodeBuddy 仍有未完成的工具调用，本轮未完成。")
        trailing = self._dsml_filter.flush()
        cleaned = strip_control_tags_outside_fences(self.text)
        if (
            (self._dsml_filter._saw_dsml or cleaned != self.text.strip())
            and not cleaned
            and not self.tools
        ):
            raise CodeBuddyError(
                "模型输出了未执行的内部工具调用标签（DSML），未返回有效回答；请重试或切换其他模型。"
            )
        self.text = cleaned
        if not self.text.strip():
            raise CodeBuddyError("CodeBuddy 没有返回回答。")
        self.completed = True
        tokens = _usage_tokens(result.get("usage"))
        reported = self._reported_turn_usage(result)
        if tokens is None:
            tokens = reported
        elif (
            reported
            and "charged_credits" in reported
            and all(tokens[key] == reported[key] for key in ("input", "output"))
        ):
            tokens.setdefault("charged_credits", reported["charged_credits"])
        receipt: dict[str, Any] = {
            "engine": "codebuddy",
            "model": self.model,
            "tokens": tokens,
            "compaction_count": 0,
        }
        if effective_controls is not None:
            receipt["effective_controls"] = effective_controls
        meta = result.get("_meta")
        if isinstance(meta, dict) and isinstance(meta.get("codebuddy.ai/requestId"), str):
            receipt["request_id"] = meta["codebuddy.ai/requestId"]
        events: list[dict[str, Any]] = []
        if trailing:
            events.append({"type": "text_delta", "delta": trailing})
        events.append(
            {
                "type": "react_completed",
                "success": True,
                "terminated_reason": "completed",
                "completion_receipt": receipt,
            }
        )
        return events

    def _reported_turn_usage(self, result: dict[str, Any]) -> dict[str, Any] | None:
        # session/load may replay earlier calls. Attribute only the completed request.
        meta = result.get("_meta")
        request_id = meta.get("codebuddy.ai/requestId") if isinstance(meta, dict) else None
        calls = [usage for (req, _), usage in self.usage_by_message.items() if req == request_id]
        if not calls:
            return None
        return {
            "input": sum(call["input"] for call in calls),
            "output": sum(call["output"] for call in calls),
            **(
                {"charged_credits": sum(call["charged_credits"] for call in calls)}
                if all("charged_credits" in call for call in calls)
                else {}
            ),
            "cache": {key: sum(call["cache"][key] for call in calls) for key in ("read", "write")},
        }
