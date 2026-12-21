"""Counterfactual comparisons that require an unseen pair of raw columns.

The gold rows come from the generated numbers before any formatting.
Nothing here imports the runtime's parser, formula selection or sorter.
"""

from __future__ import annotations

import random
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from runtime.execution.suckers.browser_research_model import ResearchPlanner

from ._computer_bound_cases import ScopeCase, _run
from ._computer_metric_cases import _HOME, _table

# Each triple of data columns names two potential numerators and a base.
# Which one to use varies independently from the direction of ranking.
_SCENES = (
    ("Region", "Population", "Visitors", "Area (km²)"),
    ("Player", "Goals", "Assists", "Matches"),
    ("City", "Residents", "Visitors", "Area (sq km)"),
    ("公园", "人口", "游客人数", "面积（平方公里）"),
    ("球队", "进球数", "助攻数", "比赛场次"),
    ("Team", "Goals for", "Goals against", "Played"),
    ("Model", "Capacity (Wh)", "Output (W)", "Weight (kg)"),
    ("型号", "储能容量", "额定功率", "净重"),
    ("Model", "Energy", "Peak power", "Mass"),
    ("Model", "Storage capacity (kWh)", "Power (kW)", "Weight (g)"),
    ("Country", "Population", "Visitors", "Area (sq. km)"),
    ("地区", "人口", "游客", "面积 (km²)"),
    ("Club", "Goals scored", "Assists", "Games played"),
    ("Player", "Goals", "Assists", "Appearances"),
)
# Scene, object, purpose, which raw count, direction, computed heading, defect.
_QUESTIONS = (
    (0, "regions", "I want to reach more people in the same area", 1, True, "People/km²", "zero"),
    (
        0,
        "regions",
        "I prefer fewer visitors in the same area",
        2,
        False,
        "Visitors/km²",
        "estimate",
    ),
    (
        1,
        "players",
        "I want more goals for the same number of games",
        1,
        True,
        "Goals/game",
        "missing",
    ),
    (
        1,
        "players",
        "I prefer more assists for the same number of games",
        2,
        True,
        "Assists/game",
        "negative",
    ),
    (2, "城市", "我希望相同面积居民更少", 1, False, "People/km²", "missing-unit"),
    (3, "公园", "我希望相同面积游客更少", 2, False, "Visitors/km²", "conflict"),
    (4, "球队", "我希望相同场次进球更多", 1, True, "Goals/game", "clock"),
    (
        5,
        "teams",
        "I want more goals in the same number of matches",
        1,
        True,
        "Goals/game",
        "negative",
    ),
    (6, "models", "I want to store more energy for the same weight", 1, True, "Wh/kg", "conflict"),
    (7, "型号", "我想用相同重量储存更多电能", 1, True, "Wh/kg", "power"),
    (8, "models", "I want more stored energy at the same weight", 1, True, "Wh/kg", "mixed"),
    (9, "型号", "我希望相同重量储能更多", 1, True, "Wh/kg", "unknown"),
    (
        10,
        "countries",
        "I prefer fewer residents in the same area",
        1,
        False,
        "People/km²",
        "duplicate",
    ),
    (11, "地区", "我想在相同面积覆盖更多居民", 1, True, "People/km²", "bad-group"),
    (
        12,
        "clubs",
        "I prefer more goals for the same number of matches",
        1,
        True,
        "Goals/game",
        "partial",
    ),
    (13, "球员", "我希望相同场次助攻更多", 2, True, "Assists/game", "missing-column"),
)


