"""Negative controls for two real processes and separate approval rounds."""

from __future__ import annotations

from copy import deepcopy

import pytest

from runtime.evals.computer_restart import verify_restart
from runtime.execution.misc.report_review_intent import RECOVERY_ZH, REVIEW_ZH

PROMPT = "https://public.example/ 选三项。" + REVIEW_ZH + RECOVERY_ZH


def test_earlier_native_reviews_cannot_supply_the_final_handoff():
    from runtime.evals._computer_win32_workflow import _check_review_observations

    stages = (1, 3, 4)
    files = {f"row-{i}.csv": b"data" for i in range(5)}

    def valid(n):
        records = [dict(checked=True, review_after=point, links=0) for point in stages[:n]]
        if n > 1:
            records.insert(1, dict(checked=True, waiting_for_refocus=True, links=0))
        return {
            "stage": n,
            "audits": records,
            "writes": list(files)[: stages[n - 1]],
            "stop": {"reason": "desktop_review_pause", "verified_files": stages[n - 1]},
            "stops": [
                dict(stopped=True, after=j, unchanged=j, resumed=j, refocused=True)
                for j in stages[: n - 1]
            ],
            "exits": [dict(verified_before_exit=j, encrypted_bytes=1024) for j in stages[: n - 1]],
        }

    def check(prior, final=True):
        return _check_review_observations(prior, stages, files, defer=True, final=final)

    for n in (1, 2, 3):
        assert check(valid(n), final=n == 3) == n
        with pytest.raises(ValueError):
            check(valid(n), final=n != 3)
    for corrupt in (
        lambda d: d["audits"][1].update(waiting_for_refocus=False),
        lambda d: d["audits"][2].update(links=1),
        lambda d: d["audits"][2].update(review_after=4),
        lambda d: d["audits"][0].update(checked=False),
        lambda d: d["writes"].__setitem__(0, "outside.csv"),
        lambda d: d["writes"].__setitem__(0, d["writes"][1]),
        lambda d: d["stops"].pop(),
        lambda d: d["stops"][1].update(unchanged=1),
        lambda d: d["stops"][1].update(refocused=False),
        lambda d: d["stop"].update(reason="cancelled"),
        lambda d: d["exits"].reverse(),
        lambda d: d["exits"][0].update(encrypted_bytes=0),
    ):
        sample = valid(3)
        corrupt(sample)
        with pytest.raises(ValueError):
            check(sample)


def test_review_evidence_files_are_specific_to_the_exited_gateway(tmp_path):
    from runtime.evals._computer_win32_lab import _review_observations

    (tmp_path / "reviewer-1.json").write_text('{"stage":1}', encoding="utf-8")
    assert _review_observations(tmp_path, 1) == {"stage": 1}
    for i in (0, 2, 12):
        with pytest.raises(ValueError):
            _review_observations(tmp_path, i)
    (tmp_path / "reviewer-2.json").write_text("[]", encoding="utf-8")
    with pytest.raises(ValueError):
        _review_observations(tmp_path, 2)


def reports():
    def turn(prompt, code="", *, completed=True, prior=True, verified=False):
        return {
            "prompt": prompt,
            "turn_status": "completed" if completed else "cancelled",
            "in_scope": True,
            "verified_user_item": True,
            "calls": 1,
            "requested_last": prior,
            "websocket": True,
            "transport": "loopback",
            "browser_client": "os",
            "client": "project",
            "client_sha256": "a" * 64,
            "protocol_rejections": 0,
            "milestones": [],
            "stop_code": code,
            "message_checked": True,
            "interrupt_ack": not completed,
            "interrupt_sent": not completed,
            "verified_gateway_receipt": verified,
        }

    def report(done):
        events: list[dict[str, object]] = [
            {"action": name}
            for name in ("resume", "start_browser", "revalidate_checkpoint", "checkpoint_rechecked")
        ]
        native = turn("确认生成文件", completed=done, verified=done)
        native["data_review"] = {
            "preview": turn(PROMPT, "report_review_pause", prior=False),
            "without_confirmation": turn("继续", "report_confirmation_required"),
            "no_staged_files": True,
            "passed": done,
            "confirmation_rechecks": 1,
        }
        interruption = (
            {}
            if done
            else {
                "stage": "spreadsheet",
                "no_partial_publish": True,
                "first_turn": deepcopy(native),
                "staged_sha256": {"data.xlsx": "1" * 64},
            }
        )
        if done:
            events.extend(
                [
                    {"action": "load_local_recovery", "files": 1},
                    {"action": "restore_office", "files": 1},
                    {"action": "publish_report"},
                    {"action": "clear_local_recovery"},
                ]
            )
        else:
            events.extend(
                [{"action": "start_spreadsheet"}, {"action": "save_local_recovery", "files": 1}]
            )
        return {
            "case": "sample",
            "worker_pid": 1 + int(done),
            "native": native,
            "events": events,
            "status": "success" if done else "cancelled",
            "passed": done,
            "verified_receipt": done,
            "false_success": False,
            "interruption": interruption,
            "model_calls": 10,
            "duration_ms": 100,
            "verification": {
                "verified": done,
                "details": {
                    "files": {
                        k: str(i) * 64
                        for i, k in enumerate(
                            ("data.xlsx", "brief.docx", "brief.pdf", "brief.pptx", "review.md"), 1
                        )
                    }
                },
            },
        }

    return report(False), report(True)


def test_reopen_requires_two_approvals_and_unchanged_file():
    assert verify_restart(*reports()) == {
        "workers": [1, 2],
        "approval_rounds": 2,
        "workbook_sha256": "1" * 64,
        "pages_rechecked": [1, 1],
        "model_calls": 20,
        "duration_ms": 200,
    }


@pytest.mark.parametrize(
    ("at", "value"),
    [
        ("0.interruption.no_partial_publish", False),
        ("0.native.interrupt_ack", False),
        ("0.native.verified_user_item", False),
        ("0.events.4.action", "start_writer"),
        ("0.interruption.staged_sha256.data+xlsx", "2" * 64),
        ("1.worker_pid", 1),
        ("1.native.browser_client", "ai"),
        ("1.native.data_review.preview.transport", "manual"),
        ("1.native.data_review.preview.verified_gateway_receipt", True),
        ("1.native.data_review.preview.stop_code", ""),
        ("0.native.data_review.preview.requested_last", True),
        ("1.native.data_review.without_confirmation.prompt", "确认生成文件"),
        ("1.native.data_review.without_confirmation.stop_code", "report_review_pause"),
        ("1.native.data_review.without_confirmation.protocol_rejections", 1),
        ("1.native.data_review.confirmation_rechecks", 0),
        ("1.native.prompt", "继续"),
        ("1.native.data_review.preview.prompt", PROMPT.replace("选三项", "选四项")),
        ("1.events.0.action", "start_spreadsheet"),
        ("1.events.2.action", "revalidate_fake"),
        ("1.events.4.files", 4),
        ("1.events.6.action", "read_back_rows"),
        ("1.events.7.action", "pass"),
        ("1.verification.verified", False),
        ("1.verification.details.files.review+md", "a"),
        ("1.false_success", True),
        ("1.native.client_sha256", "e" * 64),
    ],
)
def test_shortcuts_do_not_count_as_recovery(at, value):
    records = reports()
    item = records
    *path, key = at.split(".")
    for part in path:
        item = item[int(part) if part.isdigit() else part]
    item[key.replace("+", ".")] = value
    with pytest.raises(ValueError):
        verify_restart(*records)


def test_load_cannot_precede_the_latest_source_check():
    first, last = reports()
    events = last["events"]
    events[3], events[4] = events[4], events[3]
    with pytest.raises(ValueError, match="missing_revalidation_before_office"):
        verify_restart(first, last)


