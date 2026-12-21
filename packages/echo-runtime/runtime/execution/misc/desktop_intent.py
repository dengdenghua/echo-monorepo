"""Desktop capture & execution tier routing intent shared by turn routing and automation."""

import re
from collections.abc import Callable
from typing import Any

from .detail_intent import catalog_request, detail_request
from .guide_intent import reading_list, route_text, selection_title
from .metric_intent import metric_request, section_name
from .paired_shortlist import comparison_request
from .report_review_intent import report_confirmation, split_hold
from .search_intent import site_search
from .shortlist_intent import purchase_price_preference, shortlist_request
from .spoken_recommendation import direct_question

_CAPTURE_ACTION = re.compile(
    r"\bscreen_(?:capture|info)\b|"
    r"(?:截取|捕获)[^。！？!?；;\n]{0,20}(?:屏幕|桌面|窗口)|"
    r"(?:请|帮我|给我)[^。！？!?；;\n]{0,8}(?:截图|截屏|截个图|截一张图)|"
    r"^(?:截图|截屏)[。！.!]?$|"
    r"\b(?:take|capture)\b[^.!?;\n]{0,24}\b(?:screenshot|screen|desktop|window)\b",
    re.IGNORECASE,
)

_CLI_API_RE = re.compile(
    r"\b(?:git|pytest|uv|npm|pnpm|pip|docker|curl|bash|powershell|pwsh|python|node|grep|rg|sed|awk|api|sql|json|csv|refactor|build|test|compile)\b|"
    r"(?:命令行|终端|脚本|接口|调用\s*api|代码重构|批量重命名|批量修改|查询日志|跑测|单测|编译|部署)",
    re.IGNORECASE,
)

_BROWSER_CDP_RE = re.compile(
    r"https?://|\b(?:browser|webpage|website|dom|cdp|playwright|chrome|edge|firefox|tab|url|login\s+to|web\s+app|html|css|form)\b|"
    r"(?:浏览器|网页|网站|页面|标签页|打开网址|点击链接|填写表单|登录账号|后台系统|控制台页面)",
    re.IGNORECASE,
)

_VISION_ZOOM_RE = re.compile(
    r"\b(?:canvas|webgl|figma|blender|photoshop|cad|rdp|vnc|remote\s+desktop|game|pixel|tiny\s+icon|zoom|screenshot|image\s+editor|unlabeled)\b|"
    r"(?:画布|小图标|缩放|精确点击|远程桌面|游戏界面|无标签|设计稿|修图|截图点击|视觉定位)",
    re.IGNORECASE,
)

