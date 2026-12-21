"""Hostile planner, delayed state and desktop drift regression cases. No native input."""

from __future__ import annotations

import hashlib
from pathlib import Path
from typing import Any

import pytest
from PIL import Image

from runtime.execution.suckers import (
    computer_outcome,
    computer_use_loop,
    computer_use_record,
    computer_windows,
)
from runtime.execution.suckers.computer_som import normalize_grounder_action
from runtime.execution.suckers.computer_use_loop import MockVisionPlanner, _run_computer_use_loop

CLICK = {"action": "click", "x": 22, "y": 18}
DONE = {"action": "done", "summary": "Saved", "verified": True, "status": "success"}
EXPORT = {"kind": "file", "path": "report.csv", "columns": ["name", "amount"]}
BODY = b"name,amount\nAlpha,4\n"


def _capture(path: str, **kw: Any) -> dict[str, Any]:
    Image.new("RGB", (128, 64), (41, 32, 12)).save(path)
    return {"path": path}


def _run(
    root: Path,
    actions: list[Any],
    *,
    goal: str = "Export report.csv",
    dispatch: Any = None,
    planner: Any = None,
    **kwargs: Any,
) -> dict[str, Any]:
    return _run_computer_use_loop(
        goal,
        planner or MockVisionPlanner(actions=actions),
        screenshot_dir=str(root / "shots"),
        sandbox_dir=str(root),
        max_iterations=6,
        wait_between_ms=0,
        stop_on_error=False,
        verification_timeout_ms=120,
        capture_screen=_capture,
        dispatch_action=dispatch or (lambda _: {"ok": True}),
        **kwargs,
    )


def _record(calls: list[Any]):
    def dispatch(action: Any) -> dict[str, Any]:
        calls.append(action)
        return {"ok": True}

    return dispatch


def _save(root: Path, data: bytes = BODY):
    def write(_action: Any) -> dict[str, Any]:
        (root / "report.csv").write_bytes(data)
        return {"ok": True}

    return write


@pytest.mark.parametrize(
    "goal",
    [
        "Export report.csv",
        "请导出report.csv",
        "下载 report.csv",
        "保存为 report.csv",
        "请导出为report.csv",
        "Download report.csv.",
        "保存成report.csv。",
    ],
)
def test_new_csv_beats_unchanged_screenshot(tmp_path, goal):
    result = _run(tmp_path, [CLICK, DONE], goal=goal, dispatch=_save(tmp_path))
    assert result["status"] == "success"
    assert result["unchanged_frames"] == 1
    assert result["verification"]["details"] == {
        "bytes": len(BODY),
        "rows": 1,
        "sha256": hashlib.sha256(BODY).hexdigest(),
        "checks": 2,
    }


@pytest.mark.parametrize(
    ("before", "data", "reason"),
    [
        (None, None, "file_missing"),
        (BODY, None, "file_unchanged"),
        (BODY, BODY, "file_unchanged"),
        (None, b"", "empty_file"),
        (None, b"name,amount\n", "insufficient_rows"),
        (None, b"name,amount\nx\n", "malformed_table"),
        (None, b"name,amount\nx,\xff", "invalid_content"),
        (None, b'name,amount\n"unterminated,1', "invalid_content"),
        (None, b"name,amount\n,\n", "insufficient_rows"),
        (None, b"wrong,fields\nA,7\n", "wrong_columns"),
    ],
)
def test_rejects_bad_or_stale_artifacts(tmp_path, before, data, reason):
    if before:
        (tmp_path / "report.csv").write_bytes(before)
    result = _run(
        tmp_path,
        [CLICK, DONE],
        expected=EXPORT,
        dispatch=_save(tmp_path, data) if data is not None else None,
    )
    assert result["status"] == "verification_failed"
    assert result["summary"] == ""
    assert result["verification"]["code"] == reason
    assert result["ok"] is False


@pytest.mark.parametrize(
    "bad",
    [
        {"kind": "file", "path": "../report.csv"},
        {"kind": "file", "path": "/report.csv"},
        {"kind": "file", "path": "C:report.csv"},
        {"kind": "file", "path": "report.csv:stream"},
        {"kind": "file", "path": "other.csv"},
        {"kind": "file", "path": "report.csv", "min_rows": True},
        {"kind": "file", "path": "report.csv", "verified": True},
        {"kind": "window", "text": "Done"},
        {"kind": "script", "code": "return true"},
        {},
        [],
    ],
)
def test_malformed_or_mismatched_contract_stops_before_planning(tmp_path, bad):
    planner = MockVisionPlanner(actions=[CLICK, DONE])
    r = _run(tmp_path, [], planner=planner, expected=bad)
    assert r["status"] == "error" and r["screenshots"] == []
    assert planner.calls == []


