"""Visible signals for joint column lookups. No live sites or external fixtures."""

from __future__ import annotations

import json

import pytest

from runtime.evals._research_table_view import column_summary, reveal_column_table
from runtime.execution.suckers import browser_research as nav
from runtime.execution.suckers.browser_research_dom import observe
from runtime.execution.suckers.browser_research_model import ResearchPlanner
from runtime.execution.suckers.browser_research_reference import only_calculators
from runtime.execution.suckers.research_contract import RunLog
from tests import test_computer_research as research
from tests.test_computer_details import _COLLECT, _FIRST, _OPEN, _PICK
from tests.test_computer_joint_lookup import EN, grid
from tests.test_computer_paged_tables import _PICK as _ROWS
from tests.test_computer_research import _URL, Answers, service

pages = research.pages

_CARD = (
    '<a href="data"><h3>County records</h3>'
    "<p>Browse the ZIP and county seat for each place.</p></a>"
)
_ALIAS = '<a href="data">County Records</a>'
_SITE = EN.replace("Size (mm)", "ZIP")


def test_exact_same_address_card_and_plain_navigation_preserve_selected_spelling(pages):
    html, visits = pages
    html[_URL] = _ALIAS + _CARD
    html[_URL + "data"] = grid().replace("Size (mm)", "ZIP")
    model = Answers({"visit": True}, {"table": 1}, _ROWS)
    result = service(model).run(_URL, _SITE)
    assert result["ok"] and visits == [_URL, _URL + "data"], result
    assert json.loads(model.messages[0])["links"] == ["County records"]
    assert "county seat" not in str(model.messages)


def test_changed_alias_invalidates_card_evidence_and_conflicting_addresses_stay_distinct(pages):
    with research.entry.public_page(_URL, RunLog(lambda: False)) as page:
        page._echo_directory_column = ("Object", "ZIP")

        def view(alias, card=_CARD):
            page.set_content(f'<base href="{_URL}">' + card + alias)
            return observe(page)

        data = view(_ALIAS)
        assert data.links == (("County records", _URL + "data"),)
        assert len(data.directory_cues) == 1
        for alias in ("", _ALIAS.replace("County", "COUNTY")):
            assert view(alias).directory_cues != data.directory_cues
        for other in (
            _ALIAS.replace("data", "other"),
            _ALIAS + _ALIAS,
            _CARD.replace("County records", "County Records").replace("ZIP", "Score"),
            _ALIAS.replace("County Records", "County records"),
        ):
            assert len(view(other).links) >= 2
        page._echo_directory_column = ("County records", "ZIP")
        assert len(view(_ALIAS).links) == 2
        page._echo_directory_column = ("Object", "ZIP")
        assert not view(_ALIAS, _CARD.replace("Browse", "Upload")).links


def test_field_named_calculator_is_not_the_only_choice_when_reference_tables_exist(pages):
    html, visits = pages
    html[_URL] = (
        '<a href="one">Wave speed calculator (mass, width)</a>'
        '<a href="all">Reference tables</a><a href="all">Reference tables 32</a>'
        + "".join(f'<a href="story{i}">Research article {i}</a>' for i in range(53))
    )
    html[_URL + "all"] = (
        '<a href="two"><span>REFERENCE TABLE</span><strong>Speed of sound</strong>'
        "<span>A list of solids and gases and their measured wave speed at several temperatures.</span></a>"
        '<a href="other"><span>Reference table</span><strong>Atmospheric pressure</strong>'
        "<span>A list of standard units for calibrating equipment in an atmospheric laboratory.</span></a>"
    )
    html[_URL + "two"] = grid().replace("Size (mm)", "Wave speed")
    model = Answers({"visit": True}, {"link": "Speed of sound"}, {"table": 1}, _ROWS)
    result = service(model).run(_URL, EN.replace("Size (mm)", "Wave speed"))
    assert result["ok"] and visits == [_URL, _URL + "all", _URL + "two"], result
    assert json.loads(model.messages[0]) == {"title": "Reference tables"}
    assert "calibrating" not in str(model.messages)
    assert only_calculators(["Wave speed calculator (mass, width)", "厚度计算器"])
    assert not only_calculators(["Wave speed calculator", "Wave speed chart"])
    assert not only_calculators(["Altitude calculator and lookup tables"])
    assert not only_calculators([])


