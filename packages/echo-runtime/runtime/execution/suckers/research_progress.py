"""Content-free research milestones, scoped to the active request."""

from __future__ import annotations

from collections.abc import Callable, Iterator
from contextlib import contextmanager, suppress
from contextvars import ContextVar
from dataclasses import dataclass
from threading import Event

# Only fixed labels and bounded counters can reach the client. Do not forward
# arbitrary events, prompts, sample text, addresses, filenames or exception text.
_MESSAGES = {
    "desktop_plan": "已安排 {files} 份文件的制作顺序，正在核对窗口和可用控件。",
    "desktop_inspected": "已检查 {inspected}/{windows} 个指定窗口，正在核对每份文件的导出位置。",
    "desktop_verified": "已核验 {checked}/{files} 份文件，正在准备下一步。",
    "desktop_resume": "已重新检查前 {checked} 份文件，从下一份继续。",
    "desktop_imported": "已核验 {checked}/{files} 份文件。当前目标已导入 {imported}/{inputs} 份来源表，还未保存。",
    "start_browser": "已启动独立浏览器，正在核对入口。",
    "skip_incomplete_pair": "这张表缺少一项原始数据，正在站内查找同时列出两项的表格。",
    "plan_ratio_branch": "已按两项数据的名称选择入口，正在核对目标页面。",
    "verify_ratio_columns": "已核对两项数据和相除顺序，正在逐行检查单位与分母。",
    "plan_annual_change": "已确认两个年份和增减方向，正在查找同一张表的原始数据。",
    "rank_annual_change": "已比较 {rows} 行的两年原值，选出 {records} 行。",
    "plan_numbers": "正在查证 {topics} 项数值，核对适用条件和原句。",
    "check_number_page": "正在检查第 {page} 页正文中的数值和单位。",
    "return_number_index": "已从第 {page} 页的目录里选出另一条路径。",
    "change_number_page": "第 {topic_index} 个问题还缺原文依据，正在查阅其他页面。",
    "verify_numbers": "已查阅 {pages} 页，核对 {records} 项数值和原文依据。",
    "plan_study": "已把学习目标拆成 {topics} 个方向，正在查找合适的文档。",
    "select_study": "已规划 {pages} 步学习路线，准备逐页核对标题和来源。",
    "verify_study": "已核对 {records} 篇文档，正在复核推荐顺序。",
    "plan_reading": "已从可见目录为 {checked}/{topics} 个主题选出文档。",
    "open_reading_index": "正在打开第 {page} 个目录，核对其中可见的文档入口。",
    "reading_route": "已确定 {topics} 个入口，准备逐页核对文档。",
    "read_document": "正在核对第 {page}/{topics} 篇文档的内容和来源。",
    "verify_reading": "已逐页核对 {records} 篇文档的指定内容和来源。",
    "plan_site_search": "已确认公开搜索框和 {records} 个搜索词，准备逐组核对。",
    "read_search": "正在检查第 {page} 组的搜索词和表格，再按要求排名。",
    "search_verified": "已按搜索词分别核对，共 {records} 行。",
    "compare_source": "正在独立读取第 {page} 个来源，共 2 个来源。",
    "plan_details": "已定位 {records} 个入选项的详情页，准备逐个核对标题和字段。",
    "verify_detail": "已核对 {checked}/{records} 个详情页的标题和指定字段。",
    "recheck_detail": "恢复任务，已重新核对 {checked}/{records} 个详情页。",
    "plan_profile_checks": "已确认第一张榜单入选项的资料页链接，准备逐项核对 {records} 个全名。",
    "verify_profile": "已核对 {checked}/{records} 个资料页全名。",
    "recheck_profile": "恢复任务，已重新核对 {checked}/{records} 个资料页全名。",
    "scroll_for_table": "已滚动页面，正在检查表格是否显示。",
    "verify_original_table": "页面使用固定表头。将另读原网页，核对是否显示了全部 {rows} 行。",
    "original_table_checked": "已与未执行脚本的网页逐行核对，数据一致。",
    "compare_rankings": "两张榜单各取 {records} 条，其中 {checked} 个名称完全相同。",
    "directory_scan": "正在从 {links} 个可见链接中查找目标页面。",
    "directory_articles": "正在核对 {candidates} 个可见的分类或文章标题。",
    "directory_full_index": "发现一个工具总目录，正在判断是否适合继续查找。",
    "directory_table_index": "发现一个表格目录，正在核对是否与目标有关。",
    "directory_indexes": "已按页面标题区分 {links} 个栏目，正在查找表格。",
    "directory_language": "表头是中文，正在核对站内的中文资料入口。",
    "directory_subjects": "正在按列名的含义比较 {candidates} 个资料标题。",
    "directory_examples": "已分开重复数值示例，正在比较其余 {links} 个入口。",
    "directory_preview": "根据栏目简介找到 {links} 个可能的入口，正在核对表头。",
    "scroll_for_directory": "已向下滚动，正在重新核对显示出来的目录链接。",
    "directory_ready": "已沿目录中的 {depth} 个链接到达目标页，正在核对表头。",
    "plan": "已规划 {topics} 个栏目，每栏查阅 {pages} 页，保留 {per_topic} 条。",
    "resume": "正在重新核对上次完成的 {sections} 个栏目。",
    "reconnect_entry": "原网页连接中断。正在重新连接并核对已保存的记录。",
    "checkpoint_rechecked": "已重新核对 {pages} 个来源页。",
    "recheck_directory_changed": "无法确认上次路径中的第 {depth} 个链接，已暂停。",
    "recheck_structure_changed": "当前页面无法唯一定位上次核对的表格，已暂停。",
    "recheck_headings_changed": "页面标题或候选表头与上次不一致，已暂停。",
    "recheck_rows_changed": "原始记录或对应链接与上次不一致，已暂停。",
    "refresh_report_selection": "来源表有变化，正在按原指标重新核对。确认新版前不会写入文件。",
    "recheck_unstable": "连续两次读取的记录不一致，已暂停。",
    "checking_sources": "正在复查上次的来源，已核对 {checked}/{pages} 页。",
    "follow_next_page": "正在读取当前栏目的第 {page} 页。",
    "omit_table_dashes": "有 {rows} 行用长横线标记缺失值，未计入数值比较。",
    "omit_table_missing": "另有 {rows} 行缺少数值，未计入比较。",
    "omit_ratio_rows": "按要求排除了 {rows} 行缺值或分母不大于零的记录。",
    "resolve_physical_dimension": "已重新对照字段的物理量、单位和排序方向。",
    "verify_catalogue_subject": "品类与表头相符，已核对 {rows} 个型号的名称。",
    "rank_table": "已按指定列比较 {rows} 行数值，保留 {records} 行。",
    "plan_groups": "已核对分组列、计算方式和排序顺序，计划保留 {records} 组。",
    "group_table": "已将 {rows} 行分为 {groups} 组，按计算结果选出 {records} 组。",
    "verify_group_totals": "明细表的 {rows} 行数据与汇总表的 {groups} 组结果逐一相符。",
    "filter_table": "已逐行核对 {rows} 行数据，其中 {records} 行符合筛选条件。",
    "select_table": "已从 {tables} 张可见表中核对并选中指定表格。",
    "metric_hypothesis": "已根据问题确定要查找的对象和指标，正在核对网页表头。",
    "match_metric": "已核对 {tables} 张可见表，正在检查入选表格的数值和对象是否重复。",
    "ambiguous_table": "有 {tables} 张可见表匹配，已暂停选表。",
    "select_tab": "已从 {tabs} 个页内选项卡中确认目标，正在核对对应面板。",
    "open_details": "已离线展开本页的折叠区，正在核对其中的数据表。",
    "reveal_table_rows": "已展开 {revealed} 行并核对原有数据。将比较全部 {rows} 行。",
    "expand_page_length": "已调整每页条数并核对原有数据。将比较全部 {rows} 行。",
    "read_local_pages": "已往返核对 {pages} 页，共 {rows} 行。",
    "short_table": "指定数据表只有 {rows} 行，少于要求的 {records} 行。已暂停，未从其他表补齐。",
    "collect": "已核对第 {topic_index} 个栏目，保留 {records} 条。",
    "discard_stale_recovery": "上次暂存已过期或与本次核验不符，将按新确认的计划生成文件。",
    "local_recovery_cleanup_pending": "报告已交付，但暂存文件未能清理，请检查工作区。",
    "start_spreadsheet": "正在创建工作簿并核对计算结果。",
    "plan_delivery": "已安排三个办公应用的交接顺序，共需交付 {files} 份文件。",
    "start_slides": "已确认独立的 WPS 演示实例，正在根据工作簿生成幻灯片。",
    "save_slides": "已生成 {pages} 页演示文稿。",
    "read_back_rows": "重新打开工作簿后，{rows} 行数据均已核对。",
    "verify_rank_gaps": "已复核工作簿公式和 {records} 个同名项的名次差。",
    "verify_group_formulas": "重新打开工作簿后，已核对 {records} 组公式和 {rows} 行参与计算的原始数值。",
    "verify_annual_formulas": "已重开工作簿，核对 {records} 条净变化公式和 {rows} 个原始数值。",
    "verify_ratio_formulas": "已重开工作簿，核对了 {records} 个比值公式及其使用的 {rows} 个原始数值。",
    "restore_office": "已复核上次保存的 {files} 份临时成果及 {rows} 行数据，正在继续交付。",
    "office_stage_verified": "已核对并暂存 {files} 份文件，暂停后可从这里继续。",
    "start_writer": "正在用工作簿中读回的数据编写简报。",
    "export_pdf": "已导出 PDF，正在复核交付文件。",
    "verify_three_files": "已核对表格、简报和 PDF，正在保存到目标目录。",
    "verify_four_files": "表格、简报、PDF 和演示文稿均已核对，正在保存到目标目录。",
    "start_editor_review": "正在独立桌面用 VS Code 打开 {rows} 行核对清单。",
    "editor_preview_checked": "VS Code 的预览已与工作簿逐格核对，共 {rows} 行、{columns} 列。",
    "verify_five_files": "表格、简报、PDF、演示和 Markdown 清单全部通过核验，正在交付。",
}
_COUNTERS = frozenset(
    {
        "topics",
        "depth",
        "links",
        "candidates",
        "per_topic",
        "pages",
        "sections",
        "checked",
        "page",
        "topic_index",
        "records",
        "revealed",
        "rows",
        "groups",
        "columns",
        "tables",
        "tabs",
        "inspected",
        "windows",
        "files",
        "inputs",
        "imported",
    }
)
_Observer = Callable[[str, int, dict[str, int]], None]
_OBSERVER: ContextVar[_Observer | None] = ContextVar("research_progress", default=None)


