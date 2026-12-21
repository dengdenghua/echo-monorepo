"""Input-only tasks in two sets. Never put the answer key or order in model prompts."""

from __future__ import annotations

import random
from typing import Any

FileSpec = tuple[str, str, str, tuple[int, ...]]
SetOfTasks = tuple[tuple[FileSpec, ...], ...]

# Each item is title, preferred extension, intended use, and direct source
# indices in an independently supplied valid order. Only titles and intended
# uses occur in the user's list. Its order is shuffled before any trial.
_FUNCTIONS: SetOfTasks = (
    (
        ("摊位", "xlsx", "每个摊位的销量和单价各占一列，用公式计算小计", ()),
        ("讲解", "pptx", "从摊位的销售数字里选亮点，例会在投影幕上逐页讲给大家", (1,)),
        ("传阅", "pdf", "把讲解的每页固定版式，拿到不同打印店也不能跑版", (2,)),
        ("复盘", "docx", "根据摊位的数字写几段原因，留给组员修订和批注", (1,)),
    ),
    (
        ("时序", "json", "让程序按设备名查采样值，每台设备下面都有一个嵌套数组", ()),
        ("报表", "xlsx", "按时序的记录套公式统计每日合计，能调列宽和插入图表", (1,)),
        ("月刊", "docx", "用报表中的合计写一篇可以按段落做修订标记的长文", (2,)),
        ("定稿", "pdf", "锁定月刊的字体和分页，交给印厂直接出样", (3,)),
    ),
    (
        ("预算", "xlsx", "各科目分列，填单元格公式计算结余", ()),
        ("执行", "xlsx", "分月登记已付和应付，各行自动加总", ()),
        (
            "差异",
            "pptx",
            "用预算和执行的数字做逐页投影的对比，给评审会讲解",
            (
                1,
                2,
            ),
        ),
    ),
    (
        ("岗位", "docx", "写岗位分工和责任细则，要保留修订痕迹，允许逐段批注", ()),
        ("入场", "pdf", "把岗位的内容排成固定页，打印给每位同事，换电脑也不变", (1,)),
        ("培训", "pptx", "提炼岗位里的重点，培训时投影逐页讲解", (1,)),
        ("手卡", "pdf", "把培训每页按原样固定字体和分页后交给文印店", (3,)),
    ),
    (
        ("货架", "csv", "用半角逗号隔开货架号和数量，第一行是字段名", ()),
        ("扫码", "json", "设备按编码读取含商品数组和嵌套属性的对象", ()),
        (
            "盘点",
            "xlsx",
            "合并货架和扫码两边的值，插入公式并以数据透视表复核",
            (
                1,
                2,
            ),
        ),
        ("提要", "pptx", "只取盘点里的差异图例，放在会议大屏上逐页讲", (3,)),
    ),
    (
        ("采风", "txt", "给只能读无格式纯字符的老机器，一条语录一行", ()),
        ("街景", "png", "无损保留街道示意图，底色透明，方便贴到其他图片上", ()),
        (
            "通讯",
            "docx",
            "从采风挑一段引语，配上街景，写成编辑能开启修订跟踪的文章",
            (
                1,
                2,
            ),
        ),
    ),
    (
        ("明细", "tsv", "每行两列，中间只用一个 Tab 字符隔开，导入旧系统", ()),
        ("汇率", "json", "程序按日期取值，用带嵌套对象的键值对保存每日汇率", ()),
        (
            "核算",
            "xlsx",
            "读明细与汇率，按行用公式把各项费用折成同一种货币",
            (
                1,
                2,
            ),
        ),
        ("呈报", "pdf", "把核算的所有页面固定排版，留给印厂照版输出", (3,)),
    ),
    (
        ("指南", "md", "在项目里查看，保留井号标题、反引号代码块和星号列表的源码", ()),
        ("说明", "docx", "基于指南里的步骤写成可修订批注的图文长稿", (1,)),
        ("印样", "pdf", "保持说明每一页的行距字体和版式，供各地店面统一印刷", (2,)),
        ("内训", "pptx", "用指南里的原始步骤逐页给工程师做投影培训", (1,)),
    ),
    (
        (
            "Sales",
            "xlsx",
            "A row per shop with units and prices in cells and formulas for totals",
            (),
        ),
        (
            "Pitch",
            "pptx",
            "Show highlights from Sales on a projector, one screen at a time, with speaker notes",
            (1,),
        ),
        (
            "Print",
            "pdf",
            "Freeze every page of Pitch for the print shop to reproduce without reflow",
            (2,),
        ),
        (
            "Analysis",
            "docx",
            "Use Sales to write a long article for editors to mark up with tracked changes",
            (1,),
        ),
    ),
    (
        (
            "Sensors",
            "json",
            "A nested object keyed by sensor ID with an array of readings for our parser",
            (),
        ),
        (
            "Trends",
            "xlsx",
            "Build a pivot table from Sensors and let analysts recalculate with cell formulas",
            (1,),
        ),
        (
            "Review",
            "docx",
            "Turn Trends into several pages of prose with tracked edits and margin comments",
            (2,),
        ),
        (
            "Proof",
            "pdf",
            "Preserve the fonts and page breaks of Review for an exact copy at the print shop",
            (3,),
        ),
    ),
    (
        ("Plan", "xlsx", "Enter the expected cost per item and total it using cell formulas", ()),
        (
            "Actual",
            "xlsx",
            "Make a pivot table for the costs paid each month with formula totals",
            (),
        ),
        (
            "Variance",
            "pptx",
            "Compare Plan against Actual for a meeting using a projector, click transitions and presenter notes",
            (
                1,
                2,
            ),
        ),
    ),
    (
        (
            "Duties",
            "docx",
            "Draft several pages of responsibilities that colleagues can revise with tracked changes",
            (),
        ),
        ("Door", "pdf", "Keep the page layout of Duties fixed across printers and platforms", (1,)),
        (
            "Training",
            "pptx",
            "Present the key points of Duties one screen at a time with a projector and speaker notes",
            (1,),
        ),
        (
            "Cards",
            "pdf",
            "Lock the pagination from Training so the printer cannot change the layout",
            (3,),
        ),
    ),
    (
        (
            "Stock",
            "csv",
            "One row per product, using commas between fields, starting with a header",
            (),
        ),
        (
            "Scan",
            "json",
            "A nested object holding an array of scanned products for a program to read",
            (),
        ),
        (
            "Audit",
            "xlsx",
            "Reconcile Stock and Scan with formulas in cells and a pivot table",
            (
                1,
                2,
            ),
        ),
        (
            "Meeting",
            "pptx",
            "Present just the chart from Audit using a projector and speaker notes",
            (3,),
        ),
    ),
    (
        (
            "Quotes",
            "txt",
            "One quote per line as unformatted characters readable in any basic text editor",
            (),
        ),
        (
            "Map",
            "png",
            "A lossless street diagram with transparent background and an alpha channel",
            (),
        ),
        (
            "Story",
            "docx",
            "Use Quotes and Map for an article that can be revised using tracked changes",
            (
                1,
                2,
            ),
        ),
    ),
    (
        (
            "Lines",
            "tsv",
            "Separate the two fields in each record with exactly one tab character",
            (),
        ),
        (
            "Rates",
            "json",
            "A nested dictionary of rate objects keyed by date that software can parse",
            (),
        ),
        (
            "Costs",
            "xlsx",
            "Use Lines and Rates to calculate totals in cells using formulas",
            (
                1,
                2,
            ),
        ),
        ("Press", "pdf", "Fix the layout of Costs with embedded fonts for printing", (3,)),
    ),
    (
        (
            "Guide",
            "md",
            "Use hash headings and fenced code blocks in a source document rendered on GitHub",
            (),
        ),
        (
            "Manual",
            "docx",
            "Write up the process from Guide for tracked revisions and paragraph comments",
            (1,),
        ),
        (
            "Edition",
            "pdf",
            "Preserve page breaks in Manual across devices for the print shop",
            (2,),
        ),
        (
            "Lesson",
            "pptx",
            "Teach directly from Guide on the projector with animated transitions and speaker notes",
            (1,),
        ),
    ),
)

