"""Site searches can use a verified local data tab without knowing its name."""

from __future__ import annotations

import json

import pytest

from runtime.execution.misc.computer_evidence import has_verified_outcome
from runtime.execution.suckers import browser_research as nav
from runtime.execution.suckers.browser_research_model import ResearchPlanner
from runtime.execution.suckers.research_contract import ResearchStop, RunLog
from tests import test_computer_research as research
from tests.test_computer_research import _URL, Answers, service
from tests.test_computer_site_lookup import _CAPTION, _GOAL, _RANK, _ROWS, _SELECT
from tests.test_computer_tabs import _PAGE
from tests.test_computer_tabs import _ROWS as DATA

pages = research.pages


@pytest.mark.parametrize(
    ("field", "clue", "labels"),
    [("Floor area", "domain", "categories"), ("建筑面积", "meaning", "分类")],
)
def test_second_tab_uses_only_fresh_names_and_discards_the_topic(field, clue, labels):
    model = Answers(
        {clue: "Buildings", "category": "Elsewhere"}, {clue: "Buildings", "category": "Cities"}
    )
    log = RunLog(lambda: False)
    choice = ResearchPlanner(model, "test").explore_tab(
        (field,), ["Regions", "Cities"], log, reconsider=True
    )
    assert choice == "Cities" and log.model_calls == 2
    assert all(json.loads(m)[labels] == ["Cities", "Regions"] for m in model.messages)
    assert all("Buildings" not in m for m in model.messages)
    for bad in (
        {clue: "x", "category": "Cities", "url": "bad"},
        {clue: 1, "category": "Cities"},
        {clue: "x" * 101, "category": "Cities"},
    ):
        with pytest.raises(ResearchStop, match="invalid_model_plan"):
            ResearchPlanner(Answers(*([bad] * 3)), "test").explore_tab(
                (field,), ["Regions", "Cities"], RunLog(lambda: False), reconsider=True
            )


def test_invalid_tab_name_can_use_existing_last_attempt_for_a_closed_numbered_choice():
    bad = {"domain": "untrusted", "category": "added name"}
    options = ["Zeta", "Alpha"]

    def pick(model):
        return ResearchPlanner(model, "unit").explore_tab(
            ("Heading",), options, RunLog(lambda: False), reconsider=True
        )

    model = Answers(bad, bad, {"id": 2})
    assert pick(model) == "Zeta"
    assert len(model.messages) == 3
    assert json.loads(model.messages[-1]) == {
        "field": "Heading",
        "categories": {"1": "Alpha", "2": "Zeta"},
    }
    for invalid in ({"id": 0}, {"id": 3}, {"id": "2"}, {"id": True}, {"id": 2, "href": "external"}):
        with pytest.raises(ResearchStop, match="invalid_model_plan"):
            pick(Answers(bad, bad, invalid))
    with pytest.raises(ResearchStop, match="no_grounded_action"):
        pick(Answers(bad, bad, {"stop": True}))


_TAB = {"category": "West"}
_COLLECT = {"collect": 1}
_TABLE = DATA.replace("Count", "Wins").replace(
    "<table>", "<table><caption>Annual statistics</caption>"
)
_PAGE_WITH_TAB = _PAGE.replace(DATA, _TABLE)
_DISCOVERY = _URL + "directory"


