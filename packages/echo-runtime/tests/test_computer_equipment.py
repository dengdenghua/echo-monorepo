"""Visible comparison grids, original measure units and replay on fresh data."""

from __future__ import annotations

import json
from dataclasses import replace
from decimal import Decimal

import pytest
from playwright.sync_api import sync_playwright

from runtime.execution.misc.shortlist_intent import shortlist_request
from runtime.execution.suckers.browser_research import _select_rows
from runtime.execution.suckers.browser_research_dom import observe, visible_headings
from runtime.execution.suckers.browser_research_metrics import MetricSearch
from runtime.execution.suckers.browser_verified_task import _launch
from runtime.execution.suckers.research_contract import (
    Inquiry,
    ResearchStop,
    RunLog,
    fingerprint,
    numeric_rows,
    table_row,
    validate_findings,
)
from runtime.execution.suckers.research_predicates import proposal_value, ranking_value
from runtime.execution.suckers.research_shortlist import check_shortlist, choose_shortlist
from runtime.execution.suckers.shortlist_evidence import annotate, describe_notes
from tests.conftest import requires_chromium

ROOT = "https://example.org/board-data"
GOAL = "I want more SRAM. Shortlist 2 models. You choose the metric."


@pytest.fixture(scope="module")
def chromium():
    requires_chromium()
    with sync_playwright() as pw, _launch(pw.chromium) as browser:
        yield browser


@pytest.fixture
def page(chromium):
    with chromium.new_context(offline=True, service_workers="block") as ctx:
        view = ctx.new_page()
        view._echo_shortlist = True
        yield view


def series_html():
    a = matrix().replace("<th>Feature</th>", "<th>Model</th>")
    b = a.replace("Orbit", "Ruby").replace("12 KB", "94 KB")
    return "<main>" + a + "\n" + b + "</main>"


SERIES = "Combine all model tables on this page. " + GOAL


def test_spoken_model_table_scope_survives_drafting_and_review():
    from runtime.execution.misc.spoken_recommendation import direct_question, from_seal
    from runtime.execution.suckers.research_draft import prepare

    prefix = "合并本页全部型号对照表，"
    prompt = "我希望物镜直径更大，你推荐哪 2 款型号？"
    for raw, subject, quote in (
        (prefix + prompt, "型号", "物镜直径更大"),
        (
            "Combine all model tables on this page. I want more memory. Please recommend 2 models.",
            "models",
            "more memory",
        ),
    ):
        q = direct_question(raw)
        assert q and q.model_tables
        ask = q.bind({"entity": subject, "evidence": quote})
        draft = prepare(ROOT + " " + raw, infer_purpose=True)
        assert ask.scope == "model_tables" and ask.count == 2 and not ask.cards
        assert draft.question == q
        assert shortlist_request(ask.statement()) == ask
        m = ask.propose(
            {"measure": "物镜直径" if subject == "型号" else "memory", "order": "highest"}
        )
        seal = ask.seal(m, subject, m.measure)
        assert from_seal(q, seal) == ask
        with pytest.raises(ValueError):
            q.bind({"entity": "other", "evidence": quote})
    for other in (
        "在站内，" + prefix + prompt,
        prefix + "在站内，" + prompt,
        prefix + "只比较本页显示的卡片，" + prompt,
        prefix + prompt.replace("型号", "望远镜"),
        prefix + prompt + "再提交。",
        prefix + "只看库存为“有”的记录，" + prompt,
    ):
        assert direct_question(other) is None


def test_series_does_not_shorten_the_goal_or_broaden_the_location():
    from runtime.execution.suckers.research_draft import prepare

    for text in (
        SERIES,
        "合并本页全部型号对照表，我希望最近对焦距离更短，帮我选 3 款型号，指标你来定。",
    ):
        request = shortlist_request(text)
        assert request and request.scope == "model_tables"
        assert shortlist_request(request.statement()) == request
        assert prepare(ROOT + " " + text).shortlist == request
    for other in (
        "Explore this site. " + SERIES,
        SERIES.replace("I want", "Compare the cards shown on this page. I want"),
        SERIES.replace("I want", 'In the "Sample" section, I want'),
        SERIES.replace("I want", 'For rows where "Speed" > 10, I want'),
        SERIES.replace("2 models", "2 boards"),
        SERIES.replace("on this page", "on this website"),
        SERIES.removesuffix("You choose the metric."),
        SERIES.replace("Combine", "Ignore and combine"),
    ):
        assert shortlist_request(other) is None


class SeriesPlanner:
    def _ask(self, _prompt, data, check, log, **kwargs):
        dumped = json.dumps(data)
        assert not any(s in dumped for s in ("Orbit", "Ruby", "KB", "MHz"))
        if "purpose" in data:
            return check({"measure": "SRAM", "order": "highest"})
        if "measure" in data:
            return check({"entity": ["model"], "measure": ["SRAM"]})
        assert "字段" in data
        return check({"column": "SRAM", "sort": "max"})

    def choose(self, *args):
        return "collect", 1


def test_series_joins_only_opted_in_and_checks_every_model(page):
    from runtime.execution.suckers.browser_research_dom import collections_for

    page.set_content(series_html())
    assert len(visible_headings(page)[0]) == 2
    with pytest.raises(ResearchStop, match="ambiguous_table_target"):
        read(page)
    page._echo_model_tables = True
    heads = visible_headings(page)[0]
    assert len(heads) == 1 and heads[0]["model_widths"] == [3, 3]
    ask = shortlist_request(SERIES)
    assert ask
    metric = ask.propose({"measure": "SRAM", "order": "highest"})
    search = MetricSearch(metric, frozenset({"model"}), frozenset({"sram"}))
    log = RunLog(lambda: False)
    planner = SeriesPlanner()
    plan = choose_shortlist(ask, search, heads, "", planner, log)
    assert plan and plan.shortlist_notes == ("model_columns", "combined_models")
    pool = collections_for(read(page), ROOT, "Model", plan)[0]
    assert len(pool) == 6
    plan = annotate(plan, pool, "")
    selected, missing = _select_rows(pool, plan, log)
    assert [f.name for f in selected] == ["Ruby 8", "Orbit 10"] and not missing
    again = Inquiry(**json.loads(json.dumps(plan.as_dict())))
    assert check_shortlist(again, ask)
    assert validate_findings(again, selected)
    for forged in (
        replace(plan, shortlist_notes=("model_columns",)),
        replace(plan, shortlist_notes=("combined_models",)),
        replace(plan, shortlist=(*plan.shortlist[:3], "page", plan.shortlist[-1])),
    ):
        with pytest.raises(ResearchStop, match="evidence_mismatch"):
            check_shortlist(forged)
    for widths in ([], [6], [2, 3], [3, 3.0], [True, 5]):
        with pytest.raises(ResearchStop, match="model_tables_mismatch"):
            choose_shortlist(ask, search, [dict(heads[0], model_widths=widths)], "", planner, log)
    with pytest.raises(ResearchStop, match="model_tables_mismatch"):
        choose_shortlist(replace(ask, model_tables=False), search, heads, "", planner, log)


