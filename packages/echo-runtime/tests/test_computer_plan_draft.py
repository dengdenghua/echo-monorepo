"""Goal-only planning, repeated formats and independent graph scoring."""

from types import SimpleNamespace

import pytest

from runtime.evals._computer_drafts import DRAFT_CASES, _template_accepted, grade_draft
from runtime.execution.suckers import computer_plan_draft as draft


def _row(file, *before):
    return {"file": file, "requires": list(before)}


def test_draft_grading_binds_repeated_inputs_and_checks_every_direct_edge():
    key = "md|md|csv|txt:13|txt:2|pdf:45"
    # Both same-format groups occur in a different order, with one cross-format edge.
    actual = [
        _row("b.md"),
        _row("notes.txt", 1),
        _row("a.md"),
        _row("t.csv"),
        _row("summary.txt", 4, 3),
        _row("all.pdf", 2, 5),
    ]
    assert grade_draft(actual, key) == "match"
    for mistake in ([1, 4], [4], [3, 4, 4], [3, 4, 1], [3, 5], [True, 4], [0, 4], [3, 4, 6]):
        assert grade_draft([*actual[:4], _row("x.txt", *mistake), actual[5]], key) == "links"
    assert grade_draft(actual[:-1], key) == "format"
    assert grade_draft([*actual[:-1], _row("y.png", 2, 5)], key) == "format"


def test_fixed_draft_inputs_are_goals_and_known_graphs_reach_the_editor():
    assert [len(v) for v in DRAFT_CASES.values()] == [12, 16, 12, 16]
    for cases in DRAFT_CASES.values():
        for goal, key in cases:
            rows = []
            for i, entry in enumerate(key.split("|"), 1):
                kind, _, needs = entry.partition(":")
                rows.append(_row(f"File{i}.{kind}", *map(int, needs)))
            assert grade_draft(rows, key) == "match"
            assert _template_accepted(goal, rows)


def test_staged_regression_routes_reach_editor_and_check_index_11():
    from runtime.evals._computer_stage_cases import STAGE_CASES

    assert len({name for name, _, _ in STAGE_CASES}) == len(STAGE_CASES) == 82
    assert len({goal for _, goal, _ in STAGE_CASES}) == 82
    checked = 0
    for case, goal, key in STAGE_CASES:
        rows = []
        for i, entry in enumerate(key.split("|"), 1):
            kind, _, ids = entry.partition(":")
            refs = map(int, ids[1:-1].split(",")) if ids else ()
            rows.append(
                _row(
                    f"checklist.{kind}" if case == "k04" and kind == "txt" else f"File{i}.{kind}",
                    *refs,
                )
            )
        assert grade_draft(rows, key) == "match", case
        assert _template_accepted(goal, rows), case
        checked += len(rows)
        if len(rows) == 12:
            assert rows[-1]["requires"] == [11]
            rows[-1]["requires"] = [1]
            assert grade_draft(rows, key) == "links"
    assert checked == 430


@pytest.mark.parametrize("key", ["csv|md:[2]", "csv|md:[1,1]", "md:[0]", "md:1"])
def test_bad_reference_cannot_pass_as_a_valid_draft(key):
    with pytest.raises(ValueError, match="invalid draft reference"):
        grade_draft([], key)


def _plan(goal, *answers):
    replies = iter(answers)
    requests: list[object] = []

    def call(request):
        assert len(requests) < 3 and not request.tools and not request.images_b64
        requests.append(request)
        return SimpleNamespace(text=next(replies), tool_calls=[])

    planner = SimpleNamespace(router=SimpleNamespace(call=call), model="test")
    result = draft.draft_file_plan(goal, planner, lambda: False)
    assert result["model_calls"] == len(requests) and result["dependency_mode"] == "draft"
    return result


