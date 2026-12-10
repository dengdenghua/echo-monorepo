"""Tests for HostModelBridge, 400 degradation, Anthropic SSE translation, and multi-engine eval."""

from __future__ import annotations

import json
import threading
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest
from tools.eval.eval_dashboard import (
    render_markdown_dashboard,
    resolve_live_model_config,
    run_multi_engine_comparison,
    run_multi_step_suite,
)
from tools.eval.tasks import ALL_MULTI_STEP_TASKS

from runtime.execution.host_model_bridge import (
    HostModelBridge,
    UpstreamModelSpec,
    probe_upstream_compatibility,
)


def test_host_model_bridge_auth_and_400_parameter_degradation():
    seen_auth: list[str] = []
    attempt = {"n": 0}

    class _Upstream(BaseHTTPRequestHandler):
        def log_message(self, *_args):
            return

        def do_POST(self):
            seen_auth.append(self.headers.get("Authorization") or "")
            raw = self.rfile.read(int(self.headers.get("Content-Length") or "0"))
            body = json.loads(raw.decode("utf-8"))
            attempt["n"] += 1
            if attempt["n"] == 1 and "stream_options" in body:
                self.send_response(400)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(b'{"error":"Unsupported parameter: stream_options"}')
                return
            if attempt["n"] == 2 and "temperature" in body:
                self.send_response(400)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(b'{"error":"Unsupported parameter: temperature"}')
                return
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.end_headers()
            self.wfile.write(
                b'data: {"choices":[{"delta":{"content":"pong"}}]}\n\ndata: [DONE]\n\n'
            )

    srv = HTTPServer(("127.0.0.1", 0), _Upstream)
    port = srv.server_address[1]
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    try:
        upstream = UpstreamModelSpec(
            provider="openai",
            base_url=f"http://127.0.0.1:{port}/v1",
            model="demo-model",
            api_key="real-secret-upstream-key",
        )
        with HostModelBridge(upstream) as bridge:
            assert bridge.token != upstream.api_key
            bad_req = urllib.request.Request(
                f"{bridge.base_url}/models",
                headers={"Authorization": "Bearer wrong-token"},
                method="GET",
            )
            with pytest.raises(urllib.error.HTTPError) as exc_info:
                urllib.request.urlopen(bad_req, timeout=5)
            assert exc_info.value.code == 401

        probe = probe_upstream_compatibility(upstream, timeout_s=5.0)
        assert probe["reachable"] is True
        assert probe["supports_stream_options"] is False
        assert probe["supports_temperature"] is False
        assert set(probe["degraded_params"]) == {"stream_options", "temperature"}
        assert all(auth == "Bearer real-secret-upstream-key" for auth in seen_auth)
    finally:
        srv.shutdown()
        srv.server_close()


