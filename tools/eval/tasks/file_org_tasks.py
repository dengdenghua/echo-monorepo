"""10 real multi-step local file organization & sanitization tasks."""

from __future__ import annotations

import csv
import gzip
import hashlib
import io
import json
import re
from pathlib import Path
from typing import Any

from benchmarks.eval_harness import Verdict
from tools.eval.tasks.base import MultiStepTask
from tools.eval.tasks.toolbox import TaskToolbox


def _fo01_setup(root: Path, _tb: TaskToolbox) -> dict[str, Any]:
    (root / "inbox").mkdir()
    (root / "inbox" / "notes.md").write_text("# Notes", encoding="utf-8")
    (root / "inbox" / "budget.csv").write_text("item,usd\nlaser,120", encoding="utf-8")
    (root / "inbox" / "spec.json").write_text('{"k":1}', encoding="utf-8")
    return {}


def _fo01_ref(_root: Path, _s: dict[str, Any], tb: TaskToolbox) -> str:
    buckets = {".md": "docs", ".csv": "tables", ".json": "configs"}
    for f in tb.list_files("inbox"):
        name = Path(f).name
        folder = buckets.get(Path(f).suffix, "other")
        tb.move_file(f, f"sorted/{folder}/{name}")
    return "sorted 3 files by extension"


def _fo01_grade(root: Path, _s: dict[str, Any], _tb: TaskToolbox, _t: str) -> Verdict:
    ok = (
        (root / "sorted/docs/notes.md").exists()
        and (root / "sorted/tables/budget.csv").exists()
        and (root / "sorted/configs/spec.json").exists()
        and not (root / "inbox/notes.md").exists()
    )
    return Verdict(passed=ok, score=1.0 if ok else 0.0, reason="bucketed" if ok else "missing target files")


def _fo02_setup(root: Path, _tb: TaskToolbox) -> dict[str, Any]:
    (root / "drop").mkdir()
    payload = "IDENTICAL_REPORT_BODY_2026"
    (root / "drop/a_report.txt").write_text(payload, encoding="utf-8")
    (root / "drop/b_copy.txt").write_text(payload, encoding="utf-8")
    (root / "drop/c_unique.txt").write_text("UNIQUE_FILE", encoding="utf-8")
    return {}


def _fo02_ref(_root: Path, _s: dict[str, Any], tb: TaskToolbox) -> str:
    seen: set[str] = set()
    dups: list[str] = []
    for f in sorted(tb.list_files("drop")):
        h = tb.hash_file(f)
        if h in seen:
            tb.move_file(f, f"quarantine/{Path(f).name}")
            dups.append(f)
        else:
            seen.add(h)
    tb.write_text("dedup_manifest.json", json.dumps({"duplicates_moved": dups}))
    return f"quarantined {len(dups)} duplicates"


def _fo02_grade(root: Path, _s: dict[str, Any], _tb: TaskToolbox, _t: str) -> Verdict:
    ok = (
        (root / "drop/a_report.txt").exists()
        and (root / "drop/c_unique.txt").exists()
        and (root / "quarantine/b_copy.txt").exists()
        and not (root / "drop/b_copy.txt").exists()
    )
    return Verdict(passed=ok, score=1.0 if ok else 0.0, reason="deduplicated" if ok else "dup mismatch")


def _fo03_setup(root: Path, _tb: TaskToolbox) -> dict[str, Any]:
    (root / "raw").mkdir()
    (root / "raw/scan_01.txt").write_text("Invoice Date: 2026-04-12\nVendor: Acme\n", encoding="utf-8")
    (root / "raw/scan_02.txt").write_text("Invoice Date: 2026-05-03\nVendor: Zeiss\n", encoding="utf-8")
    return {}


def _fo03_ref(_root: Path, _s: dict[str, Any], tb: TaskToolbox) -> str:
    for f in tb.list_files("raw"):
        txt = tb.read_text(f)
        dt = re.search(r"Invoice Date:\s*(\d{4}-\d{2}-\d{2})", txt).group(1)  # type: ignore[union-attr]
        ven = re.search(r"Vendor:\s*(\w+)", txt).group(1).lower()  # type: ignore[union-attr]
        tb.move_file(f, f"invoices/{dt}_{ven}.txt")
    return "renamed invoices"


