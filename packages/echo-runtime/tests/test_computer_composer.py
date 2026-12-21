"""Check the shared app input, isolated API and handoff without manipulating a real desktop."""

from __future__ import annotations

import hashlib
import os

import pytest

from runtime.evals._computer_composer import build_composer, review_files
from runtime.execution.misc.desktop_request import desktop_request
from runtime.execution.suckers.computer_workflow_windows import declared_roles
from tests.test_computer_planning import _INTENT, _TARGETS
from tests.test_computer_planning import planning_app as planning_app


def test_composer_only_builds_product_aliases():
    with pytest.raises(ValueError, match="unknown_challenge_client"):
        build_composer("../../other")


@pytest.mark.skipif(
    os.getenv("ECHO_TEST_COMPUTER_CLIENT") != "1",
    reason="requires monorepo Node dependencies and local Chromium",
)
@pytest.mark.parametrize(("target", "width"), [("ai", 390), ("os", 1040)])
def test_desktop_composer_preserves_every_output_and_only_binds_supplied_titles(
    planning_app, tmp_path, monkeypatch, target, width
):
    from tests.conftest import requires_chromium

    requires_chromium()
    _, model, registry = planning_app
    registry.automation_runtime.vision_planner.grounding = lambda: pytest.fail("desktop read")
    replies = iter(
        [
            "CSV: 2\nXLSX: 1\nDOCX: 1\nPDF: 1",
            "CSV -> XLSX\nXLSX -> DOCX\nDOCX -> PDF",
            "\n".join(row["file"] for row in _TARGETS),
        ]
    )
    original = model.call

    def reply(request):
        model.reply = next(replies)
        return original(request)

    monkeypatch.setattr(model, "call", reply)
    bindings = {"CSV": "数据工坊", "XLSX": "区域汇总", "DOCX": "简报编辑器", "PDF": "简报编辑器"}
    result = review_files(
        registry, build_composer(target), _INTENT, bindings, evidence=tmp_path, width=width
    )
    assert result["draft"]["steps"] == _TARGETS
    assert len(model.requests) == 3 and result["confirmed_unsent_draft"]
    text = result["submitted_payload"]["text"]
    assert hashlib.sha256(text.encode()).hexdigest() == result["template_sha256"]
    assert text == result["route"]["goal"]
    desktop = desktop_request(text)
    assert desktop and desktop.paths == tuple(s["file"] for s in _TARGETS)
    assert declared_roles(desktop.instructions, {v: (1, 1) for v in bindings.values()}) == {
        "数据工坊": ("CSV",),
        "区域汇总": ("XLSX",),
        "简报编辑器": ("DOCX", "PDF"),
    }
    for f in ("files-light", "files-dark", "windows-light", "windows-dark"):
        assert (tmp_path / (f + ".png")).stat().st_size > 5000


@pytest.mark.skipif(
    os.getenv("ECHO_TEST_COMPUTER_CLIENT") != "1",
    reason="requires monorepo Node dependencies and local Chromium",
)
@pytest.mark.parametrize(("target", "width"), [("ai", 375), ("os", 1040)])
def test_goal_with_prices_binds_the_composer_to_a_fixed_reviewed_task(
    planning_app, tmp_path, target, width
):
    import json

    from runtime.evals._computer_composer import review_research
    from runtime.evals._research_grade import CARD_DETAILS
    from tests.conftest import requires_chromium

    requires_chromium()
    _, model, registry = planning_app
    case = CARD_DETAILS[0]
    goal = "https://books.toscrape.com/ 想从“Fiction”的前 3 页挑 5 本最便宜的书，附上“UPC”、“Availability”和“Number of reviews”。"
    model.reply = json.dumps(
        {
            "category": "Fiction",
            "count": 5,
            "pages": 3,
            "order": "lowest",
            "fields": list(case.detail_fields),
        }
    )
    result = review_research(
        registry,
        build_composer(target),
        goal,
        expected_query=case.start + " " + case.goal,
        folder=case.key,
        evidence=tmp_path,
        width=width,
    )
    assert len(model.requests) == 1 and result["confirmed_unsent_draft"]
    assert result["draft"]["executed"] is False and result["draft"]["pages"] == 3
    assert result["route"]["metric_request"]["scope"] == "catalog"
    text = result["submitted_payload"]["text"]
    assert text == result["route"]["goal"] and "VS Code" in text
    assert hashlib.sha256(text.encode()).hexdigest() == result["template_sha256"]
    for theme in ("light", "dark"):
        assert (tmp_path / ("research-" + theme + ".png")).stat().st_size > 5000


