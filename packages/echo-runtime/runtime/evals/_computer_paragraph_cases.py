"""Held-out prose goals. Expectations stay outside the planning runtime."""

from __future__ import annotations

import re
from graphlib import TopologicalSorter
from typing import Any

from runtime.evals._computer_family_cases import FAMILY_SPECS, Brief
from runtime.execution.suckers.computer_plan_needs import identifiers, material_index, parse_links
from runtime.execution.suckers.computer_plan_paragraph import sentence_kinds

# Each entry gives the native type, its prose and the 1-based direct inputs.
# Only the joined paragraph is passed to the preview endpoint.
_SPECS: tuple[Brief, ...] = (
    (
        ("xlsx", "帮我准备展会预算，按区域列摊位费和搭建费。改动单价时合计要自动更新", ()),
        ("pptx", "根据展会预算做一场现场讲解，给赞助人逐页投影，配好讲者备注", (1,)),
        ("pdf", "把现场讲解固定版式交给文印店", (2,)),
    ),
    (
        ("docx", "我想给学员写一份手册。教练要能对每段加批注并保留修订痕迹", ()),
        ("pdf", "再把手册定版打印，要求分页不变", (1,)),
    ),
    (
        ("pptx", "用场馆成本做年度汇报，大屏上逐页讲解。讲者备注要写上变化原因", (2,)),
        ("xlsx", "场馆成本按月记录租金和水电费，单元格公式计算合计", ()),
    ),
    (
        ("xlsx", "请整理仓储费用的明细。换数量时金额自动重算", ()),
        ("xlsx", "另做运输费用的明细，改单价时合计自动更新", ()),
        ("docx", "根据运输费用撰写可编辑的复盘，逐段加批注", (2,)),
    ),
    (
        ("csv", "帮我导出清洁班次，每行字段用逗号分隔", ()),
        ("tsv", "另做巡检班次，字段之间用制表符隔开", ()),
        (
            "xlsx",
            "合并清洁班次和巡检班次统计出勤合计。单元格中要保留公式，调整时能自动重算",
            (
                1,
                2,
            ),
        ),
    ),
    (
        ("md", "我想给代码仓库准备一份部署说明。用井号标题和围栏代码块", ()),
        ("pdf", "把部署说明固定分页打印，换电脑也要保持版式", (1,)),
        ("png", "另做一个底色透明的项目徽标", ()),
    ),
    (
        ("xlsx", "Plan the market costs by vendor for me. Use cell formulas for totals", ()),
        (
            "docx",
            "Turn the market costs into an editable memo for review with margin comments",
            (1,),
        ),
        ("pdf", "Print the memo with a fixed layout", (2,)),
    ),
    (
        (
            "docx",
            "Write a climbing handbook for our instructors. They need tracked edits and footnotes",
            (),
        ),
        ("pptx", "Use the climbing handbook in a talk on the projector with speaker notes", (1,)),
        ("pdf", "Print the climbing handbook with embedded fonts for our visitors", (1,)),
    ),
    (
        ("pdf", "I need the volunteer guide printed with a fixed page layout", (2,)),
        (
            "docx",
            "Write the volunteer guide for the coordinator to edit. It needs comments on individual paragraphs",
            (),
        ),
    ),
    (
        ("csv", "Prepare a passenger list with commas between fields", ()),
        (
            "json",
            "I also need a separate timetable for the ticketing system. It expects a nested array of services",
            (),
        ),
        ("png", "Design a station emblem on a transparent background", ()),
    ),
    (
        ("xlsx", "Track ferry bookings with subtotals that automatically recalculate", ()),
        ("xlsx", "Track rail bookings in a separate budget with dynamic charts", ()),
        ("pptx", "Use rail bookings for a talk on the main screen. Include speaker notes", (2,)),
    ),
    (
        ("tsv", "Prepare a table of parking permits with a tab character between fields", ()),
        ("csv", "Keep the meal tickets separate with commas between fields", ()),
        (
            "docx",
            "Combine the parking permits and meal tickets in a staff notice. I want tracked revisions during review",
            (
                1,
                2,
            ),
        ),
    ),
    (
        ("docx", "帮我写一份展柜验收说明，留着给各部门编辑。检查项要能逐段批注", ()),
        ("xlsx", "另列设备盘点，采购金额在改动时动态更新", ()),
        ("pdf", "把验收说明排成打印用的固定版式", (1,)),
    ),
    (
        ("docx", "帮我写一份展柜验收说明，留着给各部门编辑。检查项要能逐段批注", ()),
        ("xlsx", "另列设备盘点，采购金额在改动时动态更新", ()),
        ("pdf", "把设备盘点排成打印用的固定版式", (2,)),
    ),
    (
        ("pptx", "根据进度统计准备一场投影汇报。大屏上逐项放映，要给讲者留备注", (3,)),
        ("csv", "整理返工明细，逗号要放在每行的字段中间", ()),
        ("xlsx", "从返工明细做进度统计，单元格公式计算每日合计", (2,)),
    ),
    (
        ("xlsx", "帮我做球场收入，票价调整后自动重算合计", ()),
        ("xlsx", "另做器材收入，数量变化后自动重算合计", ()),
        ("docx", "根据球场收入给董事会写一份说明。要能逐段编辑并附上脚注", (1,)),
        ("pdf", "把说明定版打印，锁定分页", (3,)),
    ),
    (
        ("png", "我想要一张展位插画。底色做成透明背景", ()),
        ("docx", "用展位插画编写招商信，保留所有修订痕迹", (1,)),
        ("pptx", "用展位插画做开场放映。需要讲者备注", (1,)),
    ),
    (
        ("tsv", "请整理水质抽检的结果，用制表符分隔字段", ()),
        ("tsv", "再列游泳池巡检的数据，字段也用制表符分隔", ()),
        (
            "xlsx",
            "用水质抽检和游泳池巡检汇总为安全评分。改数据之后要自动更新平均分",
            (
                1,
                2,
            ),
        ),
    ),
    (
        (
            "xlsx",
            "Prepare hotel sales totals by city. The figures should recalculate automatically",
            (),
        ),
        ("xlsx", "Keep ticket sales on separate sheets with automatic totals", ()),
        ("docx", "Write an editable commentary with footnotes based on hotel sales", (1,)),
    ),
    (
        (
            "xlsx",
            "Prepare hotel sales totals by city. The figures should recalculate automatically",
            (),
        ),
        ("xlsx", "Keep ticket sales on separate sheets with automatic totals", ()),
        ("docx", "Write an editable commentary with footnotes based on ticket sales", (2,)),
    ),
    (
        ("pdf", "Print the orientation talk with identical margins", (3,)),
        (
            "docx",
            "Write a lab handbook. Managers should be able to leave comments and tracked changes",
            (),
        ),
        ("pptx", "Turn the lab handbook into the orientation talk with speaker notes", (2,)),
    ),
    (
        ("md", "I need setup instructions for a repository with fenced code blocks", ()),
        (
            "json",
            "Prepare an example configuration for the installer. The program needs nested objects",
            (),
        ),
        ("png", "Draw an icon using a transparent background", ()),
    ),
    (
        ("csv", "Make a list of rental charges with commas between fields", ()),
        ("tsv", "Prepare a separate list of service fees. Use tab characters between fields", ()),
        (
            "xlsx",
            "Combine rental charges and service fees in a budget with cell formulas for totals",
            (
                1,
                2,
            ),
        ),
        ("pptx", "Use the budget in a projector talk with speaker notes", (3,)),
    ),
    (
        ("xlsx", "I need a festival cost estimate with dynamic totals", ()),
        (
            "pptx",
            "Use the festival cost estimate in the opening presentation. Include speaker notes for each section",
            (1,),
        ),
        ("pdf", "Print the festival cost estimate with a fixed layout", (1,)),
    ),
)


