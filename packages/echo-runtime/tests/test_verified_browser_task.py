"""Full executor and final-message checks. Browser traffic is fixture-only."""

from __future__ import annotations

import json
from types import SimpleNamespace

import pytest

from runtime.core.cerebrum.capability_router import activate_capabilities
from runtime.execution.misc.computer_evidence import verified_browser_evidence
from runtime.execution.misc.desktop_intent import recommend_execution_tier
from runtime.execution.skill_catalog import skill_group
from runtime.execution.suckers import browser_session_worker, browser_skills, browser_verified_task
from runtime.execution.suckers.registry import SkillRegistry
from runtime.execution.tool_engine.tool_protocol import normalize_tool_result
from runtime.platform.models import ParsedIntent
from runtime.platform.process.session import Session, session_scope
from runtime.safety.approval.approval_gate import is_dangerous_tool
from runtime.safety.approval.cancellation import CancellationSource, scoped_cancellation
from runtime.safety.auth.url_guard import URLVerdict
from runtime.sensing.gateway.tool_bridge import stream_agentic_fallback
from runtime.sensing.model_router.models import ToolCall
from tests.conftest import requires_chromium
from tests.test_tool_bridge_parallel import _agent, _make_stack, _RouterEmitting

_URL = "https://echo.test/fixture"
_CLICK = {"action": "click", "role": "button", "name": "提交"}
_EXPECTED = {"kind": "text", "selector": "#status", "equals": "成功"}
_ARGS = {"url": _URL, "steps": [_CLICK], "expected": _EXPECTED, "timeout_ms": 500}


@pytest.mark.parametrize(
    ("goal", "tier"),
    [
        ("在浏览器里把本月订单导出为 CSV", "browser_cdp"),
        ("在 Excel 中保存为 JSON", "uia_structured"),
        ("Run pytest for the browser UI", "cli_api"),
        ("Click a tiny unlabeled icon on the web canvas", "vision_zoom_gui"),
    ],
)
def test_surface_wins_over_format(goal, tier):
    plan = recommend_execution_tier(goal)
    assert plan["tier"] == plan["fallback_order"][0] == tier


def test_real_activation_obeys_catalog_registry_and_surface():
    assert skill_group("browser_verified_task") == "browser"
    assert is_dangerous_tool("browser_verified_task")
    goal = "在浏览器打开 https://echo.test/fixture 导出 CSV"
    assert activate_capabilities(goal).priority_skills[0] == "browser_verified_task"
    assert (
        activate_capabilities("当前浏览器标签页导出 CSV").priority_skills[0] == "live_browser_state"
    )
    registry = SimpleNamespace(has=lambda tool: tool == "browser_state", is_enabled=lambda _: True)
    assert (
        "browser_verified_task"
        not in activate_capabilities(goal, registry=registry).priority_skills
    )


@pytest.mark.parametrize(
    ("goal", "context", "first"),
    [
        ("当前标签页导出 CSV", {}, "live_browser_state"),
        ("在Chrome中下载 https://echo.test/ 的报表", {}, "live_browser_state"),
        ("@Chrome 打开 https://echo.test/ 保存", {}, "browser_state"),
        (
            "在浏览器填写 https://echo.test/",
            {"metadata": {"browser_surface": "browser"}},
            "live_browser_state",
        ),
        ("在浏览器里导出 http://127.0.0.1:13000/ 订单", {}, "browser_state"),
        (
            "在浏览器里保存 http://localhost:13000/",
            {"browser_regression_enabled": True},
            "browser_navigate",
        ),
        ("用Excel导出CSV", {}, "computer_observe"),
    ],
)
def test_surface_and_existing_session_are_preserved(goal, context, first):
    available = activate_capabilities(goal, user_context=context).priority_skills
    assert available[0] == first
    assert "browser_verified_task" not in available


def test_url_and_form_goal_activate_real_tool_without_magic_words():
    assert (
        activate_capabilities("在 https://echo.test/ 填写表单").priority_skills[0]
        == "browser_verified_task"
    )
    assert "computer_use_loop" not in activate_capabilities("Excel 函数是什么").priority_skills
    assert (
        "browser_verified_task"
        not in activate_capabilities("概括 https://echo.test/ 内容").priority_skills
    )


