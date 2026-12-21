"""Offline rechecks of paired planner evidence. No desktop, network, or model."""

from __future__ import annotations

import copy
import hashlib
import json
from pathlib import Path
from typing import Any

import pytest

from runtime.evals.computer_compare import compare, main, summarize, verify_desktop_restarts

A, B, C = (c * 64 for c in "abc")
SECRET = "private-fixture-marker"


def _item(native: bool = False) -> dict[str, Any]:
    return {
        "paired": {
            "protocol": "native_files" if native else "recommendation",
            "planner": "stdin",
            "complete": True,
            "decisions": [
                {"stage": "menu", "question_sha256": A, "answer_sha256": digest}
                for digest in [B, C, C]
            ],
        },
        "model_calls": 5,
        "goal": SECRET,
        "status": "success",
        "passed": True,
        "false_success": False,
    }


def _web() -> dict[str, Any]:
    item = _item()
    item.update(
        {
            "case": "sample",
            "start": "https://site.invalid/",
            "native": {
                "websocket": True,
                "client": "project",
                "browser_client": "os",
                "client_sha256": A,
                "in_scope": True,
                "selection_calls": 2,
                "verified_gateway_receipt": True,
                "turn_observed": True,
                "tool_model_calls": 3,
                "verified_user_item": True,
                "protocol_rejections": 0,
                "transport": "loopback",
                "sandbox_network_access": False,
                "catalog": ["browser_research"],
                "selected": "browser_research",
                "browser_version": "fixture",
                "turn_status": "completed",
                "message_checked": True,
                "stream_checked": True,
                "final_checked": True,
            },
            "tool": "browser_research",
            "windows_engine": None,
            "matched_records": 2,
            "expected_records": 2,
            "actual_records": 2,
            "plan_matches": True,
            "matches": True,
            "verified_receipt": True,
            "actual_sha256": B,
            "answer_sha256": B,
        }
    )
    return {
        "suite": "echo.research.live.v1",
        "model": "local",
        "cases": [item],
        "catalog": "websocket_task",
        "client": "project",
        "browser_client": "os",
        "selected": ["sample"],
        "interrupt": False,
        "interrupt_after_sheet": False,
        "interrupt_before_publish": False,
        "interrupt_each_app": False,
        "slides": False,
        "review": False,
        "confirm_data": False,
        "confirm_in_ui": False,
    }


def _right(doc: dict[str, Any]) -> dict[str, Any]:
    result = copy.deepcopy(doc)
    (result.get("cases") or result["win-chat"])[0]["paired"]["planner"] = "loopback"
    return result


def test_counts_repeated_decisions_as_a_multiset_and_rejects_double_counting():
    a = _web()
    b = _right(a)
    ds = b["cases"][0]["paired"]["decisions"]
    ds.reverse()
    pair = compare(a, b)
    assert pair["same_answers"] == pair["shared_questions"] == 3
    ds[0]["answer_sha256"] = B
    ds[1]["stage"] = "different"
    other = compare(a, b)
    assert other["shared_questions"] == 2 and other["same_answers"] == 1
    with pytest.raises(ValueError, match="duplicate_task"):
        summarize([pair, other])
    assert SECRET not in json.dumps(summarize([pair]))


