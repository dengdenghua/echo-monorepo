"""A literal, inert Markdown handoff from the verified Windows workbook."""

from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass
from typing import Any

from .research_contract import (
    Finding,
    Inquiry,
    ResearchStop,
    aggregate,
    includes_summary_row,
    metadata_headers,
)
from .shortlist_evidence import describe_notes

CHECKLIST = "review.md"
TITLE = "数据核对清单"


def _literal(value: str) -> str:
    """Keep data out of Markdown syntax, autolinks, images, and HTML."""
    if (
        not value
        or len(value) > 680
        or value != " ".join(value.split())
        or any(not c.isprintable() for c in value)
    ):
        raise ResearchStop("review_text_unsupported", "needs_user_takeover")
    # Character references are decoded as literal text, not reparsed markup.
    return "".join(
        c
        if c.isalnum()
        or c in " ,，。·()-+%£¥€$"
        or (c == "." and i > 0 and value[i - 1].isdigit() and value[i + 1 : i + 2].isdigit())
        else f"&#{ord(c)};"
        for i, c in enumerate(value)
    )


@dataclass(frozen=True)
class ReviewSheet:
    summary: str
    headers: tuple[str, ...]
    rows: tuple[tuple[str, ...], ...]
    footer: str

    @property
    def grid(self) -> tuple[tuple[str, ...], ...]:
        return (self.headers, *self.rows)

    def text(self) -> str:
        """Only this renderer supplies content to the private editor."""

        def line(row: tuple[str, ...]) -> str:
            return "| " + " | ".join(map(_literal, row)) + " |"

        lines = [
            "# " + TITLE,
            "",
            _literal(self.summary),
            "",
            line(self.headers),
            "|" + "---|" * len(self.headers),
            *(line(row) for row in self.rows),
            "",
            _literal(self.footer),
            "",
        ]
        body = "\n".join(lines)
        if len(body.encode("utf8")) > 32_768:
            raise ResearchStop("review_text_unsupported", "needs_user_takeover")
        return body

    def proof(self) -> dict[str, Any]:
        content = json.dumps(
            [TITLE, self.summary, self.grid, self.footer], ensure_ascii=False, separators=(",", ":")
        )
        return {
            "viewer": "vscode-uia",
            "rows": len(self.rows),
            "columns": len(self.headers),
            "render_sha256": hashlib.sha256(content.encode()).hexdigest(),
            "file_sha256": hashlib.sha256(self.text().encode()).hexdigest(),
        }

    def verifies(self, receipt: Any, files: Any) -> bool:
        if not isinstance(receipt, dict) or not isinstance(files, dict):
            return False
        expected = self.proof()
        return (
            type(receipt.get("rows")) is int
            and type(receipt.get("columns")) is int
            and receipt == expected
            and files.get(CHECKLIST) == expected["file_sha256"]
        )


