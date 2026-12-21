"""Unknown public-table layouts, served from a local fixture without site rules."""

from __future__ import annotations

import pytest

from runtime.evals._research_grade import _digest, _reference_table
from runtime.execution.suckers.browser_research_dom import observe, table_options
from runtime.execution.suckers.research_contract import ResearchStop, RunLog
from tests import test_computer_research as research
from tests.test_computer_research import (
    _ENTRY_TABLE,
    _ENTRY_TEXT,
    _URL,
    Answers,
    entry,
    service,
)

pages = research.pages

_ROWS = (
    "<tbody><tr><td>West</td><td></td><td>019</td></tr>"
    "<tr><td></td><td>North</td><td>003</td></tr></tbody>"
)
_META = (
    "<table><tr><td>Published:</td><td>4 Apr 2012</td></tr>"
    '<tr><td>Source</td><td><a href="/about">Editorial desk</a></td></tr></table>'
)
_GROUP = "<table><thead><tr><th colspan=2>Zone</th><th>Code</th></tr></thead>" + _ROWS + "</table>"
_TITLE = (
    "<table><thead><tr><td colspan=3>Observations 2001</td></tr>"
    "<tr><td>Zone</td><td>Area</td><td>Code</td></tr></thead>" + _ROWS + "</table>"
)


@pytest.mark.parametrize("kind", ["table", "aria"])
def test_workbook_width_preserves_far_right_and_never_clips_columns(pages, kind):
    from runtime.execution.suckers.research_contract import table_row

    with entry.public_page(_URL, RunLog(lambda: False)) as page:
        for width in (17, 23, 24):
            labels = [f"C{i}" for i in range(width)]
            values = ["007", ""] + [str(i) for i in range(2, width)]
            if kind == "table":
                heads = "".join(f"<th>{s}</th>" for s in labels)
                cells = "".join(f"<td>{s}</td>" for s in values)
                doc = (
                    f"<table><thead><tr>{heads}</tr></thead><tbody><tr>{cells}</tr></tbody></table>"
                )
            else:
                heads = "".join(f"<span role=columnheader>{s}</span>" for s in labels)
                cells = "".join(f"<span role=cell>{s}</span>" for s in values)
                doc = (
                    f"<div role=table><div role=row>{heads}</div><div role=row>{cells}</div></div>"
                )
            page.set_content(doc)
            view = observe(page, "entry")
            if width == 24:
                assert not view.cells and not view.columns
                with pytest.raises(ResearchStop, match="invalid_table_shape"):
                    table_row("Data", labels, values, _URL)
            else:
                assert view.cells == (tuple(values),) and view.columns == tuple(labels)
                assert table_row("Data", labels, values, _URL).fields == tuple(
                    zip(labels, values, strict=True)
                )


def test_column_grade_uses_only_the_unique_named_visible_table(pages):
    from runtime.evals._research_grade import PUBLIC_COLUMN_ROUTES, _answer

    case = PUBLIC_COLUMN_ROUTES[0]
    label = case.pages[0][0]
    info = _META.replace("Published:", label)
    table = _TITLE.replace("Area", label).replace(
        "</tbody>", "<tr><td>A</td><td>B</td><td>4</td></tr></tbody>"
    )
    expected = [
        (_digest(list(zip(("Zone", label, "Code"), row, strict=True))), "", "")
        for row in (("West", "", "019"), ("", "North", "003"), ("A", "B", "4"))
    ]
    with entry.public_page(_URL, RunLog(lambda: False)) as page:
        page.set_content(info + table + f"<div hidden>{table}</div>")
        assert _answer(page, case) == expected
        for bad in (
            info,
            table + table,
            table.replace("Zone", label),
            table.replace(label, label + "s"),
        ):
            page.set_content(bad)
            with pytest.raises(ValueError, match="reference_column_not_unique"):
                _answer(page, case)


