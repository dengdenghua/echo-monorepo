"""Made-up, disposable records verify the calculations only. Never use as pilot evidence."""

from __future__ import annotations

import hashlib
import json
from copy import deepcopy
from datetime import date, timedelta

import pytest

from scripts import pilot_metrics as pilot
from scripts import pilot_reconcile as review


def _sha(text):
    return hashlib.sha256(text.encode("ascii")).hexdigest()


def _attempt(day, *, kind="first", outcome="completed"):
    row = pilot.template(grouped=True)["trials"][0]["attempts"][0]
    row.update(
        date=day,
        sample_group="A",
        attempt_kind=kind,
        outcome=outcome,
        incidents=[],
        reports=1 if outcome == "completed" else 0,
    )
    if outcome == "completed":
        row.update(dict.fromkeys(pilot.CHECKS, True))
    return row


def _batch():
    data = pilot.template(grouped=True)
    data.update(
        kind="human",
        product="echo-ai",
        version="0.2.0",
        device="browser",
        metered_total=1.2,
        currency="CNY",
    )
    first = data["trials"][0]
    first.update(
        reused=True,
        payment_verified=True,
        attempts=[
            _attempt("2022-01-01", outcome="abandoned"),
            _attempt("2022-01-02", kind="retry"),
            _attempt("2022-01-09", kind="reuse"),
        ],
    )
    second = pilot.template()["trials"][0]
    second.update(reused=False, payment_verified=False, attempts=[_attempt("2022-01-03")])
    data["trials"].append(second)
    return data


def _write(path, value):
    path.write_text(json.dumps(value), encoding="utf-8")
    return path


def _order(key, status="settled", received="4.20", refunded="0.10"):
    return dict(order_sha256=_sha(key), status=status, received=received, refunded=refunded)


def _files(tmp_path, data=None):
    data = data or _batch()
    batch = _write(tmp_path / "batch.json", data)
    ledger = review.template(batch)
    ledger.update(
        independent_human_review=True,
        observation_sha256=_sha("roster"),
        cycle_end="2022-01-07",
        next_cycle_end="2022-01-14",
        as_of="2022-01-14",
        support_s=150,
        support_extra="0.30",
        support_sha256=_sha("support"),
        metered_sha256=_sha("metered"),
    )
    first, second = ledger["trials"]
    first.update(
        reuse_attempt_id=data["trials"][0]["attempts"][-1]["attempt_id"],
        followup_sha256=_sha("f1"),
        statement_sha256=_sha("s1"),
        orders=[_order("one"), _order("two", received="3", refunded="0")],
    )
    second.update(followup_sha256=_sha("f2"), statement_sha256=_sha("s2"), orders=[])
    return batch, ledger


def _result(batch, ledger):
    return review.reconcile(batch, _write(batch.parent / "review.json", ledger))


def test_full_reconciliation_uses_all_people_and_attempts_and_has_no_raw_keys(tmp_path, capsys):
    batch, ledger = _files(tmp_path)
    ledger["trials"].reverse()
    report = _result(batch, ledger)
    assert report["review"] == "manual_review"
    assert report["attempts"] == 4 and report["abandoned_attempts"] == 1
    assert report["cost"] == {
        "successful_deliveries": 3,
        "support_s": 150,
        "per_success_including_support": "0.50",
    }
    assert report["next_cycle_reuse"]["rate"] == 0.5
    assert report["net_payers_as_of"]["yes"] == 1 and report["net_payers_as_of"]["rate"] == 0.5
    assert report["net_received_as_of"] == "7.10"
    assert report["reconciled_orders"] == dict(
        settled=1, partial_refund=1, refunded=0, pending=0, free=0
    )
    path = tmp_path / "review.json"
    originals = batch.read_bytes(), path.read_bytes()
    assert review.main([str(batch), str(path)]) == 0
    text = capsys.readouterr().out
    assert report == json.loads(text)
    for person in ledger["trials"]:
        assert person["trial_id"] not in text and person["statement_sha256"] not in text
    assert _sha("one") not in text and report["batch_sha256"] == ledger["batch_sha256"]
    assert originals == (batch.read_bytes(), path.read_bytes())


