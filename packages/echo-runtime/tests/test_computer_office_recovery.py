"""Recovery of verified artifacts never restores an approval, a plan or a path."""

from __future__ import annotations

import hashlib
import os
import subprocess
import sys
from dataclasses import replace
from types import SimpleNamespace

import pytest

from runtime.execution.misc.report_review_intent import (
    RECOVERY_EN,
    RECOVERY_ZH,
    REVIEW_EN,
    REVIEW_ZH,
    restart_requested,
    split_hold,
)
from runtime.execution.suckers import windows_report as writer
from runtime.execution.suckers.browser_research import PageProof, ResearchState
from runtime.execution.suckers.office_checkpoint import OfficeCheckpoint, _Part, _Snapshot
from runtime.execution.suckers.office_recovery import (
    LocalReportCache,
    _packet,
    _unpack,
    source_fingerprint,
)
from runtime.execution.suckers.registry import SkillRegistry
from runtime.execution.suckers.research_contract import ResearchStop, RunLog
from runtime.execution.suckers.research_delivery import STANDARD, PreviewRevision
from runtime.execution.tool_spec_builder import build_anthropic_tool_specs
from runtime.sensing.gateway._research_answer import review_before_writing
from tests.test_computer_report_review import _GOAL, _REQUEST, _TOOL, _session
from tests.test_computer_research import _PLAN, _URL, Answers, service
from tests.test_computer_research import pages as pages

_WIN = pytest.mark.skipif(
    sys.platform != "win32", reason="Requires user-scope Windows data protection"
)
_BINDING = "a" * 64
_PROOF = "b" * 64
_ASK = _REQUEST + RECOVERY_ZH
_DATA = b"Verified test sheet. No user data."
_DIGEST = hashlib.sha256(_DATA).hexdigest()
_SAMPLE = _Snapshot(_BINDING, (), (_Part(STANDARD[0], _DIGEST, _DATA),))


def _log():
    return RunLog(lambda: False)


def _local(path, *, proof=_PROOF, identity="one", allow=True):
    return LocalReportCache.create(
        path.resolve(),
        identity,
        proof,
        SimpleNamespace(allows_write=lambda p: allow and p.parent == path.resolve()),
    )


def _read(cache):
    return cache.load(_BINDING, [], STANDARD, _log())


def test_only_a_complete_opt_in_after_a_hold_changes_the_mode():
    for permission in (REVIEW_ZH + RECOVERY_ZH, REVIEW_EN + " " + RECOVERY_EN):
        main, hold = split_hold("do this. " + permission)
        assert main == "do this." and hold == permission and restart_requested(hold)
    for raw in (
        _REQUEST,
        "OK." + RECOVERY_ZH,
        "OK." + REVIEW_EN + RECOVERY_ZH,
        "OK." + REVIEW_ZH + RECOVERY_ZH.replace("30", "31"),
        _ASK + "不要保留",
        "「" + _ASK + "」",
        "OK." + REVIEW_EN + " " + RECOVERY_EN + " Do more.",
    ):
        assert not restart_requested(split_hold(raw)[1])


def test_all_sources_even_unselected_values_are_bound_but_turn_counters_are_not():
    state = ResearchState(proofs=[[PageProof(_URL, "page-data", "entry")]], steps=2)
    old = source_fingerprint(state)
    assert source_fingerprint(replace(state, steps=9, preview_approved=True)) == old
    refreshed = replace(state, preview_code="new", preview_revision=PreviewRevision(2, (0, 1)))
    assert source_fingerprint(refreshed) == old
    state.proofs[0][0] = replace(state.proofs[0][0], digest="other-row")
    assert source_fingerprint(state) != old
    assert source_fingerprint(ResearchState(sides=(state,))) != source_fingerprint(ResearchState())


def test_different_proofs_deadlines_corruption_and_file_order():
    data = _packet(_SAMPLE, _PROOF, 100)

    def restore(raw=data, expected=STANDARD, now=1899):
        return _unpack(raw, _BINDING, _PROOF, expected, [], now)[0]

    assert restore() == _SAMPLE and restore(now=1900) is None
    assert _unpack(data, "f" * 64, _PROOF, STANDARD, [], 101) == (None, 0)
    assert _unpack(data, _BINDING, "f" * 64, STANDARD, [], 101) == (None, 0)
    with pytest.raises(ResearchStop):
        restore(now=99)
    with pytest.raises(ResearchStop):
        restore(expected=STANDARD[::-1])
    for raw in (
        b"",
        data[:41],
        data[:-1],
        data + b"!",
        data[:-1] + b"!",
        data[:72] + b"\xff" + data[73:],
    ):
        with pytest.raises(ResearchStop):
            restore(raw)
    with pytest.raises(ResearchStop):
        _packet(
            replace(_SAMPLE, parts=(replace(_SAMPLE.parts[0], name="../data.xlsx"),)), _PROOF, 1
        )


@_WIN
def test_fresh_process_can_use_identical_bytes_without_receiving_a_permission_or_filename(tmp_path):
    cache = _local(tmp_path)
    assert not _read(cache) and not list(tmp_path.iterdir())
    cache.save(_SAMPLE, _log())
    raw = cache.path.read_bytes()
    assert _DATA not in raw and _BINDING.encode() not in raw and STANDARD[0].encode() not in raw
    child = """
from pathlib import Path
from tests.test_computer_office_recovery import _local, _read, _SAMPLE
import sys
cache=_local(Path(sys.argv[1]))
assert _read(cache)==_SAMPLE
cache.discard()
print("verified")
"""
    result = subprocess.run(
        [sys.executable, "-B", "-c", child, str(tmp_path)],
        capture_output=True,
        text=True,
        timeout=45,
    )
    assert result.returncode == 0 and result.stdout.strip() == "verified", result.stderr
    assert not list(tmp_path.iterdir())


