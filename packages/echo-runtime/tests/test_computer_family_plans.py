"""Source subject, order and review must survive a swap of the requested category."""

from __future__ import annotations

import json

import pytest

from runtime.evals._computer_drafts import _template_accepted
from runtime.evals._computer_paragraph_cases import (
    FAMILY_CASES,
    check_groups,
    expected,
    first_paragraph,
)
from runtime.execution.suckers.computer_plan_needs import (
    _options,
    _references,
    choose_material,
    material_index,
)
from tests.test_computer_plan_draft import _plan
from tests.test_computer_planning import planning_app as planning_app

_REQUEST = (
    "根据{}方面的材料做课堂演示，逐页投影并附讲者备注。"
    "整理梅花和菊花的明细，各列用逗号分隔。"
    "整理鲸和海豚的明细，各列用逗号分隔。"
)
_TYPES = '{"A":"pptx","B":"csv","C":"csv"}'
# The names below refer to the user's ordering, independent of ballot position.
_FIRST = '{"source":"B"}'
_SECOND = '{"source":"A"}'
_CHECKS = {_FIRST: '{"A":1,"B":0}', _SECOND: '{"A":0,"B":1}'}


@pytest.mark.parametrize(
    ("topic", "choice", "selected"), [("花卉", _FIRST, 1), ("哺乳动物", _SECOND, 2)]
)
def test_reordered_paragraph_binds_a_subject_to_the_model_choice(topic, choice, selected):
    goal = _REQUEST.format(topic)
    plan = _plan(goal, _TYPES, choice, _CHECKS[choice])
    assert plan["model_calls"] == 3 and not plan["retried_batches"]
    assert plan["sentence_groups"] == [[2], [3], [1]]
    assert plan["steps"] == [
        {"file": "梅花和菊花.csv", "requires": []},
        {"file": "鲸和海豚.csv", "requires": []},
        {"file": topic + ".pptx", "requires": [selected]},
    ]
    assert plan["inferred_inputs"] == [3] and not plan["generic_names"]
    assert _template_accepted(goal, plan["steps"], None, plan["sentence_groups"])


def test_two_distinct_readings_have_no_previous_answer_or_filename():
    options = [
        "List shoes and boots with commas between fields",
        "List oak and pine with commas between fields",
    ]
    calls = []

    def ask(system, prompt, limit):
        calls.append((system, prompt, limit))
        return _SECOND if len(calls) == 1 else _CHECKS[_SECOND]

    assert choose_material(options, "the trees material", ask) == 1
    assert len(calls) == 2 and calls[0][0] != calls[1][0]
    assert calls[0][1] == {
        "category": "trees",
        "groups": {"A": "oak and pine", "B": "shoes and boots"},
    }
    assert calls[1][1] == {"category": "trees", "A": "shoes and boots", "B": "oak and pine"}


@pytest.mark.parametrize(
    "bad",
    [
        "null",
        "[]",
        "",
        "A",
        '{"source":"C"}',
        '{"source":"a"}',
        '{"source":false}',
        '{"source":null}',
        '{"source":""}',
        '{"source":"A","source":"A"}',
        '{"source":[]}',
        '{"source":"A","file":"B.csv"}',
        '{"source":"A"} href',
        '{"source":"A B"}',
        '{"source":"cloud.xlsx"}',
    ],
)
def test_unbound_or_unsure_reply_is_not_an_input(bad):
    with pytest.raises(ValueError):
        material_index(bad, 2)
    with pytest.raises(ValueError):
        _plan(_REQUEST.format("花卉"), _TYPES, bad)
    with pytest.raises(ValueError):
        _plan(_REQUEST.format("花卉"), _TYPES, _FIRST, bad)


@pytest.mark.parametrize(
    "bad",
    [
        '{"A":1}',
        '{"A":1,"B":1}',
        '{"A":0,"B":0}',
        '{"A":true,"B":false}',
        '{"A":1,"A":1,"B":0}',
        '{"A":1,"B":0,"path":"take.md"}',
        '{"A":1.0,"B":0}',
    ],
)
def test_separate_membership_requires_one_match_and_an_explicit_miss(bad):
    with pytest.raises(ValueError):
        _plan(_REQUEST.format("花卉"), _TYPES, _FIRST, bad)


@pytest.mark.parametrize("letter", ["A", "B"])
def test_repeating_a_position_is_not_independent_confirmation(letter):
    from runtime.execution.suckers.computer_plan_needs import UnresolvedMaterial

    prompts = []

    def choose_same_slot(system, prompt, limit):
        prompts.append(prompt)
        if len(prompts) == 1:
            return json.dumps({"source": letter})
        return json.dumps({s: int(s == letter) for s in "AB"})

    with pytest.raises(UnresolvedMaterial):
        choose_material(["和平公园", "颐和园"], "园林", choose_same_slot)
    assert prompts == [
        {"category": "园林", "groups": {"A": "颐和园", "B": "和平公园"}},
        {"category": "园林", "A": "和平公园", "B": "颐和园"},
    ]