def test_actual_model_tool_catalog_describes_outcomes_and_filters_pinned_surfaces():
    from runtime.execution.suckers.computer_use_loop import (
        MockVisionPlanner,
        register_computer_use_loop,
    )
    from runtime.execution.tool_spec_builder import build_anthropic_tool_specs

    registry = SkillRegistry()
    browser_skills.register_browser_skills(registry, verify_tests=False)
    register_computer_use_loop(registry, MockVisionPlanner([]))
    specs = {
        item.name: item.input_schema
        for item in build_anthropic_tool_specs(registry, goal="在 https://echo.test/ 填写表单")
    }
    schema = specs["browser_verified_task"]
    assert set(schema["required"]) == {"url", "expected"}
    assert "sandbox_dir" not in schema["properties"]
    assert schema["properties"]["steps"]["items"]["required"] == ["action"]
    assert schema["properties"]["form"]["properties"]["fields"]["maxProperties"] == 7
    assert "sha256" in schema["properties"]["expected"]["properties"]
    desktop = {
        item.name: item.input_schema
        for item in build_anthropic_tool_specs(registry, goal="在Excel中导出CSV")
    }["computer_use_loop"]
    assert desktop["required"] == ["goal"] and "sandbox_dir" not in desktop["properties"]
    assert "automation_id" in desktop["properties"]["expected"]["properties"]
    for goal in ("@Chrome 访问 https://echo.test/ 保存", "当前标签页导出 CSV"):
        assert "browser_verified_task" not in {
            s.name for s in build_anthropic_tool_specs(registry, goal=goal)
        }


def test_unverified_result_is_failure_even_if_a_handler_claims_success():
    for tool in ("browser_verified_task", "computer_use_loop"):
        result = normalize_tool_result(
            ToolCall(id="c", name=tool, input={}),
            {"ok": True, "status": "success", "verification": {"verified": False}},
        )
        assert result.is_error


def test_verified_evidence_requires_full_execution_and_actual_receipt():
    success = {
        "ok": True,
        "status": "success",
        "executed": 1,
        "verification": {
            "kind": "dom",
            "code": "dom_verified",
            "verified": True,
            "details": {"property": "text"},
        },
    }
    assert verified_browser_evidence(_ARGS, {}) == set()
    assert verified_browser_evidence(_ARGS, {"executed": 1, "status": "success"}) == set()
    assert verified_browser_evidence(_ARGS, {**success, "executed": 0}) == set()
    assert verified_browser_evidence(_ARGS, json.dumps(success)) == {
        "click",
        "submit",
        "confirmation",
        "verify",
    }


@pytest.mark.parametrize(
    "args",
    [
        {"url": "file:///tmp/blocked"},
        {"url": "http://127.0.0.1:12/"},
        {"steps": [_CLICK, {"action": "execute", "text": "arbitrary"}]},
        {"steps": [_CLICK] * 9},
        {"expected": {"kind": "file", "path": "../escape.csv"}},
        {"expected": {"kind": "file", "path": "run.exe"}},
        {"expected": {"kind": "text", "selector": "#status", "equals": ""}},
        {"expected": None},
        {"timeout_ms": 0},
    ],
)
def test_invalid_input_never_launches_browser(tmp_path, monkeypatch, args):
    pytest.importorskip("playwright")
    launched = []
    monkeypatch.setattr(browser_verified_task, "_launch", lambda _: launched.append(True))
    result = browser_verified_task.make_verified_browser_skill().handler(
        **{**_ARGS, "sandbox_dir": str(tmp_path), **args}
    )
    assert result["status"] == "error" and not result["ok"]
    assert launched == []


def test_revocation_prevents_launch_and_survives_new_activation(monkeypatch, tmp_path):
    pytest.importorskip("playwright")
    launched = []
    monkeypatch.setattr(browser_verified_task, "_launch", lambda _: launched.append(True))
    source = CancellationSource()
    source.cancel()
    with scoped_cancellation(source.token):
        r = browser_verified_task.make_verified_browser_skill().handler(**_ARGS)
    assert r["status"] == "cancelled" and not launched


def test_runtime_error_after_side_effect_is_never_replayed(monkeypatch):
    class Worker:
        def submit(self, fn):
            return fn(object())

    pool = SimpleNamespace(get_or_create=lambda _: Worker())
    monkeypatch.setattr(browser_skills, "PLAYWRIGHT_AVAILABLE", True)
    monkeypatch.setattr(browser_session_worker, "get_browser_session_pool", lambda: pool)
    attempts = []

    def click(page):
        attempts.append(page)
        raise RuntimeError("connection lost after submit")

    with session_scope(Session(actor="test", thread_id="test-lost-reply")):
        result = browser_skills._with_page(None, click)
    assert "error" in result and len(attempts) == 1


