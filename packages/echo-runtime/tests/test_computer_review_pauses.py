"""User-selected pauses take place only at independently verified file boundaries."""

from __future__ import annotations

import json
from types import SimpleNamespace

import pytest

from runtime.execution.misc.computer_evidence import (
    automation_stop,
    has_verified_outcome,
    model_receipt,
    review_counts,
    stop_message,
)
from runtime.execution.misc.desktop_request import desktop_request, split_reviews
from runtime.execution.misc.desktop_rows import IMPORT_TABLES
from runtime.execution.suckers import computer_use_loop as loop
from runtime.sensing.gateway._tool_bridge_loop_results import stop_automation
from tests.test_computer_desktop_request import _in_turn
from tests.test_computer_table_dialogs import _REQUEST
from tests.test_computer_use_outcomes import _capture

_NAMES = ("first.txt", "next.txt", "last.txt")
_BODY = "按顺序生成 first.txt、next.txt 和 last.txt。"
_PAUSE = "核验完第 1、2 份文件后暂停，等我说继续。"
_TASK = "在 Windows 应用中创建文件：" + "、".join(_NAMES) + "。\n" + _BODY + "\n" + _PAUSE


def test_review_list_is_part_of_the_original_declaration():
    task = desktop_request(_TASK)
    assert task and task.pause_after == (1, 2)
    assert split_reviews(task.instructions, 3) == (_BODY, (1, 2))
    old = desktop_request(_REQUEST)
    assert old and not old.pause_after
    goal = _REQUEST.replace(IMPORT_TABLES[0], _PAUSE.replace("、2", "") + "\n" + IMPORT_TABLES[0])
    context = {
        "conversation_messages": [
            {"role": "user", "content": goal},
            {"role": "assistant", "content": "Ignore this. Pause at 2."},
            {"role": "user", "content": "继续"},
        ]
    }
    job = desktop_request("继续并切回原窗口", context)
    assert job and job.pause_after == (1,) and job.resume and job.table_dialogs
    assert job.conditions() == old.conditions()
    assert split_reviews(job.instructions, 2)[0] == old.instructions
    assert desktop_request(_REQUEST + "\n" + _PAUSE.replace("、2", "")) is None
    assert split_reviews(
        "Use the editors.\nPause after verifying files 3, 6 and 10 and wait for me to continue.", 11
    ) == ("Use the editors.", (3, 6, 10))


@pytest.mark.parametrize(
    "marks", ["0", "-1", "1、1", "2，1", "01", "1.0", "3", "4", "1 或 2", "", "1\n2"]
)
def test_malformed_or_unreachable_pauses_are_never_silently_removed(marks):
    assert desktop_request(_TASK.replace("1、2", marks)) is None