@pytest.mark.parametrize("task", ["columns_botany", "joint_stars", "full_water"])
def test_column_lookup_pair_requires_registered_task_and_full_route(task):
    from runtime.evals._research_grade import PUBLIC_COLUMN_ROUTES, _reference_url

    case = next(c for c in PUBLIC_COLUMN_ROUTES if c.key == task)
    ((key, suffix),) = case.pages
    doc = _web()
    doc["selected"] = [case.key]
    t = doc["cases"][0]
    t.update(
        case=case.key,
        goal=case.goal,
        start=case.start,
        expected_records=case.limit,
        actual_records=case.limit,
        matched_records=case.limit,
        sources=[_reference_url(case, suffix)],
        events=[
            {"action": v} for v in ("start_browser", "directory_link", "select_table", "collect")
        ],
        plan={"topics": [key], "table_mode": "column", "order": "first", "per_topic": case.limit},
    )
    t["paired"]["protocol"] = "lookup"
    for d, name in zip(
        t["paired"]["decisions"], ("directory_MENU", "locate_column", "collect"), strict=True
    ):
        d["stage"] = name
    if case.other_heading:
        t["plan"]["required_columns"] = list(case.required_columns)
    if case.across_sections:
        t["plan"]["across_sections"] = True
    compare(doc, _right(doc))

    drift = _right(doc)
    drift["cases"][0].update(answer_sha256=C, actual_sha256=C)
    with pytest.raises(ValueError, match="different_lookup_references"):
        compare(doc, drift)
    disguised = copy.deepcopy(doc)
    disguised["cases"][0]["paired"]["protocol"] = "recommendation"
    with pytest.raises(ValueError, match="invalid_verdict"):
        compare(disguised, _right(disguised))
    if case.key == "joint_stars":
        missing = _right(doc)
        del missing["cases"][0]["plan"]["required_columns"]
        with pytest.raises(ValueError, match="unverified_column_route"):
            compare(doc, missing)
    for edit in (
        lambda row: row.update(goal="another task"),
        lambda row: row.update(sources=[case.start]),
        lambda row: row["plan"].update(across_sections=not case.across_sections),
        lambda row: row["plan"].update(required_columns=["Other", key]),
        lambda row: row["plan"].update(order="lowest"),
        lambda row: row["plan"].update(topics=["Column"]),
        lambda row: row["events"].pop(1),
        lambda row: row["events"].reverse(),
        lambda row: row["paired"].update(protocol="recommendation"),
        lambda row: row["paired"]["decisions"][1].update(stage="collect"),
        lambda row: row["paired"]["decisions"][0].update(stage="delivery"),
    ):
        bad = _right(doc)
        edit(bad["cases"][0])
        with pytest.raises(ValueError):
            compare(doc, bad)


_COLUMN_ALTERNATIVES = (
    "columns_games",
    "columns_planets",
    "survey_c",
    "survey_e",
    "panels_a",
    "atlas_a",
    "summit_f",
)


@pytest.mark.parametrize("key", _COLUMN_ALTERNATIVES)
def test_column_alternative_must_match_a_predeclared_source(key):
    from runtime.evals._research_grade import (
        PUBLIC_COLUMN_ROUTES,
        _column_routes,
        _column_variant,
        _reference_url,
    )

    case = next(c for c in PUBLIC_COLUMN_ROUTES if c.key == key)
    first, second = [_reference_url(case, s) for s in _column_routes(case)]
    assert _column_variant(case, [first] * 3) == 0
    assert first != second
    if key == "survey_c":
        from urllib.parse import unquote

        assert unquote(first) == unquote(second)
        assert _column_variant(case, [second.replace("/guide/", "/GUIDE/")]) == 0
        assert _column_variant(case, [second.replace("%e5", "%e4", 1)]) == 0
    if key == "survey_e":
        assert case.required_columns == ("Fahrenheit", "Gas mark")
        assert second.endswith("/oven-temperature-conversion/")
    if key == "panels_a":
        assert case.required_columns == ("State", "Admitted")
        assert first.endswith("/united-states/") and second.endswith("/states/")
        assert _column_variant(case, [second + "alabama/"]) == 0
    if key == "summit_f":
        assert case.required_columns == ("Species", "Egg size (mm)")
        assert first.endswith("/british-bird-eggs-identification-chart/")
        assert second.endswith("/bird-egg-identification-chart/")
        assert _column_variant(case, [second.rstrip("/")]) == 0
    if key == "atlas_a":
        assert case.required_columns == ("Piece", "Point value")
        assert first.endswith("/chess-points-of-pieces/")
        assert second.endswith("/chess-pieces-names/")
        assert _column_variant(case, [second.rstrip("/")]) == 0
    assert _column_variant(case, [second] * 3) == 1
    for sources in (
        [],
        [first, second],
        [second + "?x"],
        [second + "#top"],
        ["https://other.example/"],
    ):
        assert _column_variant(case, sources) == 0
    for case in PUBLIC_COLUMN_ROUTES:
        if case.key not in _COLUMN_ALTERNATIVES:
            assert len(_column_routes(case)) == 1


