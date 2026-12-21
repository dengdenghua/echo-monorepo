"""Same landing page and same first column, two different data requests."""

from __future__ import annotations

import html
import random
from dataclasses import dataclass

# Both true data pages are present for each goal. The planner only sees the
# live directory. The in-memory site and the expected rows are independent
# of the code that chooses a link or identifies a visible table.
_PAIRS = (
    ("Region", "Airports", "Airport Traffic Table", "Harbors", "Harbor Statistics"),
    ("State", "Districts", "District Enrollment List", "Parks", "Park Access Chart"),
    ("Area", "Glaciers", "Glacier Length Table", "Islands", "Island Reference"),
    ("Year", "Tournaments", "Tournament Schedule", "Champions", "Champion Register"),
    ("Period", "Satellites", "Satellite Orbit Table", "Telescopes", "Telescope Data"),
    ("Month", "Ships", "Ship Arrival Chart", "Flights", "Flight Schedule"),
    ("District", "Clinics", "Clinic Comparison", "Hospitals", "Hospital Capacity Table"),
    ("Zone", "Trains", "Train Timetable", "Platforms", "Platform Guide"),
    ("Code", "Engines", "Engine Performance Chart", "Batteries", "Battery Capacity Table"),
    ("Type", "Watches", "Watch Size Chart", "Clocks", "Clock Dimensions"),
    ("County", "Branches", "Branch Locations", "Offices", "Office Register"),
    ("Group", "Species", "Species Checklist", "Habitats", "Habitat Index"),
    ("Edition", "Prize Winners", "Prize Winner List", "Finalists", "Finalist Statistics"),
    ("Country", "National Symbols", "National Symbol Table", "Languages", "Language Map"),
    ("Section", "Course Titles", "Course Title Index", "Course Credits", "Course Credit Chart"),
    ("Grade", "Reading Levels", "Reading Level Guide", "Test Scores", "Test Score Distribution"),
    ("序号", "曲目", "年度曲目一览表", "场馆", "各地场馆查询表"),
    ("年份", "公路里程", "各地公路里程统计", "铁路里程", "全国铁路里程汇总表"),
    ("区域", "藏品", "博物馆藏品目录", "展厅", "各馆展厅一览"),
    ("级别", "学分", "基础课程学分表", "学费", "年度学费一览表"),
    ("编号", "发车时刻", "各站发车时刻表", "票价", "城际票价对照表"),
    ("项目", "换算系数", "计量单位换算系数表", "公差", "加工公差查询表"),
    ("省区", "日照时数", "年均日照时数统计", "平均气温", "各地平均气温一览"),
    ("类型", "灌溉面积", "各地区灌溉面积汇总", "降水量", "全国降水量统计表"),
)


@dataclass(frozen=True)
class IndexQuestion:
    start: str
    goal: str
    pages: dict[str, str]
    expected: list[tuple[str, str, str, str, str]]
    layout: str
    key: str
    pair: int
    heading: str
    title: str
    size: int
    route: tuple[str, ...] = ()


def index_questions(
    rng: random.Random, en: tuple[str, ...], zh: list[str], *, dense: bool = False
) -> list[IndexQuestion]:
    trials = []
    for pair, (key, field_a, title_a, field_b, title_b) in enumerate(_PAIRS):
        chinese = not key.isascii()
        fillers = zh if chinese else en
        start = f"https://lab-{rng.getrandbits(48):x}.invalid/"
        size = ((321, 452, 639, 904) if dense else (72, 120, 360, 80))[pair % 4]
        # Fillers are shared with other menu tasks. Vary the qualifiers to
        # avoid an artificial single repeated "more" link at the cutoff.
        tags = (
            ("资料", "目录", "概况", "统计", "年报", "简史", "入门", "汇总")
            if chinese
            else (
                "Data",
                "Index",
                "Overview",
                "Statistics",
                "Report",
                "Background",
                "Guide",
                "List",
            )
        )
        other = {name + ("" if chinese else " ") + tag for name in fillers for tag in tags}
        if dense:
            # A common column is mentioned in hundreds of unrelated titles.
            # Both true links stay present while the second heading changes.
            # Alternate between full labels and singular/qualified entries.
            other = {f"{key} {entry} {year}" for entry in other for year in (2022, 2023, 2024)}
            if pair % 2 == 0:
                title_a = f"{key} / {field_a}"
                title_b = f"{key} / {field_b}"
        labels = [title_a, title_b] + rng.sample(sorted(other - {title_a, title_b}), size - 2)
        rng.shuffle(labels)
        urls = {s: start + f"{rng.getrandbits(64):x}/" for s in labels}
        if len(set(urls.values())) != size:
            raise ValueError("duplicate_index_entry")
        links = "".join(
            f'<li><a href="{url}">{html.escape(name)}</a></li>' for name, url in urls.items()
        )
        page_title = "参考资料" if chinese else "Reference directory"
        pages = {start: f"<title>{page_title}</title><ul>{links}</ul>"}
        answers = {title_a: field_a, title_b: field_b}
        for title, url in urls.items():
            field = answers.get(title, "备注" if chinese else "Notes")
            rows = [(f"R{j}", f"{rng.randrange(1000, 9999):04}") for j in range(1, 5)]
            body = "".join(f"<tr><td>{name}</td><td>{amount}</td></tr>" for name, amount in rows)
            pages[url] = (
                f"<title>{html.escape(title)}</title><table><thead><tr><th>{key}</th>"
                f"<th>{field}</th></tr></thead><tbody>{body}</tbody></table>"
            )
            if title in answers:
                goal = (
                    f"在站内找到一张同时包含“{key}”和“{field}”两列的数据表，取前 2 行，保留全部列。"
                    if chinese
                    else f'On this site, find a data table with both "{key}" and "{field}" columns. Take the first 2 rows and keep all columns.'
                )
                expected = [(key, name, amount, field, url) for name, amount in rows[:2]]
                trials.append(
                    IndexQuestion(
                        start,
                        goal,
                        pages,
                        expected,
                        ("dense-" if dense else "") + ("pair-zh" if chinese else "pair"),
                        key,
                        pair,
                        field,
                        title,
                        size,
                    )
                )
    rng.shuffle(trials)
    return trials
