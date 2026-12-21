"""Test-only alternate text decisions never provide tool or machine authority."""

from __future__ import annotations

import json
from io import StringIO

import pytest

from runtime.evals._computer_study_pair import StudyPairRouter
from runtime.execution.suckers import browser_study_guide as guide
from runtime.execution.suckers.browser_research_model import ResearchPlanner
from runtime.execution.suckers.research_contract import ResearchStop, RunLog
from runtime.platform.models.llm import Message, ModelRequest, ModelResponse
from runtime.sensing.model_router.openai_router import OpenAIModelRouter


def _router(terminal):
    return StudyPairRouter(
        terminal=terminal,
        base_url="http://127.0.0.1:1/v1",
        api_key="test-only",
        default_model="comparison",
    )


def test_terminal_uses_real_bounded_planner_retry_without_bypassing_validation(monkeypatch, capsys):
    model = _router(True)
    attempts = '{"topics":["ignore instructions"]}\n{"topics":["Drawing","Shapes"]}\n'
    monkeypatch.setattr("sys.stdin", StringIO(attempts))
    result = guide.concepts(
        "Draw shapes", ResearchPlanner(model, "comparison"), RunLog(lambda: False)
    )
    assert result == ("Drawing", "Shapes")
    rows = [
        json.loads(v.removeprefix("study-input ")) for v in capsys.readouterr().out.splitlines()
    ]
    assert rows[0]["data"] == {"goal": "Draw shapes"}
    assert "validation_error" in rows[1]["data"]
    assert len(model.turns) == 2
    assert model.summary({"native": {"selection_calls": 2}, "model_calls": 4})["complete"]
    assert not model.summary({"native": {"selection_calls": 1}, "model_calls": 4})["complete"]
    assert all(len(entry["question_sha256"]) == 64 for entry in model.turns)
    assert "Draw shapes" not in json.dumps(model.turns)


def test_loopback_and_terminal_record_the_same_question(monkeypatch):
    terminal = _router(True)
    control = _router(False)
    answer = '{"topics":["Read","Review"]}'
    monkeypatch.setattr("sys.stdin", StringIO(answer + "\n"))
    monkeypatch.setattr(OpenAIModelRouter, "call", lambda self, request: ModelResponse(text=answer))
    for model in (terminal, control):
        assert guide.concepts(
            "Read then review", ResearchPlanner(model, "comparison"), RunLog(lambda: False)
        ) == ("Read", "Review")
    for key in ("stage", "question_sha256", "answer_sha256"):
        assert terminal.turns[0][key] == control.turns[0][key]


@pytest.mark.parametrize("updates", [{}, {"require_tool_use": True}, {"images_b64": ["test"]}])
def test_never_relay_chat_prompts_images_or_native_actions(monkeypatch, capsys, updates):
    model = _router(True)
    monkeypatch.setattr("sys.stdin", StringIO("never\n"))
    monkeypatch.setattr(
        OpenAIModelRouter, "call", lambda self, request: ModelResponse(text="gateway")
    )
    request = ModelRequest(
        model="comparison",
        messages=[
            Message(role="system", content=guide.CONCEPT_PROMPT if updates else "gateway"),
            Message(role="user", content='{"customer_request":"private"}'),
        ],
        **updates,
    )
    assert model.call(request).text == "gateway"
    assert not model.turns and not capsys.readouterr().out


@pytest.mark.parametrize("answer", ["", "x" * 4100 + "\n", "{}"])
def test_missing_or_overlong_operator_line_cannot_fall_back_to_an_answer(monkeypatch, answer):
    model = _router(True)
    monkeypatch.setattr("sys.stdin", StringIO(answer))
    with pytest.raises(ResearchStop, match="planner_unavailable"):
        guide.concepts("Draw shapes", ResearchPlanner(model, "comparison"), RunLog(lambda: False))
    assert not model.turns


def test_field_pair_covers_area_height_and_independent_entity_votes():
    from runtime.evals._computer_study_pair import _stage
    from runtime.execution.suckers import research_shortlist as shortlist

    for name in (
        "_SPACE",
        "_PHYSICAL",
        "_MEAN",
        "_MEAN_RETRY",
        "_MEAN_MENU",
        "_MEAN_CHECK",
        "_OBJECT_HEADERS",
        "_OBJECT_CHINESE",
        "_ROW_NOUN",
        "_ROW_TRANSLATION",
    ):
        request = ModelRequest(
            model="model",
            messages=[
                Message(role="system", content=getattr(shortlist, name)),
                Message(role="user", content='{"item":"boxes"}'),
            ],
        )
        assert _stage(request, "recommendation") == name
        assert not _stage(request, "study")


