"""Non-native read-only tables must participate in document order and all verification."""

from __future__ import annotations

import pytest

from runtime.evals._research_grade import ROLE_TABLES, _answer, _digest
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
from tests.test_computer_table_structure import _TITLE

pages = research.pages
_DATA = """<div role="table" aria-rowcount="3" aria-colcount="3">
   <div role="rowgroup">
    <div role="row" aria-rowindex="1">
     <span role="columnheader">Item</span>
     <span role="columnheader">Code</span>
     <span role="columnheader">Cost</span>
    </div>
   </div>
   <div role="rowgroup">
    <div role="row" aria-rowindex="2">
     <span role="rowheader">Plate</span>
     <span role="cell" aria-colindex="2"></span>
     <span role="cell">210</span>
    </div>
    <div role="row" aria-rowindex="3">
     <span role="rowheader"><a href="/info">Mug</a></span>
     <span role="cell">008</span>
     <span role="cell">90</span>
    </div>
   </div>
</div>"""
_ROWS = (("Plate", "", "210"), ("Mug", "008", "90"))
_COLS = ("Item", "Code", "Cost")
_GRID = _DATA.replace('role="table"', 'role="grid" aria-readonly="true"').replace(
    'role="cell"', 'role="gridcell"'
)


@pytest.mark.parametrize("document", [_DATA, _GRID])
def test_accessibility_roles_in_page_order_without_native_tables(pages, document):
    html, visits = pages
    html[_URL] = document + _TITLE
    result = service(Answers(_ENTRY_TABLE, {"collect": 1})).run(_URL, _ENTRY_TEXT)
    assert result["ok"] and visits == [_URL]
    expected = [tuple(zip(_COLS, row, strict=True)) for row in _ROWS]
    assert [r["fields"] for r in result["records"]] == expected
    if document == _DATA:
        with entry.public_page(_URL, RunLog(lambda: False)) as page:
            page.goto(_URL)
            assert _answer(page, ROLE_TABLES[1]) == [(_digest(row), "", "") for row in expected]


def test_named_headers_and_ranking_use_the_same_visible_data(pages):
    html, _ = pages
    html[_URL] = _TITLE + _DATA
    with entry.public_page(_URL, RunLog(lambda: False)) as page:
        page.goto(_URL)
        assert observe(page, "first").columns == ("Zone", "Area", "Code")
        assert not observe(page, "unique").cells
        assert [r["columns"] for r in table_options(page, ("column", "Cost"))] == [
            ["Zone", "Area", "Code"],
            list(_COLS),
        ]
        target = ("column", "Cost")
        assert observe(page, "column", target=target, rank=True).cells == _ROWS
        with pytest.raises(ResearchStop, match="ambiguous_table_target"):
            table_options(page, ("column", "Code"))
        html[_URL] = _DATA.replace(">Item<", ">Cost<")
        page.reload()
        with pytest.raises(ResearchStop, match="ambiguous_table_target"):
            table_options(page, target)


def test_incomplete_virtual_hidden_or_editable_first_table_never_falls_through(pages):
    html, _ = pages
    html[_URL] = _DATA
    with entry.public_page(_URL, RunLog(lambda: False)) as page:
        page.goto(_URL)
        for old, new in (
            ('aria-rowcount="3"', 'aria-rowcount="26"'),
            ('aria-rowcount="3"', 'aria-rowcount="-1"'),
            ('aria-colcount="3"', 'aria-colcount="4"'),
            ('aria-rowindex="2"', 'aria-rowindex="3"'),
            ('aria-colindex="2"', 'aria-colindex="3"'),
            ('aria-colindex="2"', 'aria-colspan="2"'),
            ('aria-colindex="2"', 'aria-rowspan="2"'),
            ('aria-colindex="2"', 'aria-hidden="true"'),
            ('aria-colindex="2"', 'style="display:none"'),
            ('aria-rowindex="3"', "hidden"),
            ('aria-rowindex="3"', 'aria-busy="true"'),
            ('aria-colindex="2"', 'aria-owns="outside"'),
            ('aria-colindex="2"', 'contenteditable="true"'),
            (">210<", '><input value="123">210<'),
            ('role="table"', 'role="grid" aria-readonly="false"'),
            ('role="table"', 'role="treegrid"'),
            ('role="columnheader"', 'role="cell"'),
            ('role="rowheader"', 'role="button"'),
            ('<span role="cell">90</span>', ""),
            (">008<", '><div role="table"></div>008<'),
        ):
            changed = _DATA.replace(old, new, 1)
            assert changed != _DATA
            page.set_content(changed + _TITLE)
            assert not observe(page, "first", limit=1).cells, new
            assert not observe(page, "first", rank=True).cells, new


def test_aria_does_not_consume_hidden_tables_or_nonmatching_captions(pages):
    html, _ = pages
    html[_URL] = _DATA.replace('<div role="table"', '<div hidden role="table"') + _TITLE
    with entry.public_page(_URL, RunLog(lambda: False)) as page:
        page.goto(_URL)
        assert observe(page, "first").columns == ("Zone", "Area", "Code")
        page.set_content(_DATA.replace('role="table"', 'role="table" aria-label="other"'))
        assert not table_options(page, ("caption", "other"))
        assert observe(page, "first").cells == _ROWS
