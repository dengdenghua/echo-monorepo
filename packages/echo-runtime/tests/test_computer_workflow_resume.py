"""User-authorized re-entry only across proven multi-file boundaries. No OS input."""

from __future__ import annotations

import copy
import hashlib
import json
from contextlib import nullcontext
from types import SimpleNamespace
from typing import Any

import pytest

from runtime.execution.host_boundary import create_host_execution_boundary
from runtime.execution.misc.computer_evidence import has_verified_outcome
from runtime.execution.request import execution_request_scope
from runtime.execution.suckers import computer_use_loop as loop
from runtime.execution.suckers.computer_workflow_resume import DesktopCheckpoints
from runtime.platform.process.session import Session, session_scope
from tests.test_computer_use_outcomes import _capture

GOAL = "Create result.txt from source.txt"
CONDITIONS: dict[str, Any] = {
    "kind": "files",
    "files": [
        {"path": "result.txt", "after": [2]},
        {"path": "source.txt", "required_text": ["start"]},
    ],
}


@pytest.fixture
def desk(tmp_path, monkeypatch):
    run = loop._run_computer_use_loop
    d = SimpleNamespace(
        stopped=False, pause="", focus=(123, 55), pressed=[], asked=[], captures=[], root=tmp_path
    )

    class Planner:
        model = "alpha"

        def next_action(self, *, goal, history, **kw):
            selection = json.loads(goal.splitlines()[-1])
            d.asked.append((selection, len(history)))
            if d.pause == "before_input" and selection["current_output"] == "result.txt":
                d.stopped = True
            if (
                d.pause in ("late_input", "late_result")
                and selection["current_output"] == "result.txt"
            ):
                name = "source.txt" if d.pause == "late_input" else "result.txt"
                (tmp_path / name).write_text("start updated elsewhere", encoding="utf8")
            return {"action": "click", "x": selection["current_id"] * 10, "y": 27}

    def click(a):
        file = "source.txt" if a["x"] == 20 else "result.txt"
        d.pressed.append(file)
        if d.pause == "unconfirmed" and file == "result.txt":
            d.stopped = True
            return {"ok": True}
        with (tmp_path / file).open("x", encoding="utf8") as out:
            out.write(
                "start"
                if file == "source.txt"
                else (tmp_path / "source.txt").read_text(encoding="utf8") + " finish"
            )
        return {"ok": True}

    def capture(**kw):
        d.captures.append(True)
        return _capture(**kw)

    def controlled(**kwargs):
        return run(
            **{
                **kwargs,
                "read_foreground": lambda: d.focus,
                "dispatch_action": click,
                "capture_screen": capture,
                "enable_takeover_guard": False,
                "steering_hub": None,
            }
        )

    monkeypatch.setattr(loop, "PYAUTOGUI_AVAILABLE", True)
    monkeypatch.setattr(loop, "_run_computer_use_loop", controlled)
    d.planner = Planner()
    d.skill = loop.make_computer_use_loop_skill(
        d.planner, default_wait_between_ms=0, cancellation_check=lambda: d.stopped
    )

    def call(actor="one", thread="blue", host=None, **kwargs):
        args = {
            "goal": GOAL,
            "expected": copy.deepcopy(CONDITIONS),
            "screenshot_dir": str(tmp_path / "shots"),
            "sandbox_dir": str(tmp_path),
            "verification_timeout_ms": 150,
            **kwargs,
        }
        ctx = execution_request_scope(host.request) if host else nullcontext()
        with session_scope(Session(actor=actor, thread_id=thread)), ctx:
            return d.skill.handler(**args)

    d.call = call
    return d


def _pause(d):
    a = d.call(max_iterations=1)
    assert a["status"] == "max_iterations" and not a["ok"] and a["resume"] == "last", a
    assert a["verified_files"] == 1 and d.pressed == ["source.txt"]


