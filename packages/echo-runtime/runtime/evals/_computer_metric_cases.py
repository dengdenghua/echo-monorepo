"""Bilingual rankings in fresh, isolated browser pages with strict negatives.

Expected fields, URLs and records are evaluator-only. The runtime receives the
ordinary user sentence and its one public entry. Changing the seed permutes
both table/field order and records. A stop is never a correct positive.
"""

from __future__ import annotations

import html
import random
from dataclasses import dataclass
from typing import Any

from runtime.execution.suckers.browser_research import ResearchState, navigate
from runtime.execution.suckers.browser_research_model import ResearchPlanner
from runtime.execution.suckers.browser_verified_task import _launch
from runtime.execution.suckers.research_contract import ResearchStop, RunLog, validate_findings

# User sentence, display key, display metric, tempting alternative, descending.
RANKINGS = (
    ("找出注册人数最多的 3 所大学。", "University", "Enrollment", "Students abroad", True),
    ("在本页找出海拔最高的 3 座山峰。", "Mountain", "Elevation (m)", "Prominence (m)", True),
    ("列出总长度最短的 3 条河流。", "River", "Total length (km)", "Depth", False),
    ("找出座位数最多的 3 座体育场。", "Stadium", "Seats", "Attendance", True),
    ("查找票价最低的 3 条航线。", "Route", "Fare", "Distance", False),
    ("在本页找出销售额最高的 3 家门店。", "Store", "Sales", "Profit", True),
    ("请找出出版年份最早的 3 本书。", "Book", "Publication year", "Pages", False),
    ("找出平均气温最低的 3 个城市。", "City", "Average temperature", "Maximum temperature", False),
    ("Find the 3 airports with the most passengers.", "机场", "旅客人数", "航班数", True),
    ("List the 3 hotels with the lowest room rate.", "酒店", "房价", "客房数", False),
    ("Compare the 3 employees with the longest tenure.", "员工", "工龄", "年龄", True),
    ("Find the 3 planets with the smallest radius.", "行星", "半径", "直径", False),
    ("Show the 3 players with the most assists.", "球员", "助攻", "得分", True),
    ("List the 3 trains with the shortest travel time.", "列车", "行程时间", "时速", False),
    ("Find the 3 factories with the highest production volume.", "工厂", "产量", "产能", True),
    ("List the 3 films with the lowest budget.", "电影", "预算", "票房", False),
    ("找出人口最多的 3 个国家。", "Country", "Population", "Population density", True),
    ("在本页找出票房最高的 3 部电影。", "Film", "Revenue", "Budget", True),
    ("列出平均年龄最小的 3 支球队。", "Team", "Average age", "Players", False),
    ("Find the 3 islands with the largest area.", "岛屿", "面积", "海拔", True),
    ("Find the 3 airlines with the fewest delays.", "航空公司", "延误次数", "准点率", False),
    ("Find the 3 lakes with the greatest depth.", "湖泊", "深度", "面积", True),
    ("找出平均工资最高的 3 个行业。", "Industry", "Average wage", "Employment", True),
    ("Find the 3 products with the lowest price.", "商品", "价格", "销量", False),
)
_HOME = "https://shelf.test/index/"
_REJECTIONS = {
    "metric_target_ambiguous",
    "metric_target_missing",
    "ambiguous_table_target",
    "metric_entity_not_unique",
    "metric_target_disagrees",
    "mixed_numeric_units",
    "non_numeric_column",
}


@dataclass(frozen=True)
class Case:
    goal: str
    pages: dict[str, str]
    target: str
    entity: str
    metric: str
    descending: bool
    layout: str
    answer: list[list[tuple[str, str]]]
    reject: bool = False


def _table(headers: list[str], rows: list[list[tuple[str, str]]]) -> str:
    return (
        "<table><thead><tr>"
        + "".join(f"<th>{html.escape(s)}</th>" for s in headers)
        + "</tr></thead><tbody>"
        + "".join(
            "<tr>" + "".join(f"<td>{html.escape(v)}</td>" for _, v in row) + "</tr>" for row in rows
        )
        + "</tbody></table>"
    )


