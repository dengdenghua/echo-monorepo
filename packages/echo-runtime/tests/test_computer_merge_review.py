"""Final-merge checkpoints authorize an unfinished import, never a finished file."""

import json
from dataclasses import replace
from types import SimpleNamespace

import pytest

from runtime.execution.misc.computer_evidence import (
    has_verified_outcome,
    model_receipt,
    review_counts,
)
from runtime.execution.misc.desktop_request import LOCAL_REVIEW, desktop_request, split_reviews
from runtime.execution.misc.desktop_rows import IMPORT_TABLES
from runtime.execution.suckers import computer_local_review as local
from runtime.execution.suckers import computer_workflow_resume as resume
from runtime.sensing.gateway._tool_bridge_loop_results import stop_automation
from tests.test_computer_desktop_request import _in_turn
from tests.test_computer_local_review import FRONT, OWNER, SCOPE, WIN, WINDOW

TASK = """在已打开的 Windows 窗口中创建文件：西区.csv、东区.csv、北区.csv、核对.tsv。
使用窗口「输入区」负责 CSV，「核对区」负责 TSV。
核对.tsv 依赖 西区.csv、东区.csv、北区.csv。
核验完第 1 份文件后暂停，等我说继续。生成最终汇总文件时，导入 2 份来源表后暂停，等我说继续。允许 Echo 在工作区加密暂存进度 30 分钟，重启 Echo 后可继续。
通过系统文件对话框逐一导入核对来源表，再另存为目标文件。
逐行核对：西区.csv、东区.csv、北区.csv → 核对.tsv，列为“编号”和“金额”。"""
MARK = "生成最终汇总文件时，导入 2 份来源表后暂停，等我说继续。"
FILE_MARK = "核验完第 1 份文件后暂停，等我说继续。"
EN = "When producing the final merged file, pause after importing 2 source tables and wait for me to continue."


def progress():
    return resume._Progress(
        window=FRONT,
        order=(3, 2, 1, 4),
        confirmed={1: "1" * 64, 2: "2" * 64, 3: "3" * 64},
        prerequisites={1: set(), 2: set(), 3: set(), 4: {1, 2, 3}},
        model_inputs={4: {1, 2, 3}},
        proposal=(3, 2, 1, 4),
        mode="model",
        decisions=2,
        windows={4: frozenset([WINDOW])},
        new_files=True,
        window_set=frozenset([WINDOW]),
        table=resume.TableCheckpoint((2, 1), "9" * 64),
        survey_commands={4: "f" * 64},
    )


@pytest.mark.parametrize("prefix", ["", FILE_MARK])
@pytest.mark.parametrize("durable", [False, True])
@pytest.mark.parametrize("syntax", [MARK, EN])
def test_clause_is_bound_to_the_host_and_hidden_from_planning(prefix, durable, syntax):
    goal = TASK.replace(FILE_MARK, prefix).replace(MARK, syntax)
    if not durable:
        goal = goal.replace(LOCAL_REVIEW[0], "")
    job = desktop_request(goal)
    assert job and job.import_after == 2 and job.encrypted_review is durable
    assert job.pause_after == ((1,) if prefix else ())
    assert job.review_points == ((1, 3) if prefix else (3,))
    clean, points = split_reviews(job.instructions, len(job.paths))
    assert syntax not in clean and FILE_MARK not in clean and LOCAL_REVIEW[0] not in clean
    assert IMPORT_TABLES[0] in clean and points == job.pause_after


@pytest.mark.parametrize(
    "old,new",
    [
        ("导入 2 份", "导入 0 份"),
        ("导入 2 份", "导入 3 份"),
        ("导入 2 份", "导入 02 份"),
        ("导入 2 份", "导入 8 份"),
        ("导入 2 份", "导入 2.0 份"),
        (MARK, MARK * 2),
        (MARK, MARK + "再按这个窗口操作。"),
        (MARK, MARK + "\n"),
        (FILE_MARK, "核验完第 3 份文件后暂停，等我说继续。"),
        (IMPORT_TABLES[0], ""),
        (MARK + LOCAL_REVIEW[0], LOCAL_REVIEW[0] + MARK),
        ("东区.csv、北区.csv →", "东区.csv →"),
        (MARK, "不要" + MARK),
    ],
)
def test_an_unreachable_or_unapproved_merge_cannot_fall_back_to_normal_execution(old, new):
    assert old in TASK
    assert desktop_request(TASK.replace(old, new)) is None


def test_two_unrelated_merge_targets_do_not_define_the_final_file():
    assert not desktop_request(
        TASK.replace("北区.csv、核对.tsv。", "北区.csv、核对.tsv、预览.tsv。", 1).replace(
            "核对.tsv 依赖", "预览.tsv 和 核对.tsv 依赖"
        )
        + "\n逐行核对：西区.csv、东区.csv、北区.csv → 预览.tsv，列为“编号”和“金额”。"
    )


