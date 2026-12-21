"""Tests for the low-cost, privacy-first Skydive-class desktop co-pilot pillars."""

from __future__ import annotations

import io
from pathlib import Path
from typing import Any

from fastapi import FastAPI
from fastapi.testclient import TestClient
from PIL import Image

from runtime.execution.suckers import computer_use_loop
from runtime.execution.suckers.computer_privacy_mask import (
    apply_privacy_blackout,
    detect_sensitive_regions,
)
from runtime.execution.suckers.computer_steering import SteeringHub
from runtime.execution.suckers.computer_takeover_guard import HumanTakeoverGuard
from runtime.execution.suckers.computer_use_fast_path import should_use_uia_fast_path
from runtime.execution.suckers.computer_use_loop import (
    ModelRouterVisionPlanner,
    _run_computer_use_loop,
)
from runtime.sensing.gateway.computer_router import create_computer_router
from runtime.sensing.model_router import MockModelRouter


def _sample_uia_elements() -> list[dict[str, Any]]:
    return [
        {
            "index": 1,
            "name": "Save",
            "automation_id": "btn_save",
            "enabled": True,
            "control_type": "Button",
            "center": {"x": 120, "y": 40},
            "rect": {"left": 90, "top": 25, "right": 150, "bottom": 55},
        },
        {
            "index": 2,
            "name": "Export CSV",
            "automation_id": "btn_export",
            "enabled": True,
            "control_type": "Button",
            "center": {"x": 220, "y": 40},
            "rect": {"left": 180, "top": 25, "right": 260, "bottom": 55},
        },
        {
            "index": 3,
            "name": "Close",
            "automation_id": "btn_close",
            "enabled": True,
            "control_type": "Button",
            "center": {"x": 320, "y": 40},
            "rect": {"left": 290, "top": 25, "right": 350, "bottom": 55},
        },
    ]


def _make_png(
    width: int = 200, height: int = 120, color: tuple[int, int, int] = (240, 240, 240)
) -> bytes:
    img = Image.new("RGB", (width, height), color)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def test_uia_fast_path_decision_and_zero_screenshot_execution(tmp_path: Path) -> None:
    elements = _sample_uia_elements()
    assert should_use_uia_fast_path("点击 Windows 设置中的保存按钮", elements) == (
        True,
        "uia_text_only",
    )
    assert should_use_uia_fast_path("点击画布上的小图标", elements) == (
        False,
        "tier_requires_vision",
    )
    assert should_use_uia_fast_path("打开应用", elements[:1]) == (False, "uia_tree_sparse")

    calls: list[Any] = []

    class _SeqRouter(MockModelRouter):
        def call(self, request):
            calls.append(request)
            idx = len(calls)
            if idx == 1:
                text = '{"action":"click_element","element_id":2,"intent":"点击导出"}'
            else:
                text = '{"action":"done","summary":"已点击导出"}'
            from runtime.sensing.model_router import ModelResponse

            return ModelResponse(text=text, model=request.model)

    captures = 0

    def capture(**_kw: Any) -> dict[str, Any]:
        nonlocal captures
        captures += 1
        return {"error": "should_not_capture"}

    out_file = tmp_path / "exported.txt"
    dispatched: list[dict[str, Any]] = []

    def dispatch(action: dict[str, Any]) -> dict[str, Any]:
        dispatched.append(action)
        out_file.write_text("ok", encoding="utf-8")
        return {"ok": True}

    uia_state = [elements]

    def uia_provider() -> tuple[str, list[dict[str, Any]]]:
        cur = uia_state[0]
        return ("[#2] Button 'Export CSV' @(220,40)", cur)

    planner = ModelRouterVisionPlanner(
        router=_SeqRouter(), model="fast-text", window_enumerator=lambda: []
    )

    def on_dispatch(action: dict[str, Any]) -> dict[str, Any]:
        res = dispatch(action)
        # Mutate UIA state after the first click so step 2 sees the updated tree.
        uia_state[0] = [
            *elements,
            {
                "index": 4,
                "name": "Done",
                "automation_id": "done_badge",
                "enabled": True,
                "control_type": "Text",
                "center": {"x": 40, "y": 80},
            },
        ]
        return res

    res = _run_computer_use_loop(
        "点击导出按钮",
        planner,
        screenshot_dir=str(tmp_path),
        sandbox_dir=str(tmp_path),
        max_iterations=3,
        wait_between_ms=0,
        stop_on_error=True,
        capture_screen=capture,
        dispatch_action=on_dispatch,
        expected={"kind": "file", "path": "exported.txt"},
        uia_provider=uia_provider,
    )

    assert res["status"] == "success"
    assert captures == 0
    assert res["uia_fast_steps"] == 2
    assert res["vision_steps"] == 0
    assert all(req.images_b64 == [] for req in calls)
    assert dispatched and dispatched[0]["action"] == "click"
    assert (dispatched[0]["x"], dispatched[0]["y"]) == (220, 40)
    assert dispatched[0]["element_id"] == 2


