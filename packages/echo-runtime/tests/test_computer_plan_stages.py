"""Repeated formats in a proposal have distinct identities and no execution rights."""

from __future__ import annotations

import pytest

from runtime.execution.suckers.computer_plan_draft import _batch_steps, _valid_name
from runtime.execution.suckers.computer_plan_stages import (
    Batch,
    batch_names,
    marked_batches,
    parse_batches,
)


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("把每份 B 转成一份【C】。", "每份 B 对应一份【C】。"),
        ("给每份 B 单独写一份【C】。", "每份 B 对应一份【C】。"),
        ("每份 A 各自导出成一份【D】。", "每份 A 对应一份【D】。"),
        ("Merge all D into an 【E】.", "Combine all D into one 【E】."),
        ("Combine all A into a single 【B】.", "Combine all A into one 【B】."),
        ("将全部 A 合并为一份【C】。", "把所有 A 合并成一份【C】。"),
        ("合并所有 B 生成一份【D】。", "把所有 B 合并成一份【D】。"),
        ("For each B, create a 【D】.", "Create as many 【D】 as B."),
        ("Turn each A into one 【C】.", "Create as many 【C】 as A."),
        ("Create one 【C】 for each B.", "Create as many 【C】 as B."),
    ],
)
def test_map_and_merge_clauses_keep_their_original_inputs(text, expected):
    from runtime.execution.suckers.computer_plan_stages import _group_clause

    assert _group_clause(text) == expected


@pytest.mark.parametrize(
    "text",
    [
        "把每份 A 生成两份【B】。",
        "每份 A 和 B 各自导出一份【C】。",
        "不要把所有 A 合并成一份【C】。",
        "把所有 A 与 B 合并成一份【C】。",
        "For each A, create one 【C】 using B.",
        "For each A, create two 【C】.",
        "Create one 【C】 for each A and B.",
        "Do not turn each A into a 【C】.",
        "Merge all D and C into an 【E】.",
        "Merge all D into an 【E】. Write 【F】.",
        "Merge all C into two 【D】.",
        "Don't merge all C into one 【D】.",
    ],
)
def test_map_and_merge_rephrasing_does_not_reinterpret_a_different_quantity_or_scope(text):
    from runtime.execution.suckers.computer_plan_stages import _group_clause

    assert _group_clause(text) == text


@pytest.mark.parametrize(
    ("left", "right", "expected"),
    [
        ("清单", "账单", [0, 1]),
        ("账单", "清单", [1, 0]),
    ],
)
def test_individual_conversion_of_independent_named_groups(left, right, expected):
    goal = (
        "先制作两份清单 TXT 和两份账单 TXT。"
        f"给每份{left}单独写一份说明 MD。给每份{right}单独写一份摘要 MD。"
        "合并所有摘要生成一份记录 DOCX。把全部说明合并成一份文档 DOCX。用文档和记录生成一份周报 PDF。"
    )
    _, notes = marked_batches(goal)
    # Even a syntactically complete proposal can erase a per-item dependency.
    raw = "\n".join(f"{a} 2 -" for a in "ABCDEFG")
    batches, adjusted, relinked = parse_batches(raw, notes)
    assert [b.count for b in batches] == [2, 2, 2, 2, 1, 1, 1]
    assert [b.inputs for b in batches] == [
        (),
        (),
        (expected[0],),
        (expected[1],),
        (3,),
        (2,),
        (4, 5),  # A merge has a sorted dependency set, unlike separate exports.
    ]
    assert adjusted and relinked
    with pytest.raises(ValueError, match="invalid_batch_dependency"):
        parse_batches(raw, marked_batches(goal.replace(f"给每份{left}", "给每份缺失"))[1])
    with pytest.raises(ValueError, match="invalid_batch_dependency"):
        # Guessing a well-formed edge must not rescue a nonexistent input.
        parse_batches(
            raw.replace("C 2 -", "C 2 A"),
            marked_batches(goal.replace(f"给每份{left}", "给每份缺失"))[1],
        )


def _plan(goal, reply):
    prompt, mentions = marked_batches(goal)
    batches, adjusted, _ = parse_batches(reply, mentions)
    names = batch_names(mentions, batches, _valid_name)
    steps, generic = _batch_steps(batches, names, False)
    return prompt, steps, generic, adjusted


def test_an_intermediate_reference_does_not_become_another_output():
    goal = "做五份样本 CSV，每份生成一份修订 CSV。将修订结果合并成一份 TXT，再由 TXT 生成一份 JSON 清单。"
    prompt, rows, generic, adjusted = _plan(goal, "A 1 -\nB 1 A\nC 1 B\nD 1 C")
    assert "由 TXT 生成一份 [D:JSON]" in prompt
    assert not generic and adjusted
    assert [r["requires"] for r in rows] == [
        [],
        [],
        [],
        [],
        [],
        [1],
        [2],
        [3],
        [4],
        [5],
        [6, 7, 8, 9, 10],
        [11],
    ]
    assert rows[0]["file"] == "样本_1.csv"
    assert rows[9]["file"] == "修订_5.csv"
    assert len({r["file"].casefold() for r in rows}) == 12


