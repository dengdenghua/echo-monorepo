"""Directory exploration followed by a separately grounded table operation."""

from __future__ import annotations

import pytest

from runtime.execution.misc.computer_evidence import has_verified_outcome
from runtime.execution.suckers import browser_research as nav
from runtime.execution.suckers.research_contract import ResearchStop, linked_table_request
from tests import test_computer_research as research
from tests.test_computer_paged_tables import _FILTER, _PICK, _body, _site
from tests.test_computer_research import _ENTRY_TABLE, _ENTRY_TEXT, _URL, Answers, service

pages = research.pages
_TARGET = "League results"
_PREFIX = "从目录找到“League results”页面，"
_ZH = _PREFIX + _FILTER
_HUB = _URL + "leagues"
_ROOT = _URL + "standings/"
_WINS = {"filter_column": "Year", "rank_column": "Wins"}
_ONE = {"link": 1}
_SPORTS = {"link": "Sports"}


def _directory(html):
    dataset: dict[str, str] = {}
    _site(dataset)
    for url, content in dataset.items():
        html[url.replace(_URL, _ROOT)] = content
    misleading = _body([("Not on the right page", 1991, 1000)] * 5)
    html[_URL] = '<a href="other">Weather</a><a href="leagues">Sports</a>' + misleading
    html[_URL + "other"] = '<a href="forecast">Forecast</a>' + misleading
    html[_HUB] = '<a href="standings/">League results</a>' + misleading


def test_model_can_backtrack_through_live_menus_then_plan_filter_sort_and_global_rank(pages):
    html, visits = pages
    _directory(html)
    model = Answers({"link": "Weather"}, {"back": True}, _SPORTS, _ONE, _WINS, _PICK, _PICK, _PICK)
    result = service(model).run(_URL, _ZH)
    assert result["ok"], result
    assert [row["name"] for row in result["records"]] == ["C", "E", "A"]
    assert visits == [
        _URL,
        _URL + "other",
        _URL,
        _HUB,
        _ROOT,
        _ROOT + "?page_num=2",
        _ROOT + "?page_num=3",
    ]
    assert result["plan"]["topics"] == (_TARGET,)
    assert result["model_calls"] == 8 and not model.answers
    assert has_verified_outcome("browser_research", result)
    assert all(
        "https:" not in m and "standings/" not in m and "Not on the right page" not in m
        for m in model.messages
    )
    assert "Weather" in model.messages[0] and "Weather" not in model.messages[2]
    assert "Year" in model.messages[4] and "Wins" in model.messages[4]
    assert sum(e["action"] == "directory_back" for e in result["events"]) == 1


@pytest.mark.parametrize("changed", ["", "parent", "destination", "table"])
def test_resume_rechecks_full_directory_branch_before_reusing_ranked_rows(pages, changed):
    from runtime.execution.suckers.research_progress import research_progress_scope
    from runtime.platform.process.session import Session, session_scope
    from runtime.safety.approval.cancellation import CancellationSource, scoped_cancellation

    html, visits = pages
    _directory(html)
    model = Answers(_SPORTS, _ONE, _WINS, _PICK, _PICK, _PICK)
    run = service(model)
    owner = Session(actor="reader", thread_id="archive")
    stop = CancellationSource()

    def pause(action, _time, _counts):
        if action == "collect":
            stop.cancel(reason="stop just after collection")

    with session_scope(owner), scoped_cancellation(stop.token), research_progress_scope(pause):
        first = run.run(_URL, _ZH)
    assert first["status"] == "cancelled" and first["verified_sections"] == 1, first
    visits.clear()
    if changed == "parent":
        html[_URL] = html[_URL].replace('href="leagues"', 'href="replaced"')
    elif changed == "destination":
        html[_HUB] = html[_HUB].replace("League results", "Results archive")
    elif changed == "table":
        html[_ROOT] = html[_ROOT].replace("1990", "1991")
    with session_scope(owner):
        resumed = run.run(_URL, _ZH, resume="last")
    if changed:
        assert not resumed["ok"] and not resumed.get("resume")
        assert resumed["reason"] == "checkpoint_source_changed"
        assert (
            visits == [_URL, _HUB, _ROOT][: [None, "parent", "destination", "table"].index(changed)]
        )
    else:
        assert resumed["ok"] and resumed["revalidated_pages"] == 3
        assert sum(e["action"] == "recheck_directory_link" for e in resumed["events"]) == 2
        assert visits == [_URL, _HUB, _ROOT, _ROOT + "?page_num=2", _ROOT + "?page_num=3"]
    assert not model.answers


