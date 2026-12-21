"""Exercise alternating views through the real desktop planning loop."""

import pytest

from runtime.execution.suckers.computer_navigation import NavigationWatch
from runtime.execution.suckers.computer_use_loop import _run_computer_use_loop


def _click(x):
    return {"action": "click", "x": x, "y": 20}


def _controls(view):
    return [
        {
            "control_type": "Button",
            "name": f"Choice {view} {i}",
            "automation_id": f"k{i}",
            "index": i,
            "center": {"x": i * 10, "y": 20},
            "enabled": True,
        }
        for i in (1, 2, 3)
    ]


@pytest.mark.parametrize("length", [2, 3, 6, 8])
def test_cycle_needs_two_matching_round_trips(length):
    w = NavigationWatch(3)
    for i in range(2 * length):
        assert w.observe((14, 61), _controls(i % length)) == 0
        w.record(_click(10), {})
    assert w.observe((14, 61), _controls(0)) == length
    message = w.reminder(length, _controls(0))
    assert "[#1]" in message and "Choice" not in message
    assert w.repeats(_click(10)) and not w.repeats(_click(20))
    assert w.repeats({"action": "batch", "steps": [{"action": "move", "x": 1, "y": 2}, _click(10)]})
    assert w.repeats({"action": "batch", "steps": [_click(30), _click(10)]})
    assert w.observe((15, 61), _controls(0)) == 0
    assert not w.repeats(_click(10))
    w.clear()
    assert w.observe((14, 61), _controls(0)) == 0


@pytest.mark.parametrize(
    "change",
    [
        "last control",
        "caption",
        "checked",
        "typing",
        "error",
        "direction",
        "batch",
        "window",
        "constant",
        "disabled",
    ],
)
def test_repeated_actions_do_not_mean_repeated_state(change):
    w = NavigationWatch(3)
    for i in range(7):
        idx = i % 2
        controls = _controls(0 if change == "constant" else idx)
        controls += [{"name": "filler"}] * 62 + [{"name": "tail"}]
        if change == "last control":
            controls[-1]["name"] = str(i)
        if change == "checked":
            controls[1]["checked"] = i // 2
        if change == "caption":
            controls[0]["name"] = "a" * 100 + str(i)
        if change == "disabled":
            controls[0]["enabled"] = bool(i // 2 % 2)
        handle = 15 + i if change == "window" else 15
        assert not w.observe((handle, 61), controls)
        action = _click(10)
        if change == "typing" and idx:
            action = {"action": "type", "text": "private"}
        if change == "batch" and idx:
            action = {"action": "batch", "steps": [_click(10), _click(10)]}
        if change == "direction":
            action = {"action": "scroll", "clicks": i + 1, "direction": "vertical"}
        w.record(action, {"error": "example"} if change == "error" and idx else {})
        assert "private" not in repr(vars(w)) and "Choice" not in repr(vars(w))


@pytest.mark.parametrize("uia", [False, True])
@pytest.mark.parametrize(
    "mode",
    [
        "recover",
        "repeat",
        "batch",
        "stop",
        "disabled",
        "ready",
        "cancel",
        "vision",
        "zoom",
        "batch_tail",
    ],
)
def test_plan_from_fresh_state_or_stop_without_a_third_attempt(tmp_path, monkeypatch, uia, mode):
    from PIL import Image

    from runtime.execution.suckers import computer_use_loop as loop

    monkeypatch.setattr(loop, "_emit_action_overlay", lambda *args, **kwargs: ("", None))
    events = []
    notes = []
    cancelled = False
    target = tmp_path / "answer.txt"

    def controls():
        return "menu", _controls(len(events) % 2)

    def capture(path, **kw):
        assert not uia or mode in ("vision", "zoom")
        with Image.new("RGB", (100, 90), "white" if len(events) % 2 else "black") as im:
            im.save(path)
        return {"path": path}

    def dispatch(a):
        events.append(a["x"])
        if a["x"] == 30 or mode == "ready" and len(events) == 4:
            target.write_text("checked", encoding="utf-8")
        return {"ok": True}

    class Planner:
        supports_uia_fast_path = True

        def next_action(self, *, history, **kw):
            nonlocal cancelled
            if kw.get("goal", "").startswith("[ZOOM "):
                # A different coarse location, refined to the blocked target.
                return {"action": "click", "x": 20, "y": 40}
            msg = history[-1].get("result_summary", "") if history else ""
            if "[REPEATED_ROUTE]" in msg:
                notes.append(msg)
                if mode == "cancel":
                    cancelled = True
                if mode in ("vision", "zoom") and uia and len(notes) == 1:
                    return {"action": "need_vision"}
                if mode == "recover":
                    return _click(30)
                if mode == "stop":
                    return {"action": "ask_user", "reason": "choose a different route"}
                if mode == "zoom":
                    return {"action": "zoom_click", "x": 41, "y": 35}
                if mode == "batch_tail":
                    return {"action": "batch", "steps": [_click(30), _click(10)]}
                if mode == "batch":
                    return {"action": "batch", "steps": [_click(10), _click(20)]}
            if events and events[-1] == 30:
                return {"action": "done"}
            return _click(10 if len(events) % 2 == 0 else 20)

    result = _run_computer_use_loop(
        "Save answer.txt",
        Planner(),
        max_iterations=7,
        wait_between_ms=0,
        stop_on_error=True,
        max_stuck_repeats=0 if mode == "disabled" else 3,
        verification_timeout_ms=110,
        sandbox_dir=str(tmp_path),
        screenshot_dir=str(tmp_path / "screens"),
        dispatch_action=dispatch,
        capture_screen=capture,
        uia_fast_path=uia,
        uia_provider=controls,
        expected={"kind": "file", "path": "answer.txt", "required_text": ["checked"]},
        cancellation_check=lambda: cancelled,
    )
    if mode == "disabled":
        assert not notes and events == [10, 20, 10, 20, 10, 20, 10]
        return
    fallback = uia and mode in ("vision", "zoom")
    assert len(notes) == (2 if fallback else 1) and result["navigation_cycles"] == 1
    if uia:
        assert all("[#1]" in msg for msg in notes)
        assert result["vision_steps"] == int(fallback)
    assert "REPEATED_ROUTE" not in str(result)
    assert events == [10, 20, 10, 20] + ([30] if mode == "recover" else [])
    if mode in ("recover", "ready"):
        assert result["ok"] and result["verification"]["verified"]
    elif mode == "stop":
        assert result["status"] == "needs_user_takeover"
    elif mode == "cancel":
        assert result["status"] == "cancelled"
    else:
        assert not result["ok"] and result["status"] == "stuck" and result["duplicate_prevented"]
        assert len(result["actions_taken"]) == 4