def expected(i: int, *, family: bool = False) -> tuple[list[list[int]], list[str], list[list[int]]]:
    groups = []
    formats = []
    references = []
    offset = 1
    for fmt, segment, links in (FAMILY_SPECS if family else _SPECS)[i]:
        size = len(re.split(r"。|\. ", segment))
        groups.append(list(range(offset, offset + size)))
        formats.append(fmt)
        references.append(list(links))
        offset += size
    return groups, formats, references


def _case(i: int, *, family: bool = False) -> tuple[str, str, str, str]:
    entries = (FAMILY_SPECS if family else _SPECS)[i]
    delimiter = "。" if re.search(r"[\u3400-\u9fff]", entries[0][1]) else ". "
    request = delimiter.join(e[1] for e in entries) + delimiter.strip()
    _, types, links = expected(i, family=family)
    graph: TopologicalSorter[int] = TopologicalSorter()
    original = list(range(1, len(entries) + 1))
    for n in original:
        graph.add(n)
    for n, parents in enumerate(links, 1):
        graph.add(n, *parents)
    ordered = all(all(source < j for source in parents) for j, parents in enumerate(links, 1))
    sequence = original if ordered else list(graph.static_order())
    parts = []
    for n in sequence:
        positions = sorted(sequence.index(source) + 1 for source in links[n - 1])
        suffix = ":" + "".join(map(str, positions)) if positions else ""
        parts.append(types[n - 1] + suffix)
    name = "related" if family else "brief"
    return f"{name}-{i + 1:02d}", request, "|".join(parts), ""


