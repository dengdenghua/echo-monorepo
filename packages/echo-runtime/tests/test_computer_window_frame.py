"""A named, new-file task must not capture the desktop to answer a visual question."""

from __future__ import annotations

import base64
import io
import json
import threading
from dataclasses import replace

import pytest
from PIL import Image

from runtime.execution.misc.desktop_request import desktop_request
from runtime.execution.suckers import computer_use_loop as loop
from runtime.execution.suckers import computer_window_frame as frames
from runtime.execution.suckers.computer_window_frame import WindowFrame, owns_pointer
from runtime.execution.suckers.computer_workflow_resume import (
    DesktopCheckpoints,
    DesktopTurn,
    saved_desktop_count,
)
from runtime.platform.models.llm import ModelResponse
from tests.test_computer_desktop_request import _BODY, _CONDITIONS, _PROMPT, _in_turn
from tests.test_computer_window_planning import _window

_ACTIVE = (100, 42)
_START = (600, 7)
_AREA = WindowFrame(_ACTIVE, "Intake", 140, 75, 140, 80)


def _sample(*_args):
    result = Image.new("RGB", (140, 80), (0, 100, 230))
    result.putpixel((0, 0), (42, 4, 8))
    return result


@pytest.mark.parametrize("mode", ["stable", "shift", "recycled", "missing", "only_one", "private"])
def test_chat_start_selects_only_from_the_user_named_titles(tmp_path, monkeypatch, mode):
    windows = [
        _window("Intake", *_ACTIVE),
        _window("Writer", 200, 66),
        _window("1Password", *_START),
    ]
    if mode == "only_one":
        windows.pop(1)
    if mode == "private":
        windows[1]["process"] = "1Password"
    active = _START
    sent = []
    seen: list[str] = []

    class Router:
        def call(self, request):
            data = request.messages[-1].content
            assert not request.images_b64 and "1Password" not in data
            if not seen:
                seen.append("plan")
                return ModelResponse(text='["a.txt","b.md"]')
            if "file_to_create" in data:
                seen.append("select")
                assert json.loads(data)["windows"] == ["Intake", "Writer"]
                if mode == "shift":
                    windows[1]["pid"] += 15
                if mode == "recycled":
                    windows[0]["pid"] += 20
                return ModelResponse(text='"Intake"')
            seen.append("action")
            assert "should stay hidden" not in data
            windows[1]["pid"] += 2
            return ModelResponse(text='{"action":"click_element","element_id":2}')

    def drive(action):
        nonlocal active
        assert action["action"] == "focus_window"
        sent.append(action["query"])
        active = _ACTIVE
        if mode == "missing":
            windows[0]["title"] = "Private App"
        return {"ok": True, "window": {"hwnd": active[0], "pid": active[1]}}

    def read():
        if active != _ACTIVE:
            pytest.fail("must not inspect an unrelated foreground")
        return "should stay hidden", [
            {"index": i, "control_type": "Button", "name": name, "center": {"x": i * 10, "y": 50}}
            for i, name in enumerate(["Help", "Create a.txt", "Preview"], 1)
        ]

    planner = loop.ModelRouterVisionPlanner(
        router=Router(),
        window_enumerator=lambda: windows,
        grounding=lambda: pytest.fail("unscoped grounding"),
    )
    with _in_turn(tmp_path):
        result = loop._run_computer_use_loop(
            _BODY,
            planner,
            screenshot_dir=str(tmp_path / ".desktop-frames"),
            sandbox_dir=str(tmp_path),
            expected=_CONDITIONS,
            max_iterations=3,
            wait_between_ms=0,
            stop_on_error=True,
            uia_provider=read,
            read_foreground=lambda: active,
            dispatch_action=drive,
            file_turn=DesktopTurn(DesktopCheckpoints(planner)),
            capture_screen=lambda **_: pytest.fail("must not capture unrelated data"),
        )
    assert result["status"] == "needs_user_takeover", result
    assert sent == (["win32:100:42"] if mode in ("stable", "missing") else [])
    assert ("action" in seen) == (mode == "stable")
    assert ("select" in seen) == (mode not in ("only_one", "private"))


