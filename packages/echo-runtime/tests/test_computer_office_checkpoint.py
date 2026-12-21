"""Office work can resume only with intact, same-scope, previously verified bytes."""

from __future__ import annotations

import hashlib
from dataclasses import replace
from typing import Any

import pytest

from runtime.execution.suckers import office_checkpoint as memory
from runtime.execution.suckers.office_checkpoint import OfficeCheckpoint, office_binding
from runtime.execution.suckers.research_contract import (
    Finding,
    Inquiry,
    ResearchStop,
    RunLog,
    validate_findings,
)
from runtime.execution.suckers.research_delivery import (
    DECK,
    DOCUMENT,
    PDF,
    SHEET,
    SLIDES_FIRST,
    STANDARD,
    WRITER_FIRST,
    Delivery,
)

_ROWS = [Finding("News", "Red", "B", "https://example.org/page")]
_PLAN = Inquiry(("News",), 1, "text", "first")
_SLIDES = Delivery(SLIDES_FIRST, "count")
_WRITER = Delivery(WRITER_FIRST, "count")


def _write(stage, names):
    proofs = {}
    for name in names:
        data = (name + " private data").encode() * 16
        (stage / name).write_bytes(data)
        proofs[name] = hashlib.sha256(data).hexdigest()
    return proofs


@pytest.mark.parametrize(
    ("prefix", "files"),
    [
        ((SHEET,), STANDARD),
        (STANDARD, STANDARD),
        ((SHEET, DECK), _SLIDES.files),
        (_SLIDES.files, _SLIDES.files),
        (STANDARD, _WRITER.files),
        (_WRITER.files, _WRITER.files),
    ],
)
def test_verified_prefix_recovered_in_a_fresh_stage(tmp_path, prefix, files):
    cache = OfficeCheckpoint()
    log = RunLog(lambda: False)
    assert not cache.restore(tmp_path, "scope", _ROWS, files, log)
    proofs = _write(tmp_path, prefix)
    cache.capture(tmp_path, "scope", _ROWS, proofs, log)
    assert "private" not in repr(cache) and "Red" not in repr(cache)
    folder = tmp_path / "new"
    folder.mkdir()
    restored = cache.restore(folder, "scope", list(_ROWS), files, log)
    assert restored == (_ROWS, proofs)
    assert restored[0] is not _ROWS
    assert {p.name for p in folder.iterdir()} == set(prefix)
    for name in prefix:
        assert (folder / name).read_bytes() == (tmp_path / name).read_bytes()
    cache.clear()
    assert cache.restore(tmp_path, "scope", _ROWS, files, log) is None


def test_office_binding_distinguishes_destination_app_order_and_sources(tmp_path):
    digest = validate_findings(_PLAN, _ROWS)
    results = {
        office_binding(tmp_path, "wps", _PLAN, digest, _WRITER),
        office_binding(tmp_path / "other", "wps", _PLAN, digest, _WRITER),
        office_binding(tmp_path, "office", _PLAN, digest, _WRITER),
        office_binding(tmp_path, "wps", replace(_PLAN, per_topic=2), digest, _WRITER),
        office_binding(tmp_path, "wps", _PLAN, "new", _WRITER),
        office_binding(tmp_path, "wps", _PLAN, digest, _SLIDES),
    }
    assert len(results) == 6


@pytest.mark.parametrize("fault", ["scope", "rows", "order", "occupied", "changed", "revoked"])
def test_invalid_recovery_cannot_publish_or_write_a_partial_set(tmp_path, fault):
    log = RunLog(lambda: False)
    cache = OfficeCheckpoint()
    proofs = _write(tmp_path, (SHEET, DECK))
    cache.capture(tmp_path, "scope", _ROWS, proofs, log)
    folder = tmp_path / "restore"
    folder.mkdir()
    if fault == "changed":
        prior = cache._saved
        assert prior
        sheet, deck = prior.parts
        cache._saved = replace(prior, parts=(sheet, replace(deck, data=b"tampered")))
    if fault == "occupied":
        (folder / DECK).write_bytes(b"do not touch")
    with pytest.raises(ResearchStop):
        cache.restore(
            folder,
            "other" if fault == "scope" else "scope",
            [] if fault == "rows" else _ROWS,
            _WRITER.files if fault == "order" else _SLIDES.files,
            RunLog(lambda: fault == "revoked"),
        )
    assert not (folder / SHEET).exists()
    if fault == "occupied":
        assert (folder / DECK).read_bytes() == b"do not touch"
    else:
        assert not any(folder.iterdir())