def _status(title="Concert reference", show="Show", hide="Hide"):
    return (
        "<style>details:not([open]) .open, details[open] .closed{display:none}</style>"
        + _OPEN.replace(
            "Season results",
            f'<h2 id="heading">{title}</h2><span class="badge">'
            f'<span class="closed">{show}</span><span class="open">{hide}</span></span>',
        )
    )


@pytest.mark.parametrize("show,hide", [("Show", "Hide"), ("展开", "收起")])
def test_same_heading_and_nodes_with_a_separate_state_label_support_replay(pages, show, hide):
    html, visits = pages
    html[_URL] = _status(show=show, hide=hide)
    model = Answers(_PICK, _COLLECT)
    planner = ResearchPlanner(model, "unit-model")
    state = nav.ResearchState()
    for _ in range(2):
        log = RunLog(lambda: False)
        with research.entry.public_page(_URL, log) as page:
            result = nav.navigate(page, _URL, _FIRST, planner, state, log)
            assert [r.name for r in result] == ["Oslo", "Vienna"]
            assert page._echo_discovered_tab.label == "Concert reference"
    assert log.model_calls == 0 and visits == [_URL, _URL]
    from runtime.execution.suckers.research_contract import fingerprint

    (expansion,) = [e for e in log.events if e["action"] == "open_details"]
    assert expansion["resume"] is True
    assert expansion["disclosure_id"] == fingerprint([_URL, "Concert reference"])[:12]
    assert "Concert reference" not in str(expansion) and _URL not in str(expansion)


@pytest.mark.parametrize(
    "change",
    [
        "document.querySelector('h2').textContent='Another reference'",
        "document.querySelector('.open').textContent='Submit'",
        "const t=document.querySelector('table');t.replaceWith(t.cloneNode(true))",
        "const t=document.querySelector('summary');t.replaceWith(t.cloneNode(true))",
        "const t=document.querySelector('.badge');t.replaceWith(t.cloneNode(true))",
    ],
)
def test_status_change_does_not_authorize_a_replacement_node_or_different_title(pages, change):
    html, visits = pages
    html[_URL] = (
        _status()
        + "<script>document.querySelector('summary').addEventListener('click',()=>{"
        + change
        + "});</script>"
    )
    model = Answers()
    result = service(model).run(_URL, _FIRST)
    assert result["reason"] == "tab_target_changed" and not result["ok"]
    assert visits == [_URL] and not model.messages


def test_two_uses_in_a_description_still_require_an_explicit_yes(pages):
    from runtime.execution.suckers.browser_research_reference import repeated_field

    item = "Group conversion from energy levels to signal bands and from bands to values"
    labels = ["Directory", "About", item]
    assert repeated_field(labels, ("Bands", "Meaning")) == item
    for extra in ["Other bands", "Meaning of columns"]:
        assert not repeated_field([*labels, extra], ("Bands", "Meaning"))
    assert not repeated_field(labels, ("Band", "Target"))
    assert not repeated_field(["First", "Second", "Two types of bands"], ("Bands", "Meaning"))
    html, visits = pages
    html[_URL] = "".join(f'<a href="test{i}">{label}</a>' for i, label in enumerate(labels))
    model = Answers({"visit": False})
    result = service(model).run(_URL, EN.replace("Object", "Bands").replace("Size (mm)", "Meaning"))
    assert not result["ok"] and result["reason"] == "no_grounded_action"
    assert visits == [_URL] and json.loads(model.messages[0])["links"] == [item]