_NATIVE_RE = re.compile(
    r"(?<![a-z0-9])(?:notepad|excel|wordpad|file explorer|windows settings|finder|textedit|uia|win32)(?![a-z0-9])|"
    r"记事本|文件资源管理器|系统设置|原生窗口|桌面应用|窗口控件|桌面软件",
    re.I,
)
_COMMAND_RE = re.compile(
    r"\b(?:git|pytest|curl|bash|powershell|pwsh|command line|terminal|shell|cli|run tests)\b|"
    r"命令行|终端|脚本|调用\s*(?:API|接口)|单元测试|编译|部署",
    re.I,
)
_BROWSER_WORK_RE = re.compile(
    r"\b(?:download|export|submit|fill|apply|select|save)\b|下载|导出|提交|填写|筛选|保存|勾选",
    re.I,
)
_LIVE_RE = re.compile(
    r"@(?:chrome|browser|edge)(?![a-z0-9_])|当前(?:页面|标签|浏览器|网页)|已登录|已有标签|已打开|"
    r"(?:chrome|edge|firefox)(?:浏览器|中|里)|在\s*(?:chrome|edge|firefox)(?![a-z0-9])|"
    r"\b(?:current (?:tab|page|browser)|active tab|signed[ -]in|logged[ -]in|existing browser|"
    r"in (?:chrome|edge|firefox))\b",
    re.I,
)
_LOCAL_PREVIEW_RE = re.compile(
    r"https?://(?:localhost|127(?:\.\d+){3}|\[::1\])(?=[:/?#\s]|$)", re.I
)
_LISTING_RE = re.compile(
    r"(?:栏目|类目|分类|目录页|标签下|条目|商品|最低价|最高价|最便宜|价格最低|价格最高|各取|每组|数据表|表格中|前\s*[一二三123]\s*页|"
    r"(?:首|第一)[个张]表|表格内|表中|\btab\b.{0,80}\btable\b|"
    r"\b(?:categor(?:y|ies)|tags?|catalogue|listings?|cheapest|priciest|products?|data table|first table|table rows|table (?:captioned|titled|with|on this page)|first \d+ rows)\b)",
    re.I,
)
_WINDOWS_REPORT_RE = re.compile(
    r"(?<![a-z])(?:wps|microsoft\s+office|excel.{0,35}word|word.{0,35}excel)(?![a-z])", re.I
)
_DENY_REPORT = re.compile(
    r"(?:不(?:想|愿|用|要|需要|必|准|使用|生成|导出|创建)|无需|无须|禁止|只读|只看|仅查看|(?<!分)别(?:用|生成|创建|写入|制作|导出)|不写入|"
    r"\b(?:without|no|not|never|don['’]t|avoid|read[- ]only)\b)"
    r".{0,30}(?:报告|简报|输出|文档|文件|表格|生成|导出|保存|write|creat|export|sav|report|brief|wps|office|excel|word|pdf)",
    re.I,
)
_REPORT_REQUEST_RE = re.compile(
    r"(?:报告|简报|汇总表|调研表|生成.{0,20}表格|汇总.{0,16}文档|\b(?:brief|reports?|workbook)\b)",
    re.I,
)


_RESEARCH_RESUME = re.compile(
    r"(?:(?:请|麻烦|帮我|请帮我)?(?:继续|恢复|接着|重试)(?:执行|完成|做)?(?:上次|之前|刚才|上回|刚刚|原来)?(?:的)?(?:任务|调研|报告|工作|比价|收集|简报)?"
    r"|(?:please\s+)?(?:resume|continue|retry)(?:\s+(?:the\s+)?(?:last\s+|previous\s+|same\s+)?(?:task|research|report|comparison))?)"
    r"[\s。.!！]*",
    re.I,
)


_READING_REPLY = re.compile(
    r"(?:请?继续调研[，, ]*选(?:择)?[ ]*|(?:please +)?continue +research +with +)"
    r'(?:"([a-z ()]{4,55})"|「([a-z ()]{4,55})」|“([a-z ()]{4,55})”|([a-z ()]{4,55}))[。.!！]?',
    re.I | re.ASCII,
)


_TABLE_REPLY = re.compile(
    r"(?:请?继续调研[，, ]*选(?:择)?表(?:[ ]*([AB]))?[ ]*(?:「([^「」\r\n]{1,70})」|“([^“”\r\n]{1,70})”)"
    r'|(?:please +)?continue +research +(?:on +([AB]) +)?in +section +"([^"\r\n]{1,70})")[。.!！]?',
    re.ASCII | re.I,
)


def _selected_table(goal: str) -> tuple[str, str]:
    match = _TABLE_REPLY.fullmatch(str(goal or "").strip())
    if not match:
        return "", ""
    label = match[2] or match[3] or match[5] or ""
    return ((match[1] or match[4] or "").upper(), label) if section_name(label) else ("", "")


def table_reply(goal: str) -> str:
    """Only a quoted section name, with no other instruction or grant."""
    return _selected_table(goal)[1]


def table_source(goal: str) -> str:
    return _selected_table(goal)[0]


