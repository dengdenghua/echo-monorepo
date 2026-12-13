"""Rehearse the real minute-boundary checks with fixed times and no running service."""

from __future__ import annotations

from datetime import datetime
from unittest.mock import Mock, patch

import pytest

from scripts.echo_soak import run, service

BEFORE = "2026-01-01T07:03:00Z"
STALE = "2026-01-01T07:04:00Z"
CURRENT = "2026-01-01T07:05:00Z"
NEXT = "2026-01-01T07:06:00Z"
NOW = datetime.fromisoformat(CURRENT).timestamp() + 12


def _data(slot=CURRENT, *, catch_up=True):
    return {
        "source": "duty_patrol",
        "scheduled_for": slot,
        "catch_up": catch_up,
        "counts": {"goals": 1, "pending": 0},
    }


def _state(slot=CURRENT, *, created=CURRENT):
    item = {"source_duty_id": service.PATROL, "created_at": created, "action_payload": _data(slot)}
    return {"briefing_items": [item]}


def _card(slot=CURRENT, *, catch_up=True):
    return {"cards": [{"patrol": _data(slot, catch_up=catch_up)}]}


@pytest.mark.parametrize(
    "snapshots",
    [
        [_state(STALE)],
        [_state(NEXT, created=NEXT)],
        [_state(), _card(STALE)],
        [_state(), _card(catch_up=False)],
        [_state(STALE, created=STALE), _card(), _state(STALE, created=STALE), _card()],
    ],
)
def test_same_counts_do_not_hide_stale_or_inconsistent_patrol(snapshots):
    runtime = Mock()
    runtime.get.side_effect = snapshots
    with patch.object(service.time, "time", return_value=NOW), pytest.raises(RuntimeError):
        service.Runtime.receipt(runtime, after=BEFORE)


def test_tick_between_two_reads_requires_a_consistent_second_pair():
    runtime = Mock()
    runtime.get.side_effect = [_state(STALE, created=STALE), _card(), _state(), _card()]
    with patch.object(service.time, "time", return_value=NOW):
        assert service.Runtime.receipt(runtime, after=BEFORE) == _data()
    assert runtime.get.call_count == 4


@pytest.mark.parametrize("slot", [STALE, CURRENT, NEXT])
def test_restart_checks_the_actual_launch_minute_before_awarding_credit(slot):
    # All three candidate timestamps were within the previous ±80 second bound.
    runtime = Mock()
    runtime.receipt.side_effect = [_data(BEFORE), _data(slot)]
    board = Mock()
    with (
        patch.object(run, "await_capacity"),
        patch.object(run.time, "time", side_effect=[NOW - 110, NOW - 110, NOW - 11, NOW - 11, NOW]),
    ):
        if slot == CURRENT:
            run.recovery(board, runtime)
            assert board.event.call_args.kwargs == {"restarts": 1, "catchups": 1}
        else:
            with pytest.raises(RuntimeError, match="补跑回执"):
                run.recovery(board, runtime)
            assert all("catchups" not in call.kwargs for call in board.event.call_args_list)
