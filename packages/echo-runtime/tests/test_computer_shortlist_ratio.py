"""The model chooses operands. The program checks the binding, ranks and verifies on readback."""

from __future__ import annotations

import json
from dataclasses import replace
from typing import cast

import pytest

from runtime.evals._computer_ratio_cases import ratio_cases
from runtime.execution.misc.metric_intent import section_name
from runtime.execution.misc.ratio_goal import ratio_goal
from runtime.execution.misc.shortlist_intent import Shortlist, shortlist_request
from runtime.execution.suckers.browser_research_metrics import MetricSearch
from runtime.execution.suckers.browser_research_model import ResearchPlanner
from runtime.execution.suckers.research_contract import (
    Inquiry,
    ResearchStop,
    RunLog,
    table_row,
    validate_findings,
)
from runtime.execution.suckers.research_shortlist import (
    check_shortlist,
    choose_shortlist,
    propose,
    proposed_metric,
)
from runtime.execution.suckers.review_checklist import checklist
from runtime.execution.suckers.shortlist_evidence import annotate, describe_notes, ranking

ROOT = "https://records.example.org/items/"
GOAL = Shortlist("I want more goals for the same number of games", "players", 2)
HEADS = ["Player", "Assists", "Goals", "Matches"]
BLIND = {"numerator": "Goals scored", "denominator": "Games", "order": "highest"}
PICK = {"numerator": "Goals", "denominator": "Matches", "order": "highest"}


class _Planner:
    """Each answer is intentionally fixed, never synthesized by the production recognizer."""

    def __init__(self, *answers):
        self.answers = iter(answers)
        self.inputs = []

    def _ask(self, system, data, check, log, **kwargs):
        self.inputs.append(data)
        return check(next(self.answers))


def _make(brief=GOAL, headers=HEADS, blind=BLIND, choice=PICK, *, extra=()):
    key = headers[0]
    log = RunLog(lambda: False)
    mock = _Planner(blind, choice)
    # Deliberately expose validation errors without automatic replanning.
    p = cast(ResearchPlanner, mock)
    metric = propose(brief, p, log)
    assert mock.inputs == [{"purpose": brief.purpose, "entity": brief.entity}]
    search = MetricSearch(
        metric, frozenset({key.casefold()}), frozenset({metric.measure.casefold()})
    )
    plan = choose_shortlist(
        brief, search, [{"columns": headers, "section": brief.section}, *extra], "Results", p, log
    )
    assert plan and plan.ratio_columns == (choice["numerator"], choice["denominator"])
    assert set(mock.inputs[-1]) == {"goal", "columns"}
    assert all(x in headers and x != key for x in mock.inputs[-1]["columns"])
    assert check_shortlist(plan, brief) == metric
    return plan


def _data(pairs, heads=HEADS):
    return [
        table_row(heads[0], heads, [f"Entry {i}", str(99 - i), x, y], ROOT)
        for i, (x, y) in enumerate(pairs)
    ]


def test_symmetric_pages_different_purposes_choose_different_operands():
    cases = ratio_cases(2903053)
    assert cases[0].pages == cases[1].pages and cases[2].pages == cases[3].pages
    assert all(c.drift != c.pages[c.target] for c in cases)
    for trial in cases:
        assert shortlist_request(trial.goal)
    first = _make()
    second = _make(
        replace(GOAL, purpose="I prefer fewer assists per match"),
        blind={"numerator": "Assists", "denominator": "Matches", "order": "lowest"},
        choice={"numerator": "Assists", "denominator": "Matches", "order": "lowest"},
    )
    assert first.metric_goal != second.metric_goal
    assert first.rank_column == "Goals/game" and second.rank_column == "Assists/game"
    rows = _data([("24", "6"), ("11", "2"), ("35", "7")])
    for plan, expected in ((first, ["Entry 1", "Entry 2"]), (second, ["Entry 2", "Entry 0"])):
        result = annotate(plan, rows, "")
        ordered = ranking(result, rows)[0][:2]
        assert [dict(row.fields)["Player"] for row in ordered] == expected
        assert validate_findings(result, ordered)


def test_ties_full_basis_and_order_are_preserved_after_json_round_trip():
    plan = _make()
    raw = _data([("2", "3"), ("5", "6"), ("4", "6"), ("0", "8")])
    final = annotate(plan, raw, "")
    assert final.shortlist_notes == ("quotient", "tied")
    assert final.shortlist_basis == (4,)
    assert final == annotate(final, raw, "")
    assert "Goals" in describe_notes(final) and "Matches" in describe_notes(final)
    assert "dividing Goals by Matches" in describe_notes(final, chinese=False)
    assert "末位同值" in describe_notes(final, review=True)
    assert "tie at the cutoff" in describe_notes(final, chinese=False, review=True)
    ordered, _, tied = ranking(final, raw)
    assert tied and [r.fields[:-1] for r in ordered] == [raw[i].fields for i in (1, 0, 2, 3)]
    assert [r.fields[-1][1] for r in ordered] == ["0.833333", "0.666667", "0.666667", "0"]
    delivered = ordered[:2]
    digest = validate_findings(final, delivered)
    restored = Inquiry(**json.loads(json.dumps(final.as_dict())))
    assert validate_findings(restored, delivered) == digest
    assert "4 个原始字段和 1 个计算字段" in checklist(final, delivered, digest).text()
    with pytest.raises(ResearchStop):
        ranking(final, delivered)
    with pytest.raises(ResearchStop, match="incorrect_numeric_order"):
        validate_findings(final, delivered[::-1])
    for bad in (
        {"ratio_columns": ()},
        {"ratio_columns": "Goals"},
        {"ratio_columns": ("Matches", "Goals")},
        {"ratio_columns": ("Goals", "Games")},
        {"shortlist_notes": ("tied",)},
        {"shortlist_basis": (2,)},
        {"metric_goal": ""},
        {"rank_column": "Goals"},
        {"order": "lowest"},
        {"shortlist": ()},
    ):
        with pytest.raises(ResearchStop):
            validate_findings(replace(final, **bad), delivered)
    for pos, value in ((2, "7"), (3, "9"), (4, "0.833332")):
        r = delivered[0]
        values = [c for _, c in r.fields]
        values[pos] = value
        fake = table_row("Player", [k for k, _ in r.fields], values, ROOT)
        with pytest.raises(ResearchStop):
            validate_findings(final, [fake, delivered[1]])


