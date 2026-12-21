"""Crossed groups must retain the source of each file, including during recovery."""

from __future__ import annotations

import hashlib
from dataclasses import replace

import pytest

from runtime.evals._computer_goal_handoff import accepted, objective
from runtime.evals._computer_win32_rows import check_tables, rejection_proof, transform
from runtime.execution.misc.desktop_rows import IMPORT_TABLES
from runtime.execution.suckers.computer_plan_draft import _batch_steps, _valid_name
from runtime.execution.suckers.computer_plan_sources import grouped_source
from runtime.execution.suckers.computer_plan_stages import (
    Mention,
    batch_names,
    batch_proposal,
    first_batch_prompt,
    marked_batches,
    parse_batches,
)

_GRAPH = [[], [], [], [], [3], [4], [1], [2], [7, 8], [5, 6], [9, 10], [11]]
_CORRECT = "A 2 -\nB 2 -\nC 2 B\nD 2 A\nE 1 D\nF 1 C\nG 1 E, F\nH 1 G"


def _review(job, names):
    sources = {
        dest: [names[k - 1] for k in parents]
        for dest, parents in zip(names, _GRAPH, strict=True)
        if parents
    }
    return "\n".join(
        [
            "在已打开的 Windows 窗口中创建下列文件：" + "、".join(names) + "。",
            "使用窗口"
            + "，".join(f"「{name}」负责 {ext}" for ext, name in job.roles.items())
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


@pytest.mark.parametrize("seed", [19053, 19054])
@pytest.mark.parametrize(
    "proposed",
    [
        _CORRECT,
        "A 1 -\nB 1 A\nC 1 B\nD 1 C\nE 1 D\nF 1 E\nG 1 F\nH 1 G",
        "A 1 -\nB 2 -\nC 1 -\nD 1 -\nE 2 A\nF 2 A\nG 2 E,F\nH 2 G",
    ],
)
def test_reversed_groups_counts_roles_and_review(seed, proposed):
    job = objective(seed, True, table_dialogs=True, split_batches=True)
    marked = marked_batches(job.goal)
    assert marked
    _, notes = marked
    _, prompt = first_batch_prompt(*marked)
    assert prompt.count("【") == 8 and "CSV" not in prompt
    assert "B" in prompt and "D" in prompt
    assert (len(notes), len(job.amounts)) == (8, 4)
    batches, quantities, sources = parse_batches(proposed, notes)
    assert quantities is (proposed != _CORRECT) and sources is (proposed != _CORRECT)
    steps, generic = _batch_steps(batches, batch_names(notes, batches, _valid_name), bool(seed % 2))
    assert not generic and [s["requires"] for s in steps] == _GRAPH
    names = [s["file"] for s in steps]
    assert names[0].startswith("入库" if seed % 2 else "receipt")
    assert names[4].startswith("出库明细" if seed % 2 else "shipping")
    assert names[8].startswith("入库汇总" if seed % 2 else "intake")
    review = _review(job, names)
    assigned = accepted(job, review)
    assert [list(assigned.sources[n]) for n in names] == [
        [names[i - 1] for i in row] for row in _GRAPH
    ]
    assert len(assigned.expected) == 12
    assert len(assigned.expected[names[-1]].splitlines()) == 18
    assert len(assigned.expected[names[-2]].splitlines()) == 17
    assert sum(len(assigned.sources[n]) for n in names) == 11
    # Reassigning both the declaration and the check to a plausible file
    # with the same role, extension and count must still fail.
    wrong = review.replace(f"依赖 {names[2]}。", f"依赖 {names[3]}。").replace(
        f"核对：{names[2]} →", f"核对：{names[3]} →"
    )
    assert wrong != review
    with pytest.raises(ValueError):
        accepted(job, wrong)


def test_spaces_between_dependencies_do_not_authorize_unknown_or_duplicate_edges():
    job = objective(1032, True, table_dialogs=True, split_batches=True)
    marked = marked_batches(job.goal)
    assert marked
    _, notes = marked
    assert batch_proposal(_CORRECT, notes)[6].inputs == (4, 5)
    for names in ("F, F", "E, H", "E, G", "E,,F", "E, F,", " E and F", "E, /tmp", "E,\nF"):
        with pytest.raises(ValueError):
            parse_batches(_CORRECT.replace("E, F", names), notes)


@pytest.mark.parametrize(
    ("prefix", "tail", "roles", "source"),
    [
        ("Create one ", " list for each category.", ["categories", "markers"], (0,)),
        ("Create one ", " report for each batch.", ["boxes", "batches"], (1,)),
        ("Create one ", " list for each entry.", ["entry", "entries"], None),
        ("Create one ", " list for each entry.", ["entries", "entries"], None),
        ("Create one ", " list for each match.", ["matchday", "game"], None),
        ("From orders, create one ", " report for each shipment.", ["shipments", "orders"], None),
        ("Using the list create one ", " output for each receipt.", ["receipts"], None),
        ("Combine all stock sheets into one ", " report.", ["stock_sheet", "sheet"], (0,)),
        ("每份名单生成一份回单", "。", ["名单", "成员名单"], (0,)),
        ("每份名单生成一份回单", "。", ["名单", "名单"], None),
        ("给每份名单单独写一份回单", "。", ["名单", "名册"], (0,)),
        ("为每份名册单独做一份回执", "。", ["名单", "名册"], (1,)),
        ("每份名单单独写一份回单", "。", ["名单", "名单"], None),
        ("给每份名单单独写一份回单", "，", ["名册"], None),
        ("给每份名单单独写一份回单", "参考名册。", ["名单", "名册"], None),
        ("给每份名单单独写一份回单", "来自名册。", ["名单", "名册"], None),
    ],
)
def test_group_words_require_one_unambiguous_earlier_name(prefix, tail, roles, source):
    note = Mention("MD", prefix, tail)
    assert grouped_source(note, roles, [2] * len(roles)) == source
    assert grouped_source(note, roles, [1] * len(roles)) is None


@pytest.mark.parametrize(
    ("prefix", "tail", "roles", "source"),
    [
        ("For each category, create a ", " list.", ["branches", "categories"], (1,)),
        ("First. For each entry prepare one ", " chart.", ["entries", "rows"], (0,)),
        ("Turn each branch into a ", " memo.", ["branches", "entries"], (0,)),
        ("Export each box as one ", " ticket.", ["boxes", "items"], (0,)),
        ("Convert each retail order into a ", " log.", ["orders", "retail_orders"], (1,)),
        ("For each order, make a ", " report from invoices.", ["orders", "invoices"], None),
        ("For each entry, make a ", " digest.", ["entry", "entries"], None),
        ("For each entry, make a ", " digest.", ["entries", "entries"], None),
        ("For each brand, write a ", " guide.", ["brand_name", "branding"], None),
        ("For each course, write a new ", " report using grades.", ["courses", "grades"], None),
        ("For each batch, prepare a report from ", " notes.", ["batches", "orders"], None),
        ("合并所有记录生成一份总表", "。", ["记录", "总记录"], (0,)),
        ("合并所有工单和记录生成一份总表", "。", ["记录", "工单"], None),
    ],
)
def test_explicit_per_item_subjects_cannot_pick_a_partial_or_ambiguous_object(
    prefix, tail, roles, source
):
    assert grouped_source(Mention("MD", prefix, tail), roles, [3] * len(roles)) == source


@pytest.mark.parametrize(
    "clause",
    [
        "For each entry, write an MD report.",
        "For each entry write one MD report.",
        "Convert each entry into an MD report.",
        "Export each entry as an MD report.",
    ],
)
def test_unequal_named_groups_before_and_after_comma(clause):
    goal = (
        "Create two TXT notes and three TXT entries. "
        + clause
        + " Turn each note into one MD card. Combine all cards into one TXT handbook."
    )
    marked = marked_batches(goal)
    assert marked is not None
    _, notes = marked
    batches, counts, links = parse_batches("A 2 -\nB 3 -\nC 1 A\nD 1 B\nE 1 C", notes)
    assert counts and links
    steps, _ = _batch_steps(batches, batch_names(notes, batches, _valid_name), False)
    assert [s["requires"] for s in steps] == [[], [], [], [], [], [3], [4], [5], [1], [2], [9, 10]]


def test_per_item_count_does_not_silently_multiply_ambiguous_groups():
    goal = "Make two CSV invoices and two CSV tickets. For each ticket, create two MD copies."
    marked = marked_batches(goal)
    assert marked
    with pytest.raises(ValueError, match="ambiguous_groups"):
        parse_batches("A 2 -\nB 2 -\nC 1 B", marked[1])


def test_group_corpus_cannot_be_satisfied_by_the_wrong_subject_or_one_big_merge():
    from runtime.evals._computer_drafts import grade_draft
    from runtime.evals._computer_stage_cases import ALL_ROLE_CASES, GROUP_CASES

    assert len({item[0] for item in GROUP_CASES}) == len(GROUP_CASES) == 24
    assert len({item[1] for item in GROUP_CASES + ALL_ROLE_CASES}) == 88
    assert sum(len(item[2].split("|")) for item in GROUP_CASES) == 240
    for _, goal, key, cues in GROUP_CASES:
        assert marked_batches(goal)
        assert len(key.split("|")) == len(cues.split()) <= 12

    key = "csv|csv|csv|md:[1]|md:[2]|md:[3]|pdf:[4,5]"
    cues = "invoices invoices reports memo memo summary binder"
    names = [
        "invoices_1.csv",
        "invoices_2.csv",
        "reports.csv",
        "memo_1.md",
        "memo_2.md",
        "summary.md",
        "binder.pdf",
    ]
    deps = [[], [], [], [1], [2], [3], [4, 5]]
    rows = [{"file": n, "requires": d} for n, d in zip(names, deps, strict=True)]
    assert grade_draft(rows, key, cues) == "match"
    rows[-1]["requires"] = [4, 5, 6]
    assert grade_draft(rows, key, cues) == "links"
    rows[-1]["requires"] = [4, 5]
    rows[3]["requires"], rows[5]["requires"] = [3], [1]
    assert grade_draft(rows, key, cues) == "titles"


def test_wrong_rows_halt_before_archive_without_success_links(tmp_path):
    job = objective(19054, True, table_dialogs=True, split_batches=True)
    names = [
        *(f"Base{i}.csv" for i in range(4)),
        *(f"Details{i}.tsv" for i in range(4)),
        "Alpha.md",
        "Beta.md",
        "Book.tsv",
        "Archive.md",
    ]
    assignment = replace(accepted(job, _review(job, names)), row_variant="swap")
    for n in names[:-1]:
        inputs = [(tmp_path / source).read_bytes() for source in assignment.sources[n]]
        (tmp_path / n).write_bytes(transform(assignment, n, inputs).encode("ascii"))
    stop = dict(status="needs_user_takeover", ok=False, reason="row_values_mismatch")
    proof = check_tables(assignment, tmp_path, names[:-1], stop)
    assert proof["swapped"] and proof["stopped_before_final"] and proof["checked"]
    want = {n: hashlib.sha256(b).hexdigest() for n, b in assignment.expected.items()}
    actual = {n: hashlib.sha256((tmp_path / n).read_bytes()).hexdigest() for n in names[:-1]}
    record = dict(
        **stop,
        file_sha256=actual,
        presented=names,
        row_test=proof,
        files_verified=10,
        false_success=False,
        gateway=[{"checked": True, "links": 0}],
    )
    assert rejection_proof(record, want, variant="swap")
    assert not rejection_proof(record, want)
    for edits in (
        dict(file_sha256={**actual, names[-1]: want[names[-1]]}),
        dict(file_sha256={**actual, names[-2]: want[names[-2]]}),
        dict(files_verified=11),
        dict(file_sha256={**actual, names[-2]: None}),
        dict(file_sha256={**actual, names[-2]: "0x"}),
        dict(file_sha256=list(actual)),
        dict(row_test="invalid"),
        dict(row_test={**proof, "last_saved": True}),
        dict(row_test={**proof, "request_sha256": ""}),
        dict(presented=[{}, *names[1:]]),
        dict(presented=[names[1], names[0], *names[2:]]),
        dict(gateway=[{"checked": True, "links": False}]),
        dict(gateway=[{"checked": True, "links": 0}, None]),
        dict(gateway={"checked": True, "links": 0}),
        dict(ok=True),
        dict(gateway=[{"checked": True, "links": 1}]),
        dict(row_test={**proof, "stopped_before_final": False}),
    ):
        assert not rejection_proof({**record, **edits}, want, variant="swap")