@pytest.mark.parametrize(
    "proposal",
    [
        {"link": True},
        {"link": 0},
        {"link": 1, "url": "https://catalog.test/shop/a"},
        {"link": 2},
        {"back": True},
    ],
)
def test_model_must_identify_the_exact_link_without_extra_actions(pages, proposal):
    html, visits = pages
    html[_URL] = '<a href="standings/">League results</a><a href="wrong">League</a>'
    result = service(Answers(proposal, proposal)).run(_URL, _ZH)
    assert not result["ok"] and visits == [_URL]


@pytest.mark.parametrize(
    "href",
    ["https://other.test/standings", "/outside/", "cancel", "data.csv", "javascript:void(0)"],
)
def test_target_page_must_stay_within_the_directory(pages, href):
    html, visits = pages
    html[_URL] = f'<a href="{href}">League results</a>'
    model = Answers()
    result = service(model).run(_URL, _ZH)
    assert not result["ok"] and not model.messages and visits == [_URL]


def test_no_action_when_selected_link_changes_after_planning(pages, monkeypatch):
    from dataclasses import replace

    html, visits = pages
    _directory(html)
    original = nav._page_state

    def altered(*args):
        state = original(*args)
        if model.messages and args[1] == _URL:
            return replace(state, links=(("Sports", _ROOT),))
        return state

    model = Answers(_SPORTS)
    monkeypatch.setattr(nav, "_page_state", altered)
    result = service(model).run(_URL, _ZH)
    assert not result["ok"] and result["reason"] == "page_changed" and visits == [_URL]


def test_ordinary_table_at_destination_and_separate_model_calls(pages):
    html, visits = pages
    _directory(html)
    model = Answers(_SPORTS, _ONE, _ENTRY_TABLE, _PICK)
    result = service(model).run(_URL, _PREFIX + _ENTRY_TEXT)
    assert result["ok"] and result["plan"]["topics"] == (_TARGET,), result
    assert visits == [_URL, _HUB, _ROOT]
    assert all(row["source"] == _ROOT for row in result["records"])
    assert has_verified_outcome("browser_research", result)


_GROUP = '<ul><li><a href="standings/">League results</a></li></ul>'
_DETAILS = "<details><summary>Sports</summary>" + _GROUP + "</details>"
_TRIGGER = '<a tabindex="0" onclick="this.nextElementSibling.hidden=false;this.innerText=\'▼ Sports\'">► Sports</a>'
_EXPAND = {"section": 1}


@pytest.mark.parametrize(
    "menu",
    [
        _DETAILS,
        (
            '<button aria-expanded="false" aria-controls="items" '
            'onclick="this.nextElementSibling.hidden=false;this.ariaExpanded=true">Sports</button>'
            + _GROUP.replace("<ul>", '<ul id="items" hidden>')
        ),
        "<ul><li>" + _TRIGGER + _GROUP.replace("<ul>", "<ul hidden>") + "</li></ul>",
    ],
)
def test_select_a_real_collapsed_directory_before_reading_the_link(pages, menu):
    html, visits = pages
    _directory(html)
    html[_URL] = menu
    model = Answers(_EXPAND, _ONE, _ENTRY_TABLE, _PICK)
    result = service(model).run(_URL, _PREFIX + _ENTRY_TEXT)
    assert result["ok"] and visits == [_URL, _ROOT], result
    assert "Sports" in model.messages[0] and "standings" not in str(model.messages)
    assert [e["resumed"] for e in result["events"] if e["action"] == "expand_directory"] == [False]
    assert not model.answers


@pytest.mark.parametrize("kind", ["skip", "no_link", "form", "mutation", "ambiguous", "disabled"])
def test_cannot_click_a_form_action_unrelated_trigger_or_unapproved_label(pages, kind):
    html, visits = pages
    html[_URL] = {
        "skip": _DETAILS,
        "no_link": _DETAILS.replace(_GROUP, "League results"),
        "form": "<form>" + _DETAILS + "</form>",
        "mutation": _DETAILS.replace("Sports", "Delete records"),
        "ambiguous": _DETAILS * 2,
        "disabled": _DETAILS.replace("<summary>", '<summary aria-disabled="true">'),
    }[kind]
    model = Answers(*([{"section": 0}] if kind == "skip" else []))
    result = service(model).run(_URL, _ZH)
    assert not result["ok"] and visits == [_URL]
    assert len(model.messages) == int(kind == "skip")
    assert not any(e["action"] == "expand_directory" for e in result["events"])