@pytest.mark.skipif(
    os.getenv("ECHO_TEST_COMPUTER_CLIENT") != "1",
    reason="requires monorepo Node dependencies and local Chromium",
)
@pytest.mark.parametrize(
    ("target", "width", "index", "steps"), [("os", 390, 0, 3), ("ai", 1040, 6, 0)]
)
def test_study_submission_retains_only_the_confirmed_objective_and_step_limit(
    planning_app, tmp_path, target, width, index, steps
):
    import json

    from runtime.evals._computer_composer import review_research
    from runtime.evals._research_grade import PUBLIC_STUDY
    from tests.conftest import requires_chromium

    requires_chromium()
    _, model, registry = planning_app
    sample = PUBLIC_STUDY[index]
    size = " 3 步" if steps else "一条"
    goal = f"{sample.start} 我想学{sample.study_goal}，帮我规划{size}学习路线。"
    hint = "An unrelated phrase"
    model.reply = json.dumps({"topics": [hint, "Set up an editor", "Write an article"]})
    result = review_research(
        registry,
        build_composer(target),
        goal,
        expected_query=sample.start + " " + sample.goal,
        folder=sample.key,
        evidence=tmp_path,
        width=width,
    )
    assert result["draft"]["objective"] == sample.study_goal
    assert len(model.requests) == 1 and result["confirmed_unsent_draft"]
    assert result["draft"]["topics"][0] == hint and result["draft"]["executed"] is False
    assert result["route"]["reading_list"] == {
        "steps": steps,
        "sections": 0,
        "topics": [sample.study_goal],
    }
    text = result["submitted_payload"]["text"]
    assert text == result["route"]["goal"] and hint not in text and "VS Code" in text
    assert hashlib.sha256(text.encode()).hexdigest() == result["template_sha256"]
    for theme in ("light", "dark"):
        assert (tmp_path / ("research-" + theme + ".png")).stat().st_size > 5000


@pytest.mark.skipif(
    os.getenv("ECHO_TEST_COMPUTER_CLIENT") != "1",
    reason="requires monorepo Node dependencies and local Chromium",
)
@pytest.mark.parametrize(("target", "width"), [("os", 390), ("ai", 1040)])
def test_quantity_draft_never_removes_conditions_or_preemptively_sends(
    planning_app, tmp_path, target, width
):
    import json

    from runtime.evals._computer_composer import review_research
    from runtime.evals._research_grade import PUBLIC_NUMBERS
    from tests.conftest import requires_chromium

    requires_chromium()
    _, model, registry = planning_app
    sample = PUBLIC_NUMBERS[0]
    goal = sample.start + " " + sample.goal
    topics = [q for q, _ in sample.pages]
    model.reply = json.dumps({"topics": topics})
    result = review_research(
        registry,
        build_composer(target),
        goal,
        expected_query=goal,
        folder=sample.key,
        evidence=tmp_path,
        width=width,
    )
    assert len(model.requests) == 1 and result["confirmed_unsent_draft"]
    assert result["draft"]["scope"] == "numbers"
    assert result["draft"]["topics"] == topics and result["draft"]["executed"] is False
    assert result["route"]["reading_list"] == {"numbers": True, "sections": 0, "topics": topics}
    text = result["submitted_payload"]["text"]
    assert text == result["route"]["goal"] and text.startswith(goal + " ") and "VS Code" in text
    assert hashlib.sha256(text.encode()).hexdigest() == result["template_sha256"]
    for theme in ("light", "dark"):
        assert (tmp_path / ("research-" + theme + ".png")).stat().st_size > 5000


def _completed_turn(command, receipt, question, answer):
    import json
    from datetime import UTC, datetime

    now = datetime.now(UTC).isoformat()
    base = {"createdAt": now, "status": "completed"}
    return {
        "id": "t1",
        "threadId": "th",
        "startedAt": now,
        "completedAt": now,
        "status": "completed",
        "error": None,
        "items": [
            {**base, "type": "userMessage", "id": "u1", "text": question},
            {
                **base,
                "type": "commandExecution",
                "id": "c1",
                "status": "failed",
                "command": command,
                "aggregatedOutput": json.dumps(receipt)[:210],
                "exitCode": 1,
                "networkAccess": False,
            },
            {
                **base,
                "type": "agentMessage",
                "id": "a1",
                "text": answer,
                "messageKind": "answer",
            },
        ],
    }


