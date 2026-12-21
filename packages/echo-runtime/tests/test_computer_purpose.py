"""Planning by purpose is editable, bounded, and gives no desktop privileges."""

from __future__ import annotations

import json
from types import SimpleNamespace

import pytest

from runtime.evals._computer_drafts import _template_accepted, grade_draft
from runtime.evals._computer_purpose_cases import DELIVERABLE_CASES, exact_titles, first_choices
from runtime.execution.misc.desktop_request import desktop_request
from runtime.execution.suckers import computer_plan_purpose as purpose
from runtime.execution.suckers.computer_plan_draft import _valid_name, draft_file_plan
from runtime.execution.suckers.computer_plan_terms import file_formats
from runtime.execution.suckers.computer_workflow import FileWorkflow
from tests.test_computer_plan_draft import _plan

_GOAL = """Choose formats for these new files, one per item.
- Handout: Preserve page breaks in Topic for our printing service
- Coast: A log of the tide times
- Topic: Discuss Coast and Hills using speaker notes at the annual meetup
- Hills: A record of summit heights"""
_FORMATS = '{"Coast":"tsv","Topic":"pptx","Handout":"pdf","Hills":"csv"}'
_ORDER = '["Hills","Coast","Topic","Handout"]'


def test_independent_uses_keep_the_model_preferences_and_preserve_the_join():
    first = _plan(_GOAL, _FORMATS, _ORDER)
    assert first["steps"] == [
        {"file": "Hills.csv", "requires": []},
        {"file": "Coast.tsv", "requires": []},
        {"file": "Topic.pptx", "requires": [1, 2]},
        {"file": "Handout.pdf", "requires": [3]},
    ]
    assert not first["reordered"] and not first["format_changes"]
    second = _plan(
        _GOAL,
        _FORMATS.replace("tsv", "TXT").replace("pptx", ".ppt"),
        '["Topic","Coast","Handout","Hills"]',
    )
    assert second["reordered"]
    assert second["steps"] == [
        {"file": "Coast.txt", "requires": []},
        {"file": "Hills.csv", "requires": []},
        {"file": "Topic.pptx", "requires": [1, 2]},
        {"file": "Handout.pdf", "requires": [3]},
    ]
    assert second["suggested_formats"] == ["TXT", "CSV", "PPTX", "PDF"]
    assert _template_accepted(_GOAL, second["steps"])


def test_review_discloses_only_validated_types_and_final_positions():
    proposal = _FORMATS.replace("pdf", "txt").replace("pptx", "md")
    result = _plan(_GOAL, proposal, '["Handout","Topic","Hills","Coast"]')
    assert result["reordered"] and not result["retried_batches"]
    assert result["format_changes"] == [
        {"index": 3, "proposed": "MD", "suggested": "PPTX"},
        {"index": 4, "proposed": "TXT", "suggested": "PDF"},
    ]
    assert result["steps"][-1] == {"file": "Handout.pdf", "requires": [3]}
    assert not purpose.capability("Use a pivot table and speaker notes")
    assert not purpose.capability("A summary for the meeting")
    assert not purpose.capability("Working files for tomorrow")
    assert not purpose.capability("在讨论会上看看预算走势")


@pytest.mark.parametrize(
    "bad",
    [
        "[]",
        '{"Handout":"csv"}',
        _FORMATS.replace("tsv", "../egress"),
        _FORMATS.replace("tsv", "xlsx.exe"),
        _FORMATS.replace("tsv", "cmd"),
        _FORMATS.replace('"tsv"', "false"),
        _FORMATS.replace("Coast", "Other"),
        _FORMATS.replace("{", '{"Coast":"txt",', 1),
        _FORMATS.replace("Hills", "hills"),
        _FORMATS[:-1] + ',"tool":"click"}',
        "[" * 1500 + "]" * 1500,
    ],
)
def test_type_parse_is_atomic_and_a_retry_cannot_add_actions_or_files(bad):
    assert _plan(_GOAL, bad, _FORMATS, _ORDER)["retried_batches"]
    with pytest.raises(ValueError):
        _plan(_GOAL, bad, bad)
    with pytest.raises(ValueError):
        _plan(_GOAL, bad, _FORMATS, "not a list")


