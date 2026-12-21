"""Thin Text-Tool Wire Adapter for non-native ``tool_use`` LLM backends.

Drives models / proxies without native function calling through Echo's
native agent loop by translating:
1. ``request.tools`` -> compact, prefix-stable system instructions;
2. structured ``tool_use`` / ``tool_result`` history -> ``<tool_call>`` /
   ``<tool_result>`` blocks; and
3. streamed/completed ``<tool_call>`` envelopes -> ``ToolCall`` objects
   and ``ModelStreamEvent(type="tool_use", ...)`` events.
"""

from __future__ import annotations

import json
import re
from collections.abc import Iterator, Sequence
from dataclasses import replace
from typing import Any
from uuid import uuid4

from runtime.platform.models.llm import (
    Message,
    ModelRequest,
    ModelResponse,
    ModelRouter,
    ModelStreamEvent,
    ToolCall,
)
from runtime.sensing.model_router.provider import ProviderCapabilities

_TOOL_CALL_TAG = "<tool_call"
_ATTR_ENVELOPE_RE = re.compile(
    r'<tool_call\s+name=["\']([A-Za-z0-9_.:-]+)["\']\s*>(.*?)</tool_call>',
    re.DOTALL | re.IGNORECASE,
)
_JSON_ENVELOPE_RE = re.compile(
    r"<tool_call\s*>(.*?)</tool_call>",
    re.DOTALL | re.IGNORECASE,
)
_TRAILING_PARTIAL_RE = re.compile(r"<tool_call\b[^>]*>.*\Z", re.DOTALL | re.IGNORECASE)


def _summarize_schema(schema: Any) -> str:
    if not isinstance(schema, dict):
        return "{}"
    props = schema.get("properties")
    if not isinstance(props, dict) or not props:
        return "{}"
    required = set(schema.get("required") or [])
    parts: list[str] = []
    for name in sorted(props):
        meta = props.get(name) if isinstance(props.get(name), dict) else {}
        ptype = str(meta.get("type") or "any")
        req_mark = "*" if name in required else ""
        parts.append(f"{name}{req_mark}: {ptype}")
    return "{" + ", ".join(parts[:12]) + (", ..." if len(parts) > 12 else "") + "}"


def format_tools_as_text_prompt(tools: Sequence[Any]) -> str:
    """Render tool schemas as a compact, prefix-stable text protocol spec."""
    if not tools:
        return ""
    lines = [
        "TEXT TOOL PROTOCOL:",
        "Invoke tools by emitting one or more XML envelopes and then stopping:",
        '<tool_call name="tool_name">{"arg": "value"}</tool_call>',
        "Only call tools from the catalog below. When no more tools are needed, answer directly.",
        "",
        "AVAILABLE TOOLS:",
    ]
    for spec in tools:
        name = str(
            spec.get("name") if isinstance(spec, dict) else getattr(spec, "name", "")
        ).strip()
        if not name:
            continue
        raw_desc = str(
            (
                spec.get("description")
                if isinstance(spec, dict)
                else getattr(spec, "description", "")
            )
            or ""
        )
        one_line_desc = " ".join(raw_desc.split())[:180]
        schema = (
            spec.get("inputSchema") or spec.get("input_schema")
            if isinstance(spec, dict)
            else getattr(spec, "input_schema", None)
        )
        sig = _summarize_schema(schema)
        lines.append(f"- {name}{sig}: {one_line_desc}")
    return "\n".join(lines)


def _format_assistant_blocks(blocks: list[Any]) -> str:
    chunks: list[str] = []
    for block in blocks:
        if isinstance(block, dict):
            btype = block.get("type")
            if btype == "tool_use":
                name = str(block.get("name") or "").strip()
                payload = json.dumps(block.get("input") or {}, ensure_ascii=False)
                if name:
                    chunks.append(f'<tool_call name="{name}">{payload}</tool_call>')
            elif btype == "text":
                text = str(block.get("text") or "").strip()
                if text:
                    chunks.append(text)
    return "\n".join(chunks)


