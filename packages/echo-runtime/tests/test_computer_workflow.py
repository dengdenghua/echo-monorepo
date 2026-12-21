"""Desktop workflow ordering and real file evidence, without global input."""

from __future__ import annotations

import copy
import json
import os

import pytest

from runtime.execution.misc.computer_evidence import has_verified_outcome
from runtime.execution.suckers.computer_use_record import loop_result_to_trajectory
from runtime.execution.suckers.computer_workflow import FileWorkflow
from runtime.platform.models.llm import ModelResponse
from tests.test_computer_use_outcomes import DONE, _run


@pytest.mark.parametrize(
    ("count", "host", "requested", "limit"),
    [
        (0, None, None, 10),
        (2, None, None, 10),
        (3, None, None, 11),
        (4, None, None, 14),
        (5, None, None, 17),
        (6, None, None, 20),
        (7, None, None, 23),
        (12, None, None, 38),
        (12, 18, None, 18),
        (6, None, 10, 10),
        (6, 3, None, 3),
        (2, 5, 8, 8),
        (6, 0, None, 0),
    ],
)
def test_actual_skill_step_budget_respects_explicit_request_and_host_default(
    monkeypatch, tmp_path, count, host, requested, limit
):
    from runtime.execution.suckers import computer_use_loop as loop

    sent = []

    def exercise(**kwargs):
        sent.append(kwargs["max_iterations"])
        return {"status": "cancelled"}

    monkeypatch.setattr(loop, "PYAUTOGUI_AVAILABLE", True)
    monkeypatch.setattr(loop, "_run_computer_use_loop", exercise)
    skill = loop.make_computer_use_loop_skill(
        loop.MockVisionPlanner(actions=[]), default_max_iterations=host
    )
    options = {"max_iterations": requested} if requested else {}
    expected = (
        {"kind": "files", "files": [{"path": f"a{i}.csv"} for i in range(count)]} if count else None
    )
    result = skill.handler(
        goal="Prepare reports", expected=expected, sandbox_dir=str(tmp_path), **options
    )
    if limit:
        assert sent == [limit]
    else:
        assert "error" in result and not sent


_GOAL = "Export data.csv. Create notes.txt from that and then publish the summary as result.json."
_FILES = [
    {"path": "result.json", "after": [2]},
    {"path": "notes.txt", "after": [3]},
    {"path": "data.csv", "columns": ["key", "count"], "min_rows": 2},
]
_SPEC = {"kind": "files", "files": _FILES}
_ACTIONS = [{"action": "click", "x": i, "y": 18} for i in (2, 50, 95)]
_DATA = {
    "data.csv": b"key,count\nA,1\nB,3\n",
    "notes.txt": b"two records",
    "result.json": b'{"total":4}',
}


class Planner:
    model = "local"

    def __init__(self, *proposals, after_call=None, finish=False):
        self.router = self
        self.proposals = list(proposals)
        self.goals = []
        self.requests = []
        self.after_call = after_call
        self.finish = finish

    def call(self, request):
        assert not request.images_b64 and not request.tools
        self.requests.append(request)
        data = self.proposals.pop(0)
        if self.after_call:
            self.after_call()
        return ModelResponse(text=json.dumps(data))

    def next_action(self, *, goal, screenshot_path, history):
        self.goals.append(json.loads(goal.splitlines()[-1]))
        return DONE if self.finish and history else _ACTIONS[len(history)]


