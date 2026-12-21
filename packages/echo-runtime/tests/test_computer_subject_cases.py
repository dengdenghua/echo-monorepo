"""Validate the graph and every expected answer independently of route selection."""

from __future__ import annotations

import random

import pytest

from runtime.evals._computer_subject_cases import subject_questions
from runtime.execution.suckers.research_contract import site_columns, table_target
from tests.test_computer_index_cases import _Directory


@pytest.mark.parametrize("seed", [80327, 20083])
def test_subjects_have_one_correct_path_per_question(seed):
    questions = subject_questions(random.Random(seed))
    assert len(questions) == len({q.goal for q in questions}) == 48
    assert len({q.start for q in questions}) == 24
    for q in questions:
        (sibling,) = (v for v in questions if v.pair == q.pair and v is not q)
        assert sibling.pages == q.pages and sibling.start == q.start
        assert sibling.route[:-1] == q.route[:-1] and sibling.route[-1] != q.route[-1]
        assert sibling.key == q.key and sibling.heading != q.heading
        assert q.goal.replace(q.heading, sibling.heading) == sibling.goal
        assert q.key.casefold() not in q.title.casefold()
        assert q.heading.casefold() not in q.title.casefold()
        target = table_target(q.goal)
        assert target and site_columns(q.goal, target) == (q.key, q.heading)
        discovered = {q.start: ()}
        queue = [q.start]
        hits = []
        while queue:
            url = queue.pop()
            page = _Directory()
            page.feed(q.pages[url])
            for dest in page.links:
                assert dest not in discovered and dest in q.pages
                discovered[dest] = (*discovered[url], dest)
                queue.append(dest)
            if url == q.route[-2]:
                assert len(page.links) == q.size
            if page.cells[:2] == [q.key, q.heading]:
                assert len(page.cells) == 12
                hits.extend(
                    (q.key, page.cells[j], page.cells[j + 1], q.heading, url) for j in (2, 4)
                )
        assert hits == q.expected
        assert discovered[hits[0][-1]] == q.route and discovered.keys() == q.pages.keys()
        assert len(q.route) == (3 if q.layout == "locale-zh" else 2)
