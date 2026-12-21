"""Isolated browser actions with independent readback and bounded recovery.

The skill gets one approved URL, a finite list of form operations and one
postcondition. It cannot attach to a live profile or dispatch shell/desktop
tools. Only transient observation errors may be retried after a click.
"""

from __future__ import annotations

import os
import sys
import tempfile
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from runtime.execution.misc.computer_evidence import form_steps
from runtime.safety.approval.cancellation import current_cancellation_token
from runtime.safety.auth.path_guard import check_path
from runtime.safety.auth.url_guard import check_url

from .browser_form_order import FormOrder
from .browser_launch import launch_chromium
from .browser_session_worker import install_context_ssrf_guard
from .computer_outcome import Outcome, bind_outcome
from .computer_use_schema import browser_task_schema
from .registry import Skill
from .testing import SkillExpect, SkillTestCase

_TARGET = {"selector", "label", "role", "name"}
_FIELDS = {"fill", "select"}
_MAX_STEPS = 8
_TEXT_FORMATS = {".csv", ".tsv", ".json", ".txt"}
_SAFE_ROLES = {
    "button",
    "link",
    "checkbox",
    "combobox",
    "option",
    "textbox",
    "searchbox",
    "radio",
    "menuitem",
    "switch",
    "tab",
    "status",
    "heading",
    "alert",
    "row",
}


class _Stop(Exception):
    def __init__(self, code: str, status: str = "error"):
        super().__init__(code)
        self.code = code
        self.status = status


def _origin(url: str) -> tuple[str, str | None, int]:
    parsed = urlsplit(url)
    if parsed.username is not None or parsed.password is not None or not parsed.hostname:
        raise _Stop("invalid_origin")
    return parsed.scheme, parsed.hostname, parsed.port or (443 if parsed.scheme == "https" else 80)


def _validate_target(spec: dict[str, Any]) -> None:
    if not ({"selector", "label", "role"} & spec.keys()):
        raise _Stop("target_required")
    for key in _TARGET & spec.keys():
        if not isinstance(spec[key], str) or not spec[key].strip() or len(spec[key]) > 500:
            raise _Stop("invalid_target")
    if ("role" in spec) != ("name" in spec) or (
        "role" in spec and (spec["role"] not in _SAFE_ROLES or "label" in spec)
    ):
        raise _Stop("invalid_semantic_target")


def _preflight(
    steps: list[dict[str, Any]], expected: dict[str, Any], timeout_ms: int, root: Path
) -> None:
    if type(timeout_ms) is not int or not 300 <= timeout_ms <= 15000:
        raise _Stop("invalid_timeout")
    if not isinstance(steps, list) or not 1 <= len(steps) <= _MAX_STEPS:
        raise _Stop("invalid_steps")
    for step in steps:
        if not isinstance(step, dict) or step.get("action") not in (
            "click",
            "fill",
            "select",
            "check",
            "set",
        ):
            raise _Stop("unsupported_action")
        _validate_target(step)
        fields = _TARGET | {"action"}
        if step["action"] == "set":
            fields = {"action", "label", "value"}
            value = step.get("value")
            if "label" not in step or (
                type(value) is not bool
                and (not isinstance(value, str) or not value.strip() or len(value) > 4096)
            ):
                raise _Stop("invalid_field_value")
        if step["action"] in _FIELDS:
            fields.add("text")
            value = step.get("text")
            if not isinstance(value, str) or not value or len(value) > 4096:
                raise _Stop("invalid_field_value")
        if set(step) - fields:
            raise _Stop("unexpected_step_field")
    if not isinstance(expected, dict):
        raise _Stop("postcondition_required")
    if expected.get("kind") == "file":
        name = expected.get("path")
        if (
            not isinstance(name, str)
            or not name
            or "/" in name
            or "\\" in name
            or Path(name).suffix.lower() not in _TEXT_FORMATS
            or steps[-1]["action"] != "click"
            or not root.is_dir()
        ):
            raise _Stop("invalid_download_contract")
        if not check_path(name, sandbox_dir=root).allow or (root / name).is_symlink():
            raise _Stop("download_path_blocked")
        if (root / name).exists():
            raise _Stop("output_already_exists")
        try:
            bind_outcome("", expected, root)
        except (ValueError, OSError, TypeError) as exc:
            raise _Stop("invalid_download_contract") from exc
        return
    if expected.get("kind") not in ("text", "value", "checked") or (
        set(expected) - _TARGET - {"kind", "equals"}
    ):
        raise _Stop("invalid_postcondition")
    _validate_target(expected)
    value = expected.get("equals")
    if expected["kind"] == "checked":
        if type(value) is not bool:
            raise _Stop("expected_boolean")
    elif not isinstance(value, str) or not value.strip() or len(value) > 4096:
        raise _Stop("expected_nonempty_text")


