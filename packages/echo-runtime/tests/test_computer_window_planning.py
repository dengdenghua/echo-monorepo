"""A model may select a user-named window, never a stale or hidden id."""

import json

import pytest

from runtime.execution.suckers.computer_use_loop import ModelRouterVisionPlanner
from runtime.execution.suckers.computer_workflow_windows import named_windows
from runtime.platform.models.llm import ModelResponse
from tests.test_computer_use_outcomes import _run


def _window(title, hwnd, pid):
    return {"title": title, "hwnd": hwnd, "pid": pid, "rect": (hwnd, 1, hwnd + 50, 90)}


@pytest.mark.parametrize(
    "goal,expected",
    [
        ("使用窗口「青禾 20」负责MD，「白榆 52」负责 CSV。", "A"),
        ("Use these windows: 白榆 52 for CSV, 青禾 20 for MD.", "A"),
        ("“白榆 52”负责 CSV 和 TXT，“青禾 20”负责 MD 和 PDF。", "A"),
        ("The 青禾 20 window handles TXT, and 白榆 52 handles MD.", "B"),
    ],
)
def test_mixed_language_titles_selected_by_role_and_checked_before_switch(goal, expected):
    from runtime.execution.suckers.computer_workflow_windows import choose_window

    windows = {"青禾 20": (8119, 8331), "白榆 52": (8692, 9543)}
    asked = []

    class Router:
        def call(self, request):
            data = request.messages[-1].content
            assert "8119" not in data and "9543" not in data
            info = json.loads(data)
            assert info["output_type"] == "MD"
            asked.append(info)
            return ModelResponse(
                text=expected if len(asked) == 2 else ("B" if expected == "A" else "A")
            )

    choice = choose_window(Router(), "test", "openai", goal, "out.md", windows)
    assert choice == list(windows)[ord(expected) - 65] and len(asked) == 2
    assert not choose_window(Router(), "test", "openai", goal, "out.md", windows)
    assert not choose_window(Router(), "test", "openai", goal, "out.md", windows, lambda: True)
    assert len(asked) == 4


def test_partial_role_text_and_file_specific_exceptions_are_not_hard_constraints():
    from runtime.execution.suckers.computer_workflow_windows import declared_roles

    windows = {"Export": (11, 12), "Writer": (13, 14)}
    positive = "Export handles CSV, Writer handles MD."
    assert declared_roles(positive, windows) == {"Export": ("CSV",), "Writer": ("MD",)}
    for text in (
        positive + "\nBut use Export for other.md.",
        positive + "\nWriter handles CSV.",
        "Never use Export for CSV, Writer for MD.",
        "Export handles CSV and sometimes Writer.",
        "Export handles CSV, Writer doesn't handle MD.",
        "Export handles CSV.",
    ):
        assert not declared_roles(text, windows)


def test_unmentioned_duplicate_and_sensitive_titles_do_not_become_targets():
    a, b = _window("Source", 100, 42), _window("Report", 200, 66)
    values = [a, b, _window("other", 71, 601)]
    goal = "Switch between Source and Report to produce the documents"
    expected = {"Source": (100, 42), "Report": (200, 66)}
    assert named_windows(goal, values, []) == expected
    assert not named_windows(goal, values + [_window("source", 200, 110)], [])
    assert not named_windows(goal, values, ["source"])
    assert not named_windows("Report uses my-Source.csv", values, [])
    assert not named_windows(goal, [a, {**b, "minimized": True}], [])
    assert not named_windows(goal, [a, {**b, "pid": True}], [])
    assert not named_windows("Open Source, 1Password", [a, _window("1Password", 74, 86)], [])


