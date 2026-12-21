"""Model-chosen fields cannot alter a user's ranking bounds."""

from dataclasses import replace

import pytest

from runtime.evals._computer_bound_cases import bound_cases
from runtime.evals._research_grade import PUBLIC_BOUNDS, matching_filters
from runtime.execution.misc.desktop_intent import research_tool_for_goal
from runtime.execution.misc.metric_bounds import binding
from runtime.execution.misc.metric_intent import metric_request
from runtime.execution.suckers import browser_metric_bounds as choose
from runtime.execution.suckers.browser_research import _select_rows
from runtime.execution.suckers.research_contract import (
    Inquiry,
    ResearchStop,
    RunLog,
    table_row,
    validate_findings,
)
from runtime.execution.suckers.research_draft import BriefError, compile_draft, prepare
from runtime.sensing.gateway._research_answer import _listing, collection_request

HOME = "https://shelf.test/index/"
QUESTION = "只看地区为“North”且运费不高于 25 的记录，找出订单最多的 2 个门店。"
ASK = HOME + " " + QUESTION
RULES = (("Region", "=", "North"), ("Freight", "<=", "25"))
HEADERS = ["Store", "Region", "Orders", "Freight", "Earlier region"]


def _metric():
    parsed = metric_request(QUESTION)
    assert parsed
    return parsed


def _plan() -> Inquiry:
    token = _metric().token
    return Inquiry(
        ("Store",),
        2,
        "number",
        "highest",
        table_only=True,
        table_mode="column",
        rank_column="Orders",
        filters=RULES,
        metric_goal=token,
        metric_binding=binding(token, RULES),
    )


def _trial():
    rows = [
        ["A", "North", "18", "25", "Other"],
        ["B", "North", "23", "20", "Other"],
        ["C", "North", "12", "24", "Other"],
        ["D", "North", "87", "26", "North"],
        ["A", "Elsewhere", "98", "1", "North"],
        ["E", "north", "99", "1", "North"],
    ]
    return [table_row("Store", HEADERS, row, HOME) for row in rows]


@pytest.mark.parametrize("c", PUBLIC_BOUNDS, ids=lambda c: c.key)
def test_public_goal_preserves_bounds_in_plan_and_gateway(c):
    m = metric_request(c.goal)
    assert m and m.bounds
    brief = prepare(c.start + " " + c.goal)
    assert brief.bounds == m.bounds and brief.count == c.limit and not brief.site
    draft = compile_draft(brief, {"entity": m.entity, "measure": m.measure})
    assert draft["task"] == c.start + " " + c.goal and draft["bounds"] == [
        list(rule) for rule in m.bounds
    ]
    assert research_tool_for_goal(draft["task"]) == "browser_research"
    result = collection_request(draft["task"], {})
    assert result and result[0] == "browser_research"
    assert matching_filters(c, c.filters, "1" * 64)
    assert not matching_filters(c, c.filters, "")
    assert not matching_filters(c, (), "1" * 64)
    with pytest.raises(ValueError):
        compile_draft(brief, {"entity": m.entity, "measure": m.bounds[0][0]})
    with pytest.raises(ValueError):
        compile_draft(
            replace(brief, bounds=m.bounds + (("excess", "=", "mine"),)),
            {"entity": m.entity, "measure": m.measure},
        )


