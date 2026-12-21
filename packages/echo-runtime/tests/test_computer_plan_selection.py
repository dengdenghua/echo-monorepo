"""An individual reference cannot turn into a dependency on the entire group."""

from __future__ import annotations

import json
from types import SimpleNamespace

import pytest

from runtime.evals._computer_drafts import _template_accepted, grade_draft
from runtime.evals._computer_subset_cases import SUBSET_CASES
from runtime.execution.suckers.computer_plan_draft import draft_file_plan
from runtime.execution.suckers.computer_plan_selection import selection
from runtime.execution.suckers.computer_plan_terms import file_formats

_ZH = "创建两份 TXT，分别是水文和地质。每份单独转成同名 MD。"
_EN = "Create three CSV files named Leeds, Perth, and Glasgow. Convert each into its own XLSX workbook with the same name."


def _run(goal, *answers):
    seen = []

    def respond(request):
        assert not request.tools and not request.images_b64
        user = json.loads(request.messages[-1].content)
        assert "inputs" not in user
        seen.append(user)
        return SimpleNamespace(text=answers[len(seen) - 1], tool_calls=[])

    model = SimpleNamespace(router=SimpleNamespace(call=respond), model="test")
    plan = draft_file_plan(goal, model, lambda: False)
    assert plan["model_calls"] == len(seen) and plan["dependency_mode"] == "draft"
    assert _template_accepted(goal, plan["steps"])
    return plan, seen


@pytest.mark.parametrize(
    ("name", "goal", "key", "cues"), SUBSET_CASES, ids=[q[0] for q in SUBSET_CASES]
)
def test_source_keys_and_conversions_survive_the_preview(name, goal, key, cues):
    target = selection(goal, file_formats(goal))
    assert target is not None and len(target.candidates) == 6
    refs = [int(n) for n in key.rsplit(":", 1)[1]]
    assert list(target.stated) == refs
    reply = "\n".join(target.candidates[q - 1] for q in refs[::-1])
    plan, seen = _run(goal, reply)
    assert len(seen) == 1 and grade_draft(plan["steps"], key, cues) == "match"
    assert not plan.get("adjusted_dependencies")


@pytest.mark.parametrize(
    ("goal", "expected"),
    [
        (_ZH + "用水文的原始 TXT 和地质转换后的 MD 写一份 DOCX 纪要。", (1, 4)),
        (_ZH + "把水文 MD 与水文的原始 TXT 合并成一份 PDF 演示。", (1, 3)),
        (_EN + " Use the original Perth CSV to make a PPTX handbook.", (2,)),
        (
            _EN
            + " Create a DOCX report using only the converted Glasgow XLSX and the original Leeds CSV.",
            (1, 6),
        ),
        (_EN + " Merge the Perth XLSX and the Glasgow XLSX into a single PDF summary.", (5, 6)),
    ],
)
def test_resolve_each_reference_by_name_and_edition(goal, expected):
    choice = selection(goal, file_formats(goal))
    assert choice is not None and choice.stated == expected


@pytest.mark.parametrize(
    "end",
    [
        "用地质的原始 MD 写一份 DOCX 材料。",
        "用水文的原始 TXT 和未知转换后的 MD 写一份 DOCX 材料。",
        "用水文的原始 TXT 和水文的原始 TXT 写一份 DOCX 材料。",
        "用地质转换后的 TXT 写一份 DOCX 材料。",
        "用地质和水文写一份 DOCX 材料。",
    ],
)
def test_conflicting_or_missing_version_cannot_be_guessed(end):
    with pytest.raises(ValueError):
        _run(_ZH + end)


@pytest.mark.parametrize(
    "goal",
    [
        _ZH + "将全部文件合并成一份 DOCX 纪要。",
        _ZH.replace("每份", "第一份") + "用地质转换后的 MD 写一份 DOCX 简报。",
        _ZH.replace("同名", "另一份") + "用地质转换后的 MD 写一份 DOCX 简报。",
        _ZH + "用水文 TXT 写一份 DOCX 简报。另外写一份 PDF。",
        _EN + " Use both workbooks to create a DOCX guide.",
        _EN.replace("each", "some") + " Write a PDF guide from the original Leeds CSV.",
        _EN + " Make two PDF reports from the original Glasgow CSV.",
        _EN + " Create a PDF report from only the original Leeds CSV. Remove the rest.",
    ],
)
def test_unsupported_shapes_do_not_steal_a_group_proposal(goal):
    assert selection(goal, file_formats(goal)) is None


def test_exact_reference_has_priority_but_a_bad_reply_does_not_grant_a_plan():
    goal = _ZH + "用水文的原始 TXT 和地质转换后的 MD 写一份 DOCX 纪要。"
    plan, received = _run(goal, "水文.md\n地质.txt")
    assert plan["adjusted_dependencies"] and plan["steps"][-1]["requires"] == [1, 4]
    assert received == [
        {
            "files": ["水文.txt", "地质.txt", "水文.md", "地质.md"],
            "requested": ["水文的原始 TXT", "地质转换后的 MD"],
        }
    ]
    for malformed in (
        "水文.txt",
        "水文.txt\n水文.txt",
        "a.md\nb.txt",
        "../水文.txt\n地质.md",
        "1\n2",
        "说完了",
    ):
        with pytest.raises(ValueError, match="invalid input selection"):
            _run(goal, malformed, malformed)
    retried, calls = _run(goal, "1\n2", "水文.txt\n地质.md")
    assert calls[0]["files"] == calls[1]["files"][::-1]
    assert retried["steps"] == plan["steps"] and not retried["adjusted_dependencies"]


def test_grade_input_choice_does_not_read_the_repaired_plan():
    from runtime.evals._computer_drafts import initial_inputs

    _, _, key, cues = SUBSET_CASES[0]
    assert initial_inputs("华北.csv\n华东.csv", key, cues) == "match"
    assert initial_inputs("华东.xlsx\n华北.csv", key, cues) == "links"
    assert initial_inputs("华南.csv\n华南.csv", key, cues) == "invalid"
    assert initial_inputs(None, key, cues) == "invalid"