def test_closed_worker_before_enqueue_is_safe_to_replace(monkeypatch):
    class Worker:
        closed = True

        def submit(self, fn):
            if self.closed:
                self.closed = False
                raise browser_session_worker.BrowserSessionClosed()
            return fn(object())

    worker = Worker()
    monkeypatch.setattr(browser_skills, "PLAYWRIGHT_AVAILABLE", True)
    monkeypatch.setattr(
        browser_session_worker,
        "get_browser_session_pool",
        lambda: SimpleNamespace(get_or_create=lambda _: worker),
    )
    with session_scope(Session(actor="test", thread_id="test-closed")):
        result = browser_skills._with_page(None, lambda page: {"ok": True})
    assert result["ok"] is True


def _offline_form(monkeypatch, *, succeed=True, markup=None):
    requires_chromium()
    from playwright.sync_api import Page

    goto = Page.goto
    clicks = []

    def offline(page, url, **kw):
        assert url == _URL
        page.context.set_offline(True)
        page.on("console", lambda msg: clicks.append(msg.text) if msg.text == "submitted" else None)
        html = (
            markup
            or """<!doctype html><meta charset=utf-8>
        <button onclick="console.log('submitted'); document.querySelector('#status').textContent='RESULT'">提交</button>
        <output id=status>待处理</output>""".replace("RESULT", "成功" if succeed else "失败")
        )
        page.route(
            url, lambda route: route.fulfill(content_type="text/html; charset=utf-8", body=html)
        )
        return goto(page, url, **kw)

    monkeypatch.setattr(Page, "goto", offline)
    monkeypatch.setattr(
        browser_verified_task, "check_url", lambda url: URLVerdict(url == _URL, url)
    )
    return clicks


def test_registered_browser_skill_with_real_isolated_page(tmp_path, monkeypatch):
    clicks = _offline_form(monkeypatch, succeed=True)
    registry = SkillRegistry()
    browser_skills.register_browser_skills(registry, verify_tests=False)
    skill = registry.get("browser_verified_task")
    r = skill.handler(**_ARGS, sandbox_dir=str(tmp_path))
    assert r["ok"] and r["verification"]["code"] == "dom_verified"
    assert clicks == ["submitted"]
    assert not list(tmp_path.iterdir())


def test_real_failed_submit_stops_same_batch_and_final_success_claim(tmp_path, monkeypatch):
    clicks = _offline_form(monkeypatch, succeed=False)
    # A different locator for the same physical action defeats text-only dedup.
    calls = [
        ToolCall(id="b0", name="browser_verified_task", input=_ARGS),
        ToolCall(
            id="b1",
            name="browser_verified_task",
            input={**_ARGS, "steps": [{"action": "click", "selector": "button"}]},
        ),
    ]
    router = _RouterEmitting(calls)
    stack = _make_stack(router)
    registry = stack.executor.registry
    browser_skills.register_browser_skills(registry, verify_tests=False)
    goal = "在浏览器中提交表单"
    intent = ParsedIntent(
        raw=goal,
        normalized_goal=goal,
        intent_type="task",
        user_context={
            "conversation_id": "offline-form",
            "metadata": {"workspace_path": str(tmp_path)},
        },
    )
    events = list(stream_agentic_fallback(stack, intent, _agent()))
    ends = [payload for kind, payload, _ in events if kind == "tool_end"]
    assert len(ends) == 2 and all(end["is_error"] for end in ends), ends
    assert clicks == ["submitted"], ends
    assert router.calls == 1
    stats = next(payload for kind, payload, _ in events if kind == "stats")
    assert stats["disposition"] == "failed" and stats["automation_status"] == "verification_failed"
    assert "无法独立确认" in events[-1][2]


def test_verified_submit_is_not_repeated_under_an_alias_in_same_turn(tmp_path, monkeypatch):
    clicks = _offline_form(monkeypatch)
    router = _RouterEmitting(
        [
            ToolCall(id="ok1", name="browser_verified_task", input=_ARGS),
            ToolCall(
                id="ok2",
                name="browser_verified_task",
                input={**_ARGS, "steps": [{"action": "click", "selector": "button"}]},
            ),
        ]
    )
    stack = _make_stack(router)
    browser_skills.register_browser_skills(stack.executor.registry, verify_tests=False)
    goal = "在浏览器中提交一次表单"
    intent = ParsedIntent(
        raw=goal,
        normalized_goal=goal,
        intent_type="task",
        user_context={
            "conversation_id": "offline-once",
            "metadata": {"workspace_path": str(tmp_path)},
        },
    )
    events = list(stream_agentic_fallback(stack, intent, _agent()))
    ends = [payload for kind, payload, _ in events if kind == "tool_end"]
    assert clicks == ["submitted"]
    assert (
        len(ends) == 2
        and not ends[0]["is_error"]
        and "duplicate operation skipped" in ends[1]["output"]
    )


