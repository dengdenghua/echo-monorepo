"""Independent Windows service processes, with fresh evidence and approvals.

Only the compiled public challenges are available. The parent checks exit,
staging, source verification and artifact hashes. No live registry, token,
prior transcript or serialized instruction is given to the reopening worker.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
from pathlib import Path
from typing import Any

import httpx

from runtime.execution.suckers.browser_research_model import ResearchPlanner
from runtime.sensing.model_router.openai_router import OpenAIModelRouter

from ._computer_browser_client import browser_client
from ._computer_chat import isolated_home
from ._computer_client import client_profile
from ._computer_socket import final_directory
from ._research_grade import (
    _ROUTED_PUBLIC,
    AVAILABLE_CASES,
    COLUMN_REPORTS,
    LOOKUP_MENUS,
    PUBLIC_DIRECTORY_LIMITS,
    PUBLIC_MEASURED_PICKS,
    PUBLIC_PRODUCT_GOALS,
    PUBLIC_SECTIONS,
    Challenge,
    _permanent_link,
    _reference_url,
    matching_filters,
    matching_labels,
    matching_purpose,
)
from .autonomous_computer import _can_use_office, _grounded_preference, _reviewed_column, trial

# Every worker below requires a new preview and a separate confirmation.
# Keep the same compiled-in cases as the confirmed report CLI, including
# a direct question that remains read-only outside this protocol.
_RESTART_CASES = {c.key: c for c in AVAILABLE_CASES if _can_use_office(c, confirm_data=True)}


def _write(path: Path, data: Any) -> None:
    with path.open("x", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)


def _worker(opts: argparse.Namespace) -> None:
    case = _RESTART_CASES[opts.case]
    phase = "office" if opts.worker == "pause" and opts.pause_at == "office" else opts.worker
    with (
        isolated_home(),
        client_profile("project"),
        browser_client(opts.app),
        httpx.Client(trust_env=False, timeout=115, follow_redirects=False) as client,
    ):
        router = OpenAIModelRouter(
            base_url=f"http://127.0.0.1:{opts.port}/v1",
            default_model=opts.model,
            api_key=os.environ.get("ECHO_TRIAL_LOCAL_KEY") or "local",
            timeout_seconds=115,
            client=client,
        )
        folder = final_directory(opts.output, opts.case)
        handoff = opts.pause_at == "each-app"
        before = _encrypted(folder) if handoff and phase != "pause" else ""
        planner = ResearchPlanner(router, opts.model)
        item = trial(
            planner,
            case,
            "wps",
            opts.output,
            websocket=True,
            slides=True,
            review=True,
            confirm_data=True,
            interrupt_after_sheet=phase == "pause",
            interrupt_before_publish=phase in {"office", "component", "pair", "editor"},
            clarify_section=case.section if case in LOOKUP_MENUS else "",
            restart=phase,
        )
        item["worker_pid"] = os.getpid()
        if handoff and item.get("status") in ("cancelled", "success"):
            item["recovery_link"] = {
                "input": before,
                "output": _encrypted(folder) if phase != "reopen" else "",
            }
        _write(opts.output / (opts.worker + ".json"), item)


def _encrypted(folder: Path) -> str:
    files = list(folder.glob(".echo-recovery-*.dpapi"))
    if (
        len(files) != 1
        or files[0].is_symlink()
        or not 1 < files[0].stat().st_size < 3 * 1024 * 1024
    ):
        raise ValueError("one_encrypted_prefix_required")
    data = files[0].read_bytes()
    if not data.startswith(b"EchoOffice\x01") or b"xl/worksheets/" in data:
        raise ValueError("expected_encrypted_prefix")
    return hashlib.sha256(data).hexdigest()


def _check(ok: bool, reason: str) -> None:
    if not ok:
        raise ValueError(reason)


def _paired_rechecks(events: list[dict[str, Any]], last: dict[str, Any], first_write: str) -> None:
    """Each directory hop belongs to exactly one source before the first Office event."""
    case = _RESTART_CASES.get(last["case"])
    entries = (last.get("plan") or {}).get("site_entries")
    if case is not None:
        _check(last.get("compare_url") == case.compare_url, "changed_comparison_entry")
        if entries or any(suffix for _, suffix in case.pages):
            _check(entries == [case.start, case.compare_url], "changed_comparison_entry")

    sources = [e.get("page") for e in events if e["action"] == "compare_source"]
    _check(
        sources == [1, 2] and all(type(n) is int for n in sources),
        "missing_comparison_recheck",
    )
    routes = [e for e in events if e["action"] == "verify_site_route"]
    _check(len(routes) == (2 if entries else 0), "missing_directory_recheck")
    if entries:
        # Short trace identifiers are a consistency check only. Recovery
        # itself checks the sealed data and full file digests separately.
        ids = [e.get("evidence") for e in events if e["action"] == "revalidate_checkpoint"]
        _check(
            len(ids) == 2
            and all(isinstance(i, str) and re.fullmatch("[0-9a-f]{12}", i) for i in ids)
            and ids
            == [e.get("evidence") for e in last["events"] if e["action"] == "revalidate_checkpoint"]
            and [e["depth"] for e in routes if "depth" in e]
            == [e.get("depth") for e in last["events"] if e["action"] == "verify_site_route"],
            "changed_comparison_route",
        )
    expected: list[str] = []
    depths: list[int] = []
    for page in (1, 2):
        expected.append("compare_source")
        if entries:
            route = routes[page - 1]
            depth = route.get("depth")
            if not (
                type(route.get("page")) is int
                and route["page"] == page
                and type(depth) is int
                and 0 <= depth <= 4
            ):
                raise ValueError("missing_directory_recheck")
            depths.extend(range(1, depth + 1))
            expected.extend(["recheck_directory_link"] * depth)
        expected.extend(["revalidate_checkpoint", "checkpoint_rechecked"])
        if entries:
            expected.append("verify_site_route")
    expected.extend(["compare_rankings", first_write])
    observed = [e.get("depth") for e in events if e["action"] == "recheck_directory_link"]
    _check(
        all(type(n) is int for n in observed) and observed == depths,
        "missing_directory_recheck",
    )
    _check(
        [e["action"] for e in events if e["action"] in expected] == expected,
        "missing_comparison_recheck",
    )


def _study_rechecks(
    events: list[dict[str, Any]], last: dict[str, Any], first_write: str, case: Challenge
) -> None:
    """Every service must rebuild the same index and each page, in order."""
    from runtime.execution.suckers.research_contract import fingerprint

    sources = [_reference_url(case, suffix) for _, suffix in case.pages]
    n = len(sources)
    expected: list[dict[str, Any]] = [
        {"action": "resume", "sections": n},
        {"action": "visit", "page_id": fingerprint(case.start)[:12]},
    ]
    moves = 0
    for i, ((_, suffix), url) in enumerate(zip(case.pages, sources, strict=True), 1):
        page = fingerprint(url)[:12]
        expected.append({"action": "read_document", "page": i, "topics": n})
        if _permanent_link(case, suffix):
            moves += 1
            expected.append({"action": "canonical_entry", "page_id": page})
        expected.extend(
            [
                {"action": "visit", "page_id": page},
                {"action": "revalidate_checkpoint", "checked": i, "pages": n},
            ]
        )
    expected.extend(
        [
            {"action": "checkpoint_rechecked", "pages": n},
            {"action": "revalidate_study", "pages": n},
            {"action": "verify_reading", "records": n},
            {"action": first_write},
        ]
    )
    actions = {e["action"] for e in expected} | {
        "canonical_entry",
        "review_study",
        "verify_study",
        "study_section",
        "select_study",
    }
    observed = [e for e in events if e["action"] in actions]
    _check(
        last.get("start") == case.start
        and last.get("sources") == sources
        and type(last.get("verified_chapter_moves", 0)) is int
        and last.get("verified_chapter_moves", 0) == moves
        and len(observed) == len(expected)
        and all(
            type(actual.get(key)) is type(value) and actual.get(key) == value
            for actual, needed in zip(observed, expected, strict=True)
            for key, value in needed.items()
        ),
        "missing_study_recheck",
    )


def _check_filtered_plan(plan: dict[str, Any], case: Challenge) -> None:
    """Check the user's original literal and its measured column separately."""
    from runtime.execution.misc.metric_bounds import binding
    from runtime.execution.misc.spoken_recommendation import direct_question, from_seal

    failure = "changed_filter_plan"
    filters = plan.get("filters")
    terms = plan.get("shortlist_bounds")
    text = plan.get("metric_goal")
    q = direct_question(case.goal)
    if not q or not isinstance(text, str) or not re.fullmatch("[0-9a-f]{64}", text):
        raise ValueError(failure)
    seal = plan.get("shortlist")
    intent = from_seal(q, seal)
    if (
        not intent
        or not matching_purpose(case, seal)
        or not isinstance(filters, list)
        or not all(
            isinstance(row, list) and len(row) == 3 and all(isinstance(v, str) for v in row)
            for row in filters
        )
    ):
        raise ValueError(failure)
    topics = plan.get("topics")
    column = plan.get("rank_column")
    _check(
        intent.count == case.limit
        and intent.site == bool(case.pages[0][1])
        and terms == [list(v) for v in intent.bounds]
        and len(filters) == len(intent.bounds)
        and plan.get("metric_binding") == binding(text, tuple((k, op, v) for k, op, v in filters))
        and matching_filters(case, filters, plan["metric_binding"])
        and isinstance(topics, list)
        and len(topics) == 1
        and isinstance(topics[0], str)
        and isinstance(column, str)
        and matching_labels(case, topics, column, text, plan.get("metric_section", ""))
        and plan.get("table_mode") == "column"
        and plan.get("order") == case.order
        and plan.get("per_topic") == case.limit
        and type(plan.get("pages")) is int
        and plan["pages"] == intent.pages == case.page_count
        and not plan.get("ratio_columns"),
        failure,
    )


