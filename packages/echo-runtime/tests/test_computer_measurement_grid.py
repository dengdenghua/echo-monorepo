"""Real DOM transposition, printed measurement scales and cold replay."""

from dataclasses import replace

import pytest
from playwright.sync_api import sync_playwright

from runtime.execution.suckers import unit_displays
from runtime.execution.suckers.browser_research import ResearchState
from runtime.execution.suckers.browser_research_dom import visible_headings
from runtime.execution.suckers.browser_verified_task import _launch
from runtime.execution.suckers.research_contract import ResearchStop, validate_findings
from runtime.sensing.gateway._research_answer import _listing
from tests.conftest import requires_chromium
from tests.test_computer_shortlist_evidence import Planner, _run

ASK = "I prefer lakes with greater mean depth. Shortlist 2 lakes. You choose the metric."
FIELD = "Average depth"
BASIS = " (measured at low water)"
OBJECTS = ("Jade", "Pearl", "Ruby", "Indigo")


class Mean(Planner):
    def __init__(self, field):
        super().__init__()
        self.field = field

    def _ask(self, system, data, check, log, **kwargs):
        self.calls += 1
        # No values, identities, or supporting descriptions are needed to
        # choose a property. Keep both field and direction hidden at first.
        assert not any(t in str(data) for t in (*OBJECTS, "240", "787", "omit", "script"))
        if "purpose" in data:
            assert "Average depth" not in str(data)
            return check(dict(measure="Mean depth", order="highest"))
        if "measure" in data:
            return check(dict(entity=["lake"], measure=["mean depth"]))
        if "字段" in data:
            assert (
                self.field in data["字段"] and "feet" not in str(data) and "(ft)" not in str(data)
            )
            return check(dict(column=self.field, sort="max"))
        pytest.fail(repr(data))


@pytest.fixture(scope="module")
def chromium():
    requires_chromium()
    with sync_playwright() as pw, _launch(pw.chromium) as browser:
        yield browser


def chart(*, named=False, separate=False, reverse=False):
    pairs = [("m", ["240", "40", "70", "200"]), ("ft", ["787", "131", "230", "656"])]
    if separate:
        pairs = [("meters", pairs[0][1]), ("feet", pairs[1][1])]
    if reverse:
        pairs.reverse()

    def row(name, unit, values, combined):
        caption = f"<th>{name}</th><td>{unit}</td>" if separate else f"<th>{name} ({unit})</th>"
        cells = "".join(
            f'<td data-label="{label}">{v}</td>' for label, v in zip(names, values, strict=True)
        )
        total = f"<td>{combined}</td>" if separate else ""
        return f"<tr>{caption}{cells}{total}</tr>"

    names = ["Lake " + name if named else name for name in OBJECTS]
    start = "<th>Feature</th><th>Units</th>" if separate else "<th></th>"
    end = "<th>Total</th>" if separate else ""
    heads = "".join(f"<th>{name}</th>" for name in names)
    body = row("Maximum depth", "m", ["250", "410", "115", "253"], "")
    for i, (unit, values) in enumerate(pairs):
        label = ("" if i else FIELD + BASIS) if separate else FIELD
        body += row(label, unit, values, "")
    body += row("Volume", "km³", ["9", "3", "1", "30"], "43")
    labels = "" if named else "<ul>" + "".join(f"<li>Lake {n}: omit</li>" for n in names) + "</ul>"
    return (
        "<title>The lakes</title><main><h1>Lakes</h1><table><thead>"
        f"<tr>{start}{heads}{end}</tr></thead><tbody>{body}</tbody></table>"
        f"<h2>Details</h2>{labels}</main>"
    )


@pytest.mark.parametrize(
    "named,separate,reverse",
    [(False, False, False), (True, False, True), (True, True, True), (False, True, False)],
)
def test_measurements_preserve_both_scales_and_all_objects(chromium, named, separate, reverse):
    html = chart(named=named, separate=separate, reverse=reverse)
    field = FIELD + (BASIS + " (meters)" if separate else " (m)")
    planner = Mean(field)
    state = ResearchState()
    rows = _run(chromium, html, state, planner, ASK)
    assert state.plan.rank_column == field
    assert state.plan.shortlist_notes == ("dual_units", "measurement_columns")
    assert state.plan.shortlist_basis[0] == 4
    assert [r.name for r in rows] == [("Lake " if named else "") + k for k in ("Jade", "Indigo")]
    assert [dict(r.fields)[field] for r in rows] == ["240", "200"]
    assert "每列一个对象" in _listing(rows, state.plan, True)
    assert "one row per object" in _listing(rows, state.plan, False)
    validate_findings(state.plan, rows)
    for notes in (("measurement_columns",), ("dual_units",), ()):
        with pytest.raises(ResearchStop, match="evidence_mismatch"):
            validate_findings(replace(state.plan, shortlist_notes=notes), rows)
    before = planner.calls
    assert _run(chromium, html, state, planner, ASK) == rows
    assert before == planner.calls


