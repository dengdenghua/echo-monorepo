# ruff: noqa: E402 — module-level imports below are intentionally late

from __future__ import annotations

import contextlib
import os
import threading
from typing import Any
from uuid import uuid4

from runtime.adapters.instrumentation import record_gen_ai_cost, trace_stage
from runtime.platform.models import CostEntry
from runtime.sensing.model_router.prefix_stability import canonicalize_json_schema

from ._response_parsers import tool_call_from_arguments
from .models import (
    DEFAULT_USER_AGENT,
    LLMResponseFormatError,
    Message,
    ModelRequest,
    ModelResponse,
    ModelRouter,
    ModelStreamEvent,
)

try:
    import httpx  # type: ignore[import-untyped]

    HTTPX_AVAILABLE = True
except ImportError:  # pragma: no cover
    HTTPX_AVAILABLE = False
    httpx = None  # type: ignore[assignment]


DEFAULT_API_BASE = "https://generativelanguage.googleapis.com/v1beta"
VERTEX_EXPRESS_API_BASE = "https://aiplatform.googleapis.com/v1/publishers/google"


_THOUGHT_SIGNATURES_BY_CALL_ID: dict[str, str] = {}
_THOUGHT_SIGNATURES_LOCK = threading.Lock()
_MAX_THOUGHT_SIGNATURES = 2048


def _remember_thought_signature(call_id: str, signature: Any) -> None:
    if not call_id or not isinstance(signature, str) or not signature:
        return
    with _THOUGHT_SIGNATURES_LOCK:
        _THOUGHT_SIGNATURES_BY_CALL_ID[call_id] = signature
        while len(_THOUGHT_SIGNATURES_BY_CALL_ID) > _MAX_THOUGHT_SIGNATURES:
            oldest = next(iter(_THOUGHT_SIGNATURES_BY_CALL_ID))
            _THOUGHT_SIGNATURES_BY_CALL_ID.pop(oldest, None)


def _lookup_thought_signature(call_id: str | None) -> str | None:
    if not call_id:
        return None
    with _THOUGHT_SIGNATURES_LOCK:
        return _THOUGHT_SIGNATURES_BY_CALL_ID.get(call_id)


def resolve_gemini_base_url(base_url: str | None) -> str:
    """Normalize a Gemini API base URL while preserving explicit endpoints."""
    cleaned_base = (base_url or "").strip().rstrip("/")
    return cleaned_base or DEFAULT_API_BASE


_DEFAULT_INPUT_USD_PER_TOKEN = 1.25e-7
_DEFAULT_OUTPUT_USD_PER_TOKEN = 5e-7


class GeminiRouterError(LLMResponseFormatError):
    pass


from .provider import Provider, ProviderCapabilities