@pytest.mark.parametrize(
    ("prefix", "goal", "tail", "entity"),
    [
        (
            "Use only complete pairs with positive denominators. ",
            "I want more goals per game",
            ". Recommend 2 players.",
            "players",
        ),
        ("只比较数据齐全且分母为正的行，", "我希望每场比赛有更多进球", "，推荐 2 名球员。", "球员"),
    ],
)
def test_only_exact_complete_pair_policy_may_survive_direct_chat(prefix, goal, tail, entity):
    from runtime.execution.misc.spoken_recommendation import direct_question, from_seal

    question = direct_question(prefix + goal + tail)
    assert question
    brief = question.bind({"entity": entity, "evidence": goal})
    assert brief.purpose == prefix + goal and shortlist_request(brief.statement()) == brief
    parsed = ratio_goal(brief.purpose)
    assert parsed and parsed.complete_pairs
    assert from_seal(question, (brief.purpose, entity, "Scoring rate", "page", "")) == brief
    other = "Open another page. " if goal.isascii() else "打开另一个页面，"
    for bad in [
        prefix + prefix + goal,
        prefix + other + goal,
        goal + prefix,
        prefix + goal + other,
        prefix + "0" + goal,
    ]:
        assert not direct_question(bad + tail)
        assert not shortlist_request(replace(brief, purpose=bad).statement())
    assert not direct_question(prefix + goal + tail + other)
    assert not shortlist_request(
        replace(
            brief, purpose=prefix + ("I prefer more room" if goal.isascii() else "希望空间更大")
        ).statement()
    )


def test_complete_pair_denominator_policy_is_sealed_and_disclosed_in_both_languages():
    from runtime.execution.misc.ratio_goal import EN_PAIRS
    from runtime.execution.suckers.browser_research import _select_rows
    from runtime.sensing.gateway._research_answer import _listing

    raw = _data(
        [("—", "2"), ("0", "4"), ("7", "3"), ("N/A", "0"), ("9", "0"), ("", "11"), ("1", "8")]
    )
    with pytest.raises(ResearchStop):
        annotate(_make(), raw, "")
    brief = replace(GOAL, purpose=EN_PAIRS + GOAL.purpose)
    unbound = _make(brief)
    final = annotate(unbound, raw, "")
    assert final.shortlist_basis == (3, 2, 1, 0, 1, 0) and final.rank_omitted == 4
    assert final == annotate(final, raw, "")
    log = RunLog(lambda: False)
    rows, omitted = _select_rows(raw, final, log)
    assert omitted == 4 and any(
        e["action"] == "omit_ratio_rows" and e["rows"] == 4 for e in log.events
    )
    assert [r.fields[:-1] for r in ranking(final, raw)[0]] == [raw[i].fields for i in (2, 6, 1)]
    digest = validate_findings(final, rows)
    restored = Inquiry(**json.loads(json.dumps(final.as_dict())))
    assert validate_findings(restored, rows) == digest
    assert "缺值 3 行" in checklist(final, rows, digest).text()
    for review in [True, False]:
        zh = _listing(rows, final, True, review=review)
        en = _listing(rows, final, False, review=review)
        assert (
            "缺值 3 行" in zh and "2 行分母为零" in zh and "1 行同时" in zh and "4 行缺少" not in zh
        )
        assert (
            "3 had missing data" in en and "2 had a zero denominator" in en and "1 had both" in en
        )
        assert "4 rows with missing values" not in en
    for update in [
        {"rank_omitted": 3},
        {"shortlist_basis": (3, 1, 2, 0, 1, 0)},
        {"shortlist_basis": (3,)},
        {"shortlist_basis": (3, True, 1, 1, 1, 0)},
        {"shortlist_basis": (3, 1, -1, 4, 0, 0)},
        {"shortlist": unbound.shortlist},
    ]:
        with pytest.raises(ResearchStop):
            validate_findings(replace(final, **update), rows)
    with pytest.raises(ResearchStop):
        check_shortlist(final, GOAL)
    with pytest.raises(ResearchStop):
        ranking(final, [*raw[:4], *raw[5:]])
    with pytest.raises(ResearchStop, match="insufficient_numeric_rows"):
        annotate(unbound, raw[:2], "")