@pytest.mark.parametrize(
    "mode",
    ["ok", "replace", "same", "invent", "redirect", "cancel", "gone", "retitled", "recycled"],
)
def test_model_window_is_revalidated_before_and_after_binding(tmp_path, mode):
    goal = "Source produces TXT, Report produces MD. Make brief.md from notes.txt."
    windows = [_window("Source", 100, 42), _window("Report", 200, 66), _window("other", 301, 64)]
    focus = (200, 66)
    actions: list[str] = []
    inputs: list[str] = []
    stop = False

    class Router:
        def call(self, request):
            nonlocal stop
            assert not request.images_b64
            data = request.messages[-1].content
            inputs.append(data)
            if len(inputs) == 1:
                return ModelResponse(text='["notes.txt","brief.md"]')
            if "file_to_create" in data:
                prompt = json.loads(data)
                # No second guess is needed for Report. We saw its exact
                # button in the initial observation.
                assert prompt["file_to_create"] == "notes.txt"
                assert prompt["output_type"] == "TXT"
                assert prompt["windows"] == ["Source", "Report"]
                assert "other" not in data and "win32:" not in data
                if mode == "replace":
                    windows[0] = _window("Source", 100, 83)
                if mode == "cancel":
                    stop = True
                name = "Source" if prompt["file_to_create"] == "notes.txt" else "Report"
                return ModelResponse(text={"same": "Report", "invent": "Third"}.get(mode, name))
            return ModelResponse(text='{"action":"click_element","element_id":2}')

    def snapshot():
        current = "notes.txt" if focus[0] == 100 else "brief.md"
        if mode == "gone" and len(actions) == 3:
            current = "unrelated.txt"
        return "", [
            {
                "name": label,
                "control_type": "Button",
                "automation_id": label,
                "index": i,
                "center": {"x": 60, "y": i * 12},
            }
            for i, label in enumerate(["Help", "Generate " + current, "Preview"], 1)
        ]

    def drive(action):
        nonlocal focus
        actions.append(action["action"])
        if action["action"] == "focus_window":
            assert action["query"] == ("win32:100:42" if len(actions) == 1 else "win32:200:66")
            focus = (100, 42) if focus[0] == 200 else (200, 66)
            if mode == "redirect":
                focus = (100, 122)
            if mode == "retitled" and len(actions) == 3:
                windows[1]["title"] = "different"
            return {"window": {"hwnd": focus[0], "pid": focus[1]}, "ok": True}
        assert action["action"] == "click" and action["element_id"] == 2
        (tmp_path / ("notes.txt" if focus[0] == 100 else "brief.md")).write_text(
            "ok", encoding="utf8"
        )
        if mode == "recycled":
            windows[1]["pid"] += 1
        return {"ok": True}

    planner = ModelRouterVisionPlanner(router=Router(), window_enumerator=lambda: windows)
    r = _run(
        tmp_path,
        [],
        goal=goal,
        planner=planner,
        dispatch=drive,
        expected={"kind": "files", "files": [{"path": "brief.md"}, {"path": "notes.txt"}]},
        read_foreground=lambda: focus,
        uia_provider=snapshot,
        cancellation_check=lambda: stop,
    )
    assert planner.file_workflow is None and planner.window_binding is None
    if mode == "ok":
        assert r["status"] == "success" and actions == ["focus_window", "click"] * 2, (
            actions,
            r["reason"],
            len(r["screenshots"]),
        )
        assert not r["screenshots"] and r["verification"]["details"]["count"] == 2
    elif mode in ("gone", "retitled", "recycled"):
        assert r["status"] == "needs_user_takeover", r
        assert actions == ["focus_window", "click"] + (
            [] if mode == "recycled" else ["focus_window"]
        )
        assert (tmp_path / "notes.txt").exists()
        assert not (tmp_path / "brief.md").exists()
    else:
        assert r["status"] == ("cancelled" if mode == "cancel" else "needs_user_takeover"), r
        assert actions == (["focus_window"] if mode == "redirect" else [])
        assert not (tmp_path / "notes.txt").exists()