def test_uia_need_vision_escalates_to_screenshot_and_masks_sensitive_windows(
    tmp_path: Path,
) -> None:
    shot_path = tmp_path / "screen.png"
    shot_path.write_bytes(_make_png(200, 120, color=(200, 210, 220)))

    calls: list[Any] = []

    class _EscalateRouter(MockModelRouter):
        def call(self, request):
            calls.append(request)
            from runtime.sensing.model_router import ModelResponse

            if len(calls) == 1:
                return ModelResponse(
                    text='{"action":"need_vision","reason":"need visual icon"}', model=request.model
                )
            if len(calls) == 2:
                return ModelResponse(text='{"action":"click","x":180,"y":100}', model=request.model)
            return ModelResponse(text='{"action":"done","summary":"ok"}', model=request.model)

    windows = [
        {"title": "1Password - Vault", "process": "1password.exe", "rect": (10, 10, 90, 60)},
        {"title": "WeChat", "process": "wechat.exe", "rect": (100, 10, 150, 60)},
    ]
    planner = ModelRouterVisionPlanner(
        router=_EscalateRouter(),
        model="vision-model",
        window_enumerator=lambda: windows,
    )
    out_file = tmp_path / "done.txt"

    def dispatch(_a: dict[str, Any]) -> dict[str, Any]:
        out_file.write_text("ok", encoding="utf-8")
        return {"ok": True}

    res = _run_computer_use_loop(
        "点击目标图标",
        planner,
        screenshot_dir=str(tmp_path),
        sandbox_dir=str(tmp_path),
        max_iterations=3,
        wait_between_ms=0,
        stop_on_error=True,
        capture_screen=lambda **_kw: {"path": str(shot_path)},
        dispatch_action=dispatch,
        expected={"kind": "file", "path": "done.txt"},
        uia_provider=lambda: ("tree", _sample_uia_elements()),
    )

    assert res["status"] == "success"
    assert res["vision_steps"] >= 1
    assert res["redacted_regions"] >= 2
    assert calls[0].images_b64 == []
    assert len(calls[1].images_b64) == 1


