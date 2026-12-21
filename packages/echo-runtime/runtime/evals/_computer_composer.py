"""Exercise the product chat composer without opening a user's account or desktop.

Only the two plan endpoints are connected to the isolated test app. No task is
run here. A separate test may bind the exact submitted text to a known fixture.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import subprocess
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

_ORIGIN = "http://localhost:18213"
_MOUNT = """<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"/>
<link rel="stylesheet" href="/app.css"/></head><body>
<div id="mount"></div><script type="module" src="/app.js"></script></body></html>"""
_DRAFT = "/api/computer/v2/desktop-draft-preview"
_RESEARCH = "/api/computer/v2/research-draft-preview"
_ROUTE = "/api/computer/v2/route-preview"
_CATALOGS = {
    "/api/llm-models": {"models": []},
    "/api/plugins": [],
    "/api/skills": {"skills": []},
}


def build_composer(target: str, *, choices: bool = False) -> dict[str, str]:
    """Use Vite's layered aliases, without the app startup code or environment."""
    if target not in ("ai", "os"):
        raise ValueError("unknown_challenge_client")
    repo = Path(__file__).resolve().parents[4]
    path = repo / "packages/web-shared/e2e/build-computer-composer.mjs"
    node = shutil.which("node")
    if not node or not path.is_file():
        raise RuntimeError("trial_requires_monorepo_and_node")
    env = {
        k: v
        for k, v in os.environ.items()
        if k.upper()
        in {
            "PATH",
            "PATHEXT",
            "SYSTEMROOT",
            "WINDIR",
            "HOME",
            "USERPROFILE",
            "TEMP",
            "TMP",
            "TMPDIR",
            "LOCALAPPDATA",
            "PROCESSOR_ARCHITECTURE",
        }
    }
    bundle = subprocess.run(
        [node, str(path), target, *(["choices"] if choices else [])],
        cwd=repo,
        env=env,
        timeout=120,
        check=True,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
    ).stdout
    assets = json.loads(bundle)
    if (
        not isinstance(assets, dict)
        or set(assets) != {"app.js", "app.css"}
        or not all(isinstance(s, str) and 1000 < len(s) <= 8_000_000 for s in assets.values())
    ):
        raise RuntimeError("unexpected_composer_build")
    return assets


