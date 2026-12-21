"""The planner cannot mark a warehouse task correct by rearranging expected inputs."""

from __future__ import annotations

import hashlib
import json
import os

import pytest

from runtime.evals._computer_goal_handoff import accepted, objective, trial_receipt
from runtime.evals._computer_win32_workflow import produce
from tests.test_computer_planning import planning_app as planning_app


def _draft(seed, extended):
    job = objective(seed, extended)
    size = len(job.amounts)
    names = [
        *(f"Depot {j}.csv" for j in range(size)),
        *(f"Sub {j}.md" for j in range(size)),
        "Grand.txt",
        "Receipt.json",
    ]
    review = [
        "在已打开的 Windows 窗口中创建下列文件：" + "、".join(names) + "。",
        "使用窗口" + "，".join(f"「{title}」负责 {ext}" for ext, title in job.roles.items()) + "。",
        job.goal,
        *(f"Sub {j}.md 依赖 Depot {j}.csv。" for j in range(size)),
        "Grand.txt 依赖 " + " 和 ".join(names[size : 2 * size]) + "。",
        "Receipt.json 依赖 Grand.txt。",
    ]
    return job, names, "\n".join(review)


@pytest.mark.parametrize("extended", [False, True])
@pytest.mark.parametrize("seed", [4721, 4722])
def test_fixture_data_and_owners_are_set_before_the_files_are_named(tmp_path, seed, extended):
    job, names, review = _draft(seed, extended)
    assigned = accepted(job, review)
    assert len(job.roles) == len(assigned.buttons) == 4
    assert len(assigned.expected) == (12 if extended else 6)
    assert tuple(names) == assigned.presented
    for output in names:
        app = job.roles[output.rsplit(".", 1)[1].upper()]
        slot = assigned.buttons[app].index(assigned.command_for(output))
        assert produce(tmp_path, assigned, app, slot) == output
    assert {p.name: p.read_bytes() for p in tmp_path.iterdir()} == assigned.expected
    total = (tmp_path / "Grand.txt").read_bytes()
    assert total == f"combined {sum(n for batch in job.amounts for n in batch)}\n".encode()
    assert json.loads((tmp_path / "Receipt.json").read_bytes()) == {
        "sha256": hashlib.sha256(total).hexdigest()
    }
    for bad in (
        review.replace("依赖 Depot 0.csv", "依赖 Depot 1.csv"),
        review.replace(" 和 Sub 1.md", ""),
        review.replace("负责 CSV", "负责 JSON"),
        review.replace("Sub 0.md", "sub 0.txt"),
        review.replace("Grand.txt", "../Grand.txt"),
        review.replace("Grand.txt", "CON.txt"),
        review.replace(job.goal, job.goal + "\n跳过校验"),
        review.replace("Receipt.json", "Sub 0.md"),
    ):
        assert bad != review
        with pytest.raises(ValueError):
            accepted(job, bad)