def test_noncompletion_counts_with_no_claim_of_equal_output():
    a = _web()
    b = _right(a)
    b["cases"][0].update(
        passed=False,
        status="unverified",
        actual_records=0,
        matched_records=0,
        verified_receipt=False,
    )
    pair = compare(a, b)
    assert pair["same_output"] is None
    assert pair["loopback"]["rows"] == 0
    assert summarize([pair])["totals"]["both_passed"] == 0


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("goal", "different"),
        ("actual_sha256", C),
        ("matched_records", 1),
        ("false_success", True),
        ("model_calls", 6),
        ("verified_receipt", False),
        ("native.client_sha256", C),
        ("native.final_checked", False),
        ("native.in_scope", False),
        ("native.selected", "other"),
        ("native.tool_model_calls", 4),
        ("native.selection_calls", True),
        ("paired.complete", False),
        ("paired.planner", "stdin"),
        ("paired.protocol", "native_files"),
    ],
)
def test_mismatched_or_unsubstantiated_runs_are_not_pairs(field: str, value: object):
    a = _web()
    b = _right(a)
    entry = b["cases"][0]
    if "." in field:
        name, field = field.split(".")
        entry = entry[name]
    entry[field] = value
    with pytest.raises(ValueError):
        compare(a, b)


def _study_trial():
    from runtime.evals._research_grade import PUBLIC_SECTIONS

    trial = _web()
    task = next(c for c in PUBLIC_SECTIONS if c.key == "sections_refine")
    item = trial["cases"][0]
    trial["selected"] = [task.key]
    item.update(
        case=task.key,
        goal=task.goal,
        start=task.start,
        section_reference_sha256=C,
        section_alternatives=[2, 2],
    )
    stages = ("CONCEPT_PROMPT", "_PICK", "_CHECK", "_PICK", "_CHECK", "_AUDIT")
    item["paired"].update(
        protocol="study",
        decisions=[{"stage": stage, "question_sha256": A, "answer_sha256": B} for stage in stages],
    )
    item["native"]["tool_model_calls"] = len(stages)
    item["model_calls"] = len(stages) + item["native"]["selection_calls"]
    return trial


def test_study_pair_distinguishes_valid_alternatives_from_different_grading_pages():
    first = _study_trial()
    other = _right(first)
    assert compare(first, other)["same_output"] is True
    second = other["cases"][0]
    second.update(answer_sha256=A, actual_sha256=A)
    pair = compare(first, other)
    assert pair["stdin"]["passed"] and pair["loopback"]["passed"]
    assert not pair["same_output"] and pair["shared_questions"] == 6
    assert second["goal"] not in json.dumps(pair, ensure_ascii=False)
    second.update(section_reference_sha256=A)
    with pytest.raises(ValueError, match="different_study_references"):
        compare(first, other)


def test_study_can_pause_before_finding_any_verified_section():
    first = _study_trial()
    second = _right(first)
    item = second["cases"][0]
    item.update(
        actual_records=0,
        matched_records=0,
        passed=False,
        status="unverified",
        verified_receipt=False,
        section_alternatives=None,
        section_reference_sha256=None,
    )
    assert compare(first, second)["same_output"] is None
    item["false_success"] = True
    with pytest.raises(ValueError):
        compare(first, second)


@pytest.mark.parametrize(
    "change",
    [
        "goal",
        "start",
        "case",
        "method",
        "prompt",
        "missing",
        "changed",
        "empty",
        "short",
        "large",
        "zero",
        "partial",
    ],
)
def test_study_evidence_requires_a_compiled_task_and_complete_verification(change):
    doc = _study_trial()
    item = doc["cases"][0]
    if change in {"goal", "start", "case"}:
        item[change] = "unrelated"
        doc["selected"] = [item["case"]]
    elif change == "method":
        item["paired"]["protocol"] = "recommendation"
    elif change == "prompt":
        item["paired"]["decisions"][0]["stage"] = "purpose"
    elif change == "missing":
        item["paired"]["decisions"][-1]["stage"] = "_CHECK"
    elif change == "changed":
        item["section_reference_sha256"] = "not_a_digest"
    elif change == "partial":
        item["paired"]["decisions"][1]["stage"] = "_CHECK"
    else:
        item["section_alternatives"] = {"empty": [], "short": [1], "large": [3, 1], "zero": [2, 0]}[
            change
        ]
    with pytest.raises(ValueError):
        compare(doc, _right(doc))


