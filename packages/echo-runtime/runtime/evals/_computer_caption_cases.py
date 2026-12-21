"""Paired requests where only a visible card description identifies a table."""

from __future__ import annotations

import html
import random

from ._computer_index_cases import IndexQuestion

# Both tables exist on every site. Card names have no topic information.
_FIELDS = (
    ("District", "Daily Ridership", "Bus Stops"),
    ("县区", "耕地面积", "灌溉用水量"),
    ("Model", "Rated Torque", "Charging Time"),
    ("城市", "晴天数", "最高气温"),
    ("Campus", "Course Capacity", "Borrowing Limit"),
    ("车站", "客流量", "换乘距离"),
    ("Province", "Literacy Rate", "Unemployment Rate"),
    ("场馆", "展柜数量", "开放天数"),
    ("Department", "Weekly Hours", "Team Size"),
    ("产地", "储存期限", "采收季节"),
    ("Season", "Matches Played", "Goals Scored"),
    ("型号", "电池容量", "待机时长"),
)


def caption_questions(rng: random.Random) -> list[IndexQuestion]:
    questions = []
    for index, (key, left, right) in enumerate(_FIELDS):
        home = f"https://bulletins-{rng.getrandbits(48):x}.invalid/"
        size = (300, 321, 947, 960, 631, 475)[index % 6]
        shared = index % 4 >= 2
        zh = not key.isascii()
        titles = rng.sample(
            ["甲卷", "乙卷", "丙卷", "丁卷"]
            if zh
            else ["Blue Book", "Red Book", "Green Book", "Gray Book"],
            2,
        )
        pages = {}
        labels = []
        for n in range(size - 2):
            dest = home + f"{rng.getrandbits(64):x}/"
            stem = "往期简报" if zh else "Bulletin"
            label = f"{stem} {1900 + n // 12}-{1 + n % 12:02d}"
            if index % 3 == 2:
                label = key + " " + label
            labels.append(f'<a href="{dest}">{label}</a>')
            pages[dest] = "<title>Previous issue</title><p>Commentary</p>"
        rng.shuffle(labels)
        for pos, field, name in zip(
            (size - 2, rng.randrange(0, 23)), (left, right), titles, strict=True
        ):
            url = home + f"{rng.getrandbits(64):x}/"
            prefix = (key + ("和" if zh else " and ")) if shared else ""
            text = prefix + field + ("的年度对照数据" if zh else " for this year.")
            head, caption = html.escape(name), html.escape(text)
            if index % 3 == 0:
                card = f'<a href="{url}"><strong>{head}</strong><span>{caption}</span></a>'
            elif index % 3 == 1:
                badge = "4 行" if zh else "4 rows"
                card = f'<a href="{url}"><span>{head}</span><span>{caption}</span><span>{badge}</span></a>'
            else:
                card = f'<a href="{url}"><h3>{head}</h3><p>{caption}</p></a>'
            labels.insert(pos, card)
            rows = [(f"R{n}", f"{rng.randrange(1, 9999):04d}") for n in range(1, 5)]
            body = "".join(f"<tr><td>{a}</td><td>{b}</td></tr>" for a, b in rows)
            pages[url] = (
                f"<title>{head}</title><table><thead><tr><th>{key}</th><th>{field}</th></tr></thead><tbody>{body}</tbody></table>"
            )
            goal = (
                f"在站内找到一张同时包含“{key}”和“{field}”两列的数据表，取前 2 行，保留全部列。"
                if zh
                else f'On this site, find a data table with both "{key}" and "{field}" columns. Take the first 2 rows and keep all columns.'
            )
            expected = [(key, a, b, field, url) for a, b in rows[:2]]
            questions.append(
                IndexQuestion(
                    home,
                    goal,
                    pages,
                    expected,
                    "common" if shared else "distinct",
                    key,
                    index,
                    field,
                    name,
                    size,
                    (url,),
                )
            )
        if len(pages) != size:
            raise ValueError("duplicate bulletin destination")
        pages[home] = "<title>Annual bulletins</title><main>" + " ".join(labels) + "</main>"
    return questions
