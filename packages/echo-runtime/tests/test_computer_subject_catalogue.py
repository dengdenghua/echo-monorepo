"""The row noun of a product catalogue needs independent, visible evidence."""

from decimal import Decimal

import pytest
from playwright.sync_api import sync_playwright

from runtime.execution.misc.shortlist_intent import Shortlist
from runtime.execution.suckers.browser_research_dom import visible_headings
from runtime.execution.suckers.browser_research_metrics import MetricSearch, _variants
from runtime.execution.suckers.browser_research_model import ResearchPlanner
from runtime.execution.suckers.browser_verified_task import _launch
from runtime.execution.suckers.research_contract import Finding, ResearchStop, RunLog, numeric_rows
from runtime.execution.suckers.research_predicates import proposal_value, ranking_value
from runtime.execution.suckers.research_shortlist import _body_fields, _subject
from runtime.execution.suckers.research_shortlist import _select as select_measure
from runtime.execution.suckers.shortlist_catalogue import family_in_scope
from runtime.execution.suckers.shortlist_cells import qualifications
from tests.conftest import requires_chromium
from tests.test_computer_research import Answers


def _table(**updates):
    return {
        "columns": ["MODEL", "ZOOM", "WEIGHT (G)", "WIDTH (MM)"],
        "page_title": "Small telescopes compared · Catalogue",
        "caption": "Small telescopes · spec comparison",
        "section": "Small telescopes",
        "product_keys": [19, 19],
        **updates,
    }


def _select(table, *answers, entity="telescopes", aliases=()):
    request = Shortlist("I want less weight to carry", entity, 3).propose(
        {"measure": "Weight", "order": "lowest"}
    )
    search = MetricSearch(request, frozenset([entity, *aliases]), frozenset(["weight"]))
    return _subject(
        search,
        [table],
        table["page_title"],
        ResearchPlanner(Answers(*answers), "unit"),
        RunLog(lambda: False),
    )


def test_product_menu_with_reference_separates_names_from_category_and_keeps_codes():
    from runtime.execution.suckers.research_shortlist import _identify_subject

    req = Shortlist("我希望携带更轻", "键盘", 3).propose({"measure": "Weight", "order": "lowest"})
    columns = ["MODEL", "WEIGHT (G)", "REF", "HEIGHT (MM)", "LENGTH (MM)", "WIDTH (MM)"]

    class Check:
        def __init__(self, out):
            self.out = out
            self.calls = 0

        def _ask(self, prompt, fields, validate, log, **kwargs):
            self.calls += 1
            assert fields == {"choices": sorted(s.lower() for s in columns)}
            return validate(self.out)

    for turn in range(len(columns)):
        planner = Check({"label": "model"})
        menu = columns[turn:] + columns[:turn]
        assert _identify_subject(req, menu, planner, RunLog(lambda: False), product=True) == "MODEL"
        assert planner.calls == 1
    with pytest.raises(ResearchStop, match="shortlist_criterion_unclear"):
        _identify_subject(req, columns, Check({"stop": True}), RunLog(lambda: False), product=True)
    for reply in ({"label": "ref"}, {"label": "weight (g)"}):
        with pytest.raises(ResearchStop, match="shortlist_criterion_unclear"):
            _select(_table(columns=columns), reply)
    with pytest.raises(ResearchStop, match="shortlist_criterion_unclear"):
        _identify_subject(req, columns + ["Model"], Check({}), RunLog(lambda: False), product=True)


def test_specific_identifier_needs_the_model_and_the_scope():
    assert _select(_table(), {"label": "model"})[0] == "MODEL"
    with pytest.raises(ResearchStop, match="shortlist_criterion_unclear"):
        _select(_table(), {"label": "zoom"})
    assert _variants("wireless mice") == {"wireless mouse", "wireless mice"}
    assert _variants("mice sensors").isdisjoint(_variants("mouse"))
    assert _variants("mouse") == _variants("mice")