def checklist(plan: Inquiry, rows: list[Finding], digest: str) -> ReviewSheet:
    """No URL, app name, selector or formatting code is supplied by a page."""
    if not 1 <= len(rows) <= 30 or not re.fullmatch(r"[a-f0-9]{64}", digest):
        raise ResearchStop("review_content_mismatch", "verification_failed")
    grid = []
    n = len(rows)
    if plan.table_mode:
        keys = tuple(k for k, _ in rows[0].fields)
        summary = f"共 {n} 条记录，{len(keys)} 个原始字段"
        if plan.ratio_columns:
            summary = f"共 {n} 条记录，{len(keys) - 1} 个原始字段和 1 个计算字段"
        if plan.detail_fields:
            summary = f"已核对 {n} 个详情页，每项 {len(plan.detail_fields)} 个字段"
        searched = plan.table_mode == "search"
        reading = plan.table_mode == "reading"
        if reading:
            summary = (
                f"已核对 {n} 篇文档，每篇保留页面标题与前 {plan.guide_sections} 个小节标题"
                if plan.guide_sections
                else f"已逐页核对 {n} 篇文档的标题和来源"
            )
            if plan.guide_numbers:
                summary = f"已核对 {n} 项公开数值，单位和适用条件见原文依据"
            if plan.guide_purpose:
                summary = f"围绕「{plan.guide_purpose}」选出 {n} 个参数，已核对默认值和原文"
            if plan.guide_goal:
                summary = f"围绕「{plan.guide_goal}」推荐 {n} 步学习路线，已逐页核对标题和来源"
        if searched:
            summary = f"{len(plan.topics)} 个搜索词，分别取前 {plan.per_topic} 行，共 {n} 行"
            if plan.pages > 1:
                summary += f"，每词合并前 {plan.pages} 页"
        if plan.annual_columns:
            from .research_annual_change import period_labels

            start, end, _ = period_labels(plan)
            summary = f"入选 {n} 项，净变化为 {end} 年原值减去 {start} 年原值，原表数据行从 1 开始"
        if plan.reduction:
            samples = sum(int(r.fields[3][1]) for r in rows)
            summary = f"按 {plan.topics[0]} 分组，入选 {n} 组，共 {samples} 行，计算{rows[0].fields[2][1]}"
            if plan.audit_sections:
                summary += "，已逐组复核汇总表"
        elif plan.audit_sections:
            summary += "，子表中的名称和各年数据已逐项核对"
        if plan.table_mode == "comparison":
            from .research_comparison import overlap, widest_gap

            summary = f"两个来源各取 {plan.per_topic} 项，{overlap(rows)} 个名称完全相同，分别排序"
            if plan.profiles:
                summary += "，榜单 A 已逐项核对资料页全名"
            if plan.rank_gap:
                gap, ties = widest_gap(rows)
                if gap is None:
                    summary += "，无同名入选项，无法计算名次差"
                else:
                    summary += f"，最大名次差为 {gap} 位，共 {len(ties)} 项"
        if plan.comparison_basis:
            from .comparison_evidence import purpose_caption

            summary += "。" + purpose_caption(plan).rstrip("。")
        if plan.peer_digest:
            from .comparison_lookup import summary as peer_summary

            summary += "。" + peer_summary(rows).rstrip("。")
        if plan.metric_section:
            summary += f"，章节 {plan.metric_section}"
        if plan.lookup_section:
            summary += f"，已选表格「{plan.lookup_section}」"
        if plan.conditions:
            summary += f"，{plan.filter_label}"
        if plan.shortlist:
            summary += f"，用途为「{plan.shortlist[0]}」，采用单项指标"
            if plan.shortlist_notes or plan.shortlist_basis:
                summary += "，" + describe_notes(plan)
        if plan.rank_column:
            order = "降序" if plan.order == "highest" else "升序"
            summary += f"，按 {plan.rank_column} {order}"
        if plan.rank_omitted and not plan.ratio_columns:
            summary += f"，已略过 {plan.rank_omitted} 个缺失值"
        if includes_summary_row(plan, rows):
            summary += "，结果含疑似汇总行"
        category = "步骤" if plan.guide_goal else "主题"
        extra = ("搜索词",) if searched else (category,) if reading else ()
        headers = (*metadata_headers(keys, "序号", *extra), *keys)
        for i, r in enumerate(rows, 1):
            if tuple(k for k, _ in r.fields) != keys:
                raise ResearchStop("review_content_mismatch", "verification_failed")
            grid.append(
                (
                    f"R{i:03d}",
                    *((r.topic,) if searched or reading else ()),
                    *(v or "—" for _, v in r.fields),
                )
            )
    else:
        summary = f"{len(plan.topics)} 个栏目，共 {n} 条记录"
        price = bool(rows[0].amount)
        headers = ("序号", "栏目", "条目")
        if price:
            summary += f"，合计 {rows[0].unit} {aggregate(rows)}"
            headers = (*headers, f"价格 ({rows[0].unit})")
        for i, r in enumerate(rows, 1):
            grid.append((f"R{i:03d}", r.topic, r.name, *((r.amount,) if price else ())))
    return ReviewSheet(summary, headers, tuple(grid), "数据指纹 " + digest[:16])
