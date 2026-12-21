"""A direct comparison replaces only text decisions in the synthetic Win32 task."""

import io
import json
import sys
import threading

import pytest

from runtime.evals import _computer_desktop_pair as pair
from runtime.execution.suckers.computer_table_dialogs import _PROMPT
from runtime.execution.suckers.computer_workflow import _RELATIONS
from runtime.platform.models.llm import Message, ModelRequest, ModelResponse


def _call(prompt, data):
    return ModelRequest(
        model="stub",
        messages=[
            Message(role="system", content=prompt),
            Message(
                role="user",
                content=data if isinstance(data, str) else json.dumps(data, ensure_ascii=False),
            ),
        ],
    )


def _fixture(root, mode):
    for name in (
        ".fixture",
        ".purpose",
        ".format-buttons",
        ".discover",
        ".table-dialogs",
        ".socket",
    ):
        (root / name).touch()
    pair.enable(root, mode)
    return pair.DesktopPair(root)


def _requests():
    prompts = pair._PREFIX + "Choose a letter."
    return [
        _call(_RELATIONS, "X 依赖 Y："),
        _call(prompts, {"inspect_windows": {"A": "West", "B": "North"}}),
        _call(prompts, {"output_order": ["New.csv"], "window_offers": {"B": ["New.csv"]}}),
        _call(prompts, {"next_output": "New.csv", "export_buttons": {"C": "New.csv"}}),
        _call(
            _PROMPT,
            {
                "target": "Out.tsv",
                "already_loaded": [],
                "missing_inputs": ["New.csv"],
                "commands": {"A": ["Import table...", "New.csv"], "B": ["Export", "*.csv"]},
            },
        ),
    ]


class _Router:
    def __init__(self):
        self.called = 0

    def call(self, request):
        self.called += 1
        return ModelResponse(text="B")


def test_pair_is_restricted_to_the_private_fixture_and_text(tmp_path):
    with pytest.raises(ValueError):
        pair.enable(tmp_path, "stdin")
    router = _Router()
    untouched = pair.DesktopPair(tmp_path)
    assert untouched.decide(router, _call("other", "not assessed")).text == "B"
    paired = _fixture(tmp_path, "loopback")
    unsafe = [
        _call("other", "{}"),
        _call(pair._PREFIX, {"secret": "unknown"}),
        _call(pair._PREFIX, {"inspect_windows": {"C": r"C:\local\window"}}),
        _call(_RELATIONS, "/local/path"),
        _call(_RELATIONS, "a" * 6000),
    ]
    img = _requests()[1].model_copy(update={"images_b64": ["a"]})
    for request in [img, *unsafe]:
        with pytest.raises(ValueError):
            paired.decide(router, request)
    assert router.called == 1 and paired.turns == []


def test_complete_counts_and_separate_question_and_answer_hashes(tmp_path):
    paired = _fixture(tmp_path, "loopback")
    router = _Router()
    for req in _requests():
        assert paired.decide(router, req).text == "B"
    result = paired.summary(5, 3, 1)
    assert router.called == 5 and result["complete"]
    assert not paired.summary(6, 3, 1)["complete"]
    assert not paired.summary(5, 4, 0)["complete"]
    assert "New.csv" not in repr(result)
    assert len({x["question_sha256"] for x in paired.turns}) == 5
    assert len({x["answer_sha256"] for x in paired.turns}) == 1


def test_terminal_reply_applies_to_its_own_step_only(tmp_path, monkeypatch, capsys):
    paired = _fixture(tmp_path, "stdin")
    router = _Router()
    monkeypatch.setattr(sys, "stdin", io.StringIO("Y -> X\nBA\nB\nC\nA\n"))
    answered = []

    def reader():
        for req in _requests():
            answered.append(paired.decide(router, req).text)

    thread = threading.Thread(target=reader, daemon=True)
    assert pair.service(tmp_path, 1) == 1
    thread.start()
    n = 1
    for _ in range(200):
        n = pair.service(tmp_path, n)
        if n == 6:
            break
        thread.join(0.02)
    thread.join(1)
    assert n == 6 and not thread.is_alive()
    assert answered == ["Y -> X", "BA", "B", "C", "A"] and not router.called
    assert paired.summary(5, 3, 1)["complete"]
    assert capsys.readouterr().out.count("desktop-input") == 5


def test_reject_stale_reply_without_falling_back_to_local_model(tmp_path):
    paired = _fixture(tmp_path, "stdin")
    router = _Router()
    (paired.folder / "a1").write_text('["wrong-digest","B"]', encoding="utf8")
    with pytest.raises(ValueError, match="wrong comparison"):
        paired.decide(router, _requests()[0])
    assert not paired.turns and not router.called