def test_roles_can_return_to_an_earlier_type_and_fork():
    goal = "Create one Word project brief. Build a PPTX deck. From the deck make a DOCX handout and one PDF."
    prompt, rows, generic, adjusted = _plan(goal, "A 1 -\nB 1 A\nC 1 B\nD 1 B")
    assert "[A:Word]" in prompt and "[C:DOCX]" in prompt
    assert not generic and not adjusted
    assert [(r["file"], r["requires"]) for r in rows] == [
        ("project_brief.docx", []),
        ("deck.pptx", [1]),
        ("handout.docx", [2]),
        ("deck.pdf", [2]),
    ]


def test_two_independent_inputs_can_feed_a_shared_destination():
    goal = "Create one CSV list and an independent JSON record. Merge both into one CSV index."
    _, rows, _, _ = _plan(goal, "A 1 -\nB 1 -\nC 1 A,B")
    assert [r["requires"] for r in rows] == [[], [], [1, 2]]


def test_numbered_teams_have_names_in_the_same_order_as_the_prompt():
    _, rows, generic, adjusted = _plan(
        "给甲、乙、丙三个小队各做一份进度 MD，合为一份周报 MD。", "A 1 -\nB 1 A"
    )
    assert adjusted and not generic
    assert [r["file"] for r in rows] == ["甲_进度.md", "乙_进度.md", "丙_进度.md", "周报.md"]
    assert rows[-1]["requires"] == [1, 2, 3]


@pytest.mark.parametrize(
    "goal",
    [
        "先做两份 CSV，合并 CSV 生成 XLSX，再导出 PDF。",
        "从这份 CSV 导出一份 PDF，再由 CSV 导出一份 MD。",
        "Create a CSV and a mailing CSV. Merge the CSV files into a workbook.",
        "Create one CSV. From the CSV make a PDF.",
        "Prepare two JSON files. Export each JSON to CSV.",
        "整理已有的两份 CSV，合并为一份新 CSV。",
        "先生成一份 CSV，不要再生成第二份 CSV。",
        "Create data.csv then produce summary.csv",
        "先做一份 CSV，再做一份 XLSX。",
        "[A:TXT] 生成一份 CSV，合并为一份 CSV。",
    ],
)
def test_do_not_reclassify_inputs_or_other_requests(goal):
    assert marked_batches(goal) is None


@pytest.mark.parametrize(
    "raw",
    [
        "",
        "A 2 -",
        "A 2 -\nB 1 A\nC 1 B",
        "A 2 A\nB 1 A",
        "A 2 B\nB 1 A",
        "A 2 -\nB 1 B",
        "A 2 -\nB 1 C",
        "A 2 -\nB 1 A,A",
        "A 2 -\nA 1 A",
        "A 2 -\nB 1 A # overwrite",
        "A 2 -\nB 1 ../../x",
        "A 0 -\nB 1 A",
        "A 2 -\nB 1 AB",
        "A 2 -\nD 1 A",
        "A 2 -\nB 0 A",
        "A 20 -\nB 1 A",
    ],
)
def test_graph_is_all_or_nothing_and_strictly_backward(raw):
    _, notes = marked_batches("Create two CSV logs, then merge into a CSV summary.")
    with pytest.raises(ValueError):
        parse_batches(raw, notes)


@pytest.mark.parametrize(
    "goal",
    [
        "做三份进度 MD，合成两份新 MD。",
        "制作三份 CSV，每份各生成两份修订 CSV。",
        "做十三份记录 CSV，合并为一份总结 CSV。",
        "做13份记录 CSV，合并为一份总结 CSV。",
        "做103份记录 CSV，合并为一份总结 CSV。",
        "做十二份记录 CSV，合并为一份总结 CSV。",
        "Create thirteen CSV lists, merge to a final CSV.",
        "Create 2 CSV lists, merge to 14 CSV reports.",
        "给三个小队各生成两份 MD，合为一份 MD。",
    ],
)
def test_unsupported_fanout_or_excessive_literal_overrides_a_short_guess(goal):
    _, notes = marked_batches(goal)
    with pytest.raises(ValueError):
        parse_batches("A 2 -\nB 1 A", notes)