def test_privacy_blackout_always_hides_vaults_and_paints_pixels() -> None:
    windows = [
        {"title": "1Password", "process": "1password.exe", "rect": (10, 10, 80, 60)},
        {"title": "微信聊天", "process": "wechat.exe", "rect": (100, 10, 160, 60)},
        {"title": "Notepad", "process": "notepad.exe", "rect": (10, 70, 180, 110)},
    ]
    regions = detect_sensitive_regions(
        windows,
        goal="在1Password和微信里查看消息",
        password_rects=[(15, 75, 45, 95)],
    )
    # Vault and explicit password rects are ALWAYS redacted even if named in goal;
    # WeChat is skipped when user explicitly asks to act inside WeChat.
    reasons = {r["reason"] for r in regions}
    assert "sensitive_vault" in reasons
    assert "password_field" in reasons
    assert not any("微信" in r for r in reasons)

    raw = _make_png(200, 120, color=(230, 230, 230))
    masked, count = apply_privacy_blackout(raw, regions, screen_size=(200, 120))
    assert count == 2
    with Image.open(io.BytesIO(masked)) as img:
        # Inside 1Password blackout box -> solid dark fill
        assert img.getpixel((40, 30)) == (11, 15, 25)
        # Outside any redacted box -> untouched
        assert img.getpixel((190, 115)) == (230, 230, 230)


def test_human_takeover_guard_detects_mouse_override_and_double_escape(tmp_path: Path) -> None:
    cursor = [100, 100]
    now = [0.0]
    esc = [False]

    guard = HumanTakeoverGuard(
        mouse_threshold_px=30,
        double_escape_window_s=0.6,
        cursor_reader=lambda: (cursor[0], cursor[1]),
        escape_reader=lambda: esc[0],
        clock=lambda: now[0],
    )
    assert guard.check() is None
    # Paused agent motion must never self-trigger.
    guard.pause_mouse_tracking()
    cursor[0] = 500
    assert guard.check() is None
    guard.note_agent_cursor(500, 100)
    guard.resume_mouse_tracking(sync_cursor=True)
    assert guard.check() is None

    # Uncommanded physical movement >= 30px triggers immediate override.
    cursor[0] = 560
    assert guard.check() == "user_mouse_override"
    assert guard.is_triggered is True

    # Verify double-Escape detection within window (ignores single or slow presses).
    esc_guard = HumanTakeoverGuard(
        cursor_reader=lambda: (0, 0),
        escape_reader=lambda: esc[0],
        clock=lambda: now[0],
    )
    now[0] = 1.0
    esc[0] = True
    assert esc_guard.check() is None  # first press down
    esc[0] = False
    now[0] = 1.1
    assert esc_guard.check() is None  # released
    now[0] = 2.0  # outside 0.65s window
    esc[0] = True
    assert esc_guard.check() is None  # reset timer
    esc[0] = False
    now[0] = 2.1
    esc_guard.check()
    now[0] = 2.35  # second press within window
    esc[0] = True
    assert esc_guard.check() == "user_double_escape"

    # Aborts _run_computer_use_loop mid-batch immediately when triggered between steps.
    step_calls: list[dict[str, Any]] = []
    loop_cursor = [100, 100]
    post_step_reads = [0]

    def scripted_cursor() -> tuple[int, int]:
        if step_calls:
            post_step_reads[0] += 1
            # Read #1 after step 1 is guard.resume_mouse_tracking(sync_cursor=True) at (100,100);
            # Read #2 is the human mouse override check before step 2.
            if post_step_reads[0] >= 2:
                loop_cursor[0] = 300
        return loop_cursor[0], loop_cursor[1]

    loop_guard = HumanTakeoverGuard(
        mouse_threshold_px=25,
        cursor_reader=scripted_cursor,
        escape_reader=lambda: False,
    )

    class _BatchPlanner:
        def next_action(self, **_kw: Any) -> dict[str, Any]:
            return {
                "action": "batch",
                "steps": [
                    {"action": "click", "x": 100, "y": 100},
                    {"action": "click", "x": 110, "y": 110},
                ],
            }

    def fake_dispatch(action: dict[str, Any]) -> dict[str, Any]:
        step_calls.append(action)
        return {"ok": True}

    res = _run_computer_use_loop(
        "batch run",
        _BatchPlanner(),
        screenshot_dir=str(tmp_path),
        sandbox_dir=str(tmp_path),
        max_iterations=2,
        wait_between_ms=0,
        stop_on_error=False,
        dispatch_action=fake_dispatch,
        uia_fast_path=True,
        uia_provider=lambda: ("tree", _sample_uia_elements()),
        takeover_guard=loop_guard,
    )
    assert res["status"] == "needs_user_takeover"
    assert res["takeover_trigger"] == "user_mouse_override"
    assert len(step_calls) == 1


