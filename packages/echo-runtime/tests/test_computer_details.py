"""Offline disclosures must expose a specific, newly visible table."""

from __future__ import annotations

import json

import pytest

from runtime.execution.misc.computer_evidence import has_verified_outcome
from runtime.execution.suckers import browser_research as nav
from runtime.execution.suckers.browser_research_model import ResearchPlanner
from runtime.execution.suckers.research_contract import ResearchStop, RunLog
from tests import test_computer_research as research
from tests.test_computer_research import _URL, Answers, service
from tests.test_computer_site_lookup import _GOAL, _RANK
from tests.test_computer_tab_discovery import _TABLE

pages = research.pages
_OPEN = '<details id="results"><summary>Season results</summary>' + _TABLE + "</details>"
_DECOY = (
    "<details><summary>Other results</summary>" + _TABLE.replace("Oslo", "Wrong") + "</details>"
)
_FIRST = "在本页第一张数据表中，按“Wins”降序取前 2 行，保留全部列。"
_PICK = {"rank_column": "Wins"}
_COLLECT = {"collect": 1}


def test_first_means_order_of_eligible_summaries_without_looking_at_hidden_values(pages):
    html, visits = pages
    html[_URL] = "<details><summary>More info</summary>Intro</details>" + _OPEN + _DECOY
    model = Answers(_PICK, _COLLECT)
    result = service(model).run(_URL, _FIRST)
    assert result["ok"] and has_verified_outcome("browser_research", result), result
    assert visits == [_URL] and not model.answers
    assert [r["name"] for r in result["records"]] == ["Oslo", "Vienna"]
    assert sum(e["action"] == "open_details" for e in result["events"]) == 1
    assert "Wrong" not in str(model.messages) and "Oslo" not in model.messages[0]


def test_only_captions_enter_the_numbered_plan():
    def choose(model):
        return ResearchPlanner(model, "unit").explore_tab(
            ("Water", "Depth"),
            ["Wind speeds", "Full ranking · 18 lakes"],
            RunLog(lambda: False),
            captions=True,
        )

    model = Answers({"id": 1})
    assert choose(model) == "Full ranking · 18 lakes"
    assert json.loads(model.messages[0]) == {
        "target": "Water / Depth",
        "tables": {"1": "Full ranking · 18 lakes", "2": "Wind speeds"},
    }
    for bad in (True, 0, 3, "1", -1, 1.0):
        with pytest.raises(ResearchStop, match="invalid_model_plan"):
            choose(Answers(*[{"id": bad}] * 3))
    for bad_map in (
        {"id": 1, "selector": "div"},
        {"label": "Wind speeds"},
        {"stop": True, "id": 1},
    ):
        with pytest.raises(ResearchStop, match="invalid_model_plan"):
            choose(Answers(*[bad_map] * 3))
    with pytest.raises(ResearchStop, match="no_grounded_action"):
        choose(Answers({"stop": True}))


@pytest.mark.parametrize(
    ("panel", "reason"),
    [
        ("<dialog>Notice</dialog>", "manual_input_required"),
        ('<aside role="dialog" aria-modal="true">Please sign in</aside>', "manual_input_required"),
        (
            '<aside role="alertdialog" aria-modal="true">Cookies<button>Accept</button><button>Reject</button></aside>',
            "source_consent_required",
        ),
    ],
)
@pytest.mark.parametrize("during", [False, True])
def test_modal_never_exposes_an_underlying_table_or_receives_input(pages, panel, reason, during):
    html, visits = pages
    modal = panel + (
        "<script>document.querySelector('dialog').showModal()</script>"
        if panel.startswith("<dialog")
        else ""
    )
    html[_URL] = (
        _OPEN
        + "<script>window.actions=0; document.addEventListener('click',()=>++window.actions,true)</script>"
        + ("" if during else modal)
    )
    log = RunLog(lambda: False)
    with research.entry.public_page(_URL, log) as page:

        def appear(_turn):
            page.evaluate(
                """s=>{document.body.insertAdjacentHTML('beforeend',s);
                document.querySelector('dialog')?.showModal()}""",
                panel,
            )

        model = Answers({"category": "Season results"}, after_call=appear)
        with pytest.raises(ResearchStop, match=reason):
            nav.navigate(
                page, _URL, _GOAL, ResearchPlanner(model, "unit"), nav.ResearchState(), log
            )
        assert len(model.messages) == int(during)
        assert page.evaluate("window.actions") == 0
        assert not page.locator("details").evaluate("e=>e.open")
        assert not any(event["action"] == "open_details" for event in log.events)
    assert visits == [_URL]


def test_nonmodal_notice_and_inactive_dialog_do_not_hide_a_table(pages):
    html, _ = pages
    html[_URL] = (
        _OPEN
        + '<dialog>Hidden</dialog><section role="dialog" aria-modal="true" hidden>Hidden</section><aside role="dialog">Help</aside>'
    )
    result = service(Answers(_PICK, _COLLECT)).run(_URL, _FIRST)
    assert result["ok"], result


@pytest.mark.parametrize(
    "caption",
    [
        "Full ranking · 18 lakes",
        "Full list (18 items)",
        "Show all 18 rows",
        "Complete table — 18 entries",
        "全部 18 条",
        "展开全部18项",
        "完整榜单共 18 条",
        "完整列表（18 行）",
    ],
)
def test_full_caption_requires_all_rows_even_if_enough_for_a_shortlist(caption):
    from types import SimpleNamespace

    from runtime.execution.suckers.browser_research_details import check_disclosure_count
    from runtime.execution.suckers.browser_research_tabs import TableTab

    page = SimpleNamespace(_echo_discovered_tab=TableTab(caption, "binding", "details"))
    check_disclosure_count(page, 18)
    for size in (3, 17, 19):
        with pytest.raises(ResearchStop, match="table_rows_incomplete"):
            check_disclosure_count(page, size)
    page._echo_discovered_tab = TableTab(caption, "binding", "first")
    check_disclosure_count(page, 3)