@pytest.mark.parametrize(
    "goal,raw,needs",
    [
        ("制作两份项目说明 PDF，合并成一份手册 PDF。", "A 1 -\nB 1 -", [[], [], [1, 2]]),
        (
            "生成一份 TXT 总纲，从总纲写一份 DOCX 稿件，按稿件生成一份 TXT 摘要和一份 PDF。",
            "A 1 -\nB 1 A\nC 1 B\nD 1 C",
            [[], [1], [2], [2]],
        ),
        (
            "写一份政策说明 DOCX，另做一份独立的示意图 PNG。根据政策说明做一份提要 DOCX，最后用提要和示意图做成一份 PPTX。",
            "A 1 -\nB 1 -\nC 1 A\nD 1 C",
            [[], [], [1], [2, 3]],
        ),
        (
            "Create one PPTX talk. Export to one PDF, then use the original talk to generate one revised PPTX.",
            "A 1 -\nB 1 A\nC 1 B",
            [[], [1], [1]],
        ),
        (
            "Create a CSV list and an independent JSON record. Merge both into one CSV index.",
            "A 1 -\nB 1 A\nC 1 A",
            [[], [], [1, 2]],
        ),
    ],
)
def test_explicit_source_corrections_are_reported(goal, raw, needs):
    _, notes = marked_batches(goal)
    groups, _, relinked = parse_batches(raw, notes)
    assert relinked
    rows, _ = _batch_steps(groups, batch_names(notes, groups, _valid_name), False)
    assert [r["requires"] for r in rows] == needs


def test_each_in_the_previous_clause_cannot_multiply_an_aggregate():
    goal = "Create four TXT notes. Create a TXT copy for each and merge all into one MD."
    _, rows, _, _ = _plan(goal, "A 4 -\nB 1 A\nC 4 B")
    assert len(rows) == 9
    assert rows[-1]["requires"] == [5, 6, 7, 8]


def test_an_unrelated_original_does_not_change_the_selected_input():
    goal = (
        "Create a PPTX talk, turn it into one PDF guide. Use the original guide to make one PPTX."
    )
    _, notes = marked_batches(goal)
    batches, _, relinked = parse_batches("A 1 -\nB 1 A\nC 1 B", notes)
    assert batches[-1].inputs == (1,) and not relinked


@pytest.mark.parametrize("suffix", ["directly from the deck", "from this deck"])
def test_postposed_noun_can_bind_both_outputs_of_one_verb(suffix):
    goal = (
        "Write one DOCX proposal, make one PPTX deck from it, "
        f"then produce a DOCX handout and one PDF version {suffix}."
    )
    _, notes = marked_batches(goal)
    batches, _, relinked = parse_batches("A 1 -\nB 1 A\nC 1 A\nD 1 C", notes)
    assert relinked and batches[2].inputs == batches[3].inputs == (1,)


def test_new_action_ends_the_scope_of_a_postposed_source():
    goal = (
        "Write one DOCX proposal, make one PPTX deck from it, "
        "then produce a DOCX handout and export a PDF version from the deck."
    )
    _, notes = marked_batches(goal)
    batches, _, relinked = parse_batches("A 1 -\nB 1 A\nC 1 A\nD 1 C", notes)
    assert relinked and batches[2].inputs == (0,) and batches[3].inputs == (1,)


@pytest.mark.parametrize(
    ("start", "operation"),
    [
        (
            "Make two MD notes. Save a separate translated MD for each.",
            "Combine all translations into",
        ),
        ("Make two MD notes. Convert the notes to a single TSV.", "From that sheet generate"),
    ],
)
def test_one_unambiguous_input_applies_to_both_products(start, operation):
    goal = f"{start} {operation} one MD guide and a PDF abstract."
    _, notes = marked_batches(goal)
    batches, _, relinked = parse_batches("A 2 -\nB 1 A\nC 1 A\nD 1 A", notes)
    assert relinked and batches[2].inputs == batches[3].inputs == (1,)


def test_shared_trailing_format_without_a_filename():
    goal = (
        "Make a TXT journal. Convert it into a CSV. "
        "Generate a TXT index and a PDF report directly from the CSV."
    )
    _, notes = marked_batches(goal)
    batches, _, relinked = parse_batches("A 1 -\nB 1 A\nC 1 A\nD 1 C", notes)
    assert relinked and batches[2].inputs == batches[3].inputs == (1,)
    assert batch_names(notes, batches, _valid_name)["PDF"] == ["report.pdf"]


@pytest.mark.parametrize(
    "tail", ["From that sheet generate one XLSX guide.", "Generate one XLSX guide from the CSV."]
)
def test_one_shorthand_must_not_resolve_two_earlier_tables(tail):
    goal = f"Make one CSV list. Generate a revised CSV. {tail}"
    _, notes = marked_batches(goal)
    for parent in ("A", "B"):
        _, _, relinked = parse_batches(f"A 1 -\nB 1 A\nC 1 {parent}", notes)
        assert not relinked


def test_reverse_chain_stated_with_a_multiple_file_source():
    from runtime.execution.suckers.computer_plan_terms import explicit_links, file_formats

    goal = "先说成品，一份 DOCX 手册。它需要一份 MD 汇编，汇编由五份 TXT 合并生成。"
    assert explicit_links(goal, file_formats(goal)) == {"TXT": [], "MD": ["TXT"], "DOCX": ["MD"]}