def test_steering_barge_in_guide_only_and_copilot_routes(tmp_path: Path, monkeypatch) -> None:
    hub = SteeringHub()
    goals_seen: list[str] = []

    class _SteerablePlanner:
        def next_action(self, *, goal: str, **_kw: Any) -> dict[str, Any]:
            goals_seen.append(goal)
            if len(goals_seen) == 1:
                hub.push_steering("改点第3个关闭按钮", source="voice")
                return {"action": "click_element", "element_id": 1, "intent": "点击保存"}
            return {"action": "click_element", "element_id": 3, "intent": "关闭弹窗"}

    out_file = tmp_path / "guided.txt"

    # Guide-only mode emits visual highlight and stops cleanly without dispatching input.
    dispatched: list[Any] = []
    published: list[tuple[str, str, dict[str, Any]]] = []

    def record_overlay(kind, phase, **kw):
        published.append((kind, phase, kw))
        return True

    def record_dispatch(action):
        dispatched.append(action)
        return {}

    monkeypatch.setattr(
        computer_use_loop,
        "publish_intent_overlay",
        record_overlay,
    )

    guide_res = _run_computer_use_loop(
        "指引我点关闭",
        _SteerablePlanner(),
        screenshot_dir=str(tmp_path),
        sandbox_dir=str(tmp_path),
        max_iterations=3,
        wait_between_ms=0,
        stop_on_error=True,
        dispatch_action=record_dispatch,
        guide_only=True,
        uia_fast_path=True,
        uia_provider=lambda: ("tree", _sample_uia_elements()),
        steering_hub=hub,
    )
    assert guide_res["status"] == "guided"
    assert guide_res["ok"] is True
    assert dispatched == []
    assert published and published[0][0] == "guide"
    # Mid-inference steering discards the stale "点击保存" action and replans before highlighting.
    assert guide_res["guide_target"]["intent"] == "关闭弹窗"
    assert guide_res["steering_applied"] == ["改点第3个关闭按钮"]

    # Non-guide live barge-in steering injects into step 2 goal without restarting.
    goals_seen.clear()
    hub2 = SteeringHub()

    def unchanged_screen(**kwargs: Any) -> dict[str, str]:
        # The second observation has the same UIA tree and can escalate
        # to vision. Never read the real user's desktop in this unit test.
        path = Path(kwargs["path"])
        path.write_bytes(_make_png(400, 120))
        return {"path": str(path)}

    steer_dispatched: list[dict[str, Any]] = []

    def steer_dispatch(action: dict[str, Any]) -> dict[str, Any]:
        steer_dispatched.append(action)
        out_file.write_text("ok", encoding="utf-8")
        return {"ok": True}

    class _SteerRunPlanner:
        def next_action(self, *, goal: str, **_kw: Any) -> dict[str, Any]:
            goals_seen.append(goal)
            if len(goals_seen) == 1:
                hub2.push_steering("改点第3个关闭按钮", source="text")
                return {"action": "click", "x": 120, "y": 40, "intent": "点击保存"}
            if len(goals_seen) == 2 and "改点第3个关闭按钮" in goal:
                return {"action": "click", "x": 320, "y": 40, "intent": "关闭弹窗"}
            if "改点第3个关闭按钮" in goal:
                return {"action": "done", "summary": "已按新指令完成"}
            return {"action": "fail", "reason": "steering missing"}

    res = _run_computer_use_loop(
        "完成操作",
        _SteerRunPlanner(),
        screenshot_dir=str(tmp_path),
        sandbox_dir=str(tmp_path),
        max_iterations=4,
        wait_between_ms=0,
        stop_on_error=True,
        dispatch_action=steer_dispatch,
        uia_fast_path=True,
        uia_provider=lambda: ("tree", _sample_uia_elements()),
        capture_screen=unchanged_screen,
        expected={"kind": "file", "path": "guided.txt"},
        steering_hub=hub2,
    )
    assert res["status"] == "success"
    assert res["steering_applied"] == ["改点第3个关闭按钮"]
    assert any("改点第3个关闭按钮" in g for g in goals_seen[1:])
    assert len(steer_dispatched) == 1

    # HTTP routes: /api/computer/v2/copilot/{status,steer,takeover,guide}
    app = FastAPI()
    app.include_router(create_computer_router())
    client = TestClient(app)

    status = client.get("/api/computer/v2/copilot/status")
    assert status.status_code == 200
    assert status.json()["features"]["uia_fast_path"] is True

    guide_http = client.post(
        "/api/computer/v2/copilot/guide",
        json={"x": 300, "y": 200, "width": 120, "height": 44, "intent": "点击此处导出"},
    )
    assert guide_http.status_code == 200
    assert guide_http.json()["ok"] is True

    steer_http = client.post(
        "/api/computer/v2/copilot/steer",
        json={"instruction": "先不要提交"},
    )
    assert steer_http.status_code == 200

    takeover_http = client.post("/api/computer/v2/copilot/takeover", json={"reason": "manual"})
    assert takeover_http.status_code == 200
    assert takeover_http.json()["ok"] is True


