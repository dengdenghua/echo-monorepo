"""Rank a public table over an explicit, observed range, without guessing navigation."""

from __future__ import annotations

import pytest

from runtime.execution.misc.computer_evidence import has_verified_outcome
from runtime.execution.suckers import browser_research as nav
from runtime.execution.suckers.browser_research_dom import PageData
from runtime.execution.suckers.research_contract import ResearchStop, requirements
from tests import test_computer_research as research
from tests.test_computer_research import _URL, Answers, service

pages = research.pages

_ZH = "合并第一张数据表的前 3 页，按“Wins”降序取前 3 行，保留所有列。"
_EN = "Across the first 3 pages of the first data table, take the 3 rows with the highest Wins. Keep all columns."
_FILTER = (
    "在本页第一张数据表中合并前 3 页，筛选“Year”等于“1991”的行，按“Wins”降序取前 3 行，保留所有列。"
)
_PICK = {"collect": 1}
_URLS = [_URL, _URL + "?page_num=2", _URL + "?page_num=3"]


def _body(data, paginator=""):
    return (
        "<table><thead><tr><th>City</th><th>Year</th><th>Wins</th></tr></thead><tbody>"
        + "".join(
            f"<tr><td>{city}</td><td>{year}</td><td>{wins}</td></tr>" for city, year, wins in data
        )
        + "</tbody></table>"
        + paginator
    )


def _site(html):
    pager = (
        '<ul class="pagination"><li><a href="?page_num=1" aria-label="Next">»</a></li>'
        '<li><a href="?page_num=2">2</a></li><li><a href="?page_num=3">3</a></li></ul>'
    )
    html[_URL] = _body([("A", 1991, 15), ("B", 1990, 60)], pager)
    html[_URLS[1]] = _body([("C", 1991, 40), ("D", 1990, "—")], pager)
    html[_URLS[2]] = _body([("E", 1991, 40), ("F", 1992, 45)])


@pytest.mark.parametrize("goal", [_ZH, _EN, _FILTER])
def test_paged_rank_is_global_and_uses_actual_source_for_each_row(pages, goal):
    html, visits = pages
    _site(html)
    filtered = goal == _FILTER
    selection = {"rank_column": "Wins", **({"filter_column": "Year"} if filtered else {})}
    router = Answers(selection, _PICK, _PICK, _PICK)
    result = service(router).run(_URL, goal)
    assert result["ok"], result
    assert visits == _URLS
    assert result["plan"]["pages"] == 3 and result["plan"]["rank_omitted"] == int(not filtered)
    assert [r["name"] for r in result["records"]] == (
        ["C", "E", "A"] if filtered else ["B", "F", "C"]
    )
    assert [r["source"] for r in result["records"]] == [
        _URLS[i] for i in ([1, 2, 0] if filtered else [0, 2, 1])
    ]
    assert has_verified_outcome("browser_research", result)
    from runtime.evals._computer_chat import _records_covered
    from runtime.execution.suckers.research_contract import Finding, Inquiry
    from runtime.sensing.gateway._research_answer import _listing

    text = _listing(
        [Finding(**r) for r in result["records"]], Inquiry(**result["plan"]), goal != _EN
    )
    assert _records_covered(text, result["records"])
    assert not _records_covered(text.replace("[citation:2]", "[citation:3]"), result["records"])
    assert not _records_covered(text.replace(_URLS[2], _URLS[1]), result["records"])
    assert not router.answers
    assert all("page_num" not in m for m in router.messages)
    result["plan"]["pages"] = 1
    assert not has_verified_outcome("browser_research", result)


