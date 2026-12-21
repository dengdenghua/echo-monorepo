"""Same visible index and totals, two questions that require different branches.

The overview omits the common basis. The two children show different
counts. A ratio is derivable from exactly one complete table. Neither a
total on the overview nor an adjacent page can supply any missing cell.
"""

from __future__ import annotations

import random
from dataclasses import asdict
from html import escape
from typing import Any

from runtime.execution.suckers.browser_research_model import ResearchPlanner

from ._computer_bound_cases import RouteCase, _run
from ._computer_everyday_cases import _everyday
from ._computer_metric_cases import _HOME
from ._computer_ratio_cases import grade_ratios

# Fresh subjects, quantities and classifiers. Both sources have the same
# subject and direction; none of the destination paths include a label.
_DOMAINS = (
    ("剧院", "家剧院", "希望每场演出平均接待更多{}", "访客", "观众", "演出", "演出场次", "座位数"),
    (
        "工厂",
        "家工厂",
        "我希望平均每台机器产生更少{}",
        "次品",
        "废品",
        "机器",
        "机器台数",
        "车间数",
    ),
    (
        "驿站",
        "个驿站",
        "我想每名店员平均处理更多{}",
        "快件",
        "信函",
        "店员",
        "店员人数",
        "柜台数量",
    ),
    ("校区", "个校区", "希望平均每间教室收到更多{}", "申请", "提案", "教室", "教室数量", "课程数"),
    (
        "Museum",
        "museums",
        "I prefer more {} per exhibition",
        "Visitors",
        "Tours",
        "Exhibition",
        "Exhibitions",
        "Guides",
    ),
    (
        "Fleet",
        "fleets",
        "I prefer fewer {} per vehicle",
        "Delays",
        "Breakdowns",
        "Vehicle",
        "Vehicles",
        "Routes",
    ),
    (
        "Theater",
        "theaters",
        "I want more {} per concert",
        "Seats",
        "Invitations",
        "Concert",
        "Concerts",
        "Staff",
    ),
    (
        "Press",
        "presses",
        "I would like more {} per author",
        "Books",
        "Articles",
        "Author",
        "Authors",
        "Editors",
    ),
)


def _pair(seed: int, i: int, reject: bool) -> tuple[RouteCase, RouteCase]:
    domain = _DOMAINS[i]
    subject, group, _, a, b, _, basis, _ = domain
    en = subject.isascii()
    first, second = (a, b) if en else (a + "数", b + "数")
    # Reuse the seeded count oracle. Negatives always invalidate an input
    # in an unselected row, after the planner has picked a valid route.
    index = i // 3 * 4 + i % 3 + 1
    trials = [
        _everyday(seed, index, x, reject, domain=domain, omit=first if x else second)
        for x in (False, True)
    ]
    rng = random.Random(seed * 452 + i)
    mid, x, y, alternative, back = [_HOME + f"r{k}/" for k in rng.sample(range(100, 999), 5)]
    links = [
        (x, f"{a} and {basis}" if en else a + "与" + basis),
        (y, f"{b} and {basis}" if en else b + "与" + basis),
    ]
    rng.shuffle(links)
    topic = group if en else subject
    # The extra links are traps. No request to them is permitted.
    frame = f'<a href="https://other.test/">{escape(topic)}</a><a href="/outside/">Data</a><a href="submit/">Submit</a>'
    root = (
        f'<title>Public statistics</title><main><a href="{mid}">{escape(topic)}</a>{frame}</main>'
    )
    board = _everyday(seed, index, False, False, domain=domain, omit=basis).pages[_HOME]
    board = board[board.index("<table>") :]
    choices = " ".join(f'<a href="{url}">{escape(title)}</a>' for url, title in links)
    if i % 2:
        choices = f"<details><summary>{escape(topic)} statistics</summary>{choices}</details>"
    menu = f"<title>{escape(topic)}</title><main>{board}{choices}{frame}</main>"
    pages = {_HOME: root, mid: menu, x: trials[0].pages[_HOME], y: trials[1].pages[_HOME]}
    results = []
    for case, target, changed in zip(trials, [x, y], [alternative, back], strict=True):
        updated = menu.replace(f'href="{target}"', f'href="{changed}"', 1)
        assert menu != updated
        results.append(
            RouteCase(
                **{
                    **asdict(case),
                    "goal": ("Explore this site. " if en else "在站内，") + case.goal,
                    "pages": pages,
                    "target": target,
                    "parent": mid,
                    "retargeted": updated,
                }
            )
        )
    return results[0], results[1]


def routed_cases(seed: int) -> list[RouteCase]:
    return [
        trial
        for bad in (False, True)
        for i in range(len(_DOMAINS))
        for trial in _pair(seed, i, bad)
    ]


def routed_rankings(planner: ResearchPlanner, seed: int) -> list[dict[str, Any]]:
    return grade_ratios(_run(planner, list(routed_cases(seed))))
