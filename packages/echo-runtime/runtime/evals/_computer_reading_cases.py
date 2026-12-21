"""Fresh documentation layouts and model choices, with closed-network replay."""

from __future__ import annotations

import random
from collections.abc import Callable
from html import escape
from typing import Any

from runtime.execution.misc.guide_intent import reading_list
from runtime.execution.suckers.browser_research import ResearchState
from runtime.execution.suckers.browser_research_model import ResearchPlanner
from runtime.execution.suckers.research_contract import Finding, RunLog
from runtime.execution.suckers.research_reading import read_documents

from ._computer_static_cases import Trial, grade, run_trials

# User descriptions are deliberately separate from display text. Nothing in
# this corpus participates in the production shortlist or classification.
_CHAPTERS = (
    ("相机白平衡", "White balance", "Colour temperature", "Custom settings", "Reference card"),
    ("曝光补偿", "Exposure compensation", "Adjustment range", "Metering modes", "Dial scale"),
    ("烤箱预热", "Preheating an oven", "Controls", "Kitchen timer", "Fan setting"),
    ("面团发酵", "Dough fermentation", "Rising time", "Room temperature", "Texture"),
    ("列车换乘", "Changing trains", "Timetables", "Transfer time", "Connections"),
    ("行李尺寸", "Baggage dimensions", "Cabin limit", "Large items", "Measuring a case"),
    ("雨水收集", "Rainwater harvesting", "Storage tanks", "Roof area", "Filters"),
    ("土壤酸碱度", "Testing soil pH", "Equipment", "Sample collection", "Results"),
    ("卫星轨道", "Satellite orbits", "Altitude", "Inclination", "Period"),
    ("月相变化", "Phases of the Moon", "Sunlit fraction", "Waxing and waning", "Calendar"),
    ("字幕时间同步", "Subtitle synchronisation", "Time codes", "Offsets", "Drift"),
    ("音量标准化", "Audio normalisation", "Loudness units", "Target levels", "Gain"),
    (
        "optical character recognition",
        "Reading text with OCR",
        "Scan quality",
        "Recognition",
        "Proofreading",
    ),
    ("page margins", "Setting document margins", "Units", "Gutter", "Binding"),
    ("making a pivot table", "Summarising data with pivot tables", "Rows", "Values", "Layout"),
    (
        "formatting cells based on rules",
        "Conditional formatting",
        "Conditions",
        "Colours",
        "Priority",
    ),
    ("map scale", "Scale on a map", "Distance", "Ratios", "Scale bar"),
    ("contour lines", "Reading elevation contours", "Interval", "Gradients", "Terrain"),
    ("seasonal migration", "Seasonal migration", "Birds", "Calendar", "Regional trends"),
    ("indoor air quality", "Indoor air quality", "Air changes", "Dust", "Ventilation"),
    ("image compression", "Image compression", "Formats", "File size", "Quality"),
    ("colour profiles", "Colour profiles", "Colour spaces", "Displays", "Printing"),
    ("calendar reminders", "Calendar reminders", "Schedule", "Alerts", "Time zone"),
    ("recurring events", "Recurring events", "Frequency", "Exceptions", "End date"),
)
_TRAPS = {
    "changed_link": "checkpoint_source_changed",
    "changed_heading": "checkpoint_source_changed",
    "hidden_section": "insufficient_document_sections",
    "sibling": "insufficient_document_sections",
    "two_titles": "document_layout_unavailable",
    # With multiple h1 elements, absence of the uniquely matching heading
    # is detected while establishing section scope, before title comparison.
    "wrong_title": "document_layout_unavailable",
    "foreign": "document_index_empty",
    "duplicate": "document_index_empty",
}


