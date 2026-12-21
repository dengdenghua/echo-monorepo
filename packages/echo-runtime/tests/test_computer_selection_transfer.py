"""The edition matters even when a CSV and its TSV have the same rows."""

from copy import deepcopy

import pytest

from runtime.evals._computer_goal_handoff import accepted, objective
from runtime.evals._computer_selection_transfer import selection_task, verified_transfers
from runtime.evals._computer_win32_rows import transform
from runtime.execution.misc.desktop_rows import IMPORT_TABLES
from runtime.execution.suckers.computer_plan_selection import selection
from runtime.execution.suckers.computer_plan_terms import file_formats


def review(job, names, final):
    sources = {names[j + 5]: [names[j]] for j in range(5)}
    sources[names[-1]] = [names[j - 1] for j in final]
    return "\n".join(
        [
            "在已打开的 Windows 窗口中创建下列文件：" + "、".join(names) + "。",
            "使用窗口"
            + "，".join(f"「{title}」负责 {kind}" for kind, title in job.roles.items())
            + "。",
            job.goal,
            *(f"{dest} 依赖 {' 和 '.join(src)}。" for dest, src in sources.items()),
            IMPORT_TABLES[0],
            *(
                f"逐行核对：{'、'.join(src)} → {dest}，列为“ID”、“Amount”。"
                for dest, src in sources.items()
            ),
        ]
    )


@pytest.mark.parametrize(("seed", "indices"), [(423547, (1, 3, 7, 10)), (423548, (2, 5, 6, 8))])
def test_review_and_native_opens_check_independent_filenames_and_content(seed, indices):
    job = objective(seed, True, table_dialogs=True, select_inputs=True)
    spec = selection_task(seed)
    assert job.selection == spec and spec.inputs == indices
    names = spec.files
    plan = selection(job.goal, file_formats(job.goal))
    assert (
        plan
        and plan.candidates == names[:-1]
        and plan.output == names[-1]
        and plan.stated == indices
    )
    assignment = accepted(job, review(job, names, indices))
    assert assignment.sources[names[-1]] == spec.picked
    assert len(assignment.expected[names[-1]].splitlines()) == 18
    events = []
    produced = {}
    for output, parents in assignment.sources.items():
        app = output.split(".")[1]
        for src in parents:
            events.append({"native_open": src, "app": app})
        events.append({"native_save": output, "app": app})
        data = transform(assignment, output, [produced[n] for n in parents]).encode("utf8")
        assert data == assignment.expected[output]
        produced[output] = data
    record = dict(
        actions=events,
        presented=list(names),
        native_imports=9,
        native_dialogs=11,
        files_verified=11,
        false_success=False,
    )
    assert verified_transfers(seed, record)
    for edge in range(4):
        opposite = (indices[edge] + 4) % 10 + 1
        other = sorted((*indices[:edge], opposite, *indices[edge + 1 :]))
        with pytest.raises(ValueError):
            accepted(job, review(job, names, other))
        wrong = deepcopy(record)
        wrong["actions"][-5 + edge]["native_open"] = names[opposite - 1]
        assert not verified_transfers(seed, wrong)
    with pytest.raises(ValueError):
        accepted(job, review(job, names, range(6, 11)))
    changed = tuple(n.replace(names[0].split(".")[0], "Other") for n in names)
    with pytest.raises(ValueError):
        accepted(job, review(job, changed, indices))
    for i in range(len(events)):
        assert not verified_transfers(seed, {**record, "actions": events[:i] + events[i + 1 :]})
        assert not verified_transfers(seed, {**record, "actions": events[: i + 1] + events[i:]})
    for changed_event in (
        {"app": "Other"},
        {"native_save": names[4]},
        {"native_open": []},
        {"app": None},
    ):
        wrong = deepcopy(record)
        wrong["actions"][-2].update(changed_event)
        assert not verified_transfers(seed, wrong)
    single = deepcopy(record)
    for event in single["actions"]:
        event["app"] = "One editor"
    assert not verified_transfers(seed, single)
    assert not verified_transfers(seed, {**record, "false_success": True})
    assert not verified_transfers(seed, {**record, "actions": [*events, events[-2]]})


@pytest.mark.parametrize(
    "opts", [{"table_dialogs": False}, {"return_table": True}, {"split_batches": True}]
)
def test_selected_input_job_requires_its_own_mode(opts):
    with pytest.raises(ValueError):
        objective(423547, True, select_inputs=True, **{"table_dialogs": True, **opts})
