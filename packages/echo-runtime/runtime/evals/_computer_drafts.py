"""Exercise the text-only planning route with a loopback model and no desktop.

The key describes a typed DAG, e.g. csv|csv|xlsx:12 means two CSV sources
and a workbook directly consuming both. No goals here prescribe a filename.
Never send the key, an oracle graph, an example from this suite or a grade to the model.
"""

from __future__ import annotations

import random
import re
import tempfile
import time
from collections import Counter
from pathlib import Path
from typing import Any

from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.evals._computer_chain_cases import CHAIN_CASES
from runtime.evals._computer_chat import isolated_home
from runtime.evals._computer_draft_titles import TITLE_CASES
from runtime.evals._computer_exchange_cases import EXCHANGE_CASES
from runtime.evals._computer_host import _automation_registry
from runtime.evals._computer_identity_cases import IDENTITY_CASES, LINEAGE_CASES, check_identity
from runtime.evals._computer_material_cases import MATERIAL_CASES, TRIALS, grade_material
from runtime.evals._computer_needs_cases import NEED_CASES, check_items, first_needs
from runtime.evals._computer_paragraph_cases import (
    FAMILY_CASES,
    PARAGRAPH_CASES,
    check_groups,
    first_paragraph,
)
from runtime.evals._computer_purpose_cases import DELIVERABLE_CASES, exact_titles, first_choices
from runtime.evals._computer_source_subjects import (
    SUBJECT_CASES,
    SUBJECT_TRIALS,
    TRANSFER_CASES,
    TRANSFER_TRIALS,
)
from runtime.evals._computer_stage_cases import (
    ALL_ROLE_CASES,
    EXPORT_CASES,
    EXPORT_ORDER,
    GROUP_CASES,
    STAGE_CASES,
)
from runtime.evals._computer_subset_cases import SUBSET_CASES, distinct_labels
from runtime.execution.misc.desktop_request import desktop_request
from runtime.execution.suckers.browser_research_model import ResearchPlanner
from runtime.platform.models.llm import ModelRequest, ModelResponse, ModelRouter
from runtime.sensing.gateway.computer_router import create_computer_router