def _route_rechecks(
    item: dict[str, Any], last: dict[str, Any], first_write: str, case: Challenge
) -> None:
    """The same table at a guessed address is not proof of directory replay."""
    from runtime.execution.suckers.research_contract import fingerprint

    failure = "missing_directory_recheck"
    source = _reference_url(case, case.pages[0][1])
    n = case.page_count
    targets = [source, *(f"{source}?page_num={i}" for i in range(2, n + 1))]
    sources = last.get("sources")
    plan = last.get("plan") or {}
    routed = bool(case.pages[0][1])
    basis = plan.get("shortlist_basis", ())
    if not isinstance(basis, (list, tuple)):
        raise ValueError(failure)
    skipped = plan.get("rank_omitted", 0)
    column = case in COLUMN_REPORTS
    if column:
        _check(
            item.get("start") == last.get("start") == case.start
            and _reviewed_column(case, item["events"], item["native"])
            and item.get("goal") == last.get("goal") == case.goal
            and sources == [source]
            and plan.get("topics") == [case.pages[0][0]]
            and plan.get("table_mode") == "column"
            and not basis
            and plan.get("kind") == "text"
            and plan.get("order") == "first"
            and type(plan.get("per_topic")) is int
            and plan["per_topic"] == case.limit
            and type(plan.get("pages")) is int
            and plan["pages"] == 1
            and not any(
                plan.get(k)
                for k in ("rank_column", "filters", "shortlist", "metric_goal", "rank_omitted")
            )
            and isinstance(plan.get("required_columns", ()), (tuple, list))
            and tuple(plan.get("required_columns", ())) == case.required_columns
            and plan.get("across_sections", False) is case.across_sections,
            failure,
        )
    else:
        if case.filters:
            _check_filtered_plan(plan, case)
        if len(basis) not in (1, 6):
            raise ValueError(failure)
        seal = plan.get("shortlist")
        _check(
            item.get("start") == last.get("start") == case.start
            and isinstance(sources, list)
            and bool(sources)
            and (plan.get("shortlist_sources", []) == (targets if n > 1 else []))
            and all(isinstance(s, str) and s in targets for s in sources)
            and len(sources) == len(set(sources))
            and all(type(n) is int and n >= 0 for n in basis)
            and (
                sum(basis[1:]) == skipped if len(basis) == 6 else not skipped or bool(case.filters)
            )
            and basis[0] >= case.limit
            and type(skipped) is int
            and skipped >= 0
            and isinstance(seal, (list, tuple))
            and len(seal) == 5
            and seal[0] == case.shortlist_purpose
            and seal[3] == ("site" if routed else "page"),
            failure,
        )

    def trail(events: list[dict[str, Any]]) -> list[dict[str, Any]]:
        markers = {
            "resume": ("sections",),
            "visit": ("page_id",),
            "recheck_directory_link": ("depth",),
            "verify_numbered_start": (),
            "revalidate_checkpoint": ("evidence",),
            "filter_table": ("rows", "records"),
            "omit_ratio_rows": ("rows",),
            "rank_table": ("rows", "records"),
            "combine_pages": ("pages", "candidates"),
            "checkpoint_rechecked": ("pages",),
            "directory_link": (),
            "canonical_entry": (),
            "directory_back": (),
            "omit_table_missing": ("rows",),
            "verify_original_table": ("rows",),
            "original_table_checked": ("pages",),
            "verify_entry_reload": ("pages",),
            "recheck_detail": (),
            "recheck_tab": (),
        }
        if case.original_table:
            markers["start_browser"] = ()
        if column:
            markers["recheck_directory_link"] = ("depth", "link_id", "card_evidence")
            markers["directory_preview"] = ("links",)
        return [
            {"action": e["action"], **{k: e.get(k) for k in markers[e["action"]]}}
            for e in events
            if e.get("action") in markers
        ]

    events = item["events"]
    route = trail(events)
    # Compare typed fields and actual order, independent of timings and
    # process ids. Include the evidence for rows outside the chosen set.
    _check(
        fingerprint(route) == fingerprint(trail(last["events"]))
        and next(
            (
                e.get("action")
                for e in events
                if e.get("action")
                in {
                    "start_spreadsheet",
                    "write_rows",
                    "save_workbook",
                    "start_writer",
                    "start_slides",
                    "restore_office",
                    "load_local_recovery",
                    "start_editor_review",
                    "publish_report",
                }
            ),
            None,
        )
        == first_write
        and route
        == trail(events[: next(i for i, e in enumerate(events) if e.get("action") == first_write)]),
        failure,
    )
    ids = [e["page_id"] for e in route if e["action"] == "visit"]
    proofs = [e["evidence"] for e in route if e["action"] == "revalidate_checkpoint"]
    if column:
        from runtime.execution.suckers.research_delivery import preview_digest

        # Agreement across workers is insufficient if all repeated the
        # same unrelated checkpoint. Bind the trace to the final receipt.
        details = last["verification"]["details"]
        digest = details.get("sha256")
        _check(
            isinstance(digest, str)
            and re.fullmatch(r"[a-f0-9]{64}", digest) is not None
            and proofs == [digest[:12]]
            and details.get("confirmed_preview_sha256")
            == preview_digest(plan, digest, details.get("delivery")),
            failure,
        )
    if column and case.directory_label:
        # _reviewed_column matched every registered link and destination.
        # The path and the revalidated table must match across all workers.
        _check(2 <= len(ids) <= 5 and len(route) == 2 * len(ids) + 2 and len(proofs) == 1, failure)
        return
    if column:
        # Older card-only workers did not record the link id. If present,
        # _reviewed_column checked its type and the full trail above binds
        # the same id to the identical card and page across all workers.
        hops = [e for e in route if e["action"] == "recheck_directory_link"]
        cards = [e.get("card_evidence") for e in hops]
        _check(
            len(cards) == len(proofs) == 1
            and all(isinstance(x, str) and re.fullmatch("[a-f0-9]{12}", x) for x in cards + proofs)
            and fingerprint(route)
            == fingerprint(
                [
                    {"action": "resume", "sections": 1},
                    {"action": "visit", "page_id": fingerprint(case.start)[:12]},
                    {
                        "action": "recheck_directory_link",
                        "depth": 1,
                        "link_id": hops[0].get("link_id"),
                        "card_evidence": cards[0],
                    },
                    {"action": "visit", "page_id": fingerprint(source)[:12]},
                    {"action": "revalidate_checkpoint", "evidence": proofs[0]},
                    {"action": "checkpoint_rechecked", "pages": 1},
                ]
            ),
            failure,
        )
        return
    if case.original_table:
        # A scroll replica requires a second browser with scripts off.
        # It is a second proof of the SAME page, never an extra page.
        _check(
            n == 1
            and not routed
            and bool(case.filters)
            and len(basis) == 1
            and len(ids) == len(proofs) == 2
            and ids[0] == ids[1]
            and proofs[0] == proofs[1],
            failure,
        )
        ids = ids[:1]
        proofs = proofs[:1]
    # The predeclared multi-page fixture shows an unnumbered copy at
    # the landing. Its numbered page one has to be compared on every run.
    route_pages = targets.copy()
    if n > 1:
        route_pages.insert(1, f"{source}?page_num=1")
    width = len(route_pages)
    _check(
        (2 <= len(ids) - width + 1 <= 5 if routed else len(ids) == width)
        and len(proofs) == n
        and all(isinstance(v, str) and re.fullmatch("[a-f0-9]{12}", v) for v in ids + proofs)
        and len(set(ids)) == len(ids)
        and len(set(proofs)) == n
        and ids[0] == fingerprint(case.start)[:12]
        and ids[-width:] == [fingerprint(u)[:12] for u in route_pages],
        failure,
    )
    expected: list[dict[str, Any]] = [
        {"action": "resume", "sections": 1},
        {"action": "visit", "page_id": ids[0]},
    ]
    for depth, page in enumerate(ids[1 : len(ids) - width + 1], 1):
        expected.extend(
            [
                {"action": "recheck_directory_link", "depth": depth},
                {"action": "visit", "page_id": page},
            ]
        )
    if n > 1:
        expected.extend(
            [{"action": "visit", "page_id": ids[-n]}, {"action": "verify_numbered_start"}]
        )
    for j, proof in enumerate(proofs):
        if j:
            expected.append({"action": "visit", "page_id": ids[-n + j]})
        expected.append({"action": "revalidate_checkpoint", "evidence": proof})
    if case.filters:
        counted = [e for e in route if e["action"] == "filter_table"]
        if len(counted) != 1 + int(case.original_table):
            raise ValueError(failure)
        scanned, eligible = counted[0]["rows"], counted[0]["records"]
        # Missing numbers can be excluded either in the predicate or in
        # the sort. Always account for the entire reviewed comparison.
        _check(
            type(scanned) is int
            and type(eligible) is int
            and (not case.original_table or eligible == basis[0] + skipped)
            and basis[0] <= eligible <= basis[0] + skipped <= scanned <= 1024,
            failure,
        )
        expected.append({"action": "filter_table", "rows": scanned, "records": eligible})
    if skipped:
        omitted = "omit_table_missing" if case.filters else "omit_ratio_rows"
        expected.append({"action": omitted, "rows": skipped})
    expected.append({"action": "rank_table", "rows": basis[0], "records": case.limit})
    if n > 1:
        expected.append({"action": "combine_pages", "pages": n, "candidates": basis[0]})
    expected.append({"action": "checkpoint_rechecked", "pages": n})
    if case.original_table:
        # Include the entire rejected population and omissions, too.
        table_rows = next(e["rows"] for e in expected if e["action"] == "filter_table")
        fresh = {"action": "start_browser"}
        expected = [
            expected[0],
            fresh,
            expected[1],
            {"action": "verify_original_table", "rows": table_rows},
            *expected[2:],
            fresh,
            *expected[1:-1],
            {"action": "original_table_checked", "pages": 1},
        ]
    _check(fingerprint(route) == fingerprint(expected), failure)


