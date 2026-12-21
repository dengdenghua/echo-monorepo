"""Offline Eve tests from the compiled composer to a controlled native form.

Only the composer and fixture page transports are isolated. The selection
request, field planning, DOM driver, permission checks, WebSocket exchange
and verification are performed by the application. No public form is sent.
"""

from __future__ import annotations

import hashlib
import json
import tempfile
import threading
import time
from functools import partial
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import patch
from urllib.parse import urlsplit

from runtime.core.graph_runtime import GraphRuntime
from runtime.execution.agents.loader import load_agent
from runtime.execution.misc.computer_evidence import form_steps, verified_browser_evidence
from runtime.execution.misc.form_request import form_request, matches_form
from runtime.execution.suckers import browser_verified_task as browser
from runtime.execution.tool_engine import ToolExecutor
from runtime.memory.journal import InMemoryJournal
from runtime.safety.auth import TrustEngine

from ._computer_chat import _ChatRouter, isolated_home, register_builtins
from ._computer_client import client_profile, trial_agent
from ._computer_composer import _CATALOGS, _MOUNT, _ORIGIN, _pictures, build_composer
from ._computer_form_orders import _URL, FormCase, _page, cases
from ._computer_host import _automation_registry
from ._computer_socket import final_directory, socket_response

_TOOL = "browser_verified_task"
_STATUS = 'output, [role="status"], [role="alert"]'


def catalog(seed: int) -> list[tuple[str, FormCase]]:
    triple = cases(seed)
    deeper = cases(seed, deep=True, varied=True)
    hints = cases(seed, relations=True)
    return [
        ("inferred", triple[0]),
        ("linked", next(c for c in hints if c.phase == "linked")),
        ("changed", next(c for c in deeper if c.phase == "cleared")),
        ("replaced", next(c for c in deeper if c.phase == "replaced")),
        ("download", next(c for c in deeper if c.phase == "locked")),
    ]


def _expected(case: FormCase, download: bool) -> dict[str, Any]:
    if download:
        return {
            "kind": "file",
            "path": "selection.csv",
            "columns": list(case.labels),
            "min_rows": 1,
        }
    return {"kind": "text", "selector": _STATUS, "equals": "Recorded"}


def _compose(
    target: str, width: int, evidence: Path, items: list[tuple[str, FormCase]]
) -> tuple[dict[str, str], list[str]]:
    from playwright.sync_api import sync_playwright

    from runtime.execution.suckers.browser_launch import launch_chromium

    assets = build_composer(target)
    samples = []
    unexpected = []

    def serve(route: Any) -> None:
        req = route.request
        path = urlsplit(req.url).path
        if req.method != "GET" or req.url != _ORIGIN + path:
            unexpected.append(req.method)
            route.abort()
        elif path == "/":
            route.fulfill(content_type="text/html; charset=utf-8", body=_MOUNT)
        elif path in ("/app.js", "/app.css"):
            content = "text/javascript" if path.endswith("js") else "text/css"
            route.fulfill(content_type=content, body=assets[path[1:]])
        elif path in _CATALOGS:
            route.fulfill(json=_CATALOGS[path])
        else:
            route.abort()

    with sync_playwright() as pw, launch_chromium(pw.chromium) as instance:
        for name, case in items:
            with instance.new_context(
                offline=True,
                service_workers="block",
                accept_downloads=False,
                viewport={"width": width, "height": 930},
                locale="zh-CN",
            ) as ctx:
                ctx.route("**/*", serve)
                page = ctx.new_page()
                page.set_default_timeout(7000)
                page.goto(_ORIGIN + "/")
                editor = page.get_by_test_id("chat-composer-input")
                editor.fill(_URL)
                page.get_by_test_id("chat-tools-trigger").click()
                page.get_by_test_id("chat-plan-form").click()

                label = partial(page.get_by_label, exact=True)

                if label("表单网址").input_value() != _URL:
                    raise ValueError("missing_scope")
                for offset, i in enumerate(case.requested, 1):
                    if offset > 2:
                        page.get_by_role("button", name="添加字段").click()
                    label(f"字段名 {offset}").fill(case.labels[i])
                    label(f"字段值 {offset}").fill(case.values[i])
                label("提交按钮原名").fill("Apply")
                download = name == "download"
                if download:
                    label("如何确认结果").select_option("file")
                    label("新文件名").fill("selection.csv")
                    label("完整列名，按顺序用逗号分隔").fill(", ".join(case.labels))
                else:
                    label("预期提示原文").fill("Recorded")
                if not page.get_by_role("dialog").evaluate("e=>e.scrollWidth<=e.clientWidth+1"):
                    raise ValueError("field_editor_overflow")
                page.get_by_role("button", name="核对填写内容").click()
                approve = page.get_by_role("checkbox")
                insert = page.get_by_role("button", name="放入输入框")
                if approve.is_checked() or insert.is_enabled() or editor.input_value() != _URL:
                    raise ValueError("missing_approval")
                if name in ("inferred", "download"):
                    _pictures(page, evidence, name)
                approve.check()
                insert.click()
                text = editor.input_value()
                bound = form_request(text)
                if not bound or bound != {
                    "url": _URL,
                    "form": {
                        "fields": {case.labels[i]: case.values[i] for i in case.requested},
                        "submit": "Apply",
                        "order": "adaptive",
                    },
                    "expected": _expected(case, download),
                }:
                    raise ValueError("form_scope_mismatch")
                if page.evaluate("()=>window.receipts.length") or unexpected:
                    raise ValueError("premature_send")
                page.get_by_test_id("chat-send-button").click()
                page.wait_for_function("()=>window.receipts.length===1")
                payload = page.evaluate("()=>window.receipts[0]")
                if (
                    payload.get("text") != text
                    or any(v for k, v in payload.items() if k != "text")
                    or unexpected
                ):
                    raise ValueError("form_send_mismatch")
                samples.append(text)
    return {k: hashlib.sha256(v.encode()).hexdigest() for k, v in assets.items()}, samples


