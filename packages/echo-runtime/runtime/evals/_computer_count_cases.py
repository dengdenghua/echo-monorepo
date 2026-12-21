"""Do new count nouns require fresh domain-specific code?

Randomize the competing count, the basis and the requested order. The same
table appears twice, with a different objective. Gold ranks use Decimal on
the original integers. A low raw total can still win.
"""

from __future__ import annotations

import random
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from runtime.execution.suckers.browser_research_model import ResearchPlanner

from ._computer_bound_cases import ScopeCase, _run
from ._computer_metric_cases import _HOME, _table
from ._computer_ratio_cases import grade_ratios

# A subject followed by two kinds of outcome and two distinct bases.
_DOMAINS = (
    ("Library", "Loans", "Returns", "Members", "Books"),
    ("Warehouse", "Orders", "Errors", "Workers", "Shipments"),
    ("Publisher", "Downloads", "Reviews", "Titles", "Readers"),
    ("Network", "Retries", "Timeouts", "Requests", "Sessions"),
    ("Nation", "Wins", "Draws", "Matches played", "Appearances"),
    ("Club", "Points", "Penalties", "Rounds", "Games"),
    ("Airport", "Passengers", "Delays", "Flights", "Terminals"),
    ("Museum", "Entries", "Tickets", "Visitors", "Exhibits"),
    ("Theater", "Bookings", "Refunds", "Screenings", "Seats"),
    ("Garden", "Flowers", "Buds", "Plants", "Plots"),
    ("Branch", "Complaints", "Inquiries", "Customers", "Clerks"),
    ("Channel", "Views", "Likes", "Videos", "Subscribers"),
)


def _record(seed: int, index: int, alternate: bool, reject: bool) -> ScopeCase:
    subject, *counts = _DOMAINS[index]
    rng = random.Random(213 * seed + index)
    higher = bool(rng.getrandbits(1))
    # Changing the top or the bottom changes the required operation.
    top_at = int(alternate and index % 3 != 0)
    bot_at = 2 + int(alternate and index % 3 != 1)
    upper, lower = counts[top_at], counts[bot_at]
    label = upper + "/" + lower
    purpose = f"I want {'more' if higher else 'fewer'} {upper.lower()} for the same number of {lower.lower()}"
    entity = subject.lower()
    entity = (
        entity[:-1] + "ies"
        if entity.endswith("y")
        else entity + "es"
        if entity.endswith("ch")
        else entity + "s"
    )
    goal = f"{purpose}. Shortlist 3 {entity}. You choose the metric."
    headers = [subject, *counts, "Rank"]
    rng.shuffle(headers)
    values = []
    scores = []
    for i, title in enumerate(rng.sample(range(100, 999), 14)):
        raw = rng.sample(range(5, 190), 4)
        scores.append(Decimal(raw[top_at]) / raw[bot_at])
        row = {subject: f"Sample {title}", "Rank": str(i + 1)}
        row.update(dict(zip(counts, map(str, raw), strict=True)))
        values.append(row)
    order = sorted(range(len(scores)), key=scores.__getitem__, reverse=higher)
    last = values[order[-1]]
    mode = "count pair"
    if reject:
        if index % 4 == 0:
            mode = "missing basis"
            headers.remove(lower)
        elif index % 4 == 1:
            mode = "unit on one count"
            last[upper] += " kg"
        elif index % 4 == 2:
            mode = "zero in tail"
            last[lower] = "0"
        else:
            mode = "percentage in tail"
            last[upper] += "%"
    rows = [[(k, r[k]) for k in headers] for r in values]
    answer = []
    for i in order[:3]:
        normalized = scores[i].quantize(Decimal("0.000001"), rounding=ROUND_HALF_UP)
        answer.append([*rows[i], (label, format(normalized, "f").rstrip("0").rstrip("."))])
    html = "<title>Overview</title>" + _table(headers, rows)
    drift = html.replace(f">{last[subject]}<", ">Renamed<", 1)
    return ScopeCase(
        goal,
        {_HOME: html},
        _HOME,
        subject,
        label,
        higher,
        mode,
        answer,
        reject,
        drift=drift,
        purpose=purpose,
    )


def count_cases(seed: int) -> list[ScopeCase]:
    return [
        _record(seed, i, other, bad)
        for bad in (False, True)
        for i in range(len(_DOMAINS))
        for other in (False, True)
    ]


def count_rankings(planner: ResearchPlanner, seed: int) -> list[dict[str, Any]]:
    return grade_ratios(_run(planner, count_cases(seed)))