def test_joint_reference_needs_both_headings_in_one_visible_table(pages):
    from runtime.evals._research_grade import PUBLIC_COLUMN_ROUTES, _answer

    case = next(c for c in PUBLIC_COLUMN_ROUTES if c.key == "joint_planets")
    assert case.required_columns == ("Planet", "Diameter (miles)")
    table = (
        _TITLE.replace("Area", "Diameter (miles)")
        .replace("Zone", "Planet")
        .replace("</tbody>", "<tr><td>A</td><td>B</td><td>4</td></tr></tbody>")
    )
    other = table.replace("Planet", "Star")
    single = table.replace("Diameter (miles)", "Radius")
    expected = [
        (_digest(list(zip(("Planet", "Diameter (miles)", "Code"), row, strict=True))), "", "")
        for row in (("West", "", "019"), ("", "North", "003"), ("A", "B", "4"))
    ]
    with entry.public_page(_URL, RunLog(lambda: False)) as page:
        page.set_content(other + single + table + f"<section hidden>{table}</section>")
        assert _answer(page, case) == expected
        for bad in (
            other + single,
            table + table,
            table.replace("Code", "Diameter (miles)"),
            other + f"<section hidden>{table}</section>",
        ):
            page.set_content(bad)
            with pytest.raises(ValueError, match="reference_column_not_unique"):
                _answer(page, case)


def test_reader_and_grader_use_same_desktop_size_before_first_navigation(monkeypatch):
    from runtime.evals._research_grade import COLUMN_REPORTS, _read_reference
    from runtime.execution.suckers.research_contract import RESEARCH_HEIGHT, RESEARCH_WIDTH

    research.requires_chromium()
    from playwright.sync_api import Browser

    case = COLUMN_REPORTS[-1]
    layouts = []

    class Observed(Exception):
        pass

    def capture(browser, **kwargs):
        layouts.append(kwargs.get("viewport"))
        raise Observed

    # No request is sent. Stop before creating either page.
    monkeypatch.setattr(Browser, "new_context", capture)
    monkeypatch.setattr(entry, "start_url", lambda url: url)
    with pytest.raises(Observed), entry.public_page(case.start, RunLog(lambda: False)):
        pytest.fail()
    with pytest.raises(Observed):
        _read_reference(case)
    assert layouts == [{"width": RESEARCH_WIDTH, "height": RESEARCH_HEIGHT}] * 2


def test_judge_preserves_a_badge_in_a_viewport_dependent_cell(pages):
    with entry.public_page(_URL, RunLog(lambda: False)) as page:
        page.set_content("""<table><thead><tr><th>Mode</th><th>Code</th></tr></thead>
        <tbody><tr><th>HD<span>Current</span></th><td>042</td></tr></tbody></table>
        <style>@media (min-width:1300px){span{display:none}}</style>""")
        for width, expected in [(1280, "HDCurrent"), (1360, "HD")]:
            page.set_viewport_size({"width": width, "height": 720})
            assert _reference_table(page, 1, required_heading="Code") == [
                (_digest([("Mode", expected), ("Code", "042")]), "", "")
            ]


def test_judge_waits_for_the_first_painted_order_and_rejects_busy_results(pages):
    from runtime.evals._research_grade import _painted_reference

    with entry.public_page(_URL, RunLog(lambda: False)) as page:
        page.set_content('<main style="opacity:0">' + _TITLE + "</main>")
        table = page.locator("table")
        assert table.is_visible() and not observe(page, "entry").cells
        page.evaluate("""() => {setTimeout(() => {
            const rows=document.querySelector("tbody");
            rows.prepend(rows.lastElementChild);
            document.querySelector("main").style.opacity="1";
        }, 180)}""")
        expected = [("Zone", ""), ("Area", "North"), ("Code", "003")]
        assert _reference_table(page, 1) == [(_digest(expected), "", "")]
        page.locator("main").evaluate("n=>n.setAttribute('aria-busy','true')")
        with pytest.raises(ValueError, match="reference_not_painted"):
            _painted_reference(page, table, timeout_ms=250)


