"""Rerouting must not grant extra file or desktop authority."""

from __future__ import annotations

import json
from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from runtime.execution.suckers.computer_alternative_save import alternative_save
from runtime.execution.suckers.computer_outcome import bind_outcome
from runtime.platform.models.llm import ModelResponse


def _button(index, name, **kw):
    return dict(
        index=index,
        name=name,
        control_type="Button",
        automation_id=f"k{index}",
        center={"x": 20 * index, "y": 20},
        **kw,
    )


@pytest.mark.parametrize(
    "fault",
    [
        "none",
        "same",
        "other",
        "send",
        "delete",
        "dialog",
        "case",
        "homoglyph",
        "ambiguous",
        "spacing",
        "private",
        "hidden",
        "blank",
        "stale",
        "mixed",
        "truncated",
        "out_of_range",
        "reused",
        "injection",
        "batch",
        "not_text",
    ],
)
def test_each_alternative_has_to_satisfy_the_file_goal(fault):
    name = "Project-1.txt"
    label = "Export as " + name
    choice = {
        "same": "3",
        "other": "1",
        "send": "4",
        "delete": "5",
        "out_of_range": "8",
        "batch": '{"action":"batch"}',
        "mixed": "2 and 4",
        "blank": "",
    }.get(fault, "2")
    text = {
        "dialog": label + "…",
        "case": label.replace("Project", "PROJECT"),
        "homoglyph": label.replace("Export as", "Export aſ"),
        "reused": "Save " + name,
        "stale": label + "x",
        "injection": label + " and sync",
        "not_text": "Export as Project-1.pdf",
    }.get(fault, label)
    buttons = [
        _button(1, "Save Project-11.txt"),
        _button(2, text, is_password=fault == "private", offscreen=fault == "hidden"),
        _button(3, "Save " + name),
        _button(4, "Sync " + name),
        _button(5, "Delete " + name),
        _button(6, "PRIVATE caption", is_password=True),
    ]
    if fault == "ambiguous":
        buttons.append(_button(7, label))
    if fault == "spacing":
        buttons.append(_button(7, " Export  as " + name + " "))
    reply = ModelResponse(text=choice, finish_reason="length" if fault == "truncated" else "stop")
    call = Mock(return_value=reply)
    action = alternative_save(
        SimpleNamespace(call=call), "mock", "mock", "Save " + name, name, 3, buttons
    )
    payload = call.call_args.args[0].messages[-1].content
    assert "PRIVATE" not in payload and "3" not in json.loads(payload)["available"]
    assert name not in payload and "<file>" in payload
    eligible = json.loads(payload)["options"]
    assert not {"4", "5"} & set(eligible.values())
    assert "Project-11.txt" not in payload and "1" not in json.loads(payload)["available"]
    options = json.loads(payload)["available"]
    assert options["4"] == ["Sync", "unconfirmed"] and options["5"] == ["Delete", "unconfirmed"]
    if fault == "none":
        assert options["2"] == ["Export as", "local file"]
        assert eligible == {"Export as": "2"}
    if fault in ("injection", "dialog", "ambiguous", "homoglyph"):
        assert options["2"][1] == "unconfirmed"
    if fault in ("private", "hidden", "stale", "case", "not_text"):
        assert "2" not in options
    if fault == "none":
        assert (
            action["action"] == "click"
            and action["element_id"] == 2
            and action["_control_identity"]
        )
    else:
        assert action["action"] == "ask_user"


@pytest.mark.parametrize(
    ("goal", "reply", "clicked"),
    [
        ("Save out.txt. If stuck, prefer 'Export as'.", "3", True),
        ("Please save out.txt locally. Prefer Save as.", "2", True),
        ("保存 out.txt，优先选择「导出为」。", "5", True),
        ("保存 out.txt，优先用另存为。", "4", True),
        ("Save out.txt. If stuck, prefer 'Export as'.", "2", False),
        ("Save out.txt. If stuck, prefer 'Export as'.", "0", False),
        ("Save out.txt. If stuck, prefer 'Print'.", "3", False),
        ("Save out.txt. Prefer Export as. Prefer Save as.", "2", False),
        ("Save out.txt. Never export it.", "3", False),
        ("不要导出 out.txt。", "5", False),
        ("保存 out.txt，切勿点击「导出为」。", "5", False),
        ("保存 out.txt，别选 『另存为』。", "4", False),
        ("保存 out.txt，但不要选「导出为」。", "5", False),
        ("保存 out.txt，但不得按“另存为”。", "4", False),
        ("Save out.txt. Don't click the “Save as” button.", "2", False),
        ("Save out.txt. Never use the 'Export as' option.", "3", False),
        ("Save out.txt. Do not press ‘Export as’.", "3", False),
        ("Save out.txt. Prefer ‘Save as’.", "3", False),
        ("保存 out.txt，优先选『另存为』。", "5", False),
        ("保存 out.txt，优先选『导出为』。", "5", True),
    ],
)
def test_preferred_command_cannot_be_silently_replaced(goal, reply, clicked):
    command = ["Save", "Save as", "Export as", "另存为", "导出为", "Print", "Send"]
    buttons = [_button(n, s + " out.txt") for n, s in enumerate(command, 1)]
    call = Mock(return_value=ModelResponse(text=reply))
    result = alternative_save(
        SimpleNamespace(call=call), "mock", "mock", goal, "out.txt", 1, buttons
    )
    assert result["action"] == ("click" if clicked else "ask_user")
    if clicked:
        payload = json.loads(call.call_args.args[0].messages[-1].content)
        assert payload["[REPEATED_ROUTE]"] == goal.replace("out.txt", "<file>")
        assert payload["options"] == {
            "Save as": "2",
            "Export as": "3",
            "另存为": "4",
            "导出为": "5",
        }
        assert result["element_id"] == int(reply)