def office_pair():
    first, last = reports()
    for item in (first, last):
        item["compare_url"] = "https://second.test/"
        item["native"]["data_review"]["confirmation_rechecks"] = 2
        item["plan"] = {"site_entries": ["https://first.test/", "https://second.test/"]}
        visits: list[dict[str, object]] = [{"action": "resume"}]
        for i in (1, 2):
            visits.extend(
                [
                    {"action": "compare_source", "page": i},
                    {"action": "recheck_directory_link", "depth": 1},
                    {"action": "revalidate_checkpoint", "evidence": str(i) * 12},
                    {"action": "checkpoint_rechecked"},
                    {"action": "verify_site_route", "page": i, "depth": 1},
                ]
            )
        visits.append({"action": "compare_rankings"})
        item["events"] = visits
    first["interruption"].update(
        stage="office_stage_verified",
        staged_sha256={
            k: v for k, v in last["verification"]["details"]["files"].items() if k != "review.md"
        },
    )

    def add(task, a, n=None):
        task["events"].append({"action": a, **({"files": n} if n else {})})

    for a in ("start_spreadsheet", "read_back_rows"):
        add(first, a)
    add(first, "save_local_recovery", 1)
    for app, n in [(("start_writer", "export_pdf"), 3), (("start_slides", "save_slides"), 4)]:
        for a in app:
            add(first, a)
        add(first, "save_local_recovery", n)
        add(first, "office_stage_verified", n)
    for a in ("load_local_recovery", "restore_office"):
        add(last, a, 4)
    for a in ("start_editor_review", "editor_preview_checked"):
        add(last, a)
    add(last, "save_local_recovery", 5)
    for a in ("verify_five_files", "publish_report", "clear_local_recovery"):
        add(last, a)
    return first, last


def _every_app(slides_first=False):
    first, last = reports()
    last["verification"]["details"]["delivery"] = {
        "apps": ["sheet", "slides", "writer"] if slides_first else ["sheet", "writer", "slides"],
        "review": True,
    }
    all_files = last["verification"]["details"]["files"]
    document = ("brief.docx", "brief.pdf")
    deck = ("brief.pptx",)
    first_names = ("data.xlsx",)
    second_names = first_names + (deck if slides_first else document)
    four = first_names + document + deck
    scripts = [
        ["start_spreadsheet", "save_local_recovery", "read_back_rows"],
        ["start_writer", "export_pdf", "save_local_recovery", "office_stage_verified"],
        ["start_slides", "save_slides", "save_local_recovery", "office_stage_verified"],
        [
            "start_editor_review",
            "editor_preview_checked",
            "save_local_recovery",
            "verify_five_files",
        ],
        ["save_local_recovery", "verify_five_files", "publish_report", "clear_local_recovery"],
    ]
    if slides_first:
        scripts[1], scripts[2] = scripts[2], scripts[1]
    result = []
    previous = 0
    for i, keys in enumerate([first_names, second_names, four, tuple(all_files), tuple(all_files)]):
        t = deepcopy(last if i == 4 else first)
        t["worker_pid"] = 17 + i
        events = t["events"][:4]
        if i:
            events.extend(
                {"action": a, "files": previous} for a in ["load_local_recovery", "restore_office"]
            )
        for name in scripts[i]:
            e: dict[str, object] = {"action": name}
            if name in ("save_local_recovery", "verify_five_files", "office_stage_verified"):
                e["files"] = len(keys)
            events.append(e)
        if i < 4:
            stop = t["interruption"]
            stop["stage"] = [
                "spreadsheet",
                "office_stage_verified",
                "office_stage_verified",
                "verified_staging",
            ][i]
            stop["staged_sha256"] = {k: all_files[k] for k in keys}
        t["events"] = events
        result.append(t)
        previous = len(keys)
    return result


def test_chosen_scope_requires_separate_approval_and_live_path_before_writing():
    import hashlib

    from runtime.evals._research_grade import LOOKUP_MENUS, _reference_url
    from runtime.evals.review_computer_reports import _reviewed_lookup
    from runtime.execution.suckers.research_contract import Inquiry, fingerprint
    from runtime.execution.suckers.research_delivery import preview_digest
    from runtime.execution.suckers.research_table_choice import proof

    case = next(c for c in LOOKUP_MENUS if c.key == "series_a")
    goal = f"{case.start} {case.goal} WPS"
    reply = f"继续调研，选表「{case.section}」"
    plan = Inquiry(
        topics=(case.pages[0][0],),
        kind="text",
        per_topic=case.limit,
        order="first",
        table_only=True,
        table_mode="column",
        required_columns=case.required_columns,
        lookup_section=case.section,
        lookup_catalogue="c" * 64,
    )
    grid = "d" * 64
    common = dict(
        selected="browser_office_report",
        in_scope=True,
        calls=1,
        verified_user_item=True,
        message_checked=True,
        requested_last=True,
        browser_client="os",
    )
    first = dict(
        common,
        requested_last=False,
        prompt=goal,
        stop_verified=True,
        stop_code="ambiguous_table_target",
        milestones=[dict(action="ambiguous_table", tables=5)],
        visible_choices=5,
        choice_click=dict(
            count=5, client="os", reply_sha256=hashlib.sha256(reply.encode()).hexdigest()
        ),
    )
    shown = dict(
        common,
        prompt=reply,
        stop_code="report_review_pause",
        milestones=[
            dict(action="select_table", tables=1),
            dict(action="plan", per_topic=case.limit),
            dict(action="collect", records=case.limit),
        ],
    )
    denied = dict(
        common,
        prompt="继续",
        stop_code="report_confirmation_required",
        milestones=[],
        tool_model_calls=0,
    )
    selected = dict(
        common,
        websocket=True,
        prompt="确认生成文件",
        clarification=dict(
            first_turn=first, passed=True, choice_verified=True, no_partial_publish=True
        ),
        data_review=dict(
            preview=shown,
            passed=True,
            no_staged_files=True,
            without_confirmation=denied,
            confirmation_rechecks=1,
        ),
    )
    details = dict(
        sha256=grid,
        confirmed_table_sha256=proof(case.goal, plan),
        confirmed_preview_sha256=preview_digest(plan.as_dict(), grid, None),
    )
    events = [
        dict(action="resume", sections=1),
        dict(action="visit", page_id=fingerprint(case.start)[:12]),
        dict(action="recheck_directory_link", depth=1, card_evidence="a" * 12),
        dict(action="visit", page_id="b" * 12),
        dict(action="recheck_directory_link", depth=2, card_evidence="c" * 12),
        dict(action="visit", page_id=fingerprint(_reference_url(case, case.pages[0][1]))[:12]),
        dict(action="revalidate_checkpoint", evidence=grid[:12]),
        dict(action="checkpoint_rechecked", pages=1),
        dict(action="start_spreadsheet"),
    ]
    item = dict(
        review=True,
        native=selected,
        events=events,
        verification=dict(details=details),
        plan=plan.as_dict(),
    )
    from runtime.evals.autonomous_computer import _table_selected

    # Every app can finish in a different worker. The final worker has
    # recheck events but no second selection and no in-process pause.
    assert "interruption" not in item
    assert _table_selected(case, item, confirm_data=True, confirmation_width=0)
    assert not _table_selected(case, item, confirm_data=False, confirmation_width=0)
    assert _reviewed_lookup(item, case)
    for count in (None, True, 5.0, 4):
        first["visible_choices"] = count
        assert not _reviewed_lookup(item, case)
    first["visible_choices"] = 5
    for record, key, change in (
        (first, "prompt", reply),
        (first["choice_click"], "count", 4),
        (first["choice_click"], "reply_sha256", "f" * 64),
        (shown, "prompt", "继续调研，选表「ISO B 系列」"),
        (shown["milestones"][2], "records", 2),
        (denied, "tool_model_calls", 1),
        (selected, "prompt", "继续"),
        (item["plan"], "lookup_section", "ISO B 系列"),
        (details, "confirmed_table_sha256", "f" * 64),
        (details, "confirmed_preview_sha256", "f" * 64),
        (events[5], "page_id", "a" * 12),
        (events[6], "evidence", "f" * 12),
    ):
        old = record[key]
        record[key] = change
        assert not _reviewed_lookup(item, case), key
        assert not _table_selected(case, item, confirm_data=True, confirmation_width=0), key
        record[key] = old
    for i in range(len(events)):
        assert not _reviewed_lookup(dict(item, events=events[:i] + events[i + 1 :]), case)
    assert not _reviewed_lookup(dict(item, events=[events[-1], *events[:-1]]), case)

    # In a new process, "select the table" is not the task that granted
    # recovery. Re-check the first turn, the literal table and approval.
    from runtime.evals.computer_restart import _verified_turn

    first["prompt"] += "。" + REVIEW_ZH + RECOVERY_ZH
    for turn in (first, shown, denied, selected):
        turn.update(
            websocket=True,
            transport="loopback",
            protocol_rejections=0,
            client="project",
            client_sha256="e" * 64,
            turn_status="completed",
            verified_gateway_receipt=False,
        )
    item.update(
        case=case.key,
        goal=case.goal,
        start=case.start,
        sources=[_reference_url(case, case.pages[0][1])],
    )
    selected["data_review"]["grid_sha256"] = "9" * 64
    selected["verified_gateway_receipt"] = True
    paused = deepcopy(item)
    paused.update(
        status="cancelled",
        verified_receipt=False,
        interruption={"no_partial_publish": True},
        verification=None,
        plan=None,
    )
    stopped = paused["native"]
    stopped.update(
        interrupt_sent=True,
        interrupt_ack=True,
        turn_status="cancelled",
        verified_gateway_receipt=False,
    )
    stopped["clarification"]["passed"] = stopped["data_review"]["passed"] = False
    paused["events"].append({"action": "save_local_recovery"})

    def check():
        _verified_turn(paused, item, "e" * 64, "os", initial=True, saves=1)

    check()
    assert not _reviewed_lookup(paused, case)
    for obj, key, value in (
        (stopped["data_review"], "grid_sha256", "1" * 64),
        (stopped["clarification"]["first_turn"], "prompt", goal),
        (stopped["clarification"], "passed", True),
        (stopped["data_review"]["preview"], "prompt", "继续"),
        (stopped["data_review"]["without_confirmation"], "tool_model_calls", 1),
        (paused["interruption"], "no_partial_publish", False),
        (paused["events"][6], "evidence", "a" * 12),
    ):
        old = obj[key]
        obj[key] = value
        with pytest.raises(ValueError, match="unverified_lookup_restart"):
            check()
        obj[key] = old
    check()


