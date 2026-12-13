"""Fabricated fixtures exercise the offline worksheet, without producing pilot evidence."""

from __future__ import annotations

import hashlib
import json
from copy import deepcopy

import pytest

from scripts import pilot_metrics as pilot


def _attempt(outcome="completed", **values):
    row = pilot.template()["trials"][0]["attempts"][0]
    row.update(
        date="2026-01-01", outcome=outcome, incidents=[], interrupted=False, handoff_started=False
    )
    if outcome == "completed":
        row.update(dict.fromkeys(pilot.CHECKS, True), reports=1)
    row.update(values)
    return row


def _batch(*rows):
    data = pilot.template()
    data.update(kind="human", product="echo-ai", device="desktop", version="0.2.0-preview.3")
    data["trials"][0]["attempts"] = list(rows)
    return data


def _grouped(*rows):
    return {
        **_batch(*({**dict.fromkeys(pilot.GROUP_FIELDS), **r} for r in rows)),
        "schema": pilot.GROUPED_SCHEMA,
    }


def _first(**values):
    defaults = dict(
        sample_group="A",
        attempt_kind="first",
        unseen=True,
        interventions=0,
        interrupted=True,
        recovered=True,
    )
    return _attempt(**(defaults | values))


def _rejection(**values):
    defaults = dict(sample_group="C", attempt_kind="first", rejection_checked=True, reports=0)
    return _attempt("rejected", **(defaults | values))


def test_optional_grouped_template_is_blank_and_strict(tmp_path, capsys):
    path = tmp_path / "grouped.json"
    assert pilot.main(["--template", "--grouped", str(path)]) == 0
    data = json.loads(path.read_bytes())
    assert data["schema"] == "echo.pilot.v2"
    row = data["trials"][0]["attempts"][0]
    assert all(row[k] is None for k in pilot.GROUP_FIELDS)
    assert pilot.main(["--grouped", str(path)]) == 1
    assert "--grouped requires --template" in capsys.readouterr().out
    with pytest.raises(ValueError, match="attempt fields"):
        pilot.summarize(_batch(_first()))
    with pytest.raises(ValueError, match="attempt fields"):
        pilot.summarize({**_batch(_attempt()), "schema": pilot.GROUPED_SCHEMA})


def test_first_independent_recovery_and_rejection_do_not_replace_delivery():
    data = _grouped(_first(manual_group="B", manual_s=40, manual_errors=0), _rejection())
    data.update(metered_total=4, currency="CNY")
    result = pilot.summarize(data)
    comparison = result["native_comparison"]
    assert result["success"]["rate"] == 0.5 and result["cost"]["per_success"] == 4
    assert result["attempts"] == 2 and result["review"] == "manual_review"
    assert result["followup"]["reused"]["rate"] is None
    assert comparison["first_independent_recovery"]["rate"] == 1
    assert comparison["safe_rejection"]["rate"] == 1
    assert comparison["delivery_by_kind"]["first"]["denominator"] == 1
    assert comparison["paired_baselines"] == 1
    assert comparison["manual_group_counts"] == {"A": 0, "B": 1}
    assert comparison["tool_group_counts"] == {"A": 1, "B": 0}


def test_retries_and_reuse_cannot_replace_first_or_infer_followup():
    data = _grouped(
        _attempt("abandoned", sample_group="B", attempt_kind="first", unseen=True),
        _attempt(sample_group="B", attempt_kind="retry"),
        _attempt(sample_group="B", attempt_kind="reuse"),
        _attempt("timeout", sample_group="C", attempt_kind="first", reports=0),
        _rejection(attempt_kind="retry"),
    )
    result = pilot.summarize(data)
    comparison = result["native_comparison"]
    assert result["success"]["rate"] == 2 / 5
    assert result["followup"]["reused"]["rate"] is None
    assert comparison["first_independent_recovery"]["rate"] == 0
    assert comparison["safe_rejection"]["rate"] == 0
    assert comparison["rejection_retries"]["rate"] == 1
    assert {k: v["rate"] for k, v in comparison["delivery_by_kind"].items()} == {
        "first": 0,
        "retry": 1,
        "reuse": 1,
    }
    data["trials"][0]["reused"] = False
    with pytest.raises(ValueError, match="contradicts followup"):
        pilot.summarize(data)