@pytest.mark.parametrize(
    "query",
    [
        "只看地区为“North”或类型为“Gold”的记录，找出订单最多的 2 个门店。",
        "只看地区为“North”且地区为“South”的记录，找出订单最多的 2 个门店。",
        "在站内只看地区为“North”的记录，找出订单最多的 2 个门店。",
        "只看地区为“North”的记录，在站内找出订单最多的 2 个门店。",
        "只看地区为North的记录，找出订单最多的 2 个门店。",
        "只看地区为“North”的记录，按门店分组合计订单，取前 2 名。",
        "只看地区为“north  pole”的记录，找出订单最多的 2 个门店。",
        "只看价格大于 1,000 的记录，找出订单最多的 2 个门店。",
        "只看价格高于 $12% 的记录，找出订单最多的 2 个门店。",
        "只看价格大于 5 且运费小于 10 且数量大于 25 的记录，找出订单最多的 2 个门店。",
        'For rows where country is "A" or region is "B", show the 3 parks with the most visitors.',
        'For rows where country is not "A", show the 3 parks with the most visitors.',
        'For rows where sales are at most "many", show the 3 parks with the most visitors.',
        "For rows where price is below 5, show the 3 shops with the most orders, then send mail.",
        'For rows where country is "https://other.test", list 3 cities with the most tourists.',
    ],
)
def test_no_lossy_scoped_parses(query):
    assert metric_request(query) is None
    with pytest.raises(BriefError):
        prepare(HOME + " " + query)


def test_no_condition_can_be_omitted_rewritten_or_reordered_on_restore():
    metric = _metric()
    plan = _plan()
    assert metric.agrees_with_bounds(plan.conditions, plan.metric_binding)
    for bad in [
        (),
        RULES[:1],
        RULES[::-1],
        (("Earlier region", "=", "North"), RULES[1]),
        (RULES[0], ("Freight", "<", "25")),
        (RULES[0], ("Freight", "<=", "35")),
    ]:
        assert not metric.agrees_with_bounds(bad, plan.metric_binding)
        with pytest.raises(ResearchStop):
            validate_findings(replace(plan, filters=bad), _trial()[:2][::-1])
    assert not metric.agrees_with_bounds(plan.conditions, "")
    assert replace(metric, bounds=metric.bounds[::-1]).token != metric.token
    simple = replace(metric, bounds=())
    assert simple.token != metric.token and not simple.agrees_with_bounds(
        RULES, plan.metric_binding
    )
    assert not simple.agrees_with_bounds(RULES, "")
    assert simple.agrees_with_bounds((), "")
    assert "metric_binding" not in replace(plan, metric_binding="", filters=()).as_dict()


def test_scope_applies_before_entity_check_and_ranking_with_all_input_cells_checked():
    plan = _plan()
    pool = _trial()
    kept, omitted = _select_rows(pool, plan, RunLog(lambda: False))
    assert kept == [pool[1], pool[0]] and omitted == 0
    validate_findings(plan, kept)
    for alternate in (pool[2], pool[3], pool[5]):
        with pytest.raises(ResearchStop):
            validate_findings(plan, [alternate, pool[0]])
    with pytest.raises(ResearchStop):
        _select_rows(pool + [pool[2]], plan, RunLog(lambda: False))
    with pytest.raises(ResearchStop):
        _select_rows(
            pool + [table_row("Store", HEADERS, ["X", "Other", "91", "3%", "Z"], HOME)],
            plan,
            RunLog(lambda: False),
        )
    for zh in (True, False):
        listing = _listing(kept, plan, zh)
        assert all(s in listing for s in ("North", "Region", "Freight", "25"))


def test_literal_condition_values_never_enter_header_choice():
    calls = []

    class Assessor:
        def _ask(self, prompt, data, check, log, **kwargs):
            calls.append(data)
            assert "North" not in str(data) and "25" not in str(data)
            if prompt == choose._IN_ENGLISH:
                assert set(data) == {"Chinese"}
                return check({"terms": ["Region" if data["Chinese"] == "地区" else "Freight"]})
            assert prompt == choose._PICK and set(data) == {"field", "headers", "subject"}
            assert data["subject"] == "门店"
            assert not {"Store", "Orders"} & set(data["headers"])
            assert ("Region" in data["headers"]) == (data["field"] == "地区")
            return check({"label": "Region" if data["field"] == "地区" else "Freight"})

    assert (
        choose.select_conditions(
            _metric(),
            ("Store", "Orders"),
            [{"columns": HEADERS}],
            Assessor(),
            RunLog(lambda: False),
        )
        == RULES
    )
    assert len(calls) == 4


