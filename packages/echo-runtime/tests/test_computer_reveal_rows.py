"""Full-table rankings must prove what was hidden before local disclosure."""

from __future__ import annotations

import json

import pytest
from playwright.sync_api import sync_playwright

from runtime.execution.suckers.browser_research import ResearchState, navigate
from runtime.execution.suckers.browser_research_dom import observe
from runtime.execution.suckers.browser_research_model import ResearchPlanner
from runtime.execution.suckers.browser_verified_task import _launch
from runtime.execution.suckers.research_contract import ResearchStop, RunLog
from runtime.platform.models.llm import ModelResponse
from tests.conftest import requires_chromium

_URL = "https://guide.example.org/visits"
_HTML = """<!doctype html><meta charset="utf-8"><title>Travel guide</title>
<main>
<div><table><thead><tr><th>Park</th><th>Tickets</th></tr></thead>
<tbody><tr><td>West</td><td>1</td></tr><tr hidden><td>Other</td><td>9</td></tr></tbody>
</table><button type="button" id="other">Show 1 more row</button></div>
<div id="group"><div><table id="data">
<thead><tr><th>City</th><th>Visits 2024</th><th>Visits 2023</th></tr></thead>
<tbody>
<tr><td>Spring</td><td>11</td><td>10</td></tr>
<tr><td>Fall</td><td>32</td><td>30</td></tr>
<tr hidden><td>Winter</td><td>1,999</td><td>500</td></tr>
<tr hidden><td>Summer</td><td>101</td><td>1</td></tr>
</tbody></table></div><button id="expand" type="button">Show 2 more rows</button></div></main>
<script>
window.clicks=0;
document.querySelector('#other').addEventListener('click',()=>window.clicks+=100);
document.querySelector('#expand').addEventListener('click',function(){
  window.clicks++;
  const table=document.querySelector('#data');
  for(const row of table.rows)row.hidden=false;
  this.hidden=true;
});
</script>"""


@pytest.fixture(scope="module")
def chromium():
    requires_chromium()
    with sync_playwright() as pw, _launch(pw.chromium) as browser:
        yield browser


@pytest.fixture
def page(chromium):
    with chromium.new_context(offline=True, service_workers="block") as ctx:
        browser_page = ctx.new_page()

        def dispatch(route):
            if route.request.url != _URL:
                browser_page._echo_tab_network = True
                route.abort()
            else:
                route.fulfill(content_type="text/html", body=_HTML)

        ctx.route("**/*", dispatch)
        browser_page.goto(_URL)
        browser_page._echo_public_context = True
        yield browser_page


_EMPTY_ROW = """<main>
<h2>Active venues</h2><section>
<label>Area <select><option value="">All</option><option value="N">North</option></select></label>
<input type="search" placeholder="Venue">
<label>Sort <select><option value="seats">Seats (largest first)</option></select></label>
<p role="status">Showing 2 of 2</p>
<div><table><thead><tr><th>Venue</th><th>Opened</th></tr></thead><tbody>
<tr><th>Front</th><td>2010</td></tr>
<tr><th>West</th><td>2020</td></tr>
<tr hidden data-list-empty><td colspan="2">No matches</td></tr>
</tbody></table></div>
</section>
<h2>Historic venues</h2><section><table>
<thead><tr><th>Venue</th><th>Opened</th></tr></thead>
<tbody><tr><th>East</th><td>2024</td></tr></tbody>
</table></section>
</main><script>
window.activations=0;
for(const k of ["change","click","input","submit"])document.addEventListener(k,()=>activations++);
</script>"""


def _active_table(page):
    return observe(
        page,
        "column",
        rank=True,
        target=("column", "Venue"),
        required=("Opened",),
        section="Active venues",
        shortlist=True,
        expand=(_URL, RunLog(lambda: False)),
    )


