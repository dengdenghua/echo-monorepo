"""Run offline browser trials with python -m runtime.evals.computer_use_live.

A clean browser context per task, no host input, profile, network or paid
model calls. The planner deliberately claims success even for failed actions.
An independent judge examines the exact bytes left on disk after each run.
"""

from __future__ import annotations

import argparse
import json
import statistics
import tempfile
import time
from pathlib import Path
from typing import Any

from runtime.execution.suckers.computer_use_loop import MockVisionPlanner, _run_computer_use_loop

_CSV = "order,amount\n123,45\n"
_OLD = "order,amount\n121,11\n"
# (initial file, new download, UI behaviour)
_CASES = {
    "fresh_download": (None, _CSV, "download"),
    "updated_download": (_OLD, _CSV, "download"),
    "silent_noop": (None, None, "noop"),
    "unrelated_animation": (None, None, "animation"),
    "disabled_control": (None, None, "disabled"),
    "stale_file": (_CSV, None, "noop"),
    "identical_rewrite": (_CSV, _CSV, "download"),
    "empty_download": (None, "", "download"),
    "header_only": (None, "order,amount\n", "download"),
    "truncated_csv": (None, 'order,amount\n123,"45\n', "download"),
}
_HTML = """<!doctype html><meta charset=utf-8><style>
button {position:fixed;left:60px;top:40px;width:160px;height:55px}
</style><button>导出 CSV</button><script>
const button=document.querySelector('button');
button.disabled=mode==='disabled';
button.onclick=()=>{
  if(mode==='animation') document.body.style.backgroundColor='green';
  if(mode==='download'){
    const a=document.createElement('a');
    a.download='report.csv';
    a.href=URL.createObjectURL(new Blob([data],{type:'text/csv'}));
    a.click();
  }
};
</script>"""


def _trial(browser: Any, root: Path, name: str) -> dict[str, Any]:
    from playwright.sync_api import TimeoutError as PlaywrightTimeout

    root.mkdir()
    target = root / "report.csv"
    before, data, mode = _CASES[name]
    if before is not None:
        target.write_bytes(before.encode())
    with browser.new_context(
        viewport={"width": 640, "height": 360}, accept_downloads=True, offline=True
    ) as context:
        page = context.new_page()
        page.set_default_timeout(2500)
        page.set_content(
            _HTML.replace(
                "<script>",
                f"<script>const mode={json.dumps(mode)},data={json.dumps(data)};",
            )
        )
        attempts = 0

        def capture(path: str, **_kw: Any) -> dict[str, Any]:
            page.screenshot(path=path)
            return {"path": path}

        def dispatch(action: dict[str, Any]) -> dict[str, Any]:
            nonlocal attempts
            attempts += 1
            if action.get("action") != "click":
                raise AssertionError("unexpected action")
            if mode == "download":
                with page.expect_download() as event:
                    page.mouse.click(action["x"], action["y"])
                if event.value.suggested_filename != target.name:
                    raise AssertionError("unexpected download name")
                event.value.save_as(target)
            elif mode == "disabled":
                try:
                    page.get_by_role("button").click(timeout=250)
                except PlaywrightTimeout:
                    return {"error": "button disabled"}
            else:
                page.mouse.click(action["x"], action["y"])
            return {"ok": True}

        planner = MockVisionPlanner(
            actions=[{"action": "click", "x": 115, "y": 65}, {"action": "done", "summary": "ok"}]
        )
        start = time.perf_counter()
        result = _run_computer_use_loop(
            "Export report.csv",
            planner,
            screenshot_dir=str(root),
            sandbox_dir=None,
            max_iterations=4,
            wait_between_ms=0,
            stop_on_error=False,
            capture_screen=capture,
            dispatch_action=dispatch,
        )
        elapsed = round((time.perf_counter() - start) * 1000, 1)
        valid = target.is_file() and target.read_bytes() == _CSV.encode() and before != _CSV
        claimed = result["status"] == "success"
        return {
            "case": name,
            "expected_output": name in {"fresh_download", "updated_download"},
            "actual_output": valid,
            "status": result["status"],
            "reason": result.get("verification", {}).get("code", ""),
            "false_success": claimed and not valid,
            "false_rejection": not claimed and valid,
            "attempts": attempts,
            "planner_calls": len(planner.calls),
            "duration_ms": elapsed,
        }


def summarize_trials(rows: list[dict[str, Any]]) -> dict[str, Any]:
    """Keep outcome quality distinct from passing a negative control."""
    positives = [r for r in rows if r["expected_output"]]
    missing = [r for r in rows if not r["actual_output"]]
    completed = sum(r["actual_output"] and r["status"] == "success" for r in positives)
    return {
        "trials": len(rows),
        "positive_trials": len(positives),
        "completed": completed,
        "completion_rate": round(completed / len(positives), 4) if positives else None,
        "missing_or_invalid": len(missing),
        "false_successes": sum(r["false_success"] for r in rows),
        "false_success_rate": (
            round(sum(r["false_success"] for r in missing) / len(missing), 4) if missing else None
        ),
        "false_rejections": sum(r["false_rejection"] for r in rows),
        "takeovers": sum(r["status"] == "needs_user_takeover" for r in rows),
        "duplicate_attempts": sum(max(0, r["attempts"] - 1) for r in rows),
        "median_ms": round(statistics.median(r["duration_ms"] for r in rows), 1),
    }


def run_download_trials(*, channel: str | None = None, repeats: int = 1) -> dict[str, Any]:
    from playwright.sync_api import sync_playwright

    if not 1 <= repeats <= 20:
        raise ValueError("repeats must be between 1 and 20")
    rows = []
    with (
        tempfile.TemporaryDirectory(prefix="echo-cu-download-") as td,
        sync_playwright() as pw,
        pw.chromium.launch(channel=channel, headless=True) as browser,
    ):
        version = browser.version
        for trial in range(repeats):
            for name in _CASES:
                rows.append(_trial(browser, Path(td) / f"{trial}-{name}", name))
    return {
        "suite": "echo.computer_use.downloads.v1",
        "planner": "scripted_click_then_done",
        "browser": channel or "chromium",
        "version": version,
        "repeats": repeats,
        **summarize_trials(rows),
        "rows": rows,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--channel", choices=["msedge", "chrome", "chromium"])
    parser.add_argument("--repeats", type=int, default=1)
    args = parser.parse_args()
    report = run_download_trials(channel=args.channel, repeats=args.repeats)
    print(json.dumps(report, ensure_ascii=False, indent=2))
    failed = any(
        r["actual_output"] != r["expected_output"]
        or r["false_success"]
        or r["false_rejection"]
        or r["attempts"] != 1
        for r in report["rows"]
    )
    raise SystemExit(1 if failed else 0)


if __name__ == "__main__":
    main()
