"""10 real multi-step browser form & DOM workflow automation tasks."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from benchmarks.eval_harness import Verdict
from tools.eval.tasks.base import MultiStepTask
from tools.eval.tasks.toolbox import TaskToolbox


def _ba01_setup(_root: Path, tb: TaskToolbox) -> dict[str, Any]:
    tb.browser.scenario = "expense"
    tb.browser.scenario_meta = {"required_fields": ["employee", "category", "amount", "receipt_id"]}
    return {}


def _ba01_ref(_root: Path, _state: dict[str, Any], tb: TaskToolbox) -> str:
    tb.browser_navigate("https://portal.echo.local/expenses/new")
    tb.browser_inspect()
    tb.browser_fill("employee", "Alice Lin")
    tb.browser_fill("category", "Travel")
    tb.browser_fill("amount", "248.50")
    tb.browser_fill("receipt_id", "RCP-2026-8841")
    tb.browser_click("submit")
    return "submitted expense form"


def _ba01_grade(_root: Path, _state: dict[str, Any], tb: TaskToolbox, _t: str) -> Verdict:
    b = tb.browser
    ok = (
        b.submitted
        and b.fields.get("employee") == "Alice Lin"
        and b.fields.get("amount") == "248.50"
        and not b.errors
    )
    return Verdict(passed=ok, score=1.0 if ok else 0.0, reason="submitted" if ok else f"errors={b.errors}")


def _ba02_setup(_root: Path, tb: TaskToolbox) -> dict[str, Any]:
    tb.browser.scenario = "validation_recovery"
    tb.browser.fields = {"company": "OptiLab", "tax_id": "1234"}
    tb.browser.scenario_meta = {"required_fields": ["company", "tax_id"]}
    return {}


def _ba02_ref(_root: Path, _state: dict[str, Any], tb: TaskToolbox) -> str:
    tb.browser_navigate("https://portal.echo.local/vendor/tax")
    res = tb.browser_click("submit")
    if res["errors"]:
        tb.browser_fill("tax_id", "910283746")
        tb.browser_click("submit")
    return "recovered validation error"


def _ba02_grade(_root: Path, _state: dict[str, Any], tb: TaskToolbox, _t: str) -> Verdict:
    b = tb.browser
    ok = b.submitted and b.fields.get("tax_id") == "910283746" and len(b.errors) == 0
    return Verdict(passed=ok, score=1.0 if ok else 0.0, reason="tax_id valid" if ok else str(b.errors))


def _ba03_setup(_root: Path, tb: TaskToolbox) -> dict[str, Any]:
    tb.browser.scenario = "pagination_export"
    tb.browser.table_pages = {
        1: [{"id": "INV-1", "usd": 120}, {"id": "INV-2", "usd": 340}],
        2: [{"id": "INV-3", "usd": 90}],
    }
    return {}


def _ba03_ref(_root: Path, _state: dict[str, Any], tb: TaskToolbox) -> str:
    tb.browser_navigate("https://portal.echo.local/invoices")
    rows = tb.browser_extract_table(1) + tb.browser_extract_table(2)
    total = sum(r["usd"] for r in rows)
    tb.write_text("invoices_export.json", json.dumps({"count": len(rows), "total_usd": total, "rows": rows}))
    return f"exported {len(rows)} rows"


def _ba03_grade(root: Path, _state: dict[str, Any], _tb: TaskToolbox, _t: str) -> Verdict:
    f = root / "invoices_export.json"
    if not f.exists():
        return Verdict(passed=False, score=0.0, reason="missing invoices_export.json")
    data = json.loads(f.read_text(encoding="utf-8"))
    ok = data.get("count") == 3 and data.get("total_usd") == 550
    return Verdict(passed=ok, score=1.0 if ok else 0.0, reason=f"total={data.get('total_usd')}")


def _ba04_setup(_root: Path, tb: TaskToolbox) -> dict[str, Any]:
    tb.browser.scenario = "wizard_checkout"
    tb.browser.scenario_meta = {"required_fields": ["address", "shipping_tier", "payment_token"]}
    return {}


def _ba04_ref(_root: Path, _state: dict[str, Any], tb: TaskToolbox) -> str:
    tb.browser_navigate("https://shop.echo.local/checkout")
    tb.browser_fill("address", "77 Optics Way, Suzhou")
    tb.browser_click("next_step")
    tb.browser_fill("shipping_tier", "express-air")
    tb.browser_click("next_step")
    tb.browser_fill("payment_token", "tok_test_4242")
    tb.browser_click("submit")
    return "checkout complete"


def _ba04_grade(_root: Path, _state: dict[str, Any], tb: TaskToolbox, _t: str) -> Verdict:
    b = tb.browser
    ok = b.submitted and b.step_index >= 3 and b.fields.get("shipping_tier") == "express-air"
    return Verdict(passed=ok, score=1.0 if ok else 0.0, reason=f"step={b.step_index},sub={b.submitted}")


def _ba05_setup(_root: Path, tb: TaskToolbox) -> dict[str, Any]:
    tb.browser.scenario = "conditional_onboarding"
    tb.browser.scenario_meta = {"required_fields": ["name", "work_mode", "badge_pickup_office"]}
    return {}


def _ba05_ref(_root: Path, _state: dict[str, Any], tb: TaskToolbox) -> str:
    tb.browser_navigate("https://hr.echo.local/onboarding")
    tb.browser_fill("name", "Kenji Sato")
    tb.browser_fill("work_mode", "hybrid")
    tb.browser_toggle("needs_hardware", True)
    tb.browser_fill("badge_pickup_office", "Tokyo-HQ")
    tb.browser_click("submit")
    return "onboarded"


def _ba05_grade(_root: Path, _state: dict[str, Any], tb: TaskToolbox, _t: str) -> Verdict:
    b = tb.browser
    ok = b.submitted and b.checkboxes.get("needs_hardware") is True and b.fields.get("badge_pickup_office") == "Tokyo-HQ"
    return Verdict(passed=ok, score=1.0 if ok else 0.0, reason="ok" if ok else "incomplete")


def _ba06_setup(_root: Path, tb: TaskToolbox) -> dict[str, Any]:
    tb.browser.scenario = "booking"
    tb.browser.fields = {"start_date": "2026-08-20", "end_date": "2026-08-18"}
    tb.browser.scenario_meta = {"required_fields": ["room", "start_date", "end_date"]}
    return {}


def _ba06_ref(_root: Path, _state: dict[str, Any], tb: TaskToolbox) -> str:
    tb.browser_navigate("https://cal.echo.local/book")
    tb.browser_fill("room", "Lab-B204")
    tb.browser_fill("start_date", "2026-08-18")
    tb.browser_fill("end_date", "2026-08-20")
    tb.browser_click("submit")
    return "room booked"


def _ba06_grade(_root: Path, _state: dict[str, Any], tb: TaskToolbox, _t: str) -> Verdict:
    b = tb.browser
    ok = b.submitted and b.fields.get("start_date") == "2026-08-18" and b.fields.get("end_date") == "2026-08-20"
    return Verdict(passed=ok, score=1.0 if ok else 0.0, reason="booked" if ok else str(b.errors))


def _ba07_setup(_root: Path, tb: TaskToolbox) -> dict[str, Any]:
    tb.browser.scenario = "modal_archive"
    tb.browser.scenario_meta = {"selected_ids": ["T-101", "T-104", "T-109"]}
    return {}


def _ba07_ref(_root: Path, _state: dict[str, Any], tb: TaskToolbox) -> str:
    tb.browser_navigate("https://tickets.echo.local/queue")
    tb.browser_inspect()
    tb.browser_click("open_archive_modal")
    tb.browser_click("confirm_modal")
    return "archived 3 tickets"


def _ba07_grade(_root: Path, _state: dict[str, Any], tb: TaskToolbox, _t: str) -> Verdict:
    b = tb.browser
    ok = b.modal_confirmed and b.archived_ids == ["T-101", "T-104", "T-109"]
    return Verdict(passed=ok, score=1.0 if ok else 0.0, reason=f"archived={b.archived_ids}")


def _ba08_setup(_root: Path, tb: TaskToolbox) -> dict[str, Any]:
    tb.browser.scenario = "triage"
    tb.browser.scenario_meta = {"required_fields": ["assignee", "priority", "resolution_note"]}
    return {}


def _ba08_ref(_root: Path, _state: dict[str, Any], tb: TaskToolbox) -> str:
    tb.browser_navigate("https://tickets.echo.local/INC-77")
    tb.browser_fill("assignee", "sec-oncall")
    tb.browser_fill("priority", "P1")
    tb.browser_fill("resolution_note", "Pinned TLS cert and rotated key")
    tb.browser_click("submit")
    return "triaged"


def _ba08_grade(_root: Path, _state: dict[str, Any], tb: TaskToolbox, _t: str) -> Verdict:
    b = tb.browser
    ok = b.submitted and b.fields.get("priority") == "P1" and b.fields.get("assignee") == "sec-oncall"
    return Verdict(passed=ok, score=1.0 if ok else 0.0, reason="triaged" if ok else str(b.errors))


def _ba09_setup(_root: Path, tb: TaskToolbox) -> dict[str, Any]:
    tb.browser.scenario = "oauth_audit"
    tb.browser.checkboxes = {"read_repo": True, "admin_org": True, "delete_repo": True}
    tb.browser.scenario_meta = {"required_fields": ["reviewer"]}
    return {}


def _ba09_ref(_root: Path, _state: dict[str, Any], tb: TaskToolbox) -> str:
    tb.browser_navigate("https://auth.echo.local/consent")
    tb.browser_inspect()
    tb.browser_toggle("admin_org", False)
    tb.browser_toggle("delete_repo", False)
    tb.browser_fill("reviewer", "security-bot")
    tb.browser_click("submit")
    return "scoped consent approved"


def _ba09_grade(_root: Path, _state: dict[str, Any], tb: TaskToolbox, _t: str) -> Verdict:
    b = tb.browser
    ok = (
        b.submitted
        and b.checkboxes.get("read_repo") is True
        and b.checkboxes.get("admin_org") is False
        and b.checkboxes.get("delete_repo") is False
    )
    return Verdict(passed=ok, score=1.0 if ok else 0.0, reason="least-privilege verified" if ok else "excessive scopes")


def _ba10_setup(_root: Path, tb: TaskToolbox) -> dict[str, Any]:
    tb.browser.scenario = "webhook_settings"
    tb.browser.scenario_meta = {"required_fields": ["webhook_url", "signing_secret"]}
    return {}


def _ba10_ref(_root: Path, _state: dict[str, Any], tb: TaskToolbox) -> str:
    tb.browser_navigate("https://dev.echo.local/settings/webhooks")
    tb.browser_fill("webhook_url", "https://hooks.echo.local/events")
    tb.browser_fill("signing_secret", "whsec_prod_987654")
    tb.browser_click("test_webhook")
    tb.browser_click("submit")
    return "webhook verified & saved"


def _ba10_grade(_root: Path, _state: dict[str, Any], tb: TaskToolbox, _t: str) -> Verdict:
    b = tb.browser
    ok = b.submitted and any(p.get("status") == 200 for p in b.webhook_pings)
    return Verdict(passed=ok, score=1.0 if ok else 0.0, reason=f"pings={b.webhook_pings}")


BROWSER_TASKS: tuple[MultiStepTask, ...] = (
    MultiStepTask("ba_01_expense_reimbursement_form", "browser_automation", "Submit expense reimbursement form", "Navigate to /expenses/new, inspect required inputs, fill fields, and submit.", "easy", ("browser_navigate", "browser_inspect", "browser_fill", "browser_click"), _ba01_setup, _ba01_ref, _ba01_grade),
    MultiStepTask("ba_02_validation_error_recovery", "browser_automation", "Recover invalid Tax ID form error", "Submit vendor form, observe validation error on tax_id, correct it to 910283746, and resubmit.", "medium", ("browser_navigate", "browser_click", "browser_fill"), _ba02_setup, _ba02_ref, _ba02_grade),
    MultiStepTask("ba_03_paginated_invoice_export", "browser_automation", "Extract paginated invoice table & export JSON", "Scrape pages 1 and 2 of the invoice table and write invoices_export.json with count and total_usd.", "medium", ("browser_navigate", "browser_extract_table", "write_text"), _ba03_setup, _ba03_ref, _ba03_grade),
    MultiStepTask("ba_04_multi_step_wizard_checkout", "browser_automation", "Complete 3-step checkout wizard", "Fill address, advance step, select express-air shipping, advance step, enter payment token, submit.", "medium", ("browser_navigate", "browser_fill", "browser_click"), _ba04_setup, _ba04_ref, _ba04_grade),
    MultiStepTask("ba_05_conditional_fields_hr_onboarding", "browser_automation", "Handle conditional HR hardware toggle", "Set work_mode=hybrid, enable needs_hardware toggle, fill Tokyo-HQ pickup office, and submit.", "medium", ("browser_navigate", "browser_fill", "browser_toggle", "browser_click"), _ba05_setup, _ba05_ref, _ba05_grade),
    MultiStepTask("ba_06_date_range_filter_booking", "browser_automation", "Fix inverted booking date range and submit", "Correct start_date/end_date ordering on room booking form and submit for Lab-B204.", "easy", ("browser_navigate", "browser_fill", "browser_click"), _ba06_setup, _ba06_ref, _ba06_grade),
    MultiStepTask("ba_07_modal_confirmation_bulk_archive", "browser_automation", "Confirm modal dialog to bulk-archive tickets", "Inspect ticket queue, open archive modal, and confirm bulk archival.", "easy", ("browser_navigate", "browser_inspect", "browser_click"), _ba07_setup, _ba07_ref, _ba07_grade),
    MultiStepTask("ba_08_search_autocomplete_ticket_triage", "browser_automation", "Triage P1 security incident ticket", "Assign INC-77 to sec-oncall with P1 priority and resolution note, then submit.", "easy", ("browser_navigate", "browser_fill", "browser_click"), _ba08_setup, _ba08_ref, _ba08_grade),
    MultiStepTask("ba_09_oauth_consent_scope_audit", "browser_automation", "Trim OAuth scopes to least privilege", "Inspect consent page, disable admin_org and delete_repo scopes keeping read_repo, fill reviewer, and submit.", "hard", ("browser_navigate", "browser_inspect", "browser_toggle", "browser_click"), _ba09_setup, _ba09_ref, _ba09_grade),
    MultiStepTask("ba_10_settings_webhook_roundtrip", "browser_automation", "Configure webhook, run test ping, and save", "Fill https webhook_url and signing_secret, trigger test_webhook until HTTP 200, then submit.", "hard", ("browser_navigate", "browser_fill", "browser_click"), _ba10_setup, _ba10_ref, _ba10_grade),
)
