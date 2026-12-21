"""Duration ranking must hold for the full source, a retained prefix and a cold replay."""

from __future__ import annotations

from dataclasses import replace

import pytest

from runtime.evals._computer_shortlist_cases import elapsed_cases
from runtime.evals._research_grade import _elapsed_reference
from runtime.execution.misc.shortlist_intent import Shortlist, shortlist_request
from runtime.execution.suckers.research_contract import (
    Inquiry,
    ResearchStop,
    table_row,
    validate_findings,
)
from runtime.execution.suckers.research_predicates import proposal_value, ranking_value
from runtime.execution.suckers.research_shortlist import check_shortlist, proposed_metric
from runtime.execution.suckers.shortlist_duration import minutes, requested
from runtime.execution.suckers.shortlist_evidence import annotate, describe_notes, ranking

ROOT = "https://travel.example.org/routes/"


@pytest.mark.parametrize(
    "cell,total",
    [
        ("48m", 48),
        ("90min", 90),
        ("105 minutes", 105),
        ("1h", 60),
        ("1h 7m", 67),
        ("0h 30m", 30),
        ("1h01m", 61),
        ("2 hours 5 minutes", 125),
        ("15 hr 07 min", 907),
        ("25 hrs", 1500),
        ("1小时25分钟", 85),
        ("3小时", 180),
        ("45分", 45),
    ],
)
def test_compound_duration_only_in_requested_comparison(cell, total):
    assert minutes(cell)[0] == total
    with pytest.raises(ValueError):
        ranking_value(cell, "Speed")
    with pytest.raises(ValueError):
        proposal_value(cell, "Speed")


@pytest.mark.parametrize(
    "raw",
    [
        "m",
        "−2h",
        "2h -19m",
        "+2h",
        "00m",
        "1h 60m",
        "1h 80m",
        "2 h 001m",
        "1h 2h",
        "50m 1h",
        "1m/s",
        "39H",
        "30M",
        "1h ago",
        "about 45min",
        "1h (UTC)",
        "2.5h",
        "1h 9分钟",
        "1小时5m",
        "1:39",
        "21:05:00",
        "1h–2h",
        "1h 2m 3s",
        "9 km",
        "50 m",
        "9",
        "a" * 1000,
        "—",
        "",
        "4PM",
        "23mm",
        "80%",
        "15:00 departure",
        "undefined",
    ],
)
def test_time_intervals_offsets_lengths_and_incomplete_cells_fail_closed(raw):
    with pytest.raises(ValueError):
        minutes(raw)


def test_independent_grader_uses_physical_duration_and_rejects_other_formats():
    for hours in range(25):
        for m in range(60):
            if hours or m:
                text = f"{hours}h {m:02}m"
                assert _elapsed_reference(text) == minutes(text)[0] == hours * 60 + m
    for malformed in ("—", "1:05", "2h 60m", "0m", "3m 4h", "1h 20s", "−3h", "17 miles"):
        with pytest.raises(ValueError):
            _elapsed_reference(malformed)


def _make(column="Fastest", proposal="Journey time", *, notes=("elapsed",), limit=2):
    brief = Shortlist("I prefer a shorter journey time on the fastest service", "routes", limit)
    metric = brief.propose({"order": "lowest", "measure": proposal})
    return Inquiry(
        ("Route",),
        limit,
        "number",
        "lowest",
        table_only=True,
        table_mode="column",
        rank_column=column,
        metric_goal=metric.token,
        shortlist=brief.seal(metric, "Route", column, notes=notes),
        shortlist_notes=notes,
    )


def _records(pairs):
    return [
        table_row(
            "Route",
            ["Route", "Speed", "Fastest", "Typical"],
            [f"Trip {i}", str(80 - i), a, b],
            ROOT,
        )
        for i, (a, b) in enumerate(pairs)
    ]


def test_stable_ties_exact_original_labels_and_sealed_readback():
    plan = _make()
    rows = _records([("1h 03m", "1h 07m"), ("55m", "1h 17m"), ("38m", "47m"), ("55m", "56m")])
    check_shortlist(plan)
    full = annotate(plan, rows, "")
    ordered, _, tied = ranking(full, rows)
    assert tied and full.shortlist_notes == ("elapsed", "tied")
    assert full.shortlist_basis == (4,)
    assert "总分钟数" in describe_notes(full)
    assert "in minutes" in describe_notes(full, chinese=False)
    assert ordered == [rows[2], rows[1], rows[3], rows[0]]
    assert validate_findings(full, ordered[:2])
    with pytest.raises(ResearchStop, match="incorrect_numeric_order"):
        validate_findings(full, ordered[1::-1])
    with pytest.raises(ResearchStop):
        validate_findings(replace(full, shortlist_notes=("tied",)), ordered[:2])
    # Source revalidation cannot use the retained-prefix exception for 'm'.
    with pytest.raises(ResearchStop, match="measure_unit_mismatch"):
        ranking(full, ordered[:2])


@pytest.mark.parametrize(
    "bad",
    [("3h 60m", "4h 30m"), ("10:10", "11:15"), ("1h 30m", "1h 12m"), ("23m", "—"), ("–", "2h")],
)
def test_unselected_row_or_a_conflicting_time_statistic_stops_the_entire_plan(bad):
    with pytest.raises(ResearchStop):
        annotate(_make(), _records([("1h", "2h"), ("55m", "1h 15m"), bad]), "")


def test_abbreviated_headings_require_an_independent_statistic():
    rows = [table_row("Route", ["Route", "Fastest", "Speed"], ["A", "1h 5m", "75"], ROOT)]
    with pytest.raises(ResearchStop):
        ranking(_make(), rows)