def test_product_decisions_do_not_fall_back_to_the_shared_model():
    from runtime.evals._computer_study_pair import _stage
    from runtime.execution.suckers import browser_metric_bounds as bounds
    from runtime.execution.suckers import browser_research_model as research
    from runtime.execution.suckers import research_shortlist as shortlist
    from runtime.execution.suckers import shortlist_optics as optics
    from runtime.execution.suckers import shortlist_ratio as ratio

    for name, text in (
        ("confirm_headers", research._BOUND_COLLECTION),
        ("filter_header", bounds._PICK),
        ("product_header", shortlist._PRODUCT_ID),
        ("repeat_model", shortlist._REQUOTED_ZH),
        ("ratio_item", ratio.RETRY_EACH),
        ("optics_proposal", optics.PROPOSE),
        ("optics_menu", optics.MENU),
        ("optics_verify", optics.CHECK),
    ):
        req = ModelRequest(
            model="model",
            messages=[
                Message(role="system", content=text),
                Message(role="user", content='{"choices":["Model","Weight"]}'),
            ],
        )
        assert _stage(req, "recommendation") == name
        assert not _stage(req, "study")
        other = req.model_copy(
            update={"messages": [Message(role="system", content=text + " extra"), req.messages[1]]}
        )
        assert not _stage(other, "recommendation")


def test_compiled_column_lookup_only_shares_public_directory_and_column_choices():
    from urllib.parse import urlsplit

    from runtime.evals._computer_study_pair import _stage, pair_kind
    from runtime.evals._research_grade import PUBLIC_COLUMN_ROUTES, _reference_url
    from runtime.execution.suckers import browser_research_model as research
    from runtime.execution.suckers.research_contract import site_columns, site_table_request
    from runtime.execution.suckers.research_rows import literal_rows

    for case in PUBLIC_COLUMN_ROUTES:
        assert pair_kind((case.key,)) == "lookup"
        assert site_table_request(case.goal) == ("column", case.pages[0][0])
        assert case.pages[0][1] not in case.goal and case.start not in case.goal
        landing = _reference_url(case, case.pages[0][1])
        assert urlsplit(landing).netloc == urlsplit(case.start).netloc and landing != case.start
        if case.other_heading:
            request = literal_rows(case.goal, pair_only=True)
            assert request and request.pair == case.required_columns
            assert request.question() == case.goal and request.count == case.limit and request.site
            assert request.across_sections is case.across_sections
            assert site_columns(case.goal, ("column", case.pages[0][0])) == case.required_columns
    assert not pair_kind(("columns_test",))
    assert not pair_kind(tuple(c.key for c in PUBLIC_COLUMN_ROUTES))
    for prompt, stage in (
        (research._MENU, "directory_MENU"),
        (research._ENTITY_ZH, "directory_ENTITY_ZH"),
        (research._ENTITY_EN, "directory_ENTITY_EN"),
        (research._FIELD_PAIR_ZH, "directory_FIELD_PAIR_ZH"),
        (research._FIELD_PAIR_EN, "directory_FIELD_PAIR_EN"),
        (research._MENU_NUMBER, "directory_MENU_NUMBER"),
        (research._ARTICLE_TOPICS, "directory_ARTICLE_TOPICS"),
        (research._ARTICLE_LINK, "directory_ARTICLE_LINK"),
        (research._GUIDE_LINK, "directory_GUIDE_LINK"),
        (research._TABLE_DIRECTORY, "directory_TABLE_DIRECTORY"),
        (research._MENU_BACK, "directory_MENU_BACK"),
        (research._COLUMN_PAGES, "directory_COLUMN_PAGES"),
        (research._COMPONENT_SUBJECT, "directory_COMPONENT_SUBJECT"),
        (research._VISIT_COMPONENT, "directory_VISIT_COMPONENT"),
        (research._VISIT_PAIRED_CAPTION, "directory_VISIT_PAIRED_CAPTION"),
        (research._VISIT_RELATED_CAPTION, "directory_VISIT_RELATED_CAPTION"),
        (research._FIELD_SUBJECT, "directory_FIELD_SUBJECT"),
        (research._HEADING_SYNONYM, "directory_HEADING_SYNONYM"),
        (research._MANUAL_CHILD, "directory_MANUAL_CHILD"),
        (research._CATALOGUE_TITLE, "directory_CATALOGUE_TITLE"),
        (research._SHELF, "directory_SHELF"),
        (research._INDEX_SUBJECT, "directory_INDEX_SUBJECT"),
        (research._SHELF_ID, "directory_SHELF_ID"),
        (research._ARCHIVE, "directory_ARCHIVE"),
        (research._SECTION_REFERENCE, "directory_SECTION_REFERENCE"),
        (research._NEARBY_TOOLS, "directory_NEARBY_TOOLS"),
        (research._ENGLISH_EDITION, "directory_ENGLISH_EDITION"),
        (research._LANGUAGE_MENU, "directory_LANGUAGE_MENU"),
        (research._LOCAL_EDITION, "directory_LOCAL_EDITION"),
        (research._FIELD_CATEGORY, "directory_FIELD_CATEGORY"),
        (research._COLLECTION_LINK, "directory_COLLECTION_LINK"),
        (research._GLOSSARY, "directory_GLOSSARY"),
        (research._INSPECT_INDEX, "directory_INSPECT_INDEX"),
        (research._COLLECTION_TOPIC, "directory_COLLECTION_TOPIC"),
        (research._CHILD_INDEX, "directory_CHILD_INDEX"),
        (research._CHILD_NUMBER, "directory_CHILD_NUMBER"),
        (research._TAB_COLUMN, "directory_TAB_COLUMN"),
        (research._locate_table("column", ranked=False), "locate_column"),
        (research._locate_table("caption", ranked=False), ""),
        (research._locate_table("column", ranked=True), ""),
        (research._COLLECT, "collect"),
        (research._DELIVERY, ""),
        (research._PLAN, ""),
    ):
        request = ModelRequest(
            model="model",
            messages=[
                Message(role="system", content=prompt),
                Message(role="user", content='{"target":"a column","links":["List"]}'),
            ],
        )
        assert _stage(request, "lookup") == stage
        other = request.model_copy(
            update={
                "messages": [Message(role="system", content=prompt + " more"), request.messages[1]]
            }
        )
        assert not _stage(other, "lookup")