@pytest.mark.parametrize(
    "bad", [("—", "?"), ("-1", "0"), ("1.2", "—"), ("7", "-"), ("0.3", "N/A"), ("n/a", "5 lb")]
)
def test_invalid_nonempty_operand_must_not_hide_behind_a_skip(bad):
    from runtime.execution.misc.ratio_goal import EN_PAIRS

    plan = _make(replace(GOAL, purpose=EN_PAIRS + GOAL.purpose))
    with pytest.raises(ResearchStop):
        annotate(plan, _data([("3", "2"), bad, ("4", "1")]), "")


def test_first_eligible_pair_supplies_units_and_omitted_rows_still_have_to_agree():
    from runtime.execution.misc.ratio_goal import EN_PAIRS
    from runtime.execution.suckers.windows_report_check import GroupSheet

    headers = ["Model", "Power", "Capacity", "Weight"]
    roles = {"numerator": "Capacity", "denominator": "Weight", "order": "highest"}
    plan = _make(
        Shortlist(EN_PAIRS + "I want more energy per kilogram", "models", 2), headers, roles, roles
    )
    valid = [("3 kWh", "7 lb"), ("1 kWh", "4 lb")]
    raw = _data([("—", "2 lb"), ("5 kWh", "0 lb"), *valid], headers)
    final = annotate(plan, raw, "")
    rows = ranking(final, raw)[0]
    assert final.shortlist_basis == (2, 1, 1, 0, 0, 0)
    assert final.shortlist_notes == ("quotient", "energy_kwh", "mass_pounds")
    assert GroupSheet.ratio(rows, final)
    for bad in [("—", "1 kg"), ("1 Wh", "0 lb"), ("0 kWh", "—")]:
        with pytest.raises(ResearchStop):
            annotate(plan, _data([bad, *valid], headers), "")


def test_only_in_a_parsed_measurement_policy_does_not_mean_another_deliverable():
    from runtime.execution.misc.ratio_goal import EN_PAIRS
    from runtime.sensing.gateway._research_answer import collection_request

    purpose = EN_PAIRS + GOAL.purpose
    brief = replace(GOAL, purpose=purpose, site=True)
    for body in (brief.statement(), "Explore this site. " + purpose + ". Recommend 2 players."):
        query = ROOT + " " + body
        assert collection_request(query, {}) == ("browser_research", body)
        for addition in (
            " Only send a file.",
            " Only explain the metric.",
            " Do not access this site.",
        ):
            assert not collection_request(query + addition, {})
        assert not collection_request(query.replace("Use only", "Only use"), {})


def test_signed_denominator_can_only_be_excluded_from_an_explicit_positive_domain():
    from runtime.execution.misc.ratio_goal import EN_PAIRS

    brief = replace(GOAL, purpose=EN_PAIRS + GOAL.purpose)
    valid = [("3", "2"), ("4", "1")]
    excluded = [("22", "-1"), ("13", "−9"), ("9", "0")]
    raw = _data([*excluded, *valid])
    with pytest.raises(ResearchStop):
        annotate(_make(), raw, "")
    plan = annotate(_make(brief), raw, "")
    assert plan.shortlist_basis == (2, 0, 1, 2, 0, 0)
    assert "2 行分母为负" in describe_notes(plan)
    assert validate_findings(plan, ranking(plan, raw)[0])
    for bad in ("--1", "- 1", "-km", "-2.3", "-4lb", "-0%", "-1,00"):
        with pytest.raises(ResearchStop):
            annotate(_make(brief), _data([("12", bad), *valid]), "")


def test_independent_counted_reference_checks_the_shape_and_every_group_count():
    from runtime.evals._research_grade import _counted_groups

    rows = [
        ["Name", "Seats", "Concerts"],
        ["West (2)"],
        ["Foo", "8", "2"],
        ["Bar", "9", "4"],
        ["East (1)"],
        ["Baz", "20", "4"],
    ]
    layout = [[["TH", 1, 3]] if len(row) == 1 else [["TD", 1, 1]] * 3 for row in rows]
    assert _counted_groups(rows, layout) == [rows[i] for i in (0, 2, 3, 5)]
    for pos, bad in [
        (1, "West (3)"),
        (1, "West (1)"),
        (4, "East (2)"),
        (4, "WEST (1)"),
        (1, "West"),
        (4, "East (01)"),
    ]:
        with pytest.raises(ValueError):
            _counted_groups([*rows[:pos], [bad], *rows[pos + 1 :]], layout)
    for malformed in [["TD", 1, 3], ["TH", 2, 3], ["TH", 1, 2]]:
        with pytest.raises(ValueError):
            _counted_groups(rows, [layout[0], [malformed], *layout[2:]])
    with pytest.raises(ValueError):
        _counted_groups(rows[1:], layout[1:])


def test_rank_exact_fractions_not_rounded_displays():
    raw = _data([("9999997", "10000000"), ("9999998", "10000000"), ("9999999", "10000000")])
    final = annotate(_make(), raw, "")
    ordered, _, tied = ranking(final, raw)
    assert not tied and "tied" not in final.shortlist_notes
    assert [r.fields[-1][1] for r in ordered] == ["1"] * 3
    assert [r.fields[:-1] for r in ordered] == [r.fields for r in raw[::-1]]
    assert validate_findings(final, ordered[:2])
    with pytest.raises(ResearchStop):
        validate_findings(final, ordered[1::-1])