def _verified_turn(
    item: dict[str, Any], last: dict[str, Any], client: str, app: str, *, initial: bool, saves: int
) -> None:
    """Every process must receive the same task and an independent approval."""
    from runtime.execution.misc.report_review_intent import restart_requested, split_hold

    checks = 2 if last.get("compare_url") else 1
    native = item["native"]
    preview = native["data_review"]
    shown, refused = preview["preview"], preview["without_confirmation"]
    case = _RESTART_CASES.get(item.get("case", ""))
    lookup = case in LOOKUP_MENUS
    request = native["clarification"]["first_turn"] if lookup else shown
    turns = (request, shown, refused, native) if lookup else (shown, refused, native)
    _check(
        all(
            turn["verified_user_item"] is True
            and turn["in_scope"] is True
            and turn["websocket"] is True
            and turn["transport"] == "loopback"
            and turn["protocol_rejections"] == 0
            and turn["client"] == "project"
            and turn["browser_client"] == app
            and turn["client_sha256"] == client
            and turn["calls"] == 1
            for turn in turns
        )
        and shown["stop_code"] == "report_review_pause"
        and not request["requested_last"]
        and refused["stop_code"] == "report_confirmation_required"
        and all(
            t["turn_status"] == "completed"
            and t["message_checked"]
            and not t["verified_gateway_receipt"]
            for t in (shown, refused)
        )
        and native["turn_status"] == ("completed" if item is last else "cancelled")
        and native["verified_gateway_receipt"] is (item is last),
        "unverified_client_turn",
    )
    if lookup:
        from .review_computer_reports import _reviewed_lookup

        last_menu = last["native"]["clarification"]["first_turn"]
        chosen_grid = preview.get("grid_sha256")
        _check(
            case is not None
            and item["case"] == last["case"] == case.key
            and request["prompt"] == last_menu["prompt"]
            and request["choice_click"]["count"] == last_menu["choice_click"]["count"]
            and request["turn_status"] == "completed"
            and not request["verified_gateway_receipt"]
            and isinstance(chosen_grid, str)
            and bool(re.fullmatch("[0-9a-f]{64}", chosen_grid))
            and chosen_grid == last["native"]["data_review"].get("grid_sha256")
            and last["sources"] == [_reference_url(case, case.pages[0][1])]
            and _reviewed_lookup(item, case, completed=last if item is not last else None),
            "unverified_lookup_restart",
        )
    elif case is not None and not case.office:
        evidence = preview.get("preference")
        _check(
            isinstance(evidence, dict)
            and type(evidence.get("records")) is int
            and bool(case.compare_url) == bool(last.get("compare_url"))
            and _grounded_preference(case, item["events"], native, review=True),
            "unverified_question_review",
        )
    actions = [e["action"] for e in item["events"]]
    first_write = "start_spreadsheet" if initial else "load_local_recovery"
    if checks == 2:
        _paired_rechecks(item["events"], last, first_write)
    if (
        case is not None
        and case
        in _ROUTED_PUBLIC
        + PUBLIC_DIRECTORY_LIMITS
        + PUBLIC_MEASURED_PICKS
        + PUBLIC_PRODUCT_GOALS
        + COLUMN_REPORTS
    ):
        _check(checks == 1, "unexpected_directory_comparison")
        _route_rechecks(item, last, first_write, case)
    if case is not None and case in PUBLIC_SECTIONS:
        _check(checks == 1, "unexpected_study_comparison")
        _check(item.get("start") == case.start, "missing_study_recheck")
        _study_rechecks(item["events"], last, first_write, case)
    completion = (
        "original_table_checked" if case and case.original_table else "checkpoint_rechecked"
    )
    _check(
        actions.count("checkpoint_rechecked") == checks
        and actions.count(first_write) == 1
        and "revalidate_checkpoint" in actions
        and max(
            i for i, a in enumerate(actions) if a in ("revalidate_checkpoint", "recheck_detail")
        )
        < max(i for i, a in enumerate(actions) if a == completion)
        < actions.index(first_write)
        and (
            item is last
            or (
                native["interrupt_ack"]
                and native["interrupt_sent"]
                and "publish_report" not in actions
                and (not initial or not {"restore_office", "load_local_recovery"} & set(actions))
                and actions.count("save_local_recovery") == saves
                and actions.index(first_write) < actions.index("save_local_recovery")
            )
        ),
        "missing_revalidation_before_office",
    )
    _check(
        preview["no_staged_files"]
        and restart_requested(split_hold(request["prompt"])[1])
        and preview["without_confirmation"]["prompt"] == "继续"
        and native["prompt"] == "确认生成文件"
        and preview["confirmation_rechecks"]
        == sum(e["action"] in ("revalidate_checkpoint", "recheck_detail") for e in item["events"])
        and preview["confirmation_rechecks"] > 0
        and preview["preview"]["verified_user_item"]
        and preview["without_confirmation"]["verified_user_item"]
        and preview["without_confirmation"]["requested_last"]
        and not preview["without_confirmation"]["milestones"]
        and native["requested_last"]
        and native["calls"] == 1,
        "missing_fresh_confirmation",
    )


