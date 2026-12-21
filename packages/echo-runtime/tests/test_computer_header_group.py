"""Read a simple unclosed THEAD only when all of its printed rows are unambiguous."""

from __future__ import annotations

import pytest

from runtime.evals._research_grade import _digest, _reference_table
from runtime.execution.misc.computer_evidence import has_verified_outcome
from runtime.execution.suckers import browser_research_dom as dom
from runtime.execution.suckers.research_contract import ResearchStop, RunLog
from tests import test_computer_research as research
from tests.test_computer_joint_lookup import NAMES, PAGE, SITE, grid
from tests.test_computer_paged_tables import _PICK
from tests.test_computer_research import _URL, Answers, service

pages = research.pages


def _export():
    return grid().replace("</thead><tbody>", "").replace("</tbody>", "")


def _independent(page):
    return _reference_table(page, 2, required_heading=NAMES[0], other_heading=NAMES[1])


def test_omitted_header_end_in_export_does_not_lose_empty_cells_or_leading_zeroes(pages):
    html, _ = pages
    html[_URL] = _export().replace(">A<", ">&nbsp; A<")
    result = service(Answers({"table": 1}, _PICK)).run(_URL, PAGE)
    assert has_verified_outcome("browser_research", result)
    rows = result["records"]
    assert [[v for _, v in r["fields"]] for r in rows] == [["A", "007", ""], ["Second", "12", "–"]]
    with research.entry.public_page(_URL, RunLog(lambda: False)) as page:
        page.goto(_URL)
        assert _independent(page) == [(_digest(r["fields"]), "", "") for r in rows]
        assert not dom.table_options(page, ("column", NAMES[0]))
        assert not dom.visible_headings(page)[0]
        assert dom.visible_headings(page, lookup=True)[0][0]["columns"] == [*NAMES, "Note"]
        assert page.locator("tbody").count() == 0
        assert page.locator("thead > tr").count() == 3


def test_two_header_groups_are_not_the_same_as_one_table(pages):
    html, _ = pages
    html[_URL] = _export() + grid()
    result = service(Answers()).run(_URL, PAGE)
    assert not result["ok"] and "records" not in result
    with research.entry.public_page(_URL, RunLog(lambda: False)) as page:
        page.goto(_URL)
        with pytest.raises(ValueError, match="reference_column_not_unique"):
            _independent(page)


def test_invalid_data_in_thead_cannot_disambiguate_another_table(pages):
    html, _ = pages
    with research.entry.public_page(_URL, RunLog(lambda: False)) as page:
        for change in (
            "<td hidden>12</td>",
            "<td style='opacity:0'>12</td>",
            "<td role='columnheader'>12</td>",
            "<td colspan=2>12</td>",
            "<td aria-rowindex=2>12</td>",
            "<td contenteditable>12</td>",
            "<td rowspan=2>12</td>",
            "<td><span hidden>3</span>12</td>",
            "<td><button>12</button></td>",
            "<td onclick='void 0'>12</td>",
            "<td><a href='unrelated'>12</a></td>",
            "<th>12</th>",
            "",
        ):
            html[_URL] = _export().replace("<td>12</td>", change) + grid(letter="Z")
            page.goto(_URL)
            with pytest.raises(ResearchStop, match="ambiguous_table_target"):
                dom.table_options(page, ("column", NAMES[0]), required=NAMES, joint=True)
            with pytest.raises(ValueError):
                _independent(page)


def test_every_row_counts_even_after_the_requested_prefix(pages):
    html, _ = pages
    tail = "<tr><td>C</td><td>14</td><td>–</td></tr>"
    with research.entry.public_page(_URL, RunLog(lambda: False)) as page:
        for snippet in (
            _export().replace("<table>", '<table aria-rowcount="12">'),
            _export().replace("<table>", '<table aria-colcount="4">'),
            _export().replace("Note", "object"),
            _export().replace("</table>", tail.replace("<tr>", "<tr hidden>") + "</table>"),
            _export().replace("</table>", tail * 299 + "</table>"),
            _export().replace("<thead>", "<thead contenteditable>"),
            _export().replace("<thead>", "<thead aria-busy=true>"),
            "<style>td:after {content:'1'}</style>" + _export(),
        ):
            html[_URL] = snippet
            page.goto(_URL)
            with pytest.raises(ResearchStop):
                dom.observe(
                    page, "column", limit=2, target=("column", NAMES[0]), required=NAMES, joint=True
                )
            with pytest.raises(ValueError):
                _independent(page)


@pytest.mark.parametrize("change", ["unchanged", "label", "value", "competing"])
def test_header_only_resume_needs_both_columns_and_all_printed_values(pages, change):
    from runtime.execution.suckers.research_progress import research_progress_scope
    from runtime.platform.process.session import Session, session_scope
    from runtime.safety.approval.cancellation import CancellationSource, scoped_cancellation

    html, visits = pages
    html[_URL] = '<a href="data">Objects at scale</a>'
    html[_URL + "data"] = _export()
    runner = service(Answers({"visit": True}, {"table": 1}, _PICK))
    session = Session(actor="test", thread_id="plain-export")
    cancel = CancellationSource()

    def pause(action, at, counts):
        if action == "collect":
            cancel.cancel(reason="test")

    with session_scope(session), scoped_cancellation(cancel.token), research_progress_scope(pause):
        before = runner.run(_URL, SITE)
    assert before["status"] == "cancelled" and visits == [_URL, _URL + "data"]
    if change == "label":
        html[_URL + "data"] = _export().replace("Size (mm)", "Size (cm)")
    if change == "value":
        html[_URL + "data"] = _export().replace("007", "7")
    if change == "competing":
        html[_URL + "data"] += grid()
    with session_scope(session):
        result = runner.run(_URL, SITE, resume="last")
    assert result["ok"] is (change == "unchanged")
    assert ("records" in result) == (change == "unchanged")