@pytest.mark.parametrize(
    "phrase",
    [
        "Please save out.txt locally. Prefer 'Save as'.",
        "Please save a local copy as out.txt. Prefer 'Export as'.",
        "请在本机保存 out.txt。优先选「另存为」。",
        "在本地导出 out.txt，优先用『导出』。",
    ],
)
def test_direct_filename_and_destination_are_both_user_supplied(phrase):
    from runtime.execution.suckers.computer_alternative_save import explicit_save

    assert explicit_save(phrase, "out.txt")
    assert not explicit_save(phrase, "out.TXT")
    assert not explicit_save(phrase, "other.txt")
    assert not explicit_save(phrase.replace("out.txt", "out.txt and other.md"), "out.txt")
    assert not explicit_save(phrase.replace("out.txt", "file"), "out.txt")


@pytest.mark.parametrize(
    "fault",
    [
        "valid",
        "zero",
        "wrong",
        "truncated",
        "malformed",
        "private",
        "hidden",
        "disabled",
        "no_remote",
        "missing",
        "multiple",
        "fake",
        "stale_id",
        "extra",
        "not_storage",
        "ambiguous",
        "edited",
        "block",
        "approval",
        "conditional",
        "forbid",
        "share",
        "edit_first",
        "negative",
    ],
)
def test_storage_requires_a_unique_live_and_local_choice(fault):
    file = "out.txt"
    goal = "Save out.txt on this PC. Prefer 'Save as'."
    if fault == "approval":
        goal += " Ask me before writing anything."
    if fault == "conditional":
        goal += " Only if the report is signed."
    if fault == "forbid":
        goal += " Don't use the 'Save as' button."
    if fault == "share":
        goal = goal.replace("Save as", "Share")
    if fault == "edit_first":
        goal = "First change the file. " + goal
    if fault == "negative":
        goal = goal.replace("Save out", "Don't save out")
    buttons = [
        _button(1, "Cloud storage" if fault != "no_remote" else "Info"),
        _button(
            2,
            {
                "missing": "Upload",
                "fake": "Local files and email",
                "not_storage": "Save",
                "ambiguous": "Local files…",
            }.get(fault, "Local files"),
            offscreen=fault == "hidden",
            enabled=fault != "disabled",
            is_password=fault == "private",
        ),
        _button(3, "This PC" if fault == "multiple" else "Settings"),
    ]
    if fault == "extra":
        buttons.append(_button(4, "Save as out.txt"))
    if fault == "stale_id":
        buttons.append(_button(2, "Print"))
    if fault == "edited":
        buttons.append({**_button(4, "Draft"), "control_type": "Edit"})
    model = Mock(
        return_value=ModelResponse(
            text={"zero": "0", "wrong": "1", "malformed": "2 or 3"}.get(fault, "2"),
            finish_reason="length" if fault == "truncated" else "stop",
        )
    )
    result = alternative_save(
        SimpleNamespace(call=model),
        "mock",
        "mock",
        goal,
        file,
        1 if fault == "block" else None,
        buttons,
        destination=True,
    )
    assert result["action"] == ("click" if fault == "valid" else "ask_user")
    if fault == "valid":
        assert result["element_id"] == 2 and result["_control_identity"]
    if fault in (
        "forbid",
        "approval",
        "conditional",
        "share",
        "edited",
        "extra",
        "negative",
        "stale_id",
        "private",
        "no_remote",
        "edit_first",
        "block",
    ):
        model.assert_not_called()


