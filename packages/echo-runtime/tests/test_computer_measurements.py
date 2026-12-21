"""A second printed number must never silently become a sortable scalar."""

from dataclasses import replace

import pytest
from playwright.sync_api import sync_playwright

from runtime.execution.misc.computer_evidence import stop_message
from runtime.execution.misc.shortlist_intent import shortlist_request
from runtime.execution.suckers.browser_research import _select_rows
from runtime.execution.suckers.browser_research_dom import observe
from runtime.execution.suckers.browser_verified_task import _launch
from runtime.execution.suckers.research_contract import (
    Inquiry,
    ResearchStop,
    RunLog,
    numeric_rows,
    table_row,
    validate_findings,
)
from runtime.execution.suckers.research_shortlist import check_shortlist
from runtime.execution.suckers.shortlist_evidence import annotate, describe_notes
from tests.conftest import requires_chromium

ROOT = "https://example.test/routes/"
AREA = "Floor area in m2 (sq ft)"
PRICE = "List price"
DIAMETER = "Diameter (m)"
MIXED = "8.4×2 (equivalent to 11.8 m)"


def build(column, values):
    goal, prop, order = {
        AREA: ("I prefer more floor area", "Area", "highest"),
        PRICE: ("I want a lower price", "Price", "lowest"),
        DIAMETER: ("I want a larger diameter", "Diameter", "highest"),
    }[column]
    ask = shortlist_request(goal + ". Shortlist 2 options. You choose the metric.")
    assert ask
    metric = ask.propose({"measure": prop, "order": order})
    plan = Inquiry(
        ("Name",),
        2,
        "number",
        order,
        table_only=True,
        table_mode="column",
        rank_column=column,
        metric_goal=metric.token,
        shortlist=ask.seal(metric, "Name", column),
    )
    source = [
        table_row("Name", ["Name", column], [chr(65 + i), v], ROOT) for i, v in enumerate(values)
    ]
    plan = annotate(plan, source, "")
    rows, n = _select_rows(source, plan, RunLog(lambda: False))
    plan = replace(plan, rank_omitted=n)
    assert check_shortlist(plan, ask) == metric
    validate_findings(plan, rows)
    assert annotate(plan, source, "") == plan
    return plan, rows


@pytest.mark.parametrize(
    "column,cell",
    [
        ("Seats", "80%"),
        ("Duration", "$12"),
        ("Weight", "30%"),
        ("Ticket price", "20%"),
        ("Artists", "€30"),
        ("Tent capacity", "€15"),
        ("Books", "11%"),
        ("Payload", "$123"),
        ("List price (EUR)", "$15"),
        ("Price (£)", "€9"),
        ("票价（￥）", "$60"),
        ("Profit margin (%)", "$40"),
        ("Power", "98%"),
        ("功率", "98%"),
        ("Nightly rate", "42%"),
        ("票价（美元）", "44%"),
        ("Ticket price (USD)", "18%"),
    ],
)
def test_uniform_symbol_must_fit_the_actual_column(column, cell):
    rows = [table_row("Name", ["Name", column], [name, cell], ROOT) for name in ("A", "B", "C")]
    with pytest.raises(ResearchStop, match="measure_unit_mismatch"):
        numeric_rows(rows, column, indicative=True)
    # The user explicitly asking for a literal column is a separate contract.
    assert len(numeric_rows(rows, column)) == 3


@pytest.mark.parametrize(
    "column,cell",
    [
        ("Ticket price", "€10"),
        ("Nightly fee", "$12"),
        ("Annual tuition", "£4000"),
        ("票价（￥）", "¥60"),
        ("Pass rate", "92%"),
        ("Occupancy", "84%"),
        ("Change (%)", "−5%"),
        ("湿度", "75%"),
        ("Admission (EUR)", "€30"),
        ("收益率", "5%"),
        ("Price (JPY)", "￥120"),
    ],
)
def test_uniform_unit_evidence_preserves_the_source(column, cell):
    rows = [table_row("Name", ["Name", column], ["A", cell], ROOT)]
    assert numeric_rows(rows, column, indicative=True)[0][1] is rows[0]


def test_uniform_unit_mutation_is_detected_in_the_receipt_as_well_as_the_page():
    with pytest.raises(ResearchStop, match="measure_unit_mismatch"):
        build(PRICE, ["12%", "18%", "32%"])
    plan, rows = build(PRICE, ["$12", "$18", "$32"])
    bad = [
        table_row("Name", ["Name", PRICE], [r.fields[0][1], r.fields[1][1][1:] + "%"], r.source)
        for r in rows
    ]
    with pytest.raises(ResearchStop, match="measure_unit_mismatch"):
        validate_findings(plan, bad)
    assert "单位" in stop_message("needs_user_takeover", "measure_unit_mismatch", chinese=True)