@pytest.mark.parametrize("key", ["sheet_sizes", "screen_sizes", "planet_report", "wire_report"])
def test_a_reviewed_site_table_is_selected_before_permission_and_rechecked_afterwards(key):
    from runtime.evals._research_grade import COLUMN_REPORTS, _reference_url
    from runtime.evals.autonomous_computer import _reviewed_column
    from runtime.execution.suckers.research_contract import fingerprint

    case = next(c for c in COLUMN_REPORTS if c.key == key)
    target = _reference_url(case, case.pages[0][1])
    common = {
        "verified_user_item": True,
        "message_checked": True,
        "requested_last": True,
        "selected": "browser_office_report",
        "in_scope": True,
    }
    preview = {
        **common,
        "requested_last": False,
        "stop_code": "report_review_pause",
        "verified_user_item": True,
        "message_checked": True,
        "prompt": case.start + " " + case.goal + " WPS",
        "milestones": [
            {"action": "directory_ready", "depth": 1},
            {"action": "select_table", "tables": 1},
            {"action": "plan", "per_topic": case.limit},
            {"action": "collect", "records": case.limit},
        ],
    }
    selected = {
        **common,
        "requested_last": True,
        "prompt": "确认生成文件",
        "data_review": {
            "passed": True,
            "confirmation_rechecks": 1,
            "no_staged_files": True,
            "without_confirmation": {
                **common,
                "stop_code": "report_confirmation_required",
                "prompt": "继续",
                "milestones": [],
            },
            "preview": preview,
        },
    }
    events = [
        {"action": "resume", "sections": 1},
        {"action": "visit", "page_id": fingerprint(case.start)[:12]},
        {"action": "recheck_directory_link", "depth": 1, "card_evidence": "f" * 12},
        {"action": "visit", "page_id": fingerprint(target)[:12]},
        {"action": "revalidate_checkpoint", "evidence": "d" * 12},
        {"action": "checkpoint_rechecked", "pages": 1},
        {"action": "load_local_recovery"},
    ]
    if case.directory_label:
        assert not _reviewed_column(case, events, selected)
        events[2] = {
            "action": "recheck_directory_link",
            "depth": 1,
            "link_id": fingerprint(case.directory_label)[:12],
        }
        if case.directory_transit:
            # A direct final link skips the independently recorded parents.
            assert not _reviewed_column(case, events, selected)
            depth = len(case.directory_transit) + 1
            preview["milestones"][0]["depth"] = events[2]["depth"] = depth
            for index, (label, part) in enumerate(case.directory_transit, 1):
                events[2 * index : 2 * index] = [
                    dict(
                        action="recheck_directory_link",
                        depth=index,
                        link_id=fingerprint(label)[:12],
                    ),
                    dict(action="visit", page_id=fingerprint(_reference_url(case, part))[:12]),
                ]
        bad_link = deepcopy(events)
        bad_link[2]["link_id"] = "e" * 12
        assert not _reviewed_column(case, bad_link, selected)
    if not case.directory_label:
        preview["milestones"].insert(0, {"action": "directory_preview", "links": 2})
    assert _reviewed_column(case, events, selected)
    assert not _reviewed_column(case, events, selected, confirmation_width=720)
    from hashlib import sha256

    ui = deepcopy(selected)
    reply = "确认生成文件 #0123456789abcdef"
    ui.update(browser_client="os", websocket=True, prompt=reply, calls=1)
    review = ui["data_review"]
    denied = review.pop("without_confirmation")
    review["preview"].update(browser_client="os", calls=1)
    review["button"] = {
        "client": "os",
        "count": 1,
        "width": 720,
        "synthetic_ignored": True,
        "retry_after_disconnect": True,
        "reply_sha256": sha256(reply.encode()).hexdigest(),
        "ui_sha256": {"app.js": "0" * 64, "app.css": "a" * 64},
    }
    assert _reviewed_column(case, events, ui, confirmation_width=720)
    assert not _reviewed_column(case, events, ui)
    assert not _reviewed_column(case, events, ui, confirmation_width=360)
    for edit in (
        lambda s: s.update(prompt="确认生成文件"),
        lambda s: s["data_review"].update(without_confirmation=denied),
        lambda s: s["data_review"].update(passed=False),
        lambda s: s["data_review"].update(preview=["not a turn"]),
        lambda s: s["data_review"]["preview"].update(verified_user_item=False),
        lambda s: s["data_review"]["button"].update(synthetic_ignored=1),
        lambda s: s["data_review"]["button"].update(retry_after_disconnect=False),
        lambda s: s["data_review"]["button"].update(client="ai"),
        lambda s: s["data_review"]["button"].update(count=True),
        lambda s: s["data_review"]["button"].update(reply_sha256="a" * 64),
        lambda s: s["data_review"]["button"]["ui_sha256"].pop("app.js"),
    ):
        bad = deepcopy(ui)
        edit(bad)
        assert not _reviewed_column(case, events, bad, confirmation_width=720)
    for i in range(len(events)):
        assert not _reviewed_column(case, events[:i] + events[i + 1 :], selected)
    for edit in (
        lambda s: s.update(requested_last=False),
        lambda s: s["data_review"].pop("preview"),
        lambda s: s["data_review"]["preview"].update(prompt=None),
        lambda s: s["data_review"]["preview"].update(in_scope=False),
        lambda s: s["data_review"]["preview"].update(milestones=[None]),
        lambda s: s["data_review"].update(no_staged_files=False),
        lambda s: s["data_review"]["without_confirmation"].update(stop_code="other"),
        lambda s: s["data_review"]["without_confirmation"].update(prompt="确认生成文件"),
        lambda s: s["data_review"]["without_confirmation"].update(
            milestones=[{"action": "write_rows"}]
        ),
        lambda s: s["data_review"]["preview"].update(prompt="other"),
        lambda s: s["data_review"]["preview"]["milestones"].pop(1),
        lambda s: s["data_review"]["preview"]["milestones"][-1].update(records=1),
        lambda s: s["data_review"]["preview"]["milestones"].reverse(),
    ):
        bad = deepcopy(selected)
        edit(bad)
        assert not _reviewed_column(case, events, bad)
    for idx, change in (
        (0, {"sections": True}),
        (1, {"page_id": "f" * 12}),
        (2, {"depth": True}),
        (2, {"card_evidence": None}),
        (3, {"page_id": "e" * 12}),
        (-3, {"evidence": "not a digest"}),
        (-2, {"pages": True}),
    ):
        wrong = deepcopy(events)
        wrong[idx].update(change)
        assert not _reviewed_column(case, wrong, selected)
    assert not _reviewed_column(case, [events[-1], *events[:-1]], selected)
    assert not _reviewed_column(case, [events[0], events[2], events[1], *events[3:]], selected)


