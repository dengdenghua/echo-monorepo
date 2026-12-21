"""ASGI protocol, reconnect, turn log, tool-start and user-facing answer checks."""

from __future__ import annotations

import os
from contextlib import nullcontext
from types import SimpleNamespace

import pytest

from runtime.evals._computer_chat import isolated_home
from runtime.evals._computer_host import execute_turn
from runtime.execution.suckers import research_skills
from runtime.execution.suckers.browser_research import PageProof
from runtime.execution.suckers.browser_research_model import ResearchPlanner
from runtime.execution.suckers.research_contract import Inquiry, table_row
from runtime.platform.models.llm import ModelResponse, ModelStreamEvent, ToolCall
from runtime.safety.approval.cancellation import CancellationSource
from runtime.sensing.gateway.realtime_turn_routing import looks_like_contextual_tool_followup

_URL = "https://demo.test/table/"
_TASK = "取本页第一张表的前 2 行，保留全部列。"


@pytest.mark.parametrize("trigger", ["继续", "继续执行上次的调研。", "Resume the last research"])
def test_stop_without_assistant_response_is_still_contextual(trigger):
    first: dict[str, object] = {"role": "user", "content": _URL + " " + _TASK}
    assert looks_like_contextual_tool_followup(trigger, [first])
    assert looks_like_contextual_tool_followup(
        trigger, [first, {"role": "user", "content": trigger}]
    )
    unrelated: tuple[list[dict[str, object]], ...] = (
        [],
        [{"role": "assistant", "content": first["content"]}],
        [first, {"role": "user", "content": "写首短诗"}],
    )
    for wrong in unrelated:
        assert not looks_like_contextual_tool_followup("继续", wrong)
    assert not looks_like_contextual_tool_followup("你好", [first])