@_WIN
def test_scope_integrity_and_live_permissions_are_required(tmp_path):
    cache = _local(tmp_path)
    _read(cache)
    cache.save(_SAMPLE, _log())
    raw = cache.path.read_bytes()
    other = _local(tmp_path, identity="other")
    assert not _read(other)
    other.path.write_bytes(raw)
    with pytest.raises(ResearchStop):
        _read(other)
    assert other.path.read_bytes() == raw
    with pytest.raises(ResearchStop):
        _local(tmp_path, allow=False)
    cache.path.write_bytes(raw[:90] + bytes([raw[90] ^ 1]) + raw[91:])
    with pytest.raises(ResearchStop):
        _read(_local(tmp_path))
    with pytest.raises(ResearchStop):
        cache.discard()
    assert cache.path.exists()
    cache.path.write_bytes(raw)
    assert _read(_local(tmp_path, proof="d" * 64)) is None
    assert not cache.path.exists()


@_WIN
def test_unknown_files_links_and_changed_directory_are_never_replaced(tmp_path):
    root = tmp_path / "box"
    root.mkdir()
    c = _local(root)
    _read(c)
    c.path.write_bytes(b"keep")
    with pytest.raises(ResearchStop):
        c.save(_SAMPLE, _log())
    assert c.path.read_bytes() == b"keep"
    root.rename(tmp_path / "old")
    root.mkdir()
    with pytest.raises(ResearchStop):
        _read(c)
    assert not list(root.iterdir())
    other = tmp_path / "other"
    other.write_bytes(b"important")
    new = _local(root)
    os.link(other, new.path)
    with pytest.raises(ResearchStop):
        _read(new)
    assert other.read_bytes() == b"important"


@_WIN
def test_restarted_service_must_collect_display_and_get_fresh_confirmation(
    pages, tmp_path, monkeypatch
):
    html, visits = pages
    saves = []
    monkeypatch.setattr(writer, "require_office", lambda _: None)

    def write(target, plan, rows, *a, **kw):
        checkpoint = kw["checkpoint"]
        assert isinstance(checkpoint, OfficeCheckpoint) and checkpoint.local
        stage = tmp_path / "stage"
        stage.mkdir(exist_ok=True)
        log = _log()
        recovered = checkpoint.restore(stage, _BINDING, rows, STANDARD, log)
        saves.append(bool(recovered))
        if not recovered:
            path = stage / STANDARD[0]
            path.write_bytes(_DATA)
            checkpoint.capture(stage, _BINDING, rows, {STANDARD[0]: _DIGEST}, log)
            path.unlink()
            raise ResearchStop("cancelled", "cancelled")
        assert recovered == (rows, {STANDARD[0]: _DIGEST})
        assert (stage / STANDARD[0]).read_bytes() == _DATA
        return []

    monkeypatch.setattr(writer, "write_report", write)

    def fresh():
        return service(Answers(_PLAN, {"collect": 1}, {"collect": 1}), office=True)

    approvals = []

    def preview(svc):
        with _session(tmp_path, _ASK):
            reg = SkillRegistry()
            reg.register(svc.skill(), verify_tests=False)
            (spec,) = build_anthropic_tool_specs(
                reg, goal=_ASK, user_context={}, prefix_stable=False
            )
            args = {k: v["enum"][0] for k, v in spec.input_schema["properties"].items()}
            assert args["goal"] == _GOAL + "。 " + REVIEW_ZH + RECOVERY_ZH
            out = svc.report(**args, sandbox_dir=str(tmp_path))
            assert out["reason"] == "report_review_pause", out
            text = review_before_writing(
                _ASK, {}, SimpleNamespace(name=_TOOL, input=args), out, [spec], reg
            )
            assert "加密暂存" in text and "重新确认" in text
            approvals.append("确认生成文件 #" + text.rsplit("`", 2)[-2])
            return args

    def issue(svc, msg):
        with _session(tmp_path, msg):
            return svc.report(**args, sandbox_dir=str(tmp_path), resume="last")

    first = fresh()
    args = preview(first)
    assert not saves and not list(tmp_path.glob(".echo-recovery-*"))
    assert issue(first, "继续")["reason"] == "report_confirmation_required" and not saves
    assert issue(first, "确认生成文件")["reason"] == "cancelled"
    assert saves == [False] and len(list(tmp_path.glob(".echo-recovery-*"))) == 1
    visits.clear()
    second = fresh()
    for key in ("继续", "确认生成文件"):
        assert not issue(second, key)["ok"] and saves == [False]
    assert not visits
    assert preview(second) == args and visits and saves == [False]
    assert issue(second, "继续")["reason"] == "report_confirmation_required"
    assert approvals[0] != approvals[1]
    visits.clear()
    assert issue(second, approvals[0])["reason"] == "report_preview_missing"
    assert not visits and saves == [False]
    assert issue(second, approvals[1])["ok"]
    assert saves == [False, True] and not list(tmp_path.glob(".echo-recovery-*"))