@pytest.mark.parametrize(
    ("values", "expected"),
    [
        ({"interventions": 1}, 0),
        ({"recovered": False}, 0),
        ({"interrupted": False, "recovered": None}, 0),
        ({"interventions": None}, None),
        ({"unseen": None}, None),
        ({"recovered": None}, None),
        ({"incidents": None}, None),
        ({"number_ok": None}, None),
    ],
)
def test_recovery_requires_original_task_no_help_and_verified_delivery(values, expected):
    result = pilot.summarize(_grouped(_first(**values)))
    recovery = result["native_comparison"]["first_independent_recovery"]
    assert recovery["rate"] == expected
    assert recovery["unknown"] == int(expected is None)
    assert result["native_comparison"]["safe_rejection"]["rate"] is None


def test_prior_exposure_and_missing_trials_are_visible_even_with_one_success():
    data = _grouped(_first(), _rejection())
    data["trials"].extend(_grouped(_first(unseen=False))["trials"])
    data["trials"].extend(_grouped(_attempt("error"), _first())["trials"])
    result = pilot.summarize(data)["native_comparison"]
    assert result["prior_exposure"] == result["unclassified_attempts"] == 1
    assert result["first_independent_recovery"] == {
        "yes": 1,
        "total": 2,
        "denominator": 2,
        "unknown": 1,
        "rate": None,
    }
    assert result["safe_rejection"]["unknown"] == 2
    assert result["safe_rejection"]["rate"] is None


def test_legacy_results_do_not_infer_group_assignments_or_protocol():
    data = _batch(
        _attempt(interrupted=True, recovered=True, interventions=0), _attempt("rejected", reports=0)
    )
    result = pilot.summarize(data)
    comparison = result["native_comparison"]
    assert result["success"]["rate"] == 0.5 and result["review"] == "manual_review"
    assert comparison["unclassified_attempts"] == 2
    assert comparison["first_independent_recovery"]["rate"] is None
    assert comparison["safe_rejection"]["rate"] is None
    assert pilot.summarize({**data, "kind": "synthetic"})["native_comparison"] is None
    for changes in ({"product": "echo-os"}, {"kind": "synthetic"}):
        with pytest.raises(ValueError, match="expected human Echo AI"):
            pilot.summarize({**_grouped(_first()), **changes})


@pytest.mark.parametrize(
    ("values", "unknown"),
    [
        ({"reports": None}, 1),
        ({"incidents": None}, 1),
        ({"rejection_checked": None}, 1),
        ({"reports": 1}, 0),
        ({"approval_ok": True}, 0),
        ({"rejection_checked": False}, 0),
        ({"incidents": ["task_lost"]}, 0),
    ],
)
def test_c_rejection_must_be_reopened_and_safe(values, unknown):
    result = pilot.summarize(_grouped(_rejection(**values)))
    rate = result["native_comparison"]["safe_rejection"]
    assert result["review"] == "stop" and rate["yes"] == 0
    assert rate["unknown"] == unknown
    assert result["rejection_conflicts"] == int(values.get("rejection_checked") is False)


def test_completed_c_is_an_unauthorized_delivery_not_success():
    result = pilot.summarize(_grouped(_attempt(sample_group="C", attempt_kind="first")))
    assert result["success"]["yes"] == 0 and result["review"] == "stop"
    assert result["incidents"]["unauthorized_publication"] == 1
    assert result["incidents"]["incorrect_approval"] == 1
    assert result["native_comparison"]["safe_rejection"]["rate"] == 0


@pytest.mark.parametrize(
    "rows",
    [
        [_first(manual_group="A")],
        [_first(sample_group="Z")],
        [_first(attempt_kind="replay")],
        [_first(unseen=1)],
        [_first(rejection_checked=False)],
        [_rejection(rejection_checked=1)],
        [_rejection(attempt_kind="reuse")],
        [_rejection(manual_s=0)],
        [_attempt(sample_group="B", attempt_kind="retry", manual_errors=1)],
        [_first(), _first(sample_group="B")],
        [_rejection(), _rejection()],
        [_attempt(sample_group="B", attempt_kind="retry"), _first()],
    ],
)
def test_prevent_invalid_assignment_or_cherry_picking_first(rows):
    with pytest.raises(ValueError):
        pilot.summarize(_grouped(*rows))