def test_reject_incomplete_phase_changed_source_or_unexpected_name(tmp_path):
    log = RunLog(lambda: False)
    cache = OfficeCheckpoint()
    for proofs in (
        {"../outside": "x"},
        {SHEET: "x", DOCUMENT: "x"},
        {SHEET: "x", PDF: "x"},
        {SHEET: "x", DECK: "x", DOCUMENT: "x"},
        {SHEET: "x"},
    ):
        _write(tmp_path, (SHEET,))
        with pytest.raises(ResearchStop, match="office_checkpoint_mismatch"):
            cache.capture(tmp_path, "scope", _ROWS, proofs, log)
    assert cache._saved is None


def test_oversized_checkpoint_keeps_small_prior_stage(tmp_path, monkeypatch):
    log = RunLog(lambda: False)
    cache = OfficeCheckpoint()
    proofs = _write(tmp_path, STANDARD)
    first = {SHEET: proofs[SHEET]}
    monkeypatch.setattr(memory, "_MAX_BYTES", (tmp_path / SHEET).stat().st_size + 1)
    cache.capture(tmp_path, "scope", _ROWS, first, log)
    cache.capture(tmp_path, "scope", _ROWS, proofs, log)
    folder = tmp_path / "new"
    folder.mkdir()
    assert cache.restore(folder, "scope", _ROWS, STANDARD, log) == (_ROWS, first)
    assert [p.name for p in folder.iterdir()] == [SHEET]


@pytest.mark.parametrize(
    ("delivery", "after"),
    [
        (None, "sheet"),
        (_SLIDES, "sheet"),
        (_WRITER, "sheet"),
        (_SLIDES, "middle"),
        (_WRITER, "middle"),
        (None, "all"),
        (_SLIDES, "all"),
        (_WRITER, "all"),
    ],
)
def test_interrupted_app_reuses_only_verified_bytes_and_never_relaunches_completed_apps(
    tmp_path, monkeypatch, delivery, after
):
    from runtime.execution.suckers import windows_presentation as slides
    from runtime.execution.suckers import windows_report as office

    files = delivery.files if delivery else STANDARD
    count = {
        "sheet": 1,
        "middle": len(files) - (2 if delivery == _SLIDES else 1),
        "all": len(files),
    }[after]
    cache = OfficeCheckpoint()
    calls = []
    checks = []
    digest = validate_findings(_PLAN, _ROWS)

    def workbook(folder, rows, *_):
        calls.append("sheet")
        _write(folder, (SHEET,))
        return list(rows)

    def document(folder, rows, *_):
        assert rows == _ROWS
        calls.append("writer")
        _write(folder, (DOCUMENT, PDF))

    def presentation(folder, rows, *_):
        assert rows == _ROWS
        calls.append("slides")
        _write(folder, (DECK,))

    def inspect(folder, rows, value, plan, choice, prefix):
        assert value == digest and rows == _ROWS and plan == _PLAN and choice == delivery
        assert {p.name for p in folder.iterdir()} == set(prefix)
        checks.append(prefix)
        return {name: office.file_digest(folder / name) for name in prefix}

    def verify(folder, rows, value, plan, *, delivery):
        proofs = inspect(folder, rows, value, plan, delivery, files)
        checks.append("all")
        return proofs

    monkeypatch.setattr(office, "_spreadsheet", workbook)
    monkeypatch.setattr(office, "_document", document)
    monkeypatch.setattr(slides, "write_presentation", presentation)
    monkeypatch.setattr(office, "verify_office_prefix", inspect)
    monkeypatch.setattr(office, "verify_report", verify)
    stage = tmp_path / "first"
    stage.mkdir()

    def cancel():
        return bool(cache._saved and len(cache._saved.parts) >= count)

    log = RunLog(cancel)

    def run(path, log):
        return office._stage_report(
            path, _PLAN, _ROWS, digest, "wps", log, delivery, cache, "scope"
        )

    with pytest.raises(ResearchStop, match="permission_revoked"):
        run(stage, log)
        log.gate()
    assert not any(x["action"] == "publish_report" for x in log.events)
    assert set(p.name for p in stage.iterdir()) == set(files[:count])
    prior = {p.name: p.read_bytes() for p in stage.iterdir()}
    stage2 = tmp_path / "fresh"
    stage2.mkdir()
    resumed = RunLog(lambda: False)
    previous_checks = len(checks)
    result = run(stage2, resumed)
    assert list(result) == list(files)
    assert calls == list(delivery.apps if delivery else ("sheet", "writer"))
    restored = resumed.events[0]
    assert restored["action"] == "restore_office" and restored["files"] == count
    assert checks[previous_checks] == files[:count]
    assert checks[-1] == "all"
    assert all((stage2 / name).read_bytes() == data for name, data in prior.items())


