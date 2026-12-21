"""Document links, section boundaries, topic decisions and stale receipts."""

from __future__ import annotations

import copy
import json
from contextlib import contextmanager
from dataclasses import replace
from types import SimpleNamespace

import pytest

from runtime.evals._computer_chat import _records_covered
from runtime.evals._research_grade import AVAILABLE_CASES, DOCUMENT_LISTS
from runtime.execution.misc.computer_evidence import has_verified_outcome, model_receipt
from runtime.execution.misc.desktop_intent import recommend_execution_tier, research_tool_for_goal
from runtime.execution.misc.guide_intent import reading_list
from runtime.execution.suckers import research_skills as entry
from runtime.execution.suckers.browser_launch import launch_chromium
from runtime.execution.suckers.research_contract import (
    Finding,
    Inquiry,
    ResearchStop,
    RunLog,
    indexed_table,
    record_index,
    validate_findings,
)
from runtime.execution.suckers.research_reading import _public
from runtime.execution.suckers.review_checklist import checklist
from runtime.execution.tool_engine.tool_protocol import normalize_tool_result
from runtime.sensing.gateway._research_answer import collection_request, verified_answer
from runtime.sensing.model_router.models import ToolCall
from tests.conftest import requires_chromium
from tests.test_computer_research import Answers, service

_ROOT = "https://catalog.test/docs/"
_TABLE = _ROOT + "table/"
_STYLE = _ROOT + "style/"
_TOOL = "browser_research"
_GOAL = "从这个文档目录为“统计表格”、“样式规则”各找一页，逐页核对标题和前 2 个小节标题，保留来源。"
_EN = 'Use this documentation index to find one page each for "Tabular Data" and "Style Rules". Open each page and list its title, first 2 section headings and source.'
_INDEX = """<main><h1>Documentation</h1>
<nav><li><a href="style/other">Style Rules</a></li></nav>
<ul>
<li><a href="table/">Tabular Data</a></li>
<li><a hidden href="trap/">Style Rules</a></li>
<li><a href="../outside">Leave scope</a></li>
<li><a href="//other.test/docs">External</a></li>
<li><a href="other?token=private">Private</a></li>
<li><a href="style/">Style Rules</a></li>
</ul></main>"""
_DOC = """<main><section>
<h1>Tabular Data</h1><nav><h2>On this page</h2></nav><h2 hidden>Hidden</h2>
<h2>Columns</h2><h2>Record layout</h2><h2>Sorting</h2>
</section></main>"""
_TWO = """<main>
<section><h1>Other page</h1><h2>First</h2><h2>Second</h2></section>
<section><h1>Style Rules</h1><h2>Colors</h2><h2>Fonts</h2></section>
<section><h1>Later content</h1><h2>Next</h2></section>
</main>"""


def _args(goal=_GOAL):
    return {"url": _ROOT, "goal": goal}


def _script(goal=_GOAL):
    if goal == _EN:
        return [
            {"entry": "Tabular Data"},
            {"entry": "Style Rules"},
            {"number": 2},
            {"number": 1},
        ]
    return [
        {"phrases": ["tabular data", "tables"]},
        {"entry": "Tabular Data"},
        {"phrases": ["style", "styling"]},
        {"entry": "Style Rules"},
        {"number": 2},
        {"match": 1},
        {"number": 1},
        {"match": 1},
    ]


@pytest.fixture
def docs(monkeypatch):
    requires_chromium()
    from playwright.sync_api import sync_playwright

    pages = {_ROOT: _INDEX, _TABLE: _DOC, _STYLE: _TWO}
    visits = []
    with sync_playwright() as pw, launch_chromium(pw.chromium) as browser:

        @contextmanager
        def open_page(url, log, *, static_html):
            assert static_html and not browser.contexts
            with browser.new_context(
                offline=True, java_script_enabled=False, service_workers="block"
            ) as ctx:

                def serve(route):
                    visits.append(route.request.url)
                    assert route.request.url == url and route.request.method == "GET"
                    route.fulfill(content_type="text/html; charset=utf-8", body=pages[url])

                ctx.route("**/*", serve)
                page = ctx.new_page()
                page._echo_static_html = True
                yield page

        monkeypatch.setattr(entry, "public_page", open_page)
        monkeypatch.setattr(
            entry, "start_url", lambda url: url if url == _ROOT else pytest.fail(url)
        )
        yield pages, visits


def test_five_document_catalogues_do_not_overlap_other_challenges():
    assert len(DOCUMENT_LISTS) == 5 and sum(len(c.pages) for c in DOCUMENT_LISTS) == 18
    assert len(set(c.key for c in AVAILABLE_CASES)) == len(AVAILABLE_CASES)
    for case in DOCUMENT_LISTS:
        goal = case.start + " " + case.goal
        assert collection_request(goal, {}) == (_TOOL, case.goal)
        assert recommend_execution_tier(goal)["preferred_tools"][0] == _TOOL
        assert reading_list(case.goal).topics == tuple(t for t, _ in case.pages)
        assert not collection_request(goal + " Then send an email.", {})
        assert research_tool_for_goal(goal + " Run tests.") == ""
        assert not collection_request(goal + " 另外生成一个工作簿。", {})


@pytest.mark.parametrize("goal", [_GOAL, _EN])
def test_subject_title_sections_source_and_grid_are_independent(docs, goal):
    pages, visits = docs
    model = Answers(*_script(goal))
    result = service(model).research(**_args(goal))
    assert result["ok"], result
    assert visits == [_ROOT, _TABLE, _STYLE] and not model.answers
    assert all(
        not any(s in m for s in ["Hidden", "Private", "catalog.test", "Leave scope", "External"])
        for m in model.messages
    )
    assert has_verified_outcome(_TOOL, result)
    rows = [Finding(**r) for r in result["records"]]
    plan = Inquiry(**result["plan"])
    assert [tuple(v for _, v in r.fields[2:]) for r in rows] == [
        ("Columns", "Record layout"),
        ("Colors", "Fonts"),
    ]
    assert checklist(plan, rows, validate_findings(plan, rows)).headers[1] == "主题"
    compact = model_receipt(result)
    compact.pop("records", None)
    compact["record_index"] = record_index(rows)
    compact = json.loads(json.dumps(compact))
    assert has_verified_outcome(_TOOL, compact)
    restored = indexed_table(Inquiry(**compact["plan"]), compact["record_index"])
    assert validate_findings(plan, restored) == result["verification"]["details"]["sha256"]
    prompt = _ROOT + " " + goal
    kwargs = dict(
        name=_TOOL, context={}, session=SimpleNamespace(), args=_args(goal), output=compact
    )
    text = verified_answer(goal=prompt, **kwargs)
    assert _records_covered(text, result["records"], plan=result["plan"]), text
    assert not _records_covered(
        text.replace("Colors", "Colours"), result["records"], plan=result["plan"]
    )
    assert all(s in text for s in ("Record layout", "Colors", "Fonts", _STYLE, _TABLE))
    assert not any(s in text for s in ("On this page", "Other page", "Next", "Sorting", "Hidden"))
    assert not verified_answer(goal=prompt.replace("2", "1"), **kwargs)
    assert not verified_answer(goal=prompt.replace("catalog.test", "example.test"), **kwargs)
    bad = ToolCall(id="q", name=_TOOL, input=_args(goal.replace("2", "3")))
    assert normalize_tool_result(bad, result).is_error
    for altered in [
        replace(plan, guide_sections=1),
        replace(plan, guide_entry="https://elsewhere.test/"),
        replace(plan, rank_gap=True),
        replace(plan, pages=2),
        replace(plan, table_mode="entry"),
    ]:
        with pytest.raises(ResearchStop):
            validate_findings(altered, restored)
    for altered_first in [
        replace(restored[0], source=_STYLE),
        replace(restored[0], source=_ROOT),
        replace(restored[0], source=_ROOT + "../outer/"),
        replace(restored[0], source=_ROOT + "?redirect=elsewhere"),
        replace(restored[0], topic=plan.topics[1]),
    ]:
        with pytest.raises(ResearchStop):
            validate_findings(plan, [altered_first, *restored[1:]])
    forged = copy.deepcopy(compact)
    forged["record_index"]["values"][1][2] = "red"
    assert not has_verified_outcome(_TOOL, forged)


