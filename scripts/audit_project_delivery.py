"""Offline consistency audit for a completed verify_project_delivery.py output.

The audit reads the input directory, prints one JSON document and makes no network
requests. Supply --evidence-sha256 from an independent record to pin the evidence
file. Without that external reference the checks establish internal consistency.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import re
import sqlite3
import stat
import statistics
from contextlib import closing
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any

SOURCES = ("warehouse.json", "dispatch.json")
REPORT = "reconciliation.md"
SCHEMA = "echo.project_delivery_audit.v1"


def _require(ok: bool, reason: str) -> None:
    if not ok:
        raise ValueError(reason)


def _integer(value: Any, name: str, minimum: int = 0) -> int:
    _require(type(value) is int and value >= minimum, f"invalid {name}")
    return value


def _object(raw: bytes | str) -> dict[str, Any]:
    def unique(pairs):
        obj = dict(pairs)
        _require(len(pairs) == len(obj), "duplicate JSON key")
        return obj

    obj = json.loads(raw, object_pairs_hook=unique)
    _require(isinstance(obj, dict), "expected a JSON object")
    return obj


def _stat(path: Path, *, directory: bool) -> None:
    info = path.lstat()
    linked = stat.S_ISLNK(info.st_mode) or (
        getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
    )
    _require(not linked, f"link or reparse point prohibited: {path.name}")
    if directory:
        _require(stat.S_ISDIR(info.st_mode), f"expected directory: {path.name}")
    else:
        _require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1, f"unsafe file: {path.name}")


def _inspect_tree(root: Path) -> set[Path]:
    """Check ancestors and every descendant before opening any input."""
    _require(".." not in root.parts and root != root.parent, "invalid audit root")
    for parent in reversed(root.parents):
        _stat(parent, directory=True)
    _stat(root, directory=True)
    _stat(root / "evidence.json", directory=False)
    pending = [root]
    reports = set()
    while pending:
        for path in pending.pop().iterdir():
            directory = stat.S_ISDIR(path.lstat().st_mode)
            _stat(path, directory=directory)
            if directory:
                pending.append(path)
            if path.name.casefold() == REPORT:
                reports.add(path)
    return reports


def _read(path: Path, limit: int = 16384) -> bytes:
    _stat(path, directory=False)
    with path.open("rb") as handle:
        raw = handle.read(limit + 1)
    _require(len(raw) <= limit, f"oversized input: {path.name}")
    return raw


def _source_records(directory: Path, index: int) -> dict[str, tuple[int, str]]:
    """Reconstruct the fixed synthetic inputs independently of the model and evidence."""
    counts = (42 + index * 7, 39 + index * 8)
    records = {}
    for i, name in enumerate(SOURCES):
        fields = [("ordered", max(counts) + 17), ("shipped", counts[i]), ("returns", index % 5)]
        offset = (index + i) % len(fields)
        expected = json.dumps(dict(fields[offset:] + fields[:offset])).encode()
        raw = _read(directory / name)
        _require(raw == expected, f"unexpected source content: {name}")
        records[name] = (counts[i], hashlib.sha256(raw).hexdigest())
    return records


def _verify_approval(directory: Path, evidence: dict, fingerprint: str, report_hash: str) -> None:
    """Cross-check persisted task results and the owner's one acceptance event."""
    path = directory / "projects" / "projectos.db"
    _stat(path, directory=False)
    for suffix in ("-wal", "-journal"):
        sidecar = path.with_name(path.name + suffix)
        _require(not sidecar.exists() or sidecar.stat().st_size == 0, "unsettled project database")
    # immutable suppresses sidecar creation. Never instantiate a ProjectStore or run migrations.
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro&immutable=1", uri=True)) as db:
        db.execute("PRAGMA trusted_schema=OFF")
        db.execute("PRAGMA query_only=ON")
        project = db.execute("SELECT doc FROM projects WHERE id='reconcile'").fetchone()
        _require(
            project is not None and _object(project[0])["status"] == "done", "incomplete project"
        )
        tasks = {
            name: _object(doc) for name, doc in db.execute("SELECT id, doc FROM tasks LIMIT 3")
        }
        _require(set(tasks) == {"collect", "publish"}, "unexpected persisted task set")
        for name, task in tasks.items():
            _require(task["id"] == name and task["status"] == "done", "incomplete persisted task")
            _require(_integer(task["attempts"], "attempts") == 1, "task replayed")
        collect = tasks["collect"]
        _require(collect["output"] == evidence, "persisted collection differs from evidence")
        expected = {"artifact": REPORT, "sha256": report_hash}
        _require(tasks["publish"]["output"] == expected, "persisted report hash mismatch")
        review = db.execute(
            "SELECT doc FROM milestones WHERE id='review' AND project_id='reconcile'"
        ).fetchone()
        _require(review is not None, "missing review")
        milestone = _object(review[0])
        _require(milestone["spec"].get("requires_owner_acceptance") is True, "approval disabled")
        # Mirror the delivery_fingerprint wire format without executing product code.
        payload = {
            "milestone_id": milestone["id"],
            "name": milestone["name"],
            "goal": milestone["goal"],
            "approved_brief": milestone["spec"].get("approved_brief"),
            "criteria": milestone["success_criteria"],
            "tasks": [
                {
                    "id": collect["id"],
                    "status": collect["status"],
                    "goal": collect["goal"],
                    "criteria": collect["acceptance_criteria"],
                    "output": collect["output"],
                    "review_mode": collect["review_mode"],
                    "reviewed_by": collect["reviewed_by"],
                }
            ],
        }
        encoded = json.dumps(payload, sort_keys=True, ensure_ascii=False, allow_nan=False).encode()
        _require(hashlib.sha256(encoded).hexdigest() == fingerprint, "invalid approval fingerprint")
        rows = db.execute(
            "SELECT payload FROM project_events WHERE project_id='reconcile' "
            "AND kind='project.delivery_accepted' LIMIT 2"
        ).fetchall()
        _require(len(rows) == 1, "expected exactly one approval")
        event = _object(rows[0][0])
        _require(
            event["actor"] == "test-owner"
            and event["milestone_id"] == "review"
            and event["fingerprint"] == fingerprint,
            "approval event mismatch",
        )


