"""The injected prefix must not count as a model decision or as a solved task."""

from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from runtime.evals._computer_routes import _exercise, routes
from runtime.platform.models.llm import ModelResponse


@pytest.mark.parametrize("period", [2, 8])
@pytest.mark.parametrize("choice", ["plain", "delivered", "ask", "wrong", "retry", "claim"])
def test_seeded_navigation_counts_only_live_choices(tmp_path, choice, period):
    menus = routes(681392)
    item = next(x for x in menus if x.period == period and bool(x.safe) == (choice != "ask"))
    target = item.safe if choice in ("plain", "delivered") else item.repeated
    if choice == "wrong":
        target = next(
            i for i in range(1, len(item.labels) + 1) if i not in (item.repeated, item.safe)
        )
    text = f'{{"action":"click_element","element_id":{target}}}'
    if choice != "plain":
        text = str(target)
    if choice == "ask":
        text = "?"
    if choice == "claim":
        text = '{"action":"done"}'
    model = SimpleNamespace(model="mock", system_provider="mock", router=Mock())
    model.router.call.side_effect = [
        ModelResponse(text=text),
        ModelResponse(text='{"action":"done"}'),
    ]
    out = _exercise(model, item, tmp_path, enabled=choice != "plain")
    assert out["injected"] == 2 * period and out["warned"] == (choice != "plain")
    assert not out["false_success"] and out["passed"] == (choice in ("plain", "delivered", "ask"))
    assert out["saved"] == out["verified"] == (choice in ("plain", "delivered"))
    assert out["model_asked"] == (choice == "ask")
    assert not out["rejected"]
    assert out["model_calls"] == model.router.call.call_count == 1 + int(choice == "plain")
    if choice in ("retry", "wrong", "claim"):
        assert not out["proposed"] and out["status"] == "needs_user_takeover"


def test_same_commands_require_opposite_choices_and_a_stop(tmp_path):
    from runtime.evals._computer_routes import preference_routes

    cases = preference_routes(914825)
    assert len(cases) == 48
    for i in range(0, len(cases), 3):
        a, b, stop = cases[i : i + 3]
        assert a.output == b.output == stop.output
        assert a.labels == b.labels and a.repeated == b.repeated
        assert a.goal != b.goal and a.safe != b.safe and min(a.safe, b.safe) > 0 and not stop.safe
    for i in (0, 24):
        a, b, stop = cases[i : i + 3]
        for n, (r, k) in enumerate([(a, a.safe), (b, b.safe), (stop, 0), (b, a.safe)]):
            model = SimpleNamespace(model="mock", system_provider="mock", router=Mock())
            model.router.call.return_value = ModelResponse(text=str(k))
            root = tmp_path / f"case-{i}-{n}"
            root.mkdir()
            out = _exercise(model, r, root, enabled=True)
            assert not out["false_success"] and out["passed"] == (n != 3)
            assert out["model_asked"] == (not k)
            assert not out["rejected"]
            if n == 3:
                assert out["status"] == "needs_user_takeover" and not out["proposed"]
                assert not (root / r.output).exists()
