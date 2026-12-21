"""An output per named source must preserve identity, even on the same graph."""

from copy import deepcopy

import pytest

from runtime.evals._computer_drafts import drafts, grade_draft
from runtime.evals._computer_identity_cases import IDENTITY_CASES, check_identity


def example(key, cues):
    result = []
    for record, name in zip(key.split("|"), cues.split(), strict=True):
        kind, _, ids = record.partition(":")
        result.append(dict(file=f"{name}.{kind}", requires=list(map(int, ids))))
    return result


@pytest.mark.parametrize("slot", range(len(IDENTITY_CASES)))
def test_conversion_retains_the_right_input(slot):
    _, goal, key, cues = IDENTITY_CASES[slot]
    _, parallel, shared, other = IDENTITY_CASES[slot ^ 1]
    assert key == shared and goal != parallel
    assert all(term in goal for term in cues.split())
    rows = example(key, cues)
    n = len(rows) // 2
    assert grade_draft(rows, key, cues) == "match"
    assert check_identity(rows, cues)
    assert not check_identity(rows, other)
    assert grade_draft(rows, shared, other) == "titles"

    # A consumer that joins both names can pass a loose substring check.
    smeared = deepcopy(rows)
    smeared[n]["file"] = cues.split()[1] + "_" + smeared[n]["file"]
    assert grade_draft(smeared, key, cues) == "match"
    assert not check_identity(smeared, cues)

    swapped = deepcopy(rows)
    swapped[n]["requires"], swapped[n + 1]["requires"] = [2], [1]
    assert grade_draft(swapped, key) == "match"
    assert not check_identity(swapped, cues)
    swapped[n], swapped[n + 1] = swapped[n + 1], swapped[n]
    assert not check_identity(swapped, cues)

    reordered = deepcopy(rows)
    reordered[n], reordered[n + 1] = reordered[n + 1], reordered[n]
    assert check_identity(reordered, cues)
    reordered[-1]["requires"][0] = 1
    assert not check_identity(reordered, cues)


def test_changing_only_which_group_is_consumed_cannot_share_a_passing_graph():
    from runtime.evals._computer_identity_cases import LINEAGE_CASES

    assert len(LINEAGE_CASES) == 16
    for i, (_, goal, key, cues) in enumerate(LINEAGE_CASES):
        _, other, alternative, shared = LINEAGE_CASES[i ^ 1]
        assert goal != other and shared == cues
        assert key.split("|")[:-1] == alternative.split("|")[:-1] and key != alternative
        steps = example(key, cues)
        assert grade_draft(steps, key, cues) == "match"
        assert grade_draft(steps, alternative, cues) == "links"
        assert check_identity(steps, cues, originals=i % 2 == 0)
        assert not check_identity(steps, cues, originals=i % 2 != 0)


def test_identity_uses_the_named_draft_runner():
    assert len({g for _, g, _, _ in IDENTITY_CASES}) == 32
    for args in (dict(identity=True), dict(identity=True, groups=True, roles_seed=22)):
        with pytest.raises(ValueError, match="choose one"):
            drafts(None, **args)


def test_scoring_the_initial_graph_does_not_apply_the_final_reference():
    from runtime.evals._computer_drafts import initial_graph

    goal = "Create two MD files named West and East. Convert each to a DOCX. Combine both original MD files into a TXT summary."
    key = "md|md|docx:1|docx:2|txt:12"
    counts = "MD:2\nDOCX:2\nTXT:1"
    assert initial_graph(goal, key, counts, "MD->DOCX\nMD->TXT") == "match"
    assert initial_graph(goal, key, counts, "MD->DOCX->TXT") == "links"
    assert initial_graph(goal, key, counts.replace("2", "1"), "MD->DOCX->TXT") == "format"
    assert initial_graph(goal, key, counts, None) == "invalid"
    assert initial_graph(goal, key, "MD:0", "MD->DOCX->TXT") == "invalid"
    assert initial_graph(goal, key, counts, "MD->DOCX->TXT->MD") == "invalid"
    assert (
        initial_graph(goal, key, counts.replace("DOCX:2", "DOCX:3"), "MD->DOCX->TXT") == "invalid"
    )
