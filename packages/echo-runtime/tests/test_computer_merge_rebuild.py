"""Missing unsaved imports require an exact grant and a second review before saving."""

from __future__ import annotations

import hashlib
import json
from dataclasses import replace
from types import SimpleNamespace
from typing import Any

import pytest

from runtime.execution.misc.computer_evidence import model_receipt, review_counts, stop_message
from runtime.execution.misc.desktop_intent import (
    is_desktop_continuation,
    requests_desktop_refocus,
    requests_table_rebuild,
)
from runtime.execution.misc.desktop_request import LOCAL_REVIEW, desktop_request
from runtime.execution.suckers import computer_local_review as local
from runtime.execution.suckers import computer_table_dialogs as dialogs
from runtime.execution.suckers import computer_workflow_resume as resume
from runtime.execution.suckers.computer_workflow import FileWorkflow
from runtime.execution.suckers.research_contract import fingerprint
from tests.test_computer_local_review import WIN
from tests.test_computer_merge_review import TASK, progress

START = "重新导入暂停时的来源表并再次暂停"
ASK = "切回原窗口，" + START
EN = "Reimport the paused source tables and pause again"
FRONT = (12, 121)
PARTIAL = "只补回缺失的 1 份来源表并再次暂停"
PARTIAL_EN = "Reimport only the missing source tables (1) and pause again"
WINDOWS = {"核对区": FRONT, "输入区": (13, 141)}


@pytest.mark.parametrize(
    "text,focus",
    [
        (START, False),
        (ASK, True),
        (EN, False),
        ("Refocus the original window, " + EN.lower() + ".", True),
        (PARTIAL, False),
        (
            "Refocus the original window, reimport only the missing source tables (6) and pause again.",
            True,
        ),
    ],
)
def test_grant_requires_the_last_durable_merge(text, focus):
    assert requests_table_rebuild(text) and is_desktop_continuation(text, explicit=True)
    assert requests_desktop_refocus(text) is focus
    history = [dict(role="user", content=s) for s in (TASK, "继续")]
    req = desktop_request(text, {"conversation_messages": history})
    assert req and req.resume and req.import_after == 2
    history[0]["content"] = TASK.replace(LOCAL_REVIEW[0], "")
    assert not desktop_request(text, {"conversation_messages": history})


@pytest.mark.parametrize(
    "text",
    [
        "继续",
        "继续并切回原窗口",
        "重新导入",
        "不要" + ASK,
        ASK + "并直接保存",
        EN + " and save",
        "Continue.",
        START + "，覆盖旧文件",
        "只需" + START,
        "Just " + EN,
        "只补回缺失的 0 份来源表并再次暂停",
        "Reimport only the missing source tables (7) and pause again",
        "不要只补回缺失的 2 份来源表并再次暂停",
        "只补回缺失的 ２ 份来源表并再次暂停",
        "只补回缺失的 3 份来源表并再次暂停，直接保存",
    ],
)
def test_shortcuts_and_negations_do_not_authorize_repeating_an_import(text):
    assert not requests_table_rebuild(text)


def test_empty_only_review_is_separate_from_a_loaded_merge():
    record: dict[str, Any] = dict(
        ok=False,
        status="needs_user_takeover",
        reason="desktop_review_pause",
        resume="last",
        verified_files=3,
        total_files=4,
        review_missing=2,
        encrypted_review=True,
        can_refocus=True,
    )
    assert review_counts(record) == (3, 4)
    assert model_receipt(record)["review_missing"] == 2
    for zh, phrase in [(True, ASK), (False, EN.lower())]:
        s = stop_message(record["status"], record["reason"], chinese=zh, receipt=record)
        assert phrase in s
        command = s.split("```text\n")[1].removesuffix("\n```")
        assert command == (ASK if zh else "Refocus the original window, " + EN.lower())
        assert requests_table_rebuild(command) and requests_desktop_refocus(command)
    changes: list[dict[str, object]] = [
        dict(review_imported=2),
        dict(review_missing=True),
        dict(verified_files=2),
        dict(encrypted_review=False),
        dict(review_missing=3),
        dict(can_refocus=False),
    ]
    for changed in changes:
        assert not review_counts({**record, **changed})


