import asyncio
from types import SimpleNamespace
from unittest.mock import Mock

import pytest
from fastapi import APIRouter, FastAPI, HTTPException
from fastapi.testclient import TestClient

from runtime.execution import codebuddy_account as account
from runtime.execution.acp_client import AcpRpcError
from runtime.execution.codebuddy_events import CodeBuddyError
from runtime.sensing.gateway import _config_endpoints_codebuddy as endpoints


class _FakeAcpClient:
    def __init__(
        self,
        *,
        auth_methods=None,
        user_info=None,
        auth_result=None,
        auth_error=None,
        probe_error=None,
        auth_gate=None,
        auth_url=None,
    ):
        self.auth_methods = auth_methods or [
            {"id": "internal", "name": "Login with WeChat"},
            {"id": "external", "name": "Login with Google/Github"},
        ]
        self.user_info = user_info
        self.auth_result = auth_result
        self.auth_error = auth_error
        self.probe_error = probe_error
        self.auth_gate = auth_gate
        self.auth_url = auth_url
        self.on_notification = None
        self.requests = []
        self.closed = False

    def set_handlers(self, *, on_notification=None, **_kwargs):
        self.on_notification = on_notification

    async def start(self):
        return None

    async def initialize(self, **_kwargs):
        return {"protocolVersion": 1, "authMethods": self.auth_methods}

    async def request(self, method, params=None, **_kwargs):
        self.requests.append((method, params))
        if method == "_codebuddy.ai/getUserInfo":
            if self.probe_error is not None:
                raise self.probe_error
            return {"userInfo": self.user_info} if self.user_info is not None else {}
        if method == "authenticate":
            if self.auth_url is not None and self.on_notification is not None:
                self.on_notification(
                    "_codebuddy.ai/authUrl",
                    {"authUrl": self.auth_url, "provider": "external"},
                )
            if self.auth_gate is not None:
                await self.auth_gate.wait()
            if self.auth_error is not None:
                raise self.auth_error
            return self.auth_result or {}
        return {}

    async def aclose(self):
        self.closed = True


def _patch_cli(monkeypatch, tmp_path):
    monkeypatch.setattr(
        account, "inspect_readiness", lambda _scope=None: {"available": True, "reason": None}
    )
    monkeypatch.setattr(account, "executable", lambda: "codebuddy.cmd")
    monkeypatch.setattr(
        account, "command", lambda _: ["C:/Program Files/node.exe", "C:/a'b/cli.js"]
    )
    monkeypatch.setattr(account, "app_paths", lambda: SimpleNamespace(data_dir=tmp_path))


def test_login_launch_uses_official_environment_and_no_shell_credentials(tmp_path, monkeypatch):
    _patch_cli(monkeypatch, tmp_path)
    monkeypatch.setattr(account, "terminal_login_launch_supported", lambda: True)
    monkeypatch.setattr(account.shutil, "which", lambda _: "powershell.exe")
    monkeypatch.setenv("CODEBUDDY_API_KEY", "test-secret")
    monkeypatch.setenv("CODEBUDDY_BASE_URL", "https://third-party.example")
    run = Mock()
    monkeypatch.setattr(account.subprocess, "run", run)
    assert account.launch_login() == {"launched": True, "flow": "official_cli"}
    args, kwargs = run.call_args
    assert "test-secret" not in str(args)
    assert "third-party.example" not in str(args)
    assert "--setting-sources local" in args[0][-1]
    assert "/login" in args[0][-1]
    assert "-WindowStyle Normal" in args[0][-1]
    assert "CODEBUDDY_API_KEY" not in kwargs["env"]
    assert kwargs["env"]["CODEBUDDY_INTERNET_ENVIRONMENT"] == "internal"
    assert kwargs["cwd"] == tmp_path / "execution/codebuddy-login"


def test_hosted_deployments_cannot_launch_the_machine_login(monkeypatch):
    monkeypatch.setenv("ECHO_DEPLOYMENT_MODE", "cloud")
    run = Mock()
    monkeypatch.setattr(account.subprocess, "run", run)
    with pytest.raises(CodeBuddyError, match="本机模式"):
        account.launch_login()
    run.assert_not_called()