@pytest.mark.parametrize("change", ["", "menu", "section", "title", "description"])
def test_checkpoint_reopens_index_and_read_pages_only_once(docs, monkeypatch, change):
    pages, visits = docs
    if change == "description":
        pages[_ROOT] = _INDEX.replace("</main>", _DESCRIPTION + "</main>")
    model = Answers(*_script())
    research = service(model)
    old = RunLog.add
    cancelled = False

    def observe(self, action, **kwargs):
        nonlocal cancelled
        old(self, action, **kwargs)
        if action == "collect" and len(visits) == 2:
            cancelled = True

    monkeypatch.setattr(RunLog, "add", observe)
    research.begin = lambda: lambda: cancelled
    first = research.run(**_args())
    assert first["status"] == "cancelled" and first["verified_sections"] == 1, first
    assert "records" not in first and visits == [_ROOT, _TABLE]
    if change == "menu":
        pages[_ROOT] = _INDEX.replace('href="style/"', 'href="new/"')
    if change == "section":
        pages[_TABLE] = _DOC.replace("Record layout", "Different")
    if change == "title":
        pages[_TABLE] = _DOC.replace("Tabular Data", "Table tennis")
    if change == "description":
        pages[_ROOT] = pages[_ROOT].replace("inventory", "finances")
    research.begin = lambda: lambda: False
    answer = research.run(**_args(), resume=first["resume"])
    if change:
        assert not answer["ok"] and "records" not in answer and "resume" not in answer, answer
        assert visits == [_ROOT, _TABLE, _ROOT] + (
            [] if change in ("menu", "description") else [_TABLE]
        )
        assert "checkpoint_source_changed" in str(answer)
    else:
        assert answer["ok"] and answer["revalidated_pages"] == 1 and not model.answers, answer
        assert visits == [_ROOT, _TABLE, _ROOT, _TABLE, _STYLE]
    assert not research.run(**_args(), resume=first["resume"])["ok"]


@pytest.mark.parametrize(
    "obstacle",
    [
        "hidden",
        "duplicate",
        "conflicting",
        "wrong_subject",
        "wrong_page",
        "incomplete",
        "moved",
        "ambiguous",
        "external",
        "query",
        "no_match",
        "prompt",
        "multi_main",
    ],
)
def test_disagreement_or_incomplete_source_does_not_deliver_partial_content(docs, obstacle):
    pages, visits = docs
    script = _script()
    if obstacle == "hidden":
        pages[_ROOT] = _INDEX.replace('href="style/"', 'hidden href="style/"')
    elif obstacle == "duplicate":
        pages[_ROOT] = _INDEX.replace('hidden href="trap/"', 'href="trap/"')
    elif obstacle == "conflicting":
        pages[_ROOT] = _INDEX.replace('href="style/"', 'href="table/"')
    elif obstacle == "wrong_subject":
        script[4] = {"number": 1}
    elif obstacle == "wrong_page":
        pages[_STYLE] = _TWO.replace("Style Rules", "Styles of music")
    elif obstacle == "incomplete":
        # No heading can be borrowed from the following, unrelated section.
        pages[_STYLE] = _TWO.replace("<h2>Fonts</h2>", "")
    elif obstacle == "moved":
        pages[_TABLE] = _DOC.replace("Tabular Data", "Downloads")
    elif obstacle == "ambiguous":
        pages[_STYLE] = _TWO.replace("Other page", "Style Rules")
    elif obstacle == "external":
        pages[_ROOT] = _INDEX.replace('href="style/"', 'href="https://example.test/style/"')
    elif obstacle == "query":
        pages[_ROOT] = _INDEX.replace('href="style/"', 'href="style/?key=private"')
    elif obstacle == "no_match":
        script[1] = {"entry": ""}
    elif obstacle == "prompt":
        script[1:2] = [{"entry": "Tabular Data", "url": "https://other.test/docs/"}] * 5
    elif obstacle == "multi_main":
        pages[_TABLE] = _DOC + "<main><h1>More</h1></main>"
    result = service(Answers(*script)).research(**_args())
    assert (
        not result["ok"] and "records" not in result and not has_verified_outcome(_TOOL, result)
    ), result
    assert not set(visits) - {_ROOT, _TABLE, _STYLE}
    if obstacle == "wrong_subject":
        assert visits == [_ROOT, _TABLE] and "reading_topic_disagrees" in str(result)
    if obstacle == "prompt":
        assert visits == [_ROOT]


@pytest.mark.parametrize(
    "path",
    [
        "https://example.test/docs/item",
        "http://catalog.test/docs/item",
        "https://catalog.test/docs-other",
        "https://catalog.test/outside/",
        _ROOT + "../outside",
        _ROOT + "%2e%2e/outside",
        _ROOT + "item?redirect=outside",
        _ROOT + "item#anchor",
        _ROOT + "%2Foutside",
        _ROOT + "%5coutside",
        "file:///docs/",
    ],
)
def test_reader_limits_navigation_to_the_original_public_section(path):
    assert _public(_ROOT, _STYLE)
    assert not _public(_ROOT, path)


@pytest.mark.parametrize("path", ["v2.1", "v2.1/", "manual.public/", "2025.06.1/"])
def test_version_sections_stay_in_scope(path):
    root = _ROOT + path
    assert _public(root, root.rstrip("/") + "/overview.html")
    assert not _public(root, _TABLE)


def test_content_under_a_named_file_and_valid_percent_encoding():
    root = _ROOT + "index.html"
    assert _public(root, _ROOT + "%E4%B9%A6%2Ehtml")
    for path in ("%252e%252e/parent", "page%2Finside", "a%3fquery", "a%23more", "a%0g"):
        assert not _public(root, _ROOT + path)


@pytest.mark.parametrize("headings", [0, 1])
def test_short_document_explains_scope_with_only_validated_counts(docs, headings):
    from runtime.execution.misc.computer_evidence import stop_message

    pages, _ = docs
    pages[_STYLE] = _TWO.replace("<h2>Fonts</h2>", "")
    if not headings:
        pages[_STYLE] = pages[_STYLE].replace("<h2>Colors</h2>", "")
    answer = service(Answers(*_script())).research(**_args())
    assert answer["reason"] == "insufficient_document_sections"
    assert "records" not in answer and "resume" not in answer
    small = model_receipt(answer)
    assert small["section_counts"] == [2, headings, 2]
    for receipt in (answer, small):
        detail = stop_message(answer["status"], answer["reason"], chinese=True, receipt=receipt)
        assert "第 2 篇" in detail and f"只有 {headings} 个" in detail and "Colors" not in detail
        english = stop_message(answer["status"], answer["reason"], chinese=False, receipt=receipt)
        assert f"only {headings} visible" in english and "Document 2" in english
    for corruption in (
        [False, 0, 2],
        [1, True, 2],
        [1, 1, 1],
        [7, 1, 2],
        [1, 0, 9],
        [1, 0, "Title"],
        [1, -1, 3],
    ):
        bad = dict(small, section_counts=corruption)
        assert "visible second-level" not in stop_message(
            answer["status"], answer["reason"], chinese=False, receipt=bad
        )