def _resolve(page: Any, spec: dict[str, Any]) -> tuple[Any | None, str]:
    """Always resolve against current DOM. Never select the first ambiguous hit."""
    css = page.locator("css=" + spec["selector"]) if "selector" in spec else None
    semantic = None
    if "label" in spec:
        semantic = page.get_by_label(spec["label"], exact=True)
        # A wrapping <label> may first contain an empty <select>. Its label
        # text changes as options arrive, even between count() and is_enabled().
        # Keep the exact accessible name live in the same locator throughout.
        if spec.get("action") in ("set", "select") or spec.get("kind") == "value":
            semantic = semantic.or_(page.get_by_role("combobox", name=spec["label"], exact=True))
    elif "role" in spec:
        semantic = page.get_by_role(spec["role"], name=spec["name"], exact=True)
    css_count = css.count() if css is not None else 0
    count = semantic.count() if semantic is not None else 0
    if css_count > 1 or count > 1:
        raise _Stop("ambiguous_target", "needs_user_takeover")
    if css is not None and css_count:
        if semantic is not None:
            # Keep both constraints live during Playwright's actionability wait.
            # A framework may reuse the same node for a different command.
            joint = css.and_(semantic)
            if not count or joint.count() != 1:
                raise _Stop("conflicting_targets", "needs_user_takeover")
            return joint, "selector"
        return css, "selector"
    if count:
        return semantic, "recovered_target" if css is not None else "semantic"
    return None, "not_found"


def _guard_field(target: Any, timeout: int) -> None:
    kind = (target.get_attribute("type", timeout=timeout) or "").lower()
    autofill = (target.get_attribute("autocomplete", timeout=timeout) or "").lower().split()
    if kind in {"password", "hidden", "file"} or any(
        part in {"current-password", "new-password", "one-time-code"} or part.startswith("cc-")
        for part in autofill
    ):
        raise _Stop("manual_input_required", "needs_user_takeover")


def _field_kind(page: Any, target: Any, value: str | bool) -> str:
    """Choose a native operation from the live target, never from guesswork."""
    _guard_field(target, 300)
    if type(value) is bool:
        if target.and_(page.locator('input[type="checkbox"]')).count() == 1:
            return "check"
    elif target.and_(page.locator("select:not([multiple])")).count() == 1:
        return "select"
    elif target.and_(page.locator("input,textarea")).count() == 1:
        kind = (target.get_attribute("type", timeout=300) or "text").lower()
        if kind in ("text", "email", "tel", "search", "url", "number", "date", "time"):
            return "fill"
    raise _Stop("unsupported_form_control", "needs_user_takeover")


def _matches_value(target: Any, kind: str, value: str | bool) -> bool:
    if kind == "check":
        return target.is_checked(timeout=300) == value
    if kind == "select":
        selected = target.locator("option:checked")
        if selected.count() != 1:
            return False
        label = (
            selected.get_attribute("label", timeout=300) or selected.text_content(timeout=300) or ""
        )
        return " ".join(label.split()) == value
    return target.input_value(timeout=300) == value