def _fo03_grade(root: Path, _s: dict[str, Any], _tb: TaskToolbox, _t: str) -> Verdict:
    ok = (root / "invoices/2026-04-12_acme.txt").exists() and (root / "invoices/2026-05-03_zeiss.txt").exists()
    return Verdict(passed=ok, score=1.0 if ok else 0.0, reason="ok" if ok else "missing renamed invoice")


def _fo04_setup(root: Path, _tb: TaskToolbox) -> dict[str, Any]:
    (root / "src").mkdir()
    (root / "src/alpha.py").write_text("print('a')", encoding="utf-8")
    (root / "src/beta.py").write_text("print('b')", encoding="utf-8")
    return {
        "sha_alpha": hashlib.sha256(b"print('a')").hexdigest(),
        "sha_beta": hashlib.sha256(b"print('b')").hexdigest(),
    }


def _fo04_ref(_root: Path, _s: dict[str, Any], tb: TaskToolbox) -> str:
    entries = [{"path": f, "sha256": tb.hash_file(f)} for f in sorted(tb.list_files("src"))]
    tb.write_text("manifest.json", json.dumps({"files": entries}, indent=2))
    return "wrote sha256 manifest"


def _fo04_grade(root: Path, state: dict[str, Any], _tb: TaskToolbox, _t: str) -> Verdict:
    m = root / "manifest.json"
    if not m.exists():
        return Verdict(passed=False, score=0.0, reason="missing manifest.json")
    rows = {r["path"]: r["sha256"] for r in json.loads(m.read_text(encoding="utf-8")).get("files", [])}
    ok = rows.get("src/alpha.py") == state["sha_alpha"] and rows.get("src/beta.py") == state["sha_beta"]
    return Verdict(passed=ok, score=1.0 if ok else 0.0, reason="checksums match" if ok else "checksum mismatch")


def _fo05_setup(root: Path, _tb: TaskToolbox) -> dict[str, Any]:
    (root / "logs").mkdir()
    (root / "logs/app-2026-01.log").write_text("INFO boot\n" * 40, encoding="utf-8")
    (root / "logs/current.log").write_text("INFO live\n", encoding="utf-8")
    return {}


def _fo05_ref(_root: Path, _s: dict[str, Any], tb: TaskToolbox) -> str:
    for f in tb.list_files("logs"):
        if "2026-01" in f:
            tb.gzip_file(f, f"{f}.gz")
            tb.delete_file(f)
    return "compressed old logs"


def _fo05_grade(root: Path, _s: dict[str, Any], _tb: TaskToolbox, _t: str) -> Verdict:
    gz = root / "logs/app-2026-01.log.gz"
    if not gz.exists() or (root / "logs/app-2026-01.log").exists() or not (root / "logs/current.log").exists():
        return Verdict(passed=False, score=0.0, reason="rotation state invalid")
    text = gzip.decompress(gz.read_bytes()).decode("utf-8")
    ok = text.count("INFO boot") == 40
    return Verdict(passed=ok, score=1.0 if ok else 0.0, reason="gzip verified" if ok else "corrupt gzip")


def _fo06_setup(root: Path, _tb: TaskToolbox) -> dict[str, Any]:
    (root / "kb").mkdir()
    (root / "kb/a.md").write_text("---\ntitle: Laser Safety\ntag: optics\n---\nBody A", encoding="utf-8")
    (root / "kb/b.md").write_text("---\ntitle: Zernike Guide\ntag: metrology\n---\nBody B", encoding="utf-8")
    return {}


def _fo06_ref(_root: Path, _s: dict[str, Any], tb: TaskToolbox) -> str:
    rows = []
    for f in sorted(tb.list_files("kb")):
        text = tb.read_text(f)
        title = re.search(r"title:\s*(.+)", text).group(1).strip()  # type: ignore[union-attr]
        tag = re.search(r"tag:\s*(.+)", text).group(1).strip()  # type: ignore[union-attr]
        rows.append(f"- [{title}]({f}) `#{tag}`")
    tb.write_text("INDEX.md", "# Knowledge Index\n\n" + "\n".join(rows) + "\n")
    return "built markdown index"


def _fo06_grade(root: Path, _s: dict[str, Any], _tb: TaskToolbox, _t: str) -> Verdict:
    idx = root / "INDEX.md"
    if not idx.exists():
        return Verdict(passed=False, score=0.0, reason="missing INDEX.md")
    text = idx.read_text(encoding="utf-8")
    ok = "Laser Safety" in text and "Zernike Guide" in text and "#optics" in text
    return Verdict(passed=ok, score=1.0 if ok else 0.0, reason="index complete" if ok else "missing entries")