@pytest.mark.parametrize(
    ("caption", "prior", "partial"),
    [
        ("Fastest rides, places 2 to 4", "", True),
        ("Ranks #1–#5", "", True),
        ("第 2 至第 4 名", "", True),
        ("", "<h3>Positions 4 through 6</h3>", True),
        ("", "<p>速度排行第 3 名到第 5 名</p>", True),
        ("Places 1 to 3", "", True),
        ("Top 3 by speed", "", True),
        ("过山车速度前3位", "", True),
        ("Rank 2-4", "", True),
        ("2019–2024", "", False),
        ("", "<p>2 to 4 people</p>", False),
        ("", "<h3 hidden>Places 2 to 4</h3>", False),
        ("", "<h2>Places 2 to 4</h2><h2>Complete records</h2>", False),
    ],
)
def test_explicit_partial_ranking_never_substitutes_for_the_whole_list(
    page, caption, prior, partial
):
    page.set_content(
        "<main><h1>Directory</h1><div>Winner: North</div>"
        + prior
        + f"<table><caption>{caption}</caption>"
        "<thead><tr><th>No.</th><th>Ride</th><th>Speed</th></tr></thead>"
        "<tbody><tr><td>2</td><td>East</td><td>12</td></tr>"
        "<tr><td>3</td><td>South</td><td>10</td></tr>"
        "<tr><td>4</td><td>West</td><td>9</td></tr></tbody></table></main>"
    )

    def inspect_table(choose):
        return observe(
            page,
            "column",
            rank=True,
            shortlist=choose,
            target=("column", "Ride"),
            required=("Speed",),
        )

    # A request scoped to this exact table still reads its literal rows.
    assert len(inspect_table(False).cells) == 3
    if partial:
        with pytest.raises(ResearchStop, match="partial_source_ranking"):
            inspect_table(True)
    else:
        assert len(inspect_table(True).cells) == 3


def test_refresh_cannot_ignore_a_new_partial_ranking_caption(page):
    from runtime.execution.misc.computer_evidence import stop_message

    page.set_content(_EMPTY_ROW)
    page.locator("table").first.evaluate("t=>t.createCaption().textContent='Places 1–2'")
    assert len(_active_table(page).cells) == 2
    page.locator("caption").first.evaluate("c=>c.textContent='Places 2–3'")
    with pytest.raises(ResearchStop, match="partial_source_ranking"):
        _active_table(page)
    for zh, wanted in [(True, "名次"), (False, "positions")]:
        assert wanted in stop_message("needs_user_takeover", "partial_source_ranking", chinese=zh)


def test_only_a_verified_empty_state_can_be_skipped_on_every_read(page):
    from runtime.execution.suckers.browser_research_dom import visible_headings

    page._echo_shortlist = True
    page.set_content(_EMPTY_ROW + '<div aria-modal="true" style="display:none">Unused</div>')
    assert [m.get("section") for m in visible_headings(page)[0]] == [
        "Active venues",
        "Historic venues",
    ]
    assert _active_table(page).cells == (("Front", "2010"), ("West", "2020"))
    page.locator("p").evaluate("p=>{p.textContent='Showing 2 of 3'}")
    with pytest.raises(ResearchStop, match="table_rows_incomplete"):
        _active_table(page)
    assert page.evaluate("activations") == 0


@pytest.mark.parametrize(
    ("orig", "changed"),
    [
        ("Showing 2 of 2", "Showing 2 of 3"),
        ("Showing 2 of 2", "Showing 1 of 1"),
        ('role="status"', 'class="status"'),
        ('role="status"', 'hidden role="status"'),
        ("</p>", '</p><p aria-live="polite">Showing 2 of 2</p>'),
        ("No matches", "<a href='/new'>Also</a>"),
        ('colspan="2"', 'colspan="1"'),
        ('colspan="2"', 'colspan="2" onclick="activations++"'),
        ("data-list-empty", "data-source-id"),
        ("data-list-empty", "data-list-empty onclick='activations++'"),
        ("data-list-empty", "data-list-empty='0'"),
        ("<tr hidden", "<tr hidden><td>Lake</td><td>2024</td></tr><tr hidden"),
        ("<tr hidden data-list-empty>", "<tr hidden data-list-empty><td>Lake</td>"),
        ("<tr hidden data-list-empty>", "<tr style='display:none' data-list-empty>"),
        ('type="search"', 'type="search" value="Hill"'),
        ('option value=""', 'option value="North"'),
        ("Seats (largest first)", "Region: South"),
        ('<p role="status">', '<button type="button">Next</button><p role="status">'),
        ("<h2>Active venues</h2>", "<h2>Active venues</h2>Other choices"),
        ("<h2>Active venues</h2>", "<h2>Active venues</h2><div>Unrelated</div>"),
        ("Historic venues", "Active venues"),
        ("<section>", "<section aria-label='Archive'>"),
        ("<section>", "<section role='region'>"),
        ("<main>", '<main><div aria-modal="true">Choose</div>'),
        ("<main>", "<main><dialog open>Sign in</dialog>"),
        ("<main>", '<main><input type="password">'),
        ("<section>", "<section><h3>Archive</h3>"),
        ("<section>", "<section><table hidden></table>"),
        ("<h2>Active venues</h2>", "<article><h2>Active venues</h2></article>"),
    ],
)
def test_never_skip_a_hidden_result_or_borrow_an_unrelated_title(page, orig, changed):
    assert orig in _EMPTY_ROW
    page.set_content(_EMPTY_ROW.replace(orig, changed, 1))
    with pytest.raises(ResearchStop):
        _active_table(page)
    assert page.evaluate("activations") == 0