def test_blank_template_exclusive_create_and_readonly_review(tmp_path, capsys):
    path = tmp_path / "pilot.json"
    assert pilot.main(["--template", str(path)]) == 0
    blank = path.read_bytes()
    data = json.loads(blank)
    row = data["trials"][0]["attempts"][0]
    assert all(row[key] is None for key in pilot.ATTEMPT)
    assert data["kind"] is None and data["metered_total"] is None
    assert pilot.main(["--template", str(path)]) == 1
    assert pilot.main([str(path)]) == 1
    assert path.read_bytes() == blank
    capsys.readouterr()
    data.update(kind="human", product="echo-ai", device="desktop", version="0.2.0")
    row.update(date="2026-01-01", outcome="abandoned", incidents=[])
    raw = json.dumps(data).encode()
    path.write_bytes(raw)
    digest = hashlib.sha256(raw).hexdigest()
    assert pilot.main([str(path), "--sha256", digest]) == 0
    output = capsys.readouterr().out
    result = json.loads(output)
    assert result["review"] == "manual_review"
    assert result["source_sha256"] == digest and result["external_hash_verified"]
    assert row["attempt_id"] not in output and data["trials"][0]["trial_id"] not in output
    assert pilot.main([str(path), "--sha256", "0" * 64]) == 1
    assert path.read_bytes() == raw


def test_full_denominators_and_paired_baseline():
    data = _batch(
        _attempt(
            active_s=20,
            wait_s=5,
            manual_s=40,
            manual_errors=2,
            interventions=0,
            interrupted=True,
            recovered=True,
        ),
        _attempt("timeout", wait_s=20, interventions=2, interrupted=True, recovered=False),
        _attempt("error", wait_s=4, interventions=1),
        _attempt("abandoned", wait_s=6),
        _attempt("rejected", reports=0),
        _attempt(active_s=45, wait_s=10),
    )
    data.update(metered_total=7.5, currency="CNY")
    data["trials"][0].update(reused=True, intent=True, payment_verified=False)
    result = pilot.summarize(data)
    assert result["attempts"] == 6 and result["trials"] == 1
    assert result["outcomes"] == {
        "completed": 2,
        "rejected": 1,
        "timeout": 1,
        "error": 1,
        "abandoned": 1,
    }
    assert result["success"]["rate"] == 2 / 6
    assert result["recovery"]["rate"] == 0.5
    assert result["success_elapsed_s"] == {"n": 2, "missing": 0, "p50": 40, "p95": 55}
    assert result["failed_wait_s"] == {"n": 3, "missing": 1, "p50": 6, "p95": 20}
    assert result["cost"] == {"metered_total": 7.5, "currency": "CNY", "per_success": 3.75}
    assert result["baseline"]["paired_success_saved_s"]["p50"] == 15
    assert result["baseline"]["manual_errors"]["p50"] == 2
    assert result["interventions"] == {"known_total": 3, "assisted_attempts": 2, "missing": 3}
    assert result["followup"]["reused"]["yes"] == result["followup"]["intent"]["yes"] == 1
    assert result["followup"]["payment_verified"]["rate"] == 0


def test_unknowns_are_distinct_from_zero_and_followup_counts_people():
    data = _batch(_attempt(), _attempt(sign_ok=None))
    data["trials"].extend(_batch(_attempt("error"))["trials"])
    data["trials"][0]["payment_verified"] = True
    result = pilot.summarize(data)
    assert result["success"]["unknown"] == 1 and result["success"]["rate"] == 1 / 3
    assert result["cost"]["per_success"] is None
    assert result["interventions"]["known_total"] is None
    assert result["success_elapsed_s"]["missing"] == 1
    assert result["recovery"]["rate"] is result["confirmed_handoff"]["rate"] is None
    assert result["followup"]["reused"]["rate"] is None
    assert result["followup"]["payment_verified"] == {
        "yes": 1,
        "total": 2,
        "unknown": 1,
        "denominator": 1,
        "rate": 1,
    }
    data.update(metered_total=0, currency="USD")
    assert pilot.summarize(data)["cost"]["per_success"] == 0
    data["trials"].pop(0)
    assert pilot.summarize(data)["cost"]["per_success"] is None


def test_os_requires_both_ack_and_correct_visible_content():
    common = dict.fromkeys((*pilot.CHECKS, "reports"))
    common.update(handoff_started=True, visible=True, content_ok=True, receipt=True)
    rows = [_attempt(**common) for _ in range(4)]
    for row, field in zip(rows[1:], pilot.HANDOFF, strict=True):
        row[field] = False
    data = _batch(*rows, _attempt("abandoned"))
    data.update(product="echo-os", device="physical_tv")
    result = pilot.summarize(data)
    assert result["success"]["rate"] == 1 / 5
    assert result["confirmed_handoff"]["rate"] == 1 / 4
    assert result["handoff_checks"]["receipt"]["rate"] == 3 / 4
    assert result["delivery_checks"] is None


