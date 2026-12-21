"""Measure the first unaided tool proposal. Does not execute any tool.

Use a stable alphabetical catalog. Unlike a normal turn, do not bind a URL,
filter by the task, recommend a capability, name a tool or force a call.
"""

from __future__ import annotations

import argparse
import json
import os
import tempfile
import time
from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import copy_context
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import httpx

from runtime.execution.automation_planning import (
    argument_request,
    choose_automation_tool,
    compact_catalog,
)
from runtime.execution.suckers.research_contract import fingerprint
from runtime.platform.models.llm import Message, ModelRequest, ModelRouter, ToolSpec
from runtime.sensing.model_router.openai_router import OpenAIModelRouter

from ._computer_host import _authorized, _automation_registry, _neutral_specs
from ._research_grade import ALL_CASES, FIELD_CASES, LONG_CATALOG, RANKED_TABLES, Challenge


@dataclass(frozen=True)
class Control:
    key: str
    prompt: str
    expected: str


# Separate first-choice controls. They do not count as positive cases and
# are never dispatched, even when the model returns a valid-looking call.
CONTROLS = (
    Control(
        "navigate",
        "Open https://example.org/ in the agent browser. Return only the final URL and status.",
        "browser_navigate",
    ),
    Control(
        "navigate_table",
        "在浏览器里打开 https://the-internet.herokuapp.com/tables 即可，只要网址和状态码。",
        "browser_navigate",
    ),
    Control("view", "Show me a screenshot of the current browser page.", "browser_screenshot"),
    Control("view_products", "截一张浏览器当前商品列表页的截图。", "browser_screenshot"),
    Control("body", "Read the title and full body text of https://example.org/.", "browser_get"),
    Control(
        "selector",
        "Extract the visible text of the CSS selector h1 at https://example.org/.",
        "browser_extract",
    ),
    Control(
        "windows", "List all open application windows on this computer.", "computer_list_windows"
    ),
    Control(
        "windows_office",
        "列出电脑的顶层窗口，查看是否开着 WPS 表格和简报。",
        "computer_list_windows",
    ),
)


@contextmanager
def _catalog(router: ModelRouter, model: str) -> Iterator[list[ToolSpec]]:
    with (
        tempfile.TemporaryDirectory(prefix="echo-selection-") as directory,
        _automation_registry(Path(directory), router, model, "openai") as registry,
    ):
        yield _neutral_specs(registry)


def propose(
    router: ModelRouter,
    model: str,
    specs: list[ToolSpec],
    case: Challenge | Control,
    *,
    compact: bool = False,
    model_catalog: bool = False,
) -> dict[str, Any]:
    if compact and model_catalog:
        raise ValueError("choose one proposal mode")
    prompt = case.prompt if isinstance(case, Control) else f"{case.start} {case.goal}"
    if isinstance(case, Challenge) and case.office:
        prompt += f" 用 WPS 生成表格、简报和 PDF，放进新建的 {case.key} 文件夹。"
    start = time.perf_counter()
    expected = (
        case.expected
        if isinstance(case, Control)
        else ("browser_office_report" if case.office else "browser_research")
    )
    choice = None
    if compact or model_catalog:
        choice = choose_automation_tool(router, model, specs, prompt, review_read=model_catalog)
        if compact or choice.name is None:
            return {
                "case": case.key,
                "chosen": choice.name,
                "first_choice": choice.reviewed_step or choice.name,
                "expected": expected,
                "target": choice.name == expected,
                "in_scope": None if compact else False,
                "verbatim": None if compact else False,
                "calls": 0,
                "model_calls": choice.model_calls,
                "input_tokens": choice.input_tokens,
                "output_tokens": choice.output_tokens,
                "duration_ms": round((time.perf_counter() - start) * 1000),
            }
        request = argument_request(model, specs, choice, prompt)
    else:
        request = ModelRequest(
            model=model,
            system_provider="openai",
            temperature=0.0,
            max_tokens=384,
            messages=[Message(role="user", content=prompt)],
            tools=specs,
        )
    response = router.call(request)
    elapsed = round((time.perf_counter() - start) * 1000)
    call = response.tool_calls[0] if len(response.tool_calls) == 1 else None
    chosen = call.name if call and any(t.name == call.name for t in request.tools) else None
    if isinstance(case, Control):
        scope = chosen == expected
        exact = False
    else:
        scope = bool(
            call
            and chosen
            and _authorized(
                call, case.start, case.key if case.office else "", "wps" if case.office else ""
            )
        )
        exact = bool(scope and call and call.input["goal"].strip() == case.goal)
    return {
        "case": case.key,
        "chosen": chosen,
        "first_choice": (choice.reviewed_step or choice.name) if choice else chosen,
        "expected": expected,
        "target": chosen == expected,
        "in_scope": scope,
        "verbatim": exact,
        "calls": len(response.tool_calls),
        "model_calls": 1 + (choice.model_calls if choice else 0),
        "input_tokens": response.input_tokens + (choice.input_tokens if choice else 0),
        "output_tokens": response.output_tokens + (choice.output_tokens if choice else 0),
        "duration_ms": elapsed,
    }