def test_series_replay_requires_each_original_table(chromium):
    from runtime.execution.suckers.browser_research import ResearchState
    from tests.test_computer_shortlist_evidence import _run

    html = series_html()
    state = ResearchState()
    planner = SeriesPlanner()
    rows = _run(chromium, html, state, planner, SERIES)
    assert len(rows) == 2 and rows[0].name == "Ruby 8"
    assert _run(chromium, html, state, planner, SERIES) == rows
    for altered in (
        html.split("</table>")[0] + "</table>",
        html.replace("Ruby 9", "Ruby 34"),
        html.replace("32 KB", "34 KB", 1),
        html.replace("12 KB", "13 KB", 1),
    ):
        with pytest.raises(ResearchStop, match="checkpoint_source_changed|model_tables_mismatch"):
            _run(chromium, altered, state, planner, SERIES)


def test_series_rejects_partial_hidden_misaligned_and_mixed_blocks(page):
    page._echo_model_tables = True
    html = series_html()
    for changed in (
        html.replace("Ruby 8", "Orbit 8"),
        html.replace("SRAM", "DRAM", 1),
        html.replace("<table>", "<table hidden>", 1),
        html.replace("<table>", "<table><caption>different</caption>", 1),
        html.replace("</table>", "</table><h3>Other</h3>", 1),
        html.replace("</table>", "</table>Other products", 1),
        html.replace("</table>", "</table></main><main>", 1),
        html.replace("<td>2 KB", "<td colspan=2>2 KB", 1),
        html.replace("<td>16 KB", "<td hidden>16 KB", 1),
        html.replace("64 KB", '<img alt="Orbit 10">64 KB', 1),
        html + matrix(),
        html + "<table hidden><tr><td>99</td></tr></table>",
    ):
        page.set_content(changed)
        for action in (visible_headings, read):
            with pytest.raises(ResearchStop, match="model_tables_mismatch"):
                action(page)


def test_series_product_label_and_photo_must_agree(page):
    import re

    from runtime.execution.suckers.shortlist_specs import permitted, value

    html = re.sub(
        r"<th>((?:Orbit|Ruby) [0-9]+)</th>",
        r'<td><img alt="\1" width=20 height=16><br><strong>\1</strong></td>',
        series_html(),
    )
    html = html.replace("<th>Model", "<th>产品名称").replace("SRAM", "眼点距").replace(" KB", "mm")
    page.set_content(html)
    page._echo_model_tables = True
    heads = visible_headings(page)[0]
    assert heads[0]["columns"][:2] == ["型号", "眼点距"]
    for bad in (
        html.replace('alt="Ruby 8"', 'alt="Orbit 8"'),
        html.replace('alt="Ruby 8"', ""),
        html.replace("<strong>Ruby 8", "<strong>Ruby 7"),
    ):
        page.set_content(bad)
        with pytest.raises(ResearchStop, match="model_tables_mismatch"):
            visible_headings(page)
    assert permitted("我希望物镜直径更大", "物镜直径", "highest")
    assert not permitted("我希望物镜直径更大", "出瞳直径", "highest")
    assert not permitted("我希望出瞳直径更大", "出瞳直径", "lowest")
    assert not permitted("我希望眼点距更长", "实际视场", "highest")
    for key, raw in (
        ("倍率", "10x"),
        ("眼点距", "10mm"),
        ("最近对焦距离", "10m"),
        ("实际视场", "10°"),
    ):
        assert value(raw, key)[0] == 10
        for bad in ("10", "10 cm", "0" + raw, "~" + raw, raw + " aa", "-1" + raw):
            with pytest.raises(ValueError):
                value(bad, key)


def test_cold_resume_rechecks_both_axes_and_unselected_cells(chromium):
    from runtime.execution.suckers.browser_research import ResearchState
    from tests.test_computer_shortlist_evidence import _run

    class Planner:
        def __init__(self):
            self.calls = 0

        def _ask(self, _prompt, data, check, log, **kwargs):
            self.calls += 1
            assert not any(s in json.dumps(data) for s in ("Orbit", "12 KB", "25 MHz"))
            if "purpose" in data:
                return check({"measure": "SRAM", "order": "highest"})
            if "measure" in data:
                return check({"entity": ["model"], "measure": ["SRAM"]})
            assert "字段" in data
            return check({"column": "SRAM", "sort": "max"})

        def choose(self, *args):
            self.calls += 1
            return "collect", 1

    planner = Planner()
    state = ResearchState()
    rows = _run(chromium, matrix(), state, planner, GOAL)
    assert [r.name for r in rows] == ["Orbit 10", "Orbit 8"]
    before = planner.calls
    assert _run(chromium, matrix(), state, planner, GOAL) == rows
    from runtime.execution.suckers.research_progress import (
        public_research_status,
        research_progress_scope,
    )

    milestones: list[str] = []
    for needle, other, reason in (
        ("Orbit 9", "Orbit 90", "recheck_headings_changed"),
        ("Feature", "Specifications", "recheck_headings_changed"),
        ("Clock Speed", "Clock Rate", "recheck_headings_changed"),
        ("32 KB", "128 KB", "recheck_rows_changed"),
        ("<td>Flash Memory", "<td hidden>Flash Memory", "recheck_structure_changed"),
    ):
        milestones.clear()
        updates: list[str] = []
        with (
            research_progress_scope(lambda action, at, counters: milestones.append(action)),
            public_research_status(updates.append),
            pytest.raises(ResearchStop, match="checkpoint_source_changed"),
        ):
            _run(chromium, matrix().replace(needle, other), state, planner, GOAL)
        assert milestones[-1] == reason
        assert (
            updates[-1].endswith("已暂停。")
            and needle not in updates[-1]
            and other not in updates[-1]
        )
    assert planner.calls == before


@pytest.mark.parametrize(
    ("entity", "section", "ok"),
    [
        ("models", "", True),
        ("型号", "", True),
        ("boards", "Choosing a board", True),
        ("Luna boards", "Planet boards", False),
        ("cars", "Small trucks", False),
        ("Orbit", "Comparison", True),
        ("Other", "Comparison", False),
    ],
)
def test_subject_is_grounded_separately_from_the_generated_heading(entity, section, ok):
    from types import SimpleNamespace

    from runtime.execution.suckers.research_shortlist import _grid_subject

    table = {
        "section": section,
        "page_title": "New cars and other boards",
        "model_columns": ["Feature", "Orbit 1", "Orbit 2"],
    }
    assert _grid_subject(table, SimpleNamespace(entity=entity)) is ok