@pytest.mark.parametrize(
    "mode",
    ["pixel", "zoom", "uia", "moved", "covered", "private", "blank", "conflict", "read_error"],
)
def test_scoped_capture_is_client_only_and_checked_again_before_effect(tmp_path, monkeypatch, mode):
    area = _AREA
    sent = []
    images = []
    windows = [_window("Intake", *_ACTIVE), _window("Writer", 200, 66), _window("Other", *_START)]

    class Router:
        def call(self, request):
            nonlocal area
            if not request.images_b64:
                return ModelResponse(text='["a.txt","b.md"]')
            assert "never include" not in request.messages[-1].content
            with Image.open(io.BytesIO(base64.b64decode(request.images_b64[0]))) as im:
                images.append(im.size)
            if mode == "moved":
                area = replace(_AREA, left=141)
            if mode == "zoom" and len(images) == 1:
                return ModelResponse(text='{"action":"zoom_click","x":40,"y":22,"scale":2}')
            if mode == "zoom":
                return ModelResponse(text='{"action":"click","x":80,"y":44}')
            if mode == "uia":
                return ModelResponse(text='{"action":"click_element","element_id":7}')
            return ModelResponse(text='{"action":"click","x":40,"y":22}')

    def draw(hwnd, width, height):
        assert (hwnd, width, height) == (100, 140, 80)
        if mode == "blank":
            return Image.new("RGB", (140, 80))
        return _sample()

    def read():
        if mode == "read_error" and images:
            raise OSError("no longer available")
        return "never include", [
            {
                "index": 7,
                "name": "Create b.md" if mode == "conflict" else "Create a.txt",
                "automation_id": "test",
                "control_type": "Button",
                "center": {"x": 180, "y": 97},
                "rect": [161, 82, 194, 111],
                "is_password": mode == "private",
            }
        ]

    def drive(action):
        sent.append((action["x"], action["y"]))
        (tmp_path / "a.txt").write_text("first", encoding="utf8")
        return {"ok": True}

    monkeypatch.setattr(WindowFrame, "locate", staticmethod(lambda *_: area))
    monkeypatch.setattr(frames, "_draw_client", draw)
    monkeypatch.setattr(loop, "_dispatch_action", drive)
    monkeypatch.setattr(loop, "foreground_owns_point", lambda *_: mode != "covered")
    monkeypatch.setattr(loop, "_screen_capture", lambda **_: pytest.fail("used global screenshot"))
    planner = loop.ModelRouterVisionPlanner(
        router=Router(),
        window_enumerator=lambda: windows,
        uia_fast_path=False,
        grounding=lambda: pytest.fail("global grounding"),
    )
    store = DesktopCheckpoints(planner)
    turn = DesktopTurn(store)
    with _in_turn(tmp_path):
        response = loop._run_computer_use_loop(
            _BODY,
            planner,
            screenshot_dir=str(tmp_path / ".desktop-frames"),
            sandbox_dir=str(tmp_path),
            expected=_CONDITIONS,
            max_iterations=1,
            wait_between_ms=0,
            stop_on_error=True,
            read_foreground=lambda: _ACTIVE,
            uia_provider=read,
            file_turn=turn,
        )
        turn.finish(response)
    if mode in ("pixel", "uia", "zoom"):
        assert sent == [(180, 97)] and response.get("verified_files") == 1, response
        from types import SimpleNamespace

        handler = SimpleNamespace(_desktop_checkpoints=store)
        registry = {"computer_use_loop": SimpleNamespace(handler=handler)}
        context = {"conversation_messages": [{"role": "user", "content": _PROMPT}]}
        job = desktop_request("继续", context)
        assert job
        with _in_turn(tmp_path, "继续"):
            assert saved_desktop_count(registry, job) == 1
            assert saved_desktop_count(registry, replace(job, paths=job.paths[::-1])) == 0
            assert saved_desktop_count(registry, replace(job, instructions="changed")) == 0
            assert store.preview("different-owner", tmp_path, job) == 0
            assert saved_desktop_count(registry, job) == 1
            next(iter(store._slots.values())).expires = 0
            assert saved_desktop_count(registry, job) == 0
    else:
        assert not sent and response["status"] == "needs_user_takeover", response
    if mode in ("private", "blank"):
        assert not images and not list(tmp_path.rglob("*.png"))
    else:
        assert images == ([(140, 80), (280, 160)] if mode == "zoom" else [(140, 80)])


