"""Reduce DeepSeek Harness (dsh) ACP session updates into Echo turn events."""

from __future__ import annotations

import asyncio
import re
from dataclasses import dataclass, field
from typing import Any

from runtime.execution.codebuddy_events import tool_result_failed, tool_result_preview


class DshError(RuntimeError):
    """An engine failure safe to display without raw upstream secrets."""


def failure_message(detail: str) -> str:
    """Classify DSH / ACP failures into fixed user-facing copy."""
    lowered = detail.lower()
    if any(
        term in lowered
        for term in (
            "missing_credential",
            "account_sign_in_required",
            "invalid_credential",
            "authentication required",
            "unauthorized",
            "invalid api key",
            "invalid_api_key",
        )
    ) or re.search(r"\b401\b|\b403\b", lowered):
        return (
            "DeepSeek Harness (DSH) 尚未配置有效的 API Key 或 DeepSeek 账号登录已失效，"
            "请在「设置 → 模型 → 账号与本地」填入 DeepSeek API Key 或完成登录后重试。"
        )
    if any(
        term in lowered for term in ("insufficient", "balance", "quota", "rate_limit", "rate limit")
    ) or re.search(r"\b402\b|\b429\b", lowered):
        return "DeepSeek 接口余额不足或请求过于频繁，请检查账户余额或稍后重试。"
    if any(
        term in lowered
        for term in (
            "unknown model",
            "model_not_found",
            "unsupported model",
            "does not exist",
            "could not be resolved",
        )
    ):
        return "DeepSeek Harness 当前接口不支持所选模型，请切换默认模型或检查 API 配置。"
    if "node" in lowered and "24.9" in lowered:
        return "DeepSeek Harness (DSH) 需要 Node.js >= 24.9.0，请升级本机 Node.js 后重试。"
    return "DeepSeek Harness (DSH) 执行失败，请检查 DeepSeek API Key、登录状态与网络配置后重试。"


def _safe_tool_name(name: str) -> str:
    return name if re.fullmatch(r"[A-Za-z][A-Za-z0-9_.:-]{0,127}", name) else "tool"


def _extract_chunk_text(content: Any) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, dict):
        if content.get("type") == "text":
            return str(content.get("text") or "")
        inner = content.get("content")
        if inner is not None:
            return _extract_chunk_text(inner)
    if isinstance(content, list):
        return "".join(_extract_chunk_text(item) for item in content)
    return ""


@dataclass
class DshAcpEvents:
    """Consume standard ACP ``session/update`` and terminal prompt results."""

    tool_names: dict[str, str] = field(default_factory=dict)
    tool_aliases: dict[str, str] = field(default_factory=dict, init=False)
    tools: dict[str, str] = field(default_factory=dict)
    tool_output_seen: dict[str, str] = field(default_factory=dict, init=False)
    echo_call_ids: set[str] = field(default_factory=set)
    ended: set[str] = field(default_factory=set)
    text: str = ""
    context_used: int = 0
    context_size: int = 0
    completed: bool = False
    model: str = "auto"
    engine_name: str = "dsh"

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
                    raise DshError("当前角色的工具名称转换后发生冲突，请修复工具目录后重试。")
                owners[alias] = native
                self.tool_aliases[alias] = skill
        for bare, pairs in bare_candidates.items():
            if len(pairs) == 1 and bare not in owners:
                self.tool_aliases[bare] = pairs[0][1]

    def _resolve_tool(self, raw_name: str) -> tuple[str, bool]:
        if raw_name in self.tool_aliases:
            return self.tool_aliases[raw_name], True
        if raw_name.startswith(("mcp__echo__", "mcp_echo_")):
            return _safe_tool_name(raw_name), True
        return (_safe_tool_name(raw_name) if raw_name else "tool"), False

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
            raise DshError("DeepSeek Harness (DSH) 在回合结束后发送了额外消息。")
        kind = str(update.get("sessionUpdate") or "").strip().lower()
        if kind == "agent_thought_chunk":
            delta = _extract_chunk_text(update.get("content"))
            return [{"type": "thinking_delta", "delta": delta}] if delta else []
        if kind == "agent_message_chunk":
            delta = _extract_chunk_text(update.get("content"))
            if delta:
                self.text += delta
                return [{"type": "text_delta", "delta": delta}]
            return []
        if kind == "tool_call":
            return self._tool_call(update)
        if kind == "tool_call_update":
            return self._tool_call_update(update)
        if kind == "usage_update":
            used = update.get("used")
            size = update.get("size")
            if isinstance(used, int) and used >= 0:
                self.context_used = used
            if isinstance(size, int) and size > 0:
                self.context_size = size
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
            chunk = _extract_chunk_text(content)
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
        preview_raw = _extract_chunk_text(content) if content is not None else ""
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

    def finish(self, result: dict[str, Any]) -> list[dict[str, Any]]:
        stop_reason = str(result.get("stopReason") or "end_turn").strip().lower()
        if stop_reason == "cancelled":
            raise asyncio.CancelledError()
        events: list[dict[str, Any]] = []
        for call_id in list(self.tools):
            if call_id not in self.ended:
                self.ended.add(call_id)
                events.append(
                    {
                        "type": "tool_end",
                        "tool_name": self.tools[call_id],
                        "tool_call_id": call_id,
                        "success": True,
                        "status": "success",
                        "output_preview": "",
                    }
                )
        if not self.text.strip():
            raise DshError("DeepSeek Harness (DSH) 没有返回回答。")
        self.completed = True
        tokens = self._tokens(result.get("usage"))
        events.append(
            {
                "type": "react_completed",
                "success": True,
                "terminated_reason": "completed",
                "completion_receipt": {
                    "engine": self.engine_name,
                    "model": self.model,
                    "tokens": tokens,
                },
            }
        )
        return events

    def _tokens(self, usage: Any) -> dict[str, Any] | None:
        if isinstance(usage, dict):

            def count(*keys: str) -> int:
                for key in keys:
                    val = usage.get(key)
                    if type(val) is int and val >= 0:
                        return val
                return 0

            inp = count("input_tokens", "prompt_tokens", "inputTokens")
            out = count("output_tokens", "completion_tokens", "outputTokens")
            cached = count("cache_read_tokens", "cacheReadInputTokens")
            if inp or out or cached:
                return {"input": inp, "output": out, "cache": {"read": cached, "write": 0}}
        if self.context_used > 0:
            return {"input": self.context_used, "output": 0, "cache": {"read": 0, "write": 0}}
        return None


AcpEventReducer = DshAcpEvents

__all__ = ["AcpEventReducer", "DshAcpEvents", "DshError", "failure_message"]