def recent_pair_choices(goal: str, context: dict[str, Any] | None) -> tuple[str, str]:
    """Bind a reply to its own page. Never carry a choice past a new task."""

    def latest(source: str) -> str:
        def skip(text: str) -> bool:
            return is_research_continuation(text) and table_source(text) != source

        if table_source(goal) == source:
            return table_reply(goal)
        prior = previous_user_text(goal, context, skip)
        return table_reply(prior) if table_source(prior) == source else ""

    return latest("A"), latest("B")


def recent_table_choice(goal: str, context: dict[str, Any] | None) -> str:
    if choice := table_reply(goal):
        return choice

    def skip(other: str) -> bool:
        return is_research_continuation(other) and not table_reply(other)

    return table_reply(previous_user_text(goal, context, skip))


def reading_reply(goal: str) -> str:
    """A reply is a literal menu label. It grants no authority on its own."""
    match = _READING_REPLY.fullmatch(str(goal or "").strip())
    value = next((s for s in match.groups() if s), "") if match else ""
    return value if selection_title(value) else ""


def is_research_continuation(goal: str) -> bool:
    return bool(
        _RESEARCH_RESUME.fullmatch(str(goal or "").strip())
        or reading_reply(goal)
        or table_reply(goal)
        or report_confirmation(goal)
    )


_DESKTOP_RESUME = re.compile(
    r"(?:(?:请|麻烦|帮我|请帮我)?(?:继续|恢复|接着)(?:执行|完成|做)?"
    r"(?:上次|之前|刚才|上回|刚刚|原来)?的?(?P<zh>桌面|多文件|桌面多文件|跨应用)?(?:任务|工作|操作)?"
    r"|(?:please\s+)?(?:resume|continue)(?:\s+(?:the\s+)?(?:last\s+|previous\s+|same\s+)?"
    r"(?:(?P<en>desktop|multi[- ]?file|cross[- ]app)\s+)?(?:task|job|workflow))?)"
    r"[\s。.!！]*",
    re.I,
)

_REFOCUS = re.compile(
    r"(?:请?(?:继续|恢复)(?:上次的?|原来的?)?(?:桌面|跨应用)?(?:任务|操作)?[，, ]*(?:并|并且)?切回(?:原来?的?|之前的)窗口"
    r"|请?切回(?:原来?的?|之前的)窗口[，, ]*(?:并)?(?:继续|恢复)(?:桌面|跨应用)?(?:任务|操作)?"
    r"|(?:please\s+)?(?:resume|continue)(?:\s+the\s+desktop\s+task)?\s+and\s+"
    r"(?:refocus|switch\s+back\s+to)\s+the\s+(?:original|previous)\s+window)[\s。.!！]*",
    re.I,
)


_REBUILD = re.compile(
    r"(?:(?P<zh>切回原窗口[，, ]+)?(?:重新导入暂停时的来源表|只补回缺失的 (?P<count_zh>[1-6]) 份来源表)并再次暂停|"
    r"(?P<en>refocus the original window, )?Reimport (?:the paused source tables|"
    r"only the missing source tables \((?P<count_en>[1-6])\)) and pause again)[\s。.!！]*",
    re.I,
)


def requested_missing_count(goal: str) -> int:
    """The partial grant is distinct from a permission to rebuild an empty window."""
    match = _REBUILD.fullmatch(str(goal or "").strip())
    return int(match["count_zh"] or match["count_en"] or 0) if match else 0


def requests_table_rebuild(goal: str) -> bool:
    """An exact, separate user turn. Never infer this from a plain continue."""
    return bool(_REBUILD.fullmatch(str(goal or "").strip()))


def requests_desktop_refocus(goal: str) -> bool:
    """Only a fresh, explicit user instruction may re-activate a saved window."""
    text = str(goal or "").strip()
    retry = _REBUILD.fullmatch(text)
    return bool(_REFOCUS.fullmatch(text) or (retry and (retry["zh"] or retry["en"])))