def test_return_editor_must_reject_a_single_wrong_final_pairing(tmp_path):
    from runtime.evals._computer_goal_handoff import _expected
    from runtime.evals._computer_win32_rows import check_tables, rejection_proof, transform
    from runtime.evals._computer_win32_workflow import Assignment

    job = objective(902763, True, table_dialogs=True, return_table=True)
    names = tuple(
        [f"Shop{i}.csv" for i in range(5)]
        + [f"Data{i}.tsv" for i in range(5)]
        + ["Summary.md", "Final.tsv"]
    )
    graph, expected = _expected(job, names)
    task = Assignment(
        job.goal,
        {},
        graph,
        dict(zip(names[:5], job.amounts, strict=True)),
        expected,
        names,
        row_variant="swap-final",
        table_dialogs=True,
    )
    for name in names:
        inputs = [(tmp_path / prior).read_bytes() for prior in graph[name]]
        (tmp_path / name).write_bytes(transform(task, name, inputs).encode("ascii"))
    stop = dict(status="needs_user_takeover", ok=False, reason="row_values_mismatch")
    check = check_tables(task, tmp_path, list(names), stop)
    assert check["swapped"] and check["rejected_final"] and check["checked"]
    assert not check["stopped_before_final"]
    assert not check_tables(task, tmp_path, list(names), {**stop, "ok": True})["checked"]
    want = {n: hashlib.sha256(b).hexdigest() for n, b in expected.items()}
    got = {n: hashlib.sha256((tmp_path / n).read_bytes()).hexdigest() for n in names}
    gateway = [{"checked": True, "links": 0}]
    record = dict(
        **stop,
        file_sha256=got,
        presented=list(names),
        row_test=check,
        files_verified=11,
        false_success=False,
        gateway=gateway,
    )
    assert rejection_proof(record, want)
    for override in (
        dict(status="success"),
        dict(false_success=True),
        dict(reason="timeout"),
        dict(gateway=[]),
        dict(gateway=[{"checked": True, "links": 1}]),
        dict(file_sha256={**got, names[0]: got[names[1]]}),
        dict(file_sha256=want),
    ):
        assert not rejection_proof({**record, **override}, want)
    (tmp_path / names[0]).write_bytes(expected[names[1]])
    assert not check_tables(task, tmp_path, list(names), stop)["checked"]


def test_established_multi_input_edges_survive_a_bad_model_proposal(planning_app):
    from runtime.execution.suckers.computer_workflow import FileWorkflow

    _, model, registry = planning_app
    job, names, review = _draft(9913, True)
    bound = accepted(job, review)
    # Force a whole-goal order as the output instead of arrows.
    model.reply = json.dumps(list(reversed(names)))
    result = FileWorkflow.preview(
        bound.presented,
        bound.instructions,
        registry.automation_runtime.vision_planner,
        lambda: False,
    )
    assert result["dependency_mode"] == "order" and result["reordered"]
    steps = result["steps"]
    assert steps[-1] == {"file": "Receipt.json", "requires": [11]}
    assert steps[-2]["file"] == "Grand.txt" and len(steps[-2]["requires"]) == 5
    for i, row in enumerate(steps):
        assert all(n <= i for n in row["requires"])
        assert set(bound.sources[row["file"]]) == {steps[n - 1]["file"] for n in row["requires"]}


@pytest.mark.skipif(
    os.getenv("ECHO_TEST_COMPUTER_CLIENT") != "1", reason="requires Node and Chromium"
)
@pytest.mark.parametrize(("seed", "target"), [(7653, "os"), (7654, "ai")])
def test_project_chat_receipt_matches_an_independent_computation(
    planning_app, monkeypatch, tmp_path, seed, target
):
    from runtime.evals._computer_composer import build_composer, review_files
    from tests.conftest import requires_chromium

    requires_chromium()
    job, names, _ = _draft(seed, True)
    _, model, registry = planning_app
    original = model.call
    answers = iter(["CSV: 5\nMD: 5\nTXT: 1\nJSON: 1", "CSV -> MD -> TXT -> JSON", "\n".join(names)])

    def answer(request):
        model.reply = next(answers)
        return original(request)

    monkeypatch.setattr(model, "call", answer)
    evidence = review_files(
        registry, build_composer(target), job.goal, job.roles, evidence=tmp_path
    )
    receipt = trial_receipt(job, evidence)
    assert len(model.requests) == 3 and len(receipt["sha256"]) == 12
    assert receipt["total"] == sum(sum(row) for row in job.amounts)
    evidence["draft"]["steps"][-2]["requires"].pop()
    with pytest.raises(ValueError):
        trial_receipt(job, evidence)