def _expand(page, log=None):
    return observe(
        page,
        "column",
        rank=True,
        target=("column", "City"),
        required=("Visits 2024", "Visits 2023"),
        expand=(_URL, log or RunLog(lambda: False)),
    )


@pytest.mark.parametrize("label", ["Show 2 more rows", "再显示 2 行", "展开剩余2行"])
def test_only_reveal_already_present_rows_of_the_right_table_once(page, label):
    page.set_content(_HTML.replace("Show 2 more rows", label))
    log = RunLog(lambda: False)
    result = _expand(page, log)
    assert page.evaluate("clicks") == 1
    assert page._echo_tab_local
    assert [r[0] for r in result.cells] == ["Spring", "Fall", "Winter", "Summer"]
    assert _expand(page, log) == result
    assert page.evaluate("clicks") == 1
    assert len(log.events) == 1 and log.events[0]["revealed"] == 2
    page.set_content(_HTML)
    with pytest.raises(ResearchStop):
        _expand(page)
    assert page.evaluate("clicks") == 0


@pytest.mark.parametrize(
    "replace, replacement",
    [
        ("Show 2 more rows", "Show 3 more rows"),
        ("Show 2 more rows", "Show 2 more rows and sign in"),
        ("Show 2 more rows", "Get more"),
        ('id="expand"', 'id="expand" aria-label="Send"'),
        ('id="expand"', 'id="expand" title="Subscribe"'),
        ('id="expand"', 'id="expand" aria-controls="unknown"'),
        ('id="expand"', 'id="expand" disabled'),
        ('id="expand"', 'id="expand" formaction="/submit"'),
        ('id="expand"', 'id="expand" onclick="window.clicks++"'),
        ('id="expand"', 'id="expand" style="opacity:0"'),
        ('id="expand" type="button"', 'id="expand" type="submit"'),
        ('id="expand" type="button"', 'id="expand"'),
        ('<div id="group">', '<form><div id="group">'),
        ('<div id="group">', '<div id="group"><button type="button">Show 2 more rows</button>'),
        ("<main>", '<div style="position:fixed;inset:0;z-index:9"></div><main>'),
        ("<tr><td>Fall", "<tr hidden><td>Fall"),
    ],
)
def test_no_ranking_from_an_ambiguous_or_partial_table(page, replace, replacement):
    page.set_content(_HTML.replace(replace, replacement))
    with pytest.raises(ResearchStop) as e:
        _expand(page)
    assert e.value.code in ("table_rows_incomplete", "table_target_changed")
    assert page.evaluate("clicks") == 0


@pytest.mark.parametrize(
    "change",
    [
        "table.rows[1].cells[1].textContent='2';",
        "table.rows[3].hidden=true;",
        "table.replaceWith(table.cloneNode(true));",
        "table.rows[4].remove();",
        "table.rows[0].cells[2].textContent='Visits 2012';",
        "fetch('/another').catch(()=>{});",
    ],
)
def test_reject_swaps_scope_changes_and_network_dependency(page, change):
    page.set_content(_HTML.replace("this.hidden=true;", "this.hidden=true;" + change))
    with pytest.raises(ResearchStop) as e:
        _expand(page)
    assert e.value.code in ("table_rows_incomplete", "tab_requires_network")
    assert page.evaluate("clicks") == 1


def test_without_a_grant_or_after_cancellation_no_click_and_no_partial_result(page):
    page._echo_public_context = False
    with pytest.raises(ResearchStop):
        _expand(page)
    page._echo_public_context = True
    with pytest.raises(ResearchStop) as e:
        _expand(page, RunLog(lambda: True))
    assert e.value.status == "cancelled"
    with pytest.raises(ResearchStop):
        observe(page, "column", rank=True, target=("column", "City"))
    assert page.evaluate("clicks") == 0


