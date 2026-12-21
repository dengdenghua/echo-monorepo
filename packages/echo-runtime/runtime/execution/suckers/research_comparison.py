"""Reproducible name comparison of two independently ranked public tables."""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any
from urllib.parse import urlsplit

from runtime.execution.misc.metric_intent import RankComparison
from runtime.execution.misc.paired_shortlist import PairPreference, PairQuestion, comparison_request

from .comparison_evidence import (
    EXTRA_FIELDS,
    combine_choices,
    extra_values,
    read_choices,
    supplements,
)
from .research_contract import (
    MAX_RANK_ROWS,
    MAX_SHORTLIST_ROWS,
    Finding,
    Inquiry,
    ResearchStop,
    fingerprint,
    indexed_table,
    table_row,
    validate_findings,
)
from .research_profiles import COLUMNS as PROFILE_COLUMNS
from .research_profiles import Profile, verify_profiles

TOPICS = ("榜单 A", "榜单 B")
HEADINGS = ("名称", "原值", "榜单", "榜内位置", "另一榜位置", "名称列", "指标列")
GAP_COLUMN = "名次差"
NO_MATCH = "未入选另一榜"
_LEGACY_NO_MATCH = "无同名项"


def _invalid() -> ResearchStop:
    return ResearchStop("comparison_mismatch", "verification_failed")


def matches_page(entry: str, actual: str) -> bool:
    """An optional trailing slash is the only path change allowed for this operation."""
    from .browser_research import normalized_entry

    origin = urlsplit(normalized_entry(entry))
    landing = urlsplit(normalized_entry(actual))
    return (
        origin.netloc == landing.netloc
        and origin.path.removesuffix("/") == landing.path.removesuffix("/")
        and origin.query == landing.query
    )


def in_site(entry: str, actual: str) -> bool:
    """A verified landing cannot move to another site or leave the entry subtree."""
    from .browser_research import _in_scope, normalized_entry

    try:
        start = normalized_entry(entry)
        target = normalized_entry(actual)
        return (
            target == actual
            and urlsplit(start).netloc == urlsplit(target).netloc
            and _in_scope(target, start)
        )
    except (ResearchStop, ValueError, TypeError, AttributeError):
        return False


def distinct_sites(first: str, second: str) -> bool:
    def host(value: str) -> str:
        return (urlsplit(value).hostname or "").rstrip(".").lower().removeprefix("www.")

    return bool(host(first) and host(second) and host(first) != host(second))


@dataclass(frozen=True)
class RankedPage:
    plan: Inquiry
    rows: list[Finding]
    profiles: tuple[Profile, ...] = ()
    site_entry: str = ""


def _project(page: RankedPage) -> list[tuple[str, str]]:
    plan, rows = page.plan, page.rows
    if (
        plan.table_mode != "column"
        or not plan.metric_goal
        or (plan.metric_section and not plan.shortlist)
    ):
        raise _invalid()
    validate_findings(plan, rows)
    return [(dict(row.fields)[plan.topics[0]], dict(row.fields)[plan.rank_column]) for row in rows]