@dataclass
class _StatusStream:
    send: Callable[[str], None]
    sent: int = 0
    last_ms: int = -1
    previous: str = ""
    previous_action: str = ""

    def publish(self, action: str, at_ms: int, message: str) -> None:
        # A long task can emit dozens of internal events. Surface the
        # handoffs, not every page, and keep the final answer separate.
        preview = action in ("start_editor_review", "editor_preview_checked")
        if self.sent >= (10 if preview else 8) or self.previous == message:
            return
        if action == "plan":
            if self.sent and self.previous_action != "directory_ready":
                return
        elif action in (
            "directory_scan",
            "directory_articles",
            "directory_full_index",
            "directory_table_index",
            "directory_preview",
            "directory_indexes",
            "directory_language",
            "directory_subjects",
            "directory_examples",
            "scroll_for_directory",
        ):
            if self.sent:
                return
        elif action == "plan_reading":
            # Identification can take longer than opening the pages themselves.
            # Emit at most one early count, even if a later topic needs clarification.
            if self.sent or at_ms < 5000:
                return
        elif action in ("collect", "checking_sources", "check_number_page"):
            if self.sent >= 5 or at_ms - self.last_ms < 18_000:
                return
        elif action not in (
            "desktop_plan",
            "desktop_inspected",
            "desktop_verified",
            "desktop_imported",
            "desktop_resume",
            "compare_source",
            "compare_rankings",
            "directory_ready",
            "plan_numbers",
            "change_number_page",
            "return_number_index",
            "verify_numbers",
            "plan_study",
            "select_study",
            "verify_study",
            "reading_route",
            "plan_details",
            "verify_detail",
            "recheck_detail",
            "open_reading_index",
            "verify_reading",
            "plan_site_search",
            "search_verified",
            "plan_groups",
            "plan_annual_change",
            "skip_incomplete_pair",
            "plan_ratio_branch",
            "verify_ratio_columns",
            "omit_ratio_rows",
            "rank_annual_change",
            "group_table",
            "verify_group_totals",
            "resume",
            "reconnect_entry",
            "checkpoint_rechecked",
            "recheck_directory_changed",
            "recheck_structure_changed",
            "recheck_headings_changed",
            "recheck_rows_changed",
            "refresh_report_selection",
            "recheck_unstable",
            "select_table",
            "metric_hypothesis",
            "match_metric",
            "ambiguous_table",
            "select_tab",
            "open_details",
            "reveal_table_rows",
            "expand_page_length",
            "read_local_pages",
            "filter_table",
            "verify_rank_gaps",
            "verify_group_formulas",
            "verify_annual_formulas",
            "verify_ratio_formulas",
            "read_back_rows",
            "restore_office",
            "office_stage_verified",
            "start_slides",
            "start_editor_review",
            "editor_preview_checked",
            "short_table",
        ):
            return
        self.sent += 1
        self.last_ms = at_ms
        self.previous = message
        self.previous_action = action
        self.send(message)