@pytest.mark.parametrize(
    "launcher", ["导出 one.txt…", 'Export "one.txt"...', "Save as one.txt ..."]
)
def test_named_export_launcher_cannot_batch_or_claim_a_file(tmp_path, launcher):
    from runtime.execution.suckers.computer_use_guard import control_identity
    from runtime.execution.suckers.computer_workflow import FileWorkflow

    flow = FileWorkflow.bind(
        {"kind": "files", "files": [{"path": "one.txt"}, {"path": "two.md"}]}, tmp_path
    )
    flow.started = set()
    flow.active_window = (11, 45)
    controls = [
        {"control_type": "Button", "name": name, "automation_id": str(i)}
        for i, name in enumerate([launcher, "Export two.md...", "Open one.txt…", "Save as one.txt"])
    ]
    actions = [{"action": "click", "_control_identity": control_identity(c)} for c in controls]
    assert flow.observe_buttons({"First": (11, 45)}, controls) == {"one.txt", "two.md"}
    assert [flow.opens_output_dialog(a, controls) for a in actions] == [True, False, False, False]
    assert not flow.conflicting_button(actions[0], controls)
    assert flow.conflicting_button(actions[1], controls)
    assert flow.conflicting_button(dict(actions[0], clicks=2), controls)
    assert flow.conflicting_button({"action": "batch", "steps": [actions[0], actions[3]]}, controls)
    assert not flow.conflicting_button(actions[3], controls)
    assert flow.advance(lambda _: True, lambda: False) == "pending"
    (tmp_path / "one.txt").write_text("external change")
    assert flow.advance(lambda _: True, lambda: False) == "unexpected_output"
    assert not flow.confirmed


def test_only_current_visible_declared_output_buttons_in_a_unique_window_are_recalled(tmp_path):
    from runtime.execution.suckers.computer_workflow import FileWorkflow

    flow = FileWorkflow.bind(
        {"kind": "files", "files": [{"path": "one.txt"}, {"path": "two.md"}]}, tmp_path
    )
    options = {"First": (11, 45), "Second": (22, 67)}
    flow.active_window = options["First"]
    valid = {
        "control_type": "Button",
        "name": "生成 ONE.txt",
        "index": 3,
        "center": {"x": 45, "y": 12},
    }
    assert flow.recalled_window(options) is None
    for extra in (
        {"offscreen": True},
        {"enabled": False},
        {"is_password": True},
        {"control_type": "Text"},
        {"name": "Open one.txt"},
        {"name": "Create private.md"},
    ):
        assert not flow.observe_buttons(options, [{**valid, **extra}])
        assert flow.recalled_window(options) is None
    assert flow.observe_buttons(options, [valid]) == {"one.txt"}
    assert flow.recalled_window(options) == "First"
    assert flow.recalled_window({**options, "First": (11, 231)}) == ""
    assert flow.recalled_window({"Second": (22, 67)}) == ""
    flow.active_window = options["Second"]
    flow.observe_buttons(options, [valid])
    assert flow.recalled_window(options) == ""
    flow.observe_buttons(options, [{**valid, "name": "Export as two.md"}])
    assert flow.recalled_window(options) == "First"
    flow.confirmed[1] = "digest"
    assert flow.recalled_window(options) == "Second"
    assert "center" not in str(flow.button_windows)
    receipts = flow.window_receipts()
    assert set(receipts) == {2} and all(len(v) == 64 for v in receipts[2])
    assert all(secret not in str(receipts) for secret in ("First", "Second", "one.txt", "two.md"))
    flow.button_windows.clear()
    flow.saved_windows = receipts
    assert flow.recalled_window(options) == "Second"
    assert flow.recalled_window({"Second": (22, 901)}) == ""
    assert flow.recalled_window({"Changed": options["Second"]}) == ""
    flow.active_window = options["First"]
    flow.observe_buttons(options, [{**valid, "name": "Create two.md"}])
    assert flow.recalled_window(options) == ""


