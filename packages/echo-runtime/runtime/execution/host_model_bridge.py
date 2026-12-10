"""Universal loopback host model bridge for child agent engines and live evals.

Keeps long-lived upstream API keys inside the Echo host process while handing
sandboxed child engines (Codex, OpenCode, DSH, ACP, or eval workers) a short-lived
loopback URL + per-session bearer token, with canonicalized KV-cache tool prefixes,
Anthropic <-> OpenAI SSE translation, and automatic HTTP 400 parameter fallback.
"""

from __future__ import annotations

import hmac
import json
import secrets
import threading
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

from runtime.sensing.model_router.prefix_stability import canonicalize_tool_specs
from runtime.sensing.model_router.prompt_cache import (
    prepare_cached_system,
    prepare_cached_tools,
)

_DEGRADABLE_PARAMS: tuple[str, ...] = (
    "stream_options",
    "temperature",
    "parallel_tool_calls",
)


@dataclass(frozen=True)
class UpstreamModelSpec:
    """Upstream LLM provider connection resolved by the Echo host."""

    provider: str
    base_url: str
    model: str
    api_key: str
    timeout_s: float = 60.0

    def is_anthropic(self) -> bool:
        return self.provider.lower() == "anthropic" or self.api_key.startswith("sk-ant-")


@dataclass
class BridgeCapabilities:
    """Observed compatibility flags learned automatically during requests."""

    supports_stream_options: bool = True
    supports_temperature: bool = True
    supports_tools: bool = True
    degraded_params: list[str] = field(default_factory=list)


def _openai_endpoint(base_url: str) -> str:
    clean = base_url.rstrip("/")
    if clean.endswith("/chat/completions"):
        return clean
    if clean.endswith("/v1"):
        return f"{clean}/chat/completions"
    return f"{clean}/v1/chat/completions"


def _anthropic_endpoint(base_url: str) -> str:
    clean = base_url.rstrip("/")
    if clean.endswith("/messages"):
        return clean
    if clean.endswith("/v1"):
        return f"{clean}/messages"
    return f"{clean}/v1/messages"


def _openai_to_anthropic_payload(body: dict[str, Any], default_model: str) -> dict[str, Any]:
    sys_parts: list[str] = []
    out_msgs: list[dict[str, Any]] = []
    for msg in body.get("messages") or []:
        role = str(msg.get("role") or "")
        if role == "system":
            sys_parts.append(str(msg.get("content") or ""))
        elif role == "assistant":
            blocks: list[dict[str, Any]] = []
            if msg.get("content"):
                blocks.append({"type": "text", "text": str(msg["content"])})
            for tc in msg.get("tool_calls") or []:
                fn = tc.get("function") or {}
                raw_args = fn.get("arguments") or "{}"
                parsed_args = json.loads(raw_args) if isinstance(raw_args, str) else dict(raw_args)
                blocks.append(
                    {
                        "type": "tool_use",
                        "id": str(tc.get("id") or "tool_0"),
                        "name": str(fn.get("name") or ""),
                        "input": parsed_args,
                    }
                )
            out_msgs.append({"role": "assistant", "content": blocks or ""})
        elif role == "tool":
            block = {
                "type": "tool_result",
                "tool_use_id": str(msg.get("tool_call_id") or "tool_0"),
                "content": str(msg.get("content") or ""),
            }
            if (
                out_msgs
                and out_msgs[-1]["role"] == "user"
                and isinstance(out_msgs[-1]["content"], list)
            ):
                out_msgs[-1]["content"].append(block)
            else:
                out_msgs.append({"role": "user", "content": [block]})
        else:
            out_msgs.append({"role": "user", "content": str(msg.get("content") or "")})

    anth_tools = []
    for t in canonicalize_tool_specs(body.get("tools") or []):
        fn = t.get("function") or t
        anth_tools.append(
            {
                "name": str(fn.get("name") or ""),
                "description": str(fn.get("description") or ""),
                "input_schema": fn.get("parameters") or {"type": "object", "properties": {}},
            }
        )

    payload: dict[str, Any] = {
        "model": str(body.get("model") or default_model),
        "max_tokens": int(body.get("max_tokens") or 4096),
        "messages": out_msgs,
        "stream": bool(body.get("stream", True)),
    }
    sys_text = "\n\n".join(p for p in sys_parts if p)
    if sys_text:
        payload["system"] = prepare_cached_system(sys_text, min_chars=128)
    if anth_tools:
        payload["tools"] = prepare_cached_tools(anth_tools, min_total_chars=128)
    return payload