def test_resume_reveals_again_and_rechecks_winning_and_losing_rows(chromium):
    class Planner:
        def call(self, q):
            query = json.loads(q.messages[-1].content)
            if "goal" in query:
                result = dict(start=2023, end=2024, n=2, direction="increase")
            elif "options" in query:
                year = query["measure"].split()[0]
                result = dict(entity="City", measure=f"Visits {year}")
            elif "entity" in query:
                result = dict(entity=["cities", "city"], measure=["visits"])
            elif "collections" in query:
                result = dict(collect=query["collections"][0]["id"])
            else:
                pytest.fail(str(query))
            return ModelResponse(text=json.dumps(result))

    state = ResearchState()
    question = "List the 2 cities with the largest increase in visits from 2023 to 2024."
    planner = ResearchPlanner(Planner(), "unit")

    def run(html):
        with chromium.new_context(offline=True, service_workers="block") as ctx:
            ctx.route("**/*", lambda r: r.fulfill(content_type="text/html", body=html))
            pg = ctx.new_page()
            pg._echo_public_context = True
            rows = navigate(pg, _URL, question, planner, state, RunLog(lambda: False))
            assert pg.evaluate("clicks") == 1
            return rows

    chosen = run(_HTML)
    assert [r.name for r in chosen] == ["Winter", "Summer"]
    assert run(_HTML) == chosen
    for changed in (
        _HTML.replace("32", "33"),
        _HTML.replace("1,999", "2,000"),
        _HTML.replace("2 more", "3 more"),
    ):
        with pytest.raises(ResearchStop) as e:
            run(changed)
        assert e.value.code == "checkpoint_source_changed"


@pytest.mark.parametrize(
    "action", ["Load more", "View 2 more results", "再显示 2 行", "Show 7 more rows"]
)
def test_no_guessing_if_more_rows_require_a_new_request(page, action):
    html = _HTML.replace("<tr hidden><td>Winter", "<tr><td>Winter").replace(
        "<tr hidden><td>Summer", "<tr><td>Summer"
    )
    page.set_content(html.replace("Show 2 more rows", action))
    with pytest.raises(ResearchStop) as e:
        _expand(page)
    assert e.value.code == "table_rows_incomplete"
    assert page.evaluate("clicks") == 0


_PAGE_SIZE = """<!doctype html><meta charset="utf-8"><title>Catalogue</title>
<main><div class="dt-container" id="cities_wrapper">
<div class="dt-length"><select id="size" aria-controls="cities">
<option value="2">2</option><option value="5">5</option><option value="10">10</option>
</select><label for="size">Entries per page</label></div>
<input type="search" aria-controls="cities">
<table id="cities" class="dataTable"><thead>
<tr><th>City</th><th>Opened</th><th>Region</th></tr></thead>
<tbody><tr><td>Oak</td><td>2004</td><td>West</td></tr>
<tr><td>Elm</td><td>1999</td><td>South</td></tr></tbody></table>
<div id="cities_info" role="status">Showing 1 to 2 of 4 entries</div>
</div></main><script>
window.adjusted=0;
document.getElementById("size").addEventListener("change",function(){
  window.adjusted++;
  const tbl=document.getElementById("cities"), info=document.getElementById("cities_info");
  tbl.tBodies[0].insertAdjacentHTML("beforeend",
    "<tr><td>Ash</td><td>1800</td><td>East</td></tr>"+
    "<tr><td>Pine</td><td>2017</td><td>North</td></tr>");
  info.textContent="Showing 1 to 4 of 4 entries";
  /*post*/
});
</script>"""


def _shortlist_page(page, log=None, rank="Opened"):
    return observe(
        page,
        "column",
        rank=True,
        target=("column", "City"),
        required=(rank,),
        expand=(_URL, log or RunLog(lambda: False)),
        shortlist=True,
    )


def test_full_local_page_size_rechecks_every_entry(page):
    page.set_content(_PAGE_SIZE)
    log = RunLog(lambda: False)
    for _ in range(2):
        view = _shortlist_page(page, log)
        assert view.columns == ("City", "Opened", "Region")
        assert [r[0] for r in view.cells] == ["Oak", "Elm", "Ash", "Pine"]
    assert page.evaluate("adjusted") == 1
    assert page.locator("#size").input_value() == "5"
    assert [e["action"] for e in log.events].count("expand_page_length") == 1


@pytest.mark.parametrize(
    ("old", "new"),
    [
        ("Entries per page", "Apply changes"),
        ('for="size"', 'for="another"'),
        ('id="size"', 'id="size" disabled'),
        ('id="size"', 'id="size" aria-label="Confirm"'),
        ('id="size"', 'id="size" aria-disabled="true"'),
        ('id="size"', 'id="size" onchange="window.adjusted++"'),
        ('id="size"', 'id="size" form="other"'),
        ('aria-controls="cities"', 'aria-controls="other"'),
        ('type="search"', 'type="search" value="Oak"'),
        ('value="5">5', 'value="4">5'),
        ('id="cities_info"', 'id="cities_info" hidden'),
        ('id="cities_info"', 'id="other_info"'),
        ("of 4 entries", "of 11 entries"),
        ("of 4 entries", "of 4 entries (filtered from 8)"),
        ("1 to 2", "2 to 3"),
        ("<main>", '<main><span id="cities"></span>'),
        ("<main>", '<main><span id="size"></span>'),
        ('class="dt-container"', 'class="another"'),
        ('class="dt-length"', 'class="dt-length" aria-disabled="true"'),
        ("<main>", "<main><form>"),
    ],
)
def test_no_first_page_ranking_or_unrelated_control(page, old, new):
    page.set_content(_PAGE_SIZE.replace(old, new))
    with pytest.raises(ResearchStop):
        _shortlist_page(page)
    assert page.evaluate("adjusted") == 0