def test_cancelled_drawing_writes_nothing_and_does_not_accumulate_workers(tmp_path, monkeypatch):
    from threading import Event

    started, resume = Event(), Event()
    lock = threading.Lock()
    target = tmp_path / "never.png"

    def render(*_):
        started.set()
        resume.wait(1)
        return _sample()

    monkeypatch.setattr(frames, "_DRAWING", lock)
    monkeypatch.setattr(frames, "_draw_client", render)
    monkeypatch.setattr(WindowFrame, "locate", staticmethod(lambda *_: _AREA))
    try:
        with pytest.raises(TimeoutError):
            _AREA.save(target, lambda: _ACTIVE, started.is_set)
        with pytest.raises(OSError, match="busy"):
            _AREA.save(target, lambda: _ACTIVE, lambda: False)
    finally:
        resume.set()
    assert lock.acquire(timeout=1)
    lock.release()
    assert not target.exists()


def test_ordinary_editor_keeps_the_full_planner_even_with_unlabelled_toolbar_buttons():
    from runtime.execution.suckers.computer_visual_buttons import button_candidates

    panel = [
        {"control_type": "Button", "name": "", "index": 1},
        {"control_type": "ButtonControl", "name": " ", "index": 2},
    ]
    assert button_candidates(panel[:1]) == panel[:1]
    assert button_candidates([*panel, {"control_type": "Text", "name": "Output"}]) == panel
    for mixed in (
        {"control_type": "Button", "name": "Save"},
        {"control_type": "Document"},
        {"control_type": "EditControl", "name": "Filename"},
        {"control_type": "Edit", "is_password": True, "enabled": False},
        {"control_type": "ListItem"},
    ):
        assert not button_candidates([*panel, mixed])


def test_no_second_read_or_worker_if_cancelled_before_capture(tmp_path, monkeypatch):
    from runtime.execution.suckers.computer_visual_buttons import VisualButton, confirm_label

    target = VisualButton("id", (0, 0, 2, 2), b"")
    assert not confirm_label(None, "", "", str(tmp_path / "absent.png"), target, "", lambda: True)
    monkeypatch.setattr(frames, "_draw_client", lambda *_: pytest.fail("late draw"))
    with pytest.raises(TimeoutError):
        _AREA.render(lambda: True)


@pytest.mark.parametrize(
    "read,third,accepted",
    [
        ("生成a b-741.txt", ["生成 a b-741.txt", "生成 a b-741.txt"], True),
        ("生成a b-741.txt", ["生成a b-741.txt", "生成 a b-741.txt"], False),
        ("生成a b-741.txt", ["生成 a b-741.txt", "生成a b-741.txt"], False),
        ("生成a b-741.txt", ["生成 a b-741.txt", "生成 ab-741.txt"], False),
        ("生成a b-741.txt", ["生成 a b-714.txt", "生成 a b-714.txt"], False),
        ("生成a b-741.txt", ["生成 a b-741.txt"], False),
        ("生成a b-741.txt", ["生成 a b-741.txt"] * 3, False),
        ("生成a b-741.txt", {"button_text": "生成 a b-741.txt"}, False),
        ("生成 a b-714.txt", None, False),
        ("生成a b-715.txt", None, False),
        ("生成 ab-741.txt", None, False),
        ("导出 a b-741.txt", None, False),
    ],
)
def test_last_visual_read_rechecks_a_command_gap_but_never_corrects_a_filename(
    tmp_path, read, third, accepted
):
    import hashlib

    from runtime.execution.suckers.computer_visual_buttons import VisualButton, confirm_label

    path = tmp_path / "client.png"
    with _sample() as picture:
        picture.save(path)
        proof = VisualButton(
            "test", (0, 0, *picture.size), hashlib.sha256(picture.tobytes()).digest()
        )
    answers = [[read]] if not third else [[read], third]

    class Reader:
        def call(self, request):
            assert request.images_b64 and "741" not in str(request.messages)
            return ModelResponse(text=json.dumps(answers.pop(0)))

    assert (
        confirm_label(
            Reader(), "test", "openai", str(path), proof, "生成 a b-741.txt", lambda: False
        )
        == accepted
    )
    assert not answers