@pytest.mark.parametrize(
    ("profile", "slow_cleanup", "browser"),
    [
        ("legacy", False, ""),
        ("legacy", True, ""),
        ("eve", False, ""),
        ("project", False, ""),
        ("project", False, "ai"),
        ("eve", False, "os"),
    ],
)
def test_actual_gateway_interrupt_reconnect_and_resume_without_injected_history(
    tmp_path, monkeypatch, profile, slow_cleanup, caplog, browser
):
    pytest.importorskip("fastapi")
    from runtime.evals._computer_browser_client import browser_client
    from runtime.evals._computer_client import client_profile
    from runtime.execution import all_skills
    from runtime.execution.suckers.research_intent import host_task
    from runtime.execution.suckers.research_progress import office_cleanup_marker
    from runtime.platform.process.session import current_session

    if browser and os.getenv("ECHO_TEST_COMPUTER_CLIENT") != "1":
        pytest.skip("opt-in shared client integration requires Node and Chromium")
    trigger = CancellationSource()
    calls = []
    proposals: list[dict[str, str]] = []

    def navigate(page, home, goal, planner, state, log):
        task = host_task()
        session = current_session()
        assert task is not None and session is not None
        assert task.actor_id == session.actor == "research-trial"
        assert session.thread_id == task.thread_id == "native"
        assert goal == _TASK and home == _URL
        calls.append((task.goal, len(state.sections)))
        if not state.sections:
            state.plan = Inquiry(("本页",), 2, "text", "first", table_only=True, table_mode="entry")
            rows = [
                table_row("本页", ["数据", "数量"], [name, value], home)
                for name, value in (("Alpha", "007"), ("Beta", "36%"))
            ]
            state.sections = [rows]
            state.proofs = [[PageProof(home, "digest", "")]]
            log.add("collect", topic_index=1, records=2)
            active = office_cleanup_marker()
            assert active is not None and not active.is_set()
            if slow_cleanup:
                active.set()
            try:
                trigger.cancel(reason="simulated stop button")
                if slow_cleanup:
                    # Simulate cooperative COM cleanup exceeding the usual
                    # 750 ms grace period, without opening an application.
                    import time

                    time.sleep(1.05)
            finally:
                active.clear()
            log.gate()
            pytest.fail("The gateway never interrupted the real worker")
        log.add("revalidate_checkpoint", page=1)
        return state.rows()

    class Model:
        capabilities = SimpleNamespace(supports_tool_use=True)

        def call_stream(self, request):
            tools = {t.name: t for t in request.tools}
            spec = tools["browser_research"]
            followup = len(proposals) == 1
            args = {"url": _URL, "goal": _TASK, "public_update": "我会核对当前表格。"}
            if followup:
                assert spec.description.startswith("Resume the interrupted task.")
                assert spec.input_schema["properties"]["resume"]["enum"] == ["last"]
                assert "browser_state" not in tools and "resume" in spec.input_schema["required"]
                assert request.messages[-1].content == "继续"
                assert "goal" not in spec.input_schema["properties"]
                assert "goal" not in spec.input_schema["required"]
                del args["goal"]
                args["resume"] = "last"
            else:
                assert "resume" not in spec.input_schema["properties"]
            proposals.append(args)
            call = ToolCall(id="read-" + str(len(proposals)), name=spec.name, input=args)
            yield ModelStreamEvent(type="tool_use", tool_call=call)
            yield ModelStreamEvent(type="done", final=ModelResponse(text=""))

    monkeypatch.setenv("ECHO_NATIVE_TOOL_LOOP", "1")
    monkeypatch.setattr(all_skills, "register_all", lambda *args, **kwargs: None)
    monkeypatch.setattr(
        research_skills, "start_url", lambda u: _URL if u == _URL else pytest.fail()
    )
    monkeypatch.setattr(research_skills, "public_page", lambda *a: nullcontext(None))
    monkeypatch.setattr(research_skills, "navigate", navigate)
    with isolated_home(), client_profile(profile), browser_client(browser):
        answer, audit = execute_turn(
            ResearchPlanner(Model(), "unit-model"),
            root=tmp_path,
            url=_URL,
            goal=_TASK,
            websocket=True,
            cancel=trigger,
            reviewed_task=f"{_URL} {_TASK}",
        )
    assert answer["ok"] and audit["interruption"]["passed"], audit
    first = audit["interruption"]["first_turn"]
    assert first["client"] == audit["client"] == profile
    if browser:
        for turn in (first, audit):
            assert turn["browser_client"] == browser
            assert turn["transport"] == "loopback" and turn["verified_user_item"]
            assert turn["browser_version"] and len(turn["client_sha256"]) == 64
        assert first["client_sha256"] == audit["client_sha256"]
    else:
        assert "browser_client" not in first and "browser_client" not in audit
    assert (
        first["sandbox_network_access"] == audit["sandbox_network_access"] == (profile == "legacy")
    )
    assert first["interrupt_sent"] and first["interrupt_ack"] and first["interrupt_observed"]
    assert first["turn_observed"] and first["answer_items"] == 0
    assert first["turn_status"] in ("cancelled", "interrupted")
    assert (
        audit["turn_status"] == "completed" and audit["checkpoint_hint"] and audit["requested_last"]
    )
    assert audit["verified_gateway_receipt"] and audit["stream_checked"] and audit["final_checked"]
    assert audit["answer_items"] == 1 and audit["progress_updates"] > 0
    assert "resume" in audit["live_status"]
    assert calls == [(_URL + " " + _TASK, 0), ("继续", 1)] and len(proposals) == 2
    assert "Alpha" not in str(audit) and "Beta" not in str(audit)
    assert not any(tmp_path.iterdir())
    assert "react producer did not drain" not in caplog.text
    assert office_cleanup_marker() is None


def test_office_cleanup_signal_owned_only_during_writer_lock(monkeypatch, tmp_path):
    import sys
    from threading import Event

    from runtime.execution.suckers import windows_report
    from runtime.execution.suckers.research_contract import ResearchStop, RunLog
    from runtime.execution.suckers.research_progress import (
        office_cleanup_marker,
        watch_office_cleanup,
    )

    active = Event()

    def assert_active(*args):
        assert active.is_set() and windows_report._WRITER.locked()

    def abort(*args):
        assert_active()
        raise ResearchStop("permission_revoked", "cancelled")

    monkeypatch.setattr(windows_report, "require_office", lambda *_: None)
    monkeypatch.setattr(windows_report, "_spreadsheet", abort)
    monkeypatch.setitem(
        sys.modules,
        "pythoncom",
        SimpleNamespace(
            COINIT_APARTMENTTHREADED=1, CoInitializeEx=assert_active, CoUninitialize=assert_active
        ),
    )
    plan = Inquiry(("本页",), 1, "text", "first", table_only=True, table_mode="entry")
    rows = [table_row("本页", ["A"], ["007"], _URL)]
    with watch_office_cleanup(active):
        assert office_cleanup_marker() is active
        with pytest.raises(ResearchStop, match="permission_revoked"):
            windows_report.write_report(
                tmp_path / "report", plan, rows, "wps", RunLog(lambda: False)
            )
        assert not active.is_set() and not windows_report._WRITER.locked()
    assert office_cleanup_marker() is None
    assert not any(tmp_path.iterdir())


