"""A goal-only Windows challenge with four applications and a fixed scoring contract.

A plan supplies only the names. Independent inputs, window owners, graph, and
expected computations are fixed before the first request. The reference data
and the code which computes the expected bytes are never sent to the model.
"""

from __future__ import annotations

import hashlib
import json
import random
from dataclasses import dataclass
from pathlib import PureWindowsPath
from typing import Any

from runtime.execution.misc.desktop_request import desktop_request
from runtime.execution.suckers.computer_plan_draft import _valid_name

from ._computer_selection_transfer import (
    SelectionTask,
    selection_task,
    subject_goal,
    valid_subject_size,
)
from ._computer_win32_workflow import Assignment


@dataclass(frozen=True)
class Objective:
    goal: str
    roles: dict[str, str]
    amounts: tuple[tuple[int, ...], ...]
    layouts: dict[str, tuple[int, ...]]
    inspection: tuple[str, ...] = ()
    return_table: bool = False
    split_batches: bool = False
    selection: SelectionTask | None = None
    subject_rows: int = 0


# Two roots of each kind, convert the second pair first, then summarize
# the first pair first. The last two outputs must reenter both editors.
# Indexes are one-based, like the checked plan in the client.
_SPLIT_INPUTS = (
    (),
    (),
    (),
    (),
    (3,),
    (4,),
    (1,),
    (2,),
    (7, 8),
    (5, 6),
    (9, 10),
    (11,),
)
_SPLIT_FORMATS = (".csv",) * 4 + (".tsv",) * 4 + (".md", ".md", ".tsv", ".md")