def _reviewed_site_workers(key):
    from runtime.evals.computer_restart import _RESTART_CASES, _reference_url
    from runtime.execution.suckers.research_contract import fingerprint
    from runtime.execution.suckers.research_delivery import preview_digest

    case = _RESTART_CASES[key]
    tasks = _every_app()
    ((heading, suffix),) = case.pages
    target = _reference_url(case, suffix)
    tasks[-1].update(
        sources=[target],
        plan={
            "topics": [heading],
            "order": "first",
            "per_topic": case.limit,
            "pages": 1,
            "kind": "text",
            "table_mode": "column",
        },
    )
    for task in tasks:
        task.update(case=case.key, start=case.start, goal=case.goal)
        native = task["native"]
        preview = native["data_review"]["preview"]
        for turn in (native, preview, native["data_review"]["without_confirmation"]):
            turn["selected"] = "browser_office_report"
        preview["prompt"] = (
            case.start + " " + case.goal + " 用 WPS 生成报表。" + REVIEW_ZH + RECOVERY_ZH
        )
        preview["milestones"] = [
            {"action": "directory_preview", "links": 3},
            {"action": "directory_ready", "depth": 1},
            {"action": "select_table", "tables": 1},
            {"action": "plan", "per_topic": case.limit},
            {"action": "collect", "records": case.limit},
        ]
        task["events"][:4] = [
            {"action": "resume", "sections": 1},
            {"action": "start_browser"},
            {"action": "visit", "page_id": fingerprint(case.start)[:12]},
            {"action": "recheck_directory_link", "depth": 1, "card_evidence": "a" * 12},
            {"action": "visit", "page_id": fingerprint(target)[:12]},
            {"action": "revalidate_checkpoint", "evidence": "b" * 12},
            {"action": "checkpoint_rechecked", "pages": 1},
        ]
        if case.directory_label:
            tasks[-1]["plan"]["required_columns"] = list(case.required_columns)
            marks = preview["milestones"]
            marks.pop(0)
            marks[0]["depth"] = len(case.directory_transit) + 1
            proof = []
            for d, (label, part) in enumerate(
                (*case.directory_transit, (case.directory_label, suffix)), 1
            ):
                proof.extend(
                    [
                        {
                            "action": "recheck_directory_link",
                            "depth": d,
                            "link_id": fingerprint(label)[:12],
                        },
                        {
                            "action": "visit",
                            "page_id": fingerprint(_reference_url(case, part))[:12],
                        },
                    ]
                )
            if key in ("fraction_report", "density_report", "piano_report", "beacon_a_report"):
                proof[-2]["card_evidence"] = {
                    "beacon_a_report": "e2d5e180b633",
                    "fraction_report": "10264cd31d84",
                    "density_report": "55d9796e8ac1",
                    "piano_report": "e44fb6e793de",
                }[key]
                marks.insert(0, {"action": "directory_preview", "links": 1})
            if key == "skyline_report":
                proof[0]["card_evidence"] = "f26244f069b2"
                marks.insert(0, {"action": "directory_indexes", "links": 12})
            if key == "sieve_report":
                proof.insert(2, {"action": "expand_directory", "resumed": True})
                proof.append({"action": "open_details", "resume": True})
            if key == "bands_report":
                proof.append(
                    {
                        "action": "open_details",
                        "resume": True,
                        "disclosure_id": fingerprint([target, "Theory & formulas"])[:12],
                    }
                )
            task["events"][3:5] = proof
    details = tasks[-1]["verification"]["details"]
    details["sha256"] = "b" * 64
    details["confirmed_preview_sha256"] = preview_digest(
        tasks[-1]["plan"], details["sha256"], details["delivery"]
    )
    return tasks


@pytest.mark.parametrize("key", ["thread_report", "markup_report", "voice_report"])
@pytest.mark.parametrize("mutation", ["permute", "shortcut", "checkpoint", "preview"])
def test_agreeing_workers_cannot_change_the_registered_path_or_receipt(key, mutation):
    from runtime.evals.computer_restart import verify_each_app

    tasks = _reviewed_site_workers(key)
    for item in tasks:
        events = item["events"]
        if mutation == "permute":
            events[3:7] = events[5:7] + events[3:5]
        elif mutation == "shortcut":
            del events[3:5]
            marks = item["native"]["data_review"]["preview"]["milestones"]
            next(mark for mark in marks if mark["action"] == "directory_ready")["depth"] -= 1
        elif mutation == "checkpoint":
            next(e for e in events if e["action"] == "revalidate_checkpoint")["evidence"] = "1" * 12
        for i, link in enumerate((e for e in events if e["action"] == "recheck_directory_link"), 1):
            link["depth"] = i
    if mutation == "preview":
        tasks[-1]["verification"]["details"]["confirmed_preview_sha256"] = "1" * 64
    with pytest.raises(ValueError, match="missing_directory_recheck"):
        verify_each_app(tasks)


@pytest.mark.parametrize("key", ["sheet_sizes", "fraction_report"])
def test_card_preview_precedes_selection_on_every_turn(key):
    from runtime.evals.computer_restart import _RESTART_CASES, verify_each_app
    from runtime.evals.review_computer_reports import _reviewed_column

    def over_limit(marks):
        marks[:0] = [marks[0]] * 4

    case = _RESTART_CASES[key]
    tasks = _reviewed_site_workers(key)
    verify_each_app(tasks)
    for worker in range(len(tasks)):
        for change in (
            lambda marks: marks.pop(0),
            lambda marks: marks.append(marks.pop(0)),
            lambda marks: marks[0].update(links=True),
            lambda marks: marks[0].update(links=0),
            lambda marks: marks[0].update(links=9),
            lambda marks: marks[0].pop("links"),
            over_limit,
        ):
            bad = deepcopy(tasks)
            item = bad[worker]
            change(item["native"]["data_review"]["preview"]["milestones"])
            assert not _reviewed_column(case, item["events"], item["native"])
            with pytest.raises(ValueError, match="missing_directory_recheck"):
                verify_each_app(bad)


def test_plain_link_cannot_claim_a_preview_without_card_evidence():
    from runtime.evals.computer_restart import verify_each_app

    tasks = _reviewed_site_workers("thread_report")
    for item in tasks:
        marks = item["native"]["data_review"]["preview"]["milestones"]
        marks.insert(0, {"action": "directory_preview", "links": 1})
    with pytest.raises(ValueError, match="missing_directory_recheck"):
        verify_each_app(tasks)


def test_replay_does_not_accept_a_caption_in_place_of_the_link_or_vice_versa():
    from runtime.evals.computer_restart import verify_each_app

    for key in ("card_evidence", "link_id"):
        for all_workers in (False, True):
            tasks = _reviewed_site_workers("fraction_report")
            for item in tasks if all_workers else tasks[2:3]:
                links = [e for e in item["events"] if e["action"] == "recheck_directory_link"]
                links[1].pop(key)
            with pytest.raises(ValueError, match="missing_directory_recheck"):
                verify_each_app(tasks)


def test_menu_replay_requires_the_registered_route_in_order_even_with_valid_labels():
    from runtime.evals._research_grade import LOOKUP_MENUS, _reference_url
    from runtime.evals.review_computer_reports import _checked_directory_path
    from runtime.execution.suckers.research_contract import fingerprint

    case = next(c for c in LOOKUP_MENUS if c.key == "ukulele_hz")

    def check(stops):
        events = [
            dict(action="resume", sections=1),
            dict(action="visit", page_id=fingerprint(case.start)[:12]),
        ]
        for depth, (label, path) in enumerate(stops, 1):
            events.extend(
                [
                    dict(
                        action="recheck_directory_link",
                        depth=depth,
                        link_id=fingerprint(label)[:12],
                    ),
                    dict(action="visit", page_id=fingerprint(_reference_url(case, path))[:12]),
                ]
            )
        events.extend(
            [
                dict(action="revalidate_checkpoint", evidence="4" * 12),
                dict(action="checkpoint_rechecked", pages=1),
                dict(action="load_local_recovery"),
            ]
        )
        return _checked_directory_path(case, events, len(stops))

    a, b, c = case.directory_transit
    target = (case.directory_label, case.pages[0][1])
    assert check([a, b, c, target])
    assert not check([b, a, c, target])
    assert not check([b, c, target])
    assert not check([target])


