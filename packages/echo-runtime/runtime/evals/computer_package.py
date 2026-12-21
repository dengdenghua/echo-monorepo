"""Offline Windows release check. No profiles, user-selected URLs or output paths."""

from __future__ import annotations

import json
import tempfile
from importlib import import_module
from pathlib import Path
from typing import Any


def _check_windows_automation() -> None:
    """Load COM and the packaged native library without inspecting any application."""
    import ctypes

    from runtime.execution.suckers.office_recovery import _protect

    for name in (
        "pythoncom",
        "pywintypes",
        "win32com.client.dynamic",
        "win32process",
        "pypdf",
        "win32crypt",
        "win32file",
    ):
        import_module(name)
    # Exercise the same user protection API used by the optional resume
    # store without touching a real workspace or retaining the ciphertext.
    import os

    owner, sample = os.urandom(32), os.urandom(64)
    blob = _protect(sample, owner)
    if not blob or blob == sample or _protect(blob, owner, decrypt=True) != sample:
        raise RuntimeError("office_recovery_crypto_unavailable")
    uia = import_module("uiautomation")
    gui = import_module("win32gui")
    if not callable(getattr(gui, "GetSaveFileNameW", None)) or not callable(
        getattr(uia, "ControlFromHandle", None)
    ):
        raise RuntimeError("native_save_api_missing")
    if not uia.__file__:
        raise RuntimeError("uia_module_missing")
    library = Path(uia.__file__).parent / "bin" / "UIAutomationClient_VC140_X64.dll"
    if not ctypes.WinDLL(str(library)).BitmapCreate or not uia.GetRootControl().Element:
        raise RuntimeError("uia_unavailable")


def _check_export_order() -> list[int]:
    """Verify local draft expansion with a fixed, initially merged proposal."""
    from runtime.execution.suckers.computer_plan_draft import (
        _batch_steps,
        _valid_name,
        batch_changes,
    )
    from runtime.execution.suckers.computer_plan_stages import (
        batch_names,
        checked_proposal,
        marked_batches,
    )

    first = "生成一份报价 CSV 和一份库存 CSV。把报价和库存合成一份对照表 CSV。"
    results: list[int] = []
    for index, (a, b) in enumerate((("库存", "对照表"), ("对照表", "库存"))):
        marked = marked_batches(first + f"将{a}和{b}分别导出一份 XLSX。")
        if not marked:
            raise ValueError("desktop_export_order_unavailable")
        notes = marked[1]
        proposed, checked, _, _ = checked_proposal("A 1 -\nB 1 -\nC 1 A,B\nD 1 C,B", notes)
        names = batch_names(notes, checked, _valid_name)
        steps, generic = _batch_steps(checked, names, True)
        edits = batch_changes(proposed, checked, terminal_from_goal=False)
        if (
            generic
            or [row["requires"] for row in steps] != [[], [], [1, 2], [2 + index], [3 - index]]
            or [row["file"] for row in steps[-2:]] != [a + ".xlsx", b + ".xlsx"]
            or edits != [{"first": 4, "count": 2, "proposed_count": 1, "changed_inputs": True}]
        ):
            raise ValueError("desktop_export_order_mismatch")
        results.append(steps[-2]["requires"][0])
    return results


def _check_selected_inputs() -> list[int]:
    """Test the shipped name/version binding with two plausible but incorrect alternatives."""
    from runtime.execution.suckers.computer_plan_selection import chosen_inputs, selection
    from runtime.execution.suckers.computer_plan_terms import file_formats

    goal = (
        "创建三份 CSV，分别是青海、福建和浙江。每份单独转成同名 TSV。"
        "最后只用青海的原始 CSV 和浙江转换后的 TSV 写一份 MD 月报。"
    )
    plan = selection(goal, file_formats(goal))
    if (
        plan is None
        or plan.output != "月报.md"
        or plan.stated != (1, 6)
        or chosen_inputs(plan, "浙江.tsv\n青海.csv") != plan.stated
        or chosen_inputs(plan, "浙江.csv\n青海.tsv") == plan.stated
        or chosen_inputs(plan, "福建.csv\n福建.csv")
        or chosen_inputs(plan, "河北.csv\n浙江.tsv")
    ):
        raise ValueError("desktop_selected_inputs_mismatch")
    return list(plan.stated)


def _check_card_index(browser: Any) -> bool:
    """Read a labeled card twice offline. A changed count must invalidate its cue."""
    from runtime.execution.suckers.browser_research_dom import observe

    link = "https://example.test/tables/length"
    label = "Unit conversions"
    seen: set[str] = set()
    with browser.new_context(offline=True, accept_downloads=False, service_workers="block") as ctx:
        page = ctx.new_page()
        page._echo_directory_column = ("Length (mm)", "Width (cm)")
        for number in (12, 13):
            page.set_content(
                f'<a href="{link}"><span>{label}</span>'
                "<span>Length (mm) and Width (cm) reference values.</span>"
                f"<span>{number} rows</span></a>"
            )
            observed = observe(page)
            if (
                observed.links != ((label, link),)
                or len(observed.directory_cues) != 1
                or observed.directory_cues[0][:2] != (label, link)
                or len(observed.directory_cues[0][2]) != 64
            ):
                raise ValueError("directory_preview_unavailable")
            seen.add(observed.directory_cues[0][2])
    if len(seen) != 2:
        raise ValueError("directory_preview_not_rechecked")
    return True


