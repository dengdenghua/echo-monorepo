"""Review-triggered local resumption stays opt-in, bound and single-use."""

from __future__ import annotations

import json
import os
import sys
from dataclasses import replace
from types import SimpleNamespace

import pytest

from runtime.execution.misc.desktop_request import LOCAL_REVIEW, desktop_request, split_reviews
from runtime.execution.misc.desktop_rows import IMPORT_TABLES
from runtime.execution.suckers import computer_local_review as local
from runtime.execution.suckers import computer_workflow_resume as resume
from runtime.execution.suckers.computer_workflow import FileWorkflow

WIN = pytest.mark.skipif(sys.platform != "win32", reason="Windows DPAPI and file dispositions")
GOAL = "在已打开的 Windows 窗口中创建下列文件：北区.csv、核对.tsv。\n使用窗口「输入区」负责 CSV，「核对区」负责 TSV。\n核对.tsv 依赖 北区.csv。"
STOP = "核验完第 1 份文件后暂停，等我说继续。"
CHECK = "逐行核对：北区.csv → 核对.tsv，列为“编号”和“金额”。"
OWNER = "a" * 64
SCOPE = "b" * 64
FRONT = "c" * 64
WINDOW = "d" * 64
FILES = {
    "kind": "files",
    "files": [
        {"path": "北区.csv"},
        {"path": "核对.tsv", "match_rows": {"sources": [1], "columns": ["编号", "金额"]}},
    ],
}


def _text(option=LOCAL_REVIEW[0]):
    return "\n".join([GOAL, STOP + option, IMPORT_TABLES[0], CHECK])


def sample():
    return resume._Progress(
        FRONT,
        (1, 2),
        {1: "e" * 64},
        {1: set(), 2: {1}},
        {2: {1}},
        (1, 2),
        "model",
        2,
        {2: frozenset([WINDOW])},
        True,
        frozenset([WINDOW]),
        None,
        {2: "f" * 64},
    )


def vault(folder, *, owner=OWNER, scope=SCOPE, permissions=None):
    return local.LocalReview.create(
        folder.resolve(),
        owner,
        scope,
        permissions or SimpleNamespace(allows_write=lambda p: p.parent == folder),
        FILES,
        (1,),
    )


@pytest.mark.parametrize("suffix", ["", *LOCAL_REVIEW])
def test_permission_is_an_exact_review_suffix_and_never_part_of_the_planning_goal(suffix):
    job = desktop_request(_text(suffix))
    assert job and job.conditions() == FILES and job.table_dialogs
    assert job.encrypted_review == bool(suffix)
    clean, after = split_reviews(job.instructions, len(job.paths))
    assert after == (1,) and clean.endswith(IMPORT_TABLES[0])
    assert not any(k in clean for k in LOCAL_REVIEW)
    continued = desktop_request(
        "继续", {"conversation_messages": [{"role": "user", "content": _text(suffix)}]}
    )
    assert continued and continued.resume and continued.encrypted_review == bool(suffix)
    english = (
        "Plan.\nPause after verifying file 1 and wait for me to continue. "
        + LOCAL_REVIEW[1]
        + "\n"
        + IMPORT_TABLES[1]
    )
    assert split_reviews(english, 2) == ("Plan.\n" + IMPORT_TABLES[1], (1,))


def test_no_grant_for_missing_review_wrong_position_or_no_dialogs():
    for invalid in [
        _text().replace(STOP, ""),
        _text().replace(IMPORT_TABLES[0] + "\n", ""),
        _text(LOCAL_REVIEW[0] * 2),
        _text("\n" + LOCAL_REVIEW[0]),
        _text().replace("30 分钟", "90 分钟"),
        _text().replace("第 1 份", "第 2 份"),
        _text().replace(CHECK, ""),
    ]:
        assert desktop_request(invalid) is None