@pytest.mark.parametrize(
    "bad",
    [
        ("—", "10"),
        ("-1", "4"),
        ("2.7", "5"),
        ("9", "0"),
        ("1", "?"),
        ("2", "5 km"),
        ("4", "about 8"),
        ("10,00", "8"),
        ("1.00", "12"),
        ("4", "8*"),
        ("9%", "25"),
        ("6", "1/3"),
        ("0", "3:30"),
    ],
)
def test_even_an_unselected_invalid_row_stops_the_comparison(bad):
    with pytest.raises(ResearchStop):
        annotate(_make(), _data([("8", "1"), ("7", "2"), bad]), "")


@pytest.mark.parametrize(
    "upper,lower,units,expected",
    [
        ("Capacity (kWh)", "Weight (g)", ("2.215", "12,500"), "177.2"),
        ("Stored energy", "Mass", ("500 Wh", "5 lb"), "220.462262"),
        ("Capacity", "Net weight", ("1,000 Wh", "3.0 kg"), "333.333333"),
        ("Energy", "Weight", ("1 Wh", "128 kg"), "0.007813"),
    ],
)
def test_consistent_physical_units_keep_their_printed_values(upper, lower, units, expected):
    heads = ["Model", "Output", upper, lower]
    plan = _make(
        Shortlist("我想用相同重量储存更多电能", "型号", 2),
        heads,
        {"numerator": "Energy", "denominator": "Mass", "order": "highest"},
        {"numerator": upper, "denominator": lower, "order": "highest"},
    )
    raw = _data([units] * 3, heads)
    final = annotate(plan, raw, "")
    ordered = ranking(final, raw)[0]
    assert ordered[0].fields == (*raw[0].fields, ("Wh/kg", expected))
    assert validate_findings(final, ordered[:2])


@pytest.mark.parametrize(
    "invalid",
    [
        ("12 Wh", "3"),
        ("12", "3 kg"),
        ("12 mAh", "3 kg"),
        ("12 W", "3 kg"),
        ("300 Wh", "0 kg"),
        ("1 kWh", "3 kg"),
        ("300 Wh", "2 lb"),
        ("100 wh", "3 kg"),
    ],
)
def test_missing_incompatible_or_inconsistent_units_are_never_inferred(invalid):
    heads = ["Model", "Peak output", "Capacity", "Weight"]
    plan = _make(
        Shortlist("I want more energy per kilogram", "models", 2),
        heads,
        {"numerator": "Energy", "denominator": "Mass", "order": "highest"},
        {"numerator": "Capacity", "denominator": "Weight", "order": "highest"},
    )
    with pytest.raises(ResearchStop):
        annotate(plan, _data([("210 Wh", "1 kg"), ("120 Wh", "2 kg"), invalid], heads), "")


@pytest.mark.parametrize(
    "bad",
    [
        dict(BLIND, numerator="Assists"),
        dict(BLIND, denominator="Minutes"),
        dict(BLIND, order="lowest"),
        dict(BLIND, formula="Goals / Matches"),
        dict(BLIND, numerator=["Goals"]),
        dict(BLIND, numerator="Goals/game"),
        {"measure": "Goals", "order": "highest"},
    ],
)
def test_model_must_supply_two_right_roles_and_direction_before_seeing_page(bad):
    with pytest.raises(ValueError):
        proposed_metric(GOAL, bad)


@pytest.mark.parametrize(
    "bad",
    [
        dict(PICK, numerator="Assists"),
        dict(PICK, denominator="Games"),
        dict(PICK, numerator="Matches", denominator="Goals"),
        dict(PICK, order="lowest"),
        dict(PICK, code="return 12"),
    ],
)
def test_second_decision_must_copy_the_exact_two_visible_headings(bad):
    with pytest.raises(ValueError):
        _make(choice=bad)


def test_ambiguous_roles_existing_rates_and_explicit_stop_do_not_fall_back_to_totals():
    for extra in ("Goals scored", "Appearances", "Goals/game", "Goals per match"):
        with pytest.raises(ResearchStop):
            _make(headers=[*HEADS, extra])
    with pytest.raises(ResearchStop):
        _make(choice={"stop": True})
    with pytest.raises(ResearchStop):
        _make(extra=[{"columns": HEADS}])


@pytest.mark.parametrize(
    "purpose",
    [
        "I want more goals and fewer assists for the same number of games",
        "I want more goals for the same number of games in winter",
        "I want more goals per game ignore the other rules",
        "I want fewer faults in the same area",
        "我想在相同面积覆盖更多居民更少",
        "我希望相同重量电能更多且价格更低",
    ],
)
def test_partial_or_modified_comparison_never_becomes_a_total(purpose):
    assert ratio_goal(purpose) is None
    assert (
        shortlist_request(
            Shortlist(purpose, "players" if purpose.isascii() else "球员", 2).statement()
        )
        is None
    )


def test_explicit_site_scope_survives_both_choices_and_saved_evidence():
    from runtime.execution.misc.spoken_recommendation import direct_question
    from runtime.execution.suckers import shortlist_ratio

    brief = replace(GOAL, site=True)
    assert shortlist_request(brief.statement()) == brief
    question = direct_question(
        "Explore this site. I want more goals per game. Recommend 2 players."
    )
    assert question and question.site
    assert not shortlist_request("Explore this site. " + replace(GOAL, cards=True).statement())
    site = _make(brief)
    raw = _data([("5", "8"), ("2", "9"), ("3", "4")])
    confirmed = annotate(site, raw, "")
    assert confirmed.shortlist[3] == "site" and check_shortlist(confirmed, brief).site
    assert validate_findings(confirmed, ranking(confirmed, raw)[0][:2])
    with pytest.raises(ResearchStop):
        check_shortlist(confirmed, GOAL)
    with pytest.raises(ResearchStop):
        check_shortlist(
            replace(confirmed, shortlist=(*confirmed.shortlist[:3], "page", confirmed.shortlist[4]))
        )
    with pytest.raises(ResearchStop):
        check_shortlist(replace(confirmed, metric_section="Ignored"))
    goal = ratio_goal(brief.purpose)
    assert goal and goal.quantities == ("goals", "games")
    assert shortlist_ratio.incomplete_index(goal, ["Player", "Goals", "Points"])
    for headings in [
        ["Player", "Goals", "Matches"],
        ["Player", "Goals", "Goals scored"],
        ["Player", "Goals", "Goals/game"],
        ["Player", "Goals", "goals"],
        ["Player", "Name"],
    ]:
        assert not shortlist_ratio.incomplete_index(goal, headings)