def _check_desktop_contract() -> int:
    """Test double-digit dependencies without saving, displaying, or opening any user file."""
    from runtime.execution.misc.desktop_request import MAX_DESKTOP_FILES, desktop_request
    from runtime.execution.suckers.computer_save_dialog import complete_save_as
    from runtime.execution.suckers.computer_use_schema import desktop_loop_schema
    from runtime.execution.suckers.computer_workflow import FileWorkflow

    schema = desktop_loop_schema()["properties"]["expected"]["properties"]["files"]
    names = [f"item-{i}.txt" for i in range(1, MAX_DESKTOP_FILES + 1)]
    job = desktop_request(
        "In the open Windows apps, create the following files: "
        + ", ".join(names)
        + ".\nPublisher makes the TXT files. Make "
        + names[0]
        + " from "
        + ", ".join(names[1:])
        + "."
    )
    if not job or job.paths != tuple(names) or not callable(complete_save_as):
        raise ValueError("desktop_manifest_unavailable")
    expected = job.conditions()
    parents = list(range(2, len(names) + 1))
    expected["files"][0]["after"] = parents
    with tempfile.TemporaryDirectory(prefix="echo-desktop-check-") as tmp:
        flow = FileWorkflow.bind(expected, Path(tmp).resolve())
        if schema["maxItems"] != len(names) or flow.order != (*parents, 1):
            raise ValueError("desktop_manifest_mismatch")
    return len(names)


def _check_table_import() -> int:
    """Exercise a consented two-input merge using only our own temporary data."""
    import hashlib
    import sys

    from runtime.execution.misc.desktop_request import desktop_request
    from runtime.execution.misc.desktop_rows import IMPORT_TABLES
    from runtime.execution.suckers.computer_table_dialogs import _loaded
    from runtime.execution.suckers.computer_table_source import TableSource, _literal_rows
    from runtime.execution.suckers.computer_workflow import FileWorkflow

    job = desktop_request(
        "在 Windows 应用中创建文件：total.md、east.csv、west.csv。\n"
        "使用窗口「Intake」负责 CSV，「Writer」负责 MD。\n根据 east.csv 和 west.csv 生成 total.md。\n"
        + IMPORT_TABLES[0]
        + "\n逐行核对：east.csv、west.csv → total.md，列为“ID”、“Amount”。"
    )
    if not job or not job.table_dialogs:
        raise ValueError("desktop_table_request_missing")
    spec = job.conditions()
    if spec["files"][0].get("match_rows") != {"sources": [2, 3], "columns": ["ID", "Amount"]}:
        raise ValueError("desktop_table_dependencies")
    sources = job.paths[1:]
    statuses: list[dict[str, Any]] = [
        {"control_type": "Text", "name": f"Loaded: {name}"} for name in sources
    ]
    if not _loaded(statuses, sources) or _loaded(statuses[:1], sources):
        raise ValueError("desktop_table_receipt")
    with tempfile.TemporaryDirectory(prefix="echo-tables-") as tmp:
        root = Path(tmp).resolve()
        flow = FileWorkflow.bind(spec, root)
        if flow.order != (2, 3, 1):
            raise ValueError("desktop_table_order")
        for i, name in enumerate(sources, 1):
            data = f"ID,Amount\n00{i},{12 * i}\n".encode()
            if not _literal_rows(data, ".csv") or _literal_rows(data.replace(b"00", b"=0"), ".csv"):
                raise ValueError("desktop_table_literals")
            if sys.platform == "win32":
                (root / name).write_bytes(data)
                sample = TableSource(
                    (0, 0), "Offline", root, name, hashlib.sha256(data).hexdigest()
                )
                with sample.reading():
                    if sample.destination().read_bytes() != data:
                        raise ValueError("desktop_table_lease")
    return len(sources)


def _check_local_review(*, merge: bool = False) -> bool:
    """Seal, reopen and consume a checkpoint in our own local temp folder."""
    import os
    from types import SimpleNamespace

    import win32gui

    from runtime.execution.suckers.computer_local_review import LocalReview, process_stamp
    from runtime.execution.suckers.computer_workflow_resume import _Progress
    from runtime.execution.suckers.research_contract import fingerprint

    # Query this process only. A message-only window needs no foreground.
    hwnd = win32gui.CreateWindow("Static", "echo-review-check", 0, 0, 0, 0, 0, -3, 0, 0, None)
    try:
        stamp = process_stamp((hwnd, os.getpid()))
    finally:
        win32gui.DestroyWindow(hwnd)
    sample = _Progress(
        window=fingerprint("front"),
        order=(1, 2),
        confirmed={1: fingerprint("sample")},
        prerequisites={1: set(), 2: {1}},
        model_inputs={},
        proposal=(1, 2),
        mode="model",
        decisions=1,
        new_files=True,
        window_set=frozenset([stamp]),
    )
    expected = {
        "files": [
            {"path": "first.csv"},
            {"path": "last.tsv", "match_rows": {"sources": [1], "columns": ["Number"]}},
        ]
    }
    if merge:
        from dataclasses import replace

        from runtime.execution.misc.desktop_request import desktop_request
        from runtime.execution.suckers.computer_table_dialogs import TableCheckpoint

        job = desktop_request(
            "在已打开的 Windows 窗口中创建文件：a.csv、b.csv、c.csv、all.tsv。\n"
            "使用窗口「输入区」负责 CSV，「核对区」负责 TSV。\n"
            "all.tsv 依赖 a.csv、b.csv、c.csv。\n"
            "生成最终汇总文件时，导入 2 份来源表后暂停，等我说继续。"
            "允许 Echo 在工作区加密暂存进度 30 分钟，重启 Echo 后可继续。\n"
            "通过系统文件对话框逐一导入核对来源表，再另存为目标文件。\n"
            "逐行核对：a.csv、b.csv、c.csv → all.tsv，列为“Number”。"
        )
        if (
            not job
            or job.review_points != (3,)
            or job.import_after != 2
            or not job.encrypted_review
        ):
            raise ValueError("desktop_merge_contract_failed")
        sample = replace(
            sample,
            order=(1, 2, 3, 4),
            proposal=(1, 2, 3, 4),
            confirmed={i: fingerprint(["sample", i]) for i in (1, 2, 3)},
            prerequisites={1: set(), 2: set(), 3: set(), 4: {1, 2, 3}},
            table=TableCheckpoint((3, 1), fingerprint("sample-inventory")),
        )
        expected = job.conditions()
    with tempfile.TemporaryDirectory(prefix="echo-desktop-review-") as temp:
        root = Path(temp).resolve()
        receipt = LocalReview.create(
            root,
            fingerprint("owner"),
            fingerprint("task"),
            SimpleNamespace(allows_write=lambda p: p.parent == root),
            expected,
            () if merge else (1,),
            import_after=2 if merge else 0,
        )
        receipt.save(sample)
        if (
            receipt.load() != sample
            or receipt.load(claim=True, foreground=sample.window) != sample
            or receipt.path.exists()
        ):
            raise ValueError("desktop_local_review_failed")
    return True