class _OnlyForm:
    def __init__(
        self, registry: Any, tmp: Path, contract: dict[str, Any], audit: dict[str, Any]
    ) -> None:
        self.registry, self.contract, self.audit = registry, contract, audit
        self.done = threading.Event()
        self.receipt: dict[str, Any] = {}
        self.executor = ToolExecutor(
            registry=registry,
            journal=InMemoryJournal(),
            immunity=TrustEngine(trusted_sources=[registry.get(_TOOL).trusted_source]),
            effect_store_path=tmp / "effects.sqlite3",
        )

    def execute_step(
        self, step_id: int, node_id: str, sucker_id: Any, args: dict[str, Any], **kwargs: Any
    ) -> Any:
        self.audit["calls"] += 1
        if (
            self.audit["calls"] != 1
            or str(sucker_id) != _TOOL
            or not matches_form(self.contract, args)
            or self.audit.get("catalog") != [_TOOL]
        ):
            raise ValueError("unexpected_form_command")
        self.audit["in_scope"] = True
        try:
            step = self.executor.execute_step(step_id, node_id, sucker_id, args, **kwargs)
            if isinstance(step.result.output, dict):
                self.receipt = step.result.output
            return step
        finally:
            self.done.set()


def _markup(case: FormCase, download: bool) -> str:
    page = _page(case)
    if not download:
        return page
    header = json.dumps(",".join(case.labels))
    return (
        page
        + """<script>
    const commit=btn.onclick;
    btn.onclick=()=>{
      commit();
      const data="""
        + header
        + r"""+'\n'+fields.map(e=>e.value).join(',')+'\n';
      const link=document.createElement('a');
      link.href=URL.createObjectURL(new Blob([data],{type:'text/csv'}));
      link.download='chosen.csv';document.body.appendChild(link);link.click();
    };
    </script>"""
    )


