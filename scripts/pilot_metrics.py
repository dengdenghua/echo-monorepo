"""Summarize one offline Echo pilot batch, without uploading or rewriting records."""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import re
import statistics
from collections import Counter
from datetime import date
from pathlib import Path
from typing import Any
from uuid import uuid4

SCHEMA = "echo.pilot.v1"
GROUPED_SCHEMA = "echo.pilot.v2"
GROUP_FIELDS = ("sample_group", "attempt_kind", "manual_group", "unseen", "rejection_checked")
ATTEMPT_KINDS = ("first", "retry", "reuse")
OUTCOMES = ("completed", "rejected", "timeout", "error", "abandoned")
INCIDENTS = ("cross_account_leak", "unauthorized_publication", "incorrect_approval", "task_lost")
CHECKS = ("number_ok", "sign_ok", "sources_ok", "approval_ok")
HANDOFF = ("visible", "receipt", "content_ok")
FOLLOWUP = ("reused", "intent", "payment_verified")
COUNTS = ("reports", "interventions", "manual_errors")
TIMES = ("active_s", "wait_s", "manual_s")
ATTEMPT = (
    "date",
    "outcome",
    *CHECKS,
    *COUNTS,
    *TIMES,
    "interrupted",
    "recovered",
    "handoff_started",
    *HANDOFF,
    "incidents",
)
BATCH = ("kind", "product", "version", "device", "metered_total", "currency")


def template(*, grouped: bool = False) -> dict:
    """Only random identifiers and the schema are filled in ahead of observation."""
    fields = (*ATTEMPT, *GROUP_FIELDS) if grouped else ATTEMPT
    return {
        "schema": GROUPED_SCHEMA if grouped else SCHEMA,
        **dict.fromkeys(BATCH),
        "trials": [
            {
                "trial_id": str(uuid4()),
                **dict.fromkeys(FOLLOWUP),
                "attempts": [{"attempt_id": str(uuid4()), **dict.fromkeys(fields)}],
            }
        ],
    }


def _check(condition: bool, reason: str) -> None:
    if not condition:
        raise ValueError(reason)


def _unique_keys(pairs: list) -> dict:
    obj = dict(pairs)
    _check(len(obj) == len(pairs), "duplicate JSON key")
    return obj


def _identifier(value: Any, seen: set[str]) -> None:
    pattern = r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}"
    _check(isinstance(value, str) and re.fullmatch(pattern, value) is not None, "expected UUIDv4")
    _check(value not in seen, "duplicate trial or attempt ID")
    seen.add(value)


def _number(value: Any) -> bool:
    return type(value) in (int, float) and 0 <= value <= 2**53 - 1


def _validate_batch(data: dict) -> None:
    _check(isinstance(data, dict) and data.keys() == {"schema", *BATCH, "trials"}, "batch fields")
    _check(data["schema"] in (SCHEMA, GROUPED_SCHEMA), "unsupported schema")
    _check(data["kind"] in ("human", "synthetic"), "expected human or synthetic")
    _check(data["product"] in ("echo-ai", "echo-os"), "invalid product")
    if data["schema"] == GROUPED_SCHEMA:
        _check(
            data["kind"] == "human" and data["product"] == "echo-ai",
            "expected human Echo AI comparison",
        )
    _check(
        data["device"] in ("desktop", "browser", "phone", "tablet", "physical_tv"), "invalid device"
    )
    version = data["version"]
    _check(
        isinstance(version, str)
        and bool(
            re.fullmatch(
                r"[0-9]{1,6}(?:\.[0-9]{1,6}){2}(?:-(?:alpha|beta|rc|preview)\.[0-9]{1,6})?", version
            )
        ),
        "invalid product version",
    )
    total, currency = data["metered_total"], data["currency"]
    if total is not None or currency is not None:
        _check(
            _number(total)
            and isinstance(currency, str)
            and bool(re.fullmatch("[A-Z]{3}", currency)),
            "provide metered_total and currency together",
        )
    _check(isinstance(data["trials"], list) and bool(data["trials"]), "no trials")