def test_implicit_minutes_require_a_duration_unit_somewhere_in_the_column():
    with pytest.raises(ResearchStop, match="measure_unit_mismatch"):
        annotate(_make(), _records([("12m", "25m"), ("31m", "44m"), ("35m", "41m")]), "")


def test_clock_time_and_competing_duration_cannot_replace_the_requested_metric():
    goal = requested("I prefer a longer flight time from Rome")
    assert goal and goal.order == "highest" and goal.accepts("Flight from Rome")
    assert not goal.accepts("Flight time (from Paris)") and not goal.accepts("Time difference")
    assert not goal.accepts("Arrival time") and not goal.accepts("Flight time")
    assert requested("I prefer faster trains") is None
    assert requested("I want a shorter distance") is None
    contradicted = requested("I do not want a shorter flight time")
    assert contradicted and not contradicted.accepts("Flight duration")
    chinese = requested("我喜欢片长更短的电影")
    assert chinese and chinese.accepts("Runtime") and not chinese.accepts("Release date")
    assert not chinese.accepts("Flight time")
    for name in ("Speed", "Typical", "Departure time", "Time difference", "Fastest speed"):
        with pytest.raises(ResearchStop, match="evidence_mismatch"):
            check_shortlist(_make(name))
    with pytest.raises(ResearchStop):
        check_shortlist(_make(notes=()))
    brief = Shortlist("I want a shorter typical journey time", "routes", 2)
    for measure, order in (
        ("Speed", "lowest"),
        ("Duration", "highest"),
        ("Fastest time", "lowest"),
    ):
        with pytest.raises(ValueError):
            proposed_metric(brief, {"measure": measure, "order": order})


def test_approximation_is_a_printed_disclosure_not_a_previsit_guess():
    films = requested("I prefer a longer runtime")
    assert films and films.accepts("Runtime (approx.)")
    assert not films.accepts("Runtime (approx.)", blind=True)
    assert not films.accepts("Speed (approx.)")
    assert not films.accepts("Runtime (forecast)")
    assert not films.accepts("Runtime (approx.) (approx.)")
    exact = requested("I prefer films with a longer exact runtime")
    assert exact and exact.accepts("Runtime") and not exact.accepts("Runtime (approx.)")


def test_destination_is_a_noun_but_does_not_hide_an_explicit_filter():
    template = "我想找飞行时间更短的目的地，帮我选 3 个{}，指标你来定。"
    for label in ("目的地", "旅游目的地"):
        task = shortlist_request(template.format(label))
        assert task and task.entity == label
    for label in ("便宜的目的地", "最好的目的地", "目的地的酒店", "目的地和城市", "仅欧洲目的地"):
        assert shortlist_request(template.format(label)) is None


def test_elapsed_transfer_tracks_hidden_permutations_and_source_drift():
    items = elapsed_cases(12195738)
    assert len(items) == 32 and items == elapsed_cases(12195738) and items != elapsed_cases(95423)
    assert items[0].pages == items[1].pages and items[0].answer != items[1].answer
    for yes, no in zip(items[:16], items[16:], strict=True):
        assert yes.purpose == no.purpose and not yes.reject and no.reject
        assert yes.drift != yes.pages[yes.target] and yes.pages != no.pages
        assert yes.answer == no.answer
        rule = requested(yes.purpose)
        assert rule and rule.accepts(yes.metric)
        assert rule.order == ("highest" if yes.descending else "lowest")


def test_a_deliberately_resealed_speed_proposal_cannot_satisfy_a_time_request():
    with pytest.raises(ResearchStop, match="evidence_mismatch"):
        check_shortlist(_make(proposal="Speed"))


@pytest.mark.parametrize(
    "goal, label",
    [
        ("I want a shorter flight time", "Time difference"),
        ("I want a shorter typical journey time", "Fastest"),
        ("I prefer a longer runtime", "Start time"),
        ("I prefer a longer flight time from Milan", "Flight from Milan City"),
        ("I want a shorter flight time", "Flight time (km)"),
        ("我喜欢片长更长的电影", "上映时间"),
        ("我希望飞行时长更短", "时差"),
        ("我希望通常用时更短", "最快用时"),
        ("我希望最快班次用时更短", "平均用时"),
    ],
)
def test_measurement_guard_is_independent_of_model_votes(goal, label):
    requirement = requested(goal)
    assert requirement and not requirement.accepts(label)


def test_two_visible_synonyms_cannot_be_ranked_implicitly():
    brief = Shortlist("I prefer a shorter flight time", "destinations", 1)
    metric = brief.propose({"measure": "Flight time", "order": "lowest"})
    notes = ("elapsed",)
    plan = Inquiry(
        ("Destination",),
        1,
        "number",
        "lowest",
        table_only=True,
        table_mode="column",
        rank_column="Flight time",
        metric_goal=metric.token,
        shortlist=brief.seal(metric, "Destination", "Flight time", notes=notes),
        shortlist_notes=notes,
    )
    rows = [
        table_row(
            "Destination",
            ["Destination", "Flight time", "Flight duration"],
            ["Berlin", "1h 15m", "2h 10m"],
            ROOT,
        )
    ]
    with pytest.raises(ResearchStop, match="ambiguous_numeric_column"):
        annotate(plan, rows, "")


def test_an_explicit_duration_request_keeps_both_time_statistics_for_the_model():
    rule = requested("I want a shorter typical journey time")
    assert rule and rule.menu(["Typical", "Speed", "One-way fare", "Fastest", "Distance"]) == [
        "Typical",
        "Fastest",
    ]