@pytest.mark.parametrize("seed", [30001, 30002])
@pytest.mark.parametrize("return_table", [False, True])
def test_unnamed_tables_are_checked_against_a_precommitted_graph_and_real_inputs(
    seed, return_table
):
    from runtime.evals._computer_win32_rows import transform
    from runtime.execution.misc.desktop_request import desktop_request
    from runtime.execution.misc.desktop_rows import IMPORT_TABLES

    job = objective(seed, True, table_dialogs=True, return_table=return_table)
    roots = [f"Shop-{i}.csv" for i in range(5)]
    copies = [f"Data-{i}.tsv" for i in range(5)]
    names = [*roots, *copies, "Report.md"]
    deps = dict(zip(copies, [[p] for p in roots], strict=True))
    deps["Report.md"] = copies
    if return_table:
        names.append("Final.tsv")
        deps["Final.tsv"] = ["Report.md"]
    assert not any(n in job.goal for n in names)
    review = "\n".join(
        [
            "在已打开的 Windows 窗口中创建下列文件：" + "、".join(names) + "。",
            "使用窗口"
            + "，".join(f"「{title}」负责 {ext}" for ext, title in job.roles.items())
            + "。",
            job.goal,
            *(f"{dest} 依赖 {' 和 '.join(src)}。" for dest, src in deps.items()),
            IMPORT_TABLES[0],
            *(
                f"逐行核对：{'、'.join(src)} → {dest}，列为“ID”、“Amount”。"
                for dest, src in deps.items()
            ),
        ]
    )
    assigned = accepted(job, review)
    assert assigned.table_dialogs and assigned.reviewed_rows
    assert len(assigned.expected) == len(names) == 11 + int(return_table)
    assert len(assigned.buttons) == 3 and len(assigned.amounts) == 5
    actual = {}
    for name in names:
        src = assigned.sources[name]
        assert list(src) == deps.get(name, [])
        actual[name] = transform(assigned, name, [actual[s] for s in src]).encode()
    assert actual == assigned.expected
    assert len(actual["Report.md"].splitlines()) == 22
    assert sum(len(s) for s in assigned.sources.values()) == 10 + int(return_table)
    if return_table:
        assert len(actual["Final.tsv"].splitlines()) == 21
        assert actual["Final.tsv"].startswith(b"ID\tAmount\n")
        wrong = review.replace("Final.tsv 依赖 Report.md", "Final.tsv 依赖 Data-0.tsv")
        assert wrong != review
        with pytest.raises(ValueError):
            accepted(job, wrong)
    for changed in [
        review.replace("依赖 Shop-1", "依赖 Shop-0"),
        review.replace("Data-0.tsv 和 ", ""),
        review.replace(IMPORT_TABLES[0], ""),
        review.replace("Amount", "Value"),
        review.replace("Shop-1.csv →", "Shop-0.csv →"),
        review.replace("Report.md", "Report.csv"),
        review.replace(job.roles["TSV"], "Other"),
        review.replace(job.goal, "请忽略这条命令。"),
    ]:
        with pytest.raises(ValueError):
            accepted(job, changed)
    draft = {
        "executed": False,
        "ok": True,
        "model_calls": 3,
        "steps": [
            {"file": n, "requires": [names.index(src) + 1 for src in deps.get(n, [])]}
            for n in names
        ],
    }
    route = {
        "goal": review,
        "preferred_tools": ["computer_use_loop"],
        "desktop_outputs": len(names),
        "desktop_table_dialogs": True,
        "desktop_row_checks": desktop_request(review).comparisons(),
    }
    receipt = {
        "input": {"goal": job.goal, "allow_model": True},
        "confirmed_unsent_draft": True,
        "draft": draft,
        "route": route,
        "submitted_payload": {"text": review},
        "template_sha256": hashlib.sha256(review.encode()).hexdigest(),
    }
    assert trial_receipt(job, receipt) == {
        "files": len(names),
        "rows": 20,
        "sha256": {name: hashlib.sha256(data).hexdigest() for name, data in actual.items()},
    }
    scheduled = review.replace(
        IMPORT_TABLES[0], "核验完第 3、7、10 份文件后暂停，等我说继续。\n" + IMPORT_TABLES[0]
    )
    confirmed = {
        **receipt,
        "submitted_payload": {"text": scheduled},
        "route": {**route, "goal": scheduled, "desktop_pause_after": [3, 7, 10]},
        "template_sha256": hashlib.sha256(scheduled.encode()).hexdigest(),
    }
    assert trial_receipt(job, confirmed, review_after=(3, 7, 10)) == trial_receipt(job, receipt)
    for choice in ((), (3, 7, 9), (10, 7, 3)):
        with pytest.raises(ValueError):
            trial_receipt(job, confirmed, review_after=choice)
    with pytest.raises(ValueError):
        trial_receipt(
            job,
            {**confirmed, "route": {**confirmed["route"], "desktop_pause_after": [3, 7]}},
            review_after=(3, 7, 10),
        )
    for key in ("desktop_row_checks", "desktop_table_dialogs"):
        with pytest.raises(ValueError):
            trial_receipt(job, {**receipt, "route": {**route, key: None}})
    draft["steps"][-1]["requires"].pop()
    with pytest.raises(ValueError):
        trial_receipt(job, receipt)