def _check_comparison(page: Any) -> int:
    """Exercise both table layouts and a non-match, without any network access."""
    from runtime.execution.misc.metric_intent import rank_comparison
    from runtime.execution.suckers.browser_research_dom import collections_for, observe
    from runtime.execution.suckers.research_comparison import (
        RankedPage,
        agrees,
        compare,
        overlap,
    )
    from runtime.execution.suckers.research_contract import Inquiry, validate_findings

    query = rank_comparison("分别在两个页面找出人口最多的两个城市，按名称对照排名。")
    if not query:
        raise ValueError("offline_comparison_not_recognized")
    entries = ("https://first.invalid/ranking", "https://second.invalid/list")
    labels = (("城市", "人口"), ("City", "Population"))
    sides = []
    for i, (key, measure) in enumerate(labels):
        page.set_content(
            f"<table><thead><tr><th>{key}</th><th>{measure}</th></tr></thead>"
            f"<tbody><tr><td>{'Elm' if i else 'Ash'}</td><td>120</td></tr>"
            f"<tr><td>{'Oak' if i else 'Elm'}</td><td>94</td></tr></tbody></table>"
        )
        plan = Inquiry(
            (key,),
            2,
            "number",
            "highest",
            table_only=True,
            table_mode="column",
            rank_column=measure,
            metric_goal=query.metric.token,
        )
        view = observe(page, "column", target=("column", key), required=(measure,))
        (records,) = collections_for(view, entries[i], key, plan)
        sides.append(RankedPage(plan, records))

    plan, rows = compare(sides[0], sides[1])
    validate_findings(plan, rows)
    if (
        not agrees(query, plan, rows, *entries)
        or overlap(rows) != 1
        or [r.fields[4][1] for r in rows] != ["未入选另一榜", "1", "2", "未入选另一榜"]
    ):
        raise ValueError("offline_comparison_mismatch")
    return len(rows)


def _check_annual_change(page: Any) -> int:
    """Read the full table and verify source row positions and signed changes."""
    from runtime.execution.misc.metric_intent import metric_request
    from runtime.execution.suckers.browser_research import _select_rows
    from runtime.execution.suckers.browser_research_dom import collections_for, observe
    from runtime.execution.suckers.research_annual_change import agrees
    from runtime.execution.suckers.research_contract import Inquiry, RunLog, validate_findings

    metric = metric_request("找出 2014 年到 2024 年产量减少最多的 2 个工厂。")
    if not metric:
        raise ValueError("offline_change_not_recognized")
    plan = Inquiry(
        ("工厂",),
        2,
        "number",
        "lowest",
        True,
        table_mode="column",
        rank_column="净变化",
        annual_columns=("2014年产量", "2024年产量"),
        metric_goal=metric.token,
    )
    page.set_content(
        "<table><thead><tr><th>工厂</th><th>2024年产量</th><th>2014年产量</th></tr></thead>"
        "<tbody><tr><td>Oak</td><td>12</td><td>13</td></tr>"
        "<tr><td>Elm</td><td>852</td><td>38</td></tr>"
        "<tr><td>Ash</td><td>1,210</td><td>1,285</td></tr></tbody></table>"
    )
    view = observe(page, "column", target=("column", "工厂"), required=plan.annual_columns)
    (pool,) = collections_for(view, "https://annual.invalid/table", "工厂", plan)
    rows, _ = _select_rows(pool, plan, RunLog(lambda: False))
    validate_findings(plan, rows)
    if not agrees(metric, plan.as_dict()) or [tuple(v for _, v in r.fields) for r in rows] != [
        ("Ash", "1,285", "1,210", "-75", "3"),
        ("Oak", "13", "12", "-1", "1"),
    ]:
        raise ValueError("offline_change_mismatch")
    return len(rows)