def verify_restart(first: dict[str, Any], last: dict[str, Any]) -> dict[str, Any]:
    stop = first["interruption"]
    office = stop["stage"] == "office_stage_verified"
    expected = {"data.xlsx", "brief.docx", "brief.pdf", "brief.pptx"} if office else {"data.xlsx"}
    _check(
        all(type(t["worker_pid"]) is int and t["worker_pid"] > 0 for t in (first, last))
        and first["worker_pid"] != last["worker_pid"]
        and first["case"] == last["case"],
        "missing_process_boundary",
    )
    _check(
        first["status"] == "cancelled"
        and not first["passed"]
        and not first["verified_receipt"]
        and stop["stage"] in {"spreadsheet", "office_stage_verified"}
        and first.get("compare_url") == last.get("compare_url")
        and stop["no_partial_publish"]
        and stop["first_turn"]["interrupt_ack"]
        and set(stop["staged_sha256"]) == expected,
        "invalid_pause",
    )
    client = first["native"]["client_sha256"]
    app = first["native"]["browser_client"]
    _check(app in {"ai", "os"} and bool(re.fullmatch("[0-9a-f]{64}", client)), "unknown_ui")
    for item in (first, last):
        _verified_turn(item, last, client, app, initial=item is first, saves=3 if office else 1)
    _check(
        last["passed"]
        and last["native"]["data_review"]["passed"]
        and last["verified_receipt"]
        and last["events"]
        and not last["false_success"],
        "incomplete_reopen",
    )
    if office:
        # Staged hashes alone are not proof that the correct applications
        # wrote them before shutdown, nor that the editor read them later.
        sheet = ["start_spreadsheet", "read_back_rows"]
        writer = ["start_writer", "export_pdf"]
        slides = ["start_slides", "save_slides"]
        editor = [
            "start_editor_review",
            "editor_preview_checked",
            "verify_five_files",
            "publish_report",
        ]
        recorded = set(
            sheet + writer + slides + editor + ["restore_office", "office_stage_verified"]
        )
        before = [e["action"] for e in first["events"] if e["action"] in recorded]
        after = [e["action"] for e in last["events"] if e["action"] in recorded]
        _check(
            before
            in (
                sheet + writer + ["office_stage_verified"] + slides + ["office_stage_verified"],
                sheet + slides + ["office_stage_verified"] + writer + ["office_stage_verified"],
            )
            and first["events"][-1]["action"] == "office_stage_verified"
            and first["events"][-1]["files"] == 4
            and [e["files"] for e in first["events"] if e["action"] == "office_stage_verified"]
            == ([3, 4] if before[2] == "start_writer" else [2, 4])
            and after == ["restore_office", *editor]
            and [e["files"] for e in last["events"] if e["action"] == "save_local_recovery"] == [5],
            "missing_editor_handoff",
        )
    old = stop["staged_sha256"]["data.xlsx"]
    files = last["verification"]["details"]["files"]
    _check(
        set(files) == {"data.xlsx", "brief.docx", "brief.pdf", "brief.pptx", "review.md"}
        and last["verification"]["verified"] is True
        and all(isinstance(d, str) and re.fullmatch("[a-f0-9]{64}", d) for d in files.values())
        and all(files[name] == digest for name, digest in stop["staged_sha256"].items()),
        "different_workbook",
    )
    _check(
        [e["files"] for e in first["events"] if e["action"] == "save_local_recovery"]
        in ([[1, 2, 4], [1, 3, 4]] if office else [[1]]),
        "missing_encrypted_write",
    )
    actions = [e["action"] for e in last["events"]]
    _check(
        "start_spreadsheet" not in actions
        and "read_back_rows" not in actions
        and "discard_stale_recovery" not in actions
        and [e["files"] for e in last["events"] if e["action"] == "load_local_recovery"]
        == [len(expected)]
        and [e["files"] for e in last["events"] if e["action"] == "restore_office"]
        == [len(expected)]
        and actions.count("publish_report") == actions.count("clear_local_recovery") == 1
        and actions.index("load_local_recovery")
        < actions.index("restore_office")
        < actions.index("publish_report")
        < actions.index("clear_local_recovery"),
        "not_reused",
    )
    _check(
        first["native"]["data_review"]["preview"]["prompt"]
        == last["native"]["data_review"]["preview"]["prompt"],
        "changed_request",
    )
    return {
        "workers": [first["worker_pid"], last["worker_pid"]],
        "workbook_sha256": old,
        **({"office_sha256": dict(stop["staged_sha256"])} if office else {}),
        "approval_rounds": 2,
        "pages_rechecked": [
            t["native"]["data_review"]["confirmation_rechecks"] for t in (first, last)
        ],
        "model_calls": sum(t["model_calls"] for t in (first, last)),
        "duration_ms": sum(t["duration_ms"] for t in (first, last)),
    }