def test_step_limit_stops_at_verified_file_and_restarts_with_fresh_observation(desk):
    _pause(desk)
    resumed = desk.call(resume="last")
    assert resumed["status"] == "success" and resumed["resumed_files"] == 1, resumed
    assert resumed["verification"]["details"]["count"] == 2
    assert has_verified_outcome("computer_use_loop", resumed)
    assert desk.pressed == ["source.txt", "result.txt"]
    assert desk.asked[-1][1] == 0 and desk.asked[-1][0]["plan"][0]["verified"]
    assert desk.call(resume="last")["status"] == "error"
    assert len(desk.captures) == 2


@pytest.mark.parametrize(
    "what",
    ["actor", "thread", "model", "goal", "sandbox", "shots", "fields", "limits", "missing_session"],
)
def test_different_scope_cannot_claim_or_consume_a_valid_desktop_checkpoint(desk, what):
    _pause(desk)
    alt = copy.deepcopy(CONDITIONS)
    alt["files"][1].pop("required_text")
    opts: dict[str, dict[str, Any]] = {
        "actor": {"actor": "two"},
        "thread": {"thread": "red"},
        "goal": {"goal": GOAL + "."},
        "sandbox": {
            "sandbox_dir": str(desk.root / "second"),
            "screenshot_dir": str(desk.root / "second" / "shots"),
        },
        "shots": {"screenshot_dir": str(desk.root / "again")},
        "fields": {"expected": alt},
        "limits": {"expected": dict(CONDITIONS, after=[1])},
        "missing_session": {"actor": None},
    }
    if what == "model":
        desk.planner.model = "beta"
    wrong = desk.call(resume="last", **opts.get(what, {}))
    assert not wrong.get("ok") and "resume" not in wrong and len(desk.captures) == 1, wrong
    desk.planner.model = "alpha"
    assert desk.call(resume="last")["status"] == "success"


@pytest.mark.parametrize("what", ["closed", "replaced", "edited", "deleted", "pending", "empty"])
def test_resume_rejects_drift_before_the_next_observation_and_is_single_use(desk, what):
    _pause(desk)
    if what == "closed":
        desk.focus = (355, 55)
    if what == "replaced":
        desk.focus = (123, 56)
    if what == "edited":
        (desk.root / "source.txt").write_text("start changed", encoding="utf8")
    if what == "deleted":
        (desk.root / "source.txt").unlink()
    if what in ("pending", "empty"):
        (desk.root / "result.txt").write_text(
            "foreign" if what == "pending" else "", encoding="utf8"
        )
    denied = desk.call(resume="last")
    assert denied["status"] == "error" and "resume" not in denied
    assert desk.call(resume="last")["status"] == "error"
    assert len(desk.captures) == len(desk.pressed) == 1


@pytest.mark.parametrize("when", ["before_input", "unconfirmed"])
def test_cancelled_write_without_a_postcondition_cannot_be_replayed(desk, when):
    desk.pause = when
    paused = desk.call()
    assert paused["status"] == "cancelled"
    desk.stopped = False
    desk.pause = ""
    resumed = desk.call(resume="last")
    if when == "before_input":
        assert paused["verified_files"] == 1 and resumed["status"] == "success"
    else:
        assert "resume" not in paused and resumed["status"] == "error"
        assert not (desk.root / "result.txt").exists()
    assert desk.pressed == ["source.txt", "result.txt"]


def test_digest_in_request_is_not_a_receipt_for_preexisting_content(desk):
    (desk.root / "source.txt").write_bytes(b"start")
    spec = copy.deepcopy(CONDITIONS)
    spec["files"][1]["sha256"] = hashlib.sha256(b"start").hexdigest()
    assert desk.call(resume="last", expected=spec)["status"] == "error"
    assert not desk.captures and not desk.pressed


@pytest.mark.parametrize("drift", ["late_input", "late_result"])
def test_change_during_a_planner_request_stops_before_the_next_write(desk, drift):
    _pause(desk)
    desk.pause = drift
    result = desk.call(resume="last")
    assert result["status"] == "needs_user_takeover" and "resume" not in result
    assert desk.pressed == ["source.txt"]


