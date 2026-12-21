"""Retain the two independent decisions behind a purpose-based name comparison."""

from __future__ import annotations

import re
import unicodedata
from dataclasses import replace
from typing import Any

from runtime.execution.misc.metric_intent import MetricRequest
from runtime.execution.misc.paired_shortlist import PairPreference
from runtime.execution.misc.purpose_quantities import requested_weather, weather_axis

from .research_contract import MAX_SHORTLIST_ROWS, Finding, Inquiry, ResearchStop, fingerprint


def _require(ok: bool) -> None:
    if not ok:
        raise ResearchStop("comparison_scope_mismatch", "verification_failed")


# A comparison is a projection, yet it must retain the source fields
# necessary to verify any claims about additional units or a source rank.
EXTRA_FIELDS = {
    "dual_units": ("另一单位列", "另一单位原值"),
    "source_rank": ("原表排名列", "原表排名"),
}


def supplements(plans: tuple[Inquiry, ...]) -> list[str]:
    return [name for name in EXTRA_FIELDS if any(name in p.shortlist_notes for p in plans)]


def extra_values(plan: Inquiry, row: Finding, names: list[str]) -> list[str]:
    from .shortlist_evidence import rank_heading
    from .unit_displays import verify

    result: list[str] = []
    for name in names:
        if name not in plan.shortlist_notes:
            result.extend(("—", "—"))
        elif name == "dual_units":
            other = verify([row], plan.rank_column, plan.shortlist[0], plan.shortlist[2])
            result.extend((other, dict(row.fields)[other]))
        elif name == "source_rank":
            items = [(h, v) for h, v in row.fields if h != plan.rank_column and rank_heading(h)]
            _require(len(items) == 1 and bool(re.fullmatch("[0-9]{1,7}", items[0][1])))
            result.extend(items[0])
    return result


def require_clear_ownership(plan: Inquiry, header: tuple[str, ...]) -> None:
    """Do not attribute a place's population to a different place on its row."""
    from .browser_research_metrics import _normal

    def member(label: str) -> str:
        name = _normal(label)
        for kind, vocab in (
            ("state", {"state", "province", "region", "州", "省"}),
            ("capital", {"capital", "capital city", "首府", "首都"}),
            ("city", {"city", "municipality", "城市"}),
            ("country", {"country", "country or territory", "国家"}),
        ):
            if name in vocab:
                return kind
        return ""

    field = _normal(plan.rank_column)
    owners = {k for h in header if (k := member(h))}
    if len(owners) > 1 and field in {"population", "residents", "人口", "人口数量", "常住人口"}:
        raise ResearchStop("comparison_subject_unclear", "needs_user_takeover")


def _choice(
    side: Inquiry, *, expected: PairPreference | None = None, index: int = 0
) -> MetricRequest:
    from .research_shortlist import check_shortlist

    request = check_shortlist(side, expected.on(index) if expected else None)
    _require(
        not request.bounds
        and side.site_entries == ()
        and side.peer_digest == ""
        and not side.conditions
        and side.comparison_basis == ()
        and bool(side.shortlist_basis)
        and "linked" not in side.shortlist_notes
        and side.topics[0] != side.rank_column
        and type(side.rank_omitted) is int
        and 0 <= side.rank_omitted <= MAX_SHORTLIST_ROWS - side.shortlist_basis[0]
    )
    return replace(request, section="")


def _unit(name: str) -> str:
    # Same property displayed in different compatible units is valid
    # for independent rankings, but a mass cannot corroborate a length.
    unit = unicodedata.normalize("NFKC", name.strip(" （）()"))
    for tag, pattern in (
        ("distance", r"km|cm|mm|m|mi|米|公里|千米"),
        ("area", r"km2|m2|mi2|ha|平方米|平方公里"),
        ("mass", r"g|kg|lb|克|千克|公斤"),
        ("time", r"ms|s|sec|min|hr|hours?|years?|秒|小时|分钟|年"),
        ("speed", r"km/h|m/s"),
    ):
        if re.fullmatch(pattern, unit):
            return tag
    return unit