def test_host_model_bridge_anthropic_translation_drives_live_eval_trial():
    turn = {"n": 0}
    seen_headers: list[tuple[str, str]] = []

    class _AnthropicMock(BaseHTTPRequestHandler):
        def log_message(self, *_args):
            return

        def do_POST(self):
            seen_headers.append(
                (self.headers.get("x-api-key") or "", self.headers.get("anthropic-version") or "")
            )
            _ = self.rfile.read(int(self.headers.get("Content-Length") or "0"))
            turn["n"] += 1
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.end_headers()
            if turn["n"] == 1:
                events = [
                    {
                        "type": "message_start",
                        "message": {"usage": {"input_tokens": 150, "cache_read_input_tokens": 100}},
                    },
                    {
                        "type": "content_block_start",
                        "index": 0,
                        "content_block": {"type": "tool_use", "id": "tu_1", "name": "read_text"},
                    },
                    {
                        "type": "content_block_delta",
                        "index": 0,
                        "delta": {
                            "type": "input_json_delta",
                            "partial_json": '{"rel_path":"doublet_spec.json"}',
                        },
                    },
                    {"type": "message_delta", "usage": {"output_tokens": 20}},
                ]
            elif turn["n"] == 2:
                events = [
                    {
                        "type": "message_start",
                        "message": {"usage": {"input_tokens": 180, "cache_read_input_tokens": 140}},
                    },
                    {
                        "type": "content_block_start",
                        "index": 0,
                        "content_block": {
                            "type": "tool_use",
                            "id": "tu_2",
                            "name": "mcp_optics_doublet",
                        },
                    },
                    {
                        "type": "content_block_delta",
                        "index": 0,
                        "delta": {
                            "type": "input_json_delta",
                            "partial_json": '{"f1_mm":100.0,"f2_mm":150.0,"spacing_mm":20.0}',
                        },
                    },
                    {"type": "message_delta", "usage": {"output_tokens": 24}},
                ]
            elif turn["n"] == 3:
                payload = json.dumps(
                    {
                        "rel_path": "doublet_report.json",
                        "content": json.dumps({"efl_mm": 65.2174, "bfl_mm": 52.1739}),
                    }
                )
                events = [
                    {
                        "type": "message_start",
                        "message": {"usage": {"input_tokens": 200, "cache_read_input_tokens": 160}},
                    },
                    {
                        "type": "content_block_start",
                        "index": 0,
                        "content_block": {"type": "tool_use", "id": "tu_3", "name": "write_text"},
                    },
                    {
                        "type": "content_block_delta",
                        "index": 0,
                        "delta": {"type": "input_json_delta", "partial_json": payload},
                    },
                    {"type": "message_delta", "usage": {"output_tokens": 26}},
                ]
            else:
                events = [
                    {
                        "type": "message_start",
                        "message": {"usage": {"input_tokens": 210, "cache_read_input_tokens": 170}},
                    },
                    {
                        "type": "content_block_delta",
                        "index": 0,
                        "delta": {"type": "text_delta", "text": "Doublet solved."},
                    },
                    {"type": "message_delta", "usage": {"output_tokens": 10}},
                ]
            for ev in events:
                self.wfile.write(f"data: {json.dumps(ev)}\n\n".encode())
            self.wfile.write(b"data: [DONE]\n\n")

    srv = HTTPServer(("127.0.0.1", 0), _AnthropicMock)
    port = srv.server_address[1]
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    try:
        em01 = [task for task in ALL_MULTI_STEP_TASKS if task.id == "em_01_thin_lens_doublet_efl"]
        rep = run_multi_step_suite(
            em01,
            k=1,
            live=True,
            base_url=f"http://127.0.0.1:{port}",
            model="claude-sonnet-4-6",
            api_key="sk-ant-mock-test",
            via_bridge=True,
        )
        assert rep["all_passed"] is True
        assert rep["via_bridge"] is True
        assert rep["summary"]["total_cached_tokens"] == 570
        assert rep["summary"]["prefix_cache_hit_rate"] > 0.5
        assert seen_headers and all(h == ("sk-ant-mock-test", "2023-06-01") for h in seen_headers)
    finally:
        srv.shutdown()
        srv.server_close()


def test_resolve_live_model_config_reads_custom_models_and_multi_engine_leaderboard(
    tmp_path, monkeypatch
):
    for env_key in (
        "ECHO_EVAL_API_KEY",
        "OPENAI_API_KEY",
        "ANTHROPIC_API_KEY",
        "DEEPSEEK_API_KEY",
        "DASHSCOPE_API_KEY",
        "OPENROUTER_API_KEY",
    ):
        monkeypatch.delenv(env_key, raising=False)
    monkeypatch.setenv("ECHO_DATA_DIR", str(tmp_path))
    monkeypatch.setattr(
        "runtime.platform.models.custom_model_flags.read_custom_models",
        lambda: None,
    )
    (tmp_path / "custom_models.json").write_text(
        json.dumps(
            {
                "my_relay": {
                    "provider": "openai",
                    "base_url": "https://relay.example.test/v1",
                    "model": "qwen3.5-plus",
                    "api_key": "sk-relay-from-custom-models",
                }
            }
        ),
        encoding="utf-8",
    )
    cfg = resolve_live_model_config()
    assert cfg["ready"] is True
    assert cfg["source"] == "custom_models.json"
    assert cfg["model"] == "qwen3.5-plus"
    assert cfg["base_url"] == "https://relay.example.test/v1"

    subset = list(ALL_MULTI_STEP_TASKS[:4])
    rep = run_multi_engine_comparison(
        subset,
        engines=("echo", "codex-bridge", "opencode-bridge"),
        k=1,
        live=False,
    )
    assert rep["all_passed"] is True
    assert len(rep["engine_leaderboard"]) == 3
    md = render_markdown_dashboard(rep)
    assert "## Multi-Engine Leaderboard" in md
    assert "`codex-bridge`" in md