def test_only_a_digest_and_a_boolean_extend_prior_packets_and_the_deadline_does_not_move(
    monkeypatch,
):
    job = desktop_request(TASK)
    before = progress()
    first = replace(before, table=replace(before.table, blank="1" * 64))

    def pack(obj):
        return local._payload(obj, import_after=2)

    def read(buf):
        return local._decode(buf, job.conditions(), (1,), import_after=2)

    loaded, live = read(pack(first))
    assert live and loaded == first
    issued, tick = loaded.issued
    monkeypatch.setattr(local.time, "time", lambda: issued + 1789)
    monkeypatch.setattr(local.time, "monotonic", lambda: tick + 1789)
    changed = replace(loaded, table=replace(loaded.table, emptied=True))
    raw = pack(changed)
    assert read(raw) == (changed, True)
    assert json.loads(raw)[:2] == [issued, tick]
    for extra in [
        None,
        ["title", False],
        ["a" * 64, 1],
        ["b" * 64, True, False],
        ["f" * 64],
        ["A" * 64, True],
    ]:
        data = json.loads(raw)
        data[-1] = data[-1][:2] + (extra if extra else [extra])
        with pytest.raises(ValueError):
            read(json.dumps(data).encode())
    monkeypatch.setattr(local.time, "monotonic", lambda: tick + 1800)
    assert read(raw) == (changed, False)


def test_prior_control_digests_are_ordered_bounded_and_never_persist_names():
    job = desktop_request(TASK)
    sample = progress()
    proof = replace(sample.table, blank="1" * 64, snapshots=("2" * 64, "3" * 64), retained=1)
    packet = replace(sample, table=proof)
    raw = local._payload(packet, import_after=2)

    def read(payload):
        return local._decode(payload, job.conditions(), (1,), import_after=2)

    assert read(raw) == (packet, True)
    assert not any(path in raw.decode() for path in job.paths)
    for bad in [
        replace(proof, emptied=True),
        replace(proof, snapshots=("f" * 64,)),
        replace(proof, snapshots=proof.snapshots + ("4" * 64,)),
        replace(proof, snapshots=("f" * 64,) * 2),
        replace(proof, snapshots=("1" * 64, "f" * 64)),
        replace(proof, snapshots=("bad", "b" * 64)),
        *(replace(proof, retained=i) for i in [True, 0.5, 2, 3, -1, "1"]),
    ]:
        with pytest.raises(ValueError):
            read(local._payload(replace(packet, table=bad), import_after=2))
    for deleted in ("blank", "snapshots"):
        with pytest.raises(ValueError):
            local._payload(replace(packet, table=replace(proof, **{deleted: None})), import_after=2)


def test_retained_count_cannot_masquerade_as_a_new_import():
    point = dict(
        ok=False,
        status="needs_user_takeover",
        reason="desktop_review_pause",
        resume="last",
        verified_files=10,
        total_files=11,
        review_missing=3,
        review_retained=1,
        encrypted_review=True,
        can_refocus=True,
    )
    assert review_counts(point) == (10, 11)
    assert model_receipt(point)["review_retained"] == 1
    for changes in (
        {"review_retained": True},
        {"review_retained": 0},
        {"review_retained": 5},
        {"review_missing": 0},
        {"review_imported": 2},
        {"review_missing": True},
        {"verified_files": 4, "total_files": 5},
        {"can_refocus": False},
    ):
        altered = {**point, **changes}
        assert not review_counts(altered)
        assert "review_retained" not in model_receipt(altered)
    del point["review_missing"]
    assert not review_counts(point)


def controls(*loaded):
    labels = [
        "另存为…",
        "导入表格…",
        "帮助",
        *(["已导入：" + n for n in loaded] or ["核对区", "未导入文件"]),
    ]
    return [
        dict(
            index=i,
            automation_id=str(i),
            name=name,
            control_type="Button" if i < 4 else "Text",
            enabled=True,
            center=dict(x=i * 30, y=15),
        )
        for i, name in enumerate(labels, 1)
    ]