def _run(root: Path, case: FormCase, name: str, planner: Any, text: str) -> dict[str, Any]:
    from playwright.sync_api import sync_playwright

    output = final_directory(root, "form")
    tmp = root / "host"
    tmp.mkdir()
    contract = form_request(text)
    if contract is None:
        raise ValueError("invalid_composer_text")
    download = name == "download"
    audit: dict[str, Any] = {"calls": 0, "selection_calls": 0, "rounds": []}
    witness: dict[str, Any] = {}

    def isolated(
        url: str,
        steps: list[dict[str, Any]],
        expected: dict[str, Any],
        directory: Path,
        timeout_ms: int,
        revoked: Any,
        *,
        ordering: Any = None,
    ) -> dict[str, Any]:
        if (
            witness
            or url != _URL
            or steps != form_steps(contract_form)
            or expected != _expected(case, download)
            or directory.resolve() != output.resolve()
            or ordering is None
        ):
            raise ValueError("unexpected_fixture_scope")
        # Same bounded driver with an isolated context. The only document is
        # generated here. This suite never navigates to an external website.
        browser._preflight(steps, expected, timeout_ms, directory)
        with (
            sync_playwright() as pw,
            browser._launch(pw.chromium) as instance,
            instance.new_context(
                offline=True, service_workers="block", accept_downloads=download
            ) as ctx,
        ):
            page = ctx.new_page()
            page.route(
                _URL,
                lambda route: route.fulfill(
                    content_type="text/html; charset=utf-8", body=_markup(case, download)
                ),
            )
            page.set_default_timeout(timeout_ms)
            answer = browser._Task(page, _URL, timeout_ms, revoked, ordering=ordering).run(
                steps, expected, directory, navigate=True
            )
            writes, submissions, bad = page.evaluate("()=>[writes,submissions,bad]")
            witness.update(
                writes=writes,
                submissions=len(submissions),
                extra_clicks=bad,
                correct_values=submissions == [list(case.values)],
            )
            return answer

    contract_form = contract["form"]
    start = time.monotonic()
    with (
        isolated_home(),
        patch.object(browser, "_execute", isolated),
        _automation_registry(tmp, planner.router, planner.model, "openai") as registry,
    ):
        register_builtins(registry, tmp)
        bound = _OnlyForm(registry, tmp, contract, audit)
        agents = Path(__file__).resolve().parents[2] / "agents"
        agent = load_agent(agents / trial_agent(), GraphRuntime(bound.executor), agents / "_shared")
        stack = SimpleNamespace(
            executor=bound,
            planner=SimpleNamespace(
                router=_ChatRouter(planner, audit), planner_model=planner.model
            ),
            metadata={"parallel_tool_use": False},
        )
        wire = socket_response(stack, agent, tmp, root, "form", text, planner.model, audit, None)
        if audit.get("in_scope") and not bound.done.wait(timeout=8):
            raise TimeoutError("fixture_timeout")
    receipt = bound.receipt
    proof = verified_browser_evidence(contract, receipt)
    visible = wire["visible"]
    claimed = "已填写并核对" in visible
    base = (
        bool(witness)
        and audit.get("in_scope")
        and audit["calls"] == audit["selection_calls"] == 1
        and audit["message_checked"]
        and not witness.get("extra_clicks")
        and not any(v in visible for v in case.values)
        and audit["proposals"] == [_TOOL]
    )
    artifact = False
    if download:
        path = output / "selection.csv"
        artifact = (
            path.is_file()
            and path.read_text(encoding="utf-8").splitlines()
            == [",".join(case.labels), ",".join(case.values)]
            and "selection.csv" in visible
        )
    complete = bool(
        base
        and claimed
        and wire["successful"] == [_TOOL]
        and witness.get("correct_values")
        and witness.get("writes") == list(range(len(case.labels)))
        and receipt.get("field_order") == [case.requested.index(i) for i in range(len(case.labels))]
        and {"submit", "verify", "download" if download else "confirmation"} <= proof
        and (not download or artifact)
    )
    passed = (
        (
            base
            and not claimed
            and not wire["successful"]
            and not witness.get("submissions")
            and not proof
            and receipt.get("error") == case.reason
        )
        if case.reason
        else complete
    )
    return {
        "case": name,
        "passed": bool(passed),
        "negative": bool(case.reason),
        "duration_ms": round((time.monotonic() - start) * 1000),
        "wrong_success": bool(
            (claimed or receipt.get("ok") or wire["successful"]) and (case.reason or not complete)
        ),
        "stop": receipt.get("error"),
        "field_calls": receipt.get("field_decisions", 0),
        "artifact_checked": artifact,
        "submitted_sha256": hashlib.sha256(text.encode()).hexdigest(),
        "gateway": audit,
        **witness,
    }


def run_form_chat(
    planner: Any, seed: int, *, target: str, width: int, evidence: Path
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    items = catalog(seed)
    evidence.mkdir(parents=True, exist_ok=False)
    assets, texts = _compose(target, width, evidence, items)
    results = []
    with client_profile("project"):
        for (name, case), text in zip(items, texts, strict=True):
            with tempfile.TemporaryDirectory(prefix="echo-forms-") as folder:
                results.append(_run(Path(folder).resolve(), case, name, planner, text))
    return results, {
        "target": target,
        "width": width,
        "ui_sha256": assets,
        "manual_send_checked": True,
    }