def test_batch_review_uses_checked_positions_and_hides_discarded_model_content():
    goal = (
        "Make two CSV boxes and two CSV invoices. For each invoice, write an MD note. "
        "For each box, write an MD label. Merge all labels into a TXT manifest. "
        "Merge all notes into a TXT register."
    )
    proposal = "A 1 -\nB 1 -\nC 1 A\nD 1 B\nE 1 C\nF 1 D"
    plan = _plan(goal, proposal)
    assert plan["retried_batches"] is False
    assert plan["batch_changes"] == [
        {"first": 1, "count": 2, "proposed_count": 1},
        {"first": 3, "count": 2, "proposed_count": 1},
        {"first": 5, "count": 2, "proposed_count": 1, "changed_inputs": True},
        {"first": 7, "count": 2, "proposed_count": 1, "changed_inputs": True},
        {"first": 9, "count": 1, "changed_inputs": True},
        {"first": 10, "count": 1, "changed_inputs": True},
    ]
    revised = _plan(goal, "invalid content", "A 2 -\nB 2 -\nC 2 B\nD 2 A\nE 1 D\nF 1 C")
    assert revised["retried_batches"] is True and revised["batch_changes"] == []
    assert revised["steps"] == plan["steps"] and "invalid content" not in str(revised)


def test_both_orders_of_each_named_export_require_the_right_files_and_roles():
    from runtime.evals._computer_drafts import _role_grade, first_proposal_grade
    from runtime.evals._computer_stage_cases import EXPORT_CASES, EXPORT_ORDER

    assert len(EXPORT_CASES) == 24
    assert sum(len(labels.split()) for _, _, _, labels in EXPORT_CASES) == 104
    for name, goal, key, cues in EXPORT_CASES:
        sources = key.split("|")[:-2]
        head = []
        for i, spec in enumerate(sources):
            links = spec.partition(":")[2].strip("[]")
            needs = ",".join(chr(64 + int(p)) for p in links.split(",")) if links else "-"
            head.append(f"{chr(65 + i)} 1 {needs}")
        order = "|".join(chr(64 + p) for p in EXPORT_ORDER[goal])
        prefix = "\n".join([*head, f"{chr(65 + len(head))} 2 "])
        assert first_proposal_grade(goal, key, cues, prefix + order) == "match", name
        assert first_proposal_grade(goal, key, cues, prefix + order[::-1]) == "export_order", name
        rows = _plan(goal, prefix + order)["steps"]
        assert _role_grade(rows, key, cues, goal) == "match", name
        assert _template_accepted(goal, rows)
        if len(sources) == 2 and ":" not in sources[1]:
            # Keep all numeric references and the unordered, labelled graph
            # valid while swapping the identities of both independent inputs.
            for a, b in ((0, 1), (2, 3)):
                rows[a]["file"], rows[b]["file"] = rows[b]["file"], rows[a]["file"]
            assert grade_draft(rows, key, cues) == "match"
            assert _role_grade(rows, key, cues, goal) == "export_order"


def test_bad_separate_reply_replans_only_the_prefix_and_checks_the_whole_graph():
    from runtime.execution.suckers.computer_plan_stages import export_prefix, marked_batches

    goal = (
        "Create one CSV register and one CSV journal. Combine the register and journal into a CSV ledger. "
        "Export the ledger and the journal separately as XLSX."
    )
    marked, notes = marked_batches(goal)
    _, prompt, suffix = export_prefix(marked, notes)
    assert suffix == "D 2 C|B" and "separately" not in prompt and "XLSX" not in prompt
    assert export_prefix(marked.replace("[D:XLSX]", "[C:XLSX]"), notes) is None
    assert export_prefix(marked + " more", notes) is None
    bad = "A 1 -\nB 1 -\nC 1 A|B\nD 2 C|B"
    prefix = "A 1 -\nB 1 -\nC 1 A,B"
    plan = _plan(goal, bad, prefix)
    assert plan["model_calls"] == 2 and plan["adjusted_counts"] and plan["adjusted_dependencies"]
    assert plan["retried_batches"] is True
    assert plan["batch_changes"] == [{"first": 4, "count": 2, "explicit_export": True}]
    assert [row["requires"] for row in plan["steps"]] == [[], [], [1, 2], [3], [2]]
    assert _template_accepted(goal, plan["steps"])
    for invalid in (prefix + "\nD 2 C|B", prefix.replace("A,B", "A,D"), "A 1 -\nB 1 -", bad):
        with pytest.raises(ValueError):
            _plan(goal, bad, invalid)


