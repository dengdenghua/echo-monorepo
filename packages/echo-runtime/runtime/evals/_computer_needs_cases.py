"""Shuffled lists of intended uses. No filenames, titles or prerequisite IDs in requests."""

from __future__ import annotations

import random
import re
import string
from typing import Any

from runtime.execution.suckers.computer_plan_needs import identifiers, parse_links
from runtime.execution.suckers.computer_plan_purpose import capability, format_choices

Spec = tuple[str, str, tuple[int, ...]]
Catalog = tuple[tuple[Spec, ...], ...]
Case = tuple[str, str, str, str]

# The order and keys below are for evaluation only. The gateway receives
# only the shuffled sentences. Distinguish same-format inputs by line number.
_EXPLICIT: Catalog = (
    (
        ("xlsx", "逐家记下展商订的面积和单价，让总租金按单元格公式算出来", ()),
        ("pptx", "挑租金最高的几个展位做现场放映，带讲者备注", (1,)),
        ("pdf", "把现场放映的每一页固定版式给参会人留存", (2,)),
    ),
    (
        ("docx", "为志愿者写一份轮班须知，让带队人能逐段加批注和留下修订痕迹", ()),
        ("pdf", "将轮班须知按原样打印，换电脑也不能变动分页", (1,)),
        ("pptx", "根据轮班须知用投影给新人逐页讲岗位分工", (1,)),
    ),
    (
        ("csv", "按日期导出公交打卡记录，每行的字段要用半角逗号隔开", ()),
        ("tsv", "校车打卡的数据来自另一个车队，字段用制表符隔开", ()),
        (
            "xlsx",
            "把公交和校车的打卡数据按天合在一起，用公式统计合计人次",
            (
                1,
                2,
            ),
        ),
        ("docx", "按每日合计写一篇出行观察，交编辑用修订和批注校阅", (3,)),
    ),
    (
        ("png", "画一枚松果徽章，边缘细节不能压坏，背景透明", ()),
        ("txt", "给旧读卡器写一段无格式纯字符的开机欢迎语", ()),
        (
            "pptx",
            "给开机欢迎语配上松果徽章，在活动投影上逐页亮相",
            (
                1,
                2,
            ),
        ),
    ),
    (
        ("xlsx", "各柜台的借书册数按月分列，用公式计算全年借阅量", ()),
        ("docx", "对照全年借阅量写一篇年度回顾，保留馆长的修订标记", (1,)),
        ("pdf", "把年度回顾固定字体和页边距供文印店打样", (2,)),
        ("pptx", "只挑借书册数高的柜台做交流会现场演示，配讲者备注", (1,)),
    ),
    (
        ("json", "存储每条步道的坐标，格式要能直接表示一组组嵌套数组", ()),
        ("png", "按步道坐标画一张透明背景的导览图", (1,)),
        ("md", "把导览图嵌进代码仓库的页面，保留井号标题和反引号代码块", (2,)),
    ),
    (
        ("xlsx", "登记水费，按楼栋分开页签，单元格带公式", ()),
        ("xlsx", "整合暖气费用，面积修改时楼层合计自动更新", ()),
        ("docx", "只把暖气费用写进采暖说明，允许住户添加批注并跟踪修订", (2,)),
    ),
    (
        ("docx", "记录访谈内容，排成可让作者修订和批注的分章长稿", ()),
        ("png", "画一张能叠在任意页面的透明背景小花图", ()),
        (
            "pdf",
            "将访谈内容和小花图排版在一起，固定字体和分页供书展印刷",
            (
                1,
                2,
            ),
        ),
    ),
    (
        ("xlsx", "Calculate freight totals with cell formulas for each shipment", ()),
        ("pptx", "Present the costliest shipments to the team with speaker notes", (1,)),
        ("pdf", "Lock the pagination of the team show for distribution", (2,)),
    ),
    (
        ("docx", "Write a guide to the gallery with footnotes and tracked changes", ()),
        ("pptx", "Use the gallery guide for a projector talk with presenter notes", (1,)),
        ("pdf", "Freeze the layout of the gallery guide with embedded fonts", (1,)),
    ),
    (
        ("csv", "Record lamination costs with commas between fields", ()),
        ("tsv", "Use a tab character between fields for binding costs", ()),
        (
            "xlsx",
            "Combine lamination and binding costs with formulas for totals",
            (
                1,
                2,
            ),
        ),
        ("pdf", "Prepare a fixed layout print copy of the combined totals", (3,)),
    ),
    (
        ("json", "Store seat codes by floor in a nested dictionary", ()),
        ("png", "Make a floor map from the seat codes with a transparent background", (1,)),
        ("docx", "Use the floor map in an illustrated visitor guide with tracked edits", (2,)),
    ),
    (
        ("docx", "Create stage directions with tracked changes and margin comments", ()),
        ("png", "Draw a transparent background stage logo", ()),
        (
            "pptx",
            "Turn the stage directions and logo into a show with speaker notes",
            (
                1,
                2,
            ),
        ),
        ("pdf", "Preserve the fonts in the stage directions for printing", (1,)),
    ),
    (
        ("txt", "Save a list of allowed keys as unformatted characters", ()),
        ("md", "Explain the allowed keys using hash headings and fenced code blocks", (1,)),
        ("pdf", "Preserve the page breaks of the explanation in the handout", (2,)),
    ),
    (
        ("xlsx", "Keep fuel charges with formulas for totals", ()),
        ("xlsx", "Track packaging sales in sheets with cell formulas", ()),
        ("pptx", "Use fuel charges alone in a projector talk with speaker notes", (1,)),
    ),
    (
        ("png", "Sketch a turtle with a transparent background for the museum", ()),
        ("docx", "Write a chapter about the estuary for tracked revisions", ()),
        (
            "pdf",
            "Combine the turtle and estuary chapter with a fixed page layout",
            (
                1,
                2,
            ),
        ),
    ),
)
_EVERYDAY: Catalog = (
    (
        ("xlsx", "给物业录各月的能耗，电价调整时图上各栋的费用要跟着变", ()),
        ("docx", "拿每栋的能耗写节能建议，给理事会用修订模式改字和留意见", (1,)),
        ("pdf", "把节能建议做成拿到任何电脑都不会错行的印刷件", (2,)),
    ),
    (
        ("xlsx", "商场每个楼层一页，品类销售会随每天流水更新，底下算总数", ()),
        ("pptx", "用销售的变化在例会上讲三分钟，翻页笔切换每一屏的内容", (1,)),
        ("docx", "根据销售数字准备给各楼层修改的经营方案，要能逐处看修改记录", (1,)),
    ),
    (
        ("csv", "把训练日志按人列在不同行，日期、项目和成绩之间放英文逗号", ()),
        ("json", "给计时器存赛道到圈速清单的映射，每圈都有多个属性", ()),
        (
            "xlsx",
            "把训练日志跟计时器里的圈速放在一个地方比，随时筛选并修改数值后重算平均",
            (
                1,
                2,
            ),
        ),
    ),
    (
        ("png", "做一个像素月亮小图案，贴在深色浅色照片上都不能带白框", ()),
        ("docx", "写中秋主持词，给策划逐段加批注和改动", ()),
        (
            "pptx",
            "把月亮和主持词放到晚会大屏，内容跟着遥控器一幕一幕出现",
            (
                1,
                2,
            ),
        ),
        ("pdf", "把主持词原样印出来，话筒旁边放一套", (2,)),
    ),
    (
        ("xlsx", "每天逐笔登记进货数量、单价，合计跟着每次修改走", ()),
        ("xlsx", "开两个页签登记退货，费用跟件数自动联动", ()),
        ("pptx", "仅用进货的合计做一场投影演讲，换页时要有过渡动画", (1,)),
    ),
    (
        ("xlsx", "每天逐笔登记进货数量、单价，合计跟着每次修改走", ()),
        ("xlsx", "开两个页签登记退货，费用跟件数自动联动", ()),
        ("pptx", "仅用退货的费用做一场投影演讲，换页时要有过渡动画", (2,)),
    ),
    (
        ("docx", "采访音响师，写成可逐段动笔修改、能留脚注的特写", ()),
        ("pptx", "把采访编成讲座现场放映的八屏要点，放映时逐条出现", (1,)),
        ("pdf", "把特写的每一页定下来，确保手机上看和纸上看分页一样", (1,)),
    ),
    (
        ("docx", "采访音响师，写成可逐段动笔修改、能留脚注的特写", ()),
        ("pptx", "把采访编成讲座现场放映的八屏要点，放映时逐条出现", (1,)),
        ("pdf", "把讲座八屏要点的每一页定下来，确保手机上看和纸上看分页一样", (2,)),
    ),
    (
        ("xlsx", "Keep one tab per team and recalculate their monthly scores on every edit", ()),
        ("pptx", "Use the team scores for a live talk with a clicker to reveal each round", (1,)),
        ("pdf", "Keep the talk pages exactly as they appeared on stage for the print shop", (2,)),
    ),
    (
        ("docx", "Write a feature with inline comments so an editor can see every revision", ()),
        (
            "pdf",
            "Make the feature easy to print anywhere with the same margins on every page",
            (1,),
        ),
        ("pptx", "Use the feature for a short audience talk with animated transitions", (1,)),
    ),
    (
        ("tsv", "Store one day per line with a single tab between date and temperature", ()),
        ("csv", "List one sensor per row with commas between ID and location", ()),
        (
            "xlsx",
            "Link sensor location to daily temperature in a series of tabs with editable trend charts",
            (
                1,
                2,
            ),
        ),
    ),
    (
        ("png", "Design a small pixel sticker that can sit on a photo with clear corners", ()),
        ("md", "Write a repository page with # for headings and triple backticks for samples", ()),
        (
            "docx",
            "Use the sticker and repository text in a review copy with footnotes for the editor",
            (
                1,
                2,
            ),
        ),
        ("pdf", "Prepare the review copy for printing so every margin stays the same", (3,)),
    ),
    (
        ("xlsx", "Track repairs on separate sheets with totals that update automatically", ()),
        ("xlsx", "Track rentals with editable charts that recalculate on change", ()),
        (
            "docx",
            "Turn the repair totals into an editable article with headings and footnotes",
            (1,),
        ),
    ),
    (
        ("xlsx", "Track repairs on separate sheets with totals that update automatically", ()),
        ("xlsx", "Track rentals with editable charts that recalculate on change", ()),
        (
            "docx",
            "Turn the rental charts into an editable article with headings and footnotes",
            (2,),
        ),
    ),
    (
        (
            "xlsx",
            "Keep an inventory of props and show the running cost after each price change",
            (),
        ),
        (
            "docx",
            "Use the props inventory in a stage manual for group review with margin comments",
            (1,),
        ),
        (
            "pdf",
            "Print the inventory on other machines with the same layout and font metrics",
            (1,),
        ),
    ),
    (
        (
            "xlsx",
            "Keep an inventory of props and show the running cost after each price change",
            (),
        ),
        (
            "docx",
            "Use the props inventory in a stage manual for group review with margin comments",
            (1,),
        ),
        (
            "pdf",
            "Print the stage manual on other machines with the same layout and font metrics",
            (2,),
        ),
    ),
)


