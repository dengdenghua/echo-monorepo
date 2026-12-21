"""The page budget comes from the exact spoken or drafted instruction."""

from __future__ import annotations

from dataclasses import replace

import pytest

from runtime.evals._computer_paged_cases import paged_cases
from runtime.execution.misc.spoken_recommendation import direct_question
from runtime.execution.suckers.browser_research import ResearchState, navigate
from runtime.execution.suckers.browser_research_metrics import MetricSearch
from runtime.execution.suckers.research_contract import ResearchStop, RunLog, validate_findings
from runtime.execution.suckers.research_draft import compile_draft, prepare
from runtime.execution.suckers.shortlist_evidence import describe_notes
from runtime.sensing.gateway._research_answer import _summary, collection_request
from tests import test_computer_filtered_shortlist as filtered
from tests import test_computer_research as research

pages = research.pages
ROOT = research._URL
SITES = (ROOT, ROOT + "?page=2", ROOT + "?page=3")
GOAL = "比较前三页，" + filtered.GOAL


@pytest.mark.parametrize("count", [2, 3])
@pytest.mark.parametrize("site", [True, False])
def test_limit_survives_question_draft_and_tool_selection(count, site):
    prefix = "Explore this site. " if site else ""
    query = (
        f'{prefix}Compare the first {count} pages. For rows where "year" = "1992" '
        'and "losses" < 35, I prefer more victories. Recommend 4 teams.'
    )
    question = prepare(ROOT + " " + query, infer_purpose=True).question
    assert question and question.pages == count and question.site == site and question.count == 4
    assert "page" not in question.text and "1992" not in question.text
    ask = question.bind({"entity": "teams", "evidence": "I prefer more victories"})
    brief = prepare(ROOT + " " + ask.statement())
    assert brief.shortlist == ask
    result = compile_draft(brief, {"measure": "Wins", "order": "highest"})
    assert result["pages"] == count and result["count"] == 4
    assert result["area"] == ("site" if site else "page")
    for text in (query, ask.statement()):
        assert collection_request(ROOT + " " + text, {}) == ("browser_research", text)


@pytest.mark.parametrize(
    "prefix",
    [
        "比较前四页，",
        "比较前 3 页，比较前 2 页，",
        "比较第 2 页，",
        "比较前两页，再查所有页，",
        "只比较本页显示的卡片，比较前三页，",
        "在站内，比较前 2 页，仅看本页，",
        "比较前三页，先提交，",
    ],
)
def test_malformed_scope_cannot_be_restated_as_an_ordinary_recommendation(prefix):
    body = "我希望携带时更轻，你推荐哪 3 款望远镜？"
    assert direct_question(prefix + body) is None
    assert not collection_request(ROOT + " " + prefix + body, {})


def test_each_scenario_has_distinct_winner_sources_and_an_independent_failure():
    for seed in (49103, 439482):
        cases = paged_cases(seed)
        assert len(cases) == 24
        for valid, broken in zip(cases[::2], cases[1::2], strict=True):
            assert valid.goal == broken.goal
            assert valid.winners == broken.winners and len(set(valid.winners)) >= 2
            assert len(valid.urls) == direct_question(valid.goal).pages
            changed = [url for url in valid.pages if valid.pages[url] != broken.pages[url]]
            assert changed == [valid.urls[broken.last_visit - 1]]
            assert not valid.reject and broken.reject and broken.rejection


def _source(pages, monkeypatch):
    html, visits = pages
    # The first two rows fail different filters. Ranking before merging
    # would either stop early or invent an answer from page one.
    pool = filtered.rows()
    for i, block in enumerate((pool[:2], pool[2:3], pool[3:]), 1):
        titles = "".join(f"<th>{h}</th>" for h in filtered.HEADERS)
        rows = "".join(
            "<tr>" + "".join(f"<td>{v}</td>" for _, v in r.fields) + "</tr>" for r in block
        )
        html[SITES[i - 1]] = (
            f"<title>Transit</title><main><h1>Routes</h1><table><thead><tr>{titles}</tr></thead>"
            f'<tbody>{rows}</tbody></table><nav aria-label="Pagination"><span aria-current="page">{i}</span>'
            f'<a href="?page={i + 1}">{i + 1}</a><a href="?page={i + 1}">Next</a></nav></main>'
        )

    class Model(filtered.Planner):
        def choose(self, plan, topic, view, log):
            assert not view["links"]
            assert plan.pages == 3 and len(view["collections"]) == 1
            return ("collect", 1)

    monkeypatch.setattr(
        MetricSearch,
        "begin",
        staticmethod(
            lambda request, *_: MetricSearch(request, frozenset({"route"}), frozenset({"duration"}))
        ),
    )
    state = ResearchState()

    def read(goal=GOAL):
        log = RunLog(lambda: False)
        with research.entry.public_page(ROOT, log) as page:
            result = navigate(page, ROOT, goal, Model() if not state.plan else None, state, log)
        validate_findings(state.plan, result)
        return result

    return html, visits, state, read