def test_packet_has_no_names_and_cannot_override_order_outputs_or_current_row_rules():
    raw = local._payload(sample())
    assert not any(part in raw for part in (b".csv", b".tsv", b"Goal", b"Window", b"continue"))
    assert local._decode(raw, FILES, (1,)) == (sample(), True)
    for slot, replacement in [
        (0, "yesterday"),
        (1, True),
        (2, "window"),
        (3, []),
        (3, [WINDOW, WINDOW]),
        (4, [2, 1]),
        (5, [1, 1]),
        (5, [True, 2]),
        (6, 0),
        (6, False),
        (7, []),
        (7, [FRONT, FRONT]),
        (7, ["bad"]),
        (8, [[1, [2]]]),
        (8, [[2, [1]], [2, [1]]]),
        (9, [[2, [FRONT]]]),
        (9, [[1, [WINDOW]]]),
        (10, [[1, "x" * 64]]),
        (10, [[2, "click"]]),
    ]:
        obj = json.loads(raw)
        obj[slot] = replacement
        with pytest.raises(ValueError):
            local._decode(json.dumps(obj).encode(), FILES, (1,))
    with pytest.raises(ValueError):
        local._decode(raw, FILES, (2,))
    with pytest.raises(ValueError):
        local._decode(raw, {"files": [{"path": "a.csv"}, {"path": "b.tsv"}]}, (1,))
    for bad in (
        replace(sample(), new_files=False),
        replace(sample(), mode="declared"),
        replace(sample(), table=resume.TableCheckpoint((1,), FRONT)),
    ):
        with pytest.raises(ValueError):
            local._payload(bad)


def test_window_identity_also_checks_app_lifetime_for_encrypted_tasks(tmp_path, monkeypatch):
    flow = FileWorkflow.bind(FILES, tmp_path)
    flow.started = set()
    flow.goal = _text()
    options = {"Source": (3, 22), "Output": (4, 23)}
    epochs = {22: "early", 23: "early"}
    monkeypatch.setattr(local, "process_stamp", lambda pair: epochs[pair[1]])
    assert flow.check_windows(options)
    assert flow.check_windows(dict(reversed(list(options.items()))))
    epochs[23] = "different launch"
    assert not flow.check_windows(options)


@WIN
def test_process_stamp_needs_a_live_window_of_the_original_process():
    import win32gui

    # Invisible, message-only window on this test's thread.
    hwnd = win32gui.CreateWindow("Static", "echo-review", 0, 0, 0, 0, 0, -3, 0, 0, None)
    try:
        stamp = local.process_stamp((hwnd, os.getpid()))
        assert stamp == local.process_stamp((hwnd, os.getpid()))
        with pytest.raises(ValueError):
            local.process_stamp((hwnd, os.getpid() + 1))
    finally:
        win32gui.DestroyWindow(hwnd)
    with pytest.raises(ValueError):
        local.process_stamp((hwnd, os.getpid()))


@WIN
def test_exclusive_new_file_readback_and_one_claim_from_fresh_registry(tmp_path):
    first, second = resume.DesktopCheckpoints(), resume.DesktopCheckpoints()
    receipt = vault(tmp_path)
    slot, empty = first.claim(OWNER, SCOPE, False)
    assert not empty and not receipt.path.exists()
    assert first.close(OWNER, slot, sample(), disk=receipt)
    encrypted = receipt.path.read_bytes()
    assert encrypted.startswith(local._MAGIC) and local._payload(sample()) not in encrypted
    with pytest.raises(ValueError):
        receipt.save(sample())
    assert receipt.path.read_bytes() == encrypted
    for other in (vault(tmp_path, owner="0" * 64), vault(tmp_path, scope="0" * 64)):
        with pytest.raises(ValueError):
            second.claim(OWNER, SCOPE, True, disk=other)
    with pytest.raises(ValueError, match="refocus permission required"):
        second.claim(OWNER, SCOPE, True, disk=receipt, require_foreground="f" * 64)
    assert receipt.path.read_bytes() == encrypted
    assert receipt.load() == sample()
    current, summary = second.claim(OWNER, SCOPE, True, disk=receipt, require_foreground=FRONT)
    assert summary == sample() and not receipt.path.exists()
    with pytest.raises(ValueError):
        first.claim(OWNER, SCOPE, True, disk=receipt)
    assert not second.close(OWNER, current, None)
    receipt.path.write_bytes(encrypted)
    with pytest.raises(ValueError):
        receipt.load(claim=True)
    assert receipt.path.read_bytes() == encrypted


@WIN
def test_unknown_contents_and_changed_permissions_cannot_be_consumed_or_replaced(tmp_path):
    permission = SimpleNamespace(allows_write=lambda path: True)
    receipt = vault(tmp_path, permissions=permission)
    receipt.save(sample())
    before = receipt.path.read_bytes()
    permission.allows_write = lambda path: False
    with pytest.raises(ValueError):
        receipt.load(claim=True)
    with pytest.raises(ValueError):
        vault(tmp_path, permissions=permission)
    assert receipt.path.read_bytes() == before
    permission.allows_write = lambda path: True
    for changed in (
        b"user-data",
        before[:48],
        before[:-1] + bytes([before[-1] ^ 1]),
        b"0" * (local._MAX + 1),
    ):
        receipt.path.write_bytes(changed)
        with pytest.raises(ValueError):
            receipt.load(claim=True)
        with pytest.raises(ValueError):
            receipt.save(sample())
        assert receipt.path.read_bytes() == changed