def test_pointer_actions_require_their_native_endpoints():
    action = {"action": "drag", "start_x": 0, "start_y": 1, "end_x": 139, "end_y": 79}
    coords = _AREA.absolute(action)
    assert (coords["start_x"], coords["start_y"], coords["end_x"], coords["end_y"]) == (
        140,
        76,
        279,
        154,
    )
    assert not owns_pointer(_ACTIVE, coords, lambda _, x, y: x == 140)
    with pytest.raises(ValueError):
        _AREA.absolute(dict(action, end_x=140))
    for kind in ("move", "scroll", "click"):
        assert not owns_pointer(_ACTIVE, {"action": kind}, lambda *_: True)
        assert not owns_pointer(_ACTIVE, {"action": kind, "x": 10, "y": 9}, lambda *_: False)


def test_budget_cannot_discard_a_protected_node_or_its_missing_bounds(tmp_path):
    from runtime.execution.suckers.computer_privacy_mask import protected_observation
    from runtime.execution.suckers.computer_som import _flatten_uia_elements, format_uia_elements

    button = {"name": "Visible", "control_type": "Button", "center": {"x": 50, "y": 32}}
    private = {
        "name": "Hidden",
        "automation_id": "Do not retain",
        "is_password": True,
        "children": [{**button, "name": "Secret child"}],
    }
    elements: list[dict] = []
    _flatten_uia_elements({"children": [button, button, {"children": [private]}]}, elements, 1)
    assert len(elements) == 2 and elements[-1]["is_password"]
    assert "Hidden" not in str(elements) and "Secret" not in str(elements)
    assert format_uia_elements(elements).count("Visible") == 1
    with pytest.raises(ValueError):
        protected_observation(elements, goal="", window_enumerator=lambda: [], extra_patterns=[])
    with pytest.raises(ValueError):
        _AREA.project(elements)


def test_marker_placement_preserves_center_label_in_client_pixels(tmp_path):
    from runtime.execution.suckers.computer_som import prepare_vision_screenshot

    path = tmp_path / "area.png"
    _sample().save(path)
    projected = _AREA.project(
        [
            {
                "center": {"x": 210, "y": 115},
                "rect": [146, 98, 274, 130],
                "index": 8,
            }
        ]
    )
    data, _, _ = prepare_vision_screenshot(str(path), projected)
    with Image.open(io.BytesIO(data)) as image:
        assert image.getpixel((70, 40)) == (0, 100, 230)
        assert image.getpixel((26, 40)) == (18, 22, 28)


