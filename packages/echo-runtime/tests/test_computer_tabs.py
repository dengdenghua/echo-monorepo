"""Public, on-page tabs. No writable controls, hidden records or stale bindings."""

from __future__ import annotations

import json
from types import SimpleNamespace

import pytest

from runtime.execution.misc.computer_evidence import has_verified_outcome
from runtime.execution.suckers import browser_research as nav
from runtime.execution.suckers.browser_research_model import ResearchPlanner
from runtime.execution.suckers.research_contract import ResearchStop, RunLog, requirements
from tests import test_computer_research as research
from tests.test_computer_research import _URL, Answers, service

pages = research.pages

_FIRST = "在本页切换到“West”选项卡，提取面板数据表前 2 行，保留全部列。"
_RANK = 'On this page open the "West" tab and take the 2 rows with the highest "Count" from the data table. Keep all columns.'
_ROWS = """<table><thead><tr><th>Place</th><th>Count</th></tr></thead><tbody>
<tr><td>Lima</td><td>2</td></tr><tr><td>Oslo</td><td>19</td></tr>
<tr><td>Vienna</td><td>6</td></tr></tbody></table>"""
_OTHER = _ROWS.replace("Lima", "DECOY").replace(">2<", ">9999<")
_PAGE = """
<div role="tablist">
 <button type="button" role="tab" aria-selected="true" aria-controls="r1" id="east">East</button>
 <button type="button" role="tab" aria-selected="false" aria-controls="r2" id="west">West</button>
 <button role="tab" hidden>hidden label</button>
</div>
<div role="tabpanel" id="r1">OTHER</div>
<div role="tabpanel" id="r2" hidden>DATA</div>
<div>OTHER</div>
<script>
const west=document.querySelector("#west");
west.addEventListener('click',function(event){
 event.preventDefault();
 document.querySelector("#r1").hidden=true;
 document.querySelector("#east").setAttribute('aria-selected','false');
 this.setAttribute('aria-selected','true');
 document.querySelector("#r2").hidden=false;
});
</script>""".replace("DATA", _ROWS).replace("OTHER", _OTHER)


@pytest.mark.parametrize("anchor", [False, True])
@pytest.mark.parametrize("rank", [False, True])
def test_tab_choice_is_verified_and_scoped_to_exactly_one_panel(pages, anchor, rank):
    html, visits = pages
    goal = _RANK if rank else _FIRST
    markup = _PAGE
    if anchor:
        markup = markup.replace(
            '<button type="button" role="tab" aria-selected="false"',
            '<a href="#r2" role="tab" aria-selected="false"',
        ).replace("West</button>", "West</a>")
    html[_URL] = markup
    router = Answers(
        {"tab": 1}, {"tab": 2}, *([{"rank_column": "Count"}] if rank else []), {"collect": 1}
    )
    answer = service(router).run(_URL, goal)
    assert answer["ok"], answer
    assert answer["plan"]["table_mode"] == "tab" and visits == [_URL]
    assert [r["name"] for r in answer["records"]] == (
        ["Oslo", "Vienna"] if rank else ["Lima", "Oslo"]
    )
    assert has_verified_outcome("browser_research", answer)
    first = json.loads(router.messages[0])
    assert first == {
        "requested": "West",
        "tabs": [{"id": 1, "label": "East"}, {"id": 2, "label": "West"}],
    }
    assert "validation_error" in router.messages[1]
    assert all(s not in str(router.messages) for s in ("DECOY", "9999", "hidden label"))
    assert any(e["action"] == "select_tab" and e["clicked"] is True for e in answer["events"])


def test_selected_tab_is_not_toggled(pages):
    html, visits = pages
    html[_URL] = _PAGE
    result = service(Answers({"tab": 1}, {"collect": 1})).run(_URL, _FIRST.replace("West", "East"))
    assert result["ok"], result
    assert result["records"][0]["name"] == "DECOY" and visits == [_URL]
    assert any(e["action"] == "select_tab" and not e["clicked"] for e in result["events"])


