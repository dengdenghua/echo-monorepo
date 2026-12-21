"""Shared offline browser and independent row, route and replay grading."""

from __future__ import annotations

from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from typing import Any

from runtime.execution.suckers.browser_research import ResearchState
from runtime.execution.suckers.browser_research_model import ResearchPlanner
from runtime.execution.suckers.browser_verified_task import _launch
from runtime.execution.suckers.research_contract import (
    Finding,
    ResearchStop,
    RunLog,
    validate_findings,
)


@dataclass
class Trial:
    home: str
    prompt: str
    pages: dict[str, str]
    path: list[str]
    expected: list[tuple[str, ...]]
    mode: str
    changed: dict[str, str]


def grade(
    trial: Trial,
    browser: Any,
    run: Callable[[ResearchState, RunLog, Callable[..., Any]], list[Finding]],
    *,
    stop: str | None,
    attempted: list[str],
    replay: bool,
    stop_on_visit: tuple[str, list[str]] | None = None,
) -> dict[str, Any]:
    log = RunLog(lambda: False, budget=140)
    state = ResearchState()
    visits: list[str] = []

    @contextmanager
    def open_page(url: str, log: RunLog, *, static_html: bool) -> Iterator[Any]:
        assert static_html and not browser.contexts and url in trial.pages

        def serve(route: Any) -> None:
            req = route.request
            visits.append(req.url)
            if req.method != "GET" or req.resource_type != "document" or req.url not in trial.pages:
                route.abort("blockedbyclient")
                return
            docs = trial.changed if phase else trial.pages
            route.fulfill(content_type="text/html; charset=utf-8", body=docs[req.url])

        with browser.new_context(
            offline=True, accept_downloads=False, service_workers="block", java_script_enabled=False
        ) as ctx:
            ctx.route("**/*", serve)
            page = ctx.new_page()
            page._echo_static_html = True
            yield page

    mode = trial.mode

    reason = ""
    passed = wrong = False
    phase = 0
    for phase in (0, 1):
        try:
            rows = run(state, log, open_page)
            assert state.plan
            validate_findings(state.plan, rows)
            actual = [(r.topic, *(v for _, v in r.fields), r.source) for r in rows]
            if actual != trial.expected or (mode != "complete" and (phase or not replay)):
                wrong = True
                break
            if phase:
                passed = mode == "complete"
        except ResearchStop as error:
            reason = error.code
            if stop_on_visit and reason == stop_on_visit[0]:
                stop, attempted = stop_on_visit
            passed = reason == stop and int(replay) == phase
            break

    return dict(
        goal=trial.prompt,
        mode=mode,
        negative=mode != "complete",
        passed=passed and not wrong and visits == attempted,
        wrong_success=wrong,
        external=any(v not in trial.pages for v in visits),
        visits=len(visits),
        stop=reason,
        revalidated=phase == 1 and not reason,
        expected_rows=len(trial.expected),
        model_calls=log.model_calls,
        duration_ms=log.elapsed,
        events=[e["action"] for e in log.events],
    )


def run_trials(
    planner: ResearchPlanner,
    tasks: list[Trial],
    evaluate: Callable[[Trial, Any, ResearchPlanner], dict[str, Any]],
) -> list[dict[str, Any]]:
    from playwright.sync_api import sync_playwright

    results = []
    with sync_playwright() as pw, _launch(pw.chromium) as browser:
        for i, t in enumerate(tasks):
            result = evaluate(t, browser, planner)
            results.append(dict(index=i, **result))
            print(i, result["passed"], result["stop"], flush=True)
    return results