def test_partial_packet_only_round_trips_for_authorized_predecessors():
    job = desktop_request(TASK)
    before = progress()
    raw = local._payload(before, import_after=2)
    assert local._decode(raw, job.conditions(), (1,), import_after=2) == (before, True)
    assert all(key not in raw for key in (b"csv", b"tsv", b"window", b"amount", b"title"))
    for n in (0, 1, 3, True):
        with pytest.raises(ValueError):
            local._payload(before, import_after=n)
        with pytest.raises(ValueError):
            local._decode(raw, job.conditions(), (1,), import_after=n)
    for replacement in (
        None,
        [],
        [[]],
        [[1, 1], "a" * 64],
        [[1, 2, 3], "a" * 64],
        [[4, 2], "a" * 64],
        [[1, True], "a" * 64],
        [[1, 2], "bad"],
    ):
        packet = json.loads(raw)
        packet[-1] = replacement
        with pytest.raises(ValueError):
            local._decode(json.dumps(packet).encode(), job.conditions(), (1,), import_after=2)
    regular = local._payload(replace(before, table=None))
    with pytest.raises(ValueError):
        local._decode(regular, job.conditions(), (1, 3), import_after=2)
    with pytest.raises(ValueError):
        local._decode(raw, job.conditions(), (1, 3), import_after=2)


@WIN
def test_encrypted_merge_restores_exactly_once_into_a_new_registry(tmp_path):
    job = desktop_request(TASK)

    def vault():
        return local.LocalReview.create(
            tmp_path.resolve(),
            OWNER,
            SCOPE,
            SimpleNamespace(allows_write=lambda p: p.parent == tmp_path),
            job.conditions(),
            job.pause_after,
            import_after=job.import_after,
        )

    store = resume.DesktopCheckpoints()
    slot, saved = store.claim(OWNER, SCOPE, False)
    assert not saved and store.close(OWNER, slot, progress(), disk=vault())
    other = resume.DesktopCheckpoints()
    assert vault().load() == progress()
    with pytest.raises(ValueError, match="refocus permission required"):
        other.claim(OWNER, SCOPE, True, disk=vault(), require_foreground="1" * 64)
    assert vault().path.exists()
    _, saved = other.claim(OWNER, SCOPE, True, disk=vault(), require_foreground=FRONT)
    assert saved == progress() and not vault().path.exists()
    with pytest.raises(ValueError):
        resume.DesktopCheckpoints().claim(OWNER, SCOPE, True, disk=vault())


@pytest.mark.parametrize(
    "mode", ["ok", "missing", "extra", "bool", "position", "count", "complete", "cipher", "grant"]
)
def test_only_correct_host_receipt_reports_a_partial_merge(tmp_path, mode):
    goal = TASK if mode != "grant" else TASK.replace(MARK, "")
    job = desktop_request(goal)
    assert job
    args = {"goal": job.instructions, "expected": job.conditions()}
    receipt = dict(
        ok=False,
        status="needs_user_takeover",
        reason="desktop_review_pause",
        resume="last",
        verified_files=3,
        total_files=4,
        review_imported=2,
        encrypted_review=True,
        can_refocus=True,
    )
    if mode == "missing":
        del receipt["review_imported"]
    elif mode == "extra":
        receipt["review_imported"] = 3
    elif mode == "bool":
        receipt["review_imported"] = True
    elif mode == "position":
        receipt["verified_files"] = 1
    elif mode == "count":
        receipt["review_imported"] = 1
    elif mode == "complete":
        receipt["verified_files"] = 4
    elif mode == "cipher":
        receipt["encrypted_review"] = False
    if mode == "ok":
        assert review_counts(receipt) == (3, 4)
        assert not has_verified_outcome("computer_use_loop", receipt)
    calls = []
    ctx = SimpleNamespace(
        intent=SimpleNamespace(normalized_goal=goal),
        round_tool_calls=[SimpleNamespace(name="computer_use_loop", input=args)],
        tool_result_blocks=[{"content": json.dumps(model_receipt(receipt))}],
        _external_cancellation_seen=False,
        _automation_steered=False,
        _automation_sections=0,
        _intent_user_context={},
        _started_at=0,
        _total_in_tokens=1,
        _total_out_tokens=1,
        round_i=0,
        _capture_steering=lambda **kw: False,
        _finalize_native_trajectory=lambda **kw: calls.append(kw),
    )
    with _in_turn(tmp_path, goal):
        messages = list(stop_automation(ctx, "needs_user_takeover", "desktop_review_pause"))
    assert calls == [{"success": False, "disposition": "paused" if mode == "ok" else "failed"}]
    assert ("已导入 2 份来源表，尚未保存" in messages[0][1]) == (mode == "ok")
    assert ("3/4" in messages[0][1]) == (mode == "ok")
