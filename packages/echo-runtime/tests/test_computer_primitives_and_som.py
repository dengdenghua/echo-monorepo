from __future__ import annotations

import io
from pathlib import Path
from types import SimpleNamespace

from fastapi import FastAPI
from fastapi.testclient import TestClient
from PIL import Image

from runtime.execution.suckers import computer_skills, computer_som, computer_uia_skills
from runtime.execution.suckers.computer_use_loop import ModelRouterVisionPlanner
from runtime.sensing.gateway import computer_actions
from runtime.sensing.gateway.computer_router import create_computer_router


class _FakeScrollDragPyAutoGUI:
    def __init__(self) -> None:
        self.scrolled: list[dict] = []
        self.hscrolled: list[dict] = []
        self.moved: list[tuple[int, int]] = []
        self.dragged: list[tuple[int, int, float, str]] = []

    def size(self) -> tuple[int, int]:
        return (2560, 1440)

    def position(self) -> SimpleNamespace:
        return SimpleNamespace(x=120, y=240)

    def scroll(self, clicks: int, **kwargs) -> None:
        self.scrolled.append({"clicks": clicks, **kwargs})

    def hscroll(self, clicks: int, **kwargs) -> None:
        self.hscrolled.append({"clicks": clicks, **kwargs})

    def moveTo(self, x: int = 0, y: int = 0, duration: float = 0.0) -> None:  # noqa: N802
        self.moved.append((x, y))

    def dragTo(self, x: int, y: int, duration: float = 0.0, button: str = "left") -> None:  # noqa: N802
        self.dragged.append((x, y, duration, button))


def test_scroll_drag_and_action_normalization(monkeypatch) -> None:
    fake = _FakeScrollDragPyAutoGUI()
    monkeypatch.setattr(computer_skills, "pyautogui", fake)
    monkeypatch.setattr(computer_skills, "PYAUTOGUI_AVAILABLE", True)

    s_res = computer_skills._mouse_scroll(clicks=-250, x=500, y=600, direction="vertical")
    assert s_res == {"scrolled": -250, "direction": "vertical", "x": 500, "y": 600}
    assert fake.scrolled == [{"clicks": -250, "x": 500, "y": 600}]

    h_res = computer_skills._mouse_scroll(clicks=120, direction="horizontal")
    assert h_res == {"scrolled": 120, "direction": "horizontal", "x": None, "y": None}
    assert fake.hscrolled == [{"clicks": 120}]

    assert "error" in computer_skills._mouse_scroll(clicks=99999)
    assert "error" in computer_skills._mouse_scroll(clicks=10, direction="diagonal")

    d_res = computer_skills._mouse_drag(100, 100, 400, 350, button="left", duration=0.25)
    assert d_res["dragged_to"] == {"x": 400, "y": 350}
    assert fake.moved == [(100, 100)]
    assert fake.dragged == [(400, 350, 0.25, "left")]

    norm_drag = computer_actions._normalize_action(
        {"action": "drag", "start_x": 10, "start_y": 20, "end_x": 300, "end_y": 400}
    )
    assert norm_drag["action"] == "drag"
    assert computer_actions._risk_for(norm_drag)["level"] == "medium"

    norm_focus = computer_actions._normalize_action({"action": "focus_window", "query": "Code"})
    assert norm_focus == {"action": "focus_window", "query": "Code"}
    assert computer_actions._risk_for(norm_focus)["level"] == "medium"


def test_som_grounding_resizes_image_and_rescales_coordinates(tmp_path: Path, monkeypatch) -> None:
    shot = tmp_path / "hi_res.png"
    img = Image.new("RGB", (2560, 1440), color=(30, 40, 50))
    img.save(shot)

    monkeypatch.setattr(
        computer_uia_skills,
        "_computer_uia_tree",
        lambda **_kw: {
            "ok": True,
            "tree": {
                "name": "Root",
                "control_type": "WindowControl",
                "center": {"x": 1280, "y": 720},
                "children": [
                    {
                        "name": "Save",
                        "control_type": "ButtonControl",
                        "center": {"x": 640, "y": 360},
                        "children": [],
                    }
                ],
            },
        },
    )

    prompt, elements = computer_som.build_uia_grounding_prompt()
    assert "[#2] Button 'Save' @(640,360)" in prompt
    assert len(elements) == 2

    png_bytes, sx, sy = computer_som.prepare_vision_screenshot(str(shot), elements, max_edge=1280)
    with Image.open(io.BytesIO(png_bytes)) as resized:
        assert resized.size == (1280, 720)
    assert abs(sx - 2.0) < 0.01
    assert abs(sy - 2.0) < 0.01

    class _StubRouter:
        def call(self, request):
            assert request.images_b64
            assert "[#2] Button 'Save' @(640,360)" in request.messages[1].content
            return SimpleNamespace(text='{"action":"click","x":320,"y":180,"button":"left"}')

    planner = ModelRouterVisionPlanner(router=_StubRouter(), window_enumerator=lambda: [])
    action = planner.next_action(goal="Click Save", screenshot_path=str(shot), history=[])
    assert action["x"] == 640
    assert action["y"] == 360