def test_digest_is_independent_of_reported_success(tmp_path):
    r = _run(
        tmp_path, [CLICK, DONE], dispatch=_save(tmp_path), expected={**EXPORT, "sha256": "f" * 64}
    )
    assert r["reason"] == "digest_mismatch"


@pytest.mark.parametrize(
    "failure", [{"ok": False}, {"error": "disabled"}, {"status": "denied"}, {"success": False}]
)
def test_dispatch_failure_cannot_be_overwritten_by_wait_or_done(tmp_path, failure):
    def dispatch(_):
        (tmp_path / "report.csv").write_bytes(BODY)
        return failure

    r = _run(tmp_path, [CLICK, {"action": "wait", "ms": 0}, DONE], dispatch=dispatch)
    assert r["status"] == "verification_failed" and r["reason"] == "action_failed"
    assert r["action_errors"] == 1


def test_uncertain_operation_never_automatically_retried(tmp_path):
    calls: list[Any] = []

    def dispatch(action):
        calls.append(action)
        raise TimeoutError("response lost")

    r = _run(tmp_path, [CLICK, CLICK, DONE], dispatch=dispatch)
    assert r["status"] == "needs_user_takeover"
    assert len(calls) == 1


def test_delayed_state_readback_is_retryable_without_replaying_input(tmp_path, monkeypatch):
    calls: list[Any] = []
    observations = iter(["not_matched", "not_matched", "matched", "matched"])
    monkeypatch.setattr(computer_outcome, "_foreground_match", lambda *_: next(observations))
    monkeypatch.setattr(computer_use_loop.time, "sleep", lambda _: None)
    r = _run(
        tmp_path,
        [CLICK, DONE],
        goal="switch windows",
        expected={"kind": "window", "text": "Document"},
        dispatch=_record(calls),
    )
    assert r["status"] == "success" and r["verification"]["details"]["checks"] == 3
    assert len(calls) == 1


def test_preexisting_confirmation_does_not_count(tmp_path, monkeypatch):
    monkeypatch.setattr(computer_outcome, "_foreground_match", lambda *_: "matched")
    r = _run(
        tmp_path, [CLICK, DONE], goal="Save changes", expected={"kind": "uia", "text": "Saved"}
    )
    assert r["reason"] == "preexisting_state"


def test_cancellation_during_readback_beats_a_real_output(tmp_path, monkeypatch):
    revoked = False

    def cancel(_):
        nonlocal revoked
        revoked = True

    monkeypatch.setattr(computer_use_loop.time, "sleep", cancel)
    r = _run(tmp_path, [CLICK, DONE], dispatch=_save(tmp_path), cancellation_check=lambda: revoked)
    assert r["status"] == "cancelled"
    assert r["verification"]["verified"] is False


def test_zoom_done_cannot_skip_verification_or_claim_a_click(tmp_path):
    r = _run(tmp_path, [{**CLICK, "action": "zoom_click"}, DONE])
    assert r["status"] == "unverified"
    assert r["reason"] == "no_effect_attempted"


@pytest.mark.parametrize(
    "refined",
    [
        {"action": "type", "text": "unexpected"},
        {**CLICK, "x": 9999},
        {"action": "click", "x": float("nan"), "y": 1},
    ],
)
def test_bad_zoom_refinement_never_falls_back_to_guess(tmp_path, refined):
    sent: list[Any] = []
    r = _run(
        tmp_path,
        [{**CLICK, "action": "zoom_click"}, refined, DONE],
        dispatch=_record(sent),
    )
    assert r["reason"] == "action_failed"
    assert sent == []


def test_revocation_during_zoom_stops_before_refined_click(tmp_path):
    revoked = False
    sent: list[Any] = []

    class Planner:
        def next_action(self, **kw):
            nonlocal revoked
            if kw["goal"].startswith("[ZOOM"):
                revoked = True
                return dict(CLICK)
            return {**CLICK, "action": "zoom_click"}

    r = _run(
        tmp_path,
        [],
        planner=Planner(),
        cancellation_check=lambda: revoked,
        dispatch=_record(sent),
    )
    assert r["status"] == "cancelled" and not sent


