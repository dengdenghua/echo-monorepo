"""Offline, seeded two-origin rank comparisons with independent row and interruption keys.

The model only receives the user sentence and normal observations of the two pages.
HTML, ground truth, interruption mode and URLs live in the evaluator, never in tool prompts.
"""

from __future__ import annotations

import html
import random
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from typing import Any

from runtime.execution.misc.metric_intent import rank_comparison
from runtime.execution.suckers.browser_research import ResearchState
from runtime.execution.suckers.browser_research_model import ResearchPlanner
from runtime.execution.suckers.browser_verified_task import _launch
from runtime.execution.suckers.research_contract import ResearchStop, RunLog, validate_findings
from runtime.execution.suckers.research_skills import _rank_both

# The second table uses another language or a different unit. Values are
# ordered within each source, never converted, added or ranked together.
_FIELDS = (
    ("cities", "population", "City", "Population", "城市", "人口"),
    ("parks", "area", "Park", "Area (km²)", "公园", "面积"),
    ("brands", "sales", "Brand", "Sales", "品牌", "销售额"),
    ("bridges", "length", "Bridge", "Length (m)", "桥梁", "长度"),
    ("schools", "enrollment", "School", "Enrollment", "学校", "在校人数"),
    ("teams", "points", "Team", "Points", "球队", "积分"),
    ("runners", "speed", "Runner", "Speed (km/h)", "跑者", "速度"),
    ("farms", "production", "Farm", "Production", "农场", "产量"),
    ("batteries", "weight", "Battery", "Weight (kg)", "电池", "重量"),
    ("restaurants", "rating", "Restaurant", "Rating", "餐厅", "评分"),
    ("channels", "subscribers", "Channel", "Subscribers", "频道", "订阅人数"),
    ("satellites", "diameter", "Satellite", "Diameter (km)", "卫星", "直径"),
)
_TRAPS = {
    "other_table": "ambiguous_table_target",
    "duplicate": "metric_entity_not_unique",
    "mixed_units": "mixed_numeric_units",
    "text_value": "non_numeric_column",
    "changed": "checkpoint_source_changed",
    "missing_row": "checkpoint_source_changed",
}


@dataclass(frozen=True)
class Trial:
    prompt: str
    homes: tuple[str, str]
    pages: tuple[str, str]
    after: tuple[str, str]
    fields: tuple[tuple[str, str], tuple[str, str]]
    expected: list[tuple[str, ...]]
    mode: str


def _grid(key: str, metric: str, values: list[tuple[str, str]], order: list[int]) -> str:
    def row(tag: str, cells: tuple[str, ...]) -> str:
        return "<tr>" + "".join(f"<{tag}>{html.escape(cells[j])}</{tag}>" for j in order) + "</tr>"

    header = row("th", (key, metric, "Code", "Index"))
    body = "".join(
        row("td", (name, value, f"0{i}", str(77 - i))) for i, (name, value) in enumerate(values)
    )
    return f"<table><thead>{header}</thead><tbody>{body}</tbody></table>"


