from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import pytest
from fastapi import APIRouter, FastAPI
from fastapi.testclient import TestClient

from runtime.safety.auth.scope import TenantScope
from runtime.sensing.gateway._config_endpoints_codebuddy import _register_codebuddy

PATH = "/api/config/codebuddy/credits"


@pytest.fixture
def credit_app():
    app = FastAPI()
    app.state.echo_allow_local_workspace_access = True
    scope = TenantScope("tenant", "owner")
    app.state.echo_desktop_owner_scope = scope
    service = SimpleNamespace(
        read=AsyncMock(return_value={"status": "ready"}),
        status=Mock(return_value={"status": "ready"}),
    )

    @app.middleware("http")
    async def authenticate(request, call_next):
        request.state.principal = scope
        return await call_next(request)

    router = APIRouter()
    _register_codebuddy(router, SimpleNamespace(codebuddy_credits=service))
    app.include_router(router)
    return app, service, scope


@pytest.mark.parametrize(
    ("peer", "host", "headers", "allowed"),
    [
        ("127.0.0.1", "localhost:13318", {}, True),
        ("testclient", "testserver", {}, True),
        ("::ffff:127.0.0.1", "localhost:13318", {"X-Real-IP": "::ffff:127.0.0.1"}, True),
        ("192.0.2.10", "localhost:13318", {"X-Forwarded-For": "127.0.0.1"}, False),
        ("127.0.0.1", "localhost:13318", {"X-Forwarded-For": "192.168.1.2, 127.0.0.1"}, False),
        ("127.0.0.1", "localhost:13318", {"X-Real-IP": "unknown"}, False),
        ("127.0.0.1", "localhost:13318", {"Forwarded": 'for="[::1]:443", for=127.0.0.2'}, True),
        ("::1", "localhost:13318", {"Forwarded": 'for="[2001:db8::1]:443"'}, False),
        ("::1", "localhost:13318", [("X-Real-IP", "::1"), ("X-Real-IP", "192.0.2.10")], False),
        ("::1", "localhost:13318", {"Origin": "http://localhost:13318"}, True),
        (
            "::1",
            "127.0.0.1:18318",
            {"Origin": "http://localhost:13318", "Sec-Fetch-Site": "same-origin"},
            True,
        ),
        (
            "::1",
            "localhost:13318",
            {"Origin": "echo-app://app", "Sec-Fetch-Site": "cross-site"},
            True,
        ),
        ("::1", "localhost:13318", {"Origin": "http://localhost:9999"}, False),
        ("::1", "localhost:13318", {"Sec-Fetch-Site": "cross-site"}, False),
        ("::1", "localhost:13318", {"Referer": "https://another.example/"}, False),
        ("::1", "another.example", {}, False),
        (
            "::1",
            "localhost:13318",
            {"Origin": "https://another.example", "Sec-Fetch-Site": "same-origin"},
            False,
        ),
        ("::1", "localhost:13318", {"Origin": "null"}, False),
    ],
)
def test_refresh_requires_local_peer_chain_and_origin(credit_app, peer, host, headers, allowed):
    app, service, scope = credit_app
    with TestClient(app, client=(peer, 50000), base_url="http://" + host) as client:
        response = client.get(PATH, params={"refresh": True}, headers=headers)
    assert response.status_code == (200 if allowed else 403)
    if allowed:
        service.read.assert_awaited_once_with(scope, refresh=True, shell_owner=True)
    else:
        service.read.assert_not_called()


@pytest.mark.parametrize("action", ["connect", "rewards/task_a/claim", "daily-checkin/2026-12-10"])
def test_cross_origin_cannot_request_credit_actions(credit_app, action):
    app, service, _ = credit_app
    with TestClient(app, client=("127.0.0.1", 50000), base_url="http://localhost") as client:
        response = client.post(f"{PATH}/{action}", headers={"Origin": "http://example.org"})
    assert response.status_code == 403
    service.status.assert_not_called()