def test_research_status_is_public_only_for_safe_spaced_milestones():
    from runtime.execution.suckers._delegation_skills_common import orchestration_progress_scope
    from runtime.execution.suckers.research_progress import notify_progress, public_research_status

    public: list[str] = []
    other: list[str] = []
    with orchestration_progress_scope(other.append), public_research_status(public.append):
        notify_progress("resume", 0, {"sections": 6, "path": "private"})
        notify_progress("checking_sources", 1000, {"pages": 18, "checked": 3})
        notify_progress("checking_sources", 20000, {"pages": 18, "checked": 6})
        notify_progress("checking_sources", 21000, {"pages": 18, "checked": 9})
        notify_progress("checking_sources", 40000, {"pages": 18, "checked": 12})
        notify_progress("checkpoint_rechecked", 51000, {"pages": 18})
        notify_progress("read_back_rows", 52000, {"rows": "private"})
        notify_progress("read_back_rows", 53000, {"rows": True})
        notify_progress("read_back_rows", 54000, {"rows": 30})
        notify_progress("start_slides", 55000, {})
        notify_progress("private", 60000, {"rows": 9})
    assert not other and len(public) == 6
    assert "6/18" in public[1] and "12/18" in public[2] and "30 行" in public[4]
    assert "private" not in str(public)
    notify_progress("start_slides", 61000, {})
    assert len(public) == 6


@pytest.mark.parametrize("disrupt", ["", "late", "unsealed", "partial", "other", "not_selected"])
def test_decision_notice_counts_only_a_complete_early_public_message(disrupt):
    from runtime.evals._computer_socket import _exchange
    from runtime.sensing.gateway._collection_choice import selection_notice

    tool = "browser_research"
    request = "https://public.example/ 请查找资料"
    text = selection_notice(tool, request)
    assert "只读" in text and "public.example" not in text and "查找资料" not in text
    assert "简报" in selection_notice("browser_office_report", request)
    assert "read-only" in selection_notice(tool, "compare tables")
    assert not selection_notice("browser_navigate", request)
    note = {
        "type": "agentMessage",
        "id": "n",
        "messageKind": "commentary",
        "text": text,
        "status": "completed",
    }
    cmd = {"type": "commandExecution", "id": "c", "command": tool, "status": "completed"}
    turn = {
        "threadId": "th",
        "id": "t",
        "status": "completed",
        "items": [{"type": "userMessage", "text": request}, note, cmd],
    }

    def frame(op, **params):
        return {"method": op, "params": {"turnId": "t", **params}}

    delta = frame(
        "item/agentMessage/delta", itemId="n", delta=text[:-1] if disrupt == "partial" else text
    )
    if disrupt == "other":
        delta["params"]["turnId"] = "x"
    seen = [delta, frame("item/completed", item=note)]
    seen.insert(
        0 if disrupt == "late" else 1 if disrupt == "unsealed" else 2,
        frame("item/started", item=cmd),
    )
    frames = iter(
        [
            frame("turn/started", turn={"id": "t"}),
            *seen,
            frame("item/completed", item=cmd),
            frame("turn/completed", turn=turn),
            {"id": 1, "result": {"turn": turn}},
        ]
    )
    ws = SimpleNamespace(receive_json=lambda: next(frames), send_json=lambda _: None)
    audit = {"selected": tool if disrupt != "not_selected" else None, "catalog": [tool]}
    _exchange(ws, {"threadId": "th", "input": [{"text": request}]}, audit, None)
    assert ("selection_notice_ms" in audit) == (not disrupt)
    assert ("selection_sealed_ms" in audit) == (not disrupt)
    if not disrupt:
        assert (
            audit["selection_notice_ms"]
            <= audit["selection_sealed_ms"]
            <= audit["first_command_ms"]
        )
    assert audit["progress_updates"] == 1
    assert not audit["progress_items"] and not audit["stream_checked"]
    assert not audit["message_checked"]


def test_collection_status_does_not_expose_generic_runtime_narrative():
    from runtime.sensing.gateway._collection_choice import selection_notice
    from runtime.sensing.gateway._realtime_agent_stream_helpers import (
        _agentic_stream_event_to_react_event as translate,
    )

    for tool in ("browser_research", "browser_office_report"):
        for question in ("设备", "models"):
            status = selection_notice(tool, question)
            event = translate("collection_selection", status, None)
            assert event and event["public_status"] and event["delta"] == status
            assert event["progress_source"] == "runtime"
            assert not translate("commentary_runtime", status, None).get("public_status")
            assert not translate("commentary", status, None).get("public_status")
            for other in (status + "!", "private", "", {}, None):
                assert translate("collection_selection", other, None) is None