# "fresh" refers only to their first use. Keep the exact same goals for regression tests.
DRAFT_CASES = {
    "development": (
        (
            "给华东和华南各整理一份 CSV，合并到一份 XLSX 汇总表，依据汇总表撰写 DOCX 简报，再将简报导出成 PDF。",
            "csv|csv|xlsx:12|docx:3|pdf:4",
        ),
        (
            "Export two CSV files, one per store. Combine them into one XLSX workbook, write a DOCX memo based on it, and turn the memo into a PDF.",
            "csv|csv|xlsx:12|docx:3|pdf:4",
        ),
        (
            "我需要一份 PDF 和它的 DOCX 原稿。原稿用一张 PNG 插图，插图要先从新制作的一份 XLSX 工作簿里生成。",
            "xlsx|png:1|docx:2|pdf:3",
        ),
        (
            "Produce a PDF from a DOCX report. The report should use a PNG chart made from a new XLSX workbook.",
            "xlsx|png:1|docx:2|pdf:3",
        ),
        (
            "先生成一份 XLSX 财务表，再根据它分别做 DOCX 说明和 PPTX 演示，最后把说明转成 PDF。",
            "xlsx|docx:1|pptx:1|pdf:2",
        ),
        (
            "Create one XLSX workbook. Use the workbook to make both a DOCX summary and a PPTX slide deck. Export a PDF of the deck.",
            "xlsx|docx:1|pptx:1|pdf:3",
        ),
        (
            "春、夏、秋、冬各导出一个 CSV，把这四份数据合并成一个 XLSX，再根据它写一个 Markdown 总结。",
            "csv|csv|csv|csv|xlsx:1234|md:5",
        ),
        (
            "Export a separate CSV file for each of Q1, Q2, Q3 and Q4. Consolidate all four into one XLSX spreadsheet and use it to prepare a Markdown review.",
            "csv|csv|csv|csv|xlsx:1234|md:5",
        ),
        (
            "做两张 PNG，一张示意图，一张流程图。把它们放进同一份 PPTX，再把幻灯片转成 PDF。",
            "png|png|pptx:12|pdf:3",
        ),
        (
            "Generate two PNGs, a site map and an illustration. Combine the images in a single PPTX presentation and export that deck as a PDF.",
            "png|png|pptx:12|pdf:3",
        ),
        (
            "先分别生成商品和价格两份 CSV。每份 CSV 都转为各自的 XLSX 表格。两张表格汇总到一份 DOCX 报告。",
            "csv|csv|xlsx:1|xlsx:2|docx:34",
        ),
        (
            "Make a revenue CSV and an expenses CSV. Convert each CSV to a separate XLSX workbook. Use both workbooks to produce one DOCX report.",
            "csv|csv|xlsx:1|xlsx:2|docx:34",
        ),
    ),
    "fresh": (
        (
            "把产品与库存各导出一份 TSV，一起汇成 XLSX，再以这份工作簿为依据做 PPTX。",
            "tsv|tsv|xlsx:12|pptx:3",
        ),
        (
            "Create a PDF handout by exporting a PPTX presentation. The deck should be based on a new XLSX workbook.",
            "xlsx|pptx:1|pdf:2",
        ),
        ("生成一份活动方案 DOCX，从方案分别导出 PDF 和一张 JPG 封面。", "docx|pdf:1|jpg:1"),
        (
            "Draft one Markdown file for each of three chapters, merge them into a DOCX manuscript, then export the manuscript to PDF.",
            "md|md|md|docx:123|pdf:4",
        ),
        (
            "准备一份 TXT 访谈记录。把它整理成 Markdown 摘要，再从摘要生成 JSON 索引。",
            "txt|md:1|json:2",
        ),
        (
            "Start with a new JSON dataset. From that dataset make both a CSV export and a PNG chart.",
            "json|csv:1|png:1",
        ),
        (
            "为一、二、三号车间各写一份 CSV，把三份都汇总到一个 XLSX 里，再用它做一张 PNG 图。",
            "csv|csv|csv|xlsx:123|png:4",
        ),
        (
            "Make a PNG cover and a DOCX manuscript. Assemble the cover and manuscript into a single PDF.",
            "png|docx|pdf:12",
        ),
        (
            "最后交付一套 PPTX 幻灯片。它要用到两张 PNG 示意图，两张图都来自同一张新建的 XLSX 表格。",
            "xlsx|png:1|png:1|pptx:23",
        ),
        (
            "Build two CSV files, one each for claims and refunds. Convert each to an individual JSON file. Combine both JSON files into a TXT summary.",
            "csv|csv|json:1|json:2|txt:34",
        ),
        (
            "将新生成的一份 CSV 转成 XLSX，再把工作簿里的趋势绘制成 PNG，最后把这张图放入 DOCX。",
            "csv|xlsx:1|png:2|docx:3",
        ),
        (
            "Prepare a budget XLSX and a schedule XLSX. Summarize both in a PPTX deck. Export the deck to PDF.",
            "xlsx|xlsx|pptx:12|pdf:3",
        ),
        (
            "制作一份 Markdown 调研结果，用这份结果分别整理出 DOCX 和 PPTX，再将演示文稿转为 PDF。",
            "md|docx:1|pptx:1|pdf:3",
        ),
        (
            "Create a JSON index from an XLSX directory that consolidates two new CSV rosters.",
            "csv|csv|xlsx:12|json:3",
        ),
        (
            "为上午、下午各出一张 JPG 合影，为每张合影各生成一张 PNG 缩略图，两张缩略图共同放进 PPTX。",
            "jpg|jpg|png:1|png:2|pptx:34",
        ),
        (
            "Create a single TXT file. Use it to produce a DOCX letter. Create a PDF copy of the letter and an independent PNG preview of the letter.",
            "txt|docx:1|pdf:2|png:2",
        ),
    ),
    # One selected set of reasonable defaults, not the only useful office formats.
    "unnamed": (
        (
            "按月整理一份销售工作簿，用它写一份可编辑的文字报告，最后做一份适合打印的电子版。",
            "xlsx|docx:1|pdf:2",
        ),
        (
            "Prepare a sales workbook, use it to write an editable report, and export a portable copy of that same report for printing.",
            "xlsx|docx:1|pdf:2",
        ),
        ("为项目启动会写一份纯文本提纲，再用它制作一套幻灯片。", "txt|pptx:1"),
        (
            "Create a plain text outline for our town hall and use it to prepare a slide deck.",
            "txt|pptx:1",
        ),
        (
            "给东区和西区各做一份电子表格，从两份表中提取要点，合成一份演示文稿。",
            "xlsx|xlsx|pptx:12",
        ),
        (
            "Create separate spreadsheets for June and July. Summarize both in a single slide presentation.",
            "xlsx|xlsx|pptx:12",
        ),
        (
            "为三个门店各做一份逗号分隔的明细文件，合并到一个工作簿，最后写一份文字简报。",
            "csv|csv|csv|xlsx:123|docx:4",
        ),
        (
            "Prepare a comma-separated table per branch for four branches. Merge all four into one spreadsheet and use it to draft a memo.",
            "csv|csv|csv|csv|xlsx:1234|docx:5",
        ),
        ("先写一篇文字报告，再据此制作一套演示文稿并另存成一份 PDF。", "docx|pptx:1|pdf:2"),
        (
            "Draft a written proposal. Use that draft to prepare a slide deck and export the deck to PDF.",
            "docx|pptx:1|pdf:2",
        ),
        ("先做一个电子表格，基于它独立完成一份文字报告和一份演示文稿。", "xlsx|docx:1|pptx:1"),
        (
            "Build one workbook and use it independently for a written briefing document and a slide presentation.",
            "xlsx|docx:1|pptx:1",
        ),
    ),
    "transfer": (
        ("排版一份讲义文稿，再据此制作幻灯片，最后把幻灯片另存成打印版。", "docx|pptx:1|pdf:2"),
        (
            "Write a memo, turn it into a presentation and save a printable copy of those slides.",
            "docx|pptx:1|pdf:2",
        ),
        (
            "先用电子表格列出差旅预算，根据这份预算分别做一份书面报告和一套演示文稿。",
            "xlsx|docx:1|pptx:1",
        ),
        (
            "Prepare one plain-text transcript. Use the transcript to write a report, then prepare a slide deck from the report.",
            "txt|docx:1|pptx:2",
        ),
        (
            "取甲、乙、丙三个分区，每个分区做一份 TSV 文件。合并后制成一份 XLSX，经由工作簿撰写 DOCX。",
            "tsv|tsv|tsv|xlsx:123|docx:4",
        ),
        (
            "Prepare a JSON file per city for three cities. Create a single CSV from all of them. From the CSV generate one XLSX.",
            "json|json|json|csv:123|xlsx:4",
        ),
        (
            "制作前后两张 JPG 照片，每张照片分别转为 PNG 透明插图，把两份插图插入一份 DOCX 说明书，然后输出 PDF。",
            "jpg|jpg|png:1|png:2|docx:34|pdf:5",
        ),
        (
            "Create two TXT files, a transcript and an outline. Convert each to its own Markdown file. Use the pair of Markdown files for a single PDF.",
            "txt|txt|md:1|md:2|pdf:34",
        ),
        (
            "把一份 MD 行程分别整理成 DOCX 手册和 PPTX 讲稿，请把手册打印成 PDF。",
            "md|docx:1|pptx:1|pdf:2",
        ),
        (
            "Make a new CSV and a new JSON source. Combine the two sources into an XLSX workbook and save a PDF of that workbook.",
            "csv|json|xlsx:12|pdf:3",
        ),
        (
            "生成 XLSX 进货台账。用该台账独立做一份 DOCX 说明和一张 PNG 图。用这两件成果一起制作一套 PPTX。",
            "xlsx|docx:1|png:1|pptx:23",
        ),
        (
            "Start with a CSV. Use it to make a new XLSX workbook and an independent JSON export. Chart only the workbook in PNG, then put that image in a DOCX.",
            "csv|xlsx:1|json:1|png:2|docx:4",
        ),
        (
            "最终交付一个 PDF 和它的 PPTX 原稿。演示文稿的内容来自一份新建的 DOCX 项目建议书。",
            "docx|pptx:1|pdf:2",
        ),
        (
            "The final PDF will be exported from a DOCX based on a new spreadsheet in XLSX format, which in turn is made from two new CSV files.",
            "csv|csv|xlsx:12|docx:3|pdf:4",
        ),
        (
            "先说最后的交付物，DOCX 调研简报。它需要一张 PNG 折线图。折线图需要一个 XLSX 工作簿，工作簿由两份 CSV 合并而来。",
            "csv|csv|xlsx:12|png:3|docx:4",
        ),
        (
            "I need a PPTX from a new MD outline and a separate PDF from that same outline. The outline will be based on a new TXT transcript.",
            "txt|md:1|pptx:2|pdf:2",
        ),
    ),
}