def test_disjoint_products_with_one_format_can_be_addressed_separately():
    text = (
        "生成一份供货表 TSV 和一份独立的报价表 TSV。"
        "从报价表提炼一份目录 TXT，最后把目录和供货表合并成一份 XLSX。"
    )
    _, notes = marked_batches(text)
    batches, _, corrected = parse_batches("A 1 -\nB 1 A\nC 1 A,B\nD 1 C", notes)
    assert corrected and [b.inputs for b in batches] == [(), (), (1,), (0, 2)]


def test_each_group_can_make_a_derivative_and_contribute_to_a_summary():
    text = (
        "为四家店各生成一份盘点表 CSV，逐份改写成一张 MD 工单，"
        "把四张工单合并成一份 MD 汇编，另用最初的盘点表做一份 TXT 说明。"
    )
    _, notes = marked_batches(text)
    batches, counts, corrected = parse_batches("A 1 -\nB 1 -\nC 1 A\nD 1 C", notes)
    assert counts and corrected
    assert [b.count for b in batches] == [4, 4, 1, 1]
    assert [b.inputs for b in batches] == [(), (0,), (1,), (0,)]


def test_an_input_is_addressable_by_its_unique_head_noun():
    prefix = "Make one PNG photo. Generate two PNG crops from it. Build one DOCX guide."
    _, notes = marked_batches(prefix + " Then put both crops in a single PDF.")
    out, _, adjusted = parse_batches("A 1 -\nB 2 A\nC 1 A\nD 1 B,C", notes)
    assert adjusted and out[-1].inputs == (1,)
    _, notes = marked_batches(
        "Make one PNG landscape photo. Generate one PNG cropped photo. Export the photo to one JPG."
    )
    _, _, adjusted = parse_batches("A 1 -\nB 1 A\nC 1 A", notes)
    assert not adjusted


def test_qualifier_of_a_modified_noun_is_not_a_new_source():
    _, notes = marked_batches(
        "Write a MD draft. Make a short MD revision. Combine the revisions into a PDF."
    )
    out, _, adjusted = parse_batches("A 1 -\nB 1 A\nC 1 A", notes)
    assert adjusted and out[-1].inputs == (1,)


def test_preserve_roles_after_extension_and_after_a_count():
    from runtime.execution.suckers.computer_plan_titles import _batch_role, title_hints

    goal = "Create one JSON file of visitor records. Generate a TSV and make one JSON index."
    _, notes = marked_batches(goal)
    groups, _, _ = parse_batches("A 1 -\nB 1 A\nC 1 B", notes)
    assert batch_names(notes, groups, _valid_name)["JSON"] == ["visitor_records.json", "index.json"]
    assert _batch_role("Make two TXT interview notes.", "TXT", 2) == "interview_notes"
    assert not _batch_role("Make three TXT interview notes.", "TXT", 2)
    for bad in ("path/data", "doc.json", "abc@example.org", "run command", "https://site.invalid"):
        assert not title_hints(f"Make a JSON file of {bad}.")


@pytest.mark.parametrize(
    "intro", ["Directly from the ledger, generate", "Using this ledger, create"]
)
def test_introductory_input_is_not_lost_at_the_comma(intro):
    goal = (
        f"Build three TXT journals. Merge the journals into a CSV ledger. {intro} one TXT summary "
        "and a JSON index. Export only the summary to a PDF."
    )
    _, notes = marked_batches(goal)
    groups, _, changed = parse_batches("A 3 -\nB 1 A\nC 1 A\nD 1 A\nE 1 D", notes)
    assert changed
    assert [b.inputs for b in groups] == [(), (0,), (1,), (1,), (2,)]


def test_old_subject_across_two_commas_is_not_an_input():
    goal = (
        "Make a CSV draft. Make a TXT ledger. "
        "From the ledger, with the draft open, make one CSV index."
    )
    _, notes = marked_batches(goal)
    groups, _, changed = parse_batches("A 1 -\nB 1 A\nC 1 A", notes)
    assert not changed and groups[-1].inputs == (0,)


@pytest.mark.parametrize("suffix", ["version", "edition", "copy"])
def test_an_export_of_a_named_version_cannot_use_the_wrong_previous_export(suffix):
    goal = (
        "Create a DOCX guide and make a PDF from it. Use the original guide to generate one shorter DOCX, "
        f"then make a PDF of the shorter {suffix}."
    )
    _, notes = marked_batches(goal)
    for raw in ("D 1 B", "D 1 A", "D 1 C"):
        out, _, adjusted = parse_batches(f"A 1 -\nB 1 A\nC 1 A\n{raw}", notes)
        assert out[-1].inputs == (2,) and adjusted == (raw != "D 1 C")


def test_a_nonexistent_named_version_cannot_override_an_edge():
    goal = (
        "Create a DOCX guide and make a PDF from it. Use the original guide to generate one shorter DOCX, "
        "then make a PDF of the revised version."
    )
    _, notes = marked_batches(goal)
    out, _, adjusted = parse_batches("A 1 -\nB 1 A\nC 1 A\nD 1 A", notes)
    assert out[-1].inputs == (0,) and not adjusted


