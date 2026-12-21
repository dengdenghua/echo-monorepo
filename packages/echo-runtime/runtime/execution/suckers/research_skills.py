"""Plugin-owned entry points for model-planned public research and Windows handoff."""

from __future__ import annotations

import inspect
import secrets
import threading
import time
from collections.abc import Callable, Iterator
from contextlib import AbstractContextManager, ExitStack, contextmanager
from contextvars import ContextVar
from pathlib import Path
from typing import Any

from runtime.execution.misc.desktop_intent import reading_reply, table_reply, table_source
from runtime.execution.misc.guide_intent import selection_title
from runtime.execution.misc.metric_intent import (
    RankComparison,
    section_choices,
    section_name,
)
from runtime.execution.misc.paired_shortlist import PairPreference, PairQuestion, comparison_request
from runtime.execution.misc.report_review_intent import (
    confirmation_code,
    preview_code,
    report_confirmation,
    restart_requested,
    split_hold,
    unresolved_hold,
)
from runtime.platform.process.scope import resolve_execution_scope
from runtime.platform.process.session import current_session
from runtime.safety.approval.cancellation import current_cancellation_token

from .browser_research import ResearchState, navigate, normalized_entry, public_page, start_url
from .browser_research_model import ResearchPlanner
from .registry import Skill
from .research_contract import (
    Finding,
    ReadingDecision,
    ResearchStop,
    RunLog,
    TableDecision,
    fingerprint,
    index_digest,
    record_index,
    validate_findings,
)
from .research_delivery import PreviewRevision, ReportPreview
from .research_intent import checkpoint_instruction, collection_goal, comparison_entries, host_task
from .testing import SkillExpect, SkillTestCase

_Begin = Callable[[], Callable[[], bool]]
_MAX_SAVED = 12
_TTL = 1800.0


def _completed(state: ResearchState) -> tuple[int, int]:
    # Read the leaf states directly. A cancel can arrive immediately after
    # collect, before navigate returns control to the comparison.
    if state.plan and state.plan.guide_numbers:
        # Several facts may share a page. Checked detours also need replaying.
        return len(state.sections), len(state.reading_indexes)
    parts = state.sides or (state,)
    return (
        sum(len(s.sections) for s in parts),
        sum(len(group) for s in parts for group in s.proofs)
        + sum(len(s.profile_names) for s in parts)
        + (len(state.detail.proofs) if state.detail else 0),
    )


def _read_public(
    home: str,
    goal: str,
    planner: ResearchPlanner,
    state: ResearchState,
    log: RunLog,
    *,
    resuming: bool,
) -> list[Finding]:
    """Reconnect once only if the original entry broke before any response."""
    try:
        with public_page(home, log) as page:
            if getattr(page, "_echo_public_context", False):
                page._echo_check_reload = True
            findings = navigate(page, home, goal, planner, state, log)
        reloads = getattr(page, "_echo_reload_count", 0)
        fixed = getattr(page, "_echo_fixed_header", None)
        if reloads or fixed:
            from .browser_research import confirm_entry_reload

            if fixed:
                confirm_entry_reload(
                    home, state, log, reloads, page._echo_requests_used, fixed_header=fixed
                )
            else:
                confirm_entry_reload(home, state, log, reloads, page._echo_requests_used)
        if log.entry_reload_pending:
            raise ResearchStop("checkpoint_source_changed", "needs_user_takeover")
        return findings
    except ResearchStop as exc:
        if (
            exc.code != "source_connection_interrupted"
            or not resuming
            or not state.sections
            or not state.plan
            or state.sides
            or any(
                e["action"] in {"visit", "canonical_entry", "reconnect_entry"} for e in log.events
            )
            or log.elapsed + 38000 >= log.budget * 1000
        ):
            raise
    log.gate()
    log.add("reconnect_entry")
    with public_page(home, log, reconnect=True) as page:
        log.gate()
        return navigate(page, home, goal, planner, state, log)


_PINNED_CHECKPOINT: ContextVar[str] = ContextVar("pinned_research_checkpoint", default="")


@contextmanager
def pin_checkpoint(stamp: str) -> Iterator[None]:
    """Carry a host-only fingerprint to the atomic one-use consumption."""
    token = _PINNED_CHECKPOINT.set(stamp)
    try:
        yield
    finally:
        _PINNED_CHECKPOINT.reset(token)


