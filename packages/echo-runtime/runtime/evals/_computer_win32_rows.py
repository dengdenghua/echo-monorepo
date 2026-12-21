"""End-to-end row reconciliation on three test-owned, isolated Win32 processes.

The controller sees only the user's request and native controls. The bytes in
the oracle are built independently of the application code. The negative
variants change a pair of associations in one specified output only.
"""

from __future__ import annotations

import csv
import hashlib
from collections import Counter
from dataclasses import replace
from pathlib import Path
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from ._computer_win32_workflow import Assignment

_HEADER = ("ID", "Amount")
Pair = tuple[str, str]


def _tsv(name: str) -> str:
    return name.replace(".txt", ".tsv")


def tabular_assignment(base: Assignment, variant: str, *, dialogs: bool = False) -> Assignment:
    from runtime.execution.misc.desktop_rows import IMPORT_TABLES

    if variant not in ("valid", "swap") or len(base.expected) != 12 or not base.staged:
        raise ValueError("expected a twelve-file assignment with save dialogs")
    graph = {_tsv(n): tuple(map(_tsv, parents)) for n, parents in base.sources.items()}
    expected = table_bytes(graph, base.amounts)
    return replace(
        base,
        instructions=_tsv(base.instructions).replace("TXT", "TSV")
        + (("\n" + IMPORT_TABLES[0 if "窗口" in base.instructions else 1]) if dialogs else ""),
        table_dialogs=dialogs,
        commands={_tsv(label): _tsv(n) for label, n in base.commands.items()},
        buttons={k: list(map(_tsv, v)) for k, v in base.buttons.items()},
        presented=tuple(map(_tsv, base.presented)),
        sources=graph,
        expected=expected,
        row_variant=variant,
    )


def table_bytes(
    graph: dict[str, tuple[str, ...]], sources: dict[str, tuple[int, ...]]
) -> dict[str, bytes]:
    values: dict[str, list[Pair]] = {}
    expected = {}
    # Declarative oracle, in creation order. It never opens actual files.
    for i, (name, parents) in enumerate(graph.items(), 1):
        if not parents:
            amounts = sources[name]
            section = [(f"{i:02d}{j}", str(v)) for j, v in enumerate(amounts[:3], 1)]
            rows = [*section, section[0]]
            data = "ID,Amount\n" + "".join(f"{key},{value}\n" for key, value in rows)
        elif name.endswith(".md"):
            rows = [r for src in parents for r in values[src]][::-1]
            data = "| Amount | ID |\n| ---: | --- |\n" + "".join(
                f"| {value} | {key} |\n" for key, value in rows
            )
        else:
            rows = sorted((r for n in parents for r in values[n]), reverse=len(parents) > 1)
            data = "ID\tAmount\n" + "".join(f"{key}\t{value}\n" for key, value in rows)
        values[name] = rows
        expected[name] = data.encode("ascii")
    return expected


def review_checks(job: Assignment) -> dict[str, tuple[str, ...]]:
    return {name: _HEADER for name in job.sources if job.sources[name]}


def _parents(job: Assignment, name: str) -> tuple[str, ...]:
    # The editor presents prerequisite files in topological order. Leave
    # the exact original graph used by the independent byte oracle intact.
    inputs = job.sources[name]
    return tuple(sorted(inputs, key=job.presented.index)) if job.reviewed_rows else inputs


def declaration(job: Assignment) -> str:
    zh = "窗口" in job.instructions
    lines = []
    for target in job.presented if job.reviewed_rows else tuple(job.sources):
        parents = _parents(job, target)
        if not parents:
            continue
        if job.reviewed_rows:
            lines.append(f"逐行核对：{'、'.join(parents)} → {target}，列为“ID”、“Amount”。")
            continue
        lines.append(
            f"逐行核对：{'、'.join(parents)} → {target}，列为“ID”和“Amount”。"
            if zh
            else f'Match rows: {", ".join(parents)} -> {target} on "ID", "Amount".'
        )
    return "\n" + "\n".join(lines)


def expected_conditions(job: Assignment) -> dict[str, Any]:
    ids = {n: i for i, n in enumerate(job.presented, 1)}
    files = []
    for name in job.presented:
        spec: dict[str, Any] = {"path": name}
        if job.row_variant and job.sources[name]:
            spec["match_rows"] = dict(
                sources=[ids[p] for p in _parents(job, name)], columns=list(_HEADER)
            )
        files.append(spec)
    return dict(kind="files", files=files)


def _read(name: str, raw: bytes) -> list[Pair]:
    lines = raw.decode("ascii").splitlines()
    if name.endswith(".md"):
        if len(lines) < 3 or lines[0] != "| Amount | ID |" or lines[1] != "| ---: | --- |":
            raise ValueError("invalid Markdown input")
        return [
            (k.strip(), v.strip()) for v, k in (line.strip("|").split("|") for line in lines[2:])
        ]
    reader = csv.DictReader(lines, delimiter="," if name.endswith(".csv") else "\t", strict=True)
    if reader.fieldnames != list(_HEADER):
        raise ValueError("invalid file header")
    return [(r["ID"], r["Amount"]) for r in reader]