class GeminiModelRouter(Provider, ModelRouter):
    provider_name = "gemini"
    capabilities = ProviderCapabilities(
        supports_vision=True,
        supports_tool_use=True,
        supports_streaming=True,
        supports_prompt_cache=True,  # Gemini 2.5+/3.x/4.x implicit prefix cache & cachedContentTokenCount
        supports_structured_output=True,
        default_model="gemini-2.5-flash",
        pricing_hint="low",
    )

    def __init__(
        self,
        *,
        api_key: str | None = None,
        default_model: str = "gemini-2.5-flash",
        base_url: str = DEFAULT_API_BASE,
        env_var_name: str = "GEMINI_API_KEY",
        timeout_seconds: float = 60.0,
        pricing_per_1k: dict[str, tuple[float, float]] | None = None,
        extra_headers: dict[str, str] | None = None,
        client: Any = None,
    ) -> None:
        if not HTTPX_AVAILABLE:
            raise GeminiRouterError(
                "httpx not installed · `pip install httpx` (or install extras: '.[web]')",
            )
        self.api_key = api_key if api_key is not None else os.environ.get(env_var_name, "")
        self.base_url = resolve_gemini_base_url(base_url)
        self.default_model = default_model
        self.timeout_seconds = timeout_seconds
        self.pricing_per_1k = pricing_per_1k or {}
        self.extra_headers = dict(extra_headers or {})
        self._client = client

    def call(self, request: ModelRequest) -> ModelResponse:
        model = request.model or self.default_model

        with trace_stage(
            "eyes.gemini_router.call",
            **{"echo.model": model, "echo.provider": "gemini"},
        ) as span:
            payload = self._build_payload(request)
            url = f"{self.base_url}/models/{model}:generateContent"
            params = {"key": self.api_key} if self.api_key else None

            if self._client is not None:
                client, close_after = self._client, False
            else:
                from ._http_pool import get_pooled_httpx_client

                client, close_after = get_pooled_httpx_client(httpx, timeout=self.timeout_seconds)
            try:
                resp = client.post(
                    url,
                    json=payload,
                    params=params,
                    headers=self._build_headers(),
                )
            except Exception as e:  # noqa: BLE001
                raise GeminiRouterError(
                    f"http_error: {type(e).__name__}: {e}",
                ) from e
            finally:
                if close_after:
                    client.close()

            status = getattr(resp, "status_code", 200)
            if status >= 400:
                body = getattr(resp, "text", "")[:500]
                raise GeminiRouterError(f"http_{status}: {body}")

            try:
                data = resp.json()
            except Exception as e:  # noqa: BLE001
                raise GeminiRouterError(f"invalid_json: {e}") from e

            text, finish_reason = self._extract_text(data)
            tool_calls = self._extract_tool_calls(data)
            usage = data.get("usageMetadata") or {}
            input_tokens = int(usage.get("promptTokenCount", 0) or 0)
            output_tokens = int(usage.get("candidatesTokenCount", 0) or 0)
            cache_read_tokens = int(usage.get("cachedContentTokenCount", 0) or 0)
            cost_usd = self._estimate_cost(
                model,
                input_tokens,
                output_tokens,
                cache_read_tokens=cache_read_tokens,
            )

            cost = CostEntry(
                tokens_in=input_tokens,
                tokens_out=output_tokens,
                usd=cost_usd,
            )
            record_gen_ai_cost(
                span,
                system="gemini",
                model=model,
                input_tokens=input_tokens,
                output_tokens=output_tokens,
                usd=cost_usd,
            )

            return ModelResponse(
                text=text,
                tool_calls=tool_calls,
                input_tokens=input_tokens,
                output_tokens=output_tokens,
                cache_read_tokens=cache_read_tokens,
                cost=cost,
                finish_reason=finish_reason,
                model=model,
                provider="gemini",
            )

    def call_stream(self, request: ModelRequest):
        """True SSE streaming via Gemini ``streamGenerateContent?alt=sse``."""
        import json as _json

        from runtime.safety.approval.cancellation import current_cancellation_token

        if self._client is not None and not callable(getattr(self._client, "stream", None)):
            yield from super().call_stream(request)
            return

        model = request.model or self.default_model
        with trace_stage(
            "eyes.gemini_router.stream",
            **{"echo.model": model, "echo.provider": "gemini"},
        ) as span:
            payload = self._build_payload(request)
            url = f"{self.base_url}/models/{model}:streamGenerateContent"
            params = {"alt": "sse"}
            if self.api_key:
                params["key"] = self.api_key
            if self._client is not None:
                client, close_after = self._client, False
            else:
                from ._http_pool import get_pooled_httpx_client

                client, close_after = get_pooled_httpx_client(
                    httpx,
                    timeout=httpx.Timeout(connect=30.0, read=45.0, write=30.0, pool=10.0),
                )
            cancellation = current_cancellation_token()
            active_resp: Any = None

            def _cancel_resp(_reason: str) -> None:
                resp_obj = active_resp
                if resp_obj is not None:
                    close = getattr(resp_obj, "close", None)
                    if callable(close):
                        with contextlib.suppress(Exception):
                            close()

            unsubscribe = cancellation.on_cancelled(_cancel_resp)
            text_parts: list[str] = []
            thinking_parts: list[str] = []
            tool_calls: list[Any] = []
            finish_reason = "stop"
            input_tokens = 0
            output_tokens = 0
            cache_read_tokens = 0
            try:
                if cancellation.is_cancelled:
                    return
                with client.stream(
                    "POST",
                    url,
                    json=payload,
                    params=params,
                    headers=self._build_headers(),
                ) as resp:
                    active_resp = resp
                    status = getattr(resp, "status_code", 200)
                    if status >= 400:
                        resp.read()
                        raise GeminiRouterError(f"http_{status}: {getattr(resp, 'text', '')[:500]}")
                    for raw_line in resp.iter_lines():
                        if cancellation.is_cancelled:
                            return
                        line = raw_line.strip() if isinstance(raw_line, str) else ""
                        if not line.startswith("data:"):
                            continue
                        data_str = line[5:].strip()
                        if not data_str or data_str == "[DONE]":
                            continue
                        try:
                            chunk = _json.loads(data_str)
                        except _json.JSONDecodeError:
                            continue
                        usage = chunk.get("usageMetadata") or {}
                        if usage:
                            input_tokens = int(usage.get("promptTokenCount", input_tokens) or 0)
                            output_tokens = int(
                                usage.get("candidatesTokenCount", output_tokens) or 0
                            )
                            if usage.get("cachedContentTokenCount") is not None:
                                cache_read_tokens = int(usage.get("cachedContentTokenCount") or 0)
                        candidates = chunk.get("candidates") or []
                        if not candidates or not isinstance(candidates[0], dict):
                            continue
                        first = candidates[0]
                        if first.get("finishReason"):
                            finish = str(first["finishReason"]).lower()
                            finish_reason = "length" if finish == "max_tokens" else finish
                        parts = (first.get("content") or {}).get("parts") or []
                        for part in parts:
                            if not isinstance(part, dict):
                                continue
                            fn = part.get("functionCall")
                            if isinstance(fn, dict):
                                name = str(fn.get("name") or "")
                                call_id = f"gemfn_{name}_{len(tool_calls)}-{uuid4().hex[:8]}"
                                _remember_thought_signature(
                                    call_id,
                                    part.get("thoughtSignature") or part.get("thought_signature"),
                                )
                                tc = tool_call_from_arguments(
                                    call_id=call_id,
                                    name=name,
                                    value=fn.get("args", {}),
                                )
                                tool_calls.append(tc)
                                yield ModelStreamEvent(type="tool_use", tool_call=tc)
                                continue
                            piece = part.get("text")
                            if isinstance(piece, str) and piece:
                                if part.get("thought"):
                                    thinking_parts.append(piece)
                                    yield ModelStreamEvent(type="thinking_delta", delta=piece)
                                else:
                                    text_parts.append(piece)
                                    yield ModelStreamEvent(type="text_delta", delta=piece)
            except GeminiRouterError:
                raise
            except Exception as e:  # noqa: BLE001
                if cancellation.is_cancelled:
                    return
                raise GeminiRouterError(f"http_error: {type(e).__name__}: {e}") from e
            finally:
                active_resp = None
                unsubscribe()
                if close_after:
                    client.close()

            cost_usd = self._estimate_cost(
                model,
                input_tokens,
                output_tokens,
                cache_read_tokens=cache_read_tokens,
            )
            cost = CostEntry(tokens_in=input_tokens, tokens_out=output_tokens, usd=cost_usd)
            record_gen_ai_cost(
                span,
                system="gemini",
                model=model,
                input_tokens=input_tokens,
                output_tokens=output_tokens,
                usd=cost_usd,
            )
            yield ModelStreamEvent(
                type="done",
                final=ModelResponse(
                    text="".join(text_parts),
                    thinking="".join(thinking_parts),
                    tool_calls=tool_calls,
                    input_tokens=input_tokens,
                    output_tokens=output_tokens,
                    cache_read_tokens=cache_read_tokens,
                    cost=cost,
                    finish_reason=finish_reason,
                    model=model,
                    provider="gemini",
                ),
            )

    def _build_payload(self, request: ModelRequest) -> dict[str, Any]:
        system_parts, contents = _split_system_and_contents(request.messages)

        if request.images_b64 and contents:
            _attach_images_to_last_user_gemini(contents, request.images_b64)

        payload: dict[str, Any] = {
            "contents": contents,
            "generationConfig": {
                "temperature": request.temperature,
                "maxOutputTokens": request.max_tokens,
            },
        }
        if system_parts:
            payload["systemInstruction"] = {
                "parts": [{"text": "\n\n".join(system_parts)}],
            }
        # Native function calling · Gemini's shape is different
        # from OpenAI/Anthropic: a single ``tools`` entry with a
        # ``functionDeclarations`` array of tool specs. The
        # ``parameters`` field follows a subset of JSON Schema;
        # our permissive ``{type:"object"}`` fits fine.
        if request.tools:
            decls: list[dict[str, Any]] = []
            for t in request.tools:
                decl: dict[str, Any] = {
                    "name": t.name,
                    "description": t.description,
                }
                sanitized_params = _sanitize_gemini_schema(t.input_schema)
                if sanitized_params is not None:
                    decl["parameters"] = canonicalize_json_schema(sanitized_params)
                decls.append(decl)
            payload["tools"] = [{"functionDeclarations": decls}]
            # toolConfig.functionCallingConfig.mode = "AUTO" is the
            # default when tools are present; we set it explicitly
            # to match Anthropic's ``tool_choice=auto`` semantics.
            # ``ANY`` is Gemini's spelling of "must call some function" —
            # the agentic loop asks for it after a prose-only round so a
            # text-only reply is not an available decode. See
            # ``_LoopState.zero_action_rounds``.
            payload["toolConfig"] = {
                "functionCallingConfig": {
                    "mode": "ANY" if request.require_tool_use else "AUTO",
                },
            }
        return payload

    def _build_headers(self) -> dict[str, str]:
        # See models.DEFAULT_USER_AGENT: a default library UA gets
        # rejected by bot-protection layers in front of some relays.
        headers: dict[str, str] = {
            "Content-Type": "application/json",
            "User-Agent": DEFAULT_USER_AGENT,
        }
        if self.api_key:
            headers["x-goog-api-key"] = self.api_key
        headers.update(self.extra_headers)
        return headers

    def _extract_text(self, data: dict[str, Any]) -> tuple[str, str]:
        candidates = data.get("candidates") or []
        if not candidates:
            raise GeminiRouterError(
                f"no candidates in response · keys={list(data.keys())}",
            )
        first = candidates[0]
        if not isinstance(first, dict):
            raise GeminiRouterError("candidate[0] not a dict")

        finish = str(first.get("finishReason", "stop")).lower()
        if finish == "max_tokens":
            finish = "length"
        content = first.get("content") or {}
        parts = content.get("parts") or []
        texts: list[str] = []
        for p in parts:
            if isinstance(p, dict):
                t = p.get("text")
                if isinstance(t, str) and t:
                    texts.append(t)
        return "".join(texts), finish

    def _extract_tool_calls(self, data: dict[str, Any]) -> list[Any]:
        """Gemini function calls live in ``candidates[0].content.parts``
        as ``{"functionCall": {"name": "...", "args": {...}}}``
        entries. Gemini doesn't assign a stable id per call (unlike
        OpenAI / Anthropic), so we synthesize ``gemfn_<name>_<idx>``
        · sufficient for echoing back in the next-turn
        ``functionResponse`` block."""
        from .models import ToolCall

        candidates = data.get("candidates") or []
        if not candidates:
            return []
        first = candidates[0]
        if not isinstance(first, dict):
            return []
        parts = (first.get("content") or {}).get("parts") or []
        out: list[ToolCall] = []
        for idx, p in enumerate(parts):
            if not isinstance(p, dict):
                continue
            fn = p.get("functionCall")
            if not isinstance(fn, dict):
                continue
            name = str(fn.get("name") or "")
            call_id = f"gemfn_{name}_{idx}-{uuid4().hex[:8]}"
            _remember_thought_signature(
                call_id,
                p.get("thoughtSignature") or p.get("thought_signature"),
            )
            out.append(
                tool_call_from_arguments(
                    call_id=call_id,
                    name=name,
                    value=fn.get("args", {}),
                )
            )
        return out

    def _estimate_cost(
        self,
        model: str,
        input_tokens: int,
        output_tokens: int,
        *,
        cache_read_tokens: int = 0,
    ) -> float:
        cached = min(max(0, cache_read_tokens), max(0, input_tokens))
        billable_input = (max(0, input_tokens) - cached) + 0.25 * cached
        pricing = self.pricing_per_1k.get(model)
        if pricing is not None:
            in_usd, out_usd = pricing
            return (billable_input / 1000) * in_usd + (output_tokens / 1000) * out_usd
        return (
            billable_input * _DEFAULT_INPUT_USD_PER_TOKEN
            + output_tokens * _DEFAULT_OUTPUT_USD_PER_TOKEN
        )