@pytest.mark.parametrize(
    "caption",
    [
        "Top 18 lakes",
        "Full list (2026)",
        "Full ranking · 18 years",
        "All 18 pages",
        "Full ranking · 18–25 lakes",
        "Show all 18 lakes (2026)",
        "Full ranking · 18 lakes)",
        "全部 18 个栏目",
        "完整列表（2026年）",
    ],
)
def test_ambiguous_caption_is_not_a_count(caption):
    from types import SimpleNamespace

    from runtime.execution.suckers.browser_research_details import check_disclosure_count
    from runtime.execution.suckers.browser_research_tabs import TableTab

    check_disclosure_count(
        SimpleNamespace(_echo_discovered_tab=TableTab(caption, "x", "details")), 3
    )


def test_existing_visible_table_always_wins(pages):
    html, _ = pages
    html[_URL] = _DECOY + _TABLE
    result = service(Answers(_PICK, _COLLECT)).run(_URL, _FIRST)
    assert result["ok"] and not any(e["action"] == "open_details" for e in result["events"])
    assert [r["name"] for r in result["records"]] == ["Oslo", "Vienna"]


def test_site_discovery_chooses_only_by_visible_label_and_binds_opened_table(pages):
    html, visits = pages
    injection = (
        "<script>document.querySelector('#results').addEventListener('toggle',()=>{document.body.insertAdjacentHTML('afterbegin',"
        + json.dumps(_TABLE.replace("Oslo", "External"))
        + ")})</script>"
    )
    html[_URL] = _DECOY + _OPEN + injection
    model = Answers({"category": "Season results"}, _RANK, _COLLECT)
    result = service(model).run(_URL, _GOAL)
    assert result["ok"], result
    assert visits == [_URL] and [r["name"] for r in result["records"]] == ["Oslo", "Vienna"]
    assert json.loads(model.messages[0]) == {
        "property": "Wins",
        "objects": ["Other results", "Season results"],
    }
    assert all(x not in str(model.messages) for x in ("External", "Wrong", _URL))


@pytest.mark.parametrize(
    "htmltext",
    [
        _OPEN.replace("Season results", "Submit order"),
        _OPEN.replace("Season results", "<a href='/more'>Season results</a>"),
        _OPEN.replace("Season results", "<button>Season results</button>"),
        _OPEN.replace("Season results", ""),
        _OPEN.replace("<details", "<details hidden"),
        _OPEN.replace("</details>", "<input type='text'></details>"),
        _OPEN.replace("</details>", _TABLE + "</details>"),
        _OPEN + _DECOY.replace("Other results", "season RESULTS"),
        "<form>" + _OPEN + "</form>",
        '<p id="results">duplicate</p>' + _OPEN,
        _OPEN.replace("<summary>", "<summary style='pointer-events:none'>"),
        _OPEN.replace("<summary>", """<summary onclick="this.innerText='Changed'">"""),
        _OPEN.replace("<summary>", """<summary onclick="event.preventDefault()">"""),
        _OPEN
        + "<script>document.querySelector('summary').onclick=()=>document.body.insertAdjacentHTML('beforeend',"
        + json.dumps(_TABLE)
        + ")</script>",
    ],
    ids=[
        "mutation",
        "link",
        "button",
        "no-label",
        "hidden",
        "input",
        "many",
        "ambiguous",
        "form",
        "id",
        "occluded",
        "renamed",
        "not-open",
        "extra",
    ],
)
def test_first_table_cannot_click_an_unverified_control_or_accept_a_new_table(pages, htmltext):
    html, visits = pages
    html[_URL] = htmltext
    model = Answers()
    result = service(model).run(_URL, _FIRST)
    assert not result["ok"] and not model.messages and visits == [_URL], result


@pytest.mark.parametrize("change", ["same", "name", "id", "content", "earlier", "visible"])
def test_disclosure_is_revalidated_before_resuming(pages, change):
    html, visits = pages
    html[_URL] = _OPEN
    model = Answers(_PICK, _COLLECT)
    planner = ResearchPlanner(model, "unit-model")
    state = nav.ResearchState()

    def visit():
        log = RunLog(lambda: False)
        with research.entry.public_page(_URL, log) as page:
            result = nav.navigate(page, _URL, _FIRST, planner, state, log)
            return [r.name for r in result], log

    assert visit()[0] == ["Oslo", "Vienna"]
    html[_URL] = {
        "same": _OPEN,
        "name": _OPEN.replace("Season results", "Other results"),
        "id": _OPEN.replace('id="results"', 'id="other"'),
        "content": _OPEN.replace("Oslo", "Lyon"),
        "earlier": _DECOY + _OPEN,
        "visible": _TABLE + _OPEN,
    }[change]
    if change == "same":
        names, log = visit()
        assert names == ["Oslo", "Vienna"] and log.model_calls == 0
        assert any(e["action"] == "open_details" and e["resume"] for e in log.events)
    else:
        with pytest.raises(ResearchStop, match="checkpoint_source_changed"):
            visit()
    assert visits == [_URL, _URL]
