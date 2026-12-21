"""Local browser transfer tests for two-year changes.

The independent answer comes from seeded integer increments generated before
the rendering step. The production planner sees neither the increments nor
the comparison answers, and never has access to this generator.
"""

from __future__ import annotations

import random
from typing import TYPE_CHECKING, Any

from ._computer_metric_cases import _HOME, Case, _run, _table

if TYPE_CHECKING:
    from runtime.execution.suckers.browser_research_model import ResearchPlanner


_PAIRS = (
    ("airports", "passengers", "机场", "旅客数"),
    ("cities", "population", "城市", "人口"),
    ("museums", "visitors", "博物馆", "参观人数"),
    ("companies", "revenue", "公司", "营收"),
    ("ports", "cargo throughput", "港口", "货物吞吐量"),
    ("hotels", "bookings", "酒店", "预订量"),
    ("factories", "output", "工厂", "产量"),
    ("libraries", "loans", "图书馆", "借阅量"),
    ("offices", "expenses", "办事处", "支出"),
    ("rivers", "flow", "河流", "流量"),
    ("stores", "sales", "商店", "销售额"),
    ("schools", "enrollment", "学校", "入学人数"),
)
_NEGATIVE = (
    "missing_start",
    "unqualified_end",
    "different_units",
    "other_row_gap",
    "percentage",
    "duplicate",
    "wrong_sign",
    "two_tables",
)
_REASONS = {
    "missing_start": {"annual_pair_missing", "metric_target_missing"},
    "unqualified_end": {"annual_pair_missing", "metric_target_missing"},
    "different_units": {"annual_pair_missing", "metric_target_missing", "metric_target_disagrees"},
    "other_row_gap": {"annual_value_unsupported"},
    "percentage": {"annual_value_unsupported"},
    "duplicate": {"metric_entity_not_unique"},
    "wrong_sign": {"annual_direction_insufficient"},
    "two_tables": {"annual_pair_missing"},
}


def change_cases(seed: int) -> list[Case]:
    rng = random.Random(seed)
    positive: list[Case] = []
    negative: list[Case] = []
    for lang in (0, 1):
        for i, (items, property_en, kind, property_zh) in enumerate(_PAIRS):
            start = rng.randrange(1991, 2024)
            end = start + rng.randrange(1, 8)
            gain = bool((i // 2 + lang) % 2)
            question = (
                f"找出 {start} 年到 {end} 年{property_zh}{'增加' if gain else '减少'}最多的 3 个{kind}。"
                if lang
                else f"List the 3 {items} with the largest {'increase' if gain else 'decrease'} in {property_en} from {start} to {end}."
            )
            chinese = bool(lang) != bool(i % 2)
            singular = items[:-3] + "y" if items.endswith("ies") else items.removesuffix("s")
            entity = kind if chinese else singular.title()
            measure = property_zh if chinese else property_en.title()
            template = (
                "{}年" + measure if chinese else "{} " + measure,
                measure + " ({})",
                measure + ", {}",
            )[i % 3]
            before = template.format(start)
            after = template.format(end)
            increments = [850, 620, 620, 440, 80, 0, -90, -380, -570, -570, -790]
            rng.shuffle(increments)
            original = rng.sample(range(2400, 18800), len(increments))
            labels = [f"Item {j:03d}" for j in rng.sample(range(110, 990), len(increments))]
            order = list(range(4))
            rng.shuffle(order)
            for variant in ["annual_change", _NEGATIVE[(i + 4 * lang) % len(_NEGATIVE)]]:
                good = variant == "annual_change"
                fields = [entity, before, after, "Rate"]
                if variant == "missing_start":
                    fields[1] = template.format(start - 1)
                if variant == "unqualified_end":
                    fields[2] = measure
                if variant == "different_units":
                    fields[2] = after + " (kg)"
                table = []
                for j, (label, number, delta) in enumerate(
                    zip(labels, original, increments, strict=True)
                ):
                    if variant == "wrong_sign":
                        delta = (-1 if gain else 1) * abs(delta)
                    values = [
                        label,
                        f"{number:,}",
                        f"{number + delta:,}",
                        f"{rng.randrange(1, 80)}%",
                    ]
                    if j == increments.index(0):
                        if variant == "other_row_gap":
                            values[2] = "—"
                        if variant == "percentage":
                            values[1] = "4%"
                        if variant == "duplicate":
                            values[0] = labels[(j + 1) % len(labels)]
                    table.append([(fields[k], values[k]) for k in order])
                if variant == "two_tables":
                    markup = "".join(
                        _table(
                            [entity, h],
                            [[(entity, dict(r)[entity]), (h, dict(r)[h])] for r in table],
                        )
                        for h in (before, after)
                    )
                else:
                    markup = _table([fields[j] for j in order], table)
                ranking = sorted(range(len(increments)), key=increments.__getitem__, reverse=gain)
                expected = [
                    [
                        (entity, labels[j]),
                        (before, f"{original[j]:,}"),
                        (after, f"{original[j] + increments[j]:,}"),
                        ("净变化", str(increments[j])),
                        ("原表数据行", str(j + 1)),
                    ]
                    for j in ranking[:3]
                ]
                (positive if good else negative).append(
                    Case(
                        question,
                        {_HOME: markup},
                        _HOME,
                        entity,
                        "净变化",
                        gain,
                        variant,
                        expected if good else [],
                        not good,
                    )
                )
    return positive + negative


def change_metrics(planner: ResearchPlanner, seed: int) -> list[dict[str, Any]]:
    results = _run(planner, change_cases(seed))
    for sample in results:
        if sample["negative"]:
            sample["passed"] = (
                not sample["wrong_success"]
                and not sample["external"]
                and sample["stop"] in _REASONS[sample["layout"]]
            )
    return results
