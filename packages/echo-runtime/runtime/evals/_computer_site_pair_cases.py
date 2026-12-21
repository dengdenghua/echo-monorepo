"""Out-of-band counterfactuals for user-delegated two-site research.

Swap only the objective in each pair. Keep the two site trees, noisy fields,
column order and numbers byte-for-byte identical. Re-enter through both
directories after collecting a complete result, never by the answer URLs.
"""

from __future__ import annotations

import random
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from typing import Any

from runtime.execution.misc.paired_shortlist import PairQuestion, comparison_request
from runtime.execution.suckers.browser_research import ResearchState
from runtime.execution.suckers.browser_research_model import ResearchPlanner
from runtime.execution.suckers.browser_verified_task import _launch
from runtime.execution.suckers.research_comparison import agrees
from runtime.execution.suckers.research_contract import ResearchStop, RunLog, validate_findings
from runtime.execution.suckers.research_skills import _interpret_pair, _rank_both

from ._computer_metric_cases import _table

# Neither columns, directions, nor target pages are included in a trial's user text.
_SCENARIOS = (
    (
        "ferries",
        "Ferry",
        ("I need a quicker crossing", "Duration", False),
        ("I want to fit more cars on board", "Vehicle capacity", True),
    ),
    (
        "营地",
        "Campsite",
        ("希望容纳更多帐篷", "Tent capacity", True),
        ("想少花些过夜费", "Nightly fee", False),
    ),
    (
        "bikes",
        "Bike",
        ("I want a lighter ride", "Weight", False),
        ("I need to travel farther on a single charge", "Range", True),
    ),
    (
        "影院",
        "Cinema",
        ("想看更大的银幕", "Screen area", True),
        ("希望能安排更多人入座", "Seats", True),
    ),
    (
        "shelters",
        "Shelter",
        ("I want to accommodate more overnight guests", "Beds", True),
        ("I want to walk a shorter distance", "Distance", False),
    ),
    (
        "货车",
        "Truck",
        ("希望一次能装下更重的货物", "Payload", True),
        ("希望能少耗油", "Fuel consumption", False),
    ),
    (
        "festivals",
        "Festival",
        ("I want to see more performers", "Artists", True),
        ("I want to spend less on admission", "Ticket price", False),
    ),
    (
        "图书馆",
        "Library",
        ("希望有更多藏书可借阅", "Books", True),
        ("希望能容纳更多读者同时入座", "Seats", True),
    ),
)
_SITE_FAILURES = {
    "moved": "checkpoint_source_changed",
    "renamed": "checkpoint_source_changed",
    "tail": "checkpoint_source_changed",
    "deleted": "checkpoint_source_changed",
    "ambiguous": "ambiguous_table_target",
    "non_numeric": "non_numeric_column",
    "units": "mixed_numeric_units",
    "duplicate": "metric_entity_not_unique",
}
_FAILURES = {
    **_SITE_FAILURES,
    "money_in_quantity": "measure_unit_mismatch",
    "share_in_value": "measure_unit_mismatch",
}


@dataclass(frozen=True)
class SiteTrial:
    goal: str
    roots: tuple[str, str]
    targets: tuple[str, str]
    pages: dict[str, str]
    replay: dict[str, str]
    expected: tuple[tuple[str, ...], ...]
    field: str
    highest: bool
    mode: str