# ═══════════════════════════════════════════════════════════
# ═══════════════════════════════════════════════════════════


_GEMINI_ALLOWED_SCHEMA_KEYS = frozenset(
    {
        "type",
        "format",
        "description",
        "nullable",
        "enum",
        "properties",
        "required",
        "items",
    }
)
_GEMINI_ALLOWED_SCHEMA_TYPES = frozenset(
    {"string", "number", "integer", "boolean", "array", "object"}
)


def _infer_const_schema(val: Any) -> dict[str, Any]:
    if isinstance(val, bool):
        return {"type": "boolean"}
    if isinstance(val, int):
        return {"type": "integer"}
    if isinstance(val, float):
        return {"type": "number"}
    if isinstance(val, str):
        return {"type": "string", "enum": [val]}
    return {"type": "string"}


def _sanitize_gemini_schema(
    schema: Any,
    *,
    _top_level: bool = True,
) -> dict[str, Any] | None:
    """Normalize JSON Schema into Gemini v1beta ``Schema`` protobuf subset.

    Gemini v1beta only allows ``{type, format, description, nullable, enum,
    properties, required, items}`` and rejects keys such as ``const``,
    ``discriminator``, ``$ref``, ``anyOf``, ``additionalProperties``,
    ``default``, or ``OBJECT`` schemas with empty ``properties``.
    """
    if not isinstance(schema, dict):
        return None

    desc = schema.get("description") if isinstance(schema.get("description"), str) else ""

    if "$ref" in schema:
        if _top_level:
            return None
        out: dict[str, Any] = {"type": "string"}
        if desc:
            out["description"] = desc
        return out

    for union_key in ("anyOf", "oneOf"):
        variants = schema.get(union_key)
        if isinstance(variants, list):
            nullable = any(
                isinstance(v, dict) and str(v.get("type") or "").lower() == "null" for v in variants
            )
            non_null = [
                v
                for v in variants
                if isinstance(v, dict) and str(v.get("type") or "").lower() != "null"
            ]
            chosen = (
                _sanitize_gemini_schema(non_null[0], _top_level=_top_level)
                if non_null
                else (None if _top_level else {"type": "string"})
            )
            if chosen is None:
                return None
            if desc and "description" not in chosen:
                chosen["description"] = desc
            if nullable:
                chosen["nullable"] = True
            return chosen

    if "const" in schema:
        cleaned: dict[str, Any] = _infer_const_schema(schema.get("const"))
        if desc:
            cleaned["description"] = desc
        return cleaned

    cleaned = {k: v for k, v in schema.items() if k in _GEMINI_ALLOWED_SCHEMA_KEYS}

    raw_type = cleaned.get("type")
    if isinstance(raw_type, list):
        has_null = any(str(item).lower() == "null" for item in raw_type)
        non_null_types = [str(item).lower() for item in raw_type if str(item).lower() != "null"]
        cleaned["type"] = non_null_types[0] if non_null_types else "string"
        if has_null:
            cleaned["nullable"] = True
    elif isinstance(raw_type, str):
        cleaned["type"] = raw_type.lower()

    if "properties" in cleaned:
        raw_props = cleaned.get("properties")
        if isinstance(raw_props, dict):
            sanitized_props: dict[str, Any] = {}
            for prop_name, prop_schema in raw_props.items():
                sub = _sanitize_gemini_schema(prop_schema, _top_level=False)
                sanitized_props[str(prop_name)] = sub if sub is not None else {"type": "string"}
            cleaned["properties"] = sanitized_props
        else:
            cleaned.pop("properties", None)

    schema_type = str(cleaned.get("type") or "").lower()
    if schema_type not in _GEMINI_ALLOWED_SCHEMA_TYPES:
        schema_type = "object" if isinstance(cleaned.get("properties"), dict) else "string"
        cleaned["type"] = schema_type

    if schema_type == "array":
        sanitized_items = _sanitize_gemini_schema(cleaned.get("items"), _top_level=False)
        cleaned["items"] = sanitized_items if sanitized_items is not None else {"type": "string"}
    elif "items" in cleaned:
        sanitized_items = _sanitize_gemini_schema(cleaned.get("items"), _top_level=False)
        if sanitized_items is None:
            cleaned.pop("items", None)
        else:
            cleaned["items"] = sanitized_items

    if "enum" in cleaned:
        enum_vals = cleaned.get("enum")
        if schema_type == "string" and isinstance(enum_vals, list):
            str_vals = [v for v in enum_vals if isinstance(v, str)]
            if str_vals:
                cleaned["enum"] = str_vals
            else:
                cleaned.pop("enum", None)
        else:
            cleaned.pop("enum", None)

    if "required" in cleaned:
        req = cleaned.get("required")
        props = cleaned.get("properties") if isinstance(cleaned.get("properties"), dict) else {}
        if isinstance(req, list) and props:
            filtered = [str(name) for name in req if str(name) in props]
            if filtered:
                cleaned["required"] = filtered
            else:
                cleaned.pop("required", None)
        else:
            cleaned.pop("required", None)

    if schema_type == "object":
        props = cleaned.get("properties")
        if not isinstance(props, dict) or not props:
            if _top_level:
                return None
            cleaned = {"type": "string"}
            if desc:
                cleaned["description"] = desc

    return cleaned or None