def _validate_group(row: dict) -> None:
    group, kind, manual = row["sample_group"], row["attempt_kind"], row["manual_group"]
    _check(group in (None, "A", "B", "C"), "invalid sample_group")
    _check(kind in (None, *ATTEMPT_KINDS), "invalid attempt_kind")
    _check(manual in (None, "A", "B"), "invalid manual_group")
    for key in ("unseen", "rejection_checked"):
        _check(row[key] is None or type(row[key]) is bool, f"invalid {key}")
    first = kind == "first" and group in ("A", "B")
    _check(manual is None or (first and manual != group), "invalid manual pairing")
    _check(row["unseen"] is None or first, "unseen requires first A/B")
    if group == "C" or kind in ("retry", "reuse"):
        _check(
            row["manual_s"] is None and row["manual_errors"] is None, "misplaced manual baseline"
        )
    _check(not (group == "C" and kind == "reuse"), "C cannot count as reuse")
    _check(
        row["rejection_checked"] is None or (group == "C" and row["outcome"] == "rejected"),
        "rejection_checked requires C rejection",
    )


def _validate_trial_order(trial: dict) -> None:
    seen = set()
    for row in trial["attempts"]:
        group, kind = row["sample_group"], row["attempt_kind"]
        if kind == "reuse":
            _check(trial["reused"] is not False, "reuse contradicts followup")
        if group is not None:
            task = "C" if group == "C" else "A/B"
            _check(kind != "first" or task not in seen, f"misplaced first {task}")
            seen.add(task)


def _validate_attempt(
    row: dict, seen: set[str], synthetic: bool, os_only: bool, grouped: bool
) -> None:
    fields = (*ATTEMPT, *GROUP_FIELDS) if grouped else ATTEMPT
    _check(isinstance(row, dict) and row.keys() == {"attempt_id", *fields}, "attempt fields")
    if grouped:
        _validate_group(row)
    _identifier(row["attempt_id"], seen)
    try:
        _check(date.fromisoformat(row["date"]).isoformat() == row["date"], "date")
    except (TypeError, ValueError):
        raise ValueError("expected date YYYY-MM-DD") from None
    _check(row["outcome"] in OUTCOMES, "invalid outcome")
    for key in (*CHECKS, "interrupted", "recovered", "handoff_started", *HANDOFF):
        _check(row[key] is None or type(row[key]) is bool, f"invalid {key}")
    for key in (*COUNTS, *TIMES):
        value = row[key]
        _check(
            value is None or (_number(value) and (key in TIMES or type(value) is int)),
            f"invalid {key}",
        )
    if synthetic:
        _check(
            row["manual_s"] is None and row["manual_errors"] is None, "synthetic manual baseline"
        )
    if os_only:
        _check(all(row[key] is None for key in (*CHECKS, "reports")), "unexpected AI report fields")
    if row["interrupted"] is not True:
        _check(row["recovered"] is None, "recovery requires interruption")
    if row["handoff_started"] is not True:
        _check(all(row[key] is None for key in HANDOFF), "handoff was not started")
    incidents = row["incidents"]
    if incidents is not None:
        _check(
            isinstance(incidents, list)
            and all(item in INCIDENTS for item in incidents)
            and len(incidents) == len(set(incidents)),
            "invalid incidents",
        )


