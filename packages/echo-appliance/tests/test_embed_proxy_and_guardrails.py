from __future__ import annotations

from pathlib import Path

import httpx
from fastapi import FastAPI
from fastapi.testclient import TestClient

from appliance.audit import ApplianceAudit
from appliance.embed_proxy import EmbedProxyPolicyStore, create_embed_proxy_router
from appliance.guardrails import GuardrailsPolicyStore, create_guardrails_router
from appliance.security import ApplianceAuthenticator
from appliance.web_security import ApplianceWebSecurityMiddleware


def _build_app(tmp_path: Path, transport: httpx.AsyncBaseTransport | None = None) -> tuple[FastAPI, EmbedProxyPolicyStore, GuardrailsPolicyStore, ApplianceAudit]:
    data_dir = tmp_path / "data"
    data_dir.mkdir(parents=True, exist_ok=True)
    auth = ApplianceAuthenticator(None)
    audit = ApplianceAudit.from_data_dir(data_dir, jwt_secret="unit-test-secret-0123456789abcdef")
    embed_store = EmbedProxyPolicyStore(data_dir)
    guard_store = GuardrailsPolicyStore(data_dir)

    def _client_factory() -> httpx.AsyncClient:
        return httpx.AsyncClient(transport=transport, follow_redirects=False)

    app = FastAPI()
    app.add_middleware(ApplianceWebSecurityMiddleware)
    app.include_router(
        create_embed_proxy_router(
            embed_store,
            authenticator=auth,
            audit=audit,
            http_client_factory=_client_factory if transport else None,
        )
    )
    app.include_router(
        create_guardrails_router(
            guard_store,
            embed_proxy_store=embed_store,
            authenticator=auth,
            audit=audit,
        )
    )
    return app, embed_store, guard_store, audit


def test_embed_proxy_blocks_ssrf_and_unallowlisted_public_origins(tmp_path: Path) -> None:
    app, _, _, _ = _build_app(tmp_path)
    client = TestClient(app)

    for target in (
        "http://169.254.169.254/latest/meta-data/",
        "http://[fe80::1]/status",
        "http://metadata.google.internal/computeMetadata/v1/",
        "http://0.0.0.0:8080/",
    ):
        res = client.get("/api/appliance/embed-proxy/fetch", params={"url": target})
        assert res.status_code == 403, f"expected 403 for {target}, got {res.status_code}"

    for bad in (
        "file:///etc/passwd",
        "https://user:pass@example.com/",
    ):
        res = client.get("/api/appliance/embed-proxy/fetch", params={"url": bad})
        assert res.status_code == 400, f"expected 400 for {bad}, got {res.status_code}"

    denied_public = client.get(
        "/api/appliance/embed-proxy/fetch",
        params={"url": "https://docs.example.com/app"},
    )
    assert denied_public.status_code == 403
    assert "embed_origin_not_allowlisted" in denied_public.text


def test_embed_proxy_strips_frame_headers_preserves_csp_and_blocks_ssrf_redirects(tmp_path: Path) -> None:
    def _handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/app":
            return httpx.Response(
                200,
                headers={
                    "Content-Type": "text/html; charset=utf-8",
                    "X-Frame-Options": "DENY",
                    "Content-Security-Policy": "default-src 'self' https://cdn.example.com; frame-ancestors 'none'",
                    "Content-Security-Policy-Report-Only": "frame-ancestors 'none'",
                },
                text="<html><head><title>SelfHosted</title></head><body>OK</body></html>",
            )
        if request.url.path == "/bounce":
            return httpx.Response(
                302,
                headers={"Location": "http://169.254.169.254/latest/meta-data/"},
            )
        return httpx.Response(404)

    transport = httpx.MockTransport(_handler)
    app, _, _, audit = _build_app(tmp_path, transport=transport)
    client = TestClient(app)

    put_res = client.put(
        "/api/appliance/embed-proxy/policy",
        json={"allowedOrigins": ["https://docs.example.com/"]},
    )
    assert put_res.status_code == 200
    assert put_res.json()["allowedOrigins"] == ["https://docs.example.com"]

    ok_res = client.get(
        "/api/appliance/embed-proxy/fetch",
        params={"url": "https://docs.example.com/app"},
    )
    assert ok_res.status_code == 200
    assert ok_res.headers.get("x-echo-embed-proxy") == "active"
    assert ok_res.headers.get("x-frame-options") == "SAMEORIGIN"
    csp = ok_res.headers.get("content-security-policy", "")
    assert "https://cdn.example.com" in csp
    assert "frame-ancestors 'none'" not in csp
    assert "frame-ancestors 'self'" in csp
    assert ok_res.headers.get("content-security-policy-report-only") is None
    assert '<base href="https://docs.example.com/app">' in ok_res.text

    redirect_res = client.get(
        "/api/appliance/embed-proxy/fetch",
        params={"url": "https://docs.example.com/bounce"},
    )
    assert redirect_res.status_code == 403
    assert "embed_ssrf_blocked" in redirect_res.text

    recent = audit.recent(10)
    assert any(
        entry.get("payload", {}).get("action") == "embed_proxy.policy.update"
        for entry in recent
    )