@pytest.mark.parametrize(
    "bad",
    [
        "not a step",
        {"action": "done"},
        {"action": "key", "keys": "bad"},
        {"action": "wait", "ms": -5},
    ],
)
def test_bad_batch_tail_sends_nothing(tmp_path, bad):
    sent: list[Any] = []
    batch = {"action": "batch", "steps": [dict(CLICK), bad]}
    r = _run(tmp_path, [batch, DONE], dispatch=_record(sent))
    assert r["reason"] == "action_failed" and not sent


def test_modifier_loses_focus_before_typing_stops_entire_batch(tmp_path):
    sent: list[Any] = []
    window = iter([(11, 5), (11, 5), (11, 5), (16, 8), (16, 8)])
    batch = {"action": "batch", "steps": [dict(CLICK), {"action": "type", "text": "private"}]}
    r = _run(
        tmp_path,
        [batch, DONE],
        dispatch=_record(sent),
        read_foreground=lambda: next(window),
    )
    assert r["status"] == "needs_user_takeover"
    assert sent == [CLICK]


def test_duplicate_submit_is_suppressed_even_with_wait(tmp_path):
    sent: list[Any] = []
    r = _run(
        tmp_path,
        [CLICK, {"action": "wait", "ms": 0}, CLICK, DONE],
        dispatch=_record(sent),
    )
    assert r["duplicate_prevented"] and r["status"] == "verification_failed"
    assert sent == [CLICK]


def test_repositioned_control_is_reacquired_without_stale_index(tmp_path, monkeypatch):
    before = {"name": "Export", "automation_id": "export", "index": 1, "center": {"x": 20, "y": 20}}
    moved = {**before, "index": 2, "center": {"x": 55, "y": 18}}
    later = [{**before, "name": "Cancel", "automation_id": "cancel"}, moved]
    monkeypatch.setattr(computer_use_loop, "build_uia_grounding_prompt", lambda: ("", later))
    normalized = normalize_grounder_action(
        {"action": "click_element", "element_id": 1},
        screen_width=128,
        screen_height=64,
        elements=[before],
    )
    sent: list[Any] = []

    def dispatch(a):
        sent.append((a["x"], a["y"]))
        return _save(tmp_path)(a)

    r = _run(tmp_path, [normalized, DONE], dispatch=dispatch)
    assert r["ok"] and sent == [(55, 18)]
    later.append(dict(moved))
    r = _run(tmp_path, [normalized, DONE], dispatch=dispatch)
    assert r["reason"] == "action_failed" and sent == [(55, 18)]


def test_recovered_dispatch_error_does_not_enter_successful_macro(tmp_path):
    def dispatch(action):
        if action.get("x") == 22:
            return {"ok": False}
        return _save(tmp_path)(action)

    r = _run(tmp_path, [CLICK, {**CLICK, "x": 12}, DONE], dispatch=dispatch)
    assert r["ok"] and r["action_errors"] == 1
    assert computer_use_record.loop_result_to_trajectory(r) is None


def test_failure_survives_wait_only_batch(tmp_path):
    def rejected(_):
        (tmp_path / "report.csv").write_bytes(BODY)
        return {"error": "rejected"}

    pause = {
        "action": "batch",
        "steps": [{"action": "wait", "ms": 0}, {"action": "move", "x": 5, "y": 5}],
    }
    r = _run(
        tmp_path,
        [CLICK, pause, DONE],
        dispatch=lambda a: {} if a["action"] == "move" else rejected(a),
    )
    assert r["reason"] == "action_failed" and not r["ok"]


@pytest.mark.parametrize(
    "attempt",
    [
        {**CLICK, "clicks": 1, "button": "left"},
        {"action": "batch", "steps": [{"action": "wait", "ms": 0}, CLICK]},
        {
            "action": "batch",
            "steps": [{**CLICK, "button": "left"}, {"action": "key", "keys": ["enter"]}],
        },
    ],
)
def test_same_target_protected_across_different_encodings(tmp_path, attempt):
    sent: list[Any] = []
    r = _run(tmp_path, [CLICK, attempt, DONE], dispatch=_record(sent))
    assert r["duplicate_prevented"] and not r["ok"] and sent == [CLICK]


@pytest.mark.parametrize(
    "tail",
    [
        dict(CLICK),
        {"action": "click", "x": 128, "y": 63},
        {"action": "drag", "start_x": 3, "start_y": 1, "end_x": 8, "end_y": 64},
    ],
)
def test_duplicate_or_out_of_frame_tail_rejected_before_first_input(tmp_path, tail):
    sent: list[Any] = []
    batch = {"action": "batch", "steps": [CLICK, {"action": "wait", "ms": 0}, tail]}
    r = _run(tmp_path, [batch, DONE], dispatch=_record(sent))
    assert not r["ok"] and not sent