def test_desktop_proof_survives_large_history_and_does_not_replay_input():
    from runtime.execution.misc.computer_evidence import automation_stop

    receipt = {
        "status": "max_iterations",
        "actions_taken": [{"action": "type", "text": "PRIVATE" * 10000}],
        "verification": {"kind": "none", "verified": False},
    }
    result = normalize_tool_result(
        ToolCall(id="proof", name="computer_use_loop", input={}), receipt, max_chars=1024
    )
    assert result.is_error and "PRIVATE" not in result.rendered
    assert json.loads(result.rendered)["recorded_steps"] == 1
    assert automation_stop("computer_use_loop", result.rendered) == (
        "unverified",
        "incomplete_after_input",
    )
    assert automation_stop("computer_use_loop", {"ok": True, "status": "success"}) == (
        "unverified",
        "missing_execution_proof",
    )


_FORM = {"fields": {"代号": "Demo", "地区": "华东", "复核": False}, "submit": "提交"}
_FORM_PAGE = """<!doctype html><meta charset=utf-8>
<label>复核<input id=box type=checkbox checked></label>
<label>地区<select><option value=A>华南</option><option value=B>华东</option></select></label>
<label>代号<input id=code></label><button onclick="console.log('submitted');document.querySelector('#status').textContent='成功'">提交</button>
<output id=status>待处理</output>
<script>const box=document.querySelector('#box'), code=document.querySelector('#code');</script>"""


@pytest.mark.parametrize(
    ("script", "status", "reason", "submissions"),
    [
        ("", "success", "", 1),
        ("box.onchange=()=>code.value=''", "verification_failed", "form_changed_before_submit", 0),
        (
            "box.onchange=()=>document.querySelector('#status').textContent='成功'",
            "unverified",
            "preexisting_state",
            0,
        ),
        (
            "document.querySelector('select').add(new Option('华东','C'))",
            "needs_user_takeover",
            "ambiguous_target",
            0,
        ),
        ("code.type='password'", "needs_user_takeover", "manual_input_required", 0),
        ("alert('please confirm')", "needs_user_takeover", "dialog_or_new_tab", 0),
    ],
)
def test_form_adapts_to_native_control_and_prechecks_state(
    tmp_path, monkeypatch, script, status, reason, submissions
):
    clicks = _offline_form(monkeypatch, markup=_FORM_PAGE + "<script>" + script + "</script>")
    args = {"url": _URL, "form": _FORM, "expected": _EXPECTED, "timeout_ms": 1200}
    res = browser_verified_task.make_verified_browser_skill().handler(
        **args, sandbox_dir=str(tmp_path)
    )
    assert (res["status"], res["reason"], len(clicks)) == (status, reason, submissions), res
    if status == "success":
        assert res["operations"] == ["fill", "select", "check", "click"]
        assert verified_browser_evidence(args, res) == {
            "verify",
            "type",
            "select",
            "click",
            "submit",
            "confirmation",
        }
        assert not verified_browser_evidence(
            args, {**res, "verification": {**res["verification"], "details": None}}
        )
    else:
        assert not verified_browser_evidence(args, res)
    assert "Demo" not in json.dumps(res)


def test_one_contract_cannot_repeat_same_button_after_uncertain_click(tmp_path, monkeypatch):
    clicks = _offline_form(monkeypatch, succeed=False)
    res = browser_verified_task.make_verified_browser_skill().handler(
        **{**_ARGS, "steps": [_CLICK, {"action": "click", "selector": "button"}]},
        sandbox_dir=str(tmp_path),
    )
    assert clicks == ["submitted"] and res["reason"] == "repeat_click_blocked"


@pytest.mark.parametrize(
    "args",
    [
        {"form": {**_FORM, "fields": {"代号": "A", "代号 ": "B"}}},
        {"form": {**_FORM, "fields": {"代号": None}}},
        {"form": {**_FORM, "fields": {"代号": 1}}},
        {"form": {**_FORM, "submit": ""}},
        {"form": _FORM, "steps": [_CLICK]},
        {"form": _FORM, "expected": {"kind": "value", "label": "代号", "equals": "Demo"}},
    ],
)
def test_bad_form_contract_never_launches(monkeypatch, args):
    launched = []
    monkeypatch.setattr(browser_verified_task, "_launch", lambda _: launched.append(1))
    r = browser_verified_task.make_verified_browser_skill().handler(
        **{"url": _URL, "expected": _EXPECTED, **args}
    )
    assert r["status"] == "error" and not launched