@pytest.mark.parametrize(
    "mode",
    [
        "ok",
        "single",
        "switch",
        "partial",
        "duplicate",
        "changed",
        "wrong",
        "moved",
        "injected",
        "foreign",
    ],
)
def test_visual_match_needs_two_reads_a_bound_action_and_unchanged_pixels(
    tmp_path, monkeypatch, mode
):
    windows = [_window("Intake", *_ACTIVE), _window("Writer", 200, 66)]
    runs: list[int] = []
    sent: list[int] = []
    images: list[tuple[int, int]] = []
    checked: list[str] = []

    class Router:
        def call(self, request):
            user = request.messages[-1].content
            if request.images_b64:
                assert "a.txt" not in user and "b.md" not in user and "Writer" not in user
                with Image.open(io.BytesIO(base64.b64decode(request.images_b64[0]))) as im:
                    images.append(im.size)
                if len(images) == 1:
                    return ModelResponse(
                        text={
                            "single": '["Create a.txt"]',
                            "duplicate": '["Create a.txt","Create a.txt"]',
                            "partial": '["Create a.txt"]',
                            "foreign": '["Create b.md","Help"]',
                            "injected": '{"action":"click_element","element_id":4}',
                        }.get(mode, '["Create a.txt","Help"]')
                    )
                return ModelResponse(text='["Help"]' if mode == "switch" else '["Create a.txt"]')
            if "file_to_create" in user:
                return ModelResponse(text="Intake")
            if "Exact filename" in user:
                checked.append(user)
                return ModelResponse(text="Help" if mode == "wrong" else "Create a.txt")
            return ModelResponse(text='["a.txt","b.md"]')

    def snapshot():
        return "", [
            {
                "automation_id": str(index),
                "control_type": "Button",
                "name": "",
                "index": index,
                "center": {"x": 180, "y": y},
                "rect": [150, y - 10, 210, y + 10],
            }
            for index, y in [(4, 130), (7, (130 if checked and mode == "moved" else 95))]
            if mode != "single" or index == 7
        ]

    def draw(*_):
        runs.append(1)
        sample = _sample()
        if len(runs) == 2 and mode == "changed":
            sample.putpixel((28, 17), (50, 222, 110))
        return sample

    def press(action):
        sent.append(action["element_id"])
        assert (action["x"], action["y"]) == (180, 95)
        (tmp_path / "a.txt").write_text("first", encoding="utf8")
        return {"ok": True}

    monkeypatch.setattr(WindowFrame, "locate", staticmethod(lambda *_: _AREA))
    monkeypatch.setattr(frames, "_draw_client", draw)
    planner = loop.ModelRouterVisionPlanner(router=Router(), window_enumerator=lambda: windows)
    with _in_turn(tmp_path):
        state = DesktopTurn(DesktopCheckpoints(planner))
        result = state.finish(
            loop._run_computer_use_loop(
                _BODY,
                planner,
                screenshot_dir=str(tmp_path / ".desktop-frames"),
                sandbox_dir=str(tmp_path),
                expected=_CONDITIONS,
                max_iterations=1,
                dispatch_action=press,
                wait_between_ms=0,
                stop_on_error=True,
                read_foreground=lambda: _ACTIVE,
                uia_provider=snapshot,
                file_turn=state,
            )
        )
    assert images[0] == (120, 40 if mode == "single" else 100)
    assert sent == ([7] if mode in ("ok", "single") else []), result
    if mode in ("ok", "single"):
        assert images == [images[0], (180, 60)]
        assert len(runs) == 2 and len(checked) == 1 and result["verified_files"] == 1
    else:
        assert result["status"] == "needs_user_takeover", result
        assert not (tmp_path / "a.txt").exists()