def _shared(left: Inquiry, right: Inquiry, expected: PairPreference | None = None) -> MetricRequest:
    from runtime.execution.misc.metric_units import MEASURE_UNIT

    from .browser_research_metrics import _normal

    a = _choice(left, expected=expected)
    b = _choice(right, expected=expected, index=1)
    # The subject, purpose, direction and blind proposal must coincide.
    # A source-specific section may not change the proposed property.
    _require(a == b)
    x, y = left.rank_column, right.rank_column
    # Within-source rankings only. No arithmetic on numbers from two
    # sites. Distinct named dimensions need independent explicit evidence.
    if _normal(x) != _normal(y):
        axis = requested_weather(a.purpose)
        same_dimension = bool(axis and axis == weather_axis(x) == weather_axis(y))
        unitless_a = MEASURE_UNIT.sub("", _normal(x))
        unitless_b = MEASURE_UNIT.sub("", _normal(y))
        if not same_dimension and (
            not unitless_a
            or unitless_a != unitless_b
            or not _unit(_normal(x)[len(unitless_a) :])
            or _unit(_normal(x)[len(unitless_a) :]) != _unit(_normal(y)[len(unitless_b) :])
        ):
            raise ResearchStop("comparison_measure_unclear", "needs_user_takeover")
    return a


def combine_choices(
    left: Inquiry, right: Inquiry
) -> tuple[MetricRequest, tuple[dict[str, Any], ...]]:
    agreed = _shared(left, right)
    return agreed, (left.as_dict(), right.as_dict())


def read_choices(
    plan: Inquiry, expected: PairPreference | None = None
) -> tuple[MetricRequest, Inquiry, Inquiry]:
    raw = plan.comparison_basis
    try:
        _require(
            plan.table_mode == "comparison"
            and not plan.profiles
            and not plan.shortlist
            and isinstance(raw, (tuple, list))
            and len(raw) == 2
            and all(
                isinstance(data, dict)
                and "comparison_basis" not in data
                and data.get("table_mode") == "column"
                for data in raw
            )
        )
        a, b = Inquiry(**raw[0]), Inquiry(**raw[1])
        metric = _shared(a, b, expected)
        _require(
            plan.rank_omitted == a.rank_omitted + b.rank_omitted
            and plan.per_topic == metric.count
            and (
                plan.site_entries == ()
                if not metric.site
                else isinstance(plan.site_entries, (list, tuple))
                and len(plan.site_entries) == 2
                and all(isinstance(s, str) and s for s in plan.site_entries)
            )
            and plan.order == metric.order
            and plan.metric_goal == metric.token
            and (expected is None or expected.rank_gap is plan.rank_gap)
            and (expected is None or expected.peer_lookup is bool(plan.peer_digest))
            and fingerprint((a.as_dict(), b.as_dict())) == fingerprint(raw)
        )
    except (AttributeError, IndexError, KeyError, TypeError, ValueError, OverflowError) as exc:
        raise ResearchStop("comparison_scope_mismatch", "verification_failed") from exc
    return metric, a, b


def purpose_caption(plan: Inquiry, *, chinese: bool = True) -> str:
    from .shortlist_evidence import describe_notes

    metric, a, b = read_choices(plan)
    if chinese:
        direction = "从高到低" if plan.order == "highest" else "从低到高"
        parts = [f"按「{metric.purpose}」分别{direction}排序。"]
        for k, s in (("A", a), ("B", b)):
            section = f"「{s.metric_section}」" if s.metric_section else ""
            parts.append(f"{k} {section}采用 {s.rank_column}，{describe_notes(s)}。")
        return "".join(parts)
    direction = "highest first" if plan.order == "highest" else "lowest first"
    parts = [f"For “{metric.purpose}”, I ranked each list independently, {direction}."]
    for k, s in (("A", a), ("B", b)):
        section = f" in “{s.metric_section}”" if s.metric_section else ""
        parts.append(f"{k} uses {s.rank_column}{section}. {describe_notes(s, chinese=False)}")
    return " ".join(parts)