_STATUS: ContextVar[_StatusStream | None] = ContextVar("research_status", default=None)


@contextmanager
def public_research_status(send: Callable[[str], None]) -> Iterator[None]:
    """One bounded stream per turn, separate from the private reasoning channel."""
    token = _STATUS.set(_StatusStream(send))
    try:
        yield
    finally:
        _STATUS.reset(token)


# The realtime consumer may finish before a cancelled Windows COM call
# releases its private workbook. This signal carries no user data and is
# attached only to this turn, including its tool worker's copied context.
_OFFICE_BUSY: ContextVar[Event | None] = ContextVar("office_busy", default=None)


@contextmanager
def watch_office_cleanup(active: Event) -> Iterator[None]:
    token = _OFFICE_BUSY.set(active)
    try:
        yield
    finally:
        _OFFICE_BUSY.reset(token)


def office_cleanup_marker() -> Event | None:
    return _OFFICE_BUSY.get()


@contextmanager
def research_progress_scope(observer: _Observer) -> Iterator[None]:
    """Subscribe inside one host request. A progress event is never a receipt."""
    token = _OBSERVER.set(observer)
    try:
        yield
    finally:
        _OBSERVER.reset(token)


def _format_progress(action: str, facts: dict[str, object]) -> tuple[str, dict[str, int]] | None:
    template = _MESSAGES.get(action)
    if not template:
        return None
    counters = {
        k: v for k, v in facts.items() if k in _COUNTERS and type(v) is int and 0 <= v <= 480
    }
    try:
        return template.format_map(counters), counters
    except KeyError:
        return None


def notify_progress(action: str, at_ms: int, facts: dict[str, object]) -> None:
    progress = _format_progress(action, facts)
    if progress is None:
        return
    message, counters = progress
    status = _STATUS.get()
    if status is not None:
        with suppress(Exception):
            status.publish(action, at_ms, message)
    observer = _OBSERVER.get()
    if observer is not None:
        with suppress(Exception):
            observer(action, at_ms, counters)
    # Older hosts may have only the orchestration callback. Never double
    # publish or promote arbitrary orchestration text to a public message.
    if status is not None:
        return
    with suppress(Exception):
        from ._delegation_skills_common import _emit_orchestration_progress

        _emit_orchestration_progress(message)