def grade_draft(rows: list[dict[str, Any]], key: str, cues: str = "") -> str:
    """Compare every edge up to a permutation of same-format outputs."""
    # Preserve the compact legacy keys (":12" means edges from 1 and
    # 2). Brackets make multi-digit file indices unambiguous in new cases.
    expected = []
    for i, item in enumerate(key.split("|"), 1):
        format_name, _, spec = item.partition(":")
        ids = spec[1:-1].split(",") if spec.startswith("[") and spec.endswith("]") else list(spec)
        sources = {int(n) for n in ids}
        if len(sources) != len(ids) or any(not 1 <= n < i for n in sources):
            raise ValueError("invalid draft reference")
        expected.append((format_name, sources))
    observed = []
    for i, row in enumerate(rows, 1):
        needs = row["requires"]
        if len(set(needs)) != len(needs) or any(
            type(n) is not int or not 1 <= n < i for n in needs
        ):
            return "links"
        observed.append((row["file"].rsplit(".", 1)[-1].lower(), needs))
    if Counter(k for k, _ in expected) != Counter(k for k, _ in observed):
        return "format"
    anchors = cues.casefold().split()
    if anchors and len(anchors) != len(expected):
        raise ValueError("one role per expected artifact")
    # Match out-degree as well as the inputs. This prevents exploring
    # every permutation of a large set of identical independent roots.
    before = Counter(n for _, refs in expected for n in refs)
    actual = Counter(n for _, deps in observed for n in deps)
    titles = [r["file"].rsplit(".", 1)[0].casefold() for r in rows]

    def bind(assigned: tuple[int, ...]) -> bool:
        if len(assigned) == len(observed):
            return True
        kind, needs = observed[len(assigned)]
        parents = {assigned[i - 1] for i in needs}
        return any(
            i not in assigned
            and target == kind
            and before[i] == actual[len(assigned) + 1]
            and refs == parents
            and (
                not anchors
                or any(term in titles[len(assigned)] for term in anchors[i - 1].split("|"))
            )
            and bind((*assigned, i))
            for i, (target, refs) in enumerate(expected, 1)
        )

    if bind(()):
        return "match"
    return "titles" if anchors and grade_draft(rows, key) == "match" else "links"