def _ready(tmp_path, monkeypatch):
    root = tmp_path.resolve()
    grant = SimpleNamespace(
        allows_write=lambda p: p.parent == root, allows_read=lambda p: p.parent == root
    )
    task = SimpleNamespace(
        tenant_id="t",
        actor_id="u",
        thread_id="a",
        goal=TASK,
        authorization_intent=None,
        permissions=grant,
    )
    monkeypatch.setattr(dialogs, "host_task", lambda: task)
    monkeypatch.setattr(resume, "host_task", lambda: task)
    monkeypatch.setattr(
        resume, "current_session", lambda: SimpleNamespace(actor="u", thread_id="a")
    )
    monkeypatch.setattr(local, "process_stamp", lambda w: fingerprint(w))
    req = desktop_request(TASK)
    planner = SimpleNamespace(model="test")

    def enter(msg):
        task.goal = msg
        turn = resume.DesktopTurn(resume.DesktopCheckpoints(planner), resume=msg != TASK)
        flow = turn.restore(
            req.conditions(),
            root,
            root / ".desktop-frames",
            req.instructions,
            planner,
            FRONT,
            lambda: False,
            lambda _: True,
        )
        if flow:
            turn.track_creations(flow)
            flow.active_window = FRONT
        return turn, flow

    start, _ = enter(TASK)
    flow = FileWorkflow.bind(req.conditions(), root)
    flow.mode = "model"
    flow.goal = req.instructions
    flow.proposal = flow.order
    flow.decisions = 2
    flow.active_window = FRONT
    start.track_creations(flow)
    assert flow.check_windows(WINDOWS)
    for i, name in enumerate(req.paths[:3], 1):
        data = f"编号,金额\n00{i},{i * 5}\n".encode()
        (root / name).write_bytes(data)
        flow.confirmed[i] = hashlib.sha256(data).hexdigest()
    start.track_creations(flow)
    tables = dialogs.TableDialogs.bind(flow, root)
    assert tables is not None
    names = (req.paths[2], req.paths[0])
    tables.blank = dialogs._empty_signature(controls(), "核对区", FRONT, flow)
    assert tables.blank

    def pause(turn):
        return turn.finish(
            dict(status="needs_user_takeover", reason="desktop_review_pause", ok=False)
        )

    return root, req, planner, start, flow, tables, names, enter, pause