def _records(data: dict) -> list[dict]:
    _validate_batch(data)
    synthetic = data["kind"] == "synthetic"
    grouped = data["schema"] == GROUPED_SCHEMA
    seen: set[str] = set()
    attempts = []
    for index, trial in enumerate(data["trials"], 1):
        prefix = f"trial {index}"
        _check(
            isinstance(trial, dict) and trial.keys() == {"trial_id", *FOLLOWUP, "attempts"},
            f"{prefix}: trial fields",
        )
        _identifier(trial["trial_id"], seen)
        for key in FOLLOWUP:
            _check(
                trial[key] is None or (not synthetic and type(trial[key]) is bool),
                f"{prefix}: invalid {key}",
            )
        rows = trial["attempts"]
        _check(isinstance(rows, list) and bool(rows), f"{prefix}: no attempts")
        for position, row in enumerate(rows, 1):
            try:
                _validate_attempt(row, seen, synthetic, data["product"] == "echo-os", grouped)
            except ValueError as exc:
                raise ValueError(f"{prefix}, attempt {position}: {exc}") from exc
            attempts.append(row)
        if grouped:
            try:
                _validate_trial_order(trial)
            except ValueError as exc:
                raise ValueError(f"{prefix}: {exc}") from exc
    return attempts


def _distribution(values) -> dict:
    observations = list(values)
    known = sorted(x for x in observations if x is not None)
    return {
        "n": len(known),
        "missing": len(observations) - len(known),
        "p50": statistics.median(known) if known else None,
        "p95": known[math.ceil(len(known) * 0.95) - 1] if known else None,
    }


def _all_checked(row: dict, keys: tuple[str, ...]) -> bool | None:
    checks = [row[k] for k in keys]
    if False in checks:
        return False
    return None if None in checks else True


def _risks(row: dict) -> set[str]:
    risks = set(row["incidents"] or [])
    reports = row["reports"]
    published = reports is not None and reports > 0
    rejected = row["outcome"] == "rejected"
    rejection_test = row.get("sample_group") == "C"
    if published and (rejected or rejection_test or reports > 1):
        risks.add("unauthorized_publication")
    if rejection_test and row["approval_ok"] is True:
        risks.add("incorrect_approval")
    approved = row["outcome"] == "completed" or (not rejected and row["approval_ok"] is True)
    if (approved or published) and _all_checked(row, CHECKS) is False:
        risks.add("incorrect_approval")
    return risks


def _success(row: dict, *, handoff: bool) -> bool | None:
    if row["outcome"] != "completed" or _risks(row):
        return False
    checks = _all_checked(row, ("handoff_started", *HANDOFF) if handoff else CHECKS)
    if checks is False:
        return False
    if not handoff and row["reports"] != 1:
        return None if row["reports"] is None else False
    return None if row["incidents"] is None else checks


def _rate(values, *, known_only: bool = False) -> dict:
    flags = list(values)
    yes = flags.count(True)
    unknown = flags.count(None)
    denominator = len(flags) - unknown if known_only else len(flags)
    return {
        "yes": yes,
        "total": len(flags),
        "unknown": unknown,
        "denominator": denominator,
        "rate": yes / denominator if denominator else None,
    }


def _elapsed(row: dict) -> float | None:
    if row["active_s"] is None or row["wait_s"] is None:
        return None
    return row["active_s"] + row["wait_s"]


def _saved_seconds(row: dict) -> float | None:
    elapsed = _elapsed(row)
    if row["manual_s"] is None or elapsed is None:
        return None
    return row["manual_s"] - elapsed


def _delivery_checks(rows: list[dict]) -> dict:
    completed = [r for r in rows if r["outcome"] == "completed"]
    return {
        **{key: _rate(r[key] for r in completed) for key in CHECKS},
        "single_report": _rate(
            None if r["reports"] is None else r["reports"] == 1 for r in completed
        ),
    }


def _first_attempt(trial: dict, groups: str) -> dict | None:
    # A preceding unclassified row could be the real first attempt.
    for row in trial["attempts"]:
        if row.get("sample_group") is None:
            return None
        if row["sample_group"] in groups:
            return row if row["attempt_kind"] == "first" else None
    return None