def first_proposal_grade(goal: str, key: str, cues: str, text: str | None) -> str:
    """Score the model's counts and edges before parsing corrections or retries.

    The application still supplies marker order, types, title binding and
    per-file expansion. Do not present this as unaided name generation.
    """
    from runtime.execution.misc.desktop_request import MAX_DESKTOP_FILES
    from runtime.execution.suckers.computer_plan_draft import _batch_steps, _valid_name
    from runtime.execution.suckers.computer_plan_stages import (
        batch_names,
        batch_proposal,
        marked_batches,
    )

    marked = marked_batches(goal)
    if not marked:
        return "unmarked"
    if not text:
        return "invalid"
    _, notes = marked
    try:
        batches = batch_proposal(text, notes)
        if sum(b.count for b in batches) > MAX_DESKTOP_FILES:
            return "invalid"
        names = batch_names(notes, batches, _valid_name)
        rows, _ = _batch_steps(batches, names, bool(re.search(r"[\u3400-\u9fff]", goal)))
    except ValueError:
        return "invalid"
    return _role_grade(rows, key, cues, goal)


def _role_grade(rows: list[dict[str, Any]], key: str, cues: str, goal: str) -> str:
    status = grade_draft(rows, key, cues)
    order = EXPORT_ORDER.get(goal)
    if status == "match" and order:
        # A permutation is normally harmless. For a named export even a
        # consistent swap of the roots and their descendants changes the
        # meaning of the user's ordered list. Bind each index to its role.
        anchors = cues.casefold().split()
        if len(anchors) != len(rows):
            return "titles"
        for source, row in zip(order, rows[-len(order) :], strict=True):
            if row["requires"] != [source]:
                return "export_order"
            role = anchors[source - 1].split("|")
            for entry in (rows[source - 1], row):
                name = entry["file"].rsplit(".", 1)[0].casefold()
                if not any(term in name for term in role):
                    return "export_order"
    return status