@pytest.mark.parametrize(
    "updates",
    [
        {"caption": "Camera bags"},
        {"page_title": "Small telescopes and binoculars compared · Catalogue"},
        {"section": "Small telescopes and binoculars"},
        {"section": "Small telescopes for sale"},
        {"section": "Small telescopes accessories"},
        {"section": "Small telescopes", "page_title": "Rankings | Small telescopes compared"},
        {"section": "", "caption": ""},
        {"caption": "Small telescopes or mounts"},
        {"columns": ["Model", "Product Category", "Weight (g)"]},
        {"columns": ["Model", "Model Number", "Weight (g)"]},
        {"columns": ["Model", "Brand", "Weight (g)"]},
        {"columns": ["Model", "Weight", "Price"]},
        {"columns": ["Model", "Weight (g)", "weight (g)"]},
        {"columns": ["MODEL", "Class", "Length (mm)"]},
    ],
)
def test_alias_cannot_bypass_conflicting_scope_or_missing_measurements(updates):
    table = _table(**updates)
    assert not family_in_scope(table, "telescopes")
    assert not _select(table, aliases=("model",))


def test_size_listing_requires_an_independent_translation_and_exact_count():
    table = _table(
        section="Boot Size Database for Young Hikers",
        caption="",
        page_title="Boot Size Database: 19 Hiking Boots by Weight & Length | Test",
    )
    forward = {"terms": ["Boot"]}
    reverse = {"terms": ["靴子"]}
    assert (
        _select(table, forward, reverse, {"label": "model"}, entity="靴子", aliases=("boot",))[0]
        == "MODEL"
    )
    assert family_in_scope(table, "boots")
    assert not family_in_scope(
        {**table, "page_title": table["page_title"].replace("Boots", "Packs")}, "boots"
    )
    with pytest.raises(ResearchStop, match="table_rows_incomplete"):
        family_in_scope({**table, "product_keys": [10, 10]}, "boots")
    # Translation disagreement must not authorize Model through an alias.
    assert not _select(
        table,
        forward,
        {"terms": ["鞋带"]},
        forward,
        {"label": "model"},
        {"terms": ["型号"]},
        entity="靴子",
        aliases=("boot", "model"),
    )


def test_masthead_needs_a_literal_product_feature_too():
    table = _table(
        section="Helmet Finder",
        caption="",
        page_title="Helmet size chart | Test",
        columns=["Product name", "Helmet shape", "Width (mm)", "Height (mm)"],
    )
    assert family_in_scope(table, "helmets")
    assert _select(table, {"label": "Product name"}, entity="helmets")[0] == "Product name"
    for changed in [
        {"columns": ["Product name", "Bicycle shape", "Width (mm)", "Height (mm)"]},
        {"columns": ["Product name", "Helmet shape", "Width (mm)"]},
        {"page_title": "Helmet pads size chart"},
        {"section": "Bicycle finder"},
    ]:
        assert not family_in_scope({**table, **changed}, "helmets")


@pytest.mark.parametrize(
    "purpose,expected,sort",
    [
        ("I prefer a shorter body", "Length (mm)", "min"),
        ("I prefer a narrower body", "Width (mm)", "min"),
        ("我更喜欢车身更高的", "Height (mm)", "max"),
        ("I prefer a longer hull", "Length (mm)", "max"),
    ],
)
def test_model_sees_the_same_physical_axes_without_cables_or_blind_answer(purpose, expected, sort):
    brief = Shortlist(purpose, "vehicles", 2)
    names = ["Length (mm)", "Width (mm)", "Height (mm)"]
    menu = [
        "Payload",
        "Cable length",
        "Weight (g)",
        names[2],
        "Seat height",
        names[0],
        names[1],
        "Lens width",
    ]
    assert _body_fields(brief, menu) == names
    assert _body_fields(brief, list(reversed(menu))) == names
    llm = ResearchPlanner(Answers({"column": expected, "sort": sort}), "unit")
    assert select_measure(brief, menu, llm, RunLog(lambda: False)) == (
        expected,
        "lowest" if sort == "min" else "highest",
    )
    with pytest.raises(ResearchStop, match="shortlist_criterion_unclear"):
        _body_fields(brief, [n for n in menu if n != expected])
    with pytest.raises(ResearchStop, match="shortlist_criterion_unclear"):
        _body_fields(brief, menu + ["Overall " + expected])
    with pytest.raises(ResearchStop, match="shortlist_criterion_unclear"):
        select_measure(
            brief, menu, ResearchPlanner(Answers({"stop": True}), "unit"), RunLog(lambda: False)
        )