def _check_linked_details(browser: Any) -> int:
    """Check full-row bindings and visible page facts without a model or a network."""
    from dataclasses import replace

    from runtime.execution.misc.detail_intent import detail_request
    from runtime.execution.suckers.browser_research import _select_rows
    from runtime.execution.suckers.browser_research_dom import collections_for, observe
    from runtime.execution.suckers.research_contract import (
        Inquiry,
        RunLog,
        table_row,
        validate_findings,
    )
    from runtime.execution.suckers.research_detail import _read
    from runtime.execution.suckers.research_profiles import linked_rows

    home = "https://catalog.invalid/cities/"
    goal = detail_request(
        'Find the 2 cities with the highest population. Visit each detail page to verify "Region".'
    )
    if not goal:
        raise ValueError("offline_detail_unrecognized")
    docs = {
        home: "<table><tr><th>City</th><th>Population</th></tr>"
        '<tr><td><a href="lake">Lake</a></td><td>70</td></tr>'
        '<tr><td><a href="elsewhere">Elm</a></td><td>4</td></tr>'
        '<tr><td><a href="oak">Oak</a></td><td>91</td></tr></table>',
        home + "lake": "<h1>Lake</h1><dl><dt>Region</dt><dd>South</dd></dl>",
        home + "oak": "<h1>Oak</h1><table><tr><th>Region</th><td>North</td></tr></table>",
    }
    visited = []

    def serve(route: Any) -> None:
        url = route.request.url
        visited.append(url)
        if route.request.resource_type == "document" and url in docs:
            route.fulfill(content_type="text/html", body=docs[url])
        else:
            route.abort()

    base = Inquiry(
        ("City",),
        2,
        "number",
        "highest",
        True,
        table_mode="column",
        rank_column="Population",
        metric_goal=goal.metric.token,
    )
    log = RunLog(lambda: False)
    with browser.new_context(
        offline=True, java_script_enabled=False, accept_downloads=False, service_workers="block"
    ) as ctx:
        ctx.route("**/*", serve)
        page = ctx.new_page()
        page.goto(home, timeout=6000)
        view = observe(page, "column", target=("column", "City"), required=("Population",))
        (pool,) = collections_for(view, home, "City", base)
        selected, _ = _select_rows(pool, base, log)
        validate_findings(base, selected)
        targets = linked_rows(page, base, selected, log, personal=False)
        result = []
        for row, (name, _, url) in zip(selected, targets, strict=True):
            page.goto(url, timeout=6000)
            (value,) = _read(page, url, name, goal.fields, log)
            result.append(
                table_row(
                    "City",
                    ["City", "Population", "Region", "详情页"],
                    [name, row.fields[1][1], value, url],
                    home,
                )
            )
        validate_findings(replace(base, detail_fields=goal.fields), result)
    if visited != [home, home + "oak", home + "lake"] or [
        tuple(v for _, v in r.fields) for r in result
    ] != [("Oak", "91", "North", home + "oak"), ("Lake", "70", "South", home + "lake")]:
        raise ValueError("offline_detail_mismatch")
    return len(result)


def _check_search(browser: Any) -> int:
    """Check the actual form and ranking in a separate offline script-free renderer."""
    from runtime.execution.suckers.browser_research_dom import collections_for, observe
    from runtime.execution.suckers.browser_research_search import ResultScope, SearchBox
    from runtime.execution.suckers.research_contract import Inquiry, RunLog, validate_findings
    from runtime.execution.suckers.research_search import agrees, request

    home = "https://catalog.invalid/regions/"
    term = "North Bay"
    start = home + "?keyword=North+Bay"
    visited = []

    def respond(route: Any) -> None:
        url = route.request.url
        visited.append(url)
        if url not in (home, start) or route.request.method != "GET":
            route.abort()
            return
        value = "" if url == home else term
        content = (
            f'<form method="get" action="{home}"><label for="q">Search cities</label>'
            f'<input id="q" type="search" name="keyword" value="{value}"><button>Search</button></form>'
            "<table><tr><th>城市</th><th>人口</th></tr>"
            "<tr><td>North Bay A</td><td>41</td></tr><tr><td>North Bay B</td><td>29</td></tr></table>"
        )
        route.fulfill(content_type="text/html; charset=utf-8", body=content)

    task = request("在本站搜索“North Bay”，从本页第一张数据表按“人口”降序取前 2 行，保留所有列。")
    if not task:
        raise ValueError("offline_search_unrecognized")
    plan = Inquiry(
        task.terms, 2, "number", "highest", True, 1, "search", "人口", search=(home, "keyword", "")
    )
    for url in (home, start):
        with browser.new_context(
            offline=True, java_script_enabled=False, service_workers="block", accept_downloads=False
        ) as ctx:
            ctx.route("**/*", respond)
            page = ctx.new_page()
            page._echo_static_html = True
            page.goto(url, timeout=8000)
            if url == home:
                box = SearchBox.read(page, home, home)
                if box.addresses(page, home, task.terms, RunLog(lambda: False)) != [start]:
                    raise ValueError("offline_search_mismatch")
                continue
            local = Inquiry((term,), 2, "number", "highest", True, 1, "entry", "人口")
            (rows,) = collections_for(observe(page, "entry"), start, term, local)
            ResultScope(home, "keyword", term, 1, box).verify(page, start, rows)
            validate_findings(plan, rows)
    if visited != [home, start] or not agrees(task, plan, home):
        raise ValueError("offline_search_mismatch")
    return len(rows)


