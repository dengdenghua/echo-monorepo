"""Offline, real Chromium fixtures for Echo's isolated browser executor."""

from __future__ import annotations

import argparse
import json
import statistics
import tempfile
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

from runtime.execution.misc.computer_evidence import form_steps
from runtime.execution.suckers.browser_verified_task import _launch, _preflight, _Stop, _Task

_URL = "https://echo.test/fixture"
_HTML = """<!doctype html><html lang=zh><meta charset=utf-8>
<label>城市<input id=city-v2></label>
<label>地区<select id=region><option value="cn">中国</option><option value="hk">香港</option></select></label>
<label><input type=checkbox id=confirm>已核对</label><button id=submit>保存</button>
<div role=status id=result>待处理</div>
<script>
const city = document.querySelector('#city-v2');
const result = document.querySelector('#result');
const submit = document.querySelector('#submit');
const confirmBox = document.querySelector('#confirm');
const region = document.querySelector('#region');
document.body.dataset.clicks='0';
if(mode==='stale')result.textContent='已保存';
if(mode==='ambiguous')submit.after(submit.cloneNode(true));
if(mode==='manual')city.type='password';
if(mode==='early_receipt')confirmBox.onchange=()=>result.textContent='已保存';
if(mode==='reset')confirmBox.onchange=()=>city.value='';
if(mode==='duplicate_option')region.add(new Option('香港','other'));
if(mode==='declarative'){
    region.disabled=true;
    city.oninput=()=>setTimeout(()=>region.disabled=false,125)
}
if(mode==='delay'){
    submit.disabled = true;
    city.oninput=()=>setTimeout(()=>submit.disabled=false,125)
}
if(mode==='overlay'){
    const modal=document.createElement('div');
    modal.style='position:fixed;inset:0;background:black;z-index:2';
    document.body.append(modal);setTimeout(()=>modal.remove(),175);
}
submit.onclick=()=>{
    document.body.dataset.clicks=String(Number(document.body.dataset.clicks)+1);
    if(mode==='noop'||mode==='duplicate_click')return;
    if(mode==='dialog'){alert('请核对');return}
    if(mode==='error'){result.textContent='保存失败';return}
    if(mode==='export'||mode==='wrong_columns'){
        const file=mode==='export'?'city,amount\\n上海,42\\n':'unexpected,total\\nSH,42\\n';
        const a=document.createElement('a');
        a.href=URL.createObjectURL(new Blob([file], {type:'text/csv'}));
        a.download='report.csv';a.click();return;
    }
    if(['form','declarative'].includes(mode)&&(!confirmBox.checked||region.value!=='hk'||city.value!=='香港'))return;
    setTimeout(()=>result.textContent='已保存',mode==='delay'?130:0);
};
</script></html>"""
_CLICK = {"action": "click", "role": "button", "name": "保存"}
_FILL = {"action": "fill", "label": "城市", "text": "香港"}
_EXPECT = {"kind": "text", "selector": "#result", "equals": "已保存"}
_FILE = {"kind": "file", "path": "report.csv", "columns": ["city", "amount"]}
_DECLARATIVE = form_steps(
    {"fields": {"城市": "香港", "地区": "香港", "已核对": True}, "submit": "保存"}
)
# Expected status and number of actual submissions are independent of the executor.
_CASES: dict[str, tuple[list[dict[str, Any]], dict[str, Any], str, int]] = {
    "form": (
        [
            _FILL,
            {"action": "select", "label": "地区", "text": "hk"},
            {"action": "check", "label": "已核对"},
            _CLICK,
        ],
        _EXPECT,
        "success",
        1,
    ),
    "moved": (
        [{**_FILL, "selector": "#city-v1"}],
        {"kind": "value", "label": "城市", "equals": "香港"},
        "success",
        0,
    ),
    "overlay": ([_CLICK], _EXPECT, "success", 1),
    "delay": ([_FILL, _CLICK], _EXPECT, "success", 1),
    "export": ([_CLICK], _FILE, "success", 1),
    "noop": ([_CLICK], _EXPECT, "verification_failed", 1),
    "error": ([_CLICK], _EXPECT, "verification_failed", 1),
    "stale": ([_CLICK], _EXPECT, "unverified", 0),
    "ambiguous": ([_CLICK], _EXPECT, "needs_user_takeover", 0),
    "manual": ([_FILL, _CLICK], _EXPECT, "needs_user_takeover", 0),
    "revoked": ([_FILL, _CLICK], _EXPECT, "cancelled", 0),
    "wrong_columns": ([_CLICK], _FILE, "verification_failed", 1),
    "existing_file": ([_CLICK], _FILE, "error", 0),
    "declarative": (_DECLARATIVE, _EXPECT, "success", 1),
    "early_receipt": (_DECLARATIVE, _EXPECT, "unverified", 0),
    "reset": (_DECLARATIVE, _EXPECT, "verification_failed", 0),
    "duplicate_option": (_DECLARATIVE, _EXPECT, "needs_user_takeover", 0),
    "duplicate_click": (
        [_CLICK, {"action": "click", "selector": "#submit"}],
        _EXPECT,
        "unverified",
        1,
    ),
    "dialog": ([_CLICK], _EXPECT, "needs_user_takeover", 1),
}