_EVERY_APP = ("pause", "component", "pair", "editor", "reopen")
_SPREADSHEET = {"data.xlsx"}
_REPORT = {"brief.docx", "brief.pdf"}
_DECK = {"brief.pptx"}
_WPS = _SPREADSHEET | _REPORT | _DECK
_FILES = _WPS | {"review.md"}


def verify_each_app(results: list[dict[str, Any]]) -> dict[str, Any]:
    """Compare independent process receipts with every published byte.

    Only the middle two workers may choose their relative application order.
    Refuse a superficially valid final folder if any worker skipped authorization,
    re-created a prior output or consumed a different encrypted prefix.
    """
    _check(len(results) == len(_EVERY_APP), "incomplete_process_chain")
    first, component, _, _, last = results
    pids = [r["worker_pid"] for r in results]
    _check(
        all(type(p) is int and p > 0 for p in pids) and len(set(pids)) == len(pids),
        "missing_process_boundary",
    )
    client = first["native"]["client_sha256"]
    app = first["native"]["browser_client"]
    _check(app in {"ai", "os"} and bool(re.fullmatch("[0-9a-f]{64}", client)), "unknown_ui")
    _check(
        last["passed"]
        and last["status"] == "success"
        and last["verified_receipt"]
        and last["native"]["data_review"]["passed"]
        and last["verification"]["verified"] is True,
        "incomplete_reopen",
    )
    files = last["verification"]["details"]["files"]
    _check(
        set(files) == _FILES
        and all(isinstance(d, str) and re.fullmatch("[a-f0-9]{64}", d) for d in files.values()),
        "invalid_publication",
    )
    second = set(component["interruption"]["staged_sha256"])
    _check(second in (_SPREADSHEET | _REPORT, _SPREADSHEET | _DECK), "incomplete_component")
    writer = ["start_writer", "export_pdf"]
    slides = ["start_slides", "save_slides"]
    order = [slides, writer] if second & _DECK else [writer, slides]
    apps = ["sheet", "slides", "writer"] if second & _DECK else ["sheet", "writer", "slides"]
    delivery = last["verification"]["details"]["delivery"]
    _check(delivery["apps"] == apps and delivery["review"] is True, "wrong_planned_order")
    # These action counts are independently observed. The encrypted cache is
    # re-sealed during final validation, even when no writer has to be reopened.
    prefixes = [_SPREADSHEET, second, _WPS, _FILES, _FILES]
    phases = [
        ["start_spreadsheet", "save_local_recovery", "read_back_rows"],
        [*order[0], "save_local_recovery", "office_stage_verified"],
        [*order[1], "save_local_recovery", "office_stage_verified"],
        [
            "start_editor_review",
            "editor_preview_checked",
            "save_local_recovery",
            "verify_five_files",
        ],
        ["save_local_recovery", "verify_five_files", "publish_report", "clear_local_recovery"],
    ]
    boundary = ["spreadsheet", "office_stage_verified", "office_stage_verified", "verified_staging"]
    resume = ["load_local_recovery", "restore_office"]
    tracked = {a for phase in phases for a in phase} | set(resume) | {"discard_stale_recovery"}
    prompt = first["native"]["data_review"]["preview"]["prompt"]
    for i, item in enumerate(results):
        _check(
            item["case"] == first["case"]
            and item.get("compare_url") == first.get("compare_url")
            and item["native"]["data_review"]["preview"]["prompt"] == prompt
            and not item.get("false_success"),
            "changed_request",
        )
        _verified_turn(item, last, client, app, initial=i == 0, saves=1)
        events = item["events"]
        plan = (resume if i else []) + phases[i]
        _check(
            [e["action"] for e in events if e["action"] in tracked] == plan, "wrong_handoff_order"
        )
        for e in events:
            if e["action"] in resume + [
                "save_local_recovery",
                "office_stage_verified",
                "verify_five_files",
            ]:
                expected = len(prefixes[i - 1] if e["action"] in resume else prefixes[i])
                _check(type(e.get("files")) is int and e["files"] == expected, "wrong_prefix_size")
        if item is not last:
            stop = item["interruption"]
            _check(
                item["status"] == "cancelled"
                and not item["passed"]
                and not item["verified_receipt"]
                and stop["stage"] == boundary[i]
                and stop["no_partial_publish"]
                and stop["first_turn"]["interrupt_ack"]
                and events[-1]["action"] == plan[-1],
                "invalid_pause",
            )
            _check(
                stop["staged_sha256"] == {k: files[k] for k in prefixes[i]},
                "modified_before_publication",
            )
    return {
        "workers": pids,
        "approval_rounds": len(results),
        "apps": apps,
        "pages_rechecked": [r["native"]["data_review"]["confirmation_rechecks"] for r in results],
        "restored": [len(p) for p in prefixes[:-1]],
        "duration_ms": sum(r["duration_ms"] for r in results),
        "model_calls": sum(r["model_calls"] for r in results),
        "verified_sha256": dict(files),
    }