def test_grader_scrolls_and_rechecks_a_replaced_invisible_table(pages):
    from runtime.evals._research_grade import _painted_reference

    with entry.public_page(_URL, RunLog(lambda: False)) as page:
        page.set_content(
            '<div style="height:4000px"></div><main style="opacity:0">' + _TITLE + "</main>"
        )
        table = page.locator("table")
        page.evaluate("""() => addEventListener('scroll',()=>{
            let old=document.querySelector("table");
            let copy=old.cloneNode(true);
            copy.setAttribute("data-new","1");
            old.replaceWith(copy);
            setTimeout(()=>copy.parentElement.style.opacity="1",100);
        },{once:true})""")
        _painted_reference(page, table, timeout_ms=2400)
        assert table.get_attribute("data-new") == "1"
        assert table.evaluate("n=>getComputedStyle(n.parentElement).opacity") == "1"
        page.locator("main").evaluate("n=>n.style.opacity='0'")
        with pytest.raises(ValueError, match="reference_not_painted"):
            _painted_reference(page, table, timeout_ms=330)


def test_non_table_collection_limit_is_independent_of_column_count(pages):
    with entry.public_page(_URL, RunLog(lambda: False)) as page:
        for count in (160, 161):
            page.set_content("<ul>" + "".join(f"<li>Name {i}</li>" for i in range(count)) + "</ul>")
            assert bool(observe(page).groups) == (count == 160)


@pytest.mark.parametrize(
    ("document", "names"),
    [
        (_TITLE, ["Zone", "Area", "Code"]),
        (_META + _GROUP, ["Zone", "Zone", "Code"]),
        (
            _META.replace("Published:", "日期").replace("Source", "来源") + _TITLE,
            ["Zone", "Area", "Code"],
        ),
    ],
)
def test_metadata_banner_and_shared_heading_preserve_all_positions(pages, document, names):
    html, visits = pages
    html[_URL] = document + _TITLE.replace("West", "Wrong")
    result = service(Answers(_ENTRY_TABLE, {"collect": 1})).run(_URL, _ENTRY_TEXT)
    assert result["ok"] and visits == [_URL]
    expected = [
        tuple(zip(names, vs, strict=True)) for vs in (("West", "", "019"), ("", "North", "003"))
    ]
    assert [r["fields"] for r in result["records"]] == expected
    with entry.public_page(_URL, RunLog(lambda: False)) as page:
        page.goto(_URL)
        assert _reference_table(page, 2, selector="table:has(thead):visible") == [
            (_digest(row), "", "") for row in expected
        ]


def test_target_discovery_checks_leaf_labels_and_rejects_a_shared_name(pages):
    html, _ = pages
    html[_URL] = _TITLE + _GROUP
    with entry.public_page(_URL, RunLog(lambda: False)) as page:
        page.goto(_URL)
        options = table_options(page, ("column", "Area"))
        assert [x["columns"] for x in options] == [
            ["Zone", "Area", "Code"],
            ["Zone", "Zone", "Code"],
        ]
        assert observe(page, "column", target=("column", "Area")).columns == (
            "Zone",
            "Area",
            "Code",
        )
        assert not table_options(page, ("column", "Observations 2001"))
        html[_URL] = _GROUP
        page.reload()
        with pytest.raises(ResearchStop, match="ambiguous_table_target"):
            table_options(page, ("column", "Zone"))


def test_paired_responsive_headers_keep_desktop_label_and_preserve_cell_values(pages):
    html, _ = pages
    pair = '<span class="long label">Population</span><span class="label--mobile">Pop.</span>'
    html[_URL] = _TITLE.replace(">Zone<", f"><div>{pair}</div><").replace("West", pair)
    with entry.public_page(_URL, RunLog(lambda: False)) as page:
        page.goto(_URL)
        assert table_options(page, ("column", "Population"))[0]["columns"][0] == "Population"
        full = observe(page, "column", target=("column", "Population"))
        assert full.columns == ("Population", "Area", "Code")
        assert full.cells[0][0] == "PopulationPop."
        assert not table_options(page, ("column", "Pop."))
        page.set_viewport_size({"width": 480, "height": 840})
        assert observe(page, "entry").columns[0] == "PopulationPop."