def objective(
    seed: int,
    extended: bool,
    *,
    table_dialogs: bool = False,
    discover: bool = False,
    return_table: bool = False,
    split_batches: bool = False,
    select_inputs: bool = False,
    subject_rows: int = 0,
    subject_count: int = 2,
) -> Objective:
    if type(return_table) is not bool or (return_table and not (extended and table_dialogs)):
        raise ValueError("a return export needs a full table job")
    if type(split_batches) is not bool or (
        split_batches and (return_table or not (extended and table_dialogs))
    ):
        raise ValueError("split batches require a separate full table job")
    if type(select_inputs) is not bool or (
        select_inputs and (split_batches or return_table or not (extended and table_dialogs))
    ):
        raise ValueError("selected inputs require a separate full table job")
    if (
        type(subject_rows) is not int
        or type(subject_count) is not int
        or (subject_rows == 0 and subject_count != 2)
        or (subject_rows != 0 and not valid_subject_size(subject_rows, subject_count))
        or (
            subject_rows
            and (select_inputs or split_batches or return_table or not (extended and table_dialogs))
        )
    ):
        raise ValueError("subject selection requires its own table job")
    rng = random.Random(seed)
    size = subject_count if subject_rows else (5 if extended else 2)
    zh = seed % 2
    stems = (
        ["松林", "水杉", "栖霞", "风铃", "远望", "岚山", "凌云", "银杏"]
        if zh
        else ["Harbor", "Almond", "Comet", "Sable", "Canvas", "Pine", "Twig", "Bay"]
    )
    owners = [f"{stem} {rng.randrange(10, 99)}" for stem in rng.sample(stems, 4)]
    order = list(owners[:3] if table_dialogs else owners)
    random.Random(seed ^ 0x3578).shuffle(order)
    scope = tuple(order) if discover else ()
    if table_dialogs:
        if not extended:
            raise ValueError("table objective requires the full workflow")
        roles = dict(zip(["CSV", "TSV", "MD"], owners[:3], strict=True))
        if split_batches:
            goal = (
                "制作 2 份入库 CSV 和 2 份出库 CSV。"
                "每份出库生成一份出库明细 TSV。"
                "每份入库生成一份入库明细 TSV。"
                "把全部入库明细合并为一份入库汇总 MD。"
                "把全部出库明细合并为一份出库汇总 MD。"
                "将入库汇总和出库汇总合并成一份对账总表 TSV。"
                "再把对账总表导出成一份归档 MD。"
                if zh
                else "Make two CSV receipts and two CSV shipments. "
                "Create one TSV shipping list for each shipment. "
                "Create one TSV receiving list for each receipt. "
                "Combine all receiving lists into one MD intake. "
                "Combine all shipping lists into one MD dispatch. "
                "Merge intake and dispatch into one TSV register. "
                "Export the register as one MD archive."
            )
            numbers = tuple(tuple(rng.sample(range(11, 900), 3)) for _ in range(4))
            layouts = {}
            for kind in roles:
                count = _SPLIT_FORMATS.count("." + kind.lower()) + 2
                layouts[kind] = tuple(rng.sample(range(count), count))
            return Objective(goal, roles, numbers, layouts, scope, split_batches=True)
        layouts = {
            ext: tuple(rng.sample(range(n), n))
            for ext, n in (("CSV", size + 2), ("TSV", size + 2 + int(return_table)), ("MD", 3))
        }
        goal = (
            f"生成 {size} 份门店对账 CSV，每份 CSV 各生成一份 TSV 明细。"
            "把全部 TSV 合并为一份 MD 对账表。"
            if zh
            else f"Create {size} store ledger CSV files. Make one TSV record list for each CSV. "
            "Combine all TSV lists into a single MD ledger."
        )
        if return_table:
            # The last export must reopen the merged document in the
            # same app that wrote five separate intermediate tables.
            goal = (
                f"制作 {size} 份分店流水 CSV，每份生成一份 TSV 明细表。"
                "把全部明细合并成一份 MD 核对表，再把核对表导出成一份 TSV 总表。"
                if zh
                else f"Create {size} CSV shop ledgers. Make one TSV detail table for each ledger. "
                "Combine all the detail tables into one MD report, then export the report as one TSV register."
            )
        numbers = tuple(tuple(rng.sample(range(11, 900), 3)) for _ in range(size))
        if subject_rows:
            return Objective(
                subject_goal(seed, subject_rows, subject_count),
                roles,
                numbers,
                layouts,
                scope,
                subject_rows=subject_rows,
            )
        if select_inputs:
            subset = selection_task(seed)
            return Objective(subset.goal, roles, numbers, layouts, scope, selection=subset)
        return Objective(goal, roles, numbers, layouts, scope, return_table)
    roles = dict(zip(["CSV", "MD", "TXT", "JSON"], owners, strict=True))
    layouts = {}
    for ext in roles:
        n = (size if ext in ("CSV", "MD") else 1) + 2
        layouts[ext] = tuple(rng.sample(range(n), n))
    goal = (
        f"生成 {size} 份仓库库存 CSV，每份 CSV 各生成一份 MD 小计。"
        "把全部 MD 汇总为一份 TXT 总计，最后由 TXT 生成一份 JSON 校验记录。"
        if zh
        else f"Create {size} warehouse inventory CSV files. Make one MD subtotal for each CSV. "
        "Combine all MD subtotals into one TXT total. Create a single JSON receipt from the TXT."
    )
    numbers = tuple(tuple(rng.randrange(11, 180) for _ in range(4)) for _ in range(size))
    return Objective(goal, roles, numbers, layouts, scope)


