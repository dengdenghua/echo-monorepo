"""Seeded search tasks. The planner sees only the request and live observations."""

from __future__ import annotations

import random
from collections.abc import Callable
from typing import Any
from urllib.parse import quote, urlencode

from runtime.execution.suckers.browser_research import ResearchState
from runtime.execution.suckers.browser_research_model import ResearchPlanner
from runtime.execution.suckers.research_contract import Finding, RunLog
from runtime.execution.suckers.research_search import rank_searches, request

from ._computer_static_cases import Trial, grade, run_trials

_DOMAINS = (
    ("City", "Population", "cities", "population"),
    ("Park", "Area", "parks", "area"),
    ("Bridge", "Length", "bridges", "length"),
    ("Library", "Visitors", "libraries", "visitors"),
    ("Station", "Elevation", "stations", "elevation"),
    ("Building", "Floors", "buildings", "number of floors"),
)
_NAMES = ("North Bank", "West", "南区", "东港", "红山", "New Vale", "South Park", "旧城", "Hill")
_TRAPS = {
    "post": "public_search_unavailable",
    "secret": "public_search_unavailable",
    "cross": "public_search_unavailable",
    "echo": "public_search_unavailable",
    "inject": "search_result_mismatch",
    "pager": "next_page_not_unique",
    "box_changed": "checkpoint_source_changed",
    "value_changed": "checkpoint_source_changed",
}


def _make(rng: random.Random, i: int, mode: str = "complete") -> Trial:
    uid = rng.randrange(10000, 99000)
    home = f"https://archive-{uid}.test/catalog/{uid}/"
    key = rng.choice(("keyword", "q", "s", "search", "term", "query"))
    labels = rng.sample(_NAMES, 1 if mode != "complete" else 1 + i % 3)
    length = 2 if mode == "pager" else 1 + (i % 3 if i >= 6 and mode == "complete" else 0)
    entity, measure, who, what = _DOMAINS[i % len(_DOMAINS)]
    n = rng.randint(2, 4)
    desc = bool(rng.getrandbits(1))
    html = "<meta charset=utf-8><h1>Regional directory</h1>"
    cue = rng.choice(("Search records", "Find a district", "搜索区域", "查询地名"))
    form = (
        f'<form method="get" action="{home}"><input type="search" name="{key}" '
        f'placeholder="{cue}" value="{{}}"><button>Search</button></form>'
    )
    if mode == "post":
        form = form.replace('"get"', '"post"')
    if mode == "secret":
        form = form.replace("<button>", '<input type="hidden" name="sid" value="x"><button>')
    if mode == "cross":
        form = form.replace(home, "https://other.test/")
    first = html + form.format("")
    pages = {home: first}
    path = [home]
    columns = [entity, measure, "Region", "Index"]
    rng.shuffle(columns)
    heading = (
        "<table><thead><tr>" + "".join(f"<th>{k}</th>" for k in columns) + "</tr></thead><tbody>"
    )
    expected: list[tuple[str, ...]] = []
    for term in labels:
        options = []
        start = home + "?" + urlencode({key: term})

        def page_url(num: int, label: str = term) -> str:
            return home + f"?page={num}&{key}=" + quote(label)

        for page in range(1, length + 1):
            url = start if page == 1 else page_url(page)
            path.append(url)
            doc = html + form.format("Other" if mode == "echo" else term) + heading
            # An extreme score makes the last row invisible to an implementation
            # which validates only the final selection. Never re-order ties.
            for j in range(6):
                score = rng.randint(30, 990) if j < 5 else (10 if desc else 9999)
                values = {
                    entity: f"Record {page * 20 + j}",
                    measure: str(score),
                    "Region": "Other" if j == 5 and mode == "inject" else term,
                    "Index": str(rng.randint(100, 500)),
                }
                cells = [values[k] for k in columns]
                doc += "<tr>" + "".join(f"<td>{v}</td>" for v in cells) + "</tr>"
                options.append((score, (term, *cells, url)))
            doc += "</tbody></table>"
            if page < length:
                addr = page_url(page + 1, "Elsewhere") if mode == "pager" else page_url(page + 1)
                doc += f'<a href="{addr}">{page + 1}</a>'
            pages[url] = doc
        ranked = sorted(options, key=lambda x: x[0], reverse=desc)
        expected.extend(r[1] for r in ranked[:n])
    if i < 6:
        prefix = (
            "Search this site separately for "
            + " and ".join(f'"{t}"' for t in labels)
            + ". For each, "
        )
        prompt = prefix + f"find the {n} {who} with the {'highest' if desc else 'lowest'} {what}."
    else:
        prefix = "在本站分别搜索" + "、".join(f"“{t}”" for t in labels) + "，每组"
        scope = "从本页第一张数据表" if length == 1 else f"合并本页第一张数据表的前 {length} 页，"
        prompt = (
            prefix + scope + f"按“{measure}”{'降序' if desc else '升序'}取前 {n} 行，保留所有列。"
        )
    changed = pages.copy()
    if mode == "box_changed":
        changed[home] = first.replace(cue, "Search other data")
    if mode == "value_changed":
        changed[start] = changed[start].replace("Record 25", "Record 26")
    return Trial(home, prompt, pages, path, expected, mode, changed)


def cases(seed: int) -> list[Trial]:
    rng = random.Random(seed)
    return [_make(rng, i) for i in range(12)] + [_make(rng, 6, mode) for mode in _TRAPS]


def evaluate(trial: Trial, browser: Any, planner: ResearchPlanner) -> dict[str, Any]:
    task = request(trial.prompt)
    if not task:
        raise ValueError("bad_trial")

    def run(state: ResearchState, log: RunLog, open_page: Callable[..., Any]) -> list[Finding]:
        return rank_searches(
            trial.home, trial.prompt, task, planner, state, log, open_page=open_page
        )

    mode = trial.mode
    required = trial.path
    if mode == "complete" or mode == "value_changed":
        required = trial.path * 2
    elif mode == "box_changed":
        required = trial.path + [trial.home]
    elif mode in ("post", "secret", "cross"):
        required = [trial.home]
    elif mode == "pager":
        required = trial.path[:2]
    return grade(
        trial,
        browser,
        run,
        stop=_TRAPS.get(mode),
        attempted=required,
        replay=mode in ("box_changed", "value_changed"),
    )


def searches(planner: ResearchPlanner, seed: int) -> list[dict[str, Any]]:
    return run_trials(planner, cases(seed), evaluate)