@pytest.mark.parametrize(
    "old,new",
    [
        (">43<", ">44<"),
        (">40<", ">39<"),
        (">3<", ">33<"),
        ("Lake Pearl:", "Sea Pearl:"),
        ("Feature", "Property"),
        ("Units", "Unit"),
        (">Total<", ">Region<"),
        ("meters", "metres"),
        ("low water", "high water"),
    ],
)
def test_list_axes_omitted_columns_and_excluded_cells_are_bound(chromium, old, new):
    html = chart(separate=True)
    assert old in html
    planner = Mean(FIELD + BASIS + " (meters)")
    state = ResearchState()
    _run(chromium, html, state, planner, ASK)
    calls = planner.calls
    with pytest.raises(ResearchStop, match="checkpoint_source_changed"):
        _run(chromium, html.replace(old, new), state, planner, ASK)
    assert planner.calls == calls


@pytest.mark.parametrize(
    "old,new",
    [
        (">131<", ">171<"),
        (">131<", ">131 ft<"),
        (">131<", "><"),
        (">40<", ">41<"),
        (">131<", ">-131<"),
    ],
)
def test_unselected_object_can_veto_dual_measurements(chromium, old, new):
    html = chart()
    assert html.count(old) == 1
    with pytest.raises(ResearchStop, match="inconsistent_unit_displays"):
        _run(chromium, html.replace(old, new), ResearchState(), Mean(FIELD + " (m)"), ASK)


def test_only_unambiguous_passive_matrices_are_eligible(chromium):
    regular = chart()
    split = chart(separate=True)
    with chromium.new_context(offline=True, service_workers="block") as browser:
        page = browser.new_page()
        page.set_content(regular)
        assert visible_headings(page)[0][0]["columns"] == ["", *OBJECTS]
        page._echo_shortlist = True
        assert visible_headings(page)[0][0]["measurement_columns"] == list(OBJECTS)
        for old, new in [
            ("<ul>", "<ul hidden>"),
            ("Lake Ruby", "Pond Ruby"),
            ("Lake Ruby", "Lake Indigo"),
            ("<ul>", "<aside><ul>"),
            ("<li>Lake Pearl", "<li style='opacity:0'>Lake Pearl"),
            ("<li>Lake Ruby", "<li onclick='return true'>Lake Ruby"),
            ("<th>Jade", "<th colspan=2>Jade"),
            ("Jade", "Total"),
            ("<th>Ruby", "<th hidden>Ruby"),
            ("<table>", "<table aria-rowcount=99>"),
            ("<tbody>", "<tbody contenteditable>"),
            ("<td data-label", "<td tabindex=1 data-label"),
            ('data-label="Pearl"', 'data-label="Jade"'),
            (">40<", "><sub>40</sub><"),
            (">70<", "><button>70</button><"),
            ("<th>Average depth (ft)", "<th>Average depth (m)"),
            ("<th></th>", "<th>Country</th>"),
        ]:
            assert old in regular
            page.set_content(regular.replace(old, new))
            assert all("measurement_columns" not in t for t in visible_headings(page)[0]), old
        for old, new in [
            ("feet", "knots"),
            ("meters", "feet"),
            ("<th>Maximum depth</th>", "<th></th>"),
        ]:
            page.set_content(split.replace(old, new))
            assert all("measurement_columns" not in t for t in visible_headings(page)[0]), old


@pytest.mark.parametrize(
    "a,b",
    [
        ("Mean depth (ft)", "Maximum depth (m)"),
        ("Mean length (m)", "Mean depth (ft)"),
        ("Average speed (m)", "Average speed (ft)"),
        ("Mean depth (measured at low water) (ft)", "Mean depth (m)"),
        ("Average depth (meters)", "Mean depth (feet)"),
        ("Average height (on weekends) (ft)", "Average height (on weekends) (m)"),
        ("Mean depth (ft)", "Mean depth (km)"),
    ],
)
def test_measurement_names_scales_and_qualifications_must_match(a, b):
    assert not unit_displays.choices([a, b], "greater mean depth", "Mean depth")


WATER = "I prefer lakes that hold more water. Shortlist 2 lakes. You choose the metric."


class Volume(Planner):
    def _ask(self, system, data, check, log, **kwargs):
        self.calls += 1
        if "purpose" in data:
            return check(dict(measure="Capacity", order="highest"))
        if "measure" in data:
            return check(dict(entity=["lake"], measure=["capacity", "volume"]))
        if "字段" in data:
            assert "Volume (km³)" in data["字段"] and "Volume (cu mi)" not in data["字段"]
            return check(dict(column="Volume (km³)", sort="max"))
        pytest.fail(repr(data))