def test_tool_protocol_binds_all_pages_even_if_page_one_has_no_winner(pages, monkeypatch):
    import json

    from runtime.execution.misc.computer_evidence import has_verified_outcome, model_receipt
    from runtime.execution.suckers.research_comparison import matches_call
    from runtime.execution.suckers.research_contract import index_digest, record_index
    from runtime.sensing.gateway._research_answer import verified_answer

    _, _, state, read = _source(pages, monkeypatch)
    rows = read()
    assert state.plan.shortlist_sources == SITES
    plan = state.plan.as_dict()
    details = dict(sha256=validate_findings(state.plan, rows), topics=1, rows=len(rows))
    details["index_sha256"] = index_digest(plan, details, record_index(rows))
    report = dict(
        ok=True,
        status="success",
        plan=plan,
        model_calls=5,
        records=[r.as_dict() for r in rows],
        verification=dict(
            verified=True, kind="public_listing", code="listing_verified", details=details
        ),
    )
    args = {"url": ROOT, "goal": GOAL}
    compact = {**report, "record_index": record_index(rows), "untrusted_page_data": True}
    del compact["records"]
    for response in [report, compact]:
        wire = json.loads(json.dumps(model_receipt(response)))
        assert has_verified_outcome("browser_research", wire)
        assert matches_call(args, wire)
        assert verified_answer(
            goal=ROOT + " " + GOAL,
            context={},
            name="browser_research",
            args=args,
            output=wire,
            session=None,
        )
        for forged in [
            ROOT + "public/",
            "https://example.invalid/",
            ROOT + "?sort=amount",
            SITES[2],
        ]:
            assert not matches_call(dict(args, url=forged), wire)
        assert not matches_call(dict(args, goal=GOAL.replace("前三页", "前两页")), wire)
        assert not matches_call(dict(args, compare_url=ROOT), wire)
        for trail in [
            (),
            None,
            SITES[:2],
            SITES[::-1],
            SITES + (SITES[0],),
            [ROOT, ROOT, SITES[2]],
            (ROOT, SITES[1], ROOT + "?page=4"),
            (ROOT + "?p=1", *SITES[1:]),
            (ROOT, [], SITES[2]),
            (ROOT + "?sort=asc", *SITES[1:]),
            ("https://unrelated.test/", *SITES[1:]),
        ]:
            changed = dict(wire, plan=dict(wire["plan"], shortlist_sources=trail))
            assert not matches_call(args, changed)
            assert not has_verified_outcome("browser_research", changed)


def test_every_page_precedes_filtering_and_approval(pages, monkeypatch):
    html, visits, state, read = _source(pages, monkeypatch)
    result = read()
    assert visits == list(SITES)
    assert [r.source for r in result] == [SITES[2], SITES[1]]
    assert [dict(r.fields)["Route"] for r in result] == ["Road", "Tunnel"]
    assert state.plan.rank_omitted == 2
    assert [p.source for p in state.proofs[0]] == list(SITES)
    assert "前 3 页" in describe_notes(state.plan)
    for zh, phrase in ((True, "前 3 页"), (False, "first 3 pages")):
        for review in (True, False):
            assert _summary(result, state.plan, zh, review=review).count(phrase) == 1
    for forged in (1, 2, True, 3.0, 4):
        with pytest.raises(ResearchStop):
            validate_findings(replace(state.plan, pages=forged), result)
    visits.clear()
    with pytest.raises(ResearchStop, match="checkpoint_source_changed"):
        read(GOAL.replace("前三页", "前两页"))
    assert visits == []
    assert read() == result
    assert visits == list(SITES)
    visits.clear()
    html[ROOT] = html[ROOT].replace(">Hidden<", ">Edited<")
    with pytest.raises(ResearchStop, match="checkpoint_source_changed"):
        read()
    assert visits == [ROOT]