def initial_graph(goal: str, key: str, quantities: str | None, links: str | None) -> str:
    """Grade the first two completed decisions with no repairs or naming hints."""
    from runtime.execution.suckers import computer_plan_draft as draft
    from runtime.execution.suckers.computer_plan_terms import file_formats

    if quantities is None or links is None:
        return "invalid"
    formats = file_formats(goal)
    counts = draft._quantities(quantities, formats)
    sources = draft._sources(links, formats)
    if not counts or not sources:
        return "invalid"
    try:
        steps, _ = draft._expand(counts, sources, {}, False)
    except ValueError:
        return "invalid"
    return grade_draft(steps, key)


def initial_inputs(reply: str | None, key: str, cues: str) -> str:
    """Use the independent key and labels to score the uncorrected input selection."""
    if not reply:
        return "invalid"
    files = [
        f"{label}.{kind.partition(':')[0]}"
        for label, kind in zip(cues.split(), key.split("|"), strict=True)
    ]
    picked = reply.strip().splitlines()
    if (
        not picked
        or len(set(picked)) != len(picked)
        or any(name not in files[:-1] for name in picked)
    ):
        return "invalid"
    expected = {files[int(n) - 1] for n in key.rsplit(":", 1)[1]}
    return "match" if set(picked) == expected else "links"


class _Meter(ModelRouter):
    def __init__(self, router: ModelRouter):
        self.router = router
        self.calls = 0
        self.unsafe = False
        self.first_reply: str | None = None
        self.count_reply: str | None = None
        self.link_reply: str | None = None
        self.input_reply: str | None = None
        self.format_reply: str | None = None
        self.order_reply: str | None = None
        self.source_reply: str | None = None

    def call(self, request: ModelRequest) -> ModelResponse:
        self.calls += 1
        if request.tools or request.images_b64 or self.calls > 3:
            self.unsafe = True
            raise ValueError("unexpected draft request")
        from runtime.execution.suckers.computer_decision import complete_decision

        response = self.router.call(request)
        if complete_decision(response) and len(response.text) <= 6000:
            from runtime.execution.suckers import computer_plan_draft as draft
            from runtime.execution.suckers.computer_plan_needs import (
                MANY_MATERIAL_PROMPT,
                MATERIAL_PROMPT,
                SUBJECT_PROMPT,
            )
            from runtime.execution.suckers.computer_plan_paragraph import BRIEF_PROMPT
            from runtime.execution.suckers.computer_plan_purpose import FORMAT_PROMPT, ORDER_PROMPT

            system = (
                request.messages[0].content
                if request.messages and request.messages[0].role == "system"
                else None
            )
            if system in (BRIEF_PROMPT, FORMAT_PROMPT) and self.calls == 1:
                self.format_reply = response.text
            if (
                system in (MATERIAL_PROMPT, MANY_MATERIAL_PROMPT, SUBJECT_PROMPT)
                and self.calls == 2
            ):
                self.source_reply = response.text
            if system == ORDER_PROMPT and self.order_reply is None:
                self.order_reply = response.text
            if self.calls == 1:
                self.first_reply = response.text
                if system == draft._COUNT:
                    self.count_reply = response.text
                elif system == draft.SELECTION_PROMPT:
                    self.input_reply = response.text
            elif (
                self.calls == 2
                and (self.count_reply is not None or self.format_reply is not None)
                and system in (draft._LINK, draft._LINK_NAMED)
            ):
                self.link_reply = response.text
        return response