def _sse_line(obj: dict[str, Any]) -> bytes:
    return f"data: {json.dumps(obj, ensure_ascii=False)}\n\n".encode()


def _detect_rejected_param(err_body: str, payload: dict[str, Any]) -> str | None:
    lower = err_body.lower()
    for param in _DEGRADABLE_PARAMS:
        if param in payload and param in lower:
            return param
    return None


class HostModelBridge:
    """Thread-safe loopback HTTP bridge protecting upstream API credentials."""

    def __init__(self, upstream: UpstreamModelSpec) -> None:
        self.upstream = upstream
        self.token = secrets.token_urlsafe(24)
        self.capabilities = BridgeCapabilities()
        self._lock = threading.Lock()
        self._server: ThreadingHTTPServer | None = None
        self._thread: threading.Thread | None = None

    @property
    def base_url(self) -> str:
        if self._server is None:
            raise RuntimeError("HostModelBridge is not started")
        host, port = self._server.server_address[:2]
        return f"http://{host}:{port}/v1"

    def __enter__(self) -> HostModelBridge:
        self.start()
        return self

    def __exit__(self, *_exc: object) -> None:
        self.stop()

    def start(self) -> HostModelBridge:
        if self._server is not None:
            return self
        bridge = self

        class _Handler(BaseHTTPRequestHandler):
            def log_message(self, *_args: Any) -> None:
                return

            def _authorized(self) -> bool:
                auth = self.headers.get("Authorization") or ""
                expected = f"Bearer {bridge.token}"
                return hmac.compare_digest(auth, expected)

            def do_GET(self) -> None:
                if not self._authorized():
                    self.send_error(401, "Unauthorized")
                    return
                if self.path.rstrip("/") == "/v1/models":
                    raw = json.dumps(
                        {
                            "object": "list",
                            "data": [{"id": bridge.upstream.model, "object": "model"}],
                        }
                    ).encode("utf-8")
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", str(len(raw)))
                    self.end_headers()
                    self.wfile.write(raw)
                    return
                self.send_error(404, "Not Found")

            def do_POST(self) -> None:
                if not self._authorized():
                    self.send_error(401, "Unauthorized")
                    return
                if self.path.rstrip("/") != "/v1/chat/completions":
                    self.send_error(404, "Not Found")
                    return
                length = int(self.headers.get("Content-Length") or "0")
                raw_body = self.rfile.read(length)
                body = json.loads(raw_body.decode("utf-8"))
                bridge._handle_chat_completions(self, body)

        self._server = ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
        self._server.daemon_threads = True
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)
        self._thread.start()
        return self

    def stop(self) -> None:
        if self._server is not None:
            self._server.shutdown()
            self._server.server_close()
            self._server = None
        if self._thread is not None:
            self._thread.join(timeout=2.0)
            self._thread = None

    def _mark_degraded(self, param: str) -> None:
        with self._lock:
            if param not in self.capabilities.degraded_params:
                self.capabilities.degraded_params.append(param)
            if param == "stream_options":
                self.capabilities.supports_stream_options = False
            elif param == "temperature":
                self.capabilities.supports_temperature = False

    def _prepare_openai_payload(self, body: dict[str, Any]) -> dict[str, Any]:
        payload = dict(body)
        if not payload.get("model"):
            payload["model"] = self.upstream.model
        if payload.get("tools"):
            payload["tools"] = canonicalize_tool_specs(payload["tools"])
        with self._lock:
            for p in self.capabilities.degraded_params:
                payload.pop(p, None)
        return payload

    def _handle_chat_completions(
        self, handler: BaseHTTPRequestHandler, body: dict[str, Any]
    ) -> None:
        if self.upstream.is_anthropic():
            self._forward_anthropic(handler, body)
            return
        self._forward_openai(handler, body)

    def _forward_openai(self, handler: BaseHTTPRequestHandler, body: dict[str, Any]) -> None:
        payload = self._prepare_openai_payload(body)
        endpoint = _openai_endpoint(self.upstream.base_url)
        headers = {"Content-Type": "application/json", "Accept": "text/event-stream"}
        if self.upstream.api_key:
            headers["Authorization"] = f"Bearer {self.upstream.api_key}"

        last_code, last_err = 502, b""
        for _attempt in range(len(_DEGRADABLE_PARAMS) + 1):
            req = urllib.request.Request(
                endpoint, data=json.dumps(payload).encode("utf-8"), headers=headers, method="POST"
            )
            try:
                with urllib.request.urlopen(req, timeout=self.upstream.timeout_s) as resp:  # noqa: S310
                    ctype = resp.headers.get("Content-Type") or "text/event-stream"
                    handler.send_response(resp.status)
                    handler.send_header("Content-Type", ctype)
                    handler.end_headers()
                    for line in resp:
                        handler.wfile.write(line)
                        handler.wfile.flush()
                    return
            except urllib.error.HTTPError as exc:
                last_code = exc.code
                last_err = exc.read()
                if exc.code == 400:
                    rejected = _detect_rejected_param(last_err.decode("utf-8", "replace"), payload)
                    if rejected:
                        self._mark_degraded(rejected)
                        payload.pop(rejected, None)
                        continue
                break

        handler.send_response(last_code)
        handler.send_header("Content-Type", "application/json")
        handler.end_headers()
        handler.wfile.write(
            last_err or json.dumps({"error": f"upstream status {last_code}"}).encode("utf-8")
        )

    def _forward_anthropic(self, handler: BaseHTTPRequestHandler, body: dict[str, Any]) -> None:
        payload = _openai_to_anthropic_payload(body, self.upstream.model)
        endpoint = _anthropic_endpoint(self.upstream.base_url)
        headers = {
            "Content-Type": "application/json",
            "Accept": "text/event-stream",
            "x-api-key": self.upstream.api_key,
            "anthropic-version": "2023-06-01",
        }
        req = urllib.request.Request(
            endpoint, data=json.dumps(payload).encode("utf-8"), headers=headers, method="POST"
        )
        try:
            with urllib.request.urlopen(req, timeout=self.upstream.timeout_s) as resp:  # noqa: S310
                handler.send_response(200)
                handler.send_header("Content-Type", "text/event-stream")
                handler.end_headers()
                self._translate_anthropic_sse(resp, handler)
        except urllib.error.HTTPError as exc:
            err_raw = exc.read()
            handler.send_response(exc.code)
            handler.send_header("Content-Type", "application/json")
            handler.end_headers()
            handler.wfile.write(err_raw)

    def _translate_anthropic_sse(self, resp: Any, handler: BaseHTTPRequestHandler) -> None:
        in_tok = out_tok = cached_tok = 0
        tool_idx = -1
        for raw_line in resp:
            line = raw_line.decode("utf-8", errors="replace").strip()
            if not line.startswith("data:"):
                continue
            raw_json = line[5:].strip()
            if not raw_json or raw_json == "[DONE]":
                continue
            evt = json.loads(raw_json)
            etype = evt.get("type")
            if etype == "message_start":
                u = (evt.get("message") or {}).get("usage") or {}
                in_tok += int(u.get("input_tokens") or 0)
                cached_tok += int(u.get("cache_read_input_tokens") or 0)
            elif etype == "content_block_start":
                cb = evt.get("content_block") or {}
                if cb.get("type") == "tool_use":
                    tool_idx += 1
                    chunk = {
                        "choices": [
                            {
                                "delta": {
                                    "tool_calls": [
                                        {
                                            "index": tool_idx,
                                            "id": str(cb.get("id") or f"call_{tool_idx}"),
                                            "function": {
                                                "name": str(cb.get("name") or ""),
                                                "arguments": "",
                                            },
                                        }
                                    ]
                                }
                            }
                        ]
                    }
                    handler.wfile.write(_sse_line(chunk))
                    handler.wfile.flush()
            elif etype == "content_block_delta":
                delta = evt.get("delta") or {}
                dtype = delta.get("type")
                if dtype == "text_delta" and delta.get("text"):
                    handler.wfile.write(
                        _sse_line({"choices": [{"delta": {"content": str(delta["text"])}}]})
                    )
                    handler.wfile.flush()
                elif dtype == "input_json_delta" and delta.get("partial_json") and tool_idx >= 0:
                    handler.wfile.write(
                        _sse_line(
                            {
                                "choices": [
                                    {
                                        "delta": {
                                            "tool_calls": [
                                                {
                                                    "index": tool_idx,
                                                    "function": {
                                                        "arguments": str(delta["partial_json"])
                                                    },
                                                }
                                            ]
                                        }
                                    }
                                ]
                            }
                        )
                    )
                    handler.wfile.flush()
            elif etype == "message_delta":
                u = evt.get("usage") or {}
                out_tok += int(u.get("output_tokens") or 0)

        usage_chunk = {
            "choices": [],
            "usage": {
                "prompt_tokens": in_tok,
                "completion_tokens": out_tok,
                "prompt_tokens_details": {"cached_tokens": cached_tok},
            },
        }
        handler.wfile.write(_sse_line(usage_chunk))
        handler.wfile.write(b"data: [DONE]\n\n")
        handler.wfile.flush()