def test_a_bad_name_cannot_change_a_proposed_count_or_topology():
    plan = _plan(
        "从 JSON 制作一份 XLSX 表格，最后保存为 PDF。",
        "JSON:1\nXLSX:1\nPDF:1",
        "JSON -> XLSX\nXLSX -> PDF",
        "notes.json\n..\\bad.xlsx\nsum.pdf",
    )
    assert plan["generic_names"] is True
    assert grade_draft(plan["steps"], "json|xlsx:1|pdf:2") == "match"
    assert all("\\" not in row["file"] for row in plan["steps"])


def test_same_size_groups_pair_by_position_and_different_groups_are_ambiguous():
    parents = {"TXT": [], "JSON": ["TXT"], "MD": ["JSON"]}
    counts = {"TXT": 2, "JSON": 2, "MD": 1}
    steps, generic = draft._expand(counts, parents, {}, False)
    assert generic and grade_draft(steps, "txt|txt|json:1|json:2|md:34") == "match"
    with pytest.raises(ValueError, match="ambiguous"):
        draft._expand({**counts, "TXT": 3}, parents, {}, True)


@pytest.mark.parametrize(
    "bad",
    [
        "CSV -> DOCX",
        "CSV -> CSV",
        "CSV -> JPG\nJPG -> CSV",
        "CSV -> JPG\nCSV -> JPG",
        "CSV -> JPG\nextra",
        "CSV -> PNG\nPNG -> JPG",
        "",
    ],
)
def test_group_sources_are_a_closed_acyclic_graph(bad):
    assert draft._sources(bad, ("CSV", "JPG")) is None


def test_draft_counts_are_positive_and_closed():
    formats = ("CSV", "XLSX")
    for answer in (
        "CSV:0\nXLSX:1",
        "CSV:13\nXLSX:1",
        "CSV:2\nXLSX:1\nCSV:2",
        "CSV:1\nPDF:1",
        "CSV:2",
        "CSV:1\nXLSX:1\nJSON:2",
        "CSV:1\nXLSX:1\nexecute",
    ):
        assert not draft._quantities(answer, formats)


def test_missing_office_extensions_are_editable_suggestions():
    goal = "先准备一份电子表格，用它制作演示文稿。"
    plan = _plan(goal, "XLSX:1\nPowerPoint:1", "Excel → PPT", "Sample.xlsx\nReview.pptx")
    assert plan["suggested_formats"] == ["XLSX", "PPTX"]
    assert grade_draft(plan["steps"], "xlsx|pptx:1") == "match"
    assert plan["adjusted_counts"] is False
    assert "adjusted_dependencies" not in plan


def test_do_not_add_default_extensions_to_qualified_or_ambiguous_requests():
    from runtime.execution.suckers.computer_plan_terms import file_formats, suggest_formats

    for goal in [
        "Edit the existing proposal and spreadsheet.",
        "Make a presentation without a report.",
        "要演示文稿，不要电子表格。",
        "根据现有工作表做简报。",
        "Use my.docx to prepare slides.",
        "Make a plain text report.",
        "Write a Markdown report.",
        "给我一份 PDF 报告。",
        "Create a CSV file then turn it into a PNG.",
    ]:
        assert suggest_formats(goal, file_formats(goal)) == (goal, ())


def test_guarded_disagreement_when_every_step_explicitly_names_its_source():
    plan = _plan(
        "I need a PDF from a new DOCX using two new PNG illustrations.",
        "PDF:1\nDOCX:0\nPNG:0",
        "DOCX -> PDF\nPDF -> PNG",
        "cover.png\ndiagram.png\nbrief.docx\nbrief.pdf",
    )
    assert plan["adjusted_counts"] and plan["adjusted_dependencies"]
    assert grade_draft(plan["steps"], "png|png|docx:12|pdf:3") == "match"
    assert not plan["generic_names"]