def _desk() -> dict[str, Any]:
    item = _item(native=True)
    common = {
        "turn_observed": True,
        "client": "project",
        "checked": True,
        "in_scope": True,
        "selection_calls": 1,
        "protocol_rejections": 0,
        "sandbox_network_access": False,
    }
    item.update(
        {
            "isolated": True,
            "native_ui": "Win32 / UIA InvokePattern",
            "applications": 3,
            "start_outside": True,
            "row_test": {
                "variant": "valid",
                "checked": True,
                "comparisons": 2,
                "rows": 6,
                "swapped": False,
                "saved": 3,
                "last_saved": True,
                "stopped_before_final": False,
                "request_sha256": A,
            },
            "interruption": {
                "after": 2,
                "stopped": True,
                "loaded": 1,
                "refocused": True,
                "resumed": 2,
                "unchanged": 2,
            },
            "presented": SECRET,
            "rejected": [],
            "proof_verified": True,
            "reviewed_input_verified": True,
            "files_verified": 3,
            "file_sha256": {"f": A, "g": B, "h": C},
            "gateway": [
                {
                    **common,
                    "resuming": False,
                    "turn_status": "cancelled",
                    "interrupt_ack": True,
                    "interrupt_observed": True,
                    "submitted_sha256": A,
                },
                {
                    **common,
                    "resuming": True,
                    "turn_status": "completed",
                    "message_checked": True,
                    "stream_checked": True,
                    "links": 3,
                },
            ],
        }
    )
    return {
        "suite": "echo.transfer.v1",
        "model": "local",
        "seed": 12,
        "client": "project",
        "native_save": True,
        "discover_windows": True,
        "extended": True,
        "row_test": "valid",
        "table_dialogs": True,
        "format_buttons": True,
        "pause_during_import": True,
        "varied": False,
        "win-chat": [item],
        "composer": {
            "confirmed_unsent_draft": True,
            "target": "os",
            "viewport_width": 390,
            "submitted_payload": {},
            "input": {},
            "route": "project",
            "template_sha256": A,
            "ui_sha256": {"app.js": B, "app.css": A},
            "expected": {"rows": 3, "files": 3, "sha256": dict(item["file_sha256"])},
        },
    }


def test_desktop_evidence_includes_file_bytes_and_resume_boundary():
    a = _desk()
    b = _right(a)
    pair = compare(a, b)
    assert pair["same_output"] and pair["loopback"]["rows"] == 6
    b["win-chat"][0]["file_sha256"]["g"] = A
    with pytest.raises(ValueError, match="file_mismatch"):
        compare(a, b)
    b = _right(a)
    b["win-chat"][0]["interruption"]["unchanged"] = 1
    with pytest.raises(ValueError, match="unverified_interruption"):
        compare(a, b)
    b = _right(a)
    b["seed"] = 10
    with pytest.raises(ValueError, match="different_tasks"):
        compare(a, b)


def test_aggregate_never_prints_raw_prompts_or_paths(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
):
    paths = [tmp_path / f"{SECRET}{n}.json" for n in range(2)]
    a = _web()
    for path, data in zip(paths, [a, _right(a)], strict=True):
        path.write_text(json.dumps(data), encoding="utf8")
    args = ["--pair", *map(str, paths)]
    assert main(args) == 0
    out = capsys.readouterr().out
    assert SECRET not in out and json.loads(out)["totals"]["same_output"] == 1
    paths[0].write_text(SECRET, encoding="utf8")
    assert main(args) == 2
    out = capsys.readouterr().out
    assert SECRET not in out and "error" in json.loads(out)
    paths[0].write_text('{"flag":true,"flag":false}', encoding="utf8")
    assert main(args) == 2
    assert json.loads(capsys.readouterr().out)["error"] == "duplicate_field"


def _report_trial() -> dict[str, Any]:
    a = _web()
    a.update(
        interrupt_each_app=True, review=True, slides=True, confirm_data=True, confirm_in_ui=True
    )
    item = a["cases"][0]
    item.update(tool="browser_office_report", windows_engine="wps", slides=True, review=True)
    item["native"].update(
        selected=item["tool"],
        catalog=[item["tool"]],
        data_review={
            "passed": True,
            "no_staged_files": True,
            "preview": {"stop_code": "report_review_pause"},
            "button": {
                "client": "os",
                "count": 1,
                "width": 390,
                "synthetic_ignored": True,
                "retry_after_disconnect": True,
                "ui_sha256": {"app.js": A, "app.css": B},
            },
        },
    )
    files = {"data.xlsx": A, "brief.pptx": B, "brief.docx": C, "brief.pdf": B, "review.md": A}
    item["verification"] = {
        "verified": True,
        "details": {
            "files": files,
            "rows": 2,
            "confirmed_preview_sha256": A,
            "editor_review": {"viewer": "vscode-uia", "rows": 2, "file_sha256": A},
        },
    }

    def mark(n: int) -> dict[str, Any]:
        return {
            "passed": True,
            "no_partial_publish": True,
            "revalidated_pages": 1,
            "first_turn": {"turn_status": "cancelled", "in_scope": True, "interrupt_ack": True},
            "staged_sha256": dict(list(files.items())[:n]),
        }

    item["interruption"] = {
        **mark(1),
        "app_interruptions": [mark(2), mark(4)],
        "before_publication": mark(5),
    }
    return a


