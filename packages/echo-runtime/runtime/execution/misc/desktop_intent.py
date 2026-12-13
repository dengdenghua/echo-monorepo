"""Desktop capture & execution tier routing intent shared by turn routing and automation."""

import re
from typing import Any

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
    r"(?:浏览器|网页|网站|页面|打开网址|点击链接|填写表单|登录账号|后台系统|控制台页面)",
    re.IGNORECASE,
)

_VISION_ZOOM_RE = re.compile(
    r"\b(?:canvas|webgl|figma|blender|photoshop|cad|rdp|vnc|remote\s+desktop|game|pixel|tiny\s+icon|zoom|screenshot|image\s+editor|unlabeled)\b|"
    r"(?:画布|小图标|缩放|精确点击|远程桌面|游戏界面|无标签|设计稿|修图|截图点击|视觉定位)",
    re.IGNORECASE,
)

_TIER_ORDER = ["cli_api", "browser_cdp", "uia_structured", "vision_zoom_gui"]


def desktop_capture_requested(text: str) -> bool:
    """Detect an action request, not a generic mention such as 截图是什么.

    This is a routing signal, never a grant; caller policy still handles
    global no-tool directives, tool allowlists and per-call approval.
    """
    return bool(_CAPTURE_ACTION.search(str(text or "")))


def recommend_execution_tier(goal: str) -> dict[str, Any]:
    """Classify an automation goal into Echo's 4-level structural execution hierarchy.

    Order of preference (Codex-parity principle: avoid blind pixel clicking):
      1. cli_api         - Shell / Git / Python / REST API / file batch transforms
      2. browser_cdp     - Web apps via Playwright / Chromium DOM / CDP selectors
      3. uia_structured  - Native desktop apps via Windows UIA / macOS AX [#N] + batch chunking
      4. vision_zoom_gui - Unlabeled Canvas / Figma / remote desktop via 2x zoom_click + ROI diff
    """
    text = str(goal or "").strip()

    # Check visual/canvas specialization first if explicitly requested alongside browser/desktop,
    # while still keeping pure CLI/API highest priority.
    if text and _CLI_API_RE.search(text) and not _VISION_ZOOM_RE.search(text):
        return {
            "tier": "cli_api",
            "tier_rank": 1,
            "label": "Tier 1 · CLI / API 直接执行",
            "rationale": "检测到代码、命令行、测试或 HTTP/API 结构化任务，直接通过 Shell/脚本执行，零像素点击误差且速度快 10×。",
            "preferred_tools": ["run_command", "read_file", "edit_file", "api_call"],
            "fallback_order": list(_TIER_ORDER),
            "avoid_blind_pixels": True,
        }

    if text and _VISION_ZOOM_RE.search(text):
        return {
            "tier": "vision_zoom_gui",
            "tier_rank": 4,
            "label": "Tier 4 · 2× 局部缩放视觉精确定位",
            "rationale": "检测到画布/Figma/小图标/远程桌面等无语义控件场景，启用 zoom_click 二次裁切缩放与局部 ROI 视觉差分校验。",
            "preferred_tools": ["zoom_click", "screenshot_diff_ratio", "drag", "batch"],
            "fallback_order": list(_TIER_ORDER),
            "avoid_blind_pixels": True,
        }

    if text and _BROWSER_CDP_RE.search(text):
        return {
            "tier": "browser_cdp",
            "tier_rank": 2,
            "label": "Tier 2 · 浏览器 CDP / DOM 结构化驱动",
            "rationale": "检测到 Web 页面或浏览器任务，优先走 Chromium DOM/CDP 选择器与 Playwright 动作批处理。",
            "preferred_tools": ["browser_cdp", "click_dom_selector", "batch"],
            "fallback_order": list(_TIER_ORDER),
            "avoid_blind_pixels": True,
        }

    return {
        "tier": "uia_structured",
        "tier_rank": 3,
        "label": "Tier 3 · 原生 UIA/AX 控件树 + 动作批处理",
        "rationale": "桌面原生应用优先读取 Windows UIA / macOS AX 控件树 ([#N] click_element) 并合并同类连续键鼠操作为 batch chunking。",
        "preferred_tools": ["click_element", "focus_window", "batch", "zoom_click"],
        "fallback_order": list(_TIER_ORDER),
        "avoid_blind_pixels": True,
    }