@pytest.mark.parametrize(
    ("prefix", "variant", "short", "expected"),
    [
        ("", "other-mobile", "Dur.", "DurationDur."),
        ("", "name-mobile", "Day.", "DurationDay."),
        ("", "name-mobile", "Dur", "DurationDur"),
        ("", "name-mobile", "Duration", "DurationDuration"),
        ("Net ", "name-mobile", "Dur.", "Net DurationDur."),
        ("", "name_mobile", "Dur.", "Duration"),
        ("", "name-mobile", "Dur.", "Duration"),
    ],
)
def test_responsive_header_requires_a_real_abbreviation_and_no_other_text(
    pages, prefix, variant, short, expected
):
    html, _ = pages
    label = f'{prefix}<span class="name">Duration</span><span class="{variant}">{short}</span>'
    html[_URL] = _TITLE.replace(">Zone<", f">{label}<")
    with entry.public_page(_URL, RunLog(lambda: False)) as page:
        page.goto(_URL)
        assert observe(page, "entry").columns[0] == expected


@pytest.mark.parametrize(
    "first",
    [
        _GROUP.replace("colspan=2", "colspan=3"),
        _GROUP.replace(">Zone", ">"),
        _GROUP.replace("<td>North", "<td colspan=2>North"),
        _TITLE.replace("colspan=3", "colspan=2"),
        _TITLE.replace("colspan=3", "colspan=3 rowspan=2"),
        _TITLE.replace("<td>Zone", "<td hidden>Zone"),
        _TITLE.replace("</thead>", "<tr><th colspan=3>Second</th></tr></thead>"),
        _TITLE.replace("Observations 2001", "<input>"),
    ],
)
def test_unresolved_headers_and_merged_values_cannot_fall_through_to_another_table(pages, first):
    html, _ = pages
    html[_URL] = first + _TITLE
    with entry.public_page(_URL, RunLog(lambda: False)) as page:
        page.goto(_URL)
        view = observe(page, "entry", limit=2)
        assert not view.columns and not view.cells


@pytest.mark.parametrize(
    "first",
    [
        _META.replace("Source", "Quantity"),
        _META.replace("4 Apr 2012", "Unknown"),
        _META.replace("<table>", "<table role=table>"),
        _META.replace("<table>", "<table><caption>Register</caption>"),
    ],
)
def test_two_field_record_is_not_metadata_by_size_alone(pages, first):
    html, _ = pages
    html[_URL] = first + _GROUP
    with entry.public_page(_URL, RunLog(lambda: False)) as page:
        page.goto(_URL)
        view = observe(page, "entry", limit=2)
        assert view.columns == ("Column 1", "Column 2") and view.cells[0][0] == "Published:"


_BODY_TIERS = (
    "<title>Travel Cases</title><main><h1>Compact Travel Cases</h1><table><tbody>"
    "<tr><th></th><th colspan=2>Frame</th><th colspan=2></th></tr>"
    "<tr><th>Model</th><th>Material</th><th>Finish</th><th>Max load(kg)</th><th>Weight(kg)</th></tr>"
    "<tr><td>J1</td><td>wood</td><td>matte</td><td>35</td><td>1.7</td></tr>"
    "<tr><td>J2</td><td>steel</td><td>gloss</td><td>20</td><td>1.3</td></tr>"
    "<tr><td>J3</td><td>wood</td><td>matte</td><td>25</td><td>1.6</td></tr>"
    "<tr><td>J4</td><td>wood</td><td>gloss</td><td>22</td><td>1.9</td></tr>"
    "</tbody></table></main>"
)


