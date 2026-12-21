"""Exercise changed public rows through an isolated socket and real WPS.

Only the web document is a fixture. It is served by offline routing in
a fresh Chromium context per observation. Neither planner, UI event,
gateway, approval receipt nor a single Windows file is simulated here.
"""

from __future__ import annotations

import argparse
import json
import os
import tempfile
import time
from collections.abc import Iterator
from contextlib import contextmanager
from hashlib import sha256
from html import escape
from pathlib import Path
from typing import Any
from unittest.mock import patch

import httpx

from runtime.execution.misc.report_review_intent import REVIEW_ZH, preview_code
from runtime.execution.suckers import research_skills
from runtime.execution.suckers.browser_launch import launch_chromium
from runtime.execution.suckers.browser_research_model import ResearchPlanner
from runtime.execution.suckers.research_contract import (
    Finding,
    Inquiry,
    RunLog,
    index_digest,
    record_index,
    table_row,
    validate_findings,
)
from runtime.execution.suckers.research_delivery import Delivery, preview_digest
from runtime.execution.suckers.research_progress import research_progress_scope
from runtime.execution.suckers.review_checklist import checklist
from runtime.execution.suckers.windows_report_check import SHEET, verify_report
from runtime.sensing.model_router.openai_router import OpenAIModelRouter

from ._computer_browser_client import browser_client
from ._computer_chat import _records_covered, chat_turn, isolated_home, register_builtins
from ._computer_client import client_profile
from ._computer_composer import click_research_choice
from ._computer_host import _automation_registry
from ._computer_socket import final_directory
from .review_computer_reports import _readback

_URL = "https://example.org/echo-offline-fixture/"
_INDEX = "https://example.org/"
_BRANCH = _INDEX + "guides/"
_ROUTED = ("routed", "broken-link")
_RATIOS = ("basis", "retained", "broken-basis", *_ROUTED)


def _directory_documents(changed: bool) -> dict[str, str]:
    landing = _INDEX + "elsewhere/" if changed else _URL
    return {
        _INDEX: (
            "<title>Equipment</title><main><h1>Reference library</h1>"
            '<a href="/guides/">Power station models</a>'
            '<a href="/articles/">Field notes</a></main>'
        ),
        _BRANCH: (
            "<title>Portable power</title><main><h1>Power stations</h1>"
            f'<a href="{landing}">All models by capacity and weight</a>'
            '<a href="/charging/">Charging tips</a></main>'
        ),
    }


def _revision(change: str) -> str:
    if change in ("repeat", "entry"):
        return "winner"
    return "basis" if change in _ROUTED else change


_FOLDER = "revised"
_PROMPT = (
    _URL + " I want a shorter typical journey time. Shortlist 3 routes. You choose the metric."
    " 用 WPS 生成表格、简报、PDF 和 PPTX 演示文稿，放进新建的 revised 文件夹。"
    "生成 Markdown 核对清单，并用 VS Code 预览核对。" + REVIEW_ZH
)
_COLUMNS = ["Route", "Fastest", "Typical", "Changes", "Distance", "Days"]
_SOURCE = [
    ("Birch", 50, 75, 0, 47),
    ("Hazel", 24, 38, 1, 17),
    ("Cedar", 35, 40, 1, 29),
    ("Elm", 10, 66, 0, 63),
    ("Larch", 9, 51, 2, 33),
]


_ENERGY_PROMPT = (
    _URL
    + " I want to store more energy for the same weight. Shortlist 3 models. You choose the metric."
    " 用 WPS 生成表格、简报、PDF 和 PPTX 演示文稿，放进新建的 revised 文件夹。"
    "生成 Markdown 核对清单，并用 VS Code 预览核对。" + REVIEW_ZH
)
# The page offers a power column, a weight and an energy column. It
# never exposes the reference result, the expected order or any rate.
_MODELS = (
    ("Delta", 600, 16, 480, 2100),
    ("Aspen", 900, 20, 640, 2200),
    ("Nova", 430, 8, 300, 2000),
    ("Flint", 1200, 28, 780, 2500),
    ("Pine", 820, 12, 408, 3100),
)