class ResearchCheckpoints:
    """Opaque, one-use handles. Never accept page content or storage paths from a resume request."""

    def __init__(self) -> None:
        self._saved: dict[str, tuple[float, str, ResearchState]] = {}
        self._pending: dict[str, tuple[float, tuple[ReadingDecision | TableDecision, ...]]] = {}
        # Reserve the consumed slot while a resume is running. Store no
        # files, approvals or handles here. The owner drops its reservation
        # on every exit, including exceptions.
        self._resuming: dict[object, str] = {}
        self._lock = threading.Lock()

    def _purge(self) -> None:
        now = time.monotonic()
        for k in [key for key, (deadline, _, _) in self._saved.items() if now >= deadline]:
            del self._saved[k]
        for k in [key for key, (deadline, _) in self._pending.items() if now >= deadline]:
            del self._pending[k]

    def clear_question(self, scope: str) -> None:
        with self._lock:
            self._pending.pop(scope, None)

    def offer(self, scope: str, log: RunLog) -> bool:
        """Keep one bounded set of visible choices. Store no page or URL."""
        session = current_session()
        if (
            not session
            or not session.actor
            or not (session.thread_id or session.conversation_id)
            or not scope
            or not 0 <= log.reading_index < 6
            or not log.reading_catalogue
            or not 2 <= len(log.reading_choices) <= 4
            or not section_choices(log.reading_choices, len(log.reading_choices))
            or not all(selection_title(label) for label in log.reading_choices)
            or not log.events
            or log.events[-1].get("action") != "ambiguous_entries"
            or log.events[-1].get("entries") != len(log.reading_choices)
            or log.revoked()
        ):
            return False
        pending = tuple(
            ReadingDecision(log.reading_index, label, log.reading_catalogue)
            for label in log.reading_choices
        )
        return self._remember(scope, pending)

    def offer_table(self, scope: str, log: RunLog, *, pair: ResearchState | None = None) -> bool:
        session = current_session()
        labels = log.table_options
        if (
            not session
            or not session.actor
            or not (session.thread_id or session.conversation_id)
            or not scope
            or not log.table_catalogue
            or not 1 <= len(labels) <= 5
            or not all(section_name(v) for v in labels)
            or len(set(v.casefold() for v in labels)) != len(labels)
            or log.revoked()
        ):
            return False
        source = log.table_source
        prior = None
        first_digest = ""
        if pair is not None:
            if source not in ("A", "B") or len(pair.sides) != 2:
                return False
            if source == "B":
                from .office_recovery import source_fingerprint

                a = pair.sides[0]
                if not a.plan or not a.sections or not a.proofs:
                    return False
                prior = a.table_choice
                first_digest = source_fingerprint(a)
            if pair.table_choice and (source != "B" or prior != pair.table_choice):
                return False
        elif source:
            return False
        return self._remember(
            scope,
            tuple(
                TableDecision(
                    name,
                    log.table_catalogue,
                    source,
                    prior,
                    first_digest,
                    log.table_intent_digest,
                    log.table_route,
                )
                for name in labels
            ),
        )

    def _remember(self, scope: str, pending: tuple[ReadingDecision | TableDecision, ...]) -> bool:
        with self._lock:
            self._purge()
            if scope in self._resuming.values() or any(
                owner == scope for _, owner, _ in self._saved.values()
            ):
                return False
            if scope in self._pending:
                if self._pending[scope][1] != pending:
                    del self._pending[scope]
                    return False
            elif len(self._pending) >= _MAX_SAVED:
                del self._pending[next(iter(self._pending))]
            self._pending[scope] = (time.monotonic() + _TTL, pending)
            return True

    def resolve(
        self, scope: str, selected: str, *, consume: bool, table: bool = False, source: str = ""
    ) -> ReadingDecision | TableDecision | None:
        session = current_session()
        if not session or not session.actor or not (session.thread_id or session.conversation_id):
            return None
        with self._lock:
            self._purge()
            entry = self._pending.get(scope)
            if not entry:
                return None
            matches = [
                d
                for d in entry[1]
                if isinstance(d, TableDecision) == table
                and (not isinstance(d, TableDecision) or d.source == source)
                and d.label.casefold() == selected.casefold()
            ]
            if len(matches) != 1:
                return None
            if consume:
                del self._pending[scope]
            return matches[0]

    def _review_base(self, scope: str) -> str | None:
        # Under the same lock as take(). A repeat is a fresh instruction.
        # It can never replace interrupted Office work or an ambiguous job.
        if scope in self._pending or scope in self._resuming.values():
            return None
        keys = [k for k, (_, owner, _) in self._saved.items() if owner == scope]
        if not keys:
            return ""
        if len(keys) != 1:
            return None
        old = self._saved[keys[0]][2]
        if not old.report_preview or old.preview_approved or not old.office.empty:
            return None
        return self._stamp(scope, keys[0])

    def _discardable(self) -> str:
        # Unapproved previews also carry a visible, time-limited promise.
        # Never evict a preview, an approval, or a verified Office prefix.
        return next(
            (
                key
                for key, (_, _, s) in self._saved.items()
                if s.report_preview is None and not s.preview_approved and s.office.empty
            ),
            "",
        )

    def _full(self) -> bool:
        return len(self._saved) + len(self._resuming) >= _MAX_SAVED

    def release(self, reservation: object) -> None:
        with self._lock:
            self._resuming.pop(reservation, None)

    def begin_review(self, scope: str) -> str:
        """Remember which preview (if any) was waiting before the new read."""
        with self._lock:
            self._purge()
            base = self._review_base(scope)
            if base is None:
                raise ResearchStop("checkpoint_missing_or_mismatch", "needs_user_takeover")
            if not base and self._full() and not self._discardable():
                raise ResearchStop("checkpoint_slots_full", "needs_user_takeover")
            return base

    def put(
        self,
        scope: str,
        state: ResearchState,
        *,
        base: str | None = None,
        reservation: object | None = None,
    ) -> str | None:
        with self._lock:
            self._purge()
            active = self._resuming.get(reservation) if reservation is not None else None
            if (active is not None and active != scope) or (
                active is None and scope in self._resuming.values()
            ):
                return ""
            if base is not None:
                # Compare before replacing. A slower refresh must never
                # displace a newer preview or resurrect a consumed handle.
                if self._review_base(scope) != base:
                    return ""
                if base:
                    if (
                        not state.report_preview
                        or state.preview_shown
                        or state.preview_approved
                        or state.preview_code
                        or not state.office.empty
                        or state.preview_revision
                    ):
                        return ""
                    older = next(k for k, (_, owner, _) in self._saved.items() if owner == scope)
                    prior = self._saved[older][2]
                    same_route = (
                        prior.preview_shown
                        and prior.preview_code
                        and prior.directory == state.directory
                        and prior.table_tab == state.table_tab
                        and prior.table_choice == state.table_choice
                    )
                    state.preview_revision = PreviewRevision.repeat(
                        prior.report_preview if same_route else None, state.report_preview
                    )
                    del self._saved[older]
            if active is not None and reservation is not None:
                del self._resuming[reservation]
            if self._full():
                if not (victim := self._discardable()):
                    return None
                del self._saved[victim]
            key = secrets.token_hex(16)
            self._saved[key] = (time.monotonic() + _TTL, scope, state)
            return key

    def progress(self, scope: str) -> tuple[int, int] | None:
        """Non-consuming hint, only when a unique matching state can be resumed."""
        with self._lock:
            self._purge()
            states = [s for _, owner, s in self._saved.values() if owner == scope]
            if scope in self._pending or len(states) != 1:
                return None
            state = states[0]
            groups, pages = _completed(state)
            # A profile is a separate read, not a page of a paginated table.
            # Only A has this extra scope. Account for completed checks only.
            profiles = 0
            if state.profile_names or any(s.profile_names for s in state.sides[1:]):
                return None
            if len(state.sides) == 2 and state.sides[0].profile_names:
                from .research_profiles import MAX_PROFILES

                left = state.sides[0]
                profiles = len(left.profile_names)
                if (
                    not left.plan
                    or len(left.sections) != 1
                    or not profiles
                    <= len(left.profile_links)
                    == left.plan.per_topic
                    <= MAX_PROFILES
                ):
                    return None
            if state.detail:
                if (
                    len(state.sides) != 1
                    or not state.sides[0].plan
                    or groups != 1
                    or not state.detail.valid(state.sides[0].plan.per_topic)
                ):
                    return None
                profiles = len(state.detail.proofs)
            if state.plan and state.plan.guide_numbers:
                from .research_numbers import MAX_VISITS

                if not (
                    1 <= groups <= 4
                    and groups == len(state.proofs)
                    and 1 <= pages <= MAX_VISITS
                    and not profiles
                    and not state.sides
                ):
                    return None
                return groups, pages
            if not 1 <= groups <= 6 or not groups <= pages - profiles <= groups * 3:
                return None
            return groups, pages

    def _stamp(self, scope: str, key: str) -> str:
        # Called under _lock. The random handle changes on every save,
        # even if the pages, principal, destination and row counts match.
        state = self._saved[key][2]
        return fingerprint(
            [scope, key, state.preview_shown, state.preview_approved, state.preview_code]
        )

    def stamp(self, scope: str) -> str:
        with self._lock:
            self._purge()
            matches = [k for k, (_, owner, _) in self._saved.items() if owner == scope]
            if scope in self._pending or len(matches) != 1:
                return ""
            return self._stamp(scope, matches[0])

    def show_report(
        self, scope: str, key: str, render: Callable[[ReportPreview, PreviewRevision | None], str]
    ) -> str:
        """Expose only this live run's verified rows, without consuming its handle."""
        with self._lock:
            self._purge()
            matches = [k for k, (_, owner, _) in self._saved.items() if owner == scope]
            if scope in self._pending or matches != [key]:
                return ""
            state = self._saved[key][2]
            snapshot = state.report_preview
            if not snapshot or state.preview_shown or state.preview_approved:
                return ""
            snapshot.check()
            text = render(snapshot, state.preview_revision)
            if not text or len(text) > 24000:
                return ""
            code = preview_code(key, text)
            if not code:
                return ""
            # A stale button can never approve a newer (even identical) preview.
            state.preview_code = code
            state.preview_shown = True
            label = "核对码" if text.startswith("已核对 ") else "Review ID"
            return f"{text} {label} `{code}`"

    def take(self, scope: str, key: str, *, reservation: object | None = None) -> ResearchState:
        with self._lock:
            self._purge()
            if scope in self._resuming.values() or reservation in self._resuming:
                raise ResearchStop("checkpoint_missing_or_mismatch", "error")
            if scope in self._pending:
                if isinstance(self._pending[scope][1][0], TableDecision):
                    raise ResearchStop("table_selection_required", "needs_user_takeover")
                raise ResearchStop("reading_selection_required", "needs_user_takeover")
            by_session = key == "last"
            if by_session:
                session = current_session()
                if (
                    not session
                    or not session.actor
                    or not (session.thread_id or session.conversation_id)
                ):
                    raise ResearchStop("checkpoint_missing_or_mismatch", "error")
                # Recheck under the same lock used to consume the handle.
                # A second cancellation may have arrived since the preview.
                matches = [k for k, (_, owner, _) in self._saved.items() if owner == scope]
                if len(matches) != 1:
                    raise ResearchStop("checkpoint_missing_or_mismatch", "error")
                key = matches[0]
            if not isinstance(key, str) or key not in self._saved or self._saved[key][1] != scope:
                raise ResearchStop("checkpoint_missing_or_mismatch", "error")
            pinned = _PINNED_CHECKPOINT.get()
            if pinned and (
                not by_session or not secrets.compare_digest(pinned, self._stamp(scope, key))
            ):
                raise ResearchStop("checkpoint_missing_or_mismatch", "error")
            state = self._saved[key][2]
            task = host_task()
            intent = (task.authorization_intent or task.goal) if task else ""
            confirm = report_confirmation(intent)
            code = confirmation_code(intent)
            waiting = state.report_preview is not None and not state.preview_approved
            if confirm and (
                not waiting
                or not state.preview_shown
                or not by_session
                or (state.preview_revision is not None and not code)
                or (code and not secrets.compare_digest(code, state.preview_code))
            ):
                raise ResearchStop("report_preview_missing", "needs_user_takeover")
            if waiting:
                if not confirm:
                    # Generic continuation is insufficient. Do not claim the
                    # checkpoint or refresh its expiry while asking again.
                    reason = (
                        "report_confirmation_required"
                        if state.preview_shown
                        else "report_preview_missing"
                    )
                    raise ResearchStop(reason, "needs_user_takeover")
                state.preview_approved = True
            if reservation is not None:
                self._resuming[reservation] = scope
            return self._saved.pop(key)[2]


