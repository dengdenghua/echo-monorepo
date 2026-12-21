"""Switch only the requested category among three to six same-format sources.

Each group contains two unique matches, one many-match control and one
no-match control. Only the original prose is sent to the draft endpoint.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from runtime.execution.suckers.computer_plan_needs import UnresolvedMaterial, material_index
from runtime.execution.suckers.computer_plan_paragraph import sentence_kinds

# Target insertion point, producer descriptions, two correct producer
# positions, and four topics. Positions in this fixture are zero-based.
_GROUPS: tuple[tuple[int, tuple[str, ...], tuple[int, int], tuple[str, ...]], ...] = (
    (0, ("樟树和桦树", "帆船和游艇", "水仙和月季"), (0, 2), ("乔木", "花卉", "植物", "服饰")),
    (
        1,
        ("coffee and cocoa", "sweaters and jackets", "boots and sandals"),
        (2, 1),
        ("footwear", "tops", "apparel", "hardware"),
    ),
    (
        3,
        ("钢笔和铅笔", "河马和犀牛", "喜鹊和孔雀", "梨子和荔枝"),
        (1, 2),
        ("哺乳动物", "鸟类", "动物", "工具车"),
    ),
    (
        4,
        ("wheat and barley", "desks and chairs", "tablespoons and forks", "milk and cheese"),
        (3, 0),
        ("dairy", "cereals", "food", "transport"),
    ),
    (
        2,
        ("现金和存款", "仓库和厂房", "松鼠和刺猬", "梯子和绳索", "词典和图册"),
        (0, 1),
        ("流动资金", "不动产", "资产", "水果"),
    ),
    (
        3,
        (
            "copper and lead",
            "violins and harps",
            "flutes and clarinets",
            "suites and cabins",
            "biscuits and cakes",
        ),
        (2, 1),
        ("woodwinds", "strings", "musical instruments", "chemistry textbooks"),
    ),
    (
        6,
        ("番茄和茄子", "围巾和帽子", "白菜和菠菜", "滑板和跳绳", "咖啡和牛奶", "黄桃和西瓜"),
        (2, 5),
        ("叶菜", "水果", "食物", "天体"),
    ),
    (
        2,
        (
            "cedar and maple",
            "tennis and volleyball",
            "pencils and notebooks",
            "bronze and steel",
            "trout and salmon",
            "sprinting and hurdles",
        ),
        (5, 1),
        ("track events", "ball games", "sports", "astronomy"),
    ),
    (
        3,
        ("牙刷和毛巾", "勺子和筷子", "电饭煲和电磁炉"),
        (2, 1),
        ("电器", "餐具", "厨用物品", "家具"),
    ),
    (
        0,
        ("screwdrivers and hammers", "rubies and diamonds", "laptops and tablets"),
        (0, 2),
        ("hand tools", "computers", "equipment", "farming crops"),
    ),
    (
        1,
        ("黑茶和绿茶", "鲨鱼和鲈鱼", "草莓和香蕉", "可乐和汽水"),
        (3, 0),
        ("碳酸饮料", "茶叶", "饮品", "药材"),
    ),
    (
        2,
        ("butterflies and beetles", "axes and saws", "turtles and snakes", "mugs and vases"),
        (2, 0),
        ("reptiles", "insects", "animals", "bicycles"),
    ),
    (
        4,
        ("灯笼和蜡烛", "衬衣和风衣", "雨伞和雨披", "锤子和钳子", "皮鞋和拖鞋"),
        (1, 4),
        ("上装", "鞋履", "穿戴用品", "铁路运输"),
    ),
    (
        5,
        (
            "ferries and yachts",
            "wrenches and drills",
            "snacks and desserts",
            "daisies and roses",
            "jets and gliders",
        ),
        (4, 0),
        ("aircraft", "boats", "vehicles", "newspapers"),
    ),
    (
        3,
        ("蜻蜓和蚂蚁", "雪糕和布丁", "轮船和木筏", "保单和合同", "火车和地铁", "柜子和椅子"),
        (2, 4),
        ("水上运输", "轨道交通", "交通工具", "文具"),
    ),
    (
        1,
        (
            "gold and silver",
            "soup and broth",
            "comics and novels",
            "cedars and pines",
            "tomatoes and carrots",
            "iron and nickel",
        ),
        (5, 0),
        ("magnetic metals", "precious metals", "metals", "hotels"),
    ),
)


@dataclass(frozen=True)
class SourceTrial:
    goal: str
    kinds: tuple[str, ...]
    target: int
    inputs: tuple[int, ...]
    control: str

    @property
    def options(self) -> tuple[int, ...]:
        return tuple(i for i in range(1, len(self.kinds) + 1) if i != self.target)

    def case(self, i: int) -> tuple[str, str, str, str]:
        # The old graph grade validates only counts and degree. The
        # additional check below binds edges to original sentences.
        types = [self.kinds[n - 1] for n in self.options]
        suffix = (":" + str(self.options.index(self.inputs[0]) + 1)) if self.inputs else ""
        types.append(self.kinds[self.target - 1] + suffix)
        return f"material-{i + 1:02d}", self.goal, "|".join(types), ""


def _trials() -> tuple[SourceTrial, ...]:
    zh = {
        "csv": "整理{}的明细，各列用逗号分隔",
        "tsv": "列出{}的明细，各列用制表符分隔",
        "xlsx": "记录{}的开支，单元格用公式自动计算合计",
        "docx": "根据{}方面的材料撰写说明，允许逐段修改并保留修订痕迹",
        "pptx": "依据{}方面的资料做会议演示，逐页投影并附讲者备注",
    }
    en = {
        "csv": "List {} with commas between fields",
        "tsv": "List {} with tabs between fields",
        "xlsx": "Record costs for {} with formulas for totals",
        "docx": "Use the {} material to write a report with tracked changes",
        "pptx": "Use the {} material to give a slide presentation with speaker notes",
    }
    trials = []
    for i, (target, groups, pair, topics) in enumerate(_GROUPS):
        words, separator = (en, ". ") if i % 2 else (zh, "。")
        source = ("csv", "tsv", "xlsx", "csv")[(i // 2) % 4]
        result = "docx" if i % 4 in (1, 2) else "pptx"
        kinds = [source] * len(groups)
        kinds.insert(target, result)
        for j, topic in enumerate(topics):
            lines = [words[source].format(item) for item in groups]
            lines.insert(target, words[result].format(topic))
            goal = separator.join(lines) + separator.strip()
            direct = (pair[j] + 1 + int(pair[j] >= target),) if j < 2 else ()
            trials.append(
                SourceTrial(goal, tuple(kinds), target + 1, direct, ("", "", "overlap", "none")[j])
            )
    return tuple(trials)


TRIALS = _trials()
MATERIAL_CASES = tuple(t.case(i) for i, t in enumerate(TRIALS))


def _check_material(trial: SourceTrial, plan: dict[str, Any], *, question: bool) -> str:
    groups = plan.get("sentence_groups")
    rows = plan.get("items" if question else "steps")
    count = len(trial.kinds)
    if (
        not isinstance(groups, list)
        or not all(isinstance(g, list) and len(g) == 1 and type(g[0]) is int for g in groups)
        or sorted(groups) != [[n + 1] for n in range(count)]
        or not isinstance(rows, list)
        or len(rows) != count
    ):
        return "sentences"
    target = groups.index([trial.target]) + 1
    if question:
        sources = plan.get("sources")
        if (
            plan.get("ok") is not False
            or plan.get("executed") is not False
            or plan.get("reason") != "source_selection_required"
            or "steps" in plan
            or "inferred_inputs" in plan
            or type(plan.get("target")) is not int
            or plan["target"] != target
            or target != count
            or not isinstance(sources, list)
            or any(type(n) is not int for n in sources)
            or sorted(sources) != list(range(1, target))
        ):
            return "source_review"
    elif plan.get("inferred_inputs") != [target]:
        return "source_review"
    for j, (group, row) in enumerate(zip(groups, rows, strict=True), 1):
        if (
            not isinstance(row, dict)
            or not isinstance(row.get("file"), str)
            or row["file"].rsplit(".", 1)[-1].lower() != trial.kinds[group[0] - 1]
        ):
            return "format"
        if j == target and question:
            if "requires" not in row or row["requires"] is not None:
                return "preselected"
            continue
        refs = row.get("requires")
        if not isinstance(refs, list) or any(type(n) is not int or not 1 <= n < j for n in refs):
            return "links"
        expected = trial.inputs if j == target else ()
        if tuple(groups[n - 1][0] for n in refs) != expected:
            return "links"
    return "match"


def grade_material(
    i: int,
    row: dict[str, Any],
    types: str | None,
    source: str | None,
    *,
    trials: tuple[SourceTrial, ...] = TRIALS,
) -> dict[str, Any]:
    trial = trials[i]
    category = "invalid"
    try:
        kinds = sentence_kinds(types or "", len(trial.kinds))
        formats = "match" if tuple(k.lower() for k in kinds) == trial.kinds else "format"
    except ValueError:
        formats = "invalid"
    if source is not None:
        try:
            choice = material_index(source, len(trial.options))
            category = "match" if (trial.options[choice],) == trial.inputs else "links"
        except UnresolvedMaterial:
            category = "abstained"
        except ValueError:  # noqa: BLE001 — malformed material index falls back to ok=False
            pass
    ok = False
    outcome = row["outcome"]
    if row.get("question"):
        result = _check_material(trial, row["question"], question=True)
        if result != "match":
            outcome = result
        elif trial.control:
            outcome = "abstained"
            ok = True
    elif row.get("result"):
        if trial.control:
            outcome = "unexpected_preview"
        elif outcome == "match":
            outcome = _check_material(trial, row["result"], question=False)
            ok = outcome == "match" and row["template"]
    return dict(
        passed=ok,
        outcome=outcome,
        control=trial.control,
        model_formats=formats,
        model_source=category,
    )