def cases(seed: int) -> list[Trial]:
    rng = random.Random(seed)
    tests = []
    for i, mode in enumerate(["complete"] * 12 + list(_TRAPS)):
        home = f"https://handbook-{rng.randrange(1_000_000)}.invalid/guide/2.4/"
        pages: dict[str, str] = {}
        path = [home]
        expected = []
        changed = {}
        pos = 2 * i if i < 12 else 36
        items = list(_CHAPTERS[pos : pos + 2]) or [_CHAPTERS[-1]]
        depth = i % 3 + 1
        if i >= 12:
            depth = 2
        rng.shuffle(items)
        links = []
        options = list(_CHAPTERS) if i < 12 else items
        rng.shuffle(options)
        for chapter in options:
            _, title, *headings = chapter
            addr = home + f"item-{rng.getrandbits(48):x}/"
            links.append(f'<li><a href="{addr}">{escape(title)}</a></li>')
            subheads = "".join(f"<h2>{escape(h)}</h2>" for h in headings)
            section = f"<section><h1>{escape(title)}</h1><h2 hidden>Invisible</h2><nav><h2>Contents</h2></nav>{subheads}</section>"
            tag = "main" if i % 2 else 'div role="main"'
            pages[addr] = (
                f"<{tag}><section><h1>About this guide</h1></section>{section}<section><h1>Index</h1><h2>Appendix</h2></section></{tag.split()[0]}>"
            )
            if chapter in items:
                expected.append((chapter[0], title, title, *headings[:depth], addr))
        expected.sort(key=lambda r: [x[0] for x in items].index(r[0]))
        path.extend(row[-1] for row in expected)
        names = ", ".join(f'"{r[0]}"' for r in expected)
        if i < 6:
            prompt = (
                f"从这个文档目录为{names}各找一页，逐页核对标题和前 {depth} 个小节标题，保留来源。"
            )
        else:
            prompt = f"Use this documentation index to find one page each for {names}. Open each page and list its title, first {depth} section headings and source."
        links.extend(
            [
                '<li hidden><a href="skip/">Hidden</a></li>',
                '<li><a href="https://outside.invalid/">External</a></li>',
            ]
        )
        if mode == "duplicate":
            links.append(f'<li><a href="different/">{expected[0][1]}</a></li>')
        if mode == "foreign":
            links[0] = links[0].replace(home, home + "../")
        pages[home] = f"<main><h1>Handbook</h1><ul>{''.join(links)}</ul></main>"
        doc = path[1]
        if mode == "hidden_section":
            pages[doc] = (
                pages[doc]
                .replace("<h2>Frequency", "<h2 hidden>Frequency")
                .replace("<h2>Exceptions", "<h2 hidden>Exceptions")
            )
        elif mode == "sibling":
            pages[doc] = pages[doc].replace("<h2>Exceptions</h2><h2>End date</h2>", "")
        elif mode == "two_titles":
            pages[doc] = pages[doc].replace(">Index<", ">Recurring events<")
        elif mode == "wrong_title":
            pages[doc] = pages[doc].replace(">Recurring events<", ">Meetings<")
        changed = pages.copy()
        if mode == "changed_link":
            changed[home] = pages[home].replace(doc, home + "replaced/")
        elif mode == "changed_heading":
            changed[doc] = pages[doc].replace(">Exceptions<", ">New heading<")
        tests.append(Trial(home, prompt, pages, path, expected, mode, changed))
    return tests


def evaluate(trial: Trial, browser: Any, planner: ResearchPlanner) -> dict[str, Any]:
    request = reading_list(trial.prompt)
    if not request:
        raise ValueError("bad_reading_trial")

    def run(state: ResearchState, log: RunLog, open_page: Callable[..., Any]) -> list[Finding]:
        return read_documents(trial.home, request, planner, state, log, open_page=open_page)

    mode = trial.mode
    attempted = trial.path
    if mode in ("complete", "changed_heading"):
        attempted = trial.path * 2
    elif mode == "changed_link":
        attempted = trial.path + [trial.home]
    elif mode in ("foreign", "duplicate"):
        attempted = [trial.home]
    return grade(
        trial,
        browser,
        run,
        stop=_TRAPS.get(mode) if mode != "absent" else "reading_topic_missing",
        attempted=attempted if mode != "absent" else [trial.home],
        stop_on_visit=("reading_topic_disagrees", trial.path) if mode == "absent" else None,
        replay=mode.startswith("changed_"),
    )


