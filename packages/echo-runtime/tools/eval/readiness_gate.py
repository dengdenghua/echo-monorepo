"""Objective 95-point readiness gate for Echo AI polish and regression checks.

Runs Echo's six core structural and hygiene lint ratchets plus the deterministic
behavioral Agent Harness evaluation suite in one CLI entrypoint.

Usage:
    python tools/eval/readiness_gate.py          # run all 7 checks
    python tools/eval/readiness_gate.py --json   # also emit JSON summary
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
import time
from dataclasses import asdict, dataclass
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
PY = sys.executable or "python"


@dataclass(frozen=True)
class GateCheck:
    """Single mechanical readiness check."""

    name: str
    cmd: tuple[str, ...]


@dataclass(frozen=True)
class GateOutcome:
    """Result record for a completed check."""

    name: str
    passed: bool
    exit_code: int
    duration_s: float
    tail: str


CORE_RATCHETS: tuple[GateCheck, ...] = (
    GateCheck("untracked_source_check", (PY, "-m", "tools.lint.untracked_source_check")),
    GateCheck("god_file_check", (PY, "tools/lint/god_file_check.py", "--strict")),
    GateCheck("function_length_check", (PY, "tools/lint/function_length_check.py", "--strict")),
    GateCheck("import_direction_check", (PY, "tools/lint/import_direction_check.py", "--strict")),
    GateCheck("orphan_module_check", (PY, "tools/lint/orphan_module_check.py", "--strict")),
    GateCheck("exception_audit", (PY, "tools/lint/exception_audit.py", "--strict")),
    GateCheck("behavioral_harness_eval", (PY, "tools/eval/harness_eval_suite.py", "--k", "2")),
)


def _run_check(check: GateCheck) -> GateOutcome:
    started = time.perf_counter()
    proc = subprocess.run(  # noqa: S603
        check.cmd,
        cwd=REPO_ROOT,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    elapsed = round(time.perf_counter() - started, 3)
    combined = ((proc.stdout or "") + "\n" + (proc.stderr or "")).strip().splitlines()
    tail = "\n".join(combined[-6:])
    return GateOutcome(
        name=check.name,
        passed=proc.returncode == 0,
        exit_code=int(proc.returncode),
        duration_s=elapsed,
        tail=tail,
    )


def run_readiness_gate(checks: tuple[GateCheck, ...] = CORE_RATCHETS) -> list[GateOutcome]:
    """Run all configured readiness checks sequentially and collect outcomes."""
    return [_run_check(check) for check in checks]


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Run Echo AI 95-point readiness gate.")
    parser.add_argument("--json", action="store_true", help="Print JSON summary.")
    args = parser.parse_args(argv)

    outcomes = run_readiness_gate()
    passed_count = sum(1 for item in outcomes if item.passed)
    score = round((passed_count / len(outcomes)) * 100, 1) if outcomes else 0.0

    for item in outcomes:
        status = "PASS" if item.passed else "FAIL"
        print(f"[{status}] {item.name} ({item.duration_s:.2f}s)")
        if not item.passed and item.tail:
            print(item.tail, file=sys.stderr)

    print(f"Readiness gate summary: {passed_count}/{len(outcomes)} passed ({score}%)")
    if args.json:
        print(json.dumps([asdict(item) for item in outcomes], indent=2))
    return 0 if passed_count == len(outcomes) else 1


if __name__ == "__main__":
    raise SystemExit(main())