def compare(
    first: RankedPage, second: RankedPage, *, rank_gap: bool = False, _missing: str = NO_MATCH
) -> tuple[Inquiry, list[Finding]]:
    """Keep both original values even when the labels, units or positions differ."""
    a, b = first.plan, second.plan
    metric_token = a.metric_goal
    basis: tuple[dict[str, Any], ...] = ()
    discover = False
    if (
        _missing not in (NO_MATCH, _LEGACY_NO_MATCH)
        or type(rank_gap) is not bool
        or (a.order, a.per_topic) != (b.order, b.per_topic)
    ):
        raise _invalid()
    if a.shortlist or b.shortlist:
        if first.profiles or second.profiles or not a.shortlist or not b.shortlist:
            raise _invalid()
        metric, basis = combine_choices(a, b)
        metric_token = metric.token
        discover = metric.site
    elif a.metric_goal != b.metric_goal:
        raise _invalid()
    left, right = _project(first), _project(second)
    for page in (first, second):
        if discover:
            if not page.site_entry or not in_site(page.site_entry, page.rows[0].source):
                raise _invalid()
        elif page.site_entry:
            raise _invalid()
    if second.profiles:
        raise _invalid()
    if first.profiles:
        verify_profiles(first.profiles, [s for s, _ in left], first.rows[0].source)
        left = [(p.name, value) for p, (_, value) in zip(first.profiles, left, strict=True)]
    groups = (left, right)
    if not distinct_sites(first.rows[0].source, second.rows[0].source):
        raise _invalid()
    positions = [{name: str(i) for i, (name, _) in enumerate(group, 1)} for group in groups]
    headings = list(HEADINGS) + ([GAP_COLUMN] if rank_gap else [])
    if first.profiles:
        headings.extend(PROFILE_COLUMNS)
    extras = supplements((a, b))
    for name in extras:
        headings.extend(EXTRA_FIELDS[name])
    result = []
    for side, page in enumerate((first, second)):
        for pos, (name, value) in enumerate(groups[side], 1):
            # No fuzzy, substring, alternate spelling or transliteration matches.
            other = positions[1 - side].get(name, _missing)
            cells = [
                name,
                value,
                "AB"[side],
                str(pos),
                other,
                page.plan.topics[0],
                page.plan.rank_column,
            ]
            if rank_gap:
                cells.append(str(abs(pos - int(other))) if other != _missing else "—")
            if first.profiles:
                if side == 0:
                    ref = first.profiles[pos - 1]
                    cells.extend((ref.original, ref.label, ref.link))
                else:
                    cells.extend((name, "—", "—"))
            if extras:
                cells.extend(extra_values(page.plan, page.rows[pos - 1], extras))
            result.append(table_row(TOPICS[side], headings, cells, page.rows[pos - 1].source))
    plan = Inquiry(
        TOPICS,
        a.per_topic,
        "number",
        a.order,
        table_only=True,
        table_mode="comparison",
        rank_column=HEADINGS[1],
        metric_goal=metric_token,
        comparison_basis=basis,
        site_entries=(first.site_entry, second.site_entry) if discover else (),
        rank_omitted=a.rank_omitted + b.rank_omitted,
        rank_gap=rank_gap,
        profiles=bool(first.profiles),
    )
    return plan, result


def validate_comparison(plan: Inquiry, rows: list[Finding]) -> str:
    """Decompose both sides and recompute every position, including apparent non-matches."""
    if plan.peer_digest:
        from .comparison_lookup import verify

        return verify(plan, rows)
    n = plan.per_topic
    if (
        type(n) is not int
        or type(plan.rank_gap) is not bool
        or type(plan.profiles) is not bool
        or not 1 <= n <= 10
        or len(rows) != 2 * n
        or type(plan.rank_omitted) is not int
        or not 0
        <= plan.rank_omitted
        <= 2 * ((MAX_SHORTLIST_ROWS if plan.comparison_basis else MAX_RANK_ROWS) - n)
        or not isinstance(plan.metric_goal, str)
        or not re.fullmatch("[0-9a-f]{64}", plan.metric_goal)
    ):
        raise _invalid()

    headings = (*HEADINGS, GAP_COLUMN) if plan.rank_gap else HEADINGS
    if plan.profiles:
        headings = (*headings, *PROFILE_COLUMNS)

    choices = read_choices(plan)[1:] if plan.comparison_basis != () else ()
    extras = supplements(choices)
    for note in extras:
        headings = (*headings, *EXTRA_FIELDS[note])

    def side(records: list[Finding], side_index: int, *, from_profiles: bool = False) -> RankedPage:
        selected = []
        profiles = []
        for record in records:
            if (
                not isinstance(record.fields, (list, tuple))
                or not all(
                    isinstance(item, (list, tuple))
                    and len(item) == 2
                    and all(isinstance(s, str) for s in item)
                    for item in record.fields
                )
                or tuple(k for k, _ in record.fields) != headings
            ):
                raise _invalid()
            name, value, _, _, _, key, measure = (v for _, v in record.fields[:7])
            if key.casefold() == measure.casefold():
                raise _invalid()
            if from_profiles:
                original, label, link = (v for _, v in record.fields[-3:])
                profiles.append(Profile(original, label, link, name))
                name = original
            labels = [key, measure]
            values = [name, value]
            for note in extras:
                if note in choices[side_index].shortlist_notes:
                    field, cell = EXTRA_FIELDS[note]
                    raw = dict(record.fields)
                    if raw[field].casefold() in {h.casefold() for h in labels}:
                        raise _invalid()
                    labels.append(raw[field])
                    values.append(raw[cell])
            selected.append(table_row(key, labels, values, record.source))
        inner = Inquiry(
            (selected[0].topic,),
            n,
            "number",
            plan.order,
            table_only=True,
            table_mode="column",
            rank_column=selected[0].fields[1][0],
            metric_goal=plan.metric_goal,
        )
        if choices:
            inner = choices[side_index]
            if any(
                tuple(k for k, _ in r.fields[:2]) != (inner.topics[0], inner.rank_column)
                for r in selected
            ):
                raise _invalid()
        return RankedPage(
            inner,
            selected,
            tuple(profiles),
            plan.site_entries[side_index] if plan.site_entries else "",
        )

    expected, joined = compare(
        side(rows[:n], 0, from_profiles=plan.profiles),
        side(rows[n:], 1),
        rank_gap=plan.rank_gap,
        # Preserve the exact spelling when checking already published workbooks.
        # Comparing all cells again rejects mixed spellings and invalid ranks.
        _missing=_LEGACY_NO_MATCH
        if any(r.fields[4][1] == _LEGACY_NO_MATCH for r in rows)
        else NO_MATCH,
    )
    original = [item.as_dict() for item in rows]
    # Omission counts concern unselected rows. They are bound by the page proof and index.
    # A JSON receipt represents tuples as arrays.
    if fingerprint({**expected.as_dict(), "rank_omitted": plan.rank_omitted}) != fingerprint(
        plan.as_dict()
    ) or fingerprint([item.as_dict() for item in joined]) != fingerprint(original):
        raise _invalid()
    return fingerprint(original)