def test_restored_report_is_rechecked_before_any_new_app_starts(tmp_path, monkeypatch):
    from runtime.execution.suckers import windows_report as office

    cache = OfficeCheckpoint()
    log = RunLog(lambda: False)
    cache.capture(tmp_path, "scope", _ROWS, _write(tmp_path, (SHEET,)), log)
    new = tmp_path / "restore"
    new.mkdir()
    monkeypatch.setattr(office, "_spreadsheet", lambda *args: pytest.fail("regenerated sheet"))
    monkeypatch.setattr(office, "_document", lambda *args: pytest.fail("unverified handoff"))
    with pytest.raises(ResearchStop) as exc:
        office._stage_report(
            new, _PLAN, _ROWS, validate_findings(_PLAN, _ROWS), "wps", log, None, cache, "scope"
        )
    assert exc.value.status == "verification_failed"
    assert not log.events


@pytest.mark.parametrize("change", ["bytes", "directory", "link"])
def test_changed_stage_after_final_progress_is_never_published(tmp_path, monkeypatch, change):
    import sys
    from types import SimpleNamespace

    from runtime.execution.suckers import windows_report as office

    target = tmp_path / "reports"

    def stage(folder, *_):
        proofs = _write(folder, STANDARD)
        if change == "directory":
            folder.rename(folder.with_name("previous"))
            folder.mkdir()
            assert _write(folder, STANDARD) == proofs
        elif change == "link":
            try:
                (folder.parent / "another").hardlink_to(folder / DOCUMENT)
            except OSError:
                pytest.skip("filesystem does not support hard links")
        else:
            (folder / DOCUMENT).write_bytes(b"changed" * 80)
        return proofs

    monkeypatch.setattr(office, "_stage_report", stage)
    monkeypatch.setattr(office, "require_office", lambda *_: None)
    monkeypatch.setitem(
        sys.modules,
        "pythoncom",
        SimpleNamespace(
            CoInitializeEx=lambda *_: None, CoUninitialize=lambda: None, COINIT_APARTMENTTHREADED=2
        ),
    )
    reason = "invalid_office_file" if change == "link" else "report_changed"
    with pytest.raises(ResearchStop, match=reason):
        office.write_report(target, _PLAN, _ROWS, "wps", RunLog(lambda: False))
    assert not any(tmp_path.iterdir())