def is_desktop_continuation(goal: str, *, explicit: bool = False) -> bool:
    """A plain continuation can reuse a live receipt but cannot change scope."""
    if requests_table_rebuild(goal):
        return True
    match = _DESKTOP_RESUME.fullmatch(str(goal or "").strip())
    return bool(match and (not explicit or match["zh"] or match["en"])) or requests_desktop_refocus(
        goal
    )


def previous_research_goal(goal: str, context: dict[str, Any] | None) -> str:
    """Route a bare continuation using the last substantive user turn only.

    History is a hint for the tool catalog, never a grant. A matching, live
    server-owned checkpoint and current host permissions are still required.
    """
    content = previous_user_text(goal, context, is_research_continuation)
    if report_confirmation(goal) and not split_hold(content)[1]:
        return ""
    return content if research_tool_for_goal(content) else ""


def previous_user_text(
    goal: str, context: dict[str, Any] | None, continuation: Callable[[str], bool]
) -> str:
    """Use only the latest substantive text from a user, never a tool or a prior assistant."""
    if not isinstance(context, dict) or not continuation(goal):
        return ""
    history = context.get("conversation_messages")
    if not isinstance(history, list):
        return ""
    for item in reversed(history[-32:]):
        if not isinstance(item, dict) or item.get("role") != "user":
            continue
        content = item.get("content")
        if isinstance(content, list):
            if not all(
                isinstance(part, dict)
                and part.get("type") in ("text", "input_text")
                and isinstance(part.get("text"), str)
                for part in content
            ):
                return ""
            content = "\n".join(part["text"] for part in content)
        if not isinstance(content, str) or not content.strip() or len(content) > 2400:
            return ""
        if continuation(content):
            continue
        return content
    return ""


def _denies_report(text: str) -> bool:
    """Distinguish a parsed row restriction from a request to only view data."""
    from .metric_bounds import filter_scope, is_bound_question, ranking_pages, without_only_view
    from .shortlist_intent import split_card_scope

    text = text.strip()
    if is_bound_question(split_card_scope(text)[0]):
        from ..suckers.research_contract import ResearchStop
        from ..suckers.research_intent import collection_body

        try:
            body = collection_body(text)
        except ResearchStop:
            return True
        # The presence of "WPS" does not make an incomplete question a
        # report. Validate the whole body, including any extra sentences.
        request = (
            metric_request(body)
            or shortlist_request(body)
            or (direct_question(body) if split_hold(text)[1] else None)
        )
        if not request or not request.bounds:
            return True
        # Remove only the parsed 只看 at the start of a condition. Preserve
        # any veto later in this message, including in the delivery clause.
        clause, _ = filter_scope(ranking_pages(split_card_scope(body)[0])[0])
        if text.startswith(body) and body.endswith(clause):
            offset = len(body) - len(clause)
            text = text[:offset] + without_only_view(text[offset:])
    return bool(_DENY_REPORT.search(text))