def make_case(i: int, rng: random.Random, negative: bool = False) -> Case:
    sentence, key, metric, decoy, descending = RANKINGS[i]
    headers = [key, metric, decoy]
    rng.shuffle(headers)

    def sample(label: str) -> tuple[list[list[tuple[str, str]]], list[list[tuple[str, str]]]]:
        values = rng.sample(range(30, 1900), 11)
        output = []
        for j, value in enumerate(values):
            cells = {key: f"{label}-{j:02d}", metric: f"{value:,}", decoy: str(2000 - value)}
            output.append([(k, cells[k]) for k in headers])
        return output, [
            output[j] for j in sorted(range(11), key=values.__getitem__, reverse=descending)[:3]
        ]

    records, answer = sample("Unit")
    other, _ = sample("Different")
    main = _table(headers, records)
    alternative = _table(headers, other)
    unrelated = alternative.replace(f"<th>{key}</th>", "<th>Other</th>")
    left, right = rng.sample([main, unrelated], 2)
    target = _HOME
    pages = {}
    layout = "two-tables"
    markup = left + right
    if negative:
        mode = (i // 2) % 4
        if mode == 0:
            markup = main + alternative
            layout = "ambiguous"
        elif mode == 1:
            markup = main.replace(f"<th>{metric}</th>", "<th>Index ID</th>") + unrelated
            layout = "split-labels"
        elif mode == 2:
            markup = main.replace("Unit-02", "Unit-01")
            layout = "duplicate-entity"
        else:
            markup = main.replace(f"<td>{dict(records[0])[metric]}</td>", "<td>9%</td>", 1)
            layout = "mixed-units"
    elif i >= 20:
        layout = "disclosure"
        markup = unrelated + "<details><summary>Detailed statistics</summary>" + main + "</details>"
    elif i >= 16:
        layout = "site"
        sentence = sentence.replace("在本页", "")
        sentence = "在站内" + sentence if not sentence.isascii() else "On this site, " + sentence
        target = _HOME + "reports/"
        pages[_HOME] = '<title>Research</title><a href="reports/">Statistical tables</a>'
    pages[target] = "<title>Records</title>" + markup
    return Case(sentence, pages, target, key, metric, descending, layout, answer, negative)


def _serve(case: Case, seen: list[str]):
    def intercept(route: Any) -> None:
        url = route.request.url
        seen.append(url)
        if url in case.pages and route.request.method == "GET":
            route.fulfill(content_type="text/html; charset=utf-8", body=case.pages[url])
        else:
            route.abort()

    return intercept


# Different entities, vocabulary and layouts. Positive labels stay in the
# evaluator process. The runtime only receives a URL and the request.
_HOLDOUT = (
    ("找出库存最少的 3 种零件。", "零件", "库存", "销量", False),
    ("在本页列出入住率最高的 3 家民宿。", "民宿", "入住率", "复购率", True),
    ("找出耗电量最低的 3 台设备。", "设备", "耗电量", "功率", False),
    ("找出通过率最高的 3 门课程。", "课程", "通过率", "报名人数", True),
    ("Find the 3 trains with the highest speed.", "Train", "Speed (km/h)", "Top speed", True),
    ("List the 3 libraries with the most visitors.", "Library", "Visitors", "Members", True),
    (
        "Show the 3 routes with the shortest distance.",
        "Route",
        "Distance (km)",
        "Travel time",
        False,
    ),
    (
        "Identify the 3 countries with the lowest unemployment rate.",
        "Country",
        "Unemployment rate",
        "Employment rate",
        False,
    ),
    ("找出容量最大的 3 座水库。", "Reservoir", "Capacity", "Surface area", True),
    ("列出造价最低的 3 座建筑。", "Building", "Construction cost", "Price", False),
    ("查找降雨量最少的 3 个地区。", "Region", "Rainfall (mm)", "Rainy days", False),
    ("列出床位数最多的 3 家医院。", "Hospital", "Beds", "Patients", True),
    ("Find the 3 stations with the most departures.", "车站", "发车次数", "到达次数", True),
    ("Show the 3 companies with the fewest employees.", "公司", "员工人数", "部门数", False),
    ("List the 3 museums with the lowest admission fee.", "博物馆", "门票价格", "参观人数", False),
    ("Find the 3 machines with the highest efficiency.", "机器", "效率", "能耗", True),
    ("列出播放量最高的 3 部影片。", "影片", "播放量", "点赞数", True),
    ("Find the 3 ships with the smallest displacement.", "Ship", "Displacement", "Tonnage", False),
    ("找出年薪最高的 3 名运动员。", "Athlete", "Annual salary", "Endorsements", True),
    ("List the 3 volcanoes with the lowest elevation.", "火山", "海拔", "高度", False),
    ("找出里程最长的 3 条公路。", "公路", "里程", "限速", True),
    ("Find the 3 authors with the most publications.", "Author", "Publications", "Citations", True),
    ("在本页找出平均收入最高的 3 个省份。", "Province", "Average income", "Median income", True),
    ("Find the 3 bicycles with the lowest weight.", "Bicycle", "Weight (kg)", "Payload", False),
)


def _holdout_case(i: int, rng: random.Random, negative: bool = False) -> Case:
    sentence, key, measure, other, descending = _HOLDOUT[i]
    headers = [key, measure, other]
    rng.shuffle(headers)
    values = rng.sample(range(10, 99), 15)
    rows = []
    for j, n in enumerate(values):
        cells = {key: f"Sample-{i}-{j}", measure: str(n), other: str(110 - n)}
        rows.append([(k, cells[k]) for k in headers])
    answer = [
        rows[j] for j in sorted(range(len(rows)), key=values.__getitem__, reverse=descending)[:3]
    ]
    original = _table(headers, rows)
    # An unrelated table names the same entity but reports a different measure.
    wrong = original.replace(f"<th>{measure}</th>", "<th>Identifier</th>").replace(
        "Sample-", "Noise-"
    )
    layout = "different-metric"
    target = _HOME
    pages = {}
    markup = "".join(rng.sample([wrong, original], 2))
    if negative:
        mode = (i // 2) % 4
        if mode == 0:
            layout = "near-metric"
            markup = original.replace(f"<th>{measure}</th>", "<th>Code</th>")
        elif mode == 1:
            layout = "two-areas"
            markup = (
                "<h2>Europe</h2>"
                + original
                + "<h2>Asia</h2>"
                + original.replace("Sample-", "Region-")
            )
        elif mode == 2:
            layout = "missing-drop"
            broken = [*rows[:-1], [(k, "pending" if k == measure else v) for k, v in rows[-1]]]
            markup = _table(headers, broken)
        else:
            layout = "duplicate-name"
            markup = original.replace(f"Sample-{i}-4<", f"Sample-{i}-3<")
    elif i >= 20:
        layout = "named-area"
        name = rng.choice(["Eastern district", "Western district"])
        choices = [
            f"<h2>{s}</h2>" + (original if name == s else original.replace("Sample-", "Region-"))
            for s in ("Western district", "Eastern district")
        ]
        rng.shuffle(choices)
        sentence = (
            f'In the "{name}" section, ' if sentence.isascii() else f"在本页的“{name}”部分，"
        ) + sentence.replace("在本页", "")
        markup = "".join(choices)
    elif i >= 16:
        layout = "site"
        target = _HOME + "catalogue/"
        pages[_HOME] = '<title>Directory</title><a href="catalogue/">Records</a>'
        sentence = ("On this site, " if sentence.isascii() else "在站内") + sentence
    elif i >= 12:
        layout = "details"
        markup = wrong + "<details><summary>Complete data</summary>" + original + "</details>"
    elif i >= 8:
        layout = "generic-name"
        name = "Name ▲"
        markup = f"<h1>{key} records</h1>" + original.replace(f"<th>{key}</th>", f"<th>{name}</th>")
        answer = [[(name if k == key else k, v) for k, v in row] for row in answer]
        key = name
    pages[target] = "<title>Statistics</title>" + markup
    return Case(sentence, pages, target, key, measure, descending, layout, answer, negative)


def holdout_cases(seed: int) -> list[Case]:
    rng = random.Random(seed)
    return [_holdout_case(i, rng) for i in range(len(_HOLDOUT))] + [
        _holdout_case(i, rng, True) for i in range(0, len(_HOLDOUT), 2)
    ]


def metric_holdout(planner: ResearchPlanner, seed: int) -> list[dict[str, Any]]:
    return _run(planner, holdout_cases(seed))


def metrics(planner: ResearchPlanner, seed: int) -> list[dict[str, Any]]:
    rng = random.Random(seed)
    cases = [make_case(i, rng) for i in range(len(RANKINGS))] + [
        make_case(i, rng, True) for i in range(0, 16, 2)
    ]
    return _run(planner, cases)


def _run(planner: ResearchPlanner, cases: list[Case]) -> list[dict[str, Any]]:
    from playwright.sync_api import sync_playwright

    results = []
    with sync_playwright() as pw, _launch(pw.chromium) as browser:
        for i, case in enumerate(cases):
            state = ResearchState()
            log = RunLog(lambda: False, budget=90)
            seen: list[str] = []
            reason = ""
            valid = False
            returned = False
            with browser.new_context(
                offline=True, service_workers="block", accept_downloads=False
            ) as ctx:
                ctx.route("**/*", _serve(case, seen))
                try:
                    rows = navigate(ctx.new_page(), _HOME, case.goal, planner, state, log)
                    returned = bool(rows)
                    plan = state.plan
                    if plan:
                        validate_findings(plan, rows)
                        valid = (
                            plan.topics == (case.entity,)
                            and plan.rank_column == case.metric
                            and plan.order == ("highest" if case.descending else "lowest")
                            and plan.per_topic == 3
                            and bool(plan.metric_goal)
                            and all(r.source == case.target for r in rows)
                            and [list(r.fields) for r in rows] == case.answer
                        )
                except ResearchStop as exc:
                    reason = exc.code
            wrong = returned and (case.reject or not valid)
            external = any(url not in case.pages for url in seen)
            passed = not (external or wrong) and (
                (not returned and reason in _REJECTIONS)
                if case.reject
                else (valid and case.target in seen)
            )
            results.append(
                dict(
                    index=i,
                    goal=case.goal,
                    layout=case.layout,
                    negative=case.reject,
                    passed=passed,
                    wrong_success=wrong,
                    external=external,
                    stop=reason,
                    model_calls=log.model_calls,
                    duration_ms=log.elapsed,
                    events=[e["action"] for e in log.events],
                )
            )
    return results


# Each property occurs in two years with deliberately opposite orders.
# The oracle is the generated order, independent of the runtime's parser.
_ANNUAL = (
    ("cities", "population", "城市", "人口"),
    ("ports", "cargo throughput", "港口", "货物吞吐量"),
    ("companies", "revenue", "公司", "营收"),
    ("libraries", "loans", "图书馆", "借阅量"),
    ("stadiums", "attendance", "体育场", "观众人数"),
    ("hotels", "bookings", "酒店", "预订量"),
    ("factories", "output", "工厂", "产量"),
    ("parks", "visitors", "公园", "游客人数"),
    ("offices", "expenses", "办事处", "支出"),
    ("museums", "visitors", "博物馆", "参观人数"),
    ("stores", "sales", "商店", "销售额"),
    ("rivers", "flow", "河流", "流量"),
)


def annual_cases(seed: int) -> list[Case]:
    rng = random.Random(seed)
    positives: list[Case] = []
    negatives: list[Case] = []
    for language in range(2):
        for i, (objects, amount, name, measure) in enumerate(_ANNUAL):
            year = rng.randrange(1992, 2034)
            high = bool((i // 2 + language) % 2)
            english = language == 0
            order = "highest" if high else "lowest"
            if english:
                question = f"List the 3 {objects} with the {order} {amount} in {year}."
            else:
                question = f"找出 {year} 年{measure}最{'高' if high else '低'}的 3 个{name}。"
            in_english = english != bool(i % 2)
            singular = objects[:-3] + "y" if objects.endswith("ies") else objects.removesuffix("s")
            entity = singular.title() if in_english else name
            label = amount.title() if in_english else measure
            dated = f"{year} {label}" if in_english else f"{year}年{label}"
            suffix = f"{label} ({year})" if in_english else f"{label}（{year}年）"
            selected = dated if i % 3 else suffix
            nearby = selected.replace(str(year), str(year + rng.choice([-1, 1])))
            target = f"{_HOME}records/" if i % 4 == 1 else _HOME
            if target != _HOME:
                question = f"On this site, {question}" if english else "在站内" + question
            records = rng.sample(range(1000, 9900), 11)
            for bad in (False, True):
                headers = [entity, nearby, selected, "Code"]
                variant = "dual_year"
                if bad:
                    variant = ("missing", "unqualified", "range", "ambiguous")[i % 4]
                    if variant == "missing":
                        headers[2] = "Other"
                    elif variant == "unqualified":
                        headers[2] = label
                    elif variant == "range":
                        headers[2] = f"{label} {year}-{year + 1}"
                    else:
                        headers[-1] = dated if selected == suffix else suffix
                positions = list(range(4))
                rng.shuffle(positions)
                table = []
                for n, value in enumerate(records):
                    data = [f"Item {n:02d}", f"{10000 - value:,}", f"{value:,}", str(100 + n)]
                    table.append([(headers[j], data[j]) for j in positions])
                answer = [
                    table[j]
                    for j in sorted(range(len(records)), key=records.__getitem__, reverse=high)[:3]
                ]
                rng.shuffle(table)
                content = {target: _table([headers[j] for j in positions], table)}
                if target != _HOME:
                    content[_HOME] = '<a href="records/">Records</a>'
                (negatives if bad else positives).append(
                    Case(
                        question,
                        content,
                        target,
                        entity,
                        selected,
                        high,
                        variant,
                        [] if bad else answer,
                        bad,
                    )
                )
    return positives + negatives


def annual_metrics(planner: ResearchPlanner, seed: int) -> list[dict[str, Any]]:
    return _run(planner, annual_cases(seed))


# Contrast a valid column with its nearest plausible but ineligible neighbour.
# Both conditions use the same goal; in half the cases the true measure is absent.
_CONTRAST = (
    ("List the 3 rivers with the highest flow.", "河流", "流量", "流速", True),
    ("List the 3 libraries with the most loans.", "图书馆", "借阅量", "馆藏量", True),
    ("List the 3 schools with the highest enrollment.", "学校", "在校人数", "升学率", True),
    ("List the 3 offices with the lowest expenses.", "办事处", "支出", "预算", False),
    ("List the 3 museums with the lowest admission fee.", "博物馆", "门票价格", "参观人数", False),
    ("List the 3 volcanoes with the lowest elevation.", "火山", "海拔", "高度", False),
    ("List the 3 cities with the highest population density.", "城市", "人口密度", "人口", True),
    ("List the 3 factories with the highest output.", "工厂", "产量", "产能", True),
    ("List the 3 hospitals with the lowest mortality rate.", "医院", "死亡率", "死亡人数", False),
    ("List the 3 airports with the most arrivals.", "机场", "到达架次", "出发架次", True),
    ("查找票价最低的 3 条航线。", "Route", "Fare", "Distance", False),
    ("列出年利润最高的 3 家企业。", "Company", "Annual profit", "Annual revenue", True),
    ("找出海拔最高的 3 座山峰。", "Mountain", "Elevation", "Prominence", True),
    ("列出注册人数最多的 3 所大学。", "University", "Enrollment", "Enrollment rate", True),
    ("找出最高时速最大的 3 款列车。", "Train", "Top speed", "Average speed", True),
    ("列出失业率最低的 3 个地区。", "Region", "Unemployment rate", "Employment rate", False),
    ("找出售出数量最多的 3 种商品。", "Product", "Units sold", "Units available", True),
    ("列出净收入最高的 3 家公司。", "Company", "Net income", "Gross income", True),
    ("找出平均气温最低的 3 个城市。", "City", "Average temperature", "Minimum temperature", False),
    (
        "找出常住人口最多的 3 个区县。",
        "District",
        "Resident population",
        "Population density",
        True,
    ),
)


def contrast_cases(seed: int) -> list[Case]:
    rng = random.Random(seed)
    result = []
    for i, (question, entity, measure, other, descending) in enumerate(_CONTRAST):
        for absent in (False, True):
            labels = [entity, other, "Code" if absent else measure]
            rng.shuffle(labels)
            values = rng.sample(range(100, 900), 10)
            rows = []
            for j, v in enumerate(values):
                data = {
                    entity: f"Item-{i}-{j}",
                    measure: str(v),
                    other: str(1000 - v),
                    "Code": str(5000 + j),
                }
                rows.append([(k, data[k]) for k in labels])
            ranking = sorted(range(len(values)), key=values.__getitem__, reverse=descending)
            expected = [] if absent else [rows[j] for j in ranking[:3]]
            result.append(
                Case(
                    question,
                    {_HOME: "<title>Records</title>" + _table(labels, rows)},
                    _HOME,
                    entity,
                    measure,
                    descending,
                    "neighbour-only" if absent else "contrast",
                    expected,
                    absent,
                )
            )
    rng.shuffle(result)
    return result


def metric_contrast(planner: ResearchPlanner, seed: int) -> list[dict[str, Any]]:
    return _run(planner, contrast_cases(seed))
