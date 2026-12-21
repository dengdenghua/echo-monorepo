"""A named group is evidence for only that group and its actual conversions."""

import pytest

from runtime.execution.suckers.computer_plan_draft import _valid_name
from runtime.execution.suckers.computer_plan_items import named_sources
from runtime.execution.suckers.computer_plan_titles import bind_titles


@pytest.mark.parametrize(
    ("goal", "names"),
    [
        ("给两份 CSV 起个名字。", []),
        ("请先分别整理采购、配送和退货三份 CSV。", ["采购", "配送", "退货"]),
        ("需要两份 CSV，分别是春季和秋季。", ["春季", "秋季"]),
        ("先制作两张 CSV，一张运费，一张餐费。", ["运费", "餐费"]),
        ("Create two CSV files, a guest list and an agenda.", ["guest list", "agenda"]),
        ("Make two CSV files called Bristol and New York.", ["Bristol", "New York"]),
        ("Draft separate CSV files for Tokyo and Lima.", ["Tokyo", "Lima"]),
    ],
)
def test_explicit_first_list_is_local_to_its_sentence(goal, names):
    assert named_sources(goal + " Then use the files for a summary in XLSX.") == (
        {"CSV": names} if names else {}
    )


@pytest.mark.parametrize(
    "goal",
    [
        "先准备两份 TXT，分别是报告和摘要或计划。",
        "请制作春天和春天两份 CSV。",
        "先准备两份 TXT，分别为正文和附件和索引。",
        "需要三份 TXT，分别是导言和结尾。",
        "做两张 PNG，一张图例，一份图表。",
        "做两张 PNG，一张示意图，另一张自己决定。",
        "请先创建收入和支出两份 CSV，另有一份税费。",
        "Write two CSV files, a schedule and a PDF.",
        "Create two TXT files, a report and an archive from existing files.",
        "Create separate TXT files for sales and marketing.",
        "Create one TXT file, a summary and a schedule.",
        "Create two TXT files named EAST and East.",
        "Create two TXT files named East or West.",
        "Create two TXT files named East and Open.",
        "Create two TXT files named East and West.txt.",
        "Make two CSV files for C:/names and London.",
        "Make two CSV files for London and Paris and email my team.",
        "Write a DOCX first. Create two CSV files named Alpha and Beta.",
    ],
)
def test_ambiguous_or_unsafe_lists_do_not_set_the_count(goal):
    assert named_sources(goal) == {}


def test_a_second_version_can_be_numbered_without_overwriting_the_first():
    from runtime.execution.suckers.computer_plan_stages import (
        batch_names,
        batch_proposal,
        marked_batches,
    )

    goal = "Create a TXT schedule. Draw a PNG chart from it. Derive a second TXT schedule from the first."
    _, notes = marked_batches(goal)
    groups = batch_proposal("A 1 -\nB 1 A\nC 1 A", notes)
    assert batch_names(notes, groups, _valid_name)["TXT"] == ["schedule_1.txt", "schedule_2.txt"]


def test_converted_files_keep_their_source_names():
    g = "Create two TXT files, a calendar and a glossary. Convert each to a Markdown file."
    proposed = {"TXT": ["Head.txt", "Foot.txt"], "MD": ["Glossary.md", "Calendar.md"]}
    resolved = bind_titles(
        g, {"TXT": 2, "MD": 2}, {"TXT": [], "MD": ["TXT"]}, proposed, _valid_name
    )
    assert resolved == {
        "TXT": ["calendar.txt", "glossary.txt"],
        "MD": ["calendar.md", "glossary.md"],
    }
    assert proposed["TXT"] == ["Head.txt", "Foot.txt"]
    assert "MD" not in bind_titles(
        g, {"TXT": 2, "MD": 1}, {"TXT": [], "MD": ["TXT"]}, {}, _valid_name
    )
    assert "TXT" not in bind_titles(
        g, {"TXT": 1, "MD": 2}, {"TXT": [], "MD": ["TXT"]}, {}, _valid_name
    )


def test_naming_removes_locatives_and_preserves_a_named_pdf():
    g = "从新建的一份 XLSX 出货工作簿里生成 DOCX 结算说明，把说明打印成 PDF。"
    initial = {"XLSX": ["出货工作簿里.xlsx"], "DOCX": ["结算说明.docx"]}
    types = {"XLSX": 1, "DOCX": 1, "PDF": 1}
    sources = {"XLSX": [], "DOCX": ["XLSX"], "PDF": ["DOCX"]}
    plain = bind_titles(g, types, sources, initial, _valid_name)
    assert plain["XLSX"] == ["出货工作簿.xlsx"]
    assert plain["PDF"] == ["结算说明.pdf"]
    separate = bind_titles(g.replace("PDF。", "PDF 存档。"), types, sources, initial, _valid_name)
    assert separate["PDF"] == ["存档.pdf"]
    explicit = bind_titles(g, types, sources, {**initial, "PDF": ["财务留存.pdf"]}, _valid_name)
    assert explicit["PDF"] == ["财务留存.pdf"]


