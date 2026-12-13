"""Regression tests for engine login, user auth, OAuth, and connector optimizations."""

from __future__ import annotations

import asyncio
import json
import sqlite3
import time
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.adapters.integrations.local_auth.config import hash_password, verify_password
from runtime.adapters.mcp_client import client as mcp_client_mod
from runtime.adapters.mcp_client import oauth
from runtime.cloud_edge.accounts import AccountStore
from runtime.execution.codex_backend.account import CodexAccountService
from runtime.execution.engine_packages import acp_account
from runtime.platform.connectors import auth_orchestrator
from runtime.platform.io.sqlite import connect_closing
from runtime.platform.ui.app import create_app
from runtime.safety.auth import Identity, IdentityStore
from runtime.safety.auth.identity import encode_jwt_hs256
from runtime.safety.auth.login_throttle import AuthAttemptLimiter
from runtime.safety.auth.principal import set_session_cookie
from runtime.safety.auth.session_revocation import SessionRevocations


@pytest.fixture(autouse=True)
def _isolated_oauth(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("ECHO_HOME", str(tmp_path / "echo-home"))
    oauth.reset_oauth_store_for_tests()
    yield
    oauth.reset_oauth_store_for_tests()


def test_oauth_store_and_state_share_canonical_singleton() -> None:
    store = oauth.get_oauth_store("tenant-alpha")
    state = store.start_pending(
        server="github",
        code_verifier="verifier-1",
        redirect_uri="http://localhost:3310/api/mcp/oauth/callback",
        token_url="https://auth.example/token",
        client_id="cid-1",
        client_secret="sec-1",
    )
    callback_store = oauth.get_oauth_store_for_state(state)
    assert callback_store is store
    pend = callback_store.pop_pending(state)
    assert pend is not None
    assert pend.client_secret == "sec-1"
    callback_store.save_tokens(
        pend.server,
        {"access_token": "tok-1", "refresh_token": "ref-1", "expires_in": 3600},
        token_url=pend.token_url,
        client_id=pend.client_id,
        client_secret=pend.client_secret,
    )
    assert store.has_tokens("github")
    assert store._tokens["github"].client_secret == "sec-1"


def test_oauth_refresh_preserves_client_secret_and_applies_failure_backoff(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    store = oauth.MCPOAuthStore(path=tmp_path / "oauth.json")
    with pytest.raises(ValueError, match="access_denied"):
        store.save_tokens(
            "srv",
            {"error": "access_denied"},
            token_url="https://auth.example/token",
            client_id="cid",
        )
    with pytest.raises(ValueError, match="missing access_token"):
        store.save_tokens(
            "srv",
            {"access_token": "   "},
            token_url="https://auth.example/token",
            client_id="cid",
        )

    store.save_tokens(
        "srv",
        {"access_token": "old-tok", "refresh_token": "ref-1", "expires_in": -10},
        token_url="https://auth.example/token",
        client_id="cid-1",
        client_secret="sec-1",
    )

    calls: list[dict[str, object]] = []

    def fake_fail(**kwargs: object) -> dict[str, object]:
        calls.append(dict(kwargs))
        raise RuntimeError("upstream 503")

    monkeypatch.setattr(oauth, "refresh_access", fake_fail)
    assert store.bearer("srv") == "old-tok"
    # Subsequent call within 30s backoff returns fallback without another HTTP call.
    assert store.bearer("srv") == "old-tok"
    assert len(calls) == 1

    # force_refresh bypasses backoff and forwards client_secret.
    def fake_ok(**kwargs: object) -> dict[str, object]:
        calls.append(dict(kwargs))
        return {"access_token": "new-tok", "expires_in": 3600}

    monkeypatch.setattr(oauth, "refresh_access", fake_ok)
    assert store.bearer("srv", force_refresh=True) == "new-tok"
    assert calls[-1]["client_secret"] == "sec-1"


def test_oauth_dcr_client_separated_by_redirect_uri_with_fallback(tmp_path: Path) -> None:
    store = oauth.MCPOAuthStore(path=tmp_path / "oauth.json")
    issuer = "https://issuer.example"
    store.save_client(issuer, "client-a", redirect_uri="http://localhost:3310/cb")
    assert store.get_client(issuer, redirect_uri="http://localhost:3310/cb") == "client-a"
    assert store.get_client(issuer, redirect_uri="http://127.0.0.1:3310/cb") is None
    assert store.get_client(issuer) == "client-a"


def test_mcp_config_redacts_secrets_for_non_operator(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.chdir(tmp_path)
    store = IdentityStore()
    store.add(
        Identity(actor_id="alice", roles=("user",), metadata={"tenant_id": "team-1"}),
        api_key_plaintext="sk-alice",
    )
    store.add(
        Identity(actor_id="ops", roles=("operator",), metadata={"tenant_id": "team-1"}),
        api_key_plaintext="sk-ops",
    )
    app = create_app(cocoloop_require_auth=True, cocoloop_identity_store=store)
    client = TestClient(app)

    res = client.put(
        "/api/mcp/config",
        headers={"Authorization": "Bearer sk-ops"},
        json={
            "mcp_servers": {
                "demo": {
                    "enabled": False,
                    "url": "https://mcp.example/sse",
                    "headers": {"Authorization": "Bearer raw-secret"},
                    "env": {"API_KEY": "super-secret"},
                }
            }
        },
    )
    assert res.status_code == 200

    alice_cfg = client.get("/api/mcp/config", headers={"Authorization": "Bearer sk-alice"}).json()
    assert alice_cfg["mcp_servers"]["demo"]["headers"]["Authorization"] == "***"
    assert alice_cfg["mcp_servers"]["demo"]["env"]["API_KEY"] == "***"

    ops_cfg = client.get("/api/mcp/config", headers={"Authorization": "Bearer sk-ops"}).json()
    assert ops_cfg["mcp_servers"]["demo"]["headers"]["Authorization"] == "Bearer raw-secret"
    assert ops_cfg["mcp_servers"]["demo"]["env"]["API_KEY"] == "super-secret"


def test_connector_injection_uses_server_tenant_id(monkeypatch: pytest.MonkeyPatch) -> None:
    seen: list[str | None] = []

    def fake_inj(_name: str) -> dict[str, dict[str, str]]:
        from runtime.platform.capabilities.tenant_context import current_capability_scope

        scope = current_capability_scope()
        seen.append(scope.tenant_id if scope else None)
        return {"headers": {"X-Test": "1"}, "env": {}}

    monkeypatch.setattr(
        "runtime.platform.connectors.auth_orchestrator.mcp_injection_for_server",
        fake_inj,
    )
    headers = mcp_client_mod._connector_headers_for("srv", tenant_id="tenant-xyz")
    assert headers == {"X-Test": "1"}
    assert seen == ["tenant-xyz"]


def test_codex_run_on_runtime_loop_evicts_closed_loop(tmp_path: Path) -> None:
    svc = CodexAccountService(tmp_path / "codex", legacy_source_home=None)
    dead_loop = asyncio.new_event_loop()
    dead_loop.close()
    key = svc._scope_key(None)
    svc._runtimes[key] = SimpleNamespace(loop=dead_loop)  # type: ignore[assignment]

    async def _run() -> str:
        return await svc.run_on_runtime_loop(None, lambda: asyncio.sleep(0, result="ok"))

    assert asyncio.run(_run()) == "ok"
    assert key not in svc._runtimes


def test_chatgpt_router_skips_blocking_refresh_when_fresh_on_async_loop(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from runtime.sensing.model_router import chatgpt_subscription_router as mod

    home = tmp_path / "codex-home"
    home.mkdir(parents=True)
    auth_file = home / "auth.json"
    auth_file.write_text(
        json.dumps({"tokens": {"access_token": "tok", "account_id": "acct-1"}}),
        encoding="utf-8",
    )

    monkeypatch.setattr(mod, "resolve_codex_state_root", lambda: tmp_path)
    monkeypatch.setattr(mod, "codex_account_home", lambda *_a: home)
    monkeypatch.setattr(mod, "_has_fresh_chatgpt_access_token", lambda _p: True)
    monkeypatch.setattr(mod, "resolve_codex_execution_auth_home", lambda **_k: home)

    refresh_calls: list[bool] = []

    def fail_if_called(*_a: object, **_k: object) -> None:
        refresh_calls.append(True)

    monkeypatch.setattr(mod, "_run_async", fail_if_called)

    async def _inside_loop() -> mod._ChatGPTCredentials:
        return mod.ChatGPTSubscriptionCredentialBroker().load(force_refresh=False)

    creds = asyncio.run(_inside_loop())
    assert creds.access_token == "tok"
    assert creds.account_id == "acct-1"
    assert refresh_calls == []


def test_auth_refresh_and_legacy_middleware_expired_header(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.chdir(tmp_path)
    secret = "test-jwt-secret-1234567890abcdef1234"
    store = IdentityStore()
    store.add(Identity(actor_id="local:alice", roles=("user",), metadata={"username": "alice"}))
    now = int(time.time())
    jwt_token = encode_jwt_hs256(
        {"sub": "local:alice", "iat": now, "exp": now + 600}, secret=secret
    )

    from runtime.adapters.integrations.local_auth.config import LocalAuthConfig

    app = create_app(
        cocoloop_require_auth=True,
        cocoloop_identity_store=store,
        local_auth_config=LocalAuthConfig(
            enabled=True,
            jwt_secret=secret,
            jwt_issuer=None,
            jwt_audience=None,
        ),
    )
    client = TestClient(app)
    res = client.post("/api/auth/refresh", headers={"Authorization": f"Bearer {jwt_token}"})
    assert res.status_code == 200
    body = res.json()
    assert body["ok"] is True
    assert body["access_token"]
    assert "echo_session=" in res.headers.get("set-cookie", "")

    # Legacy control-plane middleware emits X-Echo-Auth-Expired: 1 when store is missing.
    app_no_store = FastAPI()
    from runtime.platform.ui._app_auth import _install_legacy_control_plane_auth

    _install_legacy_control_plane_auth(
        app_no_store,
        identity_store=None,
        require_auth=True,
        jwt_secret=secret,
        jwt_issuer=None,
        jwt_audience=None,
    )

    @app_no_store.get("/api/apps")
    def _dummy() -> dict[str, bool]:
        return {"ok": True}

    res_missing = TestClient(app_no_store).get("/api/apps")
    assert res_missing.status_code == 401
    assert res_missing.headers.get("x-echo-auth-expired") == "1"


def test_auth_refresh_coalescing_and_rate_limit(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("ECHO_AUTH_REFRESH_MAX_PER_MIN", "3")
    secret = "test-jwt-secret-1234567890abcdef1234"
    store = IdentityStore()
    store.add(Identity(actor_id="local:bob", roles=("user",), metadata={"username": "bob"}))
    now = int(time.time())
    jwt_token = encode_jwt_hs256({"sub": "local:bob", "iat": now, "exp": now + 600}, secret=secret)

    from runtime.adapters.integrations.local_auth.config import LocalAuthConfig

    app = create_app(
        cocoloop_require_auth=True,
        cocoloop_identity_store=store,
        local_auth_config=LocalAuthConfig(
            enabled=True,
            jwt_secret=secret,
            jwt_issuer=None,
            jwt_audience=None,
        ),
    )
    client = TestClient(app)
    headers = {"Authorization": f"Bearer {jwt_token}"}

    r1 = client.post("/api/auth/refresh", headers=headers)
    assert r1.status_code == 200
    assert r1.headers.get("x-echo-refresh-coalesced") is None
    tok1 = r1.json()["access_token"]

    r2 = client.post("/api/auth/refresh", headers=headers)
    assert r2.status_code == 200
    assert r2.headers.get("x-echo-refresh-coalesced") == "1"
    assert r2.json()["access_token"] == tok1

    r3 = client.post("/api/auth/refresh", headers=headers)
    assert r3.status_code == 200

    r4 = client.post("/api/auth/refresh", headers=headers)
    assert r4.status_code == 429
    assert r4.headers.get("retry-after") == "30"


def test_session_revocations_disk_cache_zero_byte_and_prune(tmp_path: Path) -> None:
    db_path = tmp_path / "revocations.sqlite3"
    db_path.write_bytes(b"")
    rev = SessionRevocations(db_path)
    assert rev.contains("tok-any") is False

    rev.add("tok-expired", expires_at=time.time() - 5)
    rev.add("tok-live", expires_at=time.time() + 3600)
    assert rev.contains("tok-live") is True
    assert rev.contains("tok-expired") is False
    with connect_closing(db_path) as conn:
        count = conn.execute("SELECT COUNT(*) FROM revoked_sessions").fetchone()[0]
    assert count == 1


def test_principal_cookie_respects_forwarded_https() -> None:
    class _Resp:
        def __init__(self) -> None:
            self.calls: list[dict[str, object]] = []

        def set_cookie(self, **kwargs: object) -> None:
            self.calls.append(kwargs)

    req = SimpleNamespace(
        url=SimpleNamespace(scheme="http"),
        headers={"x-forwarded-proto": "https"},
    )
    resp = _Resp()
    set_session_cookie(resp, req, "jwt-tok", max_age=60)
    assert resp.calls[0]["secure"] is True


def test_cloud_edge_consume_session_rejects_suspended_account(tmp_path: Path) -> None:
    store = AccountStore(tmp_path / "accounts.sqlite3")
    acct = store.register(tenant_id="t1", username="bob", password="Password123!")
    sess = store.create_session(acct["account_id"])
    with sqlite3.connect(tmp_path / "accounts.sqlite3") as conn:
        conn.execute(
            "UPDATE accounts SET status='suspended' WHERE account_id=?", (acct["account_id"],)
        )
        conn.commit()
    assert store.consume_session(sess) is None
    assert verify_password("Password123!", hash_password("Password123!"))


def test_login_throttle_precheck_and_clear_subject() -> None:
    from fastapi import HTTPException

    limiter = AuthAttemptLimiter(ip_limit=3, subject_limit=1, window_s=60)
    req = SimpleNamespace(client=SimpleNamespace(host="127.0.0.1"))
    limiter.check(req, "user@example.com")
    with pytest.raises(HTTPException) as exc_info:
        limiter.check(req, "user@example.com")
    assert exc_info.value.status_code == 429
    # Subject bucket overflow must not burn IP bucket for another subject.
    limiter.clear_subject("user@example.com")
    limiter.check(req, "user@example.com")


def test_acp_save_api_key_rejects_control_chars(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(acp_account, "app_paths", lambda: SimpleNamespace(data_dir=tmp_path))
    with pytest.raises(ValueError, match="control characters"):
        acp_account.save_api_key("claude-code", "sk-bad\nkey")


def test_auth_orchestrator_scrubs_secrets_and_splits_args(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("ECHO_JWT_SECRET", "top-secret-jwt")
    monkeypatch.setenv("COCOLOOP_JWT_SECRET", "top-secret-coco")
    env = auth_orchestrator._scrubbed_host_env({"DWS_TOKEN": "ok"})
    assert "ECHO_JWT_SECRET" not in env
    assert "COCOLOOP_JWT_SECRET" not in env
    assert env["DWS_TOKEN"] == "ok"
    assert auth_orchestrator._split_cli_args('dsh auth --mode "device flow"') == [
        "dsh",
        "auth",
        "--mode",
        "device flow",
    ]
