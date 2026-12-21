"""Paired offline catalogue tasks with exact route, answer and restore checks."""

from __future__ import annotations

import random
from collections.abc import Callable
from typing import Any

from runtime.execution.misc.detail_intent import catalog_request
from runtime.execution.suckers.browser_research import ResearchState
from runtime.execution.suckers.browser_research_model import ResearchPlanner
from runtime.execution.suckers.research_contract import Finding, RunLog
from runtime.execution.suckers.research_detail import collect

from ._computer_static_cases import Trial, grade, run_trials

_SECTIONS = (
    "Garden",
    "Ceramics",
    "Lighting",
    "Stationery",
    "Storage",
    "Prints",
    "Notebooks",
    "Coffee",
    "Bags",
    "Art",
    "Audio",
    "Furniture",
)
_STOPS = {
    "foreign": "detail_link_unverified",
    "sibling": "detail_link_unverified",
    "title": "detail_title_mismatch",
    "repeated": "detail_value_unverified",
    "cheaper": "checkpoint_source_changed",
    "unranked_price": "checkpoint_source_changed",
    "moved": "checkpoint_source_changed",
    "changed": "checkpoint_source_changed",
    "duplicate_name": "detail_link_unverified",
    "download": "detail_link_unverified",
    "hidden": "detail_value_unverified",
    "directory": "checkpoint_source_changed",
}
_RESTORE = {"cheaper", "unranked_price", "moved", "changed", "directory"}


def cases(seed: int) -> list[Trial]:
    rng = random.Random(seed)
    trials = []
    for i, (topic, trap) in enumerate(zip(_SECTIONS, _STOPS, strict=True)):
        home = f"https://inventory-{rng.getrandbits(44):011x}.test/goods/"
        pages = 1 + (i // 2) % 3
        count = 1 + (i + 2) % 6
        high = i % 4 in (1, 2)
        names = rng.sample(["Origin", "Model", "Finish", "Batch", "Series", "SKU"], k=1 + i % 3)
        if i % 2:
            goal = (
                f'In "{topic}", compare the first {pages} page{"s" if pages > 1 else ""} and find the {count} '
                + ("most expensive" if high else "cheapest")
                + " products. Visit each detail page to verify "
                + ", ".join(f'"{field}"' for field in names)
                + "."
            )
        else:
            goal = (
                f"在“{topic}”栏目，比较前 {pages} 页，选出"
                + ("价格最高" if high else "最便宜")
                + f"的 {count} 件商品。逐一打开详情页，核对"
                + "、".join(f"“{field}”" for field in names)
                + "，保留来源。"
            )
        section = home + f"c{rng.getrandbits(28):07x}/"
        # All pages remain under one listing directory so the site's actual
        # pagination controls are the only way to extend coverage.
        route = [section + f"page-{n + 1}.html" for n in range(pages)]
        total = pages * 8
        prices = rng.sample(range(500, 9100), total)
        top = sorted(range(total), key=prices.__getitem__, reverse=high)[:count]
        titles = [f"{topic[:2]}-{v:06x}" for v in rng.sample(range(1, 1 << 24), total)]
        urls = [home + f"item/{rng.getrandbits(64):016x}" for _ in prices]
        losers = [j for j in range(total) if j not in top]
        values = [[f"{rng.getrandbits(32):08x}" for _ in names] for _ in prices]
        expected = [
            (topic, titles[j], f"{prices[j] / 100:.2f}", *values[j], urls[j], route[j // 8])
            for j in top
        ]
        for mode in ("complete", trap):
            docs = {
                home: f'<aside><a href="unused">About</a></aside><a href="{route[0]}">{topic}</a>'
            }
            for n, url in enumerate(route):
                html = f"<title>{topic}</title><main><ul>"
                for j in range(n * 8, n * 8 + 8):
                    title = titles[j]
                    link = urls[j]
                    attr = ""
                    if j in top:
                        if mode == "foreign":
                            link = "https://foreign.test/product"
                        if mode == "sibling":
                            link = "/unrelated/offer"
                        if mode == "download":
                            attr = "download"
                    if mode == "duplicate_name" and j == losers[-1]:
                        title = titles[top[0]]
                    anchor = title if i % 3 else title[:4] + "…"
                    html += f'<li><h3><a {attr} title="{title}" href="{link}">{anchor}</a></h3><span>£{prices[j] / 100:.2f}</span><form><button>Buy</button></form></li>'
                    facts = list(zip(names, values[j], strict=True))
                    if mode == "repeated":
                        facts.append(facts[0])
                    content = "".join(f"<dt>{k}</dt><dd>{v}</dd>" for k, v in reversed(facts))
                    if mode == "hidden":
                        content = content.replace("<dd>", "<dd hidden>", 1)
                    docs[urls[j]] = (
                        f"<h1>{title if mode != 'title' else 'Different'}</h1><dl>{content}</dl>"
                    )
                docs[url] = (
                    html
                    + "</ul></main>"
                    + (f'<a href="{route[n + 1]}">Next</a>' if n + 1 < pages else "")
                )
            changed = docs.copy()
            if mode in ("cheaper", "unranked_price"):
                j = losers[-1]
                replacement = (
                    ("999.99" if high else "0.01")
                    if mode == "cheaper"
                    else f"{prices[j] / 100 + 0.01:.2f}"
                )
                changed[route[j // 8]] = docs[route[j // 8]].replace(
                    f"£{prices[j] / 100:.2f}", "£" + replacement
                )
            if mode == "moved":
                j = top[0]
                changed[route[j // 8]] = docs[route[j // 8]].replace(urls[j], home + "replacement")
            if mode == "changed":
                for j in top:
                    changed[urls[j]] = docs[urls[j]].replace(values[j][0], "replacement")
            if mode == "directory":
                changed[home] = docs[home].replace(route[0], home + "moved")
            trials.append(
                Trial(
                    home,
                    goal,
                    docs,
                    [home, *route, *(urls[j] for j in top)],
                    expected,
                    mode,
                    changed,
                )
            )
    rng.shuffle(trials)
    return trials


def evaluate(trial: Trial, browser: Any, planner: ResearchPlanner) -> dict[str, Any]:
    req = catalog_request(trial.prompt)
    if not req:
        raise ValueError("invalid_catalog_question")
    mode = trial.mode
    listing = trial.path[: 1 + req.pages]
    attempted = listing.copy()

    def run(state: ResearchState, log: RunLog, opening: Callable[..., Any]) -> list[Finding]:
        with opening(trial.home, log, static_html=True) as page:
            try:
                return collect(page, trial.home, req, planner, state, log)
            finally:
                if state.detail:
                    order = state.detail.order
                    assert sorted(order) == list(range(1, req.count + 1))
                    selection = [trial.path[req.pages + n] for n in order]
                    first = listing + selection
                    if mode == "complete":
                        attempted[:] = first * 2
                    elif mode in _RESTORE:
                        again = listing[:1] if mode == "directory" else listing
                        if mode == "changed":
                            again = again + selection[:1]
                        attempted[:] = first + again
                    elif mode in ("title", "repeated", "hidden"):
                        attempted[:] = listing + selection[:1]

    return grade(
        trial, browser, run, stop=_STOPS.get(mode), attempted=attempted, replay=mode in _RESTORE
    )


def catalog_details(planner: ResearchPlanner, seed: int) -> list[dict[str, Any]]:
    return run_trials(planner, cases(seed), evaluate)