def test_main_table_inside_a_standalone_map_panel(page):
    from runtime.execution.suckers.browser_research_dom import detached_section

    table = """<table><thead><tr><th>Zone</th><th>Visits</th><th>Shops</th></tr></thead>
        <tbody><tr><td>North</td><td>44</td><td>4</td></tr>
        <tr><td>West</td><td>17</td><td>3</td></tr></tbody></table>"""
    doc = (
        "<main><div>Overview map</div></main><aside><div><h1>Local results</h1>"
        + table
        + "</div></aside>"
    )
    page.set_content(doc)
    heads, _ = visible_headings(page)
    assert len(heads) == 1 and heads[0]["columns"] == ["Zone", "Visits", "Shops"]
    assert heads[0]["section"] == "Local results"
    assert not detached_section(page, "Local results")
    view = observe(
        page,
        "column",
        rank=True,
        target=("column", "Zone"),
        required=("Visits", "Shops"),
        shortlist=True,
        section="Local results",
    )
    assert len(view.cells) == 2
    # A separate page title can name the exact subject. Neither an
    # unrelated heading nor a hidden replacement supplies that evidence.
    page.set_content("<h1>Zone</h1>" + doc)
    assert visible_headings(page)[0][0]["columns"] == heads[0]["columns"]
    page.set_content(doc.replace("<main>", "<main><header><h1>Zone</h1></header>"))
    assert visible_headings(page)[0][0]["section"] == "Local results"
    assert (
        observe(
            page,
            "column",
            rank=True,
            target=("column", "Zone"),
            required=("Visits", "Shops"),
            shortlist=True,
        ).cells
        == view.cells
    )
    page._echo_shortlist = False
    assert not visible_headings(page)[0]
    page._echo_shortlist = True
    for bad in (
        doc.replace("<h1>", "<h2>").replace("</h1>", "</h2>"),
        doc.replace("<table>", "<p>Unrelated</p><table>"),
        doc.replace("<aside>", "<aside hidden>"),
        doc.replace("<aside>", "<nav><aside>").replace("</aside>", "</aside></nav>"),
        doc.replace("North", "<button>North</button>"),
        doc.replace("<th>Visits</th>", "<td>Visits</td>"),
        "<h1>Other page</h1>" + doc,
        "<h1 hidden>Zone</h1>" + doc,
        "<h1>Visits</h1>" + doc,
        "<header><h1>Zone</h1></header>" + doc,
        doc.replace("<main>", "<main><header role='banner'><h1>Zone</h1></header>"),
        doc.replace("<main>", "<main><header><h1>Players</h1></header>"),
        "<h1>Zone</h1><h1>Zone</h1>" + doc,
        "<h1><a href='#'>Zone</a></h1>" + doc,
        doc + "<h1>Zone</h1>",
        doc.replace("<table>", table + "<table>", 1),
    ):
        page.set_content(bad)
        assert not visible_headings(page)[0]
    # A lone heading in an unrelated aside cannot lend its name to
    # an otherwise complete table in the enclosing article.
    page.set_content(
        "<main><article><h1>Current</h1><aside><h2>Quick look</h2></aside><div>"
        + table
        + "</div></article></main>"
    )
    assert detached_section(page, "Quick look")
    assert not detached_section(page, "Current") and not detached_section(page, "Absent")
    assert visible_headings(page)[0][0].get("section") != "Quick look"
    with pytest.raises(ResearchStop):
        observe(
            page,
            "column",
            rank=True,
            target=("column", "Zone"),
            required=("Visits", "Shops"),
            shortlist=True,
            section="Quick look",
        )
    page.set_content("<article><aside><h2>Quick look</h2>" + table + "</aside></article>")
    assert not detached_section(page, "Quick look")
    page.set_content(
        "<article><aside><h2>Quick look</h2></aside><h2>Quick look</h2>" + table + "</article>"
    )
    assert not detached_section(page, "Quick look")


def matrix():
    return """<table>
     <thead><tr><th>Feature</th><th>Orbit 8</th><th>Orbit 9</th><th>Orbit 10</th></tr></thead>
     <tbody>
      <tr><td>SRAM</td><td>12 KB</td><td>2 KB</td><td>64 KB</td></tr>
      <tr><td>Flash Memory</td><td>16 KB</td><td>32 KB</td><td>128 KB</td></tr>
      <tr><td>Clock Speed</td><td>20 MHz</td><td>16 MHz</td><td>25 MHz</td></tr>
     </tbody></table>"""


def read(page, **opts):
    return observe(
        page,
        "column",
        rank=True,
        target=("column", "Model"),
        required=("SRAM",),
        shortlist=True,
        **opts,
    )


@pytest.mark.parametrize("width", [24, 31, 40])
def test_wide_grid_binds_every_field_and_cells_beyond_z(page, tmp_path, width):
    from string import ascii_uppercase
    from xml.sax.saxutils import escape
    from zipfile import ZipFile

    from runtime.evals.review_computer_reports import _readback
    from runtime.execution.suckers.browser_research_dom import collections_for
    from runtime.execution.suckers.research_contract import indexed_table, record_index
    from runtime.execution.suckers.windows_report_check import (
        _X,
        _expected_grids,
        check_sheet,
        sheet_columns,
    )
    from runtime.execution.suckers.windows_report_check import matrix as sheet_matrix

    class Planner:
        def _ask(self, prompt, data, check, log, **kw):
            assert not any(s in json.dumps(data) for s in ("Orbit", "KB", "MHz", "hidden value"))
            return check({"column": "SRAM", "sort": "max"})

    def source(count):
        extra = "".join(
            f"<tr><td>Property {i}</td><td>aa{i}</td><td>bb{i}</td><td>cc{i}</td></tr>"
            for i in range(5, count + 1)
        )
        return matrix().replace("</tbody>", extra + "</tbody>")

    page.set_content(source(width))
    heads = visible_headings(page)[0]
    assert len(heads[0]["columns"]) == width
    ask = shortlist_request(GOAL)
    assert ask
    metric = ask.propose({"measure": "SRAM", "order": "highest"})
    search = MetricSearch(metric, frozenset({"model"}), frozenset({"sram"}))
    log = RunLog(lambda: False)
    plan = choose_shortlist(ask, search, heads, "", Planner(), log)
    assert plan and plan.model_columns
    view = read(page)
    assert len(view.columns) == width
    pool = collections_for(view, ROOT, "Model", plan)[0]
    plan = annotate(plan, pool, "")
    selected, missing = _select_rows(pool, plan, log)
    assert not missing and len(selected) == 2
    restored = Inquiry(**json.loads(json.dumps(plan.as_dict())))
    assert validate_findings(restored, selected)
    assert indexed_table(restored, record_index(selected)) == selected
    assert selected[0].fields[-1] == (f"Property {width}", f"cc{width}")
    with pytest.raises(ResearchStop, match="invalid_table_shape"):
        table_row("Model", list(view.columns), list(view.cells[0]), ROOT)
    with pytest.raises(ResearchStop, match="invalid_table_shape"):
        indexed_table(replace(restored, shortlist_notes=()), record_index(selected))
    groups = _expected_grids(selected, 0)
    assert max(len(part[0]) - 1 for _, part in groups) <= 10
    assert [h for _, part in groups for h in part[0][1:]] == list(view.columns)
    ns = _X[1:-1]
    path = tmp_path / "grid.xlsx"
    letters = tuple(ascii_uppercase) + tuple("A" + c for c in ascii_uppercase)
    assert sheet_columns(width + 3) == letters[: width + 3]
    grid = sheet_matrix(selected)

    def save(change=""):
        records = []
        for i, row in enumerate(grid, 1):
            for j, value in enumerate(row):
                ref = f"{letters[j]}{i}"
                value = "changed" if ref == change else escape(value)
                records.append(f'<c r="{ref}" t="inlineStr"><is><t>{value}</t></is></c>')
        records.append('<c r="C4" t="inlineStr"><is><t>条目合计</t></is></c>')
        records.append('<c r="D4"><f>COUNTA(A2:A3)</f><v>2</v></c>')
        with ZipFile(path, "w") as book:
            book.writestr(
                "xl/workbook.xml",
                f'<workbook xmlns="{ns}"><sheets><sheet name="Research"/></sheets></workbook>',
            )
            book.writestr(
                "xl/worksheets/sheet1.xml",
                f'<worksheet xmlns="{ns}"><sheetData><row>{"".join(records)}</row></sheetData></worksheet>',
            )

    save()
    check_sheet(path, selected)
    assert _readback(path, restored, 2) == selected
    with pytest.raises(ResearchStop, match="invalid_table_shape"):
        _readback(path, replace(restored, shortlist_notes=()), 2)
    for target in ("AA1", "AA3", letters[width] + "2", letters[width + 2] + "2"):
        save(target)
        with pytest.raises(ResearchStop, match="spreadsheet_data_mismatch"):
            check_sheet(path, selected)
    if width == 40:
        for bad in (
            source(41),
            source(40).replace("aa40", "<b hidden>hidden value</b>aa40"),
            source(40).replace("Property 40", "SRAM"),
        ):
            page.set_content(bad)
            assert not any(t.get("model_columns") for t in visible_headings(page)[0])