@pytest.mark.parametrize(
    "bad",
    [
        '["Hills","Coast","Topic"]',
        _ORDER.replace("Topic", "Handout"),
        _ORDER.replace("Hills", "Hills.csv"),
        _ORDER.replace("Coast", "../Coast"),
        _ORDER.replace('"Coast"', "false"),
        '{"order":' + _ORDER + "}",
        _ORDER + " send now",
    ],
)
def test_order_is_a_permutation_and_retry_budget_is_shared(bad):
    result = _plan(_GOAL, _FORMATS, bad, _ORDER)
    assert result["retried_batches"] and result["model_calls"] == 3
    assert "send now" not in str(result)
    with pytest.raises(ValueError):
        _plan(_GOAL, _FORMATS, bad, bad)


@pytest.mark.parametrize(
    "bad",
    [
        _GOAL.replace("Hills:", "coast:"),
        _GOAL.replace("Coast:", "NUL:"),
        _GOAL.replace("Coast:", "Store and Pay:"),
        _GOAL.replace("Coast:", "dir/Coast:"),
        _GOAL.replace("a log", "an existing log").replace("A log", "An existing log"),
        _GOAL.replace("A log", "Send a log"),
        _GOAL.replace("A log", "From Topic take a log"),
        _GOAL.replace("A log", "From Coast make a log"),
        _GOAL.replace("Coast and Hills", "Coast or Hills"),
        _GOAL.replace("A log", "Print https://example.org as a log"),
        _GOAL.replace("A log", "A log used by Topic"),
        _GOAL.replace("these new files", "6 new files"),
        _GOAL.replace("these new files", "five new files"),
        "请按用途制作两份新文件\n清单甲：记录每天开支\n清单乙：把清单甲列成图表\n摘要：写段说明",
        "按用途创建新文件\n源表：原始数据\n结果：不依赖源表做图",
        _GOAL + "\n- Extra: Use the previous file to generate a chart",
        _GOAL + "\n- Extra: Copy external files from the home folder",
        _GOAL + "\n- Extra: Use Hills except on Sundays",
        _GOAL + "\n- Extra: Reuse the existing data",
        "\n".join(f"- Request{n}: Record item {n}" for n in range(13)),
    ],
)
def test_invalid_lists_stop_without_access_or_model_call(bad):
    def unexpected(_):
        pytest.fail("invalid brief offered to the model")

    with pytest.raises(ValueError):
        draft_file_plan(
            bad,
            SimpleNamespace(router=SimpleNamespace(call=unexpected), model="test"),
            lambda: False,
        )


def test_template_and_heading_are_optional_and_english_references_use_whole_titles():
    goal = "Rates: Hourly price for each level\nRate: Price per kilogram\nTotal: Compare Rates and quantities"
    for separator in ("\n", "\r\n", "; ", "；"):
        brief = purpose.purposes(goal.replace("\n", separator), _valid_name)
        assert brief and brief.inputs == {"Rates": [], "Rate": [], "Total": ["Rates"]}
    assert purpose.purposes("Write a proposal", _valid_name) is None
    assert purpose.purposes("Create files\nInclude the date", _valid_name) is None
    other = purpose.purposes(
        "门店：逐月登记数量\n门店成本：记录单价\n台账：使用门店成本做统计", _valid_name
    )
    assert other and other.inputs["台账"] == ["门店成本"]