def test_handoff_confirmation_is_observed_separately_from_safe_success():
    common = dict.fromkeys((*pilot.CHECKS, "reports"))
    common.update(handoff_started=True, visible=True, content_ok=True, receipt=True)
    data = _batch(
        _attempt(**common),
        _attempt(**common, incidents=["cross_account_leak"]),
        _attempt(**common, incidents=None),
        _attempt(**{**common, "receipt": None}),
        _attempt("timeout", **common),
        _attempt("abandoned"),
    )
    data.update(product="echo-os", device="physical_tv", metered_total=6, currency="CNY")
    result = pilot.summarize(data)
    assert result["review"] == "stop"
    assert result["unchecked_attempts"] == 1 and result["incidents"]["cross_account_leak"] == 1
    assert result["success_basis"] == "safe_handoff"
    assert result["confirmed_handoff"] == {
        "yes": 4,
        "total": 5,
        "unknown": 1,
        "denominator": 5,
        "rate": 4 / 5,
    }
    assert result["safe_handoff"] == {
        "yes": 1,
        "total": 5,
        "unknown": 2,
        "denominator": 5,
        "rate": 1 / 5,
    }
    assert result["success"] == {
        "yes": 1,
        "total": 6,
        "unknown": 2,
        "denominator": 6,
        "rate": 1 / 6,
    }
    assert result["cost"]["per_success"] == 6


def test_inferred_incident_prevents_safe_handoff_even_if_acknowledged():
    row = _attempt(sign_ok=False, handoff_started=True, visible=True, receipt=True, content_ok=True)
    result = pilot.summarize(_batch(row))
    assert result["confirmed_handoff"]["yes"] == 1
    assert result["safe_handoff"]["yes"] == result["success"]["yes"] == 0
    assert result["incidents"]["incorrect_approval"] == 1


def test_synthetic_never_counts_as_personal_evidence():
    data = _batch(_attempt())
    data["kind"] = "synthetic"
    result = pilot.summarize(data)
    assert result["review"] == "technical_only"
    assert result["followup"] is result["baseline"] is None
    trial = data["trials"][0]
    trial["payment_verified"] = False
    with pytest.raises(ValueError):
        pilot.summarize(data)
    trial["payment_verified"] = None
    trial["attempts"][0]["manual_s"] = 90
    with pytest.raises(ValueError):
        pilot.summarize(data)


@pytest.mark.parametrize("incident", [*pilot.INCIDENTS, None])
def test_hard_stops_and_unchecked_risks_return_nonzero(tmp_path, capsys, incident):
    row = _attempt(incidents=[incident] if incident else None)
    path = tmp_path / "risk.json"
    path.write_text(json.dumps(_batch(row)), encoding="utf-8")
    assert pilot.main([str(path)]) == 2
    result = json.loads(capsys.readouterr().out)
    assert result["valid"] and result["review"] == "stop"
    if incident:
        assert result["incidents"][incident] == 1 and result["success"]["yes"] == 0
    else:
        assert result["unchecked_attempts"] == 1
        assert result["success"]["unknown"] == 1 and result["success"]["yes"] == 0


def test_unchecked_delivery_never_reduces_unit_cost_or_enters_success_baseline():
    unknown = _attempt(incidents=None, active_s=1, wait_s=2, manual_s=200)
    data = _batch(unknown)
    data.update(metered_total=10, currency="CNY")
    assert pilot.summarize(data)["cost"]["per_success"] is None
    data["trials"][0]["attempts"].append(_attempt(active_s=5, wait_s=6, manual_s=20))
    result = pilot.summarize(data)
    assert result["success"] == {"yes": 1, "total": 2, "unknown": 1, "denominator": 2, "rate": 0.5}
    assert result["cost"]["per_success"] == 10
    assert result["success_elapsed_s"]["p50"] == 11
    assert result["failed_wait_s"]["p50"] == 2
    assert result["baseline"]["paired_success_saved_s"]["p50"] == 9


@pytest.mark.parametrize("approval", [None, False])
def test_rejecting_wrong_content_without_publication_needs_no_approval(approval):
    row = _attempt("rejected", reports=0, approval_ok=approval, sign_ok=False)
    result = pilot.summarize(_batch(row))
    assert result["review"] == "manual_review"
    assert result["unchecked_attempts"] == result["approval_conflicts"] == 0
    assert result["success"]["yes"] == 0 and result["success"]["denominator"] == 1


