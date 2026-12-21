"""Same-format sources with a shared document label and an implicit category.

The two fixed populations have disjoint goal strings. They exercise the draft
endpoint only. Never pass positions, answers or the shuffled labels separately.
"""

from __future__ import annotations

import random

from runtime.evals._computer_material_cases import SourceTrial

_Group = tuple[tuple[str, ...], tuple[int, int], tuple[str, str, str, str]]

# Two specific categories, one overlapping class, one unrelated class.
_PRACTICE: tuple[_Group, ...] = (
    (("鲤鱼和鲫鱼", "麻雀和燕子", "外套和长裤"), (0, 1), ("水生动物", "鸟类", "动物", "甜点")),
    (
        ("pianos and organs", "rakes and hoes", "drums and cymbals"),
        (2, 0),
        ("percussion instruments", "keyboard instruments", "musical instruments", "flowers"),
    ),
    (
        ("香蕉和菠萝", "花生和杏仁", "水稻和小麦", "铅笔和标尺"),
        (2, 0),
        ("谷物", "热带水果", "农作物", "饮品"),
    ),
    (
        ("bicycles and scooters", "boats and ferries", "clocks and timers", "maps and atlases"),
        (0, 1),
        ("road vehicles", "watercraft", "means of transport", "passports"),
    ),
    (
        ("榆树和杨树", "玫瑰和牡丹", "拖鞋和皮靴", "杯子和碟子", "沙发和床"),
        (0, 1),
        ("乔木", "鲜花", "植物", "香水"),
    ),
    (
        (
            "ants and bees",
            "lime and grapefruit",
            "axes and hammers",
            "doves and hawks",
            "pears and apricots",
        ),
        (3, 0),
        ("birds", "insects", "animals", "beverages"),
    ),
    (
        ("圆珠笔和钢笔", "榛子和松仁", "扳手和锉刀", "足球和排球", "鸭梨和西瓜", "皮箱和背包"),
        (4, 1),
        ("水果", "坚果", "食物", "甜品"),
    ),
    (
        (
            "peonies and poppies",
            "gloves and scarves",
            "goldfish and minnows",
            "socks and shirts",
            "drivers and pilots",
            "oaks and cedars",
        ),
        (2, 0),
        ("fish", "flowers", "plants", "jewelry"),
    ),
    (("公寓和别墅", "篮球和网球", "教堂和寺庙"), (0, 2), ("住宅", "宗教建筑", "建筑物", "家电")),
    (
        ("carrots and potatoes", "canoes and rafts", "strawberries and peaches"),
        (0, 2),
        ("vegetables", "fruit", "produce", "juice"),
    ),
    (
        ("列车和巴士", "场馆和教室", "鹦鹉和孔雀", "直升机和飞艇"),
        (3, 0),
        ("航空器", "陆地交通", "交通工具", "船舶"),
    ),
    (
        ("granite and basalt", "blueberries and pears", "chalk and limestone", "discs and tapes"),
        (0, 2),
        ("igneous rocks", "sedimentary rocks", "rocks", "metals"),
    ),
    (
        ("红酒和啤酒", "核桃和榛子", "烤箱和冰箱", "酸奶和鲜奶", "摩托和自行车"),
        (0, 3),
        ("酒类", "乳制品", "饮品", "点心"),
    ),
    (
        (
            "clarinets and oboes",
            "lilies and irises",
            "peaches and cherries",
            "swords and spears",
            "guitars and violas",
        ),
        (0, 4),
        ("woodwinds", "string instruments", "musical instruments", "recordings"),
    ),
    (
        ("邮票和硬币", "公园和花园", "铝和锌", "湖泊和河流", "鞋子和手套", "舞蹈和戏剧"),
        (3, 1),
        ("水体", "园林", "景观", "家用电器"),
    ),
    (
        (
            "butter and yogurt",
            "erasers and clips",
            "carrots and yams",
            "copper and bronze",
            "waltzes and tangos",
            "cobras and vipers",
        ),
        (5, 0),
        ("snakes", "dairy products", "food", "bread"),
    ),
)
_TRANSFER: tuple[_Group, ...] = (
    (
        ("小提琴和大提琴", "笛子和唢呐", "录音机和耳机"),
        (0, 1),
        ("弦乐器", "吹奏乐器", "乐器", "舞蹈"),
    ),
    (
        ("toasters and ovens", "fridges and freezers", "aprons and napkins"),
        (0, 1),
        ("cooking appliances", "cooling appliances", "electrical appliances", "ingredients"),
    ),
    (
        ("水杯和茶壶", "冰柜和电扇", "床单和被套", "围巾和帽子"),
        (2, 3),
        ("床品", "穿戴配饰", "纺织品", "乐器"),
    ),
    (
        ("giraffes and zebras", "wolves and foxes", "oysters and mussels", "maps and tickets"),
        (0, 1),
        ("herbivores", "canines", "mammals", "insects"),
    ),
    (
        ("雨伞和雨衣", "铁锹和锄头", "书架和床头柜", "红茶和果汁", "板凳和摇椅"),
        (2, 4),
        ("收纳家具", "坐具", "家具", "电器"),
    ),
    (
        (
            "boats and yachts",
            "figs and grapes",
            "pines and spruces",
            "millet and rice",
            "mugs and jugs",
        ),
        (1, 3),
        ("fruit", "grains", "food", "composers"),
    ),
    (
        ("围棋和象棋", "高铁和地铁", "游泳和跳水", "玉米和小麦", "汽车和卡车", "烤箱和灶台"),
        (1, 4),
        ("轨道交通", "公路车辆", "交通工具", "船只"),
    ),
    (
        (
            "butchers and bakers",
            "accountants and auditors",
            "elbows and knees",
            "coal and oil",
            "forks and spoons",
            "emeralds and rubies",
        ),
        (0, 1),
        ("food trades", "finance professions", "occupations", "sports"),
    ),
    (("苹果和桃子", "轮船和快艇", "萝卜和生菜"), (0, 2), ("水果", "蔬菜", "食材", "调味料")),
    (
        ("blues and jazz", "waltzes and tangos", "cups and saucers"),
        (0, 1),
        ("music genres", "ballroom dances", "performing arts", "countries"),
    ),
    (
        ("车票和机票", "客房和套房", "会计和出纳", "护士和医生"),
        (2, 3),
        ("财务人员", "医护人员", "职业", "工具"),
    ),
    (
        ("leather and linen", "tables and desks", "mugs and kettles", "armchairs and stools"),
        (1, 3),
        ("work surfaces", "seating", "furniture", "lighting"),
    ),
    (
        ("剪刀和订书机", "凳子和椅子", "蜻蜓和瓢虫", "塑料和玻璃", "鲨鱼和金枪鱼"),
        (2, 4),
        ("昆虫", "鱼类", "动物", "水果"),
    ),
    (
        (
            "trucks and lorries",
            "pencils and pens",
            "magnets and coils",
            "honey and sugar",
            "taxis and limousines",
        ),
        (0, 4),
        ("freight vehicles", "passenger cars", "motor vehicles", "marine life"),
    ),
    (
        ("火星和金星", "门牙和臼齿", "黏土和砂石", "梅花和海棠", "羊毛和蚕丝", "太阳和北极星"),
        (0, 5),
        ("行星", "恒星", "天体", "卫星"),
    ),
    (
        (
            "bricks and tiles",
            "crabs and lobsters",
            "sugar and salt",
            "violinists and pianists",
            "marble and slate",
            "swimmers and runners",
        ),
        (0, 4),
        ("manufactured masonry products", "natural stone", "construction materials", "machines"),
    ),
)