def test_literal_fields_must_be_unique_and_need_no_model_vote():
    metric = replace(_metric(), bounds=(("regions", "=", "X"),))
    result = choose.select_conditions(
        metric, ("Store", "Orders"), [{"columns": HEADERS}], None, RunLog(lambda: False)
    )
    assert result == (("Region", "=", "X"),)
    for columns in (
        [*HEADERS, "REGION"],
        [*HEADERS, "Regions"],
        [h for h in HEADERS if h != "Region"],
    ):
        with pytest.raises(ResearchStop, match="metric_filter_unresolved"):
            choose.select_conditions(
                metric, ("Store", "Orders"), [{"columns": columns}], None, RunLog(lambda: False)
            )
    for reserved in (("Orders", "=", "1"), ("Store", "=", "1"), ("region", "=", "X")):
        with pytest.raises(ResearchStop, match="metric_filter_unresolved"):
            choose.select_conditions(
                replace(metric, bounds=(*metric.bounds, reserved)),
                ("Store", "Orders"),
                [{"columns": HEADERS}],
                None,
                RunLog(lambda: False),
            )


@pytest.mark.parametrize(
    "selected,aliases",
    [
        ("Earlier region", ["Region"]),
        ("Region", ["Region", "Earlier region"]),
        ("Region", ["Region", "Store"]),
        ("Region", ["Freight"]),
    ],
)
def test_one_plausible_word_cannot_choose_a_different_heading(selected, aliases):
    class Wrong:
        def _ask(self, prompt, data, check, log, **kwargs):
            if prompt == choose._IN_ENGLISH:
                return check({"terms": aliases})
            assert prompt == choose._PICK
            return check({"label": selected})

    metric = replace(_metric(), bounds=(("地区", "=", "X"),))
    with pytest.raises(ResearchStop):
        choose.select_conditions(
            metric, ("Store", "Orders"), [{"columns": HEADERS}], Wrong(), RunLog(lambda: False)
        )


@pytest.mark.parametrize("transfer", [False, True])
def test_offline_positive_answer_key_and_failure_pairs_are_distinct(transfer):
    generated = bound_cases(702131, transfer=transfer)
    assert len(generated) == 32
    for c, bad in zip(generated[:16], generated[16:], strict=True):
        assert c.pages != bad.pages and not c.reject and bad.reject
        assert c.goal == bad.goal and c.rules == bad.rules and c.drift != c.pages[c.target]
        m = metric_request(c.goal)
        assert m and m.count == 3 and len(c.rules) == len(m.bounds)
        assert [r[1:] for r in m.bounds] == [r[1:] for r in c.rules]
        plan = Inquiry(
            (c.entity,),
            3,
            "number",
            m.order,
            table_only=True,
            table_mode="column",
            rank_column=c.metric,
            filters=c.rules,
            metric_goal=m.token,
            metric_binding=binding(m.token, c.rules),
        )
        items = [
            table_row(c.entity, [k for k, _ in row], [v for _, v in row], c.target)
            for row in c.answer
        ]
        validate_findings(plan, items)


def test_only_the_bound_conditions_can_issue_this_receipt():
    from runtime.execution.suckers.research_comparison import matches_call

    args = {"goal": QUESTION, "url": HOME}
    p = _plan()
    assert matches_call(args, {"plan": p.as_dict()})
    for changed in (
        QUESTION.replace("25", "26"),
        QUESTION.replace("North", "north"),
        QUESTION.replace("地区", "国家"),
        QUESTION.replace("且运费不高于 25", ""),
        QUESTION.split("，")[1],
    ):
        assert not matches_call({**args, "goal": changed}, {"plan": p.as_dict()})
    for changed_plan in (
        replace(p, metric_binding=""),
        replace(p, metric_binding="0" * 64),
        replace(p, filters=()),
        replace(p, filters=RULES[::-1]),
        replace(p, filters=(("Earlier region", "=", "North"), RULES[1])),
    ):
        assert not matches_call(args, {"plan": changed_plan.as_dict()})


