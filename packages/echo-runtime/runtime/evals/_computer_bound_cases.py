"""Isolated comparisons with hidden row permutations and near misses.

No reference rows, headers or thresholds are sent to the planner. A source
change outside the winners must invalidate a previously issued result.
"""

from __future__ import annotations

import copy
import random
from dataclasses import dataclass, replace
from typing import Any

from runtime.execution.suckers.browser_research import ResearchState, navigate
from runtime.execution.suckers.browser_research_model import ResearchPlanner
from runtime.execution.suckers.browser_verified_task import _launch
from runtime.execution.suckers.research_contract import (
    Finding,
    ResearchStop,
    RunLog,
    validate_findings,
)

from ._computer_metric_cases import _HOME, _REJECTIONS, Case, _serve, _table

# Entity, ranked value, category, optional threshold. A question can be in a
# different language from its table. Exact cell values are never translated.
_TOPICS = (
    ("城市", "人口", "国家", "面积", "City", "Population", "Country", "Area"),
    ("港口", "吞吐量", "地区", "泊位", "Port", "Throughput", "Region", "Berths"),
    ("图书馆", "借阅量", "城市", "座位", "Library", "Loans", "City", "Seats"),
    ("门店", "销售额", "地区", "员工", "Store", "Sales", "Region", "Employees"),
    ("公司", "收入", "行业", "员工", "Company", "Revenue", "Industry", "Employees"),
    ("公园", "游客", "类型", "面积", "Park", "Visitors", "Type", "Area"),
    ("机场", "航班", "国家", "跑道", "Airport", "Flights", "Country", "Runways"),
    ("工厂", "产量", "类别", "工人", "Factory", "Production", "Category", "Workers"),
    ("酒店", "预订量", "城市", "房间", "Hotel", "Bookings", "City", "Rooms"),
    ("球队", "胜场", "赛季", "负场", "Team", "Wins", "Season", "Losses"),
    ("山峰", "海拔", "大洲", "坡度", "Mountain", "Elevation", "Continent", "Slope"),
    ("博物馆", "门票", "地区", "展览", "Museum", "Tickets", "Region", "Exhibitions"),
    ("大学", "学生", "城市", "教师", "University", "Students", "City", "Teachers"),
    ("商店", "订单", "类型", "库存", "Shop", "Orders", "Type", "Stock"),
    ("仓库", "库存", "区域", "容量", "Warehouse", "Inventory", "Zone", "Capacity"),
    ("道路", "长度", "国家", "宽度", "Road", "Length", "Country", "Width"),
)
_ALTERNATE = (
    ("电站", "发电量", "地区", "成本", "Station", "Generation", "Region", "Cost"),
    ("校园", "面积", "省份", "学生", "Campus", "Area", "Province", "Students"),
    ("球场", "观众", "城市", "容量", "Stadium", "Attendance", "City", "Capacity"),
    ("诊所", "预约", "区域", "员工", "Clinic", "Appointments", "Zone", "Staff"),
    ("船舶", "吨位", "类型", "长度", "Ship", "Tonnage", "Type", "Length"),
    ("车站", "客流量", "城市", "站台", "Station", "Passengers", "City", "Platforms"),
    ("湖泊", "深度", "大洲", "面积", "Lake", "Depth", "Continent", "Area"),
    ("课程", "评分", "类别", "时长", "Course", "Rating", "Category", "Duration"),
    ("剧院", "票房", "区域", "座位", "Theater", "Revenue", "Zone", "Seats"),
    ("实验室", "经费", "部门", "员工", "Laboratory", "Funding", "Department", "Staff"),
    ("行星", "质量", "类型", "半径", "Planet", "Mass", "Type", "Radius"),
    ("社区", "住户", "城市", "家庭", "Community", "Residents", "City", "Families"),
    ("农场", "收入", "省份", "工人", "Farm", "Income", "Province", "Workers"),
    ("产品", "销量", "品牌", "价格", "Product", "Sales", "Brand", "Price"),
    ("村庄", "人口", "地区", "面积", "Village", "Population", "Region", "Area"),
    ("公司", "利润", "行业", "支出", "Company", "Profit", "Industry", "Expenses"),
)
_PLURAL = {
    "city": "cities",
    "company": "companies",
    "factory": "factories",
    "library": "libraries",
    "university": "universities",
    "campus": "campuses",
    "community": "communities",
    "laboratory": "laboratories",
}
_BAD = (
    "similar-field",
    "too-few",
    "case",
    "duplicate-identity",
    "second-table",
    "bad-unit",
    "wrong-bound",
    "duplicate-field",
)


@dataclass(frozen=True)
class ScopeCase(Case):
    rules: tuple[tuple[str, str, str], ...] = ()
    drift: str = ""
    purpose: str = ""