def _sha(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def _pictures(page: Any, folder: Path | None, name: str) -> None:
    dialog = page.get_by_role("dialog")
    if not dialog.evaluate("n => n.scrollWidth <= n.clientWidth+1"):
        raise RuntimeError("composer_overflow")
    if folder is None:
        return
    for theme in ("light", "dark"):
        page.evaluate("t=>document.documentElement.classList.toggle('dark',t==='dark')", theme)
        page.evaluate("() => document.fonts.ready")
        page.wait_for_timeout(200)
        path = folder / f"{name}-{theme}.png"
        with path.open("xb") as stream:
            stream.write(dialog.screenshot(animations="disabled"))


def _check_columns(page: Any, evidence: Path | None = None) -> int:
    """Exercise the real narrow-table controls without submitting the preview."""
    wrappers = page.locator('.echo-report-preview [data-streamdown="table-wrapper"]')
    if wrappers.count() != 1:
        return 0
    container = wrappers.first
    scroll = container.get_by_test_id("markdown-table-scroll")
    if not scroll.evaluate("n=>n.scrollWidth>n.clientWidth+1"):
        return 0
    after = container.locator('button[data-review-column="next"]')
    before = container.locator('button[data-review-column="previous"]')
    after.wait_for()
    counter = container.locator("[data-review-range]")

    def check_counter() -> None:
        if not container.locator("[data-review-pinned]").is_visible() or not counter.evaluate(
            "n=>n.clientWidth>0 && n.scrollWidth<=n.clientWidth+1"
        ):
            raise RuntimeError("review_column_counter_clipped")

    check_counter()
    first = scroll.locator("th").first
    x = first.evaluate("n=>n.getBoundingClientRect().left")
    numbered = scroll.locator("table[data-review-ordinal]").count() == 1
    initial = scroll.locator("tr").all_text_contents()

    def names() -> None:
        if not numbered:
            return
        if not scroll.evaluate("""n=>{
          const rows = Array.from(n.querySelectorAll('tr'));
          const start=n.getBoundingClientRect().left+n.clientLeft;
          return rows.length>1 && rows.every(row=>{
            const [rank, name] = row.cells;
            if (!rank || !name || name.hasAttribute("data-review-fragment")) return false;
            const a=rank.getBoundingClientRect(), b=name.getBoundingClientRect();
            return Math.abs(a.left-start)<1.5 && Math.abs(a.right-b.left)<1.5 &&
              b.width>0 && b.right<start+n.clientWidth-10 &&
              rank.scrollWidth<=rank.clientWidth+1 && name.scrollWidth<=name.clientWidth+1 &&
              getComputedStyle(name).position=="sticky";
          });
        }"""):
            raise RuntimeError("review_name_moved_or_clipped")

    names()
    if scroll.evaluate(
        """n=>{const cell=n.querySelectorAll("th")[1];
        return !cell||cell.getBoundingClientRect().right>n.getBoundingClientRect().left+n.clientLeft+n.clientWidth+1 ||
        cell.scrollWidth>cell.clientWidth+1;}"""
    ):
        raise RuntimeError("first_review_value_clipped")
    if after.is_disabled() or not before.is_disabled():
        raise RuntimeError("unexpected_review_table_start")
    page.emulate_media(reduced_motion="reduce")
    after.click()
    page.wait_for_function("()=>document.querySelector('[data-review-column=previous]:enabled')")
    if (
        scroll.evaluate("n=>n.scrollLeft") <= 1
        or abs(first.evaluate("n=>n.getBoundingClientRect().left") - x) > 1
        or page.evaluate("()=>window.clicks.length")
    ):
        raise RuntimeError("review_table_navigation_changed_selection")
    names()
    if numbered:
        _pictures(page, evidence, "choice-review-next")
    before.click()
    page.wait_for_function("()=>document.querySelector('[data-review-column=previous]:disabled')")
    if scroll.evaluate("n=>n.scrollLeft") > 1 or page.evaluate("()=>window.clicks.length"):
        raise RuntimeError("review_table_return_failed")
    # Keyboard users must be able to reach the last field and return to
    # the first value without scrolling the transcript or granting approval.
    scroll.press("End")
    page.wait_for_function("()=>document.querySelector('[data-review-column=next]:disabled')")
    if (
        scroll.evaluate("n=>n.scrollWidth-n.clientWidth-n.scrollLeft") > 1
        or abs(first.evaluate("n=>n.getBoundingClientRect().left") - x) > 1
    ):
        raise RuntimeError("review_table_end_failed")
    check_counter()
    names()
    if numbered:
        _pictures(page, evidence, "choice-review-end")
    scroll.press("Home")
    page.wait_for_function("()=>document.querySelector('[data-review-column=previous]:disabled')")
    if scroll.evaluate("n=>n.scrollLeft") > 1 or page.evaluate("()=>window.clicks.length"):
        raise RuntimeError("review_table_home_failed")
    names()
    if scroll.locator("tr").all_text_contents() != initial:
        raise RuntimeError("review_cells_changed")
    return int(scroll.locator("th").count())


@contextmanager
def _choice_view(
    target: str, turn: dict[str, Any], width: int
) -> Iterator[tuple[Any, dict[str, str], list[str]]]:
    from playwright.sync_api import sync_playwright

    from runtime.execution.suckers.browser_launch import launch_chromium

    assets = build_composer(target, choices=True)
    requests: list[str] = []
    with (
        sync_playwright() as pw,
        launch_chromium(pw.chromium) as browser,
        browser.new_context(
            offline=True,
            service_workers="block",
            accept_downloads=False,
            viewport={"width": width, "height": 850},
            locale="zh-CN",
        ) as ctx,
    ):

        def serve(route: Any) -> None:
            req = route.request
            url = req.url
            if req.method == "GET" and url == _ORIGIN + "/":
                route.fulfill(content_type="text/html; charset=utf-8", body=_MOUNT)
            elif req.method == "GET" and url in (_ORIGIN + "/app.css", _ORIGIN + "/app.js"):
                name = url.rsplit("/", 1)[-1]
                route.fulfill(
                    content_type="text/javascript" if name == "app.js" else "text/css",
                    body=assets[name],
                )
            elif (
                req.method == "GET"
                and url.startswith(_ORIGIN + "/")
                and urlsplit(url).path in _CATALOGS
            ):
                route.fulfill(json=_CATALOGS[urlsplit(url).path])
            else:
                if req.method != "GET" or not url.startswith(_ORIGIN + "/"):
                    requests.append(req.method)
                route.abort()

        ctx.route("**/*", serve)
        page = ctx.new_page()
        page.set_default_timeout(10000)
        page.goto(_ORIGIN + "/")
        page.evaluate("turn=>window.showResearchMenu(turn)", turn)
        yield page, assets, requests


def review_heading_draft(
    target: str,
    turn: dict[str, Any],
    expected: str,
    evidence: Path | None = None,
    *,
    width: int = 360,
) -> dict[str, Any]:
    """Exercise the product editor. No click may submit the revised task."""
    with _choice_view(target, turn, width) as (page, assets, requests):
        edit = page.get_by_role(
            "button", name=re.compile(r"^(填入新问题|Insert revised question)$")
        )
        edit.wait_for()
        editor = page.locator("textarea:visible")
        editor.wait_for()
        if editor.input_value() or requests or page.evaluate("()=>window.clicks.length"):
            raise RuntimeError("unexpected_initial_draft")
        edit.evaluate("n => n.click()")
        if editor.input_value():
            raise RuntimeError("untrusted_heading_insertion")
        editor.fill("keep my existing draft")
        edit.click()
        if editor.input_value() != "keep my existing draft":
            raise RuntimeError("overwritten_draft")
        editor.fill("")
        edit.click()
        page.wait_for_function(
            "v=>document.activeElement?.tagName==='TEXTAREA' && document.activeElement.value===v",
            arg=expected,
        )
        if evidence is not None:
            evidence.mkdir(exist_ok=True)
        _pictures(page, evidence, "heading-draft")
        editor.fill(expected + " (edited)")
        edit.click()
        if (
            editor.input_value() != expected + " (edited)"
            or requests
            or page.evaluate("()=>window.clicks.length")
        ):
            raise RuntimeError("unverified_heading_insertion")
        return {
            "client": target,
            "width": width,
            "draft_sha256": _sha(expected),
            "preserved_edits": True,
            "synthetic_ignored": True,
            "submitted": False,
            "ui_sha256": {k: _sha(v) for k, v in assets.items()},
        }


def click_research_choice(
    target: str,
    turn: dict[str, Any],
    title: str,
    source: str,
    table: bool,
    evidence: Path | None = None,
    *,
    width: int = 440,
) -> tuple[str, dict[str, Any]]:
    """Render the received turn offline. The title comes only from the operator."""
    from runtime.execution.misc.desktop_intent import reading_reply, table_reply, table_source

    with _choice_view(target, turn, width) as (page, assets, requests):
        review = source == "review"
        # Citation popovers in a real preview are also buttons. Wait for the
        # verified confirmation area and count all actions only in that area.
        options = (
            page.get_by_role("region", name="生成文件前确认", exact=True).get_by_role("button")
            if review
            else page.get_by_role("button")
        )
        options.first.wait_for()
        choice = (
            page.locator("button[data-report-confirm]")
            if review
            else page.get_by_text(title, exact=True)
        )
        if (
            choice.count() != 1
            or not choice.is_visible()
            or not choice.evaluate("n=>n.closest('button') && n.scrollWidth<=n.clientWidth+1")
            or page.evaluate("()=>window.clicks.length")
        ):
            raise RuntimeError("unverified_choice_button")
        if evidence is not None:
            evidence.mkdir(exist_ok=True)
        _pictures(page, evidence, "choice-" + (source or ("table" if table else "entry")))
        size = options.count()
        checked_columns = _check_columns(page, evidence) if review else 0
        pinned = bool(checked_columns and page.locator("table[data-review-ordinal]").count() == 1)
        if review:
            # An in-page script cannot take this action. Browser input must
            # produce exactly one bound event, even with a second activation.
            if choice.inner_text().strip() != title:
                raise RuntimeError("unexpected_confirmation_label")
            choice.evaluate("el => el.click()")
            if size != 1 or page.evaluate("()=>window.clicks.length") or not choice.is_enabled():
                raise RuntimeError("untrusted_confirmation")
            page.evaluate("()=>window.setConnected(false)")
            choice.click()
            page.get_by_role("alert").filter(has_text="确认未发送").wait_for()
            page.evaluate("()=>window.setConnected(true)")
            if page.evaluate("()=>window.clicks.length") or not choice.is_enabled():
                raise RuntimeError("unverified_choice_event")
        choice.click()
        if review:
            if not choice.evaluate("el=>el.disabled"):
                raise RuntimeError("repeat_confirmation_enabled")
            choice.evaluate("el => el.click()")
        clicks = page.evaluate("()=>window.clicks")
        if requests or len(clicks) != 1 or not isinstance(clicks[0], str):
            raise RuntimeError("unverified_choice_event")
        reply = clicks[0]
        if review:
            from runtime.execution.misc.report_review_intent import confirmation_code

            if (
                table
                or title not in {"确认生成文件", "确认新版并生成文件"}
                or not confirmation_code(reply)
            ):
                raise RuntimeError("unexpected_confirmation")
        elif (
            table_source(reply) != source
            or (table_reply(reply) if table else reading_reply(reply)) != title
        ):
            raise RuntimeError("unexpected_choice_reply")
        return reply, {
            "client": target,
            "count": size,
            "width": width,
            "reply_sha256": _sha(reply),
            **({"review_columns": checked_columns} if checked_columns else {}),
            **({"pinned_name": True} if pinned else {}),
            **({"synthetic_ignored": True, "retry_after_disconnect": True} if review else {}),
            "ui_sha256": {k: _sha(v) for k, v in assets.items()},
        }


def review_research(
    registry: Any,
    assets: dict[str, str],
    goal: str,
    *,
    expected_query: str,
    infer_purpose: bool = False,
    confirm_data: bool = False,
    folder: str,
    evidence: Path | None = None,
    width: int = 1040,
) -> dict[str, Any]:
    """Rehearse drafting a five-file delivery without sending it to the agent."""
    return _review(
        registry,
        assets,
        goal,
        None,
        expected_query=expected_query,
        infer_purpose=infer_purpose,
        confirm_data=confirm_data,
        folder=folder,
        evidence=evidence,
        width=width,
    )


def review_files(
    registry: Any,
    assets: dict[str, str],
    goal: str,
    windows: dict[str, str],
    *,
    checks: dict[str, tuple[str, ...]] | None = None,
    table_dialogs: bool = False,
    review_after: tuple[int, ...] = (),
    import_after: int = 0,
    restart_review: bool = False,
    inspection: tuple[str, ...] = (),
    source_step: int = 0,
    evidence: Path | None = None,
    width: int = 1040,
) -> dict[str, Any]:
    return _review(
        registry,
        assets,
        goal,
        windows,
        checks=checks,
        table_dialogs=table_dialogs,
        import_after=import_after,
        review_after=review_after,
        restart_review=restart_review,
        inspection=inspection,
        source_step=source_step,
        evidence=evidence,
        width=width,
    )


def _select_columns(
    page: Any,
    checks: dict[str, tuple[str, ...]],
    evidence: Path | None,
    *,
    table_dialogs: bool = False,
) -> None:
    """Exercise the visible editor. Never insert a prebuilt comparison into the prompt."""
    panel = page.get_by_role("dialog")
    section = panel.locator("details").filter(has_text="逐行核对")
    section.locator("summary").click()
    review = panel.get_by_role("button", name="核对任务", exact=True)
    uniform = (
        len(checks) > 1
        and len(set(checks.values())) == 1
        and section.locator('input[aria-label^="逐行核对 "]').count() == len(checks)
    )
    dialog = section.get_by_label("通过系统对话框导入来源表", exact=True)
    if table_dialogs and (dialog.is_checked() or not dialog.is_disabled()):
        raise RuntimeError("unexpected default import permission")
    for i, (target, columns) in enumerate(checks.items()):
        choice = section.get_by_label("逐行核对 " + target, exact=True)
        field = section.get_by_label(target + " 核对列", exact=True)
        if uniform and i:
            if not choice.is_checked() or field.input_value() != "，".join(columns):
                raise RuntimeError("shared_columns_changed")
            continue
        choice.check()
        if (
            not review.is_disabled()
            or field.input_value()
            or field.get_attribute("aria-invalid") != "true"
        ):
            raise RuntimeError("incomplete_comparison_accepted")
        field.fill("，".join(columns))
        if field.get_attribute("aria-invalid") != "false" or review.is_disabled():
            raise RuntimeError("comparison_not_ready")
        if uniform:
            section.get_by_role(
                "button",
                name=f"按 {target} 的列名，同样核对其余 {len(checks) - 1} 份未选文件",
                exact=True,
            ).click()
    if "已选 " + str(len(checks)) + " 份" not in section.locator("summary").inner_text():
        raise RuntimeError("comparison_count_mismatch")
    if table_dialogs:
        if not dialog.is_enabled() or dialog.is_checked():
            raise RuntimeError("import control not ready")
        dialog.check()
    if not section.evaluate("s=>s.scrollWidth<=s.clientWidth+1"):
        raise RuntimeError("comparison_overflow")
    section.evaluate("s=>s.scrollIntoView({block:'start'})")
    _pictures(page, evidence, "rows")
    section.locator("summary").click()


def _review_points(
    page: Any,
    marks: tuple[int, ...],
    total: int,
    evidence: Path | None,
    *,
    import_after: int = 0,
    restart: bool = False,
) -> None:
    panel = page.get_by_role("dialog")
    section = panel.locator("details").filter(has_text="分段暂停")
    section.locator("summary").click()
    group = panel.get_by_role("group", name="暂停位置", exact=True)
    if (
        group.get_by_role("button").count() != total - 1
        or group.locator('[aria-pressed="true"]').count()
    ):
        raise RuntimeError("unexpected default review points")
    for i in reversed(marks):
        choice = group.get_by_role("button", name=f"核验完第 {i} 份文件后暂停", exact=True)
        choice.click()
        if choice.get_attribute("aria-pressed") != "true":
            raise RuntimeError("review point not selected")
    if import_after:
        choice = section.get_by_label("合并中途暂停", exact=True)
        if choice.input_value() != "0" or choice.select_option(str(import_after)) != [
            str(import_after)
        ]:
            raise RuntimeError("import review point not selected")
        if group.get_by_role(
            "button", name=f"核验完第 {total - 1} 份文件后暂停", exact=True
        ).is_enabled():
            raise RuntimeError("ambiguous review point")
    toggle = section.get_by_role("checkbox", name="重启 Echo 后继续", exact=True)
    if toggle.count() and toggle.is_checked():
        raise RuntimeError("unexpected default restart selection")
    if restart:
        toggle.check()
        if not toggle.is_checked():
            raise RuntimeError("missing local restart opt-in")
    else:
        group.scroll_into_view_if_needed()
    _pictures(page, evidence, "pauses")
    section.locator("summary").click()


def _review(
    registry: Any,
    assets: dict[str, str],
    goal: str,
    windows: dict[str, str] | None,
    *,
    expected_query: str = "",
    infer_purpose: bool = False,
    confirm_data: bool = False,
    checks: dict[str, tuple[str, ...]] | None = None,
    table_dialogs: bool = False,
    review_after: tuple[int, ...] = (),
    import_after: int = 0,
    restart_review: bool = False,
    inspection: tuple[str, ...] = (),
    source_step: int = 0,
    folder: str = "",
    evidence: Path | None,
    width: int,
) -> dict[str, Any]:
    """Preview, bind and confirm in a clean browser. Require an actual send event."""
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from playwright.sync_api import sync_playwright

    from runtime.execution.suckers.browser_launch import launch_chromium
    from runtime.sensing.gateway.computer_router import create_computer_router

    app = FastAPI()
    app.state.plugin_hub = registry.automation_runtime.hub
    app.include_router(create_computer_router())
    replies: dict[str, Any] = {}
    posts: list[str] = []
    endpoint = _DRAFT if windows is not None else _RESEARCH
    expected = {"goal": goal, "allow_model": True}
    if infer_purpose:
        expected["infer_purpose"] = True
    preview = ""
    with (
        TestClient(app) as api,
        sync_playwright() as pw,
        launch_chromium(pw.chromium) as browser,
        browser.new_context(
            offline=True,
            service_workers="block",
            accept_downloads=False,
            viewport={"width": width, "height": 1250},
            locale="zh-CN",
        ) as ctx,
    ):

        def serve(route: Any) -> None:
            req = route.request
            uri = urlsplit(req.url)
            path = uri.path
            if not req.url.startswith(_ORIGIN + "/") or uri.query or uri.fragment:
                route.abort()
                return
            if req.method == "GET" and path == "/":
                route.fulfill(content_type="text/html; charset=utf-8", body=_MOUNT)
            elif req.method == "GET" and path in ("/app.js", "/app.css"):
                content = "text/javascript" if path.endswith("js") else "text/css"
                route.fulfill(content_type=content, body=assets[path[1:]])
            elif req.method == "GET" and path in _CATALOGS:
                route.fulfill(json=_CATALOGS[path])
            elif req.method == "POST":
                posts.append(path)
                if (posts == [endpoint] and req.post_data_json == expected) or (
                    windows is not None
                    and posts == [endpoint, _ROUTE]
                    and preview
                    and req.post_data_json == {"goal": preview}
                ):
                    reply = api.post(path, json=req.post_data_json)
                    replies[path] = reply.json()
                    route.fulfill(status=reply.status_code, json=replies[path])
                else:
                    route.abort()
            else:
                route.abort()

        ctx.route("**/*", serve)
        page = ctx.new_page()
        page.set_default_timeout(10000)
        page.goto(_ORIGIN + "/")
        editor = page.get_by_test_id("chat-composer-input")
        editor.fill(goal)
        page.get_by_test_id("chat-tools-trigger").click()
        if windows is not None:
            page.get_by_test_id("chat-plan-desktop").click()
            if page.get_by_label("交付目标", exact=True).input_value() != goal or posts:
                raise RuntimeError("unexpected_initial_goal")
            page.get_by_role("button", name="拟定文件计划", exact=True).click()
            assign = page.get_by_role("button", name="分配窗口", exact=True)
            pending = page.get_by_role("group", name="请选择输入文件")
            assign.or_(pending).or_(page.get_by_role("alert")).first.wait_for(timeout=95000)
            plan = replies.get(endpoint, {})
            if pending.is_visible():
                from ._computer_source_review import answer_source

                if (
                    posts != [endpoint]
                    or editor.input_value() != goal
                    or assign.is_visible()
                    or page.evaluate("()=>window.receipts.length")
                ):
                    raise RuntimeError("unexpected_source_submission")
                _pictures(page, evidence, "question")
                plan = answer_source(pending, plan, source_step)
                assign.wait_for()
                if posts != [endpoint] or pending.is_visible():
                    raise RuntimeError("unexpected_source_update")
            elif source_step:
                raise RuntimeError("no source question to answer")
            if plan.get("executed") is not False or not plan.get("ok") or not assign.is_visible():
                raise RuntimeError("desktop_proposal_rejected")
            _pictures(page, evidence, "files")
            if groups := plan.get("sentence_groups"):
                from runtime.execution.suckers.computer_plan_paragraph import sentences

                original = sentences(goal)
                listing = page.get_by_role("list", name="建议文件顺序", exact=True)
                buttons = listing.get_by_role("button")
                if (
                    len(groups) != buttons.count()
                    or sorted(n for g in groups for n in g) != list(range(1, len(original) + 1))
                    or plan.get("item_order")
                ):
                    raise RuntimeError("incomplete_sentence_coverage")
                for step, group in enumerate(groups):
                    button = buttons.nth(step)
                    badge = "原文第 " + "、".join(map(str, group)) + " 句"
                    if (
                        badge not in button.inner_text()
                        or plan["steps"][step]["file"] not in button.inner_text()
                    ):
                        raise RuntimeError("mismatched_paragraph")
                chosen = max(range(len(groups)), key=lambda n: len(groups[n]))
                if source_step:
                    chosen = replies[endpoint]["target"] - 1
                    if (
                        "手动选择来源" not in buttons.nth(chosen).inner_text()
                        or listing.get_by_text("模型推断来源", exact=True).count()
                    ):
                        raise RuntimeError("incorrect_choice_label")
                if inferred := plan.get("inferred_inputs"):
                    chosen = inferred[0] - 1
                    if any(
                        ("模型推断来源" in buttons.nth(j).inner_text()) != (j + 1 in inferred)
                        for j in range(len(groups))
                    ):
                        raise RuntimeError("missing_inferred_input")
                buttons.nth(chosen).press("Enter")
                detail = page.get_by_role("status", name="直接依赖", exact=True)
                if any(
                    f"原文第 {n} 句 · {original[n - 1]}" not in detail.inner_text()
                    for n in groups[chosen]
                ) or not listing.evaluate("s=>s.scrollWidth<=s.clientWidth+1"):
                    raise RuntimeError("hidden_sentence_detail")
                if inferred or source_step:
                    options = listing.get_by_role("checkbox")
                    inputs = plan["steps"][chosen]["requires"]
                    if (
                        (not source_step and "模型根据内容选了输入文件" not in detail.inner_text())
                        or options.count() != chosen
                        or any(
                            options.nth(i).is_checked() != (i + 1 in inputs)
                            or plan["steps"][i]["file"]
                            not in options.nth(i).locator("..").inner_text()
                            for i in range(chosen)
                        )
                    ):
                        raise RuntimeError("hidden_inferred_input")
                    field = options.nth(inputs[0] - 1)
                    field.evaluate("e => e.scrollIntoView({block:'center',behavior:'instant'})")
                    if not field.evaluate("""e => {
                        const r=e.getBoundingClientRect();
                        const middle=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
                        return middle===e || e.contains(middle);
                    }"""):
                        raise RuntimeError("occluded_source_choice")
                else:
                    detail.scroll_into_view_if_needed()
                _pictures(page, evidence, "source")
                buttons.nth(chosen).press("Enter")
            if order := plan.get("item_order"):
                listing = page.get_by_role("list", name="建议文件顺序", exact=True)
                lines = [s.strip() for s in goal.splitlines() if s.strip()][1:]
                buttons = listing.get_by_role("button")
                if buttons.count() != len(lines) or sorted(order) != list(range(1, len(lines) + 1)):
                    raise RuntimeError("incomplete_item_list")
                for pos, source in enumerate(order):
                    label = f"清单第 {source} 项"
                    choice = buttons.nth(pos)
                    if (
                        label not in choice.inner_text()
                        or plan["steps"][pos]["file"] not in choice.inner_text()
                    ):
                        raise RuntimeError("mismatched_file")
                # Check actual keyboard selection and detail text even at mobile widths.
                chosen = order.index(1)
                buttons.nth(chosen).press("Enter")
                detail = page.get_by_role("status", name="直接依赖", exact=True)
                if "原清单第 1 项 · " + lines[0].lstrip(
                    "-*• "
                ) not in detail.inner_text() or not listing.evaluate(
                    "s=>s.scrollWidth<=s.clientWidth+1"
                ):
                    raise RuntimeError("hidden_item_detail")
                detail.scroll_into_view_if_needed()
                _pictures(page, evidence, "source")
                buttons.nth(chosen).press("Enter")
            assign.click()
            reviewed = [replies[endpoint]["target"]] if source_step else plan.get("inferred_inputs")
            if reviewed:
                label = "手动选择的来源" if source_step else "模型推断的来源"
                note = page.get_by_role("region", name=label, exact=True)
                note.wait_for()
                if any(
                    plan["steps"][i - 1]["file"]
                    + " 使用 "
                    + "、".join(
                        plan["steps"][j - 1]["file"] for j in plan["steps"][i - 1]["requires"]
                    )
                    not in (note.text_content() or "")
                    for i in reviewed
                ):
                    raise RuntimeError("missing_handoff_source")
                note.scroll_into_view_if_needed()
                _pictures(page, evidence, "selected" if source_step else "inferred")
                note.get_by_role("button", name="修改来源", exact=True).press("Enter")
                reopened = (
                    page.get_by_role("list", name="建议文件顺序", exact=True)
                    .get_by_role("button")
                    .nth(reviewed[0] - 1)
                )
                if reopened.get_attribute("aria-pressed") != "true" or not reopened.evaluate(
                    "s => s === document.activeElement"
                ):
                    raise RuntimeError("source_shortcut_did_not_reopen_target")
                if editor.input_value() != goal or posts != [endpoint]:
                    raise RuntimeError("unexpected_editor_action")
                assign.click()
            if inspection:
                page.get_by_role("checkbox", name="让 Echo 识别窗口分工", exact=True).check()
                page.get_by_label("允许检查的窗口", exact=True).fill("\n".join(inspection))
                _pictures(page, evidence, "inspect")
            else:
                for ext, title in windows.items():
                    page.get_by_label(ext + " 窗口标题", exact=True).fill(title)
            if table_dialogs and checks is None:
                # Goal-only challenge. The reviewer applies the same two columns
                # to all derived files. A separate checker verifies every edge.
                checks = {
                    step["file"]: ("ID", "Amount") for step in plan["steps"] if step["requires"]
                }
            if checks:
                _select_columns(page, checks, evidence, table_dialogs=table_dialogs)
            if review_after or import_after:
                _review_points(
                    page,
                    review_after,
                    len(plan["steps"]),
                    evidence,
                    import_after=import_after,
                    restart=restart_review,
                )
            preview = page.get_by_label("桌面任务原文").text_content() or ""
            page.get_by_role("button", name="核对任务", exact=True).click()
            apply = page.get_by_role("button", name="替换输入框原文", exact=True)
            apply.or_(page.get_by_role("alert")).first.wait_for()
            if (
                not apply.is_visible()
                or posts != [endpoint, _ROUTE]
                or editor.input_value() != goal
                or page.evaluate("()=>window.receipts.length")
                or replies.get(_ROUTE, {}).get("goal") != preview
                or replies.get(_ROUTE, {}).get("desktop_pause_after", []) != list(review_after)
                or replies.get(_ROUTE, {}).get("desktop_import_after", 0) != import_after
                or replies.get(_ROUTE, {}).get("desktop_encrypted_review", False)
                is not restart_review
                or replies.get(_ROUTE, {}).get("desktop_inspection_windows", []) != list(inspection)
            ):
                raise RuntimeError("invalid_desktop_review")
            _pictures(page, evidence, "windows")
            apply.click()
        else:
            page.get_by_test_id("chat-plan-web-research").click()
            if page.get_by_label("调研目标", exact=True).input_value() != goal or posts:
                raise RuntimeError("unexpected_research_goal")
            if infer_purpose:
                page.get_by_role("checkbox", name="让 Echo 选指标", exact=True).check()
                if posts:
                    raise RuntimeError("premature_spoken_draft")
            page.get_by_role("button", name="拟定调研计划", exact=True).click()
            select = page.get_by_role("button", name="含 VS Code 校对", exact=True)
            select.or_(page.get_by_role("alert")).first.wait_for(timeout=100000)
            plan = replies.get(endpoint, {})
            if (
                not plan.get("ok")
                or plan.get("executed") is not False
                or not plan.get("can_report")
                or plan.get("task") != expected_query
                or plan.get("inferred_purpose", False) is not infer_purpose
                or editor.input_value() != goal
                or posts != [endpoint]
            ):
                raise RuntimeError("unverified_research_draft")
            if plan.get("scope") == "table_rows":
                from runtime.execution.suckers.research_contract import (
                    requirements,
                    site_table_request,
                )
                from runtime.execution.suckers.research_rows import literal_rows

                url, query = expected_query.split(" ", 1)
                captured = site_table_request(query)
                steps = page.get_by_role("list", name="拟定步骤", exact=True).inner_text()
                read = literal_rows(query)
                if not read or not read.site or read.other != plan.get("other_heading", ""):
                    raise RuntimeError("unverified_table_heading")
                scope = "在同一网站跨目录" if read.across_sections else "在入口目录内"
                requested = (
                    f"同时含「{read.heading}」和「{read.other}」两列"
                    if read.other
                    else f"含「{read.heading}」列"
                )
                if not (
                    plan.get("area") == "site"
                    and plan.get("order") == "first"
                    and plan.get("hosts") == [urlsplit(url).hostname]
                    and captured == ("column", plan.get("heading"))
                    and requirements(query).get("per_topic") == plan.get("count")
                    and plan.get("across_sections", False) is read.across_sections
                    and f"{scope}找{requested}的表格" in steps
                    and f"按网页原顺序取前 {plan['count']} 行，保留全部列和来源" in steps
                    and not any(word in steps for word in ("从高到低", "从低到高", "排名"))
                ):
                    raise RuntimeError("unverified_table_rows")
            if plan.get("area") == "pair":
                urls = expected_query.split(" ", 2)[:2]
                names = [urlsplit(url).hostname for url in urls]
                steps = page.get_by_role("list", name="拟定步骤", exact=True).inner_text()
                if (
                    plan.get("hosts") != names
                    or len(set(names)) != 2
                    or not all(
                        f"{side} · {name}" in steps for side, name in zip("AB", names, strict=True)
                    )
                    or not all(label in steps for label in plan.get("sections", ()))
                    or f"分别选出 {plan.get('count')} 项" not in steps
                    or plan["objective"] not in steps
                    or plan["measure"] not in steps
                ):
                    raise RuntimeError("unverified_comparison_summary")
            if plan.get("area") == "cards":
                steps = page.get_by_role("list", name="拟定步骤", exact=True).inner_text()
                if (
                    plan.get("scope") != "shortlist"
                    or plan.get("hosts") != [urlsplit(expected_query.split(" ", 1)[0]).hostname]
                    or f"只从本页已显示的卡片中挑选 {plan.get('count')} 项" not in steps
                    or "不会打开卡片、翻页或加载更多" not in steps
                    or plan["objective"] not in steps
                    or plan["measure"] not in steps
                ):
                    raise RuntimeError("unverified_card_summary")
            criteria = ""
            if plan.get("bounds") and plan.get("scope") == "shortlist":
                labels = {"=": "等于", ">": "大于", "<": "小于", ">=": "不低于", "<=": "不高于"}
                steps = page.get_by_role("list", name="拟定步骤", exact=True).inner_text()
                rules = plan["bounds"]
                criteria = "且".join(
                    f"「{field}」{labels[op]}「{value}」" for field, op, value in rules
                )
                shown = " 且 ".join(
                    f"{field}为“{value}”" if op == "=" else f"{field} {op} {value}"
                    for field, op, value in rules
                )
                if (
                    not 1 <= len(rules) <= 2
                    or f"只保留{shown}的记录。" not in steps
                    or plan["measure"] not in steps
                    or plan["objective"] not in steps
                ):
                    raise RuntimeError("unverified_shortlist_filters")
            scope = plan.get("section")
            if (
                scope
                and plan.get("scope") == "shortlist"
                and (
                    plan.get("area") != "page"
                    or f"「{scope}」"
                    not in page.get_by_role("list", name="拟定步骤", exact=True).inner_text()
                )
            ):
                raise RuntimeError("unverified_section_label")
            if plan.get("detail_fields"):
                labels = (
                    page.get_by_role("list", name="待核对字段", exact=True)
                    .get_by_role("listitem")
                    .all_inner_texts()
                )
                if labels != plan["detail_fields"]:
                    raise RuntimeError("unverified_field_labels")
            select.click()
            page.get_by_label("新文件夹", exact=True).fill(folder)
            submit = page.get_by_role("button", name="替换输入框原文", exact=True)
            preview = (
                expected_query
                + " 用 WPS 生成表格、简报、PDF 和 PPTX 演示文稿，放进新建的「"
                + folder
                + "」文件夹。生成 Markdown 核对清单，并用 VS Code 预览核对。"
            )
            ask = page.get_by_role("checkbox", name="确认后再生成文件", exact=True)
            if not ask.is_visible() or ask.is_checked():
                raise RuntimeError("unexpected_default_review")
            if confirm_data:
                from runtime.execution.misc.report_review_intent import REVIEW_ZH

                ask.check()
                preview += REVIEW_ZH
            if (
                not submit.is_enabled()
                or page.evaluate("()=>window.receipts.length")
                or page.get_by_text(preview, exact=True).count() != 1
                or editor.input_value() != goal
                or posts != [endpoint]
            ):
                raise RuntimeError("unexpected_composer_preview")
            if confirm_data:
                submit.scroll_into_view_if_needed()
            _pictures(page, evidence, "research")
            # Independent route preflight. The composer itself is offline and
            # must not send anything beyond its single draft request.
            route_reply = api.post(_ROUTE, json={"goal": preview})
            decision = route_reply.json()
            metric = decision.get("metric_request", {})
            if (
                route_reply.status_code != 200
                or decision.get("preferred_tools", [])[:1] != ["browser_office_report"]
                or (
                    plan.get("scope") == "shortlist"
                    and decision.get("shortlist")
                    != {
                        "purpose": plan["objective"],
                        "area": plan["area"],
                        "count": plan["count"],
                        "entity": plan["entity"],
                        **({"section": scope} if scope else {}),
                        **({"criteria": criteria} if criteria else {}),
                        **({"explore_sites": True} if plan.get("explore_sites") else {}),
                        **({"peer_lookup": True} if plan.get("peer_lookup") else {}),
                        **(
                            {
                                "hosts": plan["hosts"],
                                "sections": plan["sections"],
                                "rank_gap": plan["rank_gap"],
                            }
                            if plan["area"] == "pair"
                            else {}
                        ),
                    }
                )
                or (plan.get("bounds") and not criteria and not metric.get("criteria"))
                or (
                    plan.get("scope") == "numbers"
                    and decision.get("reading_list")
                    != {"topics": plan["topics"], "sections": 0, "numbers": True}
                )
                or (
                    plan.get("scope") == "study"
                    and decision.get("reading_list")
                    != {
                        "topics": [plan["objective"]],
                        "sections": int(bool(plan.get("focus_section"))),
                        "steps": plan["count"],
                    }
                )
                or (
                    plan.get("detail_fields")
                    and any(
                        metric.get(k) != plan.get(k)
                        for k in (
                            "detail_fields",
                            "scope",
                            "pages",
                            "count",
                            "order",
                            "entity",
                            "measure",
                        )
                    )
                )
            ):
                raise RuntimeError("unverified_research_route")
            replies[_ROUTE] = decision
            submit.click()
        if editor.input_value() != preview or page.evaluate("()=>window.receipts.length"):
            raise RuntimeError("unexpected_composer_text")
        page.get_by_test_id("chat-send-button").click()
        page.wait_for_function("()=>window.receipts.length===1")
        payload = page.evaluate("()=>window.receipts[0]")
        if (
            payload.get("text") != preview
            or any(v for k, v in payload.items() if k != "text")
            or posts != ([endpoint, _ROUTE] if windows is not None else [endpoint])
        ):
            raise RuntimeError("unexpected_composer_delivery")
        return {
            "input": expected,
            "draft": plan,
            "route": replies[_ROUTE],
            "submitted_payload": payload,
            **(
                {"source_review": {"step": source_step, "question": replies[endpoint]}}
                if source_step
                else {}
            ),
            "template_sha256": _sha(preview),
            "ui_sha256": {k: _sha(v) for k, v in assets.items()},
            "confirmed_unsent_draft": True,
        }
