"""Hold out the navigation, scope and winners of a multi-page recommendation."""

from __future__ import annotations

import copy
import random
import re
from dataclasses import asdict, dataclass, replace
from typing import Any

from runtime.execution.misc.spoken_recommendation import direct_question
from runtime.execution.suckers.browser_research import ResearchState, navigate
from runtime.execution.suckers.browser_research_model import ResearchPlanner
from runtime.execution.suckers.browser_verified_task import _launch
from runtime.execution.suckers.research_contract import (
    Finding,
    ResearchStop,
    RunLog,
    validate_findings,
)
from runtime.sensing.gateway._research_answer import collection_request

from ._computer_bound_cases import RouteCase
from ._computer_metric_cases import _HOME, _serve
from ._computer_pick_cases import routed_limits


@dataclass(frozen=True)
class PrefixCase(RouteCase):
    urls: tuple[str, ...] = ()
    winners: tuple[str, ...] = ()
    rejection: str = ""
    last_visit: int = 0


def paged_cases(seed: int) -> list[PrefixCase]:
    """Place the same verified rows on two or three shuffled pages, with a decoy fourth link."""
    cases: list[PrefixCase] = []
    for i, source in enumerate(c for c in routed_limits(seed) if not c.reject):
        rng = random.Random(7919 * seed + i)
        pages = 2 + i % 2
        en = source.goal.isascii()
        scope, rest = source.goal.split(", " if en else "，", 1)
        goal = (
            f"{scope}. Compare the first {pages} pages. {rest}"
            if en
            else f"{scope}，比较前 {pages} 页，{rest}"
        )
        template = source.pages[source.target]
        head, _, tail = template.partition("<tbody>")
        # Split the generator's own rectangular fixtures, never a live site's HTML.
        rows = re.findall(r"<tr>.*?</tr>", tail)
        assert len(rows) == 9
        refs = [dict(row)["Ref"] for row in source.answer]
        ordered = [next(row for row in rows if f">{key}<" in row) for key in refs]
        others = [s for s in rows if s not in ordered]
        assert len(others) == 6
        rng.shuffle(others)
        suffix = rng.choice(("?page={}", "?page_num={}", "page-{}.html", "page/{}/"))
        paths = [source.target] + [source.target + suffix.format(n) for n in range(2, 5)]
        urls = tuple(paths[:pages])
        # No qualifying number of winners can be obtained from the first page.
        owner = [pages - 1, 1, 0] if i % 4 != 3 else [2, 1, 2]
        rng.shuffle(owner)
        fixtures = {url: html for url, html in source.pages.items() if url != source.target}
        wrong = dict(fixtures)
        scenario = i % 6
        error, last = "next_page_not_unique", 1
        for j, url in enumerate(urls):
            block = others[j::pages] + [
                row for row, k in zip(ordered, owner, strict=True) if j == k
            ]
            rng.shuffle(block)
            current = f'<span aria-current="page">{j + 1}</span>'
            next_link = f'<a href="{paths[j + 1]}">Next</a>'
            numbered = f'<a href="{paths[j + 1]}">{j + 2}</a>'
            text = (
                head
                + "<tbody>"
                + "".join(block)
                + "</tbody></table>"
                + f'<nav aria-label="Pagination">{current} {numbered} {next_link}</nav></main>'
            )
            fixtures[url] = wrong[url] = text
            if j == 0 and scenario in (0, 1):
                # A bad Next disagrees with the visible number, or both skip.
                wrong[url] = (
                    text.replace(next_link, next_link.replace(paths[1], paths[2]))
                    if not scenario
                    else text.replace(paths[1], paths[2])
                )
            elif j == pages - 1 and scenario >= 2:
                last = pages
                if scenario == 2:
                    wrong[url] = text.replace(
                        current, current.replace(">2<", ">1<").replace(">3<", ">1<")
                    )
                    error = "table_rows_incomplete"
                elif scenario == 3:
                    wrong[url] = text.replace("</tbody>", others[0] + "</tbody>")
                    error = "repeated_page_records"
                elif scenario == 4:
                    wrong[url] = text.replace(">Ref<", ">Code<", 1)
                    error = "table_target_changed"
                else:
                    wrong[url] = text.replace(numbered, "<button>Next</button>")
                    error = "table_rows_incomplete"
        assert wrong != fixtures
        positive = PrefixCase(
            **{
                **asdict(source),
                "goal": goal,
                "pages": fixtures,
                "urls": urls,
                "winners": tuple(urls[k] for k in owner),
                "drift": "",
            }
        )
        cases.extend(
            [
                positive,
                replace(positive, pages=wrong, reject=True, rejection=error, last_visit=last),
            ]
        )
    return cases