def test_displayed_price_is_not_a_citation_number_or_unpublished_zero():
    p, rows = build(PRICE, ["$500.00[3]", "Not published", "$23.75[12]", "$23.76[1]"])
    assert [dict(r.fields)[PRICE] for r in rows] == ["$23.75[12]", "$23.76[1]"]
    assert p.rank_omitted == 1 and p.shortlist_basis == (3,)
    assert "脚注" in describe_notes(p)
    with pytest.raises(ResearchStop):
        numeric_rows(rows, PRICE)
    with pytest.raises(ResearchStop):
        validate_findings(replace(p, shortlist_notes=()), rows)


@pytest.mark.parametrize(
    "bad", ["$12.00[0]", "$22[1]", "23.00[1]", "$1.00[1][2]", "€10.00[2]", "$23.03[2] USD"]
)
def test_mixed_or_non_currency_marker_blocks(bad):
    with pytest.raises(ResearchStop):
        build(PRICE, ["$6.00[7]", "$4.00[2]", bad])


def test_inline_area_displays_agree_after_rounding_and_keep_order():
    p, rows = build(
        AREA, ["22,000 (240,000)", "72,735 (782,910)", "66,842 (719,480)", "17,000 (180,000)"]
    )
    assert "平方米" in describe_notes(p) and p.shortlist_basis == (4,)
    assert dict(rows[0].fields)[AREA] == "72,735 (782,910)"
    with pytest.raises(ResearchStop):
        numeric_rows(rows, AREA)


@pytest.mark.parametrize(
    "bad",
    [
        "22001 (240,000)",
        "22,000 (237,000)",
        "22,000 (2,370)",
        "22000",
        "22,000 (240,000) [1]",
        "22,000 (300,000)",
    ],
)
def test_secondary_area_cannot_reverse_collapse_or_split_a_tie(bad):
    with pytest.raises(ResearchStop):
        build(AREA, ["22,000 (240,000)", "23,000 (248,000)", bad])


def test_different_apertures_are_only_allowed_strictly_below_the_cutoff():
    p, rows = build(DIAMETER, ["16.0", MIXED, "21.2", "10.0"])
    assert [dict(row.fields)[DIAMETER] for row in rows] == ["21.2", "16.0"]
    assert "等效直径" in describe_notes(p) and p.shortlist_basis == (4,)
    for threshold in ("11.7", "11.8", "7.2"):
        with pytest.raises(ResearchStop, match="uncertain_diameter_at_cutoff"):
            build(DIAMETER, [MIXED, "25.4", threshold])


@pytest.mark.parametrize(
    "bad", [MIXED.replace("11.8", "10.4"), MIXED.replace(" m", " km"), "8.4×2", "8.4x2 = 11.8 m"]
)
def test_unexplained_or_inconsistent_diameter_fails(bad):
    with pytest.raises(ResearchStop):
        build(DIAMETER, ["31.2", "40.0", bad])


def test_cited_prices_require_visible_linked_superscripts_and_never_open_them():
    requires_chromium()
    base = "<table><thead><tr><th>Name</th><th>List price</th></tr></thead><tbody><tr><td>A</td><td>$98.00{}</td></tr><tr><td>B</td><td>$22.50</td></tr></tbody></table>"
    suffix = '<sup><a href="#note-7">[7]</a></sup>'
    with (
        sync_playwright() as pw,
        _launch(pw.chromium) as browser,
        browser.new_context(offline=True, service_workers="block") as ctx,
    ):
        page = ctx.new_page()

        def read(value):
            page.set_content(base.format(value))
            return observe(
                page,
                "column",
                rank=True,
                target=("column", "Name"),
                required=("List price",),
                shortlist=True,
            ).cells

        assert read(suffix)[0][1] == "$98.00[7]"
        for invalid in [
            "[7]",
            "<sup>[7]</sup>",
            suffix.replace("#", "https://other.test/"),
            suffix.replace("sup", "span"),
        ]:
            assert not read(invalid)
        assert page.url == "about:blank" and len(ctx.pages) == 1


def test_asset_redirect_reports_the_specific_stop_without_a_resource_url():
    reason = "incomplete_page_assets"
    event = {"action": "asset_unavailable", "resource": "script", "status": 302}
    message = stop_message(
        "unverified", reason, chinese=True, receipt={"reason": reason, "events": [event]}
    )
    assert "重定向" in message and "http" not in message
    assert "重定向" not in stop_message("unverified", reason, chinese=True)