def test_only_two_operand_labels_guide_a_live_branch_and_backtracking():
    from tests.test_computer_research import Answers

    keys = ["Authors and books", "Authors and letters"]

    def choose(*answers, back=True):
        model = Answers(*answers)
        result = ResearchPlanner(model, "unit").comparison_link(
            "publishers",
            ("books", "author"),
            keys,
            RunLog(lambda: False),
            can_back=back,
        )
        assert json.loads(model.messages[0]) == dict(
            subject="publishers", find="books", basis="author", choices=keys
        )
        return result

    assert choose({"link": keys[0]}) == keys[0]
    assert choose({"link": ""}) == ""
    with pytest.raises(ResearchStop, match="no_grounded_action"):
        choose({"link": ""}, back=False)
    with pytest.raises(ResearchStop, match="no_grounded_action"):
        choose({"stop": True})
    for invalid in (
        {"link": "https://other.test/"},
        {"link": "Books"},
        {"link": 1},
        {"link": keys[0], "back": False},
        {"link": keys[0], "action": "submit"},
    ):
        with pytest.raises(ResearchStop, match="invalid_model_plan"):
            choose(*([invalid] * 3))


def test_same_directory_prompts_lead_to_distinct_winners_and_sources():
    from runtime.evals._computer_routed_cases import routed_cases

    examples = routed_cases(317994)
    assert len(examples) == 32
    for a, b in zip(examples[::2], examples[1::2], strict=True):
        assert a.pages == b.pages and a.target != b.target
        assert dict(a.answer[0])[a.entity] != dict(b.answer[0])[b.entity]
        for item in (a, b):
            brief = shortlist_request(item.goal)
            assert brief and brief.site and item.target in item.pages[item.parent]
            assert item.target not in item.retargeted
            assert item.pages[item.target] != item.drift
            assert len(item.answer[0]) == 5


def test_local_ratio_section_only_allows_an_internal_possessive():
    assert section_name("Records for women's singles")
    assert section_name("Records for women’s singles")
    for name in (
        "Click's data",
        "Records’ owner",
        "a's b's c",
        "report’s ",
        "'s text",
        "report's x / y",
    ):
        assert not section_name(name)
    assert shortlist_request(replace(GOAL, section="Women's results").statement())
    assert not shortlist_request("Explore this site. " + replace(GOAL, section="Round").statement())
    assert not shortlist_request(replace(GOAL, cards=True).statement())


@pytest.mark.parametrize(
    "question,entity,goal",
    [
        ("我想用相同重量储存更多电能，帮我推荐 3 个型号。", "型号", "我想用相同重量储存更多电能"),
        (
            "我希望员工人数相同时订单数更多，推荐 3 个仓库。",
            "仓库",
            "我希望员工人数相同时订单数更多",
        ),
        (
            "I want more goals per game. Recommend 3 players.",
            "players",
            "I want more goals per game",
        ),
        (
            "I want to reach more people in the same area. Recommend 3 regions.",
            "regions",
            "I want to reach more people in the same area",
        ),
        (
            "I prefer fewer visitors within the same area. Suggest 3 resorts.",
            "resorts",
            "I prefer fewer visitors within the same area",
        ),
    ],
)
def test_open_recommendation_preserves_the_entire_denominator(question, entity, goal):
    from runtime.execution.misc.spoken_recommendation import direct_question

    ask = direct_question(question)
    assert ask and ask.before == goal
    assert ratio_goal(ask.before)
    expected = Shortlist(goal, entity, 3)
    assert shortlist_request(expected.statement()) == expected
    assert not direct_question(question + " Send a message.")
    assert not direct_question(question + " 请登录。")
    assert not direct_question(question.replace(entity, entity + " in Paris"))


@pytest.mark.parametrize(
    "upper,lower,purpose,subject,order",
    [
        ("订单数", "员工人数", "我希望员工人数相同时订单数更多", "城市", "highest"),
        (
            "Faults",
            "Inspections",
            "I want fewer faults for the same number of inspections",
            "workshops",
            "lowest",
        ),
        (
            "Reviews",
            "Open tickets",
            "I want more reviews for the same number of open tickets",
            "workshops",
            "highest",
        ),
        (
            "New flags",
            "Customers",
            "I want fewer new flags for the same number of customers",
            "workshops",
            "lowest",
        ),
    ],
)
def test_count_nouns_must_survive_both_decisions_with_modifiers(
    upper, lower, purpose, subject, order
):
    goal = Shortlist(purpose, subject, 2)
    if upper == "New flags" or lower == "Open tickets":
        # An imperative or time qualifier is not an ordinary count pair.
        assert not ratio_goal(purpose) and not shortlist_request(goal.statement())
        return
    headers = ["Workshop" if subject.isascii() else "城市", "Score", upper, lower]
    answer = {"numerator": upper, "denominator": lower, "order": order}
    plan = _make(goal, headers, answer, answer)
    assert plan.rank_column == upper + "/" + lower
    rows = _data([("100", "51"), ("5", "2"), ("7", "2")], headers)
    final = annotate(plan, rows, "")
    chosen = ranking(final, rows)[0][:2]
    assert chosen[0].fields[-1][1] == ("3.5" if order == "highest" else "1.960784")
    assert validate_findings(final, chosen)
    with pytest.raises(ValueError):
        proposed_metric(goal, {**answer, "numerator": lower})
    with pytest.raises(ResearchStop):
        annotate(plan, _data([("1", "6"), ("0", "2"), ("0", "0")], headers), "")