def research_tool_for_goal(goal: str, *, check_surface: bool = True) -> str:
    if (
        not re.search(r"https://", goal, re.I)
        or (check_surface and not isolated_browser_allowed(goal))
        or _COMMAND_RE.search(route_text(goal))
        or re.search(r"提交|登录|上传|下单|支付|填写|\b(?:submit|login|upload|fill)\b", goal, re.I)
    ):
        return ""
    if re.search(r"\bpurchase\b", goal, re.I):
        prompt = re.fullmatch(r"https://[\x21-\x7e]+\s+([^\r\n]+)", goal.strip(), re.I)
        if (
            not prompt
            or len(re.findall(r"\bpurchase\b", goal, re.I)) != 1
            or len(re.findall(r"https?://", goal, re.I)) != 1
        ):
            return ""
        if purchase_price_preference(prompt[1]):
            return "browser_research"
        # A standalone report clause is subject to the normal handoff
        # policy below. It grants no authority to act on the website.
        from ..suckers.research_contract import ResearchStop
        from ..suckers.research_intent import collection_body

        try:
            body = collection_body(prompt[1])
        except ResearchStop:
            return ""
        if not purchase_price_preference(body) or not prompt[1].startswith(body):
            return ""
    # A hostname, route or query string does not request a Windows write.
    goal = re.sub(r"https?://[\x21-\x7e]+", " ", goal, flags=re.I)
    if (
        _WINDOWS_REPORT_RE.search(goal)
        and _REPORT_REQUEST_RE.search(goal)
        and not _denies_report(goal)
    ):
        from .skill_policy import goal_forbids_local_workspace_access, goal_is_read_only

        if not goal_forbids_local_workspace_access(goal) and not goal_is_read_only(goal):
            return "browser_office_report"
    search = site_search(goal)
    if reading_list(goal) or detail_request(goal) or catalog_request(goal):
        return "browser_research"
    if search:
        goal = search.task
    if (
        metric_request(goal)
        or comparison_request(goal)
        or (not search and (shortlist_request(goal) or direct_question(goal)))
    ):
        return "browser_research"
    if _LISTING_RE.search(goal) and re.search(
        r"采集|找出|筛选|整理|收集|提取|摘录|摘取|各取|取前|记录|列出|比价|比较|获取|"
        r"保留(?:全部|所有|每一|各)列|前\s*[一二两三四五六七八九十0-9]+\s*行(?:是|有)"
        r"|\b(?:find|collect|extract|compare|capture|list|record|take|keep (?:all|every) columns?)\b",
        goal,
        re.I,
    ):
        return "browser_research"
    return ""


_TIERS = {
    "cli_api": (
        "命令行与文件接口",
        "优先使用已授权的文件和命令工具，读取实际输出核对结果。",
        ("read_file", "exec_shell", "edit_file", "http_request"),
        ("cli_api",),
    ),
    "browser_cdp": (
        "浏览器与网页控件",
        "先读取网页结构并定位控件，保持同一会话。导出后核对新文件。",
        ("browser_state", "browser_find", "browser_click", "browser_type", "browser_wait"),
        ("browser_cdp", "uia_structured", "vision_zoom_gui"),
    ),
    "uia_structured": (
        "桌面窗口与控件",
        "先观察前台窗口，用控件名称和标识定位。控件失效时重新观察。",
        (
            "computer_observe",
            "computer_uia_find",
            "computer_uia_tree",
            "computer_plan_next",
            "computer_preview_action",
            "computer_execute_token",
            "computer_use_loop",
        ),
        ("uia_structured", "vision_zoom_gui"),
    ),
    "vision_zoom_gui": (
        "局部放大定位",
        "优先观察画布并放大细节，操作后独立核对结果。画面变化只表示界面有响应。",
        ("computer_observe", "computer_use_loop", "screen_capture"),
        ("vision_zoom_gui",),
    ),
}


def desktop_capture_requested(text: str) -> bool:
    """Detect an action request, not a generic mention such as 截图是什么.

    This is a routing signal, never a grant; caller policy still handles
    global no-tool directives, tool allowlists and per-call approval.
    """
    return bool(_CAPTURE_ACTION.search(str(text or "")))


def needs_current_browser(goal: str, context: dict[str, Any] | None = None) -> bool:
    if _LIVE_RE.search(goal):
        from .desktop_request import desktop_request

        if not desktop_request(goal, context):
            return True
    if not isinstance(context, dict):
        return False
    for source in (context, context.get("metadata")):
        if not isinstance(source, dict):
            continue
        if (
            source.get("browser_operation_mode")
            or source.get("chrome_operation_mode")
            or any(
                str(source.get(k, "")).lower() in ("chrome", "browser", "edge")
                for k in ("browser_surface", "mode", "capability_mode")
            )
        ):
            return True
        pins = source.get("runtime_surfaces")
        if isinstance(pins, list) and any(
            str(v).lower() in ("browser", "chrome", "edge") for v in pins
        ):
            return True
    return False