@pytest.mark.parametrize(
    "query,drift,switched",
    [
        ("Sour", "", False),
        ("Mail", "", False),
        ("win32:100:42", "", False),
        ("Source", "replaced", False),
        ("Source", "after", True),
        ("source", "", True),
    ],
)
def test_generic_model_focus_is_also_bound_to_the_observed_named_window(
    tmp_path, query, drift, switched
):
    goal = "Source and Report are open. Make brief.md from notes.txt."
    windows = [_window("Source", 100, 42), _window("Report", 200, 66), _window("Mail", 301, 64)]
    focus = (200, 66)
    requests = []
    actions = []

    class Router:
        def call(self, request):
            requests.append(request)
            if len(requests) == 1:
                return ModelResponse(text='["notes.txt","brief.md"]')
            if len(requests) == 2:
                if drift == "replaced":
                    windows[0] = _window("Source", 100, 77)
                return ModelResponse(text=json.dumps({"action": "focus_window", "query": query}))
            return ModelResponse(text='{"action":"ask_user","reason":"No file controls"}')

    def drive(action):
        nonlocal focus
        actions.append(action["query"])
        focus = (100, 42)
        if drift == "after":
            windows[0] = _window("Renamed", 100, 42)
        return {"ok": True, "window": {"hwnd": 100, "pid": 42}}

    def snapshot():
        return "", [
            {"name": name, "control_type": "Button", "index": i, "center": {"x": 40, "y": i * 15}}
            for i, name in enumerate(["Help", "Preview", "Find"], 1)
        ]

    result = _run(
        tmp_path,
        [],
        goal=goal,
        dispatch=drive,
        uia_provider=snapshot,
        planner=ModelRouterVisionPlanner(router=Router(), window_enumerator=lambda: windows),
        read_foreground=lambda: focus,
        expected={"kind": "files", "files": [{"path": "brief.md"}, {"path": "notes.txt"}]},
    )
    assert result["status"] == "needs_user_takeover", result
    assert actions == (["win32:100:42"] if switched else [])
    assert len(requests) == (3 if switched and not drift else 2)


def test_missing_window_id_never_falls_back_to_a_title(monkeypatch):
    from types import SimpleNamespace

    from runtime.execution.suckers import computer_windows as windows
    from tests.test_computer_use_outcomes import _record

    entered: list[dict] = []
    monkeypatch.setattr(windows, "sys", SimpleNamespace(platform="win32"))
    other = {"id": "win32:8:19", "title": "win32:3:17", "app_name": "Text"}
    monkeypatch.setattr(windows, "list_desktop_windows", lambda **kw: [other])
    monkeypatch.setattr(windows, "activate_window_target", _record(entered))
    assert windows.focus_window_by_query("win32:3:17")["focus_lost"]
    assert not entered
    assert windows.focus_window_by_query("win32:8:19")["ok"]
    assert entered == [other]


@pytest.mark.parametrize(
    ("hit", "root", "pid", "front", "ok"),
    [
        (177, 31, 81, 31, True),
        (0, 31, 81, 31, False),
        (177, 27, 81, 31, False),
        (177, 31, 82, 31, False),
        (177, 31, 81, 30, False),
    ],
)
def test_point_must_still_belong_to_the_foreground_window(monkeypatch, hit, root, pid, front, ok):
    import sys
    from types import SimpleNamespace

    from runtime.execution.suckers import computer_use_guard as guard

    gui = SimpleNamespace(
        WindowFromPoint=lambda point: hit if point == (20, 30) else 0,
        GetAncestor=lambda child, relation: root if child == hit and relation == 2 else 0,
        GetForegroundWindow=lambda: front,
    )
    monkeypatch.setattr(guard, "sys", SimpleNamespace(platform="win32"))
    monkeypatch.setitem(sys.modules, "win32gui", gui)
    monkeypatch.setitem(
        sys.modules, "win32process", SimpleNamespace(GetWindowThreadProcessId=lambda _: (13, pid))
    )
    assert guard.foreground_owns_point((31, 81), 20, 30) is ok


def test_native_dispatch_stops_on_cover_without_reclaiming_focus(monkeypatch, tmp_path):
    from runtime.execution.suckers import computer_use_loop as loop
    from tests.test_computer_use_outcomes import _capture, _record

    issued: list[dict] = []
    observed: list[tuple] = []

    def covered(*args):
        observed.append(args)
        return False

    monkeypatch.setattr(loop, "foreground_owns_point", covered)
    monkeypatch.setattr(loop, "_dispatch_action", _record(issued))
    result = loop._run_computer_use_loop(
        "Create one.txt and two.txt",
        loop.MockVisionPlanner(actions=[{"action": "click", "x": 42, "y": 18}]),
        expected={"kind": "files", "files": [{"path": "one.txt"}, {"path": "two.txt"}]},
        sandbox_dir=str(tmp_path),
        screenshot_dir=str(tmp_path / "shots"),
        read_foreground=lambda: (31, 81),
        capture_screen=_capture,
        stop_on_error=True,
        wait_between_ms=0,
        max_iterations=1,
    )
    assert observed == [((31, 81), 42, 18)] and not issued
    assert result["status"] == "needs_user_takeover"