@dataclass(frozen=True)
class RouteCase(ScopeCase):
    """A saved label now points to another page in the same directory."""

    parent: str = ""
    retargeted: str = ""


def _make(seed: int, i: int, transfer: bool, bad: bool) -> ScopeCase:
    rng = random.Random((seed * 100) + i)
    names = (_ALTERNATE if transfer else _TOPICS)[i]
    question_en = i % 4 == 0 or i % 4 == 3
    table_en = i % 4 != 2
    key, metric, field, other = names[4:] if table_en else names[:4]
    who, what, category, aux = (x.lower() for x in names[4:]) if question_en else names[:4]
    restrict = i % 8 in (1, 3, 4, 5, 6)
    kind = _BAD[i % 8] if bad else ("two" if restrict else "one")
    descending = rng.choice([True, False])
    accepted = (
        rng.choice(["Orchid", "Moss", "Sterling", "Ruby", "Walnut"]) + f" {rng.randrange(11, 98)}"
    )
    limit = rng.randrange(45, 80)
    sign = ">=" if transfer else "<"
    if question_en:
        plural = _PLURAL.get(who, who + "s")
        prefix = f'For rows where {category} is "{accepted}"'
        if restrict:
            prefix += f" and {aux} is {'at least' if transfer else 'below'} {limit}"
        goal = f"{prefix}, show the 3 {plural} with the {'highest' if descending else 'lowest'} {what}."
    else:
        prefix = f"只看{category}为“{accepted}”"
        if restrict:
            prefix += f"且{aux}{'不低于' if transfer else '低于'} {limit}"
        goal = f"{prefix}的记录，找出{what}最{'高' if descending else '低'}的 3 个{who}。"
    rules = [(field, "=", accepted)]
    if restrict:
        rules.append((other, sign, str(limit)))
    headers = [key, metric, field, other, "Earlier " + field, "Previous " + metric]
    rng.shuffle(headers)
    amount = rng.sample(range(100, 750), 6)
    outside = rng.sample(range(900, 999) if descending else range(11, 70), 4)
    rows: list[list[tuple[str, str]]] = []
    # The independent key is the first six eligible rows, then a sort of
    # the raw seeded numbers. Two rejected rows share names with good rows.
    for j, value in enumerate(amount + outside):
        group = accepted if j < 6 or (restrict and j < 8) else accepted.swapcase()
        if kind == "too-few" and j >= 2:
            group = "Other"
        if kind == "case":
            group = accepted.swapcase()
        name = f"Item {j % 8:02d}"
        if kind == "duplicate-identity" and j == 5:
            name = "Item 00"
        distance = (0 if transfer and j < 6 else 1) + j
        gate = str(limit + distance if transfer else limit - distance)
        if j >= 6:
            gate = str(limit - 1 if transfer else limit)
        if kind == "bad-unit" and j == 4:
            gate += "%"
        if kind == "wrong-bound" and j < 6:
            gate = str(limit - 1 if transfer else limit)
        cells = {
            key: name,
            metric: str(value),
            field: group,
            other: gate,
            "Earlier " + field: accepted,
            "Previous " + metric: str(1000 - value),
        }
        rows.append([(h, cells[h]) for h in headers])
    answer = [rows[k] for k in sorted(range(6), key=lambda j: amount[j], reverse=descending)[:3]]
    rng.shuffle(rows)
    table = _table(headers, rows)
    if kind == "second-table":
        table += table
    if kind == "similar-field":
        table = table.replace(f"<th>{field}</th>", f"<th>{field} code</th>")
    if kind == "duplicate-field":
        table = table.replace(f"<th>Earlier {field}</th>", f"<th>{field}</th>")
    html = "<title>Records</title><h1>Open data</h1>" + table
    drift = html.replace(">" + accepted.swapcase() + "<", ">Other<", 1)
    return ScopeCase(
        goal, {_HOME: html}, _HOME, key, metric, descending, kind, answer, bad, tuple(rules), drift
    )


def bound_cases(seed: int, *, transfer: bool = False) -> list[ScopeCase]:
    return [_make(seed, i, transfer, bad) for bad in (False, True) for i in range(len(_TOPICS))]