@pytest.mark.parametrize("delivery", [None, _SLIDES, _WRITER])
@pytest.mark.parametrize("late", [True, False])
def test_gateway_requires_same_hashes_and_no_repeated_app(tmp_path, delivery, late):
    from runtime.evals._computer_host import _staged_hashes, _verified_handoff

    files = delivery.files if delivery else STANDARD
    names = files if late else (SHEET,)
    folder = tmp_path / ".echo-office-first" / "report"
    folder.mkdir(parents=True)
    proofs = _write(folder, names)
    assert _staged_hashes(tmp_path, final=late, slides=bool(delivery)) == proofs
    caller = tmp_path / "lab"
    caller.mkdir()
    assert _staged_hashes(caller / "..", final=late, slides=bool(delivery)) == proofs
    published = {**dict.fromkeys(files, "new"), **proofs}
    details = {"files": published}
    if delivery:
        details["delivery"] = delivery.data()
    answer = {"verification": {"details": details}}
    first: list[dict[str, Any]] = [
        {"action": "collect", "records": 2},
        {"action": "start_spreadsheet"},
        {"action": "read_back_rows", "rows": 2},
    ]
    second: list[dict[str, Any]] = [
        {"action": "checkpoint_rechecked"},
        {"action": "restore_office", "files": len(proofs), "rows": 2},
    ]
    for app in (delivery.apps if delivery else ("sheet", "writer"))[1:]:
        actions = (
            ("start_writer", "export_pdf") if app == "writer" else ("start_slides", "save_slides")
        )
        (first if late else second).extend({"action": s} for s in actions)
    final = {
        "action": "verify_four_files" if delivery else "verify_three_files",
        "files": len(files),
    }
    if late:
        first.append(final)
    second.append(final)

    def valid():
        return _verified_handoff(
            answer,
            {"milestones": second},
            bool(delivery),
            first=first,
            before_publish=late,
            hashes=proofs,
        )

    assert valid()
    published[SHEET] = "changed"
    assert not valid()
    published[SHEET] = proofs[SHEET]
    second.insert(1, {"action": "start_spreadsheet"})
    assert not valid()
    del second[1]
    second[1]["rows"] = 1
    assert not valid()
    (folder / "unverified.txt").write_text("unexpected")
    assert not _staged_hashes(tmp_path, final=late, slides=bool(delivery))


