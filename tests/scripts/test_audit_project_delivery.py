"""Validate real offline delivery outputs, including destructive edits to isolated copies."""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile
from contextlib import closing
from pathlib import Path

import pytest

from scripts import audit_project_delivery as audit
from scripts import verify_project_delivery as delivery


@pytest.fixture(scope="module")
def original():
    with tempfile.TemporaryDirectory(prefix="echo-test-audit-") as td:
        root = Path(td) / "results"
        subprocess.run(
            [sys.executable, "-B", delivery.__file__, "--output", str(root)],
            cwd=td,
            env={**os.environ, "PYTHONDONTWRITEBYTECODE": "1", "PYTHONUTF8": "1"},
            check=True,
            capture_output=True,
            timeout=45,
        )
        yield root


@pytest.fixture
def output(original):
    with tempfile.TemporaryDirectory(prefix="echo-test-audit-copy-") as td:
        yield shutil.copytree(original, Path(td) / "results")


def _evidence(output):
    return json.loads((output / "evidence.json").read_text(encoding="utf-8"))


def _save(output, evidence):
    (output / "evidence.json").write_text(json.dumps(evidence), encoding="utf-8")


def _inventory(root):
    return {
        path.relative_to(root): (
            path.stat().st_mtime_ns,
            hashlib.sha256(path.read_bytes()).hexdigest(),
        )
        for path in root.rglob("*")
        if path.is_file()
    }


def test_real_json_output_is_verified_without_writing_or_loading_a_model(output, capsys):
    before = _inventory(output)
    pinned = before[Path("evidence.json")][1]
    assert audit.main([str(output), "--evidence-sha256", pinned, "--require-all-passed"]) == 0
    result = json.loads(capsys.readouterr().out)
    assert result["external_hash_verified"] and result["audit_ok"] and result["all_passed"]
    assert result["verified_reports"] == result["verified_approvals"] == 1
    assert result["tokens"]["input"] == result["tokens"]["output"] == 0
    assert result["cost"] is None
    assert before == _inventory(output)
    assert audit.main([str(output), "--evidence-sha256", "0" * 64]) == 1
    assert not json.loads(capsys.readouterr().out)["audit_ok"]


def test_older_evidence_uses_row_position_without_case_metadata(output):
    data = _evidence(output)
    del data["start"], data["end_exclusive"]
    del data["runs"][0]["case_index"], data["runs"][0]["directory"]
    _save(output, data)
    result = audit.audit(output)
    assert result["passed_case_indices"] == [0]


def _append_failure(output):
    data = _evidence(output)
    data.update(end_exclusive=2, trials=2, passed=1, success_rate=0.5)
    data["runs"].append({"case_index": 1, "directory": "trial-2", "ok": False, "error": "timeout"})
    folder = output / "trial-2"
    folder.mkdir()
    (folder / "warehouse.json").write_bytes(b'{"shipped": 49, "returns": 1, "ordered": 66}')
    (folder / "dispatch.json").write_bytes(b'{"returns": 1, "ordered": 66, "shipped": 47}')
    _save(output, data)


def test_failed_case_is_counted_but_cannot_publish(output, capsys):
    _append_failure(output)
    assert audit.main([str(output), "--require-all-passed"]) == 1
    result = json.loads(capsys.readouterr().out)
    assert result["audit_ok"] and not result["all_passed"]
    assert result["failed_case_indices"] == [1] and result["success_rate"] == 0.5
    (output / "trial-2" / audit.REPORT).write_text("extra", encoding="utf-8")
    assert audit.main([str(output)]) == 1
    assert "failed case" in json.loads(capsys.readouterr().out)["error"]


def test_all_failures_have_no_per_success_price_or_billable_usage(output):
    data = _evidence(output)
    data.update(passed=0, success_rate=0.0, success_median_s=None, success_p95_s=None)
    data["runs"] = [{"ok": False, "error": "rejected at review"}]
    with tempfile.TemporaryDirectory(prefix="echo-test-all-failed-") as td:
        root = Path(td)
        directory = root / "trial-1"
        directory.mkdir()
        for name in audit.SOURCES:
            shutil.copyfile(output / "trial-1" / name, directory / name)
        _save(root, data)
        result = audit.audit(root, total_cost="1", currency="USD")
        assert result["cost"]["per_success"] is None
        assert result["passed"] == result["tokens"]["input"] == result["tokens"]["output"] == 0
        (directory / "unexpected.md").write_bytes(b"artifact")
        with pytest.raises(ValueError, match="unexpected output"):
            audit.audit(root)


