from __future__ import annotations

import time
from types import SimpleNamespace

from fastapi import FastAPI
from fastapi.testclient import TestClient

from appliance.continuity import (
    ApplianceContinuityService,
    create_continuity_router,
    create_sync_bootstrap_router,
)
from appliance.security import ApplianceAuthenticator
from runtime.safety.auth.identity import encode_jwt_hs256


class _FakeTaskStore:
    def __init__(self, records: list[Any]) -> None:
        self._records = records

    def list(self, *, limit: int = 200, include_unowned: bool = True) -> list[Any]:
        del include_unowned
        return self._records[:limit]


class _FakeDeviceLink:
    def status(self) -> dict[str, Any]:
        return {
            "onlineDeviceCount": 1,
            "pairedDeviceCount": 1,
            "devices": [
                {
                    "id": "dev-pixel",
                    "platform": "android",
                    "name": "Pixel 9",
                    "online": True,
                }
            ],
        }


def _make_client(tmp_path) -> tuple[TestClient, str]:
    secret = "test-continuity-secret-material-2026"
    auth = ApplianceAuthenticator(secret)
    records = [
        SimpleNamespace(
            task_id="task-apr-1",
            thread_id="thread-apr-1",
            kind="realtime_objective",
            title="清理下载目录旧安装包",
            goal="清理下载目录",
            status="waiting_approval",
            owner_id="local:admin",
            updated_at="2026-12-06T03:00:00+00:00",
            metadata={
                "agent_name": "Echo 整理师",
                "approval_action": "files.organize.apply",
                "approval_reason": "准备归档 14 个文件",
                "source_device": "Echo OS",
            },
        ),
        SimpleNamespace(
            task_id="task-run-1",
            thread_id="thread-run-1",
            kind="realtime_objective",
            title="生成周报摘要",
            goal="生成周报",
            status="running",
            owner_id="local:admin",
            updated_at="2026-12-06T03:01:00+00:00",
            metadata={"agent_name": "Echo"},
        ),
    ]
    service = ApplianceContinuityService(
        tmp_path,
        supervisor=SimpleNamespace(store=_FakeTaskStore(records)),
        device_link=_FakeDeviceLink(),
    )
    app = FastAPI()
    app.include_router(create_continuity_router(service, authenticator=auth))
    app.include_router(create_sync_bootstrap_router(service, authenticator=auth))
    token = encode_jwt_hs256(
        {"sub": "local:admin", "iss": "echo-agent", "exp": int(time.time()) + 3600},
        secret=secret,
    )
    return TestClient(app), token


def test_continuity_and_sync_require_auth(tmp_path) -> None:
    client, _token = _make_client(tmp_path)
    assert client.get("/api/continuity/snapshot").status_code == 401
    assert client.get("/api/sync/bootstrap").status_code == 401


def test_continuity_snapshot_context_graph_and_triggers(tmp_path) -> None:
    client, token = _make_client(tmp_path)
    headers = {"Authorization": f"Bearer {token}"}

    first_ctx = client.post(
        "/api/continuity/context",
        headers=headers,
        json={
            "kind": "window",
            "label": "文件管理器",
            "source": "desktop-window",
            "appHint": "finder",
        },
    )
    assert first_ctx.status_code == 200
    node1 = first_ctx.json()["node"]

    second_ctx = client.post(
        "/api/continuity/context",
        headers=headers,
        json={
            "kind": "region_capture",
            "label": "报价单对比区域",
            "source": "screen-region-pointer",
            "summary": "供应商 B 报价 12,400 元",
            "region": {"x": 120, "y": 220, "width": 320, "height": 180},
        },
    )
    assert second_ctx.status_code == 200
    node2 = second_ctx.json()["node"]

    snap_res = client.get("/api/continuity/snapshot", headers=headers)
    assert snap_res.status_code == 200
    snap = snap_res.json()
    assert snap["schema"] == "echo.continuity.v1"
    assert snap["online_devices"] == 1
    assert len(snap["active_tasks"]) == 1
    assert len(snap["pending_approvals"]) == 1
    assert snap["pending_approvals"][0]["task_id"] == "task-apr-1"
    assert len(snap["context_graph"]["nodes"]) == 2
    assert len(snap["context_graph"]["edges"]) == 1
    assert snap["context_graph"]["edges"][0]["fromId"] == node1["id"]
    assert snap["context_graph"]["edges"][0]["toId"] == node2["id"]
    assert any(t["kind"] == "approval_pending" for t in snap["proactive_triggers"])
    assert any(t["kind"] == "region_context" for t in snap["proactive_triggers"])

    dismiss_res = client.post(
        "/api/continuity/triggers/approval:task-apr-1/dismiss",
        headers=headers,
    )
    assert dismiss_res.status_code == 200
    snap_after = client.get("/api/continuity/snapshot", headers=headers).json()
    assert not any(t["id"] == "approval:task-apr-1" for t in snap_after["proactive_triggers"])

    del_res = client.delete(f"/api/continuity/context/{node2['id']}", headers=headers)
    assert del_res.status_code == 200
    reloaded = ApplianceContinuityService(tmp_path).snapshot("local:admin")
    assert [n["id"] for n in reloaded["context_graph"]["nodes"]] == [node1["id"]]


def test_sync_bootstrap_contract(tmp_path) -> None:
    client, token = _make_client(tmp_path)
    res = client.get(
        "/api/sync/bootstrap?include_visuals=false",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["schema"] == "echo.sync.bootstrap.v1"
    assert body["continuity_available"] is True
    assert body["include_visuals"] is False
    assert body["default_engine"] == "echo"
    assert any(e["id"] == "echo" for e in body["engines"])
    assert any(r["id"] == "echo" for r in body["roles"])