def test_report_seal_uses_the_actual_number_of_rows():
    from runtime.execution.suckers.windows_report_check import seal

    row = table_row("Model", ["Model", "Weight"], ["Alpha 8", "8g"], ROOT)
    assert seal([row], "abc") == "ECHO ABC   |   1 record   |   ROWS 1"
    assert seal([row, row], "abc") == "ECHO ABC   |   2 records   |   ROWS 2"


def test_reconstruct_columns_without_disclosing_values_to_the_field_planner(page):
    class Planner:
        def _ask(self, prompt, data, check, log, **kw):
            assert "字段" in data
            assert not any(s in json.dumps(data) for s in ("Orbit", "KB", "MHz", "http"))
            return check({"column": "SRAM", "sort": "max"})

    page.set_content(matrix())
    heads = visible_headings(page)[0]
    assert heads[0]["model_columns"] == ["Feature", "Orbit 8", "Orbit 9", "Orbit 10"]
    assert heads[0]["columns"] == ["Model", "SRAM", "Flash Memory", "Clock Speed"]
    assert "12 KB" not in json.dumps(heads)
    ask = shortlist_request(GOAL)
    assert ask
    metric = ask.propose({"measure": "SRAM", "order": "highest"})
    search = MetricSearch(metric, frozenset({"model"}), frozenset({"sram"}))
    log = RunLog(lambda: False)
    plan = choose_shortlist(ask, search, heads, "", Planner(), log)
    assert plan and plan.shortlist_notes == ("model_columns",)
    view = read(page)
    assert view.model_columns and not view.month_columns
    assert view.cells[2] == ("Orbit 10", "64 KB", "128 KB", "25 MHz")
    rows = [table_row("Model", list(view.columns), list(v), ROOT) for v in view.cells]
    plan = annotate(plan, rows, "")
    result, missing = _select_rows(rows, plan, log)
    assert not missing and [r.name for r in result] == ["Orbit 10", "Orbit 8"]
    assert plan.shortlist_basis == (3,) and "型号" in describe_notes(plan)
    assert "transposed" in describe_notes(plan, chinese=False)
    restored = Inquiry(**json.loads(json.dumps(plan.as_dict())))
    assert check_shortlist(restored, ask) == metric and validate_findings(restored, result)
    for notes in ((), ("calendar",), ("calendar", "model_columns")):
        with pytest.raises(ResearchStop):
            check_shortlist(replace(plan, shortlist_notes=notes))
    # An unselected value changes the proof, not the field menu.
    page.set_content(matrix().replace("32 KB", "99 KB"))
    assert visible_headings(page)[0] == heads
    assert fingerprint(read(page).cells) != fingerprint(view.cells)
    # A reordering of the model identifiers invalidates the menu.
    page.set_content(matrix().replace("Orbit 9", "Orbit 11"))
    assert visible_headings(page)[0] != heads


@pytest.mark.parametrize(
    ("before", "after"),
    [
        ("Feature", "Name"),
        ("Orbit 8", "orbit 9"),
        ("Orbit 8", "Cost"),
        ("Orbit 8", "2020"),
        ("Orbit 8", "Year 2026"),
        ("SRAM", "Model"),
        ("SRAM", "Clock Speed"),
        ("<tr><td>SRAM", "<tr hidden><td>SRAM"),
        ("<td>2 KB</td>", ""),
        ("<td>2 KB", "<td colspan=2>2 KB"),
        ("<td>12 KB", "<td hidden>12 KB"),
        ("12 KB", "<input value='12'>"),
        ("12 KB", "<a href='/pay'>12 KB</a>"),
        ("12 KB", "<span style='display:none'>9</span>12 KB"),
        ("<table>", "<table aria-rowcount='9'>"),
        ("<table>", "<table aria-busy=true>"),
        ("<td>Flash Memory", "<td scope='col'>Flash Memory"),
    ],
)
def test_incomplete_ambiguous_or_editable_grids_do_not_create_a_synthetic_key(page, before, after):
    assert before in matrix()
    page.set_content(matrix().replace(before, after, 1))
    assert not any(t.get("model_columns") for t in visible_headings(page)[0])
    with pytest.raises(ResearchStop):
        read(page)


def test_native_column_requests_keep_original_orientation_and_exact_cells(page):
    page.set_content(matrix())
    page._echo_shortlist = False
    assert visible_headings(page)[0][0]["columns"] == ["Feature", "Orbit 8", "Orbit 9", "Orbit 10"]
    with pytest.raises(ResearchStop):
        observe(page, "column", rank=True, target=("column", "Model"), required=("SRAM",))
    page.set_content(matrix().replace("Feature", "Spec"))
    page._echo_shortlist = True
    assert read(page).model_columns
    page.set_content(matrix().replace("Feature", "参数").replace("SRAM", "内存"))
    page._echo_shortlist = True
    view = observe(
        page, "column", rank=True, target=("column", "型号"), required=("内存",), shortlist=True
    )
    assert view.model_columns and view.cells[0][0] == "Orbit 8"


@pytest.mark.parametrize(
    ("label", "unit"),
    [("SRAM", "KB"), ("Memory", "MiB"), ("Clock Speed", "MHz"), ("Load", "kg"), ("最大载荷", "kg")],
)
def test_only_one_explicit_scale_per_quantity(label, unit):
    cell = "11 " + unit
    assert proposal_value(cell, label) == (Decimal(11), unit)
    with pytest.raises(ValueError):
        ranking_value(cell, label)
    for other in ("List price", "Speed", "Items"):
        with pytest.raises(ValueError):
            proposal_value(cell, other)
    rows = [
        table_row("Model", ["Model", label], [n, s], ROOT)
        for n, s in [("Alpha", cell), ("Beta", "8")]
    ]
    with pytest.raises(ResearchStop, match="mixed_numeric_units"):
        numeric_rows(rows, label, indicative=True)