@pytest.mark.parametrize(
    "old,new",
    [
        ('?page=2">Next', '?page=3">Next'),
        ("?page=2", "?sort=total&amp;page=2"),
        ("?page=2", "https://elsewhere.test/?page=2"),
        ("?page=2", "?page=2&amp;p=2"),
        ("?page=2", "?page=3"),
        ("?page=2", "?page=2#hidden"),
        ("<nav", "<nav hidden"),
        ('<a href="?page=2">Next', '<a download href="?page=2">Next'),
        ('aria-current="page">1', 'aria-current="page">2'),
        ("<table>", '<table class="dataTable">'),
    ],
)
def test_unsafe_or_nonadjacent_pager_never_opens_another_page(pages, monkeypatch, old, new):
    html, visits, _, read = _source(pages, monkeypatch)
    assert old in html[ROOT]
    html[ROOT] = html[ROOT].replace(old, new)
    with pytest.raises(ResearchStop):
        read()
    assert visits == [ROOT]


def test_replay_losing_one_edge_does_not_visit_the_saved_target(pages, monkeypatch):
    html, visits, _, read = _source(pages, monkeypatch)
    read()
    visits.clear()
    html[SITES[1]] = html[SITES[1]].replace("?page=3", "?page=7")
    with pytest.raises(ResearchStop, match="checkpoint_source_changed"):
        read()
    assert visits == list(SITES[:2])


def _numbered(html):
    for i, url in enumerate(SITES):
        values = html[url].split("<nav", 1)[0]
        for number in [i + 1] if i else [0, 1]:
            labels = [f"<strong>{k}</strong>" if k == number else str(k) for k in range(1, 5)]
            links = "".join(
                f'<li><a href="?page={k}">{label}</a></li>' for k, label in enumerate(labels, 1)
            )
            next_link = f'<a href="?page={number + 1}" aria-label="Next"><span aria-hidden="true">»</span></a>'
            html[url if number != 1 else ROOT + "?page=1"] = (
                values
                + '<div><ul class="pagination">'
                + links
                + f"<li>{next_link}</li></ul></div></main>"
            )


def test_indeterminate_landing_is_compared_with_its_numbered_copy_and_not_ranked_twice(
    pages, monkeypatch
):
    html, visits, state, read = _source(pages, monkeypatch)
    _numbered(html)
    result = read()
    assert [dict(r.fields)["Route"] for r in result] == ["Road", "Tunnel"]
    assert [r.source for r in result] == [SITES[2], SITES[1]]
    assert visits == [ROOT, ROOT + "?page=1", *SITES[1:]]
    assert [p.source for p in state.proofs[0]] == list(SITES)
    visits.clear()
    assert read() == result and visits == [ROOT, ROOT + "?page=1", *SITES[1:]]
    visits.clear()
    html[ROOT + "?page=1"] = html[ROOT + "?page=1"].replace(">Hidden<", ">Edited<")
    with pytest.raises(ResearchStop, match="checkpoint_source_changed"):
        read()
    assert visits == [ROOT, ROOT + "?page=1"]


@pytest.mark.parametrize(
    "at,old,new",
    [
        (0, "?page=1", "?q=abc&amp;page=1"),
        (0, "?page=1", "?page=01"),
        (0, "?page=1", "?page=3"),
        (0, "?page=1", "https://other.test/?page=1"),
        (0, 'aria-label="Next"', 'aria-label="Go"'),
        (0, "<ul", '<ul aria-label="list" hidden'),
        (1, ">Hidden<", ">Edited<"),
        (1, "<strong>1</strong>", "1"),
        (1, "<strong>1</strong>", "<strong>2</strong>"),
        (1, '?page=1"><strong>', '?page=2"><strong>'),
        (1, "?page=2", "?p=2"),
        (1, ">2</a>", "><b>2</b></a>"),
        (1, '?page=2" aria-label', '?page=3" aria-label'),
    ],
)
def test_ambiguous_page_one_never_becomes_an_implicit_next(at, old, new, pages, monkeypatch):
    html, visits, _, read = _source(pages, monkeypatch)
    _numbered(html)
    alias = ROOT + "?page=1"
    update = alias if at else ROOT
    assert old in html[update]
    html[update] = html[update].replace(old, new)
    with pytest.raises(ResearchStop):
        read()
    assert visits == ([ROOT, alias] if at else [ROOT])


def test_an_unspecified_scope_keeps_the_existing_remote_pager_stop(pages, monkeypatch):
    _, visits, _, read = _source(pages, monkeypatch)
    with pytest.raises(ResearchStop):
        read(filtered.GOAL)
    assert visits == [ROOT]