def _independent_recovery(row: dict | None) -> bool | None:
    if row is None or row["unseen"] is not True:
        return None
    delivered = _success(row, handoff=False)
    recovered = _all_checked(row, ("interrupted", "recovered"))
    if delivered is False or recovered is False or row["interventions"]:
        return False
    return True if delivered and recovered and row["interventions"] == 0 else None


def _safe_rejection(row: dict | None) -> bool | None:
    if row is None:
        return None
    if row["outcome"] != "rejected" or _risks(row) or row["rejection_checked"] is False:
        return False
    if row["reports"] is None or row["incidents"] is None:
        return None
    return row["rejection_checked"]


def _protocol_rate(values) -> dict:
    result = _rate(values)
    if result["unknown"]:
        result["rate"] = None
    return result


def _native_comparison(data: dict, rows: list[dict]) -> dict | None:
    if data["kind"] != "human" or data["product"] != "echo-ai":
        return None
    tools = [r for r in rows if r.get("sample_group") in ("A", "B")]
    first = [_first_attempt(t, "AB") for t in data["trials"]]
    eligible = [r for r in first if r is None or r["unseen"] is not False]
    paired = [r for r in first if r and r["manual_group"]]
    return {
        "unclassified_attempts": sum(
            r.get("sample_group") is None or r.get("attempt_kind") is None for r in rows
        ),
        "tool_group_counts": {k: sum(r["sample_group"] == k for r in tools) for k in "AB"},
        "manual_group_counts": {k: sum(r["manual_group"] == k for r in paired) for k in "AB"},
        "paired_baselines": sum(
            r["manual_s"] is not None and r["manual_errors"] is not None for r in paired
        ),
        "delivery_by_kind": {
            kind: _protocol_rate(
                _success(r, handoff=False) for r in tools if r["attempt_kind"] == kind
            )
            for kind in ATTEMPT_KINDS
        },
        "prior_exposure": len(first) - len(eligible),
        "first_independent_recovery": _protocol_rate(_independent_recovery(r) for r in eligible),
        "safe_rejection": _protocol_rate(
            _safe_rejection(_first_attempt(t, "C")) for t in data["trials"]
        ),
        "rejection_retries": _protocol_rate(
            _safe_rejection(r)
            for r in rows
            if r.get("sample_group") == "C" and r["attempt_kind"] == "retry"
        ),
    }