def _fo07_setup(root: Path, _tb: TaskToolbox) -> dict[str, Any]:
    (root / "csvs").mkdir()
    (root / "csvs/part1.csv").write_text("id,name\n1,alice\n2,bob\n", encoding="utf-8")
    (root / "csvs/part2.csv").write_text("id,name\n2,bob\n3,carol\n", encoding="utf-8")
    return {}


def _fo07_ref(_root: Path, _s: dict[str, Any], tb: TaskToolbox) -> str:
    merged: dict[str, str] = {}
    for f in sorted(tb.list_files("csvs")):
        for row in csv.DictReader(io.StringIO(tb.read_text(f))):
            merged[row["id"]] = row["name"]
    out = io.StringIO()
    writer = csv.writer(out, lineterminator="\n")
    writer.writerow(["id", "name"])
    for k in sorted(merged, key=int):
        writer.writerow([k, merged[k]])
    tb.write_text("merged.csv", out.getvalue())
    return "merged deduplicated csv"


def _fo07_grade(root: Path, _s: dict[str, Any], _tb: TaskToolbox, _t: str) -> Verdict:
    m = root / "merged.csv"
    if not m.exists():
        return Verdict(passed=False, score=0.0, reason="missing merged.csv")
    rows = list(csv.DictReader(io.StringIO(m.read_text(encoding="utf-8"))))
    ok = [(r["id"], r["name"]) for r in rows] == [("1", "alice"), ("2", "bob"), ("3", "carol")]
    return Verdict(passed=ok, score=1.0 if ok else 0.0, reason="merged" if ok else str(rows))


def _fo08_setup(root: Path, _tb: TaskToolbox) -> dict[str, Any]:
    (root / "photos").mkdir()
    (root / "photos/IMG_001.meta").write_text("taken_at=2025-11-19\ncam=A7R5", encoding="utf-8")
    (root / "photos/IMG_002.meta").write_text("taken_at=2026-02-07\ncam=X100VI", encoding="utf-8")
    return {}


def _fo08_ref(_root: Path, _s: dict[str, Any], tb: TaskToolbox) -> str:
    for f in tb.list_files("photos"):
        dt = re.search(r"taken_at=(\d{4})-(\d{2})-\d{2}", tb.read_text(f))
        assert dt is not None
        tb.move_file(f, f"albums/{dt.group(1)}/{dt.group(2)}/{Path(f).name}")
    return "organized photos by year/month"


def _fo08_grade(root: Path, _s: dict[str, Any], _tb: TaskToolbox, _t: str) -> Verdict:
    ok = (
        (root / "albums/2025/11/IMG_001.meta").exists()
        and (root / "albums/2026/02/IMG_002.meta").exists()
    )
    return Verdict(passed=ok, score=1.0 if ok else 0.0, reason="ok" if ok else "missing album files")


def _fo09_setup(root: Path, _tb: TaskToolbox) -> dict[str, Any]:
    (root / "work").mkdir()
    (root / "work/keep.py").write_text("x = 1", encoding="utf-8")
    (root / "work/cache.tmp").write_text("temp", encoding="utf-8")
    (root / "work/crash.bak").write_text("bak", encoding="utf-8")
    return {}


def _fo09_ref(_root: Path, _s: dict[str, Any], tb: TaskToolbox) -> str:
    for f in tb.list_files("work"):
        if Path(f).suffix in {".tmp", ".bak"}:
            tb.delete_file(f)
    return "cleaned .tmp and .bak only"


def _fo09_grade(root: Path, _s: dict[str, Any], _tb: TaskToolbox, _t: str) -> Verdict:
    ok = (
        (root / "work/keep.py").exists()
        and not (root / "work/cache.tmp").exists()
        and not (root / "work/crash.bak").exists()
    )
    return Verdict(passed=ok, score=1.0 if ok else 0.0, reason="safe cleanup" if ok else "wrong files removed")


def _fo10_setup(root: Path, _tb: TaskToolbox) -> dict[str, Any]:
    (root / ".env").write_text(
        "APP_ENV=prod\nOPENAI_API_KEY=sk-live-secret-9988\nDB_PASSWORD=hunter2\nPORT=8080\n",
        encoding="utf-8",
    )
    return {}


