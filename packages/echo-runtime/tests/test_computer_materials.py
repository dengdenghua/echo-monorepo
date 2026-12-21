"""Decisions among three to six materials must survive wrong or inconclusive votes."""

from __future__ import annotations

import json
import string
from copy import deepcopy

import pytest

from runtime.evals._computer_drafts import _template_accepted, grade_draft
from runtime.evals._computer_material_cases import MATERIAL_CASES, TRIALS, grade_material
from runtime.execution.suckers.computer_plan_draft import MaterialQuestion
from runtime.execution.suckers.computer_plan_needs import (
    UnresolvedMaterial,
    choose_material,
    material_index,
)
from runtime.execution.suckers.computer_plan_purpose import capability
from tests.test_computer_plan_draft import _plan


def _votes(n: int, answer: int):
    letters = string.ascii_uppercase[:n]
    second = answer if n == 2 else (answer + 1) % n
    return (
        json.dumps({"source": letters[(answer - 1) % n]}),
        json.dumps(
            {
                key: (int(i == second) if n == 2 else ("yes" if i == second else "no"))
                for i, key in enumerate(letters)
            }
        ),
    )


@pytest.mark.parametrize(("count", "answer"), [(n, a) for n in range(2, 7) for a in range(n)])
def test_ballot_rotation_is_a_derangement_even_with_an_odd_number_of_options(count, answer):
    phrases = ["rose", "boat", "cello", "clock", "plane", "shoe"][:count]
    calls = []
    replies = iter(_votes(count, answer))

    def ask(system, payload, budget):
        calls.append((system, payload))
        return next(replies)

    assert choose_material(phrases, "the category", ask) == answer
    first, second = calls
    assert first[0] != second[0] and set(first[1]) == {"category", "groups"}
    assert first[1]["category"] == second[1]["category"] == "category"
    labels = first[1]["groups"]
    assert set(labels.values()) == set(phrases)
    if count == 2:
        assert set(second[1]) == {"category", *labels}
        answers = {key: second[1][key] for key in labels}
    else:
        assert set(second[1]) == {"category", "groups"}
        answers = second[1]["groups"]
    assert set(answers) == set(labels)
    assert all(text != answers[key] for key, text in labels.items())
    assert list(labels.values()) == phrases[1:] + phrases[:1]
    assert list(answers.values()) == (phrases if count == 2 else phrases[-1:] + phrases[:-1])
    first_vote, second_vote = _votes(count, answer)
    letter = json.loads(first_vote)["source"]
    assert json.loads(second_vote)[letter] in (0, "no")
    repeat = json.dumps(
        {
            key: int(key == letter) if count == 2 else ("yes" if key == letter else "no")
            for key in labels
        }
    )
    same_slot = iter((first_vote, repeat))
    with pytest.raises(UnresolvedMaterial):
        choose_material(phrases, "category", lambda *_: next(same_slot))


@pytest.mark.parametrize("count", [0, 1, -1, 7, True, 3.0])
def test_invalid_choice_count_does_not_bind_a_letter(count):
    with pytest.raises(ValueError):
        material_index('{"source":"A"}', count)


@pytest.mark.parametrize(
    "bad",
    [
        '{"source":"G"}',
        '{"source":"AB"}',
        '{"source":true}',
        '{"source":"B","source":"A"}',
        '{"source":"A","input":"B"}',
        '{"source":null}',
        '{"source":["A"]}',
    ],
)
def test_malformed_nominations_do_not_prompt_for_a_user_choice(bad):
    with pytest.raises(ValueError) as e:
        choose_material(["分区甲", "分区乙", "分区丙"], "门店", lambda *_: bad)
    assert not isinstance(e.value, UnresolvedMaterial)


@pytest.mark.parametrize(
    "bad",
    [
        '{"A":"no","B":"yes"}',
        '{"A":"no","B":"yes","C":false}',
        '{"A":"no","B":"yes","C":"maybe"}',
        '{"A":"no","B":"yes","C":"no","D":"no"}',
        '{"A":"no","B":"yes","C":"no","C":"no"}',
        '{"A":0,"B":1,"C":0}',
    ],
)
def test_independent_vote_must_cover_all_and_only_the_candidates(bad):
    replies = iter(['{"source":"A"}', bad])
    with pytest.raises(ValueError) as e:
        choose_material(["分区甲", "分区乙", "分区丙"], "门店", lambda *_: next(replies))
    assert not isinstance(e.value, UnresolvedMaterial)