def test_missing_edge_without_a_literal_merge_is_rejected():
    _, notes = marked_batches("Create two CSV logs, then generate a CSV summary.")
    with pytest.raises(ValueError):
        parse_batches("A 2 -\nB 1 -", notes)


def test_bad_grouping_does_not_disappear_during_expansion():
    with pytest.raises(ValueError, match="ambiguous"):
        _batch_steps([Batch("MD", 3, ()), Batch("MD", 2, (0,))], {}, False)


def test_same_format_names_and_edges_hold_under_a_wrong_chain_proposal():
    from runtime.evals._computer_drafts import _template_accepted, grade_draft
    from runtime.evals._computer_stage_cases import ROLE_CASES
    from runtime.execution.misc.desktop_request import desktop_request

    assert len({goal for _, goal, _, _ in ROLE_CASES}) == len(ROLE_CASES) == 16
    assert sum(len(key.split("|")) for _, _, key, _ in ROLE_CASES) == 67
    for case, goal, key, cues in ROLE_CASES:
        assert not desktop_request(goal)
        marked, notes = marked_batches(goal)
        assert key not in marked and cues not in marked
        reply = "\n".join(f"{chr(65 + i)} 1 {chr(64 + i) if i else '-'}" for i in range(len(notes)))
        _, rows, generic, _ = _plan(goal, reply)
        assert not generic and grade_draft(rows, key, cues) == "match", case
        assert _template_accepted(goal, rows), case


def test_role_substitution_cannot_hide_a_parent_swap():
    from runtime.evals._computer_drafts import grade_draft
    from runtime.evals._computer_stage_cases import ROLE_CASES

    _, goal, key, cues = ROLE_CASES[1]
    _, rows, _, _ = _plan(goal, "A 1 -\nB 1 A\nC 1 A,B\nD 1 A,B")
    assert grade_draft(rows, key, cues) == "match"
    rows[2]["requires"], rows[3]["requires"] = [2], [1]
    # Same types, quantities, and graph shape. Only purpose distinguishes them.
    assert grade_draft(rows, key) == "match"
    assert grade_draft(rows, key, cues) == "titles"


@pytest.mark.parametrize(
    ("source", "expect"),
    [
        ("收货明细", (0,)),
        ("退款明细", (1,)),
        ("明细", None),
        ("明细和收货明细", None),
        ("提要", (2,)),
        ("提要和退款明细", (1, 2)),
        ("提要和未知", None),
        ("提要和提要", None),
        ("the local plan", (3,)),
        ("plan", None),
        ("the plan and the local plan", None),
        ("the local plan and the global plan", (3, 4)),
        ("global plans", None),
        ("global plan and unknown", None),
        ("both", None),
        ("unknown", None),
    ],
)
def test_reference_binding_requires_every_role_and_no_shared_suffix(source, expect):
    from runtime.execution.suckers.computer_plan_sources import named_sources

    assert (
        named_sources(source, ["收货明细", "退款明细", "本月提要", "local_plan", "global_plan"])
        == expect
    )


def test_two_products_with_a_common_source_must_not_be_reclassified_as_inputs():
    goal = "Create one MD record. From the record make a TXT abstract and a TXT memo. Turn the memo into a PDF."
    _, rows, _, _ = _plan(goal, "A 1 -\nB 1 A\nC 1 B\nD 1 B")
    assert [r["requires"] for r in rows] == [[], [1], [1], [3]]


@pytest.mark.parametrize(
    "phrase",
    [
        "Create a TXT forecast and a TXT summary from the table.",
        "Create an MD draft and an MD draft. Use the draft to make a PDF.",
        "Generate one CSV for assets and one CSV for vendors. Print a PDF.",
        "先做一份进度表 CSV 和一份成绩表 CSV，然后整理汇总。",
    ],
)
def test_coordinated_titles_need_an_explicit_later_reference(phrase):
    assert not marked_batches(phrase)


@pytest.mark.parametrize(
    "phrase",
    [
        "Export contract and brief separately as a PDF.",
        "Save the brief and the contract separately as one PDF.",
    ],
)
def test_individual_file_exports_preserve_the_name_and_input(phrase):
    goal = "Create a DOCX contract and a DOCX brief. " + phrase
    _, rows, generic, adjusted = _plan(goal, "A 1 -\nB 1 A\nC 1 A")
    assert adjusted and not generic
    assert {r["file"]: r["requires"] for r in rows} == {
        "contract.docx": [],
        "brief.docx": [],
        "contract.pdf": [1],
        "brief.pdf": [2],
    }