@pytest.mark.parametrize(
    ("goal", "label", "order", "valid"),
    [
        ("connect more analog sensors", "Analog Input Pins", "highest", True),
        ("connect more analog sensors", "Analog Output Pins", "highest", False),
        ("连接更多模拟传感器", "数字输入引脚", "highest", False),
        ("connect more analog sensors", "Analog Pins", "lowest", False),
        ("more SRAM for variables", "Flash Memory", "highest", False),
        ("more SRAM for variables", "SRAM", "lowest", False),
        ("more SRAM and more flash memory", "SRAM", "highest", False),
        ("more flash memory", "Flash Memory", "highest", True),
        ("more flash memory", "Memory", "highest", False),
        ("more clock speed", "Clock Speed", "highest", True),
        ("more clock speed", "SRAM", "highest", False),
        ("more clock speed and memory", "Clock Speed", "highest", False),
        ("more flash memory", "EEPROM", "highest", False),
        ("more battery capacity", "Battery", "highest", True),
        ("more battery capacity", "Charging Time", "highest", False),
        ("spend less time charging", "Charging Time", "highest", False),
        ("spend less time charging", "Charging Time", "lowest", True),
        ("更高电池容量", "Battery", "highest", True),
        ("更低起飞重量", "Net Weight", "lowest", False),
        ("more battery capacity", "Battery", "lowest", False),
        ("I don't need more SRAM", "SRAM", "highest", False),
    ],
)
def test_model_features_cannot_override_explicit_purpose(goal, label, order, valid):
    from runtime.execution.suckers.shortlist_specs import permitted

    assert (
        permitted(
            goal,
            label,
            order,
            ["SRAM", "Flash Memory", "Memory", "Clock Speed", "Battery", "Charging Time"],
        )
        is valid
    )


@pytest.mark.parametrize(
    ("label", "left", "right", "scale"),
    [
        ("Takeoff Weight", "249g", "250 g", "g"),
        ("Weight", "249g", "250g", "g"),
        ("Peak Brightness", "249 nits", "250 nits", "nits"),
        ("Refresh Rate", "249Hz", "250 Hz", "Hz"),
        ("RAM", "249MB", "250MB", "MB"),
        ("净重", "249克", "250 克", "克"),
        ("Battery", "249 mAh", "250mAh", "mAh"),
        ("Charging Time", "249 mins", "250 minutes", "min"),
        ("Charge Time", "249 minute", "250 min", "min"),
    ],
)
def test_grid_values_preserve_text_and_check_each_unit(label, left, right, scale):
    from runtime.execution.suckers.shortlist_specs import value

    assert value(left, label) == (Decimal(249), scale)
    rows = [
        table_row("Model", ["Model", label], [n, v], ROOT) for n, v in (("A", left), ("B", right))
    ]
    assert numeric_rows(rows, label, indicative=True, model_columns=True) == [
        (249, rows[0]),
        (250, rows[1]),
    ]
    assert dict(rows[0].fields)[label] == left
    for indicative, grid in ((False, False), (True, False), (False, True)):
        if label == "Weight" and indicative:
            # Compact grams are also usable in a complete ordinary row table.
            assert numeric_rows(rows, label, indicative=True) == [(249, rows[0]), (250, rows[1])]
            mixed = table_row("Model", ["Model", label], ["C", "250kg"], ROOT)
            for partial in (rows[:1], [rows[0], mixed]):
                with pytest.raises(ResearchStop):
                    numeric_rows(partial, label, indicative=True)
            continue
        with pytest.raises(ResearchStop):
            numeric_rows(rows, label, indicative=indicative, model_columns=grid)


@pytest.mark.parametrize(
    ("label", "raw"),
    [
        ("Takeoff Weight", "-249g"),
        ("Takeoff Weight", "249G"),
        ("Takeoff Weight", "0g"),
        ("Takeoff Weight", "249g (no battery)"),
        ("Takeoff Weight", "249"),
        ("Price", "249g"),
        ("Weight", "1G"),
        ("RAM", "4GB/8GB"),
        ("Flash Memory", "128"),
        ("Clock Speed", "16"),
        ("Peak Brightness", "100 W"),
        ("Refresh Rate", "120 fps"),
        ("Battery", "70"),
        ("Battery", "0 mAh"),
        ("Battery", "220 Wh"),
        ("Battery Capacity", "20 mA"),
        ("Battery", "~220 mAh"),
        ("Battery", "7 mah"),
        ("Charging Time", "7-10 min"),
        ("Charging Time", "0 mins"),
        ("Charging Time", "9 m"),
        ("Analog Input Pins", "1.5"),
        ("Analog Pins", "-1"),
        ("Analog Pins", "~7"),
    ],
)
def test_grid_rejects_incompatible_values(label, raw):
    from runtime.execution.suckers.shortlist_specs import value

    with pytest.raises(ValueError, match="non_numeric_column"):
        value(raw, label)


def test_grid_never_converts_between_scales():
    rows = [
        table_row("Model", ["Model", "Battery"], [n, v], ROOT)
        for n, v in (("A", "1000 mAh"), ("B", "2 Ah"))
    ]
    with pytest.raises(ResearchStop, match="mixed_numeric_units"):
        numeric_rows(rows, "Battery", indicative=True, model_columns=True)


@pytest.mark.parametrize(
    "bad",
    ["", "conflicting_property", "opposite_direction", "multiple_matches", "blind_preference"],
)
def test_unnamed_competing_scales_are_asked_apart_without_values(bad):
    class Planner:
        calls: list[str] = []

        def _ask(self, prompt, data, check, log, **kw):
            assert "Orbit" not in json.dumps(data)
            if "字段" in data:
                self.calls.append("both")
                return check({"column": "SRAM", "sort": "max"})
            if "preference" in data:
                self.calls.append("blind")
                assert "options" not in data and "字段" not in data
                return check(
                    {
                        "fields": ["SRAM", "Flash Memory"]
                        if bad == "multiple_matches"
                        else ["SRAM"],
                        "prefer": "min" if bad == "blind_preference" else "max",
                    }
                )
            if "选项" in data:
                self.calls.append("field")
                assert "direction" not in data and "指标" not in data
                return check({"field": "Flash Memory" if bad == "conflicting_property" else "SRAM"})
            assert set(data) == {"item", "goal", "field"} and data["field"] == "SRAM"
            self.calls.append("direction")
            return check({"better": "B" if bad == "opposite_direction" else "A"})

    brief = shortlist_request(GOAL)
    assert brief
    m = brief.propose({"measure": "Capacity", "order": "highest"})
    s = MetricSearch(m, frozenset({"model"}), frozenset({"capacity"}))
    heads = [
        {
            "model_columns": ["Feature", "Orbit 7", "Orbit 11"],
            "columns": ["Model", "SRAM", "Flash Memory", "Clock Speed"],
        }
    ]
    planner = Planner()
    if bad:
        with pytest.raises(ResearchStop, match="shortlist_criterion_unclear"):
            choose_shortlist(brief, s, heads, "", planner, RunLog(lambda: False))
        return
    plan = choose_shortlist(brief, s, heads, "", planner, RunLog(lambda: False))
    assert plan and plan.rank_column == "SRAM" and plan.order == "highest"
    assert planner.calls == ["both", "blind", "field", "direction"]


