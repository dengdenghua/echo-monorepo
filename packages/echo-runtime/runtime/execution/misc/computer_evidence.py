"""Interpret executor results for automation. Never inspect a model's final answer."""

from __future__ import annotations

import hashlib
import json
import re
from typing import Any

from .desktop_request import MAX_DESKTOP_FILES
from .desktop_rows import MAX_ROWS
from .guide_intent import selection_title
from .heading_hint import checked_hint
from .metric_intent import section_choices, section_name
from .report_review_intent import review_key

RESEARCH_TOOLS = frozenset({"browser_research", "browser_office_report"})
VERIFIED_TOOLS = RESEARCH_TOOLS | {"browser_verified_task", "computer_use_loop"}
_POSTCONDITIONS = {
    "file": "file_verified",
    "dom": "dom_verified",
    "window": "matched",
    "uia": "matched",
}


def form_steps(form: Any) -> list[dict[str, Any]]:
    """Expand a user-approved form contract without guessing labels or option IDs."""
    if (
        not isinstance(form, dict)
        or set(form) - {"order"} != {"fields", "submit"}
        or ("order" in form and form["order"] != "adaptive")
    ):
        raise ValueError("invalid_form")
    fields, submit = form["fields"], form["submit"]
    if not isinstance(fields, dict) or not 1 <= len(fields) <= 7:
        raise ValueError("invalid_form_fields")
    names = [*fields, submit]
    if not all(isinstance(k, str) and k.strip() and len(k) <= 500 for k in names):
        raise ValueError("invalid_form_target")
    if len({" ".join(k.split()) for k in fields}) != len(fields):
        raise ValueError("duplicate_form_target")
    if any(
        type(v) is not bool and (not isinstance(v, str) or not v.strip() or len(v) > 4096)
        for v in fields.values()
    ):
        raise ValueError("invalid_form_value")
    return [
        *({"action": "set", "label": label, "value": value} for label, value in fields.items()),
        {"action": "click", "role": "button", "name": submit},
    ]


def automation_receipt(output: Any) -> dict[str, Any]:
    if isinstance(output, str):
        try:
            output = json.loads(output)
        except (ValueError, RecursionError):
            return {}
    return output if isinstance(output, dict) else {}


def _shortfall(record: dict[str, Any]) -> tuple[int, int] | None:
    """Retain just the two verified counts from a specific incomplete read."""
    if (
        record.get("ok") is not False
        or record.get("status") != "needs_user_takeover"
        or record.get("reason") != "insufficient_table_rows"
    ):
        return None
    events = record.get("events")
    if isinstance(events, list) and events:
        event = events[-1]
        if not isinstance(event, dict) or event.get("action") != "short_table":
            return None
        found, required = event.get("rows"), event.get("records")
    else:
        counts = record.get("table_counts")
        if not isinstance(counts, list) or len(counts) != 2:
            return None
        found, required = counts
    if type(found) is int and type(required) is int and 0 < found < required <= 10:
        return found, required
    return None


def _short_document(record: dict[str, Any]) -> tuple[int, int, int] | None:
    """Expose only ordinal and counts. Never copy an untrusted title into a stop message."""
    if (
        record.get("ok") is not False
        or record.get("status") != "needs_user_takeover"
        or record.get("reason") != "insufficient_document_sections"
    ):
        return None
    if "events" in record:
        events = record["events"]
        if not isinstance(events, list) or not events or not isinstance(events[-1], dict):
            return None
        event = events[-1]
        if event.get("action") != "short_document":
            return None
        page, found, required = event.get("page"), event.get("sections"), event.get("required")
    else:
        counts = record.get("section_counts")
        if not isinstance(counts, list) or len(counts) != 3:
            return None
        page, found, required = counts
    if (
        type(page) is int
        and type(found) is int
        and type(required) is int
        and 1 <= page <= 6
        and 0 <= found < required <= 3
    ):
        return page, found, required
    return None


def _matching_tables(record: dict[str, Any]) -> int | None:
    """Only report distinct table counts. One table can have duplicate headers."""
    if (
        record.get("ok") is not False
        or record.get("status") != "needs_user_takeover"
        or record.get("reason") != "ambiguous_table_target"
    ):
        return None
    if "events" in record:
        events = record["events"]
        if not isinstance(events, list) or not events or not isinstance(events[-1], dict):
            return None
        if events[-1].get("action") != "ambiguous_table":
            return None
        count = events[-1].get("tables")
    else:
        count = record.get("matching_tables")
    return count if type(count) is int and 2 <= count <= 32 else None


def _table_choices(record: dict[str, Any]) -> list[str]:
    if (
        record.get("ok") is not False
        or record.get("status") != "needs_user_takeover"
        or record.get("reason")
        not in ("ambiguous_table_target", "shortlist_criterion_unclear", "table_rows_incomplete")
        or record.get("table_reply_available") is not True
    ):
        return []
    source = record.get("table_source", "")
    if source not in ("", "A", "B"):
        return []
    names = record.get("table_choices")
    if (
        not isinstance(names, list)
        or not 1 <= len(names) <= 5
        or not all(section_name(n) for n in names)
        or len({n.casefold() for n in names}) != len(names)
    ):
        return []
    if "events" in record:
        events = record["events"]
        if (
            not isinstance(events, list)
            or not events
            or not isinstance(events[-1], dict)
            or events[-1].get("action") != "choose_table_section"
            or events[-1].get("table_source", "") != source
            or type(events[-1].get("options")) is not int
            or events[-1]["options"] != len(names)
        ):
            return []
    return names


def _reading_choices(record: dict[str, Any]) -> list[str]:
    if (
        record.get("ok") is not False
        or record.get("status") != "needs_user_takeover"
        or record.get("reason") != "reading_topic_ambiguous"
    ):
        return []
    labels = record.get("reading_choices")
    if not isinstance(labels, list) or not 2 <= len(labels) <= 4:
        return []
    if "events" in record:
        events = record["events"]
        if not isinstance(events, list) or not events:
            return []
        event = events[-1]
        if (
            not isinstance(event, dict)
            or event.get("action") != "ambiguous_entries"
            or type(event.get("entries")) is not int
            or event["entries"] != len(labels)
        ):
            return []
    valid = section_choices(labels, len(labels))
    return valid if all(selection_title(s) for s in valid) else []


def _missing_period(record: dict[str, Any]) -> int | None:
    if (
        record.get("ok") is not False
        or record.get("status") != "needs_user_takeover"
        or record.get("reason") != "metric_target_missing"
    ):
        return None
    if "events" in record:
        events = record["events"]
        if not isinstance(events, list):
            return None
        years = [
            e.get("year")
            for e in events
            if isinstance(e, dict) and e.get("action") == "metric_other_year"
        ]
        if not years or any(type(y) is not int or y != years[0] for y in years):
            return None
        year = years[0]
    else:
        year = record.get("missing_year")
    return year if type(year) is int and 1900 <= year <= 2099 else None


def confirmed_reading_topic(record: dict[str, Any]) -> int | None:
    """Keep the one-based host decision across compaction, never the page text."""
    plan = record.get("plan")
    if not isinstance(plan, dict) or plan.get("table_mode") != "reading":
        return None
    topics = plan.get("topics")
    if not isinstance(topics, (list, tuple)) or not 1 <= len(topics) <= 6:
        return None
    index = record.get("confirmed_reading_topic")
    if "events" in record:
        events = record["events"]
        if not isinstance(events, list):
            return None
        decisions = [
            e.get("topic_index")
            for e in events
            if isinstance(e, dict) and e.get("action") == "confirm_reading_entry"
        ]
        if len(decisions) != 1 or "confirmed_reading_topic" in record:
            return None
        index = decisions[0]
    return index if type(index) is int and 1 <= index <= len(topics) else None


def confirmed_selection_key(record: dict[str, Any]) -> str:
    if confirmed_reading_topic(record) is None:
        return ""
    key = record.get("confirmed_selection")
    if "events" in record:
        if "confirmed_selection" in record:
            return ""
        key = next(
            e.get("selection")
            for e in record["events"]
            if isinstance(e, dict) and e.get("action") == "confirm_reading_entry"
        )
    return key if isinstance(key, str) and re.fullmatch(r"[0-9a-f]{64}", key) else ""


def review_counts(record: dict[str, Any]) -> tuple[int, int] | None:
    """Only a host checkpoint at a requested intermediate file is resumable here."""
    done, total = record.get("verified_files"), record.get("total_files")
    if (
        record.get("status") == "needs_user_takeover"
        and record.get("ok") is False
        and record.get("reason") == "desktop_review_pause"
        and record.get("resume") == "last"
        and type(done) is int
        and type(total) is int
        and 0 < done < total <= MAX_DESKTOP_FILES
        and (
            "review_imported" not in record
            or (
                done == total - 1
                and type(record["review_imported"]) is int
                and 1 <= record["review_imported"] <= 7
                and record["review_imported"] < done
            )
        )
        and (
            "review_missing" not in record
            or (
                "review_imported" not in record
                and record.get("encrypted_review") is True
                and record.get("can_refocus") is True
                and done == total - 1
                and type(record["review_missing"]) is int
                and 1 <= record["review_missing"] <= 7
                and record["review_missing"] < done
            )
        )
        and (
            "review_retained" not in record
            or (
                "review_missing" in record
                and type(record["review_retained"]) is int
                and record["review_retained"] >= 1
                and record["review_retained"] + record["review_missing"] <= min(7, done - 1)
            )
        )
        and not record.get("steering_applied")
    ):
        return done, total
    return None


def research_menu_key(record: dict[str, Any]) -> str:
    """Bind visible choices to one pending menu. This never authorizes a reply."""
    if "model_calls" not in record or "resume" in record or "records" in record:
        return ""
    if names := _table_choices(record):
        kind = record.get("table_source") or "table"
    elif record.get("reading_reply_available") is True and (names := _reading_choices(record)):
        kind = "reading"
    else:
        return ""
    raw = json.dumps([kind, *names], ensure_ascii=False, separators=(",", ":"))
    digest = hashlib.sha256(raw.encode("utf-8")).hexdigest()
    key = f"{kind}.{digest}"
    if "events" not in record and record.get("research_menu") != key:
        return ""
    return key