@pytest.mark.parametrize("next_window", [(10, 15), (11, 16), None])
def test_unexpected_switch_stops_before_observing_the_next_window(tmp_path, next_window):
    calls: list[Any] = []
    planner = MockVisionPlanner(actions=[CLICK, {"action": "type", "text": "private"}])
    r = _run(
        tmp_path,
        [],
        planner=planner,
        dispatch=_record(calls),
        read_foreground=lambda: next_window if calls else (11, 15),
    )
    assert r["status"] == "needs_user_takeover"
    assert len(r["screenshots"]) == len(planner.calls) == 1 and calls == [CLICK]


def test_changed_window_during_capture_never_sent_to_planner(tmp_path):
    reads = iter([(1, 1), (2, 2)])
    planner = MockVisionPlanner(actions=[CLICK])
    r = _run(tmp_path, [], planner=planner, read_foreground=lambda: next(reads))
    assert r["status"] == "needs_user_takeover" and not planner.calls


@pytest.mark.parametrize("actual,received", [((2, 2), 2), ((3, 2), 1), ((2, 3), 1), ((1, 1), 1)])
def test_explicit_focus_requires_the_requested_window_and_pid(tmp_path, actual, received):
    calls: list[Any] = []

    def dispatch(a):
        calls.append(a)
        if a["action"] == "focus_window":
            return {"ok": True, "window": {"hwnd": 2, "pid": 2}}
        return _save(tmp_path)(a)

    r = _run(
        tmp_path,
        [{"action": "focus_window", "query": "Target"}, CLICK, DONE],
        dispatch=dispatch,
        read_foreground=lambda: actual if calls else (1, 1),
    )
    assert len(calls) == received and r["ok"] == (received == 2)
    if received == 1:
        assert r["status"] == "needs_user_takeover"


def test_window_lookup_prefers_exact_id_or_title_and_stops_on_ambiguity(monkeypatch):
    from types import SimpleNamespace

    monkeypatch.setattr(computer_windows, "sys", SimpleNamespace(platform="win32"))
    windows = [
        {"id": "win32:1:2", "title": "Notes 1", "app_name": "Text"},
        {"id": "win32:3:4", "title": "Notes", "app_name": "Text"},
    ]
    selected: list[Any] = []
    monkeypatch.setattr(computer_windows, "list_desktop_windows", lambda **_: windows)
    monkeypatch.setattr(computer_windows, "activate_window_target", _record(selected))
    assert computer_windows.focus_window_by_query("Text")["focus_lost"]
    assert selected == []
    assert computer_windows.focus_window_by_query("Notes")["ok"] and selected == [windows[1]]
    windows[0]["title"] = "Notes"
    assert computer_windows.focus_window_by_query("Notes")["focus_lost"] and len(selected) == 1
    assert computer_windows.focus_window_by_query("win32:1:2")["ok"]
    assert selected == [windows[1], windows[0]]


@pytest.mark.parametrize(
    ("name", "content", "code"),
    [
        ("sample.json", b'{"total":NaN}', "invalid_content"),
        ("sample.json", b"{}", "file_verified"),
        ("sample.txt", b"fake\0binary", "invalid_content"),
        ("sample.txt", b"\xef\xbb\xbf   \n", "empty_file"),
        ("sample.pdf", b"%PDF-no-ending", "invalid_pdf"),
    ],
)
def test_non_tabular_artifacts_must_match_the_advertised_format(tmp_path, name, content, code):
    probe = computer_outcome.bind_outcome("", {"kind": "file", "path": name}, tmp_path)
    (tmp_path / name).write_bytes(content)
    assert probe is not None
    result = probe.observe()
    assert result.code == code and result.verified == (code == "file_verified")


def test_unknown_format_requires_exact_digest(tmp_path):
    payload = b"expected bytes"
    contract = {"kind": "file", "path": "result.bin"}
    with pytest.raises(ValueError):
        computer_outcome.bind_outcome("", contract, tmp_path)
    probe = computer_outcome.bind_outcome(
        "", {**contract, "sha256": hashlib.sha256(payload).hexdigest()}, tmp_path
    )
    (tmp_path / "result.bin").write_bytes(payload)
    assert probe is not None and probe.observe().verified