def _verify_success(directory: Path, row: dict, records: dict) -> tuple[int, int]:
    collect, publish = row["collect"], row["publish"]
    first = _integer(collect["pid"], "collect PID", 1)
    second = _integer(publish["pid"], "publish PID", 1)
    _require(first != second, "identical restart PIDs")
    fingerprint = collect["fingerprint"]
    _require(fingerprint == publish["fingerprint"], "approval changed across restart")
    evidence = collect["evidence"]
    _require(set(evidence) == set(SOURCES), "wrong evidence sources")
    lines = ["# Shipment reconciliation", ""]
    tokens_in = tokens_out = 0
    for name, (count, digest) in records.items():
        source = evidence[name]
        _require(source["source"] == name and source["worker"] == Path(name).stem, "wrong worker")
        _require(source["sha256"] == digest, f"source hash mismatch: {name}")
        _require(_integer(source["count"], "count") == count, f"incorrect extraction: {name}")
        tokens_in += _integer(source["input_tokens"], "input tokens")
        tokens_out += _integer(source["output_tokens"], "output tokens")
        lines.append(f"- [{name}]({name}) · {count} · SHA256 `{digest}`")
    difference = records[SOURCES[0]][0] - records[SOURCES[1]][0]
    expected = "\n".join([*lines, "", f"Warehouse minus dispatch = {difference}", ""]).encode()
    raw = _read(directory / REPORT)
    _require(expected == raw, "report content or signed difference mismatch")
    digest = hashlib.sha256(raw).hexdigest()
    _require(digest == publish["report_sha256"], "report hash mismatch")
    _verify_approval(directory, evidence, fingerprint, digest)
    return tokens_in, tokens_out


def _cost(total: str | None, currency: str | None, passed: int) -> dict | None:
    if total is None and currency is None:
        return None
    if total is None or currency is None:
        raise ValueError("provide both --total-cost and --currency")
    _require(bool(re.fullmatch("[a-zA-Z]{3}", currency)), "expected a three-letter currency code")
    amount = Decimal(total)
    _require(
        amount.is_finite() and amount >= 0 and math.isfinite(float(amount)), "invalid total cost"
    )
    return {
        "source": "external_meter",
        "currency": currency.upper(),
        "total": float(amount),
        "per_success": float(amount / passed) if passed else None,
    }


