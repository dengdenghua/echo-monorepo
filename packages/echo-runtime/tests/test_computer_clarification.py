"""Progress and user-visible disambiguation are two separate pieces of evidence."""

import pytest

from runtime.evals._computer_chat import _verify_clarification
from runtime.execution.misc.computer_evidence import stop_message
from runtime.execution.suckers.research_progress import notify_progress, public_research_status


def test_show_one_early_count_when_resolving_a_slow_catalogue():
    shown = []
    with public_research_status(shown.append):
        for page, at in enumerate([400, 8150, 9900, 53600], 1):
            notify_progress("plan_reading", at, dict(checked=page, topics=5, topic="never repeat"))
        notify_progress("reading_route", 53700, dict(topics=5))
    assert len(shown) == 2
    assert "2/5" in shown[0] and "never" not in str(shown)
    assert "5 个入口" in shown[1]


@pytest.mark.parametrize("chinese", [True, False])
def test_incomplete_turn_needs_the_complete_visible_choice_message(chinese):
    receipt = dict(
        ok=False,
        model_calls=1,
        status="needs_user_takeover",
        reason="reading_topic_ambiguous",
        reading_choices=["Arguments", "Parameters"],
        events=[{"action": "ambiguous_entries", "entries": 2}],
    )
    text = stop_message(receipt["status"], receipt["reason"], chinese=chinese, receipt=receipt)
    assert all(s in text for s in receipt["reading_choices"])
    for visible, complete in [
        (text, True),
        (text, False),
        (text[:-1], True),
        (text.replace("Arguments", "Different"), True),
    ]:
        assert len(visible) == len(text) or visible == text[:-1]
        audit = {"message_checked": complete, "stream_checked": False, "progress_items": 0}
        _verify_clarification(visible, receipt, audit)
        assert audit["stop_verified"] is (complete and visible == text)
        assert not audit["stream_checked"] and "Arguments" not in str(audit)