@pytest.mark.parametrize("action", [{"section": True}, {"section": -1}, {"section": 1, "url": "x"}])
def test_section_choice_rejects_other_proposals(pages, action):
    html, visits = pages
    html[_URL] = _DETAILS
    result = service(Answers(action, action, action)).run(_URL, _ZH)
    assert not result["ok"] and visits == [_URL] and result["reason"] == "invalid_model_plan"


@pytest.mark.parametrize("changed", [False, True])
@pytest.mark.parametrize("detached", [True, False])
def test_reopen_section_on_resume_then_reobserve_each_destination(pages, changed, detached):
    from runtime.execution.suckers.research_progress import research_progress_scope
    from runtime.platform.process.session import Session, session_scope
    from runtime.safety.approval.cancellation import CancellationSource, scoped_cancellation

    html, visits = pages
    _directory(html)
    html[_URL] = _DRAWER if detached else _DETAILS
    model = Answers(_EXPAND, _ONE, _WINS, _PICK, _PICK, _PICK)
    run = service(model)
    owner = Session(actor="reader", thread_id="details")
    stop = CancellationSource()

    def pause(action, _time, _counts):
        if action == "collect":
            stop.cancel(reason="stop after reading")

    with session_scope(owner), scoped_cancellation(stop.token), research_progress_scope(pause):
        first = run.run(_URL, _ZH)
    assert first["status"] == "cancelled" and not model.answers
    visits.clear()
    if changed:
        html[_URL] = (
            _DRAWER.replace("standings/", "changed/")
            if detached
            else _DETAILS.replace("Sports", "Sports 2")
        )
    with session_scope(owner):
        result = run.run(_URL, _ZH, resume="last")
    if changed:
        assert result["reason"] == "checkpoint_source_changed" and visits == [_URL]
    else:
        assert result["ok"] and result["revalidated_pages"] == 3
        assert visits[:2] == [_URL, _ROOT]
        assert any(e["action"] == "expand_directory" and e["resumed"] for e in result["events"])


_DRAWER = """<button id="trigger" type="button" aria-expanded="false" aria-controls="drawer">Open menu</button>
<div><a href="background">Page behind menu</a></div>
<aside id="drawer" role="dialog" aria-modal="true" hidden>
<button aria-label="Close">×</button>
<nav>
  <a href="standings/">League results</a><a href="calendar">Calendar</a>
  <a href="also_hidden" hidden>Hidden title</a>
</nav>
<a href="side">External to navigation</a>
</aside>
<script>
 const trigger=document.getElementById("trigger"), drawer=document.getElementById("drawer");
 trigger.addEventListener("click",()=>{
   trigger.setAttribute("aria-expanded","true");
   drawer.hidden=false;
 });
</script>"""


@pytest.mark.parametrize("label", ["Open menu", "导航菜单", "Open menu Menu"])
@pytest.mark.parametrize("responsive", ["hidden", 'style="visibility:hidden"', "inert", ""])
def test_detached_navigation_uses_only_the_opened_menu(pages, label, responsive):
    html, visits = pages
    _directory(html)
    html[_URL] = _DRAWER.replace("Open menu", label)
    if responsive:
        html[_URL] += (
            f'<button {responsive} aria-controls="drawer" aria-expanded="false">Menu</button>'
        )
    model = Answers(_EXPAND, _ONE, _ENTRY_TABLE, _PICK)
    result = service(model).run(_URL, _PREFIX + _ENTRY_TEXT)
    assert result["ok"] and not model.answers and visits == [_URL, _ROOT], result
    assert label in model.messages[0] and "Calendar" not in model.messages[0]
    assert "Calendar" in model.messages[1] and "League results" in model.messages[1]
    assert not any(
        bad in str(model.messages)
        for bad in ("Page behind menu", "External to navigation", "Hidden title", "standings/")
    )
    assert [e["links"] for e in result["events"] if e["action"] == "inspect_navigation_panel"] == [
        2
    ]