@pytest.mark.parametrize(
    "change",
    [
        'tbl.rows[1].cells[1].textContent="2029";',
        "tbl.rows[1].replaceWith(tbl.rows[1].cloneNode(true));",
        "tbl.rows[3].hidden=true;",
        'tbl.rows[0].cells[2].textContent="Changed";',
        'info.textContent="Showing 1 to 4 of 6 entries";',
        "this.replaceWith(this.cloneNode(true));",
        'this.value="10";',
        'document.querySelector("input").value="abc";',
        'fetch("/more").catch(()=>{});',
    ],
)
def test_do_not_accept_rebound_page_controls_or_a_remote_action(page, change):
    page.set_content(_PAGE_SIZE.replace("/*post*/", change))
    with pytest.raises(ResearchStop) as e:
        _shortlist_page(page)
    assert e.value.code in ("table_rows_incomplete", "tab_requires_network")
    with pytest.raises(ResearchStop):
        _shortlist_page(page)
    assert page.evaluate("adjusted") == 1


def test_page_size_never_used_outside_the_granted_scope(page):
    page.set_content(_PAGE_SIZE)
    with pytest.raises(ResearchStop):
        observe(
            page,
            "column",
            rank=True,
            target=("column", "City"),
            required=("Opened",),
            shortlist=True,
        )
    page._echo_public_context = False
    with pytest.raises(ResearchStop):
        _shortlist_page(page)
    assert page.evaluate("adjusted") == 0


_SHARED = """<table><thead><tr><th>City</th><th>Opened</th><th>Category</th><th>Score</th></tr></thead>
<tbody><tr><th>Elm</th><td>2026</td><td colspan="2">Not published</td></tr>
<tr><th>Oak</th><td>1991</td><td>Local</td><td>9</td></tr></tbody></table>"""


def test_shared_unavailability_spans_only_unused_status_fields(page):
    from runtime.execution.suckers.browser_research import _digest

    page.set_content(_SHARED)
    view = _shortlist_page(page)
    assert view.cells[0] == ("Elm", "2026", "Not published", "Not published")
    assert view.shared_notes == (0,) and not view.identity_proof
    assert _digest([], shared=view.shared_notes) != _digest([]) != _digest([], "link")
    assert not _shortlist_page(page, rank="Score").cells
    assert not _shortlist_page(page, rank="Category").cells
    assert not observe(
        page, "column", rank=True, target=("column", "City"), required=("Opened",)
    ).cells


@pytest.mark.parametrize(
    ("old", "new"),
    [
        ("Not published", "12"),
        ("Not published", "not published 2026"),
        ("Not published", "<a href='#'>Not published</a>"),
        ('colspan="2"', 'colspan="2" onclick="void 0"'),
        ('colspan="2"', 'colspan="2" aria-label="22"'),
        ('colspan="2"', 'colspan="3"'),
        ("<td>2026</td>", "<td hidden>2026</td>"),
        ("<td>Local</td><td>9</td>", '<td colspan="2">Not published</td>'),
        ("<td>Local</td>", '<td rowspan="2">Local</td>'),
    ],
)
def test_no_numeric_hidden_or_interactive_merged_status(page, old, new):
    page.set_content(_SHARED.replace(old, new))
    assert not _shortlist_page(page).cells


