"""Reduce official Google Gemini CLI stream-json messages into Echo turn events."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from typing import Any

from runtime.execution.codebuddy_events import tool_result_failed, tool_result_preview


class GeminiError(RuntimeError):
    """An engine failure safe to display without raw upstream output."""


def failure_message(detail: str) -> str:
    """Classify failures into fixed copy; raw provider output may contain secrets."""
    lowered = detail.lower()
    if any(
        term in lowered
        for term in ("model_not_found", "not found for api version", "unknown model", "unsupported model")
    ):
        return "Gemini CLI 当前接口无法调用所选模型，请切换默认模型或检查账号权限。"
    if re.search(
        r"\b401\b|\b403\b|unauthorized|unauthenticated|invalid.api.key|authentication|please login|credentials",
        lowered,
    ):
        return "Google Gemini CLI 登录或 API Key 验证失败，请在终端运行 gemini 完成登录后重试。"
    if re.search(r"\b429\b|rate.limit|resource_exhausted|quota", lowered):
        return "Google Gemini CLI 请求过于频繁或配额不足，请稍后重试。"
    return "Gemini CLI 执行失败，请检查登录状态、网络代理与模型配置后重试。"


def _extract_message_text(content: Any) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts: list[str] = []
        for block in content:
            if isinstance(block, str):
                parts.append(block)
            elif isinstance(block, dict):
                text = block.get("text")
                if isinstance(text, str):
                    parts.append(text)
        return "".join(parts)
    return ""


@dataclass
class GeminiEvents:
    """Consume JSONL events emitted by ``gemini --output-format stream-json``."""

    tool_names: dict[str, str] = field(default_factory=dict)
    tool_aliases: dict[str, str] = field(default_factory=dict, init=False)
    tools: dict[str, str] = field(default_factory=dict)
    ended: set[str] = field(default_factory=set)
    text: str = ""
    partial: str = ""
    snapshot: str = ""
    completed: bool = False
    model: str = "auto"

    def __post_init__(self) -> None:
        owners: dict[str, str] = {}
        bare_candidates: dict[str, list[tuple[str, str]]] = {}
        for native, skill in self.tool_names.items():
            aliases = {
                native,
                re.sub(r"[^A-Za-z0-9_]", "_", native),
            }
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
                    raise GeminiError("当前角色的工具名称转换后发生冲突，请修复工具目录后重试。")
                owners[alias] = native
                self.tool_aliases[alias] = skill
        for bare, pairs in bare_candidates.items():
            if len(pairs) == 1 and bare not in owners:
                self.tool_aliases[bare] = pairs[0][1]

    def consume(self, message: dict[str, Any]) -> list[dict[str, Any]]:
        if self.completed:
            raise GeminiError("Gemini CLI 在回合结束后发送了额外消息。")
        kind = str(message.get("type") or "").strip().lower()
        if kind == "init":
            model = message.get("model")
            if isinstance(model, str) and model.strip():
                self.model = model.strip()
            return []
        if kind == "message":
            return self._message(message)
        if kind == "tool_use":
            return self._tool_use(message)
        if kind == "tool_result":
            return self._tool_result(message)
        if kind == "error":
            return self._error(message)
        if kind == "result":
            return self._result(message)
        return []

    def _message(self, message: dict[str, Any]) -> list[dict[str, Any]]:
        role = str(message.get("role") or "assistant").strip().lower()
        if role != "assistant":
            return []
        chunk = _extract_message_text(message.get("content"))
        if not chunk:
            return []
        if message.get("delta") is True:
            self.partial += chunk
            self.text += chunk
            return [{"type": "text_delta", "delta": chunk}]
        if self.partial:
            if chunk.startswith(self.partial):
                novel = chunk[len(self.partial) :]
                self.partial = ""
                self.snapshot = chunk
                if novel:
                    self.text += novel
                    return [{"type": "text_delta", "delta": novel}]
                return []
            self.partial = ""
        if self.snapshot and chunk.startswith(self.snapshot):
            novel = chunk[len(self.snapshot) :]
            self.snapshot = chunk
            if novel:
                self.text += novel
                return [{"type": "text_delta", "delta": novel}]
            return []
        self.snapshot = chunk
        self.text += chunk
        return [{"type": "text_delta", "delta": chunk}]

    def _tool_use(self, message: dict[str, Any]) -> list[dict[str, Any]]:
        call_id = str(message.get("tool_id") or message.get("id") or "").strip()
        native = str(message.get("tool_name") or message.get("name") or "").strip()
        if not call_id or native not in self.tool_aliases:
            label = (
                native
                if re.fullmatch(r"[A-Za-z][A-Za-z0-9_:-]{0,127}", native)
                else "未知工具"
            )
            raise GeminiError(f"Gemini CLI 请求了未授权的工具（{label}），本轮已停止。")
        if call_id in self.tools:
            return []
        canonical = self.tool_aliases[native]
        self.tools[call_id] = canonical
        self.partial = ""
        self.snapshot = ""
        params = message.get("parameters")
        if params is None:
            params = message.get("input")
        return [
            {
                "type": "tool_start",
                "tool_name": canonical,
                "tool_call_id": call_id,
                "input_preview": params if isinstance(params, dict) else {},
            }
        ]

    def _tool_result(self, message: dict[str, Any]) -> list[dict[str, Any]]:
        call_id = str(message.get("tool_id") or message.get("tool_use_id") or "").strip()
        if call_id not in self.tools or call_id in self.ended:
            return []
        self.ended.add(call_id)
        output = message.get("output")
        if output is None and "error" in message:
            output = message.get("error")
        status = str(message.get("status") or "").strip().lower()
        success = status != "error" and message.get("is_error") is not True and not tool_result_failed(
            output
        )
        return [
            {
                "type": "tool_end",
                "tool_name": self.tools[call_id],
                "tool_call_id": call_id,
                "success": success,
                "status": "success" if success else "error",
                "output_preview": tool_result_preview(output),
            }
        ]

    def _error(self, message: dict[str, Any]) -> list[dict[str, Any]]:
        if str(message.get("severity") or "").strip().lower() == "warning":
            return []
        detail = json.dumps(message, ensure_ascii=False)
        raise GeminiError(failure_message(detail))

    def _result(self, message: dict[str, Any]) -> list[dict[str, Any]]:
        status = str(message.get("status") or "").strip().lower()
        if status and status != "success":
            detail = json.dumps(message, ensure_ascii=False) + self.text
            raise GeminiError(failure_message(detail))
        if message.get("is_error") is True:
            detail = json.dumps(message, ensure_ascii=False) + self.text
            raise GeminiError(failure_message(detail))
        if self.tools.keys() - self.ended:
            raise GeminiError("Gemini CLI 仍有未完成的工具调用，本轮未完成。")
        events: list[dict[str, Any]] = []
        fallback = message.get("response") or message.get("result")
        if not self.text.strip() and isinstance(fallback, str) and fallback.strip():
            self.text = fallback
            events.append({"type": "text_delta", "delta": fallback})
        if not self.text.strip():
            raise GeminiError("Gemini CLI 没有返回回答。")
        self.completed = True
        stats = message.get("stats") or message.get("usage")
        events.append(
            {
                "type": "react_completed",
                "success": True,
                "terminated_reason": "completed",
                "completion_receipt": {
                    "engine": "gemini",
                    "model": self.model,
                    "tokens": self._tokens(stats),
                },
            }
        )
        return events

    @staticmethod
    def _tokens(stats: Any) -> dict[str, Any] | None:
        if not isinstance(stats, dict):
            return None

        def count(*keys: str) -> int:
            for key in keys:
                value = stats.get(key)
                if type(value) is int and value >= 0:
                    return value
            return 0

        return {
            "input": count("input_tokens", "prompt_tokens"),
            "output": count("output_tokens", "completion_tokens"),
            "cache": {
                "read": count("cached", "cache_read_input_tokens"),
                "write": 0,
            },
        }