def test_explicit_grouping_does_not_silently_serialize_outputs():
    plan = _plan(
        "用新建的 CSV 数据分别做 DOCX 说明和 PPTX 课件，最后把说明另存为 PDF。",
        "CSV:1\nDOCX:1\nPPTX:1\nPDF:1",
        "CSV -> DOCX -> PPTX -> PDF",
        "sales.csv\nhelp.docx\ndemo.pptx\nhelp.pdf",
    )
    assert plan["adjusted_dependencies"]
    assert grade_draft(plan["steps"], "csv|docx:1|pptx:1|pdf:2") == "match"


def test_simple_quantities_must_apply_to_the_same_entity():
    from runtime.execution.suckers.computer_plan_terms import (
        coordinated_counts,
        file_formats,
        literal_counts,
    )

    assert coordinated_counts("One CSV per district for five districts. Merge into XLSX.") == {
        "CSV": 5
    }
    assert not coordinated_counts("One CSV per district for five stores.")
    assert coordinated_counts("给甲、乙、丙各做一份 DOCX。") == {"DOCX": 3}
    assert not coordinated_counts("各做一份 JSON。")
    for goal in [
        "a JPG and some PDFs",
        "a JPG and a PDF per client",
        "a JPG, a PDF and another JPG",
    ]:
        assert not literal_counts(goal, file_formats(goal))


def test_aliases_cannot_smuggle_duplicate_or_unrelated_formats():
    assert draft._quantities("MD:1\nMarkdown:2\nTXT:1", ("MD", "TXT")) == {}
    assert draft._sources("PNG -> Word -> PDF", ("PNG", "DOCX", "PDF")) == {
        "PNG": [],
        "DOCX": ["PNG"],
        "PDF": ["DOCX"],
    }
    assert draft._sources("PNG -> Word -> PDF -> DOCX", ("PNG", "DOCX", "PDF")) is None
    assert draft._sources("PNG -> Word -> HTML", ("PNG", "DOCX", "PDF")) is None


def test_each_direct_source_must_recur_before_removing_an_indirect_edge():
    from runtime.execution.suckers.computer_plan_terms import explicit_links, file_formats

    goal = "准备两组 JPG 图集，从图集生成 PNG 拼图，把两张拼图合并成 PDF。"
    assert explicit_links(goal, file_formats(goal)) == {"JPG": [], "PNG": ["JPG"], "PDF": ["PNG"]}
    for other in (
        goal.replace("两张拼图", "图集和拼图"),
        goal.replace("从图集生成", "生成"),
        goal.replace("把两张拼图合并成", "把其他材料合并成"),
    ):
        assert explicit_links(other, file_formats(other)) is None


def test_numbered_titles_cannot_modify_a_format_or_copy_demonstration_values():
    names = draft._titles(
        "1: 四月_CSV\n2: 五月_csv\n3: Budget_PDF\n4: 季度简报\n5: 订单汇总",
        ["CSV", "CSV", "XLSX", "DOCX", "PDF"],
        "合并两月数据",
    )
    assert names == {"CSV": ["四月.csv", "五月.csv"], "DOCX": ["季度简报.docx"]}
    for bad in ("1: Summary\n3: Print", "1: Good\n1: Bad", "1: Good\n2: Print\n3: Added"):
        assert draft._titles(bad, ["DOCX", "PDF"], "Monthly report") == {}
    assert not draft._titles("1: CON\n2: ../out", ["CSV", "JSON"], "exports")
    assert not draft._titles("1: north and south", ["TXT"], "notes")
    assert draft._titles("1: Sales\n2: Sales", ["CSV", "CSV"], "Two sales reports") == {
        "CSV": ["Sales_1.csv", "Sales_2.csv"],
    }