def _format_user_or_tool_blocks(blocks: list[Any]) -> str:
    chunks: list[str] = []
    for block in blocks:
        if isinstance(block, dict):
            btype = block.get("type")
            if btype == "tool_result":
                tid = str(block.get("tool_use_id") or "")
                is_err = ' error="true"' if block.get("is_error") else ""
                raw_content = block.get("content")
                body = (
                    raw_content
                    if isinstance(raw_content, str)
                    else json.dumps(raw_content, ensure_ascii=False, default=str)
                )
                chunks.append(f'<tool_result id="{tid}"{is_err}>{body}</tool_result>')
            elif btype == "text":
                text = str(block.get("text") or "").strip()
                if text:
                    chunks.append(text)
    return "\n".join(chunks)


def adapt_messages_for_text_backend(
    messages: Sequence[Message],
    tools: Sequence[Any],
) -> list[Message]:
    """Flatten structured tool blocks into text envelopes for non-tool routers."""
    adapted: list[Message] = []
    protocol_prompt = format_tools_as_text_prompt(tools)
    inserted_protocol = not protocol_prompt

    for msg in messages:
        if (
            not inserted_protocol
            and msg.role == "system"
            and not getattr(msg, "cache_volatile", False)
        ):
            adapted.append(msg)
            continue
        if not inserted_protocol:
            adapted.append(Message(role="system", content=protocol_prompt))
            inserted_protocol = True

        content = msg.content
        if isinstance(content, list):
            if msg.role == "assistant":
                rendered = _format_assistant_blocks(content)
            else:
                rendered = _format_user_or_tool_blocks(content)
            adapted.append(
                Message(role="user" if msg.role == "tool" else msg.role, content=rendered)
            )
        elif msg.role == "tool":
            adapted.append(Message(role="user", content=f"<tool_result>{content}</tool_result>"))
        else:
            adapted.append(msg)

    if not inserted_protocol and protocol_prompt:
        adapted.insert(0, Message(role="system", content=protocol_prompt))
    return adapted


def _build_tool_call(name: str, raw_args: Any) -> ToolCall:
    parsed_args: dict[str, Any] = {}
    err: str | None = None
    if isinstance(raw_args, dict):
        parsed_args = raw_args
    elif isinstance(raw_args, str):
        candidate = raw_args.strip() or "{}"
        try:
            loaded = json.loads(candidate)
            if isinstance(loaded, dict):
                parsed_args = loaded
            else:
                err = "tool arguments must decode to a JSON object"
        except json.JSONDecodeError as exc:
            err = f"invalid JSON arguments: {exc}"
    else:
        err = "unsupported tool arguments payload"
    return ToolCall(
        id=f"txtcall_{uuid4().hex[:12]}",
        name=name.strip(),
        input=parsed_args,
        arguments_error=err,
    )


def parse_text_tool_calls(
    text: str,
    *,
    allowed_names: set[str] | None = None,
) -> tuple[str, list[ToolCall]]:
    """Extract ``<tool_call>`` envelopes and return ``(visible_text, tool_calls)``."""
    if not text or _TOOL_CALL_TAG not in text.lower():
        return text, []

    calls: list[ToolCall] = []
    spans: list[tuple[int, int]] = []

    for match in _ATTR_ENVELOPE_RE.finditer(text):
        name, body = match.group(1).strip(), match.group(2)
        if allowed_names is not None and name not in allowed_names:
            continue
        calls.append(_build_tool_call(name, body))
        spans.append(match.span())

    for match in _JSON_ENVELOPE_RE.finditer(text):
        start, end = match.span()
        if any(s <= start and end <= e for s, e in spans):
            continue
        body = match.group(1).strip()
        try:
            decoded = json.loads(body)
        except json.JSONDecodeError:
            continue
        if not isinstance(decoded, dict):
            continue
        name = str(decoded.get("name") or decoded.get("tool") or "").strip()
        if not name or (allowed_names is not None and name not in allowed_names):
            continue
        raw_args = decoded.get("arguments")
        if raw_args is None:
            raw_args = decoded.get("input", {})
        calls.append(_build_tool_call(name, raw_args))
        spans.append((start, end))

    if not spans:
        return text, []

    spans.sort()
    kept: list[str] = []
    cursor = 0
    for start, end in spans:
        if start > cursor:
            kept.append(text[cursor:start])
        cursor = max(cursor, end)
    kept.append(text[cursor:])
    visible = "".join(kept).strip()
    return visible, calls