def _check_reading(browser: Any) -> int:
    """Verify scoped documentation links and the section grabber without a model."""
    from runtime.execution.misc.guide_intent import reading_list
    from runtime.execution.suckers.research_contract import RunLog, table_row, validate_findings
    from runtime.execution.suckers.research_reading import (
        _entries,
        _read,
        reading_plan,
    )

    home = "https://manual.invalid/guide/2.3/"
    addr = home + "tables/"
    task = reading_list("从文档目录为“数据表”各找一页，核对标题和前 2 个小节标题，保留来源。")
    if not task:
        raise ValueError("offline_reading_unrecognized")
    pages = {
        home: '<main><h1>Help</h1><ul><li><a href="tables/">Data tables</a></li>'
        '<li><a href="../out/">Another version</a></li></ul></main>',
        addr: "<main><section><h1>Widgets</h1><h2>Unrelated</h2></section>"
        "<section><h1>Data tables</h1><h2>Rows</h2><h2 hidden>Hints</h2><h2>Cells</h2></section></main>",
    }
    visits = []

    def serve(route: Any) -> None:
        url = route.request.url
        visits.append(url)
        if url not in pages or route.request.method != "GET":
            route.abort()
            return
        route.fulfill(content_type="text/html; charset=utf-8", body=pages[url])

    log = RunLog(lambda: False)
    with browser.new_context(
        offline=True, java_script_enabled=False, service_workers="block", accept_downloads=False
    ) as ctx:
        ctx.route("**/*", serve)
        page = ctx.new_page()
        page._echo_static_html = True
        page.goto(home, timeout=8000)
        title, links, definitions = _entries(page, home, log)
        if title != "Help" or links != {"Data tables": addr} or definitions:
            raise ValueError("offline_reading_index_mismatch")
        page.goto(links["Data tables"], timeout=8000)
        headings = _read(page, addr, log, index=False, expected="Data tables")
        if visits != [home, addr] or headings != ["Data tables", "Rows", "Cells"]:
            raise ValueError("offline_reading_page_mismatch")
    plan = reading_plan(task, home)
    row = table_row(
        "数据表", ["目录条目", "页面标题", "小节 1", "小节 2"], ["Data tables", *headings], addr
    )
    validate_findings(plan, [row])
    return 1


def _check_guides(browser: Any) -> dict[str, int]:
    """Exercise the shipped document readers and evidence checks without a model or network."""
    from runtime.execution.misc.guide_intent import reading_list
    from runtime.execution.suckers.browser_number_page import observe_page
    from runtime.execution.suckers.browser_number_planner import Evidence
    from runtime.execution.suckers.browser_parameter_selection import available
    from runtime.execution.suckers.browser_study_sections import candidates
    from runtime.execution.suckers.research_contract import RunLog, table_row, validate_findings
    from runtime.execution.suckers.research_numbers import _finding
    from runtime.execution.suckers.research_reading import _entries, _read, reading_plan

    study = reading_list(
        "从这个文档目录，围绕“音频录制和格式”规划 2 步学习路线，每步选一个重点小节，逐页核对标题，保留来源。"
    )
    number = reading_list(
        'On this site, verify "default network timeout". Give the numeric value, supporting sentence and source for each.'
    )
    options = reading_list(
        "Assess audio recording. Select 2 key options. List defaults with quotes and sources."
    )
    if (
        not study
        or study.steps != 2
        or study.count != 1
        or not number
        or not number.numbers
        or not options
        or options.discover != 2
    ):
        raise ValueError("offline_guide_unrecognized")
    home = "https://guide.invalid/handbook/"
    labels = {"Record audio": home + "record/", "Audio formats": home + "formats/"}
    highlights = {"Record audio": "Recording levels", "Audio formats": "Choosing a sample rate"}
    text = "The network timeout defaults to 6.25 seconds of inactivity."
    pages = {
        home: '<main><h1>Studio guide</h1><ol><li><a hidden href="other/">Other</a></li><li><a href="formats/">Audio formats</a></li><li><a href="record/">Record audio</a></li></ol></main>',
        labels[
            "Audio formats"
        ]: "<main><h1>Audio formats</h1><nav><h2>Other formats</h2></nav><h2>Choosing a sample rate</h2></main>",
        labels["Record audio"]: f"""<main><h1>Record audio</h1><p>{text}</p>
            <table><thead><tr><th>Parameter</th><th>Description</th><th>Default</th><th>Type</th></tr></thead><tbody>
            <tr><td>audio_gain</td><td>Gain for audio recording.</td><td>3.50</td><td>float</td></tr>
            <tr><td>audio_channels</td><td>Channels for audio recording.</td><td>2</td><td>int</td></tr>
            <tr><td>audio_offset</td><td>Offset for audio recording.</td><td hidden>17</td><td>int</td></tr>
            <tr><td>audio_limit</td><td>Limit for audio recording.</td><td>varies</td><td>int</td></tr>
            </tbody></table><h2 hidden>Extra</h2><h2>Recording levels</h2></main>""",
    }
    visits = []

    def serve(route: Any) -> None:
        url = route.request.url
        visits.append(url)
        if (
            url not in pages
            or route.request.method != "GET"
            or route.request.resource_type != "document"
        ):
            route.abort()
            return
        route.fulfill(content_type="text/html; charset=utf-8", body=pages[url])

    log = RunLog(lambda: False)
    with browser.new_context(
        offline=True, java_script_enabled=False, service_workers="block", accept_downloads=False
    ) as ctx:
        ctx.route("**/*", serve)
        page = ctx.new_page()
        page._echo_static_html = True
        page.goto(home, timeout=8000)
        heading, links, terms = _entries(page, home, log, learning=True)
        if heading != "Studio guide" or links != labels or terms:
            raise ValueError("offline_study_index_mismatch")
        route = reading_plan(study, home)
        steps = []
        for step, (title, addr) in zip(route.topics, labels.items(), strict=True):
            page.goto(links[title], timeout=8000)
            actual = _read(page, addr, log, index=False, expected=title, focus=True)
            if actual != [title, highlights[title]] or candidates(title, actual[1:]) != [
                highlights[title]
            ]:
                raise ValueError("offline_study_title_mismatch")
            steps.append(
                table_row(step, ["目录条目", "页面标题", "重点小节"], [title, *actual], addr)
            )
            if title != "Record audio":
                continue
            plain = observe_page(page, home, addr, title, log)
            if plain.facts != ((text, "6.25"),):
                raise ValueError("offline_number_mismatch")
            row, _ = _finding(number.topics[0], Evidence(plain, *plain.facts[0]))
            validate_findings(reading_plan(number, home), [row])
            table = observe_page(page, home, addr, title, log, defaults=True)
            purpose = options.topics[0]
            results = available(purpose, purpose, [table])
            if not table.table_proof or {k: v.value for k, v in results.items()} != {
                "audio_gain": "3.50",
                "audio_channels": "2",
            }:
                raise ValueError("offline_defaults_mismatch")
            plan = reading_plan(options, home, parameters=tuple(results))
            validate_findings(plan, [_finding(k, v)[0] for k, v in results.items()])
        validate_findings(route, steps)
        if visits != [home, *labels.values()]:
            raise ValueError("offline_guide_visits")
    return {
        "study_rows": len(steps),
        "study_sections": len(steps) * study.count,
        "number_rows": len(number.topics),
        "parameter_rows": options.discover,
    }