def test_only_complementary_partials_with_an_identical_common_subgraph_can_merge():
    kinds = ("PNG", "TXT", "DOCX", "PDF")
    a = "PNG -> DOCX\nDOCX -> PDF"
    b = "TXT -> DOCX\nDOCX -> PDF"
    assert draft._complete(a, b, kinds, "") == {
        "PNG": [],
        "TXT": [],
        "DOCX": ["PNG", "TXT"],
        "PDF": ["DOCX"],
    }
    for conflict in (
        "TXT -> DOCX\nPDF -> DOCX",
        "TXT -> DOCX",
        a,
        "TXT -> DOCX\nDOCX -> PDF\nPDF -> TXT",
        "JPG -> DOCX\nDOCX -> PDF",
        b + "\nDOCX -> PDF",
        b + "\nother",
    ):
        assert draft._complete(a, conflict, kinds, "") is None
    assert (
        draft._complete(
            "JPG -> TXT\nTXT -> DOCX\nJPG -> DOCX",
            "JPG -> TXT\nTXT -> DOCX\nDOCX -> PDF",
            ("JPG", "TXT", "DOCX", "PDF", "PNG"),
            "",
        )
        is None
    )


def test_explicit_parallel_output_inherits_only_the_known_sibling_input():
    raw = "MD -> DOCX\nDOCX -> PDF"
    goal = (
        "Use MD to produce a DOCX manual and a parallel PPTX presentation. Print the manual as PDF."
    )
    kinds = ("MD", "DOCX", "PPTX", "PDF")
    assert draft._complete(raw, raw, kinds, goal) == {
        "MD": [],
        "DOCX": ["MD"],
        "PPTX": ["MD"],
        "PDF": ["DOCX"],
    }
    assert draft._complete(raw, raw, kinds, goal.replace("parallel", "new")) is None
    assert draft._complete(raw, raw, kinds, goal + " Keep DOCX.") is None


def test_repeated_literal_role_must_be_unique_and_cannot_introduce_a_cycle():
    from runtime.execution.suckers.computer_plan_terms import shared_references

    goal = "Make a JPG cover from a DOCX source. Produce a PNG from the same source."
    assert shared_references(goal, ("JPG", "DOCX", "PNG")) == {"PNG": "DOCX"}
    assert not shared_references(
        "TXT source and MD source. Make a PDF from the same source.", ("TXT", "MD", "PDF")
    )
    assert not shared_references(goal.replace("same source", "same text"), ("JPG", "DOCX", "PNG"))
    plan = _plan(
        "Make a TXT source and a JPG. Create a PDF from the same source.",
        "TXT:1\nJPG:1\nPDF:1",
        "JPG -> PDF -> TXT",
        "1: Image\n2: Paper\n3: Text",
    )
    assert grade_draft(plan["steps"], "jpg|pdf:1|txt:2") == "match"


def test_named_two_result_join_does_not_retain_a_shortcut_from_the_root():
    plan = _plan(
        "创建一个 TXT 记录。分别制作 MD 笔记和 PDF 海报，用这两个结果一起做 PPTX。",
        "TXT:1\nMD:1\nPDF:1\nPPTX:1",
        "TXT -> MD\nTXT -> PDF\nTXT -> PPTX\nMD -> PPTX\nPDF -> PPTX",
        "1: 记录\n2: 笔记\n3: 海报\n4: 汇总",
    )
    assert grade_draft(plan["steps"], "txt|md:1|pdf:1|pptx:23") == "match"


def test_role_grading_does_not_accept_a_swap_across_parallel_branches():
    key = "csv|csv|xlsx:1|xlsx:2|pdf:34"
    rows = [
        {"file": "Red.csv", "requires": []},
        {"file": "Blue.csv", "requires": []},
        {"file": "Blue.xlsx", "requires": [1]},
        {"file": "Red.xlsx", "requires": [2]},
        {"file": "Summary.pdf", "requires": [3, 4]},
    ]
    assert grade_draft(rows, key) == "match"
    assert grade_draft(rows, key, "red blue red blue summary|report") == "titles"
    rows[2]["requires"] = [2]
    rows[3]["requires"] = [1]
    assert grade_draft(rows, key, "red blue red blue summary|report") == "match"


