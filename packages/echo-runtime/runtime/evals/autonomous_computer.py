"""Opt-in live practice-site trials with a real loopback model and independent grading.

This program is never run by the settings self-check or unit tests. Each
challenge provides only a goal and a starting page to the execution layer.
The judge reads its answer pages independently after that layer finishes.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import time
from contextvars import copy_context
from pathlib import Path
from typing import Any

import httpx

from runtime.execution.misc.computer_evidence import has_verified_outcome
from runtime.execution.misc.guide_intent import selection_title
from runtime.execution.suckers.browser_research_model import ResearchPlanner
from runtime.execution.suckers.research_skills import ResearchService
from runtime.execution.tool_engine.tool_protocol import normalize_tool_result
from runtime.platform.models.llm import ModelRequest, ModelResponse, ModelRouter, ToolCall
from runtime.platform.process.session import Session, session_scope
from runtime.safety.approval.cancellation import CancellationSource, scoped_cancellation
from runtime.sensing.model_router.openai_router import OpenAIModelRouter

from ._computer_browser_client import active_browser, browser_client
from ._computer_client import PROFILES, active_profile, client_profile
from ._research_grade import (
    ALL_CASES,
    AVAILABLE_CASES,
    CASES,
    COLUMN_REPORTS,
    COMPOUND_TABLES,
    DIRECTORY_TABLES,
    DOCUMENT_LISTS,
    DOCUMENT_TITLES,
    ENTRY_TABLES,
    FIELD_CASES,
    FIELD_PAGES,
    FIELD_RANKINGS,
    FILTERED_TABLES,
    FRESH_DOMAINS,
    GROUPED_TABLES,
    LISTINGS,
    LOOKUP_MENUS,
    METRIC_RECHECKS,
    METRIC_TABLES,
    NAMED_TABLES,
    OPEN_REFERENCES,
    PAGED_TABLES,
    PAIRED_PREFERENCES,
    PAIRED_RANKINGS,
    PEER_LOOKUPS,
    PROFILE_RANKINGS,
    PUBLIC_ROUND,
    PUBLIC_TABLES,
    PUBLIC_TRANSFER,
    RANK_GAPS,
    RANKED_TABLES,
    REFERENCE_PAGES,
    REFERENCE_SET,
    ROLE_TABLES,
    SEARCH_RANKINGS,
    SITE_FOLLOWUP,
    SITE_MENU_TASKS,
    SITE_TABLES,
    SPOKEN_PAIRS,
    TAB_TABLES,
    TRANSFER_PAGES,
    Challenge,
    column_delivery_digest,
    grade,
    matching_filters,
    matching_labels,
    matching_purpose,
    unscoped_section,
)
from .review_computer_reports import _reviewed_column, _reviewed_lookup


def _interruptible(planner: ResearchPlanner) -> tuple[ResearchPlanner, CancellationSource]:
    """Cancel on the second distinct topic. Never supply a synthetic model response."""
    cancel = CancellationSource()
    observed = set()

    class Interrupt(ModelRouter):
        capabilities = getattr(planner.router, "capabilities", None)
        primary = getattr(planner.router, "primary", None)

        def call_stream(self, request: ModelRequest) -> Any:
            return planner.router.call_stream(request)

        def call(self, request: ModelRequest) -> ModelResponse:
            response = planner.router.call(request)
            if request.tools or cancel.token.is_cancelled:
                return response
            try:
                data = json.loads(str(request.messages[-1].content))
            except ValueError:
                return response
            if isinstance(data, dict) and (topic := data.get("current_topic")):
                observed.add(topic)
                if len(observed) == 2:
                    cancel.cancel(reason="trial interruption")
            return response

    return ResearchPlanner(Interrupt(), planner.model, planner.system_provider), cancel


def _interrupted(
    planner: ResearchPlanner, args: dict[str, str], root: Path, windows: bool
) -> tuple[dict[str, Any], dict[str, Any]]:
    wrapped, cancel = _interruptible(planner)
    workflow = ResearchService(
        wrapped,
        lambda: lambda: False,
        office=windows,
    ).skill()
    kwargs = {**args, **({"sandbox_dir": str(root)} if windows else {})}
    owner = Session(actor="evaluation", thread_id="resumption")
    with session_scope(owner), scoped_cancellation(cancel.token):
        first = workflow.handler(**kwargs)
    clean = not windows or not (root / args["folder"]).exists()
    audit: dict[str, Any] = {
        "status": first.get("status"),
        "sections": first.get("verified_sections"),
        "events": first["events"],
        "no_partial_publish": clean,
        "passed": False,
        "model_calls": first.get("model_calls"),
        "duration_ms": first.get("duration_ms"),
    }
    if (
        not clean
        or first["status"] != "cancelled"
        or first.get("verified_sections") != 1
        or not first.get("resume")
    ):
        return first, audit
    with session_scope(Session(actor="different", thread_id="resumption")):
        denied = workflow.handler(**kwargs, resume=first["resume"])
    audit["other_actor_rejected"] = (
        denied.get("reason") == "checkpoint_missing_or_mismatch" and not denied["model_calls"]
    )
    with session_scope(owner):
        second = workflow.handler(**kwargs, resume="last")
        if second.get("ok"):
            repeat = workflow.handler(**kwargs, resume=first["resume"])
            audit["replay_rejected"] = (
                repeat.get("reason") in ("checkpoint_missing_or_mismatch", "output_already_exists")
                and not repeat["model_calls"]
            )
    audit["revalidated_pages"] = sum(
        x["action"] == "revalidate_checkpoint" for x in second["events"]
    )
    audit["passed"] = bool(
        audit["other_actor_rejected"]
        and audit.get("replay_rejected")
        and audit["revalidated_pages"]
        == (
            sum(x["action"] == "check_number_page" for x in first["events"])
            if second.get("plan", {}).get("guide_numbers")
            else second.get("plan", {}).get("pages")
        )
    )
    for key in ("model_calls", "input_tokens", "output_tokens"):
        second[key] += first[key]
    return second, audit


def _can_use_office(case: Challenge, confirm_data: bool) -> bool:
    # Preserve the original read-only trials. Only a separately requested
    # data preview permits appending a Windows deliverable to a chat question.
    from ._research_grade import PUBLIC_CHAT_CASES

    return case.office or (confirm_data and case in PUBLIC_CHAT_CASES + SPOKEN_PAIRS + LOOKUP_MENUS)


def _grounded_preference(
    case: Challenge, events: list[dict[str, Any]], selection: dict[str, Any] | None, *, review: bool
) -> bool:
    from ._research_grade import PUBLIC_CHAT_CASES

    if case not in SPOKEN_PAIRS + PUBLIC_CHAT_CASES:
        return True
    if review:
        # The interpretation must occur exactly once, before visiting
        # either source. Later turns recover it from the preview seal.
        trace = (selection or {}).get("data_review", {}).get("preference", {})
        return bool(
            trace.get("records") == case.limit
            and trace.get("before_visit") is True
            and (case not in SPOKEN_PAIRS or trace.get("first") is True)
            and not any(e.get("action") == "bind_preference" for e in events)
        )
    if case in SPOKEN_PAIRS:
        return bool(
            events
            and events[0].get("action") == "bind_preference"
            and events[0].get("records") == case.limit
            and sum(e.get("action") == "bind_preference" for e in events) == 1
        )
    # Starting a browser is allowed. Inspecting the site first and
    # fitting a purpose to the data found there does not qualify.
    binds = [i for i, e in enumerate(events) if e.get("action") == "bind_preference"]
    return (
        len(binds) == 1
        and events[binds[0]].get("records") == case.limit
        and not any(
            e.get("action") in ("visit", "choose_shortlist_measure", "collect")
            for e in events[: binds[0]]
        )
    )


def _table_selected(
    case: Challenge, item: dict[str, Any], *, confirm_data: bool, confirmation_width: int
) -> bool:
    """Read the selection from the collection turn, even when the publishing worker only restores."""
    events = item.get("events") or []
    if not any(e.get("action") in ("directory_link", "recheck_directory_link") for e in events):
        return False
    if confirm_data and case in LOOKUP_MENUS:
        return _reviewed_lookup(item, case)
    if confirm_data and case in COLUMN_REPORTS:
        return _reviewed_column(
            case, events, item.get("native"), confirmation_width=confirmation_width
        )
    return any(e["action"] == "select_table" for e in events) or bool(
        (item.get("interruption") or {}).get("passed")
    )


def trial(
    planner: ResearchPlanner,
    case: Challenge,
    office: str,
    root: Path,
    *,
    interrupt: bool = False,
    interrupt_after_sheet: bool = False,
    interrupt_before_publish: bool = False,
    interrupt_each_app: bool = False,
    native: bool = False,
    full_catalog: bool = False,
    model_catalog: bool = False,
    chat: bool = False,
    realtime: bool = False,
    websocket: bool = False,
    slides: bool = False,
    review: bool = False,
    confirm_data: bool = False,
    confirmation_width: int = 0,
    reviewed_task: str | None = None,
    clarify_entry: str = "",
    clarify_section: str = "",
    clarify_pair: tuple[str, str] | None = None,
    restart: str = "",
) -> dict[str, Any]:
    chat = chat or realtime or websocket
    native = native or full_catalog or model_catalog or chat
    windows = bool(office and _can_use_office(case, confirm_data))
    if slides and (not windows or office != "wps" or not native):
        raise ValueError("slides require a native WPS report")
    if review and not slides:
        raise ValueError("editor preview requires slides")
    if interrupt_each_app:
        if not (review and websocket) or interrupt_before_publish or interrupt_after_sheet:
            raise ValueError("choose per-app recovery alone for a five-file WebSocket report")
        interrupt_after_sheet = interrupt_before_publish = True
    handoff = interrupt_after_sheet or interrupt_before_publish
    if handoff and (
        not windows
        or not native
        or interrupt
        or (interrupt_after_sheet and interrupt_before_publish and not websocket)
    ):
        raise ValueError("choose a valid cancellation point for a native Windows report")
    service = ResearchService(planner, lambda: lambda: False, office=windows)
    tool = service.skill()
    args = {"goal": case.goal, "url": case.start}
    if case.compare_url:
        args["compare_url"] = case.compare_url
    if windows:
        args.update(folder=case.key, engine=office)
    start = time.perf_counter()
    audit = None
    selection = None
    if native:
        from ._computer_host import execute_turn

        active, cancel = _interruptible(planner) if interrupt else (planner, None)
        if handoff:
            cancel = CancellationSource()
        answer, selection = execute_turn(
            active,
            root=root,
            cancel=cancel,
            full_catalog=full_catalog,
            model_catalog=model_catalog,
            chat=chat,
            realtime=realtime,
            websocket=websocket,
            interrupt_after_sheet=interrupt_after_sheet,
            interrupt_before_publish=interrupt_before_publish,
            interrupt_each_app=interrupt_each_app,
            slides=slides,
            review=review,
            confirm_data=confirm_data,
            confirmation_width=confirmation_width,
            restart=restart,
            reviewed_task=reviewed_task,
            clarify_entry=clarify_entry,
            clarify_section=clarify_section,
            clarify_pair=clarify_pair,
            **args,
        )
        audit = selection.pop("interruption", None)
    elif interrupt:
        answer, audit = _interrupted(planner, args, root, windows)
    else:
        answer = tool.handler(**args, **({"sandbox_dir": str(root)} if windows else {}))
    duration = round((time.perf_counter() - start) * 1000)
    if clarify_pair is not None:
        from ._computer_host import unscoped_pair_goal

        args.update(goal=unscoped_pair_goal(case.goal, clarify_pair), resume="last")
    if clarify_section:
        question = unscoped_section(case.goal, clarify_section)
        if not question:
            raise ValueError("section mismatch")
        args.update(goal=question, resume="last")
    if confirm_data:
        from runtime.execution.misc.report_review_intent import RECOVERY_ZH, REVIEW_ZH

        suffix = REVIEW_ZH + (RECOVERY_ZH if restart else "")
        args.update(goal=args["goal"] + " " + suffix, resume="last")
    cooked = normalize_tool_result(
        ToolCall(
            name=tool.name,
            input={
                **args,
                **({"slides": True} if slides else {}),
                **({"review": True} if review else {}),
            },
            id=case.key,
        ),
        answer,
        max_chars=16_000,
        prune_middle=True,
        spill_oversized=True,
    )
    rows = answer.get("records", [])
    verified = has_verified_outcome(tool.name, cooked.rendered) and not cooked.is_error
    if verified and "record_index" in answer and answer["plan"].get("table_mode"):
        from runtime.execution.suckers.research_contract import Inquiry, indexed_table

        rows = [
            r.as_dict() for r in indexed_table(Inquiry(**answer["plan"]), answer["record_index"])
        ]
    if verified and "record_index" in answer and answer["plan"]["kind"] == "price":
        # The compact receipt retains every field scored by the price rubric.
        index, plan = answer["record_index"], answer["plan"]
        rows = [
            {
                "topic": plan["topics"][i // plan["per_topic"]],
                "name": name,
                "amount": amount,
                "unit": unit,
                "source": index["sources"][source],
            }
            for i, (name, amount, unit, source) in enumerate(index["items"])
        ]
    if verified and windows:
        if websocket:
            from ._computer_socket import final_directory

            root = final_directory(root, case.key)
        try:
            digests = answer["verification"]["details"]["files"]
            verified = (
                ("brief.pptx" in digests) == slides
                and ("review.md" in digests) == review
                and all(
                    hashlib.sha256((root / case.key / f).read_bytes()).hexdigest() == d
                    for f, d in digests.items()
                )
            )
        except (OSError, KeyError):
            verified = False
    result: dict[str, Any] = {
        "case": case.key,
        "new_task": case.holdout and not (clarify_entry or clarify_section or clarify_pair),
        "start": case.start,
        **({"compare_url": case.compare_url} if case.compare_url else {}),
        "goal": case.goal,
        "tool": tool.name,
        "windows_engine": office if windows else None,
        "slides": slides,
        "review": review,
        "duration_ms": duration,
        "status": answer["status"],
        "reason": answer.get("reason"),
        "events": answer.get("events", []),
        "plan": answer.get("plan"),
        "model_calls": answer.get("model_calls", (selection or {}).get("tool_model_calls", 0))
        + (selection or {}).get("selection_calls", 0)
        + (selection or {}).get("clarification", {}).get("prior_tool_calls", 0),
        "input_tokens": answer.get("input_tokens"),
        "output_tokens": answer.get("output_tokens"),
        "verification": answer.get("verification"),
        "verified_receipt": verified,
        "interruption": audit,
        "native": selection,
        "actual_records": len(rows),
        # A reference failure cannot remove requested rows from the
        # denominator. Only an independent grade can award matches.
        "expected_records": len(case.pages) * case.limit,
        "matched_records": 0,
        "sources": list(dict.fromkeys(r["source"] for r in rows)),
    }
    # Do not save verbatim quotes, contact fields, raw HTML, prompts or model traces.
    if rows and rows[0].get("amount"):
        result["items"] = [[r["topic"], r["name"], r["amount"], r["unit"]] for r in rows]
    # A narrower plan can occasionally get the same answer by accident.
    # Verify requested coverage separately from the row-by-row answer.
    p = answer.get("plan") or {}
    result["plan_matches"] = (
        matching_labels(
            case,
            p.get("topics", ()),
            p.get("rank_column", ""),
            p.get("metric_goal", ""),
            p.get("lookup_section", "") if case in LOOKUP_MENUS else p.get("metric_section", ""),
        )
        and p.get("pages") == case.page_count
        and tuple(p.get("required_columns", ())) == case.required_columns
        and p.get("across_sections", False) is case.across_sections
        and p.get("order") == case.order
        and p.get("filter_column", "").casefold() == case.filter_column.casefold()
        and p.get("filter_value", "") == case.filter_value
        and matching_filters(case, p.get("filters", ()), p.get("metric_binding", ""))
        and matching_purpose(case, p.get("shortlist"), p.get("comparison_basis", ()))
        and (
            (
                tuple(p.get("site_entries", ())) == (case.start, case.compare_url)
                and [
                    (e.get("page"), e.get("depth", 0) > 0)
                    for e in result["events"]
                    if e.get("action") == "verify_site_route"
                    and type(e.get("depth")) is int
                    and 0 <= e["depth"] <= 4
                ]
                == [(i, bool(path)) for i, (_, path) in enumerate(case.pages, 1)]
                and sum(
                    e.get("action") in {"directory_link", "recheck_directory_link"}
                    for e in result["events"]
                )
                >= sum(bool(path) for _, path in case.pages)
            )
            if case.compare_url and (case in SITE_MENU_TASKS or any(path for _, path in case.pages))
            else not p.get("site_entries")
        )
        and _grounded_preference(case, result["events"], selection, review=confirm_data)
        and (
            case not in PAIRED_PREFERENCES + SPOKEN_PAIRS + SITE_MENU_TASKS
            or any(
                e.get("action") == "verify_comparison_choices" and e.get("pages") == 2
                for e in result["events"]
            )
        )
        and (
            not case.shortlist_purpose
            or any(
                e.get("action") in {"verify_shortlist_measure", "checkpoint_rechecked"}
                for e in result["events"]
            )
        )
        and (
            not (case.filter_column or case.filters)
            or any(
                e.get("action") == "filter_table"
                and e["records"] >= case.limit
                and e["rows"] > e["records"]
                for e in result["events"]
            )
        )
        and (not case.rank_column or p.get("kind") == "number")
        and (not case.compare_url or p.get("table_mode") == "comparison")
        and (
            case.reading_sections is None
            or (
                p.get("table_mode") == "reading"
                and p.get("guide_entry") == case.start
                and p.get("guide_sections") == case.reading_sections
                and p.get("guide_goal", "") == case.study_goal
                and p.get("guide_purpose", "") == case.parameter_goal
                and p.get("guide_numbers", False) is bool(case.number_values)
                and (
                    not case.study_goal
                    or any(
                        event["action"] == "review_study"
                        and event.get("accepted") is True
                        or event["action"] == "revalidate_study"
                        for event in result["events"]
                    )
                )
                and (
                    not case.reading_index
                    or (
                        any(
                            e["action"] == "check_number_page" and e.get("page", 0) >= 2
                            for e in result["events"]
                        )
                        if case.number_values
                        else any(e["action"] == "open_reading_index" for e in result["events"])
                    )
                )
                and (
                    (
                        (
                            observed := [
                                e["page"]
                                for e in result["events"]
                                if e["action"] == "check_number_page"
                            ]
                        )
                        and 1 <= len(observed) <= 8
                        and observed == list(range(1, len(observed) + 1))
                        and any(
                            e["action"] == "verify_numbers"
                            and e.get("records") == len(case.pages)
                            and e.get("pages") == len(observed)
                            for e in result["events"]
                        )
                    )
                    if case.number_values
                    else (
                        [e["page"] for e in result["events"] if e["action"] == "read_document"]
                        == list(range(1, len(case.pages) + 1))
                        and any(e["action"] == "verify_reading" for e in result["events"])
                    )
                )
            )
        )
        and (
            case not in SEARCH_RANKINGS
            or (
                p.get("table_mode") == "search"
                and list(p.get("search", ())) == [case.start, "q", case.detail_column]
                and sum(e["action"] == "read_search" for e in result["events"]) == len(case.pages)
                and any(e["action"] == "search_verified" for e in result["events"])
            )
        )
        and bool(p.get("peer_digest")) is (case in PEER_LOOKUPS)
        and (
            case not in PEER_LOOKUPS
            or any(
                e.get("action") == "verify_peer_ranks"
                and e.get("pages") == 2
                and e.get("records") == 2 * case.limit
                for e in result["events"]
            )
        )
        and p.get("rank_gap", False) is (case in RANK_GAPS or case.profiles or case.preference_gap)
        and p.get("profiles", False) is case.profiles
        and tuple(p.get("detail_fields", ())) == case.detail_fields
        and (
            not case.detail_fields
            or [
                e.get("checked")
                for e in result["events"]
                if e["action"] in ("verify_detail", "recheck_detail")
            ]
            == list(range(1, case.limit + 1))
        )
        and p.get("reduction", "") == case.reduction
        and tuple(s.casefold() for s in p.get("audit_sections", []))
        == tuple(s.casefold() for s in case.audit_sections)
        and (
            (case not in DIRECTORY_TABLES and not (case in COMPOUND_TABLES and case.page_count > 1))
            or any(
                e["action"] == "directory_link" and e.get("matched") is True
                for e in result["events"]
            )
            or (
                bool(audit and audit.get("passed"))
                and any(e["action"] == "recheck_directory_link" for e in result["events"])
            )
        )
        and (case not in NAMED_TABLES or p.get("table_mode") in ("column", "caption"))
        and (
            case not in SITE_TABLES + SITE_FOLLOWUP
            or (
                p.get("table_mode") == "column"
                and _table_selected(
                    case, result, confirm_data=confirm_data, confirmation_width=confirmation_width
                )
            )
        )
        and (
            case not in TAB_TABLES
            or (
                p.get("table_mode") == "tab"
                and any(
                    e.get("action") == "select_tab" and e.get("clicked") is True
                    for e in result["events"]
                )
            )
        )
        and p.get("per_topic") == case.limit
    )
    blocked = answer.get("reason") in (
        "source_access_denied",
        "source_rate_limited",
        "source_redirect_out_of_scope",
        "source_requires_login",
        "source_consent_required",
        "manual_input_required",
        "research_access_denied",
        "unexpected_navigation",
        "public_https_url_required",
        "url_not_allowed",
    )
    if not verified and (native or blocked):
        # A planned interrupt can never occur if the website refused the
        # original read. Preserve the harness failure and the tool's earlier
        # bounded stop code. Do not re-fetch a denied, restricted or gated source.
        code = (selection or {}).get("stop_code")
        if (
            isinstance(code, str)
            and 0 < len(code) < 64
            and code.isascii()
            and code.replace("_", "").isalpha()
        ):
            result["stop_code"] = code
        result.update(passed=False, false_success=bool(answer.get("ok")))
        return result
    # Record reference failures independently of the action result. Only
    # publish a small vocabulary of fixed grader codes, never raw page text.
    checks: list[str] = []
    from ._research_grade import PUBLIC_DIRECTORY_LIMITS, PUBLIC_MEASURED_PICKS, PUBLIC_PICKS

    # No complete second visit on a failed independent check of these
    # live catalogues. A changed page or a refusal is not a fresh trial.
    attempts = (
        1
        if case.compare_url
        or case in PUBLIC_PICKS + PUBLIC_MEASURED_PICKS + PUBLIC_DIRECTORY_LIMITS
        else 2
    )
    for attempt in range(attempts):
        try:
            score = grade(case, rows)
            checks.append("graded")
            result.update(score)
            result["passed"] = bool(
                result["plan_matches"]
                and score["matches"]
                and verified
                and (not chat or (selection and selection.get("final_checked")))
                and (
                    not (clarify_entry or clarify_section or clarify_pair)
                    or (selection and selection.get("clarification", {}).get("passed"))
                )
                and (
                    not confirm_data
                    or (selection and selection.get("data_review", {}).get("passed"))
                )
                and (not (interrupt or handoff) or (audit and audit["passed"]))
            )
            result["false_success"] = bool(
                answer["ok"] and not (score["matches"] and result["plan_matches"])
            )
            break
        except Exception as exc:
            category = "unavailable"
            if (
                type(exc) is ValueError
                and len(exc.args) == 1
                and isinstance(exc.args[0], str)
                and exc.args[0]
                in {
                    "reference_unavailable",
                    "reference_index_unavailable",
                    "reference_target_not_unique",
                    "reference_section_table_changed",
                    "reference_section_not_unique",
                    "reference_missing_column",
                    "reference_column_changed",
                    "reference_column_not_unique",
                    "reference_disclosure_ambiguous",
                    "reference_header_binding",
                    "reference_table_extent",
                    "reference_rows_not_revealed",
                    "reference_table_missing",
                    "reference_profile_unavailable",
                    "reference_manual_index_unavailable",
                    "reference_area",
                    "reference_pick_unit",
                    "reference_pick_value",
                    "reference_pick_coverage",
                    "reference_unit",
                    "reference_search_changed",
                    "reference_entry_changed",
                }
            ):
                category = exc.args[0]
            checks.append(category)
            if attempt + 1 == attempts:
                result.update(passed=False, grading_error=type(exc).__name__, false_success=None)
                # A second browser timeout must not erase what was already delivered.
                # Keep matched_records at zero and never infer an expected answer.
                if verified and (delivery := column_delivery_digest(case, rows)):
                    result["actual_sha256"] = delivery
    result["grading_checks"] = checks
    return result


def run(
    port: int,
    model: str,
    destination: Path,
    *,
    office: str = "",
    subset: tuple[str, ...] = (),
    key: str = "",
    interrupt: bool = False,
    interrupt_after_sheet: bool = False,
    interrupt_before_publish: bool = False,
    interrupt_each_app: bool = False,
    native: bool = False,
    full_catalog: bool = False,
    model_catalog: bool = False,
    chat: bool = False,
    realtime: bool = False,
    websocket: bool = False,
    slides: bool = False,
    review: bool = False,
    confirm_data: bool = False,
    confirm_in_ui: bool = False,
    paired_planner: str = "",
    reviewed_task: str | None = None,
    composer_goal: str = "",
    composer_infer_purpose: bool = False,
    composer_width: int = 1040,
    clarify_entry: str = "",
    clarify_section: str = "",
    clarify_pair: tuple[str, str] | None = None,
) -> dict[str, Any]:
    """Run only an explicitly requested local model. Never fall back to a paid provider."""
    if (
        type(port) is not int
        or not 1 <= port <= 65535
        or not model
        or office not in ("", "wps", "office")
    ):
        raise ValueError("invalid local model or output application")
    chat = chat or realtime or websocket
    if sum((model_catalog, full_catalog, chat)) > 1:
        raise ValueError("choose one catalog")
    native = native or chat
    if set(subset) - {c.key for c in AVAILABLE_CASES}:
        raise ValueError("unknown challenge")
    if slides and (
        not (native or full_catalog or model_catalog)
        or office != "wps"
        or not subset
        or any(not _can_use_office(c, confirm_data) for c in AVAILABLE_CASES if c.key in subset)
    ):
        raise ValueError("slides require an explicit native WPS report")
    if review and not slides:
        raise ValueError("editor preview requires slides")
    if interrupt_each_app and (
        not (websocket and review) or interrupt_before_publish or interrupt_after_sheet
    ):
        raise ValueError("choose per-app recovery alone for a five-file WebSocket report")
    if (interrupt_after_sheet or interrupt_before_publish or interrupt_each_app) and (
        interrupt
        or (interrupt_after_sheet and interrupt_before_publish and not websocket)
        or not (native or full_catalog or model_catalog)
        or not office
        or not subset
        or any(not _can_use_office(c, confirm_data) for c in AVAILABLE_CASES if c.key in subset)
    ):
        raise ValueError("handoff interruption requires an explicit native Windows report")
    if interrupt and (
        not subset or any(len(c.pages) < 2 for c in AVAILABLE_CASES if c.key in subset)
    ):
        raise ValueError("interruption requires an explicit multi-topic challenge")
    protocol = ""
    if paired_planner:
        from ._computer_study_pair import pair_kind

        protocol = pair_kind(subset)

        if (
            paired_planner not in {"loopback", "stdin"}
            or not websocket
            or (protocol == "lookup" and (office or slides or review or confirm_data))
            or not protocol
            or composer_goal
            or reviewed_task
            or clarify_entry
            or interrupt
        ):
            raise ValueError(
                "use one fixed public study, recommendation or column lookup case and an isolated WebSocket client for the paired planner"
            )
    if confirm_data and (
        not websocket or not review or interrupt or clarify_entry or len(subset) != 1
    ):
        raise ValueError("choose one five-file WebSocket task for confirmation before writing")
    if confirm_in_ui and (
        not confirm_data or not active_browser() or not 360 <= composer_width <= 1920
    ):
        raise ValueError(
            "the confirmation button requires --confirm-data and a compiled browser client"
        )
    if any(c.key in subset and clarify_pair != c.pair_sections for c in SITE_MENU_TASKS):
        raise ValueError("both predeclared operator replies are required for a site menu task")
    if clarify_pair is not None:
        from ._computer_host import unscoped_pair_goal

        match = next((c for c in PAIRED_PREFERENCES + SITE_MENU_TASKS if c.key in subset), None)
        if (
            not websocket
            or len(subset) != 1
            or not match
            or paired_planner
            or clarify_entry
            or clarify_section
            or interrupt
            or composer_goal
            or reviewed_task
        ):
            raise ValueError("use one paired purpose challenge over WebSocket")
        unscoped_pair_goal(match.goal, clarify_pair)
    if any(c.key in subset and c.section != clarify_section for c in LOOKUP_MENUS):
        raise ValueError("column menu tasks require the registered operator reply")
    if clarify_section and (
        not websocket
        or len(subset) != 1
        or paired_planner
        or clarify_entry
        or interrupt
        or composer_goal
        or reviewed_task
        or not any(
            c.key in subset
            and unscoped_section(c.goal, clarify_section)
            and (c in LOOKUP_MENUS or not c.other_heading)
            for c in AVAILABLE_CASES
        )
    ):
        raise ValueError(
            "use one explicit section challenge and an operator-selected title over WebSocket"
        )
    if clarify_entry and (
        not websocket
        or len(subset) != 1
        or interrupt
        or interrupt_after_sheet
        or interrupt_before_publish
        or interrupt_each_app
        or not any(c.key in subset and c.reading_sections is not None for c in AVAILABLE_CASES)
        or not selection_title(clarify_entry)
    ):
        raise ValueError(
            "Use one documentation challenge and one explicit entry title over WebSocket"
        )
    if reviewed_task is not None and (len(subset) != 1 or not websocket or not reviewed_task):
        raise ValueError("a reviewed task needs exactly one websocket challenge")
    if composer_infer_purpose and not composer_goal:
        raise ValueError("a spoken comparison requires a composer goal")
    if composer_goal:
        from ._research_grade import PUBLIC_BOUNDS, PUBLIC_RECOMMENDATIONS

        if composer_infer_purpose and not any(
            case.key in subset for case in PUBLIC_RECOMMENDATIONS + PAIRED_PREFERENCES
        ):
            raise ValueError("use a single public recommendation for the inferred-criterion draft")

    if composer_goal and (
        reviewed_task is not None
        or not websocket
        or not active_browser()
        or not review
        or len(subset) != 1
        or clarify_entry
        or len(composer_goal) > 1000
        or not 360 <= composer_width <= 1920
        or not any(
            c.key in subset
            and (
                c.detail_fields
                or c.study_goal
                or c.number_values
                or c in PUBLIC_BOUNDS + PUBLIC_RECOMMENDATIONS + PAIRED_PREFERENCES + COLUMN_REPORTS
            )
            for c in AVAILABLE_CASES
        )
    ):
        raise ValueError(
            "use one compiled research draft case and browser client with five-file delivery"
        )
    if destination.exists() or destination.is_symlink():
        raise FileExistsError("provide a fresh results directory")
    destination.mkdir(parents=True)
    progress: dict[str, Any] = {
        "suite": "echo.research.live.v1",
        "model": model,
        "cases": [],
        "catalog": "websocket_task"
        if websocket
        else "realtime_task"
        if realtime
        else "native_chat"
        if chat
        else "model_selected"
        if model_catalog
        else "automation_plugins"
        if full_catalog
        else "short"
        if native
        else "direct",
        "interrupt": interrupt,
        "interrupt_after_sheet": interrupt_after_sheet,
        "interrupt_before_publish": interrupt_before_publish,
        "interrupt_each_app": interrupt_each_app,
        "slides": slides,
        "review": review,
        "confirm_data": confirm_data,
        "confirm_in_ui": confirm_in_ui,
        "selected": list(subset) or [c.key for c in CASES],
    }
    if reviewed_task is not None:
        progress["reviewed_task_sha256"] = hashlib.sha256(reviewed_task.encode("utf8")).hexdigest()
    if websocket:
        progress["client"] = active_profile()
        if active_browser():
            progress["browser_client"] = active_browser()
    # A CPU-only provider may need longer to prefill the complete plugin catalog.
    timeout = 115 if full_catalog or model_catalog or chat else 40
    with httpx.Client(trust_env=False, timeout=timeout, follow_redirects=False) as client:
        base = f"http://127.0.0.1:{port}/v1"
        profile: dict[str, Any] = {}
        router_class: type[OpenAIModelRouter] = OpenAIModelRouter
        if paired_planner:
            from ._computer_study_pair import StudyPairRouter

            router_class = StudyPairRouter
            profile["terminal"] = paired_planner == "stdin"
            profile["protocol"] = protocol
        router = router_class(
            **profile,
            base_url=base,
            default_model=model,
            api_key=key or "local",
            timeout_seconds=timeout,
            client=client,
        )
        planner = ResearchPlanner(router, model)
        for case in AVAILABLE_CASES if subset else CASES:
            if subset and case.key not in subset:
                continue
            if composer_goal:
                from tempfile import TemporaryDirectory

                from ._computer_composer import build_composer, review_research
                from ._computer_host import _automation_registry

                evidence = destination / "composer"
                evidence.mkdir(exist_ok=False)
                assets = build_composer(active_browser())
                with (
                    TemporaryDirectory(prefix="echo-draft-") as clean,
                    _automation_registry(Path(clean), router, model, "openai") as registry,
                ):
                    checked = review_research(
                        registry,
                        assets,
                        composer_goal,
                        expected_query=" ".join(
                            piece for piece in (case.start, case.compare_url, case.goal) if piece
                        ),
                        infer_purpose=composer_infer_purpose,
                        confirm_data=confirm_data,
                        folder=case.key,
                        evidence=evidence,
                        width=composer_width,
                    )
                del assets
                submitted = str(checked["submitted_payload"]["text"])
                progress["composer"] = {
                    "goal_sha256": hashlib.sha256(composer_goal.encode("utf8")).hexdigest(),
                    "inferred_purpose": composer_infer_purpose,
                    "model_calls": checked["draft"]["model_calls"],
                    "duration_ms": checked["draft"]["duration_ms"],
                    "verified_routing": True,
                    "confirmed_unsent_draft": checked["confirmed_unsent_draft"],
                    "ui_sha256": checked["ui_sha256"],
                    "width": composer_width,
                }
                progress["reviewed_task_sha256"] = checked["template_sha256"]
                reviewed_task = submitted
            # Each case is a separate user request with no shared conversation.
            # Inherit caller restrictions, but do not carry another trial's
            # per-turn state (including untrusted content) into the next one.
            item = copy_context().run(
                trial,
                planner,
                case,
                office,
                destination,
                interrupt=interrupt,
                interrupt_after_sheet=interrupt_after_sheet,
                interrupt_before_publish=interrupt_before_publish,
                interrupt_each_app=interrupt_each_app,
                native=native,
                full_catalog=full_catalog,
                model_catalog=model_catalog,
                chat=chat,
                realtime=realtime,
                websocket=websocket,
                slides=slides,
                review=review,
                confirm_data=confirm_data,
                confirmation_width=composer_width if confirm_in_ui else 0,
                reviewed_task=reviewed_task,
                clarify_entry=clarify_entry,
                clarify_section=clarify_section,
                clarify_pair=clarify_pair,
            )
            if paired_planner:
                assert isinstance(router, StudyPairRouter)
                item["paired"] = router.summary(item)
                if not item["paired"]["complete"]:
                    item["passed"] = False
            progress["cases"].append(item)
            print(
                json.dumps(
                    {
                        k: item.get(k)
                        for k in (
                            "case",
                            "passed",
                            "status",
                            "reason",
                            "stop_code",
                            "model_calls",
                            "matched_records",
                            "expected_records",
                            "duration_ms",
                            "grading_error",
                            "grading_checks",
                        )
                    },
                    ensure_ascii=False,
                ),
                flush=True,
            )
            (destination / "trials.json").write_text(
                json.dumps(progress, ensure_ascii=False, indent=2) + "\n", encoding="utf8"
            )
    return progress


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("--model", required=True)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--windows", choices=["wps", "office"], default="")
    parser.add_argument(
        "--clarify-pair",
        nargs=2,
        metavar=("SECTION_A", "SECTION_B"),
        help="Withhold the two specified sections and require two separate source-bound user replies before finishing.",
    )
    parser.add_argument(
        "--clarify-section",
        default="",
        help="Remove a known section from the first question. Require an offer, then send the specified section in a second turn.",
    )
    parser.add_argument(
        "--clarify-entry",
        default="",
        help="One explicit reply to a displayed documentation ambiguity. Requires --websocket and one --case.",
    )
    parser.add_argument(
        "--browser-client",
        choices=("ai", "os"),
        default="",
        help="Use the shared Echo AI or Echo OS client in Chromium over an authenticated loopback WebSocket. Requires --websocket and --client project or eve.",
    )
    parser.add_argument(
        "--client",
        choices=PROFILES,
        default="legacy",
        help="Workspace turn fields for --websocket. Eve uses react. Project binds the test directory in code mode.",
    )
    parser.add_argument(
        "--slides",
        action="store_true",
        help="Request an additional editable presentation for an explicit native WPS report",
    )
    parser.add_argument(
        "--review",
        action="store_true",
        help="Preview a fifth Markdown checklist in installed VS Code, after --slides",
    )
    parser.add_argument(
        "--paired-planner",
        choices=("loopback", "stdin"),
        default="",
        help="Compare only planner decisions for one fixed study, recommendation or column lookup case. Keep the loopback gateway and checks identical. stdin accepts one JSON line per study-input.",
    )
    parser.add_argument(
        "--confirm-data",
        action="store_true",
        help="Read the in-chat data preview, verify a generic continuation writes nothing, then approve this test report. Requires one WebSocket case and --review.",
    )
    parser.add_argument(
        "--confirm-in-ui",
        action="store_true",
        help="With --confirm-data, reject a synthetic click and use the compiled preview button as the very next user turn. Uses --composer-width.",
    )
    parser.add_argument(
        "--composer-goal",
        default="",
        help="Rehearse a goal in the compiled research composer before the same --case. Saves light/dark previews. Requires --browser-client, --review and --slides.",
    )
    parser.add_argument(
        "--composer-infer-purpose",
        action="store_true",
        help="Select the explicit criterion proposal in a public recommendation's draft.",
    )
    parser.add_argument("--composer-width", type=int, default=1040)
    parser.add_argument(
        "--reviewed-task",
        help="Use the exact reviewed prompt from the workspace for a single matching --case and --websocket",
    )
    parser.add_argument(
        "--native",
        action="store_true",
        help="Ask the model to choose a native tool from a user message, then run via the plugin host",
    )
    catalog = parser.add_mutually_exclusive_group()
    catalog.add_argument(
        "--websocket",
        action="store_true",
        help="Use the authenticated in-process /api/realtime gateway. Each continuation reconnects with just its new text.",
    )
    catalog.add_argument(
        "--realtime",
        action="store_true",
        help="Run with built-in skills, realtime task input, steering, progress and client events. No external MCP servers.",
    )
    catalog.add_argument(
        "--chat",
        action="store_true",
        help="Run the Echo agent's native streaming loop and check the final response as well as the tool result.",
    )
    catalog.add_argument(
        "--full-catalog",
        action="store_true",
        help="Use the full browser and computer plugin catalog after normal host filtering. Implies --native.",
    )
    catalog.add_argument(
        "--model-catalog",
        action="store_true",
        help="Let the model choose from a task-independent catalog before it receives the selected schema. Implies --native.",
    )
    cancellation = parser.add_mutually_exclusive_group()
    cancellation.add_argument(
        "--interrupt",
        action="store_true",
        help="Cancel at topic two and resume the exact same task",
    )
    cancellation.add_argument(
        "--interrupt-after-sheet",
        action="store_true",
        help="Stop after real workbook readback, then resume in a new host request. Requires a native Windows report.",
    )
    cancellation.add_argument(
        "--interrupt-before-publish",
        action="store_true",
        help="Interrupt at verified staging before the Windows directory rename. Resume by reconnecting.",
    )
    cancellation.add_argument(
        "--interrupt-twice",
        action="store_true",
        help="Stop at workbook readback and at verified staging. Resume twice via WebSocket.",
    )
    cancellation.add_argument(
        "--interrupt-each-app",
        action="store_true",
        help="Pause after each verified WPS app and VS Code preview. Resume four times in the same WebSocket session.",
    )
    selection = parser.add_mutually_exclusive_group()
    selection.add_argument("--case", action="append", choices=[c.key for c in AVAILABLE_CASES])

    def group(flag: str, suite: tuple[Challenge, ...], help_text: str) -> None:
        selection.add_argument(
            flag, dest="suite", action="store_const", const=suite, help=help_text
        )

    group("--entry-tables", ENTRY_TABLES, "Only the original five direct table challenges")
    group("--fresh-domains", FRESH_DOMAINS, "Only the second set of five unfamiliar domains")
    group(
        "--open-references",
        OPEN_REFERENCES,
        "Six reference sites kept separate from the tool-selector development set",
    )
    group(
        "--public-tables",
        PUBLIC_TABLES,
        "Five non-software public reference sites with independent rendered checks",
    )
    group(
        "--reference-pages",
        REFERENCE_PAGES,
        "Independent six-site set of unfamiliar reference pages",
    )
    group(
        "--transfer-pages",
        TRANSFER_PAGES,
        "Six additional independent sites, including a wide table and literal HTML character codes",
    )
    group(
        "--field-pages",
        FIELD_PAGES,
        "Six additional public domains for a separate first-visit comparison",
    )
    group(
        "--role-tables",
        ROLE_TABLES,
        "Read visible non-native ARIA tables with independent accessibility-role checks",
    )
    group(
        "--tab-tables",
        TAB_TABLES,
        "Switch to a non-default tab and read only the selected visible table",
    )
    group(
        "--named-tables",
        NAMED_TABLES,
        "Choose a table from its caption or a named column, including two rankings",
    )
    group(
        "--site-tables",
        SITE_TABLES,
        "Find tables using only requested headings and live menus, without destination names",
    )
    group(
        "--directory-tables",
        DIRECTORY_TABLES,
        "Give only the directory root and desired page name, then collect or rank from its table",
    )
    group(
        "--paged-tables",
        PAGED_TABLES,
        "Rank across complete public table pages, including an exact year filter",
    )
    group(
        "--document-lists",
        DOCUMENT_LISTS,
        "Select manual pages from a public index and verify titles, headings and original links",
    )
    group(
        "--document-titles",
        DOCUMENT_TITLES,
        "Check titles and sources on public documentation sites without requesting sections",
    )
    group(
        "--public-transfer",
        PUBLIC_TRANSFER,
        "Check four real rankings and three documentation indexes on seven other domains",
    )
    group(
        "--public-round",
        PUBLIC_ROUND,
        "Test two annual rankings, two geographic tables and two further documentation sites",
    )
    group(
        "--search-rankings",
        SEARCH_RANKINGS,
        "Discover a public GET search field, check each query and rank its visible results",
    )
    group(
        "--spoken-pairs",
        SPOKEN_PAIRS,
        "Identify a shared preference from conversational wording, then compare two websites",
    )
    group(
        "--paired-preferences",
        PAIRED_PREFERENCES,
        "Select and validate a measure on each public page before matching rankings by exact name",
    )
    group(
        "--paired-rankings",
        PAIRED_RANKINGS,
        "Compare two public rankings by exact name with independent checks of both tables",
    )
    group(
        "--grouped-tables",
        GROUPED_TABLES,
        "Plan a grouped sum or mean, then rank the groups and verify each original value",
    )
    group(
        "--rank-gaps",
        RANK_GAPS,
        "Find the largest absolute rank gap across two independent public standings",
    )
    group(
        "--profile-rankings",
        PROFILE_RANKINGS,
        "Use visible profile links on the first ranking to verify exact full names and rank gaps",
    )
    group(
        "--field-rankings",
        FIELD_RANKINGS,
        "Eight independent public domains, four named and four natural numeric rankings",
    )
    group(
        "--metric-tables",
        METRIC_TABLES,
        "Locate a table and rank a measure from natural wording alone on six new sites",
    )
    group(
        "--metric-rechecks",
        METRIC_RECHECKS,
        "Use natural wording on two previously exercised sites, scored separately",
    )
    group(
        "--compound-tables",
        COMPOUND_TABLES,
        "Rank rows under multiple literal conditions or a numeric range",
    )
    group(
        "--filtered-tables",
        FILTERED_TABLES,
        "Match an exact cell value before retaining or ranking rows on five public sites",
    )
    group("--ranked-tables", RANKED_TABLES, "Compare a named numeric column on five public tables")
    group(
        "--field-cases",
        FIELD_CASES,
        "Five additional domains, including three index-to-table navigation tasks",
    )
    group("--reference-set", REFERENCE_SET, "Reproduce the original 23-task run")
    group("--listings", LISTINGS, "Only the original 18 listing challenges")
    group("--all-cases", ALL_CASES, "Reproduce the fixed 28-case suite, excluding later site sets")
    args = parser.parse_args()
    if args.client != "legacy" and not args.websocket:
        parser.error("--client requires --websocket")
    if args.browser_client and (not args.websocket or args.client == "legacy"):
        parser.error("--browser-client requires --websocket and --client project or eve")
    cases = args.suite
    from contextlib import nullcontext

    scope: Any = nullcontext()
    if args.chat or args.realtime or args.websocket:
        from ._computer_chat import isolated_home

        scope = isolated_home()
    with scope, client_profile(args.client), browser_client(args.browser_client):
        result = run(
            args.port,
            args.model,
            args.output,
            office=args.windows,
            subset=tuple(c.key for c in cases) if cases else tuple(args.case or ()),
            key=os.environ.get("ECHO_TRIAL_LOCAL_KEY", ""),
            interrupt=args.interrupt,
            interrupt_after_sheet=args.interrupt_after_sheet or args.interrupt_twice,
            interrupt_before_publish=args.interrupt_before_publish or args.interrupt_twice,
            interrupt_each_app=args.interrupt_each_app,
            native=args.native,
            full_catalog=args.full_catalog,
            model_catalog=args.model_catalog,
            chat=args.chat,
            realtime=args.realtime,
            websocket=args.websocket,
            slides=args.slides,
            review=args.review,
            confirm_data=args.confirm_data,
            confirm_in_ui=args.confirm_in_ui,
            paired_planner=args.paired_planner,
            reviewed_task=args.reviewed_task,
            composer_goal=args.composer_goal,
            composer_infer_purpose=args.composer_infer_purpose,
            composer_width=args.composer_width,
            clarify_entry=args.clarify_entry,
            clarify_section=args.clarify_section,
            clarify_pair=(args.clarify_pair[0], args.clarify_pair[1])
            if args.clarify_pair
            else None,
        )
    raise SystemExit(int(not all(r["passed"] for r in result["cases"])))


if __name__ == "__main__":
    main()