# More conversational requests, without explicit application-specific terms.
# A plausible alternative extension is still a miss against this particular key.
_CONTEXTS: SetOfTasks = (
    (
        ("早市", "xlsx", "我想改一格斤数，整周的进账、均价和折线图都跟着更新", ()),
        ("复会", "pptx", "拿早市的趋势在投影仪上一屏一个结论地向老板汇报", (1,)),
        ("讲义", "pdf", "把复会的每页交给各分店原样印出来，不允许换机器后挪行", (2,)),
    ),
    (
        ("口述", "txt", "逐行保存录音转写的字，连字体都不需要，记事本能直接打开", ()),
        (
            "专稿",
            "docx",
            "把口述整理成长篇人物故事，主编希望打开审阅模式逐段改字、加页眉和脚注",
            (1,),
        ),
        ("留档", "pdf", "给专稿做一个只供传阅的版本，手机和纸上每页都要一样", (2,)),
    ),
    (
        ("路线", "json", "终端读入路线名到站点列表的映射，每站还有经纬度两个字段", ()),
        ("示意", "png", "从路线生成一张去底的无损小插图，放在别的照片上不能有白框", (1,)),
        ("路演", "pptx", "把示意放进新品展大屏，分几幕出现，主讲人要能按遥控笔切换", (2,)),
    ),
    (
        ("定额", "xlsx", "每个工种一个页签，小时数改完费用和税金自动重算", ()),
        ("凭证", "csv", "按号码、日期、金额的顺序写行，字段中间只能有英文逗号", ()),
        (
            "拨付",
            "xlsx",
            "把凭证与定额对起来，按部门用筛选器看差额，调整金额时重新求和",
            (
                1,
                2,
            ),
        ),
        ("通报", "docx", "根据拨付撰写可编辑的分章节长稿，供主管用审阅模式逐段留意见", (3,)),
    ),
    (
        ("备忘", "md", "在代码仓库的页面上渲染，保留开头的 # 和星号、三反引号的写法", ()),
        ("内刊", "docx", "把备忘扩写成一篇可以改小标题、加脚注、看修改记录的文章", (1,)),
    ),
    (
        ("实到", "xlsx", "录入每班到场数，看年级平均分和班级柱形图联动变化", ()),
        ("应到", "xlsx", "按院系分标签页记人数，底部动态合计", ()),
        (
            "展板",
            "pptx",
            "并排展示应到和实到的对比，年会上配投影笔翻屏演讲",
            (
                1,
                2,
            ),
        ),
        ("海报", "pdf", "将展板每页保留为可在打印店放大输出的矢量定版稿", (3,)),
    ),
    (
        ("配色", "json", "由脚本按主题键读取多级颜色映射，每个主题带一个数组", ()),
        ("徽记", "png", "参照配色画一个像素图标，边缘带半透明，输出不能有损压缩", (1,)),
        ("规范", "md", "引用徽记的相对位置编写仓库说明，保留反引号、# 和链接语法", (2,)),
    ),
    (
        ("晚班", "tsv", "每行记录两项，老系统只认中间一个水平制表符", ()),
        ("核对", "xlsx", "整理晚班的数据，日期分标签页，改输入就自动更新成本合计", (1,)),
        ("简述", "pptx", "从核对选三个趋势，用来在例会上全屏放映，三屏依次出现", (2,)),
    ),
    (
        (
            "Harvest",
            "xlsx",
            "Each week gets its own sheet. Recalculate the yearly yield when a daily weight changes.",
            (),
        ),
        (
            "Address",
            "pptx",
            "Put the highlights of Harvest on a screen for a talk, one chart per click.",
            (1,),
        ),
        (
            "Minutes",
            "docx",
            "Turn Address into a long editable article with review comments in the margins and page numbers.",
            (2,),
        ),
    ),
    (
        (
            "Names",
            "csv",
            "One person per row. Put a comma between the name and the town for our importer.",
            (),
        ),
        (
            "Badges",
            "pdf",
            "Typeset a batch of labels from Names that stay the same size on every printer.",
            (1,),
        ),
    ),
    (
        (
            "Spec",
            "md",
            "Keep the readable source for a repository page with # titles, inline backticks and links.",
            (),
        ),
        (
            "Talk",
            "pptx",
            "Demonstrate Spec in a full screen talk with a clicker and staged reveals.",
            (1,),
        ),
        (
            "Handout",
            "pdf",
            "Give attendees an exact page-for-page copy of Talk that looks identical on phones and in print.",
            (2,),
        ),
    ),
    (
        (
            "Palette",
            "json",
            "A machine-readable tree of named themes and lists of numeric color values for our app.",
            (),
        ),
        (
            "Mark",
            "png",
            "Render a small lossless icon in the colors of Palette with a clear see-through backdrop.",
            (1,),
        ),
        (
            "Leaflet",
            "docx",
            "Place Mark in a multi-page leaflet where editors need to revise paragraphs and add inline comments.",
            (2,),
        ),
    ),
    (
        (
            "Price",
            "xlsx",
            "One worksheet per store. Calculate a new average whenever an amount changes.",
            (),
        ),
        (
            "Hours",
            "xlsx",
            "Separate sheets by week with recalculating daily subtotals and a dynamic trend line.",
            (),
        ),
        (
            "Deck",
            "pptx",
            "Compare Price and Hours at the town hall, one click per full-screen chart with private speaking cues.",
            (
                1,
                2,
            ),
        ),
    ),
    (
        ("Quotes", "txt", "Lines of bare text for a simple editor that cannot store styles.", ()),
        (
            "Notes",
            "docx",
            "Write a report using Quotes with editable numbered headings, footnotes and reviewer annotations.",
            (1,),
        ),
        (
            "Proof",
            "pdf",
            "Prepare the final pages of Notes for a print shop with pagination and typefaces intact.",
            (2,),
        ),
    ),
    (
        (
            "Logs",
            "tsv",
            "A header and rows. Use one horizontal tab between neighboring fields for the importer.",
            (),
        ),
        (
            "Settings",
            "json",
            "Let the program look up a list of rules by key, each with subkeys and arrays.",
            (),
        ),
        (
            "Monitor",
            "xlsx",
            "Combine Logs and Settings into separate sheets and update the charts automatically when I edit one number.",
            (
                1,
                2,
            ),
        ),
        (
            "Brief",
            "pptx",
            "Speak to an audience about Monitor with full-screen transitions and one chart at a time.",
            (3,),
        ),
    ),
    (
        (
            "Feedback",
            "docx",
            "Draft a long article for coauthors to annotate, review edits and adjust section headers.",
            (),
        ),
        (
            "Printed",
            "pdf",
            "Produce a print-ready replica of Feedback with identical fonts and margins on any device.",
            (1,),
        ),
        (
            "Stage",
            "pptx",
            "Turn Feedback into a keynote for a conference screen with notes visible only to the speaker.",
            (1,),
        ),
    ),
)