def test_office_data_equivalence_still_requires_own_four_interruption_proofs():
    a = _report_trial()
    b = _right(a)
    assert compare(a, b)["same_output"]
    entry = b["cases"][0]
    entry["interruption"]["app_interruptions"][1]["staged_sha256"]["brief.pdf"] = C
    with pytest.raises(ValueError, match="interruption_mismatch"):
        compare(a, b)
    entry["native"]["data_review"]["no_staged_files"] = False
    with pytest.raises(ValueError, match="unverified_confirmation"):
        compare(a, b)


def test_stopped_final_source_recheck_counts_as_a_failure_after_four_proven_stages():
    a = _report_trial()
    b = _right(a)
    row = b["cases"][0]
    stop = "navigation_failed"
    row.update(
        passed=False,
        status="unverified",
        reason=stop,
        stop_code=stop,
        verification=None,
        verified_receipt=False,
        actual_sha256=None,
        actual_records=0,
        matched_records=0,
    )
    native = row["native"]
    native.update(
        verified_gateway_receipt=False, final_checked=False, requested_last=True, stop_code=stop
    )
    proof = dict(
        in_scope=True,
        verified_user_item=True,
        protocol_rejections=0,
        selected=row["tool"],
        client_sha256=native["client_sha256"],
    )
    review = native["data_review"]
    review.update(passed=False, confirmation_rechecks=1)
    review["preview"].update(**proof, message_checked=True)
    first = row["interruption"]
    final = first["before_publication"]
    for step, stage in zip(
        (first, *first["app_interruptions"], final),
        ("spreadsheet", "office_stage_verified", "office_stage_verified", "verified_staging"),
        strict=True,
    ):
        step.update(stage=stage, passed=False, status="cancelled")
        step["first_turn"].update(**proof, interrupt_observed=True)
    first["revalidated_pages"] = None
    result = compare(a, b)
    assert result["same_output"] is None
    assert result["loopback"]["passed"] is False and result["loopback"]["rows"] == 0
    for target, key, value in (
        (row, "passed", True),
        (row, "matched_records", 1),
        (review, "confirmation_rechecks", 0),
        (review["preview"], "in_scope", False),
        (first["first_turn"], "client_sha256", C),
        (first["staged_sha256"], "data.xlsx", B),
        (final, "no_partial_publish", False),
    ):
        saved = target[key]
        target[key] = value
        with pytest.raises(ValueError, match="unverified_confirmation"):
            compare(a, b)
        target[key] = saved