def verify_recovery_links(workers: list[dict[str, Any]], seals: list[str]) -> int:
    """Cross-check the parent's four observations with both ends of each handoff."""
    _check(
        len(workers) == len(_EVERY_APP)
        and len(seals) == len(workers) - 1
        and all(isinstance(h, str) and re.fullmatch("[0-9a-f]{64}", h) for h in seals)
        and len(set(seals)) == len(seals),
        "invalid_sealed_packages",
    )
    for i, item in enumerate(workers):
        expected = {
            "input": seals[i - 1] if i else "",
            "output": seals[i] if i < len(seals) else "",
        }
        _check(item.get("recovery_link") == expected, "changed_recovery_package")
    return len(seals)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--case", required=True, choices=tuple(_RESTART_CASES))
    parser.add_argument("--port", required=True, type=int)
    parser.add_argument("--model", required=True)
    parser.add_argument("--app", choices=("ai", "os"), default="os")
    parser.add_argument(
        "--pause-at",
        choices=("sheet", "office", "each-app"),
        default="sheet",
        help="Stop after the sheet, all of WPS, or each verified application with a final publication worker.",
    )
    parser.add_argument("--worker", choices=_EVERY_APP, help=argparse.SUPPRESS)
    opts = parser.parse_args()
    root = opts.output.absolute()
    opts.output = root
    if sys.platform != "win32" or not 1 <= opts.port <= 65535:
        parser.error("requires a Windows workstation and local model port")
    phases = _EVERY_APP if opts.pause_at == "each-app" else ("pause", "reopen")
    if opts.worker:
        if opts.worker not in phases:
            parser.error("the worker must match the chosen recovery stages")
        _worker(opts)
        return
    root.mkdir(parents=True, exist_ok=False)
    with client_profile("project"):
        folder = final_directory(root, opts.case)
    results = []
    seals: list[str] = []
    for phase in phases:
        if seals:
            _check(_encrypted(folder) == seals[-1], "replaced_recovery_package")
        # subprocess.run waits for process exit. Each invocation creates a new
        # model router, isolated home, plugin registry and authenticated socket.
        subprocess.run(
            [
                sys.executable,
                "-B",
                "-m",
                "runtime.evals.computer_restart",
                "--worker",
                phase,
                "--pause-at",
                opts.pause_at,
                "--case",
                opts.case,
                "--port",
                str(opts.port),
                "--model",
                opts.model,
                "--app",
                opts.app,
                "--output",
                str(root),
            ],
            check=True,
        )
        item = json.loads((root / (phase + ".json")).read_bytes())
        results.append(item)
        print(
            json.dumps(
                {
                    k: item.get(k)
                    for k in (
                        "case",
                        "worker_pid",
                        "reason",
                        "stop_code",
                        "status",
                        "duration_ms",
                        "model_calls",
                        "matched_records",
                    )
                }
            ),
            flush=True,
        )
        if phase != "reopen":
            _check(
                item["status"] == "cancelled" and not (folder / opts.case).exists(),
                "pause_not_observed",
            )
            digest = _encrypted(folder)
            _check(digest not in seals, "repeated_recovery_package")
            seals.append(digest)
    _check(
        not list(folder.glob(".echo-recovery-*")) and not list(folder.glob(".echo-office-*")),
        "recovery_not_cleaned",
    )
    last = results[-1]
    if opts.pause_at == "each-app":
        result = verify_each_app(results)
        result["sealed_packages"] = seals
        result["recovery_links"] = verify_recovery_links(results, seals)
    else:
        result = verify_restart(results[0], last)
        _check(("office_sha256" in result) == (opts.pause_at == "office"), "wrong_recovery_stage")
    _write(
        root / "trials.json",
        {
            "suite": "echo.research.live.v1",
            "model": opts.model,
            "client": "project",
            "browser_client": opts.app,
            "slides": True,
            "review": True,
            "confirm_data": True,
            "selected": [opts.case],
            "restart": result,
            "cases": [last],
        },
    )
    from .review_computer_reports import review_run

    report = review_run(root)
    print(
        json.dumps(
            {
                **result,
                "files": report["files"],
                "rows": report["rows"],
                "verified": report["verified"],
            }
        )
    )


if __name__ == "__main__":
    main()
