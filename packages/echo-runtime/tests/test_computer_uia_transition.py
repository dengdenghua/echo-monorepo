"""Guard boundaries when an automation switches between UIA and screen observations."""

from __future__ import annotations

import json
from typing import Any

import pytest

from runtime.execution.suckers.computer_use_loop import ModelRouterVisionPlanner
from runtime.sensing.model_router import ModelResponse
from tests.test_computer_use_outcomes import CLICK, DONE, _record, _run


def _elements():
    return [
        {
            "index": i,
            "name": label,
            "automation_id": str(i),
            "enabled": True,
            "control_type": "Button",
            "center": {"x": CLICK["x"] + (i - 1) * 28, "y": CLICK["y"]},
        }
        for i, label in enumerate(("Export", "Cancel", "Help"), 1)
    ]


def _uia():
    return "[#1] Button Export\n[#2] Button Cancel\n[#3] Button Help", _elements()


class _Router:
    def __init__(self, *actions):
        self.actions = list(actions)
        self.prompt_types = []
        self.requests = []

    def call(self, request):
        self.requests.append(request)
        self.prompt_types.append("vision" if request.images_b64 else "controls")
        return ModelResponse(text=json.dumps(self.actions.pop(0)))


def _planner(router):
    return ModelRouterVisionPlanner(
        router=router, model="local", enable_privacy_mask=False, include_som_overlay=False
    )


_CHOICE = {"action": "click_element", "element_id": 1}


@pytest.mark.parametrize("retry", [CLICK, _CHOICE, {"action": "batch", "steps": [_CHOICE]}])
def test_no_resubmission_after_switching_from_uia_to_vision(tmp_path, retry):
    calls: list[dict[str, Any]] = []
    router = _Router(_CHOICE, retry, DONE)
    result = _run(
        tmp_path, [], planner=_planner(router), uia_provider=_uia, dispatch=_record(calls)
    )
    assert router.prompt_types == ["controls", "vision"]
    assert result.get("duplicate_prevented") and not result["ok"]
    assert len(calls) == 1


def test_switching_to_screen_can_try_another_control(tmp_path):
    calls: list[dict[str, Any]] = []
    router = _Router(_CHOICE, {"action": "click_element", "element_id": 2}, DONE)
    result = _run(
        tmp_path, [], planner=_planner(router), uia_provider=_uia, dispatch=_record(calls)
    )
    assert not result["ok"] and [a["element_id"] for a in calls] == [1, 2]


@pytest.mark.parametrize(
    "guess",
    [
        {"action": "click", "x": 88, "y": 11},
        {"action": "click", "x": 88, "y": 11, "element_id": 2},
        {"action": "click", "x": 88, "y": 11, "_control_identity": "not evidence"},
        {"action": "drag", "start_x": 1, "start_y": 2, "end_x": 12, "end_y": 13},
        {"action": "move", "x": 1, "y": 1},
        {"action": "scroll", "x": 1, "y": 1, "clicks": 3},
        {"action": "batch", "steps": [_CHOICE, {"action": "click", "x": 88, "y": 11}]},
    ],
)
def test_ungrounded_coordinate_in_text_only_response_needs_pixels_before_any_action(
    tmp_path, guess
):
    calls: list[dict[str, Any]] = []
    router = _Router(guess, {"action": "ask_user", "reason": "not present"})
    result = _run(
        tmp_path, [], planner=_planner(router), uia_provider=_uia, dispatch=_record(calls)
    )
    assert not calls
    assert result["status"] == "needs_user_takeover"
    assert router.prompt_types == ["controls", "vision"]


def test_never_send_a_different_windows_control_tree_to_the_model(tmp_path):
    focus = [(101, 1)]
    calls: list[dict[str, Any]] = []
    router = _Router(_CHOICE)

    def changed():
        focus.append((201, 3))
        return _uia()

    result = _run(
        tmp_path,
        [],
        planner=_planner(router),
        read_foreground=lambda: focus[-1],
        uia_provider=changed,
        dispatch=_record(calls),
    )
    assert not router.prompt_types and not calls
    assert result["status"] == "needs_user_takeover" and not result["screenshots"]


@pytest.mark.parametrize("invalid", [True, 1.25, "1.1", 0, -1, None])
def test_invalid_control_number_cannot_be_rounded_to_a_real_button(tmp_path, invalid):
    calls: list[dict[str, Any]] = []
    router = _Router({"action": "click_element", "element_id": invalid}, DONE)
    result = _run(
        tmp_path, [], planner=_planner(router), uia_provider=_uia, dispatch=_record(calls)
    )
    assert not calls and not result["ok"]


@pytest.mark.parametrize("pixels", [False, True])
def test_masked_labels_never_leak_via_grounding_or_alternate_vision_prompts(tmp_path, pixels):
    from tests.test_computer_use_outcomes import _capture

    elements = _elements()
    elements[0]["name"] = "ShouldBeCovered"
    elements[1].update(name="OpaqueInput", is_password=True, rect=[43, 12, 57, 26])
    router = _Router({"action": "ask_user", "reason": "review"})
    planner = ModelRouterVisionPlanner(
        router=router,
        model="local",
        window_enumerator=lambda: [{"title": "1Password — PrivateTitle", "rect": (11, 12, 34, 26)}],
        grounding=lambda: "PrivateTitle ShouldBeCovered OpaqueInput",
    )
    screenshot = _capture(str(tmp_path / "screen.png"))["path"] if pixels else ""
    planner.next_action(
        goal="Find Help",
        screenshot_path=screenshot,
        history=[],
        uia_text="ShouldBeCovered OpaqueInput Help",
        uia_elements=elements,
    )
    message = router.requests[0].messages[-1].content
    assert "Help" in message
    assert not any(s in message for s in ("ShouldBeCovered", "OpaqueInput", "PrivateTitle"))
    if pixels:
        import base64
        import io

        from PIL import Image

        with Image.open(io.BytesIO(base64.b64decode(router.requests[0].images_b64[0]))) as frame:
            assert frame.getpixel((50, 18)) == (11, 15, 25)