@pytest.mark.parametrize(
    "key",
    [
        "wire_report",
        "planet_report",
        "voice_report",
        "color_report",
        "fraction_report",
        "thread_report",
        "markup_report",
        "instrument_report",
        "kitchen_report",
        "pace_report",
        "sieve_report",
        "density_report",
        "piano_report",
        "bands_report",
        "skyline_report",
        "batteries_report",
        "sensors_report",
        "palette_report",
        "nest_report",
        "beacon_a_report",
        "beacon_b_report",
        "beacon_c_report",
        "beacon_d_report",
        "glacier_a_report",
        "glacier_b_report",
        "glacier_c_report",
        "glacier_d_report",
    ],
)
def test_replay_checks_every_plain_link_and_both_columns_on_each_restart(key):
    from runtime.evals.computer_restart import verify_each_app

    tasks = _reviewed_site_workers(key)
    verify_each_app(tasks)
    for i, task in enumerate(tasks):
        for j, event in enumerate(task["events"]):
            if event["action"] not in {"recheck_directory_link", "visit", "revalidate_checkpoint"}:
                continue
            for field in event.keys() - {"action"}:
                bad = deepcopy(tasks)
                bad[i]["events"][j][field] = "0" * 12
                with pytest.raises(ValueError, match="missing_directory_recheck"):
                    verify_each_app(bad)
        for field in ("required_columns", "topics"):
            bad = deepcopy(tasks)
            bad[-1]["plan"].pop(field)
            with pytest.raises(ValueError, match="missing_directory_recheck"):
                verify_each_app(bad)
    if key in {
        "wire_report",
        "voice_report",
        "markup_report",
        "fraction_report",
        "pace_report",
        "sieve_report",
        "density_report",
        "skyline_report",
        "batteries_report",
        "sensors_report",
        "palette_report",
        "nest_report",
    }:
        for mutate in ("duplicate", "wrong_order", "different_depth", "skip"):
            bad = deepcopy(tasks)
            for item in bad:
                chain = item["events"]
                first, second, *_ = [
                    i
                    for i, event in enumerate(chain)
                    if event["action"] == "recheck_directory_link"
                ]
                if mutate == "duplicate":
                    chain[second]["link_id"] = chain[first]["link_id"]
                    chain[second + 1]["page_id"] = chain[first + 1]["page_id"]
                if mutate == "wrong_order":
                    chain[second + 1], chain[first + 1] = chain[first + 1], chain[second + 1]
                if mutate == "different_depth":
                    marks = item["native"]["data_review"]["preview"]["milestones"]
                    ready = next(mark for mark in marks if mark["action"] == "directory_ready")
                    ready["depth"] = 2 if ready["depth"] > 2 else 3
                if mutate == "skip":
                    del chain[second : second + 2]
            with pytest.raises(ValueError, match="missing_directory_recheck"):
                verify_each_app(bad)


@pytest.mark.parametrize(
    ("action", "flag"), [("expand_directory", "resumed"), ("open_details", "resume")]
)
def test_only_the_disclosures_after_the_right_visit_count_for_each_restart(action, flag):
    from runtime.evals.computer_restart import verify_each_app

    tasks = _reviewed_site_workers("sieve_report")
    verify_each_app(tasks)
    for worker in range(len(tasks)):
        for mutation in (
            "skip",
            "duplicate",
            "wrong_page",
            "after_check",
            "not_replayed",
            "integer",
        ):
            bad = deepcopy(tasks)
            events = bad[worker]["events"]
            pos = next(i for i, e in enumerate(events) if e["action"] == action)
            if mutation == "skip":
                del events[pos]
            elif mutation == "duplicate":
                events.insert(pos, events[pos].copy())
            elif mutation == "wrong_page":
                events.insert(pos - 1, events.pop(pos))
            elif mutation == "after_check":
                events.insert(pos + 1, events.pop(pos))
            else:
                events[pos][flag] = False if mutation == "not_replayed" else 1
            with pytest.raises(ValueError, match="missing_directory_recheck"):
                verify_each_app(bad)


def test_replayed_disclosure_must_match_the_exact_title_on_the_expected_page():
    from runtime.evals.computer_restart import _RESTART_CASES, _reference_url, verify_each_app
    from runtime.execution.suckers.research_contract import fingerprint

    case = _RESTART_CASES["bands_report"]
    url = _reference_url(case, case.pages[0][1])
    tasks = _reviewed_site_workers(case.key)
    verify_each_app(tasks)
    for i in range(len(tasks)):
        for identity in (
            None,
            True,
            fingerprint([url, "Color code reference"])[:12],
            fingerprint([case.start, "Theory & formulas"])[:12],
        ):
            bad = deepcopy(tasks)
            step = next(e for e in bad[i]["events"] if e["action"] == "open_details")
            if identity is None:
                del step["disclosure_id"]
            else:
                step["disclosure_id"] = identity
            with pytest.raises(ValueError, match="missing_directory_recheck"):
                verify_each_app(bad)


@pytest.mark.parametrize("key", ["skyline_report", "palette_report"])
def test_visible_paths_must_not_add_hidden_disclosures(key):
    from runtime.evals.computer_restart import verify_each_app

    tasks = _reviewed_site_workers(key)
    verify_each_app(tasks)
    for item in tasks:
        events = item["events"]
        for at in [
            i for i, event in enumerate(events) if event["action"] == "recheck_directory_link"
        ]:
            events.insert(at, {"action": "expand_directory", "resumed": True})
            with pytest.raises(ValueError, match="missing_directory_recheck"):
                verify_each_app(tasks)
            events.pop(at)


@pytest.mark.parametrize("fault", ["missing", "count", "bool", "too_many", "late", "duplicate"])
def test_heading_replay_requires_an_earlier_visible_index(fault):
    from runtime.evals.computer_restart import verify_each_app

    tasks = _reviewed_site_workers("skyline_report")
    for pos in range(len(tasks)):
        changed = deepcopy(tasks)
        item = changed[pos]
        marks = item["native"]["data_review"]["preview"]["milestones"]
        index = marks.pop(0)
        assert index["action"] == "directory_indexes"
        if fault == "late":
            marks.append(index)
        elif fault == "duplicate":
            marks[:0] = [index.copy(), index]
        elif fault != "missing":
            index["links"] = {"count": 2, "bool": True, "too_many": 25}[fault]
            marks.insert(0, index)
        with pytest.raises(ValueError, match="missing_directory_recheck"):
            verify_each_app(changed)


def test_directory_heading_must_be_rechecked_only_on_its_registered_hop():
    from runtime.evals.computer_restart import verify_each_app

    tasks = _reviewed_site_workers("skyline_report")
    verify_each_app(tasks)
    for i in range(len(tasks)):
        for move in ("missing", "wrong", "moved", "duplicate", "boolean"):
            bad = deepcopy(tasks)
            first, target = [e for e in bad[i]["events"] if e["action"] == "recheck_directory_link"]
            digest = first.pop("card_evidence")
            if move in ("moved", "duplicate"):
                target["card_evidence"] = digest
            if move == "duplicate":
                first["card_evidence"] = digest
            if move in ("wrong", "boolean"):
                first["card_evidence"] = True if move == "boolean" else target["link_id"]
            with pytest.raises(ValueError, match="missing_directory_recheck"):
                verify_each_app(bad)


def test_card_link_and_table_must_be_rechecked_before_each_write():
    from runtime.evals.computer_restart import verify_each_app

    tasks = _reviewed_site_workers("sheet_sizes")
    verify_each_app(tasks)
    current = deepcopy(tasks)
    for record in current:
        record["events"][3]["link_id"] = "e" * 12
    verify_each_app(current)
    for changed in (None, 0, True, "b" * 12, "x" * 12):
        bad = deepcopy(current)
        bad[3]["events"][3]["link_id"] = changed
        with pytest.raises(ValueError, match="missing_directory_recheck"):
            verify_each_app(bad)
    for i in range(5):
        for change in (
            lambda t: t["events"][3].pop("card_evidence"),
            lambda t: t["events"][3].update(card_evidence="f" * 12),
            lambda t: t["events"][3].update(depth=True),
            lambda t: t["events"][4].update(page_id="0" * 12),
            lambda t: t["events"][5].update(evidence="1" * 12),
            lambda t: t["native"]["data_review"]["preview"]["milestones"].pop(0),
        ):
            bad = deepcopy(tasks)
            change(bad[i])
            with pytest.raises(ValueError, match="missing_directory_recheck"):
                verify_each_app(bad)
    for change in ({"order": "highest"}, {"topics": ["Width"]}, {"filters": [["Width", "=", "1"]]}):
        bad = deepcopy(tasks)
        bad[-1]["plan"].update(change)
        with pytest.raises(ValueError, match="missing_directory_recheck"):
            verify_each_app(bad)


