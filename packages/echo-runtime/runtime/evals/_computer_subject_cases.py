"""Two-hop trials where the second column changes the subject, not the menu."""

from __future__ import annotations

import html
import random

from ._computer_index_cases import IndexQuestion

# Neither requested measure is spelled out in the title of its table.
# Include a related single-value tool or article for every topic.
_SUBJECTS = (
    ("Year", "Gold medals", "Summer Games results", "Seats won", "Election results"),
    (
        "Country",
        "Native speakers",
        "Language distribution map",
        "Life expectancy",
        "Health statistics",
    ),
    ("City", "Gate count", "Airport reference table", "Lines in service", "Subway network chart"),
    ("Day", "Wind speed", "Weather chart", "High water", "Tide timetable"),
    ("Island", "Wing span", "Bird identification chart", "Canopy height", "Forest inventory"),
    ("Category", "Stride length", "Running form guide", "Beats per minute", "Heart rate chart"),
    ("Group", "Proton count", "Periodic table", "Orbital period", "Solar system chart"),
    ("Model", "Exposure time", "Shutter settings chart", "Focal length", "Lens comparison table"),
    (
        "Grade",
        "Tensile strength",
        "Steel properties table",
        "Calorific value",
        "Fuel comparison chart",
    ),
    ("Year", "Audience share", "Television rankings", "Circulation", "Newspaper statistics"),
    ("District", "Class size", "School statistics", "Beds available", "Hospital directory"),
    ("Month", "Runoff depth", "River flow chart", "Sunshine hours", "Climate statistics"),
    ("年份", "借阅量", "图书馆统计表", "上座率", "剧场演出年表"),
    ("省份", "耕地面积", "农业普查表", "客运量", "交通年报"),
    ("月份", "最高水位", "河流监测数据", "花期", "植物观赏日历"),
    ("地区", "新生人数", "校园概况一览表", "通车里程", "公路统计表"),
    ("编号", "琴弦数量", "乐器参数对照表", "音节数", "诗歌格律表"),
    ("日期", "涨停家数", "股市行情统计", "到港艘次", "航运日报"),
    ("型号", "净重 kg", "承运包装规格表", "续航 km", "电动汽车参数一览"),
    ("物种", "体长 mm", "昆虫形态图鉴", "发芽率", "种子试验记录表"),
    ("序号", "熔点 °C", "金属材料对照表", "电压 V", "电池性能一览表"),
    ("站点", "降雨量 mm", "气象数据表", "海拔 m", "地形测绘成果表"),
    ("类别", "波长 nm", "可见光谱对照表", "转速 rpm", "电机规格查询表"),
    ("产品", "容量 mL", "量杯规格表", "厚度 mm", "板材参数查询表"),
)


def subject_questions(rng: random.Random) -> list[IndexQuestion]:
    questions = []
    for pair, fields in enumerate(_SUBJECTS):
        questions.extend(_subjects_for_site(rng, pair, fields))
    rng.shuffle(questions)
    return questions


def _subjects_for_site(
    rng: random.Random, pair: int, fields: tuple[str, ...]
) -> list[IndexQuestion]:
    key, a, left, b, right = fields
    questions: list[IndexQuestion] = []
    zh = not key.isascii()
    translated = zh and pair >= 18
    english_home = not zh or translated
    start = f"https://lab-{rng.getrandbits(48):x}.invalid/"
    pages: dict[str, str] = {}

    def address() -> str:
        return start + f"{rng.getrandbits(64):x}/"

    def menu(labels: dict[str, str]) -> str:
        items = list(labels.items())
        rng.shuffle(items)
        return (
            "<ul>"
            + "".join(f'<li><a href="{url}">{html.escape(label)}</a></li>' for label, url in items)
            + "</ul>"
        )

    def fillers(labels: tuple[str, ...]) -> dict[str, str]:
        entries = {label: address() for label in labels}
        for label, url in entries.items():
            pages[url] = f"<title>{html.escape(label)}</title><p>Overview</p>"
        return entries

    level_one = fillers(
        (
            "Latest articles",
            "About",
            "Contact",
            "Help center",
            "Reviews",
            "What's new",
            "News",
            "Interviews",
            "Training",
            "Shop",
        )
        if english_home
        else (
            "首页",
            "近期活动",
            "关于我们",
            "联系我们",
            "帮助中心",
            "新闻动态",
            "专栏",
            "精选评论",
            "博客",
            "访谈",
        )
    )
    heading = (
        ("Calculators & Tools", "Reference library", "Charts and tables", "Tools & Resources")[
            pair % 4
        ]
        if english_home
        else ("数据中心", "工具箱", "参考资料")[pair % 3]
    )
    hub = address()
    pages[start] = "<title>Atlas</title>" + menu({**level_one, heading: hub})
    route = [hub]
    if translated:
        localized = address()
        switches = {
            **fillers(("Español", "Italiano", "Français", "Deutsch", "日本語")),
            "简体中文": localized,
        }
        pages[hub] = (
            "<title>Atlas | Resources</title><details><summary>EN</summary>"
            + menu(switches)
            + "</details>"
            + menu(
                fillers(
                    (
                        "About",
                        "Contact",
                        "Press releases",
                        "Tools",
                        "Tutorials",
                        "Calculators",
                        "Overview",
                        "News",
                    )
                )
            )
        )
        route.append(localized)

    # Other genuine topic titles and near-duplicate tools compete
    # with both choices. Never put an answer's address in the goal.
    pool = [
        t
        for q in _SUBJECTS
        if q[0].isascii() == key.isascii() and q[0] != key
        for t in (q[2], q[4])
    ]
    other = rng.sample(sorted(set(pool) - {left, right}), 8)
    related = (
        (left[:2] + "计算器", right[:2] + "计算器", "联系我们", "返回首页")
        if zh
        else (
            left.split()[0] + " calculator",
            right.split()[0] + " calculator",
            "About",
            "News",
        )
    )
    branch = fillers((*other, *related))
    for title in (left, right):
        branch[title] = address()
    pages[route[-1]] = "<title>Atlas</title>" + menu(branch)
    for name, field in ((left, a), (right, b)):
        url = branch[name]
        rows = [(f"T{j}", str(rng.randrange(100, 1000))) for j in range(1, 6)]
        body = "".join(f"<tr><td>{entry}</td><td>{amount}</td></tr>" for entry, amount in rows)
        pages[url] = (
            f"<title>{html.escape(name)}</title><table><thead><tr><th>{key}</th><th>{field}</th>"
            f"</tr></thead><tbody>{body}</tbody></table>"
        )
        goal = (
            f"在站内找到一张同时包含“{key}”和“{field}”两列的数据表，取前 2 行，保留全部列。"
            if zh
            else f'On this site, find a data table with both "{key}" and "{field}" columns. Take the first 2 rows and keep all columns.'
        )
        layout = "locale-zh" if translated else "subject-zh" if zh else "subject"
        expected = [(key, entry, amount, field, url) for entry, amount in rows[:2]]
        questions.append(
            IndexQuestion(
                start,
                goal,
                pages,
                expected,
                layout,
                key,
                pair,
                field,
                name,
                len(branch),
                (*route, url),
            )
        )
    return questions