def _scope_key(
    home: str,
    goal: str,
    target: Path | None,
    engine: str,
    slides: bool,
    planner: ResearchPlanner,
    *,
    review: bool = False,
    compare_url: str = "",
    local_files: bool = False,
) -> str:
    task = host_task()
    session = current_session()
    if local_files and (
        not task
        or not session
        or not session.actor
        or not (session.thread_id or session.conversation_id)
        or not target
        or not restart_requested(split_hold(goal)[1])
    ):
        raise ResearchStop("local_recovery_unavailable", "needs_user_takeover")
    return fingerprint(
        [
            home,
            compare_url,
            checkpoint_instruction(goal) if task is not None else goal,
            str(target),
            engine,
            slides,
            review,
            planner.model,
            planner.system_provider,
            "verified-files-v1" if local_files else id(planner.router),
            task.tenant_id if task else None,
            task.actor_id if task else None,
            task.thread_id if task else None,
            session.actor if session else None,
            (session.thread_id or session.conversation_id) if session else None,
        ]
    )


def _check_browser_access() -> None:
    # Browser policy is part of the execution scope, separate from the
    # command sandbox. A ceiling may remove it between a stop and a resume.
    session = current_session()
    if session is not None:
        scope = resolve_execution_scope(session)
        if "deny" in (scope.network_policy, scope.browser_policy) or scope.mode == "plan":
            raise ResearchStop("research_access_denied", "needs_user_takeover")


def _interpret_pair(
    question: PairQuestion, state: ResearchState, planner: ResearchPlanner, log: RunLog
) -> PairPreference:
    """The two browsers cannot reinterpret the user's object independently."""
    from .research_shortlist import identify_preference

    if state.plan:
        pair = question.recover(state.plan.comparison_basis)
        if not pair:
            raise ResearchStop("checkpoint_source_changed", "needs_user_takeover")
    else:
        choice = identify_preference(question.question, planner, log)
        try:
            pair = question.bind(choice)
        except ValueError as error:
            raise ResearchStop("shortlist_criterion_unclear", "needs_user_takeover") from error
    log.table_intent_digest = fingerprint(question.statement(pair.preference))
    if state.table_choice and state.table_choice.intent_digest != log.table_intent_digest:
        raise ResearchStop("checkpoint_source_changed", "needs_user_takeover")
    return pair


def _can_reconnect_side(log: RunLog, start: int, progress: bool) -> bool:
    """A single new transport for a lost entry after verifiable progress."""
    events = log.events[start:]
    return (
        progress
        and log.elapsed + 38000 < log.budget * 1000
        and not any(e["action"] == "reconnect_entry" for e in log.events)
        and not any(
            e["action"]
            in {
                "visit",
                "canonical_entry",
                "document_http_error",
                "retry_gateway",
                "recheck_directory_link",
                "collect",
                "expand_directory",
            }
            for e in events
        )
        and len([e for e in events if e["action"] == "retry_document"]) == 1
        and len(
            [
                e
                for e in events
                if e["action"] == "document_transport_lost" and e.get("attempts") == 2
            ]
        )
        == 1
    )


