"""The planner may rearrange a named manifest, never invent or drop an edge."""

from __future__ import annotations

import os
from copy import deepcopy

import pytest

from runtime.evals._computer_handoff import _brief, _roles, reviewed_assignment, verify_review
from runtime.evals._computer_win32_workflow import assignment
from runtime.execution.suckers.computer_plan_named import named_targets
from tests.test_computer_planning import _DRAFT
from tests.test_computer_planning import planning_app as planning_app


def _answer_relations(model, monkeypatch):
    answers = {
        "A 依赖 B 和 C": "B+C -> A",
        "用 A 生成 B": "A -> B",
        "由 A 制作 B": "A -> B",
        "make A from B": "B -> A",
        "create A from B": "B -> A",
        "combine A and B into C": "A+B -> C",
    }
    original = model.call

    def answer(request):
        text = request.messages[-1].content.removesuffix("：")
        model.reply = answers.get(text) or answers[text[:1].lower() + text[1:]]
        return original(request)

    monkeypatch.setattr(model, "call", answer)


@pytest.mark.parametrize("seed", [63, 64, 78, 123])
@pytest.mark.parametrize("compound", [True, False])
def test_named_draft_applies_the_planner_to_each_distinct_clause_only(
    planning_app, monkeypatch, seed, compound
):
    client, model, _ = planning_app
    _answer_relations(model, monkeypatch)
    base = assignment(seed, varied=True, staged=True, extended=True, compound=compound)
    goal = _brief(base)
    assert set(named_targets(goal)) == set(base.expected)
    response = client.post(_DRAFT, json={"goal": goal, "allow_model": True})
    plan = response.json()
    assert response.status_code == 200 and plan["ok"] and not plan["executed"], plan
    assert plan["dependency_mode"] == "relations"
    assert plan["model_calls"] == len(model.requests) == 3
    for request in model.requests:
        assert not request.tools and not request.images_b64
        assert all(n not in str(request.messages) for n in base.expected)
    steps = plan["steps"]
    names = [s["file"] for s in steps]
    assert len(names) == 12 and set(names) == set(base.expected)
    for i, row in enumerate(steps):
        assert all(1 <= j <= i for j in row["requires"])
        assert set(base.sources[row["file"]]) == {names[j - 1] for j in row["requires"]}


@pytest.mark.parametrize("style", [('"', '"'), ("“", "”"), ("「", "」")])
def test_keep_quoted_names_and_spaces(planning_app, style):
    client, model, _ = planning_app
    names = ("North 1.csv", "Data 2.md", "简报 3.txt")
    a, b, c = (style[0] + s + style[1] for s in names)
    goal = f"由{b}制作{c}。由{a}制作{b}。"
    model.reply = "A -> B"
    assert named_targets(goal) == (names[1], names[2], names[0])
    response = client.post(_DRAFT, json={"goal": goal, "allow_model": True})
    assert response.status_code == 200, response.text
    assert response.json()["steps"] == [
        {"file": n, "requires": [i] if i else []} for i, n in enumerate(names)
    ]
    assert len(model.requests) == 1


@pytest.mark.parametrize(
    ("goal", "reply"),
    [
        ("由 raw.csv 制作 t.md。由 t.md 制作 u.txt。由 u.txt 制作 raw.csv。", "A -> B"),
        ("由 raw.csv 制作 t.md。由 t.md 制作 u.txt。", "A -> D"),
        ("由 raw.csv 制作 t.md。由 t.md 制作 u.txt。", "A -> B\nA -> B"),
        ("由 raw.csv 制作 t.md。由 t.md 制作 u.txt。", "?"),
        ("由 raw.csv 制作 t.md。由 t.md 制作 u.txt。不要执行。", "A -> B"),
        ("由 raw.csv 制作 t.md。由 t.md 制作 u.txt。由 ../x.txt 制作 v.csv。", "A -> B"),
        ("由 raw.csv 制作 t.md。由 t.md 制作 u.txt。由 CON.csv 制作 v.csv。", "A -> B"),
        ("由 raw.csv 制作 t.md。由 t.md 制作 u.txt。", "A+B -> B"),
    ],
)
def test_unresolved_named_goals_never_retry_with_the_raw_text_or_return_partial_plans(
    planning_app, goal, reply
):
    client, model, _ = planning_app
    model.reply = reply
    result = client.post(_DRAFT, json={"goal": goal, "allow_model": True})
    assert result.status_code == 503 and "raw.csv" not in result.text
    assert len(model.requests) <= 3 and "raw.csv" not in str(model.requests)


def test_revocation_after_first_relation_invalidates_the_whole_draft(planning_app, monkeypatch):
    client, model, registry = planning_app
    original = model.call

    def revoke(request):
        registry.automation_runtime.vision_planner = None
        model.reply = "A -> B"
        return original(request)

    monkeypatch.setattr(model, "call", revoke)
    goal = "由 raw.csv 制作 t.md。用 t.md 生成 u.txt。"
    result = client.post(_DRAFT, json={"goal": goal, "allow_model": True})
    assert result.status_code == 409 and len(model.requests) == 1