def test_unit_omission_needs_a_fresh_unambiguous_choice():
    menu = ["Length (cm)", "Width (cm)", "Height (cm)", "Seat height"]
    brief = Shortlist("I prefer a lower body", "vehicles", 3)

    def run(labels):
        replies = Answers(*[{"column": "Height", "sort": "min"}] * 3)
        log = RunLog(lambda: False)
        selected = select_measure(brief, labels, ResearchPlanner(replies, "unit"), log)
        return selected, log.model_calls

    assert run(menu) == (("Height (cm)", "lowest"), 2)
    with pytest.raises(ResearchStop, match="invalid_model_plan"):
        run(["Width (mm)", "Height (cm)"])


def test_visible_model_count_includes_ineligible_rows_and_leaks_no_names():
    requires_chromium()
    html = """<title>Compact speakers compared</title><article><h1>Compact speakers</h1>
        <table><caption>Compact speakers · spec comparison</caption>
        <thead><tr><th>Model</th><th>Output</th><th>Weight (g)</th></tr></thead><tbody>
        <tr><td>North</td><td>11</td><td>584</td></tr>
        <tr><td>South</td><td>21</td><td>901</td></tr>
        <tr><td>East</td><td>12</td><td>1140</td></tr></tbody></table></article>"""
    with sync_playwright() as pw, _launch(pw.chromium) as browser:
        page = browser.new_page()
        page._echo_shortlist = True

        def observe(source):
            page.set_content(source)
            catalog, _ = visible_headings(page)
            assert len(catalog) == 1
            return catalog[0]

        data = observe(html)
        assert data["product_keys"] == [3, 3]
        assert all(name not in str(data) for name in ["North", "South", "1140", "584"])
        assert family_in_scope(data, "speakers")
        with pytest.raises(ResearchStop, match="product_model_repeated"):
            family_in_scope(observe(html.replace("East", "ＮＯＲＴＨ")), "speakers")
        for bad in [
            "<td hidden>East",
            "<td aria-hidden='true'>East",
            "<td>—",
            "<td>N/A",
            "<td><input>East",
        ]:
            with pytest.raises(ResearchStop, match="table_rows_incomplete"):
                family_in_scope(observe(html.replace("<td>East", bad)), "speakers")


def _rows(*values, col="Weight (manufacturer)"):
    return [
        Finding("Product", f"item{i}", "", "https://example.org", fields=((col, v),))
        for i, v in enumerate(values)
    ]


def test_carry_weight_preserves_both_displays_and_uses_original_grams():
    col = "Weight (manufacturer)"
    rows = _rows("83 g (2.9 oz)", "74 g (2.6 oz)", "73 g (2.6 oz)")
    assert [v for v, _ in numeric_rows(rows, col, indicative=True)] == [83, 74, 73]
    assert qualifications(col, rows) == ("inline_mass",)
    assert proposal_value("32.5 g (1.15 oz)", "Mass") == (Decimal("32.5"), "g (oz)")
    assert rows[-1].fields[0][1] == "73 g (2.6 oz)"
    with pytest.raises(ValueError):
        ranking_value(rows[0].fields[0][1], col)
    with pytest.raises(ResearchStop, match="mixed_numeric_units"):
        numeric_rows(_rows("83 g (2.9 oz)", "73"), col, indicative=True)


@pytest.mark.parametrize(
    "bad",
    [
        "10 g (0.0 oz)",
        "83 g (2.93 oZ)",
        "83 g (2.8 oz)",
        "83 g (2.90 oz)",
        "83 g (1 oz)",
        "83 g (2.9 oz) *",
        "~83 g (2.9 oz)",
        "83g (2.9 oz)",
        "83 kg (2.9 oz)",
        "83 g (2.9 fl oz)",
        "83 g (2.9 oz) + case",
        "83 g to 85 g (2.9 oz)",
    ],
)
def test_bad_secondary_number_may_not_disappear_below_the_cutoff(bad):
    with pytest.raises(ResearchStop, match="non_numeric_column|mixed_numeric_units"):
        numeric_rows(_rows("73 g (2.6 oz)", bad), "Weight (manufacturer)", indicative=True)


@pytest.mark.parametrize(
    "field",
    ["Max load", "Weight capacity", "Weight (kg)", "Package size", "Volume", "Weight of cable"],
)
def test_mass_requires_the_complete_property(field):
    with pytest.raises(ValueError):
        proposal_value("83 g (2.9 oz)", field)