@pytest.mark.skipif(
    os.getenv("ECHO_TEST_COMPUTER_CLIENT") != "1",
    reason="requires monorepo Node dependencies and local Chromium",
)
@pytest.mark.parametrize(("target", "width"), [("ai", 360), ("os", 640)])
def test_heading_edit_preserves_existing_text_and_never_sends(tmp_path, target, width):
    from runtime.evals._computer_composer import review_heading_draft
    from runtime.execution.misc.computer_evidence import model_receipt, stop_message
    from runtime.execution.misc.heading_hint import HeadingHint
    from runtime.execution.suckers.research_rows import heading_edit_key
    from tests.conftest import requires_chromium

    requires_chromium()
    url = "https://lookup.test/directory/"
    english = target == "os"
    goal = (
        'On this site, find a data table with both "T°C" and "η Pa·s" columns. Take the first 2 rows and keep all columns.'
        if english
        else "在本站跨目录找到一张同时包含“T°C”和“η Pa·s”两列的数据表，取前 2 行，保留全部列。"
    )
    full = ["T outside temperature °C", "η viscosity Pa·s"]
    hint = HeadingHint()
    hint.observe("page-a", ("T°C", "η Pa·s"), [{"columns": full}])
    record = {
        "ok": False,
        "status": "needs_user_takeover",
        "reason": "off_topic_limit",
        "model_calls": 2,
        **hint.receipt("off_topic_limit"),
    }
    record["events"] = [
        {"action": "suggest_headings", "hint_sha256": record["heading_hint_sha256"]}
    ]
    record["heading_edit_sha256"] = heading_edit_key(url, goal, record)
    text = stop_message(record["status"], record["reason"], chinese=not english, receipt=record)
    query = url + " " + goal
    turn = _completed_turn("browser_research", model_receipt(record), query, text)
    expected = query.replace("T°C", full[0]).replace("η Pa·s", full[1])
    proof = review_heading_draft(target, turn, expected, tmp_path, width=width)
    assert proof["preserved_edits"] and proof["synthetic_ignored"] and proof["submitted"] is False
    assert proof["draft_sha256"] == hashlib.sha256(expected.encode()).hexdigest()
    for theme in ("light", "dark"):
        assert (tmp_path / f"heading-draft-{theme}.png").stat().st_size > 5000


@pytest.mark.skipif(
    os.getenv("ECHO_TEST_COMPUTER_CLIENT") != "1",
    reason="requires monorepo Node dependencies and local Chromium",
)
@pytest.mark.parametrize(("target", "width"), [("ai", 1040), ("os", 390), ("os", 320), ("ai", 360)])
def test_report_confirmation_uses_one_trusted_click_even_with_citation_buttons(
    tmp_path, target, width
):
    from runtime.evals._computer_composer import click_research_choice
    from runtime.execution.misc.computer_evidence import model_receipt
    from runtime.execution.misc.report_review_intent import preview_code
    from tests.conftest import requires_chromium

    requires_chromium()
    handle = "d" * 32
    body = (
        "已核对 2 条记录，尚未生成文件。\n\n"
        "| 名称 | 记录 | 来源 |\n|---|---|---|\n"
        "| Cedar | 30 | [citation:1](https://public.test/1) |\n"
        "| Fern | 40 | [citation:2](https://public.test/2) |\n\n"
        "确认后用 WPS 写入新文件夹「demo」。\n\n表格 → 文字与 PDF\n\n"
        "核对数据和来源后，请在 30 分钟内回复「确认生成文件」。"
    )
    if width == 390:
        body = (
            body.replace(
                "| 记录 | 来源 |",
                "| Very long heading for the verified operating cost | Recently completed | Current queue | Last checked | 来源 |",
            )
            .replace("|---|---|---|", "|---|---|---|---|---|---|")
            .replace("Cedar", "Cedar Mountain International Railway and Freight")
            .replace("| 30 |", "| 30 | 23 | 7 | 2025-06-04 |")
            .replace("| 40 |", "| 40 | 22 | 18 | 2025-06-09 |")
        )
    elif width < 390:
        body = (
            body[: body.index("| 名称")]
            + (
                "| Rank | Name | Diameter (km) | Diameter (miles) | Relative size | Source |\n"
                "|---|---|---|---|---|---|\n"
                "| 1 | Cedar Mountain International Railway and Freight | 3,210 | 1,995 | 1.32 | [citation:1](https://public.test/1) |\n"
                "| 2 | Fern | 1,234 | 767 | 0.12 | [citation:2](https://public.test/2) |\n\n"
            )
            + body[body.index("确认后用 WPS") :]
        )
    code = preview_code(handle, body)
    receipt = model_receipt(
        {
            "ok": False,
            "status": "needs_user_takeover",
            "reason": "report_review_pause",
            "resume": handle,
            "model_calls": 2,
            "events": [{"action": "report_review", "records": 2}],
        }
    )
    turn = _completed_turn(
        "browser_office_report", receipt, "review this test", body + " 核对码 `" + code + "`"
    )
    reply, proof = click_research_choice(
        target, turn, "确认生成文件", "review", False, tmp_path, width=width
    )
    assert reply == "确认生成文件 #" + code
    assert proof["count"] == 1 and proof["synthetic_ignored"]
    assert proof["retry_after_disconnect"] is True
    assert proof.get("review_columns", 0) == (6 if width <= 390 else 0)
    assert proof.get("pinned_name", False) is (width < 390)
    if width < 390:
        for view in ("next", "end"):
            for theme in ("light", "dark"):
                assert (tmp_path / f"choice-review-{view}-{theme}.png").stat().st_size > 5000
    assert proof["reply_sha256"] == hashlib.sha256(reply.encode()).hexdigest()
    for theme in ("light", "dark"):
        assert (tmp_path / ("choice-review-" + theme + ".png")).stat().st_size > 5000