@dataclass
class _Task:
    page: Any
    url: str
    timeout_ms: int
    revoked: Callable[[], bool] | None
    started: float = field(default_factory=time.monotonic)
    executed: int = 0
    recovered: int = 0
    observations: int = 0
    dispatching: bool = False
    dialog: bool = False
    download_started: bool = False
    operations: list[str] = field(default_factory=list)
    fields: list[tuple[dict[str, Any], str]] = field(default_factory=list)
    clicks: list[Any] = field(default_factory=list)
    ordering: FormOrder | None = None

    def gate(self) -> None:
        try:
            cancelled = (self.revoked and self.revoked()) or (
                self.ordering and self.ordering.revoked()
            )
        except Exception:
            cancelled = True
        if cancelled:
            raise _Stop("permission_revoked", "cancelled")
        if time.monotonic() - self.started > 45:
            raise _Stop("time_budget_exhausted", "unverified")
        extras = [p for p in self.page.context.pages if p is not self.page]
        # Headless Edge exposes its downloads flyout as a Page with a briefly
        # empty URL. Only after the final click and only with no further input
        # allowed, wait for its identity. Never ignore a web popup or dialog.
        if self.download_started and len(extras) == 1:
            for _ in range(10):
                if extras[0].url or extras[0].is_closed():
                    break
                self.page.wait_for_timeout(25)
            extras = [
                p
                for p in self.page.context.pages
                if p is not self.page and p.url != "edge://downloads-hub/"
            ]
        if self.dialog or extras or self.page.is_closed():
            raise _Stop("dialog_or_new_tab", "needs_user_takeover")
        if _origin(self.page.url) != _origin(self.url):
            raise _Stop("page_origin_changed", "needs_user_takeover")

    def wait(self, seconds: float) -> bool:
        self.gate()
        self.page.wait_for_timeout(max(1, int(seconds * 1000)))
        self.gate()
        return True

    def observe(self, expected: dict[str, Any]) -> Outcome:
        self.gate()
        self.observations += 1
        target, _ = _resolve(self.page, expected)
        if target is None or not target.is_visible():
            return Outcome("dom", "target_not_visible")
        kind = expected["kind"]
        if kind == "text":
            value = target.inner_text(timeout=300).strip()
        else:
            _guard_field(target, 300)
            value = (
                target.is_checked(timeout=300)
                if kind == "checked"
                else target.input_value(timeout=300)
            )
        ok = value == expected["equals"]
        return Outcome("dom", "dom_verified" if ok else "state_mismatch", ok, {"property": kind})

    def target(self, step: dict[str, Any]) -> Any:
        deadline = time.monotonic() + self.timeout_ms / 1000
        while True:
            self.gate()
            target, source = _resolve(self.page, step)
            if target is not None and target.is_visible() and target.is_enabled(timeout=300):
                self.recovered += int(source == "recovered_target")
                return target
            if time.monotonic() >= deadline:
                raise _Stop("control_unavailable", "unverified")
            self.wait(0.05)

    def check_fields(self) -> None:
        """A later edit can clear an earlier field in a reactive form."""
        for position, (spec, operation) in enumerate(self.fields):
            self.gate()
            target, _ = _resolve(self.page, spec)
            if target is None or not target.is_visible() or not target.is_enabled(timeout=300):
                raise _Stop("form_changed_before_submit", "verification_failed")
            if self.ordering:
                self.ordering.bound(target, label=spec["label"])
            if spec["action"] == "set":
                valid = _field_kind(self.page, target, spec["value"]) == operation and (
                    _matches_value(target, operation, spec["value"])
                )
            elif operation == "check":
                valid = target.is_checked(timeout=300)
            else:
                # Explicit select steps specify option values, not visible names.
                _guard_field(target, 300)
                valid = target.input_value(timeout=300) == spec["text"]
            if not valid:
                if self.ordering:
                    self.ordering.changed_at = position
                raise _Stop("form_changed_before_submit", "verification_failed")

    def wait_option(self, target: Any, label: str) -> None:
        deadline = time.monotonic() + self.timeout_ms / 1000
        while True:
            self.gate()
            option = target.get_by_role("option", name=label, exact=True)
            count = option.count()
            if count > 1:
                raise _Stop("ambiguous_target", "needs_user_takeover")
            if count == 1 and option.is_enabled(timeout=300):
                return
            if time.monotonic() >= deadline:
                raise _Stop("option_unavailable", "unverified")
            self.wait(0.04)

    def act(
        self,
        step: dict[str, Any],
        *,
        final_download: bool = False,
        confirmation: dict[str, Any] | None = None,
    ) -> None:
        if self.download_started:
            raise _Stop("download_already_started")
        target = self.target(step)
        kind = step["action"]
        setting = kind == "set"
        if setting:
            kind = _field_kind(self.page, target, step["value"])
            if kind == "select":
                self.wait_option(target, step["value"])
        elif kind in _FIELDS:
            _guard_field(target, 300)
        if kind == "click":
            if any(prior.and_(target).count() for prior in self.clicks):
                raise _Stop("repeat_click_blocked", "unverified")
            # Ask Playwright to wait for overlays and animation without sending
            # input. Recheck all pending fields *after* that wait.
            target.click(trial=True, timeout=self.timeout_ms)
            self.check_fields()
            if confirmation is not None and self.observe(confirmation).verified:
                raise _Stop("preexisting_state", "unverified")
        dispatch = target
        if self.ordering:
            if setting and _field_kind(self.page, target, step["value"]) != kind:
                raise _Stop("form_changed_during_planning", "needs_user_takeover")
            self.ordering.bound(target, button=kind == "click", label=step.get("label", ""))
            dispatch = self.ordering.pins[step["label"]] if setting else self.ordering.submitter
        self.gate()
        self.dispatching = True
        if kind == "click":
            dispatch.click(timeout=min(self.timeout_ms, 550))
            self.clicks.append(target)
            self.fields.clear()
        elif kind == "check":
            dispatch.set_checked(step["value"] if setting else True, timeout=self.timeout_ms)
        elif kind == "fill":
            dispatch.fill(step["value"] if setting else step["text"], timeout=self.timeout_ms)
        elif setting:
            dispatch.select_option(label=step["value"], timeout=self.timeout_ms)
        else:
            target.select_option(value=step["text"], timeout=self.timeout_ms)
        self.dispatching = False
        self.executed += 1
        self.operations.append(kind)
        self.download_started = final_download
        self.gate()
        if setting:
            if not _matches_value(target, kind, step["value"]):
                raise _Stop("field_readback_failed", "verification_failed")
            self.fields.append((step, kind))
            return
        if kind in _FIELDS and target.input_value(timeout=500) != step["text"]:
            raise _Stop("field_readback_failed", "verification_failed")
        if kind == "check" and not target.is_checked(timeout=500):
            raise _Stop("checkbox_readback_failed", "verification_failed")
        if kind in _FIELDS or kind == "check":
            self.fields.append((step, kind))

    def download(self, last: dict[str, Any], expected: dict[str, Any], root: Path) -> Outcome:
        root = root.resolve(strict=True)
        name = expected["path"]
        path = root / name
        # Validate the actual browser download in a private staging directory
        # before atomically creating a new result. Never replace existing work.
        with tempfile.TemporaryDirectory(prefix=".echo-download-", dir=root) as td:
            staged = Path(td) / name
            probe = bind_outcome("", expected, Path(td))
            if probe is None:
                raise _Stop("invalid_download_contract")
            with self.page.expect_download(timeout=self.timeout_ms) as event:
                self.act(last, final_download=True)
            self.gate()
            download = event.value
            if Path(download.suggested_filename).suffix.lower() != path.suffix.lower():
                raise _Stop("unexpected_download_type", "verification_failed")
            download.save_as(staged)
            self.gate()
            proof = probe.check(wait=self.wait, cancelled=lambda: False, timeout_ms=self.timeout_ms)
            if not proof.verified:
                return proof
            self.gate()
            verdict = check_path(path, sandbox_dir=root)
            if not verdict.allow or not verdict.resolved or Path(verdict.resolved) != path:
                raise _Stop("download_path_blocked")
            try:
                os.link(staged, path)
            except FileExistsError as exc:
                raise _Stop("output_already_exists") from exc
        return proof

    def verify_dom(self, expected: dict[str, Any]) -> Outcome:
        # Observe twice to reject one-frame spinners or stale success toasts.
        deadline = time.monotonic() + self.timeout_ms / 1000
        matched = False
        while True:
            observed = self.observe(expected)
            if observed.verified and matched:
                return observed
            matched = observed.verified
            if time.monotonic() >= deadline:
                return Outcome("dom", "state_unstable") if matched else observed
            self.wait(0.06)

    def run(
        self,
        steps: list[dict[str, Any]],
        expected: dict[str, Any],
        root: Path,
        *,
        navigate: bool = False,
    ) -> dict[str, Any]:
        def dismiss(dialog: Any) -> None:
            self.dialog = True
            dialog.dismiss()

        self.page.on("dialog", dismiss)
        proof = Outcome("none", "not_checked")
        try:
            if navigate:
                response = self.page.goto(
                    self.url, wait_until="domcontentloaded", timeout=self.timeout_ms
                )
                if response is None or not response.ok:
                    raise _Stop("navigation_failed")
            self.gate()
            for spec in [*steps, expected]:
                if "selector" in spec:
                    # Parse all selectors before the first mutation.
                    self.page.locator("css=" + spec["selector"]).count()
            downloading = expected["kind"] == "file"
            if not downloading and self.observe(expected).verified:
                raise _Stop("preexisting_state", "unverified")
            if self.ordering is not None:
                self.ordering.fill(self, steps)
            else:
                for step in steps[:-1]:
                    self.act(step)
            if downloading:
                proof = self.download(steps[-1], expected, root)
            else:
                self.act(steps[-1], confirmation=expected)
                proof = self.verify_dom(expected)
            self.gate()
            status = "success" if proof.verified else "verification_failed"
            code = proof.code
        except _Stop as exc:
            status, code = exc.status, exc.code
        except Exception as exc:
            # A page timeout may occur after the site received the input.
            # Report uncertainty without disclosing a field value or retrying.
            status = "needs_user_takeover" if self.dispatching or self.executed else "error"
            code = "effect_uncertain" if status == "needs_user_takeover" else type(exc).__name__
        finally:
            self.page.remove_listener("dialog", dismiss)
        return {
            "ok": status == "success",
            "status": status,
            **({"error": code} if status != "success" else {}),
            "reason": "" if status == "success" else code,
            "verification": proof.as_dict(),
            "track": "isolated_playwright",
            "executed": self.executed,
            "operations": self.operations,
            **(self.ordering.summary() if self.ordering else {}),
            "recovered_targets": self.recovered,
            "observations": self.observations,
            "duration_ms": round((time.monotonic() - self.started) * 1000),
        }