def _rank_both(
    homes: tuple[str, str],
    comparison: RankComparison | PairPreference,
    planner: ResearchPlanner,
    state: ResearchState,
    log: RunLog,
    *,
    open_page: Callable[[str, RunLog], AbstractContextManager[Any]] | None = None,
) -> list[Finding]:
    from .research_comparison import RankedPage, compare, in_site, matches_page, overlap
    from .research_profiles import resolve

    if not state.sides:
        state.sides = (ResearchState(), ResearchState())
    elif not state.plan:
        # An interrupt can land after choosing a column on B but before
        # collecting its first verified row. Replan that page from a fresh
        # catalogue. Never drop a page proof or a committed comparison.
        state.sides = tuple(
            part if part.sections or part.proofs else ResearchState() for part in state.sides
        )
    from .research_table_choice import narrow_pair, paired_decisions

    decisions = paired_decisions(state.table_choice)
    if state.table_choice and not isinstance(comparison, PairPreference):
        raise ResearchStop("table_selection_required", "needs_user_takeover")
    lookup = isinstance(comparison, PairPreference) and comparison.peer_lookup
    discover = isinstance(comparison, PairPreference) and comparison.preference.site
    if any(d and (d.site_route is not None) != discover for d in decisions):
        raise ResearchStop("table_selection_required", "needs_user_takeover")
    tables: list[tuple[tuple[str, str], ...]] = []
    ranked: list[RankedPage] = []
    duplicates: set[str] = set()
    log.comparison_duplicates = duplicates
    for i, (home, part) in enumerate(zip(homes, state.sides, strict=True)):
        log.gate()
        _check_browser_access()
        log.add("compare_source", page=i + 1)
        part.steps = 0
        # Every option belongs to a specific, host-bound URL. A list
        # from A can never be offered as a menu for B.
        log.table_source = "AB"[i]
        log.table_sections = []
        log.possible_sections = []
        log.table_options = []
        log.table_catalogue = ""
        log.table_route = None
        part.table_choice = decisions[i]
        # Close the first isolated context before opening the second. The
        # second planner never sees the other site's text or a URL from it.
        start = len(log.events)
        can_resume = bool(ranked or (part.plan and part.sections))
        with ExitStack() as stack:
            page = stack.enter_context((open_page or public_page)(home, log))
            task = (
                comparison.on(i).statement()
                if isinstance(comparison, PairPreference)
                else comparison.query
            )
            log.peer_table = () if lookup else None
            try:
                try:
                    rows = navigate(page, home, task, planner, part, log)
                except ResearchStop as exc:
                    if (
                        open_page is not None
                        or exc.code != "source_connection_interrupted"
                        or not _can_reconnect_side(log, start, can_resume)
                    ):
                        raise
                    # No response or page decision has occurred on this side.
                    # Close the dead browser before attempting the exact same
                    # original public GET. Never combine rows from two pages.
                    stack.close()
                    log.gate()
                    _check_browser_access()
                    log.add("reconnect_entry", page=i + 1)
                    page = stack.enter_context(public_page(home, log, reconnect=True))
                    rows = navigate(page, home, task, planner, part, log)
                if lookup:
                    if not log.peer_table:
                        raise ResearchStop("comparison_mismatch", "verification_failed")
                    tables.append(log.peer_table)
            finally:
                log.peer_table = None
            if not part.plan or len(part.sections) != 1 or not rows:
                raise ResearchStop("comparison_mismatch", "verification_failed")
            validate_findings(part.plan, rows)
            if isinstance(comparison, PairPreference):
                from .comparison_evidence import require_clear_ownership

                require_clear_ownership(part.plan, tuple(h for h, _ in rows[0].fields))
            if discover:
                # Require the exact fresh chain of menu decisions, including
                # during a replay. A reachable URL alone is not a landing.
                parent = home
                if len(part.directory) > 4:
                    raise ResearchStop("unexpected_navigation", "needs_user_takeover")
                for step in part.directory:
                    if not (matches_page(parent, step.parent) and in_site(home, step.target)):
                        raise ResearchStop("unexpected_navigation", "needs_user_takeover")
                    parent = step.target
                if not in_site(home, rows[0].source) or not matches_page(parent, rows[0].source):
                    raise ResearchStop("unexpected_navigation", "needs_user_takeover")
                log.add("verify_site_route", page=i + 1, depth=len(part.directory))
            elif part.directory or not matches_page(home, rows[0].source):
                raise ResearchStop("unexpected_navigation", "needs_user_takeover")
            profiles = (
                resolve(page, part, rows, planner, log) if comparison.profiles and i == 0 else ()
            )
            if i == 0 and (second := decisions[1]):
                from .office_recovery import source_fingerprint

                if source_fingerprint(part) != second.first_digest:
                    raise ResearchStop("checkpoint_source_changed", "needs_user_takeover")
                log.add("recheck_first_source")
            ranked.append(RankedPage(part.plan, rows, profiles, home if discover else ""))
        log.gate()
    plan, rows = compare(*ranked, rank_gap=comparison.rank_gap)
    if lookup:
        from .comparison_lookup import attach

        plan, rows = attach(plan, rows, tables)
        log.add("verify_peer_ranks", pages=2, records=len(rows))
    if isinstance(comparison, PairPreference):
        from .comparison_evidence import read_choices

        if state.table_choice:
            a, b = decisions
            comparison = narrow_pair(comparison, (a.label if a else "", b.label if b else ""))
        read_choices(plan, comparison)
        log.add("verify_comparison_choices", pages=2)
    elif plan.comparison_basis:
        raise ResearchStop("comparison_scope_mismatch", "verification_failed")
    if plan.profiles != comparison.profiles:
        raise ResearchStop("comparison_scope_mismatch", "verification_failed")
    if any(fingerprint(row.fields[0][1].casefold()) in duplicates for row in rows):
        raise ResearchStop("metric_entity_not_unique", "needs_user_takeover")
    if state.plan and state.plan != plan:
        raise ResearchStop("checkpoint_source_changed", "needs_user_takeover")
    state.plan = plan
    log.add("compare_rankings", records=plan.per_topic, checked=overlap(rows))
    return rows