def test_host_continuation_must_be_explicit_and_recheck_write_permissions(desk):
    def boundary(goal, root):
        return create_host_execution_boundary(
            task_id="flow",
            thread_id="blue",
            goal=goal,
            timeout_s=60,
            metadata={"_artifact_output_root": str(root)},
        )

    paused = desk.call(max_iterations=1, host=boundary(GOAL, desk.root))
    assert paused.get("verified_files") == 1, paused
    assert desk.call(host=boundary("继续", desk.root))["status"] == "error"
    for intent, root in [
        ("不要继续", desk.root),
        ("继续，但不要写文件", desk.root),
        ("继续上次的调研", desk.root),
        ("重试", desk.root),
        ("continue the report", desk.root),
        ("继续", desk.root / "other"),
    ]:
        result = desk.call(resume="last", host=boundary(intent, root))
        assert result["status"] == "error" and len(desk.pressed) == 1, result
    assert (
        desk.call(resume="last", host=boundary("请继续上次的桌面任务", desk.root))["status"]
        == "success"
    )


@pytest.mark.parametrize(
    "goal,scope",
    [
        ("继续上次的桌面任务", "files"),
        ("请恢复之前的多文件任务。", "files"),
        ("接着做上回的跨应用工作", "files"),
        ("Please resume the last desktop workflow", "files"),
        ("continue the previous multi-file task", "files"),
        ("继续任务", "generic"),
        ("Continue", "generic"),
        ("继续生成报告", ""),
        ("恢复之前的调研", ""),
        ("不要继续桌面任务", ""),
        ("continue the same desktop job with a different folder", ""),
        ("Never resume the previous desktop workflow", ""),
        ("Resume the report", ""),
        (GOAL, ""),
    ],
)
def test_desktop_continuation_schema_preserves_frozen_and_shared_specs(desk, goal, scope):
    from runtime.execution.misc.desktop_intent import is_desktop_continuation
    from runtime.execution.suckers.registry import SkillRegistry
    from runtime.execution.tool_spec_builder import build_anthropic_tool_specs

    assert is_desktop_continuation(goal) == bool(scope)
    assert is_desktop_continuation(goal, explicit=True) == (scope == "files")
    registry = SkillRegistry()
    registry.register(desk.skill, verify_tests=False)
    for frozen in (False, True):
        spec = build_anthropic_tool_specs(registry, goal=goal, prefix_stable=frozen)[0].input_schema
        assert ("resume" in spec["properties"]) == (frozen or bool(scope))
        assert ({"resume", "expected"} <= set(spec["required"])) == (
            not frozen and scope == "files"
        )
    assert "resume" in desk.skill.input_schema["properties"]
    assert desk.skill.input_schema["required"] == ["goal"]


def test_existing_pending_file_does_not_offer_an_unusable_checkpoint(desk):
    old = desk.root / "result.txt"
    old.write_text("earlier version", encoding="utf8")
    paused = desk.call(max_iterations=1)
    assert paused["status"] != "success" and not paused.get("resume")
    assert old.read_text(encoding="utf8") == "earlier version"


def test_expired_and_superseded_turns_cannot_publish_progress(monkeypatch):
    from runtime.execution.suckers import computer_workflow_resume as module

    now = [1000.0]
    monkeypatch.setattr(module, "time", SimpleNamespace(monotonic=lambda: now[0]))
    store = DesktopCheckpoints()
    first, _ = store.claim("owner", "binding", False)
    second, _ = store.claim("owner", "binding", False)
    mark = module._Progress("win", (1, 2), {1: "saved"}, {}, {}, (), "model", 1)
    assert not store.close("owner", first, mark)
    assert store.close("owner", second, mark)
    now[0] += 1801
    with pytest.raises(ValueError):
        store.claim("owner", "binding", True)