@pytest.mark.parametrize(
    "language,order",
    [
        ("我想找蓄水量更大的湖", "highest"),
        ("我想找储水量更小的湖", "lowest"),
        ("I want lakes that hold more water", "highest"),
        ("I prefer lakes with a smaller water volume", "lowest"),
    ],
)
def test_water_preference_requires_a_non_derived_volume(language, order):
    from runtime.execution.misc.purpose_quantities import matches_amount, matches_proposal

    opposite = "lowest" if order == "highest" else "highest"
    for proposal in ("Capacity", "Water volume", "Storage volume", "容量"):
        assert matches_proposal(language, proposal, order)
        assert not matches_proposal(language, proposal, opposite)
    for label in (
        "Depth",
        "Area",
        "Flow rate",
        "Passenger capacity",
        "Water level",
        "Land area",
        "Rainfall",
        "Height",
    ):
        assert not matches_proposal(language, label, order)
    for label in (
        "Volume km³",
        "Volume (cu mi)",
        "Water volume (m3)",
        "库容（立方米）",
        "Capacity (cubic feet)",
    ):
        assert matches_amount(language, label, order)
        assert not matches_amount(language, label, opposite)
    for label in (
        "Capacity",
        "Volume",
        "Depth (m)",
        "Volume (m²)",
        "Change in volume (km³)",
        "Annual volume (km³)",
        "Volume (m³/s)",
        "Discharge (m³)",
        "Storage (GB)",
        "Area (km³)",
    ):
        assert not matches_amount(language, label, order)


@pytest.mark.parametrize(
    "preference",
    [
        "I do not want lakes that hold more water",
        "I want lakes that store more water per year",
        "我想找最大蓄水量更大的湖",
        "我不想找储水量更大的湖",
        "我想找储水量更大、面积更小的湖",
    ],
)
def test_no_volume_ranking_for_contradictory_or_derived_phrases(preference):
    from runtime.execution.misc.purpose_quantities import matches_amount, matches_proposal

    for order in ("highest", "lowest"):
        assert not matches_proposal(preference, "Volume", order)
        assert not matches_amount(preference, "Volume (km³)", order)


def test_a_different_goal_changes_the_selected_row_and_order(chromium):
    source = chart()
    by_depth = _run(chromium, source, ResearchState(), Mean(FIELD + " (m)"), ASK)
    state = ResearchState()
    by_volume = _run(chromium, source, state, Volume(), WATER)
    assert state.plan.rank_column == "Volume (km³)"
    assert state.plan.shortlist_notes == ("measurement_columns",)
    assert [r.name for r in by_volume] == ["Indigo", "Jade"]
    assert [r.name for r in by_depth] == ["Jade", "Indigo"]
    validate_findings(state.plan, by_volume)
    with pytest.raises(ResearchStop, match="non_numeric_column"):
        _run(chromium, source.replace(">1<", ">1 m³<"), ResearchState(), Volume(), WATER)
    conflict = "<tr><th>Storage volume (km³)</th><td>9</td><td>8</td><td>7</td><td>6</td></tr>"
    with pytest.raises(ResearchStop, match="shortlist_criterion_unclear"):
        _run(
            chromium,
            source.replace("</tbody>", conflict + "</tbody>"),
            ResearchState(),
            Volume(),
            WATER,
        )


def test_cubic_units_use_cubed_conversion_and_recheck_ties(chromium):
    # Values are independently rounded in the source. Squared or linear
    # conversion factors would fail every row.
    peer = "<tr><th>Volume (cu mi)</th><td>2.16</td><td>0.72</td><td>0.24</td><td>7.20</td></tr>"
    html = chart().replace("</tbody>", peer + "</tbody>")
    state = ResearchState()
    rows = _run(chromium, html, state, Volume(), WATER)
    assert state.plan.shortlist_notes == ("dual_units", "measurement_columns")
    assert [dict(r.fields)["Volume (cu mi)"] for r in rows] == ["7.20", "2.16"]
    with pytest.raises(ResearchStop, match="inconsistent_unit_displays"):
        _run(chromium, html.replace(">0.24<", ">0.60<"), ResearchState(), Volume(), WATER)
    # Both intervals around a displayed 3 overlap 0.71 and 0.72.
    # Treat the mismatch between a tie and strict order as a conflict.
    with pytest.raises(ResearchStop, match="inconsistent_unit_displays"):
        _run(
            chromium,
            html.replace(">1<", ">3<").replace(">0.24<", ">0.71<"),
            ResearchState(),
            Volume(),
            WATER,
        )