def _build(items: Catalog, seed: int, group: str, *, paired: bool = False) -> tuple[Case, ...]:
    rng = random.Random(seed)
    cases = []
    previous: list[int] = []
    for i, rows in enumerate(items):
        order = list(range(len(rows)))
        rng.shuffle(order)
        if order == sorted(order):
            order.reverse()
        # Keep the same permutation in both versions of a minimal pair.
        if paired and i % 8 in (5, 7):
            order = previous
        previous = order
        introduction = (
            "帮我规划下面这些新文件，每行做一份。你来选格式、文件名和制作顺序。"
            if re.search(r"[一-龥]", rows[0][1])
            else "Plan these new files, one per line. Choose the file types, names and order."
        )
        goal = "\n".join([introduction, *("- " + rows[j][1] for j in order)])
        key = "|".join(
            suffix + (":" + "".join(map(str, parents)) if parents else "")
            for suffix, _, parents in rows
        )
        cases.append((f"{group}{i:02d}", goal, key, ""))
    return tuple(cases)


NEED_CASES = _build(_EXPLICIT, 48136, "specified") + _build(_EVERYDAY, 59372, "casual", paired=True)


def expected(index: int) -> tuple[list[str], list[list[int]]]:
    rows = (_EXPLICIT + _EVERYDAY)[index]
    sentences = [s.removeprefix("- ") for s in NEED_CASES[index][1].splitlines()[1:]]
    order = [sentences.index(text) + 1 for _, text, _ in rows]
    extensions = []
    inputs = []
    for i in range(1, len(order) + 1):
        suffix, _, refs = rows[order.index(i)]
        extensions.append(suffix)
        inputs.append(sorted(order[p - 1] for p in refs))
    return extensions, inputs