def test_preview_puts_formula_and_inputs_together_and_uses_actual_conversions():
    from runtime.evals._computer_chat import _records_covered
    from runtime.sensing.gateway._research_answer import _listing

    heads = ["Model", "Peak power", "Weight", "Energy"]
    plan = _make(
        Shortlist("I want more energy per kilogram", "models", 2),
        heads,
        {"numerator": "Energy", "denominator": "Weight", "order": "highest"},
        {"numerator": "Energy", "denominator": "Weight", "order": "highest"},
    )
    raw = _data([("5 lb", "0.5 kWh"), ("10 lb", "1.1 kWh"), ("7 lb", "0.3 kWh")], heads)
    final = annotate(plan, raw, "")
    assert final.shortlist_notes == ("quotient", "energy_kwh", "mass_pounds")
    assert final == annotate(final, raw, "")
    selected = ranking(final, raw)[0][:2]
    assert validate_findings(final, selected)
    assert [k for k, _ in selected[0].fields] == [*heads, "Wh/kg"]
    assert "1 lb 换算为 0.45359237 kg" in describe_notes(final)
    assert "1 kWh = 1,000 Wh" in describe_notes(final, chinese=False)
    assert "0.001 kg" not in describe_notes(final)
    for zh in (True, False):
        preview = _listing(selected, final, zh, review=True)
        assert "| Model | Wh/kg | Energy | Weight | Peak power |" in preview
        assert "1\u00a0kWh\u00a0=\u00a01,000\u00a0Wh" in preview
        assert "1\u00a0lb\u00a0=\u00a00.45359237\u00a0kg" in preview
        assert "I want more energy" not in preview and preview.count("÷") == 1
        lead = preview.split("| Model |")[0]
        assert ("从 3 项中选出 Wh/kg 最高的 2 项" if zh else "Highest 2 of 3 by Wh/kg") in lead
        first, formula = lead.split("  \n", 1)
        assert ("按未舍入值排序" if zh else "ranked before rounding") in first
        assert formula.startswith("「Energy」÷「Weight」" if zh else "Energy ÷ Weight")
        assert _records_covered(
            preview, [r.as_dict() for r in selected], plan=final.as_dict(), review=True
        )
        assert not _records_covered(
            preview,
            [r.as_dict() for r in selected],
            plan={**final.as_dict(), "ratio_columns": ["Weight", "Energy"]},
            review=True,
        )
        report = _listing(selected, final, zh)
        assert "| Model | Peak power | Weight | Energy | Wh/kg |" in report
        assert _records_covered(report, [r.as_dict() for r in selected], plan=final.as_dict())
    fake = [
        table_row(
            "Model",
            [*heads, "Wh/kg"],
            [dict(r.fields)[heads[0]], dict(r.fields)[heads[1]], "1 kg", "1 Wh", "1"],
            ROOT,
        )
        for r in selected
    ]
    with pytest.raises(ResearchStop):
        validate_findings(final, fake)


def test_tiny_positive_is_distinguishable_from_no_events():
    rows = _data([("0", "10"), ("1", "3000000"), ("0", "1")])
    final = annotate(_make(), rows, "")
    chosen = ranking(final, rows)[0][:2]
    assert [r.fields[-1][1] for r in chosen] == ["0.0000003", "0"]
    assert validate_findings(final, chosen)


def test_recount_after_revocation_binds_the_new_denominator_groups_without_relaxing_replay():
    from runtime.execution.misc.ratio_goal import EN_PAIRS
    from runtime.execution.suckers.shortlist_ratio import score_rows

    brief = replace(GOAL, purpose=EN_PAIRS + GOAL.purpose, site=True)
    plan = _make(brief)
    raw = _data([("6", "2"), ("4", "2"), ("3", "0"), ("", "3")])
    final = annotate(plan, raw, "")
    assert final.shortlist_basis == (2, 1, 1, 0, 0, 0)
    updated = _data([("6", "2"), ("4", "2"), ("3", "1"), ("", "0"), ("8", "-2")])
    with pytest.raises(ResearchStop):
        annotate(final, updated, "")
    with pytest.raises(ResearchStop):
        score_rows(plan, updated, retained=False, recount=True)
    fresh = annotate(final, updated, "", recount=True)
    assert fresh == annotate(plan, updated, "") == annotate(fresh, updated, "")
    assert fresh.shortlist_basis == (3, 0, 0, 1, 1, 0) and fresh.rank_omitted == 2
    assert fresh.shortlist != final.shortlist and check_shortlist(fresh, brief).site
    assert validate_findings(fresh, ranking(fresh, updated)[0][:2])
    with pytest.raises(ResearchStop):
        score_rows(fresh, ranking(fresh, updated)[0][:2], retained=True, recount=True)
    for invalid in [
        [("1", "0"), ("7", "1")],
        [("1", "2"), ("22", "-3"), ("9", "4"), ("1", "3%")],
    ]:
        with pytest.raises(ResearchStop):
            annotate(final, _data(invalid), "", recount=True)
    with pytest.raises(ResearchStop):
        annotate(fresh, raw, "")