@pytest.mark.parametrize(
    "phrase",
    [
        "Create a markdown checklist and add another checklist.",
        "Create an MD checklist. Send a checklist to somebody.",
        "Create an MD checklist. Export the checklist, then schedule a task.",
        "Create an MD checklist. Send an email from the checklist.",
        "Create a TXT checklist. Build a PDF report from the checklist.",
    ],
)
def test_local_file_reference_does_not_authorize_a_todo_request(phrase):
    from runtime.execution.misc.desktop_request import _file_checklist

    assert not _file_checklist(("checklist.md", "report.pdf"), phrase)


@pytest.mark.parametrize("proposal", ["first", "last", "all"])
def test_mixed_roles_need_more_than_a_correct_format_or_recent_parent(proposal):
    from runtime.evals._computer_drafts import _template_accepted, grade_draft
    from runtime.evals._computer_stage_cases import ALL_ROLE_CASES, CROSS_REFERENCES, MIXED_ROLES

    assert len({g for _, g, _, _ in ALL_ROLE_CASES}) == len(ALL_ROLE_CASES) == 64
    assert len({case for case, _, _, _ in ALL_ROLE_CASES}) == 64
    assert sum(len(key.split("|")) for _, _, key, _ in MIXED_ROLES) == 110
    assert sum(len(key.split("|")) for _, _, key, _ in CROSS_REFERENCES) == 112
    for case, goal, key, cues in ALL_ROLE_CASES:
        # Unique extensions use the type-level branch, exercised below.
        from runtime.execution.suckers.computer_plan_terms import _FORMAT, file_formats

        if len(file_formats(goal)) == len(list(_FORMAT.finditer(goal))):
            assert case in {row[0] for row in CROSS_REFERENCES}
            assert not marked_batches(goal)
            continue
        marked, notes = marked_batches(goal)
        assert key not in marked and cues not in marked
        lines = ["A 1 -"]
        for i in range(1, len(notes)):
            names = [chr(65 + j) for j in range(i)]
            parents = {"first": names[0], "last": names[-1], "all": ",".join(names)}
            lines.append(f"{chr(65 + i)} 1 {parents[proposal]}")
        _, rows, generic, _ = _plan(goal, "\n".join(lines))
        assert grade_draft(rows, key, cues) == "match", case
        assert _template_accepted(goal, rows) and not generic, case


@pytest.mark.parametrize(
    "phrase",
    [
        "把两份清单合成一份",
        "清单单独导出一份",
        "以清单为准写一份",
        "把采购清单、销售清单和未知单合成一份",
        "只用采购清单和遗失清单的",
        "Use both workbooks for a ",
        "Use both the unknown and nonexistent to make a ",
    ],
)
def test_ambiguous_partial_or_wrong_quantities_never_supply_a_replacement_edge(phrase):
    from runtime.execution.suckers.computer_plan_stages import Mention, _direct_sources

    earlier = [Batch("XLSX", 1, ()) for _ in range(3)]
    roles = ["采购清单", "销售清单", "质量清单"]
    assert _direct_sources(Mention("PDF", phrase, "报告"), earlier, roles) is None


def test_named_source_is_not_part_of_the_output_filename():
    goal = "做一张说明图 PNG 和一张底图 PNG。制作一份仅用底图的 PPTX 简介，再由说明图生成一张 JPG 缩图。"
    _, rows, _, _ = _plan(goal, "A 1 -\nB 1 A\nC 1 A\nD 1 C")
    assert rows[2]["file"] == "简介.pptx" and rows[2]["requires"] == [2]


@pytest.mark.parametrize(
    ("goal", "ordered"),
    [
        (
            "Create a DOCX contract and a DOCX brief. Export contract and brief separately as a PDF.",
            (0, 1),
        ),
        (
            "Create a DOCX contract and a DOCX brief. Save the brief and the contract separately as one PDF.",
            (1, 0),
        ),
        ("先写一份 MD 通知，用通知做一份 MD 英文版，再把英文版和通知分别另存为一份 PDF。", (1, 0)),
    ],
)
def test_model_can_propose_an_ordered_pair_of_exports(goal, ordered):
    from runtime.execution.suckers.computer_plan_stages import (
        _EXPORT_EN,
        _EXPORT_ZH,
        batch_proposal,
        first_batch_prompt,
    )

    marked, notes = marked_batches(goal)
    prompt, text = first_batch_prompt(marked, notes)
    assert prompt in (_EXPORT_EN, _EXPORT_ZH) and "|" in prompt and text
    code = " | ".join(chr(65 + i) for i in ordered)
    base = "A 1 -\nB 1 " + ("A" if "通知" in goal else "-") + "\nC 2 "
    raw = base + code
    proposal = batch_proposal(raw, notes)
    batches, adjusted, relinked = parse_batches(raw, notes)
    assert proposal == batches and not adjusted and not relinked
    assert batches[2].separate and batches[2].inputs == ordered
    _, rows, generic, _ = _plan(goal, raw)
    assert not generic
    for i, src in enumerate(ordered):
        assert rows[2 + i]["file"].rsplit(".", 1)[0] == rows[src]["file"].rsplit(".", 1)[0]
        assert rows[2 + i]["requires"] == [src + 1]
    with pytest.raises(ValueError):
        parse_batches(base + code[::-1], notes)
    # A combined proposal still gets the existing deterministic repair,
    # reported as an adjusted dependency even if it named both parents.
    after, _, fixed = parse_batches(base + code.replace("|", ","), notes)
    assert fixed and after == batches