class TextToolAdapterRouter(ModelRouter):
    """Thin wire adapter that lets text-only routers run on ``echo-native``."""

    def __init__(self, inner: ModelRouter, *, model: str | None = None) -> None:
        self._inner = inner
        self._model = model
        base_caps = getattr(inner, "capabilities", None)
        if isinstance(base_caps, ProviderCapabilities):
            self.capabilities = replace(base_caps, supports_tool_use=True)
        else:
            self.capabilities = ProviderCapabilities(
                supports_tool_use=True,
                supports_streaming=hasattr(inner, "call_stream"),
                default_model=str(model or ""),
            )

    def _adapt_request(self, request: ModelRequest) -> tuple[ModelRequest, set[str]]:
        allowed = {
            str(getattr(spec, "name", "") or "").strip()
            for spec in (request.tools or ())
            if getattr(spec, "name", None)
        }
        adapted_messages = adapt_messages_for_text_backend(request.messages, request.tools or ())
        adapted_req = request.model_copy(
            update={
                "messages": adapted_messages,
                "tools": [],
                "require_tool_use": False,
            }
        )
        return adapted_req, allowed

    def call(self, request: ModelRequest) -> ModelResponse:
        adapted_req, allowed = self._adapt_request(request)
        resp = self._inner.call(adapted_req)
        if resp.tool_calls:
            return resp
        visible, calls = parse_text_tool_calls(resp.text or "", allowed_names=allowed or None)
        if not calls:
            return resp
        return resp.model_copy(
            update={
                "text": visible,
                "tool_calls": calls,
                "finish_reason": "tool_use",
            }
        )

    def call_stream(self, request: ModelRequest) -> Iterator[ModelStreamEvent]:
        adapted_req, allowed = self._adapt_request(request)
        raw_chunks: list[str] = []
        emitted_len = 0
        final_resp: ModelResponse | None = None

        for event in self._inner.call_stream(adapted_req):
            if event.type == "text_delta" and event.delta:
                raw_chunks.append(event.delta)
                joined = "".join(raw_chunks)
                safe_prefix = _TRAILING_PARTIAL_RE.sub("", joined)
                if len(safe_prefix) > emitted_len:
                    delta = safe_prefix[emitted_len:]
                    emitted_len = len(safe_prefix)
                    if delta:
                        yield ModelStreamEvent(type="text_delta", delta=delta)
            elif event.type == "done":
                final_resp = event.final
            elif event.type in {"tool_use", "thinking_delta"}:
                yield event

        full_text = "".join(raw_chunks)
        if not full_text and final_resp is not None:
            full_text = final_resp.text or ""
        visible, calls = parse_text_tool_calls(full_text, allowed_names=allowed or None)
        if not calls and len(visible) > emitted_len:
            tail = visible[emitted_len:]
            if tail:
                yield ModelStreamEvent(type="text_delta", delta=tail)
        for tc in calls:
            yield ModelStreamEvent(type="tool_use", tool_call=tc)

        if final_resp is not None:
            if calls:
                final_resp = final_resp.model_copy(
                    update={
                        "text": visible,
                        "tool_calls": list(final_resp.tool_calls or ()) + calls,
                        "finish_reason": "tool_use",
                    }
                )
            elif not final_resp.text and visible:
                final_resp = final_resp.model_copy(update={"text": visible})
        else:
            final_resp = ModelResponse(
                text=visible,
                tool_calls=calls,
                finish_reason="tool_use" if calls else "stop",
                model=request.model,
            )
        yield ModelStreamEvent(type="done", final=final_resp)

    def __getattr__(self, name: str) -> Any:
        return getattr(self._inner, name)