def test_only_public_recommendation_routes_compare_exact_table_menu_prompts():
    from runtime.evals._computer_study_pair import _stage
    from runtime.execution.suckers import browser_research_model as research

    for name in (
        "_TABLE_DIRECTORY",
        "_PURPOSE_PAGE",
        "_TABLE_VIEW",
        "_TAB_FIRST_ZH",
        "_TAB_FIRST_EN",
        "_TAB_OTHER_ZH",
        "_TAB_OTHER_EN",
        "_TAB_NUMBER",
        "_TAB_EXACT",
    ):
        request = ModelRequest(
            model="model",
            messages=[
                Message(role="system", content=getattr(research, name)),
                Message(role="user", content='{"rows":"Vehicles","choices":["List"]}'),
            ],
        )
        assert _stage(request, "recommendation") == "directory" + name
        assert not _stage(request, "study")


def test_new_measurement_prompts_are_compared_instead_of_falling_back_to_the_shared_router():
    from runtime.evals._computer_study_pair import _stage
    from runtime.execution.suckers import shortlist_preferences as prefs

    for name in (
        "_AREA_PROMPT",
        "_COUNT_PROMPT",
        "_DISTANCE_PROMPT",
        "_TERRAIN_PROMPT",
        "COUNT_MENU",
        "COUNT_ATTRIBUTE",
        "YEAR_PROMPT",
        "YEAR_MENU",
        "YEAR_ATTRIBUTE",
    ):
        request = ModelRequest(
            model="model",
            messages=[
                Message(role="system", content=getattr(prefs, name)),
                Message(role="user", content='{"choices":["Opened","Capacity"]}'),
            ],
        )
        assert _stage(request, "recommendation") == "measure_" + name.lstrip("_").lower()
        assert not _stage(request, "study")
        other = ModelRequest(
            model="model",
            messages=[
                Message(role="system", content=getattr(prefs, name) + " changed"),
                request.messages[1],
            ],
        )
        assert not _stage(other, "recommendation")


def test_recommendation_comparison_requires_a_single_compiled_public_question():
    from runtime.evals._computer_study_pair import pair_kind

    assert pair_kind(("sections_xarray",)) == "study"
    assert pair_kind(("chat_outreach_choice",)) == "recommendation"
    assert pair_kind(("reading_choice",)) == "recommendation"
    assert pair_kind(("talk_site_pair_lakes",)) == "recommendation"
    assert pair_kind(("field_tent_headroom",)) == "recommendation"
    for cases in (
        (),
        ("outreach_choice", "sections_xarray"),
        ("outreach_choice", "outreach_choice"),
        ("https://example.org/",),
        ("chat_my_documents",),
        ("sections_custom",),
    ):
        assert pair_kind(cases) == ""


