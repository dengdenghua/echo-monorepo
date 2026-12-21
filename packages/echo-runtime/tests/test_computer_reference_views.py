"""Verify the reference browser's own disclosure and scroll-order evidence."""

from __future__ import annotations

import pytest

from runtime.evals._research_grade import _digest, _reference_table
from runtime.evals._research_table_view import column_summary, reveal_column_table
from runtime.execution.suckers.research_contract import RunLog
from tests import test_computer_research as research
from tests.test_computer_research import _URL, entry

pages = research.pages

_HEAD = "<tr><th>编号</th><th>网眼 μm</th><th>Note</th></tr>"
_BODY = "<tbody><tr><td>01</td><td>3.5</td><td></td></tr><tr><td>02</td><td>7</td><td>L</td></tr></tbody>"
_TABLE = f"<table><thead>{_HEAD}</thead>{_BODY}</table>"
_PICK = f"<details><summary>筛网编号参考</summary>{_TABLE}</details>"
_EXPECTED = [
    (_digest([("编号", key), ("网眼 μm", amount), ("Note", label)]), "", "")
    for key, amount, label in (("01", "3.5", ""), ("02", "7", "L"))
]


def _grade(page):
    return _reference_table(page, 2, required_heading="编号", other_heading="网眼 μm")


def _option(page):
    return column_summary(page, ("编号", "网眼 μm"))


def test_summary_is_chosen_from_painted_captions_without_using_hidden_cells(pages):
    with entry.public_page(_URL, RunLog(lambda: False)) as page:
        page.context.set_offline(True)
        other = _PICK.replace("筛网编号参考", "材料列表")
        page.set_content(other + _PICK + _TABLE.replace("编号", "型号"))
        with pytest.raises(ValueError, match="reference_column_not_unique"):
            _grade(page)
        option = _option(page)
        assert option
        reveal_column_table(page, option)
        assert page.locator("details[open] > summary").all_inner_texts() == ["筛网编号参考"]
        assert _grade(page) == _EXPECTED
        assert not _option(page)
        page.set_content(_PICK.replace("筛网编号参考", "Indexing"))
        assert not column_summary(page, ("Index", "Value"))
        assert not column_summary(page, ("Indexing",))


def test_ambiguous_or_changed_disclosure_stays_closed(pages):
    with entry.public_page(_URL, RunLog(lambda: False)) as page:
        page.context.set_offline(True)
        page.set_content(_PICK + _PICK)
        with pytest.raises(ValueError, match="reference_disclosure_ambiguous"):
            _option(page)
        for malformed in (
            _PICK.replace("编号", "<a href='/'>编号</a>", 1),
            _PICK.replace("<summary>", "<summary onclick='void 0'>"),
            _PICK.replace(_TABLE, _TABLE * 2),
            _PICK.replace("<details>", "<details style='opacity:0'>"),
            _PICK,
        ):
            page.set_content(malformed)
            option = _option(page)
            assert option
            if malformed == _PICK:
                page.locator("summary").evaluate("s=>s.textContent='Another'")
            with pytest.raises(ValueError, match="reference_disclosure_ambiguous"):
                reveal_column_table(page, option)
            assert page.locator("details[open]").count() == 0


def test_reference_restates_a_measure_only_when_one_painted_disclosure_exists(pages):
    with entry.public_page(_URL, RunLog(lambda: False)) as page:
        page.context.set_offline(True)
        cols = ("Region", "Depth of the channel")
        table = _TABLE.replace("编号", cols[0]).replace("网眼 μm", cols[1])
        title = "Channel (2026) – the depth at winter low tide"
        panel = f"<details><summary>{title}</summary>{table}</details>"
        for bad in (
            panel.replace("Channel (", "Channels ("),
            panel.replace(" depth ", " height "),
            panel.replace(" depth ", " depth42 "),
            panel + _PICK,
            panel + _TABLE,
        ):
            page.set_content(bad)
            assert not column_summary(page, cols)
            assert page.locator("details[open]").count() == 0
        for attempt in (panel, panel.replace("Depth of the channel", "Height")):
            page.set_content(attempt)
            summary = column_summary(page, cols)
            assert summary and summary[1] == title
            reveal_column_table(page, summary)
            if attempt == panel:
                assert (
                    len(_reference_table(page, 2, required_heading=cols[0], other_heading=cols[1]))
                    == 2
                )
            else:
                with pytest.raises(ValueError, match="reference_column_not_unique"):
                    _reference_table(page, 2, required_heading=cols[0], other_heading=cols[1])


def _scroll():
    headings = _HEAD.replace("<th>", '<th aria-controls="r1">')
    return (
        "<style>.dataTables_scrollBody th{line-height:0;height:0;padding:0;border:0}</style>"
        '<div class="dataTables_scroll"><div class="dataTables_scrollHead">'
        f"<table><thead>{headings}</thead></table></div>"
        '<div class="dataTables_scrollBody"><table id="r1" aria-describedby="r1_info">'
        f"<thead>{headings}</thead>{_BODY}</table></div></div>"
        '<span role="status" id="r1_info">Showing 1 to 2 of 2 entries</span>'
    )


def test_zero_height_sizing_row_cannot_supply_an_answer_by_itself(pages):
    with entry.public_page(_URL, RunLog(lambda: False)) as page:
        html = _scroll()
        page.set_content(html)
        assert page.locator("#r1 thead:visible").count() == 0
        assert _grade(page) == _EXPECTED
        page.set_content(html + _TABLE)
        with pytest.raises(ValueError, match="reference_column_not_unique"):
            _grade(page)
        for damaged in (
            html.replace('controls="r1"', 'controls="r2"', 1),
            html.replace("编号", "错误", 1),
            html.replace('class="dataTables_scrollHead"', "hidden"),
            html.replace(
                'class="dataTables_scrollHead"', 'class="dataTables_scrollHead" style="opacity:0"'
            ),
            html.replace("of 2", "of 20"),
            html.replace("网眼 μm</th>", "网眼 μm</th><th>Note</th>", 1),
            html.replace("<td>7</td>", ""),
            html.replace("<td>7", "<td style='opacity:0'>7"),
            html.replace("<td>01", "<td colspan='2'>01"),
            html + "<div id='r1'></div>",
            html + "<div id='r1_info'></div>",
        ):
            page.set_content(damaged)
            with pytest.raises(ValueError, match="reference_header_binding"):
                _grade(page)