@WIN
@pytest.mark.parametrize(
    "change",
    [
        "none",
        "suffix",
        "label",
        "button",
        "resized",
        "unknown",
        "hidden",
        "new_edit",
        "before_dialog",
        "after_loss",
        "new_source",
        "dupe",
        "cancel",
        "lost_all",
    ],
)
def test_rollback_only_to_an_import_state_we_saw(tmp_path, monkeypatch, change):
    root, req, planner, start, flow, tables, names, enter, pause = _ready(tmp_path, monkeypatch)
    monkeypatch.setattr(dialogs, "finish_launcher", lambda *args: True)

    def emulate_open(tables, name):
        index = req.paths.index(name) + 1
        tables.source = dialogs.TableSource(FRONT, "核对区", root, name, flow.confirmed[index])
        view = controls(*tables.loaded, name)
        assert tables.opened(None, lambda: FRONT, lambda: True, lambda _: True, lambda: ("", view))

    for name in names:
        emulate_open(tables, name)
    seal = tables.mark
    assert seal and len(seal.snapshots) == 2
    assert start.boundary(flow, FRONT, table=seal)
    assert pause(start)["review_imported"] == 2
    issued = start._disk.load().issued
    with pytest.raises(ValueError):
        enter(PARTIAL)
    turn, flow = enter("继续")
    tables = dialogs.TableDialogs.bind(flow, root, turn.table)
    assert tables is not None
    active = controls(names[0])
    if change == "suffix":
        active = controls(names[1])
    elif change == "label":
        active[-1]["automation_id"] = "100"
    elif change == "button":
        active[2]["name"] = "取消"
    elif change == "resized":
        active[-1]["center"]["x"] += 4
    elif change == "unknown":
        active = controls(req.paths[1])
    elif change == "hidden":
        active[-1]["offscreen"] = True
    elif change == "new_edit":
        active.append(dict(active[1], name="Notes", control_type="Edit"))
    elif change == "dupe":
        active = controls(names[0], names[0])
    if change in {"suffix", "label", "button", "unknown", "hidden", "new_edit", "dupe"}:
        with pytest.raises(ValueError):
            turn.check_merge(tables, WINDOWS, active, lambda: False)
        assert "resume" not in pause(turn)
        return

    for attempt in range(2):
        assert turn.check_merge(tables, WINDOWS, active, lambda: False)
        result = pause(turn)
        assert result["review_missing"] == result["review_retained"] == 1
        assert "review_imported" not in result and turn._disk.load().issued == issued
        assert review_counts(result) == (3, 4)
        for zh in (False, True):
            reply = stop_message(
                result["status"], result["reason"], chinese=zh, receipt=model_receipt(result)
            )
            command = reply.split("```text\n")[1].removesuffix("\n```")
            assert command == (
                "切回原窗口，" + PARTIAL
                if zh
                else "Refocus the original window, " + PARTIAL_EN.lower()
            )
            assert requests_table_rebuild(command) and requests_desktop_refocus(command)
        for wrong in (ASK, PARTIAL.replace(" 1 ", " 2 ")):
            with pytest.raises(ValueError):
                enter(wrong)
        assert turn._disk.load().issued == issued
        turn, flow = enter("继续" if attempt == 0 else PARTIAL_EN)
        tables = dialogs.TableDialogs.bind(flow, root, turn.table)
        assert tables is not None
    if change == "new_source":
        (root / names[1]).write_bytes(b"ID,Price\n1,2\n")
    if change == "after_loss":
        active = controls(*names)
    if change == "lost_all":
        active = controls()
    if change in {"new_source", "after_loss", "lost_all"}:
        with pytest.raises(ValueError):
            turn.check_merge(tables, WINDOWS, active, lambda: False)
        assert "resume" not in pause(turn)
        return
    assert not turn.check_merge(tables, WINDOWS, active, lambda: False)
    assert tables.loaded == names[:1] and tables.rebuild == names
    assert tables.mark and tables.mark.snapshots == seal.snapshots[:1]

    def choose(planner, buttons, inputs, loaded, dest, cancelled):
        assert inputs == names and loaded == names[:1]
        return buttons["B"], names[1]

    monkeypatch.setattr(dialogs, "_choose", choose)
    act = tables.plan(planner, WINDOWS, active, lambda: False)
    assert tables.recheck(act, active, FRONT)
    if change == "before_dialog":
        active[2]["automation_id"] = "new"
        with pytest.raises(ValueError):
            tables.recheck(act, active, FRONT)
        return
    if change == "cancel":
        assert "resume" not in turn.finish({"status": "cancelled"})
        return
    emulate_open(tables, names[1])
    assert tables.loaded == names and not (root / req.paths[-1]).exists()
    assert turn.boundary(flow, FRONT, table=tables.mark)
    assert turn.review_imported(tables.mark)
    assert pause(turn)["review_imported"] == 2
    with pytest.raises(ValueError):
        enter(PARTIAL)
    after, flow = enter("继续")
    tables = dialogs.TableDialogs.bind(flow, root, after.table)
    assert tables is not None
    assert not after.check_merge(tables, WINDOWS, controls(*names), lambda: False)
    assert set(tables.inputs()) - set(tables.loaded) == {req.paths[1]}


