"""Tests for Computer Use V2 Codex-parity upgrades."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from fastapi import FastAPI
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw

from runtime.evals.computer_use_eval import run_computer_use_benchmark
from runtime.execution.misc.desktop_intent import recommend_execution_tier
from runtime.execution.suckers import computer_som, desktop_grounding
from runtime.execution.suckers.computer_use_loop import (
    MockVisionPlanner,
    _run_computer_use_loop,
)
from runtime.execution.suckers.computer_use_record import loop_result_to_trajectory
from runtime.sensing.gateway.computer_router import create_computer_router


def _make_png(
    path: Path,
    *,
    width: int = 1280,
    height: int = 720,
    box: tuple[int, int, int, int] | None = None,
    color: tuple[int, int, int] = (56, 189, 248),
) -> Path:
    img = Image.new("RGB", (width, height), (20, 24, 32))
    if box is not None:
        draw = ImageDraw.Draw(img)
        draw.rectangle(list(box), fill=color)
    img.save(path, format="PNG")
    return path


def test_recommend_execution_tier_classifies_all_four_tiers():
    assert recommend_execution_tier("Run git status and pytest backend tests")["tier"] == "cli_api"
    assert recommend_execution_tier("请帮我重构 python 脚本并运行单元测试")["tier"] == "cli_api"
    assert (
        recommend_execution_tier("Open https://console.example.com in Chrome browser and login")[
            "tier"
        ]
        == "browser_cdp"
    )
    assert recommend_execution_tier("打开浏览器并填写网页表单")["tier"] == "browser_cdp"
    assert (
        recommend_execution_tier("Click tiny unlabeled Canvas icon in Figma design")["tier"]
        == "vision_zoom_gui"
    )
    assert recommend_execution_tier("在画布里缩放点击小图标")["tier"] == "vision_zoom_gui"
    assert recommend_execution_tier("打开 Windows 记事本并切换主题")["tier"] == "uia_structured"


def test_windows_grounding_formats_win32_windows(monkeypatch):
    monkeypatch.setattr(desktop_grounding.sys, "platform", "win32")
    import runtime.execution.suckers.computer_windows as cw

    monkeypatch.setattr(
        cw,
        "list_desktop_windows",
        lambda limit=25: [
            {
                "title": "Echo Automation - Notepad",
                "app_name": "Notepad",
                "rect": [100, 120, 900, 720],
                "frontmost": True,
                "minimized": False,
            },
            {
                "title": "Tiny",
                "app_name": "Indicator",
                "rect": [0, 0, 10, 10],
                "frontmost": False,
                "minimized": False,
            },
            {
                "title": "Hidden Minimized",
                "app_name": "Chrome",
                "rect": [10, 10, 800, 600],
                "frontmost": False,
                "minimized": True,
            },
        ],
    )
    out = desktop_grounding.window_grounding(max_windows=10)
    assert "[FRONTMOST] Notepad: Echo Automation - Notepad @ (100,120) 800x600" in out
    assert "Hidden Minimized" not in out
    assert "Tiny" not in out


def test_zoom_crop_and_screen_mapping_precision(tmp_path):
    shot = _make_png(tmp_path / "screen.png", box=(807, 413, 817, 423))
    zoom_path = tmp_path / "zoom.png"
    meta = computer_som.crop_zoom_screenshot(
        str(shot),
        center_x=790,
        center_y=405,
        box_size=320,
        scale=2.0,
        output_path=str(zoom_path),
    )
    assert meta["ok"] is True
    assert zoom_path.is_file()
    left, top, right, bottom = meta["crop_box"]
    assert right - left == 320 and bottom - top == 320

    # Target (812, 418) inside zoom image:
    zx = (812 - left) * 2.0
    zy = (418 - top) * 2.0
    rx, ry = computer_som.map_zoom_to_screen(zx, zy, meta)
    assert abs(rx - 812) <= 1
    assert abs(ry - 418) <= 1


def test_zoom_crop_clamps_near_screen_edges(tmp_path):
    shot = _make_png(tmp_path / "edge.png", width=800, height=600)
    meta = computer_som.crop_zoom_screenshot(
        str(shot), center_x=10, center_y=15, box_size=200, scale=2.0
    )
    assert meta["ok"] is True
    assert meta["crop_box"] == [0, 0, 200, 200]
    rx, ry = computer_som.map_zoom_to_screen(-50, 999, meta)
    assert rx == 0 and ry == 199


def test_screenshot_diff_ratio_detects_small_roi_change(tmp_path):
    a = _make_png(tmp_path / "a.png")
    b = _make_png(tmp_path / "b.png")
    c = _make_png(tmp_path / "c.png", box=(390, 290, 414, 314), color=(34, 197, 94))

    same = computer_som.screenshot_diff_ratio(str(a), str(b), roi_center=(400, 300))
    assert same["changed"] is False
    assert same["method"] == "pil"
    assert same["roi_diff_ratio"] == 0.0

    small_change = computer_som.screenshot_diff_ratio(
        str(b), str(c), roi_center=(400, 300), roi_radius=80
    )
    assert small_change["changed"] is True
    assert (small_change["roi_diff_ratio"] or 0.0) > 0.01


def test_normalize_grounder_action_normalizes_batch_and_zoom():
    raw = {
        "action": "batch",
        "steps": [
            {"action": "click", "coord_space": "normalized_1000", "x": 500, "y": 500},
            {"action": "zoom_click", "coord_space": "normalized_1000", "x": 250, "y": 750},
            {"action": "type", "text": "hello"},
        ],
    }
    norm = computer_som.normalize_grounder_action(raw, screen_width=1000, screen_height=800)
    assert norm["action"] == "batch"
    assert norm["steps"][0]["x"] == 500 and norm["steps"][0]["y"] == 400
    assert norm["steps"][1]["action"] == "zoom_click"
    assert norm["steps"][1]["x"] == 250 and norm["steps"][1]["y"] == 600


def test_loop_batch_action_executes_chunk_in_single_turn(tmp_path):
    idx = 0

    def capture(path: str, **_kw: Any) -> dict[str, Any]:
        nonlocal idx
        p = _make_png(tmp_path / f"cap_{idx}.png", box=(50 + idx * 30, 50, 120 + idx * 30, 90))
        idx += 1
        return {"path": str(p)}

    dispatched: list[dict[str, Any]] = []

    def dispatch(action: dict[str, Any]) -> dict[str, Any]:
        dispatched.append(dict(action))
        if action["action"] == "key" and action["keys"] == ["enter"]:
            (tmp_path / "submitted.txt").write_text(dispatched[-2]["text"])
        return {"ok": True}

    planner = MockVisionPlanner(
        actions=[
            {
                "action": "batch",
                "steps": [
                    {"action": "click", "x": 100, "y": 200},
                    {"action": "key", "keys": ["ctrl", "a"]},
                    {"action": "type", "text": "test-value"},
                    {"action": "key", "keys": ["enter"]},
                ],
            },
            {"action": "done", "summary": "completed via batch"},
        ]
    )
    res = _run_computer_use_loop(
        "Fill input in 1 turn",
        planner,
        screenshot_dir=str(tmp_path / "shots"),
        sandbox_dir=str(tmp_path),
        expected={"kind": "file", "path": "submitted.txt"},
        max_iterations=5,
        wait_between_ms=0,
        stop_on_error=True,
        capture_screen=capture,
        dispatch_action=dispatch,
    )
    assert res["status"] == "success"
    assert res["iterations"] == 2
    assert len(dispatched) == 4
    assert [d["action"] for d in dispatched] == ["click", "key", "type", "key"]


def test_loop_zoom_click_and_visual_diff_self_recovery(tmp_path):
    same0 = _make_png(tmp_path / "f0.png")
    same1 = _make_png(tmp_path / "f1.png")
    changed2 = _make_png(tmp_path / "f2.png", box=(600, 400, 624, 424), color=(34, 197, 94))
    frames = [same0, same1, changed2]
    f_idx = 0

    def capture(path: str, **_kw: Any) -> dict[str, Any]:
        nonlocal f_idx
        chosen = frames[min(f_idx, len(frames) - 1)]
        f_idx += 1
        return {"path": str(chosen)}

    dispatched: list[dict[str, Any]] = []

    def dispatch(action: dict[str, Any]) -> dict[str, Any]:
        dispatched.append(dict(action))
        if (action.get("x"), action.get("y")) == (612, 412):
            (tmp_path / "zoomed.txt").write_text("hit")
        return {"ok": True}

    saw_no_change = False

    class ZoomAdaptivePlanner:
        def __init__(self) -> None:
            self.calls = 0

        def next_action(
            self, *, goal: str, screenshot_path: str, history: list[dict[str, Any]]
        ) -> dict[str, Any]:
            nonlocal saw_no_change
            self.calls += 1
            if goal.startswith("[ZOOM"):
                # Click middle-right of zoomed patch -> native ~ (612, 412)
                assert Path(screenshot_path).is_file()
                return {"action": "click", "x": 344, "y": 344}
            if self.calls == 1:
                return {"action": "click", "x": 610, "y": 410}
            if history and "[NO_VISUAL_CHANGE" in str(history[-1].get("result_summary", "")):
                saw_no_change = True
                return {"action": "zoom_click", "x": 600, "y": 400, "box_size": 320, "scale": 2.0}
            return {"action": "done", "summary": "zoom recovery succeeded"}

    res = _run_computer_use_loop(
        "Click unlabeled tiny button",
        ZoomAdaptivePlanner(),
        screenshot_dir=str(tmp_path / "zoom_loop"),
        sandbox_dir=str(tmp_path),
        expected={"kind": "file", "path": "zoomed.txt"},
        max_iterations=5,
        wait_between_ms=0,
        stop_on_error=True,
        capture_screen=capture,
        dispatch_action=dispatch,
    )
    assert res["status"] == "success"
    assert saw_no_change is True
    assert len(dispatched) == 2
    assert dispatched[1]["action"] == "click"

    # Dual-Helix trajectory recording flattens batch & maps zoom_click
    traj = loop_result_to_trajectory(res)
    assert traj is not None
    assert [str(s.action.sucker_id) for s in traj.steps] == ["mouse_click", "mouse_click"]


def test_computer_use_v2_benchmark_and_router_endpoints(monkeypatch):
    from runtime.evals import computer_use_eval as bench

    monkeypatch.setattr(bench, "window_grounding", lambda: "")
    monkeypatch.setattr(bench, "combined_desktop_grounding", lambda: "")
    report = run_computer_use_benchmark()
    assert report["schema"] == "echo.computer_use_v2_benchmark.v2"
    assert report["passed"] == 7 and report["total"] == 8
    assert report["grade"] == "incomplete"
    assert report["skipped"] == 1 and report["v2_score"] < 100
    assert "v1_score" not in report and "delta" not in report
    assert report["metrics"] == {
        "negative_trials": 5,
        "false_successes": 0,
        "correct_rejections": 5,
    }

    app = FastAPI()
    app.include_router(create_computer_router())
    client = TestClient(app)

    res_get = client.get("/api/computer/v2/benchmark")
    assert res_get.status_code == 200
    assert res_get.json()["passed"] == res_get.json()["total"] == 7
    assert {s["scope"] for s in res_get.json()["scenarios"]} == {"component"}
    assert res_get.json()["browser"] is None

    res_run = client.post("/api/computer/v2/benchmark/run", json={})
    assert res_run.status_code == 200
    assert res_run.json()["grade"] == "complete"
    host = client.post("/api/computer/v2/benchmark/run", json={"mode": "desktop"})
    assert host.json()["scenarios"][-1]["status"] == "skipped"
    assert client.post("/api/computer/v2/benchmark/run", json={"mode": "other"}).status_code == 422

    res_route = client.post(
        "/api/computer/v2/route-preview",
        json={"goal": "Run pytest backend suite"},
    )
    assert res_route.status_code == 200
    assert res_route.json()["tier"] == "cli_api"


def test_window_probe_requires_actual_windows_and_controls_and_keeps_labels_private(monkeypatch):
    from runtime.evals import computer_use_eval as bench

    windows = "- example: private @ (10,20) 300x200"
    monkeypatch.setattr(bench, "window_grounding", lambda: windows)
    monkeypatch.setattr(bench, "combined_desktop_grounding", lambda: windows)
    assert bench._scenario_cross_platform_grounding()[0] is None
    monkeypatch.setattr(
        bench, "combined_desktop_grounding", lambda: windows + "\n- Button 'private' @ (50,22)"
    )
    ok, detail = bench._scenario_cross_platform_grounding()
    assert ok and "private" not in detail


def test_disabled_browser_never_launches_diagnostics(monkeypatch):
    from types import SimpleNamespace

    from runtime.evals import browser_task_eval

    called = []
    monkeypatch.setattr(browser_task_eval, "run_browser_trials", lambda **_: called.append(True))
    app = FastAPI()
    app.state.plugin_hub = SimpleNamespace(get_plugin=lambda name: None)
    app.include_router(create_computer_router())
    response = TestClient(app).post("/api/computer/v2/benchmark/run", json={"mode": "browser"})
    assert response.status_code == 503
    assert not called
