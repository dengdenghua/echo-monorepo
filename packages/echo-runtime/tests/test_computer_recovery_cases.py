"""Reconstruct the table and the short path through identical navigation bars."""

from __future__ import annotations

import random
from collections import deque

import pytest

from runtime.evals._computer_recovery_cases import recovery_questions
from runtime.execution.suckers.research_contract import site_columns, table_target
from tests.test_computer_index_cases import _Directory


@pytest.mark.parametrize("seed", [67123, 907])
def test_visible_routes_and_correct_columns_are_independently_identifiable(seed):
    questions = recovery_questions(random.Random(seed))
    assert len(questions) == len(set(q.goal for q in questions)) == 32
    assert len(set(q.start for q in questions)) == 16
    for q in questions:
        (other,) = (s for s in questions if s.pair == q.pair and s != q)
        assert other.start == q.start and other.pages == q.pages and other.key == q.key
        assert q.goal.replace(q.heading, other.heading) == other.goal
        assert q.heading != other.heading and q.route[0] == other.route[0]
        assert not set(q.route[1:]).intersection(other.route[1:])
        target = table_target(q.goal)
        assert target and site_columns(q.goal, target) == (q.key, q.heading)
        pages = {}
        for url, body in q.pages.items():
            page = _Directory()
            page.feed(body)
            pages[url] = page
        home = pages[q.start]
        assert len(home.links) == q.size
        (misleading,) = (pages[url] for url in home.links if pages[url].cells)
        assert misleading.cells[0] == q.key and misleading.cells[1] != q.heading
        assert misleading.links == home.links and set(home.links) < set(pages[q.route[0]].links)
        routes = {q.start: ()}
        hits = []
        todo = deque([q.start])
        while todo:
            url = todo.popleft()
            item = pages[url]
            if item.cells[:2] == [q.key, q.heading]:
                assert len(item.cells) == 10
                hits.extend(
                    (q.key, item.cells[i], item.cells[i + 1], q.heading, url) for i in (2, 4)
                )
            for dest in item.links:
                if dest not in routes:
                    routes[dest] = (*routes[url], dest)
                    todo.append(dest)
        assert routes.keys() == pages.keys() and hits == q.expected
        assert routes[hits[0][-1]] == q.route and len(q.route) == 3