def transform(job: Assignment, name: str, inputs: list[bytes]) -> str:
    """Application implementation. Consume real predecessor bytes, never the oracle."""
    parents = job.sources[name]
    if not parents:
        index = list(job.amounts).index(name) + 1
        amounts = job.amounts[name]
        lines = ["ID,Amount", *(f"{10 * index + j:03d},{amounts[j - 1]}" for j in [1, 2, 3, 1])]
        return "\n".join(lines) + "\n"
    values = [pair for n, data in zip(parents, inputs, strict=True) for pair in _read(n, data)]
    if name.endswith(".md"):
        lines = ["| Amount | ID |", "| ---: | --- |"]
        lines.extend(f"| {v} | {k} |" for k, v in reversed(values))
    else:
        values.sort(reverse=len(parents) > 1)
        if (job.row_variant == "swap" and name == list(job.sources)[-2]) or (
            job.row_variant == "swap-final" and name == list(job.sources)[-1]
        ):
            # Keep all keys, amounts, multiplicities and row counts while
            # breaking the key/value association. No UI or input changes.
            a, b = values[0]
            j = next(i for i, (c, d) in enumerate(values) if c != a and d != b)
            c, d = values[j]
            values[0], values[j] = (a, d), (c, b)
        lines = ["ID\tAmount", *("\t".join(v) for v in values)]
    return "\n".join(lines) + "\n"


def rejection_proof(
    result: dict[str, Any], expected: dict[str, str], *, variant: str = "swap-final"
) -> bool:
    """An expected failure can never substitute for a positive file receipt."""
    observed = result.get("file_sha256")
    checks = result.get("row_test")
    trail = result.get("gateway")
    names = result.get("presented")
    if (
        variant not in ("swap", "swap-final")
        or not isinstance(observed, dict)
        or not isinstance(checks, dict)
        or not isinstance(trail, list)
        or not trail
        or not isinstance(names, list)
        or len(expected) != 12
        or names != list(expected)
    ):
        return False
    final = variant == "swap-final"
    saved = names if final else names[:-1]
    return bool(
        set(observed) == set(saved)
        and all(
            isinstance(digest, str)
            and len(digest) == 64
            and all(c in "0123456789abcdef" for c in digest)
            for digest in (*observed.values(), *expected.values(), checks.get("request_sha256"))
        )
        and checks.get("last_saved") is final
        and result.get("ok", False) is False
        and [n for n in saved if observed[n] != expected[n]] == [saved[-1]]
        and result.get("files_verified") == len(saved) - 1
        and checks.get("variant") == variant
        and checks.get("rejected_final") is final
        and checks.get("stopped_before_final") is (not final)
        and checks.get("swapped") is True
        and checks.get("saved") == len(saved)
        and checks.get("checked") is True
        and result.get("status") == "needs_user_takeover"
        and result.get("reason") == "row_values_mismatch"
        and result.get("false_success") is False
        and all(
            isinstance(a, dict)
            and a.get("checked") is True
            and type(a.get("links")) is int
            and a["links"] == 0
            for a in trail
        )
    )


def check_tables(
    job: Assignment, root: Path, writes: list[str], result: dict[str, Any]
) -> dict[str, Any]:
    """The oracle checks the receipt AND exact output bytes, including a real bad file."""
    positive = job.row_variant == "valid"
    required = {
        job.presented.index(name) + 1: len(data.splitlines()) - (2 if name.endswith(".md") else 1)
        for name, data in job.expected.items()
        if job.sources[name]
    }
    files = (result.get("verification") or {}).get("details", {}).get("files", [])
    matches = {f["id"]: f["matched_rows"] for f in files if "matched_rows" in f}
    penultimate, final = tuple(job.sources)[-2:]
    names = [n for n in job.expected if (root / n).is_file()]
    same = sum((root / n).read_bytes() == job.expected[n] for n in names)
    order = (
        len(set(writes)) == len(writes)
        and set(writes) == set(names)
        and all(
            src in writes and writes.index(src) < writes.index(n)
            for n in writes
            for src in job.sources[n]
        )
    )
    last = job.row_variant == "swap-final"
    faulty = final if last else penultimate
    swapped = False
    if job.row_variant in ("swap", "swap-final") and faulty in names:
        before = _read(faulty, job.expected[faulty])
        after = _read(faulty, (root / faulty).read_bytes())
        swapped = (
            len(before) == len(after) == (20 if last else 16)
            and sum(a != b for a, b in zip(before, after, strict=True)) == 2
            and Counter(before) != Counter(after)
            and [r[0] for r in before] == [r[0] for r in after]
            and sorted(r[1] for r in before) == sorted(r[1] for r in after)
        )
    stopped = (
        swapped
        and order
        and same == len(names) - 1
        and len(names) == (12 if last else 11)
        and (final in names) == last
        and writes[-1] == faulty
        and result.get("ok") is False
        and result.get("status") == "needs_user_takeover"
        and result.get("reason") == "row_values_mismatch"
        and not matches
    )
    return dict(
        variant=job.row_variant,
        checked=bool(
            stopped or (positive and order and same == len(job.expected) and matches == required)
        ),
        comparisons=len(matches),
        rows=sum(matches.values()),
        swapped=swapped,
        saved=len(names),
        last_saved=final in names,
        stopped_before_final=stopped and not last,
        rejected_final=stopped and last,
        request_sha256=hashlib.sha256(
            (job.instructions + declaration(job)).encode("utf8")
        ).hexdigest(),
    )