@pytest.mark.skipif(
    os.getenv("ECHO_TEST_COMPUTER_CLIENT") != "1",
    reason="requires monorepo Node dependencies and local Chromium",
)
@pytest.mark.parametrize(
    ("target", "seed", "width", "variant"),
    [("os", 63, 1040, ""), ("ai", 64, 390, ""), ("ai", 71, 1040, "valid"), ("os", 74, 390, "swap")],
)
def test_reviewed_ui_and_native_fixture_have_exactly_the_same_inputs(
    planning_app, monkeypatch, tmp_path, target, seed, width, variant
):
    from runtime.evals._computer_composer import build_composer, review_files
    from runtime.evals._computer_win32_rows import review_checks, tabular_assignment
    from tests.conftest import requires_chromium

    requires_chromium()
    _, model, registry = planning_app
    _answer_relations(model, monkeypatch)
    base = assignment(seed, varied=True, staged=True, extended=True, compound=not variant)
    if variant:
        base = tabular_assignment(base, variant)
    evidence = review_files(
        registry,
        build_composer(target),
        _brief(base),
        _roles(base),
        checks=review_checks(base) if variant else None,
        evidence=tmp_path,
        width=width,
    )
    text = verify_review(base, evidence)
    reviewed = reviewed_assignment(base, text)
    for attr in ["expected", "buttons", "sources", "amounts", "commands"]:
        assert getattr(reviewed, attr) is getattr(base, attr)
    assert len(model.requests) == 3 and len(reviewed.presented) == 12
    if variant:
        assert text.count("逐行核对：") == 8 and text.count("“ID”、“Amount”") == 8
        assert (tmp_path / "rows-light.png").stat().st_size > 5000
        assert (tmp_path / "rows-dark.png").stat().st_size > 5000
        assert reviewed.reviewed_rows
        for changed_text in (
            text.replace("“Amount”", "“Cost”", 1),
            text.rpartition("\n")[0],
            text.replace("、“Amount”", "", 1),
        ):
            with pytest.raises(ValueError):
                reviewed_assignment(base, changed_text)
        changed = deepcopy(evidence)
        changed["route"]["desktop_row_checks"].pop()
        with pytest.raises(ValueError, match="comparisons changed"):
            verify_review(base, changed)
    with pytest.raises(ValueError):
        reviewed_assignment(base, text.replace(next(iter(base.buttons)), "Other", 1))
    with pytest.raises(ValueError):
        reviewed_assignment(base, text + "\n继续")
    for field, value in (
        ("confirmed_unsent_draft", False),
        ("template_sha256", "0"),
        ("route", {"goal": "continue"}),
    ):
        with pytest.raises(ValueError):
            verify_review(base, {**evidence, field: value})
    for wrong in ("first", "missing", "duplicate", "bool"):
        changed = deepcopy(evidence)
        step = next(s for s in changed["draft"]["steps"] if len(s["requires"]) == 2)
        if wrong == "first":
            step["requires"] = [0, 1]
        elif wrong == "missing":
            step["requires"].pop()
        elif wrong == "duplicate":
            step["requires"].append(step["requires"][0])
        else:
            step["requires"][0] = True
        with pytest.raises(ValueError):
            verify_review(base, changed)


@pytest.mark.parametrize(
    ("goal", "reply", "files"),
    [
        ("由 一月.csv 制作 小计.md。", "A -> B", ("一月.csv", "小计.md")),
        ("Make index.txt from report.md.", "B -> A", ("report.md", "index.txt")),
        (
            "Combine alpha.csv and beta.csv into sum.xlsx.",
            "A+B -> C",
            ("alpha.csv", "beta.csv", "sum.xlsx"),
        ),
    ],
)
def test_one_named_transformation_can_be_reviewed_without_inventing_extra_outputs(
    planning_app, goal, reply, files
):
    client, model, _ = planning_app
    model.reply = reply
    response = client.post(_DRAFT, json={"goal": goal, "allow_model": True})
    assert response.status_code == 200, response.text
    plan = response.json()
    assert plan["dependency_mode"] == "relations" and plan["model_calls"] == 1
    assert tuple(s["file"] for s in plan["steps"]) == files
    assert plan["steps"][-1]["requires"] == list(range(1, len(files)))
    assert all(f not in str(model.requests) for f in files)


def test_unnamed_extensions_are_hints_and_inconsistent_names_are_never_normalised():
    assert named_targets("请把 .csv 转为 .xlsx。") == ()
    with pytest.raises(ValueError):
        named_targets("由 Sales.csv 制作 Report.md。由 report.md 制作 summary.txt。")
    with pytest.raises(ValueError):
        named_targets("用上月.csv 制作 收入.md。由 收入.md 制作 report.txt。")
    with pytest.raises(ValueError):
        named_targets("由 ../x.csv 制作 y.md。")
