"""Two goals per directory. A misleading page shares one heading and repeats the menu."""

from __future__ import annotations

import html
import random

from ._computer_index_cases import IndexQuestion

# The first half is for development. Keep new pairs and menus in the second
# half independent when comparing planners. Nothing is imported by navigation.
_FIELDS = (
    (
        "Name",
        "Distance from Sun (AU)",
        "Astronomy",
        "Planets and dwarf planets",
        "Wing length",
        "Birdwatching",
        "Common songbirds",
    ),
    (
        "Region",
        "Power output (MW)",
        "Energy",
        "Generating stations",
        "Harvest area",
        "Agriculture",
        "Grain production",
    ),
    (
        "Place",
        "Platform count",
        "Railways",
        "Intercity stations",
        "Bed capacity",
        "Public health",
        "City hospitals",
    ),
    (
        "Year",
        "Visitor count",
        "Tourism",
        "Historic attractions",
        "Seats awarded",
        "Politics",
        "National elections",
    ),
    ("名称", "花期", "植物学", "园艺花卉图鉴", "翼展", "动物学", "鸟类形态图鉴"),
    ("地区", "降雨日数", "气象", "历史天气统计", "录取率", "教育", "高校招生情况"),
    ("编号", "最大载重", "物流运输", "货车型号对照表", "最低焦距", "摄影", "相机镜头参数表"),
    ("年份", "足球进球数", "运动", "联赛记录", "图书发行量", "出版", "畅销书年报"),
    (
        "Location",
        "Peak discharge",
        "Hydrology",
        "River stations",
        "Runway length",
        "Aviation",
        "Regional airports",
    ),
    (
        "Group",
        "Baking time",
        "Cooking",
        "Bread varieties",
        "Mast height",
        "Sailing",
        "Sailboat specifications",
    ),
    (
        "Model",
        "Max aperture",
        "Photography",
        "Lens specifications",
        "Fuel consumption",
        "Motoring",
        "Passenger vehicles",
    ),
    (
        "Country",
        "Grain exports",
        "Agriculture",
        "Wheat trade",
        "Native speakers",
        "Linguistics",
        "Regional dialects",
    ),
    ("城市", "影院数", "影视文化", "电影放映场所统计", "平均湿度", "天气", "气候年报"),
    ("品种", "采摘期", "果树种植", "果园品系对照表", "日产奶量", "畜牧", "奶牛饲养记录"),
    ("类别", "理论航程", "航空", "飞机技术参数", "热量", "营养", "常见食品成分表"),
    ("序号", "琴键数", "音乐", "键盘乐器规格", "满分成绩", "考试", "科目分值对照"),
)
_ARCHIVES = (
    ("Research forum", "Community library", "Discussion board", "Archives"),
    ("专题论坛", "社区资料库", "讨论区", "档案馆"),
)
_MORE = (
    (
        "Field notes",
        "Methods",
        "Spotlight",
        "Glossary",
        "About",
        "Help",
        "News",
        "Tutorials",
        "Software",
        "Projects",
        "Publications",
    ),
    (
        "现场记录",
        "方法",
        "观察",
        "词汇表",
        "关于我们",
        "帮助",
        "新闻",
        "教程",
        "软件",
        "项目",
        "出版物",
    ),
)


def recovery_questions(rng: random.Random) -> list[IndexQuestion]:
    questions = []
    for index, fields in enumerate(_FIELDS):
        questions.extend(_pair(rng, index, fields))
    rng.shuffle(questions)
    return questions


def _pair(rng: random.Random, index: int, fields: tuple[str, ...]) -> list[IndexQuestion]:
    key, field_a, section_a, label_a, field_b, section_b, label_b = fields
    zh = not key.isascii()
    start = f"https://lab-{rng.getrandbits(48):x}.invalid/"
    pages: dict[str, str] = {}

    def url() -> str:
        return start + f"{rng.getrandbits(64):x}/"

    def links(names: dict[str, str]) -> str:
        entries = list(names.items())
        rng.shuffle(entries)
        return (
            "<ul>"
            + "".join(
                f'<li><a href="{dest}">{html.escape(label)}</a></li>' for label, dest in entries
            )
            + "</ul>"
        )

    def table(field: str, values: list[tuple[str, str]]) -> str:
        data = "".join(f"<tr><td>{entry}</td><td>{v}</td></tr>" for entry, v in values)
        return (
            f"<table><thead><tr><th>{key}</th><th>{field}</th></tr></thead>"
            f"<tbody>{data}</tbody></table>"
        )

    def fillers(names: tuple[str, ...]) -> dict[str, str]:
        choices = {s: url() for s in names}
        for label, dest in choices.items():
            pages[dest] = f"<title>{html.escape(label)}</title><p>Atlas</p>"
        return choices

    archive = url()
    misleading = url()
    global_links = fillers(_MORE[int(zh)])
    global_links[_ARCHIVES[int(zh)][index % 4]] = archive
    global_links[key + ("查询" if zh else " index")] = misleading
    global_menu = links(global_links)
    pages[start] = "<title>Atlas</title>" + global_menu
    # A previously seen global menu gives no evidence of a local child.
    wrong = table("版本" if zh else "Edition", [(f"R{k}", str(2017 + k)) for k in range(1, 5)])
    pages[misleading] = "<title>Atlas</title>" + global_menu + wrong
    paired_fields = [q for q in _FIELDS if q[0].isascii() == key.isascii() and q[0] != key]
    pool = sorted({s for q in paired_fields for s in (q[2], q[5])} - {section_a, section_b})
    sections = fillers(tuple(rng.sample(pool, 5)))
    cards = sorted({s for q in paired_fields for s in (q[3], q[6])} - {label_a, label_b})
    result = []
    for field, subject, name in ((field_a, section_a, label_a), (field_b, section_b, label_b)):
        sub, goal_page = url(), url()
        sections[subject] = sub
        names = fillers(tuple(rng.sample(cards, 4)))
        names[name] = goal_page
        pages[sub] = f"<title>{subject}</title>" + links(names)
        rows = [(f"T{j}", str(rng.randint(20, 980))) for j in range(1, 5)]
        pages[goal_page] = f"<title>{name}</title>" + table(field, rows)
        goal = (
            f"在站内找到一张同时包含“{key}”和“{field}”两列的数据表，取前 2 行，保留全部列。"
            if zh
            else f'On this site, find a data table with both "{key}" and "{field}" columns. Take the first 2 rows and keep all columns.'
        )
        expected = [(key, entry, v, field, goal_page) for entry, v in rows[:2]]
        result.append(
            IndexQuestion(
                start,
                goal,
                pages,
                expected,
                "recovery-zh" if zh else "recovery",
                key,
                index,
                field,
                name,
                len(global_links),
                (archive, sub, goal_page),
            )
        )
    pages[archive] = "<title>Atlas</title>" + global_menu + links(sections)
    return result