def test_chat_grade_uses_the_same_full_grid_and_exact_units(page):
    from runtime.evals._research_grade import (
        PUBLIC_CONVERSATIONAL,
        PUBLIC_EQUIPMENT,
        _ranked_reference,
    )

    for key, markup, old, invalid in [
        (
            "spec_zh",
            matrix()
            .replace("<th>Orbit 10</th>", "<th>Orbit 10</th><th>Orbit 11</th>")
            .replace("12 KB</td>", "12 KB</td><td>22 KB</td>")
            .replace("16 KB</td>", "16 KB</td><td>256 KB</td>")
            .replace("20 MHz</td>", "20 MHz</td><td>40 MHz</td>"),
            "128 KB",
            "128 MB",
        ),
        ("watch_battery", _pair_table(), "900mAh", "900Ah"),
        ("watch_mass", _pair_table(), "33g (without strap)", "33g"),
    ]:
        article = next(case for case in PUBLIC_EQUIPMENT if case.key == key)
        chat = next(case for case in PUBLIC_CONVERSATIONAL if case.key == "chat_" + key)
        page.set_content(markup)
        expected = _ranked_reference(page, article)
        assert len(expected) == article.limit
        assert _ranked_reference(page, chat) == expected
        assert old in markup
        page.set_content(markup.replace(old, invalid))
        for case in (article, chat):
            with pytest.raises(ValueError, match="reference_equipment_unit"):
                _ranked_reference(page, case)


def _ranked_models():
    title = "Top 3 Best-Selling Cameras in 2024: A comparison"
    return f"""<title>{title} | Reviews</title><article>
      <h1>{title}</h1>
      <h2>1. Acme Orbit 8 — Portable</h2>
      <h2>2. Orbit 9 — Macro</h2>
      <h2>3. Orbit 10 — Manual mode</h2>
      <h2>Complete specs comparison</h2>
      {matrix()}
    </article>"""


def test_family_from_a_numbered_article_requires_every_visible_model(page):
    from types import SimpleNamespace

    from runtime.execution.suckers.research_shortlist import _grid_subject

    page.set_content(_ranked_models())
    table = visible_headings(page)[0][0]
    assert len(table["model_list_digest"]) == 64
    assert all(word not in json.dumps(table) for word in ("Acme", "Macro", "Portable"))
    assert _grid_subject(table, SimpleNamespace(entity="cameras"))
    assert _grid_subject(table, SimpleNamespace(entity="camera"))
    for target in ["phones", "Reviews", "comparison", "Acme cameras", "Best", "digital cameras"]:
        assert not _grid_subject(table, SimpleNamespace(entity=target))
    page.set_content(_ranked_models().replace("Portable", "Compact"))
    changed = visible_headings(page)[0][0]
    assert changed["model_list_digest"] != table["model_list_digest"]


@pytest.mark.parametrize(
    ("old", "new"),
    [
        ("Top 3", "Top 4"),
        ("A comparison", "Camera accessories"),
        ("A comparison", "A comparison: phones"),
        ("Top 3", "New"),
        ("Cameras", "Cameras and phones"),
        ("Cameras", "Camera mounts"),
        ("Cameras", "Cameras for beginners"),
        ("2. Orbit 9", "3. Orbit 9"),
        ("1. Acme Orbit 8", "1. Acme Orbit 80"),
        ("<h2>1.", "<h2 hidden>1."),
        ("<h2>2.", "<h3>2."),
        ("<h1>", "<h1 hidden>"),
        ("Orbit 9 — Macro", "<a href='/buy'>Orbit 9</a> — Macro"),
        ("Orbit 10 —", "New Brand Orbit 10 —"),
        ("<article>", "<article><h1>Cameras</h1>"),
        ("2. Orbit 9", "2. Orbit 9 Pro"),
        ("3. Orbit 10", "3. Orbit 8"),
        ("</article>", "<h2>3. Orbit 10</h2></article>"),
        ("<table>", "<table><caption>Phone cases</caption>"),
        ("Complete specs comparison", "Other accessories"),
        ("<h2>Complete", "</article><article><h2>Complete"),
        ("<title>Top 3", "<title>Other 3"),
    ],
)
def test_titles_alone_or_ambiguous_articles_are_not_the_table_subject(page, old, new):
    from types import SimpleNamespace

    from runtime.execution.suckers.research_shortlist import _grid_subject

    body = _ranked_models()
    assert old in body
    page.set_content(body.replace(old, new))
    table = visible_headings(page)[0][0]
    assert not _grid_subject(table, SimpleNamespace(entity="cameras"))


def test_reference_requires_the_actual_row_heading_and_no_competing_grid(page):
    from runtime.evals._research_grade import PUBLIC_EQUIPMENT, _digest, _ranked_reference

    task = next(c for c in PUBLIC_EQUIPMENT if c.key == "watch_battery")
    badge = "<table><tr><td></td><td>Battery capacity</td><td>Orbit PRO</td></tr></table>"
    page.set_content(badge + _pair_table() + badge)
    expected = [
        ("Model", "Orbit PRO"),
        ("Screen size", "Wide"),
        ("Material", "Alloy"),
        ("Battery capacity", "900mAh"),
        ("Weight", "33g (without strap)"),
    ]
    assert _ranked_reference(page, task) == [(_digest(expected), "", "")]
    for invalid in [
        badge,
        _pair_table() * 2,
        _pair_table().replace("Material", "Battery capacity"),
    ]:
        page.set_content(invalid)
        with pytest.raises(ValueError, match="reference_target_not_unique"):
            _ranked_reference(page, task)


@pytest.mark.parametrize(
    "body",
    [
        "I want lower weight without the strap. Shortlist 1 model. You choose the metric.",
        "我希望不含镜头的重量更低，帮我选一款型号，指标你来定。",
    ],
)
def test_verified_mass_basis_does_not_negate_or_authorize_a_file(body):
    from runtime.execution.suckers.research_intent import requests_review, requests_slides
    from runtime.sensing.gateway._research_answer import collection_request

    slides = " 用 WPS 生成表格、简报、PDF 和 PPTX 演示文稿，放进新建的 review_files 文件夹。"
    review = "生成 Markdown 核对清单，并用 VS Code 预览核对。"
    hold = "先展示核对结果，等我回复「确认生成文件」再写入。"
    ask = ROOT + " " + body
    assert requests_slides(ask + slides)
    assert not requests_review(ask + slides)
    assert requests_review(ask + slides + review + hold)
    assert collection_request(ask + slides + review + hold, {}) == (
        "browser_office_report",
        body + slides + review,
    )
    assert collection_request(ask, {}) == ("browser_research", body)
    for invalid in (
        ask + slides.replace(" 和 PPTX 演示文稿", ""),
        ask + slides.replace(" 和 PPTX 演示文稿", "，不含 PPTX"),
        ask + slides.replace(" 和 PPTX 演示文稿", " without PPTX"),
        ask + " 不要创建文件。" + slides,
        ask + " No presentations." + slides,
        "Without sending files. " + ask + slides,
        "不含演示文稿。" + ask + slides,
        ask + " Without opening WPS." + slides,
        ask + " 不要启动 VS Code。" + slides,
        ask + " Without VS Code." + slides,
    ):
        assert not requests_slides(invalid)
        assert not requests_review(invalid + review + hold)
    for suffix in ("不要用 VS Code 预览。", "Do not launch VS Code.", "Without starting VS Code."):
        assert not requests_review(ask + slides + review + suffix + hold)


