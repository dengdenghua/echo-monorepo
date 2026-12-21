"""Rank on a per-item basis when no column contains the requested rate.

Each pair shares a full page, direction, unit and topic. Only the subject of
the numerator changes. A valid result must replace the winner, preserve both
inputs and detect a subsequent edit of a row outside the selection.
"""

from __future__ import annotations

import random
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from runtime.execution.suckers.browser_research_model import ResearchPlanner

from ._computer_bound_cases import ScopeCase, _run
from ._computer_metric_cases import _HOME, _table
from ._computer_ratio_cases import grade_ratios

# The answers never depend on the planner's parser or rendering routines.
# Last column: similar, but wrong basis.
_DOMAINS = (
    (
        "仓库",
        "个仓库",
        "我希望每名员工平均处理更多{}",
        "订单",
        "包裹",
        "员工",
        "员工人数",
        "仓库面积",
    ),
    ("场馆", "座场馆", "我想平均每场活动接待更多{}", "观众", "嘉宾", "活动", "活动场次", "展厅数"),
    (
        "团队",
        "支团队",
        "希望每个项目平均产生更少{}",
        "缺陷",
        "投诉",
        "项目",
        "项目数量",
        "员工人数",
    ),
    (
        "网点",
        "个网点",
        "我希望每台设备平均出现更少{}",
        "故障",
        "告警",
        "设备",
        "设备台数",
        "设备总价",
    ),
    (
        "农场",
        "个农场",
        "我想平均每棵果树收获更多{}",
        "苹果",
        "梨子",
        "果树",
        "果树棵数",
        "工人人数",
    ),
    (
        "书店",
        "家书店",
        "我希望每家分店平均售出更多{}",
        "图书",
        "杂志",
        "分店",
        "分店数量",
        "员工数",
    ),
    ("学院", "所学院", "我想每名教师平均指导更多{}", "学生", "课题", "教师", "教师人数", "班级数"),
    (
        "车队",
        "支车队",
        "希望平均每辆汽车完成更多{}",
        "行程",
        "任务",
        "汽车",
        "汽车辆数",
        "司机人数",
    ),
    (
        "Venue",
        "venues",
        "I want more {} per performance",
        "Tickets",
        "Bookings",
        "Performance",
        "Performances",
        "Seats",
    ),
    (
        "Bakery",
        "bakeries",
        "I prefer fewer {} per delivery",
        "Complaints",
        "Refunds",
        "Delivery",
        "Deliveries",
        "Drivers",
    ),
    (
        "Workshop",
        "workshops",
        "I would like more {} per technician",
        "Repairs",
        "Inspections",
        "Technician",
        "Technicians",
        "Shifts",
    ),
    (
        "Studio",
        "studios",
        "I prefer more {} per project",
        "Sketches",
        "Drafts",
        "Project",
        "Projects",
        "Artists",
    ),
)


def _everyday(
    seed: int,
    index: int,
    alternate: bool,
    reject: bool,
    *,
    domain: tuple[str, ...] | None = None,
    omit: str = "",
) -> ScopeCase:
    subject, group, template, a, b, unit, basis, distractor = domain or _DOMAINS[index]
    english = subject.isascii()
    upper = b if alternate else a
    measure = upper + "/" + unit
    purpose = template.format(upper.lower())
    higher = "更多" in purpose or " more " in purpose
    goal = purpose + (
        f". Shortlist 3 {group}. You choose the metric."
        if english
        else f"，帮我选 3 {group}，指标你来定。"
    )
    top = upper if english else upper + "数"
    left = a if english else a + "数"
    right = b if english else b + "数"
    headers = [subject, left, right, basis, distractor]
    rng = random.Random(591 * seed + index)
    rng.shuffle(headers)
    # Neither set of totals should explain the answer, and the two rates
    # must lead to different winners on this particular table.
    data: list[dict[str, str]] = []

    def winner(field: str, base: str) -> int:
        def value(i: int) -> Decimal:
            row = data[i]
            return Decimal(row[field]) / (Decimal(row[base]) if base else Decimal(1))

        return sorted(range(len(data)), key=value, reverse=higher)[0]

    for _ in range(200):
        data.clear()
        for n in rng.sample(range(101, 999), 11):
            x, y, z, w = rng.sample(range(6, 360), 4)
            data.append(
                {
                    subject: (f"Example {n}" if english else f"样本{n}"),
                    left: str(x),
                    right: str(y),
                    basis: str(z),
                    distractor: str(w),
                }
            )
        if (
            len({winner(left, basis), winner(right, basis), winner(left, ""), winner(right, "")})
            == 4
        ):
            break
    else:
        raise ValueError("insufficient_average_contrast")
    scores = [Decimal(r[top]) / Decimal(r[basis]) for r in data]
    order = sorted(range(len(data)), key=scores.__getitem__, reverse=higher)
    last = data[order[-1]]
    layout = "calculated"
    if reject:
        if index % 4 == 0:
            headers.remove(basis)
            layout = "missing basis"
        elif index % 4 == 1:
            last[basis] = "0"
            layout = "zero in tail"
        elif index % 4 == 2:
            last[top] += "%"
            layout = "percentage in tail"
        else:
            last[basis] += " kg"
            layout = "unit on one count"
    if omit:
        headers.remove(omit)
    rows = [[(h, r[h]) for h in headers] for r in data]
    answer = []
    for i in order[:3]:
        value = scores[i].quantize(Decimal("0.000001"), rounding=ROUND_HALF_UP)
        answer.append([*rows[i], (measure, format(value, "f").rstrip("0").rstrip("."))])
    html = "<title>Records</title>" + _table(headers, rows)
    drift = html.replace(f">{last[subject]}<", ">Revised<", 1)
    return ScopeCase(
        goal,
        {_HOME: html},
        _HOME,
        subject,
        measure,
        higher,
        layout,
        answer,
        reject,
        drift=drift,
        purpose=purpose,
    )


def everyday_cases(seed: int) -> list[ScopeCase]:
    return [
        _everyday(seed, i, other, bad)
        for bad in (False, True)
        for i in range(len(_DOMAINS))
        for other in (False, True)
    ]


def everyday_rankings(planner: ResearchPlanner, seed: int) -> list[dict[str, Any]]:
    return grade_ratios(_run(planner, everyday_cases(seed)))
