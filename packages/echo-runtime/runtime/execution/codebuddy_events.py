"""Reduce official CodeBuddy stream-json messages into Echo turn events."""

from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass, field
from typing import Any


class CodeBuddyError(RuntimeError):
    """An engine failure safe to display without raw upstream output."""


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


def failure_message(detail: str) -> str:
    """Classify failures into fixed copy; raw provider output may contain secrets."""
    detail = detail.lower()
    if any(term in detail for term in ("no available channel", "model_not_found", "unknown model")):
        return "CodeBuddy 当前接口无法调用所选模型，请选择 CLI 默认模型或检查模型配置。"
    if re.search(r"\b401\b|unauthorized|invalid.api.key|authentication", detail):
        return "CodeBuddy 官方账号验证失败，请在官方 CLI 使用 /login 登录中国站后重试。"
    if any(term in detail for term in ("insufficient", "quota exceeded", "credit balance")):
        return "CodeBuddy 当前接口额度不足，请检查该接口的余额或配额。"
    if re.search(r"\b429\b|rate.limit", detail):
        return "CodeBuddy 当前接口请求过于频繁，请稍后重试。"
    return "CodeBuddy 执行失败，请检查当前接口和模型配置后重试。"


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
                    return [{"type": "text_delta", "delta": value}]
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
                events.append({"type": "text_delta", "delta": novel})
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
            events.append({"type": "text_delta", "delta": self.text})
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
                    "tokens": self._tokens(message.get("usage")),
                    "compaction_count": self.compaction_count,
                },
            }
        )
        return events

    @staticmethod
    def _tokens(usage: Any) -> dict[str, Any] | None:
        if not isinstance(usage, dict):
            return None

        def count(key: str) -> int:
            value = usage.get(key, 0)
            return value if type(value) is int and value >= 0 else 0

        return {
            "input": count("input_tokens"),
            "output": count("output_tokens"),
            "cache": {
                "read": count("cache_read_input_tokens"),
                "write": count("cache_creation_input_tokens"),
            },
        }