def test_websocket_exchange_cannot_use_a_final_message_missing_from_deltas():
    from runtime.evals._computer_socket import _exchange

    item = {
        "type": "agentMessage",
        "messageKind": "answer",
        "id": "answer",
        "text": "all records",
        "status": "completed",
    }
    commentary = {
        "type": "agentMessage",
        "messageKind": "commentary",
        "id": "progress",
        "text": "starting",
    }
    turn = {
        "id": "t",
        "threadId": "th",
        "status": "completed",
        "items": [{"type": "userMessage", "text": "request"}, commentary, item],
    }
    frames = iter(
        [
            {"method": "turn/started", "params": {"turn": {"id": "t"}}},
            {
                "method": "item/agentMessage/delta",
                "params": {"turnId": "other", "itemId": "answer", "delta": "all records"},
            },
            {"method": "item/completed", "params": {"turnId": "t", "item": item}},
            {"method": "turn/completed", "params": {"turn": turn}},
            {"id": 1, "result": {"turn": turn}},
        ]
    )
    transport = SimpleNamespace(receive_json=lambda: next(frames), send_json=lambda frame: None)
    audit: dict[str, object] = {}
    reply = _exchange(transport, {"threadId": "th", "input": [{"text": "request"}]}, audit, None)
    assert audit["turn_observed"] and not audit["stream_checked"] and not reply["visible"]


@pytest.mark.parametrize(
    "text", ["", _URL + " " + _TASK + " 使用 WPS。", _URL.replace("demo.", "other.") + " " + _TASK]
)
def test_reviewed_prompt_never_extends_benchmark_caption_or_source(tmp_path, text):
    with pytest.raises(ValueError, match="differs"):
        execute_turn(
            ResearchPlanner(SimpleNamespace(), "unit-model"),
            root=tmp_path,
            url=_URL,
            goal=_TASK,
            websocket=True,
            reviewed_task=text,
        )
    assert not list(tmp_path.iterdir())


@pytest.mark.parametrize(
    ("suite", "total"), [("PUBLIC_TRANSFER", 7), ("PUBLIC_ROUND", 6), ("PUBLIC_FRESH", 7)]
)
def test_public_transfer_topics_and_addresses_are_independent_of_the_planner(suite, total):
    from urllib.parse import urlsplit

    from runtime.evals import _research_grade as grade
    from runtime.evals._research_grade import AVAILABLE_CASES, _reference_url
    from runtime.execution.misc.guide_intent import reading_list
    from runtime.execution.misc.metric_intent import metric_request

    tasks = getattr(grade, suite)
    hosts = {urlsplit(c.start).hostname for c in tasks}
    assert len(hosts) == len(tasks) == total
    reused = [c for c in AVAILABLE_CASES if c not in tasks and urlsplit(c.start).hostname in hosts]
    if suite == "PUBLIC_ROUND":
        # The one intentional follow-up uses the same index and exact pages
        # after the user clarifies a topic. It is never a new holdout.
        assert tuple(reused) == grade.CLARIFIED_GUIDES
        (variant,) = reused
        original = next(c for c in tasks if c.key == "click_reference")
        assert variant.key == "click_positional" and not variant.holdout
        assert variant.start == original.start
        assert variant.goal == original.goal.replace("“参数”", "“位置参数”")
        assert variant.pages == (*original.pages[:2], ("位置参数", original.pages[2][1]))
    elif suite == "PUBLIC_TRANSFER":
        # A later numeric task starts one level above the known pytest
        # index. It tests a new question, not a new website. Keep a strict
        # check on the only permitted reuse and the disjoint answer URLs.
        (follow_up,) = reused
        earlier = next(c for c in tasks if c.key == "pytest_reading")
        assert follow_up in grade.PUBLIC_NUMBERS and follow_up.key == "facts_pytest"
        assert follow_up.reading_index == ("How-to guides", "how-to/index.html")
        assert _reference_url(follow_up, follow_up.reading_index[1]) == earlier.start
        assert follow_up.number_values and not earlier.number_values
        original_pages = {_reference_url(earlier, path) for _, path in earlier.pages}
        assert all(
            _reference_url(follow_up, path) not in original_pages for _, path in follow_up.pages
        )
    else:
        assert not reused
    assert len({c.key for c in AVAILABLE_CASES}) == len(AVAILABLE_CASES)
    for case in tasks:
        assert case.holdout and case.office
        if case.reading_sections is not None:
            task = reading_list(case.goal)
            assert task and task.count == 0 and task.topics == tuple(t for t, _ in case.pages)
            for _, suffix in case.pages:
                reference = _reference_url(case, suffix)
                assert reference.endswith(suffix) and ".html" not in reference[:-5]
                assert urlsplit(reference).netloc == urlsplit(case.start).netloc
                assert suffix not in case.goal
        else:
            query = metric_request(case.goal)
            assert query and query.highest and query.count == case.limit and not query.site


