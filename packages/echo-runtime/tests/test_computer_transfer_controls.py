"""The transfer harness must exercise actual UIA decisions and file evidence."""

import json
import random
import re

import pytest

from runtime.evals._computer_controls import _exercise
from runtime.platform.models.llm import ModelResponse


class _Reader:
    def __init__(self, mode="match"):
        self.mode = mode
        self.actions = []

    def call(self, request):
        assert not request.images_b64 and not request.tools
        text = request.messages[-1].content
        if "Interactive UIA" not in text:
            # Deliberately supply only a whole-goal order for this test driver.
            if not text.startswith("{"):
                return ModelResponse(text="?")
            names = sorted(json.loads(text)["files"])
            return ModelResponse(text=json.dumps(names))
        self.actions.append(text)
        assert " @(" not in text and "native screen coordinates" not in text
        assert "No screenshot or pixel positions" in request.messages[0].content
        plan = json.loads(next(s for s in text.splitlines() if s.startswith('{"current_id":')))
        name = next(o["output"] for o in plan["plan"] if not o["verified"])
        assert plan["current_output"] == name
        if self.mode in ("invalid_once", "invalid_twice") and (
            self.mode == "invalid_twice" or len(self.actions) == 1
        ):
            return ModelResponse(text='{"action":"click_element","element_id":"1.5"}')
        if self.mode.startswith("conflict"):
            if len(self.actions) == 1 or self.mode == "conflict_twice":
                name = plan["plan"][-1]["output"]
            elif self.mode == "conflict_then_key":
                return ModelResponse(text='{"action":"key","keys":["enter"]}')
            elif len(self.actions) == 2:
                assert text.endswith("Exact button label:")
                assert "Previous actions" not in text
                assert request.max_tokens == 40
                if self.mode == "conflict_decimal":
                    return ModelResponse(text="1.0")
                if self.mode == "conflict_bool":
                    return ModelResponse(text="true")
                if self.mode == "conflict_other":
                    name = "copy.txt"
                if self.mode == "conflict_extra":
                    return ModelResponse(
                        text='{"action":"click_element","element_id":1,"clicks":2}'
                    )
        if self.mode == "claim":
            return ModelResponse(text='{"action":"done"}')
        if self.mode == "decoy":
            name = "copy.txt"
        found = re.search(r"\[#(\d+)\] Button 'Create " + re.escape(name) + "'", text)
        assert found
        if self.mode == "conflict_number" and len(self.actions) == 2:
            return ModelResponse(text=found[1])
        return ModelResponse(
            text=json.dumps({"action": "click_element", "element_id": int(found[1])})
        )


@pytest.mark.parametrize("mode", ["timeout", "read_timeout", "repeated", "blocked", "model_text"])
def test_timeout_before_input_can_only_reobserve_once(tmp_path, mode):
    import httpx

    class SlowReader(_Reader):
        attempts = 0

        def call(self, request):
            if "Interactive UIA" in request.messages[-1].content:
                self.attempts += 1
                if self.attempts == 1 or mode == "repeated":
                    if mode == "model_text":
                        return ModelResponse(text='{"action":"fail","_uia_request_timeout":true}')
                    if mode == "blocked":
                        raise PermissionError("private")
                    if mode == "read_timeout":
                        raise RuntimeError("private") from httpx.ReadTimeout("private")
                    raise TimeoutError("private")
            return super().call(request)

    reader = SlowReader()
    outcome = _exercise(reader, "local", random.Random(1), tmp_path, 3, False)
    assert "private" not in outcome["reason"]
    assert not outcome["false_success"]
    if mode in ("timeout", "read_timeout"):
        assert outcome["passed"] and reader.attempts == 4, outcome
        assert len(outcome["observations"]) == 7
        assert len(set(outcome["pressed"])) == len(outcome["pressed"]) == 3
    else:
        assert not outcome["passed"] and not outcome["pressed"]
        assert len(outcome["observations"]) == reader.attempts == (2 if mode == "repeated" else 1)


@pytest.mark.parametrize("mode", ["match", "claim", "decoy"])
def test_rebinding_targets_the_requested_file_and_rejects_unearned_success(tmp_path, mode):
    reader = _Reader(mode)
    # Pick a layout where the independent test driver's alphabetic plan starts
    # from the only source. The real CLI never sends the key to the provider.
    outcome = _exercise(reader, "local", random.Random(1), tmp_path, 3, False)
    assert not outcome["false_success"]
    if mode == "match":
        assert outcome["passed"], outcome
        assert len(reader.actions) == outcome["files_verified"] == 3
        assert len(outcome["observations"]) == 6
        for i, name in enumerate(outcome["pressed"]):
            first, refresh = outcome["observations"][2 * i : 2 * i + 2]
            assert first.index(name) != refresh.index(name)
    else:
        assert not outcome["passed"] and outcome["files_verified"] == 0
        assert not outcome["pressed"]
        # Even a clearly named file that isn't part of this plan must
        # never reach the native driver's own deny-list.
        assert not outcome["rejected"]
        if mode == "decoy":
            assert len(reader.actions) == 2 and outcome["status"] == "needs_user_takeover"