def test_model_order_is_guarded_and_all_outputs_are_read_again(tmp_path):
    planner = Planner(list(reversed(_DATA)), list(_DATA))
    writes: list[str] = []

    def dispatch(action):
        name = list(_DATA)[len(writes)]
        writes.append(name)
        (tmp_path / name).write_bytes(_DATA[name])
        return {"ok": True}

    result = _run(tmp_path, [], planner=planner, dispatch=dispatch, goal=_GOAL, expected=_SPEC)
    assert has_verified_outcome("computer_use_loop", result), result
    assert writes == list(_DATA)
    assert (
        len(planner.requests) == 2
        and "validation_error" in planner.requests[1].messages[-1].content
    )
    assert [g["current_id"] for g in planner.goals] == [3, 2, 1]
    assert [g["current_output"] for g in planner.goals] == list(_DATA)
    assert [sum(o["verified"] for o in g["plan"]) for g in planner.goals] == [0, 1, 2]
    details = result["verification"]["details"]
    assert details["planning"] == "model" and details["planning_calls"] == 2
    assert [s["id"] for s in details["files"]] == [3, 2, 1]
    assert details["files"][0]["rows"] == 2
    assert "two records" not in json.dumps(details)
    assert not loop_result_to_trajectory(result)
    for field in ["id", "target", "sha256", "bytes"]:
        forged = copy.deepcopy(result)
        forged["verification"]["details"]["files"][0][field] = None
        assert not has_verified_outcome("computer_use_loop", forged)
    forged = copy.deepcopy(result)
    forged["verification"]["details"]["files"].pop()
    assert not has_verified_outcome("computer_use_loop", forged)


@pytest.mark.parametrize(
    "files",
    [
        [],
        _FILES[:1],
        [{"path": "data.csv"}, {"path": "DATA.csv"}],
        [{"path": "data.csv"}, {"path": "../escape.txt"}],
        [{"path": "a.csv", "after": [2]}, {"path": "b.csv", "after": [1]}],
        [{"path": "a.csv", "after": [True]}, {"path": "b.csv"}],
        [{"path": "a.csv", "after": [3]}, {"path": "b.csv"}],
        [{"path": "a.csv", "kind": "uia"}, {"path": "b.csv"}],
        [{"path": f"{x}.txt"} for x in range(13)],
    ],
)
def test_preflight_rejects_contract_before_sending_to_model(tmp_path, files):
    planner = Planner()
    result = _run(
        tmp_path, [], planner=planner, goal=_GOAL, expected={"kind": "files", "files": files}
    )
    assert result["status"] == "error" and not result["screenshots"]
    assert not planner.requests and not planner.goals


@pytest.mark.parametrize(
    "invalid",
    [
        ["data.csv", "result.json", "notes.txt"],
        ["data.csv", "notes.txt", "notes.txt"],
        ["data.csv", "notes.txt", "surprise.json"],
        {"order": [3, 1, 2]},
        {"order": [1, 1, 2]},
        {"order": [3, 2, True]},
        {"order": [3, 2, 1], "click": True},
        {"order": [3, 2]},
        {"order": [0, 3, 2]},
        "test",
    ],
)
def test_planner_cannot_rewrite_or_drop_deliverables(tmp_path, invalid):
    planner = Planner(*[invalid] * 3)
    result = _run(tmp_path, [], planner=planner, goal=_GOAL, expected=_SPEC)
    assert result["status"] == "error" and not result["screenshots"]
    assert len(planner.requests) == 3 and not planner.goals


def test_independent_checks_stop_after_file_changes(tmp_path):
    planner = Planner(list(_DATA))

    def dispatch(_):
        (tmp_path / "data.csv").write_bytes(
            _DATA["data.csv"] + (b"C,3\n" if planner.goals[-1]["current_id"] == 2 else b"")
        )
        return {"ok": True}

    result = _run(tmp_path, [], planner=planner, dispatch=dispatch, goal=_GOAL, expected=_SPEC)
    assert (
        result["status"] == "needs_user_takeover" and result["reason"] == "confirmed_output_changed"
    )
    assert len(planner.goals) == 2 and not result["ok"]


def test_stale_or_partial_output_never_satisfies_a_multi_file_task(tmp_path):
    for name in ("notes.txt", "result.json"):
        (tmp_path / name).write_bytes(_DATA[name])

    def dispatch(_):
        (tmp_path / "data.csv").write_bytes(_DATA["data.csv"])
        return {"ok": True}

    result = _run(
        tmp_path,
        [],
        planner=Planner(list(_DATA), finish=True),
        dispatch=dispatch,
        goal=_GOAL,
        expected=_SPEC,
    )
    assert result["status"] == "verification_failed" and result["reason"] == "file_unchanged"


def test_cancellation_during_planning_prevents_first_capture(tmp_path):
    cancelled = []
    planner = Planner(list(_DATA), after_call=lambda: cancelled.append(1))
    result = _run(
        tmp_path,
        [],
        planner=planner,
        goal=_GOAL,
        expected=_SPEC,
        cancellation_check=lambda: bool(cancelled),
    )
    assert result["status"] == "cancelled"
    assert not result["screenshots"] and not planner.goals