def _review_menu_key(record: dict[str, Any]) -> str:
    """An Office pause uses a different key from a research selection."""
    if (
        record.get("ok") is not False
        or record.get("status") != "needs_user_takeover"
        or record.get("reason") != "report_review_pause"
        or type(record.get("model_calls")) is not int
        or "records" in record
        or "verification" in record
    ):
        return ""
    key = review_key(record.get("resume"))
    if "events" not in record:
        return key if record.get("research_menu") == key else ""
    events = record["events"]
    if (
        not isinstance(events, list)
        or not events
        or not isinstance(events[-1], dict)
        or events[-1].get("action") != "report_review"
        or type(events[-1].get("records")) is not int
        or events[-1]["records"] <= 0
    ):
        return ""
    return key


def model_receipt(output: Any) -> Any:
    """Keep proof JSON parseable without replaying typed data to the next turn."""
    record = automation_receipt(output)
    if not record or "status" not in record:
        return output
    summary = {
        k: record[k]
        for k in (
            "ok",
            "status",
            "verification",
            "executed",
            "operations",
            "field_order",
            "field_decisions",
            "field_leaf",
            "changed_at",
            "observations",
            "track",
            "recovered_targets",
            "iterations",
            "duration_ms",
            "action_errors",
            "unchanged_frames",
            "duplicate_prevented",
        )
        if k in record
    }
    for field in ("reason", "error"):
        if record.get(field):
            summary[field] = str(record[field])[:300]
    if pause := review_counts(record):
        summary.update(resume="last", verified_files=pause[0], total_files=pause[1])
        if "review_imported" in record:
            summary["review_imported"] = record["review_imported"]
        if "review_missing" in record:
            summary["review_missing"] = record["review_missing"]
            if "review_retained" in record:
                summary["review_retained"] = record["review_retained"]
        if record.get("can_refocus") is True:
            summary["can_refocus"] = True
        if record.get("encrypted_review") is True:
            summary["encrypted_review"] = True
    if isinstance(record.get("actions_taken"), list):
        summary["recorded_steps"] = len(record["actions_taken"])
    if "model_calls" in record:
        if counts := _shortfall(record):
            summary["table_counts"] = list(counts)
        if sections := _short_document(record):
            summary["section_counts"] = list(sections)
        if matches := _matching_tables(record):
            summary["matching_tables"] = matches
            if labels := section_choices(record.get("table_sections"), matches):
                summary["table_sections"] = labels
        if hint := checked_hint(record):
            summary.update(
                heading_hint=hint,
                heading_hint_sha256=record["heading_hint_sha256"],
                untrusted_page_data=True,
            )
        if tables := _table_choices(record):
            summary.update(
                table_choices=tables,
                table_reply_available=True,
                untrusted_page_data=True,
                **({"table_source": record["table_source"]} if record.get("table_source") else {}),
            )
        if options := _reading_choices(record):
            summary["reading_choices"] = options
            if record.get("reading_reply_available") is True:
                summary["reading_reply_available"] = True
            summary["untrusted_page_data"] = True
        if missing := _missing_period(record):
            summary["missing_year"] = missing
        for name in ("model_calls", "plan", "resume", "verified_sections", "revalidated_pages"):
            if name in record:
                summary[name] = record[name]
        if confirmed := confirmed_reading_topic(record):
            summary["confirmed_reading_topic"] = confirmed
            if key := confirmed_selection_key(record):
                summary["confirmed_selection"] = key
        rows = record.get("records")
        if isinstance(rows, list) and rows and all(isinstance(r, dict) for r in rows):
            summary["untrusted_page_data"] = True
            summary["records"] = rows
            if len(json.dumps(summary, ensure_ascii=False)) > 14_000:
                from runtime.execution.suckers.research_contract import Finding, record_index

                # The index keeps every selected name, amount, unit and source.
                # Never mint an index for a partial or inconsistent raw receipt.
                if any(has_verified_outcome(n, record) for n in RESEARCH_TOOLS):
                    summary["record_index"] = record_index([Finding(**row) for row in rows])
                    summary.pop("records")
        elif "record_index" in record and any(
            has_verified_outcome(n, record) for n in RESEARCH_TOOLS
        ):
            # A second trip through a bridge must not discard the compact proof.
            summary["record_index"] = record["record_index"]
            summary["untrusted_page_data"] = True
    # The command preview has a short length limit. Bind all offered labels
    # before truncation, independently of how the answer text is displayed.
    edit = record.get("heading_edit_sha256")
    if "heading_hint" in summary and isinstance(edit, str) and re.fullmatch("[a-f0-9]{64}", edit):
        return {
            "ok": False,
            "status": "needs_user_takeover",
            "heading_edit_sha256": edit,
            **summary,
        }
    if key := research_menu_key(record) or _review_menu_key(record):
        return {"ok": False, "status": "needs_user_takeover", "research_menu": key, **summary}
    return summary


def completed_task_key(name: str, args: Any) -> str:
    """Key a verified operation by its inputs and postcondition, not a click selector."""
    if name not in VERIFIED_TOOLS or not isinstance(args, dict):
        return ""
    expected = args.get("expected")
    key: tuple[Any, ...]
    if name in RESEARCH_TOOLS:
        if not args.get("goal") or not args.get("url"):
            return ""
        key = (
            name,
            args["url"],
            args["goal"],
            args.get("engine"),
            args.get("folder"),
            args.get("slides", False),
            args.get("review", False),
            args.get("sandbox_dir"),
        )
        if args.get("compare_url"):
            key += (args["compare_url"],)
    elif name == "computer_use_loop":
        if not args.get("goal"):
            return ""
        key = (name, args.get("goal"), expected, args.get("sandbox_dir"))
    else:
        if not isinstance(expected, dict) or not args.get("url"):
            return ""
        try:
            steps = form_steps(args["form"]) if args.get("form") is not None else args.get("steps")
        except ValueError:
            return ""
        if not isinstance(steps, list) or not steps or not all(isinstance(s, dict) for s in steps):
            return ""
        if steps[-1].get("action") != "click":
            return ""
        # Same inputs and result, but a different way of locating the final
        # button. Different prior steps remain separate, e.g. two form records.
        actions = steps[:-1]
        if actions and all(
            s.get("action") == "set" and isinstance(s.get("label"), str) for s in actions
        ):
            # The field map represents one submission regardless of dict
            # insertion order. Preserve all explicit multi-page step ordering.
            actions = sorted(actions, key=lambda s: s["label"])
        key = (name, args["url"], actions, expected)
    try:
        payload = json.dumps(key, sort_keys=True, ensure_ascii=False)
        return hashlib.sha256(payload.encode("utf-8")).hexdigest()
    except (ValueError, TypeError, RecursionError):
        return ""


def has_verified_outcome(name: str, output: Any) -> bool:
    receipt = automation_receipt(output)
    proof = receipt.get("verification")
    if not (
        name in VERIFIED_TOOLS
        and receipt.get("status") == "success"
        and receipt.get("ok") is True
        and isinstance(proof, dict)
        and proof.get("verified") is True
    ):
        return False
    kind = proof.get("kind")
    if name in RESEARCH_TOOLS:
        return _research_proof(name, receipt, proof)
    if name == "computer_use_loop" and kind == "files":
        details = proof.get("details")
        if proof.get("code") != "files_verified" or not isinstance(details, dict):
            return False
        files = details.get("files")
        if not (
            isinstance(files, list)
            and type(details.get("count")) is int
            and details["count"] == len(files)
            and 2 <= len(files) <= MAX_DESKTOP_FILES
            and type(details.get("checks")) is int
            and details["checks"] >= 2
            and details.get("planning") in ("declared", "model")
            and all(
                isinstance(item, dict)
                and type(item.get("id")) is int
                and type(item.get("bytes")) is int
                and item["bytes"] > 0
                and (
                    "matched_rows" not in item
                    or (type(item["matched_rows"]) is int and 1 <= item["matched_rows"] <= MAX_ROWS)
                )
                and all(
                    isinstance(item.get(key), str) and re.fullmatch(r"[0-9a-f]{64}", item[key])
                    for key in ("sha256", "target")
                )
                for item in files
            )
        ):
            return False
        return {item["id"] for item in files} == set(range(1, len(files) + 1)) and len(
            {item["target"] for item in files}
        ) == len(files)
    allowed = ("file", "dom") if name == "browser_verified_task" else ("file", "window", "uia")
    return isinstance(kind, str) and kind in allowed and proof.get("code") == _POSTCONDITIONS[kind]


