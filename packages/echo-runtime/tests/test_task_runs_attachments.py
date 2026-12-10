"""Unit tests for multimodal attachment validation and forwarding on /api/task-runs/start."""

from __future__ import annotations

from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import ValidationError

from runtime.sensing.gateway.task_runs_router import TaskStartRequest, create_task_runs_router


def test_task_start_request_validates_image_attachments() -> None:
    req = TaskStartRequest(
        prompt="Identify this character",
        attachments=[
            {
                "filename": "tv-xray.jpg",
                "mime_type": "image/jpeg",
                "data_url": "data:image/jpeg;base64,/9j/4AAQ",
                "path": "/tmp/tv-xray.jpg",
                "unexpected_field": "ignored",
            }
        ],
    )
    assert req.attachments == [
        {
            "filename": "tv-xray.jpg",
            "mime_type": "image/jpeg",
            "data_url": "data:image/jpeg;base64,/9j/4AAQ",
            "path": "/tmp/tv-xray.jpg",
        }
    ]

    with pytest.raises(ValidationError):
        TaskStartRequest(
            prompt="Bad data url",
            attachments=[{"filename": "x.svg", "data_url": "data:image/svg+xml;base64,abc"}],
        )

    with pytest.raises(ValidationError):
        TaskStartRequest(
            prompt="Too many",
            attachments=[{"filename": f"img-{i}.jpg"} for i in range(5)],
        )

    with pytest.raises(ValidationError):
        TaskStartRequest(
            prompt="Wrong scheme",
            attachments=[{"filename": "evil.txt", "data_url": "javascript:alert(1)"}],
        )


def test_api_task_run_start_forwards_attachments_to_gateway_turn(tmp_path) -> None:
    from runtime.platform.process.task_supervisor import TaskSupervisor, TaskSupervisorStore

    captured_params: list[dict[str, Any]] = []

    class _FakeGateway:
        _connections: tuple[Any, ...] = ()
        _active_turn_threads: set[str] = set()

        async def _invoke_turn_start(
            self, params: dict[str, Any], connection: Any
        ) -> dict[str, Any]:
            captured_params.append(params)
            await connection.notify("turn/started", {"turn": {"id": "turn_xray_1"}})
            return {"turn": {"id": "turn_xray_1"}}

    app = FastAPI()
    app.state.realtime_gateway = _FakeGateway()
    supervisor = TaskSupervisor(TaskSupervisorStore(tmp_path / "task_runs.json"))
    app.include_router(create_task_runs_router(supervisor=supervisor, require_auth=False))

    client = TestClient(app)
    res = client.post(
        "/api/task-runs/start",
        json={
            "prompt": "这是哪部电影？",
            "attachments": [
                {
                    "filename": "frame.jpg",
                    "mime_type": "image/jpeg",
                    "data_url": "data:image/jpeg;base64,/9j/4AAQ",
                }
            ],
        },
    )
    assert res.status_code == 202
    assert len(captured_params) == 1
    first_input = captured_params[0]["input"][0]
    assert first_input["attachments"] == [
        {
            "filename": "frame.jpg",
            "mime_type": "image/jpeg",
            "data_url": "data:image/jpeg;base64,/9j/4AAQ",
        }
    ]


def test_task_start_request_validates_and_forwards_automation_target(tmp_path) -> None:
    from runtime.platform.process.task_supervisor import TaskSupervisor, TaskSupervisorStore

    req = TaskStartRequest(
        prompt="在当前标签页比价",
        automationTarget={
            "kind": "browser_tab",
            "id": "tab-42",
            "title": "Example Product",
            "url": "https://example.com/item",
            "app_name": "Chrome",
            "unexpected": "dropped",
        },
    )
    assert req.automation_target == {
        "kind": "browser_tab",
        "source": "browser_relay",
        "id": "tab-42",
        "title": "Example Product",
        "url": "https://example.com/item",
        "app_name": "Chrome",
    }

    with pytest.raises(ValidationError):
        TaskStartRequest(
            prompt="Bad kind",
            automation_target={"kind": "phone", "id": "1", "title": "Phone"},
        )

    with pytest.raises(ValidationError):
        TaskStartRequest(
            prompt="Missing id",
            automation_target={"kind": "desktop_window", "id": "", "title": "Finder"},
        )

    with pytest.raises(ValidationError):
        TaskStartRequest(
            prompt="Disallowed url scheme",
            automation_target={
                "kind": "browser_tab",
                "id": "tab-1",
                "title": "XSS",
                "url": "javascript:alert(1)",
            },
        )

    captured_params: list[dict[str, Any]] = []

    class _FakeGateway:
        _connections: tuple[Any, ...] = ()
        _active_turn_threads: set[str] = set()

        async def _invoke_turn_start(
            self, params: dict[str, Any], connection: Any
        ) -> dict[str, Any]:
            captured_params.append(params)
            await connection.notify("turn/started", {"turn": {"id": "turn_auto_1"}})
            return {"turn": {"id": "turn_auto_1"}}

    app = FastAPI()
    app.state.realtime_gateway = _FakeGateway()
    supervisor = TaskSupervisor(TaskSupervisorStore(tmp_path / "task_runs_auto.json"))
    app.include_router(create_task_runs_router(supervisor=supervisor, require_auth=False))

    client = TestClient(app)
    res = client.post(
        "/api/task-runs/start",
        json={
            "prompt": "填写表单并提交",
            "automation_target": {
                "kind": "desktop_window",
                "source": "computer",
                "id": "win32:1024:88",
                "title": "订单系统",
                "app_name": "ERP",
            },
        },
    )
    assert res.status_code == 202
    assert len(captured_params) == 1
    ctx = captured_params[0]["input"][0]["metadata"]["context"]
    assert ctx["automation_target"] == {
        "kind": "desktop_window",
        "source": "computer",
        "id": "win32:1024:88",
        "title": "订单系统",
        "app_name": "ERP",
    }
