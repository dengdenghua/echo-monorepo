"""Shared OpenAI-compatible SSE stream parser.

Every provider that speaks the ``/v1/chat/completions`` wire format
(Oct, OpenAI, DeepSeek, Kimi, Gemini-compat, vLLM, Ollama, …)
emits the same SSE shape::

    data: {"choices":[{"delta":{"content":"tok"}}]}
    data: {"choices":[{"delta":{"content":"en"}}]}
    data: [DONE]

This module provides a single ``iter_openai_sse`` generator that
turns an ``httpx`` streaming response into ``ModelStreamEvent``
objects. Router subclasses call it from their ``call_stream()``
override — no per-provider SSE parsing needed.

Adding a new OpenAI-compat provider
------------------------------------

1. Subclass ``ModelRouter`` (or duck-type it).
2. In ``call_stream()``, open an ``httpx.stream("POST", ...)`` with
   ``stream=True`` in the JSON payload.
3. Pass the response to ``iter_openai_sse(response, model=..., provider=...)``.
4. ``yield from`` the result. Done.
"""

from __future__ import annotations

import json
from collections.abc import Callable, Iterator
from typing import Any

from ._response_parsers import tool_call_from_arguments
from .models import CostEntry, ModelResponse, ModelStreamEvent
from .openai_compat_providers import (
    InlineReasoningSplitter,
    extract_openai_compat_cache_usage,
    extract_openai_compat_reasoning,
    extract_openai_compat_usage,
)


def _merge_stream_usage(chunk: dict[str, Any], totals: list[int]) -> None:
    chunk_input, chunk_output = extract_openai_compat_usage(chunk)
    if chunk_input or chunk_output:
        totals[0] = chunk_input
        totals[1] = chunk_output
    cache_read, cache_create = extract_openai_compat_cache_usage(chunk)
    if cache_read:
        totals[2] = cache_read
    if cache_create:
        totals[3] = cache_create


class _OpenAISseAssembler:
    """Mutable accumulator for OpenAI-compat SSE chunks."""

    def __init__(self, *, model: str, provider: str, cost_usd: float) -> None:
        self.model = model
        self.provider = provider
        self.cost_usd = cost_usd
        self.accumulated: list[str] = []
        self.accumulated_reasoning: list[str] = []
        self.inline_reasoning_splitter = InlineReasoningSplitter()
        self.tool_state: dict[int, dict[str, Any]] = {}
        self.usage_totals = [0, 0, 0, 0]
        self.finish_reason = "stop"
        self.event_data_lines: list[str] = []

    def _consume_tool_call_delta(
        self,
        *,
        index: int,
        call_id: str,
        fn_name: Any,
        args_piece: Any,
    ) -> Iterator[ModelStreamEvent]:
        slot = self.tool_state.setdefault(
            index,
            {"id": call_id, "name": "", "arguments": ""},
        )
        if call_id:
            slot["id"] = call_id
        if fn_name and str(fn_name) != slot["name"]:
            slot["name"] = str(fn_name)
            yield ModelStreamEvent(
                type="tool_call_delta",
                index=index,
                call_id=slot["id"],
                name=slot["name"],
            )
        if isinstance(args_piece, dict):
            args_json = json.dumps(args_piece, ensure_ascii=False)
            slot["arguments"] = args_json
            yield ModelStreamEvent(
                type="tool_call_delta",
                index=index,
                call_id=slot["id"],
                name=slot["name"],
                arguments_delta=args_json,
            )
        elif args_piece:
            args_fragment = str(args_piece)
            slot["arguments"] += args_fragment
            yield ModelStreamEvent(
                type="tool_call_delta",
                index=index,
                call_id=slot["id"],
                name=slot["name"],
                arguments_delta=args_fragment,
            )

    def dispatch_payload(self, payload: str, *, parsed: Any = None):
        if parsed is not None:
            chunk = parsed
        else:
            payload = payload.strip()
            if not payload:
                return False
            if payload == "[DONE]":
                return True
            try:
                chunk = json.loads(payload)
            except json.JSONDecodeError:
                return False
        _merge_stream_usage(chunk, self.usage_totals)

        choices = chunk.get("choices") or []
        if not choices:
            return False
        chunk_finish = choices[0].get("finish_reason")
        if isinstance(chunk_finish, str) and chunk_finish:
            self.finish_reason = chunk_finish
        delta = choices[0].get("delta") or {}
        if reasoning_piece := extract_openai_compat_reasoning(delta):
            self.accumulated_reasoning.append(reasoning_piece)
            yield ModelStreamEvent(type="thinking_delta", delta=reasoning_piece)

        if raw_piece := _render_content_delta(delta.get("content")):
            piece, inline_reasoning = self.inline_reasoning_splitter.feed(raw_piece)
            if inline_reasoning:
                self.accumulated_reasoning.append(inline_reasoning)
                yield ModelStreamEvent(type="thinking_delta", delta=inline_reasoning)
            if piece:
                self.accumulated.append(piece)
                yield ModelStreamEvent(type="text_delta", delta=piece)

        raw_tool_calls = delta.get("tool_calls") or []
        if isinstance(raw_tool_calls, list):
            for raw_call in raw_tool_calls:
                if not isinstance(raw_call, dict):
                    continue
                fn = raw_call.get("function")
                yield from self._consume_tool_call_delta(
                    index=int(raw_call.get("index", 0) or 0),
                    call_id=str(raw_call["id"]) if raw_call.get("id") else "",
                    fn_name=fn.get("name") if isinstance(fn, dict) else None,
                    args_piece=fn.get("arguments") if isinstance(fn, dict) else None,
                )

        legacy_fn = delta.get("function_call")
        if isinstance(legacy_fn, dict):
            yield from self._consume_tool_call_delta(
                index=0,
                call_id="function_call_0",
                fn_name=legacy_fn.get("name"),
                args_piece=legacy_fn.get("arguments"),
            )
        return False

    def dispatch_or_buffer(self, value: str):
        if value == "[DONE]":
            return (yield from self.dispatch_payload(value))
        try:
            parsed_chunk = json.loads(value.strip())
        except json.JSONDecodeError:
            self.event_data_lines.append(value)
            return False
        return (yield from self.dispatch_payload(value, parsed=parsed_chunk))

    def flush_event(self):
        if not self.event_data_lines:
            return False
        payload = "\n".join(self.event_data_lines)
        self.event_data_lines.clear()
        return (yield from self.dispatch_payload(payload))

    def finalize_events(self) -> Iterator[ModelStreamEvent]:
        tool_calls: list[Any] = []
        if self.tool_state:
            for index in sorted(self.tool_state):
                slot = self.tool_state[index]
                tool_calls.append(
                    tool_call_from_arguments(
                        call_id=str(slot.get("id") or ""),
                        name=str(slot.get("name") or ""),
                        value=slot.get("arguments"),
                    )
                )
                yield ModelStreamEvent(type="tool_use", tool_call=tool_calls[-1])

        tail_content, tail_reasoning = self.inline_reasoning_splitter.flush()
        if tail_reasoning:
            self.accumulated_reasoning.append(tail_reasoning)
            yield ModelStreamEvent(type="thinking_delta", delta=tail_reasoning)
        if tail_content:
            self.accumulated.append(tail_content)
            yield ModelStreamEvent(type="text_delta", delta=tail_content)

        yield ModelStreamEvent(
            type="done",
            final=ModelResponse(
                text="".join(self.accumulated),
                thinking="".join(self.accumulated_reasoning),
                input_tokens=self.usage_totals[0],
                output_tokens=self.usage_totals[1],
                cache_read_tokens=self.usage_totals[2],
                cache_creation_tokens=self.usage_totals[3],
                model=self.model,
                provider=self.provider,
                tool_calls=tool_calls,
                finish_reason=self.finish_reason,
                cost=CostEntry(
                    tokens_in=self.usage_totals[0],
                    tokens_out=self.usage_totals[1],
                    usd=self.cost_usd,
                ),
            ),
        )