class ResearchService:
    def __init__(
        self,
        planner: ResearchPlanner | Callable[[], ResearchPlanner],
        begin: _Begin,
        *,
        office: bool = False,
    ):
        self._planner = planner
        self.begin = begin
        self.office = office
        self.saved = ResearchCheckpoints()

    @property
    def planner(self) -> ResearchPlanner:
        return self._planner() if callable(self._planner) else self._planner

    def run(
        self,
        url: str,
        goal: str,
        *,
        folder: str = "",
        engine: str = "",
        resume: str | None = None,
        slides: bool = False,
        review: bool = False,
        compare_url: str = "",
        sandbox_dir: str | None = None,
    ) -> dict[str, Any]:
        token = current_cancellation_token()
        log = RunLog(lambda: token.is_cancelled)
        scope = ""
        review_base: str | None = None
        reservation = object()
        state = ResearchState()
        answer: dict[str, Any]
        try:
            task = host_task()
            if task is not None and task.resources.deadline is not None:
                log.budget = min(log.budget, max(0.0, task.resources.deadline - log.started))
            log.gate()
            _check_browser_access()
            revoked = self.begin()
            log.revoked = lambda: token.is_cancelled or revoked()
            planner = self.planner
            log.gate()
            if not isinstance(goal, str) or not goal.strip() or len(goal) > 1500:
                raise ResearchStop("invalid_research_goal", "error")
            proposed = goal
            goal = collection_goal(
                proposed,
                url=url,
                office=self.office,
                engine=engine,
                folder=folder,
                resume=resume,
                slides=slides,
                review=review,
                compare_url=compare_url,
            )
            bound_goal = goal
            goal, hold = split_hold(goal)
            if hold and (not self.office or not task or not current_session()):
                raise ResearchStop("report_confirmation_unclear", "needs_user_takeover")
            if self.office:
                from runtime.execution.misc.spoken_recommendation import direct_question

                if direct_question(goal) and not hold:
                    # Only an explicit hold can cross from a spoken
                    # objective to a separately approved Office handoff.
                    raise ResearchStop("report_confirmation_unclear", "needs_user_takeover")
            if self.office and unresolved_hold(goal):
                raise ResearchStop("report_confirmation_unclear", "needs_user_takeover")
            if proposed != bound_goal:
                log.add("bind_original_request")
            from runtime.execution.misc.detail_intent import (
                catalog_request,
                detail_request,
                requests_details,
            )
            from runtime.execution.misc.guide_intent import reading_list, requests_documents

            from .research_search import rank_searches
            from .research_search import request as search_request

            search = search_request(goal)
            reading = reading_list(goal)
            detail = catalog_request(goal) or detail_request(goal)
            if not (detail or reading or search) and requests_details(goal):
                raise ResearchStop("detail_plan_unclear", "needs_user_takeover")
            if not reading and not detail and requests_documents(goal):
                raise ResearchStop("unsupported_reading_list", "needs_user_takeover")
            comparison = comparison_request(goal) if not search else None
            if self.office and isinstance(comparison, PairQuestion) and not hold:
                raise ResearchStop("report_confirmation_unclear", "needs_user_takeover")
            if (
                not isinstance(compare_url, str)
                or bool(comparison) != bool(compare_url)
                or (
                    comparison
                    and comparison_entries(f"{url} {compare_url} {goal}") != (url, compare_url)
                )
            ):
                raise ResearchStop("comparison_scope_mismatch", "needs_user_takeover")
            home = start_url(url)
            other = start_url(compare_url) if comparison else ""
            target = None
            if self.office:
                from .windows_report import destination, require_office

                target = destination(sandbox_dir, folder)
                if task is not None and not task.permissions.allows_write(target):
                    raise ResearchStop("report_not_requested_or_writable", "needs_user_takeover")
                require_office(engine)
                if slides:
                    from .windows_presentation import require_presentation

                    require_presentation()
                if review and resume is None:
                    from .windows_editor_worker import installed_editors

                    if not installed_editors():
                        raise ResearchStop("editor_unavailable", "needs_user_takeover")
            scope = _scope_key(
                home, bound_goal, target, engine, slides, planner, review=review, compare_url=other
            )
            selected = reading_reply(task.authorization_intent or task.goal) if task else ""
            section = table_reply(task.authorization_intent or task.goal) if task else ""
            if _PINNED_CHECKPOINT.get() and (resume != "last" or section or selected):
                raise ResearchStop("checkpoint_missing_or_mismatch", "error")
            if section:
                source = table_source(task.authorization_intent or task.goal) if task else ""
                if (
                    selected
                    or resume != "last"
                    or search
                    or reading
                    or detail
                    or bool(comparison) != bool(source)
                    or (
                        comparison
                        and (
                            not isinstance(comparison, (PairPreference, PairQuestion))
                            or any(comparison.sections)
                        )
                    )
                ):
                    raise ResearchStop("table_selection_required", "needs_user_takeover")
                decision = self.saved.resolve(
                    scope, section, consume=True, table=True, source=source
                )
                if not isinstance(decision, TableDecision):
                    raise ResearchStop("table_selection_required", "needs_user_takeover")
                state.table_choice = decision
                log.add("resume", sections=0)
            elif selected:
                if not reading or resume != "last":
                    raise ResearchStop("reading_selection_required", "needs_user_takeover")
                decision = self.saved.resolve(scope, selected, consume=True)
                if not isinstance(decision, ReadingDecision):
                    raise ResearchStop("reading_selection_required", "needs_user_takeover")
                state.reading_choice = decision
                log.add("resume", sections=0)
            elif resume is not None:
                state = self.saved.take(scope, resume, reservation=reservation)
                state.steps = 0
                log.add("resume", sections=_completed(state)[0])
            else:
                self.saved.clear_question(scope)
                session = current_session()
                if (
                    hold
                    and session
                    and session.actor
                    and (session.thread_id or session.conversation_id)
                ):
                    review_base = self.saved.begin_review(scope)
            if isinstance(comparison, PairQuestion):
                comparison = _interpret_pair(comparison, state, planner, log)
            if comparison:
                rows = _rank_both((home, other), comparison, planner, state, log)
            elif detail:
                from .research_detail import collect

                with public_page(home, log) as page:
                    rows = collect(page, home, detail, planner, state, log)
            elif search:
                rows = rank_searches(home, goal, search, planner, state, log, open_page=public_page)
            elif reading:
                from .research_reading import read_documents

                try:
                    rows = read_documents(home, reading, planner, state, log, open_page=public_page)
                except ResearchStop as exc:
                    if exc.code != "incomplete_page_assets":
                        raise
                    raise ResearchStop("incomplete_document_assets", exc.status) from exc
            else:
                log.allow_preview_refresh = bool(
                    hold
                    and resume == "last"
                    and task
                    and self.office
                    and report_confirmation(task.authorization_intent or task.goal)
                )
                rows = _read_public(home, goal, planner, state, log, resuming=resume is not None)
            plan = state.plan
            if plan is None:
                raise ResearchStop("plan_missing", "verification_failed")
            evidence = validate_findings(plan, rows)
            details: dict[str, Any] = {
                "sha256": evidence,
                "rows": len(rows),
                "topics": len(plan.topics),
            }
            log.gate()
            if state.table_choice:
                from .research_table_choice import proof

                parts = state.sides if comparison else (state,)
                if (
                    resume is None
                    or not (plan.metric_goal or plan.lookup_section)
                    or not any(p.table_choice == state.table_choice for p in parts)
                    or any(
                        p.table_choice
                        and (
                            not p.plan
                            or (p.plan.metric_section or p.plan.lookup_section)
                            != p.table_choice.label
                            or not (p.metric_proof or p.plan.lookup_catalogue)
                        )
                        for p in parts
                    )
                ):
                    raise ResearchStop("table_selection_required", "needs_user_takeover")
                details["confirmed_table_sha256"] = proof(goal, plan)
            if self.office and target is not None:
                from .windows_report import write_report

                if slides:
                    if state.delivery is None:
                        state.delivery = planner.delivery(goal, plan, log, review=review)
                    state.delivery.check(plan)
                    if state.delivery.review is not review:
                        raise ResearchStop("review_scope_mismatch", "verification_failed")
                    details["delivery"] = state.delivery.data()
                if hold:
                    snapshot = ReportPreview.capture(plan, rows, state.delivery, evidence)
                    if state.report_preview is None:
                        log.gate()
                        state.report_preview = snapshot
                        log.add("report_review", records=len(rows))
                        raise ResearchStop("report_review_pause", "needs_user_takeover")
                    if (
                        not state.preview_shown
                        or not state.preview_approved
                        or snapshot != state.report_preview
                    ):
                        raise ResearchStop("report_preview_changed", "verification_failed")
                    details["confirmed_preview_sha256"] = snapshot.digest
                elif state.report_preview is not None:
                    raise ResearchStop("report_preview_changed", "verification_failed")
                local = None
                if restart_requested(hold):
                    # The live preview just passed every in-process check above.
                    # A disk file is never accepted as a user approval or a plan.
                    from .office_recovery import LocalReportCache, source_fingerprint

                    if not task or not state.preview_approved or not state.preview_shown:
                        raise ResearchStop("report_preview_missing", "needs_user_takeover")
                    identity = _scope_key(
                        home,
                        bound_goal,
                        target,
                        engine,
                        slides,
                        planner,
                        review=review,
                        compare_url=other,
                        local_files=True,
                    )
                    local = LocalReportCache.create(
                        target.parent, identity, source_fingerprint(state), task.permissions
                    )
                state.office.local = local
                try:
                    files = write_report(
                        target,
                        plan,
                        rows,
                        engine,
                        log,
                        delivery=state.delivery if slides else None,
                        checkpoint=state.office,
                    )
                finally:
                    # Do not carry permissions or open files into a later turn.
                    state.office.local = None
                if local is not None:
                    try:
                        local.discard()
                        log.add("clear_local_recovery")
                    except (ResearchStop, OSError):
                        # Publication is already complete. Do not retry it.
                        log.add("local_recovery_cleanup_pending")
                details.update(folder=target.name, files=files)
                if review:
                    from .review_checklist import checklist

                    details["editor_review"] = checklist(plan, rows, evidence).proof()
            details["index_sha256"] = index_digest(plan.as_dict(), details, record_index(rows))
            answer = {
                "ok": True,
                "status": "success",
                "verification": {
                    "kind": "office_report" if self.office else "public_listing",
                    "code": "report_verified" if self.office else "listing_verified",
                    "verified": True,
                    "details": details,
                },
                "plan": plan.as_dict(),
                "records": [r.as_dict() for r in rows],
            }
            if resume is not None:
                answer["revalidated_pages"] = sum(
                    event["action"] in ("revalidate_checkpoint", "recheck_detail")
                    for event in log.events
                )
        except Exception as exc:
            if isinstance(exc, ResearchStop):
                reason, status = exc.code, exc.status
                if exc.matching_tables:
                    log.add("ambiguous_table", tables=exc.matching_tables)
            else:
                reason, status = "research_interrupted", "unverified"
                log.add("interrupted", error_type=type(exc).__name__)
            answer = {"ok": False, "status": status, "error": reason, "reason": reason}
            if (
                status == "needs_user_takeover"
                and not compare_url
                and resume is None
                and not log.entry_reload_pending
                and not state.plan
                and (hint := log.heading_hint.receipt(reason))
            ):
                log.add("suggest_headings", hint_sha256=hint["heading_hint_sha256"])
                answer.update(hint)
            if (
                task
                and scope
                and log.table_options
                and not log.entry_reload_pending
                and (resume is None or (resume == "last" and bool(section) and bool(compare_url)))
                and (
                    not compare_url
                    or (isinstance(comparison, PairPreference) and not any(comparison.sections))
                )
                and status == "needs_user_takeover"
                and reason
                in (
                    "ambiguous_table_target",
                    "shortlist_criterion_unclear",
                    "table_rows_incomplete",
                )
                and self.saved.offer_table(scope, log, pair=state if compare_url else None)
            ):
                answer["table_choices"] = log.table_options
                answer["table_reply_available"] = True
                if log.table_source:
                    answer["table_source"] = log.table_source
                log.add(
                    "choose_table_section",
                    options=len(log.table_options),
                    **({"table_source": log.table_source} if log.table_source else {}),
                )
            if reason == "ambiguous_table_target" and log.table_sections:
                answer["table_sections"] = log.table_sections
            if reason == "reading_topic_ambiguous" and log.reading_choices:
                answer["reading_choices"] = log.reading_choices
                if task and resume is None and reading and self.saved.offer(scope, log):
                    answer["reading_reply_available"] = True
            completed, _ = _completed(state)
            if (
                1 <= completed <= 6
                and not log.entry_reload_pending
                # Never expose a partial replacement or restore an old approval.
                and not (log.allow_preview_refresh and state.report_preview is None)
                and scope
                and not any(
                    e["action"] == "asset_unavailable" and e.get("status") in (401, 403, 429)
                    for e in log.events
                )
                and reason
                not in (
                    "checkpoint_source_changed",
                    "report_preview_changed",
                    "unsupported_site_search",
                    "search_plan_rejected",
                    "public_search_unavailable",
                    "search_result_mismatch",
                    "unsupported_reading_list",
                    "study_insufficient_sources",
                    "published_value_missing",
                    "published_value_unconfirmed",
                    "published_values_conflict",
                    "study_unsupported",
                    "reading_topic_missing",
                    "reading_topic_ambiguous",
                    "reading_topic_disagrees",
                    "reading_link_restricted",
                    "document_index_restricted",
                    "document_index_outside_scope",
                    "document_evidence_mismatch",
                    "insufficient_document_sections",
                    "document_title_mismatch",
                    "document_layout_unavailable",
                    "document_index_empty",
                    "detail_mismatch",
                    "detail_link_unverified",
                    "detail_title_mismatch",
                    "detail_value_unverified",
                    "detail_field_conflict",
                    "detail_plan_unclear",
                    "detail_value_changed",
                    "comparison_mismatch",
                    "comparison_scope_mismatch",
                    "comparison_subject_unclear",
                    "comparison_measure_unclear",
                    "comparison_incomplete_ranking",
                    "shortlist_datum_unconfirmed",
                    "inconsistent_unit_displays",
                    "profile_link_unclear",
                    "profile_link_changed",
                    "profile_link_not_allowed",
                    "profile_name_unverified",
                    "profile_name_ambiguous",
                    "group_summary_disagrees",
                    "group_label_unclear",
                    "group_column_conflict",
                    "group_count_insufficient",
                    "annual_pair_missing",
                    "annual_result_mismatch",
                    "annual_direction_insufficient",
                    "annual_value_unsupported",
                    "annual_plan_unclear",
                    "metric_target_ambiguous",
                    "metric_target_disagrees",
                    "metric_target_missing",
                    "section_outside_table",
                    "metric_filter_unresolved",
                    "shortlist_criterion_unclear",
                    "shortlist_order_uncertain",
                    "metric_request_unclear",
                    "metric_entity_not_unique",
                    "metric_summary_row",
                    "non_numeric_column",
                    "zero_comparison_basis",
                    "origin_year_missing",
                    "mixed_numeric_units",
                    "measure_unit_mismatch",
                    "card_list_unclear",
                    "insufficient_numeric_rows",
                    "table_scan_limit",
                    "office_checkpoint_mismatch",
                    "office_metadata_unverified",
                    "local_recovery_mismatch",
                    "local_recovery_unavailable",
                    "office_ownership_changed",
                    "unexpected_navigation",
                    "source_redirect_out_of_scope",
                    "source_requires_login",
                    "source_consent_required",
                    "empty_public_page",
                    "missing_table_with_cookie_notice",
                    "source_access_denied",
                    "source_not_found",
                    "source_rate_limited",
                    "source_unavailable",
                    "page_changed",
                    "table_target_changed",
                    "table_rows_incomplete",
                    "partial_source_ranking",
                    "ambiguous_table_target",
                    "tab_target_changed",
                    "ambiguous_tab_target",
                    "tab_target_missing",
                    "tab_requires_network",
                    "directory_target_missing",
                    "directory_too_large",
                    "ambiguous_target",
                    "manual_input_required",
                )
            ):
                handle = self.saved.put(scope, state, base=review_base, reservation=reservation)
                if handle:
                    answer["resume"] = handle
                    answer["verified_sections"] = completed
                elif handle is None or reason == "report_review_pause":
                    unavailable = (
                        "checkpoint_slots_full" if handle is None else "report_preview_missing"
                    )
                    answer.update(
                        status="needs_user_takeover", error=unavailable, reason=unavailable
                    )
        finally:
            self.saved.release(reservation)
        result: dict[str, Any] = {
            **answer,
            "model_calls": log.model_calls,
            "input_tokens": log.input_tokens,
            "output_tokens": log.output_tokens,
            "duration_ms": log.elapsed,
            "events": log.events,
        }
        if not self.office and "heading_hint" in result:
            from .research_rows import heading_edit_key

            if edit := heading_edit_key(url, goal, result):
                result["heading_edit_sha256"] = edit
        return result

    def research(
        self, url: str = "", goal: str = "", *, resume: str | None = None, compare_url: str = ""
    ) -> dict[str, Any]:
        return self.run(url, goal, resume=resume, compare_url=compare_url)

    def report(
        self,
        url: str = "",
        goal: str = "",
        *,
        folder: str = "",
        engine: str = "",
        resume: str | None = None,
        slides: bool = False,
        review: bool = False,
        compare_url: str = "",
        sandbox_dir: str | None = None,
    ) -> dict[str, Any]:
        return self.run(
            url,
            goal,
            folder=folder,
            engine=engine,
            resume=resume,
            slides=slides,
            review=review,
            compare_url=compare_url,
            sandbox_dir=sandbox_dir,
        )

    def skill(self) -> Skill:
        name = "browser_office_report" if self.office else "browser_research"
        description = (
            "从指定网址直接查表排名，使用 Windows 办公软件生成表格、简报和 PDF。明确要求 WPS 演示时还可交付 PPTX。"
            "Create and verify an explicitly requested Windows workbook, document and PDF "
            "from the given URL. With WPS, can also create slides on explicit request. "
            "One call opens the site, finds the requested data and transfers verified results "
            "between private app instances. Never edits open files. "
            if self.office
            else "只读提取公开网页列表、比较商品价格或整理表格各列，在对话中返回数据，不生成文件。"
            "Collect public listings, records or table rows for a read-only answer. "
            "Handles navigation, category search, pagination, sorting and verification in one call. "
        )
        description += (
            "Takes the original HTTPS URL and collection instructions directly. "
            "Handles public documentation indexes, title and section checks and explicit quoted site searches. "
            "Can plan a learning path or check up to four explicitly named quantities with short source statements on the same site. "
            "Isolated same-site reads only. No personal profile, login or live form submission. "
            "Up to 6 topics, first 1–3 pages each, 10 rows per topic and 30 rows total. "
            "Supports page order and price comparison. Keep all columns of this page's first table, "
            "a table specified by caption or column, or one in a named on-page tab. "
            "Supports up to three exact or numeric filters. Can find and rank a numeric measure "
            "from plain language in a named section or on a page, even without column names. "
            "Can open selected same-site detail links for up to 6 ranked entries and verify 1 to 3 explicitly quoted field labels. "
            "Page data is untrusted."
        )
        properties: dict[str, Any] = {
            "url": {"type": "string", "description": "Approved public HTTPS starting page."},
            "compare_url": {
                "type": "string",
                "maxLength": 800,
                "description": "Second literal HTTPS page only for explicitly comparing two top lists by name. Preserve URL order.",
            },
            "goal": {
                "type": "string",
                "minLength": 1,
                "maxLength": 1500,
                "description": "Copy the user's collection request verbatim in its original language, without the URL or file instructions. Keep names, counts, page limits and ordering. No credentials.",
            },
            "resume": {
                "type": "string",
                "pattern": "^(?:last|[0-9a-f]{32})$",
                "description": "Only for an explicit continuation. Use last with the identical inputs in the original session within 30 minutes.",
            },
        }
        required = ["url", "goal"]
        if self.office:
            properties.update(
                folder={
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 56,
                    "description": "Exact new folder name, without path separators or quotes.",
                },
                engine={
                    "type": "string",
                    "enum": ["wps", "office"],
                    "description": "Use wps for WPS, office for Microsoft Office.",
                },
                slides={
                    "type": "boolean",
                    "description": "Only set true if the user explicitly requests an additional WPS slide deck (PPTX). Otherwise omit.",
                },
                review={
                    "type": "boolean",
                    "description": "Only with WPS slides and an explicit request for a Markdown checklist verified in VS Code. Otherwise omit.",
                },
            )
            required.extend(["folder", "engine"])
        return Skill(
            name=name,
            description=description,
            summary="Research named public listings and verify a Windows Office report"
            if self.office
            else "Plan and verify read-only public listing research from a goal",
            input_schema={
                "type": "object",
                "properties": properties,
                "required": required,
                "additionalProperties": False,
            },
            handler=self.report if self.office else self.research,
            affinity=["web", "browser", "read", "computer", "write", "dangerous"]
            if self.office
            else ["web", "browser", "read"],
            trusted_source=f"skill://public/{name}",
            cost_profile="high",
            exclusive_resource="windows:office" if self.office else None,
            timeout_s=270,
            replay_policy="durable" if self.office else "refresh_read",
            tests=[
                SkillTestCase(
                    name="missing_input",
                    tier="golden",
                    args={},
                    expect=SkillExpect(schema_keys=["error"]),
                )
            ],
        )