def test_input_mentions_and_at_guide_safety_enforcement(tmp_path: Path, monkeypatch) -> None:
    from runtime.core.cerebrum.input_mentions import parse_input_mentions
    from runtime.execution.suckers import computer_skills
    from runtime.execution.suckers.computer_use_loop import make_computer_use_loop_skill

    guide_mentions = parse_input_mentions("@Guide 找到导出按钮")
    assert guide_mentions.surfaces == ("guide",)
    guide_hint = guide_mentions.render_hint()
    assert "guide_only=true" in guide_hint
    assert "uia_fast_path=true" in guide_hint

    computer_mentions = parse_input_mentions("@Computer 打开系统设置")
    assert computer_mentions.surfaces == ("computer",)
    computer_hint = computer_mentions.render_hint()
    assert "uia_fast_path=true" in computer_hint
    assert "privacy_mask=true" in computer_hint

    # Even if guide_only=False is passed (or omitted), "@Guide" in goal enforces guide-only mode.
    dispatched: list[Any] = []
    monkeypatch.setattr(computer_skills, "PYAUTOGUI_AVAILABLE", True, raising=False)
    monkeypatch.setattr(computer_use_loop, "PYAUTOGUI_AVAILABLE", True)
    monkeypatch.setattr(computer_use_loop, "foreground_identity", lambda: (101, 202))
    monkeypatch.setattr(
        computer_use_loop, "_dispatch_action", lambda a: dispatched.append(a) or {"ok": True}
    )
    monkeypatch.setattr(
        computer_use_loop,
        "build_uia_grounding_prompt",
        lambda: ("[#2] Button 'Export CSV' @(220,40)", _sample_uia_elements()),
    )

    class _GuideEnforcedRouter(MockModelRouter):
        def call(self, request):
            from runtime.sensing.model_router import ModelResponse

            return ModelResponse(
                text='{"action":"click_element","element_id":2,"intent":"点击导出"}',
                model=request.model,
            )

    planner = ModelRouterVisionPlanner(router=_GuideEnforcedRouter(), model="fast-text")
    skill = make_computer_use_loop_skill(
        planner,
        default_screenshot_dir=str(tmp_path),
        default_sandbox_dir=str(tmp_path),
    )
    res = skill.handler(goal="@Guide 高亮导出按钮")
    assert res["status"] == "guided"
    assert res["ok"] is True
    assert dispatched == []