def _energy_document(version: str) -> tuple[str, list[Finding]]:
    """Change one weight. The table itself never supplies the derived order."""
    from decimal import ROUND_HALF_UP, Decimal

    _expect(version in ("initial", "basis", "retained", "broken-basis"), "unknown_revision")
    columns = ["Model", "Output", "Weight", "Cycles", "Capacity"]
    head = "".join(f"<th>{s}</th>" for s in columns)
    body = []
    data = []
    for model, power, weight, capacity, cycles in _MODELS:
        if model == "Flint" and version in ("basis", "broken-basis"):
            weight = 16 if version == "basis" else 0
        if model == "Pine" and version == "retained":
            weight = 9
        values = [model, f"{power} W", f"{weight} lb", str(cycles), f"{capacity} Wh"]
        body.append("<tr>" + "".join(f"<td>{escape(v)}</td>" for v in values) + "</tr>")
        if weight:
            score = Decimal(capacity) / (weight * Decimal("0.45359237"))
            text = (
                str(score.quantize(Decimal("0.000001"), rounding=ROUND_HALF_UP))
                .rstrip("0")
                .rstrip(".")
            )
            data.append((score, table_row("Model", [*columns, "Wh/kg"], [*values, text], _URL)))
    html = (
        "<title>Illustrative data</title><main><h1>Model specifications</h1>"
        f"<table><thead><tr>{head}</tr></thead><tbody>{''.join(body)}</tbody></table></main>"
    )
    if version == "broken-basis":
        return html, []
    return html, [r for _, r in sorted(data, key=lambda p: p[0], reverse=True)[:3]]


def _expect(ok: object, reason: str) -> None:
    if not ok:
        raise ValueError(reason)


def _document(version: str) -> tuple[str, list[Finding]]:
    """Use integer ground truth and preserve every displayed field for comparison."""
    _expect(version in ("initial", "winner", "outside", "replan"), "unknown_revision")
    records = []
    for route, fastest, typical, changes, distance in _SOURCE:
        if route == "Elm" and version == "winner":
            typical = 21
        if route == "Birch" and version == "outside":
            typical = 83
        h, m = divmod(typical, 60)
        cells = [
            route,
            f"{fastest} min",
            (f"{h}h " if h else "") + f"{m}m",
            str(changes),
            f"{distance} km",
            "Daily",
        ]
        key = fastest if version == "replan" else typical
        records.append((key, table_row("Route", _COLUMNS, cells, _URL)))
    head = "".join(f"<th>{s}</th>" for s in _COLUMNS)
    body = "".join(
        "<tr>" + "".join(f"<td>{escape(v)}</td>" for _, v in r.fields) + "</tr>" for _, r in records
    )
    html = (
        "<title>Offline route examples</title><main><h1>Example train routes</h1>"
        f"<table><thead><tr>{head}</tr></thead><tbody>{body}</tbody></table></main>"
    )
    return html, [r for _, r in sorted(records, key=lambda pair: pair[0])[:3]]


class _Source:
    def __init__(self, change: str):
        self.change = change
        self.pages: list[str] = []
        self.entry = _INDEX if change in _ROUTED else _URL
        self.path: list[str] = []
        self.blocked = 0

    @contextmanager
    def serve(self, url: str, log: RunLog) -> Iterator[Any]:
        from playwright.sync_api import sync_playwright

        _expect(url == self.entry, "unexpected_entry")
        log.gate()
        version = self.change if self.pages else "initial"
        page_fn = _energy_document if self.change in _RATIOS else _document
        html, _ = page_fn(_revision(version))
        documents = _directory_documents(version == "broken-link") if self.change in _ROUTED else {}
        documents[_URL] = html
        with (
            sync_playwright() as pw,
            launch_chromium(pw.chromium) as browser,
            browser.new_context(
                offline=True, accept_downloads=False, service_workers="block"
            ) as ctx,
        ):
            page = ctx.new_page()
            page._echo_public_context = True

            def respond(route: Any) -> None:
                req = route.request
                if (
                    req.method != "GET"
                    or req.url not in documents
                    or req.resource_type != "document"
                    or req.frame != page.main_frame
                ):
                    self.blocked += 1
                    route.abort()
                    return
                self.path.append(req.url)
                if req.url == _URL:
                    self.pages.append(version)
                route.fulfill(content_type="text/html; charset=utf-8", body=documents[req.url])

            ctx.route("**/*", respond)
            yield page


