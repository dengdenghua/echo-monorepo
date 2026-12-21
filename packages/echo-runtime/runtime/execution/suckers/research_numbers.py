"""Collect short, verifiable answers to questions about published quantities.

This opt-in task asks about visible text. A numeric statement is never
manufactured from an index label, model output, calculation, or page URL.
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any
from urllib.parse import urlsplit

from runtime.execution.misc.guide_intent import ReadingList, valid_number_topics

from .browser_number_page import Observation, literal, observe_page, valid_title
from .browser_number_planner import (
    Evidence,
    _qualified,
    check_conflicts,
    next_page,
    question_terms,
    routes,
    select,
    visible_subjects,
)
from .browser_parameter_selection import (
    available,
    covers_fields,
    discover,
    parameter_name,
    relevant,
)
from .browser_reading_menu import explore
from .research_contract import (
    Finding,
    Inquiry,
    ResearchStop,
    RunLog,
    fingerprint,
    table_row,
    validate_findings,
)
from .research_reading import (
    _changed,
    _mismatch,
    _public,
    agrees,
    can_discover,
    reading_plan,
    title_matches,
)

if TYPE_CHECKING:
    from collections.abc import Callable
    from contextlib import AbstractContextManager

    from .browser_research import PageProof, ResearchState
    from .browser_research_model import ResearchPlanner

MAX_VISITS = 8
COLUMNS = ("目录条目", "页面标题", "原文数值", "原文依据")


def validate_numbers(plan: Inquiry, rows: list[Finding]) -> str:
    if (
        plan.guide_numbers is not True
        or not valid_number_topics(plan.topics)
        or not _public(plan.guide_entry, plan.guide_entry)
        or len(rows) != len(plan.topics)
    ):
        raise _mismatch()
    purpose = plan.guide_purpose
    if purpose != "":
        if not covers_fields(purpose, tuple(plan.topics)):
            raise _mismatch()
        task = ReadingList((purpose,), 0, numbers=True, discover=len(plan.topics))
        expected = reading_plan(task, plan.guide_entry, parameters=tuple(plan.topics))
    else:
        task = ReadingList(tuple(plan.topics), 0, numbers=True)
        expected = reading_plan(task, plan.guide_entry)
    if fingerprint(plan.as_dict()) != fingerprint(expected.as_dict()):
        raise _mismatch()
    seen = set()
    for topic, row in zip(plan.topics, rows, strict=True):
        validate_findings(Inquiry((topic,), 1, "text", "first", True, table_mode="entry"), [row])
        if tuple(k for k, _ in row.fields) != COLUMNS:
            raise _mismatch()
        label, title, answer, quote = [v for _, v in row.fields]
        if (
            not _public(plan.guide_entry, row.source)
            or not valid_title(label, landing=row.source == plan.guide_entry)
            or not valid_title(title, landing=row.source == plan.guide_entry)
            or not title_matches(label, title)
            or not answer
            or literal(quote) != answer
            or not _qualified(topic, topic, quote)
            or (
                purpose
                and (
                    parameter_name(quote) != topic
                    or (purpose.isascii() and not relevant(purpose, purpose, quote))
                )
            )
            or quote in seen
        ):
            raise _mismatch()
        seen.add(quote)
    return fingerprint([row.as_dict() for row in rows])


def _finding(topic: str, pick: Evidence) -> tuple[Finding, PageProof]:
    from .browser_research import PageProof

    page = pick.page
    label = page.label or page.title
    row = table_row(
        topic, list(COLUMNS), [label, page.title, pick.value, pick.sentence], page.address
    )
    return row, PageProof(page.address, fingerprint([row.as_dict(), page.proof()]), label)


def _verify_rows(
    state: ResearchState, pages: list[Observation], topics: tuple[str, ...], log: RunLog
) -> None:
    observed = {p.address: p for p in pages}
    for i, section in enumerate(state.sections):
        if len(section) != 1:
            raise _changed()
        row = section[0]
        page = observed.get(row.source)
        if not page or len(row.fields) != len(COLUMNS):
            raise _changed()
        quote = row.fields[-1][1]
        number = row.fields[-2][1]
        if (quote, number) not in page.facts:
            raise _changed()
        actual, proof = _finding(topics[i], Evidence(page, quote, number))
        if actual != row or state.proofs[i] != [proof]:
            raise _changed()
    if state.sections:
        for i in range(len(pages)):
            log.add("revalidate_checkpoint", checked=i + 1, pages=len(pages))
        log.add("checkpoint_rechecked", pages=len(pages))


def read_numbers(
    home: str,
    task: ReadingList,
    planner: ResearchPlanner,
    state: ResearchState,
    log: RunLog,
    launch: Callable[..., AbstractContextManager[Any]],
) -> list[Finding]:
    from .browser_number_render import watch_stream
    from .browser_research import _visit

    if (
        task.numbers is not True
        or type(task.discover) is not int
        or (task.discover and not can_discover(task))
        or type(task.count) is not int
        or task.count
        or task.steps is not None
        or not valid_number_topics(task.topics)
        or not _public(home, home)
    ):
        raise _mismatch()
    topics = tuple(task.topics)
    saved = len(state.sections)
    prior = state.reading_indexes
    replay = state.plan is not None
    if (
        saved != len(state.proofs)
        or saved > (task.discover or len(topics))
        or state.study_review
        or state.reading_route
        or state.reading_choice
        or bool(prior) != replay
        or len(prior) > MAX_VISITS
        or replay
        and len(state.number_terms) != len(topics)
        or not replay
        and (saved or state.reading_folds or state.number_terms or state.parameter_focus)
        or bool(state.parameter_focus) != bool(replay and task.discover)
    ):
        raise _changed()
    log.gate()
    origin = urlsplit(home).netloc
    terms = state.number_terms if replay else tuple(question_terms(t, planner, log) for t in topics)
    log.add("plan_numbers", topics=len(topics))
    with launch(home, log, static_html=True) as page:
        page._echo_document_index = True
        if task.discover:
            watch_stream(page)
        root = _visit(page, home, origin, log, entry=True, table_entry=True)
        if not task.discover:
            expected = reading_plan(task, root)
            if not agrees(task, expected, home) or replay and expected != state.plan:
                raise _changed()
        elif not _public(home, root):
            raise _changed()
        folds = explore(
            page,
            root,
            terms,
            planner,
            log,
            saved=state.reading_folds if replay else None,
            phrases={t: [] for t in terms},
            study_goal=" ".join(topics),
            minimum=len(terms),
            ready=lambda entries: visible_subjects(terms, entries, parameters=bool(task.discover)),
        )
        log.add("check_number_page", page=1)
        pages = [observe_page(page, root, root, "", log, defaults=bool(task.discover))]
    if prior and prior[0] != pages[0].proof():
        raise _changed()

    def visit(label: str) -> Observation:
        url = routes(pages, parameters=bool(task.discover)).get(label)
        if not url or not _public(root, url) or len(pages) >= MAX_VISITS:
            raise _changed()
        log.gate()
        log.add("check_number_page", page=len(pages) + 1)
        with launch(url, log, static_html=True) as page:
            if task.discover:
                watch_stream(page)
            if _visit(page, url, origin, log, table_entry=True) != url:
                raise _mismatch()
            return observe_page(page, root, url, label, log, defaults=bool(task.discover))

    for step in prior[1:]:
        if routes(pages, parameters=bool(task.discover)).get(step[0]) != step[1]:
            raise _changed()
        current = visit(step[0])
        if current.proof() != step:
            raise _changed()
        pages.append(current)
    planned: dict[str, Evidence] = {}
    focus = state.parameter_focus
    if task.discover:
        purpose = topics[0]
        if replay:
            if (
                not state.plan
                or not agrees(task, state.plan, home)
                or state.plan.guide_entry != root
            ):
                raise _changed()
            topics = tuple(state.plan.topics)
            planned = available(purpose, terms[0], pages, focus=focus)
            if not all(t in planned for t in topics):
                raise _changed()
        else:
            topics, planned, focus = discover(
                purpose, task.discover, terms[0], pages, visit, planner, log, MAX_VISITS
            )
        plan = reading_plan(task, root, parameters=topics)
        if not agrees(task, plan, home):
            raise _mismatch()
    else:
        plan = reading_plan(task, root)
    _verify_rows(state, pages, topics, log)
    state.number_terms = terms
    state.parameter_focus = focus
    state.reading_folds = folds
    state.plan = plan
    state.reading_indexes = tuple(p.proof() for p in pages)
    pick: Evidence | None
    for i, topic in enumerate(topics):
        if i < saved:
            continue
        if task.discover:
            pick = planned[topic]
        else:
            seen: set[str] = set()
            used = {s[0].fields[-1][1] for s in state.sections}
            for turn in range(4):
                log.gate()
                pick = select(pages, topic, terms[i], planner, log, seen=seen, used=used)
                if pick:
                    break
                if turn == 3 or len(pages) >= MAX_VISITS:
                    raise ResearchStop("published_value_missing", "needs_user_takeover")
                name = next_page(topic, terms[i], pages, planner, log)
                if not name:
                    raise ResearchStop("published_value_missing", "needs_user_takeover")
                if turn or len(pages[-1].facts) > 0:
                    log.add("change_number_page", topic_index=i + 1)
                pages.append(visit(name))
        if not pick:
            raise _mismatch()
        row, receipt = _finding(topic, pick)
        log.gate()
        state.reading_indexes = tuple(p.proof() for p in pages)
        state.sections.append([row])
        state.proofs.append([receipt])
        log.add("collect", topic_index=i + 1, records=1, pages=1, evidence=receipt.digest[:12])
    # A later page may contradict an earlier statement.
    if not task.discover:
        for topic, query in zip(topics, terms, strict=True):
            check_conflicts(pages, topic, query)
    log.gate()
    results = state.rows()
    validate_numbers(plan, results)
    log.add("verify_numbers", records=len(results), pages=len(pages))
    return results