def test_nonzero_token_accounting_and_external_batch_cost_exclude_failed_usage(output):
    # Exercise the actual project store and event fingerprint with a local stub.
    # Two independent processes run the phases, with neither network nor model access.
    folder = output / "trial-1"
    with tempfile.TemporaryDirectory(prefix="echo-audit-meter-") as td:
        root = Path(td)
        case = root / "trial-1"
        case.mkdir()
        for name in audit.SOURCES:
            shutil.copyfile(folder / name, case / name)
        script = """
import json, sys
from pathlib import Path
from scripts import verify_project_delivery as d
d.extract = lambda text, *_: (json.loads(text)["shipped"], 11, 3)
print(json.dumps(d.run_phase(Path(sys.argv[1]), sys.argv[2], None, None, sys.argv[3])))
"""
        data = _evidence(output)
        row = data["runs"][0]
        for phase in ("collect", "publish"):
            proc = subprocess.run(
                [
                    sys.executable,
                    "-B",
                    "-c",
                    script,
                    str(case),
                    phase,
                    row["collect"]["fingerprint"],
                ],
                cwd=Path(delivery.__file__).resolve().parents[1],
                capture_output=True,
                env={**os.environ, "PYTHONDONTWRITEBYTECODE": "1", "PYTHONUTF8": "1"},
                check=True,
                timeout=30,
            )
            row[phase] = json.loads(proc.stdout)
        data.update(mode="local_model_extraction", model="offline-test-stub")
        _save(root, data)
        _append_failure(root)
        result = audit.audit(root, total_cost="2.50", currency="cny")
        assert result["tokens"] == {"scope": "successful_cases_only", "input": 22, "output": 6}
        assert result["cost"] == {
            "source": "external_meter",
            "total": 2.5,
            "currency": "CNY",
            "per_success": 2.5,
        }


@pytest.mark.parametrize(
    "options",
    [
        ["--currency", "CNY"],
        ["--total-cost", "4"],
        ["--total-cost", "NaN", "--currency", "USD"],
        ["--total-cost", "-1", "--currency", "USD"],
        ["--total-cost", "1", "--currency", "unverified"],
    ],
)
def test_invalid_meter_is_rejected_as_json(output, options, capsys):
    assert audit.main([str(output), *options]) == 1
    assert not json.loads(capsys.readouterr().out)["audit_ok"]


@pytest.mark.parametrize(
    "change",
    [
        "source",
        "signed_difference",
        "source_digest",
        "report_digest",
        "pid",
        "fingerprint",
        "both_fingerprints",
        "count",
        "tokens",
        "passed",
        "rate",
        "case",
        "directory",
        "extra_case",
        "extra_report",
        "duplicate_field",
        "approval",
        "database_task",
        "unsettled_database",
    ],
)
def test_tampering_fails_with_machine_readable_error(output, change, capsys):
    data = _evidence(output)
    row = data["runs"][0]
    source = row["collect"]["evidence"]["warehouse.json"]
    folder = output / "trial-1"
    report = folder / audit.REPORT
    if change == "source":
        (folder / "warehouse.json").write_text("{}", encoding="utf-8")
    elif change == "signed_difference":
        report.write_bytes(report.read_bytes().replace(b" = 3\n", b" = -3\n"))
        row["publish"]["report_sha256"] = hashlib.sha256(report.read_bytes()).hexdigest()
    elif change == "source_digest":
        source["sha256"] = "0" * 64
    elif change == "report_digest":
        row["publish"]["report_sha256"] = "0" * 64
    elif change == "pid":
        row["publish"]["pid"] = row["collect"]["pid"]
    elif change == "fingerprint":
        row["publish"]["fingerprint"] = "0" * 64
    elif change == "both_fingerprints":
        row["collect"]["fingerprint"] = row["publish"]["fingerprint"] = "0" * 64
    elif change == "count":
        source["count"] += 1
    elif change == "tokens":
        source["input_tokens"] = True
    elif change == "passed":
        data["passed"] = 0
    elif change == "rate":
        data["success_rate"] = 0.5
    elif change == "case":
        row["case_index"] = 25
    elif change == "directory":
        row["directory"] = "../other"
    elif change == "extra_case":
        (output / "trial-2").mkdir()
    elif change == "extra_report":
        (output / audit.REPORT).write_bytes(report.read_bytes())
    elif change == "unsettled_database":
        (folder / "projects" / "projectos.db-wal").write_bytes(b"unsettled")
    elif change in {"approval", "database_task"}:
        with closing(sqlite3.connect(folder / "projects" / "projectos.db")) as db:
            if change == "approval":
                db.execute("DELETE FROM project_events WHERE kind='project.delivery_accepted'")
            else:
                db.execute("UPDATE tasks SET doc='{}' WHERE id='publish'")
            db.commit()
    _save(output, data)
    if change == "duplicate_field":
        target = output / "evidence.json"
        target.write_bytes(b'{"passed": 0,' + target.read_bytes()[1:])
    assert audit.main([str(output)]) == 1
    result = json.loads(capsys.readouterr().out)
    assert not result["audit_ok"] and result["error"]


@pytest.mark.parametrize("location", ["root", "source", "unknown"])
def test_symlinks_are_rejected_even_when_target_is_valid(output, location):
    target = output / "trial-1" / "warehouse.json"
    candidate = output
    try:
        if location == "root":
            candidate = output.parent / "alias"
            candidate.symlink_to(output, target_is_directory=True)
        elif location == "source":
            copy = output.parent / "copy.json"
            target.rename(copy)
            target.symlink_to(copy)
        else:
            (output / "unrelated-link").symlink_to(target)
    except OSError as exc:
        pytest.skip(f"symlinks unavailable: {exc}")
    with pytest.raises(ValueError, match="link or reparse point"):
        audit.audit(candidate)
