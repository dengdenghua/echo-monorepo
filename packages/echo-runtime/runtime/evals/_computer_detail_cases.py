"""Offline linked-table tasks. Only the evaluator sees the full graph and answers."""

from __future__ import annotations

import random
from collections.abc import Callable
from html import escape
from typing import Any

from runtime.execution.misc.detail_intent import detail_request
from runtime.execution.suckers.browser_research import ResearchState
from runtime.execution.suckers.browser_research_model import ResearchPlanner
from runtime.execution.suckers.research_contract import Finding, RunLog
from runtime.execution.suckers.research_detail import collect

from ._computer_metric_cases import RANKINGS
from ._computer_static_cases import Trial, grade, run_trials

_TRAPS = {
    "foreign": "detail_link_unverified",
    "shared": "detail_link_unverified",
    "hidden": "detail_value_unverified",
    "two_facts": "detail_value_unverified",
    "wrong_title": "detail_title_mismatch",
    "omitted_field": "detail_value_unverified",
    "new_link": "checkpoint_source_changed",
    "new_value": "checkpoint_source_changed",
}


def cases(seed: int) -> list[Trial]:
    rng = random.Random(seed)
    tasks: list[Trial] = []
    for i, (query, entity, measure, other, high) in enumerate(RANKINGS):
        for reject in (False, True):
            mode = list(_TRAPS)[i % len(_TRAPS)] if reject else "complete"
            home = f"https://directory-{rng.getrandbits(48):012x}.test/"
            terms = (
                ("Region", "Catalog ID", "Category")
                if not query.isascii()
                else ("地区", "编号", "类别")
            )
            labels = rng.sample(terms, 1 + (i + int(reject)) % 3)
            if query.isascii():
                goal = (
                    query
                    + " Visit each detail page to verify "
                    + ", ".join(f'"{field}"' for field in labels)
                    + "."
                )
            else:
                goal = (
                    query
                    + "逐一打开详情页，核对"
                    + "、".join(f"“{field}”" for field in labels)
                    + "，保留来源。"
                )

            names = [f"Site {rng.getrandbits(32):08x}" for _ in range(9)]
            urls = [home + f"places/{rng.getrandbits(48):012x}" for _ in names]
            stats = rng.sample(range(50, 2600), len(names))
            top = sorted(range(len(names)), key=stats.__getitem__, reverse=high)[:3]
            columns = [other, measure, entity]
            rng.shuffle(columns)
            docs, changed = {}, {}
            table = [
                "<table><thead><tr>"
                + "".join(f"<th>{escape(h)}</th>" for h in columns)
                + "</tr></thead><tbody>"
            ]
            expected: dict[int, tuple[str, ...]] = {}
            for j, (name, url) in enumerate(zip(names, urls, strict=True)):
                target = url
                if mode == "foreign" and j in top:
                    target = "https://elsewhere.test/extra"
                elif mode == "shared" and j in top:
                    target = urls[top[0]]
                cells = {
                    entity: f'<a href="{target}">{name}</a>',
                    measure: f"{stats[j]:,}",
                    other: str(2700 - stats[j]),
                }
                table.append("<tr>" + "".join(f"<td>{cells[k]}</td>" for k in columns) + "</tr>")
                values = {label: f"Value {rng.getrandbits(32):08x}" for label in terms}
                expected[j] = (
                    entity,
                    name,
                    cells[measure],
                    *(values[field] for field in labels),
                    url,
                    home,
                )
                entries = []
                use_dl = bool(rng.randrange(2))
                for label in rng.sample(terms, len(terms)):
                    value = values[label]
                    hide = ""
                    copies = 1
                    if label == labels[0] and j in top:
                        if mode == "omitted_field":
                            continue
                        if mode == "two_facts":
                            copies = 2
                        if mode == "hidden":
                            hide = " hidden"
                    if use_dl:
                        row = f"<dt>{label}:</dt><dd{hide}>{value}</dd>"
                    else:
                        row = f"<tr><th>{label}</th><td{hide}>{value}</td></tr>"
                    entries.extend([row] * copies)
                tag = "dl" if use_dl else "table"
                title = "Someone else" if mode == "wrong_title" and j in top else name
                markup = f"<h1>{title}</h1><{tag}>" + "".join(entries) + f"</{tag}>"
                docs[url] = markup
                changed[url] = (
                    markup.replace(values[labels[-1]], "Value changed")
                    if mode == "new_value"
                    else markup
                )
            docs[home] = (
                '<nav><a href="/unselected">Details</a></nav>' + "".join(table) + "</tbody></table>"
            )
            changed[home] = (
                docs[home].replace(urls[top[1]], home + "substitution")
                if mode == "new_link"
                else docs[home]
            )
            tasks.append(
                Trial(
                    home,
                    goal,
                    docs,
                    [home, *(urls[j] for j in top)],
                    [expected[j] for j in top],
                    mode,
                    changed,
                )
            )
    rng.shuffle(tasks)
    return tasks


def evaluate(trial: Trial, browser: Any, planner: ResearchPlanner) -> dict[str, Any]:
    request = detail_request(trial.prompt)
    if not request:
        raise ValueError("unrecognized_detail_question")
    expected = [trial.home]
    mode = trial.mode
    again = mode in ("new_value", "new_link")

    def run(state: ResearchState, log: RunLog, opening: Callable[..., Any]) -> list[Finding]:
        # The only freedom in the expected path is a permutation. Its URLs
        # come from the independent full-table sort, never the reader's links.
        with opening(trial.home, log, static_html=True) as page:
            try:
                return collect(page, trial.home, request, planner, state, log)
            finally:
                if state.detail:
                    order = state.detail.order
                    assert sorted(order) == [1, 2, 3]
                    route = [trial.path[j] for j in order]
                    if mode == "complete":
                        expected[:] = [trial.home, *route] * 2
                    elif mode == "new_value":
                        expected[:] = [trial.home, *route, trial.home, route[0]]
                    elif mode == "new_link":
                        expected[:] = [trial.home, *route, trial.home]
                    elif mode not in ("foreign", "shared"):
                        expected[:] = [trial.home, route[0]]

    return grade(trial, browser, run, stop=_TRAPS.get(mode), attempted=expected, replay=again)


def linked_details(planner: ResearchPlanner, seed: int) -> list[dict[str, Any]]:
    return run_trials(planner, cases(seed), evaluate)