def test_guardrails_policy_persistence_audit_and_posture_score(tmp_path: Path) -> None:
    app, _, _, audit = _build_app(tmp_path)
    client = TestClient(app)

    posture_before = client.get("/api/appliance/guardrails/posture")
    assert posture_before.status_code == 200
    before_json = posture_before.json()
    assert len(before_json["items"]) == 6
    assert before_json["score"] >= 8.0

    put_res = client.put(
        "/api/appliance/guardrails/policy",
        json={
            "workspacePathAllowlist": ["E:/Projects/echo", ""],
            "networkDomainAllowlist": ["https://api.github.com/repos"],
            "requireHighRiskApproval": True,
            "clipboardRelayEnabled": True,
            "browserRelayEnabled": True,
            "auditRetentionDays": 180,
        },
    )
    assert put_res.status_code == 200
    body = put_res.json()
    assert body["workspacePathAllowlist"] == ["E:/Projects/echo"]
    assert body["networkDomainAllowlist"] == ["api.github.com"]
    assert body["auditRetentionDays"] == 180

    # Reload persisted store from disk
    reloaded = GuardrailsPolicyStore(tmp_path / "data").get()
    assert reloaded["workspacePathAllowlist"] == ["E:/Projects/echo"]
    assert reloaded["networkDomainAllowlist"] == ["api.github.com"]
    assert reloaded["auditRetentionDays"] == 180

    posture_after = client.get("/api/appliance/guardrails/posture").json()
    sandbox = next(item for item in posture_after["items"] if item["id"] == "workspaceSandbox")
    assert sandbox["status"] == "active"
    assert posture_after["score"] > before_json["score"]
    assert any(
        entry.get("payload", {}).get("action") == "guardrails.policy.update"
        for entry in audit.recent(10)
    )


def test_embed_proxy_selftest_endpoint_and_proxied_strip(tmp_path: Path) -> None:
    app_raw = FastAPI()
    store = EmbedProxyPolicyStore(tmp_path / "data")
    auth = ApplianceAuthenticator(None)
    app_raw.include_router(create_embed_proxy_router(store, authenticator=auth))
    raw_client = TestClient(app_raw)

    selftest_res = raw_client.get("/api/appliance/embed-proxy/selftest")
    assert selftest_res.status_code == 200
    assert selftest_res.headers.get("x-frame-options") == "DENY"
    assert "frame-ancestors 'none'" in selftest_res.headers.get("content-security-policy", "")
    assert "Echo OS 同源代理网关" in selftest_res.text

    def _handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            selftest_res.status_code,
            headers={
                "Content-Type": "text/html; charset=utf-8",
                "X-Frame-Options": selftest_res.headers.get("x-frame-options", "DENY"),
                "Content-Security-Policy": selftest_res.headers.get("content-security-policy", ""),
            },
            content=selftest_res.content,
        )

    wrapped_app, _, _, _ = _build_app(tmp_path, transport=httpx.MockTransport(_handler))
    wrapped_client = TestClient(wrapped_app)
    proxied = wrapped_client.get(
        "/api/appliance/embed-proxy/fetch",
        params={"url": "http://localhost:13000/api/appliance/embed-proxy/selftest"},
    )
    assert proxied.status_code == 200
    assert proxied.headers.get("x-echo-embed-proxy") == "active"
    assert proxied.headers.get("x-frame-options") == "SAMEORIGIN"
    assert "frame-ancestors 'none'" not in proxied.headers.get("content-security-policy", "")
    assert "Echo OS 同源代理网关" in proxied.text
