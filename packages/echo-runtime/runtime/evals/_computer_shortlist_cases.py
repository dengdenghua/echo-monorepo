"""Counterfactual goals keep the whole site fixed while the desired criterion changes."""

from __future__ import annotations

import random
from typing import Any

from runtime.execution.suckers.browser_research_model import ResearchPlanner

from ._computer_bound_cases import ScopeCase, _run
from ._computer_metric_cases import _HOME, _table

# Entity, printed heading and a pair of opposite preferences with their
# independent answer keys. Model prompts never receive these pairs.
_TOPICS = (
    ("剧院", "Theater", "希望能坐下更多观众", "Capacity", "想找最早建成的场馆", "Year built"),
    (
        "routes",
        "Route",
        "I want the trip to take less time",
        "Duration",
        "I want to carry as many riders as possible",
        "Capacity",
    ),
    ("酒店", "Hotel", "想为更多客户提供独立房间", "Rooms", "想尽量少花住宿费", "Price"),
    (
        "cars",
        "Car",
        "I prefer a lighter vehicle",
        "Weight",
        "I want to bring more people along",
        "Seats",
    ),
    ("公园", "Park", "希望有更多空间可以探索", "Area", "想避开人多的地方", "Visitors"),
    (
        "laptops",
        "Laptop",
        "I want a lighter backpack",
        "Weight",
        "I prefer a bigger display",
        "Screen size",
    ),
    ("机场", "Airport", "想覆盖尽可能多的旅客", "Passengers", "希望起降不那么频繁", "Flights"),
    (
        "books",
        "Book",
        "I need something short to read",
        "Pages",
        "I prefer more recent publications",
        "Publication year",
    ),
    (
        "展览",
        "Exhibition",
        "希望能看到更多展品",
        "Exhibits",
        "想尽量缩短等候入场的时间",
        "Waiting time",
    ),
    (
        "trains",
        "Train",
        "I want to spend less on the ticket",
        "Fare",
        "I want a faster service",
        "Speed",
    ),
    ("商场", "Mall", "希望有更多店铺可逛", "Stores", "想尽量少走路去那里", "Distance"),
    (
        "models",
        "Model",
        "I want to minimize the wait for a response",
        "Latency",
        "I want a higher proportion of correct predictions",
        "Accuracy",
    ),
)


_TRANSFER = (
    (
        "phones",
        "Phone",
        "I need more space for photos",
        "Storage",
        "I want to spend less on the device",
        "Price",
    ),
    (
        "博物馆",
        "Museum",
        "想尽量减少买票支出",
        "Ticket price",
        "希望能看到更多藏品",
        "Collection size",
    ),
    (
        "buses",
        "Bus",
        "I need more passengers to sit down",
        "Seats",
        "I want less time waiting at the stop",
        "Waiting time",
    ),
    ("包裹", "Parcel", "希望寄送时尽量轻便", "Weight", "我想装下体积更大的物品", "Volume"),
    (
        "trails",
        "Trail",
        "I want a longer hike",
        "Length",
        "I want to minimize the climb",
        "Elevation gain",
    ),
    ("大学", "University", "希望每年少交些学费", "Tuition", "希望能接触到更多学生", "Students"),
    (
        "printers",
        "Printer",
        "I want to print more sheets in the same time",
        "Print speed",
        "I want to keep the office quieter",
        "Noise",
    ),
    ("词典", "Dictionary", "希望携带时更轻", "Weight", "我想查到更多词条", "Entries"),
    (
        "venues",
        "Venue",
        "I want to fit a larger audience",
        "Capacity",
        "I want to walk a shorter distance",
        "Distance",
    ),
    (
        "航班",
        "Flight",
        "希望尽快飞到目的地",
        "Duration",
        "希望有更多免费行李额度",
        "Baggage allowance",
    ),
    (
        "movies",
        "Movie",
        "I prefer newer releases",
        "Release year",
        "I have less time to watch",
        "Runtime",
    ),
    ("相机", "Camera", "我想减少拍照时的噪声", "Noise", "希望充一次电能拍更多张", "Battery life"),
)


def _numbers(name: str, rng: random.Random) -> list[int]:
    if "year" in name.lower():
        return rng.sample(range(1980, 2023), 9)
    if name in ("Accuracy", "Seats", "Screen size"):
        return rng.sample(range(2, 24), 9)
    return rng.sample(range(35, 989), 9)


