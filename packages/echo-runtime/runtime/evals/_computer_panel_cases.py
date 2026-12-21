"""Unfamiliar tab layouts for the offline browser transfer trial."""

from __future__ import annotations

import random
from dataclasses import dataclass

# A fresh field and label set. Only the shell's visible names precede navigation.
PANEL_TOPICS = (
    (
        ("Run Time Minutes", "Film Releases"),
        ("Maximum Takeoff Weight", "Passenger Aircraft"),
        ("Annual Tuition", "University Courses"),
        ("Total Hull Length", "Ocean Liners"),
        ("Caffeine per Serving", "Hot Beverages"),
        ("Focal Length", "Photography Equipment"),
        ("Teeth per Inch", "Hand Saws"),
        ("Adult Life Span", "Butterflies"),
    ),
    (
        ("累计进球数", "足球射手榜"),
        ("日均供水量", "自来水厂"),
        ("每晚房价", "海滨度假村"),
        ("单集播放量", "网络剧集"),
        ("每小时起降架次", "航站楼"),
        ("耕地保有量", "乡镇农业"),
        ("每百公里电耗", "纯电轿车"),
        ("总藏品数", "博物馆名录"),
    ),
)


PanelTopics = tuple[tuple[tuple[str, str], ...], tuple[tuple[str, str], ...]]

# More distractors and different subjects. The model sees no answer key.
FIELD_PANELS: PanelTopics = (
    (
        ("Number of Strings", "Orchestral Instruments"),
        ("Daily Ridership", "Metro Lines"),
        ("Crater Diameter", "Lunar Features"),
        ("Seed Germination Days", "Garden Vegetables"),
        ("Frames per Second", "Video Modes"),
        ("Rated Lift Capacity", "Mobile Cranes"),
        ("First Edition Year", "Classic Novels"),
        ("Seats per Auditorium", "City Cinemas"),
        ("Sugar per Slice", "Bakery Cakes"),
        ("Baggage Allowance", "Airline Fares"),
        ("Summit Elevation", "Mountain Trails"),
        ("Pixels per Inch", "Laptop Displays"),
    ),
    (
        ("年接诊人次", "综合医院"),
        ("最大吃水深度", "集装箱船"),
        ("积雪厚度", "滑雪场"),
        ("出租率", "写字楼"),
        ("馆藏册数", "公共图书馆"),
        ("亩产鲜果", "柑橘园"),
        ("每秒读写次数", "固态硬盘"),
        ("峰值发电功率", "风力机组"),
        ("研究法辛烷值", "车用汽油"),
        ("单圈用时", "方程式锦标赛"),
        ("公交换乘次数", "通勤路线"),
        ("每克蛋白质含量", "营养食品"),
    ),
)


@dataclass(frozen=True)
class PanelPage:
    start: str
    goal: str
    pages: dict[str, str]
    expected: list[tuple[str, str, str, str, str]]
    layout: str
    tab: str


def panel_page(rng: random.Random, i: int, groups: PanelTopics = PANEL_TOPICS) -> PanelPage:
    zh = i >= len(groups[0])
    topics = groups[int(zh)]
    heading, answer = (groups[0] + groups[1])[i]
    root = f"https://lab-{rng.getrandbits(48):x}.invalid/"
    landing = root + (f"{rng.getrandbits(48):x}/" if i % 2 else "")
    pages = {}
    if landing != root:
        link = "数据分类" if zh else "Data tables"
        pages[root] = f'<a href="{landing}">{link}</a>'
    labels = [label for _, label in topics]
    labels.append("概况" if zh else "Overview")
    selected = labels[-1]
    rng.shuffle(labels)
    controls = []
    panels = []
    expected = []
    record = "记录" if zh else "Record"
    rank = (i // 2) % 2
    for name in labels:
        current = name == selected
        tid = f"t{rng.getrandbits(56):x}"
        controls.append(
            f'<button type="button" role="tab" aria-controls="{tid}" '
            f'aria-selected="{str(current).lower()}">{name}</button>'
        )
        column = heading if name == answer else ("样本数" if zh else "Sample Size")
        items = [(f"P{rng.randrange(10000, 99999)}", v) for v in rng.sample(range(10, 100), 5)]
        body = "".join(f"<tr><td>{k}</td><td>{v}</td></tr>" for k, v in items)
        if name == answer:
            order = sorted(items, key=lambda item: -item[1]) if rank else items
            expected = [(heading, k, str(v), heading, landing) for k, v in order[:2]]
        panels.append(
            f'<section role="tabpanel" id="{tid}"{"" if current else " hidden"}>'
            f"<table><thead><tr><th>{record}</th><th>{column}</th></tr></thead>"
            f"<tbody>{body}</tbody></table></section>"
        )
    pages[landing] = (
        '<div role="tablist">'
        + "".join(controls)
        + "</div>"
        + "".join(panels)
        + """
    <script>
    for(const tab of document.querySelectorAll('[role=tab]')){
      tab.addEventListener('click',()=>{
        for(const other of document.querySelectorAll('[role=tab]')){
          other.setAttribute('aria-selected',String(other===tab));
          document.getElementById(other.getAttribute('aria-controls')).hidden=other!==tab;
        }
      });
    }
    </script>"""
    )
    if zh:
        sort = f"按“{heading}”降序" if rank else ""
        goal = f"在站内找到一张包含“{heading}”列的数据表，{sort}取前 2 行，保留全部列。"
    else:
        query = f'the 2 rows with the highest "{heading}"' if rank else "the first 2 rows"
        goal = f'On this site, find a data table with a "{heading}" column. Take {query} and keep all columns.'
    return PanelPage(root, goal, pages, expected, "panels-zh" if zh else "panels", answer)