@WIN
@pytest.mark.parametrize(
    "change",
    [
        "none",
        "subset",
        "unknown",
        "missing",
        "edit",
        "button",
        "empty_id",
        "hidden",
        "private",
        "format",
        "file",
        "sibling",
        "output",
        "second_reset",
    ],
)
def test_two_cold_resumes_before_any_second_import(tmp_path, monkeypatch, change):
    root, req, planner, start, flow, tables, names, enter, pause = _ready(tmp_path, monkeypatch)
    seal = tables._seal(FRONT, names, dialogs._inventory(controls(*names)))

    assert start.boundary(flow, FRONT, table=seal)
    assert pause(start)["review_imported"] == 2
    issued = start._disk.load().issued
    with pytest.raises(ValueError):
        enter(ASK)
    assert start._disk.load().issued == issued
    turn, flow = enter("继续")
    tables = dialogs.TableDialogs.bind(flow, root, turn.table)
    assert tables is not None
    active = controls()
    if change == "subset":
        active = controls(names[0])
    if change == "unknown":
        active = controls(req.paths[1])
    if change == "missing":
        active.pop()
    if change == "edit":
        active.append(dict(active[0], index=8, name="笔记", control_type="Edit"))
    if change == "button":
        active[0]["automation_id"] = "101"
    if change == "empty_id":
        active[-1]["automation_id"] = "500"
    if change == "hidden":
        active[-1]["offscreen"] = True
    if change == "private":
        active[2]["is_password"] = True
    if change == "format":
        active.append(dict(active[-1], name="导出格式：CSV"))
    if change == "file":
        (root / req.paths[2]).write_bytes(b"X,Y\n1,2\n")
    if change == "output":
        (root / req.paths[-1]).write_bytes(b"occupied")
    windows = {**WINDOWS}
    if change == "sibling":
        windows["输入区"] = (23, 34)
    if change not in {"none", "second_reset"}:
        with pytest.raises(ValueError):
            turn.check_merge(tables, windows, active, lambda: False)
        assert "resume" not in pause(turn)
        return
    assert turn.check_merge(tables, windows, active, lambda: False)
    stopped = pause(turn)
    assert stopped["review_missing"] == 2 and "review_imported" not in stopped
    assert turn._disk.load().issued == issued
    turn, flow = enter(ASK)
    tables = dialogs.TableDialogs.bind(flow, root, turn.table)
    assert tables is not None
    if change == "second_reset":
        with pytest.raises(ValueError):
            turn.check_merge(tables, windows, controls(*names), lambda: False)
        return
    assert not turn.check_merge(tables, windows, active, lambda: False)
    assert tables.rebuild == names and tables.loaded == () and not tables.mark
    offers = []

    def choose(planner, buttons, inputs, loaded, dest, cancelled):
        offers.append(inputs)
        return buttons["B"], inputs[0]

    monkeypatch.setattr(dialogs, "_choose", choose)
    act = tables.plan(planner, windows, active, lambda: False)
    assert offers == [names] and tables.recheck(act, active, FRONT)
    active[-1]["automation_id"] = "changed"
    assert not tables.recheck(act, active, FRONT)
    assert not (root / req.paths[-1]).exists()
    assert not turn._disk.path.exists()


@pytest.mark.parametrize(
    "mode", ["interrupted", "subset", "different", "blank", "missing", "retry", "swapped", "cancel"]
)
def test_rebuild_cannot_be_resumed_as_a_normal_slot(mode, monkeypatch):
    first = progress()
    original = replace(first.table, blank="1" * 64, emptied=True)
    pending = replace(original, positions=tuple(reversed(original.positions)), emptied=False)
    if mode == "subset":
        pending = replace(pending, positions=pending.positions[:1])
    elif mode == "different":
        other = next(i for i in first.confirmed if i not in pending.positions)
        pending = replace(pending, positions=(pending.positions[0], other))
    elif mode == "blank":
        pending = replace(pending, blank="2" * 64)
    elif mode == "missing":
        pending = None
    elif mode in {"retry", "cancel"}:
        pending = original
    saved: list[Any] = []
    store = resume.DesktopCheckpoints()
    turn = resume.DesktopTurn(store, resume=True)
    turn.import_after, turn.table = 2, original
    turn._slot, _ = store.claim("a", "s", False)
    turn._owner = "a"
    monkeypatch.setattr(turn, "_disk", SimpleNamespace(save=saved.append))
    turn._rebuild = mode != "cancel"
    turn._pending = replace(first, table=pending)
    stopped = mode in {"interrupted", "cancel"}
    result = turn.finish(
        dict(
            status="cancelled" if stopped else "needs_user_takeover",
            reason="cancelled" if stopped else "desktop_review_pause",
        )
    )
    if mode == "swapped":
        assert result["review_imported"] == 2
        assert len(saved) == 1 and result["encrypted_review"]
    else:
        assert not saved and "resume" not in result
    with pytest.raises(ValueError):
        store.claim("a", "s", True)