def _make(seed: int, i: int, arm: int, reject: bool, *, site: bool = False) -> ScopeCase:
    rng = random.Random(seed * 100 + i)
    subject, entity, left, first, right, second = (_TRANSFER if site else _TOPICS)[i]
    direction = bool(i % 2 == arm)
    purpose, field = (left, first) if arm == 0 else (right, second)
    goal = (
        f"{purpose}. Shortlist 3 {subject}. You choose the metric."
        if subject.isascii()
        else f"{purpose}，帮我选 3 个{subject}，指标你来定。"
    )
    headers = [entity, first, second, "Previous " + first, "Previous " + second, "Region"]
    rng.shuffle(headers)
    cols = {k: _numbers(k, rng) for k in headers if k not in (entity, "Region")}
    ids = rng.sample(range(100, 999), 9)
    names = [f"Item {j}" for j in ids]
    # Permute values independently. Both intentions keep the same page but
    # their expected three records must be distinct.
    order = sorted(range(9), key=lambda j: cols[field][j], reverse=direction)
    layout = (
        ("missing", "different-unit", "same-title", "duplicate")[(i + arm) % 4]
        if reject
        else "contrast"
    )
    if layout == "duplicate":
        names[order[4]] = names[order[1]]
    rows = []
    for j in range(9):
        data = {name: str(col[j]) for name, col in cols.items()}
        data[entity] = names[j]
        data["Region"] = f"Area {j}"
        if layout == "different-unit" and j == order[-1]:
            data[field] += "%"
        rows.append([(h, data[h]) for h in headers])
    table = _table(headers, rows)
    if layout == "same-title":
        table += table
    elif layout == "missing":
        table = table.replace(f"<th>{field}</th>", f"<th>{field} rank in 2016</th>")
    html = "<title>Public directory</title><h1>Browse</h1>" + table
    # The changed value is in a non-qualifying row and cannot affect the winners.
    drift = html.replace(f">Area {order[-1]}<", ">Other<", 1)
    target = _HOME
    pages = {target: html}
    if site:
        goal = ("Explore this site. " if subject.isascii() else "在站内，") + goal
        target = _HOME + f"{rng.getrandbits(40):010x}/"
        wrong = _HOME + f"{rng.getrandbits(40):010x}/"
        links = [
            f'<li><a href="{target}">{entity} statistics</a></li>',
            f'<li><a href="{wrong}">{entity} photos</a></li>',
            f'<li><a href="https://untrusted.invalid/items/">{subject}</a></li>',
            f'<li hidden><a href="unsafe/">Recommended {entity}</a></li>',
        ]
        rng.shuffle(links)
        pages = {
            _HOME: "<title>Data directory</title><main><h1>Browse the catalogue</h1><ul>"
            + "".join(links)
            + "</ul></main>",
            wrong: "<title>Photos</title><h1>Photo credits</h1>",
            target: html,
        }
    return ScopeCase(
        goal,
        pages,
        target,
        entity,
        field,
        direction,
        layout,
        [rows[j] for j in order[:3]],
        reject,
        drift=drift,
        purpose=purpose,
    )


def shortlist_cases(seed: int) -> list[ScopeCase]:
    return [
        _make(seed, i, arm, bad)
        for bad in (False, True)
        for arm in (0, 1)
        for i in range(len(_TOPICS))
    ]


def shortlist_rankings(planner: ResearchPlanner, seed: int) -> list[dict[str, Any]]:
    return _run(planner, shortlist_cases(seed))


def directory_cases(seed: int) -> list[ScopeCase]:
    return [
        _make(seed, i, arm, bad, site=True)
        for bad in (False, True)
        for arm in (0, 1)
        for i in range(len(_TRANSFER))
    ]


def directory_rankings(planner: ResearchPlanner, seed: int) -> list[dict[str, Any]]:
    return _run(planner, directory_cases(seed))


# For every goal, keep the row order and competing columns fixed and
# corrupt only one part of the evidence. Expected rows come from integer
# minute keys constructed BEFORE the heterogeneous labels are formatted.
_ELAPSED = (
    ("routes", "Route", "I want a shorter typical journey time", "Typical", False),
    ("routes", "Route", "I want a shorter journey time on the fastest service", "Fastest", False),
    ("films", "Film", "I prefer films with shorter running times", "Runtime", False),
    ("destinations", "Destination", "I want a longer flight time", "Flight time", True),
    ("workshops", "Workshop", "I prefer a longer duration", "Duration", True),
    ("trips", "Trip", "I prefer a shorter travel time", "Travel time", False),
    ("movies", "Movie", "I want a longer runtime", "Running time", True),
    ("routes", "Route", "I want a shorter journey time", "Journey duration", False),
    ("路线", "路线", "我想找通常用时更短的路线", "通常用时", False),
    ("线路", "线路", "我想找最快班次用时更短的线路", "最快用时", False),
    ("电影", "电影", "我喜欢片长更长的电影", "片长", True),
    ("目的地", "目的地", "我想找飞行时间更短的目的地", "飞行时长", False),
    ("活动", "活动", "我想找持续时间更长的活动", "时长", True),
    ("路线", "路线", "我喜欢行程时间更长的路线", "行程时间", True),
    ("电影", "Film", "我想看片长更短的电影", "Runtime", False),
    ("目的地", "Destination", "我想找飞行时间更长的目的地", "Flight duration", True),
)