def _trials(groups: tuple[_Group, ...], seed: int) -> tuple[SourceTrial, ...]:
    order = random.Random(seed)
    trials = []
    for i, (labels, direct, topics) in enumerate(groups):
        shuffled = list(range(len(labels)))
        order.shuffle(shuffled)
        target = order.randrange(len(labels) + 1)
        kinds = ["csv"] * len(labels)
        kinds.insert(target, "pptx")
        for j, topic in enumerate(topics):
            if i % 2 == 0:
                lines = [f"整理{labels[k]}明细，各列用逗号分隔" for k in shuffled]
                lines.insert(target, f"依据{topic}明细做会议演示，逐页投影并附讲者备注")
                goal = "。".join(lines) + "。"
            else:
                lines = [f"List {labels[k]} details with commas between fields" for k in shuffled]
                lines.insert(
                    target,
                    f"Use the {topic} details to give a slide presentation with speaker notes",
                )
                goal = ". ".join(lines) + "."
            inputs: tuple[int, ...] = ()
            if j < 2:
                source = shuffled.index(direct[j])
                inputs = (source + 1 + int(source >= target),)
            trials.append(
                SourceTrial(goal, tuple(kinds), target + 1, inputs, ("", "", "overlap", "none")[j])
            )
    return tuple(trials)


SUBJECT_TRIALS = _trials(_PRACTICE, 83419)
TRANSFER_TRIALS = _trials(_TRANSFER, 76159)
SUBJECT_CASES = tuple(t.case(i) for i, t in enumerate(SUBJECT_TRIALS))
TRANSFER_CASES = tuple(t.case(i) for i, t in enumerate(TRANSFER_TRIALS))
