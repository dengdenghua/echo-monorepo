"""Offline readback of the reports from a trusted autonomous_computer run.

No browser, model or Office process. Compare the delivered files with the
recorded local receipts, without trusting a directory name in the manifest.
This detects drift, it does not authenticate a replaced manifest.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
from decimal import Decimal
from pathlib import Path
from string import ascii_uppercase
from typing import Any
from zipfile import ZipFile

from runtime.execution.suckers.research_contract import (
    MAX_MODEL_FIELDS,
    MAX_TABLE_COLUMNS,
    Finding,
    Inquiry,
    ResearchStop,
    aggregate,
    index_digest,
    record_index,
    table_row,
    validate_findings,
)
from runtime.execution.suckers.windows_report_check import (
    _X,
    DOCUMENT,
    PDF,
    SHEET,
    _package,
    _read,
    _text,
    file_digest,
    verify_report,
)

from ._research_grade import (
    _COLUMN_CARDS,
    _COLUMN_PANELS,
    _COLUMN_SECTIONS,
    _TUNING_TITLES,
    AVAILABLE_CASES,
    COLUMN_REPORTS,
    LOOKUP_MENUS,
    PEER_LOOKUPS,
    PUBLIC_CHAT_CASES,
    PUBLIC_PRODUCT_GOALS,
    SPOKEN_PAIRS,
    Challenge,
    _reference_url,
    matching_filters,
    matching_labels,
    matching_purpose,
)


def _expect(condition: bool, reason: str) -> None:
    if not condition:
        raise ResearchStop(reason, "verification_failed")


def _readback(sheet: Path, plan: Inquiry, size: int) -> list[Finding]:
    """Reproduce what was transferred to the writer from persisted Excel cells."""
    _expect(type(size) is int and 1 <= size <= 30, "invalid_record_count")
    with ZipFile(sheet) as archive:
        _package(archive)
        shared = "xl/sharedStrings.xml"
        strings = (
            [_text(s, _X + "t") for s in _read(archive, shared).findall(_X + "si")]
            if shared in archive.namelist()
            else []
        )
        values: dict[str, str] = {}
        calculated: set[str] = set()
        for c in _read(archive, "xl/worksheets/sheet1.xml").iter(_X + "c"):
            ref = c.attrib["r"]
            _expect(ref not in values, "duplicate_cell")
            v = c.findtext(_X + "v") or ""
            if c.get("t") == "s":
                _expect(0 <= int(v) < len(strings), "invalid_shared_string")
                v = strings[int(v)]
            elif c.get("t") == "inlineStr":
                v = _text(c, _X + "t")
            if c.find(_X + "f") is not None and c.get("t") in (None, "n"):
                calculated.add(ref)
            values[ref] = v

    def cell(col: str, number: int) -> str:
        ref = f"{col}{number}"
        v = values.get(ref, "")
        if plan.ratio_columns and number > 1 and col == columns[-3] and ref in calculated:
            # A numeric cache may spell a checked tiny rate in scientific form.
            # Bound expansion before converting an untrusted value to fixed point.
            _expect(
                bool(re.fullmatch(r"[0-9]{1,16}(?:\.[0-9]{1,16})?(?:[Ee][+-]?[0-9]{1,3})?", v)),
                "invalid_calculated_result",
            )
            rate = Decimal(v)
            digits = len(rate.normalize().as_tuple().digits)
            _expect(
                digits <= 13 and rate.adjusted() < 13 and rate.adjusted() + 1 - digits >= -14,
                "invalid_calculated_result",
            )
            return format(rate.normalize(), "f") if rate else "0"
        return (
            v[2:] if v.startswith("· ") and v[2:].lstrip().startswith(("=", "+", "-", "@")) else v
        )

    rows = []
    if plan.table_mode:
        # Derive the expected contiguous sequence independently of the
        # workbook writer, including AA and beyond. Reject trailing cells.
        limit = MAX_MODEL_FIELDS if plan.model_columns else MAX_TABLE_COLUMNS
        columns = [p + s for p in ("", "A") for s in ascii_uppercase][: limit + 3]
        occupied = {ref[:-1] for ref, v in values.items() if v and re.fullmatch("[A-Z]+1", ref)}
        columns = columns[: len(occupied)]
        _expect(
            len(columns) >= 4 and set(columns) == occupied,
            "invalid_table_shape",
        )
        keys = [cell(c, 1) for c in columns[1:-2]]
        for n in range(2, size + 2):
            rows.append(
                table_row(
                    cell(columns[-2], n),
                    keys,
                    [cell(c, n) for c in columns[1:-2]],
                    cell(columns[-1], n),
                    model_columns=plan.model_columns,
                )
            )
    else:
        for n in range(2, size + 2):
            price = cell("D", n)
            _expect(
                not price or bool(re.fullmatch(r"\d{1,10}(?:\.\d{1,2})?", price)), "invalid_amount"
            )
            rows.append(
                Finding(
                    cell("B", n),
                    cell("C", n),
                    cell("G", n),
                    cell("F", n),
                    f"{Decimal(price):.2f}" if price else "",
                    cell("E", n),
                )
            )
    return rows


def _check_review_turns(item: dict[str, Any], *, paused: bool = False) -> None:
    """Check both the preview and the actual user turn that starts writing."""
    info = item.get("native") or {}
    preview = info.get("data_review") or {}
    shown = preview.get("preview") or {}
    approval = (item.get("interruption") or {}).get("first_turn") or info
    prompt = approval.get("prompt", "")
    _expect(
        info.get("websocket") is True
        and item.get("review") is True
        and preview.get("passed") is (not paused)
        and preview.get("no_staged_files") is True
        and shown.get("stop_code") == "report_review_pause"
        and shown.get("message_checked") is True
        and shown.get("verified_user_item") is True
        and shown.get("in_scope") is True
        and type(shown.get("calls")) is int
        and shown["calls"] == 1
        and approval.get("requested_last") is True
        and approval.get("verified_user_item") is True
        and approval.get("in_scope") is True
        and type(approval.get("calls")) is int
        and approval["calls"] == 1
        and isinstance(prompt, str),
        "unverified_preview_turns",
    )
    if "button" in preview:
        button = preview["button"]
        _expect(
            "without_confirmation" not in preview
            and isinstance(button, dict)
            and button.get("client") in ("ai", "os")
            and button["client"] == shown.get("browser_client") == approval.get("browser_client")
            and button.get("synthetic_ignored") is True
            and type(button.get("count")) is int
            and button["count"] == 1
            and type(button.get("width")) is int
            and 360 <= button["width"] <= 1920
            and bool(re.fullmatch("确认生成文件 #[0-9a-f]{16}", prompt))
            and button.get("reply_sha256") == hashlib.sha256(prompt.encode()).hexdigest()
            and isinstance(button.get("ui_sha256"), dict)
            and set(button["ui_sha256"]) == {"app.js", "app.css"}
            and all(
                isinstance(h, str) and re.fullmatch("[a-f0-9]{64}", h)
                for h in button["ui_sha256"].values()
            ),
            "unverified_preview_button",
        )
        return
    denied = preview.get("without_confirmation") or {}
    _expect(
        prompt == "确认生成文件"
        and denied.get("prompt") == "继续"
        and denied.get("stop_code") == "report_confirmation_required"
        and denied.get("requested_last") is True
        and denied.get("verified_user_item") is True
        and denied.get("message_checked") is True
        and denied.get("in_scope") is True
        and type(denied.get("calls")) is int
        and denied["calls"] == 1
        and denied.get("milestones") == []
        and type(denied.get("tool_model_calls")) is int
        and denied["tool_model_calls"] == 0,
        "unverified_preview_denial",
    )


def _reviewed_column(
    case: Challenge,
    events: list[dict[str, Any]],
    selection: dict[str, Any] | None,
    *,
    confirmation_width: int = 0,
) -> bool:
    """Validate table selection in the preview and the replay after authorisation.

    Completion is checked separately. Cancelled workers still need to have
    rechecked the evidence before touching the first file.
    """
    if case not in COLUMN_REPORTS or not isinstance(selection, dict):
        return False
    review = selection.get("data_review")
    if not isinstance(review, dict):
        return False
    before = review.get("preview")
    if not isinstance(before, dict):
        return False
    turns = [selection]
    if confirmation_width:
        # A button is the next turn after a preview. Sending a generic
        # continuation first would invalidate the button's turn binding.
        button = review.get("button")
        if not (
            type(confirmation_width) is int
            and isinstance(button, dict)
            and button.get("width") == confirmation_width
            and button.get("retry_after_disconnect") is True
        ):
            return False
        try:
            _check_review_turns({"native": selection, "review": True})
        except ResearchStop:
            return False
    else:
        refused = review.get("without_confirmation")
        if not (
            "button" not in review
            and isinstance(refused, dict)
            and refused.get("prompt") == "继续"
            and refused.get("message_checked") is True
            and refused.get("stop_code") == "report_confirmation_required"
            and refused.get("requested_last") is True
            and refused.get("milestones") == []
            and selection.get("prompt") == "确认生成文件"
        ):
            return False
        turns.append(refused)

    if not (
        review.get("no_staged_files") is True
        and type(review.get("confirmation_rechecks")) is int
        and review["confirmation_rechecks"] == 1
        and all(
            t.get("selected") == "browser_office_report"
            and t.get("in_scope") is True
            and t.get("verified_user_item") is True
            for t in (before, *turns)
        )
        and before.get("message_checked") is True
        and before.get("stop_code") == "report_review_pause"
        and isinstance(before.get("prompt"), str)
        and before["prompt"].startswith(f"{case.start} {case.goal} ")
        and before.get("requested_last") is False
        and selection.get("requested_last") is True
    ):
        return False

    marks = before.get("milestones")
    if not isinstance(marks, list) or not all(
        isinstance(x, dict) and isinstance(x.get("action"), str) for x in [*marks, *events]
    ):
        return False
    steps = ("directory_ready", "select_table", "plan", "collect")
    shown = [x for x in marks if x.get("action") in steps]
    if tuple(x["action"] for x in shown) != steps:
        return False
    ready, chosen, plan, taken = shown
    # A caption and a label can describe the same link. Require evidence
    # from the preview before selection, and bind both fields in the replay.
    previews = [i for i, m in enumerate(marks) if m.get("action") == "directory_preview"]
    uses_cards = not case.directory_label or case.key in _COLUMN_CARDS
    if uses_cards:
        if not (
            1 <= len(previews) <= 4
            and previews[-1] < marks.index(ready)
            and all(
                type(marks[i].get("links")) is int and 1 <= marks[i]["links"] <= 8 for i in previews
            )
        ):
            return False
    elif previews:
        return False
    # A featured heading at the start and a card on the destination page
    # are different observations. Only the former votes over section titles.
    if case.key in _COLUMN_SECTIONS:
        indexes = [i for i, m in enumerate(marks) if m.get("action") == "directory_indexes"]
        if (
            len(indexes) != 1
            or indexes[0] >= marks.index(ready)
            or type(marks[indexes[0]].get("links")) is not int
            or not 3 <= marks[indexes[0]]["links"] <= 24
        ):
            return False
    if not (
        type(ready.get("depth")) is int
        and 1 <= ready["depth"] <= min(4, 1 + len(case.directory_transit))
        and type(chosen.get("tables")) is int
        and 1 <= chosen["tables"] <= 32
        and type(plan.get("per_topic")) is int
        and plan["per_topic"] == case.limit
        and type(taken.get("records")) is int
        and taken["records"] == case.limit
    ):
        return False

    return _checked_directory_path(case, events, ready["depth"])


def _checked_expansions(
    case: Challenge,
    events: list[dict[str, Any]],
    trail: list[tuple[int, dict[str, Any]]],
    depth: int,
) -> bool:
    """Tie every recorded disclosure to its own visit and the next link or table check."""
    observed = [
        (i, e)
        for i, e in enumerate(events)
        if e.get("action") in ("expand_directory", "open_details")
    ]
    expected = [("expand_directory", "resumed", n) for n in case.expand_before_hops]
    if case.reopen_details:
        expected.append(("open_details", "resume", depth + 1))
    if len(observed) != len(expected):
        return False
    for (i, e), (action, flag, hop) in zip(observed, expected, strict=True):
        if e["action"] != action or e.get(flag) is not True or not 1 <= hop <= depth + 1:
            return False
        if action == "open_details" and (caption := _COLUMN_PANELS.get(case.key)):
            from runtime.execution.suckers.research_contract import fingerprint

            url = _reference_url(case, case.pages[0][1])
            if e.get("disclosure_id") != fingerprint([url, caption])[:12]:
                return False
        # trail[1] is home, trail[3] the first destination, and so on.
        if not trail[2 * hop - 1][0] < i < trail[2 * hop][0]:
            return False
    return True


def _checked_directory_path(case: Challenge, events: list[dict[str, Any]], depth: int) -> bool:
    """Require the whole path from the registered site to the reference page before writing."""
    from runtime.execution.suckers.research_contract import fingerprint

    if not all(isinstance(event, dict) for event in events):
        return False
    sequence = (
        ("resume", "visit")
        + ("recheck_directory_link", "visit") * depth
        + (
            "revalidate_checkpoint",
            "checkpoint_rechecked",
        )
    )
    trail = [
        (i, e)
        for i, e in enumerate(events)
        if e.get("action") in (*sequence, "directory_link", "select_table", "directory_back")
    ]
    if tuple(e["action"] for _, e in trail) != sequence:
        return False
    resume, home, *route, proof, checked = [e for _, e in trail]
    transit = [
        (fingerprint(label)[:12], fingerprint(_reference_url(case, part))[:12])
        for label, part in case.directory_transit
    ]
    # Labeled report fixtures register an ordered path. Checking a set
    # of destinations would also admit shortcuts and relabeled detours.
    final_card = _COLUMN_CARDS.get(case.key)
    if case.directory_label and (
        depth != len(transit) + 1 or not _checked_expansions(case, events, trail, depth)
    ):
        return False
    seen = {fingerprint(case.start)[:12]}
    target_id = fingerprint(_reference_url(case, case.pages[0][1]))[:12]
    for number in range(1, depth + 1):
        link, visit = route[2 * number - 2 : 2 * number]
        page_id = visit.get("page_id")
        if (
            type(link.get("depth")) is not int
            or link["depth"] != number
            or not isinstance(page_id, str)
            or page_id in seen
        ):
            return False
        seen.add(page_id)
        if case.directory_label:
            label = link.get("link_id")
            if not isinstance(label, str):
                return False
            section = _COLUMN_SECTIONS.get(case.key, {}).get(number)
            if section is not None:
                if number >= depth or link.get("card_evidence") != section[:12]:
                    return False
            elif final_card and number == depth:
                if link.get("card_evidence") != final_card[:12]:
                    return False
            elif "card_evidence" in link:
                return False
            if number < depth:
                if (label, page_id) != transit[number - 1]:
                    return False
            elif label != fingerprint(case.directory_label)[:12]:
                return False
        elif (
            (depth != 1 and case not in LOOKUP_MENUS)
            or (
                "link_id" in link
                and (
                    not isinstance(link["link_id"], str)
                    or re.fullmatch("[a-f0-9]{12}", link["link_id"]) is None
                )
            )
            or not isinstance(link.get("card_evidence"), str)
            or re.fullmatch("[a-f0-9]{12}", link["card_evidence"]) is None
        ):
            return False
        if number == depth and page_id != target_id:
            return False
    first_write = next(
        (
            i
            for i, e in enumerate(events)
            if e.get("action")
            in (
                "start_spreadsheet",
                "write_rows",
                "save_workbook",
                "start_writer",
                "start_slides",
                "start_editor_review",
                "load_local_recovery",
                "restore_office",
                "publish_report",
            )
        ),
        -1,
    )
    return (
        trail[-1][0] < first_write
        and all(type(x) is int and x == 1 for x in (resume.get("sections"), checked.get("pages")))
        and home.get("page_id") == fingerprint(case.start)[:12]
        and isinstance(proof.get("evidence"), str)
        and re.fullmatch("[a-f0-9]{12}", proof["evidence"]) is not None
    )


def _review_pair_choices(item: dict[str, Any], case: Challenge) -> tuple[str, str]:
    """Recover the two operator turns, never infer them from the written table."""
    from runtime.execution.misc.desktop_intent import table_reply, table_source

    from ._computer_host import unscoped_pair_goal

    info = item.get("native") or {}
    decision = info.get("clarification") or {}
    first = decision.get("first_turn") or {}
    second = decision.get("second_turn") or {}
    last = (
        (info.get("data_review") or {}).get("preview")
        or (item.get("interruption") or {}).get("first_turn")
        or info
    )
    prompt = unscoped_pair_goal(case.goal, case.pair_sections)
    _expect(
        info.get("websocket") is True
        and decision.get("passed") is True
        and decision.get("choice_verified") is True
        and decision.get("no_partial_publish") is True
        and isinstance(first.get("prompt"), str)
        and first["prompt"].startswith(f"{case.start} {case.compare_url} {prompt} ")
        and first.get("requested_last") is False,
        "missing_pair_decisions",
    )
    choices = []
    for source, offer, answer in (("A", first, second), ("B", second, last)):
        reply = answer.get("prompt")
        count = offer.get("visible_choices")
        _expect(
            offer.get("stop_code")
            in ("ambiguous_table_target", "shortlist_criterion_unclear", "table_rows_incomplete")
            and offer.get("table_source") == source
            and offer.get("stop_verified") is True
            and offer.get("message_checked") is True
            and type(count) is int
            and 1 <= count <= 5
            and all(
                turn.get("verified_user_item") is True
                and turn.get("in_scope") is True
                and turn.get("selected") == "browser_office_report"
                and type(turn.get("calls")) is int
                and turn["calls"] == 1
                for turn in (offer, answer)
            )
            and answer.get("requested_last") is True
            and isinstance(reply, str)
            and table_source(reply) == source
            and bool(table_reply(reply)),
            "unverified_pair_decision",
        )
        if info.get("browser_client") or "choice_click" in offer:
            click = offer.get("choice_click") or {}
            _expect(
                click.get("client") in ("ai", "os")
                and click["client"]
                == info.get("browser_client")
                == offer.get("browser_client")
                == answer.get("browser_client")
                and type(click.get("count")) is int
                and click["count"] == count
                and click.get("reply_sha256") == hashlib.sha256(str(reply).encode()).hexdigest(),
                "unverified_pair_click",
            )
        choices.append(table_reply(str(reply)))
    selected = (choices[0], choices[1])
    _expect(selected == case.pair_sections, "wrong_pair_decisions")
    return selected


def _check_question_review(item: dict[str, Any], case: Challenge) -> None:
    # These cases remain read-only unless the trial expressly requests a
    # preview and a new, separately delivered user confirmation.
    _check_review_turns(item)
    preview = item["native"]["data_review"]
    seen = preview.get("preference") or {}
    _expect(
        type(preview.get("confirmation_rechecks")) is int
        and preview["confirmation_rechecks"]
        == len(case.pages) * case.page_count + int(case.original_table)
        and seen.get("before_visit") is True
        and (not case.compare_url or seen.get("first") is True)
        and type(seen.get("records")) is int
        and seen["records"] == case.limit
        and not any(e.get("action") == "bind_preference" for e in item.get("events", [])),
        "unverified_question_review",
    )
    if case.page_count > 1 or case in PUBLIC_PRODUCT_GOALS:
        # Check the source, row counts and order independently of how
        # many pages supplied winners or had to be read twice.
        from .computer_restart import _route_rechecks

        actions = [e.get("action") for e in item["events"]]
        starts = [s for s in actions if s in ("load_local_recovery", "start_spreadsheet")]
        _expect(len(starts) == 1, "unverified_question_review")
        try:
            _route_rechecks(item, item, starts[0], case)
        except (ValueError, KeyError, TypeError, IndexError) as err:
            raise ResearchStop("unverified_question_review", "verification_failed") from err


def _reviewed_lookup(
    item: dict[str, Any], case: Challenge, *, completed: dict[str, Any] | None = None
) -> bool:
    """The choice scopes the data. A second user turn authorises file creation."""
    from runtime.execution.suckers.research_delivery import preview_digest
    from runtime.execution.suckers.research_lookup_choice import matches_lookup

    if case not in LOOKUP_MENUS:
        return False
    try:
        paused = completed is not None
        # A cancelled worker cannot attest to a final plan. Bind its own
        # approval and revalidated data to the later published evidence.
        if paused and not (
            item.get("status") == "cancelled"
            and item.get("verified_receipt") is False
            and item["interruption"]["no_partial_publish"] is True
            and item["case"] == case.key
            and item["goal"] == case.goal
            and item["start"] == case.start
        ):
            return False
        result = item if completed is None else completed
        _check_review_turns(item, paused=paused)
        info = item["native"]
        choice = info["clarification"]
        first = choice["first_turn"]
        review = info["data_review"]
        shown = review["preview"]
        (menu,) = [m for m in first["milestones"] if m["action"] == "ambiguous_table"]
        count = menu["tables"]
        reply = f"继续调研，选表「{case.section}」"
        if not (
            choice["passed"] is (not paused)
            and choice["choice_verified"] is True
            and choice["no_partial_publish"] is True
            and "second_turn" not in choice
            and first["stop_code"] == "ambiguous_table_target"
            and first["requested_last"] is False
            and first["stop_verified"] is True
            and first["prompt"].startswith(f"{case.start} {case.goal} ")
            and not any(
                m["action"]
                in (
                    "collect",
                    "start_spreadsheet",
                    "plan_delivery",
                    "start_writer",
                    "start_slides",
                    "start_editor_review",
                    "restore_office",
                    "publish_report",
                )
                for m in first["milestones"]
            )
            and type(count) is int
            and 2 <= count <= 5
            and (case.key not in _TUNING_TITLES or count == len(_TUNING_TITLES))
            and type(review["confirmation_rechecks"]) is int
            and review["confirmation_rechecks"] == 1
            and shown["prompt"] == reply
            and shown["requested_last"] is True
            and all(
                turn["selected"] == "browser_office_report"
                and turn["in_scope"] is True
                and turn["message_checked"] is True
                and turn["verified_user_item"] is True
                and type(turn["calls"]) is int
                and turn["calls"] == 1
                for turn in (first, shown)
            )
        ):
            return False
        if first.get("browser_client") or "choice_click" in first or info.get("browser_client"):
            click = first["choice_click"]
            if not (
                click["client"] in ("ai", "os")
                and click["client"]
                == first["browser_client"]
                == shown["browser_client"]
                == info["browser_client"]
                and type(first["visible_choices"]) is int
                and type(click["count"]) is int
                and click["count"] == first["visible_choices"] == count
                and click["reply_sha256"] == hashlib.sha256(reply.encode()).hexdigest()
            ):
                return False
        # Recheck the selected table and the independent approval digest.
        # A plausible file name or a successful interruption is insufficient.
        plan = Inquiry(**result["plan"])
        details = result["verification"]["details"]
        steps = ("select_table", "plan", "collect")
        marks = [m for m in shown["milestones"] if m["action"] in steps]
        if not (
            tuple(m["action"] for m in marks) == steps
            and type(marks[0]["tables"]) is int
            and marks[0]["tables"] == 1
            and type(marks[1]["per_topic"]) is int
            and type(marks[2]["records"]) is int
            and marks[1]["per_topic"] == marks[2]["records"] == case.limit
            and case.section == plan.lookup_section
            and matches_lookup(case.goal, plan, details, {"resume": "last"})
            and preview_digest(result["plan"], details["sha256"], details.get("delivery"))
            == details["confirmed_preview_sha256"]
        ):
            return False
        events = item["events"]
        depth = sum(e["action"] == "recheck_directory_link" for e in events)
        return bool(
            1 <= depth <= 4
            and _checked_directory_path(case, events, depth)
            and any(
                e["action"] == "revalidate_checkpoint" and e["evidence"] == details["sha256"][:12]
                for e in events
            )
        )
    except (AttributeError, KeyError, TypeError, ValueError, ResearchStop):
        return False


def review_report(root: Path, item: dict[str, Any]) -> dict[str, Any]:
    from runtime.execution.suckers.research_delivery import Delivery

    case = next(
        (
            v
            for v in AVAILABLE_CASES
            if v.key == item.get("case")
            and (v.office or v in PUBLIC_CHAT_CASES + SPOKEN_PAIRS + LOOKUP_MENUS)
        ),
        None,
    )
    if (
        not case
        or case.start != item.get("start")
        or case.goal != item.get("goal")
        or case.compare_url != item.get("compare_url", "")
    ):
        raise ResearchStop("unknown_report_case")
    if case in LOOKUP_MENUS:
        _expect(_reviewed_lookup(item, case), "unverified_table_review")
    elif not case.office:
        _check_question_review(item, case)
    details = item["verification"]["details"]
    if (item.get("native") or {}).get("websocket") is True:
        from ._computer_client import workspace_output

        root = workspace_output(root, case.key, item["native"].get("client", "legacy"))
    target = root / case.key
    _expect(
        details["folder"] == case.key and target.resolve() == target and not target.is_symlink(),
        "invalid_report_location",
    )
    plan = Inquiry(**item["plan"])
    slides = item.get("slides", False)
    review = item.get("review", False)
    _expect(
        type(slides) is bool
        and type(review) is bool
        and review == ("editor_review" in details)
        and (not review or slides)
        and slides == ("delivery" in details)
        and (not slides or item.get("windows_engine") == "wps"),
        "invalid_delivery",
    )
    try:
        delivery = Delivery.from_receipt(details["delivery"], plan) if slides else None
    except ValueError as exc:
        raise ResearchStop("invalid_delivery", "verification_failed") from exc
    names = delivery.files if delivery else (SHEET, DOCUMENT, PDF)
    _expect(bool(delivery and delivery.review) == review, "invalid_delivery")
    _expect({v.name for v in target.iterdir()} == set(names), "unexpected_report_files")
    hashes = {f: file_digest(target / f) for f in names}
    _expect(hashes == details["files"], "report_changed")
    size = case.limit * len(case.pages)
    _expect(
        matching_labels(
            case,
            plan.topics,
            plan.rank_column,
            plan.metric_goal,
            plan.lookup_section if case in LOOKUP_MENUS else plan.metric_section,
        )
        and plan.pages == case.page_count
        and tuple(plan.required_columns) == case.required_columns
        and plan.across_sections is case.across_sections
        and tuple(plan.detail_fields) == case.detail_fields
        and plan.reduction == case.reduction
        and tuple(s.casefold() for s in plan.audit_sections)
        == tuple(s.casefold() for s in case.audit_sections)
        and plan.order == case.order
        and plan.filter_column.casefold() == case.filter_column.casefold()
        and plan.filter_value == case.filter_value
        and matching_filters(case, plan.filters, plan.metric_binding)
        and matching_purpose(case, plan.shortlist, plan.comparison_basis)
        and (not case.preference_gap or plan.rank_gap is True)
        and bool(plan.peer_digest) is (case in PEER_LOOKUPS)
        and plan.per_topic == case.limit
        and details["rows"] == size == item["actual_records"],
        "plan_mismatch",
    )
    rows = _readback(target / SHEET, plan, size)
    digest = validate_findings(plan, rows)
    if not case.office or "confirmed_preview_sha256" in details:
        from runtime.execution.suckers.research_delivery import preview_digest

        _expect(
            details.get("confirmed_preview_sha256")
            == preview_digest(item["plan"], digest, details.get("delivery")),
            "preview_changed",
        )
    if case in PUBLIC_CHAT_CASES:
        from runtime.execution.misc.spoken_recommendation import direct_question, from_seal
        from runtime.execution.suckers.research_shortlist import check_shortlist

        question = direct_question(case.goal)
        choice = from_seal(question, plan.shortlist) if question else None
        _expect(choice is not None, "unknown_question")
        check_shortlist(plan, choice)
    if case.reading_sections is not None or plan.table_mode == "reading":
        _expect(
            plan.table_mode == "reading"
            and plan.guide_entry == case.start
            and plan.guide_sections == case.reading_sections
            and plan.guide_goal == case.study_goal
            and plan.guide_purpose == case.parameter_goal
            and plan.guide_numbers is bool(case.number_values)
            and (
                all(
                    row.topic in dict(case.pages)
                    and row.source == _reference_url(case, dict(case.pages)[row.topic])
                    for row in rows
                )
                if case.parameter_goal
                else [r.source for r in rows]
                == [_reference_url(case, suffix) for _, suffix in case.pages]
            ),
            "document_evidence_mismatch",
        )
    from runtime.evals._research_grade import SEARCH_RANKINGS

    if case in SEARCH_RANKINGS or plan.table_mode == "search":
        from runtime.execution.suckers.research_search import (
            agrees as search_agrees,
        )
        from runtime.execution.suckers.research_search import (
            request as search_request,
        )

        search = search_request(case.goal)
        _expect(
            bool(
                search
                and search_agrees(search, plan, case.start)
                and list(plan.search) == [case.start, "q", case.detail_column]
            ),
            "search_result_mismatch",
        )
    if case.compare_url:
        from dataclasses import replace

        from runtime.execution.misc.paired_shortlist import (
            PairPreference,
            PairQuestion,
            comparison_request,
        )
        from runtime.execution.suckers.research_comparison import agrees

        pair = comparison_request(case.goal)
        if (
            isinstance(pair, PairPreference)
            and all(case.pair_sections)
            and (not any(pair.sections) or (item.get("native") or {}).get("clarification"))
        ):
            pair = replace(pair, sections=_review_pair_choices(item, case))
        if isinstance(pair, PairQuestion):
            pair = pair.recover(plan.comparison_basis)
        _expect(
            bool(pair and agrees(pair, plan, rows, case.start, case.compare_url)),
            "comparison_mismatch",
        )
    if review:
        from runtime.execution.suckers.review_checklist import checklist

        _expect(
            checklist(plan, rows, digest).verifies(details["editor_review"], hashes),
            "editor_review_mismatch",
        )
    _expect(
        digest == details["sha256"]
        and index_digest(item["plan"], details, record_index(rows)) == details["index_sha256"],
        "record_digest_mismatch",
    )
    _expect(
        verify_report(target, rows, digest, plan, delivery=delivery) == hashes, "report_changed"
    )
    return {
        "case": case.key,
        "files": len(names),
        "rows": size,
        "sha256": digest,
        "unit": rows[0].unit or "rows",
        "total": aggregate(rows),
    }


def _review_app_pauses(item: dict[str, Any]) -> list[int]:
    """Check the four interrupted turns against the independently verified final hashes."""
    from runtime.execution.suckers.research_delivery import DECK, SLIDES_FIRST, WRITER_FIRST
    from runtime.execution.suckers.review_checklist import CHECKLIST

    mismatch = "invalid_app_interruption"
    details = item["verification"]["details"]
    hashes = details["files"]
    sequence = tuple(details["delivery"]["apps"])
    first = item["interruption"]
    extra = first.get("app_interruptions")
    _expect(
        sequence in (SLIDES_FIRST, WRITER_FIRST)
        and isinstance(extra, list)
        and len(extra) == 2
        and "second_interruption" not in first
        and type(first.get("revalidated_pages")) is int
        and first["revalidated_pages"] > 0
        and set(hashes) == {SHEET, DOCUMENT, PDF, DECK, CHECKLIST},
        mismatch,
    )
    stages = [first, *first["app_interruptions"], first["before_publication"]]
    names = {
        "sheet": (SHEET,),
        "writer": (DOCUMENT, PDF),
        "slides": (DECK,),
        "editor": (CHECKLIST,),
    }
    work = {
        "sheet": ("start_spreadsheet", "read_back_rows"),
        "writer": ("start_writer", "export_pdf"),
        "slides": ("start_slides", "save_slides"),
        "editor": ("start_editor_review", "editor_preview_checked"),
    }
    events = {e for pair in work.values() for e in pair}
    events.update({"restore_office", "office_stage_verified", "verify_five_files"})
    sizes: list[int] = []
    kept: set[str] = set()

    def check_leg(turn: dict[str, Any], expected: tuple[str, ...], count: int) -> None:
        trace = [s for s in turn["milestones"] if s["action"] in events]
        _expect(tuple(s["action"] for s in trace) == expected, mismatch)
        if sizes:
            _expect(
                turn.get("requested_last") is True
                and trace[0].get("files") == sizes[-1]
                and trace[0].get("rows") == item["actual_records"],
                mismatch,
            )
        if count == 1:
            _expect(trace[-1].get("rows") == item["actual_records"], mismatch)
        else:
            _expect(trace[-1].get("files") == count, mismatch)

    for app, stage in zip((*sequence, "editor"), stages, strict=True):
        turn = stage["first_turn"]
        finish = "verify_five_files" if app == "editor" else "office_stage_verified"
        boundary = (
            "spreadsheet" if app == "sheet" else "verified_staging" if app == "editor" else finish
        )
        kept.update(names[app])
        _expect(
            stage.get("stage") == boundary
            and stage.get("status") == "cancelled"
            and stage.get("passed") is True
            and stage.get("no_partial_publish") is True
            and stage.get("revalidated_pages") == first["revalidated_pages"]
            and all(
                turn.get(k) is True
                for k in ("interrupt_ack", "interrupt_observed", "interrupt_sent")
            )
            and stage.get("staged_sha256") == {k: hashes[k] for k in kept},
            mismatch,
        )
        expected = work[app] if not sizes else ("restore_office", *work[app], finish)
        check_leg(turn, expected, len(kept))
        sizes.append(len(kept))
    check_leg(item["native"], ("restore_office", "verify_five_files"), len(hashes))
    return sizes


def _restart_evidence(root: Path, item: dict[str, Any], summary: dict[str, Any]) -> dict[str, Any]:
    """Replay all independent workers before accepting a report after a restart."""
    from .computer_restart import _EVERY_APP, verify_each_app, verify_recovery_links, verify_restart

    _expect(isinstance(summary, dict), "invalid_restart")
    multiple = (
        "restored" in summary
        or "sealed_packages" in summary
        or any((root / f"{phase}.json").exists() for phase in _EVERY_APP[1:-1])
    )
    phases = _EVERY_APP if multiple else ("pause", "reopen")
    workers = []
    for phase in phases:
        proof = root / (phase + ".json")
        _expect(
            proof.is_file() and not proof.is_symlink() and 0 < proof.stat().st_size <= 8_000_000,
            "invalid_restart_evidence",
        )
        workers.append(json.loads(proof.read_bytes()))
    _expect(item == workers[-1], "invalid_restart")
    review: dict[str, Any] = {"fresh_confirmations": len(workers)}
    if multiple:
        result = verify_each_app(workers)
        seals = summary.get("sealed_packages", [])
        _expect(
            isinstance(seals, list)
            and len(seals) == len(workers) - 1
            and all(
                isinstance(value, str) and re.fullmatch("[0-9a-f]{64}", value) for value in seals
            )
            and len(set(seals)) == len(seals),
            "invalid_sealed_packages",
        )
        result["sealed_packages"] = seals
        # Earlier runs recorded distinct package digests in the parent only.
        # Never label those as independent readings by both adjacent workers.
        bilateral = "recovery_links" in summary or any("recovery_link" in w for w in workers)
        if bilateral:
            result["recovery_links"] = verify_recovery_links(workers, seals)
        review["checked_recovery_links"] = len(seals) if bilateral else 0
        review["restored_files"] = result["restored"]
    else:
        _expect(not any("recovery_link" in w for w in workers), "invalid_restart")
        result = verify_restart(*workers)
        review["restored_files"] = [4 if "office_sha256" in result else 1]
    # bool and int compare equal in Python. Keep the wire types in this check.
    _expect(
        json.dumps(result, sort_keys=True) == json.dumps(summary, sort_keys=True), "invalid_restart"
    )
    return review


def review_run(directory: Path) -> dict[str, Any]:
    root = directory.resolve(strict=True)
    manifest = root / "trials.json"
    _expect(
        not manifest.is_symlink() and manifest.stat().st_size <= 8_000_000, "invalid_trial_manifest"
    )
    data = json.loads(manifest.read_text(encoding="utf8"))
    _expect(data["suite"] == "echo.research.live.v1", "invalid_trial_manifest")
    cases = data["cases"]
    keys = [t["case"] for t in cases]
    requested = data.get("selected", keys)
    _expect(
        len(set(keys)) == len(keys) == len(requested)
        and set(keys) == set(requested)
        and set(keys).issubset(c.key for c in AVAILABLE_CASES),
        "incomplete_trial_manifest",
    )
    reports = []
    enabled = any(
        t.get("windows_engine") or t.get("tool") == "browser_office_report" for t in cases
    )
    expected = {c.key for c in AVAILABLE_CASES if c.office} if enabled else set()
    for item in cases:
        _expect(item.get("slides", False) is data.get("slides", False), "invalid_delivery")
        _expect(item.get("review", False) is data.get("review", False), "invalid_delivery")
        if item["case"] not in expected and not item.get("windows_engine"):
            continue
        _expect(
            item.get("tool") == "browser_office_report"
            and item.get("windows_engine") in {"wps", "office"}
            and item.get("status") == "success"
            and item.get("verified_receipt") is True
            and item.get("passed") is True
            and item.get("matches") is True
            and item.get("actual_sha256") == item.get("answer_sha256")
            and bool(item.get("answer_sha256")),
            "unsuccessful_report_trial",
        )
        if item["case"] not in expected:
            _expect(
                data.get("confirm_data") is True and data.get("review") is True,
                "missing_question_approval",
            )
        review = (item.get("native") or {}).get("data_review") or {}
        if data.get("confirm_in_ui") or "button" in review:
            _expect(
                data.get("confirm_in_ui") is True
                and data.get("confirm_data") is True
                and "button" in review
                and "restart" not in data
                and len(cases) == 1
                and data.get("browser_client") in ("ai", "os")
                and data.get("browser_client") == item["native"].get("browser_client"),
                "missing_ui_confirmation",
            )
            _check_review_turns(item)
        column_case = next((c for c in COLUMN_REPORTS if c.key == item["case"]), None)
        if column_case and (data.get("confirm_data") or review):
            width = review["button"]["width"] if data.get("confirm_in_ui") else 0
            _expect(
                data.get("confirm_data") is True
                and data.get("review") is True
                and isinstance(item.get("events"), list)
                and _reviewed_column(
                    column_case, item["events"], item.get("native"), confirmation_width=width
                ),
                "unverified_column_review",
            )
        report = review_report(root, item)
        interruption = item.get("interruption") or {}
        if data.get("interrupt_each_app") or "app_interruptions" in interruption:
            _expect(
                data.get("interrupt_each_app") is True and item.get("review") is True,
                "invalid_app_interruption",
            )
            report["restored_files"] = _review_app_pauses(item)
        if "restart" in data or "worker_pid" in item:
            _expect(
                len(cases) == 1 and data.get("confirm_data") is True and data.get("review") is True,
                "invalid_restart",
            )
            report.update(_restart_evidence(root, item, data.get("restart", {})))
        reports.append(report)
    _expect(bool(reports), "no_report_trials")
    return {
        "verified": True,
        "reports": reports,
        "files": sum(r["files"] for r in reports),
        "rows": sum(r["rows"] for r in reports),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("run", type=Path)
    args = parser.parse_args()
    try:
        result = review_run(args.run)
    except Exception as exc:
        print(
            json.dumps(
                {
                    "verified": False,
                    "reason": exc.code if isinstance(exc, ResearchStop) else type(exc).__name__,
                }
            )
        )
        raise SystemExit(1) from None
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