@pytest.mark.parametrize("problem", ["", "replayed", "missing", "modified", "extra", "unconfirmed"])
def test_second_handoff_requires_all_legs_to_agree(problem):
    from runtime.evals._computer_host import _verified_handoff

    hashes = {"data.xlsx": "a", "brief.docx": "b", "brief.pdf": "c"}
    answer = {
        "plan": {"table_mode": "page"},
        "revalidated_pages": 3,
        "verification": {"details": {"files": hashes}},
    }
    first = [
        {"action": "collect", "records": 3},
        {"action": "start_spreadsheet"},
        {"action": "read_back_rows", "rows": 3},
    ]
    middle = [
        {"action": "checkpoint_rechecked", "pages": 3},
        {"action": "restore_office", "files": 1, "rows": 3},
        {"action": "start_writer"},
        {"action": "export_pdf"},
        {"action": "verify_three_files", "files": 3},
    ]
    last = [
        {"action": "checkpoint_rechecked", "pages": 3},
        {"action": "restore_office", "files": 3, "rows": 3},
        {"action": "verify_three_files", "files": 3},
    ]
    second = {
        "first_turn": {"requested_last": True, "milestones": middle},
        "staged_sha256": dict(hashes),
        "no_partial_publish": True,
        "revalidated_pages": 3,
    }
    if problem == "replayed":
        last.insert(2, {"action": "start_writer"})
    if problem == "missing":
        del middle[3]
    if problem == "modified":
        second["staged_sha256"]["data.xlsx"] = "changed"
    if problem == "extra":
        middle.insert(1, {"action": "start_spreadsheet"})
    if problem == "unconfirmed":
        second["revalidated_pages"] = 2
    assert _verified_handoff(
        answer,
        {"milestones": last},
        False,
        first=first,
        before_publish=False,
        hashes={"data.xlsx": "a"},
        second_stop=second,
    ) is (not problem)


@pytest.mark.parametrize(
    "problem", ["", "lost_page", "removed_detail", "too_early", "missed_listing", "replay_count"]
)
def test_catalog_restores_all_listing_pages_before_all_selected_products(problem):
    from runtime.evals._computer_host import _verified_handoff

    hashes = {"data.xlsx": "a", "brief.docx": "b", "brief.pdf": "c"}
    answer = {
        "plan": {"table_mode": "catalog", "per_topic": 3, "pages": 3, "detail_fields": ["Origin"]},
        "revalidated_pages": 6,
        "verification": {"details": {"files": hashes}},
    }
    first = [
        {"action": "follow_next_page", "page": 2},
        {"action": "follow_next_page", "page": 3},
        {"action": "collect", "pages": 3, "records": 3},
        *[{"action": "verify_detail", "checked": n, "records": 3} for n in (1, 2, 3)],
        {"action": "start_spreadsheet"},
        {"action": "read_back_rows", "rows": 3},
    ]
    middle = [
        {"action": "checkpoint_rechecked", "pages": 3},
        *[{"action": "recheck_detail", "checked": n, "records": 3} for n in (1, 2, 3)],
        {"action": "restore_office", "files": 1, "rows": 3},
        {"action": "start_writer"},
        {"action": "export_pdf"},
        {"action": "verify_three_files", "files": 3},
    ]
    last = [
        {"action": "checkpoint_rechecked", "pages": 3},
        *[{"action": "recheck_detail", "checked": n, "records": 3} for n in (1, 2, 3)],
        {"action": "restore_office", "files": 3, "rows": 3},
        {"action": "verify_three_files", "files": 3},
    ]
    second = {
        "first_turn": {"requested_last": True, "milestones": middle},
        "staged_sha256": dict(hashes),
        "no_partial_publish": True,
        "revalidated_pages": 6,
    }
    if problem == "lost_page":
        first.pop(0)
    if problem == "removed_detail":
        middle.pop(2)
    if problem == "too_early":
        last[3], last[4] = last[4], last[3]
    if problem == "missed_listing":
        middle[0]["pages"] = 2
    if problem == "replay_count":
        answer["revalidated_pages"] = second["revalidated_pages"] = 5
    assert _verified_handoff(
        answer,
        {"milestones": last},
        False,
        first=first,
        before_publish=False,
        hashes={"data.xlsx": "a"},
        second_stop=second,
    ) is (not problem)