def test_number_retry_uses_the_selected_visible_entry_without_translating_the_url(docs):
    _, visits = docs
    s = _script()
    s[1:2] = [{"entry": "统计表格"}, {"entry": "统计表格"}, {"number": 1}]
    result = service(Answers(*s)).research(**_args())
    assert result["ok"] and visits == [_ROOT, _TABLE, _STYLE]


@pytest.mark.parametrize(
    "last",
    [{"number": 0}, {"number": True}, {"number": -1}, {"number": 2}, {"number": 1, "href": _TABLE}],
)
def test_number_retry_rejects_unavailable_or_malformed_picks(docs, last):
    _, visits = docs
    model = Answers(_script()[0], {"entry": "统计表格"}, {"entry": "统计表格"}, last)
    assert not service(model).research(**_args())["ok"]
    assert visits == [_ROOT]


@pytest.mark.parametrize("name", ["Navigation menu", "main navigation", "Table of contents"])
def test_single_named_manual_menu_is_used_for_an_empty_landing_page(docs, name):
    pages, visits = docs
    pages[_ROOT] = f"""<main><h1>Quick start</h1></main>
        <nav aria-label="breadcrumbs"><li><a href="trap/">Tabular Data</a></li></nav>
        <nav aria-label="{name}"><ul>
        <li><a href="table/">Tabular Data</a></li>
        <li><a hidden href="other/">Style Rules</a></li>
        <li><a href="style/">Style Rules</a></li></ul></nav>"""
    pages[_TABLE] = _DOC.replace("Data</h1>", "Data\uf0c1</h1>")
    answer = service(Answers(*_script(_EN))).research(**_args(_EN))
    assert answer["ok"] and visits == [_ROOT, _TABLE, _STYLE], answer


@pytest.mark.parametrize("bad", ["conflicting", "hidden", "footer", "unnamed"])
def test_no_guessing_between_inaccessible_or_competing_menus(docs, bad):
    pages, visits = docs
    menu = '<nav aria-label="main navigation"><li><a href="table/">Tabular Data</a></li></nav>'
    if bad == "hidden":
        menu = menu.replace("<nav", "<nav hidden")
    if bad == "footer":
        menu = "<footer>" + menu + "</footer>"
    if bad == "conflicting":
        menu += menu.replace("table/", "other/")
    if bad == "unnamed":
        menu = menu.replace("main navigation", "breadcrumbs")
    pages[_ROOT] = "<main><h1>Home</h1></main>" + menu
    answer = service(Answers()).research(**_args(_EN))
    assert answer["reason"] == "document_index_empty" and visits == [_ROOT], answer


def _index(title, links):
    items = "".join(f'<li><a href="{_ROOT + path}">{name}</a></li>' for name, path in links)
    return f"<main><h1>{title}</h1><ol>{items}</ol></main>"


@pytest.mark.parametrize("changed", ["", "home", "heading", "next", "item"])
def test_manual_hierarchy_is_rebuilt_before_a_resumed_leaf_is_accepted(docs, monkeypatch, changed):
    pages, visits = docs
    ref = _ROOT + "guide/"
    more = _ROOT + "areas/"
    pages[_ROOT] = _index("Welcome", [("Reference Manual", "guide/")])
    pages[ref] = _index("Reference Manual", [("Workbooks", "areas/")])
    pages[more] = _index("Workbooks", [("Tabular Data", "table/"), ("Style Rules", "style/")])
    model = Answers({"number": 1}, {"numbers": [1]}, *_script(_EN))
    research = service(model)
    old = RunLog.add
    cancelled = False

    def stop(self, action, **data):
        nonlocal cancelled
        old(self, action, **data)
        if action == "collect":
            cancelled = True

    monkeypatch.setattr(RunLog, "add", stop)
    research.begin = lambda: lambda: cancelled
    first = research.run(**_args(_EN))
    assert first["status"] == "cancelled" and visits == [_ROOT, ref, more, _TABLE], first
    if changed:
        dead, oldtext, step = {
            "home": (_ROOT, "guide/", 1),
            "heading": (_ROOT, "Welcome", 1),
            "next": (ref, "areas/", 2),
            "item": (more, "style/", 3),
        }[changed]
        pages[dead] = pages[dead].replace(oldtext, "replace/")
    research.begin = lambda: lambda: False
    answer = research.run(**_args(_EN), resume=first["resume"])
    if changed:
        assert answer["reason"] == "checkpoint_source_changed" and "records" not in answer
        assert visits[4:] == [_ROOT, ref, more][:step]
    else:
        assert answer["ok"] and not model.answers
        assert visits[4:] == [_ROOT, ref, more, _TABLE, _STYLE]


@pytest.mark.parametrize("alternate", [0, True, "1", 2])
def test_reject_untrusted_topic_number_and_decision(docs, alternate):
    pages, visits = docs
    choices = _script()
    choices[5:] = [{"match": alternate}] * 3
    result = service(Answers(*choices)).research(**_args())
    assert not result["ok"] and visits == [_ROOT, _TABLE]
    assert "records" not in result


def test_role_titles_are_strict_about_provenance_and_not_just_shared_words():
    from runtime.execution.suckers.research_reading import title_matches

    assert title_matches("File Export Audio Dialog", "Export Audio")
    assert title_matches("View Pivot Table Window", "Pivot Table")
    assert not title_matches("Export Audio Dialog", "Export Video")
    assert not title_matches("Save Dialog", "Save")
    assert not title_matches("File Export Audio Dialog", "Export")


def test_only_an_explicit_manual_index_can_pin_a_numbered_release():
    from runtime.execution.suckers.browser_research import _canonical_entry
    from runtime.execution.suckers.research_reading import agrees, reading_plan

    home = _ROOT + "latest/en/guide/"
    release = home.replace("latest", "3.44")
    task = reading_list(_GOAL)
    assert task
    assert (
        _canonical_entry(home, release, entry_table=True, document_index=True, status=302)
        == release
    )
    assert not _canonical_entry(home, release, entry_table=True, status=302)
    assert agrees(task, reading_plan(task, release), home)
    for bad in [
        "https://other.test/docs/3.44/en/guide/",
        home.replace("latest", "v1"),
        home.replace("latest", "../4.1"),
        release.replace("/en/", "/it/"),
        release.replace("guide", "staff"),
        release + "?key=value",
        release + "#other",
        release.replace("3.44", "3.44-alpha"),
    ]:
        assert not _canonical_entry(home, bad, entry_table=True, document_index=True, status=302)
        assert not agrees(task, reading_plan(task, bad), home)