def test_inconsistent_or_unverified_answers_do_not_become_multi_input_guesses():
    with pytest.raises(ValueError):
        _plan(_REQUEST.format("花卉"), _TYPES, _FIRST, _CHECKS[_SECOND])
    with pytest.raises(ValueError):
        _plan(_REQUEST.format("花卉"), "{}", _TYPES)
    with pytest.raises(ValueError):
        material_index(_FIRST, 7)
    with pytest.raises(ValueError):
        _plan(
            _REQUEST.format("花卉") + "整理松树和柏树的明细，各列用逗号分隔。",
            '{"A":"pptx","B":"csv","C":"csv","D":"csv"}',
            '{"source":"D"}',
        )


def test_one_file_per_item_and_explicit_merges_remain_distinct():
    source = "List boats and cars with commas between fields"
    other = "List pens and rulers with commas between fields"
    title = "Use the stationery material to write an editable report with tracked changes"
    goal = "New files, one per line\n" + source + "\n" + other + "\n" + title
    plan = _plan(goal, '{"A":"csv","B":"csv","C":"docx"}', _SECOND, _CHECKS[_SECOND])
    assert plan["steps"][-1]["requires"] == [2] and plan["item_order"] == [1, 2, 3]
    assert plan["inferred_inputs"] == [3]
    assert _template_accepted(goal, plan["steps"], plan["item_order"])
    for action in ("Compare", "Merge", "Combine"):
        refs = [source, other, action + " both materials in one report"]
        assert _options(refs, _references(refs), ["CSV", "CSV", "DOCX"]) is None
    assert _options([source, other, title], [[], [], None], ["CSV", "TSV", "DOCX"]) is None


@pytest.mark.parametrize(
    "choices",
    [
        ['{"source":""}'],
        [_FIRST, '{"A":0,"B":0}'],
        [_FIRST, '{"A":1,"B":1}'],
        [_FIRST, '{"A":0,"B":1}'],
    ],
)
def test_uncertainty_returns_an_unset_input_instead_of_a_draft(planning_app, monkeypatch, choices):
    client, model, registry = planning_app
    registry.automation_runtime.vision_planner.grounding = lambda: pytest.fail("desktop read")
    answers = iter([_TYPES, *choices])
    original = model.call

    def answer(request):
        assert not request.tools and not request.images_b64
        model.reply = next(answers)
        return original(request)

    monkeypatch.setattr(model, "call", answer)
    body = {"goal": _REQUEST.format("植物和景观"), "allow_model": True}
    endpoint = "/api/computer/v2/desktop-draft-preview"
    assert client.post(endpoint, json={**body, "source": 1}).status_code == 422
    response = client.post(endpoint, json=body)
    assert response.status_code == 200
    question = response.json()
    assert question["ok"] is False and question["executed"] is False
    assert question["reason"] == "source_selection_required"
    assert "steps" not in question and "inferred_inputs" not in question
    assert question["target"] == 3 and question["sources"] == [1, 2]
    assert question["sentence_groups"] == [[2], [3], [1]]
    assert [r["requires"] for r in question["items"]] == [[], [], None]
    assert question["model_calls"] == len(model.requests) == len(choices) + 1
    assert all(answer not in response.text for answer in choices)


def test_compound_category_does_not_bypass_source_verification():
    goal = _REQUEST.format("植物和景观")
    plan = _plan(goal, _TYPES, _FIRST, _CHECKS[_FIRST])
    assert plan["steps"][-1]["requires"] == [1]
    assert plan["inferred_inputs"] == [3]
    with pytest.raises(ValueError):
        _plan(goal, _TYPES, "CSV2 -> PPTX", "1: First\n2: Second\n3: Slides")


def test_the_material_question_does_not_cover_malformed_model_data():
    from runtime.execution.suckers.computer_plan_draft import MaterialQuestion

    for bad in ['{"source":"A","link":"bad"}', '{"source":null}', "{}"]:
        with pytest.raises(ValueError) as exc:
            _plan(_REQUEST.format("花卉"), _TYPES, bad)
        assert not isinstance(exc.value, MaterialQuestion)


def test_answer_key_can_detect_the_wrong_branch_even_when_format_and_graph_shape_are_identical():
    assert len(FAMILY_CASES) == len({case[1] for case in FAMILY_CASES}) == 48
    for i in range(0, 48, 2):
        groups, types, links = expected(i, family=True)
        other = expected(i + 1, family=True)
        assert (groups, types) == other[:2] and other[2] != links
        target = next(k for k, v in enumerate(links) if v)
        sources = [k for k in range(3) if k != target]
        order = [*sources, target]
        steps = [
            {"file": f"item{k}.{types[k]}", "requires": [order.index(n - 1) + 1 for n in links[k]]}
            for k in order
        ]
        proposal = {
            "steps": steps,
            "sentence_groups": [groups[k] for k in order],
            "inferred_inputs": [3],
        }
        assert check_groups(i, proposal, family=True) == "match"
        assert check_groups(i + 1, proposal, family=True) == "links"
        assert check_groups(i, {**proposal, "inferred_inputs": [1]}, family=True) == "source_review"
        chosen = "BA"[sources.index(links[target][0] - 1)]
        raw = json.dumps({"source": chosen})
        assert first_paragraph(i, None, None, family=True, source=raw)["model_source"] == "match"
        assert (
            first_paragraph(i + 1, None, None, family=True, source=raw)["model_source"] == "links"
        )