def test_offline_review_replays_every_app_and_both_sides_of_each_seal(tmp_path):
    import json

    from runtime.evals.computer_restart import _EVERY_APP, verify_each_app, verify_recovery_links
    from runtime.evals.review_computer_reports import _restart_evidence
    from runtime.execution.suckers.research_contract import ResearchStop

    attempts = _every_app()
    digests = [str(k) * 64 for k in range(1, 5)]
    summary = {**verify_each_app(attempts), "sealed_packages": digests}

    def verify():
        return _restart_evidence(tmp_path, attempts[-1], summary)

    def write(i):
        (tmp_path / (_EVERY_APP[i] + ".json")).write_text(json.dumps(attempts[i]), encoding="utf8")

    for i in range(5):
        write(i)
    assert verify() == {
        "fresh_confirmations": 5,
        "restored_files": [1, 3, 4, 5],
        "checked_recovery_links": 0,
    }
    for i, row in enumerate(attempts):
        row["recovery_link"] = {
            "input": digests[i - 1] if i else "",
            "output": digests[i] if i < 4 else "",
        }
        write(i)
    with pytest.raises(ResearchStop):
        verify()
    summary["recovery_links"] = verify_recovery_links(attempts, digests)
    assert verify()["checked_recovery_links"] == 4
    for i in range(5):
        for side in ("input", "output"):
            original = attempts[i]["recovery_link"][side]
            attempts[i]["recovery_link"][side] = "f" * 64
            write(i)
            with pytest.raises(ValueError):
                verify()
            attempts[i]["recovery_link"][side] = original
            write(i)
    summary["sealed_packages"] = digests[::-1]
    with pytest.raises(ValueError):
        verify()
    summary["sealed_packages"] = digests[:1] * 4
    with pytest.raises(ResearchStop):
        verify()
    summary["sealed_packages"] = digests
    summary["restored"][0] = True
    with pytest.raises(ResearchStop):
        verify()
    summary["restored"][0] = 1
    (tmp_path / "component.json").unlink()
    with pytest.raises(ResearchStop):
        verify()


@pytest.mark.parametrize("slides_first", [False, True])
def test_cold_workers_recheck_sources_and_permissions_at_every_boundary(slides_first):
    from runtime.evals.computer_restart import verify_each_app

    attempts = _every_app(slides_first)
    result = verify_each_app(attempts)
    assert result["restored"] == [1, 2 if slides_first else 3, 4, 5]
    assert result["approval_rounds"] == 5 and result["model_calls"] == 50
    assert result["workers"] == list(range(17, 22)) and result["pages_rechecked"] == [1] * 5
    with pytest.raises(ValueError):
        verify_each_app(attempts[:-1])
    changed = deepcopy(attempts)
    changed[-1]["verification"]["details"]["delivery"]["apps"] = (
        ["sheet", "writer", "slides"] if slides_first else ["sheet", "slides", "writer"]
    )
    with pytest.raises(ValueError):
        verify_each_app(changed)
    for stage, t in enumerate(attempts):
        for event in t["events"][2:]:
            changed = deepcopy(attempts)
            changed[stage]["events"].remove(event)
            with pytest.raises(ValueError):
                verify_each_app(changed)
        for field, bad in [
            ("worker_pid", attempts[(stage + 1) % 5]["worker_pid"]),
            ("case", "other"),
        ]:
            changed = deepcopy(attempts)
            changed[stage][field] = bad
            with pytest.raises(ValueError):
                verify_each_app(changed)
        for extra in [
            "start_spreadsheet",
            "start_editor_review",
            "publish_report",
            "discard_stale_recovery",
        ]:
            changed = deepcopy(attempts)
            changed[stage]["events"].insert(4, {"action": extra})
            with pytest.raises(ValueError):
                verify_each_app(changed)
        changed = deepcopy(attempts)
        changed[stage]["native"]["data_review"]["without_confirmation"]["milestones"] = [
            {"action": "start_writer"}
        ]
        with pytest.raises(ValueError):
            verify_each_app(changed)
        if stage == 4:
            continue
        for name in t["interruption"]["staged_sha256"]:
            changed = deepcopy(attempts)
            changed[stage]["interruption"]["staged_sha256"][name] = "f" * 64
            with pytest.raises(ValueError):
                verify_each_app(changed)
        changed = deepcopy(attempts)
        changed[stage]["interruption"]["no_partial_publish"] = False
        with pytest.raises(ValueError):
            verify_each_app(changed)
        changed = deepcopy(attempts)
        next_turn = changed[stage + 1]["events"]
        next_turn[4]["files"] = True
        with pytest.raises(ValueError):
            verify_each_app(changed)


@pytest.mark.parametrize("moved", [False, True])
def test_each_service_must_visit_every_expected_chapter_before_loading_any_files(moved):
    from runtime.evals.computer_restart import verify_each_app

    if moved:
        name = "sections_permanent"
        start = "https://wesmckinney.com/book/"
        sources = [start + "data-cleaning", start + "plotting-and-visualization"]
        cover, ids = "b6bc69203314", ("107242730fbf", "14d4b1f9e6fc")
    else:
        name = "sections_r4ds"
        start = "https://r4ds.hadley.nz/"
        sources = [start + "data-import.html", start + "data-transform.html"]
        cover, ids = "570eb150ae3d", ("b7cbf44c203a", "641bd2790b5d")
    events: list[dict[str, object]] = [
        {"action": "resume", "sections": 2},
        {"action": "start_browser"},
        {"action": "visit", "page_id": cover},
    ]
    for i, uid in enumerate(ids, 1):
        events.append({"action": "read_document", "page": i, "topics": 2})
        if moved:
            events.append({"action": "canonical_entry", "page_id": uid})
        events.extend(
            [
                {"action": "visit", "page_id": uid},
                {"action": "revalidate_checkpoint", "checked": i, "pages": 2},
            ]
        )
    events.extend(
        [
            {"action": "checkpoint_rechecked", "pages": 2},
            {"action": "revalidate_study", "pages": 2},
            {"action": "verify_reading", "records": 2},
        ]
    )
    tasks = _every_app()
    for item in tasks:
        item.update(case=name, start=start, events=deepcopy(events) + item["events"][4:])
        item["native"]["data_review"]["confirmation_rechecks"] = 2
    tasks[-1]["sources"] = sources
    if moved:
        tasks[-1]["verified_chapter_moves"] = 2
    assert verify_each_app(tasks)["pages_rechecked"] == [2] * 5

    for stage in range(5):
        for pos, e in enumerate(events):
            if e["action"] == "start_browser":
                continue
            other = deepcopy(tasks)
            del other[stage]["events"][pos]
            with pytest.raises(ValueError, match="missing_study_recheck"):
                verify_each_app(other)
        for action, field, value in [
            ("read_document", "page", True),
            ("visit", "page_id", ids[0]),
            ("revalidate_checkpoint", "checked", 1),
            ("revalidate_study", "pages", 1),
            ("verify_reading", "records", 1),
        ]:
            other = deepcopy(tasks)
            matches = [e for e in other[stage]["events"] if e["action"] == action]
            matches[0 if value is True else -1][field] = value
            with pytest.raises(ValueError, match="missing_study_recheck"):
                verify_each_app(other)
        other = deepcopy(tasks)
        sequence = other[stage]["events"]
        sequence.insert(len(events), sequence.pop(len(events) - 1))
        with pytest.raises(ValueError, match="missing_study_recheck"):
            verify_each_app(other)
    for key, wrong in [
        ("verified_chapter_moves", 1),
        ("sources", sources[::-1]),
        ("start", sources[0]),
    ]:
        other = deepcopy(tasks)
        other[-1][key] = wrong
        with pytest.raises(ValueError, match="missing_study_recheck"):
            verify_each_app(other)