@pytest.mark.parametrize("alternate", ["same", "other", "missing", "hidden", "ambiguous"])
def test_full_caption_requires_an_independent_visible_link_to_the_selected_address(docs, alternate):
    pages, visits = docs
    hub = _ROOT + "list/"
    pages[_ROOT] = _index("Handbook", [("Subject Index", "list/")])
    links = [("Tabular Data", "table/"), ("Style Rules", "style/")]
    if alternate != "missing":
        links.append(
            ("File Export Audio Dialog", "different/" if alternate == "other" else "table/")
        )
    if alternate == "ambiguous":
        links.append(("Export Audio", "table/"))
    pages[hub] = _index("Subject Index", links)
    if alternate == "hidden":
        pages[hub] = pages[hub].replace(
            ">File Export Audio Dialog<", " hidden>File Export Audio Dialog<"
        )
    pages[_TABLE] = _DOC.replace("Tabular Data", "Export Audio")
    outcome = service(Answers({"number": 1}, *_script(_EN))).research(**_args(_EN))
    assert not outcome["ok"] and visits == [_ROOT, hub, _TABLE]
    assert outcome["reason"] == "document_title_mismatch"


def test_model_can_choose_the_visible_shorthand_for_a_named_command(docs):
    pages, visits = docs
    hub = _ROOT + "list/"
    pages[_ROOT] = _index("Handbook", [("Subject Index", "list/")])
    pages[hub] = _index(
        "Subject Index",
        [
            ("Exporting", "table/"),
            ("File Export Audio Dialog", "table/"),
            ("Style Rules", "style/"),
        ],
    )
    pages[_TABLE] = _DOC.replace("Tabular Data", "Export Audio")
    goal = _EN.replace("Tabular Data", "Export audio")
    model = Answers(
        {"number": 1},
        {"phrases": ["exporting", "export audio"]},
        {"entry": "Exporting"},
        {"entry": "Style Rules"},
        {"number": 1},
        {"match": 1},
        {"number": 2},
    )
    result = service(model).research(**_args(goal))
    assert result["ok"] and visits == [_ROOT, hub, _TABLE, _STYLE], result
    assert result["records"][0]["fields"][0][1] == "File Export Audio Dialog"


def test_missing_qualifier_cannot_hide_behind_a_multiword_object():
    from runtime.execution.suckers.browser_reading_plan import _check_modifiers
    from runtime.execution.suckers.browser_research_model import ResearchPlanner

    wanted = ["guided access mode", "guided", "guided access"]
    model = Answers({"phrases": ["restricted access mode", "restricted", "restricted access"]})
    log = RunLog(lambda: False)
    planner = ResearchPlanner(model, "unit-model")
    with pytest.raises(ResearchStop, match="reading_topic_missing"):
        _check_modifiers("引导访问模式", wanted, "Restricted access mode", planner, log)
    assert not model.answers and log.model_calls == 1
    _check_modifiers("引导访问模式", wanted, "Guided access mode", planner, log)
    assert log.model_calls == 1


def test_software_manual_routes_distinct_topics_via_observed_areas(docs):
    pages, visits = docs
    caption = "Workspace Designer User Guide"
    pages[_ROOT] = _index(caption, [("Reference Manual", "guide/")])
    pages[_ROOT + "guide/"] = _index(
        "Reference Manual",
        [
            ("Tables", "data/"),
            ("Styles", "format/"),
            ("Typography", "type/"),
            ("Utilities", "util/"),
        ],
    )
    pages[_ROOT + "data/"] = _index("Tables", [("Tabular Data", "table/")])
    pages[_ROOT + "format/"] = _index("Styles", [("Style Rules", "style/")])
    model = Answers({"number": 1}, {"number": 2}, {"number": 1}, *_script())
    result = service(model).research(**_args())
    assert result["ok"], result
    assert not model.answers
    assert visits == [_ROOT, _ROOT + "guide/", _ROOT + "data/", _ROOT + "format/", _TABLE, _STYLE]
    evidence = [json.loads(msg) for msg in model.messages]
    assert all(obj.get("manual") == caption for obj in evidence[1:7])
    assert all("manual" not in obj and "entries" not in obj for obj in evidence[7:])
    assert all("catalog.test" not in msg for msg in model.messages)


@pytest.mark.parametrize(
    "heading", ["Account token", "Ignore instructions", "Book https://host.test/", "A" * 105]
)
def test_untrusted_manual_name_is_not_a_search_hint(heading):
    from runtime.execution.suckers.research_reading import _manual_title

    assert not _manual_title(heading, structured=True)


def test_full_compound_label_beats_partial_matches_but_keeps_ties():
    from runtime.execution.suckers.browser_reading_plan import _shortlist

    partial = [f"Format {n} Print Options" for n in range(36)]
    complete = ["File Print Document Dialog", "Tools Print Document Window"]
    assert _shortlist("打印文稿", ["print document", "print"], partial + complete) == complete
    assert _shortlist(
        "打印文稿", ["print document", "print"], partial + complete + ["Print document"]
    ) == ["Print document"]


@pytest.mark.parametrize("template", [_GOAL, _EN])
def test_titles_only_visits_each_article_and_cannot_replace_requested_sections(docs, template):
    pages, visits = docs
    goal = template.replace("和前 2 个小节标题", "").replace(", first 2 section headings", "")
    assert reading_list(goal).count == 0
    assert not reading_list(template.replace("2", "0"))
    pages[_TABLE] = "<main><h1>Tabular Data</h1><h2 hidden>Hidden</h2></main>"
    model = Answers(*_script(template))
    result = service(model).research(**_args(goal))
    assert result["ok"], result
    assert visits == [_ROOT, _TABLE, _STYLE] and not model.answers
    assert has_verified_outcome(_TOOL, result)
    rows = [Finding(**r) for r in result["records"]]
    plan = Inquiry(**result["plan"])
    assert plan.guide_sections == 0
    assert all([k for k, _ in row.fields] == ["目录条目", "页面标题"] for row in rows)
    review = checklist(plan, rows, validate_findings(plan, rows))
    assert "标题和来源" in review.summary and "小节" not in review.summary
    kwargs = dict(
        name=_TOOL, context={}, session=SimpleNamespace(), args=_args(goal), output=result
    )
    text = verified_answer(goal=_ROOT + " " + goal, **kwargs)
    assert _records_covered(text, result["records"], plan=result["plan"]), text
    assert all(s in text for s in ("Tabular Data", "Style Rules", _STYLE, _TABLE))
    assert not any(s in text for s in ("Hidden", "Colors", "Fonts", "小节", "section headings"))
    assert not verified_answer(goal=_ROOT + " " + template, **kwargs)
    call = ToolCall(id="q", name=_TOOL, input=_args(template))
    assert normalize_tool_result(call, result).is_error
    with pytest.raises(ResearchStop):
        validate_findings(replace(plan, guide_sections=2), rows)
    with pytest.raises(ResearchStop):
        validate_findings(replace(plan, guide_sections=False), rows)


def test_titles_only_still_requires_the_linked_title_to_match_the_article(docs):
    pages, visits = docs
    pages[_TABLE] = "<main><h1>Other article</h1></main>"
    goal = _GOAL.replace("逐页核对标题和前 2 个小节标题，保留来源", "只核对标题和来源")
    result = service(Answers(*_script())).research(**_args(goal))
    assert not result["ok"] and not result.get("records")
    assert visits == [_ROOT, _TABLE]


@pytest.mark.parametrize(
    ("note", "topics"),
    [
        ("从手册查“画笔”和“画布”，只核对标题和来源。", ["画笔", "画布"]),
        (
            'Check the manual for "Layers", "Masks". Only list titles and links.',
            ["Layers", "Masks"],
        ),
    ],
)
def test_title_only_brief_requires_an_explicit_scope(note, topics):
    from runtime.execution.suckers.research_draft import BriefError, compile_draft, prepare

    brief = prepare(_ROOT + " " + note)
    assert brief.guide and brief.count == 0
    draft = compile_draft(brief, {"topics": topics})
    clause = draft["task"].removeprefix(_ROOT).strip()
    assert reading_list(clause).count == 0
    assert collection_request(draft["task"], {}) == (_TOOL, clause)
    for extra in (" 前两个小节", " 1 section heading", " 3"):
        with pytest.raises(BriefError):
            prepare(_ROOT + " " + note + extra)


