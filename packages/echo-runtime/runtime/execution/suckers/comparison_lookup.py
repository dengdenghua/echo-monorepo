"""Cross-check each chosen name against the other complete ranked table.

The full observations stay inside one run. Checkpoint proofs already bind all
rows, including those not shortlisted. Only requested lookups leave this code.
"""

from __future__ import annotations

from dataclasses import replace

from .research_contract import (
    Finding,
    Inquiry,
    ResearchStop,
    check_entities,
    fingerprint,
    numeric_rows,
    table_row,
)

FIELDS = ("另一表全表名次", "另一表原值")
_EMPTY = ("—", "—")
Board = tuple[tuple[str, str], ...]


def _require(condition: bool) -> None:
    if not condition:
        raise ResearchStop("comparison_mismatch", "verification_failed")


def _size(plan: Inquiry) -> int:
    if (
        not plan.shortlist_basis
        or len(plan.shortlist_basis) != 1
        or plan.rank_omitted
        or "alternatives" in plan.shortlist_notes
        or "array_diameter" in plan.shortlist_notes
        or plan.conditions
        or plan.pages != 1
        or plan.table_mode != "column"
        or not plan.shortlist
    ):
        raise ResearchStop("comparison_incomplete_ranking", "needs_user_takeover")
    return plan.shortlist_basis[0]


def capture(plan: Inquiry, ordered: list[Finding], omitted: int) -> Board:
    """Capture only after sorting all eligible rows, before cutting at N."""
    if omitted:
        raise ResearchStop("comparison_incomplete_ranking", "needs_user_takeover")
    _require(_size(plan) == len(ordered))
    check_entities(plan, ordered)
    return tuple(
        (fingerprint(dict(r.fields)[plan.topics[0]]), dict(r.fields)[plan.rank_column])
        for r in ordered
    )


def _extend(row: Finding, pair: tuple[str, str]) -> Finding:
    columns = [k for k, _ in row.fields]
    cells = [v for _, v in row.fields]
    return table_row(row.topic, [*columns, *FIELDS], [*cells, *pair], row.source)


def _digest(plan: Inquiry, rows: list[Finding]) -> str:
    return fingerprint(["peer-v1", plan.as_dict(), [r.as_dict() for r in rows]])


def attach(
    plan: Inquiry, rows: list[Finding], tables: list[Board]
) -> tuple[Inquiry, list[Finding]]:
    """Retain each peer's raw value and 1-based position. Never swap its units."""
    from .comparison_evidence import read_choices

    _, a, b = read_choices(plan)
    n = plan.per_topic
    _require(len(tables) == 2 and len(rows) == 2 * n and not plan.peer_digest)
    indices = []
    for i, board in enumerate(tables):
        index = {key: (str(pos), raw) for pos, (key, raw) in enumerate(board, 1)}
        _require(len(index) == len(board) == _size((a, b)[i]))
        for pos, row in enumerate(rows[i * n : i * n + n], 1):
            _require(index.get(fingerprint(row.fields[0][1])) == (str(pos), row.fields[1][1]))
        indices.append(index)
    result = [
        _extend(row, indices[1 - i // n].get(fingerprint(row.fields[0][1]), _EMPTY))
        for i, row in enumerate(rows)
    ]
    return replace(plan, peer_digest=_digest(plan, result)), result


def verify(plan: Inquiry, rows: list[Finding]) -> str:
    """Reconstruct the original two shortlists, then check every supplemental cell."""
    from runtime.execution.misc.purpose_quantities import requested_weather

    from .comparison_evidence import read_choices
    from .research_comparison import validate_comparison

    try:
        original = replace(plan, peer_digest="")
        _require(plan.peer_digest == _digest(original, rows))
        base = []
        for row in rows:
            keys = [h for h, _ in row.fields]
            cells = [v for _, v in row.fields]
            _require(tuple(keys[-2:]) == FIELDS)
            plain = table_row(row.topic, keys[:-2], cells[:-2], row.source)
            _require(
                fingerprint(_extend(plain, (cells[-2], cells[-1])).as_dict())
                == fingerprint(row.as_dict())
            )
            base.append(plain)
        validate_comparison(original, base)
        _, a, b = read_choices(original)
        n = plan.per_topic
        for i, peer in enumerate((b, a)):
            length = _size(peer)
            other = base[(1 - i) * n : (2 - i) * n]
            selected = {
                row.fields[0][1]: (str(p), row.fields[1][1]) for p, row in enumerate(other, 1)
            }
            observed = {int(pos): raw for pos, raw in selected.values()}
            for row in rows[i * n : i * n + n]:
                name = row.fields[0][1]
                pos, value = (v for _, v in row.fields[-2:])
                if name in selected:
                    _require((pos, value) == selected[name])
                elif (pos, value) != _EMPTY:
                    _require(pos.isascii() and pos.isdecimal() and pos == str(int(pos)))
                    rank = int(pos)
                    _require(n < rank <= length and rank not in observed)
                    observed[rank] = value
            # Revalidate the source-specific units and the order of all
            # visible positions, including ties beyond the shortlist cutoff.
            probes = [
                table_row(peer.topics[0], [peer.rank_column], [observed[k]], other[0].source)
                for k in sorted(observed)
            ]
            values = numeric_rows(
                probes,
                peer.rank_column,
                indicative=True,
                weather=requested_weather(peer.shortlist[0]),
                monthly=peer.topics[0].casefold() in ("month", "月份", "月"),
            )
            numbers = [v for v, _ in values]
            _require(
                len(numbers) == len(probes)
                and numbers == sorted(numbers, reverse=peer.order == "highest")
            )
    except (AttributeError, IndexError, KeyError, TypeError, ValueError, OverflowError) as exc:
        raise ResearchStop("comparison_mismatch", "verification_failed") from exc
    return fingerprint([r.as_dict() for r in rows])


def summary(rows: list[Finding], *, chinese: bool = True) -> str:
    n = len(rows) // 2
    beyond = absent = 0
    for row in rows:
        position = row.fields[-2][1]
        if position == "—":
            absent += 1
        elif int(position) > n:
            beyond += 1
    if chinese:
        return (
            f"补查对方全表后，{beyond} 项排在前 {n} 名之外，{absent} 项未找到完全同名记录。"
            "两表原值分别保留。"
        )
    return (
        f"Across the two full tables, {beyond} picks ranked below the other top {n} "
        f"and {absent} had no exact match there. I kept the values as published."
    )