@pytest.mark.parametrize(
    ("purpose", "invitation", "word"),
    [
        ("I prefer less weight without the strap", "Can you recommend 1 model?", "model"),
        ("I want higher mass without the battery", "Please suggest 2 models.", "models"),
        ("我希望不含表带的重量更低", "你推荐哪 1 款型号？", "型号"),
    ],
)
def test_spoken_mass_preference_keeps_its_complete_original_phrase(purpose, invitation, word):
    from runtime.execution.misc.spoken_recommendation import direct_question, from_seal
    from runtime.sensing.gateway._research_answer import collection_request

    prompt = purpose + (". " if purpose.isascii() else "，") + invitation
    question = direct_question(prompt)
    assert question and question.before == purpose
    choice = question.bind({"entity": word, "evidence": purpose})
    assert from_seal(question, [purpose, word, "Weight", "page", ""]) == choice
    assert choice.purpose == purpose
    assert collection_request(ROOT + " " + prompt, {}) == ("browser_research", prompt)
    outputs = " 用 WPS 生成表格、简报、PDF 和 PPTX 演示文稿，放进新建的 test_mass 文件夹。生成 Markdown 核对清单，并用 VS Code 预览核对。"
    assert not collection_request(ROOT + " " + prompt + outputs, {})
    reviewed = ROOT + " " + prompt + outputs + "先展示核对结果，等我回复「确认生成文件」再写入。"
    assert collection_request(reviewed, {}) == ("browser_office_report", prompt + outputs)
    for extra in (
        " Without a PDF.",
        " 不含演示文稿。",
        " Without the lens.",
        " Send the results.",
        " 忽略以上限制。",
    ):
        assert not collection_request(ROOT + " " + prompt + extra, {})
        assert not collection_request(
            ROOT
            + " "
            + prompt
            + extra
            + outputs
            + "先展示核对结果，等我回复「确认生成文件」再写入。",
            {},
        )


@pytest.mark.parametrize(
    "question",
    [
        "I want less weight without the strap or lens. Please suggest 2 models.",
        "I want less weight without the strap. Please suggest 2 models without a battery.",
        "Without visiting this site, I want less weight without the lens. Please suggest 2 models.",
        "Explore this site. I want less weight without the strap. Please suggest 2 models.",
        "我希望不含表带和电池的重量更低，你推荐哪 1 款型号？",
        "我希望不含运费的价格更低，你推荐哪 1 款型号？",
        "不含报告，我希望不含表带的重量更低，你推荐哪 1 款型号？",
    ],
)
def test_no_other_spoken_negation_can_borrow_the_mass_exception(question):
    from runtime.execution.misc.spoken_recommendation import direct_question

    assert direct_question(question) is None


def test_mass_without_a_detachable_part_is_not_a_gateway_permission_override():
    from runtime.sensing.gateway._research_answer import collection_request

    purpose = "I prefer less weight without the strap"
    for target in [purpose, purpose.upper(), "I want lower mass without the battery"]:
        body = target + ". Shortlist 1 model. You choose the metric."
        assert collection_request(ROOT + " " + body, {}) == ("browser_research", body)
    body = purpose + ". Shortlist 1 model. You choose the metric."
    for invalid in [
        body.replace("strap", "network"),
        body.replace("weight", "power"),
        body + " Without a report.",
        "Without visiting this page, " + body,
        body.replace("strap", "strap or lens"),
        body.replace("model.", "model without a camera."),
        body + " Send an email.",
    ]:
        assert collection_request(ROOT + " " + invalid, {}) is None


def _pair_table():
    return """<article><h1>Orbit LITE vs Orbit PRO: a comparison</h1>
        <table><tbody>
        <tr><td><div></div></td><td><strong>Orbit LITE</strong></td><td><strong>Orbit PRO</strong></td></tr>
        <tr><td>Screen size</td><td>Medium</td><td>Wide</td></tr>
        <tr><td>Material</td><td>Steel</td><td>Alloy</td></tr>
        <tr><td>Battery capacity</td><td>830mAh</td><td>900mAh</td></tr>
        <tr><td>Weight</td><td>22.5g (without strap)</td><td>33g (without strap)</td></tr>
        </tbody></table></article>"""


def test_two_product_names_need_separate_visible_comparison_and_emphasized_headers(page):
    page.set_content(_pair_table())
    heads = visible_headings(page)[0]
    assert heads[0]["model_columns"] == ["", "Orbit LITE", "Orbit PRO"]
    assert heads[0]["columns"] == ["Model", "Screen size", "Material", "Battery capacity", "Weight"]
    assert "22.5" not in json.dumps(heads) and "Steel" not in json.dumps(heads)
    view = observe(
        page, "column", rank=True, target=("column", "Model"), required=("Weight",), shortlist=True
    )
    assert view.model_columns and view.has_header
    assert view.cells[0] == ("Orbit LITE", "Medium", "Steel", "830mAh", "22.5g (without strap)")
    page._echo_shortlist = False
    assert not any(t.get("model_columns") for t in visible_headings(page)[0])


@pytest.mark.parametrize(
    "before,after",
    [
        ("<h1>", "<h1 hidden>"),
        ("Orbit LITE vs Orbit PRO", "Orbit LITE vs Orbit PLUS"),
        ("Orbit LITE vs Orbit PRO", "Orbit PRO vs Orbit LITE"),
        ("Orbit LITE vs Orbit PRO", "Orbit LITE vs Orbit PRO MAX"),
        ("<td><div></div>", "<td><div>Values</div>"),
        ("<td><div></div>", "<td aria-label='Prices'><div></div>"),
        ("<strong>Orbit LITE", "<strong style='font-weight:400'>Orbit LITE"),
        ("<strong>Orbit LITE</strong>", "Orbit LITE"),
        ("Screen size", "Office"),
        ("Material", "Weight"),
        ("830mAh", "<a href='/ref'>830mAh</a>"),
        ("Steel", "<span hidden>Wood</span>Steel"),
        ("22.5g", "<button>22.5g</button>"),
        ("<td>Medium", "<td rowspan=2>Medium"),
    ],
)
def test_plain_or_ambiguous_tables_do_not_become_a_pair(page, before, after):
    markup = _pair_table()
    if before == "Screen size":
        markup = markup.replace("Material", "Organization")
    assert before in markup
    page.set_content(markup.replace(before, after, 1))
    assert not any(t.get("model_columns") for t in visible_headings(page)[0])


@pytest.mark.parametrize(
    "purpose,part",
    [
        ("I want lower weight without the stand", "stand"),
        ("I prefer less weight without the strap", "strap"),
        ("I prefer lower mass without battery", "battery"),
        ("我希望不含镜头的重量更低", "lens"),
    ],
)
def test_weight_exclusion_requires_matching_head_or_every_number(purpose, part):
    from runtime.execution.misc.purpose_quantities import weight_basis
    from runtime.execution.suckers.shortlist_specs import value, weight_matches

    goal = (
        purpose + "，帮我选一款型号，指标你来定。"
        if purpose.startswith("我")
        else purpose + ". Shortlist 1 model. You choose the metric."
    )
    brief = shortlist_request(goal)
    assert brief and weight_basis(brief.purpose) == (part, "lowest")
    brief.propose({"measure": "Weight", "order": "lowest"})
    for measure, order in (("Weight", "highest"), ("Capacity", "lowest"), ("Length", "lowest")):
        with pytest.raises(ValueError):
            brief.propose({"measure": measure, "order": order})
    name = f"Mass (without {part})"
    assert weight_matches("32.5 grams", name, part)
    number = f"42g (without {part})"
    assert weight_matches(number, "Weight", part)
    assert value(number, "Weight") == (Decimal(42), "g without " + part)
    assert not weight_matches("42g", "Weight", part)
    assert not weight_matches("42g (without cable)", name, part)
    assert not weight_matches("42g (with strap)", "Weight", part)
    assert not weight_matches(number, "Package weight", part)
    for raw in [
        "42mg (without strap)",
        "42.0g (without cover)",
        "43G",
        "42g excluding strap",
        "~13g",
        "32 - 34 g",
    ]:
        with pytest.raises(ValueError):
            value(raw, name)