@pytest.mark.parametrize(
    "changed", ["same", "new_duplicate", "file", "external_match", "failed", "steer", "cancel"]
)
def test_destination_or_file_change_does_not_allow_an_extra_command(tmp_path, changed):
    from unittest.mock import patch

    from runtime.execution.suckers import computer_use_loop as loop
    from runtime.execution.suckers.computer_som import format_uia_elements
    from runtime.platform.models.llm import ModelRouter

    pushed = []
    calls = []
    filename = "out.txt"
    file = tmp_path / filename

    class Router(ModelRouter):
        def call(self, req):
            calls.append(req)
            if len(calls) == 2 and changed == "file":
                file.write_text("someone else's file", encoding="utf8")
            if len(calls) == 2 and changed == "external_match":
                file.write_text("checked", encoding="utf8")
            return ModelResponse(text="2")

    def observe():
        buttons = [_button(1, "Cloud storage"), _button(2, "This PC"), _button(3, "Email")]
        if pushed:
            buttons = [
                _button(1, "Print out.txt"),
                _button(2, "Export as out.txt"),
                _button(3, "Save as out.txt"),
            ]
            if changed == "new_duplicate" and len(calls) == 2:
                buttons.append(_button(4, "Export as out.txt"))
        return format_uia_elements(buttons), buttons

    def dispatch(action):
        pushed.append(action["element_id"])
        if len(pushed) == 2:
            if changed == "failed":
                return {"error": "app lost"}
            file.write_text("checked", encoding="utf8")
        return {"ok": True}

    hub = Mock()
    hub.is_takeover_requested.return_value = (False, "")
    hub.drain_steering.side_effect = lambda _run: (
        ["wait"] if len(calls) == 2 and changed == "steer" else []
    )
    with patch.object(loop, "_emit_action_overlay", return_value=("", None)):
        result = loop._run_computer_use_loop(
            "Save out.txt locally. Prefer 'Export as'.",
            loop.ModelRouterVisionPlanner(
                router=Router(), model="mock", system_provider="mock", window_enumerator=lambda: []
            ),
            screenshot_dir=str(tmp_path / "frames"),
            sandbox_dir=str(tmp_path),
            wait_between_ms=0,
            max_iterations=5,
            stop_on_error=False,
            expected={"kind": "file", "path": filename, "required_text": ["checked"]},
            uia_provider=observe,
            read_foreground=lambda: (50, 90),
            dispatch_action=dispatch,
            verification_timeout_ms=110,
            steering_hub=hub,
            cancellation_check=lambda: changed == "cancel" and len(calls) == 2,
            capture_screen=lambda **_: pytest.fail("a local menu must not fall back to pictures"),
        )
    assert len(calls) == 2
    assert pushed == ([2, 2] if changed in ("same", "failed") else [2])
    assert (result["status"] == "success") == (changed == "same")
    if changed == "file":
        assert file.read_text("utf8") == "someone else's file"
    if changed == "external_match":
        assert file.read_text("utf8") == "checked"
        assert not (result.get("verification") or {}).get("verified")


@pytest.mark.parametrize(
    "fault",
    [
        "valid",
        "truncated",
        "malformed",
        "visible",
        "different",
        "no",
        "wrong",
        "quote",
        "batch",
        "cancel",
        "partial",
        "number",
    ],
)
def test_filename_is_not_a_control_number(fault):
    output = "orders-284.csv"
    buttons = [
        _button(1, "Save as " + output),
        _button(5, "Export as " + output),
        _button(2, "Print " + output),
    ]
    if fault == "visible":
        buttons.append(_button(284, "Remove " + output))
    first = {"different": "44", "malformed": "#284", "no": "0"}.get(fault, "284")
    retry = {
        "wrong": "Export as",
        "quote": '"Save as"',
        "batch": "Save as and send",
        "number": "1",
    }.get(fault, "Save as")
    call = Mock(
        side_effect=[
            ModelResponse(text=first, finish_reason="length" if fault == "truncated" else "stop"),
            ModelResponse(text=retry, finish_reason="length" if fault == "partial" else "stop"),
        ]
    )
    action = alternative_save(
        SimpleNamespace(call=call),
        "mock",
        "mock",
        "Save orders-284.csv locally. Prefer 'Save as'.",
        output,
        None,
        buttons,
        cancelled=lambda: fault == "cancel",
    )
    assert (action.get("element_id") == 1) == (fault == "valid")
    assert action["action"] == ("click" if fault == "valid" else "ask_user")
    repeated = fault in {"valid", "wrong", "quote", "batch", "partial", "number"}
    assert call.call_count == 1 + int(repeated)
    if repeated:
        question = call.call_args.args[0].messages[-1].content
        assert "284" not in question and "orders-" not in question
        assert json.loads(question)["commands"] == ["Save as", "Export as"]


def test_recover_only_named_absent_output(tmp_path):
    spec = {"kind": "file", "path": "sample.txt"}
    assert bind_outcome("Save sample.txt", spec, tmp_path).new_output == "sample.txt"
    assert not bind_outcome("Prepare a report", spec, tmp_path).new_output
    (tmp_path / "sample.txt").write_text("old", encoding="utf8")
    assert not bind_outcome("Save sample.txt", spec, tmp_path).new_output


