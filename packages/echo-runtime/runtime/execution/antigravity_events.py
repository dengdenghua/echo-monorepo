"""Reduce official Antigravity CLI stream-json messages into Echo turn events."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from typing import Any

from runtime.execution.codebuddy_events import tool_result_failed, tool_result_preview


class AntigravityError(RuntimeError):
    """An engine failure safe to display without raw upstream output."""


def failure_message(detail: str) -> str:
    """Classify failures into fixed copy; raw provider output may contain secrets."""
    lowered = detail.lower()
    if any(
        term in lowered
        for term in (
            "invalid model selection",
            "not recognized as a known model",
            "model_not_found",
            "unknown model",
            "unsupported model",
        )
    ):
        return "Antigravity CLI 当前账号不支持或未识别所选模型，请切换模型或检查套餐权限。"
    if re.search(
        r"\b401\b|\b403\b|authentication required|unauthorized|unauthenticated|please login|credentials",
        lowered,
    ):
        return "Antigravity CLI 尚未登录或授权已失效，请在终端运行 agy 完成 Google 登录后重试。"
    if re.search(r"\b429\b|rate.limit|resource_exhausted|quota", lowered):
        return "Antigravity CLI 请求过于频繁或配额不足，请稍后或开启 AI Credits 后重试。"
    return "Antigravity CLI 执行失败，请检查登录状态、网络代理与模型配置后重试。"


def _safe_tool_name(name: str) -> str:
    return name if re.fullmatch(r"[A-Za-z][A-Za-z0-9_.:-]{0,127}", name) else "tool"


@dataclass
class AntigravityEvents:
    """Consume NDJSON events emitted by ``agy --output-format stream-json``."""

    tool_names: dict[str, str] = field(default_factory=dict)
    tool_aliases: dict[str, str] = field(default_factory=dict, init=False)
    tools: dict[str, str] = field(default_factory=dict)
    ended: set[str] = field(default_factory=set)
    text: str = ""
    completed: bool = False
    model: str = "auto"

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
                    raise AntigravityError(
                        "当前角色的工具名称转换后发生冲突，请修复工具目录后重试。"
                    )
                owners[alias] = native
                self.tool_aliases[alias] = skill
        for bare, pairs in bare_candidates.items():
            if len(pairs) == 1 and bare not in owners:
                self.tool_aliases[bare] = pairs[0][1]

    def _canonical_tool(self, raw_name: str, params: Any) -> str:
        if raw_name in self.tool_aliases:
            return self.tool_aliases[raw_name]
        if raw_name == "call_mcp_tool" and isinstance(params, dict):
            mcp_name = str(params.get("ToolName") or params.get("tool_name") or "").strip()
            for candidate in (f"mcp_echo_{mcp_name}", f"mcp__echo__{mcp_name}", mcp_name):
                if candidate in self.tool_aliases:
                    return self.tool_aliases[candidate]
            if mcp_name:
                return _safe_tool_name(mcp_name)
        return _safe_tool_name(raw_name) if raw_name else "tool"

    def consume(self, message: dict[str, Any]) -> list[dict[str, Any]]:
        if self.completed:
            raise AntigravityError("Antigravity CLI 在回合结束后发送了额外消息。")
        kind = str(message.get("event") or message.get("type") or "").strip().lower()
        if kind == "init":
            init_payload = message.get("init") if isinstance(message.get("init"), dict) else message
            model = init_payload.get("model") if isinstance(init_payload, dict) else None
            if isinstance(model, str) and model.strip():
                self.model = model.strip()
            return []
        if kind == "step_update":
            step = message.get("step_update")
            if isinstance(step, dict):
                return self._step_update(step)
            return []
        if kind == "result":
            res = message.get("result")
            return self._result(res if isinstance(res, dict) else message)
        if kind == "error":
            raise AntigravityError(failure_message(json.dumps(message, ensure_ascii=False)))
        return []

    def _step_update(self, step: dict[str, Any]) -> list[dict[str, Any]]:
        step_type = str(step.get("step_type") or "").strip().lower()
        if step_type == "agent_response":
            delta = step.get("text_delta")
            if isinstance(delta, str) and delta:
                self.text += delta
                return [{"type": "text_delta", "delta": delta}]
            return []
        if step_type == "tool":
            return self._tool_step(step)
        return []

    @staticmethod
    def _tool_input_preview(raw_name: str, params: Any) -> dict[str, Any]:
        if not isinstance(params, dict):
            return {}
        if raw_name == "call_mcp_tool":
            nested = (
                params.get("Arguments")
                if isinstance(params.get("Arguments"), dict)
                else params.get("arguments")
            )
            if isinstance(nested, dict):
                return nested
        return params

    def _tool_step(self, step: dict[str, Any]) -> list[dict[str, Any]]:
        state = str(step.get("state") or "").strip().upper()
        step_index = step.get("step_index")
        info = step.get("tool_info") if isinstance(step.get("tool_info"), dict) else {}
        call_id = str(
            info.get("call_id")
            or step.get("tool_id")
            or (f"step-{step_index}" if step_index is not None else "")
        ).strip()
        if not call_id:
            return []
        raw_name = str(info.get("name") or step.get("tool_name") or "").strip()
        params = info.get("parameters")
        canonical = self.tools.get(call_id) or self._canonical_tool(raw_name, params)
        events: list[dict[str, Any]] = []
        if call_id not in self.tools:
            self.tools[call_id] = canonical
            events.append(
                {
                    "type": "tool_start",
                    "tool_name": canonical,
                    "tool_call_id": call_id,
                    "input_preview": AntigravityEvents._tool_input_preview(raw_name, params),
                }
            )
        is_error_state = state in {"ERROR", "FAILED", "CANCELLED"}
        if (state == "DONE" or is_error_state) and call_id not in self.ended:
            self.ended.add(call_id)
            output = info.get("output")
            error_obj = info.get("error")
            if output is None and error_obj is not None:
                output = error_obj
            if output is None and is_error_state:
                output = f"tool {state.lower()}"
            success = (
                (not is_error_state) and (not bool(error_obj)) and (not tool_result_failed(output))
            )
            events.append(
                {
                    "type": "tool_end",
                    "tool_name": self.tools[call_id],
                    "tool_call_id": call_id,
                    "success": success,
                    "status": "success" if success else "error",
                    "output_preview": tool_result_preview(output),
                }
            )
        return events

    def _result(self, result: dict[str, Any]) -> list[dict[str, Any]]:
        status = str(result.get("status") or "").strip().upper()
        if status and status != "SUCCESS":
            detail = json.dumps(result, ensure_ascii=False) + self.text
            raise AntigravityError(failure_message(detail))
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
        fallback = result.get("response")
        if not self.text.strip() and isinstance(fallback, str) and fallback.strip():
            self.text = fallback
            events.append({"type": "text_delta", "delta": fallback})
        if not self.text.strip():
            if result.get("denied_actions"):
                raise AntigravityError("Antigravity CLI 工具权限被拒绝，无法继续执行。")
            raise AntigravityError("Antigravity CLI 没有返回回答。")
        self.completed = True
        usage = result.get("usage")
        events.append(
            {
                "type": "react_completed",
                "success": True,
                "terminated_reason": "completed",
                "completion_receipt": {
                    "engine": "antigravity",
                    "model": self.model,
                    "tokens": self._tokens(usage),
                },
            }
        )
        return events

    @staticmethod
    def _tokens(usage: Any) -> dict[str, Any] | None:
        if not isinstance(usage, dict):
            return None

        def count(*keys: str) -> int:
            for key in keys:
                value = usage.get(key)
                if type(value) is int and value >= 0:
                    return value
            return 0

        return {
            "input": count("input_tokens", "prompt_tokens"),
            "output": count("output_tokens", "completion_tokens"),
            "cache": {"read": count("cache_read_tokens", "cache_read_input_tokens"), "write": 0},
        }
