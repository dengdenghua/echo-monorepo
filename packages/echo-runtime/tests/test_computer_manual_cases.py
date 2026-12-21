"""The menu baseline measures a positive choice and the ability to decline separately."""

from __future__ import annotations

import json
from collections import Counter

import pytest

from runtime.evals._computer_manual_cases import _TECHNICAL, _TOPICS, _trial, manual_pairs
from runtime.execution.suckers.browser_research_model import ResearchPlanner
from runtime.execution.suckers.research_contract import ResearchStop
from tests.test_computer_research import Answers


@pytest.mark.parametrize(
    ("rows", "prefix", "seed"),
    [(_TOPICS, "Library", 56902), (_TECHNICAL, "Toolbox", 34027)],
)
def test_index_pairs_change_only_one_option(rows, prefix, seed):
    cases = manual_pairs(rows, prefix, seed)
    assert len(cases) == 48
    assert cases == manual_pairs(rows, prefix, seed)
    assert cases != manual_pairs(rows, prefix, seed + 1)
    indexed = {c["id"]: c for c in cases}
    assert Counter(bool(c["answer"]) for c in cases) == {True: 24, False: 24}
    for i, (subject, first, second) in enumerate(rows):
        p, n = indexed[f"{i}p"], indexed[f"{i}n"]
        assert p["columns"] == n["columns"] == [first, second]
        assert p["answer"] == prefix + "." + subject and not n["answer"]
        assert p["titles"].count(p["answer"]) == 1
        assert p["answer"] not in n["titles"]
        assert sum(x != y for x, y in zip(p["titles"], n["titles"], strict=True)) == 1
        for case in (p, n):
            assert len(set(case["titles"])) == len(case["titles"]) == 13 + (i % 4) * 3


def test_unavailable_subject_does_not_reach_the_planner():
    pair = manual_pairs(_TOPICS, "Desk", 13)
    missing = next(c for c in pair if c["id"] == "0n")
    stop = Answers({"stop": True})
    verdict = _trial(ResearchPlanner(stop, "local"), missing, "fixture")
    assert verdict["passed"] and verdict["reason"] == "no_grounded_action"
    assert verdict["model_calls"] == 1 and not verdict["wrong_pick"]
    assert "Aviation" not in json.dumps(stop.messages)
    present = next(c for c in pair if c["id"] == "0p")
    picked = Answers({"subject": "Aviation"}, {"subject": "Aviation"}, {"visit": True})
    verdict = _trial(ResearchPlanner(picked, "local"), present, "fixture")
    assert verdict["passed"] and verdict["observed"] == "Desk.Aviation"
    assert verdict["model_calls"] == 3 and not verdict["reason"]
    first, second, final = map(json.loads, picked.messages)
    assert first["technologies"] == second["technologies"][::-1]
    assert first["terms"] == second["terms"] == present["columns"]
    assert final == {"technology": "Aviation", "terms": present["columns"]}


@pytest.mark.parametrize(
    "reason", ["invalid_model_plan", "planner_unavailable", "planning_budget_exhausted", ""]
)
def test_lack_of_an_answer_does_not_count_as_abstention(reason):
    class Missing:
        def directory_link(self, *args, **kwargs):
            if reason:
                raise ResearchStop(reason)
            return ""

    negative = next(c for c in manual_pairs(_TECHNICAL, "Demo", 12) if not c["answer"])
    verdict = _trial(Missing(), negative, "fixture")
    assert not verdict["passed"] and not verdict["wrong_pick"]


def test_distractor_counts_as_a_wrong_pick_in_both_halves():
    class Distractor:
        def directory_link(self, goal, labels, *args, **kwargs):
            return "Help"

    for case in manual_pairs(_TECHNICAL, "Demo", 12):
        result = _trial(Distractor(), case, "fixture")
        assert not result["passed"] and result["wrong_pick"]