def test_template_does_not_assert_observations_or_overwrite(tmp_path, capsys):
    batch = _write(tmp_path / "batch.json", _batch())
    path = tmp_path / "review.json"
    args = [str(batch), str(path)]
    assert review.main([*args, "--template"]) == 0
    raw = path.read_bytes()
    ledger = json.loads(raw)
    assert ledger["batch_sha256"] == hashlib.sha256(batch.read_bytes()).hexdigest()
    assert ledger["independent_human_review"] is None
    assert all(p["orders"] is None for p in ledger["trials"])
    assert review.main([*args, "--template"]) == 1 and path.read_bytes() == raw
    assert review.main(args) == 1
    assert '"review": "stop"' in capsys.readouterr().out


def test_synthetic_and_extra_fixture_metadata_are_rejected(tmp_path):
    data = pilot.template()
    data.update(kind="synthetic", product="echo-os", version="0.3.0", device="browser")
    data["trials"][0]["attempts"][0].update(date="2022-01-02", outcome="error", incidents=[])
    with pytest.raises(ValueError, match="synthetic"):
        review.template(_write(tmp_path / "synthetic.json", data))
    data = _batch()
    data["scriptedFixturesOnly"] = True
    with pytest.raises(ValueError):
        review.template(_write(tmp_path / "pretend.json", data))


@pytest.mark.parametrize("missing", [*review.COST])
def test_cost_requires_verified_measurement_and_support(tmp_path, missing):
    batch, ledger = _files(tmp_path)
    ledger[missing] = None
    result = _result(batch, ledger)
    assert result["cost"]["per_success_including_support"] is None
    assert result["review"] == "needs_evidence"


def test_zero_verified_cost_and_explicit_no_orders_are_distinct_from_unknown(tmp_path):
    data = _batch()
    data["metered_total"] = 0
    batch, ledger = _files(tmp_path, data)
    ledger.update(support_extra="0", support_s=0)
    assert _result(batch, ledger)["cost"]["per_success_including_support"] == "0"
    ledger["trials"][1]["orders"] = None
    result = _result(batch, ledger)
    assert result["net_received_as_of"] is None and result["review"] == "needs_evidence"
    assert result["net_payers_as_of"]["unknown"] == 1 and result["net_payers_as_of"]["rate"] is None
    assert review.main([str(batch), str(tmp_path / "review.json")]) == 2


def test_partial_followup_or_early_negative_never_counts_as_no(tmp_path):
    batch, ledger = _files(tmp_path)
    ledger["as_of"] = "2022-01-10"
    result = _result(batch, ledger)
    assert result["next_cycle_reuse"]["open"] == 1
    assert result["next_cycle_reuse"]["yes"] == 1
    assert result["next_cycle_reuse"]["rate"] is None
    ledger["as_of"] = "2022-01-14"
    ledger["trials"][1]["followup_sha256"] = None
    result = _result(batch, ledger)
    assert result["next_cycle_reuse"]["unknown"] == 1
    assert result["next_cycle_reuse"]["total"] == 2 and result["next_cycle_reuse"]["rate"] is None


def test_marker_and_followup_both_needed_before_counting_reuse(tmp_path):
    batch, ledger = _files(tmp_path)
    ledger["trials"][0]["reuse_attempt_id"] = None
    assert _result(batch, ledger)["next_cycle_reuse"]["unknown"] == 1
    data = _batch()
    data["trials"][0]["attempts"].pop()
    for trial in data["trials"]:
        trial["reused"] = None
    batch, ledger = _files(tmp_path, data)
    ledger["as_of"] = "2022-01-07"
    for person in ledger["trials"]:
        person.update(reuse_attempt_id=None, followup_sha256=None)
    assert _result(batch, ledger)["next_cycle_reuse"]["not_due"] == 2


def test_refunds_and_pending_or_waived_orders_are_not_net_payers(tmp_path):
    batch, ledger = _files(tmp_path)
    ledger["trials"][0]["orders"] = [_order("one", refunded="4.20")]
    ledger["trials"][1]["orders"] = [
        _order("two", "free", None, None),
        _order("three", "pending", None, None),
    ]
    result = _result(batch, ledger)
    assert result["net_received_as_of"] == "0.00" and result["net_payers_as_of"]["yes"] == 0
    assert result["reconciled_orders"] == dict(
        settled=0, partial_refund=0, refunded=1, pending=1, free=1
    )
    assert result["review"] == "needs_evidence"