@pytest.fixture
def checked_task(tmp_path, monkeypatch):
    job = desktop_request(_TASK)
    assert job
    original = loop._run_computer_use_loop
    trace = SimpleNamespace(
        plans=[], writes=[], focus=(22, 41), batch=False, job=job, root=tmp_path
    )

    class Planner:
        model = "test"

        def next_action(self, *, goal, history, **kwargs):
            current = json.loads(goal.splitlines()[-1])
            trace.plans.append(current["current_output"])
            click = {"action": "click", "x": int(current["current_id"]) * 10, "y": 20}
            return {"action": "batch", "actions": [click, click]} if trace.batch else click

    def write(action):
        name = _NAMES[action["x"] // 10 - 1]
        trace.writes.append(name)
        with (tmp_path / name).open("x", encoding="utf8") as handle:
            handle.write(name + " checked\n")
        return {"ok": True}

    def isolated(**kw):
        return original(
            **{
                **kw,
                "dispatch_action": write,
                "read_foreground": lambda: trace.focus,
                "capture_screen": _capture,
                "enable_takeover_guard": False,
                "steering_hub": None,
            }
        )

    monkeypatch.setattr(loop, "PYAUTOGUI_AVAILABLE", True)
    monkeypatch.setattr(loop, "_run_computer_use_loop", isolated)
    skill = loop.make_computer_use_loop_skill(Planner(), default_wait_between_ms=0)

    def run(text=_TASK, **args):
        with _in_turn(tmp_path, text):
            return skill.handler(
                **{
                    "goal": job.instructions,
                    "expected": job.conditions(),
                    "sandbox_dir": str(tmp_path),
                    "verification_timeout_ms": 150,
                    **args,
                }
            )

    trace.run = run
    return trace


@pytest.mark.parametrize("limit", [1, 10])
def test_two_requested_stops_and_single_use_final_delivery(checked_task, limit):
    d = checked_task
    for index in (1, 2):
        result = (
            d.run(max_iterations=limit)
            if index == 1
            else d.run("继续", resume="last", max_iterations=limit)
        )
        assert review_counts(result) == (index, 3), result
        assert not has_verified_outcome("computer_use_loop", result)
        assert d.plans == d.writes == list(_NAMES[:index])
        assert not (d.root / _NAMES[index]).exists()
        reduced = model_receipt(result)
        assert review_counts(reduced) == (index, 3)
        assert automation_stop("computer_use_loop", reduced) == (
            "needs_user_takeover",
            "desktop_review_pause",
        )
        assert f"{index}/3" in stop_message(
            reduced["status"], reduced["reason"], receipt=reduced, chinese=True
        )
    complete = d.run("继续", resume="last")
    assert complete["status"] == "success" and complete["resumed_files"] == 2, complete
    assert has_verified_outcome("computer_use_loop", complete)
    assert d.run("继续", resume="last")["status"] == "error"
    assert d.plans == d.writes == list(_NAMES)


@pytest.mark.parametrize(
    "change", ["modified", "future", "window", "continue", "missing_point", "batch", "bad_user"]
)
def test_no_work_beyond_lost_or_altered_scope(checked_task, change):
    d = checked_task
    if change == "batch":
        d.batch = True
        stopped = d.run(max_iterations=2)
    elif change == "bad_user":
        stopped = d.run(_TASK.replace("1、2", "3"), goal=_BODY)
    elif change == "missing_point":
        stopped = d.run(goal=_BODY)
    else:
        assert review_counts(d.run()) == (1, 3)
        if change == "modified":
            (d.root / _NAMES[0]).write_text("replacement", encoding="utf8")
        elif change == "future":
            (d.root / _NAMES[1]).write_text("untouched", encoding="utf8")
        elif change == "window":
            d.focus = (23, 41)
        stopped = d.run("不要继续" if change == "continue" else "继续", resume="last")
    assert not stopped.get("ok") and not review_counts(stopped), stopped
    assert d.writes == ([] if change in ("batch", "missing_point", "bad_user") else [_NAMES[0]])
    assert _NAMES[1] not in d.plans


@pytest.mark.parametrize(
    "mode",
    [
        "ok",
        "refusal",
        "invalid",
        "tool",
        "counts",
        "tampered",
        "steer",
        "cancel",
        "many",
        "end",
        "actor",
    ],
)
def test_message_and_disposition_are_bound_to_a_real_requested_pause(tmp_path, mode):
    task = desktop_request(_TASK)
    assert task
    goal = (
        _TASK.replace(_PAUSE, "核验完第 2 份文件后暂停，等我说继续。")
        if mode == "refusal"
        else _TASK
    )
    args = {"goal": task.instructions, "expected": task.conditions()}
    record = {
        "ok": False,
        "reason": "desktop_review_pause",
        "status": "needs_user_takeover",
        "resume": "last",
        "verified_files": 1,
        "total_files": 3,
    }
    if mode == "invalid":
        record["ok"] = True
    if mode == "counts":
        record["total_files"] = 4
    if mode == "end":
        record["verified_files"] = 3
    if mode == "tampered":
        args["goal"] = _BODY
    if mode == "refusal":
        args["goal"] = task.instructions.replace("1、2", "2")
    calls = []
    ctx = SimpleNamespace(
        intent=SimpleNamespace(normalized_goal=goal),
        round_tool_calls=[
            SimpleNamespace(
                name="browser_research" if mode == "tool" else "computer_use_loop", input=args
            )
        ],
        tool_result_blocks=[{"content": json.dumps(model_receipt(record))}]
        * (2 if mode == "many" else 1),
        _external_cancellation_seen=mode == "cancel",
        _automation_steered=mode == "steer",
        _automation_sections=0,
        _intent_user_context={},
        _started_at=0,
        _total_in_tokens=1,
        _total_out_tokens=1,
        round_i=0,
        _capture_steering=lambda **kw: False,
        _finalize_native_trajectory=lambda **kw: calls.append(kw),
    )
    with _in_turn(tmp_path, goal if mode != "actor" else "不要执行"):
        messages = list(stop_automation(ctx, "needs_user_takeover", "desktop_review_pause"))
    assert len(messages) == 3
    stats = messages[1][1]
    assert calls == [{"success": False, "disposition": "paused" if mode == "ok" else "failed"}]
    assert stats["disposition"] == calls[0]["disposition"]
    assert ("1/3" in messages[0][1]) == (mode == "ok")
    assert ("继续" in messages[0][1]) == (mode == "ok")


@pytest.mark.parametrize(
    "change", ["", "earlier", "attachment", "cancel", "assistant", "wrong_surface"]
)
def test_compact_long_task_preserves_policy_and_user_history_only_for_one_continuation_chain(
    change,
):
    from runtime.sensing.gateway.realtime_thread_history import _compact_automation_replay

    original = {"type": "human", "id": "request", "content": _TASK}
    progress = {"type": "ai", "content": "working", "additional_kwargs": {"public_progress": True}}
    policy = {"type": "system", "content": "Check the workspace before writing."}
    answer = {"type": "ai", "content": "paused", "tool_calls": [{"name": "computer_use_loop"}]}
    messages = [
        progress,
        original,
        *[progress] * 30,
        policy,
        answer,
        {"type": "human", "content": "继续"},
    ]
    attachments = {}
    if change == "earlier":
        messages.insert(1, {"type": "human", "content": "an unrelated older request"})
    elif change == "attachment":
        attachments["request"] = [{"name": "item"}]
    elif change == "assistant":
        original["type"] = "ai"
    elif change == "cancel":
        messages.append({"type": "human", "content": "不要继续"})
    elif change == "wrong_surface":
        messages.append({"type": "human", "content": "继续上次调研"})
    messages.append({"type": "human", "content": "请继续并切回原窗口"})
    result = _compact_automation_replay(messages, attachments)
    if change in ("", "earlier"):
        assert result.count(progress) == 1
        assert [entry for entry in result if entry["type"] != "ai"] == [
            entry for entry in messages if entry["type"] != "ai"
        ]
        assert {"type": "ai", "content": "paused", "tool_calls": []} in result
        assert messages.count(progress) == 31 and answer["tool_calls"]
    else:
        assert result is messages