@pytest.mark.parametrize(
    "suffix",
    [
        "1 A|B",
        "3 A|B",
        "2 B|B",
        "2 A|A",
        "2 C|B",
        "2 A|B|A",
        "2 A|B,C",
        "2 A|B /tmp",
        "2 B|",
        "2 A | | B",
    ],
)
def test_invalid_split_reply_is_discarded_before_building_files(suffix):
    _, notes = marked_batches(
        "Create a DOCX contract and a DOCX brief. Export contract and brief separately as a PDF."
    )
    with pytest.raises(ValueError):
        parse_batches(f"A 1 -\nB 1 -\nC {suffix}", notes)


def test_split_cannot_be_invented_for_merge_or_applied_to_a_multi_file_parent():
    _, notes = marked_batches(
        "Create a DOCX contract and a DOCX brief. Merge the contract and brief into one PDF."
    )
    with pytest.raises(ValueError, match="unconfirmed_separate_exports"):
        parse_batches("A 1 -\nB 1 -\nC 2 A|B", notes)
    with pytest.raises(ValueError, match="invalid_split_quantity"):
        parse_batches("A 2 -\nB 1 -\nC 2 A|B", notes)


def test_separate_export_score_requires_the_stated_order_before_and_after_repairs():
    from runtime.evals._computer_drafts import _role_grade, first_proposal_grade
    from runtime.evals._computer_stage_cases import ALL_ROLE_CASES, EXPORT_ORDER

    assert sum(g in EXPORT_ORDER for _, g, _, _ in ALL_ROLE_CASES) == 5
    for name, g, k, cues in ALL_ROLE_CASES:
        if g not in EXPORT_ORDER:
            continue
        order = EXPORT_ORDER[g]
        start = "A 1 -\nB 1 A\nC 2 "
        ends = "|".join(chr(64 + i) for i in order)
        assert first_proposal_grade(g, k, cues, start + ends) == "match", name
        assert first_proposal_grade(g, k, cues, start + ends[::-1]) == "export_order", name
        rows = _plan(g, start + ends)[1]
        assert _role_grade(rows, k, cues, g) == "match", name
        rows[2:] = rows[2:][::-1]
        assert _role_grade(rows, k, cues, g) == "export_order", name


def test_first_offer_is_graded_before_any_repairs_or_retries():
    from runtime.evals._computer_drafts import first_proposal_grade, grade_draft
    from runtime.evals._computer_stage_cases import ROLE_CASES

    _, goal, key, cues = ROLE_CASES[0]
    good = "A 1 -\nB 1 -\nC 1 B\nD 1 A"
    assert first_proposal_grade(goal, key, cues, good) == "match"
    for bad in (None, good[:-1] + "D", good.replace("A 1", "A 12"), good + "\nrun"):
        assert first_proposal_grade(goal, key, cues, bad) == "invalid"
    wrong = "A 1 -\nB 1 A\nC 1 B\nD 1 C"
    assert first_proposal_grade(goal, key, cues, wrong) == "links"
    assert grade_draft(_plan(goal, wrong)[1], key, cues) == "match"
    assert first_proposal_grade("Make one PNG", "png", "", good) == "unmarked"


@pytest.mark.parametrize(
    "last",
    [
        "每份 B 对应一份【C】。",
        "用 A 和 B 做一份【C】。",
        "Create a 【C】 for each B.",
    ],
)
def test_named_sequence_needs_distinct_earlier_sources(last):
    from runtime.execution.suckers.computer_plan_sources import named_sequence

    base = "创建四份【A】。\n每份 A 做一份【B】。\n"
    assert named_sequence(base + last, 3)
    for bad in (
        "最后生成一份【C】。",
        "将 A 和 A 合并为【C】。",
        "每份 A 和 B 生成【C】。",
        "For each C, make one 【C】.",
        "Turn each D into a 【C】.",
        "Use B to make 【D】.",
        "Use B to make 【C】 and 【D】.",
        "Use B to make 【C】 【example】.",
    ):
        assert not named_sequence(base + bad, 3)
    assert not named_sequence(base.replace("四份", "每份") + last, 3)
    assert not named_sequence(base + last, 4)