def _check_model_columns(page: Any) -> int:
    """Confirm axis binding and reject a hidden cell without going online."""
    from runtime.execution.suckers.browser_research_dom import observe
    from runtime.execution.suckers.research_contract import ResearchStop
    from runtime.execution.suckers.research_predicates import proposal_value

    page.set_content(
        "<table><thead><tr><th>Specification</th><th>Delta 5</th><th>Delta 8</th></tr></thead>"
        "<tbody><tr><td>Memory</td><td>8 GB</td><td>16 GB</td></tr>"
        "<tr><td>Clock Speed</td><td>3 GHz</td><td>2 GHz</td></tr></tbody></table>"
    )

    def read() -> Any:
        return observe(
            page,
            "column",
            target=("column", "Model"),
            rank=True,
            required=("Memory",),
            shortlist=True,
        )

    observed = read()
    if (
        not observed.model_columns
        or observed.columns != ("Model", "Memory", "Clock Speed")
        or observed.cells != (("Delta 5", "8 GB", "3 GHz"), ("Delta 8", "16 GB", "2 GHz"))
        or proposal_value(observed.cells[1][1], "Memory") != (16, "GB")
    ):
        raise ValueError("offline_specification_mismatch")
    page.locator("td").last.evaluate("c=>c.hidden=true")
    try:
        read()
    except ResearchStop as exc:
        if exc.code == "table_target_changed":
            return len(observed.cells)
        raise
    raise ValueError("partial_specification_accepted")


def _check_elapsed(page: Any) -> int:
    """Mix hours and minutes, then change only a losing row."""
    from runtime.execution.misc.shortlist_intent import Shortlist
    from runtime.execution.suckers.browser_research_dom import observe
    from runtime.execution.suckers.research_contract import (
        Inquiry,
        ResearchStop,
        table_row,
        validate_findings,
    )
    from runtime.execution.suckers.shortlist_evidence import annotate, ranking

    page.set_content(
        "<table><thead><tr><th>Route</th><th>Typical</th><th>Fastest</th></tr></thead>"
        "<tbody><tr><td>A</td><td>1h 05m</td><td>55m</td></tr>"
        "<tr><td>B</td><td>57m</td><td>52m</td></tr>"
        "<tr><td>C</td><td>1h 15m</td><td>1h 02m</td></tr>"
        "<tr><td>D</td><td>1h 32m</td><td>24m</td></tr></tbody></table>"
    )
    brief = Shortlist("I want a shorter typical journey time", "routes", 2)
    metric = brief.propose({"order": "lowest", "measure": "Duration"})
    notes = ("elapsed",)
    plan = Inquiry(
        ("Route",),
        2,
        "number",
        "lowest",
        table_only=True,
        table_mode="column",
        rank_column="Typical",
        metric_goal=metric.token,
        shortlist=brief.seal(metric, "Route", "Typical", notes=notes),
        shortlist_notes=notes,
    )

    def read() -> Any:
        table = observe(
            page,
            "column",
            target=("column", "Route"),
            rank=True,
            required=("Typical",),
            shortlist=True,
        )
        data = [
            table_row("Route", list(table.columns), list(row), "https://example.com/journeys/")
            for row in table.cells
        ]
        full = annotate(plan, data, "")
        selected = ranking(full, data)[0][:2]
        validate_findings(full, selected)
        return [dict(r.fields)["Route"] for r in selected]

    if read() != ["B", "A"]:
        raise ValueError("elapsed_order_mismatch")
    page.locator("td").last.evaluate("c=>c.textContent='2h'")
    try:
        read()
    except ResearchStop as exc:
        if exc.code == "non_numeric_column":
            return 2
        raise
    raise ValueError("contradictory_elapsed_values")