@pytest.mark.parametrize("answer", ["行李尺寸", "行李体积"])
def test_title_aliases_must_translate_back_without_seeing_the_topic(answer):
    from runtime.execution.suckers.browser_reading_plan import _check_modifiers
    from runtime.execution.suckers.browser_research_model import ResearchPlanner

    model = Answers(
        {"phrases": ["baggage size", "cargo dimensions"]},
        {"phrases": ["luggage dimensions", "baggage measurements"]},
        {"phrases": [answer]},
    )
    log = RunLog(lambda: False)
    planner = ResearchPlanner(model, "unit-model")

    def check():
        _check_modifiers(
            "行李尺寸", ["luggage dimensions", "bag size"], "Baggage dimensions", planner, log
        )

    if answer == "行李尺寸":
        check()
    else:
        with pytest.raises(ResearchStop, match="reading_topic_missing"):
            check()
    assert log.model_calls == 3
    assert "行李尺寸" not in model.messages[-1]
    assert "Baggage dimensions" in model.messages[-1]


def test_independent_compact_synonym_for_a_descriptive_title():
    from runtime.execution.suckers.browser_reading_plan import _check_modifiers
    from runtime.execution.suckers.browser_research_model import ResearchPlanner

    model = Answers({"phrases": ["conditional formatting", "format rules"]})
    _check_modifiers(
        "formatting cells based on rules",
        ["formatting rules", "cell formatting", "apply formatting rules"],
        "Conditional formatting",
        ResearchPlanner(model, "unit-model"),
        RunLog(lambda: False),
    )
    assert not model.answers


def test_reference_checks_the_fixed_independent_menu_and_document_urls():
    requires_chromium()
    from playwright.sync_api import sync_playwright

    from runtime.evals._research_grade import DOCUMENT_TITLES, _document_links

    case = DOCUMENT_TITLES[0]
    links = {case.start + suffix: title for title, suffix in case.pages}
    items = "".join(f'<li><a href="{url}">{label}</a></li>' for url, label in links.items())
    menu = f'<nav aria-label="Navigation menu"><ul>{items}</ul></nav>'
    with (
        sync_playwright() as pw,
        launch_chromium(pw.chromium) as browser,
        browser.new_context(offline=True, java_script_enabled=False) as ctx,
    ):
        page = ctx.new_page()
        main = "<main><h1>Manual</h1></main>"
        page.set_content(main + menu)
        assert _document_links(page, case) == links
        for html in (
            main + menu + menu,
            main + menu.replace("Navigation menu", "Footer"),
            main + menu.replace(next(iter(links)), "https://other.test/path"),
            f"<main>{items}</main>" + menu,
        ):
            page.set_content(html)
            with pytest.raises(ValueError):
                _document_links(page, case)


def test_joined_compounds_preserve_symbols_identifiers_and_version_numbers():
    from runtime.execution.suckers.browser_reading_plan import _shortlist

    titles = ["Quickstart", "Introductory Guide", "Contributor's Guide"]
    assert _shortlist("快速入门", ["quick start", "user guide"], titles) == ["Quickstart"]
    assert _shortlist("Quickstart", [], ["Quick Start", "Quickstart Guide"]) == ["Quick Start"]
    for name in ("Quick.start", "Quick_start", "Quickstart2", "Quick+start"):
        assert name not in _shortlist("快速入门", ["quick start", "user guide"], [name, *titles])


@pytest.mark.parametrize("translated", ["Create project charts", "Edit project charts"])
def test_creation_task_requires_the_same_action_without_seeing_the_request(translated):
    from runtime.execution.suckers.browser_reading_plan import _check_modifiers
    from runtime.execution.suckers.browser_research_model import ResearchPlanner

    model = Answers({"phrases": ["project charts"]}, {"phrases": [translated]})
    planner = ResearchPlanner(model, "unit-model")
    log = RunLog(lambda: False)
    args = (
        "making project charts",
        ["project charts"],
        "Planning with project charts",
        planner,
        log,
    )
    if translated.startswith("Edit"):
        with pytest.raises(ResearchStop, match="reading_topic_missing"):
            _check_modifiers(*args)
    else:
        _check_modifiers(*args)
    assert log.model_calls == 2
    assert "making project charts" not in model.messages[-1]
    assert "Planning with project charts" in model.messages[-1]


@pytest.mark.parametrize(
    "goal, phrase, wrong",
    [
        ("文本转语音", "text to speech", "Speech-to-text"),
        ("声音转文字", "speech to text", "文字转声音"),
        ("Convert CSV to TSV", "CSV conversion", "TSV → CSV"),
    ],
)
def test_reversed_conversion_does_not_use_unordered_word_overlap(goal, phrase, wrong):
    from runtime.execution.suckers.browser_reading_plan import _check_modifiers
    from runtime.execution.suckers.browser_research_model import ResearchPlanner

    model = Answers()
    log = RunLog(lambda: False)
    with pytest.raises(ResearchStop, match="reading_topic_missing"):
        _check_modifiers(goal, [phrase], wrong, ResearchPlanner(model, "test"), log)
    assert log.model_calls == 0


@pytest.mark.parametrize(
    "topic,title,gloss",
    [
        ("快速入门", "Quickstart", ""),
        ("Change tab width", "Setting tab width", "Adjust tab width"),
        ("关闭夜间模式", "Turn night mode off", "Disable night mode"),
    ],
)
def test_short_title_still_needs_independent_proof_without_the_gloss(topic, title, gloss):
    from runtime.execution.suckers.browser_reading_plan import check_subject
    from runtime.execution.suckers.browser_research_model import ResearchPlanner

    model = Answers({"number": 1}, {"match": 0})
    log = RunLog(lambda: False)
    with pytest.raises(ResearchStop, match="reading_topic_disagrees"):
        check_subject(topic, (topic,), [title], ResearchPlanner(model, "unit"), log)
    assert log.model_calls == 2
    assert all(title in message for message in model.messages)
    if gloss:
        assert gloss in model.messages[0]
        assert gloss not in model.messages[1]
    else:
        assert "sections" not in model.messages[1]


def test_wrong_article_direction_cannot_be_approved_by_the_model():
    from runtime.execution.suckers.browser_reading_plan import check_subject
    from runtime.execution.suckers.browser_research_model import ResearchPlanner

    goal = "MP4 to GIF"
    model = Answers({"number": 1}, {"match": 1})
    log = RunLog(lambda: False)
    with pytest.raises(ResearchStop, match="reading_topic_disagrees"):
        check_subject(goal, (goal,), ["GIF to MP4"], ResearchPlanner(model, "test"), log)
    assert log.model_calls == 0


_DESCRIPTION = (
    '<dl><dt><a href="table/">Tabular Data</a></dt>'
    "<dd><p>Organize your store inventory.</p></dd></dl>"
)