def _launch(engine: Any) -> Any:
    try:
        return launch_chromium(engine, headless=True)
    except Exception as exc:
        if sys.platform != "win32" or "executable doesn't exist" not in str(exc).lower():
            raise
        # A temporary Playwright profile, never the user's Edge profile.
        return engine.launch(channel="msedge", headless=True)


def _execute(
    url: str,
    steps: list[dict[str, Any]],
    expected: dict[str, Any],
    root: Path,
    timeout_ms: int,
    revoked: Callable[[], bool] | None,
    *,
    ordering: FormOrder | None = None,
) -> dict[str, Any]:
    from playwright.sync_api import sync_playwright

    _preflight(steps, expected, timeout_ms, root)
    if revoked and revoked():
        raise _Stop("permission_revoked", "cancelled")
    if not check_url(url).allow:
        raise _Stop("url_blocked")
    _origin(url)
    with (
        sync_playwright() as pw,
        _launch(pw.chromium) as browser,
        browser.new_context(
            accept_downloads=expected["kind"] == "file", service_workers="block"
        ) as context,
    ):
        install_context_ssrf_guard(context)
        page = context.new_page()
        if revoked and revoked():
            raise _Stop("permission_revoked", "cancelled")
        page.set_default_timeout(timeout_ms)
        return _Task(page, url, timeout_ms, revoked, ordering=ordering).run(
            steps, expected, root, navigate=True
        )