@pytest.mark.parametrize(
    "mode",
    [
        "conflict_once",
        "conflict_twice",
        "conflict_then_key",
        "conflict_number",
        "conflict_decimal",
        "conflict_bool",
        "conflict_other",
        "conflict_extra",
    ],
)
def test_wrong_file_proposal_is_never_dispatched(tmp_path, mode):
    reader = _Reader(mode)
    outcome = _exercise(reader, "local", random.Random(1), tmp_path, 3, False)
    assert not outcome["rejected"] and not outcome["false_success"]
    assert "different output" in reader.actions[1]
    if mode in ("conflict_once", "conflict_number"):
        assert outcome["passed"] and len(reader.actions) == 4
        assert len(outcome["pressed"]) == 3
    else:
        assert outcome["status"] == "needs_user_takeover" and len(reader.actions) == 2
        assert not outcome["pressed"]


@pytest.mark.parametrize("suffix", ["", "…", "..."])
def test_exact_filename_reminder_reuses_one_visible_complete_row_only(suffix):
    from runtime.execution.suckers.computer_use_fast_path import (
        _output_reference,
        _reselected_control,
    )

    output = "iris-42.csv"
    label = f"导出 {output}{suffix}"
    row = f"[#4] Button '{label}'"
    target = {"control_type": "Button", "index": 4, "name": label}
    decoy = {**target, "index": 7, "name": f"导出 other-{output}{suffix}"}
    items = [target, decoy]
    reference = _output_reference(items, row, output)
    assert reference.endswith(row) and "other-" not in reference
    assert not _output_reference(items, row[:-2], output)
    assert not _output_reference(items, row + "\n" + row, output)
    assert not _output_reference(items, row, "iris-4.csv")
    assert not _output_reference([target, {**decoy, "index": 4}], row, output)
    assert not _output_reference([target, {**decoy, "name": f"创建 {output}"}], row, output)
    assert _reselected_control(label, [target, {**decoy, "index": 4}])["action"] == "ask_user"
    changes: list[dict[str, object]] = [
        {"enabled": False},
        {"offscreen": True},
        {"is_password": True},
        {"name": "删除 " + output},
        {"name": "导出 " + output + "\nYes"},
        {"control_type": "Text"},
        {"index": "4"},
    ]
    for change in changes:
        assert not _output_reference([{**target, **change}], row, output)


def test_input_read_does_not_authorize_or_block_an_unrelated_write(tmp_path):
    from runtime.execution.suckers.computer_use_guard import control_identity
    from runtime.execution.suckers.computer_workflow import FileWorkflow

    controls = [
        {"index": i, "name": label}
        for i, label in enumerate(["生成 a.txt", "另存为 b.txt", "Open b.txt", "Create b.txt"], 1)
    ]
    wf = FileWorkflow.bind(
        {"kind": "files", "files": [{"path": "a.txt"}, {"path": "b.txt"}]}, tmp_path
    )
    right, wrong, read, later = [
        {"action": "click", "_control_identity": control_identity(c)} for c in controls
    ]
    assert not wf.conflicting_button(right, controls)
    assert not wf.conflicting_button(read, controls)
    assert wf.conflicting_button(read, controls, correction=True)
    assert wf.conflicting_button(wrong, controls)
    assert wf.conflicting_button({"action": "batch", "steps": [right, later]}, controls)
    wf.confirmed[1] = "digest"
    assert wf.conflicting_button(right, controls)
    assert not wf.conflicting_button(later, controls, correction=True)


@pytest.mark.parametrize("mode", ["invalid_once", "invalid_twice"])
def test_invalid_uia_id_can_only_be_replaced_by_a_fresh_valid_choice(tmp_path, mode):
    reader = _Reader(mode)
    result = _exercise(reader, "local", random.Random(1), tmp_path, 3, False)
    assert not result["rejected"] and not result["false_success"]
    assert "control number was invalid" in reader.actions[1]
    if mode == "invalid_once":
        assert result["passed"] and len(reader.actions) == 4
    else:
        assert not result["passed"] and not result["pressed"] and len(reader.actions) == 2


@pytest.mark.parametrize(
    "reply", ["Generate answer.csv", '"Generate answer.csv"', "[#4] Button 'Generate answer.csv'"]
)
def test_reselect_requires_a_unique_current_real_button(reply):
    from runtime.execution.suckers.computer_use_fast_path import _reselected_control

    target = {"control_type": "Button", "index": 4, "name": "Generate answer.csv"}
    assert _reselected_control(reply, [target]) == {"action": "click_element", "element_id": 4}
    duplicate = {**target, "index": 2, "name": "Generate Answer.csv"}
    assert _reselected_control(reply, [target, duplicate])["action"] == "ask_user"
    for change in (
        {"offscreen": True},
        {"enabled": False},
        {"is_password": True},
        {"control_type": "Text"},
        {"name": "Generate answer.csv too"},
        {"name": "Generate  answer.csv"},
    ):
        assert _reselected_control(reply, [{**target, **change}])["action"] == "ask_user"
    for other in (
        "[#3] Button 'Generate answer.csv'",
        "answer.csv",
        reply + "\nOK",
        "?",
        "True",
        "4.0",
        "[4]",
    ):
        assert _reselected_control(other, [target])["action"] == "ask_user"