def _check_form(browser: Any) -> dict[str, list[int]]:
    """Offline ordering with explicit dependencies, no model or external I/O."""
    from types import SimpleNamespace

    import httpx

    from runtime.evals._computer_form_orders import _trial, cases
    from runtime.sensing.model_router.openai_router import OpenAIModelRouter

    def unexpected(_: httpx.Request) -> httpx.Response:
        raise ValueError("unexpected_offline_inference")

    # These fields have explicit relationships. A disconnected transport
    # ensures that a regression cannot contact a model service.
    with (
        tempfile.TemporaryDirectory(prefix="echo-verify-form-") as root,
        httpx.Client(
            trust_env=False, follow_redirects=False, transport=httpx.MockTransport(unexpected)
        ) as client,
    ):
        model = "offline"
        router = OpenAIModelRouter(
            base_url="http://127.0.0.1:1/v1",
            default_model=model,
            api_key="offline",
            client=client,
            timeout_seconds=1,
        )
        planner = SimpleNamespace(router=router, model=model)
        linked, circular = cases(3706921, relations=True)[1:3]
        guided = cases(3706921, guides=True)
        by_phase = {c.phase: c for c in guided[:6]}
        probes = [
            by_phase[phase]
            for phase in ("guide-text", "guide-list", "guide-conflict", "guide-drift")
        ]
        # Exercise a complete seven-level chain in the bundled renderer.
        cues = cases(90417526, cues=True)
        labels = next(c.labels for c in cues if len(c.labels) == 7)
        numbered = [c for c in cues if c.labels == labels]
        results: dict[str, list[int]] = {}
        for name, batch, expected in (
            ("linked_form_submissions", [linked, circular], [1, 0]),
            ("guided_form_submissions", probes, [1, 1, 0, 0]),
            ("field_cue_submissions", numbered, [1, 1, 0, 0, 0]),
        ):
            observed = []
            for case in batch:
                with browser.new_context(
                    offline=True, accept_downloads=False, service_workers="block"
                ) as context:
                    trial = _trial(context.new_page(), case, planner, Path(root), True)
                    if not trial["passed"] or trial["model_calls"] or trial["wrong_success"]:
                        raise ValueError("offline_form_order_failed")
                    observed.append(trial["submissions"])
            if observed != expected:
                raise ValueError("offline_form_submit_count")
            results[name] = observed
        return results


