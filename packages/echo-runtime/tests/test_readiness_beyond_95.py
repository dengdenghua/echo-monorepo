"""Regression tests for cross-provider cache telemetry, /api/readiness, and 10-case eval."""

from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from runtime.adapters.mcp_client.trust import get_trust_store, reset_trust_store_for_tests
from runtime.platform.ui.app import create_app
from runtime.sensing.model_router import Message, ModelRequest
from runtime.sensing.model_router.openai_compat_providers import extract_openai_compat_cache_usage
from runtime.sensing.model_router.openai_compat_stream import iter_openai_sse
from runtime.sensing.model_router.openai_router import OpenAIModelRouter
from tools.eval.harness_eval_suite import run_behavioral_eval


@pytest.mark.parametrize(
    ("payload", "expected"),
    [
        (
            {
                "usage": {
                    "prompt_tokens": 1000,
                    "completion_tokens": 100,
                    "prompt_tokens_details": {"cached_tokens": 750, "cache_creation_tokens": 50},
                }
            },
            (750, 50),
        ),
        (
            {
                "usage": {
                    "prompt_tokens": 900,
                    "completion_tokens": 80,
                    "prompt_cache_hit_tokens": 600,
                    "prompt_cache_creation_tokens": 120,
                }
            },
            (600, 120),
        ),
        (
            {
                "choices": [
                    {
                        "usage": {
                            "input_tokens": 500,
                            "output_tokens": 20,
                            "cache_read_input_tokens": 300,
                            "cache_creation_input_tokens": 40,
                        }
                    }
                ]
            },
            (300, 40),
        ),
        ({}, (0, 0)),
    ],
)
def test_extract_openai_compat_cache_usage_across_providers(payload, expected):
    assert extract_openai_compat_cache_usage(payload) == expected


def test_openai_router_call_and_stream_record_cache_tokens_and_discount():
    class _SpyClient:
        def post(self, _url: str, **_kwargs):
            return SimpleNamespace(
                status_code=200,
                text="",
                json=lambda: {
                    "model": "gpt-4o-mini",
                    "choices": [{"message": {"content": "done"}, "finish_reason": "stop"}],
                    "usage": {
                        "prompt_tokens": 1000,
                        "completion_tokens": 100,
                        "prompt_tokens_details": {"cached_tokens": 800},
                    },
                },
            )

    router = OpenAIModelRouter(
        base_url="https://api.example.test/v1",
        api_key="test-key",
        pricing_per_1k={"gpt-4o-mini": (1.0, 2.0)},
        client=_SpyClient(),
    )
    resp = router.call(
        ModelRequest(model="gpt-4o-mini", messages=[Message(role="user", content="hello")])
    )
    assert resp.cache_read_tokens == 800
    assert resp.cache_creation_tokens == 0
    # 200 uncached + 800 * 0.5 cached = 600 input -> 0.60; 100 output -> 0.20 => 0.80 USD
    assert resp.cost.usd == pytest.approx(0.80)

    sse_resp = SimpleNamespace(
        iter_lines=lambda: iter(
            [
                'data: {"choices":[{"delta":{"content":"ok"}}]}',
                (
                    'data: {"choices":[],"usage":{"prompt_tokens":400,"completion_tokens":25,'
                    '"prompt_tokens_details":{"cached_tokens":320},"cache_creation_input_tokens":16}}'
                ),
                "data: [DONE]",
            ]
        )
    )
    events = list(iter_openai_sse(sse_resp, model="gpt-4o-mini"))
    done = next(e for e in events if e.type == "done")
    assert done.final is not None
    assert done.final.cache_read_tokens == 320
    assert done.final.cache_creation_tokens == 16


def test_live_readiness_endpoint_reports_posture_and_enforces_operator_auth(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    from runtime.safety.auth import Identity, IdentityStore

    monkeypatch.setenv("ECHO_HOME", str(tmp_path))
    monkeypatch.chdir(tmp_path)
    reset_trust_store_for_tests()
    try:
        from runtime.adapters import mcp_client
        from runtime.adapters.mcp_client import client as mcp_client_mod

        class _OfflineHttpClient:
            def __init__(self, _config: object) -> None:
                pass

            def list_tools(self) -> list[object]:
                return [SimpleNamespace(name="trace_ray", description="ray", server_name="zemax")]

            def close(self) -> None:
                pass

        monkeypatch.setattr(mcp_client_mod, "HTTP_AVAILABLE", True)
        monkeypatch.setattr(mcp_client, "HttpMCPClient", _OfflineHttpClient)

        unsecured = TestClient(create_app())
        put_resp = unsecured.put(
            "/api/mcp/config",
            json={
                "mcp_servers": {
                    "zemax": {
                        "enabled": True,
                        "transport": "http",
                        "url": "https://mcp.example.test/zemax",
                    }
                }
            },
        )
        assert put_resp.status_code == 200
        readiness = unsecured.get("/api/readiness")
        assert readiness.status_code == 200
        body = readiness.json()
        assert body["status"] in {"ready", "attention_needed", "degraded"}
        assert "sandbox" in body and body["sandbox"]["job_limits"]["active_processes"] == 64
        assert body["mcp"]["pending_approval"] == ["zemax"]

        get_trust_store().approve("zemax", ["trace_ray"])
        readiness_after = unsecured.get("/api/readiness")
        assert readiness_after.status_code == 200
        assert readiness_after.json()["mcp"]["pending_approval"] == []

        store = IdentityStore()
        store.add(Identity(actor_id="op", roles=("operator",)), api_key_plaintext="sk-op")
        secured = TestClient(
            create_app(cocoloop_require_auth=True, cocoloop_identity_store=store)
        )
        assert secured.get("/api/readiness").status_code == 401
        assert (
            secured.get("/api/readiness", headers={"Authorization": "Bearer sk-op"}).status_code
            == 200
        )
    finally:
        reset_trust_store_for_tests()


def test_10_case_behavioral_eval_suite_all_pass_at_k2():
    summary = run_behavioral_eval(k=2)
    assert len(summary["cases"]) == 10
    assert summary["aggregate_pass_at_k"] == 1.0
    assert summary["aggregate_pass_pow_k"] == 1.0
    assert summary["all_passed"] is True