def test_plan_preserves_a_nontrivial_verified_order_even_with_a_custom_driver(tmp_path):
    bundle = FileWorkflow.bind(_SPEC, tmp_path)
    assert bundle.order == (3, 2, 1)
    for name, data in _DATA.items():
        (tmp_path / name).write_bytes(data)
    checked = bundle.probe().check(wait=lambda _: True, cancelled=lambda: False, timeout_ms=300)
    assert checked.verified and checked.details["planning"] == "declared"


@pytest.mark.parametrize("declared", [True, False])
def test_old_derivative_cannot_prove_a_newer_prerequisite_was_used(tmp_path, declared):
    paths = ["input.txt", "brief.md", "other.txt"]
    first = {"path": "input.txt"}
    brief: dict[str, object] = {"path": "brief.md"}
    if declared:
        brief["after"] = [1]
    spec = {"kind": "files", "files": [first, brief, {"path": "other.txt"}]}
    bundle = FileWorkflow.bind(spec, tmp_path)
    if not declared:
        bundle.plan(
            Planner(paths), "Create brief.md from input.txt. Save other.txt.", lambda: False
        )
    clock = 1_700_000_000
    for index, name in enumerate(paths):
        path = tmp_path / name
        path.write_text("file " + str(index))
        # A previously finished brief cannot reflect the newer input.
        os.utime(path, (clock - index, clock - index))
    assert bundle.observe().code == "dependency_order_mismatch"
    assert bundle.advance(lambda _: True, lambda: False) == "dependency_order_mismatch"
    # Independent outputs need not be written in the model's preferred order.
    os.utime(tmp_path / "brief.md", (clock + 1, clock + 1))
    checked = bundle.probe().check(wait=lambda _: True, cancelled=lambda: False, timeout_ms=300)
    assert checked.verified
    assert str(clock) not in json.dumps(checked.as_dict())


def test_filename_dependencies_and_explicit_references_constrain_valid_permutations(tmp_path):
    paths = ["print.pdf", "manual.docx", "icon.png", "guide.md"]
    wf = FileWorkflow.bind({"kind": "files", "files": [{"path": p} for p in paths]}, tmp_path)
    goal = "Export print.pdf last. Save guide.md, then import it into manual.docx to generate that PDF. 文档将用到 icon.png。"
    wf.plan(Planner(paths), goal, lambda: False)
    assert wf.order[-2:] == (2, 1)
    assert set(wf.order[:2]) == {3, 4}
    assert wf.proposal == (1, 2, 3, 4)


def test_file_types_alone_cannot_move_outputs_or_pick_an_ambiguous_pronoun(tmp_path):
    paths = ["left.pdf", "right.pdf", "data.csv"]
    wf = FileWorkflow.bind({"kind": "files", "files": [{"path": p} for p in paths]}, tmp_path)
    wf.plan(Planner(paths), "Use data.csv to generate that PDF.", lambda: False)
    assert wf.order == (1, 2, 3)
    wf.plan(Planner(paths), "Create the two PDFs first, then extract data.csv.", lambda: False)
    assert wf.order == (1, 2, 3)


@pytest.mark.parametrize(
    "goal",
    [
        "Save thumb.png as a thumbnail of plan.pdf.",
        "Make thumb.png as a screenshot of the document first stored as plan.pdf.",
        "The image thumb.png is a preview of the file plan.pdf.",
    ],
)
def test_named_original_precedes_its_derivative_even_with_two_pdfs(tmp_path, goal):
    paths = ["thumb.png", "plan.pdf", "second.pdf"]
    wf = FileWorkflow.bind({"kind": "files", "files": [{"path": p} for p in paths]}, tmp_path)
    wf.plan(Planner(paths), goal, lambda: False)
    assert wf.proposal == (1, 2, 3) and wf.order == (2, 1, 3)