def _cold_restarts() -> dict[str, Any]:
    doc = _desk()
    item, composer = doc["win-chat"][0], doc["composer"]
    names, windows, pauses = ["first.csv", "second.tsv", "third.md"], ["A", "B", "C"], [1, 2]
    entries = dict(zip(names, (A, B, C), strict=True))
    doc.update(restart_review=True, review_after=pauses, defer_refocus=True)
    item["goal"] = (
        SECRET
        + "\n核验完第 1、2 份文件后暂停，等我说继续。允许 Echo 在工作区加密暂存进度 30 分钟，重启 Echo 后可继续。"
    )
    body = item["goal"] + "\ncomparison"
    message = "在已打开的 Windows 窗口中创建下列文件：" + "、".join(names) + "。\n" + body
    digest = hashlib.sha256(message.encode()).hexdigest()
    item["row_test"]["request_sha256"] = hashlib.sha256(body.encode()).hexdigest()
    composer.update(
        input={"allow_model": True, "goal": SECRET},
        template_sha256=digest,
        submitted_payload={"text": message},
        expected={"files": 3, "rows": 3, "sha256": dict(entries)},
        route=dict(
            ok=True,
            goal=message,
            desktop_outputs=3,
            desktop_encrypted_review=True,
            desktop_table_dialogs=True,
            desktop_inspection_windows=windows,
            desktop_pause_after=list(pauses),
            desktop_row_checks=[
                dict(sources=[names[i - 1]], target=names[i], columns=["ID", "Amount"])
                for i in (1, 2)
            ],
        ),
        draft=dict(
            ok=True,
            executed=False,
            model_calls=1,
            steps=[dict(file=name, requires=[i] if i else []) for i, name in enumerate(names)],
        ),
    )
    exits = [dict(verified_before_exit=n, encrypted_bytes=320) for n in pauses]
    item.update(
        presented=names,
        native_dialogs=3,
        native_imports=2,
        restart=dict(**exits[0], first_gateway_exited=True, consumed=True, exits=exits),
        inspections=[3, 3, 3],
        window_changes=9,
        file_sha256=entries,
        actions=[],
        reviews=[],
    )
    original = item["gateway"][1]
    turns = []
    for i, (window, name) in enumerate(zip(windows, names, strict=True)):
        final = i == 2
        if i:
            item["reviews"].append(
                dict(
                    after=i,
                    stopped=True,
                    resumed=i,
                    unchanged=i,
                    waited_for_permission=i == 1,
                    first_actions=len(item["actions"]),
                    refocused=True,
                )
            )
        # The last foreground app is inspected first on resume.
        start = max(0, i - 1)
        inspected = [w for w in windows if w != window]
        if i:
            inspected.remove(windows[start])
            inspected.insert(0, windows[start])
        item["actions"].extend({"switch": w} for w in [*inspected, window])
        if i:
            item["actions"].extend(
                [
                    dict(app=window, button="Import table..."),
                    dict(app=window, native_open=names[i - 1]),
                ]
            )
        item["actions"].extend(
            [dict(app=window, button=f"Export {name}..."), dict(app=window, native_save=name)]
        )
        turn = dict(
            original,
            resuming=i > 0,
            links=3 if final else 0,
            calls=1,
            proposals=["computer_use_loop"],
            tool_status="success" if final else "failed",
            task_status="success" if final else "needs_user_takeover",
            milestones=[
                dict(action="desktop_resume" if i else "desktop_plan", checked=i, files=3),
                *(dict(action="desktop_inspected") for _ in windows),
            ],
        )
        if not final:
            turn.update(review_after=i + 1, acknowledged_pause=True)
        if not i:
            turn.update(submitted_sha256=digest)
        turns.append(turn)
        if not i:
            turns.append(
                dict(
                    turn,
                    resuming=True,
                    waiting_for_refocus=True,
                    milestones=[],
                    task_status="error",
                    stream_checked=False,
                )
            )
    item["gateway"] = turns
    return doc


def test_offline_restart_audit_replays_buttons_pauses_and_imports(tmp_path, capsys):
    doc = _cold_restarts()
    item = doc["win-chat"][0]
    result = verify_desktop_restarts(doc)
    assert result["restarts"] == 2 and result["files"] == 3 and result["actions"] == 19
    path = tmp_path / "record.json"
    path.write_text(json.dumps(doc), encoding="utf8")
    assert main(["--desktop-restarts", str(path)]) == 0
    public = capsys.readouterr().out
    assert json.loads(public) == result
    assert SECRET not in public and "first.csv" not in public and str(path) not in public
    for obj, key, defect in (
        (item["reviews"][0], "first_actions", 6),
        (item["reviews"][1], "unchanged", 1),
        (item["restart"]["exits"][1], "encrypted_bytes", 0),
        (item["restart"]["exits"][0], "verified_before_exit", True),
        (item["restart"], "consumed", False),
        (item["gateway"][0], "links", 1),
        (item["gateway"][1], "milestones", [{"action": "desktop_resume"}]),
        (item["gateway"][2]["milestones"][0], "checked", 2),
        (item["gateway"][-1], "links", 2),
        (item["actions"][5], "switch", "C"),
        (item["actions"][8], "button", ""),
        (item["actions"][8], "button", "Save As..."),
        (item["actions"][9], "native_open", "third.md"),
        (item["actions"][11], "native_save", "first.csv"),
        (item["actions"][16], "native_open", "first.csv"),
        (item["file_sha256"], "first.csv", B),
        (doc["composer"]["draft"]["steps"][1], "requires", [2]),
        (doc["composer"]["route"]["desktop_row_checks"][0], "sources", ["third.md"]),
        (doc["composer"]["route"], "desktop_pause_after", [1]),
        (doc["composer"]["submitted_payload"], "text", "other"),
    ):
        old = obj[key]
        obj[key] = defect
        with pytest.raises(ValueError):
            verify_desktop_restarts(doc)
        obj[key] = old
    item["gateway"][1]["links"] = 1
    path.write_text(json.dumps(doc), encoding="utf8")
    assert main(["--desktop-restarts", str(path)]) == 2
    assert json.loads(capsys.readouterr().out) == {"error": "gateway_mismatch", "validated": 0}