def _split_system_and_contents(
    messages: list[Message],
) -> tuple[list[str], list[dict[str, Any]]]:
    system_parts: list[str] = []
    volatile_parts: list[str] = []
    contents: list[dict[str, Any]] = []
    for m in messages:
        if m.role == "system":
            sys_text = m.content if isinstance(m.content, str) else _flatten_text_blocks(m.content)
            if getattr(m, "cache_volatile", False):
                if sys_text:
                    volatile_parts.append(sys_text)
            else:
                system_parts.append(sys_text)
            continue

        role = "model" if m.role == "assistant" else "user"

        # Plain-string fast path.
        if isinstance(m.content, str):
            contents.append(
                {
                    "role": role,
                    "parts": [{"text": m.content}],
                }
            )
            continue

        # Block-list content · translate per-block to Gemini parts.
        parts: list[dict[str, Any]] = []
        for b in m.content if isinstance(m.content, list) else []:
            if not isinstance(b, dict):
                continue
            btype = b.get("type")
            if btype == "text":
                txt = str(b.get("text", ""))
                if txt:
                    parts.append({"text": txt})
            elif btype == "tool_use":
                # Assistant calling a function. Preserve Gemini 2.5+/3.x
                # thoughtSignature when returning tool_use parts in history.
                fc_part: dict[str, Any] = {
                    "functionCall": {
                        "name": b.get("name") or "",
                        "args": b.get("input") or {},
                    },
                }
                thought_sig = (
                    b.get("thought_signature")
                    or b.get("thoughtSignature")
                    or _lookup_thought_signature(b.get("id"))
                )
                if isinstance(thought_sig, str) and thought_sig:
                    fc_part["thoughtSignature"] = thought_sig
                parts.append(fc_part)
            elif btype in ("image_url", "image"):
                # User uploads arrive as OpenAI-shaped ``image_url`` blocks
                # (built by ``_react_context_attachments``). Without this
                # branch they matched no case and were dropped, so an
                # uploaded picture never reached Gemini at all.
                part = _image_block_to_gemini_part(b)
                if part is not None:
                    parts.append(part)
            elif btype == "tool_result":
                # User returning function result. Gemini wants
                # ``response`` as a JSON-serializable object, so
                # stringify the content if it's not already dict.
                raw = b.get("content")
                if isinstance(raw, str):
                    response_obj: Any = {"result": raw}
                elif isinstance(raw, dict):
                    response_obj = raw
                else:
                    response_obj = {"result": str(raw)}
                parts.append(
                    {
                        "functionResponse": {
                            # Gemini identifies by name, not by id;
                            # our synthesized ``gemfn_<name>_<idx>``
                            # id from ``_extract_tool_calls`` encodes
                            # the name so we peel it back out here.
                            "name": (
                                (b.get("tool_use_id") or "")
                                .removeprefix("gemfn_")
                                .rsplit("_", 1)[0]
                            )
                            or "unknown",
                            "response": response_obj,
                        },
                    }
                )
        if not parts:
            parts = [{"text": ""}]
        contents.append({"role": role, "parts": parts})
    if volatile_parts:
        joined_volatile = "\n\n".join(volatile_parts)
        last_user_idx = next(
            (
                idx
                for idx in range(len(contents) - 1, -1, -1)
                if contents[idx].get("role") == "user"
            ),
            None,
        )
        if last_user_idx is not None:
            contents[last_user_idx]["parts"] = [
                *list(contents[last_user_idx].get("parts") or []),
                {"text": joined_volatile},
            ]
        else:
            contents.append({"role": "user", "parts": [{"text": joined_volatile}]})
    return system_parts, contents