PARAGRAPH_CASES = tuple(_case(i) for i in range(len(_SPECS)))
FAMILY_CASES = tuple(_case(i, family=True) for i in range(len(FAMILY_SPECS)))


def check_groups(i: int, plan: dict[str, Any], *, family: bool = False) -> str:
    groups, types, parents = expected(i, family=family)
    rows = plan.get("steps")
    mapping = plan.get("sentence_groups")
    if (
        not isinstance(mapping, list)
        or not isinstance(rows, list)
        or len(mapping) != len(groups)
        or len(rows) != len(groups)
        or any(not isinstance(g, list) or any(type(n) is not int for n in g) for g in mapping)
        or sorted(mapping) != groups
    ):
        return "sentences"
    for j, (group, row) in enumerate(zip(mapping, rows, strict=True)):
        k = groups.index(group)
        if row["file"].rsplit(".", 1)[-1].lower() != types[k]:
            return "format"
        sources = row["requires"]
        if not isinstance(sources, list) or not all(
            type(n) is int and 1 <= n <= j for n in sources
        ):
            return "links"
        actual = sorted(groups.index(mapping[n - 1]) + 1 for n in sources)
        if actual != parents[k]:
            return "links"
    if family:
        marked = [j for j, group in enumerate(mapping, 1) if parents[groups.index(group)]]
        if plan.get("inferred_inputs") != marked:
            return "source_review"
    return "match"


def first_paragraph(
    i: int, types: str | None, links: str | None, *, family: bool = False, source: str | None = None
) -> dict[str, Any]:
    groups, formats, parents = expected(i, family=family)
    saved: dict[str, Any] = dict(
        model_groups="invalid", model_formats="invalid", model_links="invalid"
    )
    try:
        decisions = sentence_kinds(types or "", sum(map(len, groups)))
        starts = [n for n, s in enumerate(decisions, 1) if s]
        saved["model_groups"] = "match" if starts == [g[0] for g in groups] else "boundaries"
        proposed = [s.lower() for s in decisions if s]
        saved["model_formats"] = (
            "match" if proposed == formats and saved["model_groups"] == "match" else "format"
        )
    except ValueError:  # noqa: BLE001 — unparseable paragraph score keeps default category
        pass
    if family:
        saved["model_source"] = "invalid"
        if source is not None:
            saved["model_links"] = "not_asked"
            target = next(j for j, items in enumerate(parents) if items)
            options = [n for n in range(len(groups)) if n != target]
            try:
                choice = material_index(source, len(options))
                saved["model_source"] = (
                    "match" if parents[target] == [options[choice] + 1] else "links"
                )
            except ValueError:  # noqa: BLE001 — unparseable paragraph score keeps default category
                pass
            return saved
    try:
        keys = identifiers([s.upper() for s in formats])
        observed = parse_links(links or "", keys)
        saved["model_links"] = (
            "match" if [[s + 1 for s in row] for row in observed] == parents else "links"
        )
    except ValueError:  # noqa: BLE001 — unparseable paragraph score keeps default category
        pass
    return saved