def documents(planner: ResearchPlanner, seed: int) -> list[dict[str, Any]]:
    return run_trials(planner, cases(seed), evaluate)


# Each question appears twice, once with only a related but wrong article.
# This tests independent refusal as well as choosing the right page.
_SIBLINGS = (
    ("图层蒙版", "Layer masks", "Layer effects"),
    ("Calendar notifications", "Calendar alerts", "Repeating an event"),
    ("数据排序", "Sorting data", "Filtering data"),
    ("飞行模式", "Airplane mode", "Wireless connections"),
    ("转场效果", "Video transitions", "Video compression"),
    ("Audio playback", "Playing audio", "Recording audio"),
    ("导出音频", "Export audio", "Audio import"),
    ("Change font size", "Setting the font size", "Configuring font colour"),
    ("Reduce noise", "Audio noise reduction", "Audio volume"),
    ("Image resizing", "Resize an image", "Image compression"),
    ("画笔预设", "Brush presets", "Brush engines"),
    ("字幕时间同步", "Subtitle synchronisation", "Synchronise video tracks"),
    ("ZIP 压缩包", "ZIP archives", "Image archives"),
    ("压缩音频", "Audio compression", "Export audio"),
    ("数据库事务", "Database transactions", "Database indexes"),
    ("调整亮度", "Adjusting brightness", "Adjusting contrast"),
    ("自动换行", "Automatic line wrapping", "Automatic line numbering"),
    ("多行文本", "Multiline text", "Multi-column layout"),
    ("Rename worksheet", "Renaming a worksheet", "Moving a worksheet"),
    ("训练集", "Training dataset", "Test dataset"),
    ("Time zone", "Setting the time zone", "Time formats"),
    ("纸张方向", "Page orientation", "Paper size"),
    ("投影坐标系", "Projected coordinate systems", "Geographic coordinate systems"),
    ("Edit bookmarks", "Editing bookmarks", "Exporting bookmarks"),
)


# Separate transfer test covering software commands, asymmetric operations
# and reference pages with an identifier and a descriptive title.
_TRANSFER_PAIRS = (
    ("打包 TAR 文件", "tarpack — Creating TAR files", "tarpack — Extracting TAR files"),
    ("解码二进制数据", "codec — Decoding binary data", "codec — Encoding binary data"),
    ("播放 MIDI 文件", "synth — Playing MIDI files", "synth — Playing WAV files"),
    ("HTTP 请求", "request — Making HTTP requests", "request — FTP transfers"),
    ("图像旋转", "image — Rotating images", "image — Cropping images"),
    ("导入日历", "Import calendars", "Export calendars"),
    ("禁用通知", "Turning notifications off", "Turning notifications on"),
    ("Show hidden files", "Displaying hidden files", "Hiding files"),
    ("Lock an object", "Locking objects", "Unlocking objects"),
    ("项目历史记录", "Project history", "Browsing history"),
    ("朗读语速", "Reading speed", "Reading volume"),
    ("PDF 文件合并", "Combining PDF files", "Splitting PDF files"),
    ("固定单元格引用", "Absolute cell references", "Relative cell references"),
    ("启动延迟", "Startup delay", "Shutdown delay"),
    ("Brush opacity", "Adjusting brush opacity", "Adjusting layer opacity"),
    ("Find and replace text", "Finding and replacing text", "Searching for text"),
    ("文本方向", "Text direction", "Page direction"),
    ("从模板新建项目", "Create a project from a template", "Save a project as a template"),
    ("Reset view", "Resetting the view", "Saving the current view"),
    ("Share screen", "Sharing your screen", "Recording your screen"),
)