@pytest.mark.parametrize(
    "goal",
    [
        "一套 PPTX 宣讲稿，来自一份 DOCX 讲义和一张 PNG 流程图。讲义和流程图都基于同一份 MD 大纲。",
        "Prepare a PPTX lesson from a DOCX script and a PNG sketch. Build both from the same new MD outline.",
    ],
)
def test_reverse_join_does_not_collapse_into_a_chain(goal):
    from runtime.execution.suckers.computer_plan_terms import explicit_links, file_formats

    assert explicit_links(goal, file_formats(goal)) == {
        "MD": [],
        "DOCX": ["MD"],
        "PNG": ["MD"],
        "PPTX": ["DOCX", "PNG"],
    }


def test_keep_roles_tied_to_their_file_type_when_model_reverses_them():
    plan = _plan(
        "我要 PDF 定稿。它来自 DOCX 通知。通知中需附上一张 PNG 地图，地图依据一份新建的 XLSX 道路表制作。",
        "PDF:1\nDOCX:1\nPNG:1\nXLSX:1",
        "PDF -> DOCX\nDOCX -> PNG\nPNG -> XLSX",
        "1: 定稿\n2: 通知\n3: 地图\n4: 道路表",
    )
    assert plan["adjusted_dependencies"] and plan["adjusted_titles"]
    assert [x["file"] for x in plan["steps"]] == [
        "道路表.xlsx",
        "地图.png",
        "通知.docx",
        "定稿.pdf",
    ]
    assert grade_draft(plan["steps"], "xlsx|png:1|docx:2|pdf:3") == "match"


@pytest.mark.parametrize(
    "goal,expected",
    [
        ("撰写一份 DOCX 简报并导出 PDF。", ("年度回顾.docx", "年度回顾.pdf")),
        ("撰写一份 DOCX 采购建议并导出 PDF。", ("采购建议.docx", "采购建议.pdf")),
        ("撰写一份 DOCX 采购建议并导出 PDF 定稿。", ("采购建议.docx", "定稿.pdf")),
    ],
)
def test_a_pdf_export_keeps_an_aligned_title_unless_it_has_a_separate_name(goal, expected):
    from runtime.execution.suckers.computer_plan_titles import bind_titles

    original = {"DOCX": ["年度回顾.docx"], "PDF": ["年度回顾.pdf"]}
    names = bind_titles(
        goal, {"DOCX": 1, "PDF": 1}, {"PDF": ["DOCX"], "DOCX": []}, original, draft._valid_name
    )
    assert (names["DOCX"][0], names["PDF"][0]) == expected
    assert original["DOCX"] == ["年度回顾.docx"]


def test_pairing_uses_explicit_entities_without_inventing_more_inputs():
    from runtime.execution.suckers.computer_plan_terms import item_labels
    from runtime.execution.suckers.computer_plan_titles import bind_titles

    goal = "One TSV each for Tokyo and New York, convert each into XLSX. Merge the workbooks into a PDF report."
    assert item_labels(goal) == {"TSV": ["Tokyo", "New York"]}
    assert item_labels("Prepare one TXT each for work or study.") == {}
    assert item_labels("Make a CSV each for two stores and convert to one XLSX.") == {}
    assert item_labels("给一、二、三号部门各准备一份 CSV。") == {
        "CSV": ["一号部门", "二号部门", "三号部门"]
    }
    names = bind_titles(
        goal,
        {"TSV": 2, "XLSX": 2, "PDF": 1},
        {"TSV": [], "XLSX": ["TSV"], "PDF": ["XLSX"]},
        {},
        draft._valid_name,
    )
    assert names["TSV"] == ["Tokyo.tsv", "New York.tsv"]
    assert names["XLSX"] == ["Tokyo.xlsx", "New York.xlsx"]