@pytest.mark.parametrize(
    "fault",
    ["repeat", "cross-person", "amount", "float", "pending-cash", "flag", "memo", "duplicate-ref"],
)
def test_invalid_statement_blocked(tmp_path, fault):
    batch, ledger = _files(tmp_path)
    a, b = ledger["trials"]
    order = a["orders"][0]
    if fault == "repeat":
        a["orders"].append(deepcopy(order))
    if fault == "cross-person":
        b["orders"].append(deepcopy(order))
    if fault == "amount":
        order["refunded"] = "4.21"
    if fault == "float":
        order["received"] = 4.2
    if fault == "pending-cash":
        order["status"] = "pending"
    if fault == "flag":
        a["orders"] = []
    if fault == "memo":
        order["note"] = "PRIVATE"
    if fault == "duplicate-ref":
        b["statement_sha256"] = a["statement_sha256"]
    with pytest.raises(ValueError):
        _result(batch, ledger)


@pytest.mark.parametrize(
    "fault",
    [
        "human",
        "stamp",
        "owner",
        "retry",
        "wrong-cycle",
        "future",
        "omitted",
        "duplicate",
        "currency",
        "incident",
    ],
)
def test_wrong_observation_or_unsafe_pilot(tmp_path, fault):
    data = _batch()
    if fault == "incident":
        data["trials"][1]["attempts"][0]["incidents"] = ["task_lost"]
    batch, ledger = _files(tmp_path, data)
    a, b = ledger["trials"]
    if fault == "incident":
        assert _result(batch, ledger)["review"] == "stop"
        return
    if fault == "human":
        ledger["independent_human_review"] = 1
    if fault == "stamp":
        batch.write_bytes(batch.read_bytes() + b"\n")
    if fault == "owner":
        a["reuse_attempt_id"] = data["trials"][1]["attempts"][0]["attempt_id"]
    if fault == "retry":
        a["reuse_attempt_id"] = data["trials"][0]["attempts"][1]["attempt_id"]
    if fault == "wrong-cycle":
        ledger["cycle_end"] = "2022-01-09"
    if fault == "future":
        ledger["as_of"] = (date.today() + timedelta(days=1)).isoformat()
    if fault == "omitted":
        ledger["trials"].pop()
    if fault == "duplicate":
        b["trial_id"] = a["trial_id"]
    if fault == "currency":
        ledger["currency"] = "USD"
    with pytest.raises(ValueError):
        _result(batch, ledger)


def test_untrusted_input_is_not_echoed(tmp_path, capsys):
    batch, ledger = _files(tmp_path)
    path = tmp_path / "review.json"
    path.write_text('{"x":"PRIVATE",' + json.dumps({**ledger, "x": "PRIVATE"})[1:], encoding="utf8")
    assert review.main([str(batch), str(path)]) == 1
    assert "PRIVATE" not in capsys.readouterr().out


def test_unknown_charges_do_not_require_an_invented_currency(tmp_path):
    data = _batch()
    data.update(currency=None, metered_total=None)
    batch, ledger = _files(tmp_path, data)
    ledger.update(metered_sha256=None, support_extra=None)
    with pytest.raises(ValueError, match="currency"):
        _result(batch, ledger)
    for person in ledger["trials"]:
        person["orders"] = None
    report = _result(batch, ledger)
    assert report["currency"] is None
    assert report["unresolved"] == ["payment_review", "unit_cost"]
    assert report["abandonment_rate"] == 0.25


def test_legacy_batch_and_no_success_have_no_unit_cost(tmp_path):
    data = _batch()
    data["schema"] = pilot.SCHEMA
    for trial in data["trials"]:
        for attempt in trial["attempts"]:
            for field in pilot.GROUP_FIELDS:
                del attempt[field]
            attempt.update(outcome="timeout", reports=0, approval_ok=None)
    batch, ledger = _files(tmp_path, data)
    report = _result(batch, ledger)
    assert report["cost"]["successful_deliveries"] == 0
    assert report["cost"]["per_success_including_support"] is None
    assert report["review"] == "needs_evidence"


def test_refuse_lossy_metered_total(tmp_path):
    raw = json.dumps(_batch()).replace("1.2,", "1.200000000000000001,")
    path = tmp_path / "batch.json"
    path.write_text(raw, encoding="utf-8")
    with pytest.raises(ValueError, match="precision"):
        review.template(path)