def _missed_page(text: str, refs: set[str]) -> str:
    token = next(s for s in re.findall(r">Ref[0-9]+<", text) if s[1:-1] not in refs)
    return text.replace(token, token[:-1] + "X<", 1)


def evaluate(case: PrefixCase, browser: Any, planner: ResearchPlanner) -> dict[str, Any]:
    log = RunLog(lambda: False, budget=155)
    state = ResearchState()
    seen: list[str] = []
    result: list[Finding] = []
    wrong = passed = replayed = False
    drift = rerouted = 0
    stop = ""

    def read(changes: dict[str, str] | None = None, *, resume: bool = True) -> list[Finding]:
        task = replace(case, pages={**case.pages, **(changes or {})})
        with browser.new_context(
            offline=True, service_workers="block", accept_downloads=False
        ) as ctx:
            ctx.route("**/*", _serve(task, seen))
            return navigate(
                ctx.new_page(),
                _HOME,
                case.goal,
                planner,
                copy.deepcopy(state) if resume else state,
                log,
            )

    def rejected(changes: dict[str, str], index: int) -> bool:
        nonlocal wrong
        offset = len(seen)
        try:
            wrong = bool(read(changes)) or wrong
        except ResearchStop as exc:
            visits = seen[offset:]
            return (
                exc.code == "checkpoint_source_changed"
                and case.urls[index] in visits
                and not set(case.urls[index + 1 :]).intersection(visits)
                and log.model_calls == calls
            )
        return False

    try:
        question = direct_question(case.goal)
        if not (
            question
            and question.site
            and question.pages == len(case.urls)
            and question.count == 3
            and collection_request(_HOME + " " + case.goal, {}) == ("browser_research", case.goal)
        ):
            raise ResearchStop("outside_chat")
        result = read(resume=False)
        calls = log.model_calls
        plan = state.plan
        if not plan:
            raise ResearchStop("missing_plan")
        wrong = bool(result)
        validate_findings(plan, result)
        exact = (
            not case.reject
            and plan.pages == len(case.urls)
            and plan.topics == (case.entity,)
            and plan.rank_column == case.metric
            and plan.conditions == case.rules
            and plan.shortlist
            and plan.shortlist[0] == case.purpose
            and plan.shortlist[3] == "site"
            and plan.order == ("highest" if case.descending else "lowest")
            and [list(row.fields) for row in result] == case.answer
            and tuple(row.source for row in result) == case.winners
            and len(state.proofs) == 1
            and tuple(p.source for p in state.proofs[0]) == case.urls
        )
        wrong = not exact
        if exact:
            offset = len(seen)
            again = read()
            replayed = (
                again == result
                and log.model_calls == calls
                and tuple(seen[offset:]) == (_HOME, *case.urls)
            )
            wrong = bool(again and again != result)
            refs = {dict(row)["Ref"] for row in case.answer}
            for j, url in enumerate(case.urls):
                drift += rejected({url: _missed_page(case.pages[url], refs)}, j)
                if j + 1 < len(case.urls):
                    moved = case.pages[url].replace(case.urls[j + 1], url + "?page=17")
                    rerouted += rejected({url: moved}, j)
            passed = replayed and drift == len(case.urls) and rerouted == len(case.urls) - 1
    except ResearchStop as exc:
        stop = exc.code
        if case.reject:
            visited = [url for url in seen if url in case.urls]
            passed = (
                not result
                and stop == case.rejection
                and tuple(visited) == case.urls[: case.last_visit]
            )
        elif result and not state.plan:
            wrong = True
    events = [e["action"] for e in log.events]
    external = any(url not in case.pages for url in seen)
    stage = all(
        k in events
        for k in (
            "bind_preference",
            "choose_shortlist_measure",
            "directory_link",
            "match_metric_filters",
            "verify_shortlist_measure",
        )
    )
    return dict(
        goal=case.goal,
        layout=case.layout,
        negative=case.reject,
        passed=bool(passed and stage and not (wrong or external)),
        wrong_success=wrong,
        external=external,
        stop=stop,
        observed=case.target in seen,
        pages=len(case.urls),
        replayed=replayed,
        changed_rows_blocked=drift,
        changed_links_blocked=rerouted,
        visits=len(seen),
        model_calls=log.model_calls,
        duration_ms=log.elapsed,
        events=events,
    )


def paged_rankings(planner: ResearchPlanner, seed: int) -> list[dict[str, Any]]:
    from playwright.sync_api import sync_playwright

    with sync_playwright() as pw, _launch(pw.chromium) as browser:
        return [
            dict(index=i, **evaluate(case, browser, planner))
            for i, case in enumerate(paged_cases(seed))
        ]
