"""Unit tests for multimodal attachment validation and forwarding on /api/task-runs/start."""

from __future__ import annotations

from typing import Any

from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import ValidationError
import pytest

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

        async def _invoke_turn_start(self, params: dict[str, Any], connection: Any) -> dict[str, Any]:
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