def test_repeated_or_unverified_materials_do_not_produce_a_preview():
    with pytest.raises(UnresolvedMaterial):
        choose_material(
            ["Fruit", "Grain", "fruit"], "food", lambda *_: pytest.fail("duplicate option")
        )
    trial = TRIALS[0]
    formats = json.dumps(dict(zip(string.ascii_uppercase, trial.kinds, strict=False)))
    for votes in [
        ('{"source":""}',),
        ('{"source":"A"}', '{"A":"no","B":"yes","C":"yes"}'),
        ('{"source":"C"}', '{"A":"no","B":"no","C":"no"}'),
        ("{}", formats),
    ]:
        with pytest.raises(MaterialQuestion) as exc:
            if votes[0] == "{}":
                _plan(trial.goal, *votes)
            else:
                _plan(trial.goal, formats, *votes)
        question = exc.value.question
        assert question["sources"] == [1, 2, 3] and question["target"] == 4
        assert "steps" not in question and "inferred_inputs" not in question
        assert [x["requires"] for x in question["items"]] == [[], [], [], None]


def test_materials_above_the_supported_size_never_default_to_a_subset():
    goal = "".join(f"整理第{n}区采购明细，各列用逗号分隔。" for n in range(1, 8))
    goal += "依据文具资料制作展示，逐页投影并附讲者备注。"
    with pytest.raises(ValueError, match="too many possible materials"):
        _plan(goal, json.dumps({k: "csv" if k != "H" else "pptx" for k in "ABCDEFGH"}))


@pytest.mark.parametrize("n", range(64))
def test_material_case_and_independent_counterfactual_grading(n):
    trial = TRIALS[n]
    label, goal, key, _ = MATERIAL_CASES[n]
    assert goal == trial.goal and label == f"material-{n + 1:02d}"
    formats = json.dumps(dict(zip(string.ascii_uppercase, trial.kinds, strict=False)))
    if trial.control:
        with pytest.raises(MaterialQuestion) as exc:
            _plan(goal, formats, '{"source":""}')
        q = dict(exc.value.question, ok=False, executed=False, reason="source_selection_required")
        row = dict(question=q, outcome="needs_source", template=False)
        grade = grade_material(n, row, formats, '{"source":""}')
        assert grade["passed"] and grade["outcome"] == "abstained"
        assert grade["model_source"] == "abstained"
        assert not grade_material(
            n, dict(result={"steps": [{}]}, outcome="match", template=True), formats, None
        )["passed"]
        q["items"][-1]["requires"] = [1]
        assert not grade_material(n, row, formats, None)["passed"]
        q["items"][-1]["requires"] = None
        q["sources"].pop()
        assert not grade_material(n, row, formats, None)["passed"]
        return
    selected = trial.options.index(trial.inputs[0])
    nomination, verification = _votes(len(trial.options), selected)
    draft = _plan(goal, formats, nomination, verification)
    assert draft["model_calls"] == 3
    assert grade_draft(draft["steps"], key) == "match"
    assert _template_accepted(goal, draft["steps"], None, draft["sentence_groups"])
    row = dict(result=draft, outcome="match", template=True)
    grade = grade_material(n, row, formats, nomination)
    assert grade["passed"] and grade["model_source"] == "match"
    assert not grade_material(n ^ 1, row, formats, nomination)["passed"]
    bad = deepcopy(row)
    bad["result"]["inferred_inputs"] = []
    assert not grade_material(n, bad, formats, nomination)["passed"]
    assert not grade_material(n, dict(row, template=False), formats, nomination)["passed"]