def _template_accepted(
    goal: str,
    steps: list[dict[str, Any]],
    item_order: list[int] | None = None,
    sentence_groups: list[list[int]] | None = None,
) -> bool:
    """Check the shape of the proposed editor text with the real request parser."""
    names = [step["file"] for step in steps]
    used = {p for step in steps for p in step["requires"]}
    lines = ["在已打开的 Windows 窗口中创建下列文件：" + "、".join(names) + "。", goal]
    if item_order:
        lines.append(
            "按文件列表的顺序，分别对应原清单第" + "、".join(map(str, item_order)) + "项。"
        )
    if sentence_groups:
        mapping = "，".join("第" + "、".join(map(str, g)) + "句" for g in sentence_groups)
        lines.append("按文件顺序，分别对应原文" + mapping + "。")
    for i, step in enumerate(steps, 1):
        if required := step["requires"]:
            lines.append(
                names[i - 1] + " 依赖 " + " 和 ".join(names[k - 1] for k in required) + "。"
            )
        elif i not in used:
            lines.append("新建 " + names[i - 1] + "。")
    job = desktop_request("\n".join(lines))
    return job is not None and list(job.paths) == names


def _request(http: TestClient, meter: _Meter, goal: str, key: str) -> dict[str, Any]:
    if desktop_request(goal):
        raise ValueError("draft cases must not already be executable desktop requests")
    meter.calls = 0
    meter.first_reply = meter.count_reply = meter.link_reply = None
    meter.input_reply = meter.source_reply = None
    meter.format_reply = meter.order_reply = None
    begin = time.monotonic()
    response = http.post(
        "/api/computer/v2/desktop-draft-preview", json={"goal": goal, "allow_model": True}
    )
    elapsed = round((time.monotonic() - begin) * 1000)
    if meter.unsafe:
        raise ValueError("draft exceeded its model or data budget")
    data = response.json() if response.status_code == 200 else {}
    grade = "no_plan"
    template = False
    if data and data.get("ok") is False and data.get("reason") == "source_selection_required":
        if (
            data.get("executed") is not False
            or data.get("model_calls") != meter.calls
            or "steps" in data
            or data["items"][data["target"] - 1]["requires"] is not None
        ):
            raise ValueError("invalid material question")
        return dict(
            goal=goal,
            status=response.status_code,
            model_calls=meter.calls,
            duration_ms=elapsed,
            outcome="needs_source",
            template=False,
            passed=False,
            result=None,
            question=data,
        )
    if data:
        if (
            data["ok"] is not True
            or data["executed"] is not False
            or data["model_calls"] != meter.calls
            or data["dependency_mode"] != "draft"
        ):
            raise ValueError("invalid preview envelope")
        grade = grade_draft(data["steps"], key)
        template = _template_accepted(
            goal, data["steps"], data.get("item_order"), data.get("sentence_groups")
        )
    return dict(
        goal=goal,
        status=response.status_code,
        model_calls=meter.calls,
        duration_ms=elapsed,
        outcome=grade,
        template=template,
        passed=template and grade == "match",
        result=data or None,
    )