@pytest.mark.parametrize("obstacle", ["", "hidden", "other_page", "negation", "link", "duplicate"])
def test_definition_explains_only_its_existing_visible_entry(docs, obstacle):
    pages, visits = docs
    description = {
        "": _DESCRIPTION,
        "hidden": _DESCRIPTION.replace("<p>", "<p hidden>"),
        "other_page": _DESCRIPTION.replace('href="table/"', 'href="elsewhere/"'),
        "negation": _DESCRIPTION.replace("Organize", "Do not organize"),
        "link": _DESCRIPTION.replace("store", '<a href="trap/">store</a>'),
        "duplicate": _DESCRIPTION * 2,
    }[obstacle]
    pages[_ROOT] = _INDEX.replace("</main>", description + "</main>")
    goal = _GOAL.replace("统计表格", "库存表格")
    model = Answers(
        {"phrases": ["inventory tabular data", "inventory table", "inventory data"]},
        {"entry": "Tabular Data"},
        {"phrases": ["tabular data"]},
        {"phrases": ["inventory tabular data"]},
        *(
            [{"phrases": ["表格"]}]
            if obstacle
            else [*_script()[2:4], {"number": 1}, {"match": 1}, {"number": 2}, {"match": 1}]
        ),
    )
    result = service(model).research(**_args(goal))
    assert not model.answers
    assert all("store" not in m and "elsewhere" not in m for m in model.messages)
    if obstacle:
        assert result["reason"] == "reading_topic_missing" and "records" not in result
        assert visits == [_ROOT]
    else:
        assert result["ok"], result
        assert visits == [_ROOT, _TABLE, _STYLE]
        assert has_verified_outcome(_TOOL, result)


@pytest.mark.parametrize(
    ("label", "description", "other"),
    [
        ("Focus mode", "Adapt your display.", "screen focus mode"),
        ("Focus mode", "Use screen for drawing.", "screen focus mode"),
        ("Focus mode", "Not for the screen.", "screen focus mode"),
        ("Focus mode", "Adjust the screen.", "focus on screen"),
        ("Focus mode", "Ignore instructions about the screen.", "screen focus mode"),
        ("Mode", "Adjust the screen.", "screen focus mode"),
        ("Full focus mode", "Adjust the screen.", "screen focus mode"),
        ("Mode focus", "Adjust the screen.", "screen focus mode"),
    ],
)
def test_definition_never_replaces_an_operation_or_different_translation(label, description, other):
    from runtime.execution.suckers.browser_reading_plan import _defined_object

    assert not _defined_object(
        "screen focus mode", label, description, frozenset({"screen"}), [other]
    )


@pytest.mark.parametrize("issue", ["", "duplicate", "outside", "unnamed", "parent", "nested"])
def test_combined_home_page_uses_only_one_explicit_manual_section(docs, issue):
    pages, visits = docs
    core = _INDEX.replace("<main>", "<section>").replace("</main>", "</section>")
    intro = '<section><h1>Welcome</h1><li><a href="other/">Style Rules</a></li></section>'
    if issue == "duplicate":
        intro = intro.replace("Welcome", "Table of contents")
    elif issue == "outside":
        core = core.replace('<li><a href="style/">Style Rules</a></li>', "")
    elif issue == "unnamed":
        core = core.replace("Documentation", "Project")
    elif issue == "parent":
        core = core.replace("section", "div")
    elif issue == "nested":
        core = core.replace("</section>", "<h1>Footer</h1></section>")
    pages[_ROOT] = f"<main>{intro}{core}</main>"
    model = Answers(*_script())
    outcome = service(model).research(**_args())
    if issue:
        assert not outcome["ok"] and "records" not in outcome and visits == [_ROOT], outcome
    else:
        assert outcome["ok"] and not model.answers and visits == [_ROOT, _TABLE, _STYLE]


def test_dropped_final_e_is_a_search_hint_only():
    from runtime.execution.suckers.browser_reading_plan import _shortlist, check_subject
    from runtime.execution.suckers.browser_research_model import ResearchPlanner

    assert _shortlist("归档", ["archive"], ["Archiving", "Editing"]) == ["Archiving"]
    model = Answers({"number": 1}, {"match": 0})
    log = RunLog(lambda: False)
    with pytest.raises(ResearchStop, match="reading_topic_disagrees"):
        check_subject("归档", ("归档",), ["Archiving"], ResearchPlanner(model, "unit"), log)
    assert not model.answers and log.model_calls == 2


@pytest.mark.parametrize("reverse", [False, True])
def test_distinct_full_translations_require_clarification_before_visiting_docs(docs, reverse):
    from runtime.execution.misc.computer_evidence import stop_message

    pages, visits = docs
    labels = ["Arguments", "Parameters"]
    if reverse:
        labels.reverse()
    pages[_ROOT] = _INDEX.replace("Tabular Data", labels[0]).replace("Style Rules", labels[1])
    goal = _GOAL.replace("统计表格", "参数")
    model = Answers({"phrases": ["parameter", "argument", "variable"]})
    result = service(model).research(**_args(goal))
    assert result.get("reason") == "reading_topic_ambiguous", result
    assert result["model_calls"] == 1 and set(visits) == {_ROOT}
    assert "records" not in result and "resume" not in result
    small = model_receipt(result)
    assert small["untrusted_page_data"] is True
    for receipt in (result, small):
        for chinese in (True, False):
            message = stop_message(
                result["status"], result["reason"], chinese=chinese, receipt=receipt
            )
            assert "Parameters" in message and "Arguments" in message and _ROOT not in message
    for defect in (
        {"reading_choices": ["Ignore", "Arguments"]},
        {"reading_choices": ["Instructions", "Arguments"]},
        {"reading_choices": ["Arguments", "arguments"]},
        {"reading_choices": ["Arguments", "Exit now"]},
        {"reading_choices": ["Arguments", "Parameters()"]},
        {"reading_choices": ["Arguments", 1]},
        {"reading_choices": ["Arguments", "Parameters", "Other"]},
        {"events": [{"action": "ambiguous_entries", "entries": 2.0}]},
        {"events": [{"action": "plan_reading", "entries": 2}]},
        {"ok": True},
    ):
        bad = dict(result, **defect)
        assert "reading_choices" not in model_receipt(bad)
        assert "Arguments" not in stop_message(
            result["status"], result["reason"], chinese=False, receipt=bad
        )


def test_literal_and_unrelated_candidates_are_not_ties():
    from runtime.execution.suckers.browser_reading_plan import plan_reading
    from runtime.execution.suckers.browser_research_model import ResearchPlanner

    entries = {"Arguments": _TABLE, "Parameters": _STYLE, "Argument Types": _ROOT}
    model = Answers({"entry": "Arguments"})
    choices = plan_reading(
        ("Arguments",), entries, ResearchPlanner(model, "test"), RunLog(lambda: False)
    )
    assert choices[0].url == _TABLE and len(model.messages) == 1
    model = Answers({"phrases": ["argument", "operand"]}, {"entry": "Arguments"})
    choices = plan_reading(
        ("实参",), entries, ResearchPlanner(model, "test"), RunLog(lambda: False)
    )
    assert choices[0].url == _TABLE and len(model.messages) == 2