def test_incomplete_filter_does_not_fall_back_to_a_plain_ranking():
    from runtime.execution.suckers.browser_research import ResearchState, navigate

    # A fallback would try to access a non-existent page or model.
    with pytest.raises(ResearchStop) as exc:
        navigate(
            None, HOME, QUESTION.replace("且", "或"), None, ResearchState(), RunLog(lambda: False)
        )
    assert exc.value.code == "unsupported_table_request"


def test_exact_filter_never_masks_a_separate_read_only_request():
    text = "在本页只看大洲为“EU”的记录，找出人口最多的 4 个国家。"
    for denial in ("只看结果，不用 WPS 生成报告。", "只读，不生成报告。", "只看 WPS 生成的表格。"):
        goal = HOME + " " + text + " " + denial
        assert research_tool_for_goal(goal) != "browser_office_report"
    assert (
        research_tool_for_goal(HOME + " " + text + " 用 WPS 生成调研简报和 PDF。")
        == "browser_office_report"
    )
    assert (
        research_tool_for_goal(HOME + " " + text + " 用 WPS 生成简报，但只看结果，不要生成文件。")
        != "browser_office_report"
    )
    assert (
        research_tool_for_goal(HOME + " 只看大洲为“EU”的记录，然后用 WPS 生成报告。")
        != "browser_office_report"
    )


def test_zoom_as_a_technique_is_distinct_from_a_screen_command():
    from runtime.execution.misc.desktop_intent import recommend_execution_tier

    note = (
        HOME
        + " Assess mouse wheel zoom. Select 2 key options. List defaults with quotes and sources."
    )
    assert recommend_execution_tier(note)["preferred_tools"][0] == "browser_research"
    assert (
        recommend_execution_tier(HOME + " Zoom into the small picture")["tier"] == "vision_zoom_gui"
    )


def test_bound_grade_reopens_every_visit_and_changes_only_an_excluded_row():
    from runtime.evals._computer_bound_cases import _run
    from runtime.execution.suckers.browser_research_model import ResearchPlanner
    from tests.test_computer_research import Answers, requires_chromium

    requires_chromium()
    c = bound_cases(81662074)[0]
    labels = {"entity": "City", "measure": "Population"}
    model = Answers(
        {"entity": ["City", "Cities"], "measure": ["Population"]},
        labels,
        {"collect": 1},
    )
    result = _run(ResearchPlanner(model, "unit"), [c])[0]
    assert result["passed"] and result["matched"] and result["replayed"]
    assert result["drift_blocked"] and not result["external"]
    assert not model.answers and result["model_calls"] == 3


@pytest.mark.parametrize(
    "label,noun,reverse,terms,other,want",
    [
        ("客流量", "passengers", "乘客数量", ["Passenger count"], "Exits", True),
        ("进站量", "arrivals", "到达次数", ["Arrivals"], "Platform", True),
        ("月客流量", "passengers", "乘客数量", [], "Exits", False),
        ("每小时进站量", "arrivals", "到达次数", [], "Exits", False),
        ("售票量", "tickets", "票价", [], "Exits", False),
        ("售票量", "tickets", "门票数", ["Sales"], "Sales", False),
        ("出站量", "exits", "出站数", ["Exit count", "Departures"], "Departures", False),
    ],
)
def test_plural_measure_needs_a_blind_translation_and_cannot_drop_modifiers(
    label, noun, reverse, terms, other, want
):
    from runtime.execution.suckers.browser_research_metrics import MetricSearch

    subject = replace(_metric(), entity="车站", measure=label)
    first = MetricSearch(subject, frozenset({"station"}), frozenset({label}))
    second = MetricSearch(
        replace(subject, entity="station", measure=noun), frozenset({"车站"}), frozenset({reverse})
    )

    class Translator:
        def _ask(self, prompt, data, check, log, **kwargs):
            assert terms and prompt == choose._WITH_SUBJECT
            assert data == {"subject": "车站", "field": label}
            return check({"terms": terms})

    assert (
        first._plural_count(second, [noun.title(), other], Translator(), RunLog(lambda: False))
        is want
    )