@WIN
def test_hardlink_is_not_a_capability(tmp_path):
    saved = vault(tmp_path)
    saved.save(sample())
    alias = tmp_path / "alias"
    alias.hardlink_to(saved.path)
    with pytest.raises(ValueError):
        saved.load(claim=True)
    assert alias.read_bytes() == saved.path.read_bytes()


@WIN
@pytest.mark.parametrize("seconds", [1800, -5])
def test_deadline_cannot_be_extended_by_a_preview_or_clock_change(tmp_path, monkeypatch, seconds):
    receipt = vault(tmp_path)
    receipt.save(sample())
    assert receipt.load() == sample()
    now = local.time.time()
    monkeypatch.setattr(local.time, "time", lambda: now + seconds)
    with pytest.raises(ValueError):
        receipt.load()
    assert receipt.path.exists()
    with pytest.raises(ValueError):
        receipt.load(claim=True)
    assert not receipt.path.exists()


@WIN
@pytest.mark.parametrize(
    "change", ["ok", "output", "pending", "permission", "thread", "model", "refocus", "switched"]
)
def test_fresh_turn_rechecks_current_scope_and_every_output(tmp_path, monkeypatch, change):
    import hashlib

    root = tmp_path.resolve()
    grant = SimpleNamespace(allows_write=lambda p: p.parent == root)
    task = SimpleNamespace(
        tenant_id="one",
        actor_id="a",
        thread_id="t",
        goal=_text(),
        authorization_intent=None,
        permissions=grant,
    )
    session = SimpleNamespace(actor="a", thread_id="t")
    monkeypatch.setattr(resume, "current_session", lambda: session)
    monkeypatch.setattr(resume, "host_task", lambda: task)
    job = desktop_request(_text())
    assert job
    planner = SimpleNamespace(model="local")
    front = (10, 100)
    args = [
        FILES,
        root,
        root / ".desktop-frames",
        job.instructions,
        planner,
        front,
        lambda: False,
        lambda _: True,
    ]
    start = resume.DesktopTurn(resume.DesktopCheckpoints(planner))
    assert start.restore(*args) is None
    flow = FileWorkflow.bind(FILES, root)
    flow.mode = "model"
    flow.goal = job.instructions
    flow.proposal = (1, 2)
    flow.decisions = 1
    flow.window_set = frozenset([WINDOW])
    flow.saved_windows = {2: frozenset([WINDOW])}
    path = root / job.paths[0]
    raw = "编号,金额\n007,12\n".encode()
    path.write_bytes(raw)
    flow.confirmed = {1: hashlib.sha256(raw).hexdigest()}
    assert start.boundary(flow, front)
    result = start.finish(dict(status="needs_user_takeover", reason="desktop_review_pause"))
    assert result.get("encrypted_review") and result["verified_files"] == 1
    pending = root / job.paths[1]
    (receipt,) = root.glob(".echo-desktop-*.dpapi")
    sealed = receipt.read_bytes()
    task.goal = "继续"
    trial = resume.DesktopTurn(resume.DesktopCheckpoints(planner), resume=True)
    if change == "output":
        path.write_bytes(raw.replace(b"12", b"13"))
    elif change == "pending":
        pending.write_bytes(raw)
    elif change == "thread":
        task.thread_id = "another"
    elif change == "permission":
        grant.allows_write = lambda p: p != pending
    elif change == "model":
        planner.model = "other"
    elif change in {"refocus", "switched"}:
        args[5] = (21, 21)
        if change == "refocus":
            task.goal = "继续并切回原窗口"
    if change in {"refocus", "ok"}:
        restored = trial.restore(*args)
        assert restored and restored.confirmed == flow.confirmed and restored.order == (1, 2)
        assert bool(trial.refocus) == (change == "refocus") and not receipt.exists()
        if change == "refocus":
            options = {"Initial": front, "Other": (21, 21)}
            assert trial.original_window(options) == ("Initial", front)
            assert trial.original_window(options) is None
    else:
        message = {
            "output": "confirmed output changed",
            "pending": "pending output already exists",
            "switched": "refocus permission required",
            "permission": "outside the authorized task scope",
        }.get(change, "checkpoint missing or mismatched")
        with pytest.raises(ValueError, match=message):
            trial.restore(*args)
        if change in {"output", "pending"}:
            assert not receipt.exists()
        else:
            assert receipt.read_bytes() == sealed
    assert pending.exists() == (change == "pending")
    assert path.read_bytes() == (raw.replace(b"12", b"13") if change == "output" else raw)