def test_grouped_body_labels_remain_verifiable_after_filtering_and_reordering(pages):
    from runtime.execution.misc.shortlist_intent import Shortlist
    from runtime.execution.suckers import research_shortlist as rs
    from runtime.execution.suckers.browser_research import _select_rows
    from runtime.execution.suckers.browser_research_dom import visible_headings
    from runtime.execution.suckers.research_contract import (
        fingerprint,
        table_row,
        validate_findings,
    )
    from runtime.execution.suckers.shortlist_evidence import annotate

    class Model:
        def _ask(self, prompt, data, check, log, **kwargs):
            assert not any(word in str(data) for word in ("wood", "steel", "J2", "gloss", "25"))
            if "choices" in data:
                assert data["choices"] == names
                return check({"label": "Model"})
            assert "Weight(kg)" in data["字段"] and "Max load(kg)" in data["字段"]
            return check({"column": "Weight(kg)", "sort": "min"})

    html, _ = pages
    html[_URL] = _BODY_TIERS
    ask = Shortlist(
        "I want less weight to carry", "cases", 2, site=True, bounds=(("Material", "=", "wood"),)
    )
    request = ask.propose({"measure": "Weight", "order": "lowest"})
    search = rs.MetricSearch(request, frozenset({"cases"}), frozenset({"weight"}))
    log = RunLog(lambda: False)
    with entry.public_page(_URL, log) as page:
        page.goto(_URL)
        page._echo_shortlist = True
        options, title = visible_headings(page)
        names = ["Model", "Frame · Material", "Frame · Finish", "Max load(kg)", "Weight(kg)"]
        assert options[0]["columns"] == names and options[0]["body_groups"] is True

        def plan(tables, label="Travel Cases"):
            return rs.choose_shortlist(
                ask, search, tables, title, Model(), log, directory_label=label
            )

        selected = plan(options)
        assert selected and selected.filters == (("Frame · Material", "=", "wood"),)
        assert rs.check_shortlist(selected, ask) == request
        assert not plan(options, "Travel Shoes")
        for wrong in (
            {"body_groups": False},
            {"section": "Historical material"},
            {"page_title": "Travel Shoes"},
            {"partial": True},
        ):
            assert not plan([{**options[0], **wrong}])
        view = observe(
            page,
            "column",
            limit=32,
            rank=True,
            target=("column", "Model"),
            required=("Weight(kg)", "Frame · Material"),
            shortlist=True,
        )
        assert view.columns == tuple(names)
        rows = [table_row("Model", view.columns, line, _URL) for line in view.cells]
        sealed = annotate(selected, rows, "")
        chosen, omitted = _select_rows(rows, sealed, log)
        assert not omitted and chosen == [rows[2], rows[0]]
        assert validate_findings(sealed, chosen)
        # Flattening the table into one row of literal headings changes
        # the structural proof, even if all display strings survive.
        flat = _BODY_TIERS.split("<tr><td>J1", 1)[1]
        page.set_content(
            "<title>Travel Cases</title><main><h1>Compact Travel Cases</h1><table><tr>"
            + "".join(f"<th>{h}</th>" for h in names)
            + "</tr><tr><td>J1"
            + flat
        )
        changed, now = visible_headings(page)
        assert changed[0]["columns"] == names
        assert fingerprint((changed, now)) != fingerprint((options, title))
        assert not plan(changed)


def test_opaque_body_headers_never_hide_missing_columns_or_mixed_rows(pages):
    from runtime.execution.suckers.browser_research_dom import visible_headings

    with entry.public_page(_URL, RunLog(lambda: False)) as page:
        page._echo_shortlist = True
        for before, after in (
            ("colspan=2>Frame", "colspan=3>Frame"),
            ("colspan=2>Frame", "colspan=2 aria-hidden=true>Frame"),
            ("colspan=2></th>", "colspan=2><span hidden>Other</span></th>"),
            ("colspan=2></th>", 'colspan=2 title="Other"></th>'),
            ("<th>Material", "<th scope=row>Material"),
            ("<th>Finish", "<th>material"),
            ("<th>Finish", "<th>Only · Some"),
            ("<th>Material", "<td>Material"),
            ("<th>Weight", "<th aria-colspan=3>Weight"),
            ("<td>1.7", "<td colspan=2>1.7"),
            ("<td>1.9", "<td hidden>1.9"),
            ("<td>22", "<th>22"),
            ("<tr><td>J4", "<tr hidden><td>J4"),
            ("<tr><td>J4", "</tbody><tbody><tr><td>J4"),
        ):
            page.set_content(_BODY_TIERS.replace(before, after))
            choices, _ = visible_headings(page)
            assert not any(t["columns"] for t in choices), after
            failed = observe(page, "headers", limit=4, rank=True)
            assert not failed.columns and not failed.cells, after