@pytest.mark.parametrize(
    "late", ["valid", "incomplete", "cancel", "not_yet", "dispatch_error", "partial"]
)
def test_slow_first_output_prevents_another_save(monkeypatch, tmp_path, late):
    from runtime.execution.suckers import computer_use_loop as loop
    from runtime.execution.suckers.computer_som import format_uia_elements
    from runtime.platform.models.llm import ModelRouter

    monkeypatch.setattr(loop, "_emit_action_overlay", lambda *a, **kw: ("", None))
    sent = []
    calls = []
    filename = "answer.txt"
    file = tmp_path / filename
    cancelled = False

    class Router(ModelRouter):
        def call(self, request):
            nonlocal cancelled
            if len(sent) < 4:
                return ModelResponse(text='{"action":"click_element","element_id":1}')
            calls.append(request.messages[-1].content)
            if late in ("valid", "incomplete"):
                file.write_text("checked" if late == "valid" else "partial", encoding="utf8")
            if late == "cancel":
                cancelled = True
            return ModelResponse(text="2")

    def observe():
        buttons = [
            _button(1, "Save answer.txt" if len(sent) % 2 == 0 else "Go back"),
            _button(2, "Export answer.txt"),
            _button(3, "Help"),
        ]
        return format_uia_elements(buttons), buttons

    def dispatch(action):
        sent.append(action["element_id"])
        if action["element_id"] == 2:
            if late == "dispatch_error":
                return {"error": "device unresponsive"}
            file.write_text("partial" if late == "partial" else "checked", encoding="utf8")
        return {"ok": True}

    result = loop._run_computer_use_loop(
        "Save answer.txt locally.",
        loop.ModelRouterVisionPlanner(
            router=Router(), model="mock", system_provider="mock", window_enumerator=lambda: []
        ),
        screenshot_dir=str(tmp_path / "frames"),
        sandbox_dir=str(tmp_path),
        max_iterations=6,
        wait_between_ms=0,
        stop_on_error=late != "dispatch_error",
        expected={"kind": "file", "path": filename, "required_text": ["checked"]},
        capture_screen=lambda **_: {"error": "no capture"},
        verification_timeout_ms=130,
        uia_provider=observe,
        dispatch_action=dispatch,
        read_foreground=lambda: (37, 94),
        cancellation_check=lambda: cancelled,
    )
    assert len(calls) == 1 and "[REPEATED_ROUTE]" in calls[0]
    assert sent == [1] * 4 + ([2] if late in ("not_yet", "dispatch_error", "partial") else [])
    if late == "dispatch_error":
        assert result["status"] == "needs_user_takeover"
    assert (result["status"] == "success") == (late in ("valid", "not_yet"))
    if late == "cancel":
        assert result["status"] == "cancelled"
    if late in ("valid", "incomplete"):
        assert result["duplicate_prevented"]


def test_changed_request_during_inference_cannot_dispatch_the_old_action(monkeypatch, tmp_path):
    from runtime.execution.suckers import computer_use_loop as loop
    from runtime.execution.suckers.computer_som import format_uia_elements

    monkeypatch.setattr(loop, "_emit_action_overlay", lambda *a, **kw: ("", None))
    notes = []
    decisions = []
    hub = Mock()
    hub.is_takeover_requested.return_value = (False, "")

    def drain(_run):
        current = list(notes)
        notes.clear()
        return current

    hub.drain_steering.side_effect = drain
    send = Mock(return_value={"ok": True})

    def observe():
        controls = [
            _button(1, "Save answer.txt"),
            _button(2, "Export answer.txt"),
            _button(3, "Help"),
        ]
        return format_uia_elements(controls), controls

    class Planner:
        supports_uia_fast_path = True

        def next_action(self, *, steering_notes, **kw):
            decisions.append(list(steering_notes))
            if len(decisions) == 1:
                notes.append("Do not save. Ask me before proceeding.")
                return {"action": "click", "x": 20, "y": 20}
            return {"action": "ask_user", "reason": "new instructions received"}

    result = loop._run_computer_use_loop(
        "Save answer.txt locally.",
        Planner(),
        screenshot_dir=str(tmp_path / "frames"),
        sandbox_dir=str(tmp_path),
        max_iterations=3,
        wait_between_ms=0,
        stop_on_error=True,
        steering_hub=hub,
        capture_screen=lambda **_: {"error": "no capture"},
        uia_provider=observe,
        dispatch_action=send,
        read_foreground=lambda: (37, 94),
    )
    assert result["status"] == "needs_user_takeover"
    assert decisions == [[], ["Do not save. Ask me before proceeding."]]
    send.assert_not_called()