@pytest.mark.parametrize(
    "mode",
    ["zh", "en", "plain", "edited", "changed", "renamed", "lost", "permission", "manual", "tamper"],
)
def test_resume_can_return_to_a_saved_window_only_by_explicit_request(tmp_path, mode):
    from runtime.execution.misc.desktop_intent import is_desktop_continuation

    prompt = {
        "en": "Continue and refocus the original window",
        "plain": "继续",
    }.get(mode, "继续并切回原窗口")
    assert is_desktop_continuation(prompt)
    assert is_desktop_continuation(prompt, explicit=True) == (mode != "plain")
    for mixed in [
        "不要继续并切回原窗口",
        "继续并切回另一个窗口",
        "Continue and refocus the previous window then send",
    ]:
        assert not is_desktop_continuation(mixed)
    active = _ACTIVE
    other = (200, 66)
    windows = [_window("Intake", *_ACTIVE), _window("Writer", *other), _window("Mail", *_START)]
    sent: list[str] = []
    observations: list[tuple[int, int]] = []

    class Router:
        def call(self, request):
            data = request.messages[-1].content
            if "file_to_create" in data:
                return ModelResponse(text="Writer")
            if "Interactive UIA" in data:
                return ModelResponse(text='{"action":"click_element","element_id":1}')
            return ModelResponse(text='["a.txt","b.md"]')

    def read():
        if active == _START:
            pytest.fail("unrelated window was observed")
        observations.append(active)
        label = "Create a.txt" if active == _ACTIVE else "Create b.md"
        return "", [
            {
                "index": i,
                "automation_id": str(i),
                "control_type": "Button",
                "name": name,
                "center": {"x": 44, "y": i * 20},
            }
            for i, name in enumerate([label, "Preview", "Help"], 1)
        ]

    def drive(action):
        nonlocal active
        if action["action"] == "focus_window":
            sent.append(action["query"])
            active = _ACTIVE if action["query"] == "win32:100:42" else other
            if mode == "lost":
                active = _START
            return {
                "window": {
                    "hwnd": 100 if mode == "lost" else active[0],
                    "pid": 42 if mode == "lost" else active[1],
                }
            }
        assert active in (_ACTIVE, other) and action["element_id"] == 1
        name = "a.txt" if active == _ACTIVE else "b.md"
        with (tmp_path / name).open("x", encoding="utf8") as fp:
            fp.write("created " + name)
        sent.append(name)
        return {"ok": True}

    planner = loop.ModelRouterVisionPlanner(router=Router(), window_enumerator=lambda: windows)
    store = DesktopCheckpoints(planner)

    def run(resume):
        state = DesktopTurn(store, resume)
        with _in_turn(tmp_path, prompt if resume else _PROMPT):
            return state.finish(
                loop._run_computer_use_loop(
                    _BODY,
                    planner,
                    screenshot_dir=str(tmp_path / ".desktop-frames"),
                    sandbox_dir=str(tmp_path),
                    expected=_CONDITIONS,
                    max_iterations=4 if resume else 1,
                    dispatch_action=drive,
                    wait_between_ms=0,
                    stop_on_error=True,
                    read_foreground=lambda: active,
                    uia_provider=read,
                    file_turn=state,
                    capture_screen=lambda **_: pytest.fail("unexpected capture"),
                )
            )

    first = run(False)
    assert first.get("resume") == "last" and sent == ["a.txt"], first
    observations.clear()
    active = _START
    if mode == "edited":
        (tmp_path / "a.txt").write_text("changed", encoding="utf8")
    if mode == "changed":
        windows[1]["pid"] += 3
    if mode == "renamed":
        windows[0]["title"] = "Intake (new)"
    if mode in ("permission", "manual", "tamper"):
        from runtime.execution.misc.computer_evidence import automation_stop, stop_message

        prompt = "继续"
        original = next(iter(store._slots.values()))
        expiry = original.expires
        for _ in range(2):
            check = run(True)
            stop = automation_stop("computer_use_loop", check)
            assert stop == ("unverified", "desktop_refocus_required"), check
            assert "继续并切回原窗口" in stop_message(*stop, chinese=True)
            assert "refocus the original window" in stop_message(*stop, chinese=False)
            assert not observations and sent == ["a.txt"] and not check.get("ok")
            assert next(iter(store._slots.values())) is original and original.expires == expiry
        if mode == "manual":
            active = _ACTIVE
        else:
            prompt = "继续并切回原窗口"
        if mode == "tamper":
            (tmp_path / "a.txt").write_text("changed", encoding="utf8")
    result = run(True)
    if mode == "manual":
        assert result.get("resumed_files") == 1 and result["ok"]
        assert sent == ["a.txt", "win32:200:66", "b.md"]
    elif mode in ("zh", "en", "permission"):
        assert result.get("resumed_files") == 1 and result["ok"], result
        assert sent == ["a.txt", "win32:100:42", "win32:200:66", "b.md"], result
        assert observations[0] == _ACTIVE
    else:
        assert not result["ok"] and not observations
        assert sent == (["a.txt", "win32:100:42"] if mode == "lost" else ["a.txt"])
        assert not (tmp_path / "b.md").exists()