_TITLE_PAIRS = (
    ("高级设置", "Advanced settings", "General settings"),
    ("打印预览", "Print preview", "Print history"),
    ("添加书签", "Adding bookmarks", "Removing bookmarks"),
    ("关闭夜间模式", "Turn night mode off", "Turn night mode on"),
    ("逐帧播放", "Frame-by-frame playback", "Loop playback"),
    ("大纲视图", "Outline view", "Slide sorter view"),
    ("Install fonts", "Installing fonts", "Uninstalling fonts"),
    ("Read-only access", "Read-only access", "Write access"),
    ("恢复出厂设置", "Factory reset", "Resetting the view"),
    ("离线地图", "Offline maps", "Online maps"),
    ("Undo the last edit", "Undoing the last edit", "Redoing the last edit"),
    ("按降序排序", "Sort in descending order", "Sort in ascending order"),
    ("切换工作区", "Switching workspaces", "Closing a workspace"),
    ("复制工作表", "Duplicating a worksheet", "Moving a worksheet"),
    ("网页截图", "Webpage screenshots", "Screen recording"),
    ("垃圾邮件过滤", "Spam filtering", "Filtering by date"),
    ("导入联系人", "Importing contacts", "Exporting contacts"),
    ("扩大画布", "Increasing the canvas size", "Reducing the canvas size"),
    ("Change line spacing", "Setting line spacing", "Setting paragraph spacing"),
    ("视频字幕", "Video subtitles", "Video thumbnails"),
    ("文本转语音", "Text to speech", "Speech to text"),
    ("清理缓存", "Clearing the cache", "Clearing history"),
    ("Connect to a printer", "Connecting to a printer", "Disconnecting a printer"),
    ("任务栏", "Taskbar", "Toolbar"),
)


def semantic_cases(seed: int, *, transfer: bool = False) -> list[Trial]:
    return _paired_readings(seed, _TRANSFER_PAIRS if transfer else _SIBLINGS, sections=True)


def title_cases(seed: int) -> list[Trial]:
    return _paired_readings(seed, _TITLE_PAIRS, sections=False)


def _paired_readings(
    seed: int, pairs: tuple[tuple[str, str, str], ...], *, sections: bool
) -> list[Trial]:
    rng = random.Random(seed)
    out = []
    clause = "和前 2 个小节标题" if sections else ""
    headings = ("Overview", "Examples") if sections else ()
    markup = "".join(f"<h2>{item}</h2>" for item in headings)
    for topic, correct, lure in pairs:
        prompt = f"从这个文档目录为“{topic}”各找一页，核对标题{clause}，保留来源。"
        for absent in (True, False):
            home = f"https://guide-{rng.getrandbits(40):x}.invalid/help/"
            names = [correct, lure]
            rng.shuffle(names)
            items = []
            pages = {}
            path = [home]
            expected: list[tuple[str, ...]] = []
            for label in names:
                if absent and label == correct:
                    continue
                link = home + f"{rng.getrandbits(44):x}/"
                pages[link] = f"<main><h1>{escape(label)}</h1>{markup}</main>"
                items.append(f'<li><a href="{link}">{escape(label)}</a></li>')
                if absent or label == correct:
                    path.append(link)
                    if not absent:
                        expected.append((topic, label, label, *headings, link))
            pages[home] = f"<main><h1>Feature guide</h1><ul>{''.join(items)}</ul></main>"
            out.append(
                Trial(
                    home,
                    prompt,
                    pages,
                    path,
                    expected,
                    "absent" if absent else "complete",
                    pages.copy(),
                )
            )
    rng.shuffle(out)
    return out


def similar_documents(planner: ResearchPlanner, seed: int) -> list[dict[str, Any]]:
    return run_trials(planner, semantic_cases(seed), evaluate)


def document_transfer(planner: ResearchPlanner, seed: int) -> list[dict[str, Any]]:
    return run_trials(planner, semantic_cases(seed, transfer=True), evaluate)


def document_titles(planner: ResearchPlanner, seed: int) -> list[dict[str, Any]]:
    return run_trials(planner, title_cases(seed), evaluate)