_PAGER = """<!doctype html><meta charset="utf-8"><title>Stations</title>
<main>
<input type="search" id="search">
<div><table id="places"><thead><tr><th>City</th><th>Opened</th></tr></thead>
<tbody><tr><td>West</td><td>1990</td></tr><tr><td>South</td><td>2000</td></tr>
<tr hidden><td>East</td><td>1980</td></tr><tr hidden><td>North</td><td>1960</td></tr>
<tr hidden><td>Central</td><td>1912</td></tr></tbody></table></div>
<div><span id="range">Showing 1–2 of 5</span><nav aria-label="Pagination" id="pages"></nav></div>
</main>
<script>
const table=document.querySelector("table"), nav=document.querySelector("nav");
let index=0;
window.visits=[];
function draw(){
  nav.innerHTML='<button type="button" aria-label="Previous page" '+(index?'':'disabled')+'>‹</button>'+
    [1,2,3].map(n=>'<button type="button" '+(index===n-1?'aria-current="page"':'')+'>'+n+'</button>').join('')+
    '<button type="button" aria-label="Next page" '+(index===2?'disabled':'')+'>›</button>';
}
draw();
/*initial*/
nav.addEventListener("click",e=>{
  visits.push(e.target.getAttribute("aria-label"));
  const delta=e.target===nav.lastElementChild?1:-1;
  index+=delta;
  for(const [i,r] of [...table.tBodies[0].rows].entries())r.hidden=Math.floor(i/2)!==index;
  document.querySelector("#range").textContent="Showing "+(index*2+1)+"–"+Math.min(5,index*2+2)+" of 5";
  draw();
  /*after*/
});
</script>"""


def test_visible_pages_must_cover_every_row_and_return_to_same_table(page):
    page.set_content(_PAGER)
    log = RunLog(lambda: False)
    for i in range(2):
        data = _shortlist_page(page, log)
        assert data.cells == (
            ("West", "1990"),
            ("South", "2000"),
            ("East", "1980"),
            ("North", "1960"),
            ("Central", "1912"),
        )
        assert page.evaluate("visits") == (["Next page"] * 2 + ["Previous page"] * 2) * (i + 1)
        assert page.locator("tbody tr:visible").count() == 2
        assert page.locator("#range").inner_text() == "Showing 1–2 of 5"
        assert log.events[-1]["action"] == "read_local_pages" and log.events[-1]["pages"] == 3
    with pytest.raises(ResearchStop):
        _shortlist_page(page)
    assert len(page.evaluate("visits")) == 8


def test_pager_binds_optional_row_identities_across_all_pages(page):
    page.set_content(
        _PAGER.replace(
            "/*initial*/",
            """
      for(const [i,r] of [...table.tBodies[0].rows].entries())
         r.cells[0].innerHTML='<a href="/cities/'+(i+10)+'">'+r.cells[0].textContent+'</a>';
    """,
        )
    )
    from runtime.execution.suckers.research_contract import fingerprint

    assert _shortlist_page(page).identity_proof == fingerprint(
        ["/cities", "10", "11", "12", "13", "14"]
    )


@pytest.mark.parametrize(
    "change",
    [
        'nav.lastChild.removeAttribute("aria-label");',
        'nav.lastChild.textContent="Buy";',
        'nav.lastChild.title="Buy";',
        'nav.lastChild.setAttribute("formaction","/buy");',
        'nav.lastChild.setAttribute("aria-controls","other");',
        'nav.lastChild.setAttribute("type","submit");',
        'nav.lastChild.style.pointerEvents="none";',
        'nav.lastChild.setAttribute("aria-current","page");',
        "nav.firstChild.disabled=false;",
        'nav.children[1].removeAttribute("aria-current");',
        'nav.children[1].textContent="5";',
        'nav.children[2].setAttribute("onclick","return false");',
        'nav.closest("main").insertAdjacentHTML("beforeend","<nav></nav>");',
        'document.querySelector("input").value="not empty";',
        'document.querySelector("#range").textContent="Showing 1–2 of 6";',
        'document.querySelector("#range").hidden=true;',
        "while(table.rows.length>3)table.rows[3].remove();",
        "table.rows[3].hidden=false;",
        "table.rows[3].remove();",
        'document.body.insertAdjacentHTML("afterbegin","<input type=password>");',
    ],
)
def test_unproven_local_pagers_never_click(page, change):
    page.set_content(_PAGER.replace("/*initial*/", change))
    with pytest.raises(ResearchStop):
        _shortlist_page(page)
    assert page.evaluate("visits") == []


@pytest.mark.parametrize(
    "change",
    [
        "table.rows[3].replaceWith(table.rows[3].cloneNode(true));",
        "table.rows[3].hidden=true;",
        "table.rows[1].hidden=false;",
        "table.rows[3].cells[1].hidden=true;",
        'table.rows[0].cells[1].textContent="Year";',
        'if(delta<0)table.rows[4].cells[0].textContent="Renamed";',
        'if(index===0)table.rows[1].cells[1].textContent="1810";',
        'document.querySelector("#range").textContent="Showing 1–2 of 5";',
        'nav.firstChild.removeAttribute("aria-label");',
        'document.querySelector("input").value="filtered";',
        'fetch("/unknown").catch(()=>{});',
        'history.pushState(null,"","?other=1");',
    ],
)
def test_reversible_pager_rejects_incomplete_or_changing_views(page, change):
    page.set_content(_PAGER.replace("/*after*/", change))
    with pytest.raises(ResearchStop):
        _shortlist_page(page)
    n = len(page.evaluate("visits"))
    assert 1 <= n <= 4
    with pytest.raises(ResearchStop):
        _shortlist_page(page)
    assert len(page.evaluate("visits")) == n