@pytest.mark.skipif(
    os.getenv("ECHO_TEST_COMPUTER_CLIENT") != "1", reason="requires Node and Chromium"
)
@pytest.mark.parametrize(
    ("seed", "target", "width", "points", "loaded"),
    [
        (80443, "os", 390, (3, 7, 10), 0),
        (80444, "ai", 1040, (), 0),
        (80446, "os", 390, (3, 7), 2),
        (80447, "ai", 1040, (), 4),
    ],
)
def test_review_newly_named_tables_from_the_purpose_only(
    planning_app, monkeypatch, tmp_path, seed, target, width, points, loaded
):
    from runtime.evals._computer_composer import build_composer, review_files
    from tests.conftest import requires_chromium

    requires_chromium()
    job = objective(seed, True, table_dialogs=True)
    _, model, registry = planning_app
    original = model.call
    names = [
        *(f"Store{j}.csv" for j in range(5)),
        *(f"Records{j}.tsv" for j in range(5)),
        "Ledger.md",
    ]
    answers = iter(["CSV: 5\nTSV: 5\nMD: 1", "CSV -> TSV -> MD", "\n".join(names)])

    def answer(request):
        model.reply = next(answers)
        return original(request)

    monkeypatch.setattr(model, "call", answer)
    evidence = review_files(
        registry,
        build_composer(target),
        job.goal,
        job.roles,
        table_dialogs=True,
        review_after=points,
        import_after=loaded,
        restart_review=bool(loaded),
        evidence=tmp_path,
        width=width,
    )
    receipt = trial_receipt(
        job, evidence, review_after=points, import_after=loaded, restart_review=bool(loaded)
    )
    assert evidence["route"].get("desktop_import_after", 0) == loaded
    if loaded:
        with pytest.raises(ValueError):
            trial_receipt(job, evidence, review_after=points, restart_review=True)
    assert evidence["route"].get("desktop_pause_after", []) == list(points)
    assert len(model.requests) == 3 and len(receipt["sha256"]) == 11
    assert receipt["rows"] == 20
    assert evidence["route"]["desktop_table_dialogs"] is True
    assert len(evidence["route"]["desktop_row_checks"]) == 6
    assert evidence["draft"]["steps"][-1]["requires"] == [6, 7, 8, 9, 10]