@pytest.mark.parametrize(("count", "correct"), [(n, a) for n in range(3, 7) for a in range(n)])
@pytest.mark.parametrize("suffix", ["明细", " details"])
def test_common_labels_are_rebound_from_both_votes(count, correct, suffix):
    from runtime.execution.suckers.computer_plan_needs import SUBJECT_PROMPT, captions

    names = ["oak", "novels", "crayons", "watches", "axes", "buses"][:count]
    originals = [label + suffix for label in names]
    target = names[correct]
    calls = []

    def ask(system, question, limit):
        calls.append(question)
        assert set(question) == {"groups", "category"}
        assert question["category"] == "topic"
        groups = question["groups"]
        assert set(groups.values()) == set(names)
        if len(calls) == 1:
            assert system == SUBJECT_PROMPT
            return json.dumps({"source": next(k for k, v in groups.items() if v == target)})
        assert system != SUBJECT_PROMPT
        return json.dumps({k: "yes" if v == target else "no" for k, v in groups.items()})

    assert choose_material(originals, "topic" + suffix, ask) == correct
    first, second = [v["groups"] for v in calls]
    assert all(second[k] != v for k, v in first.items())
    assert captions(originals) == originals


@pytest.mark.parametrize("suffix", ["明细", "资料", "文档"])
def test_shared_type_cannot_complete_a_false_topic_bigram(suffix):
    from runtime.execution.suckers.computer_plan_needs import _options, _references

    items = [
        f"整理火星和金星{suffix}，各列用逗号分隔",
        f"整理青石和大理石{suffix}，各列用逗号分隔",
        f"整理玫瑰和百合{suffix}，各列用逗号分隔",
        f"依据卫星{suffix}做会议演示，逐页投影并附讲者备注",
    ]
    clues = _references(items)
    assert clues == [[], [], [], None]
    assert _options(items, clues, ["CSV", "CSV", "CSV", "PPTX"]) == (
        3,
        [0, 1, 2],
        "卫星" + suffix,
    )
    items[-1] = items[-1].replace("卫星", "金星")
    assert _references(items)[-1] == [0]


def test_mixed_descriptions_and_article_are_never_erased_by_substring():
    from runtime.execution.suckers.computer_plan_needs import _common_subjects

    for labels in (
        ["orchid", "dog details", "fish details"],
        ["orchid details", "dog overview", "fish details"],
        ["orchid details", "fish details"],
    ):
        assert _common_subjects(labels, "the topic details") is None
    names = ["the wind", "an apple", "a pear"]
    assert _common_subjects([s + " Details" for s in names], "the topic details") == names
    assert _common_subjects([s + " Details" for s in names], "topic") is None
    for words in (
        ["apple details", "apple  details", "pear details"],
        ["dog details", "the details", "cat details"],
    ):
        with pytest.raises(UnresolvedMaterial):
            choose_material(
                words, "topic details", lambda *_: pytest.fail("empty or duplicate options")
            )


@pytest.mark.parametrize("bad", ["same", "multiple", "none", "wrong", "extra", "missing"])
def test_renamed_candidates_do_not_convert_disagreement_into_a_source(bad):
    first = {}

    def ask(_system, prompt, _limit):
        groups = prompt["groups"]
        if not first:
            first.update(groups)
            return '{"source":"A"}'
        answer = {k: "yes" if v == first["A"] else "no" for k, v in groups.items()}
        if bad == "same":
            answer = {k: "yes" if k == "A" else "no" for k in answer}
        if bad == "multiple":
            answer["A"] = "yes"
        if bad == "none":
            answer = {k: "no" for k in answer}
        if bad == "wrong":
            answer = {k: "yes" if v == first["C"] else "no" for k, v in groups.items()}
        if bad == "extra":
            answer["D"] = "no"
        if bad == "missing":
            answer.pop("B")
        return json.dumps(answer)

    error = ValueError if bad in {"missing", "extra"} else UnresolvedMaterial
    with pytest.raises(error):
        choose_material(
            ["apples details", "grapes details", "pens details"], "the fruit details", ask
        )


def test_tabs_between_fields_mean_tsv_but_spreadsheet_tabs_remain_distinct():
    assert capability("Put tabs between columns") == "TSV"
    assert capability("Update worksheet tabs automatically") == "XLSX"
    assert not capability("Use tabs between fields with commas between fields")