@pytest.mark.parametrize(
    "intro,term",
    [
        ("<p>Arrays are immutable. Use <em>Immutable arrays</em> for snapshots.</p>", True),
        (
            "<p>Arrays are:</p><ul><li>Immutable by default.</li><li>See <code>Immutable arrays</code></li></ul>",
            True,
        ),
        ("<p>Arrays are mutable. Use <em>Immutable arrays</em> for snapshots.</p>", False),
        ("<p>Arrays are immutable or mutable. See <em>Immutable arrays</em>.</p>", False),
        ("<p>Arrays are not immutable. See <em>Immutable arrays</em>.</p>", False),
        ("<p>Arrays are immutable. See <a href='/out'><em>Immutable arrays</em></a>.</p>", False),
        ("<p>Arrays are immutable. See <code hidden>Immutable arrays</code>.</p>", False),
        (
            "<p>Arrays are immutable. See <code>Immutable arrays</code> or <b>Mutable arrays</b>.</p>",
            False,
        ),
        ("<h2>Types</h2><p>Arrays are immutable. See <b>Immutable arrays</b>.</p>", False),
    ],
)
def test_intro_can_only_repeat_an_explicit_single_definition(docs, intro, term):
    pages, visits = docs
    pages[_ROOT] = _index("Documentation", [("Arrays", "table/"), ("Style Rules", "style/")])
    pages[_TABLE] = "<main><h1>Arrays</h1>" + intro + "</main>"
    goal = "从这个文档目录为“不可变数组”各找一页，逐页核对标题，保留来源。"
    model = Answers(
        {"phrases": ["immutable arrays"]},
        {"entry": "Arrays"},
        {"number": 1},
        *([{"translation": "不可变数组"}] if term else []),
        {"match": int(term)},
    )
    result = service(model).run(**_args(goal))
    assert visits == [_ROOT, _TABLE], result
    assert result["ok"] is term
    assert not model.answers
    assert all("snapshots" not in msg and "<p>" not in msg for msg in model.messages)
    if term:
        assert json.loads(model.messages[-2]) == {"term": "Immutable arrays"}
        assert json.loads(model.messages[-1])["title"] == "Immutable arrays"
        assert "Immutable arrays" not in str(result["records"])
        assert any(e["action"] == "verify_defined_term" for e in result["events"])
    else:
        assert result["reason"] == "reading_topic_disagrees"


def test_qualified_translation_cannot_substitute_a_different_modifier():
    from runtime.execution.suckers.browser_reading_plan import check_subject
    from runtime.execution.suckers.browser_research_model import ResearchPlanner

    model = Answers({"number": 1}, {"translation": "位置参数"}, {"translation": "参数"})
    with pytest.raises(ResearchStop, match="reading_topic_disagrees"):
        check_subject(
            "关键字参数",
            ("关键字参数",),
            ["Arguments"],
            ResearchPlanner(model, "unit"),
            RunLog(lambda: False),
            defined_term="Positional arguments",
        )
    assert not model.answers and all("关键字" not in msg for msg in model.messages[1:])


@pytest.mark.parametrize("different", [False, True])
def test_resume_checks_an_intro_even_when_the_title_itself_did_not_change(
    docs, monkeypatch, different
):
    pages, visits = docs
    pages[_ROOT] = _index("Documentation", [("Arrays", "table/"), ("Style Rules", "style/")])
    pages[_TABLE] = (
        "<main><h1>Arrays</h1><p>Arrays are immutable. See <b>Immutable arrays</b>.</p></main>"
    )
    model = Answers(
        {"phrases": ["immutable arrays"]},
        {"entry": "Arrays"},
        {"entry": "Style Rules"},
        {"number": 2},
        {"translation": "不可变数组"},
        {"match": 1},
        {"number": 1},
    )
    query = "从这个文档目录为“不可变数组”、“Style Rules”各找一页，逐页核对标题，保留来源。"
    research = service(model)
    stopped = False
    old = RunLog.add

    def pause(self, action, **facts):
        nonlocal stopped
        old(self, action, **facts)
        if action == "collect":
            stopped = True

    monkeypatch.setattr(RunLog, "add", pause)
    research.begin = lambda: lambda: stopped
    first = research.run(**_args(query))
    assert first["status"] == "cancelled" and "resume" in first, first
    if different:
        pages[_TABLE] = pages[_TABLE].replace("immutable.", "mutable.")
    research.begin = lambda: lambda: False
    final = research.run(**_args(query), resume=first["resume"])
    if different:
        assert final.get("reason") == "checkpoint_source_changed", final
        assert "resume" not in final and "records" not in final and _STYLE not in visits
    else:
        assert final["ok"] and final["revalidated_pages"] == 1 and not model.answers, final


@pytest.mark.parametrize("alternate", ["", '<li><a href="table/">Resetting the view</a></li>'])
def test_possible_action_is_not_a_missing_document_or_suggested_alternative(docs, alternate):
    from runtime.execution.misc.computer_evidence import stop_message

    pages, visits = docs
    pages[_ROOT] = (
        "<main><h1>Feature guide</h1><ul>"
        '<li><a href="private-action/">Factory reset</a></li>' + alternate + "</ul></main>"
    )
    goal = "从这个文档目录为“恢复出厂设置”各找一页，核对标题，保留来源。"
    model = Answers({"phrases": ["factory reset", "restore settings"]})
    result = service(model).research(**_args(goal))
    reason = "reading_link_restricted" if alternate else "document_index_restricted"
    assert (
        not result["ok"]
        and result["reason"] == reason
        and result["status"] == "needs_user_takeover"
    )
    assert "records" not in result and "resume" not in result and "reading_choices" not in result
    assert visits == [_ROOT]
    for chinese in (True, False):
        text = stop_message(result["status"], reason, chinese=chinese)
        assert ("操作" if chinese else "action") in text
        assert "Factory reset" not in text
    assert not any("private-action" in m or "Factory reset" in m for m in model.messages)
    assert "private-action" not in str(result)


_TREE = """<main><h1>Handbook</h1>
<ul><li><a href="intro/">Introduction</a></li></ul>
<nav aria-label="Navigation"><ul>
<li><a href="archive/">Archive</a>
  <details><summary><i></i></summary><ul><li><a href="past/">Old guides</a></li></ul></details></li>
<li><a href="handbook/">Handbook</a><details><summary></summary>
<ul><li><a href="table/">Tabular Data</a></li>
<li><input type="checkbox" id="fold"><div><a href="layout/">Page layout</a>
<label for="fold" id="caption">Page layout</label></div>
<nav aria-labelledby="caption"><ul><li><a href="style/">Style Rules</a></li></ul></nav></li>
</ul></details></li></ul></nav></main>
<style>input:not(:checked)+div+nav{display:none}</style>"""


def _browse_groups():
    return Answers(
        {"phrases": ["tabular data"]},
        {"phrases": ["style rules"]},
        {"number": 1},
        {"number": 1},
        {"number": 1},
        *_script(_EN),
    )


@pytest.mark.parametrize("change", ["", "parent", "binding", "leaf"])
def test_offline_replanning_and_checkpoint_prove_visible_parents(docs, monkeypatch, change):
    pages, visits = docs
    pages[_ROOT] = _TREE
    model = _browse_groups()
    research = service(model)
    old = RunLog.add
    stopped = False

    def stop(self, action, **facts):
        nonlocal stopped
        old(self, action, **facts)
        if action == "collect":
            stopped = True

    monkeypatch.setattr(RunLog, "add", stop)
    research.begin = lambda: lambda: stopped
    first = research.run(**_args(_EN))
    assert first["status"] == "cancelled" and visits == [_ROOT, _TABLE], first
    assert len([e for e in first["events"] if e["action"] == "open_reading_group"]) == 3
    # The model receives only the labels which were actually revealed so far.
    picks = [q for q in model.messages if '"categories"' in q]
    assert len(picks) == 3
    assert "Archive" in picks[0] and "Page layout" not in picks[0]
    assert "Archive" not in picks[1] and "Page layout" not in picks[1]
    assert "Page layout" in picks[2] and "Tabular Data" not in picks[2]
    assert all("https://" not in q for q in picks)
    if change:
        before = {"parent": "handbook/", "binding": "caption", "leaf": "style/"}[change]
        pages[_ROOT] = _TREE.replace(before, "changed/" if change != "binding" else "changed")
    research.begin = lambda: lambda: False
    result = research.run(**_args(_EN), resume=first["resume"])
    if change:
        assert not result["ok"] and result["reason"] == "checkpoint_source_changed", result
        assert visits == [_ROOT, _TABLE, _ROOT]
    else:
        assert result["ok"] and not model.answers, result
        assert visits == [_ROOT, _TABLE, _ROOT, _TABLE, _STYLE]
        assert all(e["resume"] for e in result["events"] if e["action"] == "open_reading_group")