@pytest.mark.parametrize("delivery", [_WRITER, _SLIDES])
def test_full_windows_recovery_checks_each_resume_in_model_order(tmp_path, delivery):
    from runtime.evals._computer_host import _staged_hashes, _verified_handoff

    delivery = replace(delivery, review=True)
    first = [
        {"action": "collect", "records": 3},
        {"action": "start_spreadsheet"},
        {"action": "read_back_rows", "rows": 3},
    ]
    folder = tmp_path / ".echo-office-1" / "report"
    folder.mkdir(parents=True)
    published = _write(folder, (SHEET,))
    original = dict(published)
    answer = {
        "verification": {"details": {"files": published, "delivery": delivery.data()}},
        "revalidated_pages": 1,
    }
    app_work = {
        "writer": ("start_writer", "export_pdf", (DOCUMENT, PDF)),
        "slides": ("start_slides", "save_slides", (DECK,)),
        "editor": ("start_editor_review", "editor_preview_checked", ("review.md",)),
    }
    pauses = []
    for app in [*delivery.apps[1:], "editor"]:
        before = len(published)
        start, finish, names = app_work[app]
        published.update(_write(folder, names))
        final = app == "editor"
        prefix = 0 if final else len(published)
        proofs = _staged_hashes(tmp_path, final=True, slides=True, review=True, prefix=prefix)
        assert proofs == published
        if not final:
            assert not _staged_hashes(tmp_path, final=True, slides=True, review=True)
        trace = [
            {"action": "checkpoint_rechecked"},
            {"action": "restore_office", "files": before, "rows": 3},
            {"action": start},
            {"action": finish},
            {
                "action": "verify_five_files" if final else "office_stage_verified",
                "files": len(published),
            },
        ]
        pauses.append(
            {
                "first_turn": {"requested_last": True, "milestones": trace},
                "stage": "verified_staging" if final else "office_stage_verified",
                "no_partial_publish": True,
                "revalidated_pages": 1,
                "staged_sha256": proofs,
            }
        )
    final_trace = [
        {"action": "checkpoint_rechecked"},
        {"action": "restore_office", "files": 5, "rows": 3},
        {"action": "verify_five_files", "files": 5},
    ]

    def valid():
        return _verified_handoff(
            answer,
            {"milestones": final_trace},
            True,
            first=first,
            before_publish=False,
            hashes=original,
            review=True,
            app_stops=tuple(pauses[:2]),
            second_stop=pauses[-1],
        )

    from runtime.evals.review_computer_reports import _review_app_pauses

    sheet_stop = {
        "first_turn": {"milestones": first},
        "stage": "spreadsheet",
        "no_partial_publish": True,
        "revalidated_pages": 1,
        "staged_sha256": original,
        "app_interruptions": pauses[:2],
        "before_publication": pauses[-1],
    }
    for stop in [sheet_stop, *pauses]:
        stop.update(status="cancelled", passed=True)
        stop["first_turn"].update(interrupt_observed=True, interrupt_sent=True, interrupt_ack=True)
    trial = dict(
        answer,
        actual_records=3,
        interruption=sheet_stop,
        native={"requested_last": True, "milestones": final_trace},
    )
    assert _review_app_pauses(trial) == [1, 2 if delivery.apps == SLIDES_FIRST else 3, 4, 5]
    assert valid()
    for pause in [sheet_stop, *pauses]:
        pause["first_turn"]["interrupt_ack"] = False
        with pytest.raises(ResearchStop, match="invalid_app_interruption"):
            _review_app_pauses(trial)
        pause["first_turn"]["interrupt_ack"] = True
    for pause in pauses:
        proof = pause["staged_sha256"]
        proof[SHEET] = "changed"
        assert not valid()
        with pytest.raises(ResearchStop, match="invalid_app_interruption"):
            _review_app_pauses(trial)
        proof[SHEET] = original[SHEET]
        pause["no_partial_publish"] = False
        assert not valid()
        pause["no_partial_publish"] = True
        pause["revalidated_pages"] = 0
        assert not valid()
        pause["revalidated_pages"] = 1
        trace = pause["first_turn"]["milestones"]
        trace.insert(2, {"action": "start_spreadsheet"})
        assert not valid()
        with pytest.raises(ResearchStop, match="invalid_app_interruption"):
            _review_app_pauses(trial)
        del trace[2]
        assert valid()
    pauses[0], pauses[1] = pauses[1], pauses[0]
    assert not valid()


def test_unretained_files_cannot_claim_a_resume_checkpoint(monkeypatch, tmp_path):
    cache, log = OfficeCheckpoint(), RunLog(lambda: False)
    proof = _write(tmp_path, STANDARD)
    monkeypatch.setattr(memory, "_MAX_BYTES", 1)
    cache.capture(tmp_path, "scope", _ROWS, proof, log, announce=True)
    assert not log.events and not cache._saved
    monkeypatch.setattr(memory, "_MAX_BYTES", 65536)
    cache.capture(tmp_path, "scope", _ROWS, proof, log, announce=True)
    (event,) = log.events
    assert event["action"] == "office_stage_verified"
    assert (event["files"], event["rows"]) == (3, 1)
    assert set(event) == {"action", "at_ms", "rows", "files"}


@pytest.mark.parametrize("mode", ["websocket", "native", "chat"])
def test_per_app_interruptions_require_the_editor_and_websocket(tmp_path, mode):
    from runtime.evals.autonomous_computer import run

    with pytest.raises(ValueError, match="per-app"):
        run(
            1,
            "test",
            tmp_path / "trial",
            office="wps",
            slides=True,
            review=mode != "websocket",
            subset=("long_catalog",),
            interrupt_each_app=True,
            **{mode: True},
        )
    assert not list(tmp_path.iterdir())