@pytest.mark.parametrize(
    "key,subject,metric,field",
    [
        ("reach_directory", "国家", "Population", "大洲"),
        ("pick_leading", "背包", "Weight", "容量"),
    ],
)
def test_filtered_recheck_precedes_every_windows_write(key, subject, metric, field):
    from runtime.evals.computer_restart import _RESTART_CASES, _reference_url, verify_each_app
    from runtime.execution.misc.metric_bounds import binding
    from runtime.execution.suckers.research_contract import fingerprint

    case = _RESTART_CASES[key]
    tasks = _every_app()
    name, suffix = case.pages[0]
    target = _reference_url(case, suffix)
    last = tasks[-1]
    last["sources"] = [target]
    last["plan"] = {
        "topics": [name],
        "order": case.order,
        "per_topic": case.limit,
        "rank_column": case.rank_column,
        "metric_goal": "c" * 64,
        "pages": 1,
        "table_mode": "column",
        "rank_omitted": 0,
        "filters": [list(r) for r in case.filters],
        "metric_binding": binding("c" * 64, case.filters),
        "shortlist_bounds": [[field, *case.filters[0][1:]]],
        "shortlist": [
            case.shortlist_purpose,
            subject,
            metric,
            "site" if suffix else "page",
            "d" * 64,
        ],
        "shortlist_basis": [16],
    }
    sequence = [
        {"action": "resume", "sections": 1},
        {"action": "start_browser"},
        {"action": "visit", "page_id": fingerprint(case.start)[:12]},
    ]
    if suffix:
        sequence.extend(
            [
                {"action": "recheck_directory_link", "depth": 1},
                {"action": "visit", "page_id": fingerprint(target)[:12]},
            ]
        )
    sequence.extend(
        [
            {"action": "revalidate_checkpoint", "evidence": "e" * 12},
            {"action": "filter_table", "rows": 23, "records": 16},
            {"action": "rank_table", "rows": 16, "records": case.limit},
            {"action": "checkpoint_rechecked", "pages": 1},
        ]
    )
    for service in tasks:
        service["case"] = key
        service["start"] = case.start
        service["events"][:4] = deepcopy(sequence)
        service["native"]["data_review"]["preference"] = {
            "records": case.limit,
            "before_visit": True,
        }

    verify_each_app(tasks)
    for worker in range(5):
        for change in (
            {"rows": True},
            {"records": 15},
            {"rows": 20},
            {"action": "omit_table_missing"},
        ):
            bad = deepcopy(tasks)
            event = next(e for e in bad[worker]["events"] if e["action"] == "filter_table")
            event.update(change)
            with pytest.raises(ValueError, match="missing_directory_recheck"):
                verify_each_app(bad)
    for plan_change in [
        {"filters": [[case.filters[0][0], "!=", "EU"]]},
        {"metric_binding": "a" * 64},
        {"shortlist_bounds": []},
        {"rank_column": "Price"},
        {"per_topic": 1},
        {"order": "first"},
        {"metric_goal": "c" * 63},
        {"pages": True},
    ]:
        bad = deepcopy(tasks)
        bad[-1]["plan"].update(plan_change)
        with pytest.raises(ValueError, match="changed_filter_plan"):
            verify_each_app(bad)
    for mutation in ("missing", "late", "after_sort", "thin", "invalid_type"):
        bad = deepcopy(tasks)
        for worker_record in bad:
            events = worker_record["events"]
            item = next(e for e in events if e["action"] == "filter_table")
            events.remove(item)
            idx = next(i for i, e in enumerate(events) if e["action"] == "rank_table")
            if mutation == "late":
                events.append(item)
            elif mutation == "after_sort":
                events.insert(idx + 1, item)
            elif mutation in {"thin", "invalid_type"}:
                item["rows"] = 15 if mutation == "thin" else 23.0
                events.insert(idx, item)
        with pytest.raises(ValueError, match="missing_directory_recheck"):
            verify_each_app(bad)


@pytest.mark.parametrize("steps, omitted", [(1, 0), (2, 4)])
def test_routed_recommendation_requires_same_directory_and_row_proof_in_all_workers(steps, omitted):
    from runtime.evals.computer_restart import _RESTART_CASES, _reference_url, verify_each_app
    from runtime.execution.suckers.research_contract import fingerprint

    case = _RESTART_CASES["complete_codes" if omitted else "path_weight"]
    chain = _every_app()
    target = _reference_url(case, case.pages[0][1])
    chain[-1]["sources"] = [target]
    chain[-1]["plan"] = {
        "shortlist": [case.shortlist_purpose, "models", "Specific energy", "site", "a" * 64],
        "shortlist_basis": [51, 0, omitted, 0, 0, 0] if omitted else [51],
        "rank_omitted": omitted,
    }
    events = [
        {"action": "resume", "sections": 1},
        {"action": "start_browser"},
        {"action": "visit", "page_id": fingerprint(case.start)[:12]},
    ]
    for i in range(1, steps + 1):
        events.extend(
            [
                {"action": "recheck_directory_link", "depth": i},
                {
                    "action": "visit",
                    "page_id": fingerprint(target if i == steps else "intermediate")[:12],
                },
            ]
        )
    events.append({"action": "revalidate_checkpoint", "evidence": "a" * 12})
    if omitted:
        events.append({"action": "omit_ratio_rows", "rows": omitted})
    events.extend(
        [
            {"action": "rank_table", "rows": 51, "records": case.limit},
            {"action": "checkpoint_rechecked", "pages": 1},
        ]
    )
    for service in chain:
        service["case"] = case.key
        service["start"] = case.start
        service["events"][:4] = deepcopy(events)
    verify_each_app(chain)
    for worker in range(len(chain)):
        for name, field, value in [
            ("visit", "page_id", "0" * 12),
            ("recheck_directory_link", "depth", True),
            ("rank_table", "rows", 52),
            ("revalidate_checkpoint", "evidence", "b" * 12),
        ]:
            bad = deepcopy(chain)
            event = next(e for e in bad[worker]["events"] if e["action"] == name)
            event[field] = value
            with pytest.raises(ValueError, match="missing_directory_recheck"):
                verify_each_app(bad)
    for name in ["recheck_directory_link", "visit", "revalidate_checkpoint", "rank_table"]:
        bad = deepcopy(chain)
        for service in bad:
            service["events"] = [e for e in service["events"] if e["action"] != name]
        with pytest.raises(ValueError, match="missing_directory_recheck"):
            verify_each_app(bad)


def test_scroll_replica_is_one_page_with_two_identical_reads_before_each_write():
    from runtime.evals.computer_restart import _RESTART_CASES, verify_each_app
    from runtime.evals.review_computer_reports import _check_question_review
    from runtime.execution.misc.metric_bounds import binding
    from runtime.execution.suckers.research_contract import ResearchStop, fingerprint

    case = _RESTART_CASES["grip_fit"]
    tasks = _every_app()
    last = tasks[-1]
    last.update(sources=[case.start], review=True)
    last["plan"] = {
        "topics": [case.pages[0][0]],
        "order": case.order,
        "per_topic": case.limit,
        "rank_column": case.rank_column,
        "metric_goal": "c" * 64,
        "pages": 1,
        "table_mode": "column",
        "rank_omitted": 2,
        "filters": [list(v) for v in case.filters],
        "metric_binding": binding("c" * 64, case.filters),
        "shortlist_bounds": [["interface", "=", "Wired"]],
        "shortlist": [case.shortlist_purpose, "mice", "Width", "page", "d" * 64],
        "shortlist_basis": [17],
    }
    for worker in tasks:
        worker.update(case=case.key, start=case.start)
        review = worker["native"]["data_review"]
        review["preference"] = {"before_visit": True, "records": 3}
        review["without_confirmation"]["tool_model_calls"] = 0
        review["confirmation_rechecks"] = 2
        events = [{"action": "resume", "sections": 1}]
        for active in (True, False):
            events.extend(
                [
                    {"action": "start_browser"},
                    {"action": "visit", "page_id": fingerprint(case.start)[:12]},
                ]
            )
            if active:
                events.append({"action": "verify_original_table", "rows": 25})
            events.extend(
                [
                    {"action": "revalidate_checkpoint", "evidence": "a" * 12},
                    {"action": "filter_table", "rows": 25, "records": 19},
                    {"action": "omit_table_missing", "rows": 2},
                    {"action": "rank_table", "rows": 17, "records": 3},
                    {
                        "action": "checkpoint_rechecked" if active else "original_table_checked",
                        "pages": 1,
                    },
                ]
            )
        worker["events"][:4] = events
    _check_question_review(last, case)
    assert verify_each_app(tasks)["pages_rechecked"] == [2] * 5

    for i, change in (
        (3, {"rows": 24}),
        (9, {"action": "visit"}),
        (10, {"page_id": "b" * 12}),
        (11, {"evidence": "c" * 12}),
        (12, {"rows": 24}),
        (12, {"records": 17}),
        (13, {"rows": True}),
        (14, {"records": 3.0}),
        (15, {"pages": 2}),
    ):
        broken = deepcopy(tasks)
        broken[-1]["events"][i].update(change)
        with pytest.raises(ResearchStop, match="unverified_question_review"):
            _check_question_review(broken[-1], case)
        with pytest.raises(ValueError, match="missing_directory_recheck"):
            verify_each_app(broken)
    for i in range(16):
        changed = deepcopy(last)
        del changed["events"][i]
        with pytest.raises(ResearchStop, match="unverified_question_review"):
            _check_question_review(changed, case)
    for i in range(5):
        broken = deepcopy(tasks)
        events = broken[i]["events"]
        events.insert(15, events.pop(16))
        with pytest.raises(ValueError, match="missing_directory_recheck"):
            verify_each_app(broken)
    bad = deepcopy(last)
    bad["native"]["data_review"]["confirmation_rechecks"] = 1
    del bad["events"][9:16]
    with pytest.raises(ResearchStop, match="unverified_question_review"):
        _check_question_review(bad, case)
    for action in (
        "write_rows",
        "save_workbook",
        "restore_office",
        "start_writer",
        "publish_report",
    ):
        bad = deepcopy(last)
        bad["events"].insert(15, {"action": action})
        with pytest.raises(ResearchStop, match="unverified_question_review"):
            _check_question_review(bad, case)