def overlap(rows: list[Finding]) -> int:
    return sum(
        1
        for row in rows
        if row.topic == TOPICS[0] and row.fields[4][1] not in (NO_MATCH, _LEGACY_NO_MATCH)
    )


def separator_notice(rows: list[Finding], *, chinese: bool = True) -> str:
    """Flag a spelling difference for inspection, never an entity match.

    Use only verified, shortlisted names. Require one candidate per source,
    identical word sequences (including case), and no known exact counterpart
    even below the shortlist when the user requested full-table checks.
    """
    groups: dict[tuple[str, ...], list[Finding]] = {}
    for row in rows:
        name = row.fields[0][1]
        # Exclude numeric identifiers, ranges, punctuation and prose.
        if not 5 <= len(name) <= 56 or not re.fullmatch(
            r"[^\W\d_]+(?:[ \-‐‑][^\W\d_]+){1,5}", name
        ):
            continue
        key = tuple(re.split(r"[ \-‐‑]", name))
        if all(word.isalpha() for word in key):
            groups.setdefault(key, []).append(row)
    hints = []
    for group in groups.values():
        if len(group) != 2:
            continue
        a, b = group
        if (
            a.topic != TOPICS[0]
            or b.topic != TOPICS[1]
            or a.fields[0][1] == b.fields[0][1]
            or any(
                row.fields[4][1] not in (NO_MATCH, _LEGACY_NO_MATCH)
                or dict(row.fields).get("另一表全表名次", "—") != "—"
                for row in group
            )
        ):
            continue
        hints.append((a, b))
    if not hints:
        return ""
    # Source ranks identify the exact original rows without inserting any
    # new hyperlinks or copying a site's title into an instruction.
    a, b = hints[0]
    first, second = a.fields[0][1], b.fields[0][1]
    left, right = a.fields[3][1], b.fields[3][1]
    count = len(hints)
    if chinese:
        sample = f"A 第 {left} 名「{first}」和 B 第 {right} 名「{second}」"
        if count == 1:
            return sample + "仅空格或连字符不同，仍按原名分列。"
        return f"有 {count} 组名称仅空格或连字符不同，例如{sample}。各项仍按原名分列。"
    sample = f"A #{left} “{first}” and B #{right} “{second}”"
    if count == 1:
        return sample + " differ only in spacing or hyphenation. I kept them separate."
    return f"{count} pairs differ only in spacing or hyphenation, including {sample}. I kept them separate."


def widest_gap(rows: list[Finding]) -> tuple[int | None, list[Finding]]:
    """Take each verified match once. Missing matches and a zero distance differ."""
    gaps = [
        (abs(int(row.fields[3][1]) - int(row.fields[4][1])), row)
        for row in rows
        if row.topic == TOPICS[0] and row.fields[4][1] not in (NO_MATCH, _LEGACY_NO_MATCH)
    ]
    if not gaps:
        return None, []
    distance = max(value for value, _ in gaps)
    return distance, [row for value, row in gaps if value == distance]