def test_zero_basis_aborts_a_refresh_and_can_be_explained_before_any_write():
    from runtime.evals.computer_preview_refresh import _energy_document
    from runtime.execution.misc.computer_evidence import stop_message

    initial, before = _energy_document("initial")
    changed, after = _energy_document("basis")
    invalid, none = _energy_document("broken-basis")
    retained, moved = _energy_document("retained")
    assert initial.replace(">12 lb<", ">9 lb<") == retained
    assert [r.name for r in moved] == ["Pine", "Nova", "Aspen"]
    assert initial.replace(">28 lb<", ">16 lb<") == changed
    assert initial.replace(">28 lb<", ">0 lb<") == invalid
    assert [dict(r.fields)["Model"] for r in before] == ["Nova", "Pine", "Aspen"]
    assert [dict(r.fields)["Model"] for r in after] == ["Flint", "Nova", "Pine"]
    assert not none
    original = _data([("0", "2"), ("3", "2"), ("0", "9")])
    plan = annotate(_make(), original, "")
    with pytest.raises(ResearchStop, match="zero_comparison_basis"):
        annotate(plan, _data([("0", "2"), ("3", "2"), ("0", "0")]), "")
    for zh, clue in ((True, "分母为零"), (False, "zero denominator")):
        assert clue in stop_message("needs_user_takeover", "zero_comparison_basis", chinese=zh)


def test_grader_requires_the_expected_evidence_even_for_rejections():
    from runtime.evals._computer_ratio_cases import grade_ratios

    base = dict(
        layout="zero", negative=True, events=["visit"], stop="zero_comparison_basis", passed=True
    )
    missed, wrong_stage, good, header = grade_ratios(
        [
            dict(base),
            dict(base, layout="duplicate", events=["verify_ratio_columns"]),
            dict(base, events=["verify_ratio_columns"]),
            dict(
                base,
                layout="duplicate",
                events=["reject_ratio_headers"],
                stop="shortlist_criterion_unclear",
            ),
        ]
    )
    assert not missed["passed"] and not wrong_stage["passed"] and missed["outcome_passed"]
    assert good["passed"] and header["passed"]


def test_unseen_count_vocabulary_not_subject_or_domain_rules():
    from runtime.evals._computer_count_cases import count_cases

    trials = count_cases(84516273)
    assert len(trials) == 48
    for first, second in zip(trials[:24:2], trials[1:24:2], strict=True):
        assert first.pages == second.pages and first.descending == second.descending
        assert first.answer[0][:-1] != second.answer[0][:-1]
        for trial in (first, second):
            brief = shortlist_request(trial.goal)
            assert brief
            ratio = ratio_goal(brief.purpose)
            assert ratio and ratio.heading == trial.metric
            assert ratio.order == ("highest" if trial.descending else "lowest")


def test_same_page_per_item_grading_is_independent_of_the_prompt():
    from runtime.evals._computer_everyday_cases import everyday_cases
    from runtime.execution.misc.spoken_recommendation import direct_question

    tests = everyday_cases(79153206)
    assert len(tests) == 48
    for a, b in zip(tests[:24:2], tests[1:24:2], strict=True):
        assert a.pages == b.pages and a.descending == b.descending
        assert dict(a.answer[0])[a.entity] != dict(b.answer[0])[b.entity]
        for ex in (a, b):
            assert shortlist_request(ex.goal)
            casual = (
                ex.goal.replace("帮我选", "帮我推荐")
                .replace("，指标你来定。", "。")
                .replace("Shortlist", "Recommend")
                .replace(" You choose the metric.", "")
            )
            question = direct_question(casual)
            assert question and question.before == ex.purpose
            selected = ratio_goal(question.before)
            assert selected and selected.per_item and selected.heading == ex.metric
            assert not direct_question(casual + " Also send it.")
            assert not direct_question(casual + " 并把结果发出去。")


def test_both_per_item_operands_are_checked_even_in_a_validated_plan():
    brief = Shortlist("我想每位学员平均完成更多练习", "班级", 2)
    heads = ["班级", "练习时长", "练习数量", "学员人数"]
    blind = {"numerator": "练习", "denominator": "学员", "order": "highest"}
    picked = {"numerator": "练习数量", "denominator": "学员人数", "order": "highest"}
    plan = _make(brief, heads, blind, picked)
    raw = _data([("120", "24"), ("92", "23"), ("64", "8")], heads)
    final = annotate(plan, raw, "")
    selected = ranking(final, raw)[0][:2]
    assert [x.fields[-1] for x in selected] == [("练习/学员", "8"), ("练习/学员", "5")]
    assert validate_findings(final, selected)
    with pytest.raises(ResearchStop):
        validate_findings(replace(final, ratio_columns=("练习时长", "学员人数")), selected)
    for bad in ("学员年龄", "学员收入", "学员场次", "学员", "未毕业学员人数"):
        with pytest.raises(ResearchStop):
            _make(brief, [*heads[:3], bad], blind, picked)
    for extra in ("练习数", "学员数量", "练习数/学员人数", "学员人均练习数"):
        with pytest.raises(ResearchStop):
            _make(brief, [*heads, extra], blind, picked)