@pytest.mark.parametrize(
    "breakage,reason",
    [
        ("header", "table_target_changed"),
        ("repeated", "repeated_page_records"),
        ("mixed", "mixed_numeric_units"),
        ("limit", "table_scan_limit"),
        ("hidden", "next_page_not_unique"),
        ("ambiguous", "next_page_not_unique"),
        ("no_pager", "next_page_not_unique"),
    ],
)
def test_never_rank_only_an_easy_subset(pages, breakage, reason):
    html, visits = pages
    _site(html)
    if breakage == "header":
        html[_URLS[2]] = html[_URLS[2]].replace("City", "Company")
    elif breakage == "repeated":
        html[_URLS[2]] = html[_URLS[1]]
    elif breakage == "mixed":
        html[_URLS[2]] = html[_URLS[2]].replace(">40<", ">40%<")
    elif breakage == "limit":
        html[_URLS[2]] = _body([(f"line-{i}", 1992, i) for i in range(297)])
    elif breakage == "hidden":
        html[_URL] = html[_URL].replace('href="?page_num=2"', 'hidden href="?page_num=2"')
    elif breakage == "ambiguous":
        html[_URL] += '<a href="?page=2">Next</a>'
    else:
        html[_URL] = _body([("A", 1991, 1)], '<a href="?page_num=2">2</a>')
    result = service(Answers({"rank_column": "Wins"}, _PICK, _PICK, _PICK)).run(_URL, _ZH)
    assert not result["ok"] and result["reason"] == reason, result
    assert "records" not in result
    assert visits == (_URLS if not reason.startswith("next_") else [_URL])


@pytest.mark.parametrize("change", ["unchanged", "excluded", "link"])
def test_resume_requires_every_pager_and_every_input_including_excluded_rows(pages, change):
    from runtime.execution.suckers.research_progress import research_progress_scope
    from runtime.platform.process.session import Session, session_scope
    from runtime.safety.approval.cancellation import CancellationSource, scoped_cancellation

    html, visits = pages
    _site(html)
    task = service(Answers({"rank_column": "Wins", "filter_column": "Year"}, _PICK, _PICK, _PICK))
    token = CancellationSource()
    owner = Session(actor="tester", thread_id="pages")

    def pause(action, _time, _counts):
        if action == "collect":
            token.cancel(reason="after three pages")

    with session_scope(owner), scoped_cancellation(token.token), research_progress_scope(pause):
        stopped = task.run(_URL, _FILTER)
    assert stopped["status"] == "cancelled" and stopped["verified_sections"] == 1
    visits.clear()
    if change == "excluded":
        html[_URLS[-1]] = html[_URLS[-1]].replace(">45<", ">80<")
    if change == "link":
        html[_URLS[1]] = html[_URLS[1]].replace("page_num=3", "page_num=4")
    with session_scope(owner):
        result = task.run(_URL, _FILTER, resume="last")
    if change == "unchanged":
        assert result["ok"] and result["revalidated_pages"] == 3, result
        assert [r["name"] for r in result["records"]] == ["C", "E", "A"]
        assert visits == _URLS
        assert any(e["action"] == "filter_table" and e["rows"] == 6 for e in result["events"])
    else:
        assert not result["ok"] and not result.get("resume"), result
        assert result["reason"] == "checkpoint_source_changed"
        assert visits == (_URLS[:2] if change == "link" else _URLS)


@pytest.mark.parametrize(
    "suffix",
    [
        "?page=3",
        "?page_num=1",
        "?page=2&page=2",
        "?page=2&limit=12",
        "?page=2#sort",
        "?page=2&old=1",
        "other/?page=2",
        "../?page=2",
        "https://other.test/?page=2",
    ],
)
def test_table_navigation_preserves_scope_and_non_page_parameters(suffix):
    bad = suffix if suffix.startswith("https:") else _URL + suffix
    view = PageData("", (), (("Next", bad),), (), ())
    with pytest.raises(ResearchStop, match="next_page_not_unique"):
        nav._next_table_page(view, _URL, {_URL})
    first = _URL + "?sort=desc&paged=1"
    good = _URL + "?sort=desc&paged=2"
    assert nav._next_table_page(PageData("", (), (("Next", good),), (), ()), first, {first}) == good
    with pytest.raises(ResearchStop):
        nav._next_table_page(PageData("", (), (("Next", good),), (), ()), _URL, {_URL})


@pytest.mark.parametrize(
    "task", [_ZH.replace("合并", "每页分别取"), _EN + " Separately for each page."]
)
def test_unsupported_per_page_request_cannot_be_silently_merged(task):
    with pytest.raises(ResearchStop, match="unsupported_table_request"):
        requirements(task)