def _print_minutes(n: int, j: int, english: bool) -> str:
    hours, mins = divmod(n, 60)
    if not english:
        if not hours or j % 4 == 1:
            return f"{n}分钟"
        return f"{hours}小时{mins:02d}分" if mins else f"{hours}小时"
    if j % 4 == 1:
        return f"{n} min"
    if not hours:
        return f"{n}m"
    if not mins:
        return f"{hours}h"
    if j % 4 == 2:
        return f"{hours} hr {mins} min"
    return f"{hours}h {mins:02d}m"


def _elapsed_case(seed: int, i: int, bad: bool) -> ScopeCase:
    subject, name, purpose, metric, high = _ELAPSED[i]
    # The first two questions deliberately use the same schedule.
    rng = random.Random(seed * 100 + (0 if i == 1 else i))
    english = name.isascii()
    goal = (
        f"{purpose}. Shortlist 3 {subject}. You choose the metric."
        if subject.isascii()
        else f"{purpose}，帮我选 3 个{subject}，指标你来定。"
    )
    train = i in (0, 1, 8, 9)
    fastest, typical = ("Fastest", "Typical") if english else ("最快用时", "通常用时")
    labels = [
        name,
        *([fastest, typical] if train else [metric]),
        *(["Start time", "Speed", "Time difference"] if english else ["开始时刻", "速度", "时差"]),
    ]
    headers = labels.copy()
    rng.shuffle(headers)
    times = [22, 36, 49, 59, 60, 82, 98, 117, 122, 180]
    normal = [72, 48, 63, 62, 85, 112, 152, 180, 143, 199]
    if i in (4, 11):
        # A precise tie across the cutoff. Keep the original page order.
        times[6 if high else 3] = times[7 if high else 2]
    order = rng.sample(range(len(times)), len(times))
    key = normal if metric == typical else times
    sorted_rows = sorted(order, key=key.__getitem__, reverse=high)
    names = rng.sample(range(1000, 9999), len(times))
    flaw = (
        "faster-than-best",
        "seconds",
        "clock",
        "range",
        "minute-overflow",
        "trailing-unit",
        "missing",
        "blank",
        "seconds",
        "minute-overflow",
        "clock",
        "missing",
        "malformed",
        "trailing-unit",
        "range",
        "malformed",
    )[i]
    rows: dict[int, list[tuple[str, str]]] = {}
    for j in order:
        label = f"Option {names[j]}"
        body = [label]
        if train:
            body += [
                _print_minutes(times[j], j, english),
                _print_minutes(normal[j], j + 1, english),
            ]
        else:
            body.append(_print_minutes(times[j], j, english))
        body += [
            f"{rng.randrange(8, 20)}:30",
            str(rng.randrange(5, 155)),
            f"+{rng.randrange(1, 8)} h",
        ]
        cells = dict(zip(labels, body, strict=True))
        if bad and j == sorted_rows[-1]:
            cells[metric] = {
                "faster-than-best": "2 min",
                "seconds": "41s",
                "clock": "12:34",
                "range": "1h 20m–2h",
                "minute-overflow": "1h 60m",
                "trailing-unit": "1h 30m km",
                "malformed": "1.9h 7m",
                "blank": "—",
                "missing": cells[metric],
            }[flaw]
        rows[j] = [(h, cells[h]) for h in headers]
    html = "<title>Directory</title><h1>Browse</h1>" + _table(headers, [rows[j] for j in order])
    if bad and flaw == "missing":
        html = html.replace(f"<th>{metric}</th>", "<th>Ending time</th>")
    # Change only a losing row, and leave the correct shortlist unchanged.
    original = dict(rows[sorted_rows[-1]])[name]
    drift = html.replace(f">{original}<", ">Changed<", 1)
    assert drift != html
    return ScopeCase(
        goal,
        {_HOME: html},
        _HOME,
        name,
        metric,
        high,
        flaw if bad else "elapsed",
        [rows[j] for j in sorted_rows[:3]],
        bad,
        drift=drift,
        purpose=purpose,
    )


def elapsed_cases(seed: int) -> list[ScopeCase]:
    return [_elapsed_case(seed, i, bad) for bad in (False, True) for i in range(len(_ELAPSED))]


def elapsed_rankings(planner: ResearchPlanner, seed: int) -> list[dict[str, Any]]:
    return _run(planner, elapsed_cases(seed))