def test_ambiguous_conjunction_does_not_force_a_fork_or_backwards_chain():
    from runtime.execution.suckers.computer_plan_terms import explicit_links, file_formats

    for goal in (
        "Make a PDF from a DOCX, then use the file to create a PPTX",
        "Export both pages from XLSX into DOCX and then convert to PDF",
        "Use the XLSX to make a CSV and then merge it into a PNG.",
        "Do an XLSX and a DOCX. Make a PDF.",
        "先做 XLSX，把两份数据分别合在 DOCX 和 PPTX 中，然后任选其一转为 PDF。",
        "从 CSV 先做两张 XLSX，分别对应两个 DOCX，最后转成 XLSX。",
    ):
        assert explicit_links(goal, file_formats(goal)) is None


@pytest.mark.parametrize(
    "goal,size,label,summary",
    [
        (
            "Create 5 warehouse inventory CSV files. Make one MD subtotal for each CSV. Combine all MD subtotals into one TXT total.",
            5,
            "warehouse_inventory",
            "subtotal",
        ),
        (
            "Create three station CSV files. Write 1 MD report per CSV.",
            3,
            "station",
            "report",
        ),
        (
            "Prepare three visitor log CSVs. Write a MD visitor overview per CSV.",
            3,
            "visitor_log",
            "visitor_overview",
        ),
        ("制作两份销售明细 CSV，每个 CSV 各生成一份 MD 业务概况。", 2, "销售明细", "业务概况"),
    ],
)
def test_counted_roles_replace_only_missing_or_generic_batch_names(goal, size, label, summary):
    from runtime.execution.suckers.computer_plan_titles import bind_titles

    inputs = {"CSV": [f"Data{idx + 1}.csv" for idx in range(size)]}
    result = bind_titles(
        goal, {"CSV": size, "MD": size}, {"CSV": [], "MD": ["CSV"]}, inputs, draft._valid_name
    )
    assert result["CSV"] == [f"{label}_{i}.csv" for i in range(1, size + 1)]
    assert result["MD"] == [f"{summary}_{i}.md" for i in range(1, size + 1)]
    assert inputs["CSV"][0] == "Data1.csv"


def test_batch_role_never_modifies_counts_or_distinct_labels():
    from runtime.execution.suckers.computer_plan_titles import bind_titles

    def titles(goal, proposed=None):
        return bind_titles(goal, {"CSV": 2}, {"CSV": []}, proposed or {}, draft._valid_name)

    for goal in (
        "Prepare three store CSVs.",
        "Prepare 12 份货运 CSV。",
        "Prepare 2 East CSV files and 2 West CSV files.",
        "Create 2 sales and marketing CSVs.",
        "Create 2 logs from my CSV files.",
        "Create 2 team/visitor CSV files.",
    ):
        assert titles(goal) == {}
    original = {"CSV": ["North.csv", "South.csv"]}
    assert titles("Prepare 2 delivery CSV files.", original) == original


@pytest.mark.parametrize(
    ("which", "parents", "adjusted"),
    [("original TXT", [1, 2], True), ("converted MD", [3, 4], False)],
)
def test_one_product_per_name_binds_the_requested_version(which, parents, adjusted):
    goal = f"Create two TXT files named Gate and Level. Convert each to Markdown. Put both {which} files in a DOCX report."
    counts = "TXT:2\nMD:2\nDOCX:1"
    links = "TXT->MD->DOCX"
    result = _plan(goal, counts, links, "1 Gate\n2 Level\n3 Gate\n4 Level\n5 report")
    assert [row["requires"] for row in result["steps"]] == [[], [], [1], [2], parents]
    assert result.get("adjusted_dependencies", False) is adjusted
    assert not result["adjusted_counts"]
    assert result["model_calls"] == 3
    assert _template_accepted(goal, result["steps"])
    with pytest.raises(ValueError, match="invalid draft graph"):
        _plan(goal, counts, "invalid", "invalid")