def make_verified_browser_skill(
    revoked: Callable[[], bool] | None = None, *, form_planner: Callable[[], Any] | None = None
) -> Skill:
    def handler(
        url: str = "",
        steps: list[dict[str, Any]] | None = None,
        expected: dict[str, Any] | None = None,
        *,
        form: dict[str, Any] | None = None,
        timeout_ms: int = 4000,
        sandbox_dir: str | None = None,
    ) -> dict[str, Any]:
        started = time.monotonic()
        token = current_cancellation_token()

        def cancelled() -> bool:
            return token.is_cancelled or bool(revoked and revoked())

        try:
            if not url or not isinstance(url, str):
                raise _Stop("missing_url")
            from runtime.execution.misc.form_request import (
                form_declared,
                form_request,
                matches_form,
            )

            from .research_intent import host_task

            # The programmatic API takes its contract from the trusted caller.
            # A live linked-form task cannot be downgraded to raw browser steps.
            task = host_task()
            if task is not None:
                original = task.authorization_intent or task.goal
                if form_declared(original) or (
                    isinstance(form, dict) and form.get("order") == "adaptive"
                ):
                    approved = form_request(original)
                    if (
                        not approved
                        or steps is not None
                        or not matches_form(
                            approved, {"url": url, "form": form, "expected": expected}
                        )
                    ):
                        raise _Stop("form_request_mismatch", "needs_user_takeover")
            if form is not None:
                if steps is not None:
                    raise _Stop("choose_form_or_steps")
                if not isinstance(expected, dict) or expected.get("kind") not in ("text", "file"):
                    raise _Stop("submit_requires_receipt")
                try:
                    steps = form_steps(form)
                except ValueError as exc:
                    raise _Stop(str(exc)) from exc
            root = Path(sandbox_dir or ".").resolve()
            if form is not None and form.get("order") == "adaptive":
                if not form_planner:
                    raise _Stop("form_planner_unavailable", "needs_user_takeover")
                if cancelled():
                    raise _Stop("permission_revoked", "cancelled")
                ordering = FormOrder(form_planner)
                result = _execute(
                    url, steps or [], expected or {}, root, timeout_ms, cancelled, ordering=ordering
                )
            else:
                result = _execute(url, steps or [], expected or {}, root, timeout_ms, cancelled)
        except _Stop as exc:
            result = {"ok": False, "error": exc.code, "status": exc.status}
        except Exception as exc:
            result = {"ok": False, "error": type(exc).__name__, "status": "error"}
        result["duration_ms"] = round((time.monotonic() - started) * 1000)
        return result

    return Skill(
        name="browser_verified_task",
        input_schema=browser_task_schema(),
        description=(
            "Perform 1-8 approved actions at a public url in a fresh headless browser. No signed-in "
            "profile. Never for passwords, payments or current tabs. For a form use form="
            '{"fields":{"City":"Shanghai","Region":"East","Include totals":true},"submit":"Save"} '
            "with exact labels, visible option text or checkbox booleans and a text or file receipt. "
            "Rechecks fields before submit. For interdependent fields set form.order='adaptive' "
            "to choose among the approved labels in one native form as they become ready. "
            "Keep steps in order when the user specifies a sequence. Alternatively provide steps such as "
            '[{"action":"fill","label":"City","text":"Shanghai"},{"action":"click","role":"button",'
            '"name":"Search"}]. Also supports select by value and check. Targets accept CSS selector '
            'and/or exact label or role + name. Require a new expected state, e.g. {"kind":"text",'
            '"selector":"#status","equals":"Saved"} (also value or checked), or {"kind":"file",'
            '"path":"report.csv","columns":["id"]} for a new CSV/TSV/JSON/TXT download. '
            "Never repeat an uncertain action."
        ),
        handler=handler,
        affinity=["web", "browser", "interact", "dangerous"],
        cost_profile="high",
        trusted_source="skill://public/browser_verified_task",
        tests=[
            SkillTestCase(
                name="missing_url",
                tier="golden",
                args={},
                expect=SkillExpect(schema_keys=["error"]),
            )
        ],
    )
