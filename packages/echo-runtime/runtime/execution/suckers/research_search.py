"""Bounded, independently verified rankings for explicit public search terms."""

from __future__ import annotations

import re
from dataclasses import asdict, replace
from typing import TYPE_CHECKING, Any
from urllib.parse import urlsplit

from runtime.execution.misc.metric_intent import metric_request
from runtime.execution.misc.search_intent import (
    SiteSearch,
    requests_search,
    site_search,
    valid_terms,
)

from .browser_research_search import ResultScope, SearchBox, valid_key
from .research_contract import (
    Finding,
    Inquiry,
    ResearchStop,
    RunLog,
    fingerprint,
    page_count,
    quoted_sort_heading,
    requirements,
    split_table_filter,
    table_target,
    validate_findings,
)

if TYPE_CHECKING:
    from collections.abc import Callable
    from contextlib import AbstractContextManager

    from .browser_research import ResearchState
    from .browser_research_model import ResearchPlanner


def _unsupported() -> ResearchStop:
    return ResearchStop("unsupported_site_search", "needs_user_takeover")


def request(goal: str) -> SiteSearch | None:
    if not requests_search(goal):
        return None
    search = site_search(goal)
    if search is None:
        # "Search this site for a table titled ..." is a link discovery
        # request. It predates input support and grants no form access.
        from .research_contract import site_table_request

        if re.match(
            r"search\s+this\s+(?:web)?site\s+for\s+(?:(?:a|the)\s+)?(?:data\s+)?table\b", goal, re.I
        ) and site_table_request(goal):
            return None
        raise _unsupported()
    goal = search.task
    metric = metric_request(goal)
    if metric:
        if metric.site or metric.section or metric.reduction or metric.start_year or metric.bounds:
            raise _unsupported()
    else:
        clean, _ = split_table_filter(goal)
        spec = requirements(goal)
        if (
            spec.get("kind") != "number"
            or not spec.get("topics")
            or table_target(clean)
            or not quoted_sort_heading(clean, None)
            or spec.get("order") not in ("lowest", "highest")
            or not spec.get("per_topic")
        ):
            raise _unsupported()
    page_count(goal)
    return search


def _entry(home: str) -> bool:
    from .browser_research import normalized_entry

    return "?" not in home and normalized_entry(home) == home


def agrees(search: SiteSearch, plan: Inquiry, home: str) -> bool:
    from .browser_research import normalized_entry

    if (
        plan.table_mode != "search"
        or tuple(plan.topics) != search.terms
        or not isinstance(plan.search, (list, tuple))
        or len(plan.search) != 3
        or normalized_entry(home) != plan.search[0]
        or page_count(search.task) != plan.pages
    ):
        return False
    metric = metric_request(search.task)
    if metric:
        return (
            plan.metric_goal == metric.token
            and plan.order == metric.order
            and plan.per_topic == metric.count
            and metric.compatible_heading(plan.rank_column)
            and not plan.conditions
        )
    spec = requirements(search.task)
    clean, conditions = split_table_filter(search.task)
    return (
        not plan.metric_goal
        and plan.order == spec["order"]
        and plan.per_topic == spec["per_topic"]
        and plan.rank_column.casefold() == quoted_sort_heading(clean, None).casefold()
        and [(h.casefold(), op, v) for h, op, v in conditions]
        == [(h.casefold(), op, v) for h, op, v in plan.conditions]
    )


def validate_search(plan: Inquiry, rows: list[Finding]) -> str:
    if (
        not isinstance(plan.search, (tuple, list))
        or len(plan.search) != 3
        or not all(isinstance(field, str) for field in plan.search)
        or not valid_terms(plan.topics)
        or plan.table_only is not True
        or plan.kind != "number"
        or plan.metric_section
        or plan.reduction
        or type(plan.per_topic) is not int
        or type(plan.rank_omitted) is not int
        or plan.rank_omitted != 0
        or len(rows) != plan.per_topic * len(plan.topics)
    ):
        raise ResearchStop("invalid_collection_plan")
    home, key, entity = plan.search
    if not _entry(home) or not valid_key(key) or bool(plan.metric_goal) != bool(entity):
        raise ResearchStop("invalid_collection_plan")
    # Reuse ordinary single-table verification *within* a query. A globally
    # sorted set could conceal a missing winner or swapped query groups.
    inner = replace(
        plan, topics=(entity or "本页",), table_mode="column" if entity else "entry", search=()
    )
    columns: tuple[str, ...] | None = None
    for i, term in enumerate(plan.topics):
        group = rows[i * plan.per_topic : (i + 1) * plan.per_topic]
        if any(r.topic != term for r in group):
            raise ResearchStop("search_result_mismatch", "verification_failed")
        validate_findings(inner, [replace(r, topic=inner.topics[0]) for r in group])
        headers = tuple(k for k, _ in group[0].fields)
        if columns is not None and columns != headers:
            raise ResearchStop("search_result_mismatch", "verification_failed")
        columns = headers
        ResultScope(home, key, term, plan.pages).check_rows(group)
    return fingerprint([r.as_dict() for r in rows])


def rank_searches(
    home: str,
    goal: str,
    search: SiteSearch,
    planner: ResearchPlanner,
    state: ResearchState,
    log: RunLog,
    *,
    open_page: Callable[..., AbstractContextManager[Any]] | None = None,
) -> list[Finding]:
    from .browser_research import ResearchState, _visit, navigate, public_page

    if not _entry(home):
        raise _unsupported()
    launch = open_page or public_page
    with launch(home, log, static_html=True) as page:
        if _visit(page, home, urlsplit(home).netloc, log, entry=True, table_entry=True) != home:
            raise _unsupported()
        box = SearchBox.read(page, home, home)
        receipt = fingerprint((home, asdict(box), search.terms))
        if state.search_form:
            if state.search_form != receipt or len(state.sides) != len(search.terms):
                raise ResearchStop("checkpoint_source_changed", "needs_user_takeover")
        else:
            box.plan(planner, goal, search.terms, log)
            state.sides = tuple(ResearchState() for _ in search.terms)
            state.search_form = receipt
        urls = box.addresses(page, home, search.terms, log)
    # A stopped planning attempt may not have any row proof. Re-observe
    # that query as new but keep every completed page for revalidation.
    state.sides = tuple(s if s.sections or s.proofs else ResearchState() for s in state.sides)
    rows: list[Finding] = []
    combined: Inquiry | None = None
    for i, (term, url, part) in enumerate(zip(search.terms, urls, state.sides, strict=True)):
        log.gate()
        log.add("read_search", page=i + 1)
        part.steps = 0
        with launch(url, log, static_html=True) as page:
            page._echo_search_scope = ResultScope(home, box.key, term, page_count(search.task), box)
            selected = navigate(page, url, search.task, planner, part, log)
            plan = part.plan
            if not plan or plan.table_mode not in ("entry", "column") or len(part.sections) != 1:
                raise ResearchStop("search_result_mismatch", "verification_failed")
            validate_findings(plan, selected)
            entity = plan.topics[0] if plan.metric_goal else ""
            current = replace(
                plan, topics=search.terms, table_mode="search", search=(home, box.key, entity)
            )
            if (combined and combined != current) or not agrees(search, current, home):
                raise ResearchStop("search_result_mismatch", "verification_failed")
            combined = current
            rows.extend(replace(r, topic=term) for r in selected)
    log.gate()
    if not combined or (state.plan and state.plan != combined):
        raise ResearchStop("checkpoint_source_changed", "needs_user_takeover")
    validate_search(combined, rows)
    state.plan = combined
    log.add("search_verified", records=len(rows))
    return rows