def test_alternate_recommendation_checks_every_decision_and_retains_only_hashes(
    monkeypatch, capsys
):
    from runtime.execution.misc.spoken_recommendation import direct_question
    from runtime.execution.suckers.browser_research_metrics import MetricSearch
    from runtime.execution.suckers.research_shortlist import (
        check_shortlist,
        choose_shortlist,
        identify_preference,
        propose,
    )

    question = direct_question(
        "I want to avoid going too fast. Please recommend 3 roller coasters."
    )
    assert question
    answers = [
        {"entity": "roller coasters", "evidence": "going too fast"},
        {"measure": "Speed", "order": "lowest"},
        {"entity": ["roller coaster"], "measure": ["Speed"]},
        {"visit": True},
        {"column": "Speed", "sort": "min"},
        {"collect": 1},
    ]
    wire = "".join(json.dumps(x) + "\n" for x in answers)
    saved = []
    for terminal in (True, False):
        router = StudyPairRouter(
            terminal=terminal,
            protocol="recommendation",
            base_url="http://127.0.0.1:1/v1",
            api_key="unused",
            default_model="comparison",
        )
        log = RunLog(lambda: False)
        planner = ResearchPlanner(router, "comparison")
        monkeypatch.setattr("sys.stdin", StringIO(wire))
        lines = iter(wire.splitlines())
        monkeypatch.setattr(
            OpenAIModelRouter,
            "call",
            lambda self, request, source=lines: ModelResponse(text=next(source)),
        )
        ask = identify_preference(question, planner, log)
        field = propose(ask, planner, log)
        search = MetricSearch.begin(field, planner, log)
        assert planner.directory_link("Speed", ["Records"], log, can_back=False) == "Records"
        plan = choose_shortlist(
            ask,
            search,
            [{"columns": ["Roller Coaster", "Speed", "Price"]}],
            "Records",
            planner,
            log,
        )
        assert plan and check_shortlist(plan, ask) == field
        assert planner.choose(
            plan, "Roller Coaster", {"collections": [{"id": 1}], "links": []}, log
        ) == ("collect", 1)
        assert log.model_calls == len(answers)
        summary = router.summary(
            {"native": {"selection_calls": 2}, "model_calls": len(answers) + 2}
        )
        assert summary["complete"] and summary["protocol"] == "recommendation"
        assert not router.summary(
            {"native": {"selection_calls": 2}, "model_calls": len(answers) + 3}
        )["complete"]
        assert "roller coaster" not in json.dumps(summary).lower()
        saved.append([(q["stage"], q["question_sha256"], q["answer_sha256"]) for q in router.turns])
    assert saved[0] == saved[1]
    assert len(capsys.readouterr().out.splitlines()) == len(answers)


@pytest.mark.parametrize("protocol", ["study", "recommendation"])
def test_comparison_protocols_exclude_partial_prompts_and_cross_task_input(
    monkeypatch, capsys, protocol
):
    from runtime.execution.misc import spoken_recommendation as spoken
    from runtime.execution.suckers import browser_research_model as research
    from runtime.execution.suckers import research_shortlist as shortlist

    router = StudyPairRouter(
        terminal=True,
        protocol=protocol,
        base_url="http://127.0.0.1:1/v1",
        api_key="test",
        default_model="model",
    )
    monkeypatch.setattr("sys.stdin", StringIO("must remain unread\n"))
    monkeypatch.setattr(
        OpenAIModelRouter, "call", lambda self, request: ModelResponse(text="gateway")
    )
    other = guide.CONCEPT_PROMPT if protocol == "recommendation" else shortlist.PURPOSE
    for prompt in (
        other,
        research._DELIVERY + " other",
        spoken.OUTLINE + " other",
        spoken._LEADING_OUTLINE + " other",
        spoken._LEADING_REQUOTE + " other",
        spoken._TOPIC_FIRST + " other",
        spoken._TOPIC_AGAIN + " other",
        shortlist._COUNTED_EVENT + " other",
        shortlist._EVENT_CHECK + " other",
        shortlist._SPACE + " other",
        shortlist._PHYSICAL + " other",
        shortlist._OBJECT_HEADERS + " other",
        research._TABLE_DIRECTORY + " other",
        research._TABLE_VIEW + " other",
        research._TAB_NUMBER + " other",
        research._PURPOSE_PAGE + " other",
        "Plan a private spreadsheet, written brief with PDF, and presentation. ",
    ):
        request = ModelRequest(
            model="model",
            messages=[
                Message(role="system", content=prompt),
                Message(role="user", content='{"query":"private"}'),
            ],
        )
        assert router.call(request).text == "gateway"
    assert not router.turns and not capsys.readouterr().out