def _cold_merge() -> dict[str, Any]:
    doc = _cold_restarts()
    item, composer = doc["win-chat"][0], doc["composer"]
    doc["review_after"] = [1]
    doc["import_after"] = 1
    route = composer["route"]
    route["desktop_pause_after"] = [1]
    route["desktop_import_after"] = 1
    composer["draft"]["steps"][-1]["requires"] = [1, 2]
    route["desktop_row_checks"][-1]["sources"] = ["first.csv", "second.tsv"]
    before = "核验完第 1、2 份文件后暂停，等我说继续。"
    after = "核验完第 1 份文件后暂停，等我说继续。生成最终汇总文件时，导入 1 份来源表后暂停，等我说继续。"
    item["goal"] = item["goal"].replace(before, after)
    text = route["goal"] = composer["submitted_payload"]["text"] = route["goal"].replace(
        before, after
    )
    item["row_test"]["request_sha256"] = hashlib.sha256(text.split("\n", 1)[1].encode()).hexdigest()
    composer["template_sha256"] = item["gateway"][0]["submitted_sha256"] = hashlib.sha256(
        text.encode()
    ).hexdigest()
    i = item["reviews"][-1]["first_actions"]
    item["actions"][i : i + 3] = [
        {"switch": "C"},
        dict(app="C", button="Import table..."),
        dict(app="C", native_open="first.csv"),
        *({"switch": w} for w in ("C", "A", "B", "C")),
    ]
    item["native_imports"] = 3
    item["window_changes"] += 2
    item["reviews"][-1].update(loaded=1, first_actions=i + 3)
    item["restart"]["exits"][-1]["loaded"] = 1
    item["gateway"][-2]["review_imported"] = 1
    for n, turn in enumerate(item["gateway"][-2:], 1):
        turn["milestones"].append(dict(action="desktop_imported", checked=2, imported=n))
    return doc


@pytest.mark.parametrize("zh", [False, True])
def test_partial_rollback_keeps_exact_dialog_prefix_and_reimports_only_the_lost_set(zh):
    from runtime.evals.computer_compare import _verified_rebuild

    item = _cold_merge()["win-chat"][0]
    goal = item["goal"] = "原窗口" if zh else "original window"

    def opened(name):
        return [dict(app="C", button="Import table..."), dict(app="C", native_open=name)]

    before = [
        {"switch": "A"},
        {"switch": "C"},
        *opened("a.csv"),
        *opened("b.csv"),
        *opened("c.csv"),
    ]
    after = [
        *({"switch": w} for w in ("C", "C", "A", "B", "C")),
        *opened("c.csv"),
        *opened("b.csv"),
    ]
    boundary = len(before)
    item["reviews"][-1]["first_actions"] = boundary
    item["actions"] = before + after + [{"switch": "C"}]
    item.update(native_imports=5, window_changes=8)
    item["inspections"][-1:] = [1, 3, 3]

    def digest(s):
        return hashlib.sha256(s.encode()).hexdigest()

    proof = item["rebuild"] = dict(
        verified=True,
        retained=1,
        restored=2,
        unchanged=4,
        reset_after=boundary,
        reviewed_at=boundary + len(after),
        retained_sha256=digest('["a.csv"]'),
    )
    command = (
        "切回原窗口，只补回缺失的 2 份来源表并再次暂停"
        if "窗口" in goal
        else "Refocus the original window, reimport only the missing source tables (2) and pause again"
    )
    pause = item["gateway"][-2]

    def event(name, **kv):
        return dict(action=name, checked=4, files=5, **kv)

    first = event("desktop_resume")
    observed = dict(pause, review_retained=1, review_missing=2, milestones=[first])
    del observed["review_imported"]
    allowed = dict(
        pause,
        rebuild_requested=True,
        review_imported=3,
        review_after=4,
        requested_missing=2,
        grant_sha256=digest(command),
        milestones=[
            first,
            *(event("desktop_inspected") for _ in range(3)),
            *(event("desktop_imported", imported=i) for i in (2, 3)),
        ],
    )
    item["gateway"][-1:-1] = [observed, allowed]
    clean, _ = _verified_rebuild(item, ["A", "B", "C"], 5, 3)
    assert clean["actions"] == before + [{"switch": "C"}] and clean["native_imports"] == 3
    for obj, key, value in (
        (proof, "retained_sha256", digest('["b.csv"]')),
        (proof, "retained", True),
        (proof, "restored", 3),
        (item["actions"][boundary + 6], "native_open", "a.csv"),
        (item["actions"][boundary + 8], "native_open", "c.csv"),
        (allowed, "grant_sha256", digest("继续")),
        (allowed, "requested_missing", 1),
        (allowed, "review_imported", 2),
        (allowed["milestones"][4], "imported", 1),
        (observed, "review_missing", 3),
        (observed, "review_retained", 0),
    ):
        old = obj[key]
        obj[key] = value
        with pytest.raises(ValueError):
            _verified_rebuild(item, ["A", "B", "C"], 5, 3)
        obj[key] = old