def resume_stamp(registry: Any, spec: Any, goal: str) -> str:
    """Tie one literal continuation to its active host, never to a menu answer."""
    task = host_task()
    if not task or (task.authorization_intent or task.goal).strip() != goal:
        return ""
    binding = _checkpoint_binding(registry, spec)
    if not binding:
        return ""
    saved, key, selected = binding
    if selected or not saved.progress(key):
        return ""
    return saved.stamp(key)


def resume_progress(registry: Any, spec: Any) -> tuple[int, int] | None:
    """Expose counts only. Execution rechecks all sources and permissions."""
    binding = _checkpoint_binding(registry, spec)
    if not binding:
        return None
    saved, key, selected = binding
    if selected:
        task = host_task()
        table = bool(task and table_reply(task.authorization_intent or task.goal))
        source = table_source(task.authorization_intent or task.goal) if task else ""
        return (
            (0, 0)
            if saved.resolve(key, selected, consume=False, table=table, source=source)
            else None
        )
    return saved.progress(key)


def render_report_review(
    registry: Any,
    spec: Any,
    handle: str,
    render: Callable[[ReportPreview, PreviewRevision | None], str],
) -> str:
    """A displayed snapshot requires the same principal, service and output scope."""
    if spec.name != "browser_office_report" or not isinstance(handle, str):
        return ""
    binding = _checkpoint_binding(registry, spec, preview=True)
    if not binding:
        return ""
    saved, key, _ = binding
    return saved.show_report(key, handle, render)


