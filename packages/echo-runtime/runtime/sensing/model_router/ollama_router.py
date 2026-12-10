from __future__ import annotations

import json
import os
from typing import Any

from ._response_parsers import tool_call_from_arguments
from .models import (
    LLMResponseFormatError,
    ModelRequest,
    ModelResponse,
    ModelRouter,
    ToolCall,
)
from .provider import Provider, ProviderCapabilities

_PROBE_ERRORS: tuple[type[Exception], ...] = (OSError, TypeError, ValueError)
try:
    import httpx

    HTTPX_AVAILABLE = True
    _PROBE_ERRORS += (httpx.RequestError,)
except ImportError:
    HTTPX_AVAILABLE = False
    httpx = None  # type: ignore[assignment]


class OllamaRouterError(LLMResponseFormatError):
    pass


class OllamaModelInfo:
    def __init__(self, name: str, size: int = 0, family: str = "", quant: str = "") -> None:
        self.name = name
        self.size = size
        self.family = family
        self.quant = quant

    def __repr__(self) -> str:
        return f"OllamaModelInfo({self.name!r}, size={self.size}, family={self.family!r})"


class OllamaModelRouter(Provider, ModelRouter):
    provider_name = "ollama"
    capabilities = ProviderCapabilities(
        supports_vision=True,
        supports_tool_use=True,
        supports_streaming=True,
        supports_prompt_cache=False,
        supports_structured_output=False,
        default_model="llama3.2:3b",
        pricing_hint="free",
    )

    def __init__(
        self,
        *,
        base_url: str | None = None,
        default_model: str | None = None,
        timeout_seconds: float = 120.0,
        auto_detect: bool = True,
        client: Any = None,
    ) -> None:
        if not HTTPX_AVAILABLE:
            raise OllamaRouterError("httpx not installed · `pip install httpx`")
        self._base_url = (
            base_url or os.environ.get("OLLAMA_BASE_URL", "http://localhost:11434")
        ).rstrip("/")
        self._timeout = timeout_seconds
        self._client = client
        self._owns_client = client is None
        self._available: bool | None = None
        self._models: list[OllamaModelInfo] = []

        if default_model is not None:
            self.default_model = default_model
        elif auto_detect:
            self.default_model = self._auto_select_model()
        else:
            self.default_model = "llama3.2:3b"

    def is_available(self) -> bool:
        if self._available is not None:
            return self._available
        try:
            client = self._get_client()
            resp = client.get(f"{self._base_url}/api/tags", timeout=5.0)
            self._available = resp.status_code == 200
            if self._available:
                self._parse_models(resp.json())
        except _PROBE_ERRORS:
            self._available = False
        return self._available

    def list_models(self) -> list[OllamaModelInfo]:
        if self._models and self._available:
            return self._models
        try:
            client = self._get_client()
            resp = client.get(f"{self._base_url}/api/tags", timeout=5.0)
            if resp.status_code == 200:
                self._parse_models(resp.json())
                self._available = True
        except _PROBE_ERRORS:  # noqa: BLE001 — failed discovery returns the cached model list
            pass
        return self._models

    def _build_chat_payload(
        self,
        request: ModelRequest,
        model: str,
        *,
        stream: bool,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "model": model,
            "messages": [{"role": m.role, "content": m.content} for m in request.messages],
            "stream": stream,
        }
        if request.max_tokens:
            payload["max_tokens"] = request.max_tokens
        if request.temperature is not None:
            payload["temperature"] = request.temperature
        if request.tools:
            payload["tools"] = [
                {
                    "type": "function",
                    "function": {
                        "name": t.name,
                        "description": t.description,
                        "parameters": t.input_schema,
                    },
                }
                for t in request.tools
            ]
            payload["tool_choice"] = "required" if request.require_tool_use else "auto"
        return payload

    def call(self, request: ModelRequest) -> ModelResponse:
        model = request.model or self.default_model
        client, close_after = self._borrow_client()
        try:
            try:
                payload = self._build_chat_payload(request, model, stream=False)
                resp = client.post(
                    f"{self._base_url}/v1/chat/completions",
                    json=payload,
                    timeout=self._timeout,
                )
            except Exception as e:
                raise OllamaRouterError(f"ollama http_error: {type(e).__name__}: {e}") from e
        finally:
            if close_after:
                client.close()

        if resp.status_code >= 400:
            raise OllamaRouterError(f"ollama http_{resp.status_code}: {resp.text[:500]}")

        try:
            data = resp.json()
        except json.JSONDecodeError as exc:
            raise OllamaRouterError(f"ollama invalid_json: {exc}") from exc

        from runtime.platform.models import CostEntry

        choices = data.get("choices") or []
        text = ""
        finish_reason = None
        raw_calls: list = []
        if choices:
            msg = choices[0].get("message", {})
            text = msg.get("content", "") or ""
            finish_reason = choices[0].get("finish_reason")
            raw_calls = msg.get("tool_calls") or []

        # Forwarding the catalog is only half the fix: without parsing the
        # calls back the loop still observes an actionless round.
        tool_calls: list[ToolCall] = []
        for tc in raw_calls:
            if not isinstance(tc, dict):
                continue
            fn = tc.get("function") or {}
            tool_calls.append(
                tool_call_from_arguments(
                    call_id=str(tc.get("id") or ""),
                    name=str(fn.get("name") or ""),
                    value=fn.get("arguments"),
                )
            )

        usage = data.get("usage") or {}
        input_tokens = int(usage.get("prompt_tokens", 0) or 0)
        output_tokens = int(usage.get("completion_tokens", 0) or 0)

        return ModelResponse(
            text=text,
            tool_calls=tool_calls,
            input_tokens=input_tokens,
            output_tokens=output_tokens,
            cost=CostEntry(tokens_in=input_tokens, tokens_out=output_tokens, usd=0.0),
            finish_reason=finish_reason,
            model=data.get("model", model),
            provider="ollama",
        )

    def call_stream(self, request: ModelRequest):
        """Stream chat completions over OpenAI-compat SSE."""
        from runtime.safety.approval.cancellation import current_cancellation_token

        from .openai_compat_stream import iter_openai_sse

        model = request.model or self.default_model
        client, close_after = self._borrow_client()
        if not callable(getattr(client, "stream", None)):
            if close_after:
                client.close()
            yield from super().call_stream(request)
            return

        payload = self._build_chat_payload(request, model, stream=True)
        cancellation = current_cancellation_token()
        try:
            with client.stream(
                "POST",
                f"{self._base_url}/v1/chat/completions",
                json=payload,
                timeout=self._timeout,
            ) as resp:
                if resp.status_code >= 400:
                    resp.read()
                    raise OllamaRouterError(
                        f"ollama http_{resp.status_code}: {resp.text[:500]}"
                    )
                yield from iter_openai_sse(
                    resp,
                    model=model,
                    provider="ollama",
                    cost_usd=0.0,
                    cancelled=lambda: cancellation.is_cancelled,
                )
        except OllamaRouterError:
            raise
        except Exception as e:
            if cancellation.is_cancelled:
                return
            raise OllamaRouterError(f"ollama http_error: {type(e).__name__}: {e}") from e
        finally:
            if close_after:
                client.close()

    def _borrow_client(self) -> tuple[Any, bool]:
        if self._client is not None:
            return self._client, False
        from ._http_pool import get_pooled_httpx_client

        return get_pooled_httpx_client(httpx, timeout=self._timeout)

    def _get_client(self) -> Any:
        if self._client is not None:
            return self._client
        return httpx.Client(timeout=self._timeout)

    def _auto_select_model(self) -> str:
        if not self.is_available():
            return "llama3.2:3b"
        models = self.list_models()
        if not models:
            return "llama3.2:3b"
        preferred = ["llama3.2", "llama3.1", "llama3", "mistral", "qwen2"]
        for pref in preferred:
            for m in models:
                if m.name.startswith(pref):
                    return m.name
        return models[0].name

    def _parse_models(self, data: dict[str, Any]) -> None:
        self._models = []
        for m in data.get("models") or []:
            self._models.append(
                OllamaModelInfo(
                    name=m.get("name", ""),
                    size=m.get("size", 0),
                    family=m.get("details", {}).get("family", ""),
                    quant=m.get("details", {}).get("quantization_level", ""),
                )
            )