def _forty_seven():
    # A far-away native control with only ten of the 47 rows attached
    # initially. The final three winners do not occur on the first page.
    rows = []
    for i in range(1, 48):
        year = "1901 (Reserve)/1905 (Park)" if i == 1 else str(1900 + i)
        rows.append(f"<tr><td>Park {i}</td><td>{year}</td><td>West</td></tr>")
    head = _PAGE_SIZE.split("<tbody>")[0].replace("City", "Park")
    head = head.replace("<main>", '<main style="padding-top:3800px">')
    head = (
        head.split("<option")[0]
        + "".join(f'<option value="{n}">{n}</option>' for n in (10, 25, 50, 100))
        + "</select>"
        + head.split("</select>")[1]
    )
    return (
        head
        + "<tbody>"
        + "".join(rows[:10])
        + """</tbody></table>
    <div id="cities_info" role="status">Showing 1 to 10 of 47 entries</div>
    </div></main><script>
    window.changes=[];
    document.getElementById("size").addEventListener("change",function(){
      changes.push(this.value);
      if(this.value!=="50")return;
      document.querySelector("tbody").insertAdjacentHTML("beforeend", """
        + json.dumps("".join(rows[10:]))
        + """);
      document.getElementById("cities_info").textContent="Showing 1 to 47 of 47 entries";
    });
    </script>"""
    )


@pytest.mark.parametrize("paging", [False, True])
def test_verified_ranking_uses_other_pages_and_rechecks_even_unselected_items(chromium, paging):
    from runtime.execution.suckers import shortlist_preferences as prefs

    class Planner:
        def call(self, q):
            prompt = q.messages[0].content
            query = json.loads(q.messages[-1].content)
            if prompt == prefs.YEAR_PROMPT:
                answer = {"measure": "year", "order": "lowest" if paging else "highest"}
            elif prompt == prefs.YEAR_MENU:
                answer = {"column": "Opened", "sort": "min" if paging else "max"}
            elif prompt == prefs.YEAR_ATTRIBUTE:
                answer = {"field": "Opened"}
            elif "entity" in query:
                answer = {"entity": ["park", "parks"], "measure": ["year"]}
            elif "collections" in query:
                answer = {"collect": query["collections"][0]["id"]}
            else:
                pytest.fail(str(query))
            return ModelResponse(text=json.dumps(answer))

    html = _PAGER.replace("City", "Park") if paging else _forty_seven()
    goal = (
        "I prefer "
        + ("older" if paging else "newer")
        + " parks. Shortlist 3 parks. You choose the metric."
    )
    state = ResearchState()

    def run(source):
        with chromium.new_context(offline=True, service_workers="block") as ctx:
            ctx.route("**/*", lambda r: r.fulfill(content_type="text/html", body=source))
            pg = ctx.new_page()
            pg._echo_public_context = True
            rows = navigate(
                pg, _URL, goal, ResearchPlanner(Planner(), "unit"), state, RunLog(lambda: False)
            )
            if paging:
                assert pg.evaluate("visits") == (["Next page"] * 2 + ["Previous page"] * 2) * 2
            else:
                assert pg.evaluate("changes") == ["50"]
                assert "two_origins" in state.plan.shortlist_notes
            return rows

    found = run(html)
    expected = ["Central", "North", "East"] if paging else ["Park 47", "Park 46", "Park 45"]
    assert [f.name for f in found] == expected
    assert run(html) == found
    changed = html.replace("2000", "2001") if paging else html.replace("1910", "1911")
    with pytest.raises(ResearchStop, match="checkpoint_source_changed"):
        run(changed)


def test_hidden_rank_cell_does_not_produce_a_table_or_reach_the_pager(page):
    page.set_content(_PAGER.replace("/*initial*/", "table.rows[1].cells[1].hidden=true;"))
    # Reject the inconsistent matrix before a footer is considered.
    assert not _shortlist_page(page).cells
    assert page.evaluate("visits") == []