@pytest.mark.parametrize(
    "description,kind",
    [
        ("Calculate a dynamic average across sheets", "XLSX"),
        ("Please review two paragraphs and add footnotes", "DOCX"),
        ("把对比图在全屏演讲中放映", "PPTX"),
        ("保持原样打印", "PDF"),
        ("每行用水平制表符隔开", "TSV"),
        ("One record per row, with a comma between fields", "CSV"),
        ("仓库说明使用反引号", "MD"),
        ("A comma in the title", ""),
        ("An editable drawing", ""),
        ("Discussion notes for the printer", ""),
        ("A chart from the workshop", ""),
        ("A screen mockup", ""),
        ("Keep a record of the screen transitions and show formulas in cells", ""),
    ],
)
def test_pair_of_constraints_or_leave_the_type_to_the_model(description, kind):
    assert purpose.capability(description) == kind


def test_twelve_item_limit_keeps_all_indices_tied_to_their_files():
    titles = [f"File{i}" for i in range(1, 13)]
    items = ["File1: Keep the base notes"] + [
        f"File{i}: Take File{i - 1} and add another note" for i in range(2, 13)
    ]
    result = _plan(
        "\n".join(items[::-1]), json.dumps(dict.fromkeys(titles, "md")), json.dumps(titles[::-1])
    )
    assert result["reordered"] and result["model_calls"] == 2
    assert [r["file"] for r in result["steps"]] == [name + ".md" for name in titles]
    assert [r["requires"] for r in result["steps"]] == [[], *[[j] for j in range(1, 12)]]


def test_grading_keeps_unvalidated_replies_apart_from_the_repaired_sequence():
    key = "tsv|csv|pptx:12|pdf:3"
    names = "Coast Hills Topic Handout"
    assert first_choices(key, names, _FORMATS, _ORDER) == {
        "model_formats": "match",
        "correct_types": 4,
        "model_order": "match",
    }
    assert first_choices(
        key, names, _FORMATS.replace("tsv", "TXT"), json.dumps(json.loads(_ORDER)[::-1])
    ) == {"model_formats": "format", "correct_types": 3, "model_order": "links"}
    assert first_choices(key, names, "{}", None) == {
        "model_formats": "invalid",
        "correct_types": 0,
        "model_order": "unasked",
    }


@pytest.mark.parametrize(
    "name,goal,key,cues", DELIVERABLE_CASES, ids=[c[0] for c in DELIVERABLE_CASES]
)
def test_reference_names_and_every_join_survive_a_reversed_window_proposal(name, goal, key, cues):
    assert not file_formats(goal) and not desktop_request(goal)
    brief = purpose.purposes(goal, _valid_name)
    assert brief
    assert name.startswith(("context", "brief"))
    titles = cues.split()
    types = {n: r.partition(":")[0] for n, r in zip(titles, key.split("|"), strict=True)}
    plan = _plan(goal, json.dumps(types), json.dumps(titles[::-1]))
    steps = plan["steps"]
    assert grade_draft(steps, key, cues) == "match" and exact_titles(steps, key, cues)
    assert not plan["format_changes"] and _template_accepted(goal, steps)
    files = [r["file"] for r in steps]
    used = {n for row in steps for n in row["requires"]}
    lines = ["在已打开的 Windows 窗口中创建下列文件：" + "、".join(files) + "。", goal]
    for i, row in enumerate(steps, 1):
        if needed := row["requires"]:
            lines.append(row["file"] + " 依赖 " + " 和 ".join(files[n - 1] for n in needed) + "。")
        elif i not in used:
            lines.append("新建 " + row["file"] + "。")
    job = desktop_request("\n".join(lines))
    assert job and job.paths == tuple(files)

    def reverse(request):
        assert not request.tools and not request.images_b64
        return SimpleNamespace(text=json.dumps(files[::-1]), tool_calls=[])

    planner = SimpleNamespace(router=SimpleNamespace(call=reverse), model="test")
    result = FileWorkflow.preview(job.paths, job.instructions, planner, lambda: False)
    assert grade_draft(result["steps"], key, cues) == "match" and exact_titles(
        result["steps"], key, cues
    )