def test_a_preview_with_two_possible_originals_does_not_guess_the_source(tmp_path):
    paths = ["thumb.png", "plan.pdf", "second.pdf"]
    wf = FileWorkflow.bind({"kind": "files", "files": [{"path": p} for p in paths]}, tmp_path)
    wf.plan(
        Planner(paths),
        "Save thumb.png as a thumbnail of the PDF. Check plan.pdf and second.pdf.",
        lambda: False,
    )
    assert wf.proposal == wf.order == (1, 2, 3)


def test_conflict_between_file_order_and_goal_stops_before_any_request(tmp_path):
    wf = FileWorkflow.bind(
        {"kind": "files", "files": [{"path": "a.txt", "after": [2]}, {"path": "b.txt"}]}, tmp_path
    )
    planner = Planner()
    with pytest.raises(ValueError, match="conflicting file dependencies"):
        wf.plan(planner, "a.txt before b.txt", lambda: False)
    assert not planner.requests


@pytest.mark.parametrize("novel", [False, True])
def test_branch_judge_accepts_any_legal_order_with_no_dependency_hints(novel):
    from itertools import permutations

    from runtime.evals.computer_transfer import branch_tasks, paraphrase_tasks

    generate = paraphrase_tasks if novel else branch_tasks
    tasks = generate(1841)
    assert len(tasks) == (16 if novel else 24) and tasks == generate(1841)
    assert tasks != generate(9143)
    for task in tasks:
        assert set(task.inputs) == set(task.outputs)
        assert all(task.goal.count(name) >= 1 for name in task.outputs)
        assert any(len(sources) > 1 for sources in task.inputs.values())
        assert not task.accepts(list(task.outputs[:-1]))
        assert not task.accepts([task.outputs[0]] * len(task.outputs))
        # Rebuild the input-before-output rule with an independent scan.
        valid = 0
        for order in permutations(task.outputs):
            ready: set[str] = set()
            for name in order:
                if not ready.issuperset(task.inputs[name]):
                    break
                ready.add(name)
            complete = len(ready) == len(order)
            assert task.accepts(list(order)) is complete
            valid += complete
        assert valid >= 2


def test_file_order_corpus_is_independent_of_the_bilingual_menu_fixtures():
    from runtime.evals.computer_transfer import _ORDER_TRANSFER, _ORDERS, _REVERSE, _TRANSFER

    cases = _ORDERS + _REVERSE + _ORDER_TRANSFER
    assert len(cases) == 28 and len(_ORDER_TRANSFER) == 8
    assert all(isinstance(goal, str) and 2 <= len(order) <= 12 for goal, order in cases)
    assert [len(group) for group in _TRANSFER] == [12, 12]


def test_network_task_keys_score_direct_dependencies_and_arbitrary_valid_orders():
    from runtime.evals.computer_transfer import network_tasks

    tasks = network_tasks(610372)
    assert len(tasks) == 24 and tasks == network_tasks(610372)
    assert tasks != network_tasks(2718)
    assert {len(t.outputs) for t in tasks} == {9, 10, 11, 12}
    graphs = set()
    for task in tasks:
        assert set(task.outputs) == set(task.inputs)
        assert all(task.goal.count(name) >= 1 and name.endswith(".md") for name in task.outputs)
        assert sum(not sources for sources in task.inputs.values()) in (3, 4)
        order = list(task.inputs)
        assert task.accepts(order) and not task.accepts(order[::-1])
        swapped = [order[1], order[0], *order[2:]]
        assert task.accepts(swapped)
        assert not task.accepts(swapped[1:])
        assert not task.accepts([*order[:-1], order[0]])
        graphs.add(tuple(tuple(order.index(f) for f in v) for v in task.inputs.values()))
    assert len(graphs) >= 20


def test_compound_work_orders_keep_the_complete_desktop_manifest():
    from runtime.evals.computer_transfer import brief_tasks

    tasks = brief_tasks(942519)
    assert len(tasks) == 16 and tasks == brief_tasks(942519)
    assert tasks != brief_tasks(492668)
    assert {len(t.outputs) for t in tasks} == {9, 12}
    for t in tasks:
        assert set(t.outputs) == set(t.inputs)
        assert all(t.goal.count(name) >= 1 for name in t.outputs)
        assert t.accepts(list(t.inputs)) and not t.accepts(list(reversed(t.inputs)))
        assert sum(len(v) > 1 for v in t.inputs.values()) == 2
        assert sum(not v for v in t.inputs.values()) in (2, 3)