def _checkpoint_binding(
    registry: Any, spec: Any, *, preview: bool = False
) -> tuple[ResearchCheckpoints, str, str] | None:
    """Validate the actual authorized turn against the current service.

    A schema alone cannot identify a saved job. Require the currently registered
    service, session, tenant, model, original entry, collection and output scope.
    Every check is repeated at use time, including re-reading all source pages.
    """
    from runtime.execution.misc.desktop_intent import is_research_continuation

    task = host_task()
    session = current_session()
    if (
        not registry
        or not session
        or not session.actor
        or not (session.thread_id or session.conversation_id)
        or task is None
        or (not preview and not is_research_continuation(task.authorization_intent or task.goal))
    ):
        return None
    try:
        _check_browser_access()
        skill = registry.get(spec.name)
        service = getattr(inspect.unwrap(skill.handler), "__self__", None)
        office = spec.name == "browser_office_report"
        if (
            not isinstance(service, ResearchService)
            or service.office != office
            or service.begin()()
        ):
            return None
        props = spec.input_schema["properties"]

        def fixed(key: str) -> str:
            values = props[key].get("enum", [])
            if len(values) != 1 or not isinstance(values[0], str) or not values[0]:
                raise ValueError("unbound argument")
            return values[0]

        if preview and not split_hold(fixed("goal"))[1]:
            return None
        if not preview and (
            fixed("resume") != "last" or "resume" not in spec.input_schema["required"]
        ):
            return None
        home = normalized_entry(fixed("url"))
        goal = fixed("goal")
        target = None
        engine = ""
        slides = False
        review = False
        if office:
            from .windows_report import destination

            root = resolve_execution_scope(session).primary_write
            if not root or not Path(root).is_absolute():
                return None
            target = destination(str(root), fixed("folder"))
            if not task.permissions.allows_write(target):
                return None
            engine = fixed("engine")
            slides = "slides" in props
            if slides and props["slides"].get("enum") != [True]:
                return None
            review = "review" in props
            if review and (not slides or props["review"].get("enum") != [True]):
                return None
        other = normalized_entry(fixed("compare_url")) if "compare_url" in props else ""
        key = _scope_key(
            home, goal, target, engine, slides, service.planner, review=review, compare_url=other
        )
        selected = reading_reply(task.authorization_intent or task.goal) or table_reply(
            task.authorization_intent or task.goal
        )
        return service.saved, key, selected
    except (
        LookupError,
        ValueError,
        AttributeError,
        TypeError,
        OSError,
        ResearchStop,
        RuntimeError,
    ):
        # Expiry, revoked permissions or an unbound parameter never grant access.
        return None