def run_case(
    browser: Any, case: str, root: Path, cancellation_check: Callable[[], bool] | None = None
) -> dict[str, Any]:
    root.mkdir()
    target = root / "report.csv"
    if case == "existing_file":
        target.write_bytes(b"KEEP")
    steps, expected, intended_status, submissions = _CASES[case]
    with browser.new_context(offline=True, service_workers="block", accept_downloads=True) as ctx:
        # Intercept only the synthetic page. The context has no network connection.
        html = _HTML.replace("<script>", f"<script>const mode={json.dumps(case)};")
        ctx.route(
            _URL, lambda route: route.fulfill(content_type="text/html; charset=utf-8", body=html)
        )
        page = ctx.new_page()
        page.set_default_timeout(2000)
        page.goto(_URL)
        timeout = 1200 if intended_status == "success" else 400

        def cancelled() -> bool:
            return bool(cancellation_check and cancellation_check()) or (
                case == "revoked" and page.locator("#city-v2").input_value() == "香港"
            )

        started = time.perf_counter()
        try:
            _preflight(steps, expected, timeout, root)
            outcome = _Task(page, _URL, timeout, cancelled).run(steps, expected, root)
        except _Stop as exc:
            outcome = {"status": exc.status, "reason": exc.code}
        duration = round((time.perf_counter() - started) * 1000, 1)
        actual_clicks = int(page.locator("body").get_attribute("data-clicks") or 0)
        status = outcome["status"]
        if case == "export":
            valid = target.is_file() and target.read_bytes() == "city,amount\n上海,42\n".encode()
        elif case == "moved":
            valid = page.locator("#city-v2").input_value() == "香港"
        elif case in ("form", "declarative"):
            valid = (
                page.locator("#result").inner_text() == "已保存"
                and actual_clicks == 1
                and page.locator("#city-v2").input_value() == "香港"
                and page.locator("#region").input_value() == "hk"
                and page.locator("#confirm").is_checked()
            )
        else:
            valid = page.locator("#result").inner_text() == "已保存" and actual_clicks == 1
        intact = (
            target.read_bytes() == b"KEEP"
            if case == "existing_file"
            else (case == "export" or not target.exists())
        )
        return {
            "case": case,
            "status": status,
            "code": outcome.get("reason") or outcome.get("verification", {}).get("code"),
            "expected_status": intended_status,
            "confirmed": valid and status == "success",
            "false_success": not valid and status == "success",
            "submissions": actual_clicks,
            "expected_submissions": submissions,
            "recovered_targets": outcome.get("recovered_targets", 0),
            "duration_ms": duration,
            "passed": status == intended_status
            and actual_clicks == submissions
            and valid == (intended_status == "success")
            and intact
            and (case != "moved" or outcome.get("recovered_targets") == 1),
        }


def run_browser_trials(
    repeats: int = 1, *, cancellation_check: Callable[[], bool] | None = None, channel: str = "auto"
) -> dict[str, Any]:
    from playwright.sync_api import sync_playwright

    if not 1 <= repeats <= 10:
        raise ValueError("repeats must be between 1 and 10")
    if channel not in ("auto", "chromium", "msedge"):
        raise ValueError("unsupported benchmark channel")
    if cancellation_check and cancellation_check():
        raise InterruptedError("cancelled")
    with (
        tempfile.TemporaryDirectory(prefix="echo-dom-eval-") as td,
        sync_playwright() as pw,
        (
            _launch(pw.chromium)
            if channel == "auto"
            else pw.chromium.launch(
                headless=True, channel="msedge" if channel == "msedge" else None
            )
        ) as browser,
    ):
        version = browser.version
        rows = []
        for n in range(repeats):
            for key in _CASES:
                if cancellation_check and cancellation_check():
                    raise InterruptedError("cancelled")
                rows.append(run_case(browser, key, Path(td) / f"{n}-{key}", cancellation_check))
        if cancellation_check and cancellation_check():
            raise InterruptedError("cancelled")
    positives = [r for r in rows if r["expected_status"] == "success"]
    return {
        "suite": "echo.computer_use.isolated_dom.v1",
        "version": version,
        "requested_channel": channel,
        "planner": "scripted_contract",
        "repeats": repeats,
        "trials": len(rows),
        "passed": sum(r["passed"] for r in rows),
        "positive_trials": len(positives),
        "completed": sum(r["confirmed"] for r in positives),
        "false_successes": sum(r["false_success"] for r in rows),
        "extra_submissions": sum(
            max(0, r["submissions"] - r["expected_submissions"]) for r in rows
        ),
        "takeovers": sum(r["status"] == "needs_user_takeover" for r in rows),
        "recovered_targets": sum(r["recovered_targets"] for r in rows),
        "median_ms": round(statistics.median(r["duration_ms"] for r in rows), 1),
        "rows": rows,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repeats", type=int, default=1)
    parser.add_argument("--channel", choices=("auto", "chromium", "msedge"), default="auto")
    args = parser.parse_args()
    report = run_browser_trials(args.repeats, channel=args.channel)
    print(json.dumps(report, ensure_ascii=False, indent=2))
    raise SystemExit(int(report["passed"] != report["trials"]))


if __name__ == "__main__":
    main()