def iter_openai_sse(
    response: Any,
    *,
    model: str = "",
    provider: str = "openai_compat",
    cost_usd: float = 0.0,
    cancelled: Callable[[], bool] | None = None,
) -> Iterator[ModelStreamEvent]:
    """Parse an httpx streaming response of OpenAI-compat SSE chunks."""
    import logging as _logging

    assembler = _OpenAISseAssembler(model=model, provider=provider, cost_usd=cost_usd)
    try:
        line_iter = response.iter_lines()
    except Exception:  # noqa: BLE001
        line_iter = iter(())

    while True:
        try:
            line = next(line_iter)
        except StopIteration:
            break
        except Exception as exc:  # noqa: BLE001
            if cancelled is not None and cancelled():
                return
            _logging.getLogger(__name__).warning(
                "openai-compat stream cut short (%s) — finalising on accumulated text",
                exc.__class__.__name__,
            )
            break
        if isinstance(line, bytes):
            line = line.decode("utf-8", errors="ignore")
        line = line.rstrip("\r")
        if not line:
            if (yield from assembler.flush_event()):
                break
            continue
        if line.startswith(":"):
            continue
        if line.startswith("data:"):
            value = line[5:]
            value = value[1:] if value.startswith(" ") else value
            if assembler.event_data_lines:
                assembler.event_data_lines.append(value)
            elif (yield from assembler.dispatch_or_buffer(value)):
                break
            continue
        if not assembler.event_data_lines and (yield from assembler.dispatch_payload(line)):
            break

    if cancelled is not None and cancelled():
        return
    if assembler.event_data_lines:
        yield from assembler.flush_event()
    yield from assembler.finalize_events()


def _render_content_delta(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, str):
        return value
    if isinstance(value, list):
        parts: list[str] = []
        for item in value:
            if isinstance(item, dict):
                text = item.get("text") or item.get("content")
                if isinstance(text, str):
                    parts.append(text)
            elif isinstance(item, str):
                parts.append(item)
        return "".join(parts)
    return json.dumps(value, ensure_ascii=False, default=str)
