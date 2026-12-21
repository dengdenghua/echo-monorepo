"""Reproducible loopback-only form trial, with independent server-side scoring.

Run with --interactive to give a second browser the same three fixtures. This
compares execution of specified fields, not reasoning or model performance.
The loopback URL belongs only to this harness, never to a production skill.
"""

from __future__ import annotations

import argparse
import json
import random
import secrets
import statistics
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

from runtime.execution.misc.computer_evidence import form_steps
from runtime.execution.suckers.browser_verified_task import _launch, _preflight, _Task

_CASES = (
    ("regular", "SKY-472", "华东", True),
    ("reordered", "FOG-381", "华北", False),
    ("deferred", "SUN-926", "华南", True),
)
_ZONES = ("华东", "华北", "华南")
_HTML = """<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<title>Echo · 本地表单核验</title>
<style>
body{background:#f3f6fb;color:#202b41;font:16px/1.65 system-ui;margin:7vh auto;padding:0 20px;max-width:525px}
main{background:white;border:1px solid #d7e2ee;border-radius:18px;padding:30px}
h1{font-size:24px;margin:10px 0}label,output{display:block;margin:15px 0}
select,input[type=text],button{padding:9px;font:inherit;border:1px solid #a9b8c7;border-radius:8px}
select,input[type=text]{width:100%;display:block;box-sizing:border-box}
button{background:#1d4caa;color:white;padding:8px 23px}button:disabled{opacity:.45}
output{color:#15645b}small{color:#506380}a{color:#245cca}
</style><main><small>Echo Lab &nbsp; / &nbsp; 本机模拟数据 · 第 @n 题</small>
<h1>保存项目设置</h1><p>@goal</p>
<form>@inputs<button disabled>保存</button></form>
<output aria-label="核验回执">待核验</output>@link</main>
<script>
const form=document.querySelector('form'), out=document.querySelector('output');
const zone=form.elements.zone, code=form.elements.code, check=form.elements.check;
const button=form.querySelector('button');
const start=performance.now();
let first=null, timer;
for(const e of ['pointerdown','keydown','input','change']) {
  form.addEventListener(e,()=>{first??=performance.now()},true);
}
function ready(){
  button.disabled=!(zone.value && code.value.trim());
}
form.addEventListener('input',ready);
form.addEventListener('change',ready);
function options() {
  zone.replaceChildren(new Option('请选择',''));
  for(const [id,name] of Object.entries(@options))zone.add(new Option(name,id));
  zone.disabled=false;
}
if(@delayed){
  code.addEventListener('input',()=>{
    clearTimeout(timer);zone.disabled=true;
    timer=setTimeout(options,250);
  });
} else options();
form.onsubmit=async e=>{
  e.preventDefault();
  const end=performance.now();
  const body={code:code.value,zone:zone.value,check:check.checked,
              input_ms:Math.round(end-(first??start)),ready_ms:Math.round(end-start)};
  const response=await fetch(location.pathname,{method:'POST',headers:{'Content-Type':'application/json'},
                                               body:JSON.stringify(body)});
  const result=await response.json();
  out.textContent=result.receipt;
  const link=document.querySelector('a');
  if(link && result.valid)link.hidden=false;
};
</script></html>"""


def _case(i: int) -> tuple[str, str, str, bool]:
    if i < len(_CASES):
        return _CASES[i]
    rng = random.Random(i)
    key = "".join(rng.choices("ABCDEFGHIJKLMNPQRSTUVWXYZ", k=3))
    return (
        _CASES[i % len(_CASES)][0],
        f"{key}-{rng.randrange(100, 1000)}",
        rng.choice(_ZONES),
        bool(rng.getrandbits(1)),
    )


def _contract(i: int) -> tuple[dict[str, Any], dict[str, Any]]:
    _, code, zone, check = _case(i)
    return (
        {"fields": {"项目代号": code, "地区": zone, "需要复核": check}, "submit": "保存"},
        {"kind": "text", "role": "status", "name": "核验回执", "equals": "已核验 " + code},
    )


def _options(i: int) -> dict[str, str]:
    return {f"r{i}-{j}": _ZONES[(j + i + 1) % 3] for j in range(3)}


def _page(i: int, end: int) -> bytes:
    case, code, zone, check = _case(i)
    fields = [
        "<label>项目代号<input name=code type=text autocomplete=off></label>",
        "<label>地区<select name=zone disabled></select></label>",
        "<label><input name=check type=checkbox "
        + ("" if check else "checked")
        + ">需要复核</label>",
    ]
    if case == "reordered":
        fields.reverse()
    goal = f"项目代号 {code} · 地区 {zone} · {'勾选' if check else '取消勾选'}需要复核"
    link = f'<a hidden href="{i + 1}">下一题</a>' if i + 1 < end else ""
    return (
        _HTML.replace("@goal", goal)
        .replace("@n", str(i + 1))
        .replace("@inputs", "".join(fields))
        .replace("@link", link)
        .replace("@options", json.dumps(_options(i)))
        .replace("@delayed", json.dumps(case == "deferred"))
        .encode()
    )


def _score(i: int, data: dict[str, Any]) -> dict[str, Any]:
    case, code, zone, check = _case(i)
    # Check actual submitted values, independent of the page message or model.
    valid = (
        data.get("code") == code
        and isinstance(data.get("zone"), str)
        and _options(i).get(data["zone"]) == zone
        and data.get("check") is check
    )
    return {
        "case": case,
        "valid": valid,
        **{
            k: data[k]
            for k in ("input_ms", "ready_ms")
            if type(data.get(k)) is int and data[k] >= 0
        },
    }