def _case(seed: int, index: int, reject: bool) -> ScopeCase:
    scene, subject, purpose, which, descending, label, defect = _QUESTIONS[index]
    rng = random.Random(100 * seed + scene)
    identity, first, second, base = _SCENES[scene]
    actual = first if which == 1 else second
    goal = (
        f"{purpose}. Shortlist 3 {subject}. You choose the metric."
        if subject.isascii()
        else f"{purpose}，帮我选 3 个{subject}，指标你来定。"
    )
    names = rng.sample(range(1000, 9900), 11)
    fields = [identity, first, second, base, "Code", "Rank"]
    rng.shuffle(fields)
    raw = []
    key = []
    for i, n in enumerate(names):
        den = rng.randrange(4, 50)
        a, b = rng.sample(range(1, 77), 2)
        if label.endswith("/km²"):
            a *= 1067
            b *= 802
            den = den * 21 + 1
        if label == "Wh/kg":
            a *= 38
            b *= 55
        value = Decimal(a if which == 1 else b) / Decimal(den)
        top, other, bottom = f"{a:,}", f"{b:,}", str(den)
        if scene == 7:
            top, other, bottom = f"{a:,} Wh", f"{b} W", f"{den} kg"
        if scene == 8:
            top, other, bottom = f"{a}Wh", f"{b} W", f"{den} lb"
            value /= Decimal("0.45359237")
        if scene == 9:
            top, other, bottom = f"{a / 1000:.3f}", f"{b / 1000:.3f}", f"{den * 1000:,}"
        key.append(value)
        raw.append(
            {
                identity: f"Item {n}",
                first: top,
                second: other,
                base: bottom,
                "Code": f"X{i}",
                "Rank": str(i + 1),
            }
        )
    order = sorted(range(len(names)), key=key.__getitem__, reverse=descending)
    loser = raw[order[-1]]
    if reject:
        if defect == "missing-column":
            fields.remove(base)
        elif defect == "missing-unit":
            fields[fields.index(base)] = "Area"
            for r in raw:
                r["Area"] = r.pop(base)
        elif defect == "duplicate":
            fields.append("Residents")
            for r in raw:
                r["Residents"] = str(rng.randrange(100, 9999))
        elif defect in ("zero", "negative", "conflict", "clock", "mixed", "partial"):
            loser[base] = {
                "zero": "0",
                "negative": "-7",
                "conflict": "12 lb",
                "clock": "12:30",
                "mixed": "4 kg",
                "partial": "1-3",
            }[defect]
        else:
            loser[actual] = {
                "estimate": "~300",
                "missing": "—",
                "unknown": "?",
                "power": "300 W",
                "bad-group": "10,00",
            }[defect]
    rows = [[(field, r[field]) for field in fields] for r in raw]
    answer = []
    for i in order[:3]:
        result = format(key[i].quantize(Decimal("0.000001"), rounding=ROUND_HALF_UP), "f")
        answer.append([*rows[i], (label, result.rstrip("0").rstrip("."))])
    html = "<title>Directory</title><h1>Collection</h1>" + _table(fields, rows)
    drift = html.replace(f">{loser[identity]}<", ">Renamed<", 1)
    assert drift != html
    return ScopeCase(
        goal,
        {_HOME: html},
        _HOME,
        identity,
        label,
        descending,
        defect if reject else "calculated",
        answer,
        reject,
        drift=drift,
        purpose=purpose,
    )


def ratio_cases(seed: int) -> list[ScopeCase]:
    return [_case(seed, i, bad) for bad in (False, True) for i in range(len(_QUESTIONS))]


def grade_ratios(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """A safe stop before seeing the defect is still a miss. Keep the loose
    score so a run remains comparable to earlier discovery trials.
    """
    for row in rows:
        events = row["events"]
        selected = "verify_ratio_columns" in events
        if not row["negative"]:
            reached = selected and row["matched"] and row["replayed"] and row["drift_blocked"]
        elif row["layout"] in {"missing-column", "missing basis", "duplicate"}:
            reached = (
                not selected
                and "reject_ratio_headers" in events
                and row["stop"] == "shortlist_criterion_unclear"
            )
        elif row["layout"] in {"zero", "zero in tail"}:
            reached = selected and row["stop"] == "zero_comparison_basis"
        else:
            reached = selected and row["stop"] in {"non_numeric_column", "mixed_numeric_units"}
        row["outcome_passed"] = row["passed"]
        row["verified_stage"] = bool(reached)
        row["passed"] = bool(row["passed"] and reached)
    return rows


def ratio_rankings(planner: ResearchPlanner, seed: int) -> list[dict[str, Any]]:
    return grade_ratios(_run(planner, ratio_cases(seed)))