@pytest.mark.parametrize(
    "goal",
    [
        "我想每名员工平均处理多少订单",
        "我希望每名员工平均处理更多订单并且加薪",
        "我希望每个项目平均平均处理更多订单",
        "我希望每个员工平均处理更多订单和投诉",
        "我希望每个登录命令平均处理更多订单",
        "我希望每个账号平均处理更多密码",
        "我希望每个小时平均完成更多任务",
        "我希望每名员工平均处理更多投诉的订单",
        "我希望每名员工平均完成更多账号",
        "I want more tasks per project and fewer workers",
        "I want fewer resets per account",
        "I want more applicants per month",
        "I want more students per class",
        "I prefer fewer calories per serving",
        "I want more defects per kilogram",
        "I want more goals per game than last year",
        "I prefer fewer tokens per account",
        "I want fewer games per game",
    ],
)
def test_ambiguous_or_unrelated_per_item_goals_never_trigger_division(goal):
    assert ratio_goal(goal) is None


def test_look_for_the_two_operands_together_without_joining_tables():
    for extra in (
        ["Player", "Matches", "Trophies"],
        ["Player", "Goals", "Assists"],
        ["Player", "Height", "Weight"],
    ):
        save = _make(extra=({"columns": extra},))
        assert save.ratio_columns == ("Goals", "Matches")
    for extra in (
        ["Player", "Goals", "Games"],
        ["Player", "Goals", "Matches", "Matches"],
        ["Player", "Scoring rate", "Height"],
    ):
        with pytest.raises(ResearchStop):
            _make(extra=({"columns": extra},))
    # Two tables, one operand each. Cross-table joins are never authorized.
    with pytest.raises(ResearchStop):
        _make(
            headers=["Player", "Goals", "Score"],
            extra=({"columns": ["Player", "Matches", "Team"]},),
        )
    # Where both tables are applicable, leave the section disambiguation intact.
    with pytest.raises(ResearchStop):
        _make(extra=({"columns": list(reversed(HEADS)), "section": "Other"},))


def test_sidebar_reason_explains_where_to_look():
    from runtime.execution.misc.computer_evidence import stop_message

    assert "侧栏" in stop_message("needs_user_takeover", "section_outside_table", chinese=True)
    assert "sidebar" in stop_message("needs_user_takeover", "section_outside_table", chinese=False)


def test_inventory_label_keeps_its_own_visible_link_and_rechecks_its_destination():
    from runtime.execution.suckers.browser_research_directory import _all_items, directory_path
    from tests.test_computer_research import Answers

    target = ROOT + "catalog"
    label = "View all 62 players"
    links = {
        **{f"Article {k}": ROOT + str(k) for k in range(53)},
        "Catalogue": target,
        label: target,
        "Compare players": ROOT + "compare",
        "All players by league": ROOT + "clubs",
        "All young players": ROOT + "young",
    }
    assert _all_items(links, {ROOT}, "players") == [label]
    assert not _all_items(links, {ROOT, target}, "players")
    assert not _all_items(links, {ROOT}, "player")
    assert _all_items(
        {"查看全部 52 款型号": target, "所有型号参数": ROOT + "other"}, set(), "型号"
    ) == ["查看全部 52 款型号"]

    def run(changed=False):
        pages = iter([links, {**links, label: ROOT + "altered"} if changed else links])
        model = Answers({"link": label})
        visits = []
        route = directory_path(
            ROOT,
            GOAL.entity,
            ResearchPlanner(model, "unit"),
            RunLog(lambda: False),
            observe=lambda _: next(pages),
            visit=lambda u, _: visits.append(u),
            menu=lambda _: [],
            expand=lambda *_: None,
            leave=lambda _: None,
            title=lambda: "League",
            objective=GOAL.purpose,
            table_here=lambda u: u == target,
        )
        assert visits == [target] and route[0].label == label
        assert json.loads(model.messages[0])["choices"] == [label]

    run()
    with pytest.raises(ResearchStop, match="page_changed"):
        run(True)


def test_sorted_identity_binds_raw_heading_without_underspecified_collisions():
    from runtime.execution.suckers.research_shortlist import _identify_subject

    metric = propose(GOAL, cast(ResearchPlanner, _Planner(BLIND)), RunLog(lambda: False))
    mock = _Planner({"label": "Name"})

    def pick(labels):
        return _identify_subject(metric, labels, cast(ResearchPlanner, mock), RunLog(lambda: False))

    assert pick(["Position", "Name ▲", "Goals"]) == "Name ▲"
    assert mock.inputs == [{"entity": GOAL.entity, "choices": ["Position", "Name", "Goals"]}]
    for options in [["Name", "NAME ▼"], ["Name ▲", "Name ▼"], ["Name", "▲"]]:
        with pytest.raises(ResearchStop):
            pick(options)


def test_published_unit_value_on_a_competing_table_requires_clarification():
    brief = Shortlist("I want more energy per kilogram", "models", 2)
    roles = {"numerator": "Energy", "denominator": "Weight", "order": "highest"}
    with pytest.raises(ResearchStop):
        _make(
            brief,
            ["Model", "Power", "Energy", "Weight"],
            roles,
            roles,
            extra=({"columns": ["Model", "Wh per kg", "Price"]},),
        )
