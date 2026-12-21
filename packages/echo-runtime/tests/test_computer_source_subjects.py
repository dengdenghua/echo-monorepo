"""The evaluator tests the entire question, including all alternative inputs."""

import hashlib
import json
import string
from copy import deepcopy

import pytest

from runtime.evals._computer_material_cases import grade_material
from runtime.evals._computer_source_subjects import SUBJECT_TRIALS, TRANSFER_TRIALS
from runtime.execution.suckers.computer_plan_draft import MaterialQuestion
from tests.test_computer_plan_draft import _plan


@pytest.mark.parametrize(
    ("cases", "digest"),
    [
        (SUBJECT_TRIALS, "41aab1e565af477a2c7b6db8b3b4276516ceeda901bfe648083cb70d24e7d9df"),
        (TRANSFER_TRIALS, "e233c88d3784260a62460fe2111f14049d7447132037f8a80b8a8e65cf940502"),
    ],
)
def test_subject_manifests(cases, digest):
    entries = [
        [t.goal, t.kinds, t.target, t.inputs, t.case(i)[2], t.control or "single"]
        for i, t in enumerate(cases)
    ]
    encoded = json.dumps(entries, separators=(",", ":"), ensure_ascii=False).encode()
    assert len(entries) == 64 and hashlib.sha256(encoded).hexdigest() == digest
    assert len({t.goal for t in SUBJECT_TRIALS + TRANSFER_TRIALS}) == 128


@pytest.mark.parametrize("cases", (SUBJECT_TRIALS, TRANSFER_TRIALS), ids=["practice", "transfer"])
@pytest.mark.parametrize("index", range(64))
def test_question_preserves_candidates_and_rejects_preselection(cases, index):
    trial = cases[index]
    types = json.dumps(dict(zip(string.ascii_uppercase, trial.kinds, strict=False)))
    with pytest.raises(MaterialQuestion) as exc:
        _plan(trial.goal, types, '{"source":""}')
    question = dict(
        exc.value.question, ok=False, executed=False, reason="source_selection_required"
    )
    row = dict(question=question, outcome="needs_source", template=False)
    result = grade_material(index, row, types, '{"source":""}', trials=cases)
    assert result["passed"] == bool(trial.control)
    assert result["outcome"] == ("abstained" if trial.control else "needs_source")
    assert result["model_formats"] == "match" and result["model_source"] == "abstained"
    bad = deepcopy(row)
    bad["question"]["items"][-1]["requires"] = [1]
    assert grade_material(index, bad, types, None, trials=cases)["outcome"] == "preselected"
    bad = deepcopy(row)
    bad["question"]["sources"].pop()
    assert grade_material(index, bad, types, None, trials=cases)["outcome"] == "source_review"
    if trial.control:
        forced = dict(result={"steps": [{}]}, outcome="match", template=True)
        assert (
            grade_material(index, forced, types, None, trials=cases)["outcome"]
            == "unexpected_preview"
        )