def test_private_regions_stay_covered_when_refining_a_zoom_click(tmp_path):
    import base64
    import io

    from PIL import Image

    router = _Router(
        {"action": "zoom_click", "x": 88, "y": 28, "box_size": 64, "scale": 2},
        {"action": "ask_user", "reason": "cannot tell"},
    )
    windows = [[{"title": "KeePass", "rect": (100, 30, 118, 49)}], []]
    planner = ModelRouterVisionPlanner(
        router=router,
        model="local",
        uia_fast_path=False,
        include_som_overlay=False,
        window_enumerator=lambda: windows.pop(0) if windows else [],
    )
    calls: list[dict[str, Any]] = []
    result = _run(tmp_path, [], planner=planner, dispatch=_record(calls), uia_provider=_uia)
    assert not calls and result["status"] == "needs_user_takeover"
    assert router.prompt_types == ["vision", "vision"]
    with Image.open(io.BytesIO(base64.b64decode(router.requests[1].images_b64[0]))) as frame:
        # Full-screen (110,40) becomes (108,80) inside the 2x crop at (56,0).
        assert frame.getpixel((108, 80)) == (11, 15, 25)


def test_private_control_cannot_be_targeted_by_its_original_id():
    router = _Router(_CHOICE)
    planner = ModelRouterVisionPlanner(
        router=router,
        model="local",
        window_enumerator=lambda: [{"title": "KeePass", "rect": (10, 5, 31, 31)}],
    )
    result = planner.next_action(
        goal="Find export",
        screenshot_path="",
        history=[],
        uia_text="Export Cancel Help",
        uia_elements=_elements(),
    )
    assert result["action"] in {"need_vision", "fail", "ask_user"}


def test_disabled_fast_path_and_empty_snapshot_are_respected(tmp_path, monkeypatch):
    from runtime.execution.suckers import computer_use_loop

    router = _Router({"action": "ask_user", "reason": "choose a window"})
    planner = ModelRouterVisionPlanner(
        router=router,
        model="local",
        uia_fast_path=False,
        window_enumerator=lambda: [],
    )
    calls: list[int] = []

    def unexpected_read():
        calls.append(1)
        return _uia()

    monkeypatch.setattr(computer_use_loop, "build_uia_grounding_prompt", unexpected_read)
    _run(tmp_path, [], planner=planner, uia_provider=lambda: ("", []))
    assert not calls and router.prompt_types == ["vision"]


def test_plugin_startup_reuses_the_native_model_without_building_a_planner():
    import sys
    from types import SimpleNamespace

    from runtime.execution.suckers import desktop_grounding
    from runtime.platform.ui._app_routers_extra import _wire_computer_vision

    class Deferred:
        native_router = SimpleNamespace(default_model="provider-fallback")
        native_planner_model = "selected-by-host"

        @property
        def planner(self):
            pytest.fail("must not resolve a deferred planner at startup")

    run = SimpleNamespace(hub=SimpleNamespace(get_plugin=lambda _: None))
    state = SimpleNamespace(registry=SimpleNamespace(automation_runtime=run))
    _wire_computer_vision(state, Deferred())
    bound = run.vision_planner
    assert bound.model == "selected-by-host" and bound.router is Deferred.native_router
    if sys.platform == "win32":
        assert bound.grounding is desktop_grounding.window_grounding
    other = SimpleNamespace(router=SimpleNamespace(default_model="different"))
    _wire_computer_vision(state, other)
    assert run.vision_planner is bound
    run.vision_planner = None
    _wire_computer_vision(state, other)
    assert run.vision_planner.model == "different"


def test_mask_setting_and_regions_are_isolated_per_run(tmp_path, monkeypatch):
    from runtime.execution.suckers import computer_use_loop as mod

    spy = []

    def run(**kwargs):
        current = kwargs["planner"]
        assert not current.last_private_regions
        current.last_private_regions.append({"rect": (20, 25, 30, 40)})
        spy.append(current)
        return {"status": "needs_user_takeover", "ok": False}

    monkeypatch.setattr(mod, "_run_computer_use_loop", run)
    monkeypatch.setattr(mod, "_native_available", lambda: True)
    owner = ModelRouterVisionPlanner(router=_Router())
    skill = mod.make_computer_use_loop_skill(owner, default_sandbox_dir=str(tmp_path))
    for flag in (False, True):
        skill.handler(goal="review a file", privacy_mask=flag)
        assert owner.enable_privacy_mask and not owner.last_private_regions
    assert len(spy) == 2 and spy[0] is not spy[1]
    assert all(p.enable_privacy_mask and p.router is owner.router for p in spy)


def test_uia_password_marker_keeps_bounds_but_discards_sensitive_label():
    from types import SimpleNamespace

    from runtime.execution.suckers.computer_som import _flatten_uia_elements, format_uia_elements
    from runtime.execution.suckers.computer_uia_skills import _control_node

    control = SimpleNamespace(
        Name="PrivatePlaceholder",
        AutomationId="PrivateId",
        ControlTypeName="Edit",
        IsPassword=True,
        BoundingRectangle=(5, 6, 25, 19),
    )
    node = _control_node(control, "1")
    assert node["is_password"] and not node["name"] and not node["automation_id"]
    controls: list[dict[str, Any]] = []
    _flatten_uia_elements(node, controls, 5)
    assert controls[0]["rect"]["width"] == 20 and controls[0]["is_password"]
    assert not format_uia_elements(controls)