def _image_block_to_gemini_part(block: dict[str, Any]) -> dict[str, Any] | None:
    """Translate one image block to a Gemini ``inlineData`` / ``fileData`` part.

    Handles the OpenAI ``image_url`` shape we build internally and the
    Anthropic ``image``/``source`` variant. Remote https URLs become
    ``fileData``; data URLs and raw base64 become ``inlineData``. Returns
    ``None`` for a block with no usable reference.
    """
    url: str | None = None
    media_type = "image/png"
    if block.get("type") == "image_url":
        raw = block.get("image_url")
        candidate = raw.get("url") if isinstance(raw, dict) else raw
        if isinstance(candidate, str) and candidate:
            url = candidate
    else:
        source = block.get("source")
        if not isinstance(source, dict):
            return None
        if source.get("type") == "url":
            candidate = source.get("url")
            if isinstance(candidate, str) and candidate:
                url = candidate
        else:
            data = source.get("data")
            if not isinstance(data, str) or not data:
                return None
            return {
                "inlineData": {
                    "mimeType": str(source.get("media_type") or media_type),
                    "data": data,
                },
            }
    if not url:
        return None
    if url.startswith("data:"):
        header, _, data = url.partition(",")
        if not data:
            return None
        media_type = header[len("data:") :].split(";", 1)[0] or media_type
        return {"inlineData": {"mimeType": media_type, "data": data}}
    return {"fileData": {"mimeType": media_type, "fileUri": url}}


def _flatten_text_blocks(content: Any) -> str:
    """Helper · extract concatenated text from a block list."""
    if not isinstance(content, list):
        return ""
    return "".join(
        str(b.get("text", "")) for b in content if isinstance(b, dict) and b.get("type") == "text"
    )


def _attach_images_to_last_user_gemini(
    contents: list[dict[str, Any]],
    images_b64: list[str],
) -> None:
    for i in range(len(contents) - 1, -1, -1):
        if contents[i].get("role") == "user":
            existing_parts = list(contents[i].get("parts") or [])
            for b64 in images_b64:
                existing_parts.append(
                    {
                        "inlineData": {
                            "mimeType": "image/png",
                            "data": b64,
                        },
                    }
                )
            contents[i]["parts"] = existing_parts
            return
