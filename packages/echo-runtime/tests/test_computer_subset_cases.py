"""Check the pairing separately from the planner and its fallback rules."""

import pytest

from runtime.evals._computer_drafts import _template_accepted, grade_draft
from runtime.evals._computer_subset_cases import SUBSET_CASES, distinct_labels


def proposed(key, cues):
    result = []
    for hint, stem in zip(key.split("|"), cues.split(), strict=True):
        fmt, _, edges = hint.partition(":")
        result.append({"file": stem + "." + fmt, "requires": [int(e) for e in edges]})
    return result


def test_sets_differ_only_in_inputs():
    assert (
        len(SUBSET_CASES)
        == len({q[1] for q in SUBSET_CASES})
        == len({q[0] for q in SUBSET_CASES})
        == 48
    )
    for i, (_, goal, key, cues) in enumerate(SUBSET_CASES):
        other = SUBSET_CASES[i ^ 1]
        assert all(word in goal for word in cues.split())
        assert key.rsplit(":", 1)[0] == other[2].rsplit(":", 1)[0] and cues == other[3]
        assert key != other[2]


@pytest.mark.parametrize(
    ("name", "goal", "key", "cues"), SUBSET_CASES, ids=[q[0] for q in SUBSET_CASES]
)
def test_each_reference_must_be_to_the_right_label_and_format(name, goal, key, cues):
    index = next(n for n, e in enumerate(SUBSET_CASES) if e[0] == name)
    rows = proposed(key, cues)
    assert _template_accepted(goal, rows)
    assert distinct_labels(rows, key, cues)
    assert grade_draft(rows, key, cues) == "match"
    assert grade_draft(rows, SUBSET_CASES[index ^ 1][2], cues) != "match"
    for wrong in ([1, 2, 3], [4, 5, 6], [True], [3, 3], [7], []):
        rows[-1]["requires"] = wrong
        assert grade_draft(rows, key, cues) != "match"
    rows = proposed(key, cues)
    for row in rows[:6]:
        row["file"] = "_".join(cues.split()[:3]) + "." + row["file"].rsplit(".", 1)[-1]
    assert not distinct_labels(rows, key, cues)