def test_qualified_value_needs_a_unique_component_and_never_redefines_a_weight():
    from runtime.execution.misc.metric_units import contradicts_measure
    from runtime.execution.suckers.browser_metric_bounds import _component_field

    assert _component_field("material", ["Model", "Frame · Material"]) == "Frame · Material"
    assert not _component_field("material", ["Frame Material", "Model"])
    assert not _component_field("Weight", ["Frame · Weight", "Model"])
    for headings in (
        ["Frame · Material", "Handle · Material"],
        ["Frame · Material", "Housing material"],
        ["Frame · Material", "Material"],
        ["Frame · Material", "Other · Materials"],
        ["Prior · Material"],
    ):
        with pytest.raises(ResearchStop, match="metric_filter_unresolved"):
            _component_field("Material", headings)
    for label in ("Max Load(kg)", "Rated load", "Load capacity", "最大承重", "Weight limit (g)"):
        assert contradicts_measure("Weight", label)
        assert contradicts_measure(label, "Weight")
    assert not contradicts_measure("Weight", "Weight(kg)")
    assert not contradicts_measure("Payload", "Load capacity (kg)")


_TIERS = (
    "<table><thead><tr><td></td><th colspan=2>East</th><th colspan=2>West</th></tr>"
    "<tr><th>Order</th><th>Site</th><th>Count</th><th>Site</th><th>Count</th></tr>"
    "</thead><tbody><tr><td>1</td><td>Hill</td><td>09</td><td>Beach</td><td>5</td></tr>"
    "<tr><td>2</td><td>River</td><td>03</td><td>Market</td><td>8</td></tr></tbody></table>"
)


@pytest.mark.parametrize("stub", [False, True])
def test_groups_preserve_every_leaf_in_selection_and_readback(pages, stub):
    html, _ = pages
    doc = _TIERS
    if stub:
        doc = doc.replace("<td></td>", "<th rowspan=2>Order</th>").replace("<th>Order</th>", "")
    html[_URL] = doc + _TITLE
    with entry.public_page(_URL, RunLog(lambda: False)) as page:
        page.goto(_URL)
        names = ("Order", "East · Site", "East · Count", "West · Site", "West · Count")
        fields = [("1", "Hill", "09", "Beach", "5"), ("2", "River", "03", "Market", "8")]
        target = ("column", "West · Count")
        assert table_options(page, target)[0]["columns"] == list(names)
        for v in (
            observe(page, "entry", limit=2),
            observe(page, "column", limit=2, target=target),
            observe(page, "headers", limit=2, rank=True),
        ):
            assert v.columns == names and v.cells == tuple(fields)
        assert _reference_table(page, 2) == [
            (_digest(list(zip(names, row, strict=True))), "", "") for row in fields
        ]


@pytest.mark.parametrize(
    "broken",
    [
        _TIERS.replace("colspan=2>East", "colspan=3>East"),
        _TIERS.replace("colspan=2>East", "rowspan=2 colspan=2>East"),
        _TIERS.replace("colspan=2>West", "hidden colspan=2>West"),
        _TIERS.replace("colspan=2>West", "aria-rowspan=2 colspan=2>West"),
        _TIERS.replace("<th>Site", "<td>Site"),
        _TIERS.replace(">West", ">"),
        _TIERS.replace(">Count", "><input>Count"),
        _TIERS.replace(">Count", " colspan=2>Count"),
        _TIERS.replace("<td>Hill", "<td hidden>Hill"),
    ],
)
def test_unresolved_two_tier_header_cannot_fall_through(pages, broken):
    html, _ = pages
    html[_URL] = broken + _TITLE
    with entry.public_page(_URL, RunLog(lambda: False)) as page:
        page.goto(_URL)
        view = observe(page, "entry", limit=2)
        assert not view.columns and not view.cells