def test_single_table_index_requires_positive_vote_and_never_offers_an_address(pages):
    html, visits = pages
    html[_URL] = '<a href="ref">Reference tables</a>'
    model = Answers({"visit": False})
    outcome = service(model).run(_URL, EN)
    assert not outcome["ok"] and visits == [_URL] and outcome["reason"] == "no_grounded_action"
    assert json.loads(model.messages[0]) == {"title": "Reference tables"}


def test_reference_choice_needs_one_data_title_with_only_explanatory_neighbors():
    from runtime.execution.suckers import browser_research_reference as ref

    labels = ["Theory & formulas", "Navigation reference"]
    assert ref.reference_and_notes(labels)
    assert not ref.reference_and_notes([*labels, "Historical chart"])
    assert not ref.reference_and_notes([*labels, "Measurements"])
    assert not ref.reference_and_notes(["Read me", "About"])
    for ballot in (labels, labels[::-1]):
        answers = Answers({"category": "Navigation reference"})
        planner = ResearchPlanner(answers, "unit")
        assert (
            planner.explore_tab(("Boundary", "Region"), ballot, RunLog(lambda: False))
            == "Navigation reference"
        )
        assert json.loads(answers.messages[0]) == {"titles": ballot}


def test_explanatory_and_reference_tables_are_both_visible_for_unique_grading(pages):
    from runtime.evals._research_grade import _reference_table
    from runtime.evals._research_table_view import reveal_column_group
    from tests.test_computer_reference_views import _EXPECTED, _TABLE
    from tests.test_computer_tab_discovery import _TABLE as _ORIGINAL

    with research.entry.public_page(_URL, RunLog(lambda: False)) as page:
        page.context.set_offline(True)
        rows = _status("Definitions and examples").replace(_ORIGINAL, _TABLE)
        other = _status().replace(_ORIGINAL, _TABLE.replace("编号", "Code"))

        def grade():
            item = column_summary(page, ("编号", "网眼 μm"))
            assert item
            reveal_column_group(page, item)
            return _reference_table(page, 2, required_heading="编号", other_heading="网眼 μm")

        for source in (rows + other, other + rows):
            page.set_content(source)
            assert grade() == _EXPECTED
            assert page.locator("details[open] table:visible").count() == 2
        page.set_content(rows + other.replace("Code", "编号"))
        with pytest.raises(ValueError, match="reference_column_not_unique"):
            grade()
        # A click must not rebind the reader to a different second table.
        page.set_content(
            rows
            + other
            + """<script>
            document.querySelectorAll('summary')[1].addEventListener('click',()=>{
                 const t=document.querySelector('table');t.replaceWith(t.cloneNode(true));
            });
        </script>"""
        )
        with pytest.raises(ValueError, match="reference_disclosure_ambiguous"):
            grade()
        assert page.locator("details[open]").count() == 1
        page.set_content(rows.replace("Definitions and examples", "Export now") + other)
        with pytest.raises(ValueError, match="reference_column_not_unique"):
            grade()
        assert page.locator("details[open]").count() == 1


def test_independent_reader_rejects_conflicting_or_changed_reference_panels(pages):
    with research.entry.public_page(_URL, RunLog(lambda: False)) as page:
        page.context.set_offline(True)
        page.set_content(_status())
        cols = ("Cities", "Wins")
        option = column_summary(page, cols)
        assert option
        reveal_column_table(page, option)
        assert page.locator("details[open] table:visible").count() == 1
        page.set_content(_status() + _status("Other reference"))
        with pytest.raises(ValueError, match="reference_disclosure_ambiguous"):
            column_summary(page, cols)
        page.set_content(_status(hide="Changed"))
        option = column_summary(page, cols)
        assert option
        with pytest.raises(ValueError, match="reference_rows_not_revealed"):
            reveal_column_table(page, option)
        page.set_content(_status().replace("<h2", "<h2 onclick='void 0'"))
        option = column_summary(page, cols)
        assert option
        with pytest.raises(ValueError, match="reference_disclosure_ambiguous"):
            reveal_column_table(page, option)
        assert page.locator("details[open]").count() == 0