@pytest.mark.parametrize(
    ("goal", "expected", "edges"),
    [
        (
            "制作三份图录 TXT。给每份图录单独写一份提要 MD。把所有提要合并成一份报告 PDF。将全部图录合并为一份手册 PDF。",
            [
                "制作三份【A】。",
                "每份 A 对应一份【B】。",
                "把所有 B 合并成一份【C】。",
                "把所有 A 合并成一份【D】。",
            ],
            [(3, ()), (3, (0,)), (1, (1,)), (1, (0,))],
        ),
        (
            "Create three TXT notices. For each notice, write one MD outline. "
            "Merge all notices into one PDF manual. Turn each outline into a MD letter.",
            [
                "Create three 【A】.",
                "Create as many 【B】 as A.",
                "Combine all A into one 【C】.",
                "Create as many 【D】 as B.",
            ],
            [(3, ()), (3, (0,)), (1, (0,)), (3, (1,))],
        ),
    ],
)
def test_repeated_named_series_only_compresses_the_proposal(goal, expected, edges):
    from runtime.execution.suckers.computer_plan_stages import first_batch_prompt

    marked, notes = marked_batches(goal)
    before = list(notes)
    _, body = first_batch_prompt(marked, notes)
    assert body.splitlines() == expected
    assert notes == before and "TXT" in marked
    checked, _, _ = parse_batches("A 1 -\nB 1 A\nC 1 B\nD 1 A", notes)
    assert [(b.count, b.inputs) for b in checked] == edges


def test_single_origin_does_not_compress_an_unresolved_source():
    from runtime.execution.suckers.computer_plan_stages import first_batch_prompt

    goal = "制作三份图录 TXT。给每份缺失单独写一份提要 MD。把所有提要合并成一份报告 PDF。将全部图录合并为一份手册 PDF。"
    marked, notes = marked_batches(goal)
    assert first_batch_prompt(marked, notes)[1] == marked
    with pytest.raises(ValueError, match="invalid_batch_dependency"):
        parse_batches("A 3 -\nB 3 A\nC 1 B\nD 1 A", notes)


def test_ambiguous_shorthand_and_user_markers_are_not_replaced():
    from runtime.execution.suckers.computer_plan_sources import symbolic_goal
    from runtime.execution.suckers.computer_plan_stages import Mention

    notes = [
        Mention("CSV", "整理一份", ""),
        Mention("CSV", "和一份", ""),
        Mention("PDF", "。从清单制作一份", "。"),
    ]
    titles = ["甲组清单", "乙组清单", "合计"]
    assert symbolic_goal(notes, titles) is None
    for reserved in ("【A】", "C", "CSV", "每份", "逐份", "separately"):
        notes[-1] = Mention("PDF", "。根据甲组清单和乙组清单制作一份", reserved)
        assert symbolic_goal(notes, titles) is None


def test_original_output_requires_one_distinct_explicit_source():
    from runtime.execution.suckers.computer_plan_terms import shared_references
    from runtime.execution.suckers.computer_plan_titles import bind_titles

    prefix = "制作两张线稿 JPG，逐张转为 PNG 图版。"
    goal = prefix + "将原始线稿合并为一份 PDF 预览。"
    assert shared_references(goal, ("JPG", "PNG", "PDF")) == {"PDF": "JPG"}
    for changed in (
        goal.replace("图版", "线稿"),
        goal.replace("线稿合", "草稿合"),
        goal.replace("原始", "修改后的"),
    ):
        assert not shared_references(changed, ("JPG", "PNG", "PDF"))
    names = bind_titles(
        goal,
        {"JPG": 2, "PNG": 2, "PDF": 1},
        {"JPG": [], "PNG": ["JPG"], "PDF": ["JPG"]},
        {},
        _valid_name,
    )
    assert names["PNG"] == ["图版_1.png", "图版_2.png"]


@pytest.mark.parametrize("join", ["from", "using", "based on"])
def test_distinct_postposed_sources_do_not_leak_across_siblings(join):
    goal = (
        "Create a TXT synopsis and a TXT outline. "
        f"Prepare a PDF brochure {join} the outline and a DOCX quote from the synopsis."
    )
    _, rows, _, _ = _plan(goal, "A 1 -\nB 1 A\nC 1 A\nD 1 B")
    assert [r["requires"] for r in rows] == [[], [], [2], [1]]


def test_ambiguous_pronoun_cannot_expand_an_unrelated_batch():
    from runtime.execution.suckers.computer_plan_stages import (
        Mention,
        _direct_sources,
        _paired_subject,
    )

    note = Mention("MD", "Merge them into an ", "article about both campaigns.")
    sources = [Batch("TXT", 1, ()), Batch("TXT", 2, ())]
    assert _direct_sources(note, sources, ["news", "details"]) is None
    notes = [
        Mention("TXT", "", "summary of news."),
        Mention("TXT", "", "summary of details."),
        note,
    ]
    assert _paired_subject(notes, [Batch("TXT", 1, ()), Batch("TXT", 1, ())]) is None


def test_no_unsafe_names_or_overwrite_from_repeated_titles():
    for word in ("CON", "AUX", "results"):
        goal = f"Create a CSV {word}. Merge into a CSV {word}."
        _, rows, generic, _ = _plan(goal, "A 1 -\nB 1 A")
        assert generic
        assert [r["file"] for r in rows] == ["Data1.csv", "Data2.csv"]
