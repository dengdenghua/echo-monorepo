"""Comparison and verdict helpers extracted from `behavioral_surpass_evidence.py`."""

from __future__ import annotations

import os
from collections.abc import Callable
from datetime import datetime
from pathlib import Path
from typing import Any


def evaluate_bundle_and_manifest_checks(
    *,
    checks: list[dict[str, Any]],
    bundle: dict[str, Any] | None,
    path: Path,
    manifest: dict[str, Any] | None,
    manifest_digest: str,
    errors: list[str],
    current_time: datetime,
    max_age_days: int,
    required_domains: tuple[str, ...],
    bundle_schema: str,
    suite_schema: str,
    add_check: Callable[..., None],
    manifest_signatures_fn: Callable[[Any, list[str]], tuple[dict[str, str], bool]],
    parse_datetime: Callable[[Any], datetime | None],
) -> tuple[dict[str, str], bool, datetime | None, float | None]:
    """Validate bundle presence, schema, manifest lock, freshness, and revision metadata."""
    add_check(
        checks,
        "bundle_present",
        "Behavioral evidence bundle exists",
        path.exists(),
        1 if path.exists() else 0,
        1,
        "Run the same behavioral suite against Echo and Codex.",
    )
    schema_ok = isinstance(bundle, dict) and bundle.get("schema") == bundle_schema
    add_check(
        checks,
        "bundle_schema",
        "Behavioral evidence uses the current schema",
        schema_ok,
        1 if schema_ok else 0,
        1,
        f"Write a {bundle_schema} evidence bundle.",
    )
    manifest_signatures, manifest_valid = manifest_signatures_fn(manifest, errors)
    manifest_schema_ok = bool(
        manifest_valid and manifest and manifest.get("schema") == suite_schema
    )
    add_check(
        checks,
        "suite_manifest",
        "The fixed behavioral suite manifest is valid",
        manifest_schema_ok,
        len(manifest_signatures),
        len(required_domains) * 2,
        f"Restore the version-controlled {suite_schema} manifest.",
    )
    manifest_locked = bool(
        manifest_schema_ok
        and manifest_digest
        and isinstance(bundle, dict)
        and manifest is not None
        and manifest.get("suite_id") == bundle.get("suite_id")
        and bundle.get("suite_manifest_sha256") == manifest_digest
    )
    add_check(
        checks,
        "suite_manifest_locked",
        "Evidence is bound to the version-controlled suite",
        manifest_locked,
        1 if manifest_locked else 0,
        1,
        "Run the fixed suite and record its exact SHA-256 in the evidence bundle.",
    )

    generated_at = parse_datetime(bundle.get("generated_at") if isinstance(bundle, dict) else None)
    age_days: float | None = None
    fresh = False
    if generated_at is not None:
        age_days = (current_time - generated_at).total_seconds() / 86_400
        fresh = -(5 / 1440) <= age_days <= max_age_days
    add_check(
        checks,
        "bundle_fresh",
        "Behavioral evidence is fresh",
        fresh,
        round(age_days, 3) if age_days is not None else -1,
        max_age_days,
        f"Regenerate behavioral evidence within {max_age_days} days.",
    )
    metadata_ok = bool(
        isinstance(bundle, dict)
        and str(bundle.get("suite_id") or "").strip()
        and str(bundle.get("runner_version") or "").strip()
        and str(bundle.get("source_revision") or "").strip()
    )
    add_check(
        checks,
        "bundle_metadata",
        "Suite, runner, and source revision are recorded",
        metadata_ok,
        1 if metadata_ok else 0,
        1,
        "Record suite_id, runner_version, and source_revision.",
    )
    return manifest_signatures, manifest_locked, generated_at, age_days


