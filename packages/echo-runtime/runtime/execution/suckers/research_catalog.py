"""Read-only card catalogues with user-requested checks on the ranked products.

Only text and addresses from the same visible list item may be bound.
The navigator sees normal price groups. It cannot provide product links.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field, replace
from typing import TYPE_CHECKING, Any
from urllib.parse import urlsplit

from runtime.execution.misc.detail_intent import CatalogRequest, valid_fields

from .browser_research_dom import PageData, _entry
from .research_contract import Finding, Inquiry, ResearchStop, RunLog, validate_findings
from .research_profiles import permitted_link

if TYPE_CHECKING:
    from .browser_research import ResearchState
    from .browser_research_model import ResearchPlanner

NAME = "Item"
_PRICE = re.compile(r"Price \((?:USD|GBP|CNY|EUR|JPY|[$￥¥])\)")


def agrees(request: CatalogRequest, plan: Inquiry) -> bool:
    return (
        plan.table_mode == "catalog"
        and plan.pages == request.pages
        and plan.per_topic == request.count
        and plan.order == request.order
        and tuple(plan.topics) == (request.topic,)
        and tuple(plan.detail_fields) == request.fields
    )


def matches_sources(entry: str, rows: list[Finding]) -> bool:
    from .browser_research import _in_scope, normalized_entry

    home = normalized_entry(entry)
    return all(
        urlsplit(row.source).netloc == urlsplit(home).netloc
        and _in_scope(row.source, home)
        and _in_scope(row.fields[-1][1], home)
        for row in rows
    )


def validate_catalog(plan: Inquiry, rows: list[Finding]) -> None:
    if (
        plan.kind != "number"
        or plan.table_only is not True
        or plan.conditions
        or plan.rank_omitted
        or plan.metric_goal
        or not valid_fields(plan.topics)
        or not _PRICE.fullmatch(plan.rank_column)
        or len({r.name.casefold() for r in rows}) != len(rows)
        or any(
            len(r.fields) < 4
            or not re.fullmatch(r"[0-9]{1,10}\.[0-9]{2}", r.fields[1][1])
            or r.fields[-1][1] in {s.source for s in rows}
            for r in rows
        )
    ):
        raise ResearchStop("detail_mismatch", "verification_failed")


def _unverified() -> ResearchStop:
    return ResearchStop("detail_link_unverified", "needs_user_takeover")


def _bind(view: PageData, source: str, rows: list[Finding], plan: Inquiry) -> dict[Finding, str]:
    if not view.card_links or len(view.card_links) != len(view.groups):
        raise _unverified()
    targets = []
    key = {(r.name, r.detail) for r in rows}
    if len(key) != len(rows):
        raise _unverified()
    # Check all eligible cards, including the ones below the cut. The order
    # of the DOM is not necessarily the price order of the selected group.
    for group, links in zip(view.groups, view.card_links, strict=True):
        if len(group) != len(rows) or set(group) != key or len(links) != len(group):
            continue
        binding = {}
        for (title, body), link in zip(group, links, strict=True):
            item = _entry(plan.topics[0], title, body, source, "price")
            if item is None or item.name != title or not isinstance(link, str):
                raise _unverified()
            binding[item] = link
        if set(binding) == set(rows):
            targets.append(binding)
    if len(targets) != 1:
        raise _unverified()
    return targets[0]


@dataclass
class CardScope:
    request: CatalogRequest
    bound: dict[Finding, str] = field(default_factory=dict)

    def confirm(
        self,
        first: PageData | None,
        second: PageData,
        source: str,
        rows: list[Finding],
        plan: Inquiry,
    ) -> None:
        if not first or plan != Inquiry(
            (self.request.topic,),
            self.request.count,
            "price",
            self.request.order,
            pages=self.request.pages,
        ):
            raise _unverified()
        new = _bind(first, source, rows, plan)
        if new != _bind(second, source, rows, plan) or set(new).intersection(self.bound):
            raise _unverified()
        self.bound.update(new)

    def selected(self, home: str, rows: list[Finding]) -> tuple[tuple[str, str, str], ...]:
        from .browser_research import _in_scope

        if not rows or len(rows) != self.request.count:
            raise _unverified()
        targets = []
        labels = [s.name.casefold() for s in self.bound]
        destinations = [s.casefold() for s in self.bound.values()]
        sources = {s.source.casefold() for s in self.bound}
        for row in rows:
            link = self.bound.get(row, "")
            if (
                labels.count(row.name.casefold()) != 1
                or not link
                or destinations.count(link.casefold()) != 1
                or link.casefold() in sources
                or not permitted_link(row.source, link)
                or not _in_scope(link, home)
            ):
                raise _unverified()
            targets.append((row.name, row.name, link))
        return tuple(targets)


def _restore_path(page: Any, home: str, ranked: ResearchState, log: RunLog) -> None:
    """Rebind the live directory route before revisiting a previous category."""
    from .browser_research import _choices, _page_state, _visit

    path = ranked.catalog_path
    if (
        not 1 <= len(path) <= 5
        or len(set(path)) != len(path)
        or not ranked.proofs
        or not ranked.proofs[0]
        or ranked.proofs[0][0].source != path[-1]
    ):
        raise ResearchStop("checkpoint_source_changed", "needs_user_takeover")
    origin = urlsplit(home).netloc.lower()
    if len(path) == 1 and path[0] == home:
        return
    start = _visit(page, home, origin, log, entry=True)
    if start != path[0]:
        raise ResearchStop("checkpoint_source_changed", "needs_user_takeover")
    for i, current in enumerate(path[:-1]):
        if i:
            _visit(page, current, origin, log)
        next_url = path[i + 1]
        choice = ranked.arrivals.get(next_url)
        for _ in range(2):
            view = _page_state(page, current, log)
            links = _choices(view, origin, set(path[: i + 1]), start)
            if not choice or links.get(choice) != next_url:
                raise ResearchStop("checkpoint_source_changed", "needs_user_takeover")


def rank_cards(
    page: Any,
    home: str,
    request: CatalogRequest,
    planner: ResearchPlanner,
    ranked: ResearchState,
    log: RunLog,
) -> tuple[Inquiry, list[Finding], tuple[tuple[str, str, str], ...]]:
    from .browser_research import navigate

    scope = CardScope(request)
    page._echo_catalog = scope
    try:
        if ranked.sections:
            _restore_path(page, home, ranked, log)
        rows = navigate(page, home, request.query, planner, ranked, log)
    finally:
        del page._echo_catalog
    if (
        not ranked.plan
        or len(ranked.sections) != 1
        or len(ranked.proofs) != 1
        or len(ranked.proofs[0]) != request.pages
    ):
        raise _unverified()
    validate_findings(ranked.plan, rows)
    targets = scope.selected(home, rows)
    plan = replace(
        ranked.plan,
        kind="number",
        table_only=True,
        table_mode="catalog",
        rank_column=f"Price ({rows[0].unit})",
        detail_fields=request.fields,
    )
    if not agrees(request, plan):
        raise _unverified()
    return plan, rows, targets