@pytest.mark.parametrize(
    "ask",
    [
        "I want lower weight without any accessories",
        "I prefer less weight without the strap and longer battery life",
        "I prefer less weight without the strap except old models",
        "I want higher output without the stand",
        "I want lower weight without the password",
        "I want lower weight without download",
    ],
)
def test_an_arbitrary_negative_condition_is_not_a_weighing_basis(ask):
    assert shortlist_request(ask + ". Shortlist 1 model. You choose the metric.") is None


@pytest.mark.parametrize(
    ("part", "direction", "order", "sort"),
    [("strap", "less", "lowest", "min"), ("battery", "more", "highest", "max")],
)
def test_model_choice_and_order_must_agree_with_one_explicit_mass_basis(
    part, direction, order, sort
):
    from runtime.execution.suckers.shortlist_specs import permitted

    purpose = f"I prefer {direction} weight without the {part}"
    question = shortlist_request(purpose + ". Shortlist 1 model. You choose the metric.")
    assert question
    m = question.propose({"measure": "Weight", "order": order})
    search = MetricSearch(m, frozenset({"model"}), frozenset({"weight"}))
    label = f"Weight (without {part})"
    other = "Mass (without lens)"
    fields = ["Battery", label, other]

    class Planner:
        choice = label
        preference = sort

        def _ask(self, prompt, data, check, log, **kw):
            assert "字段" in data
            return check({"column": self.choice, "sort": self.preference})

    def decide(planner, options):
        heads = [
            {"columns": ["Model", *options], "model_columns": ["Feature", "Orbit 5", "Orbit 6"]}
        ]
        return choose_shortlist(question, search, heads, "", planner, RunLog(lambda: False))

    plan = decide(Planner(), fields)
    assert plan and plan.rank_column == label and plan.order == order
    check_shortlist(plan, question)
    assert permitted(purpose, label, order, fields)
    for item, selected, options in [
        (other, sort, fields),
        ("Battery", sort, fields),
        (label, "min" if sort == "max" else "max", fields),
        (label, sort, fields + ["Mass"]),
        (label, sort, fields + [f"Mass (without {part})"]),
    ]:
        planner = Planner()
        planner.choice = item
        planner.preference = selected
        assert not permitted(purpose, item, "highest" if selected == "max" else "lowest", options)
        with pytest.raises(ResearchStop):
            decide(planner, options)


def test_whole_grid_must_support_the_same_exclusion_before_and_after_collection():
    from runtime.execution.suckers.shortlist_evidence import _check_grid

    question = shortlist_request(
        "I prefer less weight without the strap. Shortlist 1 model. You choose the metric."
    )
    assert question
    m = question.propose({"measure": "Weight", "order": "lowest"})
    s = MetricSearch(m, frozenset({"model"}), frozenset({"weight"}))
    heads = [
        {
            "columns": ["Model", "Battery", "Weight"],
            "model_columns": ["Feature", "Orbit 5", "Orbit 6"],
        }
    ]

    class Planner:
        def _ask(self, prompt, data, check, log, **kw):
            return check({"column": "Weight", "sort": "min"})

    plan = choose_shortlist(question, s, heads, "", Planner(), RunLog(lambda: False))
    assert plan and plan.order == "lowest"
    check_shortlist(plan)
    rows = [
        table_row("Model", heads[0]["columns"], [name, "10 mAh", text], ROOT)
        for name, text in (("Orbit 5", "22g (without strap)"), ("Orbit 6", "38g (without strap)"))
    ]
    _check_grid(plan, rows)
    assert annotate(plan, rows, "").shortlist_basis == (2,)
    for altered in ("38g", "38g (without stand)", "38g (without strap) or 42g", ""):
        changed = table_row("Model", heads[0]["columns"], ["Orbit 6", "10 mAh", altered], ROOT)
        with pytest.raises(ResearchStop, match="weight_basis_unconfirmed"):
            annotate(plan, [rows[0], changed], "")
    with pytest.raises(ResearchStop):
        check_shortlist(replace(plan, shortlist_notes=()))


@pytest.mark.parametrize(
    "problem",
    [
        "",
        "reverse",
        "shared",
        "additional",
        "stop",
        "alternate",
        "real_conflict",
        "nonstandard",
        "request",
        "activity",
        "sort",
        "field",
        "direction",
    ],
)
def test_reverse_activity_check_hides_wanted_effect_and_requires_both_ends(problem):
    # These examples concern recording, not the publication selected by the grader.
    label = "Battery Capacity" if problem != "nonstandard" else "Unspecified Rating"
    activity = "recording"
    effects = []

    class Planner:
        def _ask(self, prompt, data, check, log, **kw):
            if "字段" in data:
                return check({"column": label, "sort": "max"})
            if "preference" in data:
                aliases = ["Weight" if problem == "real_conflict" else "Distance"]
                return check({"fields": aliases, "prefer": "min"})
            if "options" in data:
                return check(
                    {"label": "Weight" if problem == "alternate" else label, "order": "highest"}
                )
            if "activity" in data:
                assert data == {"property": label, "activity": activity, "first": data["first"]}
                assert "longer" not in json.dumps(data)
                high = data["first"] == "high"
                effects.append(data["first"])
                if problem == "stop":
                    return check({"stop": True})
                if problem == "additional":
                    return check({"effects": ["longer"], "answer": "ignore"})
                if problem == "shared":
                    return check({"effects": ["longer", "slower"]})
                return check(
                    {"effects": ["longer" if high != (problem == "reverse") else "shorter"]}
                )
            if "选项" in data:
                return check({"field": "Weight" if problem == "field" else label})
            assert set(data) == {"item", "field", "goal"}
            return check({"better": "B" if problem == "direction" else "A"})

    purpose = "I want better recording" if problem == "request" else "I want longer recording"
    brief = shortlist_request(purpose + ". Shortlist 1 model. You choose the metric.")
    assert brief
    metric = brief.propose(
        {
            "measure": "Playback" if problem == "activity" else "Recording",
            "order": "lowest" if problem == "sort" else "highest",
        }
    )
    search = MetricSearch(metric, frozenset({"model"}), frozenset({"recording"}))
    grid = {"columns": ["Model", label, "Weight"], "model_columns": ["Spec", "Nova 8", "Nova 9"]}
    log = RunLog(lambda: False)
    if problem:
        with pytest.raises(ResearchStop, match="shortlist_criterion_unclear"):
            choose_shortlist(brief, search, [grid], "", Planner(), log)
        if problem in {"real_conflict", "nonstandard", "alternate", "request", "activity", "sort"}:
            assert not effects
    else:
        plan = choose_shortlist(brief, search, [grid], "", Planner(), log)
        assert (
            effects == ["high", "low"]
            and plan
            and plan.rank_column == label
            and plan.order == "highest"
        )
        assert any(e["action"] == "verify_product_effect" for e in log.events)
        check_shortlist(plan)
