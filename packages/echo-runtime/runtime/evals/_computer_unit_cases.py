"""Hold the data and the subject fixed, then remove only the unit needed for a decision.

The model must infer the kind of number from the preference. The challenge
knows the intended interpretation, but the browser receives only the public
table (positive) or the same table with one column removed (negative).
"""

from __future__ import annotations

import random
from typing import Any

from runtime.execution.suckers.browser_research_model import ResearchPlanner

from ._computer_bound_cases import ScopeCase, _run
from ._computer_metric_cases import _HOME, _table

# Use ordinary questions rather than supplying the exact heading or order.
_GOALS = (
    (
        "schools",
        "School",
        "I want fewer pupils per class",
        "Class size",
        "Enrollment",
        "Pupils per school",
        False,
    ),
    ("学校", "School", "希望每班能容纳更多学生", "Students per class", "Students", "Classes", True),
    ("旅馆", "Hotel", "希望每晚房费更少", "Nightly rate", "Total charge", "Price per week", False),
    (
        "hotels",
        "Hotel",
        "I want to pay less per night",
        "Price per night",
        "Total cost",
        "Cost per stay",
        False,
    ),
    ("学院", "College", "我想每年少交学费", "Annual tuition", "Tuition", "Monthly tuition", False),
    ("plans", "Plan", "I prefer a lower fee per month", "Monthly fee", "Fee", "Annual fee", False),
    (
        "memberships",
        "Membership",
        "I would like to spend less per year",
        "Annual cost",
        "Monthly cost",
        "Joining fee",
        False,
    ),
    ("公寓", "Apartment", "想每月少付一些房租", "Monthly rent", "Rent", "Weekly rent", False),
    ("零食", "Snack", "希望每份含糖量更低", "Sugar per serving", "Sugar", "Sugar per pack", False),
    (
        "cereals",
        "Cereal",
        "I want more protein per serving",
        "Protein per serving",
        "Protein",
        "Protein per box",
        True,
    ),
    (
        "meals",
        "Meal",
        "I prefer fewer calories per serving",
        "Calories per serving",
        "Total calories",
        "Calories per pack",
        False,
    ),
    (
        "饮料",
        "Drink",
        "希望每份热量更少",
        "Calories per serving",
        "Calories",
        "Calories per bottle",
        False,
    ),
)


def _unit_case(seed: int, index: int, reject: bool) -> ScopeCase:
    subject, entity, purpose, field, total, alternative, high = _GOALS[index]
    if subject.isascii():
        goal = f"{purpose}. Please recommend 3 {subject}."
    else:
        goal = f"{purpose}，你推荐哪 3 个{subject}？"
    rng = random.Random(100 * seed + index)
    headings = [entity, field, total, alternative, "Region"]
    rng.shuffle(headings)
    values = rng.sample(range(10, 94), 9)
    names = rng.sample(range(101, 980), 9)
    order = sorted(range(9), key=values.__getitem__, reverse=high)
    rows = []
    for j, value in enumerate(values):
        raw = {
            entity: f"Item {names[j]}",
            field: str(value),
            total: str(1000 - value),
            alternative: str(values[order[(order.index(j) + 4) % len(order)]]),
            "Region": f"Zone {j}",
        }
        rows.append([(key, raw[key]) for key in headings])
    # The amount, a total and a value on a different basis deliberately
    # have different top threes. Discarding the denominator cannot pass.
    sheet = _table(
        [key for key in headings if not reject or key != field],
        [[(k, v) for k, v in row if not reject or k != field] for row in rows],
    )
    document = "<title>Profiles</title><main><h1>Data</h1>" + sheet + "</main>"
    drift = document.replace(f">Zone {order[-1]}<", ">Unlisted<", 1)
    return ScopeCase(
        goal,
        {_HOME: document},
        _HOME,
        entity,
        field,
        high,
        "unit-missing" if reject else "unit-present",
        [rows[i] for i in order[:3]],
        reject,
        drift=drift,
        purpose=purpose,
    )


def unit_cases(seed: int) -> list[ScopeCase]:
    return [_unit_case(seed, i, bad) for bad in (False, True) for i in range(len(_GOALS))]


def unit_rankings(planner: ResearchPlanner, seed: int) -> list[dict[str, Any]]:
    return _run(planner, unit_cases(seed))
