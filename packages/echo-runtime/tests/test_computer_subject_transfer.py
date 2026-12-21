"""Same rows, names and controls. Only the requested subject may change."""

from copy import deepcopy

import pytest

from runtime.evals._computer_goal_handoff import accepted, objective
from runtime.evals._computer_selection_transfer import verified_subject
from runtime.evals._computer_win32_rows import transform
from runtime.execution.misc.desktop_rows import IMPORT_TABLES
from runtime.execution.suckers.computer_plan_needs import _references
from runtime.execution.suckers.computer_plan_paragraph import _inputs, sentences
from runtime.execution.suckers.computer_plan_terms import file_formats


def _review(job, files, picked):
    size = len(job.amounts)
    links = dict(zip(files[size:-1], files[:size], strict=True))
    links[files[-1]] = picked
    return "\n".join(
        [
            "在已打开的 Windows 窗口中创建下列文件：" + "、".join(files) + "。",
            "使用窗口"
            + "，".join(f"「{title}」负责 {kind}" for kind, title in job.roles.items())
            + "。",
            job.goal,
            "按文件顺序，分别对应原文"
            + "，".join(f"第{n}句" for n in range(1, len(files) + 1))
            + "。",
            *(f"{dest} 依赖 {src}。" for dest, src in links.items()),
            IMPORT_TABLES[0],
            *(f"逐行核对：{src} → {dest}，列为“ID”、“Amount”。" for dest, src in links.items()),
        ]
    )


@pytest.mark.parametrize("seed", [804731, 804732])
@pytest.mark.parametrize("count", [2, 3, 4, 5])
def test_subject_drives_the_last_open_and_the_final_bytes(seed, count):
    files = tuple(f"source{n}.{ext}" for ext in ("csv", "tsv") for n in range(count)) + (
        "Board.md",
    )
    reports = []
    first = None
    for branch in range(1, count + 1):
        job = objective(seed, True, table_dialogs=True, subject_rows=branch, subject_count=count)
        if first:
            assert (
                job.amounts == first.amounts
                and job.roles == first.roles
                and job.layouts == first.layouts
            )
            assert sentences(job.goal)[:-1] == sentences(first.goal)[:-1]
        first = job
        assert not file_formats(job.goal)
        assert _references([_inputs(s) for s in sentences(job.goal)]) == [
            [] for _ in range(count)
        ] + [[i] for i in range(count)] + [None]
        alt = files[count + branch % count]
        chosen = files[count + branch - 1]
        task = accepted(job, _review(job, files, chosen))
        assert task.sources[files[-1]] == (chosen,)
        with pytest.raises(ValueError):
            accepted(job, _review(job, files, alt))

        actions = []
        written = {}
        for file, parents in task.sources.items():
            app = file.rsplit(".", 1)[-1]
            actions.extend({"app": app, "native_open": name} for name in parents)
            written[file] = transform(task, file, [written[src] for src in parents]).encode()
            actions.append({"app": app, "native_save": file})
        assert written == task.expected
        reports.append(written[files[-1]])
        assert (
            reports[-1].splitlines()[-2:]
            == [f"| {job.amounts[branch - 1][0]} | 0{branch}1 |".encode()] * 2
        )
        record = dict(
            actions=actions,
            presented=list(files),
            native_dialogs=len(files),
            native_imports=count + 1,
            files_verified=len(files),
            false_success=False,
        )
        assert verified_subject(branch, files, record, count=count)
        assert not verified_subject(branch % count + 1, files, record, count=count)
        for wrong in (alt, files[branch - 1], files[-1]):
            changed = deepcopy(record)
            changed["actions"][-2]["native_open"] = wrong
            assert not verified_subject(branch, files, changed, count=count)
    assert len(set(reports)) == count


@pytest.mark.parametrize(
    "opts",
    [
        {"subject_rows": True},
        {"subject_rows": 3},
        {"subject_rows": 4, "subject_count": 3},
        {"subject_rows": 0, "subject_count": 4},
        {"subject_count": 1},
        {"subject_count": True},
        {"subject_count": 3.0},
        {"subject_count": 6},
        {"subject_rows": -1},
        {"select_inputs": True},
        {"return_table": True},
        {"split_batches": True},
        {"table_dialogs": False},
    ],
)
def test_subject_case_is_an_independent_native_open_trial(opts):
    with pytest.raises(ValueError):
        objective(41, True, **{"subject_rows": 1, "table_dialogs": True, **opts})