@pytest.mark.parametrize(
    ("goal", "plan", "expected"),
    [
        (_GOAL, _RANK, ["Oslo", "Vienna"]),
        (_ROWS, _SELECT, ["Lima", "Oslo"]),
        (_CAPTION, _SELECT, ["Lima", "Oslo"]),
    ],
)
def test_scope_discovered_panel_even_when_matching_table_appears_outside(
    pages, goal, plan, expected
):
    html, visits = pages
    # A new, misleading table outside the selected panel also matches after activation.
    html[_URL] = _PAGE_WITH_TAB.replace(
        "event.preventDefault();",
        "event.preventDefault(); document.querySelector('body').insertAdjacentHTML('beforeend',"
        + json.dumps(_TABLE.replace("Oslo", "WRONG"))
        + ");",
    )
    planner = Answers(_TAB, plan, _COLLECT)
    result = service(planner).run(_URL, goal)
    assert result["ok"] and has_verified_outcome("browser_research", result), result
    assert visits == [_URL] and not planner.answers
    assert [r["name"] for r in result["records"]] == expected
    first = json.loads(planner.messages[0])
    assert first == {
        "property": "Annual statistics" if goal == _CAPTION else "Wins",
        "objects": ["West"],
    }
    assert "Oslo" not in planner.messages[0]
    assert all(s not in str(planner.messages) for s in ("DECOY", "WRONG", "hidden label", _URL))
    assert [e["clicked"] for e in result["events"] if e["action"] == "select_tab"] == [True]


def test_local_query_never_activates_unnamed_panels(pages):
    html, visits = pages
    html[_URL] = _PAGE_WITH_TAB
    model = Answers()
    result = service(model).run(_URL, _GOAL.replace("在站内", "在本页"))
    assert not result["ok"] and not model.messages and visits == [_URL]


def test_wrong_candidate_is_discarded_before_following_a_link(pages):
    html, visits = pages
    html[_URL] = '<a href="directory">Sports</a>' + _PAGE.replace(
        "event.preventDefault();",
        "event.preventDefault(); document.querySelector('a').href='other';",
    )
    html[_DISCOVERY] = _TABLE
    result = service(Answers(_TAB, {"link": "Sports"}, _RANK, _COLLECT)).run(_URL, _GOAL)
    assert result["ok"], result
    assert [e["action"] for e in result["events"]].count("directory_back") == 1
    assert visits == [_URL, _URL, _DISCOVERY]
    assert {r["source"] for r in result["records"]} == {_DISCOVERY}


def test_second_tab_checks_unvisited_names_without_values(pages):
    html, visits = pages
    tab = '<button type="button" role="tab" aria-selected="false" aria-controls="r3">South</button>'
    panel = '<div role="tabpanel" id="r3" hidden>' + _TABLE + "</div>"
    html[_URL] = (
        _PAGE.replace("</div>", tab + "</div>", 1)
        .replace("<script>", panel + "<script>")
        .replace(
            "const west=",
            """document.querySelector('[aria-controls="r3"]').onclick=function(){
             document.querySelector('#r1').hidden=true;
             document.querySelector('#east').setAttribute('aria-selected','false');
             this.setAttribute('aria-selected','true');
             document.querySelector('#r3').hidden=false;
            };const west=""",
        )
    )
    model = Answers(_TAB, {"category": "South"}, _SELECT, _COLLECT)
    result = service(model).run(_URL, _ROWS)
    assert result["ok"], result
    assert visits == [_URL, _URL]
    assert [json.loads(m)["objects"] for m in model.messages[:2]] == [["West", "South"], ["South"]]
    assert all("Lima" not in m for m in model.messages[:2])
    assert [r["name"] for r in result["records"]] == ["Lima", "Oslo"]


@pytest.mark.parametrize(
    ("old", "new"),
    [
        ("West</button>", "Delete</button>"),
        ("West</button>", "East</button>"),
        ('aria-controls="r2"', 'aria-controls="r1"'),
        ('id="r2" hidden>', 'id="r2" hidden><input>'),
        ('id="r2" hidden>', 'id="r2" hidden><form></form>'),
        ('id="west"', 'id="west" disabled'),
        ('id="west"', 'id="west" formaction="/write"'),
        (_TABLE, "<p>Not loaded</p>"),
    ],
)
def test_never_offer_an_unsafe_or_unbound_tab(pages, old, new):
    html, visits = pages
    assert old in _PAGE_WITH_TAB
    html[_URL] = _PAGE_WITH_TAB.replace(old, new)
    model = Answers()
    result = service(model).run(_URL, _GOAL)
    assert result["reason"] == "directory_target_missing" and visits == [_URL], result
    assert not model.messages