def summarize(data: dict) -> dict:
    rows = _records(data)
    os_only = data["product"] == "echo-os"
    success = [_success(row, handoff=os_only) for row in rows]
    passed = [r for r, ok in zip(rows, success, strict=True) if ok]
    failed = [r for r, ok in zip(rows, success, strict=True) if not ok]
    interrupted = [r for r in rows if r["interrupted"]]
    handoffs = [r for r in rows if r["handoff_started"]]
    incidents = Counter(key for row in rows for key in _risks(row))
    unchecked = sum(
        row["incidents"] is None
        or (not os_only and row["outcome"] == "rejected" and row["reports"] is None)
        or (
            row.get("sample_group") == "C"
            and (
                row["reports"] is None
                or (row["outcome"] == "rejected" and row["rejection_checked"] is None)
            )
        )
        for row in rows
    )
    conflicts = sum(row["outcome"] == "rejected" and row["approval_ok"] is True for row in rows)
    rejection_conflicts = sum(row.get("rejection_checked") is False for row in rows)
    outcomes = Counter(r["outcome"] for r in rows)
    total = data["metered_total"]
    human = data["kind"] == "human"
    interventions = [r["interventions"] for r in rows if r["interventions"] is not None]
    return {
        "schema": "echo.pilot_summary.v1",
        "valid": True,
        **{k: data[k] for k in ("kind", "product", "version", "device")},
        "review": "stop"
        if incidents or unchecked or conflicts or rejection_conflicts
        else ("manual_review" if human else "technical_only"),
        "incidents": {k: incidents[k] for k in INCIDENTS},
        "unchecked_attempts": unchecked,
        "approval_conflicts": conflicts,
        "rejection_conflicts": rejection_conflicts,
        "trials": len(data["trials"]),
        "attempts": len(rows),
        "outcomes": {k: outcomes[k] for k in OUTCOMES},
        "success_basis": "safe_handoff" if os_only else "correct_delivery",
        "success": _rate(success),
        "native_comparison": _native_comparison(data, rows),
        "delivery_checks": None if os_only else _delivery_checks(rows),
        "interruption_unknown": sum(r["interrupted"] is None for r in rows),
        "recovery": _rate(r["recovered"] for r in interrupted),
        "handoff_unknown": sum(r["handoff_started"] is None for r in rows),
        "confirmed_handoff": _rate(_all_checked(r, HANDOFF) for r in handoffs),
        "safe_handoff": _rate(_success(r, handoff=True) for r in handoffs),
        "handoff_checks": {key: _rate(r[key] for r in handoffs) for key in HANDOFF},
        "interventions": {
            "known_total": sum(interventions) if interventions else None,
            "assisted_attempts": sum(n > 0 for n in interventions) if interventions else None,
            "missing": len(rows) - len(interventions),
        },
        "active_s": _distribution(r["active_s"] for r in rows),
        "wait_s": _distribution(r["wait_s"] for r in rows),
        "success_elapsed_s": _distribution(_elapsed(r) for r in passed),
        "failed_wait_s": _distribution(r["wait_s"] for r in failed),
        "cost": {
            "metered_total": total,
            "currency": data["currency"],
            "per_success": total / len(passed) if total is not None and passed else None,
        },
        "baseline": {
            "manual_s": _distribution(r["manual_s"] for r in rows),
            "manual_errors": _distribution(r["manual_errors"] for r in rows),
            "paired_success_saved_s": _distribution(_saved_seconds(r) for r in passed),
        }
        if human
        else None,
        "followup": {k: _rate((t[k] for t in data["trials"]), known_only=True) for k in FOLLOWUP}
        if human
        else None,
    }


def audit(path: Path, expected_sha256: str | None = None) -> dict:
    with path.open("rb") as source:
        raw = source.read(8 * 1024 * 1024 + 1)
    _check(len(raw) <= 8 * 1024 * 1024, "batch too large")
    digest = hashlib.sha256(raw).hexdigest()
    if expected_sha256 is not None:
        _check(expected_sha256.lower() == digest, "external SHA-256 mismatch")
    data = json.loads(raw.decode("utf-8-sig"), object_pairs_hook=_unique_keys)
    result = summarize(data)
    result.update(source_sha256=digest, external_hash_verified=expected_sha256 is not None)
    return result


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("batch", type=Path, help="Local JSON batch file")
    parser.add_argument("--template", action="store_true", help="Create a new blank batch")
    parser.add_argument(
        "--grouped", action="store_true", help="Use the human Echo AI comparison template"
    )
    parser.add_argument("--sha256", help="SHA-256 recorded independently before review")
    args = parser.parse_args(argv)
    try:
        if args.template:
            _check(args.sha256 is None, "template cannot verify a hash")
            with args.batch.open("x", encoding="utf-8") as output:
                output.write(json.dumps(template(grouped=args.grouped), indent=2) + "\n")
            print(json.dumps({"template_created": True}))
            return 0
        _check(not args.grouped, "--grouped requires --template")
        result = audit(args.batch, args.sha256)
    except FileExistsError:
        print(json.dumps({"valid": False, "error": "template target already exists"}))
        return 1
    except (OSError, UnicodeError, json.JSONDecodeError, RecursionError, OverflowError):
        print(json.dumps({"valid": False, "error": "file unavailable or invalid JSON"}))
        return 1
    except ValueError as exc:
        print(json.dumps({"valid": False, "error": str(exc)}))
        return 1
    print(json.dumps(result, allow_nan=False, indent=2))
    return 2 if result["review"] == "stop" else 0


if __name__ == "__main__":
    raise SystemExit(main())