def run(
    interactive: bool, timeout: int = 240, *, start: int = 0, repeats: int = 1
) -> dict[str, Any]:
    from playwright.sync_api import sync_playwright

    if not 0 <= start <= 1000 or not 1 <= repeats <= 10:
        raise ValueError("invalid range")
    indices = range(len(_CASES) * start, len(_CASES) * (start + repeats))
    token = secrets.token_hex(16)
    actors = ("echo", "interactive") if interactive else ("echo",)
    routes = {f"/{token}/{a}/{i}": (a, i) for a in actors for i in indices}
    ledger: dict[str, list[list[dict[str, Any]]]] = {a: [[] for _ in indices] for a in actors}
    completed = threading.Event()
    lock = threading.Lock()

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args: Any) -> None:
            pass

        def respond(self, content: bytes, mime: str) -> None:
            self.send_response(200)
            self.send_header("Content-Type", f"{mime}; charset=utf-8")
            self.send_header("Content-Length", str(len(content)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header(
                "Content-Security-Policy",
                "default-src 'none'; connect-src 'self'; "
                "script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'none'",
            )
            self.end_headers()
            self.wfile.write(content)

        def do_GET(self) -> None:
            if self.path not in routes or self.headers.get("Host") != host:
                self.send_error(404)
                return
            self.respond(_page(routes[self.path][1], indices.stop), "text/html")

        def do_POST(self) -> None:
            if (
                self.path not in routes
                or self.headers.get("Host") != host
                or self.headers.get("Origin") != base
                or self.headers.get("Content-Type") != "application/json"
            ):
                self.send_error(403)
                return
            actor, i = routes[self.path]
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if not 0 < length <= 1024:
                    raise ValueError
                data = json.loads(self.rfile.read(length))
                if not isinstance(data, dict):
                    raise ValueError
                score = _score(i, data)
            except (ValueError, RecursionError):
                self.send_error(400)
                return
            with lock:
                row = ledger[actor][i - indices.start]
                row.append(score)
                valid = score["valid"] and len(row) == 1
                if actor == "interactive" and all(ledger[actor]):
                    completed.set()
            receipt = "已核验 " + _case(i)[1] if valid else "核验未通过或重复提交"
            self.respond(
                json.dumps({"valid": valid, "receipt": receipt}).encode(), "application/json"
            )

    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        host = f"127.0.0.1:{server.server_port}"
        base = "http://" + host
        worker = threading.Thread(target=server.serve_forever, daemon=True)
        worker.start()
        results = []
        try:
            with (
                tempfile.TemporaryDirectory(prefix="echo-form-trial-") as td,
                sync_playwright() as pw,
                _launch(pw.chromium) as browser,
            ):
                version = browser.version
                for i in indices:
                    url = f"{base}/{token}/echo/{i}"
                    form, expected = _contract(i)
                    with browser.new_context(service_workers="block") as ctx:
                        page = ctx.new_page()
                        page.set_default_timeout(3000)
                        page.goto(url)
                        # Start with both the page and task ready. Include plan
                        # expansion, actionability checks and verified readback.
                        started = time.perf_counter()
                        steps = form_steps(form)
                        _preflight(steps, expected, 3000, Path(td))
                        res = _Task(page, url, 3000, None).run(steps, expected, Path(td))
                        results.append(
                            {
                                "through_receipt_ms": round((time.perf_counter() - started) * 1000),
                                **{k: res[k] for k in ("status", "reason", "operations")},
                            }
                        )
            if interactive:
                print(
                    f"Interactive browser: {base}/{token}/interactive/{indices.start}", flush=True
                )
                if completed.wait(timeout):
                    time.sleep(0.6)  # Keep the server alive through the final receipt.
        finally:
            server.shutdown()
            worker.join(timeout=2)

    report = {}
    for actor, rows in ledger.items():
        times = [
            row[0]["input_ms"]
            for row in rows
            if len(row) == 1 and row[0]["valid"] and "input_ms" in row[0]
        ]
        report[actor] = {
            "correct_once": sum(len(r) == 1 and r[0]["valid"] for r in rows),
            "extra_submissions": sum(max(0, len(r) - 1) for r in rows),
            "median_input_ms": statistics.median(times) if times else None,
            "submissions": rows,
        }
    return {
        "suite": "echo.computer_use.form.v1",
        "start": start,
        "repeats": repeats,
        "trials_per_actor": len(indices),
        "echo_browser": version,
        "echo_execution": results,
        "scores": report,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--interactive", action="store_true")
    parser.add_argument("--start", type=int, default=0)
    parser.add_argument("--repeats", type=int, default=1)
    parser.add_argument(
        "--timeout", type=int, default=240, choices=range(15, 901), metavar="SECONDS"
    )
    args = parser.parse_args()
    report = run(args.interactive, args.timeout, start=args.start, repeats=args.repeats)
    print(json.dumps(report, indent=2))
    raise SystemExit(
        int(
            any(row["status"] != "success" for row in report["echo_execution"])
            or any(
                r["correct_once"] != report["trials_per_actor"] for r in report["scores"].values()
            )
        )
    )


if __name__ == "__main__":
    main()