@pytest.mark.parametrize(
    "old,new,reason",
    [
        (">East<", ">WEST<", "ambiguous_tab_target"),
        ('type="button"', 'type="submit"', "unsupported_tab_control"),
        ('id="west"', 'id="west" form="payment"', "unsupported_tab_control"),
        ('id="west"', 'id="west" disabled', "unsupported_tab_control"),
        ('role="tabpanel" id="r2"', 'role="button" id="r2"', "unsupported_tab_control"),
        ('<div role="tablist">', '<form><div role="tablist">', "unsupported_tab_control"),
        (
            '<button type="button" role="tab" aria-selected="false"',
            '<a href="https://other.test/" role="tab" aria-selected="false"',
            "unsupported_tab_control",
        ),
        ('aria-controls="r2"', 'aria-controls="r1"', "unsupported_tab_control"),
        ('id="r2" hidden', 'id="r2"', "tab_target_changed"),
        (_ROWS, _ROWS + _ROWS, "ambiguous_table_target"),
    ],
)
def test_unsafe_or_ambiguous_panels_are_not_used(pages, old, new, reason):
    html, visits = pages
    html[_URL] = _PAGE.replace(old, new)
    result = service(Answers({"tab": 2}, {"collect": 1})).run(_URL, _FIRST)
    assert not result["ok"] and result["reason"] == reason, result
    assert visits == [_URL] and not result.get("records")


def test_stale_control_after_planning_is_not_activated(pages, monkeypatch):
    html, visits = pages
    html[_URL] = _PAGE
    original = nav.activate_tab

    def changing(page, url, label, log, planner):
        def replace_target(_):
            page.evaluate("""() => {
              document.querySelector('#west').setAttribute('aria-controls','r3');
              document.querySelector('#r2').id='r3';
            }""")

        planner.router.after_call = replace_target
        original(page, url, label, log, planner)

    monkeypatch.setattr(nav, "activate_tab", changing)
    result = service(Answers({"tab": 2})).run(_URL, _FIRST)
    assert not result["ok"] and result["reason"] == "tab_target_changed", result
    assert visits == [_URL]


def test_turn_and_checkpoint_both_check_the_selected_panel(pages):
    html, visits = pages
    html[_URL] = _PAGE
    planner = ResearchPlanner(Answers({"tab": 2}, {"collect": 1}), "local")
    state = nav.ResearchState()

    def visit():
        log = RunLog(lambda: False)
        with research.entry.public_page(_URL, log) as page:
            nav.navigate(page, _URL, _FIRST, planner, state, log)
        return log

    visit()
    html[_URL] = _PAGE.replace("r2", "r9")
    log = visit()
    assert any(e["action"] == "select_tab" and e["resumed"] for e in log.events)
    assert log.model_calls == 0
    html[_URL] = _PAGE.replace("Lima", "Toronto")
    with pytest.raises(ResearchStop, match="checkpoint_source_changed"):
        visit()
    assert visits == [_URL] * 3


def test_never_activates_model_generated_selector_or_fabricated_answer():
    router = Answers({"tab": True}, {"tab": 1, "selector": "#other"}, {"tab": 1, "rows": [4]})
    with pytest.raises(ResearchStop, match="invalid_model_plan"):
        ResearchPlanner(router, "mock").select_tab("East", ["East", "West"], RunLog(lambda: False))
    assert len(router.messages) == 3


@pytest.mark.parametrize(
    "goal",
    [
        _FIRST.replace("切换到", "不要打开"),
        _FIRST.replace("West", "West”或“East"),
        _FIRST.replace("切换到“West”", "切换到West"),
        _FIRST.replace("选项卡", "页签和“East”页签"),
        _FIRST.replace("保留全部列", "只保留一列"),
        _FIRST.replace("数据表", "包含“Count”列的数据表"),
        _RANK.replace("open", "do not open"),
    ],
)
def test_tab_goal_never_falls_through_to_first_table(goal):
    with pytest.raises(ResearchStop):
        requirements(goal)


def test_tab_activation_cannot_fetch_data_or_submit(monkeypatch):
    from playwright.sync_api import Route

    from tests.conftest import requires_chromium

    requires_chromium()
    seen = []
    markup = _PAGE.replace("event.preventDefault();", "event.preventDefault();fetch('/more');")
    original = Route.fulfill

    def fetch(route, **kwargs):
        seen.append(route.request.url)
        return SimpleNamespace(
            status=200, headers={"content-type": "text/html"}, dispose=lambda: None
        )

    def fulfill(route, **kwargs):
        return original(route, status=200, content_type="text/html; charset=utf-8", body=markup)

    monkeypatch.setattr(Route, "fetch", fetch)
    monkeypatch.setattr(Route, "fulfill", fulfill)
    monkeypatch.setattr(nav, "check_url", lambda *args, **kwargs: SimpleNamespace(allow=True))
    result = service(Answers({"tab": 2}, {"collect": 1})).run(_URL, _FIRST)
    assert not result["ok"] and result["reason"] == "tab_requires_network", result
    assert seen == [_URL]