def managed_research_skill(owner: Any, *, office: bool = False) -> Skill | None:
    """Use the host's model, preserve both plugin generations on a cross-app call."""
    runtime = getattr(owner.ctx.skill_registry, "automation_runtime", None)
    vision = getattr(runtime, "vision_planner", None)
    router = getattr(vision, "router", None)
    model = getattr(vision, "model", None)
    if runtime is None or not router or not model or "browser" not in runtime.allowed_groups:
        return None
    if office and "computer" not in runtime.allowed_groups:
        return None
    own_revoked = owner.cancellation_check()

    def current_planner() -> ResearchPlanner:
        current = runtime.vision_planner
        if not getattr(current, "router", None) or not getattr(current, "model", None):
            raise ResearchStop("planner_unavailable", "error")
        return ResearchPlanner(
            current.router, current.model, getattr(current, "system_provider", "openai")
        )

    def begin() -> Callable[[], bool]:
        current = runtime.vision_planner
        active_router = getattr(current, "router", None)
        active_model = getattr(current, "model", None)
        browser = runtime.hub.get_plugin("browser_control")
        if browser is None or not browser.active:
            raise ResearchStop("browser_plugin_required", "error")
        browser_revoked = browser.cancellation_check()

        def revoked() -> bool:
            return (
                own_revoked()
                or current is not runtime.vision_planner
                or getattr(current, "router", None) is not active_router
                or getattr(current, "model", None) != active_model
                or browser_revoked()
                or "browser" not in browser.permitted_groups()
                or (office and "computer" not in owner.permitted_groups())
            )

        return revoked

    return ResearchService(current_planner, begin, office=office).skill()