def test_wrapped_select_populates_between_lookup_and_actionability_check(tmp_path, monkeypatch):
    """The label text changes exactly after count() but before is_enabled()."""
    clicks = _offline_form(
        monkeypatch,
        markup=_FORM_PAGE + "<script>document.querySelector('select').replaceChildren()</script>",
    )
    from playwright.sync_api import Locator

    original = Locator.is_enabled
    arrivals: list[bool] = []

    def enabled(locator, **kwargs):
        select = locator.page.locator("select")
        if not arrivals and select.and_(locator).count():
            arrivals.append(True)
            # Deterministically deliver the fixture's asynchronous options.
            select.evaluate("el => el.add(new Option('华东','B'))")
        return original(locator, **kwargs)

    monkeypatch.setattr(Locator, "is_enabled", enabled)
    result = browser_verified_task.make_verified_browser_skill().handler(
        url=_URL, form=_FORM, expected=_EXPECTED, sandbox_dir=str(tmp_path)
    )
    assert arrivals == [True] and clicks == ["submitted"]
    assert result["ok"] and result["operations"] == ["fill", "select", "check", "click"]


@pytest.mark.parametrize(
    ("reset", "order"),
    [
        ("document.querySelector('select').onchange=()=>code.value=''", ("fill", "select")),
        ("box.onchange=()=>document.querySelector('select').value='A'", ("select", "check")),
        ("code.oninput=()=>box.checked=false", ("check", "fill")),
    ],
)
def test_explicit_steps_recheck_earlier_fields_before_click(tmp_path, monkeypatch, reset, order):
    fields = {
        "check": {"action": "check", "label": "复核"},
        "fill": {"action": "fill", "label": "代号", "text": "Demo"},
        "select": {"action": "select", "label": "地区", "text": "B"},
    }
    steps = [fields[order[0]], fields[order[1]], _CLICK]
    clicks = _offline_form(
        monkeypatch, markup=_FORM_PAGE + f"<script>box.checked=false;{reset}</script>"
    )
    result = browser_verified_task.make_verified_browser_skill().handler(
        **{**_ARGS, "steps": steps}, sandbox_dir=str(tmp_path)
    )
    assert clicks == []
    assert result["status"] == "verification_failed"
    assert result["reason"] == "form_changed_before_submit"


def test_explicit_steps_recheck_only_current_page_of_a_wizard(tmp_path, monkeypatch):
    markup = """<!doctype html><meta charset=utf-8>
    <section id=first>
        <label>代号<input id=code></label>
        <button onclick="if (document.querySelector('#code').value==='Demo') {
            document.querySelector('#first').remove();
            document.querySelector('#second').hidden=false
        }">下一步</button>
    </section>
    <section id=second hidden>
        <label>复核<input type=checkbox id=review></label>
        <button onclick="if(document.querySelector('#review').checked) {
            console.log('submitted');document.querySelector('#status').textContent='成功'
        }">提交</button>
    </section>
    <output id=status>待处理</output>"""
    clicks = _offline_form(monkeypatch, markup=markup)
    steps = [
        {"action": "fill", "label": "代号", "text": "Demo"},
        {"action": "click", "role": "button", "name": "下一步"},
        {"action": "check", "label": "复核"},
        _CLICK,
    ]
    result = browser_verified_task.make_verified_browser_skill().handler(
        **{**_ARGS, "steps": steps, "timeout_ms": 1200}, sandbox_dir=str(tmp_path)
    )
    assert clicks == ["submitted"]
    assert result["ok"] and result["operations"] == ["fill", "click", "check", "click"]


def test_click_keeps_name_constraint_if_selector_reused_while_waiting(tmp_path, monkeypatch):
    clicks = _offline_form(monkeypatch)
    from playwright.sync_api import Locator

    original = Locator.click

    def click(locator, **kwargs):
        result = original(locator, **kwargs)
        if kwargs.get("trial"):
            locator.evaluate("button => button.textContent = '另一个操作'")
        return result

    monkeypatch.setattr(Locator, "click", click)
    result = browser_verified_task.make_verified_browser_skill().handler(
        **{**_ARGS, "steps": [{**_CLICK, "selector": "button"}]}, sandbox_dir=str(tmp_path)
    )
    assert clicks == []
    assert result["status"] == "needs_user_takeover"
