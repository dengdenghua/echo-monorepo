"""A changed second field needs a different real landing and the correct rows."""

from __future__ import annotations

import random
from html.parser import HTMLParser

import pytest

from runtime.evals._computer_index_cases import index_questions
from runtime.evals.computer_transfer import _DECOYS, _ZH_DECOYS
from runtime.execution.suckers.research_contract import site_columns, table_target


class _Directory(HTMLParser):
    def __init__(self):
        super().__init__()
        self.links = []
        self.cell = False
        self.cells = []

    def handle_starttag(self, tag, attrs):
        if tag == "a":
            self.links.append(dict(attrs)["href"])
        if tag in ("th", "td"):
            self.cell = True

    def handle_endtag(self, tag):
        if tag in ("th", "td"):
            self.cell = False

    def handle_data(self, data):
        if self.cell:
            self.cells.append(data)


@pytest.mark.parametrize(("seed", "dense"), [(91741, False), (81742, False), (61243, True)])
def test_paired_directories_share_navigation_but_not_the_answer(seed, dense):
    questions = index_questions(random.Random(seed), _DECOYS, _ZH_DECOYS, dense=dense)
    assert len(questions) == len({q.goal for q in questions}) == 48
    assert len({q.start for q in questions}) == 24
    assert len({q.pair for q in questions}) == 24
    for q in questions:
        (other,) = (v for v in questions if v.pair == q.pair and v is not q)
        assert q.pages == other.pages and q.start == other.start
        assert q.goal.replace(q.heading, other.heading) == other.goal
        assert q.expected[0][-1] != other.expected[0][-1]
        parser = _Directory()
        parser.feed(q.pages[q.start])
        if dense:
            assert q.layout.startswith("dense-") and 300 <= q.size <= 960
            assert q.pages[q.start].count(q.key) >= q.size - 2
        assert len(parser.links) == q.size and set(parser.links) == q.pages.keys() - {q.start}
        target = table_target(q.goal)
        assert target and site_columns(q.goal, target) == (q.key, q.heading)
        answers = []
        for url in parser.links:
            page = _Directory()
            page.feed(q.pages[url])
            if page.cells[:2] == [q.key, q.heading]:
                assert len(page.cells) == 10
                answers.extend(
                    (q.key, page.cells[i], page.cells[i + 1], q.heading, url) for i in (2, 4)
                )
        assert answers == q.expected