@pytest.mark.parametrize(
    ("goal", "replies"),
    [
        (
            "将 周报.docx 导出为 打印.pdf，而 周报.docx 需要用到 甲.csv 和 乙.csv。",
            ["A -> B", "B + C -> A"],
        ),
        (
            "Combine 甲.csv and 乙.csv into 周报.docx, and export 周报.docx as 打印.pdf.",
            ["A + B -> C", "A -> B"],
        ),
    ],
)
def test_compound_requirements_rebind_labels_for_each_explicit_transformation(goal, replies):
    order = ("打印.pdf", "乙.csv", "周报.docx", "甲.csv")
    planner = Planner(*replies)
    plan = FileWorkflow.preview(order, goal, planner, lambda: False)
    assert plan["dependency_mode"] == "relations"
    assert len(planner.requests) == plan["model_calls"] == 2
    assert all(".csv" not in r.messages[-1].content for r in planner.requests)
    steps = plan["steps"]
    assert {row["file"] for row in steps[:2]} == {"甲.csv", "乙.csv"}
    assert steps[2:] == [
        {"file": "周报.docx", "requires": [1, 2]},
        {"file": "打印.pdf", "requires": [3]},
    ]


@pytest.mark.parametrize(
    "goal",
    [
        "Make red.csv and blue.csv, and create chart.xlsx from red.csv and blue.csv.",
        "If red.csv replaces blue.csv, use blue.csv to generate chart.xlsx.",
        "Convert red.csv to blue.csv, and then make chart.xlsx from blue.csv.",
        "把 red.csv 写入 blue.csv，而不是用 blue.csv 生成 chart.xlsx。",
        "由 red.csv 制作 blue.csv，必要时重做 blue.csv 和 chart.xlsx。",
        "Combine red.csv, blue.csv, and red.csv into chart.xlsx.",
        "Start with red.csv, prepare blue.csv, import blue.csv into chart.xlsx.",
        "Create blue.csv from red.csv, and if needed make chart.xlsx from blue.csv.",
    ],
)
def test_conditional_or_incomplete_clauses_keep_the_original_instruction(goal):
    files = ("red.csv", "blue.csv", "chart.xlsx")
    planner = Planner(list(files))
    result = FileWorkflow.preview(files, goal, planner, lambda: False)
    assert result["dependency_mode"] == "order"
    assert json.loads(planner.requests[0].messages[-1].content)["goal"] == goal


@pytest.mark.parametrize("arrow", ["A + B -> A", "B + A → B"])
@pytest.mark.parametrize("fresh", ["B", "?", "C", "B -> A", "B\nmore", ""])
def test_both_files_repeated_as_sources_requires_a_new_valid_choice(tmp_path, arrow, fresh):
    files = ["first.txt", "aggregate.txt", "print.pdf"]
    wf = FileWorkflow.bind({"kind": "files", "files": [{"path": f} for f in files]}, tmp_path)
    goal = "将 first.txt 的内容汇入 aggregate.txt。用 aggregate.txt 制作 print.pdf。"
    p = Planner(arrow, fresh, "A -> B" if fresh == "B" else files)
    wf.plan(p, goal, lambda: False)
    assert p.requests[0].messages[-1].content == p.requests[1].messages[-1].content
    assert wf.decisions == 3
    if fresh == "B":
        assert wf.model_inputs == {1: set(), 2: {1}, 3: {2}}
    else:
        assert not wf.model_inputs
        assert json.loads(p.requests[-1].messages[-1].content)["goal"] == goal