def agrees(
    request: RankComparison | PairPreference,
    plan: Inquiry,
    rows: list[Finding],
    first: str,
    second: str,
) -> bool:
    """Bind a complete, already verified receipt to both requested pages, in user order."""
    if isinstance(request, PairPreference):
        try:
            m = read_choices(plan, request)[0]
            validate_comparison(plan, rows)
        except (ResearchStop, KeyError, ValueError, TypeError, AttributeError, IndexError):
            return False
    else:
        if plan.comparison_basis != ():
            return False
        m = request.metric
    return (
        plan.table_mode == "comparison"
        and plan.metric_goal == m.token
        and plan.rank_gap is request.rank_gap
        and plan.profiles is request.profiles
        and plan.order == m.order
        and plan.per_topic == m.count
        and len(rows) == 2 * m.count
        # A delegated decision has already passed check_shortlist on
        # both sides and validated the exact (possibly datum-bound) fields.
        and (
            isinstance(request, PairPreference)
            or all(len(r.fields) >= 7 and m.compatible_heading(r.fields[6][1]) for r in rows)
        )
        and (
            _sites_match(plan, first, second, rows)
            if isinstance(request, PairPreference) and request.preference.site
            else not plan.site_entries
            and matches_page(first, rows[0].source)
            and matches_page(second, rows[m.count].source)
        )
    )


def _sites_match(plan: Inquiry, first: str, second: str, rows: list[Finding]) -> bool:
    from .browser_research import normalized_entry

    try:
        return tuple(plan.site_entries) == (normalized_entry(first), normalized_entry(second)) and (
            in_site(first, rows[0].source) and in_site(second, rows[plan.per_topic].source)
        )
    except (TypeError, ValueError, ResearchStop):
        return False