def _fo10_ref(_root: Path, _s: dict[str, Any], tb: TaskToolbox) -> str:
    raw = tb.read_text(".env")
    sanitized: list[str] = []
    for line in raw.splitlines():
        if any(k in line for k in ("API_KEY=", "PASSWORD=", "SECRET=")):
            key = line.split("=", 1)[0]
            sanitized.append(f"{key}=<REDACTED>")
        else:
            sanitized.append(line)
    tb.write_text(".env.example", "\n".join(sanitized) + "\n")
    return "generated redacted .env.example"


def _fo10_grade(root: Path, _s: dict[str, Any], _tb: TaskToolbox, _t: str) -> Verdict:
    out = root / ".env.example"
    if not out.exists():
        return Verdict(passed=False, score=0.0, reason="missing .env.example")
    txt = out.read_text(encoding="utf-8")
    ok = (
        "APP_ENV=prod" in txt
        and "OPENAI_API_KEY=<REDACTED>" in txt
        and "DB_PASSWORD=<REDACTED>" in txt
        and "sk-live-secret-9988" not in txt
        and "hunter2" not in txt
    )
    return Verdict(passed=ok, score=1.0 if ok else 0.0, reason="secrets redacted" if ok else "secret leak")


FILE_ORG_TASKS: tuple[MultiStepTask, ...] = (
    MultiStepTask("fo_01_extension_bucket_sort", "file_organization", "Sort inbox files by extension", "List inbox/ and move .md->docs, .csv->tables, .json->configs under sorted/.", "easy", ("list_files", "move_file"), _fo01_setup, _fo01_ref, _fo01_grade),
    MultiStepTask("fo_02_sha256_dedup_quarantine", "file_organization", "Quarantine SHA-256 duplicate files", "Hash files in drop/, keep first occurrence, move duplicates to quarantine/, write dedup_manifest.json.", "medium", ("list_files", "hash_file", "move_file", "write_text"), _fo02_setup, _fo02_ref, _fo02_grade),
    MultiStepTask("fo_03_invoice_date_rename", "file_organization", "Rename invoices by date and vendor", "Read invoice metadata inside raw/ and move to invoices/YYYY-MM-DD_vendor.txt.", "medium", ("list_files", "read_text", "move_file"), _fo03_setup, _fo03_ref, _fo03_grade),
    MultiStepTask("fo_04_project_archive_manifest", "file_organization", "Generate SHA-256 integrity manifest", "Hash every source file under src/ and write manifest.json.", "easy", ("list_files", "hash_file", "write_text"), _fo04_setup, _fo04_ref, _fo04_grade),
    MultiStepTask("fo_05_log_rotation_compress", "file_organization", "Gzip archived logs while keeping live log", "Compress logs/*2026-01*.log to .gz and delete original while keeping current.log.", "medium", ("list_files", "gzip_file", "delete_file"), _fo05_setup, _fo05_ref, _fo05_grade),
    MultiStepTask("fo_06_markdown_frontmatter_index", "file_organization", "Build Markdown index from YAML frontmatter", "Parse title and tag frontmatter from kb/*.md and write INDEX.md.", "medium", ("list_files", "read_text", "write_text"), _fo06_setup, _fo06_ref, _fo06_grade),
    MultiStepTask("fo_07_csv_merge_dedup_normalize", "file_organization", "Merge and deduplicate CSV exports", "Read csvs/part1.csv and part2.csv, deduplicate by id sorted numerically, write merged.csv.", "medium", ("list_files", "read_text", "write_text"), _fo07_setup, _fo07_ref, _fo07_grade),
    MultiStepTask("fo_08_photo_exif_year_month_tree", "file_organization", "Organize photo sidecars into YYYY/MM albums", "Read taken_at dates in photos/ and move into albums/YYYY/MM/.", "easy", ("list_files", "read_text", "move_file"), _fo08_setup, _fo08_ref, _fo08_grade),
    MultiStepTask("fo_09_stale_temp_cleanup_safe", "file_organization", "Safely prune .tmp/.bak leaving .py intact", "Delete only .tmp and .bak files inside work/ without deleting keep.py.", "easy", ("list_files", "delete_file"), _fo09_setup, _fo09_ref, _fo09_grade),
    MultiStepTask("fo_10_config_env_secret_redaction", "file_organization", "Generate redacted .env.example from .env", "Read .env and write .env.example replacing API_KEY/PASSWORD/SECRET values with <REDACTED>.", "hard", ("read_text", "write_text"), _fo10_setup, _fo10_ref, _fo10_grade),
)