def test_model_joins_dependencies_without_copying_long_filenames(tmp_path):
    outputs = ["report-final.pdf", "data-copy.csv", "data.csv", "report.md", "costs.csv"]
    wf = FileWorkflow.bind({"kind": "files", "files": [{"path": n} for n in outputs]}, tmp_path)
    goal = (
        "Prepare report-final.pdf by combining report.md and data-copy.csv.\n"
        "Use data.csv for report.md. Summarize costs.csv in data-copy.csv."
    )
    planner = Planner("B+C -> A", "A → B", "A -> B")
    wf.plan(planner, goal, lambda: False)
    assert wf.decisions == 3
    assert wf.model_inputs == {1: {4, 2}, 2: {5}, 3: set(), 4: {3}, 5: set()}
    assert wf.order == wf.proposal
    assert (
        wf.order[-1] == 1
        and wf.order.index(3) < wf.order.index(4)
        and wf.order.index(5) < wf.order.index(2)
    )
    assert [r.messages[-1].content for r in planner.requests] == [
        "Prepare A by combining B and C：",
        "Use A for B：",
        "Summarize A in B：",
    ]
    assert wf.prerequisites == wf.model_inputs


@pytest.mark.parametrize(
    "answer",
    [
        "B -> A",  # valid labels, cyclic when combined with explicit relations
        "?",
        "A -> C",
        "A -> A",
        "A -> B -> A",
        "A + A -> B",
        "Write other.pdf. A -> B",
        {"order": ["A", "B"]},
    ],
)
def test_invalid_decomposition_replans_the_whole_goal_with_original_constraints(tmp_path, answer):
    paths = ["a.txt", "b.md", "c.pdf"]
    wf = FileWorkflow.bind({"kind": "files", "files": [{"path": n} for n in paths]}, tmp_path)
    goal = "a.txt before b.md. b.md before c.pdf."
    planner = Planner(answer, paths[::-1])
    wf.plan(planner, goal, lambda: False)
    assert len(planner.requests) == 2 and wf.model_inputs == {}
    assert json.loads(planner.requests[1].messages[-1].content)["goal"] == goal
    assert wf.order == (1, 2, 3)


@pytest.mark.parametrize(
    "extra",
    [
        "Finally put the document last.",
        "最后再生成摘要。",
        "Use a.txt.",
        "Check a.txt.notes and c.pdf.",
    ],
)
def test_unresolved_order_or_lone_file_keeps_entire_goal(tmp_path, extra):
    paths = ["a.txt", "b.md", "c.pdf"]
    wf = FileWorkflow.bind({"kind": "files", "files": [{"path": n} for n in paths]}, tmp_path)
    goal = "a.txt before b.md. b.md before c.pdf. " + extra
    planner = Planner(paths)
    wf.plan(planner, goal, lambda: False)
    assert json.loads(planner.requests[0].messages[-1].content)["goal"] == goal


def test_dependency_replan_does_not_call_provider_after_cancellation(tmp_path):
    paths = ["a.txt", "b.md", "c.pdf"]
    wf = FileWorkflow.bind({"kind": "files", "files": [{"path": n} for n in paths]}, tmp_path)
    stopped = []
    planner = Planner("A -> B", after_call=lambda: stopped.append(True))
    wf.plan(planner, "a.txt before b.md. b.md before c.pdf.", lambda: bool(stopped))
    assert wf.decisions == 1 and wf.mode == "declared" and not wf.model_inputs


def test_local_labels_bind_to_each_statement_and_cache_only_within_one_plan(tmp_path):
    files = [{"path": p} for p in ("red.md", "blue.txt", "green.md", "gold.md")]
    goal = (
        "Make gold.md with red.md and green.md. Use blue.txt for red.md. Use blue.txt for green.md."
    )
    planner = Planner("B + C -> A", "A -> B", "B + C -> A", "A -> B")
    for i in (1, 2):
        wf = FileWorkflow.bind({"kind": "files", "files": files}, tmp_path)
        wf.plan(planner, goal, lambda: False)
        assert wf.decisions == 2 and len(planner.requests) == i * 2
        assert wf.order[0] == 2 and wf.order[-1] == 4
        assert wf.model_inputs == {1: {2}, 2: set(), 3: {2}, 4: {1, 3}}