@pytest.mark.parametrize(
    "markup",
    [
        _DRAWER.replace("Open menu", "Delete account"),
        _DRAWER.replace("Open menu", "Menu actions"),
        _DRAWER.replace('id="trigger"', 'id="trigger" aria-label="Subscribe"'),
        _DRAWER.replace('id="trigger"', 'id="trigger" onclick="return false"'),
        _DRAWER.replace('id="trigger"', 'id="trigger" formaction="submit"'),
        _DRAWER.replace('id="trigger"', 'id="trigger" aria-pressed="false"'),
        _DRAWER.replace('role="dialog"', 'role="alertdialog"'),
        _DRAWER.replace("<nav>", "<form></form><nav>"),
        _DRAWER.replace("<nav>", "<nav><input>"),
        _DRAWER.replace("<nav>", "<nav><button>Apply</button>"),
        _DRAWER.replace("<nav>", "<nav><iframe></iframe>"),
        _DRAWER.replace("<nav>", "<nav contenteditable>"),
        _DRAWER + '<nav id="drawer"></nav>',
        _DRAWER + '<button aria-controls="drawer">Other</button>',
        _DRAWER
        + '<button style="visibility:hidden" aria-controls="drawer" aria-expanded="false"><span style="visibility:visible">Menu</span></button>',
        _DRAWER.replace("Open menu", '<span onclick="return false">Open menu</span>'),
        _DRAWER + '<button aria-controls="drawer" aria-expanded="false">Menu</button>',
        _DRAWER
        + '<button aria-controls="drawer" aria-expanded="false" style="opacity:0">Menu</button>',
        _DRAWER + '<button hidden aria-controls="drawer" aria-expanded="false">Menu</button>' * 2,
        _DRAWER + '<div style="position:fixed;inset:0"></div>',
        _DRAWER + '<div aria-modal="true" role="dialog">Sign in</div>',
    ],
)
def test_no_detached_panel_for_ambiguous_obscured_or_interactive_targets(pages, markup):
    from runtime.execution.suckers.browser_research_sections import sections
    from runtime.execution.suckers.research_contract import RunLog

    html, visits = pages
    html[_URL] = markup
    log = RunLog(lambda: False)
    with research.entry.public_page(_URL, log) as page:
        page.goto(_URL)
        assert sections(page, _URL, log) == []
        assert page.locator("#trigger").get_attribute("aria-expanded") == "false"


@pytest.mark.parametrize("change", ["address", "hidden", "injected", "duplicate"])
def test_detached_panel_cannot_change_during_decision(pages, change):
    from runtime.execution.suckers.browser_research_sections import drawer_links, expand_section
    from runtime.execution.suckers.research_contract import RunLog

    html, visits = pages
    html[_URL] = _DRAWER
    log = RunLog(lambda: False)
    with research.entry.public_page(_URL, log) as page:
        page.goto(_URL)
        expand_section(page, _URL, "Open menu", log, resume=False)
        assert drawer_links(page, _URL, log)
        page.evaluate(
            {
                "address": "document.querySelector('nav a').href='elsewhere'",
                "hidden": "document.querySelector('nav').hidden=true",
                "injected": "document.querySelector('nav').append(document.createElement('input'))",
                "duplicate": "document.body.append(document.getElementById('drawer').cloneNode(true))",
            }[change]
        )
        with pytest.raises(ResearchStop, match="page_changed"):
            drawer_links(page, _URL, log)
        assert visits == [_URL]


@pytest.mark.parametrize("event", ["network", "wrong_panel", "replace_tab", "form", "unstable"])
def test_detached_menu_interrupts_offline_before_a_model_can_choose_a_link(
    pages, event, monkeypatch
):
    from runtime.execution.suckers.browser_research_sections import expand_section
    from runtime.execution.suckers.research_contract import RunLog

    html, visits = pages
    extra = {
        "network": "fetch('extras').catch(()=>{});",
        "wrong_panel": "trigger.setAttribute('aria-controls', 'substitute');",
        "replace_tab": "history.pushState({}, '', 'another');",
        "form": "drawer.querySelector('nav').append(document.createElement('input'));",
        "unstable": "",
    }[event]
    html[_URL] = _DRAWER.replace("drawer.hidden=false;", "drawer.hidden=false;" + extra)
    log = RunLog(lambda: False)
    with research.entry.public_page(_URL, log) as page:
        page.goto(_URL)

        def abort(route):
            page._echo_tab_network = True
            route.abort("blockedbyclient")

        page.route("**/*", abort)
        if event == "unstable":
            original = page.evaluate

            def evaluate(script, arg=None):
                result = original(script, arg)
                if arg and arg[0] == "drawer" and result:
                    original("document.querySelector('nav a').href='substitute'")
                return result

            monkeypatch.setattr(page, "evaluate", evaluate)
        with pytest.raises(ResearchStop, match="page_changed"):
            expand_section(page, _URL, "Open menu", log, resume=False)
        assert not any(e["action"] == "expand_directory" for e in log.events)
        assert visits == [_URL]
        assert getattr(page, "_echo_directory_drawer", None) is None


def test_duplicate_keys_do_not_silently_change_a_model_choice():
    from runtime.execution.suckers.browser_research_model import _parse

    with pytest.raises(ValueError):
        _parse('{"link":"Sports","link":"Weather"}')


