"""Opposite source instructions must fail even when all file counts still agree."""

from __future__ import annotations

from runtime.evals._computer_chain_cases import CHAIN_CASES
from runtime.evals._computer_drafts import _template_accepted, grade_draft
from runtime.evals._computer_exchange_cases import EXCHANGE_CASES


def _expected(key, cues):
    rows = []
    for i, (item, term) in enumerate(zip(key.split("|"), cues.split(), strict=True), 1):
        kind, _, refs = item.partition(":")
        parents = list(map(int, refs[1:-1].split(","))) if refs else []
        rows.append({"file": f"{term}_{i}.{kind}", "requires": parents})
    return rows


def test_identical_counts_do_not_make_the_two_source_choices_interchangeable():
    cases = EXCHANGE_CASES
    assert len(cases) == len({v[1] for v in cases}) == len({v[0] for v in cases}) == 32
    files = edges = 0
    for left, right in zip(cases[::2], cases[1::2], strict=True):
        for (name, goal, key, cues), alternative in ((left, right), (right, left)):
            assert name[:-2] == alternative[0][:-2] and key != alternative[2]
            rows = _expected(key, cues)
            assert len(rows) in (11, 12)
            assert grade_draft(rows, key, cues) == "match"
            assert grade_draft(rows, alternative[2], alternative[3]) != "match"
            assert _template_accepted(goal, rows)
            files += len(rows)
            edges += sum(len(r["requires"]) for r in rows)
    assert (files, edges) == (368, 320)


def test_fork_and_chain_differ_only_in_the_second_source():
    assert len(CHAIN_CASES) == len({c[1] for c in CHAIN_CASES}) == 32
    files = edges = 0
    for left, right in zip(CHAIN_CASES[::2], CHAIN_CASES[1::2], strict=True):
        assert left[0].removesuffix("-fork") == right[0].removesuffix("-chain")
        assert left[3] == right[3]
        a, b = _expected(*left[2:]), _expected(*right[2:])
        n = (len(a) - 3) // 3
        assert n in (2, 3) and len(a) == 3 * n + 3
        assert a[: 2 * n] == b[: 2 * n] and a[3 * n :] == b[3 * n :]
        for i in range(n):
            assert a[2 * n + i]["requires"] == [i + 1]
            assert b[2 * n + i]["requires"] == [n + i + 1]
        for rows, current, other in [(a, left, right), (b, right, left)]:
            assert _template_accepted(current[1], rows)
            assert grade_draft(rows, *current[2:]) == "match"
            assert grade_draft(rows, *other[2:]) != "match"
            files += len(rows)
            edges += sum(len(r["requires"]) for r in rows)
    assert (files, edges) == (336, 384)