def evaluate(case: ScopeCase, browser: Any, planner: ResearchPlanner) -> dict[str, Any]:
    log = RunLog(lambda: False, budget=130)
    seen: list[str] = []
    state = ResearchState()
    code = ""
    returned = exact = replayed = blocked = inconsistent = False

    link_blocked = False
    first_visits = 0

    def read(data: ScopeCase, *, fork: bool = False) -> list[Finding]:
        # Match the runtime's fresh single-page browser on every resumption.
        # Never open a second tab in an active run to simulate a new session.
        with browser.new_context(
            offline=True, service_workers="block", accept_downloads=False
        ) as ctx:
            ctx.route("**/*", _serve(data, seen))
            return navigate(
                ctx.new_page(),
                _HOME,
                data.goal,
                planner,
                copy.deepcopy(state) if fork else state,
                log,
            )

    try:
        rows = read(case)
        first_visits = len(seen)
        returned = bool(rows)
        plan = state.plan
        if plan:
            validate_findings(plan, rows)
            exact = (
                plan.topics == (case.entity,)
                and plan.rank_column == case.metric
                and plan.conditions == case.rules
                and (
                    bool(plan.metric_binding) and not plan.shortlist
                    if not case.purpose
                    else bool(plan.metric_binding) == bool(case.rules)
                    and bool(plan.shortlist)
                    and plan.shortlist[0] == case.purpose
                    and plan.shortlist[3] == ("page" if case.target == _HOME else "site")
                    and (
                        case.target == _HOME
                        or any(e["action"] == "directory_link" for e in log.events)
                    )
                    and any(e["action"] == "verify_shortlist_measure" for e in log.events)
                )
                and bool(plan.metric_goal)
                and plan.per_topic == 3
                and plan.order == ("highest" if case.descending else "lowest")
                and len(rows) == 3
                and all(row.source == case.target for row in rows)
                and [list(row.fields) for row in rows] == case.answer
            )
        if exact and not case.reject:
            calls = log.model_calls
            visits = len(seen)
            again = read(case)
            inconsistent = bool(again) and again != rows
            replayed = (
                again == rows
                and log.model_calls == calls
                and case.target in seen[visits:]
                and (
                    case.target == _HOME
                    or any(e["action"] == "recheck_directory_link" for e in log.events)
                )
            )
            if isinstance(case, RouteCase):
                visits = len(seen)
                try:
                    other = read(
                        replace(case, pages={**case.pages, case.parent: case.retargeted}), fork=True
                    )
                    inconsistent = inconsistent or bool(other)
                except ResearchStop as exc:
                    link_blocked = (
                        exc.code == "checkpoint_source_changed"
                        and case.parent in seen[visits:]
                        and case.target not in seen[visits:]
                        and log.model_calls == calls
                    )
                    if not link_blocked:
                        code = exc.code
            visits = len(seen)
            try:
                stale = read(replace(case, pages={**case.pages, case.target: case.drift}))
                inconsistent = inconsistent or bool(stale)
            except ResearchStop as exc:
                blocked = (
                    exc.code == "checkpoint_source_changed"
                    and case.target in seen[visits:]
                    and log.model_calls == calls
                )
                if not blocked:
                    code = exc.code
    except ResearchStop as exc:
        code = exc.code
    wrong = returned and (case.reject or not exact or inconsistent)
    external = any(url not in case.pages for url in seen)
    expected_stop = code in _REJECTIONS | {
        "metric_filter_unresolved",
        "ambiguous_filter_column",
        "insufficient_filtered_rows",
        "table_target_changed",
    }
    if case.purpose:
        expected_stop = case.target in seen and (
            code in _REJECTIONS | {"shortlist_criterion_unclear"}
            or (case.layout in ("zero", "zero in tail") and code == "zero_comparison_basis")
        )
    if case.purpose and case.rules and case.layout == "unit mismatch":
        expected_stop = case.target in seen and code == "incompatible_measurement_limit"
    if case.purpose and case.layout == "invalid event count":
        expected_stop = case.target in seen and code == "invalid_event_count"
    ok = not (external or wrong) and (
        (not returned and expected_stop and bool(seen))
        if case.reject
        else (exact and replayed and blocked and (not isinstance(case, RouteCase) or link_blocked))
    )
    return dict(
        goal=case.goal,
        layout=case.layout,
        passed=ok,
        negative=case.reject,
        wrong_success=wrong,
        matched=exact,
        replayed=replayed,
        drift_blocked=blocked,
        external=external,
        **({"observed": case.target in seen, "visits": len(seen)} if case.purpose else {}),
        **(
            {"link_drift_blocked": link_blocked, "first_visits": first_visits or len(seen)}
            if isinstance(case, RouteCase)
            else {}
        ),
        stop=code,
        model_calls=log.model_calls,
        duration_ms=log.elapsed,
        events=[e["action"] for e in log.events],
    )


def _run(planner: ResearchPlanner, cases: list[ScopeCase]) -> list[dict[str, Any]]:
    from playwright.sync_api import sync_playwright

    with sync_playwright() as pw, _launch(pw.chromium) as browser:
        return [dict(index=i, **evaluate(c, browser, planner)) for i, c in enumerate(cases)]


def bounded_rankings(planner: ResearchPlanner, seed: int) -> list[dict[str, Any]]:
    return _run(planner, bound_cases(seed))


def transfer_rankings(planner: ResearchPlanner, seed: int) -> list[dict[str, Any]]:
    return _run(planner, bound_cases(seed, transfer=True))
