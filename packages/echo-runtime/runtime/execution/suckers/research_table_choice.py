"""A reply may narrow only the observed page of one pending table request."""

from __future__ import annotations

from dataclasses import asdict, replace
from typing import TYPE_CHECKING, Any, TypeVar

from runtime.execution.misc.metric_intent import MetricRequest, section_name
from runtime.execution.misc.paired_shortlist import PairPreference
from runtime.execution.misc.shortlist_intent import Shortlist

from .research_contract import Inquiry, ResearchStop, RunLog, TableDecision, fingerprint

if TYPE_CHECKING:
    from .browser_research_directory import DirectoryHop

_Request = TypeVar("_Request", Shortlist, MetricRequest)


def narrowed(request: _Request, label: str) -> _Request:
    if (
        not section_name(label)
        or request.site
        or request.section
        or request.bounds
        or (isinstance(request, Shortlist) and (request.cards or request.model_tables))
        or isinstance(request, MetricRequest)
        and (request.reduction or request.year or request.start_year)
    ):
        raise ResearchStop("table_selection_required", "needs_user_takeover")
    return replace(request, section=label)


def paired_decisions(
    choice: TableDecision | None,
) -> tuple[TableDecision | None, TableDecision | None]:
    if choice is None:
        return None, None
    if choice.source == "A" and not choice.prior and not choice.first_digest:
        return choice, None
    if (
        choice.source == "B"
        and choice.first_digest
        and (
            choice.prior is None
            or (
                choice.prior.source == "A"
                and not choice.prior.prior
                and not choice.prior.first_digest
            )
        )
    ):
        return choice.prior, choice
    raise ResearchStop("table_selection_required", "needs_user_takeover")


def narrow_pair(request: PairPreference, sections: tuple[str, str]) -> PairPreference:
    if (
        request.sections != ("", "")
        or not any(sections)
        or any(label and not section_name(label) for label in sections)
    ):
        raise ResearchStop("table_selection_required", "needs_user_takeover")
    return replace(request, sections=sections)


def selected_pair(
    request: PairPreference, goal: str, plan: Inquiry, details: dict[str, Any], args: dict[str, Any]
) -> PairPreference:
    if "confirmed_table_sha256" not in details:
        return request
    if (
        args.get("resume") != "last"
        or not args.get("compare_url")
        or not plan.metric_goal
        or not plan.comparison_basis
        or plan.table_mode != "comparison"
        or details["confirmed_table_sha256"] != proof(goal, plan)
    ):
        raise ResearchStop("evidence_mismatch")
    from .comparison_evidence import read_choices

    _, a, b = read_choices(plan)
    return narrow_pair(request, (a.metric_section, b.metric_section))


def proof(goal: str, plan: Inquiry) -> str:
    if plan.lookup_section:
        return fingerprint(
            [
                "lookup-choice",
                goal,
                plan.required_columns,
                plan.lookup_section,
                plan.lookup_catalogue,
            ]
        )
    if plan.comparison_basis:
        if plan.site_entries:
            return fingerprint(
                [
                    "site-table-choice",
                    goal,
                    plan.site_entries,
                    plan.metric_goal,
                    plan.comparison_basis,
                ]
            )
        return fingerprint(["pair-table-choice", goal, plan.metric_goal, plan.comparison_basis])
    return fingerprint(["table-choice", goal, plan.metric_section, plan.metric_goal])


def selected_request(
    request: _Request, goal: str, plan: Inquiry, details: dict[str, Any], args: dict[str, Any]
) -> _Request:
    if "confirmed_table_sha256" not in details:
        return request
    if (
        args.get("resume") != "last"
        or args.get("compare_url")
        or not plan.metric_goal
        or details["confirmed_table_sha256"] != proof(goal, plan)
    ):
        raise ResearchStop("evidence_mismatch")
    return narrowed(request, plan.metric_section)


def _eligible(t: dict[str, Any]) -> bool:
    return (
        not t.get("partial")
        and section_name(t.get("section"))
        and isinstance(t.get("columns"), list)
        and len(t["columns"]) >= 2
    )


def inventory(
    parent: str,
    catalogue: tuple[list[dict[str, Any]], str],
    *,
    route: tuple[DirectoryHop, ...] | None = None,
    proposal: str = "",
) -> str:
    if route is not None:
        # Revalidate every revealed menu and live parent-to-target hop.
        # The blind proposal must also stay fixed across the clarification.
        if not proposal or len(route) > 4 or (route and route[-1].target != parent):
            raise ResearchStop("checkpoint_source_changed", "needs_user_takeover")
        return fingerprint(["site-menu", parent, catalogue, [asdict(h) for h in route], proposal])
    return fingerprint([parent, catalogue])


def offer_tables(
    request: MetricRequest,
    parent: str,
    catalogue: tuple[list[dict[str, Any]], str],
    log: RunLog,
    reason: ResearchStop,
    *,
    route: tuple[DirectoryHop, ...] | None = None,
) -> None:
    """Only headings observed in one stable catalogue. Never pick on a user's behalf."""
    if (
        request.site != (route is not None)
        or (
            request.site
            and (log.table_source not in ("A", "B") or reason.code != "ambiguous_table_target")
        )
        or request.section
        or request.year
        or request.start_year
        or request.reduction
        or request.bounds
        or reason.code
        not in ("ambiguous_table_target", "shortlist_criterion_unclear", "table_rows_incomplete")
    ):
        return
    tables = catalogue[0]
    raw = log.table_sections or log.possible_sections
    if not raw or len(raw) > 5:
        return
    names = []
    for name in raw:
        if not section_name(name):
            continue
        batch = [t for t in tables if str(t.get("section", "")).casefold() == name.casefold()]
        if len(batch) == 1 and _eligible(batch[0]) and batch[0]["section"] == name:
            names.append(name)
    if not names or len(names) != len(set(names)):
        return
    log.table_catalogue = inventory(parent, catalogue, route=route, proposal=request.token)
    log.table_route = route
    log.table_options = names


def check_decision(
    choice: TableDecision,
    parent: str,
    catalogue: tuple[list[dict[str, Any]], str],
    log: RunLog,
    *,
    proposal: str = "",
) -> None:
    exact = [
        t for t in catalogue[0] if str(t.get("section", "")).casefold() == choice.label.casefold()
    ]
    if (
        not section_name(choice.label)
        or choice.catalogue
        != inventory(parent, catalogue, route=choice.site_route, proposal=proposal)
        or len(exact) != 1
        or not _eligible(exact[0])
        or exact[0]["section"] != choice.label
    ):
        raise ResearchStop("checkpoint_source_changed", "needs_user_takeover")
    log.add("confirm_table_section")