def probe_upstream_compatibility(
    upstream: UpstreamModelSpec, *, timeout_s: float = 10.0
) -> dict[str, Any]:
    """Run one minimal chat probe through HostModelBridge to detect compatibility."""
    t0 = time.perf_counter()
    with HostModelBridge(upstream) as bridge:
        req = urllib.request.Request(
            f"{bridge.base_url}/chat/completions",
            data=json.dumps(
                {
                    "model": upstream.model,
                    "messages": [{"role": "user", "content": "ping"}],
                    "max_tokens": 1,
                    "temperature": 0.0,
                    "stream": True,
                    "stream_options": {"include_usage": True},
                }
            ).encode("utf-8"),
            headers={"Content-Type": "application/json", "Authorization": f"Bearer {bridge.token}"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout_s) as resp:  # noqa: S310
                _ = resp.read()
            return {
                "reachable": True,
                "provider": upstream.provider,
                "model": upstream.model,
                "latency_ms": round((time.perf_counter() - t0) * 1000.0, 2),
                "supports_stream_options": bridge.capabilities.supports_stream_options,
                "supports_temperature": bridge.capabilities.supports_temperature,
                "degraded_params": list(bridge.capabilities.degraded_params),
                "error": "",
            }
        except Exception as exc:  # noqa: BLE001 — surface structured probe diagnostic
            return {
                "reachable": False,
                "provider": upstream.provider,
                "model": upstream.model,
                "latency_ms": round((time.perf_counter() - t0) * 1000.0, 2),
                "supports_stream_options": bridge.capabilities.supports_stream_options,
                "supports_temperature": bridge.capabilities.supports_temperature,
                "degraded_params": list(bridge.capabilities.degraded_params),
                "error": str(exc),
            }


__all__ = [
    "BridgeCapabilities",
    "HostModelBridge",
    "UpstreamModelSpec",
    "probe_upstream_compatibility",
]