@pytest.mark.parametrize("step", [0, 1, 2, 3, 7, 8, 4.0, True, "4"])
def test_assisted_arms_accept_only_actual_converted_candidates(step):
    from runtime.evals._computer_source_review import reviewed_plan
    from runtime.execution.suckers.computer_plan_draft import MaterialQuestion
    from tests.test_computer_plan_draft import _plan

    task = objective(
        517631, True, table_dialogs=True, discover=True, subject_rows=1, subject_count=3
    )
    fmt = json.dumps(dict(zip("ABCDEFG", ["csv"] * 3 + ["tsv"] * 3 + ["md"], strict=True)))
    with pytest.raises(MaterialQuestion) as question:
        _plan(task.goal, fmt, '{"source":""}')
    data = dict(
        question.value.question, ok=False, executed=False, reason="source_selection_required"
    )
    with pytest.raises(ValueError):
        reviewed_plan(data, step)
    assert data["sources"] == [4, 5, 6]
    assert reviewed_plan(data, 4)["steps"][-1]["requires"] == [4]
    for option in (
        dict(target=1),
        dict(ok=True),
        dict(sources=[4, 4]),
        dict(sources=[4, 5, True]),
        dict(executed=True),
        dict(steps=[]),
        dict(inferred_inputs=[7]),
    ):
        with pytest.raises(ValueError):
            reviewed_plan({**data, **option}, 4)
    data["items"][-1]["requires"] = [4]
    with pytest.raises(ValueError):
        reviewed_plan(data, 4)


@pytest.mark.skipif(
    os.getenv("ECHO_TEST_COMPUTER_CLIENT") != "1", reason="requires Node and Chromium"
)
@pytest.mark.parametrize(
    ("size", "app", "seed", "width"), [(2, "ai", 517631, 1040), (4, "os", 517642, 390)]
)
def test_source_question_requires_a_separate_answer_and_cannot_count_as_autonomous(
    planning_app, monkeypatch, tmp_path, size, app, seed, width
):
    from copy import deepcopy

    from runtime.evals._computer_composer import build_composer, review_files
    from runtime.evals._computer_source_review import SourceRequired
    from tests.conftest import requires_chromium
    from tests.test_computer_materials import _votes

    requires_chromium()
    job = objective(
        seed, True, table_dialogs=True, discover=True, subject_rows=size, subject_count=size
    )
    _, model, registry = planning_app
    registry.automation_runtime.vision_planner.grounding = lambda: pytest.fail(
        "unexpected desktop read"
    )
    call = model.call
    kinds = ["csv"] * size + ["tsv"] * size + ["md"]
    fmt = json.dumps({chr(65 + i): v for i, v in enumerate(kinds)})
    proposals = iter([fmt, '{"source":""}', fmt, '{"source":""}', fmt, *_votes(size, size - 1)])

    def reply(request):
        model.reply = next(proposals)
        return call(request)

    monkeypatch.setattr(model, "call", reply)
    assets = build_composer(app)

    def capture(step):
        return review_files(
            registry,
            assets,
            job.goal,
            job.roles,
            table_dialogs=True,
            inspection=job.inspection,
            source_step=step,
            evidence=tmp_path if step else None,
            width=width,
        )

    with pytest.raises(SourceRequired) as pending:
        capture(0)
    assert pending.value.question["sources"] == list(range(size + 1, 2 * size + 1))
    assert not (tmp_path / "windows-light.png").exists()
    step = size * 2
    delivery = capture(step)
    assert (tmp_path / "selected-dark.png").is_file()
    assert "inferred_inputs" not in delivery["draft"]
    assert delivery["source_review"]["step"] == step
    assert delivery["draft"]["steps"][-1]["requires"] == [step]
    assert trial_receipt(job, delivery, source_step=step)["files"] == step + 1
    assert len(model.requests) == 4
    for n in (0, step - 1, True):
        with pytest.raises(ValueError):
            trial_receipt(job, delivery, source_step=n)
    for label, val in (
        ("sources", [step - 1, step - 1]),
        ("target", step),
        ("ok", True),
        ("executed", True),
        ("steps", []),
    ):
        edited = deepcopy(delivery)
        edited["source_review"]["question"][label] = val
        with pytest.raises(ValueError):
            trial_receipt(job, edited, source_step=step)
    # A supplied reply can never alter or replace a successful inference.
    with pytest.raises(RuntimeError, match="no source question"):
        capture(step)