def audit(
    root: Path,
    *,
    total_cost: str | None = None,
    currency: str | None = None,
    evidence_sha256: str | None = None,
) -> dict[str, Any]:
    root = root.absolute()
    reports = _inspect_tree(root)
    raw = _read(root / "evidence.json", 8 * 1024 * 1024)
    digest = hashlib.sha256(raw).hexdigest()
    if evidence_sha256 is not None:
        _require(evidence_sha256.lower() == digest, "external evidence hash mismatch")
    summary = _object(raw)
    mode = summary["mode"]
    _require(mode in ("json_readers", "local_model_extraction"), "unexpected evidence mode")
    if mode == "local_model_extraction":
        _require(
            isinstance(summary["model"], str) and bool(summary["model"].strip()), "missing model"
        )
    else:
        _require(summary["model"] is None, "JSON readers cannot claim a model")
    _require(summary["approval"] == "scripted_test_owner", "unexpected approval mode")
    start = _integer(summary.get("start", 0), "start")
    trials = _integer(summary["trials"], "trials", 1)
    runs = summary["runs"]
    _require(
        trials <= 100 and isinstance(runs, list) and trials == len(runs), "trial count mismatch"
    )
    end = start + trials
    _require(_integer(summary.get("end_exclusive", end), "end") == end, "case range mismatch")
    expected_dirs = {f"trial-{i + 1}" for i in range(start, end)}
    actual_dirs = {f.name for f in root.iterdir() if f.name.casefold().startswith("trial-")}
    _require(actual_dirs == expected_dirs, "trial directory set mismatch")
    passed, failed, times = [], [], []
    tokens_in = tokens_out = 0
    for index, row in enumerate(runs, start):
        try:
            _require(isinstance(row, dict) and type(row["ok"]) is bool, "invalid case row")
            _require(
                _integer(row.get("case_index", index), "case index") == index, "case index mismatch"
            )
            name = f"trial-{index + 1}"
            _require(row.get("directory", name) == name, "unexpected case directory")
            directory = root / name
            _stat(directory, directory=True)
            records = _source_records(directory, index)
            if not row["ok"]:
                _require(
                    isinstance(row["error"], str) and bool(row["error"].strip()),
                    "missing failure reason",
                )
                _require(
                    directory / REPORT not in reports and "publish" not in row,
                    "failed case published a report",
                )
                _require(
                    all(p.name in SOURCES for p in directory.iterdir() if p.is_file()),
                    "unexpected output file in failed case",
                )
                failed.append(index)
                continue
            elapsed = row["seconds"]
            _require(
                type(elapsed) in (int, float) and math.isfinite(elapsed) and elapsed >= 0,
                "invalid duration",
            )
            incoming, outgoing = _verify_success(directory, row, records)
            _require(
                mode != "json_readers" or incoming == outgoing == 0,
                "unexpected JSON reader token usage",
            )
            reports.remove(directory / REPORT)
            times.append(elapsed)
            tokens_in += incoming
            tokens_out += outgoing
            passed.append(index)
        except (
            KeyError,
            TypeError,
            ValueError,
            OSError,
            sqlite3.Error,
            AttributeError,
            OverflowError,
        ) as exc:
            raise ValueError(f"case {index}: {exc}") from exc
    _require(not reports, "unexpected report outside a successful case")
    count = len(passed)
    _require(_integer(summary["passed"], "passed") == count, "success count mismatch")
    times.sort()
    for key, expected in {
        "success_rate": count / trials,
        "success_median_s": statistics.median(times) if times else None,
        "success_p95_s": times[math.ceil(0.95 * count) - 1] if times else None,
    }.items():
        _require(type(summary[key]) is not bool and summary[key] == expected, f"{key} mismatch")
    return {
        "schema": SCHEMA,
        "audit_ok": True,
        "all_passed": count == trials,
        "evidence_sha256": digest,
        "external_hash_verified": evidence_sha256 is not None,
        "mode": mode,
        "model": summary["model"],
        "approval": summary["approval"],
        "start": start,
        "end_exclusive": end,
        "trials": trials,
        "passed": count,
        "failed": len(failed),
        "success_rate": count / trials,
        "passed_case_indices": passed,
        "failed_case_indices": failed,
        "verified_reports": count,
        "verified_approvals": count,
        "tokens": {"scope": "successful_cases_only", "input": tokens_in, "output": tokens_out},
        "cost": _cost(total_cost, currency, count),
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "directory", type=Path, help="Output directory from verify_project_delivery.py"
    )
    parser.add_argument("--total-cost", help="Externally metered total cost of this entire batch")
    parser.add_argument("--currency", help="Three-letter currency code for the metered total")
    parser.add_argument("--evidence-sha256", help="Expected hash from an independent source")
    parser.add_argument(
        "--require-all-passed", action="store_true", help="Also fail if any case failed"
    )
    args = parser.parse_args(argv)
    try:
        result = audit(
            args.directory,
            total_cost=args.total_cost,
            currency=args.currency,
            evidence_sha256=args.evidence_sha256,
        )
    except (
        KeyError,
        ValueError,
        OSError,
        TypeError,
        InvalidOperation,
        OverflowError,
        RecursionError,
    ) as exc:
        print(json.dumps({"schema": SCHEMA, "audit_ok": False, "error": str(exc)}))
        return 1
    print(json.dumps(result, allow_nan=False, indent=2))
    return int(args.require_all_passed and not result["all_passed"])


if __name__ == "__main__":
    raise SystemExit(main())