def test_computer_router_windows_pending_and_emergency_stop(monkeypatch) -> None:
    fake = _FakeScrollDragPyAutoGUI()
    monkeypatch.setattr(computer_skills, "pyautogui", fake)
    monkeypatch.setattr(computer_skills, "PYAUTOGUI_AVAILABLE", True)
    monkeypatch.setattr(
        computer_skills,
        "_list_windows",
        lambda limit=40: {
            "ok": True,
            "count": 1,
            "windows": [
                {
                    "id": "win32:101:202",
                    "title": "Echo AI Preview",
                    "app_name": "Chrome_WidgetWin_1",
                    "frontmost": True,
                }
            ],
        },
    )

    app = FastAPI()
    app.include_router(create_computer_router(require_auth=False))
    client = TestClient(app)

    win_resp = client.get("/api/computer/windows")
    assert win_resp.status_code == 200
    assert win_resp.json()["windows"][0]["title"] == "Echo AI Preview"

    prev = client.post(
        "/api/computer/actions/preview",
        json={"action": "scroll", "clicks": -200, "x": 500, "y": 400},
    )
    assert prev.status_code == 200

    status = client.get("/api/computer/status").json()
    assert status["pending_count"] == 1
    assert len(status["pending_previews"]) == 1
    assert "mouse_scroll" in status["skills"]
    assert "computer_focus_window" in status["skills"]

    stop = client.post("/api/computer/emergency-stop", json={})
    assert stop.status_code == 200
    assert stop.json()["cleared_pending"] == 1
    assert stop.json()["lease"]["held"] is False
    assert client.get("/api/computer/status").json()["pending_count"] == 0


def test_multi_format_grounding_uitars_qwen_and_element_id() -> None:
    elements = [
        {"index": 3, "name": "Submit", "control_type": "Button", "center": {"x": 812, "y": 444}}
    ]
    resolved = computer_som.resolve_element_id_action(
        {"action": "click_element", "element_id": 3, "clicks": 1},
        elements,
    )
    assert resolved == {
        "action": "click",
        "x": 812,
        "y": 444,
        "button": "left",
        "clicks": 1,
        "element_id": 3,
    }

    qwen_box = computer_som.normalize_grounder_action(
        {"action": "click", "box_2d": [100, 200, 300, 400]},
        screen_width=2000,
        screen_height=1000,
    )
    assert qwen_box["x"] == 400
    assert qwen_box["y"] == 300

    norm_pt = computer_som.normalize_grounder_action(
        {"action": "click", "point": [500, 250], "coord_space": "normalized_1000"},
        screen_width=1920,
        screen_height=1080,
    )
    assert norm_pt["x"] == 960
    assert norm_pt["y"] == 270

    uitars_click = computer_som.parse_uitars_action_text(
        "left_double(start_box='(500,500)')",
        screen_width=1920,
        screen_height=1080,
    )
    assert uitars_click == {"action": "click", "x": 960, "y": 540, "button": "left", "clicks": 2}

    uitars_drag = computer_som.parse_uitars_action_text(
        "drag(start_box='(100,200)', end_box='(400,600)')",
        screen_width=1000,
        screen_height=1000,
    )
    assert uitars_drag == {
        "action": "drag",
        "start_x": 100,
        "start_y": 200,
        "end_x": 400,
        "end_y": 600,
    }

    assert computer_som.parse_uitars_action_text(
        "call_user()", screen_width=1000, screen_height=1000
    ) == {
        "action": "ask_user",
        "reason": "UI-TARS requested human takeover",
    }


def test_loop_ask_user_takeover_stuck_detection_and_local_planner(
    tmp_path: Path, monkeypatch
) -> None:
    from runtime.execution.suckers import computer_use_loop as loop

    fake = _FakeScrollDragPyAutoGUI()
    monkeypatch.setattr(computer_skills, "pyautogui", fake)
    monkeypatch.setattr(computer_skills, "PYAUTOGUI_AVAILABLE", True)

    def _static_capture(**kwargs):
        out = Path(kwargs["path"])
        Image.new("RGB", (64, 64), color=(12, 34, 56)).save(out)
        return {"path": str(out)}

    takeover_res = loop._run_computer_use_loop(
        "sign in",
        loop.MockVisionPlanner(actions=[{"action": "ask_user", "reason": "needs 2FA code"}]),
        screenshot_dir=str(tmp_path / "takeover"),
        sandbox_dir=str(tmp_path),
        max_iterations=4,
        wait_between_ms=0,
        stop_on_error=False,
        capture_screen=_static_capture,
    )
    assert takeover_res["status"] == "needs_user_takeover"
    assert "2FA" in takeover_res["reason"]

    stuck_res = loop._run_computer_use_loop(
        "keep clicking static screen",
        loop.MockVisionPlanner(
            actions=[
                {"action": "scroll", "clicks": -100},
                {"action": "scroll", "clicks": -100},
                {"action": "scroll", "clicks": -100},
                {"action": "scroll", "clicks": -100},
            ]
        ),
        screenshot_dir=str(tmp_path / "stuck"),
        sandbox_dir=str(tmp_path),
        max_iterations=6,
        wait_between_ms=0,
        stop_on_error=False,
        capture_screen=_static_capture,
    )
    assert stuck_res["status"] == "stuck"
    assert stuck_res["iterations"] == 3

    monkeypatch.setattr(computer_actions, "_uia_actions_for_goal", lambda _g: [])
    monkeypatch.setattr(computer_actions, "_macos_actions_for_goal", lambda _g: [])
    assert computer_actions._plan_actions("点击 (320, 480)")[0]["x"] == 320
    assert computer_actions._plan_actions("向下滚动")[0]["action"] == "scroll"
    assert computer_actions._plan_actions("切换窗口 Echo")[0] == {
        "action": "focus_window",
        "query": "Echo",
    }
    assert computer_actions._plan_actions("输入 hello world")[0]["text"] == "hello world"