def _check_files(
    target: Path, answer: dict[str, Any], expected: list[Finding], *, metric: str = "Typical"
) -> dict[str, Any]:
    details = answer["verification"]["details"]
    raw = answer["plan"]
    plan = Inquiry(**raw)
    deck = Delivery.from_receipt(details["delivery"], plan)
    if expected and expected[0].topic == "Model":
        _expect(
            tuple(plan.ratio_columns) == ("Capacity", "Weight")
            and plan.rank_column == "Wh/kg"
            and plan.order == "highest"
            and tuple(plan.shortlist_basis) == (len(_MODELS),)
            and "mass_pounds" in plan.shortlist_notes
            and deck.review,
            "wrong_calculation",
        )
    else:
        _expect(
            plan.rank_column == metric
            and plan.order == "lowest"
            and tuple(plan.shortlist_basis) == (len(_SOURCE),)
            and deck.review,
            "wrong_plan",
        )
    _expect(
        target.resolve() == target and {f.name for f in target.iterdir()} == set(deck.files),
        "unexpected_files",
    )
    read = _readback(target / SHEET, plan, len(expected))
    _expect(read == expected, "stale_workbook")
    evidence = validate_findings(plan, read)
    hashes = verify_report(target, read, evidence, plan, delivery=deck)
    _expect(
        details["rows"] == len(read)
        and details["files"] == hashes
        and details["sha256"] == evidence
        and details["confirmed_preview_sha256"]
        == preview_digest(raw, evidence, details["delivery"])
        and details["index_sha256"] == index_digest(raw, details, record_index(read))
        and checklist(plan, read, evidence).verifies(details["editor_review"], hashes),
        "stale_delivery",
    )
    return {
        "rows": len(read),
        "sha256": evidence,
        "files": hashes,
        "apps": list(deck.apps),
        "focus": deck.focus,
    }


