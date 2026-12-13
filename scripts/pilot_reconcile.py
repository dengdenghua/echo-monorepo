"""Reconcile one human pilot with a separate, anonymous review of the evidence.

No output establishes authenticity or authorizes a rollout. The reviewer must
check the original records independently and keep those records offline.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
from collections import Counter
from datetime import date
from decimal import Decimal, InvalidOperation
from pathlib import Path

if __package__:
    from . import pilot_metrics as pilot
else:
    import pilot_metrics as pilot

SCHEMA = "echo.pilot_evidence.v1"
DATES = ("cycle_end", "next_cycle_end", "as_of")
COST = ("metered_sha256", "support_sha256", "support_s", "support_extra")
PERSON = ("followup_sha256", "reuse_attempt_id", "statement_sha256", "orders")
ORDER = ("order_sha256", "status", "received", "refunded")
STATES = ("settled", "partial_refund", "refunded", "pending", "free")


def _require(ok, message):
    if not ok:
        raise ValueError(message)


def _exact_number(token):
    # pilot.summarize expects ordinary JSON numbers. Never silently alter a
    # measured amount in the conversion to that format.
    value = float(token)
    _require(Decimal(token) == Decimal(str(value)), "numeric precision lost")
    return value


def _read(path):
    with path.open("rb") as source:
        raw = source.read(8 * 1024 * 1024 + 1)
    _require(len(raw) <= 8 * 1024 * 1024, "input too large")
    data = json.loads(
        raw.decode("utf-8-sig"), object_pairs_hook=pilot._unique_keys, parse_float=_exact_number
    )
    return data, hashlib.sha256(raw).hexdigest()


def _batch(path):
    data, digest = _read(path)
    summary = pilot.summarize(data)
    _require(data["kind"] == "human", "synthetic batch cannot be reconciled")
    return data, digest, summary


def template(path: Path) -> dict:
    data, digest, _ = _batch(path)
    return {
        "schema": SCHEMA,
        "batch_sha256": digest,
        "currency": data["currency"],
        **dict.fromkeys(("independent_human_review", "observation_sha256", *DATES, *COST)),
        "trials": [{"trial_id": t["trial_id"], **dict.fromkeys(PERSON)} for t in data["trials"]],
    }


def _proof(value, seen):
    if value is None:
        return False
    _require(isinstance(value, str) and re.fullmatch("[0-9a-f]{64}", value), "invalid digest")
    _require(value not in seen, "duplicate evidence or order")
    seen.add(value)
    return True


def _amount(value):
    _require(
        isinstance(value, str) and re.fullmatch(r"(0|[1-9][0-9]{0,13})(\.[0-9]{1,6})?", value),
        "expected unsigned decimal string",
    )
    return Decimal(value)


def _window(ledger):
    try:
        end, until, now = (date.fromisoformat(ledger[key]) for key in DATES)
    except (ValueError, TypeError):
        raise ValueError("missing or invalid date") from None
    _require(
        [d.isoformat() for d in (end, until, now)] == [ledger[k] for k in DATES]
        and end < until
        and now <= date.today(),
        "invalid cycle or future review",
    )
    return end, until, now


def _reuse(trial, evidence, window, seen):
    end, until, now = window
    rows = trial["attempts"]
    days = [date.fromisoformat(r["date"]) for r in rows]
    _require(
        days == sorted(days) and days[0] <= end and days[-1] <= min(now, until),
        "attempt outside cohort or out of order",
    )
    for row, day in zip(rows, days, strict=True):
        if row.get("attempt_kind") == "reuse":
            _require(day > end, "reuse before next cycle")
    witness = _proof(evidence["followup_sha256"], seen)
    ref = evidence["reuse_attempt_id"]
    if ref is not None:
        item = next((r for r in rows if r["attempt_id"] == ref), None)
        _require(
            item is not None and date.fromisoformat(item["date"]) > end and trial["reused"] is True,
            "reuse does not match participant, window or followup",
        )
        if "attempt_kind" in item:
            _require(
                item["attempt_kind"] == "reuse"
                and item["sample_group"] in ("A", "B")
                and any(
                    r["sample_group"] in ("A", "B") and day <= end
                    for r, day in zip(rows, days, strict=True)
                ),
                "retry or unclassified task cannot establish reuse",
            )
    if now <= end:
        _require(trial["reused"] is None and not witness, "followup before next cycle")
        return "not_due"
    if witness and ref is not None:
        return "yes"
    if now < until:
        return "open"
    return "no" if witness and trial["reused"] is False else "unknown"


def _order(order, seen):
    _require(isinstance(order, dict) and order.keys() == set(ORDER), "invalid order fields")
    _require(_proof(order["order_sha256"], seen), "missing order digest")
    status = order["status"]
    if status in ("pending", "free"):
        _require(order["received"] is None and order["refunded"] is None, "unexpected cash")
        return status, Decimal(0), Decimal(0)
    _require(status == "settled", "invalid order status")
    cash, refund = _amount(order["received"]), _amount(order["refunded"])
    _require(cash > 0 and refund <= cash, "invalid settlement")
    state = "refunded" if refund == cash else "partial_refund" if refund else "settled"
    return state, cash, refund


def _payment(trial, evidence, seen, states):
    statement = _proof(evidence["statement_sha256"], seen)
    orders = evidence["orders"]
    if orders is None:
        return "unknown", None
    _require(isinstance(orders, list), "expected order list")
    rows = [_order(order, seen) for order in orders]
    if not statement or trial["payment_verified"] is None:
        return "unknown", None
    received = sum((r[1] for r in rows), Decimal(0))
    _require((received > 0) == trial["payment_verified"], "historical payment conflict")
    states.update(r[0] for r in rows)
    net = received - sum((r[2] for r in rows), Decimal(0))
    return "yes" if net > 0 else "no", net


def _cost(ledger, summary, seen):
    billed = _proof(ledger["metered_sha256"], seen)
    supported = _proof(ledger["support_sha256"], seen)
    seconds, extra = ledger["support_s"], ledger["support_extra"]
    if seconds is not None:
        _require(type(seconds) is int and 0 <= seconds < 2**53, "invalid support time")
    if extra is not None:
        extra = _amount(extra)
    metered = summary["cost"]["metered_total"]
    success = summary["success"]
    unit = None
    if (
        billed
        and supported
        and metered is not None
        and seconds is not None
        and extra is not None
        and success["yes"]
        and not success["unknown"]
    ):
        unit = format((Decimal(str(metered)) + extra) / success["yes"], "f")
    return {
        "support_s": seconds if supported else None,
        "successful_deliveries": success["yes"],
        "per_success_including_support": unit,
    }


def _rate(counts, participants, *, closed=True):
    known = counts["yes"] + counts["no"]
    return {
        **{s: counts[s] for s in ("yes", "no", "not_due", "open", "unknown")},
        "total": participants,
        "rate": counts["yes"] / participants if closed and known == participants else None,
    }


def reconcile(batch: Path, evidence: Path) -> dict:
    data, digest, summary = _batch(batch)
    ledger, fingerprint = _read(evidence)
    _require(
        isinstance(ledger, dict)
        and ledger.keys()
        == {
            "schema",
            "batch_sha256",
            "currency",
            "independent_human_review",
            "observation_sha256",
            *DATES,
            *COST,
            "trials",
        }
        and ledger["schema"] == SCHEMA
        and ledger["batch_sha256"] == digest,
        "wrong evidence schema or batch digest",
    )
    seen = {digest, fingerprint}
    _require(
        ledger["independent_human_review"] is True and _proof(ledger["observation_sha256"], seen),
        "independent review of human observations required",
    )
    currency = ledger["currency"]
    if currency is not None:
        _require(isinstance(currency, str) and re.fullmatch("[A-Z]{3}", currency), "currency")
    _require(data["currency"] in (None, currency), "inconsistent currency")
    window = _window(ledger)
    people = ledger["trials"]
    total = summary["trials"]
    _require(isinstance(people, list) and len(people) == total, "incomplete roster")
    by_id = {trial["trial_id"]: trial for trial in data["trials"]}
    reuse, paid, orders = Counter(), Counter(), Counter()
    net = Decimal(0)
    for person in people:
        _require(
            isinstance(person, dict)
            and person.keys() == {"trial_id", *PERSON}
            and isinstance(person["trial_id"], str)
            and person["trial_id"] in by_id,
            "invalid or duplicate participant",
        )
        trial = by_id.pop(person["trial_id"])
        reuse[_reuse(trial, person, window, seen)] += 1
        state, cash = _payment(trial, person, seen, orders)
        paid[state] += 1
        if cash is not None:
            net += cash
    retention = _rate(reuse, total, closed=window[2] >= window[1])
    costs = _cost(ledger, summary, seen)
    if currency is None:
        _require(
            ledger["support_extra"] is None
            and not any(orders[k] for k in ("settled", "partial_refund", "refunded")),
            "currency required for monetary amounts",
        )
    missing = {
        "next_cycle_reuse": retention["rate"] is None,
        "payment_review": bool(paid["unknown"]),
        "pending_orders": bool(orders["pending"]),
        "unit_cost": costs["per_success_including_support"] is None,
    }
    review = (
        "stop"
        if summary["review"] == "stop"
        else "needs_evidence"
        if any(missing.values())
        else "manual_review"
    )
    return {
        "schema": "echo.pilot_reconciliation.v1",
        "review": review,
        "unresolved": [k for k, v in missing.items() if v],
        "batch_sha256": digest,
        "evidence_sha256": fingerprint,
        **{key: ledger[key] for key in DATES},
        "currency": currency,
        "attempts": summary["attempts"],
        "abandoned_attempts": summary["outcomes"]["abandoned"],
        "abandonment_rate": summary["outcomes"]["abandoned"] / summary["attempts"],
        "next_cycle_reuse": retention,
        "net_payers_as_of": _rate(paid, total),
        "reconciled_orders": {state: orders[state] for state in STATES},
        "net_received_as_of": None if paid["unknown"] else format(net, "f"),
        "cost": costs,
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("batch", type=Path)
    parser.add_argument("evidence", type=Path)
    parser.add_argument("--template", action="store_true", help="Create a blank review ledger")
    args = parser.parse_args(argv)
    try:
        if args.template:
            ledger = template(args.batch)
            with args.evidence.open("x", encoding="utf-8") as file:
                file.write(json.dumps(ledger, indent=2) + "\n")
            print(json.dumps({"template_created": True}))
            return 0
        result = reconcile(args.batch, args.evidence)
    except (
        OSError,
        UnicodeError,
        json.JSONDecodeError,
        RecursionError,
        OverflowError,
        InvalidOperation,
    ):
        print(json.dumps({"review": "stop", "error": "file unavailable or invalid JSON"}))
        return 1
    except ValueError as exc:
        print(json.dumps({"review": "stop", "error": str(exc)}))
        return 1
    print(json.dumps(result, indent=2, allow_nan=False))
    return 0 if result["review"] == "manual_review" else 2


if __name__ == "__main__":
    raise SystemExit(main())
