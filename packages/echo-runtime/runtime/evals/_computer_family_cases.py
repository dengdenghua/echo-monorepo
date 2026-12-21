"""Paired work orders with two same-format sources and no shared topic word.

Only the requested category changes between neighbours. The star denotes
the derived deliverable, which may be requested before either source.
"""

from __future__ import annotations

Brief = tuple[tuple[str, str, tuple[int, ...]], ...]

# Input and output types, presentation order, two contents and their categories.
# The first twelve pairs were used for development. The rest stayed outside
# prompt selection until a full evaluation run.
_PAIRS = (
    ("xlsx", "pptx", "ab*", "梨和苹果", "金枪鱼和鳕鱼", "水果", "海鲜"),
    ("csv", "docx", "ba*", "火车票和机票", "酒店和民宿", "交通", "住宿"),
    ("csv", "docx", "a*b", "铅笔和橡皮", "锅和煎铲", "文具", "厨具"),
    ("docx", "pptx", "*ba", "小提琴和长笛", "水彩和蜡笔", "乐器", "美术用品"),
    ("docx", "pptx", "*ab", "葡萄牙和芬兰", "智利和秘鲁", "欧洲", "南美洲"),
    ("xlsx", "docx", "b*a", "羽毛球和足球", "围棋和象棋", "球类", "棋类"),
    ("xlsx", "docx", "b*a", "bread and muffins", "coats and scarves", "bakery goods", "clothing"),
    ("csv", "pptx", "ab*", "roses and tulips", "oaks and maples", "flowers", "trees"),
    ("csv", "pptx", "ba*", "copper and zinc", "cotton and wool", "metals", "fibres"),
    ("docx", "pdf", "a*b", "pumps and valves", "chairs and desks", "plumbing", "furniture"),
    ("docx", "pdf", "*ba", "pandas and zebras", "owls and swans", "mammals", "birds"),
    ("xlsx", "pptx", "*ab", "coffee and lemonade", "salad and soup", "beverages", "food"),
    ("xlsx", "pptx", "*ab", "洗衣机和冰箱", "漫画和小说", "家电", "书籍"),
    ("csv", "docx", "b*a", "螺丝刀和锤子", "毛衣和风衣", "五金工具", "服装"),
    ("csv", "docx", "ab*", "橡胶艇和帆船", "轿车和大巴", "水运", "陆运"),
    ("docx", "pptx", "ba*", "雨靴和球鞋", "梳子和发卡", "鞋子", "头饰和梳妆用品"),
    ("csv", "pptx", "a*b", "蝴蝶和蚂蚁", "蜥蜴和乌龟", "昆虫", "爬行动物"),
    ("csv", "docx", "*ba", "草莓和香蕉", "白菜和胡萝卜", "水果", "蔬菜"),
    ("xlsx", "docx", "*ba", "forks and spoons", "vans and sedans", "cutlery", "vehicles"),
    ("csv", "pptx", "*ab", "hammers and saws", "pecans and almonds", "tools", "nuts"),
    ("csv", "pptx", "b*a", "Egypt and Kenya", "Norway and Ireland", "Africa", "Europe"),
    (
        "docx",
        "pdf",
        "ab*",
        "microscopes and telescopes",
        "trumpets and drums",
        "optical equipment",
        "musical instruments",
    ),
    ("csv", "docx", "ba*", "giraffes and elephants", "trout and cod", "mammals", "fish"),
    (
        "csv",
        "pptx",
        "a*b",
        "bagels and croissants",
        "cheddar and butter",
        "bakery products",
        "dairy products",
    ),
)


def _pair(n: int) -> Brief:
    source, result, order, a, b, first, second = _PAIRS[n // 2]
    zh = any("\u3400" <= ch <= "\u9fff" for ch in a)
    category = second if n % 2 else first
    inputs = {
        "xlsx": (
            "请统计{}的开支，单元格用公式计算合计",
            "Record costs for {} with cell formulas for totals",
        ),
        "csv": ("整理{}的明细，各列用逗号分隔", "List {} with commas between fields"),
        "docx": ("撰写{}的介绍，要保留修订痕迹", "Write about {} and keep tracked changes"),
    }
    outputs = {
        "pptx": (
            "依据{}方面的材料做课堂演示，逐页投影并附讲者备注",
            "Use the {} material to make a slide presentation with speaker notes",
        ),
        "docx": (
            "根据{}方面的材料写可修改的总结，保留修订痕迹",
            "Use the {} material to write an editable summary with tracked changes",
        ),
        "pdf": ("把{}方面的材料固定版式打印成样张", "Print the {} overview with a fixed layout"),
    }
    language = 0 if zh else 1
    material = inputs[source][language]
    expected = order.index("ab"[n % 2]) + 1
    items: dict[str, tuple[str, str, tuple[int, ...]]] = {
        "a": (source, material.format(a), ()),
        "b": (source, material.format(b), ()),
        "*": (result, outputs[result][language].format(category), (expected,)),
    }
    return tuple(items[token] for token in order)


FAMILY_SPECS = tuple(_pair(i) for i in range(2 * len(_PAIRS)))