def exercise(
    root: Path,
    planner: ResearchPlanner,
    change: str,
    client: str,
    width: int,
    report: dict[str, Any],
) -> None:
    source = _Source(change)
    ratio = change in _RATIOS
    routed = change in _ROUTED
    prompt = _ENERGY_PROMPT if ratio else _PROMPT
    repeat = change == "repeat"
    replan = change == "replan"
    if repeat or replan or change == "entry":
        prompt = prompt.replace(
            "Shortlist 3 routes. You choose the metric.", "Please pick three routes."
        )
        if change == "entry":
            prompt = prompt.replace(_URL, _URL + " On this site,", 1)
    next_prompt = (
        prompt.replace(
            "a shorter typical journey time", "the shortest possible journey on the fastest service"
        )
        if replan
        else prompt
    )
    if replan:
        _expect(
            _document("initial")[0] == _document("replan")[0] and next_prompt != prompt,
            "changed_input_page",
        )
    if routed:
        prompt = prompt.replace(_URL, _INDEX + " Explore this site.", 1)
        report["visited"] = source.path
    document = _energy_document if ratio else _document
    before = document("initial")[1]
    after = document(_revision(change))[1]
    changed = sum(a != b for a, b in zip(before, after, strict=True)) if after else None
    if ratio:
        report.update(
            calculation=dict(
                operands=["Capacity", "Weight"],
                output="Wh/kg",
                previous=[dict(r.fields)["Model"] for r in before],
                current=[dict(r.fields)["Model"] for r in after],
            ),
        )
    report.update(turns=[], source=source.pages, changed_rows=changed, previews=[])
    published = final_directory(root, _FOLDER)
    with (
        tempfile.TemporaryDirectory(prefix="recheck-") as directory,
        _automation_registry(
            Path(directory), planner.router, planner.model, planner.system_provider
        ) as registry,
        patch.object(research_skills, "public_page", source.serve),
    ):
        tmp = Path(directory)
        register_builtins(registry, tmp)

        def issue(text: str, phase: str) -> tuple[dict[str, Any], str, list[dict[str, Any]]]:
            report["phase"] = phase
            audit: dict[str, Any] = {"in_scope": False}
            choices: list[dict[str, Any]] = []
            messages: list[str] = []
            started = time.monotonic()
            milestones: list[dict[str, Any]] = []
            audit["milestones"] = milestones

            def capture(action: str, at_ms: int, counters: dict[str, int]) -> None:
                milestones.append({"action": action, "at_ms": at_ms, **counters})

            with research_progress_scope(capture):
                result = chat_turn(
                    planner,
                    registry,
                    tmp,
                    text,
                    source.entry,
                    "wps",
                    _FOLDER,
                    audit,
                    realtime=False,
                    websocket=True,
                    cancel=None,
                    history=[],
                    previous="" if phase in ("initial", "reissued", "replanned") else next_prompt,
                    expect_cancel=False,
                    root=root,
                    slides=True,
                    review=True,
                    review_text=messages,
                    choice_turns=choices,
                )
            info: dict[str, Any] = {
                k: audit.get(k)
                for k in (
                    "client",
                    "browser_client",
                    "selection_calls",
                    "tool_model_calls",
                    "requested_last",
                    "calls",
                    "in_scope",
                    "verified_user_item",
                    "verified_gateway_receipt",
                    "message_checked",
                    "stream_checked",
                    "progress_items",
                    "live_status",
                    "final_checked",
                )
            }
            info.update(
                phase=phase,
                ms=round((time.monotonic() - started) * 1000),
                reason=result.get("reason"),
                steps=[e["action"] for e in result.get("events", [])],
            )
            report["turns"].append(info)
            print(phase, result.get("reason") or result.get("status"), info["ms"], flush=True)
            _expect(
                len(messages) == 1
                and audit["calls"] == 1
                and audit["in_scope"]
                and audit.get("verified_user_item")
                and audit.get("message_checked")
                and audit.get("browser_client") == client
                and bool(audit.get("requested_last"))
                == (phase not in ("initial", "reissued", "replanned"))
                and not source.blocked,
                "unverified_turn",
            )
            if phase != "confirmed":
                _expect(
                    not result.get("ok")
                    and result.get("status") == "needs_user_takeover"
                    and not (published / _FOLDER).exists()
                    and not any(published.glob(".echo-office-*"))
                    and "start_spreadsheet" not in info["steps"],
                    "premature_write",
                )
            return result, messages[0], choices

        def approve(text: str, phase: str, records: list[Finding]) -> str:
            result, visible, choices = issue(text, phase)
            expected_note = f"有 {changed} 行内容或顺序变化" if changed else "入选的记录和顺序未变"
            revised = phase == "updated"
            if revised:
                updates = report["turns"][-1]["live_status"] or []
                _expect(
                    "refresh_report_selection" in updates and "recheck_rows_changed" not in updates,
                    "refresh_progress_missing",
                )
            if revised or phase == "reissued":
                expected = {
                    "basis": ("Flint（第 1 名）", "原第 3 名", "Nova 1 → 2", "Pine 2 → 3"),
                    "winner": ("Elm（第 1 名）", "原第 3 名", "Hazel 1 → 2", "Cedar 2 → 3"),
                    "retained": ("Pine 2 → 1", "Nova 1 → 2", "**记录更新**　Pine（第 1 名）"),
                    "outside": (),
                }[_revision(change)]
                dropped = {r.name for r in before} - {r.name for r in after}
                _expect(
                    all(part in visible for part in expected)
                    and all(name not in visible for name in dropped)
                    and ("**新入选**" in visible) == bool(dropped)
                    and ("**退出**" in visible) == bool(dropped)
                    and ("**名次变化**" in visible) == bool(changed)
                    and ("**记录更新**" in visible) == (change == "retained"),
                    "wrong_change_summary",
                )
                report["change_summary_checked"] = True
            _expect(result.get("reason") == "report_review_pause", "missing_preview")
            _expect(
                len(choices) == 1
                and _records_covered(
                    visible,
                    [r.as_dict() for r in records],
                    plan={
                        "shortlist": True,
                        "table_mode": "column",
                        "rank_column": "Wh/kg"
                        if ratio
                        else "Fastest"
                        if phase == "replanned"
                        else "Typical",
                        "topics": ["Model" if ratio else "Route"],
                        **({"ratio_columns": ["Capacity", "Weight"]} if ratio else {}),
                    },
                    review=True,
                )
                and (not ratio or ("0.45359237" in visible and "Wh/kg" in visible))
                and ("上一版核对码已失效" in visible) == (phase == "reissued")
                and ("原确认已失效" in visible) == revised
                and (expected_note in visible) == (revised or phase == "reissued"),
                "stale_preview",
            )
            label = "确认新版并生成文件" if revised or phase == "reissued" else "确认生成文件"
            reply, meta = click_research_choice(
                client, choices[0], label, "review", False, root / phase, width=width
            )
            body, sep, tag = visible.rpartition(" 核对码 ")
            code = preview_code(result["resume"], body)
            _expect(
                sep and code and tag == f"`{code}`" and reply == "确认生成文件 #" + code,
                "unbound_confirmation",
            )
            report["previews"].append(
                dict(phase=phase, display_sha256=sha256(visible.encode()).hexdigest(), button=meta)
            )
            return reply

        original = approve(prompt, "initial", before)
        path = [_INDEX, _BRANCH, _URL] if routed else [_URL]
        _expect(source.path == path, "unexpected_initial_path")
        if change == "broken-link":
            rejected, _, choices = issue(original, "invalid")
            _expect(
                not choices
                and rejected.get("reason") == "checkpoint_source_changed"
                and "resume" not in rejected
                and source.path == [*path, *path[:-1]]
                and source.pages == ["initial"]
                and "refresh_report_selection" not in report["turns"][-1]["steps"],
                "link_drift_not_blocked",
            )
            report.update(phase="blocked", passed=True)
            return
        if change == "broken-basis":
            blocked, _, choices = issue(original, "invalid")
            _expect(
                not choices
                and blocked.get("reason") == "zero_comparison_basis"
                and source.pages == ["initial", change]
                and "refresh_report_selection" in report["turns"][-1]["steps"]
                and not (published / _FOLDER).exists(),
                "invalid_basis_not_blocked",
            )
            report.update(phase="blocked", passed=True)
            return
        if repeat or replan:
            updated = approve(next_prompt, "reissued" if repeat else "replanned", after)
            for turn in report["turns"]:
                steps = turn["steps"]
                _expect(
                    steps.count("bind_preference") == 1
                    and steps.index("bind_preference") < steps.index("visit")
                    and "choose_shortlist_measure" in steps
                    and not turn["requested_last"],
                    "missing_new_decision",
                )
        else:
            updated = approve(original, "updated", after)
        _expect(
            updated != original and source.pages == ["initial", change], "review_did_not_rotate"
        )
        stale, _, buttons = issue(original, "stale")
        _expect(
            stale.get("reason") == "report_preview_missing"
            and not buttons
            and source.path == path * 2
            and len(source.pages) == 2,
            "reused_confirmation",
        )
        result, _, buttons = issue(updated, "confirmed")
        last = report["turns"][-1]
        _expect(
            result.get("ok")
            and last["verified_gateway_receipt"]
            and last["final_checked"]
            and not buttons
            and source.path == path * 3
            and source.pages == ["initial", change, change]
            and "revalidate_checkpoint" in last["steps"],
            "delivery_not_verified",
        )
        if routed:
            _expect(
                result["plan"]["shortlist"][3] == "site"
                and all(
                    report["turns"][i]["steps"].count("recheck_directory_link") == 2 for i in (1, 3)
                ),
                "missing_path_recheck",
            )
            report["route_rechecked"] = True
        if change in ("entry", "repeat", "replan"):
            metric = "Fastest" if replan else "Typical"
            _expect(
                result["plan"]["shortlist"][3] == ("site" if change == "entry" else "page")
                and result["plan"]["shortlist"][0] in next_prompt,
                "preference_changed",
            )
            report.update(
                metric=metric,
                previous=[r.fields[0][1] for r in before],
                current=[r.fields[0][1] for r in after],
            )
        report.update(
            _check_files(
                published / _FOLDER, result, after, metric="Fastest" if replan else "Typical"
            )
        )
        report.update(phase="verified", passed=True)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("--model", required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument(
        "--change",
        choices=("winner", "outside", "entry", "repeat", "replan", *_RATIOS),
        required=True,
    )
    parser.add_argument("--client", choices=("os", "ai"), required=True)
    parser.add_argument("--width", type=int, default=390)
    args = parser.parse_args()
    if not 1024 <= args.port <= 65535 or not 360 <= args.width <= 1920:
        parser.error("invalid loopback port or viewport")
    root = args.output.resolve()
    root.mkdir(parents=True, exist_ok=False)
    report: dict[str, Any] = {
        "suite": "echo.review-refresh.v1",
        "change": args.change,
        "passed": False,
        "web": "offline",
        "model": args.model,
    }
    start = time.monotonic()
    try:
        with (
            isolated_home(),
            client_profile("project"),
            browser_client(args.client),
            httpx.Client(trust_env=False, timeout=115, follow_redirects=False) as http,
        ):
            planner = ResearchPlanner(
                OpenAIModelRouter(
                    base_url=f"http://127.0.0.1:{args.port}/v1",
                    default_model=args.model,
                    api_key=os.environ.get("ECHO_TRIAL_LOCAL_KEY") or "local",
                    timeout_seconds=115,
                    client=http,
                ),
                args.model,
            )
            exercise(root, planner, args.change, args.client, args.width, report)
    finally:
        report["duration_ms"] = round((time.monotonic() - start) * 1000)
        with (root / "review.json").open("x", encoding="utf-8") as out:
            json.dump(report, out, indent=2, ensure_ascii=False)


if __name__ == "__main__":
    main()