def _group(goal):
    from runtime.execution.suckers.computer_plan_items import final_group, model_goal
    from runtime.execution.suckers.computer_plan_terms import file_formats

    requested = file_formats(goal)
    prompt, size = model_goal(goal, requested)
    return prompt, size, final_group(prompt, requested, size)


def test_only_initial_group_reference_is_resolved():
    goal = "Make two TXT files named Delta and Mesa. Convert each to a DOCX. Export each to PDF."
    prompt, size, source = _group(goal)
    assert size == 2 and source == ""
    assert prompt == "Create 2 TXT files.\nConvert each TXT file to a DOCX.\nExport each to PDF."
    assert (
        _group("Make two TXT files named Mesa and Delta." + goal[goal.index(".") + 1 :])[0]
        == prompt
    )


@pytest.mark.parametrize(
    "goal",
    [
        "创建两份 TSV，分别是成都和重庆。每个工作簿单独导出为 DOCX。",
        "先写两份 TXT，分别是规划和记录。每份转成 MD，再只用规划做 DOCX。",
        "创建两份 TXT，分别是说明和记录；先整理说明。每份转为 MD。",
        "Make two CSV files named Lake and Park. Convert each to XLSX except Park.",
        "Make two CSV files named Lake and Park. Convert each to XLSX. Use only the first workbook for a PPTX.",
        "Create one CSV each for Rome and Paris, then send them. Convert each into XLSX.",
        "Create two CSV files for Lima and Bern. Convert each to XLSX. Make a PDF from Lima.",
        "Create two CSV files for Lima and Bern. Create a ZIP.",
        "Create two CSV files for Lima and Bern. Convert each to XLSX. Read C:/other.csv.",
    ],
)
def test_keep_individual_references_and_other_requirements_intact(goal):
    assert _group(goal) == (goal, 0, "")


@pytest.mark.parametrize(
    ("phrase", "source"),
    [
        ("Put both original CSV files into a DOCX proposal.", "CSV"),
        ("Use both converted XLSX files to prepare a DOCX proposal.", "XLSX"),
        ("Create a DOCX proposal from both converted Excel files.", "XLSX"),
        ("Create a DOCX proposal and an extra DOCX index from both converted XLSX files.", ""),
        ("Write two DOCX proposals from both converted XLSX files.", ""),
        ("Combine both original CSV files and both converted XLSX files into a DOCX report.", ""),
        ("Use the most relevant files for a DOCX proposal.", ""),
    ],
)
def test_a_single_explicit_typed_group_is_a_reference_not_an_extra_export(phrase, source):
    goal = "Prepare two CSV files for Berlin and Vienna. Convert each to an XLSX. " + phrase
    assert _group(goal)[2] == source
    assert not _group(goal.replace("an XLSX", "two XLSX workbooks"))[2]


def test_counted_conversion_nouns_have_to_agree_with_the_actual_output():
    goal = "需要两份 CSV，分别为南站和北站。将每份转成 XLSX，汇总这两份工作簿，写成一份 DOCX 年报。"
    assert _group(goal)[2] == "XLSX"
    assert not _group(goal.replace("工作簿", "打印稿"))[2]
    assert not _group(goal.replace("这两份", "两份"))[2]
    with pytest.raises(ValueError, match="inconsistent_group_reference"):
        _group(goal.replace("这两份", "这三份"))


@pytest.mark.parametrize(
    "claim", ["both original XLSX", "all three converted XLSX", "both converted CSV"]
)
def test_explicit_conflicts_never_choose_between_incompatible_requirements(claim):
    goal = "Make two CSV files named Dates and Rates. Convert each to an XLSX."
    with pytest.raises(ValueError, match="inconsistent_group_reference"):
        _group(f"{goal} Put {claim} files in a PPTX overview.")


def test_version_must_agree_with_the_requested_format_in_chinese():
    g = "先准备两份 CSV，分别为海岸和岛屿。每份各转为同名 XLSX。根据原始的两份 CSV 文件制作一份 PPTX 统计。"
    assert _group(g)[2] == "CSV"
    assert _group(g.replace("原始的两份 CSV", "转换后的两份 XLSX"))[2] == "XLSX"
    with pytest.raises(ValueError, match="inconsistent_group_reference"):
        _group(g.replace("原始", "转换后"))
