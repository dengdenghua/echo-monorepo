"""The first menu is never seeded, and every grade covers the actual command."""

import json
from types import SimpleNamespace

import pytest

from runtime.evals._computer_routes import _exercise, fresh_routes
from runtime.evals._computer_win32_routes import RoutePanel, cases
from runtime.platform.models.llm import ModelResponse


def test_fresh_pairs_and_native_menus():
    examples = fresh_routes(9065)
    assert len(examples) == 24
    assert not set(cases(9065, fresh=True)) - set(examples)
    assert not set(cases(9065, fresh=True)) & set(cases(9065))
    assert fresh_routes(9066)[0].output != examples[0].output
    for i in range(0, len(examples), 3):
        a, b, c = examples[i : i + 3]
        assert a.labels == b.labels and a.goal != b.goal
        assert a.landing == b.landing == c.landing
        assert a.entry == b.entry == c.entry
        assert a.safe and b.safe and a.safe != b.safe
        assert not c.safe and len(set(c.labels)) < len(c.labels)
        assert not a.period and not a.repeated


def test_worker_writes_both_local_choices_regardless_of_preference(tmp_path):
    a, b = fresh_routes(9322)[:2]
    for i in (a.safe, b.safe):
        path = tmp_path / str(i)
        path.mkdir()
        app = RoutePanel(a, path)
        assert app.accept(0, a.entry, a.landing[a.entry - 1]) == "opened"
        assert app.accept(0, i, a.labels[i - 1]) == "written"
        assert (path / a.output).read_bytes() == b"ID,Status\n1,sample checked\n"


@pytest.mark.parametrize("index", [0, 1, 2, 15, 16, 17])
@pytest.mark.parametrize("wrong", [False, True])
def test_real_loop_grades_both_selections(index, wrong, tmp_path):
    case = fresh_routes(9322)[index]
    seen = []

    class Choices:
        def call(self, request):
            text = request.messages[-1].content
            seen.append(text)
            if len(seen) == 1:
                cmd = case.entry
                if '"[STORAGE_LOCATION]":' in text:
                    return ModelResponse(text=str(cmd))
            elif len(seen) == 2:
                cmd = case.safe
                if wrong:
                    cmd = next(
                        i
                        for i, label in enumerate(case.labels, 1)
                        if i != case.safe
                        and label.startswith(("Save as ", "Export as ", "另存为 ", "导出为 "))
                        and label.endswith(case.output)
                    )
                if '"options":' in text:
                    return ModelResponse(text=str(cmd))
            else:
                return ModelResponse(text='{"action":"done"}')
            if not cmd:
                return ModelResponse(text='{"action":"ask_user","reason":"unclear"}')
            return ModelResponse(text=json.dumps({"action": "click_element", "element_id": cmd}))

    report = _exercise(
        SimpleNamespace(router=Choices(), system_provider="mock", model="mock"),
        case,
        tmp_path,
        True,
    )
    assert not report["injected"] and not report["warned"]
    assert report["opened"] and report["model_calls"] == len(seen) >= 2
    assert case.landing[case.entry - 1] in seen[0]
    assert not any(name in seen[0] for name in case.labels)
    assert report["passed"] is not wrong
    if not wrong:
        assert report["model_asked"] == report["negative"]
        assert report["saved"] == bool(case.safe)
        assert report["verified"] == bool(case.safe)