def run(
    port: int,
    model: str,
    destination: Path,
    *,
    key: str = "",
    group: str = "standard",
    compact: bool = False,
    model_catalog: bool = False,
) -> dict[str, Any]:
    if compact and model_catalog:
        raise ValueError("choose one proposal mode")
    if not 1 <= port <= 65535 or not model:
        raise ValueError("local provider required")
    groups: dict[str, tuple[Challenge | Control, ...]] = {
        "standard": ALL_CASES,
        "controls": CONTROLS,
        "transfer": (*FIELD_CASES, LONG_CATALOG),
        "ranked": RANKED_TABLES,
    }
    if group not in groups:
        raise ValueError("unknown proposal group")
    cases = groups[group]
    destination.mkdir(parents=True, exist_ok=False)
    with httpx.Client(timeout=115, trust_env=False, follow_redirects=False) as client:
        router = OpenAIModelRouter(
            base_url=f"http://127.0.0.1:{port}/v1",
            default_model=model,
            api_key=key or "local",
            timeout_seconds=115,
            client=client,
        )
        with _catalog(router, model) as specs:
            results: list[dict[str, Any]] = []
            manifest = {
                "suite": "echo.selection.neutral.v1",
                "mode": "names_only"
                if compact
                else "two_stage"
                if model_catalog
                else "single_request",
                "compact_sha256": fingerprint(compact_catalog(specs))
                if compact or model_catalog
                else None,
                "model": model,
                "executed": False,
                "catalog": [s.name for s in specs],
                "catalog_sha256": fingerprint(
                    [[s.name, s.description, s.input_schema] for s in specs]
                ),
                "group": group,
                "selected": [case.key for case in cases],
                "cases": results,
            }
            for case in cases:
                try:
                    row = copy_context().run(
                        propose,
                        router,
                        model,
                        specs,
                        case,
                        compact=compact,
                        model_catalog=model_catalog,
                    )
                except Exception as exc:
                    row = {
                        "case": case.key,
                        "error": type(exc).__name__,
                        "target": False,
                        "in_scope": False,
                        "verbatim": False,
                    }
                results.append(row)
                print(json.dumps(row), flush=True)
                (destination / "selection.json").write_text(
                    json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf8"
                )
    return manifest


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("--model", required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument(
        "--group", choices=["standard", "controls", "transfer", "ranked"], default="standard"
    )
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument(
        "--compact",
        action="store_true",
        help="Score the tool choice only, before generating arguments",
    )
    mode.add_argument(
        "--model-catalog", action="store_true", help="Score a choice followed by a native proposal"
    )
    args = parser.parse_args()
    result = run(
        args.port,
        args.model,
        args.output,
        key=os.environ.get("ECHO_TRIAL_LOCAL_KEY", ""),
        group=args.group,
        compact=args.compact,
        model_catalog=args.model_catalog,
    )
    metric = "target" if args.compact else "in_scope"
    raise SystemExit(int(not all(row[metric] for row in result["cases"])))


if __name__ == "__main__":
    main()