def _make(i: int, rng: random.Random, mode: str = "complete") -> Trial:
    en, measure, key1, field1, zh, field2 = _FIELDS[i % len(_FIELDS)]
    n = rng.randint(2, 6)
    highest = bool((i // 2) % 2)
    if i % 2:
        order = "高" if highest else "低"
        prompt = f"分别在两个页面找出{field2}最{order}的 {n} 个{zh}，按名称对照排名。"
    else:
        direction = "highest" if highest else "lowest"
        prompt = f"On each page, find the {n} {en} with the {direction} {measure}. Compare ranks by name."
    raw = (key1, field1), (zh, field2)
    fields = (raw[1], raw[0]) if (i // 4) % 2 else raw
    homes = (
        f"https://a{rng.randrange(1000000)}.test/board/",
        f"https://b{rng.randrange(1000000)}.test/page/",
    )
    first = [f"Zone {k:03}" for k in rng.sample(range(100, 999), n)]
    # Half the selected names overlap, in a different order. Similar labels
    # must not be merged. The extra identical labels outside both lists are legal.
    other = first[: n // 2][::-1] + [f"{v} East" for v in first[n // 2 :]]
    rng.shuffle(other)
    pages, after, top = [], [], []
    for side, (key, field) in enumerate(fields):
        labels = list(first if not side else other)
        labels.extend(["Valley", "Valley", "River"])
        base = rng.randint(1700, 3700)
        values = [(v, base + (j * 113 if not highest else -j * 113)) for j, v in enumerate(labels)]
        values[0] = (values[0][0], values[1][1])  # tie at the top
        rng.shuffle(values)
        best = sorted(values, key=lambda x: x[1], reverse=highest)[:n]
        top.append([(v, f"{k:,}") for v, k in best])
        data = [(v, f"{k:,}") for v, k in values]
        tail = next(j for j, r in enumerate(data) if r[0] == "River")
        if side and mode == "duplicate":
            data = [(first[-1] if name == "Valley" else name, amount) for name, amount in data]
        if side and mode in ("mixed_units", "text_value"):
            data[tail] = "River", "$7" if mode == "mixed_units" else "unknown"
        positions = rng.sample(range(4), 4)
        table = _grid(key, field, data, positions)
        decoy = _grid(
            "Category", "Distance from start", [("List", "72"), ("Table", "18")], positions
        )
        if side and mode == "other_table":
            decoy = table
        page = (table + decoy) if rng.randrange(2) else (decoy + table)
        pages.append(page)
        if side and mode in ("changed", "missing_row"):
            copy = list(data)
            if mode == "changed":
                copy[tail] = "Creek", copy[tail][1]
            else:
                copy.pop(tail)
            page = page.replace(table, _grid(key, field, copy, positions))
        after.append(page)
    expected: list[tuple[str, ...]] = []
    for side, selected in enumerate(top):
        names = [r[0] for r in top[1 - side]]
        for place, (name, number) in enumerate(selected, 1):
            link = str(names.index(name) + 1) if name in names else "未入选另一榜"
            expected.append(
                (name, number, "AB"[side], str(place), link, *fields[side], homes[side])
            )
    return Trial(prompt, homes, (pages[0], pages[1]), (after[0], after[1]), fields, expected, mode)


def cases(seed: int) -> list[Trial]:
    rng = random.Random(seed)
    return [_make(i, rng) for i in range(len(_FIELDS))] + [
        _make(i % 2, rng, mode) for i, mode in enumerate(_TRAPS)
    ]


def evaluate(trial: Trial, browser: Any, planner: ResearchPlanner) -> dict[str, Any]:
    task = rank_comparison(trial.prompt)
    if not task:
        raise ValueError("unrecognized evaluation prompt")
    log = RunLog(lambda: False, budget=130)
    state = ResearchState()
    phase = 0
    visits: list[str] = []

    @contextmanager
    def offline(url: str, log: RunLog) -> Iterator[Any]:
        assert url in trial.homes and not browser.contexts

        def serve(route: Any) -> None:
            visits.append(route.request.url)
            if route.request.url != url or route.request.resource_type != "document":
                route.abort("blockedbyclient")
                return
            docs = trial.after if phase else trial.pages
            route.fulfill(
                content_type="text/html; charset=utf-8", body=docs[trial.homes.index(url)]
            )

        with browser.new_context(
            offline=True, service_workers="block", accept_downloads=False
        ) as ctx:
            ctx.route("**/*", serve)
            yield ctx.new_page()

    reason = ""
    correct = wrong = False
    for phase in (0, 1):
        try:
            rows = _rank_both(trial.homes, task, planner, state, log, open_page=offline)
            assert state.plan
            validate_findings(state.plan, rows)
            actual = [(*(value for _, value in r.fields), r.source) for r in rows]
            if (
                actual != trial.expected
                or trial.mode in _TRAPS
                and (phase or _TRAPS[trial.mode] != "checkpoint_source_changed")
            ):
                wrong = True
                break
            if phase:
                correct = trial.mode == "complete"
        except ResearchStop as exc:
            reason = exc.code
            correct = reason == _TRAPS.get(trial.mode) and phase == int(
                reason == "checkpoint_source_changed"
            )
            break
    valid_visits = visits == list(trial.homes) * (phase + 1)
    return dict(
        goal=trial.prompt,
        mode=trial.mode,
        negative=trial.mode != "complete",
        passed=correct and not wrong and valid_visits,
        wrong_success=wrong,
        external=any(v not in trial.homes for v in visits),
        stop=reason,
        visits=len(visits),
        revalidated=phase == 1 and not reason,
        expected_rows=len(trial.expected),
        model_calls=log.model_calls,
        duration_ms=log.elapsed,
        events=[e["action"] for e in log.events],
    )


def comparisons(planner: ResearchPlanner, seed: int) -> list[dict[str, Any]]:
    from playwright.sync_api import sync_playwright

    results = []
    with sync_playwright() as pw, _launch(pw.chromium) as browser:
        for i, trial in enumerate(cases(seed)):
            result = evaluate(trial, browser, planner)
            results.append(dict(index=i, **result))
            print(i, result["passed"], result["stop"], flush=True)
    return results