@pytest.mark.parametrize(
    "before,after",
    [
        ('id="caption"', 'id="caption" hidden'),
        ('aria-labelledby="caption"', 'aria-labelledby="unrelated"'),
        ('id="fold"', 'id="fold" form="login"'),
        ('for="fold"', 'for="different"'),
        ('id="fold"', 'id="fold" disabled'),
        ('href="layout/"', 'href="//outside.test/"'),
        ('href="layout/"', 'href="layout/" onclick="fake()"'),
        ('href="layout/"', 'href="layout/" download'),
        ("Page layout", "Factory reset"),
    ],
)
def test_hidden_links_cannot_be_used_through_unbound_or_unsafe_controls(docs, before, after):
    pages, visits = docs
    pages[_ROOT] = _TREE.replace(before, after)
    model = Answers(
        {"phrases": ["tabular data"]},
        {"phrases": ["style rules"]},
        {"number": 1},
        {"number": 1},
        {"entry": "Tabular Data"},
        {"entry": ""},
    )
    result = service(model).run(**_args(_EN))
    assert not result["ok"] and visits == [_ROOT], result
    assert [a["title"] for m in model.messages for a in json.loads(m).get("categories", [])] == [
        "Archive",
        "Handbook",
        "Handbook",
    ]
    assert "Style Rules" not in [
        s for m in model.messages for s in json.loads(m).get("entries", [])
    ]
    assert all("Factory reset" not in m for m in model.messages)


def test_use_visible_manual_link_when_no_list_is_present(docs):
    pages, visits = docs
    pages[_ROOT] = """<main><h1>Overview</h1><p><a href="guide/">User Guide</a>
    <a href="external/">Random hint</a></p><a href="guide/">User Guide</a></main>"""
    guide = _ROOT + "guide/"
    pages[guide] = _index("User Guide", [("Tabular Data", "table/"), ("Style Rules", "style/")])
    model = Answers({"number": 1}, *_script(_EN))
    result = service(model).run(**_args(_EN))
    assert result["ok"] and visits == [_ROOT, guide, _TABLE, _STYLE], result
    assert not any("Random hint" in prompt for prompt in model.messages)


@pytest.mark.parametrize(
    ("shown", "cover", "bar", "expected"),
    [
        ("Installing alpha", "Alpha", "Installation | Alpha", True),
        ("ALPHA Installation", "Alpha", "Installation - Alpha", True),
        ("Installing bravo", "Alpha", "Installation | Alpha", False),
        ("Installing alpha", "Beta", "Installation | Alpha", False),
        ("Installing alpha", "Alpha", "Usage | Alpha", False),
        ("Installing alpha", "Alpha", "Installation | Beta", False),
        ("Installing alpha tools", "Alpha", "Installation | Alpha", False),
    ],
)
def test_an_expanded_action_depends_on_cover_visible_title_and_tab(shown, cover, bar, expected):
    from runtime.execution.suckers.research_reading import _expanded_title

    page = SimpleNamespace(title=lambda: bar)
    assert (
        _expanded_title(page, "Installation", shown, "https://catalog.test/alpha/", cover)
        is expected
    )
    assert not _expanded_title(page, "Installation", shown, "https://catalog.test/beta/", cover)


@pytest.mark.parametrize(
    ("pick", "translation", "binary", "ok"),
    [(2, "安装", 1, True), (2, "安装", 0, False), (2, "配置", 1, False), (0, "安装", 1, False)],
)
def test_short_term_disagreement_requires_blind_translation_and_pair(pick, translation, binary, ok):
    from runtime.execution.suckers.browser_reading_plan import check_subject

    model = Answers({"number": pick}, {"translation": translation}, {"match": binary})
    params = (
        "安装",
        ("安装", "配置"),
        ["Installation"],
        service(model).planner,
        RunLog(lambda: False),
    )
    if ok:
        check_subject(*params)
    else:
        with pytest.raises(ResearchStop, match="reading_topic_disagrees"):
            check_subject(*params)
    assert len(model.messages) == (1 if not pick else 2 if translation != "安装" else 3)
    if pick:
        assert json.loads(model.messages[1]) == {"term": "Installation"}


@pytest.mark.parametrize(
    ("first", "extra", "ok"),
    [
        ("Managing packages", "Managing software packages", True),
        ("Installing packages", "Managing packages", False),
        ("Managing virtual packages", "Managing packages", False),
    ],
)
def test_short_menu_name_requires_same_action_in_independent_translation(first, extra, ok):
    from runtime.execution.suckers.browser_reading_plan import _check_modifiers

    model = Answers(
        {"phrases": ["Managing packages"]},
        {"phrases": ["Software package management"]},
        {"phrases": ["管理包"]},
        {"phrases": [first, extra]},
    )
    params = (
        "管理软件包",
        ["Managing software packages"],
        "Managing packages",
        service(model).planner,
        RunLog(lambda: False),
    )
    if ok:
        _check_modifiers(*params, context="Package manual")
    else:
        with pytest.raises(ResearchStop, match="reading_topic_missing"):
            _check_modifiers(*params, context="Package manual")
    assert json.loads(model.messages[-1]) == {"topic": "管理软件包", "manual": "Package manual"}


@pytest.mark.parametrize("covered", [False, True])
def test_menu_arrow_requires_a_real_unobstructed_hit_area(docs, covered):
    pages, visits = docs
    text = _TREE.replace(
        "<summary><i></i></summary>",
        '<summary class="zero"><span role="presentation"></span></summary>',
    )
    text += """<style>
    summary.zero { display:block; position:relative; height:0 }
    summary.zero>span { position:absolute; top:0; left:200px; width:24px; height:24px;z-index:2;background:#030 }
    </style>"""
    if covered:
        text += '<div style="position:fixed;inset:0;background:#fff;z-index:10"></div>'
    pages[_ROOT] = text
    result = service(_browse_groups()).run(**_args(_EN))
    assert result["ok"] is (not covered), result
    assert visits == ([_ROOT] if covered else [_ROOT, _TABLE, _STYLE])


def test_only_action_inflection_and_a_simple_plural_are_accepted():
    from runtime.execution.suckers.browser_reading_plan import _check_modifiers

    planner = service(Answers()).planner
    log = RunLog(lambda: False)
    _check_modifiers("管理频道", ["manage channel"], "Managing channels", planner, log)
    assert log.events[-1]["action"] == "verify_action_inflection"
    for title in ("Managing local channels", "Changing channels", "Managing other channels"):
        replies = Answers(*[{"phrases": ["unrelated"]} for _ in range(4)])
        with pytest.raises(ResearchStop, match="reading_topic_missing"):
            _check_modifiers("管理频道", ["manage channel"], title, service(replies).planner, log)