def test_no_pagination_without_a_public_scope_and_repeatable_prefix(page):
    page.set_content(_PAGER)
    page._echo_public_context = False
    with pytest.raises(ResearchStop):
        _shortlist_page(page)
    assert page.evaluate("visits") == []
    page._echo_public_context = True
    _shortlist_page(page)
    page.locator("tr").nth(1).locator("td").last.evaluate('e=>e.textContent="1234"')
    with pytest.raises(ResearchStop):
        _shortlist_page(page)
    assert len(page.evaluate("visits")) == 4


@pytest.mark.parametrize("html", [_PAGE_SIZE, _PAGER])
@pytest.mark.parametrize(
    "notice",
    [
        "Continued use implies consent to cookies.",
        "This site uses cookies. If you continue to use it we will assume you are happy with that.",
        "Cookie 提示。继续使用即视为同意。",
    ],
)
def test_a_notice_about_continued_use_blocks_before_any_scroll_or_click(page, html, notice):
    banner = (
        f'<div role="dialog" style="position:fixed;bottom:0">{notice}'
        '<button id="notice">OK</button></div>'
    )
    page.set_content(banner + '<div style="height:4000px"></div>' + html)
    page.evaluate(
        """()=>{window.accepted=false;document.querySelector("#notice").onclick=()=>window.accepted=true}"""
    )
    with pytest.raises(ResearchStop, match="source_consent_required"):
        _shortlist_page(page)
    assert page.evaluate("!accepted && scrollY===0 && !(window.visits?.length || window.adjusted)")


def test_inert_consent_template_and_article_text_do_not_make_a_consent_request(page):
    copy = "By continuing to browse this site, you accept cookies."
    page.set_content(f'<div role="dialog" hidden>{copy}</div><p>{copy}</p>' + _PAGE_SIZE)
    assert len(_shortlist_page(page).cells) == 4


def test_size_menu_scroll_does_not_change_or_bind_new_controls(page):
    page.set_content('<div style="height:3500px"></div>' + _PAGE_SIZE)
    log = RunLog(lambda: False)
    assert len(_shortlist_page(page, log).cells) == 4
    assert [event["action"] for event in log.events] == ["scroll_for_table", "expand_page_length"]
    assert page.evaluate("adjusted") == 1 and page._echo_tab_local


@pytest.mark.parametrize(
    "change",
    [
        'document.querySelector("tbody td").textContent="Changed";',
        'let e=document.querySelector("select"); e.replaceWith(e.cloneNode(true));',
        'let t=document.querySelector("table"); t.replaceWith(t.cloneNode(true));',
        'document.querySelector("input").value="new filter";',
        'document.body.insertAdjacentHTML("beforeend",\'<div role="dialog" aria-modal="true"></div>\');',
        'document.body.insertAdjacentHTML("beforeend","<input type=password>");',
        'history.pushState(null,"","?changed=1");',
        'fetch("/unexpected").catch(()=>{});',
    ],
)
def test_never_select_after_a_scroll_changes_the_table_or_shows_a_prompt(page, change):
    page.set_content('<div style="height:3500px"></div>' + _PAGE_SIZE)
    page.evaluate("()=>window.addEventListener('scroll',()=>{" + change + "},{once:true})")
    with pytest.raises(ResearchStop):
        _shortlist_page(page)
    assert page.evaluate("adjusted") == 0
    assert not page._echo_rows_verified


def test_a_closed_modal_template_is_never_activated_by_local_pagination(page):
    page.set_content('<div hidden role="dialog" aria-modal="true"></div>' + _PAGER)
    assert len(_shortlist_page(page).cells) == 5
    assert page.locator("[aria-modal=true]:visible").count() == 0


@pytest.mark.parametrize(
    "overlay",
    [
        '<div role="dialog" aria-modal="true">Sign up</div>',
        '<div role="dialog" aria-modal="true" style="display:none"></div>',
        '<div hidden style="display:block" role="dialog" aria-modal="true"></div>',
        "<dialog open></dialog>",
        '<input autocomplete="one-time-code">',
    ],
)
def test_do_not_interact_under_an_active_or_uncertain_overlay(page, overlay):
    page.set_content(overlay + _PAGER)
    with pytest.raises(ResearchStop):
        _shortlist_page(page)
    assert page.evaluate("visits") == []


def test_page_length_never_interacts_with_credential_ui(page):
    page.set_content('<input type="password">' + _PAGE_SIZE)
    with pytest.raises(ResearchStop):
        _shortlist_page(page)
    assert page.evaluate("adjusted") == 0


def test_page_length_ignores_only_unrendered_password_templates(page):
    page.set_content('<div hidden><input type="password"></div>' + _PAGE_SIZE)
    assert len(_shortlist_page(page).cells) == 4
    assert page.evaluate("adjusted") == 1