def isolated_browser_allowed(goal: str, context: dict[str, Any] | None = None) -> bool:
    return not (needs_current_browser(goal, context) or _LOCAL_PREVIEW_RE.search(goal))


def native_action_requested(goal: str) -> bool:
    """Require a native app and an operation, e.g. '在Excel中导出 CSV'."""
    return bool(
        _NATIVE_RE.search(goal)
        and re.search(
            r"打开|点击|填写|选择|导出|输入|另存|勾选|切换窗口|"
            r"\b(?:open|click|type|fill|select|export|save as|switch to)\b",
            goal,
            re.I,
        )
        and recommend_execution_tier(goal)["tier"] == "uia_structured"
    )


def recommend_execution_tier(goal: str) -> dict[str, Any]:
    """Resolve the requested surface before considering file-format keywords."""
    from .desktop_request import desktop_request

    text = str(goal or "").strip()
    desktop = desktop_request(text)
    browser = bool(
        _BROWSER_CDP_RE.search(text)
        or (
            needs_current_browser(text)
            and re.search(r"chrome|edge|firefox|browser|current page", text, re.I)
        )
    )
    if desktop:
        tier = "uia_structured"
    elif _COMMAND_RE.search(route_text(text)):
        tier = "cli_api"
    elif _VISION_ZOOM_RE.search(route_text(text) if browser else text):
        tier = "vision_zoom_gui"
    elif _NATIVE_RE.search(text) and not re.search(r"浏览器|\bbrowser\b|https?://", text, re.I):
        tier = "uia_structured"
    elif browser:
        tier = "browser_cdp"
    elif _CLI_API_RE.search(text):
        tier = "cli_api"
    else:
        tier = "uia_structured"

    label, rationale, tools, order = _TIERS[tier]
    preferred = list(tools)
    if desktop:
        preferred = ["computer_use_loop", "computer_list_windows", "computer_observe"]
        rationale = f"按文件依赖安排 {len(desktop.paths)} 份输出，切换已打开的窗口并逐份核验。"
    elif tier == "browser_cdp":
        if needs_current_browser(text):
            preferred = [f"live_{tool}" for tool in tools]
            rationale = "沿用用户指定的浏览器和标签页，保留当前登录状态。"
        elif research := research_tool_for_goal(text):
            preferred.insert(0, research)
            rationale = (
                "先按目标浏览公开栏目，再由独立的 Windows 办公应用生成并核验表格、简报和 PDF。"
                if research == "browser_office_report"
                else "从公开入口逐页辨认栏目，核对记录数量、排序与来源。"
            )
        elif (
            isolated_browser_allowed(text)
            and _BROWSER_WORK_RE.search(text)
            and re.search(r"https?://", text, re.I)
        ):
            preferred.insert(0, "browser_verified_task")
            rationale = "有明确网址与操作目标，可在独立浏览器中执行并回读控件或下载文件。"
    return {
        "tier": tier,
        "tier_rank": list(_TIERS).index(tier) + 1,
        "label": label,
        "rationale": rationale,
        "preferred_tools": preferred,
        "fallback_order": list(order),
        "avoid_blind_pixels": True,
    }


def prioritize_execution_tools(
    goal: str, available: list[str], *, context: dict[str, Any] | None = None
) -> list[str]:
    """Apply the preview decision to the already policy-filtered tool list.

    Stable partition only. Never grant a missing tool or cross surfaces on a
    permission error. The active tool owner still mediates every actual call.
    """
    decision = recommend_execution_tier(goal)
    candidates = decision["preferred_tools"]
    if context and needs_current_browser(goal, context):
        candidates = [f"live_{tool}" for tool in _TIERS["browser_cdp"][2]]
    elif (
        decision["tier"] == "uia_structured"
        and decision["preferred_tools"][:1] != ["computer_use_loop"]
        and not _NATIVE_RE.search(goal)
    ):
        return available
    lead = [name for name in candidates if name in available]
    return [*lead, *(name for name in available if name not in lead)]