def test_service_read_account_strips_tokens_and_caches(tmp_path, monkeypatch):
    _patch_cli(monkeypatch, tmp_path)
    monkeypatch.setattr(account, "_settings_signature", lambda: (("s", 1, 1),))
    created = []

    def factory(**_kwargs):
        client = _FakeAcpClient(
            user_info={
                "userId": "u-1",
                "userName": "Alice",
                "userNickname": "阿狸",
                "enterpriseName": "Tencent",
                "authType": "personal",
                "avatarUrl": "https://secret.example/avatar.png",
                "token": "secret-token",
                "accessToken": "secret-access-token",
            }
        )
        created.append(client)
        return client

    async def scenario():
        service = account.CodeBuddyAccountService(client_factory=factory, cache_ttl_s=60.0)
        first = await service.read_account()
        second = await service.read_account()
        refreshed = await service.read_account(force_refresh=True)
        await service.close_all()
        return first, second, refreshed

    first, second, refreshed = asyncio.run(scenario())
    assert len(created) == 2
    assert all(c.closed for c in created)
    assert first["authenticated"] is True
    assert second["authenticated"] is True
    assert refreshed["authenticated"] is True
    assert first["account"] == {
        "user_id": "u-1",
        "user_name": "Alice",
        "user_nickname": "阿狸",
        "enterprise_id": None,
        "enterprise_name": "Tencent",
        "enterprise": None,
        "auth_type": "personal",
    }
    assert "token" not in str(first)
    assert "secret-access-token" not in str(first)
    assert "avatarUrl" not in str(first)


def test_service_read_account_reports_unauthenticated_on_empty_user_info(tmp_path, monkeypatch):
    _patch_cli(monkeypatch, tmp_path)
    monkeypatch.setattr(account, "_settings_signature", lambda: (("s", 1, 1),))

    def factory(**_kwargs):
        return _FakeAcpClient(user_info=None)

    async def scenario():
        service = account.CodeBuddyAccountService(client_factory=factory)
        snap = await service.read_account()
        await service.close_all()
        return snap

    snap = asyncio.run(scenario())
    assert snap["authenticated"] is False
    assert snap["account"] is None


def test_service_start_login_completes_and_enforces_single_inflight(tmp_path, monkeypatch):
    _patch_cli(monkeypatch, tmp_path)
    monkeypatch.setattr(account, "_settings_signature", lambda: (("s", 2, 2),))
    gate = asyncio.Event()
    clients = []

    def factory(**_kwargs):
        client = _FakeAcpClient(
            auth_gate=gate,
            auth_url="https://copilot.tencent.com/login?state=test-1",
            auth_result={
                "_meta": {
                    "codebuddy.ai/userinfo": {
                        "userId": "u-2",
                        "userName": "Bob",
                        "userNickname": "鲍勃",
                        "authType": "personal",
                        "token": "never-leak",
                    }
                }
            },
        )
        clients.append(client)
        return client

    async def scenario():
        service = account.CodeBuddyAccountService(client_factory=factory)
        started = await service.start_login(method_id="internal")
        assert started["launched"] is True
        assert started["flow"] == "acp"
        assert started["login_pending"] is True
        assert started["auth_url"] == "https://copilot.tencent.com/login?state=test-1"

        with pytest.raises(account.CodeBuddyAccountConflict):
            await service.start_login(method_id="internal")

        pending_snap = await service.read_account()
        assert pending_snap["login_pending"] is True
        assert pending_snap["auth_url"] == "https://copilot.tencent.com/login?state=test-1"
        assert len(clients) == 1

        gate.set()
        await asyncio.sleep(0.02)
        done_snap = service.snapshot()
        await service.close_all()
        return started, done_snap

    started, done_snap = asyncio.run(scenario())
    assert started["login_id"]
    assert done_snap["login_pending"] is False
    assert done_snap["auth_url"] is None
    assert done_snap["authenticated"] is True
    assert done_snap["account"]["user_nickname"] == "鲍勃"
    assert "never-leak" not in str(done_snap)
    assert clients[0].closed is True


def test_service_cancel_and_error_handling(tmp_path, monkeypatch):
    _patch_cli(monkeypatch, tmp_path)
    gate = asyncio.Event()
    clients = []

    def cancel_factory(**_kwargs):
        client = _FakeAcpClient(auth_gate=gate, auth_url="javascript:alert(1)")
        clients.append(client)
        return client

    async def cancel_scenario():
        service = account.CodeBuddyAccountService(
            client_factory=cancel_factory, probe_timeout_s=0.05
        )
        started = await service.start_login(method_id="internal")
        assert started["auth_url"] is None
        stale = await service.cancel_login("wrong-id")
        cancelled = await service.cancel_login(started["login_id"])
        snap = service.snapshot()
        await service.close_all()
        return stale, cancelled, snap

    stale, cancelled, snap = asyncio.run(cancel_scenario())
    assert stale["cancelled"] is False
    assert cancelled["cancelled"] is True
    assert snap["login_pending"] is False
    assert snap["login_error"] is None
    assert clients[0].closed is True

    def err_factory(**_kwargs):
        return _FakeAcpClient(auth_error=AcpRpcError(-32000, "Authentication required"))

    async def err_scenario():
        service = account.CodeBuddyAccountService(client_factory=err_factory)
        await service.start_login(method_id="internal")
        await asyncio.sleep(0.02)
        err_snap = service.snapshot()
        await service.close_all()
        return err_snap

    err_snap = asyncio.run(err_scenario())
    assert err_snap["login_pending"] is False
    assert err_snap["login_error"] == "CodeBuddy 浏览器授权未完成，请重试或改用终端 /login。"