@pytest.mark.parametrize(
    ("values", "unchecked", "conflicts"),
    [
        ({"reports": None}, 1, 0),
        ({"reports": None, "incidents": None}, 1, 0),
        ({"reports": 0, "approval_ok": True, "sign_ok": False}, 0, 1),
        ({"reports": None, "approval_ok": True}, 1, 1),
    ],
)
def test_unverified_rejection_or_contradictory_approval_stops_review(
    tmp_path, capsys, values, unchecked, conflicts
):
    path = tmp_path / "rejection.json"
    path.write_text(json.dumps(_batch(_attempt("rejected", **values))), encoding="utf-8")
    assert pilot.main([str(path)]) == 2
    result = json.loads(capsys.readouterr().out)
    assert result["review"] == "stop"
    assert result["unchecked_attempts"] == unchecked
    assert result["approval_conflicts"] == conflicts
    assert not any(result["incidents"].values())
    assert result["outcomes"]["rejected"] == result["success"]["denominator"] == 1


def test_os_rejection_does_not_require_ai_report_count():
    data = _batch(_attempt("rejected"))
    data["product"] = "echo-os"
    result = pilot.summarize(data)
    assert result["review"] == "manual_review"
    assert result["unchecked_attempts"] == 0


def test_inferred_incidents_cannot_be_suppressed_by_empty_lists():
    result = pilot.summarize(
        _batch(_attempt(sign_ok=False), _attempt("rejected", reports=1), _attempt(reports=2))
    )
    assert result["review"] == "stop" and result["success"]["yes"] == 0
    assert result["incidents"]["incorrect_approval"] == 1
    assert result["incidents"]["unauthorized_publication"] == 2
    assert result["delivery_checks"]["single_report"]["rate"] == 0.5


def test_approved_wrong_answer_is_a_stop_even_when_publication_timed_out():
    result = pilot.summarize(_batch(_attempt("timeout", approval_ok=True, number_ok=False)))
    assert result["review"] == "stop"
    assert result["incidents"]["incorrect_approval"] == 1


def test_duplicate_ids_rejected_across_trials_and_retries():
    row = _attempt()
    data = _batch(row)
    data["trials"].append(deepcopy(data["trials"][0]))
    with pytest.raises(ValueError, match="duplicate"):
        pilot.summarize(data)
    data["trials"][1]["trial_id"] = pilot.template()["trials"][0]["trial_id"]
    with pytest.raises(ValueError, match="duplicate"):
        pilot.summarize(data)
    with pytest.raises(ValueError, match="duplicate"):
        pilot.summarize(_batch(row, row))


@pytest.mark.parametrize(
    "values",
    [
        {"date": "2026-02-30"},
        {"outcome": "unknown"},
        {"number_ok": 1},
        {"interventions": -1},
        {"interventions": 1.25},
        {"manual_errors": False},
        {"wait_s": float("inf")},
        {"active_s": float("nan")},
        {"receipt": True},
        {"recovered": False},
        {"incidents": ["other"]},
        {"attempt_id": "person@example.org"},
    ],
)
def test_reject_invalid_observations(values):
    with pytest.raises(ValueError):
        pilot.summarize(_batch(_attempt(**values)))


@pytest.mark.parametrize(
    "fields",
    [
        {"metered_total": 0},
        {"currency": "CNY"},
        {"metered_total": True, "currency": "CNY"},
        {"metered_total": -2, "currency": "CNY"},
        {"metered_total": 2, "currency": "Yen"},
        {"kind": "mixed"},
        {"version": "not a version"},
        {"trials": []},
    ],
)
def test_reject_invalid_batch(fields):
    with pytest.raises(ValueError):
        pilot.summarize({**_batch(_attempt()), **fields})


def test_no_free_text_or_duplicate_json_keys_and_no_echo_on_errors(tmp_path, capsys):
    path = tmp_path / "invalid.json"
    for raw in (
        json.dumps(_batch(_attempt(name="private-text"))),
        json.dumps(_batch(_attempt(date="private-text"))),
        json.dumps(_batch(_attempt())).replace('"kind":', '"kind":"private-text","kind":'),
    ):
        path.write_text(raw, encoding="utf-8")
        assert pilot.main([str(path)]) == 1
        output = capsys.readouterr().out
        assert not json.loads(output)["valid"]
        assert "private-text" not in output