def check(*, wps: bool = False, slides: bool = False, review: bool = False) -> dict[str, Any]:
    if review and not slides:
        raise ValueError("review_requires_slides")
    if slides and not wps:
        raise ValueError("slides_require_wps")
    from playwright.sync_api import sync_playwright

    from runtime.execution.suckers.browser_launch import bundled_chromium
    from runtime.execution.suckers.browser_research_dom import (
        collections_for,
        observe,
        table_options,
    )
    from runtime.execution.suckers.browser_verified_task import _launch
    from runtime.execution.suckers.research_contract import Inquiry, RunLog, validate_findings

    _check_windows_automation()
    inquiry = Inquiry(("本页",), 2, "text", "first", table_only=True, table_mode="entry")
    log = RunLog(lambda: False)
    result: dict[str, Any] = {"bundled_chromium": bundled_chromium() is not None, "uia": True}
    result["desktop_manifest_limit"] = _check_desktop_contract()
    result["separate_export_sources"] = _check_export_order()
    result["selected_file_sources"] = _check_selected_inputs()
    result["desktop_import_sources"] = _check_table_import()
    result["desktop_encrypted_review"] = _check_local_review()
    result["desktop_encrypted_merge_review"] = result[
        "desktop_encrypted_review"
    ] and _check_local_review(merge=True)
    with (
        sync_playwright() as pw,
        _launch(pw.chromium) as browser,
        browser.new_context(offline=True, accept_downloads=False, service_workers="block") as ctx,
    ):
        page = ctx.new_page()
        page.set_content(
            "<table><thead><tr><th>编号</th><th>名称</th><th>备注</th></tr></thead>"
            "<tbody><tr><td>004</td><td>Fiction</td><td></td></tr>"
            "<tr><td>015</td><td>Science</td><td>+2</td></tr></tbody></table>"
        )
        observed = observe(page, "entry")
        if observed.columns != ("编号", "名称", "备注") or observed.cells != (
            ("004", "Fiction", ""),
            ("015", "Science", "+2"),
        ):
            raise ValueError("offline_table_not_preserved")
        # This reserved URL is a provenance label only. No navigation is allowed.
        (rows,) = collections_for(observed, "https://example.invalid/check", "本页", inquiry)
        digest = validate_findings(inquiry, rows)
        result.update(browser=browser.version, rows=len(rows), sha256=digest)
        # A decoy shares the primary heading. First select by all explicit
        # columns, then read again after the matching table changes position.
        page.locator("table").evaluate(
            """t => {
                const other=t.cloneNode(true);
                other.querySelector('th:last-child').innerText='库存';
                other.querySelector('td').innerText='999';
                t.before(other);
            }"""
        )
        target = ("column", "编号")
        if len(table_options(page, target, required=("备注",))) != 2:
            raise ValueError("offline_table_selection_missing")
        page.locator("table").last.evaluate("t => t.parentNode.prepend(t)")
        selected = observe(page, "column", target=target, required=("备注",))
        if selected.columns != observed.columns or selected.cells != observed.cells:
            raise ValueError("offline_table_selection_changed")
        result["table_relocated"] = True
        result["directory_card_changed"] = _check_card_index(browser)
        result["comparison_rows"] = _check_comparison(page)
        result["annual_change_rows"] = _check_annual_change(page)
        result["search_rows"] = _check_search(browser)
        result["reading_rows"] = _check_reading(browser)
        result.update(_check_guides(browser))
        result["linked_detail_rows"] = _check_linked_details(browser)
        result.update(_check_form(browser))
        result["model_columns"] = _check_model_columns(page)
        result["elapsed_rows"] = _check_elapsed(page)
    if wps:
        from runtime.execution.suckers.computer_workflow import FileWorkflow
        from runtime.execution.suckers.office_checkpoint import OfficeCheckpoint
        from runtime.execution.suckers.office_metadata import verify_properties
        from runtime.execution.suckers.research_contract import ResearchStop
        from runtime.execution.suckers.research_delivery import STANDARD, WRITER_FIRST, Delivery
        from runtime.execution.suckers.windows_report import write_report
        from runtime.execution.suckers.windows_report_check import file_digest, verify_report

        with tempfile.TemporaryDirectory(prefix="echo-automation-check-") as tmp:
            folder = Path(tmp).resolve() / "output"
            # Bind before creation so a preexisting file cannot serve as proof.
            required = ["004", "Science"]
            delivery = Delivery(WRITER_FIRST, "count", review) if slides else None
            deck = {"path": "output/brief.pptx", "after": [1], "required_text": required}
            compare = {"sources": [1], "columns": ["编号", "名称"]}
            checklist = {
                "path": "output/review.md",
                "after": [1],
                "required_text": required,
                "match_rows": compare,
            }
            workflow = FileWorkflow.bind(
                {
                    "kind": "files",
                    "files": [
                        {
                            "path": "output/data.xlsx",
                            "columns": ["编号", "名称"],
                            "min_rows": 2,
                            "required_text": required,
                        },
                        {
                            "path": "output/brief.docx",
                            "after": [1],
                            "required_text": required,
                            "match_rows": compare,
                        },
                        {"path": "output/brief.pdf", "after": [2], "required_text": required},
                        *([deck] if delivery else []),
                        *([checklist] if review else []),
                    ],
                },
                folder.parent,
            )
            checkpoint = OfficeCheckpoint()
            names = delivery.files if delivery else STANDARD
            milestone = (
                "verify_five_files"
                if review
                else "verify_four_files"
                if delivery
                else "verify_three_files"
            )
            staged: dict[str, str] = {}

            def interrupt() -> bool:
                if not log.events or log.events[-1]["action"] != milestone:
                    return False
                (stage,) = folder.parent.glob(".echo-office-*/report")
                staged.update({name: file_digest(stage / name) for name in names})
                return True

            log.revoked = interrupt
            try:
                write_report(
                    folder, inquiry, rows, "wps", log, delivery=delivery, checkpoint=checkpoint
                )
            except ResearchStop as exc:
                if exc.status != "cancelled" or set(staged) != set(names):
                    raise
            else:
                raise ValueError("office_check_not_interrupted")
            if any(folder.parent.iterdir()):
                raise ValueError("offline_partial_publication")
            if review:
                previews = [
                    event for event in log.events if event["action"] == "editor_preview_checked"
                ]
                if (
                    len(previews) != 1
                    or previews[0].get("rows") != 2
                    or previews[0].get("columns") != 4
                ):
                    raise ValueError("offline_preview_mismatch")
                result["editor_preview"] = "vscode-uia"
            resumed = RunLog(lambda: False)
            files = write_report(
                folder, inquiry, rows, "wps", resumed, delivery=delivery, checkpoint=checkpoint
            )
            if files != staged or [event["action"] for event in resumed.events] != [
                "restore_office",
                milestone,
                "publish_report",
            ]:
                raise ValueError("offline_resume_mismatch")
            result["resumed_files"] = len(staged)
            if (
                len(files) != (3 + int(slides) + int(review))
                or verify_report(folder, rows, digest, inquiry, delivery=delivery) != files
            ):
                raise ValueError("offline_report_mismatch")
            verify_properties(folder, files)
            result["office_metadata_verified"] = 3 + int(slides)
            result["wps_files"] = sorted(files)
            evidence = workflow.observe()
            if not evidence.verified or evidence.details["files"][0]["rows"] != 2:
                raise ValueError("offline_workflow_mismatch")
            comparisons = [
                entry["matched_rows"]
                for entry in evidence.details["files"]
                if "matched_rows" in entry
            ]
            if comparisons != [len(rows)] * (1 + int(review)):
                raise ValueError("offline_associations_mismatch")
            result["row_matches"] = comparisons
            result["workflow_matches"] = [
                f["matched_text_count"] for f in evidence.details["files"]
            ]
    return result


def main(*, wps: bool, slides: bool = False, review: bool = False) -> int:
    try:
        result = check(wps=wps, slides=slides, review=review)
    except Exception as exc:
        # Avoid leaking local profile paths, environment variables or COM diagnostics.
        print(json.dumps({"ok": False, "error": type(exc).__name__}))
        return 1
    print(json.dumps({"ok": True, **result}))
    return 0