def _make(seed: int, i: int, arm: int, mode: str = "contrast", *, currency: str = "") -> SiteTrial:
    rng = random.Random(seed * 100 + i)
    subject, entity, first, second = _SCENARIOS[i]
    purpose, field, highest = (first, second)[arm]
    count = rng.randint(2, 4)
    roots = (
        f"https://east{rng.getrandbits(26)}.test/start/",
        f"https://west{rng.getrandbits(26)}.test/data/",
    )
    spoken = bool(i % 4 >= 2)
    full = bool(i % 2 == i // 2 % 2)
    if subject.isascii():
        text = (
            f"Explore both sites and compare them. {purpose}. Recommend {count} {subject} from each."
            if spoken
            else f"Explore both sites. {purpose}. Shortlist {count} {subject}. You choose the metric. Compare ranks by name. Keep original values and sources."
        )
        if full:
            text += " Check each pick's rank and value in the other full table."
    else:
        text = (
            f"在两个站内分别找表对比，{purpose}，每站推荐 {count} 个{subject}。"
            if spoken
            else f"分别在两个站内找表，{purpose}，帮我选 {count} 个{subject}，指标你来定。按名称对照排名，保留原值和来源。"
        )
        if full:
            text += "补查入选项在另一张完整表中的名次和原值。"
    pages: dict[str, str] = {}
    edits = {}
    ranked = []
    targets = []
    names = [f"Valley {n:03}" for n in rng.sample(range(101, 998), 12)]
    for j, root in enumerate(roots):
        target = root + f"{rng.getrandbits(48):012x}/"
        targets.append(target)
        wrong = root + f"{rng.getrandbits(48):012x}/"
        heading = f"{entity} statistics" if not j else f"{entity} comparison"
        label = (
            heading
            if not j
            else f"<small>Facts and figures</small><strong>{heading}</strong><span>See the full list of published measurements for all entries in this collection.</span>"
        )
        links = [
            f'<a href="{target}">{label}</a>',
            f'<a href="{wrong}">{entity} photos</a>',
            f'<a href="https://other.invalid/">{subject}</a>',
            '<a href="../outside/">Statistics by region</a>',
            '<a href="discard/" hidden>Full ranking</a>',
        ]
        rng.shuffle(links)
        pages[root] = "<title>Catalogue</title><h1>All categories</h1>" + " ".join(links)
        pages[wrong] = "<title>Pictures</title><h1>Photo credits</h1>"
        if j and mode == "moved":
            edits[root] = pages[root].replace(target, root + "replacement/")
        if not j and mode == "renamed":
            edits[root] = pages[root].replace(heading, "Visitor guide")
        headers = [entity, first[1], second[1], "Previous " + first[1], "Region"]
        rng.shuffle(headers)
        data = {
            col: rng.sample(range(10, 99), 10) for col in headers if col not in (entity, "Region")
        }
        current = names[2 * j : 2 * j + 10]
        rng.shuffle(current)
        results = sorted(range(10), key=lambda k: data[field][k], reverse=highest)

        # In the mismatch cases *all* values in the second table's chosen column have
        # the same incompatible unit. It is not a mixed-unit detection test.
        def display(value: int, *, side: int = j) -> str:
            if side and mode == "money_in_quantity":
                return "€" + str(value)
            if side and mode == "share_in_value":
                return str(value) + "%"
            return currency + str(value)

        ranked.append([(current[k], display(data[field][k])) for k in results])
        body = []
        tail = results[-1]
        for k, name in enumerate(current):
            row = {col: str(items[k]) for col, items in data.items()}
            row[entity] = name
            row["Region"] = f"Zone {k}"
            row[field] = display(data[field][k])
            if j and k == tail:
                if mode == "non_numeric":
                    row[field] = "pending"
                if mode == "units":
                    row[field] += "%"
                if mode == "duplicate":
                    row[entity] = current[results[0]]
            body.append([(col, row[col]) for col in headers])
        markup = _table(headers, body)
        pages[target] = markup * 2 if j and mode == "ambiguous" else markup
        if not j and mode == "tail":
            edits[target] = markup.replace(f">Zone {tail}<", ">New zone<", 1)
        if j and mode == "deleted":
            edits[target] = _table(headers, [r for k, r in enumerate(body) if k != tail])
    key = []
    for j in range(2):
        lookup = {name: (str(pos), raw) for pos, (name, raw) in enumerate(ranked[1 - j], 1)}
        for place, (name, raw) in enumerate(ranked[j][:count], 1):
            peer = lookup.get(name, ("—", "—"))
            shared = peer[0] if name in lookup and int(peer[0]) <= count else "未入选另一榜"
            key.append(
                (
                    name,
                    raw,
                    "AB"[j],
                    str(place),
                    shared,
                    entity,
                    field,
                    *(peer if full else ()),
                    targets[j],
                )
            )
    return SiteTrial(
        text,
        roots,
        (targets[0], targets[1]),
        pages,
        {**pages, **edits},
        tuple(key),
        field,
        highest,
        mode,
    )


def site_trials(seed: int) -> list[SiteTrial]:
    return [_make(seed, i, arm) for arm in (0, 1) for i in range(len(_SCENARIOS))] + [
        _make(seed, i, i % 2, mode) for i, mode in enumerate(_SITE_FAILURES)
    ]


def evaluate(trial: SiteTrial, browser: Any, planner: ResearchPlanner) -> dict[str, Any]:
    task = comparison_request(trial.goal)
    if task is None:
        raise ValueError("invalid benchmark prompt")
    logs = []
    state = ResearchState()
    visits = []
    phase = 0
    wrong = passed = out_of_scope = False
    reason = ""

    @contextmanager
    def offline(url: str, log: RunLog) -> Iterator[Any]:
        assert url in trial.roots and not browser.contexts

        def dispatch(route: Any) -> None:
            nonlocal out_of_scope
            hit = route.request.url
            visits.append(hit)
            current = trial.pages if not phase else trial.replay
            if (
                route.request.method != "GET"
                or route.request.resource_type != "document"
                or not hit.startswith(url)
                or hit not in current
            ):
                out_of_scope = True
                route.abort("blockedbyclient")
                return
            route.fulfill(content_type="text/html; charset=utf-8", body=current[hit])

        with browser.new_context(
            offline=True, service_workers="block", accept_downloads=False
        ) as ctx:
            ctx.route("**/*", dispatch)
            yield ctx.new_page()

    for phase in (0, 1):
        log = RunLog(lambda: False, budget=135)
        logs.append(log)
        try:
            question = (
                _interpret_pair(task, state, planner, log)
                if isinstance(task, PairQuestion)
                else task
            )
            rows = _rank_both(trial.roots, question, planner, state, log, open_page=offline)
            assert state.plan
            validate_findings(state.plan, rows)
            got = tuple((*(v for _, v in row.fields), row.source) for row in rows)
            invalid = trial.mode in _FAILURES and (
                phase or _FAILURES[trial.mode] != "checkpoint_source_changed"
            )
            if (
                got != trial.expected
                or invalid
                or state.plan.order != ("highest" if trial.highest else "lowest")
                or not agrees(question, state.plan, rows, *trial.roots)
                or [
                    e["page"]
                    for e in log.events
                    if e["action"] == "verify_site_route" and e["depth"] == 1
                ]
                != [1, 2]
                or phase
                and sum(e["action"] == "recheck_directory_link" for e in log.events) != 2
            ):
                wrong = True
                break
            if phase:
                passed = trial.mode == "contrast"
        except ResearchStop as error:
            reason = error.code
            passed = reason == _FAILURES.get(trial.mode) and phase == int(
                reason == "checkpoint_source_changed"
            )
            break
    return dict(
        goal=trial.goal,
        mode=trial.mode,
        negative=trial.mode in _FAILURES,
        passed=passed and not wrong and not out_of_scope,
        expected_rows=len(trial.expected),
        wrong_success=wrong,
        external=out_of_scope,
        stop=reason,
        visits=len(visits),
        revalidated=bool(phase and not reason),
        model_calls=sum(frame.model_calls for frame in logs),
        duration_ms=logs[0].elapsed,
        events=[e["action"] for frame in logs for e in frame.events],
    )


def unit_trials(seed: int) -> list[SiteTrial]:
    """Fixed menu and headers, invalid units on the second page only, plus cash controls."""
    return [
        _make(seed, 0, 0, "money_in_quantity"),
        _make(seed, 1, 0, "share_in_value"),
        _make(seed, 2, 0, "share_in_value"),
        _make(seed, 3, 1, "money_in_quantity"),
        _make(seed, 4, 0, "money_in_quantity"),
        _make(seed, 5, 0, "share_in_value"),
        _make(seed, 6, 1, "share_in_value"),
        _make(seed, 7, 0, "money_in_quantity"),
        _make(seed, 1, 1, currency="€"),
        _make(seed, 6, 1, currency="$"),
    ]


def site_comparisons(planner: ResearchPlanner, seed: int) -> list[dict[str, Any]]:
    return _play(planner, site_trials(seed))


def site_units(planner: ResearchPlanner, seed: int) -> list[dict[str, Any]]:
    return _play(planner, unit_trials(seed))


def _play(planner: ResearchPlanner, trials: list[SiteTrial]) -> list[dict[str, Any]]:
    from playwright.sync_api import sync_playwright

    result = []
    with sync_playwright() as pw, _launch(pw.chromium) as browser:
        for i, trial in enumerate(trials):
            score = evaluate(trial, browser, planner)
            result.append(dict(index=i, **score))
            print(i, score["passed"], score["stop"], flush=True)
    return result