def _expected(
    objective: Objective, names: tuple[str, ...]
) -> tuple[dict[str, tuple[str, ...]], dict[str, bytes]]:
    size = len(objective.amounts)
    if "TSV" in objective.roles:
        from ._computer_win32_rows import table_bytes

        if objective.split_batches:
            graph = {
                name: tuple(names[k - 1] for k in inputs)
                for name, inputs in zip(names, _SPLIT_INPUTS, strict=True)
            }
            values = dict(zip(names[:size], objective.amounts, strict=True))
            return graph, table_bytes(graph, values)
        sources, copies, dest = names[:size], names[size : 2 * size], names[2 * size]
        table_graph: dict[str, tuple[str, ...]] = {key: () for key in sources}
        table_graph.update({key: (src,) for key, src in zip(copies, sources, strict=True)})
        table_graph[dest] = objective.selection.picked if objective.selection else copies
        if objective.subject_rows:
            table_graph[dest] = (copies[objective.subject_rows - 1],)
        if objective.return_table:
            table_graph[names[-1]] = (dest,)
        values = dict(zip(sources, objective.amounts, strict=True))
        return table_graph, table_bytes(table_graph, values)
    data, subtotals, (total, receipt) = names[:size], names[size : 2 * size], names[2 * size :]
    parents: dict[str, tuple[str, ...]] = {n: () for n in data}
    expected = {}
    for file, note, amounts in zip(data, subtotals, objective.amounts, strict=True):
        expected[file] = ("units\n" + "".join(f"{n}\n" for n in amounts)).encode()
        expected[note] = f"{file} total {sum(amounts)}\n".encode()
        parents[note] = (file,)
    parents[total] = subtotals
    parents[receipt] = (total,)
    expected[total] = f"combined {sum(sum(row) for row in objective.amounts)}\n".encode()
    checksum = hashlib.sha256(expected[total]).hexdigest()
    expected[receipt] = (json.dumps({"sha256": checksum}, separators=(",", ":")) + "\n").encode()
    return parents, expected


def accepted(job: Objective, text: str) -> Assignment:
    """Bind the precommitted tasks only to a validated list of new filenames."""
    request = desktop_request(text)
    if request is None or request.resume:
        raise ValueError("invalid goal-only assignment")
    size = len(job.amounts)
    names = request.paths
    tables = "TSV" in job.roles
    suffixes = [".csv"] * size + (
        [".tsv"] * size + [".md"] if tables else [".md"] * size + [".txt", ".json"]
    )
    if job.split_batches:
        suffixes = list(_SPLIT_FORMATS)
    if job.return_table:
        suffixes.append(".tsv")
    if (
        [PureWindowsPath(n).suffix for n in names] != suffixes
        or (job.selection and names != job.selection.files)
        or request.table_dialogs != tables
        or not all(_valid_name(n) for n in names)
    ):
        raise ValueError("unexpected file set")
    parents, expected = _expected(job, names)
    lines = [
        "在已打开的 Windows 窗口中创建下列文件：" + "、".join(names) + "。",
        (
            "在以下窗口逐一查看导出按钮，由 Echo 分配文件："
            + "、".join(f"「{title}」" for title in job.inspection)
            + "。"
        )
        if job.inspection
        else "使用窗口"
        + "，".join(f"「{title}」负责 {ext}" for ext, title in job.roles.items())
        + "。",
        job.goal,
        *(
            [
                "按文件顺序，分别对应原文"
                + "，".join(f"第{n + 1}句" for n in range(len(names)))
                + "。"
            ]
            if job.subject_rows
            else []
        ),
        *(f"{file} 依赖 {' 和 '.join(sources)}。" for file, sources in parents.items() if sources),
    ]
    if request.review_points:
        pauses = ""
        if request.pause_after:
            pauses = (
                "核验完第 "
                + "、".join(map(str, request.pause_after))
                + " 份文件后暂停，等我说继续。"
            )
        if request.import_after:
            pauses += (
                f"生成最终汇总文件时，导入 {request.import_after} 份来源表后暂停，等我说继续。"
            )
        lines.append(pauses)
        if request.encrypted_review:
            from runtime.execution.misc.desktop_request import LOCAL_REVIEW

            lines[-1] += LOCAL_REVIEW[0]
    if tables:
        from runtime.execution.misc.desktop_rows import IMPORT_TABLES

        lines.append(IMPORT_TABLES[0])
    commands = {}
    buttons = {}
    for ext, title in job.roles.items():
        labels = []
        for name in names:
            if name.endswith("." + ext.lower()):
                command = "Generate " + name
                commands[command] = name
                labels.append(command)
        labels.extend(["Preview", "Details"])
        buttons[title] = [labels[i] for i in job.layouts[ext]]
    if job.inspection and not tables:
        # Retain all controls and all files, but split each of two
        # extensions across different apps. An extension lookup must fail.
        a, b = (buttons[job.roles[ext]] for ext in ("CSV", "MD"))
        left = next(i for i, v in enumerate(a) if v in commands)
        right = next(i for i, v in enumerate(b) if v in commands)
        a[left], b[right] = b[right], a[left]
    assigned = Assignment(
        request.instructions,
        buttons,
        parents,
        dict(zip(names[:size], job.amounts, strict=True)),
        expected,
        names,
        commands,
        True,
        row_variant="valid" if tables else "",
        reviewed_rows=tables,
        table_dialogs=tables,
    )
    if tables:
        from ._computer_win32_rows import declaration, expected_conditions

        if request.conditions() != expected_conditions(assigned):
            raise ValueError("missing or incorrect table comparisons")
        lines.extend(declaration(assigned).splitlines()[1:])
    if text != "\n".join(lines):
        raise ValueError("unexpected window assignment or file dependencies")
    return assigned