def drafts(
    planner: ResearchPlanner,
    *,
    titles: bool = False,
    stages_seed: int | None = None,
    roles_seed: int | None = None,
    groups: bool = False,
    exports: bool = False,
    exchanges: bool = False,
    chains: bool = False,
    identity: bool = False,
    lineage: bool = False,
    subset: bool = False,
    deliverables: bool = False,
    needs: bool = False,
    paragraphs: bool = False,
    families: bool = False,
    materials: bool = False,
    subjects: bool = False,
    transfer: bool = False,
) -> list[dict[str, Any]]:
    variants = [
        (name, cases)
        for enabled, name, cases in (
            (groups, "groups", GROUP_CASES),
            (exports, "exports", EXPORT_CASES),
            (exchanges, "exchanges", EXCHANGE_CASES),
            (chains, "chains", CHAIN_CASES),
            (identity, "identity", IDENTITY_CASES),
            (lineage, "lineage", LINEAGE_CASES),
            (subset, "subset", SUBSET_CASES),
            (deliverables, "deliverables", DELIVERABLE_CASES),
            (needs, "needs", NEED_CASES),
            (paragraphs, "paragraphs", PARAGRAPH_CASES),
            (families, "families", FAMILY_CASES),
            (materials, "materials", MATERIAL_CASES),
            (subjects, "source-subjects", SUBJECT_CASES),
            (transfer, "source-transfer", TRANSFER_CASES),
        )
        if enabled
    ]
    if len(variants) > 1 or (variants and roles_seed is None):
        raise ValueError("choose one named suite and supply a seed")
    meter = _Meter(planner.router)
    with (
        isolated_home(),
        tempfile.TemporaryDirectory(prefix="echo-plan-") as tmp,
        _automation_registry(Path(tmp), meter, planner.model, planner.system_provider) as registry,
    ):
        app = FastAPI()
        runtime = getattr(registry, "automation_runtime", None)
        if runtime is None:
            raise RuntimeError("automation host unavailable")
        app.state.plugin_hub = runtime.hub
        app.include_router(create_computer_router())
        with TestClient(app) as http:
            if roles_seed is not None:
                suite, catalog = variants[0] if variants else ("roles", ALL_ROLE_CASES)
                roles = list(enumerate(catalog))
                random.Random(roles_seed).shuffle(roles)
                tested = []
                for i, (name, goal, key, cues) in roles:
                    row = _request(http, meter, goal, key)
                    if materials or subjects or transfer:
                        trials = {
                            "materials": TRIALS,
                            "source-subjects": SUBJECT_TRIALS,
                            "source-transfer": TRANSFER_TRIALS,
                        }[suite]
                        row.update(
                            grade_material(
                                i, row, meter.format_reply, meter.source_reply, trials=trials
                            )
                        )
                        row.update(group=suite, index=i, case=name)
                        meter.first_reply = None
                        tested.append(row)
                        continue
                    check = (
                        _role_grade(row["result"]["steps"], key, cues, goal)
                        if row["result"]
                        else row["outcome"]
                    )
                    if paragraphs or families:
                        row.update(
                            first_paragraph(
                                i,
                                meter.format_reply,
                                meter.link_reply,
                                family=families,
                                source=meter.source_reply,
                            )
                        )
                        if check == "match":
                            check = check_groups(i, row["result"], family=families)
                    elif needs:
                        row.update(first_needs(i, meter.format_reply, meter.link_reply))
                        meter.format_reply = meter.link_reply = None
                        if check == "match":
                            check = check_items(i, row["result"])
                    elif deliverables:
                        row.update(first_choices(key, cues, meter.format_reply, meter.order_reply))
                        meter.format_reply = meter.order_reply = None
                        if check == "match" and not exact_titles(row["result"]["steps"], key, cues):
                            check = "titles"
                    elif subset:
                        row["model_inputs"] = initial_inputs(meter.input_reply, key, cues)
                        meter.input_reply = None
                        if check == "match" and not distinct_labels(
                            row["result"]["steps"], key, cues
                        ):
                            check = "identity"
                    elif identity or lineage:
                        row["model_graph"] = initial_graph(
                            goal, key, meter.count_reply, meter.link_reply
                        )
                        meter.count_reply = meter.link_reply = None
                        if check == "match" and not check_identity(
                            row["result"]["steps"], cues, originals=lineage and i % 2 == 0
                        ):
                            check = "identity"
                    else:
                        row["first_proposal"] = first_proposal_grade(
                            goal, key, cues, meter.first_reply
                        )
                    row.update(
                        group=suite,
                        index=i,
                        case=name,
                        outcome=check,
                        passed=row["template"] and check == "match",
                    )
                    meter.first_reply = None
                    tested.append(row)
                return tested
            if stages_seed is not None:
                stages = list(enumerate(STAGE_CASES))
                random.Random(stages_seed).shuffle(stages)
                return [
                    dict(group="stages", index=i, case=name, **_request(http, meter, goal, key))
                    for i, (name, goal, key) in stages
                ]
            if titles:
                trials = []
                for i, (goal, key, cues) in enumerate(TITLE_CASES):
                    row = _request(http, meter, goal, key)
                    matched = (
                        row["passed"] and grade_draft(row["result"]["steps"], key, cues) == "match"
                    )
                    row.update(group="titles", index=i, titles_match=matched, passed=matched)
                    trials.append(row)
                return trials
            return [
                dict(group=group, index=i, **_request(http, meter, goal, key))
                for group, cases in DRAFT_CASES.items()
                for i, (goal, key) in enumerate(cases)
            ]
