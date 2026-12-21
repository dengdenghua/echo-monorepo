"""A correction belongs to the run the user saw when giving the instruction."""

from pathlib import Path
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.execution.suckers.computer_steering import SteeringHub
from runtime.execution.suckers.computer_takeover_guard import HumanTakeoverGuard
from runtime.execution.suckers.computer_use_loop import MockVisionPlanner, _run_computer_use_loop
from runtime.sensing.gateway import _computer_v2_routes
from runtime.sensing.gateway.computer_router import create_computer_router

_ROOT = "/api/computer/v2/copilot"


def test_stale_id_never_redirected_even_when_previous_run_becomes_active_again() -> None:
    hub = SteeringHub()
    hub.register_run("first", goal="same")
    hub.register_run("second", goal="same")
    assert hub.push_steering("one", run_id="first")["run_id"] == "first"
    assert hub.push_steering("two")["run_id"] == "second"
    assert hub.drain_steering("second") == ["two"]
    hub.unregister_run("second")
    assert hub.snapshot()["active_run"]["run_id"] == "first"
    for retired in ("", "unknown", "second"):
        for text in ("wrong", "暂停"):
            reply = hub.push_steering(text, run_id=retired)
            assert not reply["accepted"] and reply["reason"] == "stale_run"
        stop = hub.request_takeover(run_id=retired)
        assert not stop["ok"] and not stop["active"] and stop["reason"] == "stale_run"
    assert hub.is_takeover_requested("first") == (False, "")
    assert hub.drain_steering("first") == ["one"]


@pytest.mark.parametrize(
    "phrase", ["停下。", " 暂停！ ", "我自己来。", "Stop!", "Halt. ", "cancel"]
)
def test_stop_wins_over_queued_or_late_corrections(phrase: str) -> None:
    hub = SteeringHub()
    hub.register_run("a", goal="review")
    for instruction in ("stop at page 2", "暂停后给我看", "add a table"):
        assert not hub.push_steering(instruction)["takeover_triggered"]
    assert hub.snapshot()["active_run"]["queued_steering"] == 3
    assert hub.push_steering(phrase, run_id="a", source="voice")["takeover_triggered"]
    assert hub.drain_steering("a") == []
    assert hub.push_steering("late", run_id="a")["reason"] == "stopping"
    assert hub.request_takeover("another reason")["reason"] == "live_stop:voice"
    assert hub.is_takeover_requested("a") == (True, "live_stop:voice")
    assert hub.snapshot()["active_run"]["queued_steering"] == 0


def test_copilot_http_only_an_omitted_id_can_target_latest(monkeypatch: pytest.MonkeyPatch) -> None:
    hub = SteeringHub()
    monkeypatch.setattr(_computer_v2_routes, "get_steering_hub", lambda: hub)
    app = FastAPI()
    app.include_router(create_computer_router())
    with TestClient(app) as client:
        hub.register_run("old", goal="first")
        old = client.get(_ROOT + "/status").json()["active_run"]["run_id"]
        hub.unregister_run(old)
        hub.register_run("current", goal="second")
        for path in ("/steer", "/takeover"):
            url = _ROOT + path
            for invalid in (None, "  ", False, 0, [], {}):
                body = {"run_id": invalid, "instruction": "use a table"}
                assert client.post(url, json=body).status_code == 422
            response = client.post(url, json={"run_id": old, "instruction": "wrong"})
            assert response.status_code == 200
            assert response.json()["ok"] is False and response.json()["reason"] == "stale_run"
        for text in (None, False, 10, ["x"], {"text": "stop"}, "", "x" * 501):
            assert client.post(_ROOT + "/steer", json={"instruction": text}).status_code == 422
        assert hub.drain_steering("current") == []
        assert hub.is_takeover_requested("current") == (False, "")
        assert client.post(_ROOT + "/steer", json={"instruction": "one"}).json()["accepted"]
        assert client.post(_ROOT + "/takeover").json()["run_id"] == "current"
        assert hub.is_takeover_requested("current") == (True, "user_requested")
        assert hub.drain_steering("current") == []


@pytest.mark.parametrize("broken", ["start", "stop"])
def test_guard_failure_does_not_leave_a_phantom_run(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, broken: str
) -> None:
    hub = SteeringHub()
    guard = HumanTakeoverGuard()
    calls = []

    def record(phase: str) -> None:
        calls.append(phase)
        assert hub.snapshot()["active_count"] == 1
        if phase == broken:
            raise RuntimeError(phase)

    monkeypatch.setattr(guard, "start", lambda: record("start"))
    monkeypatch.setattr(guard, "stop", lambda: record("stop"))
    with pytest.raises(RuntimeError, match=broken):
        _run_computer_use_loop(
            "review",
            MockVisionPlanner([]),
            screenshot_dir=str(tmp_path),
            sandbox_dir=str(tmp_path),
            max_iterations=0,
            wait_between_ms=0,
            stop_on_error=True,
            steering_hub=hub,
            takeover_guard=guard,
        )
    assert calls == ["start", "stop"]
    assert hub.snapshot() == {"active_count": 0, "active_run": None}


def test_takeover_during_model_inference_prevents_dispatch(tmp_path: Path) -> None:
    hub = SteeringHub()
    pushed = []

    class Interrupt:
        def next_action(self, **_kwargs: Any) -> dict[str, Any]:
            target = hub.snapshot()["active_run"]["run_id"]
            pushed.append(hub.request_takeover("model_pending", run_id=target))
            return {"action": "click_element", "element_id": 1}

    result = _run_computer_use_loop(
        "review",
        Interrupt(),
        screenshot_dir=str(tmp_path),
        sandbox_dir=str(tmp_path),
        max_iterations=1,
        wait_between_ms=0,
        stop_on_error=True,
        steering_hub=hub,
        uia_fast_path=True,
        uia_provider=lambda: (
            "tree",
            [
                {"index": i, "name": name, "control_type": "Button"}
                for i, name in enumerate(("Save", "Print", "Close"), 1)
            ],
        ),
        capture_screen=lambda **_: pytest.fail("unexpected screenshot"),
        dispatch_action=lambda _: pytest.fail("input after stop"),
    )
    assert len(pushed) == 1 and pushed[0]["active"]
    assert result["status"] == "needs_user_takeover"
    assert result["takeover_trigger"] == "model_pending"
    assert hub.snapshot()["active_count"] == 0