def _tasks(catalog: SetOfTasks, prefix: str, seed: int) -> tuple[tuple[str, str, str, str], ...]:
    output = []
    for i, items in enumerate(catalog):
        zh = i < len(catalog) // 2
        order = list(range(len(items)))
        random.Random(seed + i).shuffle(order)
        if order == sorted(order):
            order.reverse()
        request = (
            "请按用途决定这几份新文件的格式和制作顺序，每项一份。"
            if zh
            else "Choose a format and production order for these new files, one per item."
        )
        descriptions = [items[n][0] + ("：" if zh else ": ") + items[n][2] for n in order]
        goal = request + "\n" + "\n".join("- " + s for s in descriptions)
        names = " ".join(item[0] for item in items)
        key = "|".join(
            ext + (":" + "".join(str(d) for d in refs) if refs else "") for _, ext, _, refs in items
        )
        output.append((f"{prefix}{i:02d}", goal, key, names))
    return tuple(output)


DELIVERABLE_CASES = _tasks(_FUNCTIONS, "brief", 17393) + _tasks(_CONTEXTS, "context", 36413)


def first_choices(key: str, cues: str, formats: str | None, order: str | None) -> dict[str, Any]:
    """Measure two bounded model decisions separately, before retries or corrections.

    The application gives the second call literal title references, so score
    the model's ordering, never credit it with deriving a dependency graph.
    """
    from runtime.execution.suckers.computer_plan_purpose import format_choices, order_choices

    titles = cues.split()
    expected = dict(zip(titles, key.split("|"), strict=True))
    correct = 0
    try:
        choices = format_choices(formats or "", titles)
    except ValueError:
        type_check = "invalid" if formats is not None else "unasked"
    else:
        correct = sum(choices[k].lower() == v.split(":")[0] for k, v in expected.items())
        type_check = "match" if correct == len(titles) else "format"
    try:
        sequence = order_choices(order or "", titles)
    except ValueError:
        priority = "invalid" if order is not None else "unasked"
    else:
        valid = all(
            sequence.index(titles[int(n) - 1]) < sequence.index(name)
            for name, spec in expected.items()
            for n in spec.partition(":")[2]
        )
        priority = "match" if valid else "links"
    return {"model_formats": type_check, "correct_types": correct, "model_order": priority}


def exact_titles(steps: list[dict[str, Any]], key: str, cues: str) -> bool:
    expected = {
        name + "." + spec.partition(":")[0]
        for name, spec in zip(cues.split(), key.split("|"), strict=True)
    }
    return len(steps) == len(expected) and {r["file"] for r in steps} == expected