@pytest.mark.parametrize("bad_link", [1, True, "Sports 2", "https://catalog.test/shop/leagues"])
def test_parent_must_be_a_current_label_never_a_guessed_url_or_number(pages, bad_link):
    html, visits = pages
    _directory(html)
    model = Answers(*[{"link": bad_link}] * 3)
    result = service(model).run(_URL, _ZH)
    assert result["reason"] == "invalid_model_plan" and visits == [_URL]


def test_multiple_labels_for_one_parent_are_offered_once(pages):
    html, visits = pages
    _directory(html)
    html[_URL] += '<a href="leagues">Browse sports</a>'
    model = Answers({"link": "Browse sports"}, _ONE, _ENTRY_TABLE, _PICK)
    result = service(model).run(_URL, _PREFIX + _ENTRY_TEXT)
    assert "Browse sports" in model.messages[0] and "Sports" not in model.messages[0]
    assert result["ok"] and visits == [_URL, _HUB, _ROOT]


def test_split_navigation_preserves_column_and_quoted_value_and_rejects_more_destinations():
    en = 'Find the "Cities" page. In the first data table, take the 3 rows with highest Population. Keep all columns.'
    request = linked_table_request(en)
    assert request
    label, body = request
    assert label == "Cities" and "Population" in body
    assert linked_table_request(_ZH) == (_TARGET, _FILTER)
    assert not linked_table_request(_ENTRY_TEXT)
    for task in (
        _PREFIX + "不保留列，提取表格前 4 行",
        _PREFIX + "切换到另一页，再" + _FILTER,
        _PREFIX + "打开后删除，" + _ENTRY_TEXT,
    ):
        with pytest.raises(ResearchStop):
            linked_table_request(task)


def test_ambiguous_destination_and_hidden_decoys_do_not_authorize_a_different_branch(pages):
    html, visits = pages
    html[_URL] = (
        '<a href="a">League results</a><a href="b">LEAGUE RESULTS</a><a href="other">Similar</a>'
    )
    model = Answers()
    result = service(model).run(_URL, _ZH)
    assert result["reason"] == "ambiguous_target"
    assert not model.messages and visits == [_URL]


@pytest.mark.parametrize("event", ["directory_full_index", "directory_articles"])
def test_directory_progress_shows_one_start_and_the_failed_hop_without_printing_labels(event):
    from runtime.execution.suckers.research_progress import (
        notify_progress,
        public_research_status,
        research_progress_scope,
    )

    messages: list[str] = []
    steps = []
    with (
        public_research_status(messages.append),
        research_progress_scope(lambda stage, ms, values: steps.append((stage, values))),
    ):
        notify_progress("directory_articles", 3, {"candidates": True})
        notify_progress(event, 30, {"candidates": 12, "label": "secret"})
        notify_progress("directory_articles", 1200, {"candidates": 8, "label": "secret"})
        notify_progress("directory_scan", 2200, {"links": 13})
        notify_progress("recheck_directory_changed", 3000, {"depth": False})
        notify_progress("recheck_directory_changed", 3210, {"depth": 3, "url": "secret"})
    assert len(messages) == 2 and "secret" not in str(messages)
    assert ("12 个" if event == "directory_articles" else "总目录") in messages[0]
    assert "第 3 个链接" in messages[1]
    assert steps[0] == (event, {"candidates": 12})
    assert steps[-1] == ("recheck_directory_changed", {"depth": 3})
    assert len(steps) == 4 and "secret" not in str(steps)


def test_status_reports_directory_depth_but_never_untrusted_link_text():
    from runtime.execution.suckers.research_progress import notify_progress, public_research_status

    events: list[str] = []
    with public_research_status(events.append):
        notify_progress("directory_scan", 0, {"links": False})
        notify_progress("directory_scan", 0, {"links": 999})
        notify_progress("directory_scan", 0, {"links": 71, "text": "hidden"})
        notify_progress("directory_scan", 10, {"links": 65, "label": "secret"})
        notify_progress("directory_ready", 0, {"depth": True, "name": "hidden"})
        notify_progress("directory_ready", 0, {"depth": -2})
        notify_progress("directory_ready", 20, {"depth": 2, "name": "hidden", "link_id": "secret"})
        notify_progress("plan", 40, {"topics": 1, "per_topic": 5, "pages": 3})
        notify_progress("plan", 45, {"topics": 1, "per_topic": 5, "pages": 1})
    assert len(events) == 3
    assert "71 个可见链接" in events[0] and "2 个链接" in events[1] and "3 页" in events[2]
    assert "hidden" not in str(events) and "secret" not in str(events)