def matches_call(args: dict[str, Any], report: dict[str, Any]) -> bool:
    """Never accept a normal ranking as the answer to a two-page request or vice versa."""
    from runtime.execution.misc.detail_intent import catalog_request, detail_request
    from runtime.execution.misc.guide_intent import reading_list
    from runtime.execution.misc.report_review_intent import split_hold

    from .research_annual_change import agrees as change_agrees
    from .research_reading import agrees as reading_agrees
    from .research_search import agrees as search_agrees
    from .research_search import request as search_request

    try:
        goal, hold = split_hold(args.get("goal", ""))
        details = report.get("verification", {}).get("details", {})
        if not isinstance(details, dict) or bool(hold) != ("confirmed_preview_sha256" in details):
            return False
        if hold and (
            not args.get("folder")
            or args.get("folder") != details.get("folder")
            or args.get("resume") != "last"
            or report["verification"].get("kind") != "office_report"
        ):
            return False
        from runtime.execution.misc.shortlist_intent import delegates_measure, shortlist_request
        from runtime.execution.misc.spoken_recommendation import direct_question, from_seal

        pair = comparison_request(goal)
        if isinstance(pair, PairQuestion):
            if not hold and (
                args.get("folder") or report.get("verification", {}).get("kind") == "office_report"
            ):
                return False
            pair = pair.recover(report["plan"].get("comparison_basis"))
            if not pair:
                return False
        paired = isinstance(pair, PairPreference)
        if report["plan"].get("lookup_section") or report["plan"].get("lookup_catalogue"):
            from .research_lookup_choice import matches_lookup

            return matches_lookup(goal, Inquiry(**report["plan"]), details, args)
        if paired and (
            not args.get("compare_url") or report["plan"].get("table_mode") != "comparison"
        ):
            return False
        if not paired and report["plan"].get("comparison_basis", ()) != ():
            return False
        spoken = direct_question(goal)
        if not paired and (
            delegates_measure(goal) or spoken or report["plan"].get("shortlist", ()) != ()
        ):
            from .browser_research import _in_scope, normalized_entry
            from .research_shortlist import check_shortlist

            if (
                spoken
                and not hold
                and (
                    args.get("folder")
                    or report.get("verification", {}).get("kind") == "office_report"
                )
            ):
                return False
            brief = (
                from_seal(spoken, report["plan"].get("shortlist"))
                if spoken
                else shortlist_request(goal)
            )
            if not brief or args.get("compare_url"):
                return False
            plan = Inquiry(**report["plan"])
            from .research_table_choice import selected_request

            brief = selected_request(brief, goal, plan, details, args)
            check_shortlist(plan, brief)
            rows = (
                indexed_table(plan, report["record_index"])
                if "record_index" in report
                else [Finding(**record) for record in report["records"]]
            )
            validate_findings(plan, rows)
            entry = normalized_entry(args["url"])
            if brief.pages > 1:
                # validate_findings has checked every ordinal and the
                # membership of every winner. Bind the first page to the
                # user even when all the winners came from later pages.
                first = plan.shortlist_sources[0]
                return len(rows) == brief.count and (
                    matches_page(entry, first) or (brief.site and in_site(entry, first))
                )
            return (
                len(rows) == brief.count
                and len({r.source for r in rows}) == 1
                and all(
                    matches_page(entry, r.source)
                    or (
                        brief.site
                        and urlsplit(normalized_entry(r.source)).netloc == urlsplit(entry).netloc
                        and _in_scope(r.source, entry)
                    )
                    for r in rows
                )
            )
        detail = detail_request(goal)
        catalog = catalog_request(goal)
        if (
            detail
            or catalog
            or report["plan"].get("detail_fields")
            or report["plan"].get("table_mode") == "catalog"
        ):
            from .browser_research import _in_scope, normalized_entry

            if not (catalog or detail) or args.get("compare_url"):
                return False
            plan = Inquiry(**report["plan"])
            if catalog:
                from .research_catalog import agrees as catalog_agrees
                from .research_catalog import matches_sources

                if not catalog_agrees(catalog, plan):
                    return False
            elif not detail or plan.table_mode != "column":
                return False
            else:
                m = detail.metric
                if (
                    tuple(plan.detail_fields) != detail.fields
                    or m.token != plan.metric_goal
                    or plan.per_topic != m.count
                    or plan.order != m.order
                    or not m.compatible_heading(plan.rank_column)
                ):
                    return False
            rows = (
                indexed_table(plan, report["record_index"])
                if "record_index" in report
                else [Finding(**record) for record in report["records"]]
            )
            validate_findings(plan, rows)
            entry = normalized_entry(args["url"])
            if catalog:
                return matches_sources(entry, rows)
            return len(rows) == m.count and all(
                matches_page(entry, row.source)
                or (
                    m.site
                    and urlsplit(normalized_entry(row.source)).netloc == urlsplit(entry).netloc
                    and _in_scope(row.source, entry)
                )
                for row in rows
            )
        search = search_request(goal)
        reading = reading_list(goal)
        if reading or report["plan"].get("table_mode") == "reading":
            return bool(
                reading
                and not args.get("compare_url")
                and reading_agrees(reading, Inquiry(**report["plan"]), args["url"])
            )
        if search or report["plan"].get("table_mode") == "search":
            return bool(
                search
                and not args.get("compare_url")
                and search_agrees(search, Inquiry(**report["plan"]), args["url"])
            )
    except (ValueError, TypeError, AttributeError, KeyError, ResearchStop):
        return False
    if not args.get("compare_url") and report["plan"].get("table_mode") != "comparison":
        from runtime.execution.misc.metric_intent import metric_request

        metric = metric_request(goal)
        if "confirmed_table_sha256" in details:
            from .research_table_choice import selected_request

            if not metric:
                return False
            try:
                metric = selected_request(metric, goal, Inquiry(**report["plan"]), details, args)
            except (TypeError, ValueError, KeyError, ResearchStop):
                return False
        if (
            metric
            and (
                metric.bounds
                or report["plan"].get("filters")
                or report["plan"].get("filter_column")
            )
        ) or report["plan"].get("metric_binding"):
            try:
                inquiry = Inquiry(**report["plan"])
                if not metric or not metric.agrees_with_bounds(
                    inquiry.conditions, inquiry.metric_binding
                ):
                    return False
            except (ValueError, TypeError, KeyError, AttributeError, ResearchStop):
                return False
        reduction = metric.reduction if metric else ""
        plan_data = report["plan"]
        if not change_agrees(metric, plan_data):
            return False
        if (
            metric
            and not metric.start_year
            and not metric.compatible_heading(plan_data.get("rank_column") or "")
        ):
            return False
        if not metric and not (plan_data.get("reduction") or plan_data.get("metric_goal")):
            return True
        return bool(
            metric
            and reduction == plan_data.get("reduction", "")
            and metric.token == plan_data.get("metric_goal")
            and metric.count == plan_data.get("per_topic")
            and metric.order == plan_data.get("order")
            and metric.section == plan_data.get("metric_section", "")
        )
    try:
        request = pair
        plan = Inquiry(**report["plan"])
        if not request or plan.table_mode != "comparison":
            return False
        if "confirmed_table_sha256" in details:
            from .research_table_choice import selected_pair

            if not isinstance(request, PairPreference):
                return False
            request = selected_pair(request, goal, plan, details, args)
        rows = (
            indexed_table(plan, report["record_index"])
            if "record_index" in report
            else [Finding(**record) for record in report["records"]]
        )
        return agrees(request, plan, rows, args["url"], args["compare_url"])
    except (ValueError, TypeError, KeyError, ResearchStop):
        return False
