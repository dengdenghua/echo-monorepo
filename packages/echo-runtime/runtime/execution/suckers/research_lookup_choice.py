"""Confirm one named table in a two-heading lookup and pin its visible context."""

from __future__ import annotations

import re
from typing import TYPE_CHECKING, Any

from runtime.execution.misc.metric_intent import section_name

from .browser_research_dom import visible_headings
from .browser_research_tabs import check_tab_page
from .research_contract import Inquiry, ResearchStop, RunLog, TableDecision, fingerprint
from .research_rows import bound_rows
from .research_table_choice import inventory, proof

if TYPE_CHECKING:
    from .browser_research_directory import DirectoryHop


def _label(text: object) -> str:
    if not isinstance(text, str):
        return ""
    if section_name(text):
        return text
    # A reference number or short qualifier in parentheses may contain
    # punctuation inappropriate for a reply. Keep only the visible prefix.
    # The complete heading must remain unchanged in the private catalogue.
    short = re.fullmatch(r"([^()（）]{1,48})(?:（([^()（）]{1,48})）|\(([^()（）]{1,48})\))", text)
    if (
        short
        and len(text) <= 70
        and section_name(short[1].rstrip())
        and not re.search(r"//|[/，,]{2}", text)
        and section_name(" ".join(re.sub(r"[/，,]", " ", text).split()))
    ):
        return short[1].rstrip()
    return ""


def _eligible(options: list[dict[str, Any]], fields: tuple[str, ...]) -> dict[str, dict[str, Any]]:
    matches = {}
    if len(fields) != 2:
        return {}
    for entry in options:
        columns = [s.casefold() for s in entry.get("columns", ())]
        if not all(f.casefold() in columns for f in fields):
            continue
        title = _label(entry.get("section"))
        if (
            not title
            or not all(columns)
            or entry.get("partial")
            or len(columns) != len(set(columns))
            or sum(_label(other.get("section")).casefold() == title.casefold() for other in options)
            != 1
        ):
            return {}
        matches[title] = entry
    return matches if 2 <= len(matches) <= 5 else {}


def offer_lookup(
    page: Any,
    parent: str,
    fields: tuple[str, ...],
    log: RunLog,
    reason: ResearchStop,
    *,
    route: tuple[DirectoryHop, ...] | None,
) -> None:
    if reason.code != "ambiguous_table_target" or not 2 <= reason.matching_tables <= 5:
        return
    check_tab_page(page, parent)
    catalogue = visible_headings(page, lookup=True)
    names = _eligible(catalogue[0], fields)
    if len(names) != reason.matching_tables or visible_headings(page, lookup=True) != catalogue:
        return
    check_tab_page(page, parent)
    log.table_catalogue = inventory(parent, catalogue, route=route, proposal=fingerprint(fields))
    log.table_options = list(names)
    log.table_sections = list(names)
    log.table_route = route


def confirm_lookup(
    page: Any,
    parent: str,
    fields: tuple[str, ...],
    choice: TableDecision,
    log: RunLog,
) -> tuple[dict[str, Any], str]:
    """The answer narrows the live options to one. No new topic or URL."""
    check_tab_page(page, parent)
    catalogue = visible_headings(page, lookup=True)
    check_tab_page(page, parent)
    if choice.catalogue != inventory(
        parent, catalogue, route=choice.site_route, proposal=fingerprint(fields)
    ):
        raise ResearchStop("checkpoint_source_changed", "needs_user_takeover")
    selected = _eligible(catalogue[0], fields).get(choice.label)
    if not selected:
        raise ResearchStop("checkpoint_source_changed", "needs_user_takeover")
    log.add("confirm_table_section")
    # The model sees just the eligible headers, never the unshortened
    # section text or an ordinal into the original catalogue.
    option = {"id": 1, "caption": choice.label, "columns": selected["columns"]}
    return option, fingerprint([parent, fields, catalogue])


def lookup_heading(page: Any, parent: str, plan: Inquiry) -> str:
    """Resolve the exact heading again on every extraction and revalidation."""
    if not plan.lookup_section:
        return ""
    fields = tuple(plan.required_columns)
    catalogue = visible_headings(page, lookup=True)
    if fingerprint([parent, fields, catalogue]) != plan.lookup_catalogue:
        raise ResearchStop("checkpoint_source_changed", "needs_user_takeover")
    item = _eligible(catalogue[0], fields).get(plan.lookup_section)
    if not item or not isinstance(item.get("section"), str):
        raise ResearchStop("checkpoint_source_changed", "needs_user_takeover")
    return str(item["section"])


def matches_lookup(goal: str, plan: Inquiry, details: dict[str, Any], args: dict[str, Any]) -> bool:
    """For publication, require the original two headings and confirmed scope."""
    lookup = bound_rows(goal)
    return bool(
        lookup
        and lookup.other
        and lookup.pair == tuple(plan.required_columns)
        and lookup.count == plan.per_topic
        and lookup.across_sections == plan.across_sections
        and plan.table_mode == "column"
        and not plan.metric_goal
        and section_name(plan.lookup_section)
        and re.fullmatch(r"[a-f0-9]{64}", plan.lookup_catalogue)
        and args.get("resume") == "last"
        and not args.get("compare_url")
        and details.get("confirmed_table_sha256") == proof(goal, plan)
    )