def _research_proof(name: str, receipt: dict[str, Any], proof: dict[str, Any]) -> bool:
    office = name == "browser_office_report"
    expected = (
        ("office_report", "report_verified") if office else ("public_listing", "listing_verified")
    )
    details, plan = proof.get("details"), receipt.get("plan")
    if (
        (proof.get("kind"), proof.get("code")) != expected
        or not isinstance(details, dict)
        or not isinstance(plan, dict)
    ):
        return False
    topics, count = plan.get("topics"), plan.get("per_topic")
    if not (
        isinstance(topics, (list, tuple))
        and 1 <= len(topics) <= 6
        and all(isinstance(x, str) and 1 <= len(x) <= 80 for x in topics)
        and len({x.casefold() for x in topics}) == len(topics)
        and plan.get("kind") in ("price", "text", "number")
        and (
            plan.get("kind") != "number"
            or (
                plan.get("rank_column")
                and plan.get("table_mode")
                in ("entry", "column", "caption", "tab", "comparison", "search", "catalog")
            )
        )
        and plan.get("order") in ("first", "lowest", "highest")
        and not (plan["kind"] == "text" and plan["order"] != "first")
        and type(plan.get("table_only")) is bool
        and type(count) is int
        and 1 <= count <= 10
        and count * len(topics) <= 30
        and type(details.get("topics")) is int
        and details["topics"] == len(topics)
        and type(details.get("rows")) is int
        and details["rows"] == count * len(topics)
        and all(
            isinstance(details.get(k), str) and re.fullmatch(r"[a-f0-9]{64}", details[k])
            for k in ("sha256", "index_sha256")
        )
    ):
        return False
    if not office and {"delivery", "files", "folder", "editor_review"}.intersection(details):
        return False
    reviewed = "editor_review" in details
    if office:
        if reviewed and "delivery" not in details:
            return False
        files = details.get("files")
        expected_files = {"data.xlsx", "brief.docx", "brief.pdf"}
        if "delivery" in details:
            from runtime.execution.suckers.research_contract import Inquiry
            from runtime.execution.suckers.research_delivery import Delivery

            try:
                if not isinstance(details["delivery"], dict):
                    return False
                delivery = Delivery.from_receipt(details["delivery"], Inquiry(**plan))
                if delivery.review is not reviewed:
                    return False
                expected_files = set(delivery.files)
            except (TypeError, ValueError):
                return False
        if not (
            isinstance(files, dict)
            and set(files) == expected_files
            and all(isinstance(d, str) and re.fullmatch(r"[a-f0-9]{64}", d) for d in files.values())
            and isinstance(details.get("folder"), str)
            and re.fullmatch(r"[\w][\w -]{0,55}", details["folder"])
        ):
            return False
    from runtime.execution.suckers.research_contract import (
        Finding,
        Inquiry,
        ResearchStop,
        index_digest,
        indexed_table,
        record_index,
        validate_findings,
    )

    try:
        inquiry = Inquiry(**plan)
        if "confirmed_preview_sha256" in details:
            from runtime.execution.suckers.research_delivery import preview_digest

            if not office or details["confirmed_preview_sha256"] != preview_digest(
                plan, details["sha256"], details.get("delivery")
            ):
                return False

        def matching_preview(entries: list[Finding]) -> bool:
            if not reviewed:
                return True
            from runtime.execution.suckers.review_checklist import checklist

            return checklist(inquiry, entries, details["sha256"]).verifies(
                details["editor_review"], details["files"]
            )

        rows = receipt.get("records")
        if "record_index" in receipt:
            index = receipt["record_index"]
            if (
                rows is not None
                or not isinstance(index, dict)
                or receipt.get("untrusted_page_data") is not True
            ):
                return False
            if inquiry.table_mode:
                restored = indexed_table(inquiry, index)
                return (
                    validate_findings(inquiry, restored) == details["sha256"]
                    and record_index(restored) == index
                    and matching_preview(restored)
                    and index_digest(plan, details, index) == details["index_sha256"]
                )
            items, sources = index["items"], index["sources"]
            if (
                not isinstance(items, list)
                or len(items) != details["rows"]
                or not isinstance(sources, list)
            ):
                return False
            digests = index.get("detail_sha256")
            if "detail_sha256" in index and not (
                isinstance(digests, list)
                and len(digests) == len(items)
                and all(isinstance(d, str) and re.fullmatch(r"[0-9a-f]{64}", d) for d in digests)
            ):
                return False
            values = []
            for i, (title, amount, unit, source) in enumerate(items):
                if type(source) is not int or not 0 <= source < len(sources):
                    return False
                excerpt = digests[i] if digests else ""
                values.append(
                    Finding(topics[i // count], title, excerpt, sources[source], amount, unit)
                )
            validate_findings(inquiry, values)
            if record_index(values, details_are_hashes=True) != index:
                return False
        else:
            if not isinstance(rows, list) or len(rows) != details["rows"]:
                return False
            values = [Finding(**row) for row in rows]
            if validate_findings(inquiry, values) != details["sha256"]:
                return False
            index = record_index(values)
        return (
            matching_preview(values)
            and index_digest(plan, details, index) == details["index_sha256"]
        )
    except (ResearchStop, KeyError, ValueError, TypeError, RecursionError):
        return False


def verified_browser_evidence(args: Any, output: Any) -> set[str]:
    receipt = automation_receipt(output)
    if not isinstance(args, dict) or not has_verified_outcome("browser_verified_task", receipt):
        return set()
    steps = args.get("steps")
    if args.get("form") is not None:
        if steps is not None:
            return set()
        try:
            steps = form_steps(args["form"])
        except ValueError:
            return set()
    if (
        not isinstance(steps, list)
        or not steps
        or type(receipt.get("executed")) is not int
        or len(steps) != receipt["executed"]
    ):
        return set()
    kind = receipt["verification"]["kind"]
    expected = args.get("expected")
    if not isinstance(expected, dict) or (expected.get("kind") == "file") != (kind == "file"):
        return set()
    details = receipt["verification"].get("details")
    if kind == "dom" and (
        not isinstance(details, dict)
        or details.get("property") not in ("text", "value", "checked")
        or details["property"] != expected.get("kind")
    ):
        return set()
    evidence = {"verify"}
    if kind == "file":
        evidence.add("download")
    if kind == "dom" and details["property"] == "text":
        evidence.add("confirmation")
    form = args.get("form")
    if isinstance(form, dict) and form.get("order") == "adaptive":
        # Adaptive forms always run in an isolated page. A page receipt
        # needs the initial and pre-click checks plus two matching reads.
        # A download has its own pair of stable reads and no DOM receipt.
        observations = receipt.get("observations")
        if (
            receipt.get("track") != "isolated_playwright"
            or receipt.get("reason", "") != ""
            or "error" in receipt
            or type(observations) is not int
            or (observations < 4 if kind == "dom" else observations != 0)
        ):
            return set()
        if kind == "file" and (
            not isinstance(details, dict)
            or type(details.get("checks")) is not int
            or details["checks"] < 2
            or type(details.get("bytes")) is not int
            or details["bytes"] <= 0
            or not isinstance(details.get("sha256"), str)
            or not re.fullmatch("[a-f0-9]{64}", details["sha256"])
            or (
                "sha256" in expected
                and (
                    not isinstance(expected["sha256"], str)
                    or expected["sha256"].lower() != details["sha256"]
                )
            )
        ):
            return set()
        order = receipt.get("field_order")
        decisions = receipt.get("field_decisions")
        operations = receipt.get("operations")
        total = len(steps) - 1
        if (
            not isinstance(order, list)
            or any(type(i) is not int for i in order)
            or sorted(order) != list(range(total))
            or "changed_at" in receipt
            or type(decisions) is not int
            or not 0 <= decisions < total + int("field_leaf" in receipt)
            or not isinstance(operations, list)
            or len(operations) != len(steps)
            or operations[-1] != "click"
        ):
            return set()
        if "field_leaf" in receipt and (
            total < 4
            or decisions < 2
            or type(receipt["field_leaf"]) is not int
            or receipt["field_leaf"] not in order
            or (decisions == 2 and order[-1] != receipt["field_leaf"])
            or operations[:-1] != ["select"] * total
        ):
            return set()
        steps = [steps[i] for i in order] + [steps[-1]]
        for field, op in zip(steps[:-1], operations[:-1], strict=True):
            if op not in ("check", "fill", "select") or (
                (type(field["value"]) is bool) != (op == "check")
            ):
                return set()
    elif {"field_order", "field_decisions", "field_leaf"} & receipt.keys():
        return set()
    for index, step in enumerate(steps):
        if not isinstance(step, dict):
            return set()
        action = step.get("action")
        if action == "set":
            operations = receipt.get("operations")
            if not isinstance(operations, list) or len(operations) != len(steps):
                return set()
            action = operations[index]
        if action not in ("check", "click", "fill", "select"):
            return set()
        if action in ("fill", "select"):
            evidence.add("type")
            if action == "select":
                evidence.add("select")
        if action in ("click", "check"):
            evidence.add("click")
            target = " ".join(str(step.get(k, "")) for k in ("selector", "name", "label")).lower()
            if any(word in target for word in ("submit", "提交")) or (
                args.get("form") is not None and index == len(steps) - 1
            ):
                evidence.add("submit")
            if any(word in target for word in ("delete", "remove", "删除", "移除")):
                evidence.add("delete")
    return evidence


_DESKTOP_PREFLIGHT = {
    "invalid desktop pause instruction": "desktop_projection_mismatch",
    "desktop pause requires an authorized new-file task": "desktop_projection_mismatch",
    "a requested new file already exists": "desktop_file_exists",
    "desktop checkpoint missing or mismatched": "desktop_checkpoint_missing",
    "desktop resume context unavailable": "desktop_checkpoint_missing",
    "desktop checkpoint no longer matches": "desktop_checkpoint_changed",
    "confirmed output changed before resume": "desktop_checkpoint_changed",
    "pending output already exists before resume": "desktop_checkpoint_changed",
    "desktop foreground changed before resume": "desktop_focus_changed",
    "desktop refocus permission required": "desktop_refocus_required",
    "desktop request does not match the declared outputs": "desktop_projection_mismatch",
    "desktop output is outside the authorized task scope": "desktop_projection_mismatch",
    "desktop continuation requires an explicit request and matching resume": "desktop_projection_mismatch",
}


def automation_stop(name: str, output: Any) -> tuple[str, str] | None:
    """Preserve an explicit terminal state, including after a partial effect."""
    if name not in VERIFIED_TOOLS:
        return None
    data = automation_receipt(output)
    status = data.get("status")
    if name == "computer_use_loop" and status == "error":
        reason = str(data.get("reason") or "").removeprefix("preflight failed: ")
        if reason in _DESKTOP_PREFLIGHT:
            return "unverified", _DESKTOP_PREFLIGHT[reason]
    if name in RESEARCH_TOOLS and status == "error":
        return "unverified", str(data.get("reason") or data.get("error") or "research_unavailable")
    if (status == "success" or data.get("ok") is True) and not has_verified_outcome(name, data):
        return "unverified", "missing_execution_proof"
    if status in ("max_iterations", "planner_gave_up", "failed", "error") and (
        data.get("actions_taken")
        or data.get("recorded_steps")
        or data.get("executed")
        or data.get("action_errors")
    ):
        return "unverified", "incomplete_after_input"
    if status not in (
        "unverified",
        "verification_failed",
        "needs_user_takeover",
        "stuck",
        "cancelled",
    ):
        return None
    reason = str(data.get("reason") or data.get("error") or "")
    return status, reason.removeprefix("error: ") if name == "computer_use_loop" else reason


def stop_message(status: str, reason: str, *, chinese: bool, receipt: Any = None) -> str:
    if status == "cancelled":
        return "自动化操作已停止。" if chinese else "Automation stopped."
    if status == "needs_user_takeover" and reason in (
        "table_target_missing",
        "off_topic_limit",
        "directory_target_missing",
    ):
        record = automation_receipt(receipt)
        if record.get("reason") == reason and (hint := checked_hint(record)):
            wanted, actual = hint
            if chinese:
                return (
                    "没有找到两列都与原文一致的表，已暂停。网页上有一组符号和单位相同的列名。\n\n"
                    f"原请求为「{wanted[0]}」和「{wanted[1]}」。\n\n"
                    f"网页显示「{actual[0]}」和「{actual[1]}」。\n\n"
                    "请先核对含义。如果符合要求，请把原请求中的列名换成网页上的全名，连同网址重新发送。"
                )
            return (
                "Paused because no table matched both headings exactly. One pair has the same symbols and units.\n\n"
                f"You requested “{wanted[0]}” and “{wanted[1]}”.\n\n"
                f"The page shows “{actual[0]}” and “{actual[1]}”.\n\n"
                "Check the meaning first. If these are the columns you want, resend your request with the full headings and the original URL."
            )
    if reason == "table_selection_required":
        return (
            "未匹配到可用的原表范围。请回复上次提供的完整选项，或重新发送含网址和章节名的任务。"
            if chinese
            else "No matching table selection. Use a complete offered reply or send the task again with the URL and section."
        )
    if status == "needs_user_takeover" and reason in (
        "ambiguous_table_target",
        "shortlist_criterion_unclear",
        "table_rows_incomplete",
    ):
        record = automation_receipt(receipt)
        if record.get("reason") == reason and (table_offers := _table_choices(record)):
            if source := record.get("table_source"):
                index = 1 if source == "A" else 2
                if chinese:
                    replies = "\n".join(f"• 继续调研，选表 {source}「{n}」" for n in table_offers)
                    return (
                        f"第 {index} 个来源（{source}）有多张相关表。请在 30 分钟内回复下列一项，只限定该站的章节。\n"
                        + replies
                    )
                replies = "\n".join(
                    f'• Continue research on {source} in section "{n}"' for n in table_offers
                )
                return (
                    f"Source {source} (page {index}) has several possible tables. To narrow this page only, send one of these replies within 30 minutes.\n"
                    + replies
                )
            if chinese:
                replies = "\n".join("• 继续调研，选表「" + n + "」" for n in table_offers)
                return (
                    "本页有多张相关表，尚未选定范围。要限定在某个章节，请在 30 分钟内回复下列一项。\n"
                    + replies
                )
            replies = "\n".join('• Continue research in section "' + n + '"' for n in table_offers)
            return (
                "Several tables may be relevant. To limit this request to a section, send one of these replies within 30 minutes.\n"
                + replies
            )
    if reason == "local_recovery_mismatch":
        return (
            "暂存文件无法通过核验，已停止写入。请保留原文件，改用新文件夹重新发起任务。"
            if chinese
            else "Cached files failed validation. Writing stopped. Keep the existing files and start a new request in a new folder."
        )
    if reason == "local_recovery_unavailable":
        return (
            "当前工作区无法加密暂存。请使用可写的 Windows 本地工作区，或关闭加密暂存后重新发起任务。"
            if chinese
            else "Encrypted recovery is unavailable here. Use a writable local Windows workspace or start a new request without encrypted recovery."
        )
    if reason == "checkpoint_slots_full":
        return (
            "可用的临时进度已满。已保留原有任务，本次未保存新进度。可先完成待办，或等旧进度过期后重新发起。"
            if chinese
            else "All temporary slots are in use. Existing tasks were kept. This attempt has no new checkpoint. Finish a pending task or retry after a slot expires."
        )
    if reason == "report_confirmation_required":
        return (
            "未生成文件。请先核对上一轮的数据和来源，确认后在本对话回复「确认生成文件」。原有效期不变。"
            if chinese
            else "No files created. Check the previous data and sources, then reply “create the files” in this chat. The original timeout still applies."
        )
    if reason == "report_preview_changed":
        return (
            "数据或交付计划与已确认的预览不符，已停止。请重新核对。"
            if chinese
            else "Data or delivery plan changed since confirmation. Stopped for a new review."
        )
    if reason in ("report_review_pause", "report_preview_missing", "report_confirmation_unclear"):
        return (
            "未生成文件。请重新发送完整的调研和交付要求，并在末尾加上这句话。\n\n先展示核对结果，等我回复「确认生成文件」再写入。"
            if chinese
            else "No files created. Resend the complete task ending with this sentence.\n\nShow the verified results first and wait for me to say “create the files” before writing."
        )
    if reason == "desktop_refocus_required":
        return (
            "前台应用已切换。我保留了原进度，未切换窗口或写入文件。请切回原窗口后回复「继续」，或回复「继续并切回原窗口」。原有效期不变。"
            if chinese
            else "The foreground app changed. I kept the checkpoint without switching windows or writing files. Return to the original window and reply “continue”, or reply “continue and refocus the original window”. The original timeout still applies."
        )
    if reason == "desktop_review_pause":
        record = automation_receipt(receipt)
        if counts := review_counts(record):
            checked, total = counts
            extra = ""
            if record.get("can_refocus") is True:
                extra = (
                    "前台已切换时，可回复「继续并切回原窗口」。"
                    if chinese
                    else " If focus moved, you can reply “continue and refocus the original window”."
                )
            if record.get("encrypted_review") is True:
                extra += (
                    "本次进度已在工作区加密暂存，重启 Echo 后也可在有效期内继续。"
                    if chinese
                    else " I saved an encrypted checkpoint in this workspace. You can restart Echo and continue within the same time limit."
                )
            if missing := record.get("review_missing"):
                if retained := record.get("review_retained"):
                    return (
                        f"已暂停，已核验 {checked}/{total} 份文件。原汇总窗口保留了先前导入的前 {retained} 份来源表，"
                        f"后 {missing} 份已不在列表中。尚未补回或保存汇总，加密进度的原有效期不变。\n\n"
                        "请先核对原窗口。如需只补回缺失的来源表并停下检查，请复制下方指令，确认后在本对话发送。\n\n"
                        f"```text\n切回原窗口，只补回缺失的 {missing} 份来源表并再次暂停\n```"
                        if chinese
                        else f"Paused. Verified {checked} of {total} files. The original merge window still lists the first "
                        f"{retained} of {retained + missing} inputs. That leaves {missing} missing. Nothing was reimported or saved. "
                        "The encrypted checkpoint keeps its original deadline.\n\n"
                        "Check the original window. To restore just the missing inputs for review, copy and send this request in this chat.\n\n"
                        f"```text\nRefocus the original window, reimport only the missing source tables ({missing}) and pause again\n```"
                    )
                return (
                    f"已暂停。已核验 {checked}/{total} 份文件。原汇总窗口显示未导入文件，先前的 {missing} 份来源表不在列表中。"
                    "我没有重新导入或保存汇总。加密进度的原有效期不变。\n\n"
                    "如需切回原窗口，只补回这些表并再次核对，请复制下方指令，确认后在本对话发送。\n\n"
                    "```text\n切回原窗口，重新导入暂停时的来源表并再次暂停\n```"
                    if chinese
                    else f"Paused. Verified {checked} of {total} files. The original merge window now shows no inputs. "
                    f"It previously held {missing}. I did not reimport anything or save the merge. "
                    "The encrypted checkpoint keeps its original deadline.\n\n"
                    "To switch back and restore just those inputs for review, copy the request below and send it in this chat.\n\n"
                    "```text\nRefocus the original window, reimport the paused source tables and pause again\n```"
                )
            if imported := record.get("review_imported"):
                return (
                    f"已按要求暂停，已核验 {checked}/{total} 份文件。最终汇总已导入 {imported} 份来源表，尚未保存。"
                    "请保留当前应用和已导入的表格，不要重复导入。30 分钟内在本对话回复「继续」，我会先核对来源和窗口再接着合并。"
                    if chinese
                    else f"Paused as requested. Verified {checked} of {total} files. The final merge has {imported} "
                    + ("source table" if imported == 1 else "source tables")
                    + " loaded and is still unsaved. Keep the original windows and loaded tables unchanged. Reply “continue” here within 30 minutes. I’ll recheck the inputs and window before resuming the merge."
                ) + extra
            return (
                f"已按要求暂停，已核验 {checked}/{total} 份文件。请检查已保存的文件，保留原窗口。"
                "30 分钟内在本对话回复「继续」，我会重新核验后再做下一份。"
                if chinese
                else f"Paused as requested after verifying {checked} of {total} files. Review the saved files and keep the original windows open. "
                "Reply “continue” here within 30 minutes. I’ll recheck the files before starting the next one."
            ) + extra
        reason = "desktop_review_unavailable"
    if reason == "desktop_review_unavailable":
        return (
            "已停止，未能保留可恢复的进度。请检查已保存的文件，再单独安排剩余任务。"
            if chinese
            else "Stopped without a usable checkpoint. Check the saved files before requesting the remaining outputs."
        )
    if reason == "desktop_file_exists":
        return (
            "目标目录里已有同名文件，已在操作前停止。请换一个文件名或选择空目录。"
            if chinese
            else "A requested file already exists. No desktop input was sent. Choose a new name or an empty folder."
        )
    if reason == "desktop_checkpoint_missing":
        return (
            "当前会话没有与原任务匹配的有效进度。请核对已有文件，再指定剩余任务。"
            if chinese
            else "No matching progress is available in this session. Check existing files before requesting the remaining outputs."
        )
    if reason == "row_values_mismatch":
        return (
            "逐行核对时发现文件间的数据或重复行数不一致。已停止，请检查来源与目标文件。"
            if chinese
            else "The selected columns or duplicate counts differ across files. Work stopped. Check the source and destination tables."
        )
    if reason == "row_evidence_invalid":
        return (
            "无法逐行核对。请检查列名、空值、隐藏行列和表格结构。已停止后续操作。"
            if chinese
            else "Could not verify the rows. Check column names, blank cells, hidden rows or columns and the table layout. Work stopped."
        )
    if reason in ("desktop_checkpoint_changed", "workflow files changed during planning"):
        return (
            "已核验的文件发生变化，或待创建的位置出现了新文件。已停止，避免重复写入。"
            if chinese
            else "A verified file changed or a pending destination is occupied. Stopped before another write."
        )
    if reason == "selection_unverified":
        return (
            "模型未能选定可执行的下一步，无法核验任务结果。本轮没有可交付的文件或数据。"
            if chinese
            else "The model did not select a usable next step. There are no verified files or data to deliver for this turn."
        )
    if reason == "desktop_projection_mismatch":
        return (
            "本次操作与指定的桌面任务不一致，已在执行前停止。"
            if chinese
            else "The proposed action did not match the declared desktop task. Stopped before execution."
        )
    if reason in ("table command unverified", "unverified table import"):
        return (
            "无法确认来源表、导入窗口或已载入的明细，已停止。请检查应用中的已载入文件和核对列。"
            if chinese
            else "The source table, command or imported list could not be verified. Stopped. Check the application's loaded files and columns."
        )
    if reason == "unverified save dialog":
        return (
            "无法确认“另存为”窗口或保存结果。已停止操作，请检查当前窗口和输出文件，避免重复保存。"
            if chinese
            else "Could not verify Save As or its output. Stopped without retrying. Check the window and file before saving again."
        )
    if reason in ("desktop_receipt_mismatch", "desktop_output_changed"):
        return (
            "交付前复查时，文件内容或位置与完成记录不符。请核对输出目录。"
            if chinese
            else "The files or locations no longer match the completed task. Check the output folder."
        )
    if reason == "desktop_survey_incomplete":
        return (
            "未能完整读取指定窗口的导出控件。请检查窗口是否可见、按钮能否使用，以及是否有受保护的输入框。"
            if chinese
            else "Could not inspect all export controls. Check window visibility, disabled buttons and protected fields."
        )
    if reason == "desktop_survey_missing":
        return (
            "至少一份文件没有对应的导出命令。请显示包含目标文件名的导出按钮，或核对表格应用标出的导出格式。"
            if chinese
            else "At least one file has no export command. Check the filenames on the export buttons or the format shown in the table app."
        )
    if reason == "desktop_survey_ambiguous":
        return (
            "有多个导出命令可以生成同一份文件。请缩小窗口范围，或为每份文件指定唯一的导出方式。"
            if chinese
            else "More than one command can create the same file. Narrow the window list or select a unique export option for each file."
        )
    if reason in ("desktop_survey_changed", "window survey changed", "inspection control changed"):
        return (
            "窗口分工或导出控件与上次核对时不同，已停止输入。请先核对已生成的文件和当前窗口。"
            if chinese
            else "The export controls or their windows changed. Input stopped. Check the existing files and current windows first."
        )
    if reason in ("desktop_survey_undecided", "export window or button could not be verified"):
        return (
            "模型未能确认查看顺序或文件对应的按钮，已暂停。请核对文件名与应用分工。"
            if chinese
            else "The model could not confirm the inspection order or matching export button. Check the filenames and window assignments."
        )
    if reason in (
        "desktop_focus_changed",
        "named output windows changed",
        "saved output window unavailable",
        "target point no longer on observed window",
        "output window changed after switching",
        "output window changed before switching",
    ):
        return (
            "目标窗口或前台应用已变化，已暂停输入。请检查当前窗口和已生成的文件。"
            if chinese
            else "The active app or target window changed. Input stopped. Check the window and current outputs."
        )
    if reason in (
        "named output windows unavailable",
        "cannot identify output window",
        "output window is unclear",
    ):
        return (
            "无法唯一确定文件对应的窗口。请打开目标应用，确保窗口标题不重复，并说明每个窗口负责哪些文件。"
            if chinese
            else "Could not identify a unique output window. Make the windows visible and specify which files each window creates using its full title."
        )
    if reason in (
        "visual output control unclear",
        "visual output action not confirmed",
        "visual output control changed",
        "pixel points to another output",
    ):
        return (
            "无法确认按钮与当前要创建的文件一致。已暂停，请检查窗口中的按钮和目标文件名。"
            if chinese
            else "Could not verify a unique button for the current file. Paused before clicking. Check the button and output name."
        )
    if reason == "output window image unavailable":
        return (
            "目标窗口未提供可核验的画面，已暂停。请检查窗口是否可见、能否正常响应。"
            if chinese
            else "The target window could not supply a stable image. Check that it is visible and responsive."
        )
    if reason == "research_access_denied":
        return (
            "当前会话不允许通过浏览器访问网站。已在联网前停止。"
            if chinese
            else "This session does not allow website access. Stopped before making a request."
        )
    if reason in ("detail_plan_unclear", "detail_field_conflict"):
        return (
            "请先指定最多 6 个入选项的排名条件，再用引号标出详情页上的 1 至 3 个字段名。字段不能与对象列、排序列重名。"
            if chinese
            else "Rank up to 6 entries and quote 1 to 3 distinct detail labels. Keep these labels separate from the name and ranking columns."
        )
    if reason in ("detail_title_mismatch", "detail_link_unverified"):
        return (
            "无法把入选行与唯一的同站链接和同名详情页对应起来，已暂停。请核对名称与链接。"
            if chinese
            else "A selected name, its unique same-site link and the detail page title could not be matched. Check the ranking and links."
        )
    if reason in ("detail_mismatch", "detail_value_unverified", "detail_value_changed"):
        return (
            "至少一个详情页里没有找到唯一、稳定的字段值。请核对原页上的字段名。本次没有发布部分结果。"
            if chinese
            else "At least one detail field was missing, ambiguous or unstable. Check the labels on the page. No partial result was published."
        )
    if reason in ("profile_link_unclear", "profile_link_changed", "profile_link_not_allowed"):
        return (
            "第一张榜单有入选行缺少唯一、稳定的同站资料链接。请提供含全名的榜单，或仅按原文对照。"
            if chinese
            else "A selected row on list A had no unique, stable same-site profile link. Provide a list with full names or compare the original labels."
        )
    if reason in ("profile_name_unverified", "profile_name_ambiguous"):
        return (
            "无法凭资料页逐个确认全名，或有入选项重名。已暂停，未合并相似姓名。"
            if chinese
            else "Profile names could not be confirmed unambiguously. Paused without merging similar names."
        )
    if reason in ("group_plan_unclear", "group_column_conflict", "group_label_unclear"):
        return (
            "无法唯一核对分组列或数值列。请明确分组字段、合计或平均值、排序方向和需要的组数。"
            if chinese
            else "Specify one grouping key, a measure to sum or average, the sort direction and group count."
        )
    if reason == "group_summary_disagrees":
        return (
            "明细计算结果与另一张表的汇总值不一致。请确认统计口径，或明确指定要读取的章节。"
            if chinese
            else "The calculation from the detail rows disagrees with the summary table. Check the scope or specify a section."
        )
    if reason == "group_value_unsupported":
        return (
            "分组列对应的数值有缺失或格式不支持。请使用完整的数值列，最多 9 位整数和 3 位小数。"
            if chinese
            else "Use a complete numeric column with up to nine integer digits and three decimal places."
        )
    if reason in ("group_evidence_too_long", "group_count_insufficient", "group_result_mismatch"):
        return (
            "无法提供所需组数和全部原行证据，已停止交付。"
            if chinese
            else "Could not verify the requested groups and all of their source rows. Publication stopped."
        )
    if reason == "source_redirect_out_of_scope":
        return (
            "网站要求跳转到本次任务范围外的地址，已停止。请直接提供要读取的公开页面网址。"
            if chinese
            else "The requested redirect is outside this task's scope. Supply the public page address directly."
        )
    if reason == "source_access_denied":
        return (
            "网站拒绝了本次读取（HTTP 403），未取得所需数据。请改用可公开访问的来源。"
            if chinese
            else "The site denied access (HTTP 403). Use a publicly accessible source."
        )
    if reason == "insufficient_document_sections":
        detail = _short_document(automation_receipt(receipt))
        if detail:
            ordinal, found, need = detail
            if chinese:
                return f"第 {ordinal} 篇的主标题已核对，但正文只有 {found} 个可见的二级标题，少于要求的 {need} 个。清单未交付。请更换该主题的来源或调整小节要求。"
            return f"Document {ordinal} has a verified title but only {found} visible second-level headings (requested {need}). No list was delivered. Try another source or adjust the section count."
        return (
            "正文里可见的二级标题不足，清单未交付。请调整来源或小节数量。"
            if chinese
            else "A document has too few visible headings. No list was delivered."
        )
    if reason == "published_value_unconfirmed":
        return (
            "复核时读出的默认值与网页原文不一致，已停止访问后续页面，没有交付文件。可检查原文的单位和小数位，或指定更精确的参数页面。"
            if chinese
            else "The second reading did not match the published default. I stopped before opening further pages or delivering results. Check the units or share the exact reference page."
        )
    if reason == "published_value_missing":
        return (
            "没有找到能直接回答全部问题的原文数值，已暂停交付。可换用更具体的页面，或明确指标和适用条件。"
            if chinese
            else "The source did not directly support every requested number. No result was delivered. Try a more specific page or clarify the measure and conditions."
        )
    if reason == "published_values_conflict":
        return (
            "原文中有多项数值可能回答同一问题，已暂停交付。请指定适用版本、范围或页面。"
            if chinese
            else "Several published values may apply to the same question. No result was delivered. Specify the version, scope, or page."
        )
    if reason == "study_insufficient_sources":
        return (
            "目录里的可见文章不足以覆盖全部学习目标。没有交付路线。可以换用更完整的站内目录，或缩小学习范围。"
            if chinese
            else "The visible index did not support the full learning goal. No path was delivered. Try a more complete documentation index or a narrower goal."
        )
    if reason == "study_unsupported":
        return (
            "无法确认推荐顺序和学习目标是否匹配，已暂停交付。可以调整步数，或直接指定要查的文档主题。"
            if chinese
            else "I could not verify that the sequence fits the learning goal. No path was delivered. Adjust the step count or specify the document topics directly."
        )
    if reason == "reading_link_restricted":
        return (
            "匹配的目录链接可能触发操作，已跳过。请换用纯文档目录，未交付结果。"
            if chinese
            else "A matching index link may trigger an action. It was skipped. Please use a read-only documentation index. No results were delivered."
        )
    if reason == "document_index_restricted":
        return (
            "目录里部分链接可能触发操作，筛选后没有可读条目。请换用纯文档目录。"
            if chinese
            else "The index contains possible action links. No eligible articles remain. Please provide a read-only documentation index."
        )
    if reason == "document_index_outside_scope":
        return (
            "当前页列出的章节都在已授权的目录之外，未打开这些链接。请从覆盖这些章节的手册首页重新开始。"
            if chinese
            else "The listed chapters fall outside the approved path. No chapter was opened. Start from the manual home page that includes them."
        )
    if reason in ("document_index_empty", "document_layout_unavailable"):
        return (
            "无法从当前页面确认文档目录或文章标题。没有交付结果。请尝试包含清晰标题和站内文章链接的目录页。"
            if chinese
            else "The page did not provide a verifiable index or article heading. No results were delivered. Try an index with clear headings and same-site article links."
        )
    if reason == "unsupported_reading_list":
        return (
            "请提供有可见文档链接的公开目录，为每个主题加上引号，并指定要核对前几个小节标题。"
            if chinese
            else "Provide a public document index, quoted topics and the number of section headings to check."
        )
    if reason == "reading_topic_ambiguous" and status == "needs_user_takeover":
        record = automation_receipt(receipt)
        options = _reading_choices(record)
        if options:
            if record.get("reading_reply_available") is True:
                if chinese:
                    choices = "、".join(f"「继续调研，选 {s}」" for s in options)
                    return (
                        f"目录里有多个可能的条目。请在 30 分钟内任选一句回复。{choices}。"
                        "我会重新核对目录，按原任务的范围继续。"
                    )
                titles = ", ".join(f'"{s}"' for s in options)
                return (
                    f"Several entries fit, including {titles}. "
                    "Reply within 30 minutes with “Continue research with” followed by the exact title. "
                    "I’ll recheck the index and continue the original task."
                )
            if chinese:
                titles = "、".join(f"「{s}」" for s in options)
                return f"目录里有多个可能的条目，包括{titles}。请在原问题中用其中一个完整标题替换有歧义的主题。"
            titles = ", ".join(f'"{s}"' for s in options)
            return f"Several index entries fit, including {titles}. Replace the ambiguous topic with one exact title."
    if reason in (
        "reading_topic_ambiguous",
        "reading_topic_missing",
        "reading_topic_disagrees",
        "document_evidence_mismatch",
        "document_title_mismatch",
    ):
        return (
            "目录、文档标题或小节无法与主题逐一对应。请用目录中的完整条目名缩小范围。"
            if chinese
            else "Could not verify each topic against a unique page, title and section headings. Use exact index entries."
        )
    if reason in ("unsupported_site_search", "search_plan_rejected"):
        return (
            "请明确写出一到三个公开搜索词并加引号，再说明每组需要比较的列、顺序和行数。"
            if chinese
            else "Specify one to three quoted public search terms and the ranking and count per query."
        )
    if reason == "public_search_unavailable":
        return (
            "无法确认页面上有唯一、安全的公开搜索框。请提供直接显示结果表格的公开页面。"
            if chinese
            else "Could not verify one public search field. Please provide a public link to the results table."
        )
    if reason == "search_result_mismatch":
        return (
            "搜索框、结果行或分页地址与请求不一致，已停止交付。"
            if chinese
            else "The search field, rows or pagination did not match the request. Delivery stopped."
        )
    if reason == "weight_basis_unconfirmed":
        return (
            "无法确认所有型号都按你指定的方式称重。请核对参数名和每项重量旁的附件说明。"
            if chinese
            else "I could not verify the requested weighing conditions for every model. Check the header and accessory notes beside each weight."
        )
    if reason == "shortlist_datum_unconfirmed":
        return (
            "目标是海拔，表格只写了高度。我没能核实它是否以海平面为基准。请提供明确标注海拔的页面，或改为按原表高度排名。"
            if chinese
            else "The goal refers to elevation. I could not verify that the height column is measured from sea level. Choose a source that defines elevation, or request a ranking by the published height."
        )
    if reason == "inconsistent_unit_displays":
        return (
            "同一指标的两种单位未能逐行核对，或换算后的排序和并列关系不同。请指定要比较的原始列。"
            if chinese
            else "I could not verify both units on every row, including the order and ties. Please specify the original column to rank."
        )
    if reason == "comparison_subject_unclear":
        return (
            "同一行里有多个地名，无法确定人口属于哪一项。请指定能明确对应地名和人口的表格。"
            if chinese
            else "A row names several places. I could not tell which place the population belongs to. Please choose a table that makes that link explicit."
        )
    if reason == "comparison_incomplete_ranking":
        return (
            "另一表的名次需要逐行核实。表中有缺失或含义不确定的数值，请选择数据完整的表格，或只比较入选项。"
            if chinese
            else "I could not check every position because the table has missing or ambiguous values. Choose a complete table or compare just the shortlisted rows."
        )
    if reason == "comparison_measure_unclear":
        return (
            "两站选出的指标口径或单位无法对应。请指定两站都能直接核对的指标。"
            if chinese
            else "I could not verify that both columns measure the same property. Please specify a measure that appears clearly on both sites."
        )
    if reason == "comparison_scope_mismatch":
        return (
            "请提供两个不同网站的公开页面、每页要选的数量和按名称对照排名的要求。可直接指定指标，也可说明目标并让我选指标。"
            if chinese
            else "Give one public page from each of two sites, a count and a request to compare ranks by name. Name a measure or describe the goal and ask me to choose."
        )
    if reason == "comparison_mismatch":
        return (
            "未能核对两张榜单的来源、数值或名称对应关系。没有发布对照结果。"
            if chinese
            else "Could not verify the sources, values or name matches in both rankings. No comparison was published."
        )
    if reason == "empty_public_page":
        return (
            "页面加载完成后没有显示正文或数据表，无法核对排名。请提供直接显示数据表的公开页面。"
            if chinese
            else "The page loaded without visible text or a table. Use a public page that displays the data directly."
        )
    if reason == "missing_table_with_cookie_notice":
        return (
            "没有找到可见的数据表。页面另有 Cookie 选项，未修改任何偏好。请提供直接显示数据表的公开页面。"
            if chinese
            else "No visible table was found. The page also shows cookie options. No preference was changed. Use a public page with a visible table."
        )
    if reason == "source_consent_required":
        return (
            "页面有 Cookie 同意提示，已暂停。没有替你做选择。请提供不要求同意的公开页面。"
            if chinese
            else "Paused at a cookie consent notice. No preference was selected. Use a public page without this prompt."
        )
    if reason == "source_requires_login":
        return (
            "页面或必要资源要求身份验证，已停止读取。请提供无需登录的公开页面。"
            if chinese
            else "This page or a required resource needs authentication. Use a public page that needs no sign-in."
        )
    if reason == "source_rate_limited":
        return (
            "网站限制了请求频率（HTTP 429），已停止读取。请稍后重试。"
            if chinese
            else "The site limited requests (HTTP 429). Try again later."
        )
    if reason in ("source_not_found", "source_unavailable"):
        return (
            "目标页不存在或暂时不可用，已停止读取。请检查网址。"
            if chinese
            else "The page was not found or is unavailable. Check the address."
        )
    if reason == "execution_blocked":
        return (
            "执行前的权限或安全检查未通过。请核对当前任务的来源与授权范围。"
            if chinese
            else "A permission or safety check blocked the task. Review its sources and authorized scope."
        )
    if reason == "review_scope_mismatch":
        return (
            "请明确列出 WPS 四份文件，并单独说明是否要生成 Markdown 核对清单和用 VS Code 预览。"
            if chinese
            else "Specify the four WPS outputs and explicitly request a Markdown checklist verified in VS Code."
        )
    if reason == "editor_unavailable":
        return (
            "无法启动已验证的 Windows 版 VS Code，交付已暂停。请检查本机安装和辅助功能组件。"
            if chinese
            else "Could not start a verified copy of VS Code for Windows. Check the installation and accessibility components."
        )
    if reason in (
        "review_text_unsupported",
        "review_content_mismatch",
        "editor_closed",
        "editor_window_missing",
        "editor_accessibility_limit",
        "editor_preview_unverified",
        "editor_source_unverified",
        "editor_identity_changed",
        "editor_cleanup_failed",
    ):
        return (
            "未能在 VS Code 中完整核对清单，未发布文件。请检查窗口可用性，或缩小数据范围后重试。"
            if chinese
            else "The VS Code checklist could not be fully verified. No files were published. Check the editor or request fewer rows."
        )
    if reason == "uncertain_diameter_at_cutoff":
        return (
            "原表将单镜直径和等效直径写在同一格，其中至少一种口径可能入选。请指定要比较的口径。"
            if chinese
            else "A multi-mirror entry could qualify depending on whether the individual or equivalent diameter is used. Please specify which measure to compare."
        )
    if reason == "shortlist_order_uncertain":
        return (
            "原表给出了两种可能的计数，选取不同数值会改变入选名单或顺序。请提供计数明确的表格，或改用其他指标。"
            if chinese
            else "The source lists alternative counts that change the selection or its order. Please choose a different measure or supply a table with exact counts."
        )
    if reason == "shortlist_criterion_unclear":
        return (
            "还不能确定哪一列最符合你的用途，或两个判断给出的排序方向不同。请指定要比较的指标和方向。"
            if chinese
            else "I could not verify one suitable column and ordering for this goal. Specify the metric and direction."
        )
    if reason == "metric_filter_unresolved":
        return (
            "筛选条件无法唯一对应到可见列。请给出表头原文。"
            if chinese
            else "I could not identify a unique filter column. Please give the original heading."
        )
    if reason == "metric_request_unclear":
        return (
            "还无法确认要比较的对象和指标。请写明比较什么、按哪项指标、取前几名。"
            if chinese
            else "Specify what to compare, the ranking measure, and how many results to return."
        )
    if reason == "metric_summary_row":
        return (
            "对象列中有疑似汇总行，无法直接作为单个对象排名。请按原表列名明确筛选条件，例如筛选「地区」不等于「合计」的行。"
            if chinese
            else "The subject column includes a possible total. Specify the exact headings and exclude it explicitly, for example where “Region” does not equal “Total”."
        )
    if reason in ("annual_pair_missing", "annual_plan_unclear"):
        return (
            "请确认两个年份、同一对象和指标。需要同一张表中两年各自的原始数值，不能只给变化率。"
            if chinese
            else "Check the two years and the measure. I need both original values on one table, not just a percentage."
        )
    if reason == "annual_value_unsupported":
        return (
            "有一行缺少两年可直接相减的数值。请提供同单位的完整数据。"
            if chinese
            else "At least one row lacks two comparable numbers. Supply both original values in the same units."
        )
    if reason == "annual_direction_insufficient":
        return (
            "符合指定增减方向的记录不足，请减少条数或核对年份。"
            if chinese
            else "Too few rows changed in the requested direction. Reduce the count or check the years."
        )
    if reason == "section_outside_table":
        return (
            "找到了指定标题，但它在独立的侧栏里，数据表位于侧栏外。请指定正文里包含表格的小节，或提供独立的表格页面。"
            if chinese
            else "I found that heading in a sidebar, but the table is outside it. Specify a section that contains the table or share the table page."
        )
    if reason == "metric_target_missing":
        if status == "needs_user_takeover" and (
            year := _missing_period(automation_receipt(receipt))
        ):
            return (
                f"已找到其他年份的同类数据，但没有确认 {year} 年的对应列。请核对年份或指定另一张表。"
                if chinese
                else f"Other years were present, but I could not verify the {year} column. Check the year or specify a different table."
            )
        return (
            "在允许查看的范围内，没有找到同时列出比较对象和指标的表格。请提供具体页面或表头。"
            if chinese
            else "No table in scope matched both fields. Provide the specific page or exact headings."
        )
    if reason in ("metric_target_ambiguous", "metric_target_disagrees"):
        return (
            "无法把比较对象和指标唯一对应到网页上的列。请用引号标明原表列名和排序方向。"
            if chinese
            else "The headings could not be matched unambiguously. Quote the original headings and specify the sort direction."
        )
    if reason == "product_model_repeated":
        return (
            "这张表里有重复的型号，无法确认是否为同一款产品。请指定能区分各款的字段，或提供型号不重复的表格。"
            if chinese
            else "Model labels repeat in this table. Specify a field that distinguishes the products, or provide a table with unique model names."
        )
    if reason == "product_metric_unlabelled":
        return (
            "表头只写了分数或数值，无法确认它代表所需的指标。请提供标明具体指标和单位的表格。"
            if chinese
            else "A generic score or value heading does not identify the measurement. Provide a table with a named quantity and unit."
        )
    if reason == "metric_entity_not_unique":
        return (
            "比较对象有重名或重复记录，无法确认每个对象只计一次。请指定能区分它们的列或筛选条件。"
            if chinese
            else "Some entries have the same name. Specify a unique identifier or a filter to disambiguate them."
        )
    if reason == "reading_selection_required":
        return (
            "这次选择与当前会话里的待选条目不匹配，或选择已过期。请把完整标题写进原问题再发送。"
            if chinese
            else "No live choice matches this reply. Send the original request with the exact title."
        )
    if reason == "ambiguous_numeric_column":
        return (
            "无法确定要比较的列。请用引号标出表中唯一的列名，并说明从大到小或从小到大。"
            if chinese
            else "Quote one unique column heading from the table and specify ascending or descending order."
        )
    if reason == "card_list_unclear":
        return (
            "无法确认本页有一组标题和字段完整、格式一致的卡片，已暂停比较。请提供有清晰标签的列表页。"
            if chinese
            else "I could not verify one consistent list of cards with titles and labelled fields. Please provide a page with a clearly labelled list."
        )
    if reason == "measure_unit_mismatch":
        return (
            "表头和数值的单位无法对应，已暂停排名。请核对原表或提供单位明确的页面。"
            if chinese
            else "I paused the ranking because the heading does not confirm the units. Check the source table or provide a page with clear units."
        )
    if reason == "origin_year_missing":
        return (
            "有些记录没有年份，可能改变排名。可以换一份完整的表，或明确限定范围，例如“按已知年份选较早的场馆”。"
            if chinese
            else "Some entries have no year. I paused because they could change the ranking. Provide a complete table or add “with known years” to the end of your preference to compare dated entries only."
        )
    if reason == "zero_comparison_basis":
        return (
            "至少一行的分母为零，整表无法排名。可以提供完整表格。若接受排除缺值或零分母，请在用途前加“只比较数据齐全且分母为正的行，”。"
            if chinese
            else "At least one row has a zero denominator. I paused the ranking. Provide a complete table or, if exclusions are acceptable, prefix your goal with “Use only complete pairs with positive denominators.”"
        )
    if reason == "ambiguous_connection_count":
        return (
            "表格把换乘和中途停留分成了两列。请说明要比较换乘次数，还是中途停留次数。"
            if chinese
            else "The table distinguishes transfers from layovers. Which count should I compare?"
        )
    if reason == "invalid_event_count":
        return (
            "原表里的次数无法逐行核实。需要非负整数，不能用比例、区间或时长代替。"
            if chinese
            else "I couldn't verify every event count. Use nonnegative whole numbers, not percentages, intervals or durations."
        )
    if reason == "incompatible_measurement_limit":
        return (
            "筛选条件和表格中的数值或单位无法逐行核对。请检查表头和单元格是否标明同一物理量的单位。"
            if chinese
            else "I couldn't verify every measurement against the requested limit. Check the units in the heading and each cell."
        )
    if reason in ("non_numeric_column", "mixed_numeric_units", "incorrect_numeric_order"):
        return (
            "无法核实排序。请检查指定列是否有空值、非数值或混合单位。"
            if chinese
            else "Could not verify the ranking. Check for blanks, non-numeric values or mixed units."
        )
    if reason == "partial_source_ranking":
        return (
            "网页标注的名次范围不完整，无法核对完整榜单。请提供包含第一名和其余候选项的完整表格。"
            if chinese
            else "The displayed positions do not cover the full ranking. Provide a complete table including first place."
        )
    if reason == "table_rows_incomplete":
        return (
            "表里还有未显示的行，无法核对完整排名。请提供能直接显示完整数据的网页。"
            if chinese
            else "Some rows could not be verified. Provide a page displaying the complete table."
        )
    if reason == "table_scan_limit":
        return (
            "这张表超过本次能完整核对的范围。请提供较小的表格。"
            if chinese
            else "The table exceeds this task's verification limit. Provide a smaller table."
        )
    if reason == "office_metadata_unverified":
        return (
            "无法确认办公文件已移除本机作者或目录信息，未发布这组文件。可改为只读查询，先核对网页数据。"
            if chinese
            else "I could not verify that the report was free of local author or folder information. The files were withheld. You can request the data alone for review."
        )
    if reason in ("report_location_unavailable", "report_changed", "invalid_office_file"):
        return (
            "无法确认输出目录里的文件仍与原始交付记录一致。已停止，未提供未经核验的链接。"
            if chinese
            else "The output files could not be matched to the verified report. No unverified link was returned."
        )
    if reason == "presentation_scope_mismatch":
        return (
            "无法核对演示文稿的交付要求。请明确说明是否用 WPS 同时生成表格、简报、PDF 和 PPTX。"
            if chinese
            else "Confirm whether to include a WPS presentation with the workbook, brief and PDF."
        )
    if reason in (
        "tab_target_missing",
        "ambiguous_tab_target",
        "unsupported_tab_control",
        "tab_target_changed",
        "tab_requires_network",
    ):
        return (
            "无法确认唯一的页内选项卡和已显示的数据表。请核对选项卡全名，或提供直接展示该表的公开页面。"
            if chinese
            else "Could not verify a unique tab and its visible table. Check the full tab label or provide a public page showing the table directly."
        )
    if reason == "ambiguous_table_target":
        if status == "needs_user_takeover" and (
            matches := _matching_tables(automation_receipt(receipt))
        ):
            labels = section_choices(automation_receipt(receipt).get("table_sections"), matches)
            if labels:
                if chinese:
                    names = "、".join(f"「{s}」" for s in labels)
                    return (
                        f"本页有 {matches} 张表符合条件，所在章节为{names}。"
                        f"请在原问题前加上章节范围，例如「在本页的“{labels[0]}”部分，」。"
                    )
                names = ", ".join(f'"{s}"' for s in labels)
                return (
                    f"{matches} tables match under these headings — {names}. "
                    f'Prefix the ranking with “In the "{labels[0]}" section, ” to select the first.'
                )
            return (
                f"这个页面有 {matches} 张表符合条件，已暂停。请提供只出现在目标表中的列名，或指定完整表题。"
                if chinese
                else f"{matches} tables match on this page. Specify a column unique to the intended table or its full caption."
            )
        return (
            "有多个表格或表头匹配这个名称，已暂停。请指定唯一的列名或表题。"
            if chinese
            else "More than one visible table or header matches. Provide a unique column name or caption."
        )
    if reason in ("table_target_missing", "table_target_changed"):
        return (
            "没有找到稳定匹配的表格。请核对页面上可见的完整列名或表题。"
            if chinese
            else "No stable table match. Check the full visible column name or caption."
        )
    if reason == "table_catalog_limit":
        return (
            "本页的表格或表头过多，无法逐一核对。请提供更具体的页面。"
            if chinese
            else "There are too many tables or headings to check. Choose a narrower page."
        )
    if reason == "insufficient_table_rows":
        if status == "needs_user_takeover" and (counts := _shortfall(automation_receipt(receipt))):
            found, required = counts
            return (
                f"指定的表格只有 {found} 行数据，少于要求的 {required} 行。"
                f"已暂停，未从其他表补齐。可以改取前 {found} 行，或指定另一张表。"
                if chinese
                else f"The table has {found} data {'row' if found == 1 else 'rows'}. "
                f"You requested {required}. I stopped without substituting another table. "
                f"Request {found} {'row' if found == 1 else 'rows'} or specify a different table."
            )
        return (
            "指定数据表的行数不足，未从其他表格补齐。请调小行数或指定其他页面。"
            if chinese
            else "The requested table has fewer data rows than requested. Choose fewer rows or another page."
        )
    if reason in ("directory_target_missing", "directory_too_large"):
        return (
            "未能在允许访问的目录内确认目标页面。请提供更具体的栏目入口或目标页链接。"
            if chinese
            else "Could not confirm the page within the allowed directory. Provide a narrower entry or a direct link."
        )
    if reason in ("invalid_table_shape", "unsupported_table_request"):
        return (
            "未能核对原表的全部列。请指定一张数据表和行数，确认表格没有跨列或多层表头。"
            if chinese
            else "Could not verify the fields. Specify one table and row count without merged columns or multi-level headings."
        )
    if reason in ("public_https_url_required", "entry_url_mismatch", "url_not_allowed"):
        return (
            "没有确认可访问的入口。请提供一个完整的公开 HTTPS 网址。"
            if chinese
            else "Could not confirm the starting page. Provide one full public HTTPS URL."
        )
    if reason == "separate_public_instructions_required":
        return (
            "请单独说明公开页面的取数要求，省略账号、密码和验证码。"
            if chinese
            else "Give the public collection task separately, without account details or private codes."
        )
    if reason in (
        "report_not_requested_or_writable",
        "requested_report_missing",
        "office_engine_mismatch",
        "report_folder_mismatch",
        "approved_directory_required",
        "report_path_blocked",
    ):
        return (
            "无法核对报告的交付要求，未写入文件。请明确指定 WPS 或 Microsoft Office，以及工作目录内的新文件夹。"
            if chinese
            else "No files were written. Specify WPS or Microsoft Office and a new folder in the writable workspace."
        )
    if reason in ("checkpoint_missing_or_mismatch", "resume_not_requested"):
        return (
            "无法恢复这次调研。请在原会话中明确要求继续上次任务。超过 30 分钟或更改要求后需重新开始。"
            if chinese
            else "Could not resume. Request the same task in the original session within 30 minutes, or start again."
        )
    if reason == "checkpoint_source_changed":
        return (
            "上次读取的页面内容已变，已停止合并旧结果。请重新开始调研。"
            if chinese
            else "A previously checked page has changed. Restart the research to avoid mixing versions."
        )
    if reason in ("unsupported_page_range", "next_page_not_unique", "repeated_page_records"):
        return (
            "无法确认翻页范围。请指定每个栏目的前 1 至 3 页，并确认页面有唯一的下一页链接。"
            if chinese
            else "Check that each listing has a unique next link and request the first one to three pages."
        )
    if reason in ("different_counts_not_supported", "ambiguous_count", "collection_limit"):
        return (
            "请为每个栏目指定相同的数量。支持 1 至 6 个栏目，每组 1 至 10 条，总计最多 30 条。"
            if chinese
            else "Use the same count for each of 1–6 topics, with 1–10 rows per topic and up to 30 rows total."
        )
    if reason == "ambiguous_order":
        return (
            "请指定一种排序方式，按页面顺序、价格从低到高或价格从高到低。"
            if chinese
            else "Choose one order for all topics, page order, lowest price first or highest price first."
        )
    if reason == "source_connection_interrupted":
        return (
            "连接在收到来源页面前中断，无法核对原始数据。请稍后重试。"
            if chinese
            else "The connection ended before the page arrived. The source data could not be verified. Try again later."
        )
    if reason == "table_styles_pending":
        return (
            "网页正文已载入，但等待样式表超时。无法核实表格中哪些行可见，已暂停取数。请稍后重试或提供另一张公开表格。"
            if chinese
            else "The page loaded, but the stylesheet check timed out. I couldn't verify which rows are visible. Try again later or provide another public table."
        )
    if reason == "page_load_timeout":
        return (
            "等待页面加载超时，尚未核实完整内容。请稍后重试或换用加载更快的公开页面。"
            if chinese
            else "The page timed out before its contents could be verified. Try again later or provide another public source."
        )
    if reason == "incomplete_document_assets":
        return (
            "文档页面的样式未能完整加载，无法确认哪些标题和链接可见。请稍后重试，或提供另一份公开目录。"
            if chinese
            else "The document styles did not load completely. I could not verify which headings and links are visible. Try again later or provide another public index."
        )
    if reason == "incomplete_page_assets":
        record = automation_receipt(receipt)
        events = record.get("events")
        if (
            record.get("reason") == reason
            and isinstance(events, list)
            and any(
                isinstance(event, dict)
                and event.get("action") == "asset_unavailable"
                and event.get("resource") in ("script", "stylesheet")
                and event.get("status") in (301, 302, 303, 307, 308)
                for event in events
            )
        ):
            return (
                "页面脚本或样式请求发生重定向，无法确认表格或列表是否完整。请提供可直接读取的公开页面。"
                if chinese
                else "A script or stylesheet redirected. I could not verify the complete table or list. Please provide a directly accessible public page."
            )
        return (
            "页面脚本或样式未能完整加载，无法确认行序、可见列或卡片内容。请检查页面后重试。"
            if chinese
            else "Scripts or styles did not finish loading. Check the visible table or cards and try again."
        )
    if reason == "request_budget_exhausted":
        return (
            "已达到本轮网页请求上限，无法确认页面是否加载完整。请减少栏目或页数后再试。"
            if chinese
            else "The web request limit was reached before the page could be verified. Try fewer topics or pages."
        )
    if reason in (
        "navigation_budget_exhausted",
        "planning_budget_exhausted",
        "time_budget_exhausted",
    ):
        return (
            "已达到本次调研的时间或步骤上限。请减少栏目数量或分页范围。"
            if chinese
            else "The research reached its time or step limit. Try fewer topics or pages."
        )
    if reason in (
        "windows_office_unavailable",
        "requested_office_not_installed",
        "office_dependencies_unavailable",
    ):
        return (
            "当前电脑缺少指定的办公应用或组件，没有生成报告。"
            if chinese
            else "The requested Windows office app or dependency is unavailable. No report was created."
        )
    if reason in (
        "office_instance_not_private",
        "office_instance_busy",
        "office_ownership_changed",
    ):
        return (
            "无法确认办公应用是独立实例，已暂停。请保留当前文档。"
            if chinese
            else "Paused because a separate Office instance could not be confirmed. Keep your open documents."
        )
    if reason == "output_already_exists":
        return (
            "目标已存在，已保留原文件。请指定一个新名称。"
            if chinese
            else "The destination already exists. The original is intact. Choose a new name."
        )
    if reason in (
        "no_grounded_action",
        "target_has_no_supported_collection",
        "no_visible_collections_or_links",
        "off_topic_limit",
        "invalid_model_plan",
        "incomplete_results",
    ):
        return (
            "未能核对全部栏目和记录，已暂停。请确认栏目名称、数量和入口页。"
            if chinese
            else "Paused before confirming every record. Check the topic names, counts and starting page."
        )
    if reason == "form_request_mismatch":
        return (
            "未执行联动表单。请在同一条消息中明确网址、字段与值、提交按钮和预期回执，并只授权一次提交。"
            if chinese
            else "The linked form was not run. Include the URL, exact fields and values, submit button and expected receipt in one request authorizing one submission."
        )
    if reason == "form_receipt_unverified":
        return (
            "未能确认表单回执。请先检查页面上的结果，避免重复提交。"
            if chinese
            else "Could not verify the receipt. Check the result on the page before submitting again."
        )
    if reason in {"form_planner_unavailable", "form_order_unclear"}:
        return (
            "无法确定联动字段的填写顺序，已在点击提交前暂停。请指定先填哪个字段，再填哪些字段。"
            if chinese
            else "Paused before submitting. Please specify the order of the dependent fields."
        )
    if reason in {
        "form_identity_changed",
        "form_changed_during_planning",
        "form_scope_unclear",
        "form_submit_unavailable",
    }:
        return (
            "无法确认字段和提交按钮仍属于指定表单，已在点击提交前暂停。请核对页面和提交目标。"
            if chinese
            else "Paused before submitting. Check that the fields and button still belong to the intended form."
        )
    if reason == "no_ready_form_field":
        return (
            "等待后仍没有可填写的字段，已在点击提交前暂停。请核对上级选项和下级可选值。"
            if chinese
            else "No remaining field became ready. Paused before submitting. Check the parent selection and available choices."
        )
    if reason == "form_changed_before_submit":
        record = automation_receipt(receipt)
        at = record.get("changed_at")
        done = record.get("executed")
        sequence = record.get("field_order")
        if (
            record.get("ok") is False
            and record.get("reason") == reason
            and record.get("status") == status == "verification_failed"
            and type(done) is int
            and 2 <= done <= 7
            and type(at) is int
            and 0 <= at < done - 1
            and isinstance(sequence, list)
            and len(sequence) == done
            and all(type(i) is int and 0 <= i < 7 for i in sequence)
            and len(set(sequence)) == done
        ):
            return (
                f"填完第 {done} 项后，复查发现第 {at + 1} 项已变化。已在点击提交前暂停，请核对这两项的填写顺序。"
                if chinese
                else f"After filling field {done}, field {at + 1} had changed. Paused before submitting. Check their order."
            )
        return (
            "提交前发现已填字段发生变化，已暂停，没有提交表单。"
            if chinese
            else "The form changed during the final check. Paused without submitting."
        )
    if reason == "preexisting_state":
        return (
            "操作前已看到相同结果，无法确认本次操作成功，已暂停。"
            if chinese
            else "The result was already present. Paused without claiming a new completion."
        )
    if status == "needs_user_takeover":
        if reason == "manual_input_required":
            return (
                "遇到敏感输入，已暂停。请在受信任的页面手动完成这一步。"
                if chinese
                else "Paused at a sensitive field. Complete this step manually on the trusted page."
            )
        if reason in ("ambiguous_target", "conflicting_targets"):
            return (
                "有多个可能的目标，已暂停。请指定要操作的控件。"
                if chinese
                else "Paused because the target is ambiguous. Please identify the intended control."
            )
        return (
            "操作已暂停，需要你确认当前状态。请先核对结果，避免重复提交。"
            if chinese
            else "Paused for your review. Check the current state before submitting again."
        )
    if reason == "model_tables_mismatch":
        return (
            "无法确认本页所有型号表连续、参数一致且型号不重复。请指定一组完整的对照表。"
            if chinese
            else "I could not confirm consecutive tables with the same fields and distinct models. Please specify one complete comparison."
        )
    if reason in (
        "file_missing",
        "file_unchanged",
        "empty_file",
        "wrong_columns",
        "invalid_content",
        "insufficient_rows",
        "malformed_table",
        "digest_mismatch",
    ):
        return (
            "没有核验到符合要求的新文件，无法确认导出成功。已停止重复操作。"
            if chinese
            else "No new file met the requested checks. The export is unconfirmed and was not repeated."
        )
    return (
        "无法独立确认操作结果，已暂停以避免重复执行。"
        if chinese
        else "The result could not be verified. Paused to avoid repeating the action."
    )