@pytest.mark.parametrize("change", ["none", "label", "binding", "data", "missing"])
def test_resume_replays_only_selected_binding_after_revalidating_directory(pages, change):
    html, visits = pages
    html[_URL] = '<a href="directory">Season data</a>'
    html[_DISCOVERY] = _PAGE_WITH_TAB
    router = Answers({"link": "Season data"}, _TAB, _RANK, _COLLECT)
    planner = ResearchPlanner(router, "unit-model")
    state = nav.ResearchState()

    def visit():
        log = RunLog(lambda: False)
        with research.entry.public_page(_URL, log) as page:
            nav.navigate(page, _URL, _GOAL, planner, state, log)
        return log

    visit()
    assert not router.answers and state.table_tab and state.table_tab.label == "West"
    old = html[_DISCOVERY]
    changes = {
        "label": old.replace("West", "Western"),
        "binding": old.replace("r2", "new-id"),
        "data": old.replace("Oslo", "Dublin"),
        "missing": _TABLE,
    }
    if change == "none":
        proof = visit()
        assert proof.model_calls == 0 and any(
            e["action"] == "select_tab" and e["resumed"] for e in proof.events
        )
    else:
        html[_DISCOVERY] = changes[change]
        with pytest.raises(
            ResearchStop, match="tab_target_(changed|missing)|checkpoint_source_changed"
        ):
            visit()
    assert visits == [_URL, _DISCOVERY] * 2


@pytest.mark.parametrize("third", ["correct", "wrong", "changed"])
def test_one_final_subject_choice_only_among_stable_unvisited_panels(pages, third, monkeypatch):
    import random

    from runtime.evals._computer_panel_cases import panel_page
    from runtime.execution.suckers import browser_research

    html, visits = pages
    case = panel_page(random.Random(712), 0)
    html[_URL] = case.pages[case.start].replace(case.expected[0][0], "Wins")
    options = [
        "Ocean Liners",
        "Hot Beverages",
        "Film Releases" if third == "correct" else "Hand Saws",
    ]
    if third == "changed":
        actual = browser_research.table_tabs

        def changing(page, url, log):
            tabs = actual(page, url, log)
            if len(visits) >= 3:
                return [t for t in tabs if t.label != "Photography Equipment"]
            return tabs

        monkeypatch.setattr(browser_research, "table_tabs", changing)
    model = Answers(
        {"category": options[0]},
        {"domain": "temperature", "category": options[1]},
        {"subject": "sports", "tab": options[2]},
        _SELECT,
        _COLLECT,
    )
    result = service(model).run(_URL, _ROWS)
    if third == "changed":
        assert len(model.messages) == 2 and not result["ok"], result
        return
    last = json.loads(model.messages[2])
    assert not set(options[:2]) & set(last["tables"])
    assert options[2] in last["tables"]
    assert all(case.expected[0][1] not in m for m in model.messages[:3])
    if third == "correct":
        assert result["ok"] and visits == [_URL] * 3, result
    else:
        assert not result["ok"] and len(model.messages) == 3 and visits == [_URL] * 4, result


def test_replaced_control_during_planning_does_not_receive_click(pages):
    html, visits = pages
    html[_URL] = _PAGE_WITH_TAB
    log = RunLog(lambda: False)
    with research.entry.public_page(_URL, log) as page:
        page.goto(_URL)

        def swap(_turn):
            page.evaluate("""() => {
              document.querySelector('#r2').id='changed';
              document.querySelector('#west').setAttribute('aria-controls','changed');
              window.clicked=false;
              document.querySelector('#west').onclick=()=>window.clicked=true;
            }""")

        model = Answers(_TAB, after_call=swap)
        planner = ResearchPlanner(model, "unit-model")
        with pytest.raises(ResearchStop, match="tab_target_changed"):
            nav.navigate(page, _URL, _GOAL, planner, nav.ResearchState(), log)
        assert page.evaluate("window.clicked") is False
        assert visits == [_URL, _URL]
