"""Unit tests for sanitized pending_actions returned by GET /api/computer/activity."""

from __future__ import annotations

from fastapi import APIRouter, FastAPI
from fastapi.testclient import TestClient

from runtime.sensing.gateway._computer_observe_routes import _register_status_routes
from runtime.sensing.gateway.computer_actions import _queue_preview
from runtime.sensing.gateway.computer_router_state import ComputerRouterState


def test_computer_activity_returns_sanitized_pending_actions_without_token() -> None:
    state = ComputerRouterState()
    queued = _queue_preview(
        state,
        {
            "action": "click",
            "x": 420,
            "y": 310,
            "button": "left",
            "clicks": 1,
            "matched_control": {
                "name": "提交订单",
                "control_type": "Button",
                "rect": {"left": 380, "top": 290, "right": 460, "bottom": 330},
            },
            "automation_target": {
                "kind": "desktop_window",
                "source": "computer",
                "id": "win32:9001:44",
                "title": "订单确认页",
                "app_name": "Chrome",
            },
        },
        {"owner_id": "agent-1", "owner_label": "Echo"},
    )
    secret_token = queued["token"]
    assert isinstance(secret_token, str) and len(secret_token) >= 16

    router = APIRouter(prefix="/api/computer")
    _register_status_routes(router, state)
    app = FastAPI()
    app.include_router(router)

    client = TestClient(app)
    res = client.get("/api/computer/activity?limit=10")
    assert res.status_code == 200
    body = res.json()
    assert body["pending_count"] == 1
    assert len(body["pending_actions"]) == 1

    entry = body["pending_actions"][0]
    assert "token" not in entry
    assert "preview_contract" not in entry
    assert secret_token not in str(body)

    assert entry["action"]["action"] == "click"
    assert entry["action"]["x"] == 420
    assert entry["action"]["y"] == 310
    assert entry["action"]["matched_control"]["name"] == "提交订单"
    assert entry["action"]["matched_control"]["rect"]["left"] == 380
    assert entry["action"]["automation_target"]["title"] == "订单确认页"
    assert entry["risk"]["level"] == "medium"
    assert isinstance(entry["expires_in_seconds"], int)
    assert entry["expires_in_seconds"] > 0