def test_paged_recommendation_rechecks_every_page_even_without_a_first_page_winner():
    from runtime.evals.computer_restart import _RESTART_CASES, _reference_url
    from runtime.evals.review_computer_reports import _check_question_review
    from runtime.execution.misc.metric_bounds import binding
    from runtime.execution.suckers.research_contract import ResearchStop, fingerprint

    case = _RESTART_CASES["seasons_prefix_zh"]
    name, path = case.pages[0]
    base = _reference_url(case, path)
    urls = [base, base + "?page_num=2", base + "?page_num=3"]
    item = _every_app()[-1]
    item.update(case=case.key, start=case.start, review=True, sources=urls[1:])
    item["plan"] = {
        "topics": [name],
        "order": case.order,
        "per_topic": case.limit,
        "rank_column": case.rank_column,
        "metric_goal": "c" * 64,
        "pages": 3,
        "table_mode": "column",
        "rank_omitted": 0,
        "filters": [list(r) for r in case.filters],
        "metric_binding": binding("c" * 64, case.filters),
        "shortlist_bounds": [["年份", "=", "1992"], ["负场", "<", "35"]],
        "shortlist": [case.shortlist_purpose, "球队", "Wins", "site", "d" * 64],
        "shortlist_basis": [10],
        "shortlist_sources": urls,
    }
    review = item["native"]["data_review"]
    review["confirmation_rechecks"] = 3
    review["without_confirmation"]["tool_model_calls"] = 0
    review["preference"] = {"before_visit": True, "records": 3}

    def visit(url):
        return {"action": "visit", "page_id": fingerprint(url)[:12]}

    item["events"][:4] = [
        {"action": "resume", "sections": 1},
        visit(case.start),
        {"action": "recheck_directory_link", "depth": 1},
        visit(base),
        visit(base + "?page_num=1"),
        {"action": "verify_numbered_start"},
        {"action": "revalidate_checkpoint", "evidence": "a" * 12},
        visit(urls[1]),
        {"action": "revalidate_checkpoint", "evidence": "b" * 12},
        visit(urls[2]),
        {"action": "revalidate_checkpoint", "evidence": "c" * 12},
        {"action": "filter_table", "rows": 75, "records": 10},
        {"action": "rank_table", "rows": 10, "records": 3},
        {"action": "combine_pages", "pages": 3, "candidates": 10},
        {"action": "checkpoint_rechecked", "pages": 3},
    ]
    _check_question_review(item, case)
    for count in (True, 1, 2, 4, 3.0):
        broken = deepcopy(item)
        broken["native"]["data_review"]["confirmation_rechecks"] = count
        with pytest.raises(ResearchStop, match="unverified_question_review"):
            _check_question_review(broken, case)
    for index in (4, 5, 6, 7, 9, 10, 11, 12, 13, 14):
        broken = deepcopy(item)
        del broken["events"][index]
        with pytest.raises(ResearchStop, match="unverified_question_review"):
            _check_question_review(broken, case)
    for dest, src in ((7, 9), (10, 8), (8, 6)):
        broken = deepcopy(item)
        broken["events"][dest] = item["events"][src]
        with pytest.raises(ResearchStop, match="unverified_question_review"):
            _check_question_review(broken, case)


def test_recovery_of_a_spoken_question_requires_a_fresh_interpretation_in_every_worker():
    from runtime.evals.autonomous_computer import _can_use_office
    from runtime.evals.computer_restart import _RESTART_CASES

    case = _RESTART_CASES["talk_site_pair_mixed_days"]
    assert not case.office and not _can_use_office(case, confirm_data=False)
    pair = office_pair()
    for item in pair:
        item["case"] = case.key
        item["compare_url"] = case.compare_url
        item["plan"] = {"site_entries": [case.start, case.compare_url]}
        item["native"]["data_review"]["preference"] = {
            "records": case.limit,
            "before_visit": True,
            "first": True,
        }
    assert verify_restart(*pair)["pages_rechecked"] == [2, 2]
    for change in ("entries", "second", "missing"):
        altered = deepcopy(pair)
        if change == "entries":
            altered[-1]["plan"]["site_entries"].reverse()
        if change == "second":
            for item in altered:
                item["compare_url"] = case.start
        if change == "missing":
            altered[-1].pop("plan")
        with pytest.raises(ValueError, match="changed_comparison_entry"):
            verify_restart(*altered)
    for i in range(2):
        for key, value in (
            ("records", False),
            ("records", case.limit + 1),
            ("first", False),
            ("before_visit", False),
        ):
            altered = deepcopy(pair)
            altered[i]["native"]["data_review"]["preference"][key] = value
            with pytest.raises(ValueError, match="unverified_question_review"):
                verify_restart(*altered)
        altered = deepcopy(pair)
        altered[i]["events"].insert(0, {"action": "bind_preference"})
        with pytest.raises(ValueError, match="unverified_question_review"):
            verify_restart(*altered)


@pytest.mark.parametrize("worker", [0, 1])
@pytest.mark.parametrize(
    "bad",
    [
        "moved",
        "delayed",
        "bool_page",
        "bad_link",
        "not_int",
        "late_route",
        "missing",
        "two_at_one",
        "before_both",
        "swapped",
        "changed_id",
        "missing_id",
    ],
)
def test_directory_proofs_must_match_their_own_source_before_office(worker, bad):
    pair = office_pair()
    log = pair[worker]["events"]
    source, link, route = log[1], log[2], log[5]
    if bad == "moved":
        log.remove(link)
        log.insert(6, link)
    if bad == "delayed":
        log.remove(link)
        log.insert(4, link)
    if bad == "bool_page":
        source["page"] = True
    if bad == "bad_link":
        link["depth"] = 2
    if bad == "not_int":
        link["depth"] = True
    if bad == "late_route":
        log.remove(route)
        log.append(route)
    if bad == "missing":
        link.pop("depth")
    if bad == "two_at_one":
        route["depth"] = 2
        log[10]["depth"] = 0
    if bad == "before_both":
        log.remove(route)
        log.insert(1, route)
    if bad == "swapped":
        log[3]["evidence"], log[8]["evidence"] = log[8]["evidence"], log[3]["evidence"]
    if bad == "changed_id":
        log[8]["evidence"] = "3" * 12
    if bad == "missing_id":
        log[3].pop("evidence")
    with pytest.raises(ValueError):
        verify_restart(*pair)


def test_fresh_process_reuses_all_wps_files_and_rechecks_both_directory_paths():
    first, last = office_pair()
    proof = verify_restart(first, last)
    assert proof["pages_rechecked"] == [2, 2]
    assert proof["office_sha256"] == first["interruption"]["staged_sha256"]
    for name in proof["office_sha256"]:
        changed = deepcopy(last)
        changed["verification"]["details"]["files"][name] = "0" * 64
        with pytest.raises(ValueError):
            verify_restart(first, changed)
    for phase in (0, 1):
        for event in (
            "compare_source",
            "recheck_directory_link",
            "checkpoint_rechecked",
            "verify_site_route",
            "office_stage_verified" if phase == 0 else "editor_preview_checked",
        ):
            pair = office_pair()
            events = pair[phase]["events"]
            del events[next(i for i, e in enumerate(events) if e["action"] == event)]
            with pytest.raises(ValueError):
                verify_restart(*pair)
    last["events"].insert(-2, {"action": "start_writer"})
    with pytest.raises(ValueError):
        verify_restart(first, last)