def check_items(index: int, result: dict[str, Any]) -> str:
    """One-to-one by original need, independent of output names or ordering."""
    types, inputs = expected(index)
    numbers = result.get("item_order")
    steps = result["steps"]
    if (
        not isinstance(numbers, list)
        or len(steps) != len(types)
        or any(type(n) is not int for n in numbers)
        or sorted(numbers) != list(range(1, len(types) + 1))
    ):
        return "items"
    for pos, (number, step) in enumerate(zip(numbers, steps, strict=True)):
        if step["file"].rsplit(".", 1)[-1].lower() != types[number - 1]:
            return "format"
        refs = step["requires"]
        if (
            any(type(p) is not int or not 1 <= p <= pos for p in refs)
            or sorted(numbers[p - 1] for p in refs) != inputs[number - 1]
        ):
            return "links"
    return "match"


def first_needs(index: int, formats: str | None, arrows: str | None) -> dict[str, Any]:
    """The second call has seen typed descriptions and possible inputs.

    The source evidence and checked formats assist that call, so it is
    scored separately from the first call and from the checked result.
    """
    types, inputs = expected(index)
    statuses: dict[str, Any] = {
        "model_formats": "invalid",
        "correct_types": 0,
        "model_links": "invalid",
        "correct_inputs": 0,
    }
    keys = list(string.ascii_uppercase[: len(types)])
    try:
        chosen = format_choices(formats or "", keys)
    except ValueError:
        return statuses
    count = sum(chosen[k].lower() == t for k, t in zip(keys, types, strict=True))
    statuses.update(correct_types=count, model_formats="match" if count == len(types) else "format")
    body = NEED_CASES[index][1].splitlines()[1:]
    kinds = [
        capability(s.removeprefix("- ")) or chosen[key] for s, key in zip(body, keys, strict=True)
    ]
    try:
        links = parse_links(arrows or "", identifiers(kinds))
    except ValueError:
        return statuses
    count = sum(
        [n + 1 for n in proposed] == refs for proposed, refs in zip(links, inputs, strict=True)
    )
    statuses.update(correct_inputs=count, model_links="match" if count == len(types) else "links")
    return statuses