def trial_receipt(
    job: Objective,
    evidence: dict[str, Any],
    *,
    review_after: tuple[int, ...] = (),
    import_after: int = 0,
    restart_review: bool = False,
    source_step: int = 0,
) -> dict[str, Any]:
    from ._computer_handoff import check_evidence, check_reviewed_rows

    request = desktop_request(evidence["submitted_payload"]["text"])
    if (
        not request
        or request.pause_after != review_after
        or request.import_after != import_after
        or evidence["route"].get("desktop_import_after", 0) != import_after
        or request.encrypted_review is not restart_review
        or evidence["route"].get("desktop_encrypted_review", False) is not restart_review
        or request.inspection_windows != job.inspection
        or evidence["route"].get("desktop_inspection_windows", []) != list(job.inspection)
        or evidence["route"].get("desktop_pause_after", []) != list(review_after)
    ):
        raise ValueError("review points changed")
    assigned = accepted(job, evidence["submitted_payload"]["text"])
    check_evidence(assigned, evidence, job.goal)
    if type(source_step) is not int or (not source_step and "source_review" in evidence):
        raise ValueError("unexpected assisted choice")
    total = len(assigned.presented)
    if job.subject_rows and evidence["draft"].get("sentence_groups") != [
        [n + 1] for n in range(total)
    ]:
        raise ValueError("missing paragraph evidence")
    if source_step:
        from ._computer_source_review import reviewed_plan

        record = evidence.get("source_review")
        size = len(job.amounts)
        if (
            not job.subject_rows
            or source_step != size + job.subject_rows
            or not isinstance(record, dict)
            or set(record) != {"step", "question"}
            or type(record["step"]) is not int
            or record["step"] != source_step
            or not isinstance(q := record["question"], dict)
            or q.get("target") != total
            or q.get("sources") != list(range(size + 1, total))
            or reviewed_plan(q, source_step) != evidence["draft"]
        ):
            raise ValueError("invalid assisted selection")
    elif job.subject_rows and evidence["draft"].get("inferred_inputs") != [total]:
        raise ValueError("missing inferred source or paragraph evidence")
    if assigned.table_dialogs:
        check_reviewed_rows(assigned, evidence)
        return {
            "files": len(assigned.expected),
            "sha256": {k: hashlib.sha256(v).hexdigest() for k, v in assigned.expected.items()},
            "rows": 4 * len(job.amounts),
        }
    return {
        "files": len(assigned.expected),
        "sha256": {k: hashlib.sha256(v).hexdigest() for k, v in assigned.expected.items()},
        "total": sum(sum(row) for row in job.amounts),
    }