def evaluate_system_comparison_checks(
    *,
    checks: list[dict[str, Any]],
    base: Path,
    bundle: dict[str, Any] | None,
    manifest_signatures: dict[str, str],
    manifest_locked: bool,
    min_k: int,
    min_cases_per_domain: int,
    min_pass_pow_k: float,
    surpass_margin: float,
    errors: list[str],
    required_systems: tuple[str, ...],
    required_domains: tuple[str, ...],
    add_check: Callable[..., None],
    validate_system: Callable[..., dict[str, Any]],
    compare_domains: Callable[..., list[dict[str, Any]]],
) -> tuple[dict[str, dict[str, Any]], list[dict[str, Any]]]:
    """Validate system provenance, domain coverage, artifacts, and head-to-head scores."""
    systems = bundle.get("systems") if isinstance(bundle, dict) else None
    system_rows = {
        system_id: validate_system(
            base=base,
            system_id=system_id,
            raw_system=systems.get(system_id) if isinstance(systems, dict) else None,
            min_k=min_k,
            min_cases_per_domain=min_cases_per_domain,
            errors=errors,
        )
        for system_id in required_systems
    }
    systems_present = all(row["present"] for row in system_rows.values())
    add_check(
        checks,
        "systems_present",
        "Echo and Codex results are both present",
        systems_present,
        sum(1 for row in system_rows.values() if row["present"]),
        len(required_systems),
        "Run the identical suite on both systems.",
    )
    provenance_valid = all(row["provenance_valid"] for row in system_rows.values())
    add_check(
        checks,
        "system_provenance",
        "Config, model, and signed Codex identities match the approved policy",
        provenance_valid,
        sum(1 for row in system_rows.values() if row["provenance_valid"]),
        len(required_systems),
        "Regenerate evidence with the protected behavioral identity policy.",
    )
    case_sets = [set(row["case_ids"]) for row in system_rows.values()]
    comparison_signatures = [row["comparison_signatures"] for row in system_rows.values()]
    same_cases = (
        systems_present
        and bool(case_sets[0])
        and all(sig == comparison_signatures[0] for sig in comparison_signatures[1:])
    )
    add_check(
        checks,
        "same_cases",
        "Both systems ran the exact same cases",
        same_cases,
        len(case_sets[0] & case_sets[1]) if len(case_sets) == 2 else 0,
        len(case_sets[0] | case_sets[1]) if len(case_sets) == 2 else 0,
        "Use identical case IDs, prompts, and rubrics for Echo and Codex.",
    )
    fixed_suite_cases = bool(
        manifest_locked
        and all(row["comparison_signatures"] == manifest_signatures for row in system_rows.values())
    )
    add_check(
        checks,
        "fixed_suite_cases",
        "Both systems ran every case in the fixed suite",
        fixed_suite_cases,
        sum(
            1
            for sig in system_rows["echo"]["comparison_signatures"]
            if manifest_signatures.get(sig) == system_rows["echo"]["comparison_signatures"].get(sig)
        ),
        len(manifest_signatures),
        "Run every manifest case without cherry-picking or post-run edits.",
    )
    domain_rows = compare_domains(system_rows, min_cases_per_domain=min_cases_per_domain)
    add_check(
        checks,
        "domain_coverage",
        "Every required domain has repeated isolated trials",
        all(row["ready"] for row in domain_rows),
        sum(1 for row in domain_rows if row["ready"]),
        len(required_domains),
        f"Provide at least {min_cases_per_domain} cases per domain with k >= {min_k}.",
    )
    add_check(
        checks,
        "artifacts_verified",
        "Every case has digest-verified trajectory artifacts",
        all(row["artifacts_verified"] for row in system_rows.values()),
        sum(int(row["verified_artifacts"]) for row in system_rows.values()),
        sum(int(row["expected_artifacts"]) for row in system_rows.values()),
        "Store each trajectory artifact and its SHA-256 digest.",
    )
    add_check(
        checks,
        "methods_valid",
        "Trials use outcome grading, isolated state, and real execution modes",
        all(row["methods_valid"] for row in system_rows.values()),
        sum(int(row["valid_cases"]) for row in system_rows.values()),
        sum(int(row["total_cases"]) for row in system_rows.values()),
        "Use outcome graders, isolated trials, and the required live/provider execution mode.",
    )
    echo_score = float(system_rows["echo"]["aggregate_pass_pow_k"])
    codex_score = float(system_rows["codex"]["aggregate_pass_pow_k"])
    add_check(
        checks,
        "echo_reliability_floor",
        "Echo repeated-run reliability clears the floor",
        echo_score >= min_pass_pow_k,
        round(echo_score, 4),
        min_pass_pow_k,
        "Fix failing Echo cases and rerun the full suite.",
    )
    add_check(
        checks,
        "head_to_head",
        "Echo meets or exceeds Codex on the same suite",
        same_cases and echo_score >= codex_score + surpass_margin,
        round(echo_score - codex_score, 4),
        surpass_margin,
        "Run comparable trials and close the measured Codex gap.",
    )
    add_check(
        checks,
        "no_domain_regressions",
        "Echo is not behind Codex in any required domain",
        bool(domain_rows)
        and all(
            row["ready"] and row["echo_pass_pow_k"] >= row["codex_pass_pow_k"]
            for row in domain_rows
        ),
        sum(
            1
            for row in domain_rows
            if row["ready"] and row["echo_pass_pow_k"] >= row["codex_pass_pow_k"]
        ),
        len(required_domains),
        "Repair every domain where Echo trails the Codex baseline.",
    )
    expected_revision = os.environ.get("ECHO_BEHAVIORAL_EXPECTED_REVISION", "").strip()
    revision_matches = not expected_revision or (
        isinstance(bundle, dict) and str(bundle.get("source_revision") or "") == expected_revision
    )
    add_check(
        checks,
        "source_revision",
        "Evidence matches the requested source revision",
        revision_matches,
        1 if revision_matches else 0,
        1,
        "Regenerate evidence for the release revision.",
    )
    return system_rows, domain_rows