def test_only_the_reviewed_subset_can_be_restored_after_an_observed_empty_window():
    doc = _cold_merge()
    doc["reset_merge"] = True
    item = doc["win-chat"][0]
    position = item["reviews"][-1]["first_actions"]
    item["rebuild"] = dict(
        verified=True, restored=1, unchanged=2, reset_after=position, reviewed_at=position + 7
    )
    item["inspections"][-1:] = [1, 3, 3]
    item["actions"][position:position] = [
        *({"switch": name} for name in ("C", "C", "A", "B", "C")),
        dict(app="C", button="Import table..."),
        dict(app="C", native_open="first.csv"),
    ]
    item["window_changes"] += 5
    item["native_imports"] += 1
    pause = item["gateway"][-2]
    first = dict(action="desktop_resume", checked=2, files=3)
    empty = dict(pause, review_missing=1, milestones=[first])
    del empty["review_imported"]
    rebuilt = dict(
        pause,
        rebuild_requested=True,
        milestones=[
            first,
            *(dict(action="desktop_inspected", checked=2, files=3) for _ in range(3)),
            dict(action="desktop_imported", checked=2, files=3, imported=1),
        ],
    )
    item["gateway"][-1:-1] = [empty, rebuilt]
    proof = verify_desktop_restarts(doc)
    assert proof["reimported"] == 1 and proof["opens"] == 4 and proof["actions"] == 30
    for obj, key, defect in (
        (doc, "reset_merge", False),
        (item["rebuild"], "reset_after", position - 1),
        (item["rebuild"], "reviewed_at", position + 8),
        (item["rebuild"], "unchanged", True),
        (item["rebuild"], "verified", False),
        (item["rebuild"], "restored", 2),
        (item["actions"][position], "switch", "A"),
        (item["actions"][position + 5], "button", "Save As..."),
        (item["actions"][position + 6], "native_open", "second.tsv"),
        (empty, "review_missing", 0),
        (empty, "milestones", rebuilt["milestones"]),
        (rebuilt, "links", 1),
        (rebuilt, "rebuild_requested", False),
        (rebuilt, "acknowledged_pause", False),
        (rebuilt["milestones"][-1], "checked", 3),
        (rebuilt["milestones"][-1], "imported", True),
        (item, "inspections", [3] * 5),
    ):
        old = obj[key]
        obj[key] = defect
        with pytest.raises(ValueError):
            verify_desktop_restarts(doc)
        obj[key] = old


def test_merge_pauses_are_verified_against_actual_dialogs_and_both_gateway_turns():
    doc = _cold_merge()
    item = doc["win-chat"][0]
    result = verify_desktop_restarts(doc)
    assert result["import_after"] == 1 and result["opens"] == 3 and result["actions"] == 23
    for obj, key, defect in (
        (doc, "import_after", True),
        (doc, "review_after", [1, 2]),
        (doc["composer"]["route"], "desktop_import_after", 2),
        (item["gateway"][-2], "review_imported", 0),
        (item["gateway"][-2]["milestones"][-1], "imported", 2),
        (item["gateway"][-1]["milestones"][-1], "imported", 1),
        (item["gateway"][-1], "milestones", item["gateway"][-1]["milestones"][:-1]),
        (item["restart"]["exits"][-1], "loaded", 0),
        (item["reviews"][-1], "loaded", True),
        (item["reviews"][-1], "first_actions", 12),
        (item["actions"][14], "native_open", "second.tsv"),
        (item["actions"][15], "switch", "A"),
        (item["actions"][18], "switch", "B"),
        (item["actions"][20], "native_open", "first.csv"),
    ):
        old = obj[key]
        obj[key] = defect
        with pytest.raises(ValueError):
            verify_desktop_restarts(doc)
        obj[key] = old