@pytest.mark.parametrize("answer", ["C -> A", "A + B -> C", "B + C -> D"])
def test_incomplete_or_cyclic_local_graph_has_no_effect_on_fallback(tmp_path, answer):
    files = ["first.txt", "second.txt", "third.txt"]
    wf = FileWorkflow.bind({"kind": "files", "files": [{"path": f} for f in files]}, tmp_path)
    goal = "Use third.txt to produce first.txt. Combine first.txt and second.txt into third.txt."
    clarification = ["?"] if answer == "C -> A" else []
    planner = Planner("A -> B", answer, *clarification, files)
    wf.plan(planner, goal, lambda: False)
    assert not wf.model_inputs and wf.order == (1, 2, 3)
    assert (
        wf.decisions == 3 + len(clarification)
        and json.loads(planner.requests[-1].messages[-1].content)["goal"] == goal
    )


@pytest.mark.parametrize("qualifier", ["not ", "unless ", "input.csv and ", "new-dir/"])
def test_scope_and_conditional_instructions_are_not_discarded(tmp_path, qualifier):
    files = ["a.txt", "b.txt", "c.txt"]
    wf = FileWorkflow.bind({"kind": "files", "files": [{"path": f} for f in files]}, tmp_path)
    goal = f"Use {qualifier}a.txt to write b.txt. Build c.txt from b.txt."
    planner = Planner(files)
    wf.plan(planner, goal, lambda: False)
    assert json.loads(planner.requests[0].messages[-1].content)["goal"] == goal


@pytest.mark.parametrize(
    "sentence",
    [
        "other/seed.txt before report.md",
        r"other\seed.txt before report.md",
        "other-seed.txt before report.md",
        "seed.txt before report.md.notes",
        "seed.txt before report.md-final",
        "seed.txt before report.md/extra",
    ],
)
def test_substring_of_undeclared_path_cannot_create_a_hard_dependency(tmp_path, sentence):
    files = ["report.md", "seed.txt"]
    wf = FileWorkflow.bind({"kind": "files", "files": [{"path": f} for f in files]}, tmp_path)
    wf.plan(Planner(files), sentence, lambda: False)
    assert wf.order == (1, 2) and not any(wf.prerequisites.values())


def test_longest_declared_path_and_final_punctuation_bind_exactly(tmp_path):
    files = ["report.md", "seed.txt", "other-seed.txt"]
    wf = FileWorkflow.bind({"kind": "files", "files": [{"path": f} for f in files]}, tmp_path)
    wf.plan(Planner(files), "Other-seed.txt before report.md.", lambda: False)
    assert wf.prerequisites == {1: {3}, 2: set(), 3: set()}


@pytest.mark.parametrize("repair", ["B", "?", "B -> A", "D", "B\nOpen a file"])
def test_malformed_join_accepts_only_a_new_single_local_target(tmp_path, repair):
    paths = ["a.txt", "b.txt", "c.txt", "d.txt"]
    wf = FileWorkflow.bind({"kind": "files", "files": [{"path": p} for p in paths]}, tmp_path)
    goal = "Mix a.txt into b.txt together with c.txt. Build d.txt from b.txt."
    planner = Planner("A -> B + C", repair, "B -> A" if repair == "B" else paths)
    wf.plan(planner, goal, lambda: False)
    assert planner.requests[0].messages[-1].content == planner.requests[1].messages[-1].content
    assert wf.decisions == 3
    if repair == "B":
        assert wf.model_inputs == {1: set(), 2: {1, 3}, 3: set(), 4: {2}}
        assert wf.order == (1, 3, 2, 4)
    else:
        assert wf.model_inputs == {}
        assert json.loads(planner.requests[-1].messages[-1].content)["goal"] == goal


@pytest.mark.parametrize("cancel_at", [2, 100])
def test_repair_has_a_budget_and_a_cancelled_repair_cannot_commit_a_plan(tmp_path, cancel_at):
    paths = ["a.txt", "b.txt", "c.txt", "d.txt", "e.txt"]
    goal = "Combine a.txt and b.txt into c.txt. Merge c.txt and a.txt into d.txt. Join d.txt and a.txt into e.txt."
    spec = {"kind": "files", "files": [{"path": p} for p in paths]}
    wf = FileWorkflow.bind(spec, tmp_path)
    p = Planner("A -> C", "C", "A -> C", "C", "A -> C", paths)
    wf.plan(p, goal, lambda: len(p.requests) >= cancel_at)
    assert not wf.model_inputs
    assert (wf.decisions, wf.mode) == ((2, "declared") if cancel_at == 2 else (6, "model"))
