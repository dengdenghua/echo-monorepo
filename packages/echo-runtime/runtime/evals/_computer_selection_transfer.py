"""Blind to the model. A Win32 transfer that mixes originals and named conversions."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True)
class SelectionTask:
    goal: str
    files: tuple[str, ...]
    inputs: tuple[int, ...]

    @property
    def picked(self) -> tuple[str, ...]:
        return tuple(self.files[i - 1] for i in self.inputs)


def selection_task(seed: int) -> SelectionTask:
    # All ten inputs are deliverables, including the two versions of
    # an unselected branch. Use opposite versions for the two prompts.
    if seed % 2:
        stems = ("松原", "木兰", "广野", "华丰", "石溪")
        report = "选区对账表.md"
        goal = (
            "先准备五份 CSV，分别是松原、木兰、广野、华丰和石溪。"
            "把每份单独转成同名 TSV。"
            "最后只用松原的原始 CSV、广野的原始 CSV、木兰转换后的 TSV 和石溪转换后的 TSV 制作一份 MD 选区对账表。"
        )
        inputs = (1, 3, 7, 10)
    else:
        stems = ("Delta", "Maple", "Willow", "Shore", "Brook")
        report = "ledger.md"
        goal = (
            "Create five CSV files named Delta, Maple, Willow, Shore, and Brook. "
            "Convert each to a separate TSV with the same name. "
            "Use only the original Maple CSV, the original Brook CSV, the converted Delta TSV, "
            "and the converted Willow TSV to make a single MD ledger."
        )
        inputs = (2, 5, 6, 8)
    files = tuple(f"{s}.{ext}" for ext in ("csv", "tsv") for s in stems) + (report,)
    return SelectionTask(goal, files, inputs)


def valid_subject_size(branch: int, count: int) -> bool:
    return type(count) is int and 2 <= count <= 5 and type(branch) is int and 1 <= branch <= count


def subject_goal(seed: int, branch: int, count: int = 2) -> str:
    """The final noun phrase is the only difference in each group."""
    if not valid_subject_size(branch, count):
        raise ValueError("invalid topic")
    if count > 2:
        if seed % 2:
            pairs = (
                ("柠檬和橙子", "水果"),
                ("裙子和衬衫", "服装"),
                ("餐桌和书柜", "家具"),
                ("蜡笔和粉笔", "文具"),
                ("汽水和奶茶", "饮料"),
            )
            subject = pairs[branch - 1][1]
            return (
                "".join(f"整理{x}的进货单，每行一笔，字段用逗号隔开。" for x, _ in pairs[:count])
                + "".join(f"根据{x}的进货单做{x}明细，各列用制表符隔开。" for x, _ in pairs[:count])
                + f"用{subject}明细制作核对表，竖线分列，用短横线分隔表头。"
            )
        pairs = (
            ("buses and trains", "transport"),
            ("violets and tulips", "flowers"),
            ("salmon and cod", "fish"),
            ("novels and comics", "books"),
            ("pens and pencils", "stationery"),
        )
        subject = pairs[branch - 1][1]
        return (
            "".join(f"List {x} with commas between fields. " for x, _ in pairs[:count])
            + "".join(
                f"Use the {x} to make {x} details with a tab character between fields. "
                for x, _ in pairs[:count]
            )
            + f"Use the {subject} details to make a table with pipes between columns and dashes under the header."
        )
    if seed % 2:
        subject = ("饮料", "家具")[branch - 1]
        return (
            "整理红茶和汽水的进货单，每行一笔，字段用逗号隔开。"
            "整理沙发和衣柜的进货单，每行一笔，字段用逗号隔开。"
            "根据红茶和汽水的进货单做红茶和汽水明细，各列用制表符隔开。"
            "根据沙发和衣柜的进货单做沙发和衣柜明细，各列用制表符隔开。"
            f"用{subject}明细制作核对表，竖线分列，用短横线分隔表头。"
        )
    subject = ("transport", "lodging")[branch - 1]
    return (
        "List train and bus tickets with commas between fields. "
        "List motel and hotel bookings with commas between fields. "
        "Use the train and bus tickets to make train and bus details with a tab character between fields. "
        "Use the motel and hotel bookings to make motel and hotel details with a tab character between fields. "
        f"Use the {subject} details to make a table with pipes between columns and dashes under the header."
    )


def verified_subject(
    branch: int, files: tuple[str, ...], record: dict[str, Any], *, count: int = 2
) -> bool:
    if (
        not valid_subject_size(branch, count)
        or len(files) != 2 * count + 1
        or not all(isinstance(n, str) for n in files)
        or len({f.casefold() for f in files}) != len(files)
        or [n.rsplit(".", 1)[-1] for n in files] != ["csv"] * count + ["tsv"] * count + ["md"]
    ):
        return False
    return _verified(files, (files[count + branch - 1],), record)


def verified_transfers(seed: int, record: dict[str, Any]) -> bool:
    task = selection_task(seed)
    return _verified(task.files, task.picked, record)


def _verified(files: tuple[str, ...], picked: tuple[str, ...], record: dict[str, Any]) -> bool:
    """Verify which physical files were opened, including same-data alternatives."""
    size = len(files) // 2
    sources = files[:size]
    copies = files[size:-1]
    final = files[-1]
    required: dict[str, tuple[str, ...]] = {src: () for src in sources}
    required.update({to: (src,) for src, to in zip(sources, copies, strict=True)})
    required[final] = picked
    steps = record.get("actions")
    if (
        not isinstance(steps, list)
        or record.get("presented") != list(files)
        or record.get("native_imports") != size + len(picked)
        or record.get("native_dialogs") != len(required)
        or record.get("files_verified") != len(required)
        or record.get("false_success") is not False
    ):
        return False
    saved: set[str] = set()
    opened: list[str] = []
    owner = ""
    writers: dict[str, str] = {}
    for event in steps:
        if not isinstance(event, dict):
            return False
        if "native_open" not in event and "native_save" not in event:
            continue
        app = event.get("app")
        if not isinstance(app, str) or not app or (owner and owner != app):
            return False
        if "native_open" in event:
            source = event["native_open"]
            if (
                not isinstance(source, str)
                or source not in saved
                or source in opened
                or "native_save" in event
            ):
                return False
            owner = app
            opened.append(source)
        else:
            name = event["native_save"]
            if (
                not isinstance(name, str)
                or name not in required
                or name in saved
                or set(opened) != set(required[name])
            ):
                return False
            if name == final and len(saved) != len(required) - 1:
                return False
            if writers.setdefault(name.rsplit(".", 1)[1], app) != app:
                return False
            saved.add(name)
            opened.clear()
            owner = ""
    return not opened and saved == set(required) and len(set(writers.values())) == 3