def test_service_timeout_sets_error_and_closes_client(tmp_path, monkeypatch):
    _patch_cli(monkeypatch, tmp_path)
    clients = []

    def timeout_factory(**_kwargs):
        client = _FakeAcpClient(auth_error=TimeoutError())
        clients.append(client)
        return client

    async def scenario():
        service = account.CodeBuddyAccountService(client_factory=timeout_factory)
        await service.start_login(method_id="internal")
        await asyncio.sleep(0.02)
        snap = service.snapshot()
        await service.close_all()
        return snap

    snap = asyncio.run(scenario())
    assert snap["login_pending"] is False
    assert snap["login_error"] == "CodeBuddy 浏览器授权超时，请重新发起授权。"
    assert clients[0].closed is True


def test_endpoints_support_acp_login_status_cancel_and_fallback(monkeypatch, tmp_path):
    _patch_cli(monkeypatch, tmp_path)
    monkeypatch.setattr(
        endpoints, "inspect_readiness", lambda _scope=None: {"available": True, "reason": None}
    )
    monkeypatch.setattr(endpoints, "login_launch_supported", lambda: True)
    monkeypatch.setattr(endpoints, "terminal_login_launch_supported", lambda: True)

    launch = Mock(return_value={"launched": True, "flow": "official_cli"})
    monkeypatch.setattr(endpoints, "launch_login", launch)

    gate = asyncio.Event()
    service = account.CodeBuddyAccountService(
        client_factory=lambda **_kwargs: _FakeAcpClient(
            user_info={"userId": "u-9", "userName": "Carol", "token": "hidden"},
            auth_gate=gate,
            auth_url="https://copilot.tencent.com/login?state=ep-1",
        )
    )

    allowed = False

    def require_admin(_request):
        if not allowed:
            raise HTTPException(403, "administrator required")

    app = FastAPI()
    router = APIRouter()
    endpoints._register_codebuddy(
        router,
        SimpleNamespace(require_admin=require_admin, codebuddy_accounts=service),
    )
    app.include_router(router)

    with TestClient(app) as client:
        assert client.post("/api/config/codebuddy/login").status_code == 403
        assert client.post("/api/config/codebuddy/login/abc/cancel").status_code == 403

        status_fast = client.get("/api/config/codebuddy/status").json()
        assert status_fast["login_flow"] == "acp"
        assert status_fast["login_launch_supported"] is True
        assert status_fast["terminal_fallback_supported"] is True

        status_probed = client.get("/api/config/codebuddy/status?include_account=true").json()
        assert status_probed["authenticated"] is True
        assert status_probed["account"]["user_name"] == "Carol"
        assert "hidden" not in str(status_probed)

        allowed = True
        assert client.post("/api/config/codebuddy/login", json={"flow": "bad"}).status_code == 400
        assert (
            client.post("/api/config/codebuddy/login", json={"method_id": "invalid"}).status_code
            == 400
        )

        started = client.post("/api/config/codebuddy/login").json()
        assert started["launched"] is True
        assert started["flow"] == "acp"
        login_id = started["login_id"]

        assert client.post("/api/config/codebuddy/login/bad$id/cancel").status_code == 400
        cancelled = client.post(f"/api/config/codebuddy/login/{login_id}/cancel").json()
        assert cancelled == {"cancelled": True, "login_id": login_id, "reason": None}

        fallback = client.post(
            "/api/config/codebuddy/login",
            json={"flow": "official_cli", "method_id": "internal"},
        ).json()
        assert fallback == {"launched": True, "flow": "official_cli"}
        launch.assert_called_once()

    asyncio.run(service.close_all())


def test_real_auth_failure_overrides_cached_signed_in_state(tmp_path, monkeypatch):
    from runtime.execution import codebuddy_events

    _patch_cli(monkeypatch, tmp_path)
    monkeypatch.setattr(account, "_settings_signature", lambda: (("s", 3, 3),))
    monkeypatch.setattr(codebuddy_events, "_AUTH_FAILURE_SEQ", 0)
    probes = []

    def factory(**_kwargs):
        client = _FakeAcpClient(user_info={"userId": "u-1", "userName": "Alice"})
        probes.append(client)
        return client

    async def scenario():
        service = account.CodeBuddyAccountService(client_factory=factory, cache_ttl_s=600.0)
        before = await service.read_account()
        message = codebuddy_events.failure_message(
            "Authentication required. Please use /login command to sign in"
        )
        fast = service.snapshot()
        reprobed = await service.read_account()
        await service.close_all()
        return before, message, fast, reprobed

    before, message, fast, reprobed = asyncio.run(scenario())
    assert before["authenticated"] is True
    assert "设置 → 模型 → 账号与本地" in message
    assert "/login 登录中国站" not in message
    assert fast["authenticated"] is False and fast["account"] is None
    # The cache is bypassed after a real failure, so the account is probed again.
    assert len(probes) == 2
    assert reprobed["authenticated"] is True
