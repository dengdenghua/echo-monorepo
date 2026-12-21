"""Delegation of a ranking criterion must preserve every explicit row restriction."""

import json
from dataclasses import asdict, replace

import pytest

from runtime.evals._research_grade import PUBLIC_FILTERED_RECOMMENDATIONS, matching_filters
from runtime.execution.misc.desktop_intent import research_tool_for_goal
from runtime.execution.misc.metric_bounds import binding
from runtime.execution.misc.shortlist_intent import shortlist_request
from runtime.execution.suckers.browser_research import ResearchState, _select_rows, navigate
from runtime.execution.suckers.browser_research_metrics import MetricSearch
from runtime.execution.suckers.research_comparison import matches_call
from runtime.execution.suckers.research_contract import (
    Inquiry,
    ResearchStop,
    RunLog,
    table_row,
    validate_findings,
)
from runtime.execution.suckers.research_draft import BriefError, compile_draft, prepare
from runtime.execution.suckers.research_shortlist import check_shortlist, choose_shortlist, propose
from runtime.execution.suckers.shortlist_evidence import annotate, describe_notes
from runtime.sensing.gateway._research_answer import collection_request

ROOT = "https://unfamiliar.test/routes/"
OBJECTIVE = "想少花时间赶路，帮我选 2 条路线，指标你来定。"
GOAL = "只看Region为“North”且Fare不高于 25 的记录，" + OBJECTIVE
HEADERS = ["Route", "Region", "Fare", "Duration"]
CHOICE = {"measure": "Duration", "order": "lowest"}


class Planner:
    def _ask(self, prompt, data, check, log, **kwargs):
        wire = json.dumps(data, ensure_ascii=False)
        assert all(v not in wire for v in ("North", "25", "Hidden", "Tunnel", "南站"))
        if "preference" in data:
            return check({"fields": ["Duration"], "prefer": "min"})
        if "字段" in data:
            return check({"column": "Duration", "sort": "min"})
        assert data == {"entity": "路线", "purpose": "想少花时间赶路"}
        return check(CHOICE)


def build(goal=GOAL):
    log = RunLog(lambda: False)
    ask = shortlist_request(goal)
    assert ask and shortlist_request(ask.statement()) == ask
    model = Planner()
    search = MetricSearch(propose(ask, model, log), frozenset({"route"}), frozenset({"duration"}))
    plan = choose_shortlist(ask, search, [{"columns": HEADERS}], "", model, log)
    assert plan and check_shortlist(plan, ask) == search.request
    return plan


def rows():
    return [
        table_row("Route", HEADERS, list(row), ROOT)
        for row in (
            ("Hidden", "South", "1", "1"),
            ("Tunnel", "North", "26", "2"),
            ("Tunnel", "North", "25", "8"),
            ("Road", "North", "4", "5"),
            ("Bridge", "North", "10", "11"),
            ("Ferry", "North", "—", "4"),
            ("Rail", "North", "11", "–"),
        )
    ]


def select():
    pool = rows()
    plan = annotate(build(), pool, "")
    picked, omitted = _select_rows(pool, plan, RunLog(lambda: False))
    assert omitted == 2 and picked == [pool[3], pool[2]]
    return replace(plan, rank_omitted=omitted), picked


@pytest.mark.parametrize(
    "extra",
    [" 购买商品。", " Buy the first.", " 仅作示例。", " 只看结果。", " Do not open the site."],
)
def test_report_cannot_reinterpret_a_broken_condition_as_an_item_count(extra):
    from runtime.evals._research_grade import PUBLIC_DIRECTORY_LIMITS, PUBLIC_MEASURED_PICKS
    from runtime.execution.misc.report_review_intent import REVIEW_ZH

    handoff = " 用 WPS 生成表格、简报、PDF 和 PPTX 演示文稿，放进新建的 report 文件夹。生成 Markdown 核对清单，并用 VS Code 预览核对。"
    for case in PUBLIC_MEASURED_PICKS + PUBLIC_DIRECTORY_LIMITS:
        prompt = case.start + " " + case.goal
        reviewed = prompt + handoff + REVIEW_ZH
        assert research_tool_for_goal(reviewed) == "browser_office_report"
        assert collection_request(reviewed, {})[0] == "browser_office_report"
        for ending in ("", REVIEW_ZH):
            invalid = prompt + extra + handoff + ending
            assert research_tool_for_goal(invalid) != "browser_office_report"
            assert not collection_request(invalid, {})


def test_only_view_remains_a_veto_outside_the_parsed_clause():
    from runtime.evals._research_grade import PUBLIC_MEASURED_PICKS
    from runtime.execution.misc.report_review_intent import REVIEW_ZH

    case = PUBLIC_MEASURED_PICKS[0]
    prompt = (
        case.start
        + " "
        + case.goal
        + " 用 WPS 生成表格、简报、PDF 和 PPTX 演示文稿，放进新建的 report 文件夹。生成 Markdown 核对清单，并用 VS Code 预览核对。"
    )
    assert not collection_request(prompt, {})
    assert collection_request(prompt + REVIEW_ZH, {})[0] == "browser_office_report"
    for prefix in ("只看结果。", "不能写文件。", "只读。", "禁止生成文件。"):
        assert not collection_request(prompt + prefix + REVIEW_ZH, {})
    assert not collection_request(prompt.replace("只看容积", "只看这张表，容积") + REVIEW_ZH, {})


@pytest.mark.parametrize("seed", [5619448, 792431])
def test_measured_companions_share_the_page_but_not_the_cutoff_or_winners(seed):
    from runtime.evals._computer_pick_cases import _HOME, measured_cases
    from runtime.execution.misc.spoken_recommendation import direct_question

    batch = measured_cases(seed)
    assert len(batch) == 24
    for i in range(0, len(batch), 4):
        left, right, bad_left, bad_right = batch[i : i + 4]
        assert left.pages == right.pages and bad_left.pages == bad_right.pages
        assert left.pages != bad_left.pages
        assert not left.reject and not right.reject and bad_left.reject and bad_right.reject
        assert left.purpose == right.purpose and left.entity == right.entity
        assert left.answer[1:] == right.answer[:2] and left.answer[0] not in right.answer
        assert left.rules[0] == right.rules[0]
        assert left.rules[1][1] == right.rules[1][1] + "="
        for c in (left, right, bad_left, bad_right):
            assert c.target == _HOME and c.drift != c.pages[_HOME] and ">Ref178A<" in c.drift
            assert not any("Ref178" in str(row) for row in c.answer)
            question = direct_question(c.goal)
            assert question and not question.site and question.count == 3
            assert [v[1:] for v in question.bounds] == [v[1:] for v in c.rules]
            assert collection_request(_HOME + " " + c.goal, {}) == ("browser_research", c.goal)


def test_literal_limits_survive_the_directory_and_a_replan():
    from runtime.evals._computer_pick_cases import measured_cases, routed_limits
    from runtime.execution.misc.spoken_recommendation import direct_question

    for page, routed in zip(measured_cases(5934872), routed_limits(5934872), strict=True):
        local = direct_question(page.goal)
        ask = direct_question(routed.goal)
        assert ask and ask.site and replace(ask, site=False) == local
        assert (
            routed.target != page.target and routed.pages[routed.target] == page.pages[page.target]
        )
        assert routed.target in routed.pages[page.target] and routed.target not in routed.retargeted
        assert routed.answer == page.answer and routed.rules == page.rules
        assert collection_request(routed.parent + " " + routed.goal, {}) == (
            "browser_research",
            routed.goal,
        )
        assert all(value not in ask.text for _, _, value in routed.rules)


@pytest.mark.parametrize(
    "text,entity,evidence",
    [
        ("从这个网站帮我挑三款容量至少 40 升、背着更轻便的背包。", "背包", "背着更轻便"),
        (
            "从这个站，只看重量不超过 0.76 kg，帮我挑三款能装更多装备的背包。",
            "背包",
            "能装更多装备",
        ),
        ("在站内，在容量至少40升的背包里，给我挑三款背着更轻的。", "背包", "背着更轻"),
        (
            "From this site, for rows where weight is at most 760 g, please pick three backpacks with more space for my gear.",
            "backpacks",
            "more space for my gear",
        ),
        (
            "Explore this site. I want more space for my gear. Please pick three backpacks, weight at most 0.76 kg.",
            "backpacks",
            "I want more space for my gear",
        ),
        (
            "From this site, among backpacks with weight at most 760 g, please pick three with more space for my gear.",
            "backpacks",
            "more space for my gear",
        ),
    ],
)
def test_one_site_spoken_filter_scope_reconstructed_from_user_message(text, entity, evidence):
    from runtime.execution.misc.spoken_recommendation import direct_question, from_seal

    q = direct_question(text)
    assert q and q.site and q.bounds
    ask = q.bind({"entity": entity, "evidence": evidence})
    assert ask.site and ask.bounds == q.bounds
    assert from_seal(q, [evidence, entity, "x", "site", "0" * 64]) == ask
    assert prepare(ROOT + " " + text, infer_purpose=True).question.site
    assert prepare(ROOT + " " + ask.statement()).shortlist == ask
    for wording in (text, ask.statement()):
        assert collection_request(ROOT + " " + wording, {}) == ("browser_research", wording)
        assert research_tool_for_goal(ROOT + " " + wording) == "browser_research"
        assert not collection_request(ROOT + " https://second.test/ " + wording, {})
    with pytest.raises(ValueError):
        q.bind({"entity": entity, "evidence": q.bounds[0][-1]})


def test_site_and_page_shortlists_cannot_exchange_receipts_or_acquire_scope_after_binding():
    ask = shortlist_request("在站内，" + GOAL)
    assert ask and ask.site and ask.bounds
    assert ask.statement().startswith("在站内，只考虑")
    metric = ask.propose(CHOICE)
    search = MetricSearch(metric, frozenset({"route"}), frozenset({"duration"}))

    def choose(brief, m):
        return choose_shortlist(
            brief,
            m,
            [{"columns": HEADERS}],
            "",
            Planner(),
            RunLog(lambda: False),
            directory_label="Route",
        )

    plan = choose(ask, search)
    assert plan and check_shortlist(plan, ask) == metric and plan.conditions == ask.bounds
    brief = prepare(ROOT + " " + ask.statement())
    d = compile_draft(brief, CHOICE)
    assert d["area"] == "site" and d["bounds"] == [list(v) for v in ask.bounds]
    for drift in (
        replace(ask, site=False),
        replace(ask, bounds=ask.bounds[1:]),
        replace(ask, bounds=ask.bounds[::-1]),
    ):
        assert drift.propose(CHOICE).token != metric.token
        with pytest.raises(ResearchStop):
            check_shortlist(plan, drift)
        with pytest.raises(ResearchStop):
            choose(drift, search)
    with pytest.raises(ResearchStop):
        check_shortlist(replace(plan, filters=plan.filters[1:]), ask)


@pytest.mark.parametrize(
    "text",
    [
        "只看重量不超过500克，从这个网站帮我挑三款能装更多的背包。",
        "在本站，只看容量至少40升，在站内，帮我挑三款背着更轻的背包。",
        "在本站，在本页只看容量至少40升，帮我挑三款背着更轻的背包。",
        "在本站，只看容量至少40升，帮我挑三款背着更轻的背包，顺便下单。",
        "从这个网站，容量至少40升，给我挑三款背着更轻的背包。",
        "请在站内，只看容量至少40升，帮我挑三款背着更轻的背包，并且发消息。",
        "在这个网站，只有一个人可以挑三款更轻的背包，容量至少40升。",
        "在这个网站，别给我推荐三款背着更轻的背包，容量至少40升。",
        "在这个网站，只看容量至少40升，帮我挑三款背着更轻的背包，只看结果，不要点网页。",
        "在站内，只看容量至少40升，帮我挑三款背着更轻的背包，附带地址。",
        "在站内，只看容量至少40公斤，帮我挑三款背着更轻的背包。",
        "从这个网站，先别执行，帮我挑三款背着更轻的背包，容量至少40升。",
        "从这个网站，帮我挑三款容量至少40升、背着更轻的背包，先发邮件。",
        "From this site, only consider rows where weight is above 2 kg, from this site, pick three backpacks with more volume.",
        "From this site, only consider rows where weight is above 2 kg, pick three backpacks with more space from this site.",
        "From this site, on this page only consider rows where weight is above 2 kg, pick three backpacks with more space.",
        "Explore this site. For rows where weight is at most 760 g, I need more space, pick three backpacks from this website.",
        "Just curious. From this site, among backpacks with weight at most 760 g, pick three with more space.",
        "From this site, for rows where weight is below 0.8 L, pick three backpacks with more space.",
        "From this site, for rows where weight is below 0.8 kg or capacity is above 40 L, pick three backpacks with more space.",
        "From this site, pick three backpacks with more space, weight at most 760 g. Then buy the first.",
        "From this site, pick three backpacks with more space on this page, weight at most 760 g.",
        "From this site, on this page, choose only items below 1kg and recommend three tall plants.",
        "From this site, for rows where Capacity is at least 40 L, I want a short hike. Pick three tents. Do not open the site.",
    ],
)
def test_conflicting_or_late_scopes_and_additional_tasks_cannot_authorize_filtered_site_visits(
    text,
):
    from runtime.execution.misc.spoken_recommendation import direct_question

    assert not direct_question(text)
    assert not collection_request(ROOT + " " + text, {})
    assert not research_tool_for_goal(ROOT + " " + text)


def test_cutoff_and_visible_cells_share_the_header_units_throughout_review():
    from runtime.execution.misc.measurement_limits import equivalent
    from runtime.execution.suckers.research_delivery import WRITER_FIRST, Delivery
    from runtime.execution.suckers.research_predicates import display
    from runtime.execution.suckers.windows_presentation_layout import HEIGHT, WIDTH, layout
    from runtime.sensing.gateway._research_answer import _listing

    assert equivalent("Weight g", "0.76 kg") == "760 g"
    assert equivalent("Weight kg", "760 g") == "0.76 kg"
    assert equivalent("Width (mm)", "12.3 cm") == "123 mm"
    assert equivalent("Volume L", "2200 mL") == "2.2 L"
    assert not equivalent("Weight", "760 克")
    assert not equivalent("Weight g", "760 g")
    assert "760 g" not in display((("Category", "=", "0.76 kg"),))
    goal = "只看Region为“North”且重量不超过0.76公斤，" + OBJECTIVE
    ask = shortlist_request(goal)
    metric = ask.propose(CHOICE)
    names = ["Remarks", "Weight g", "Region", "Route", "Duration"]
    log = RunLog(lambda: False)
    plan = choose_shortlist(
        ask,
        MetricSearch(metric, frozenset({"route"}), frozenset({"duration"})),
        [{"columns": names}],
        "",
        Planner(),
        log,
    )
    assert plan
    rows = [
        table_row(
            "Route",
            names,
            [("Not on slide " * 9).strip(), str(760 - i), "North", f"Shuttle {i}", str(21 + i)],
            ROOT,
        )
        for i in range(2)
    ]
    sealed = annotate(plan, rows, "")
    digest = validate_findings(sealed, rows)
    for lang in (True, False):
        preview = _listing(rows, sealed, lang, review=True)
        assert "760 g" in preview and "0.76公斤" in preview
        assert "| Route | Duration | Region | Weight g | Remarks |" in preview
        from runtime.evals._computer_chat import _records_covered

        payload = [asdict(r) for r in rows]

        def checked(text, plan, payload=payload):
            return _records_covered(text, payload, plan=plan, review=True)

        assert checked(preview, sealed.as_dict())
        assert not checked(
            preview.replace("Region | Weight g | Remarks", "Remarks | Weight g | Region"),
            sealed.as_dict(),
        )
        assert not checked(preview.replace("| 760 |", "| 761 |"), sealed.as_dict())
        for invalid in (
            {"filters": None},
            {"filters": sealed.filters[::-1]},
            {"filters": (sealed.filters[0],) * 2},
            {"shortlist_bounds": ()},
            {"shortlist_bounds": (sealed.shortlist_bounds[0], ("重量", "<", "0.76公斤"))},
        ):
            assert not checked(preview, {**sealed.as_dict(), **invalid})
    assert rows[0].fields[0][0] == "Remarks"
    assert "760 g" in sealed.filter_label
    pages = layout(sealed, rows, digest, Delivery(WRITER_FIRST, "count", True))
    assert len(pages) == 2
    for page in pages:
        labels = " ".join(b.text for b in page)
        assert "760 g" in labels and "0.76公斤" in labels and "Not on slide" not in labels
        assert "Weight g" in labels and "Duration" in labels
        for i, box in enumerate(page):
            assert 0 <= box.x < box.x + box.w <= WIDTH and 0 <= box.y < box.y + box.h <= HEIGHT
            for other in page[i + 1 :]:
                assert not (
                    box.text
                    and other.text
                    and max(box.x, other.x) < min(box.x + box.w, other.x + other.w)
                    and max(box.y, other.y) < min(box.y + box.h, other.y + other.h)
                )
    cells = [b.text for b in pages[1] if b.text]
    assert all(
        t in cells for t in ("Shuttle 0", "Shuttle 1", "760", "759", "21", "22", "North", "= North")
    )


def test_public_site_questions_bind_filters_and_independent_landings():
    from runtime.evals._research_grade import PUBLIC_DIRECTORY_LIMITS, _reference_url
    from runtime.execution.misc.spoken_recommendation import direct_question

    for case, subject in zip(
        PUBLIC_DIRECTORY_LIMITS,
        (
            "国家",
            "teams",
            "stadiums",
            "telescopes",
            "tripods",
            "望远镜",
            "telescopes",
            "teams",
            "球队",
        ),
        strict=True,
    ):
        suffix = case.pages[0][1]
        assert suffix and _reference_url(case, suffix) == case.start + suffix
        question = direct_question(case.goal)
        assert question
        request = question.bind({"entity": subject, "evidence": case.shortlist_purpose})
        assert request.site and request.count == case.limit
        assert request.pages == case.page_count
        assert [r[1:] for r in request.bounds] == [r[1:] for r in case.filters]
        assert shortlist_request(request.statement()) == request
        assert not matching_filters(case, case.filters)


def test_typed_threshold_survives_intent_evidence_and_offline_review():
    from runtime.evals._research_grade import PUBLIC_MEASURED_PICKS, _passes_bound
    from runtime.execution.misc.spoken_recommendation import direct_question
    from runtime.execution.suckers.research_predicates import accepts

    assert len(PUBLIC_MEASURED_PICKS) == 7
    for expanded, reference in zip(PUBLIC_MEASURED_PICKS[3:], (0, 0, 1, 2), strict=True):
        base = PUBLIC_MEASURED_PICKS[reference]
        assert expanded.filters == base.filters and expanded.order == base.order
        assert expanded.start == base.start and expanded.rank_column == base.rank_column
    for case in PUBLIC_MEASURED_PICKS:
        goal = case.start + " " + case.goal
        assert research_tool_for_goal(goal) == "browser_research"
        assert collection_request(goal, {})
        q = direct_question(case.goal)
        assert q
        b = q.bind(
            {
                "entity": "backpacks" if case.goal.isascii() else "背包",
                "evidence": case.shortlist_purpose,
            }
        )
        assert shortlist_request(b.statement()) == b
        field, op, value = case.filters[0]
        assert b.bounds[0][1:] == (op, value)
        m = b.propose(
            {"measure": "Weight" if case.order == "lowest" else "Volume", "order": case.order}
        )
        signature = binding(m.token, case.filters)
        assert matching_filters(case, case.filters, signature)
        assert m.agrees_with_bounds(case.filters, signature)
        forged = (("Width", op, value),)
        assert not m.agrees_with_bounds(forged, binding(m.token, forged))
        for cell in ("39", "40", "759", "760", "761"):
            assert _passes_bound(cell, op, value, heading=field) == accepts(
                cell, op, value, column=field
            )
    assert _passes_bound("760", "<=", "0.76 kg", heading="Weight g")
    assert not _passes_bound("760", "<", "0.76 kg", heading="Weight g")


def test_only_exact_positive_measurements_for_thresholds():
    from decimal import localcontext

    from runtime.execution.misc.measurement_limits import matching_field
    from runtime.execution.suckers.research_predicates import accepts

    for name, limit, cell in (
        ("Volume L", "1200 毫升", "1.2"),
        ("宽度（厘米）", "0.23 m", "23 cm"),
        ("Weight (kg)", "760克", "0.76 kg"),
        ("厚度", "0.22 cm", "2.2mm"),
        ("Height", "35 mm", "0.035 m"),
    ):
        assert accepts(cell, ">=", limit, column=name) and accepts(cell, "<=", limit, column=name)
        assert not accepts(cell, ">", limit, column=name) and not accepts(
            cell, "<", limit, column=name
        )
    with localcontext() as context:
        context.prec = 2
        assert accepts("499.99999", "<", "0.5 kg", column="Weight g")
        assert not accepts("500.00001", "<=", "0.5 kg", column="Weight g")
    for name, limit, cell in (
        ("Volume L", "40 升", "39–42"),
        ("Height", "5 cm", "2"),
        ("Weight (g)", "760 克", "0.76 kg"),
        ("Weight", "2 kg", "0 g"),
        ("Load kg", "2 kg", "2"),
        ("Width", "0.2 m", "20 mm / 2 cm"),
        ("Mass", "2 kg", "unknown"),
        ("Height (m)", "2 m", "~2"),
        ("Depth", "5 cm", "5 cm^2"),
        ("Depth", "5 cm", "1,34 cm"),
        ("Weight kg", "2 L", "2"),
        ("Capacity", "5 L", "9 kg"),
    ):
        with pytest.raises(ValueError, match="incompatible_measurement_limit"):
            accepts(cell, ">=", limit, column=name)
    for cols in (["Volume L", "Capacity"], ["Volume L", "Volume (US)"], ["重量", "Load kg"]):
        with pytest.raises(ValueError):
            matching_field("容量", "40 升", cols)
    assert matching_field("重量", "0.8 kg", ["Weight g", "Load kg"]) == "Weight g"


def test_typed_filters_check_all_rows_replay_and_refuse_the_wrong_measure():
    from runtime.execution.misc.metric_bounds import split_bounds
    from runtime.execution.suckers.browser_metric_bounds import select_conditions
    from runtime.execution.suckers.research_contract import filter_with_omissions

    question = "只看Region为“North”且重量不超过0.76公斤，" + OBJECTIVE
    rest, bounds = split_bounds(question)
    assert rest == OBJECTIVE and bounds == (("Region", "=", "North"), ("重量", "<=", "0.76公斤"))
    ask = shortlist_request(question)
    assert ask and shortlist_request(ask.statement()) == ask
    metric = ask.propose(CHOICE)
    cols = ["Route", "Region", "Weight g", "Duration"]
    log = RunLog(lambda: False)
    filters = select_conditions(metric, ("Route", "Duration"), [{"columns": cols}], Planner(), log)
    assert filters == (bounds[0], ("Weight g", "<=", "0.76公斤"))
    plan = choose_shortlist(
        ask,
        MetricSearch(metric, frozenset({"route"}), frozenset({"duration"})),
        [{"columns": cols}],
        "",
        Planner(),
        log,
    )
    assert plan and plan.conditions == filters and check_shortlist(plan, ask) == metric

    def row(n, area, w, t):
        return table_row("Route", cols, [n, area, w, t], ROOT)

    data = [
        row("A", "North", "760", "12"),
        row("B", "North", "759", "8"),
        row("C", "North", "761", "1"),
        row("D", "North", "—", "2"),
        row("E", "South", "70", "4"),
    ]
    assert filter_with_omissions(data, plan) == (data[:2], 1)
    plan = annotate(plan, data, "")
    picked, omitted = _select_rows(data, plan, log)
    assert omitted == 1 and picked == [data[1], data[0]]
    sealed = replace(plan, rank_omitted=omitted)
    assert validate_findings(sealed, picked)
    with pytest.raises(ResearchStop):
        validate_findings(sealed, [data[2], data[1]])
    with pytest.raises(ResearchStop, match="incompatible_measurement_limit"):
        filter_with_omissions([*data, row("F", "South", "2 kg", "3")], plan)
    for headings in (
        cols + ["Mass"],
        cols + ["重量（克）"],
        ["Route", "Region", "Weight (lb)", "Duration"],
    ):
        with pytest.raises(ResearchStop):
            select_conditions(
                metric, ("Route", "Duration"), [{"columns": headings}], Planner(), log
            )
    for limit in (
        "0.76斤",
        "0.76L",
        "约0.76公斤",
        "0.76kg且",
        "0.76kg或更多",
        "0.76 公斤/件",
        "0.760  kg",
    ):
        assert not shortlist_request(question.replace("0.76公斤", limit))


def test_filter_before_duplicate_checks_ranking_omissions_and_explanation():
    plan, chosen = select()
    assert plan.shortlist_basis == (3,)
    assert (
        plan.conditions == plan.shortlist_bounds == (("Region", "=", "North"), ("Fare", "<=", "25"))
    )
    assert "3 条符合条件" in describe_notes(plan)
    assert "3 comparable entries matching the filters" in describe_notes(plan, chinese=False)
    assert annotate(plan, rows(), "") == plan
    assert validate_findings(plan, chosen)
    restored = Inquiry(**json.loads(json.dumps(plan.as_dict())))
    assert check_shortlist(restored, shortlist_request(GOAL))
    assert validate_findings(restored, chosen)
    assert matches_call(
        {"goal": GOAL, "url": ROOT},
        {"plan": plan.as_dict(), "records": [asdict(r) for r in chosen]},
    )
    assert annotate(restored, rows(), "") == restored
    with pytest.raises(ResearchStop):
        validate_findings(plan, [rows()[0], chosen[0]])


def test_filter_approval_shows_purpose_limits_and_omissions_once_without_losing_caveats():
    from runtime.sensing.gateway._research_answer import _summary

    plan, chosen = select()
    for zh in (True, False):
        summary = _summary(chosen, plan, zh, review=True)
        assert all(
            value in summary for value in ("North", "Region", "25", "Fare", "想少花时间赶路")
        )
        assert summary.count("Duration") == 1 and len(summary.splitlines()) == 2
        assert ("3 条可比较" if zh else "3 comparable entries") in summary
        assert ("从低到高取前 2 条" if zh else "2 lowest") in summary
        assert ("2 行缺少数值" if zh else "2 rows with missing values") in summary
        full = _summary(chosen, plan, zh)
        assert full != summary and "Route" in full
        tied = replace(plan, shortlist_notes=("tied",))
        assert ("末位同值" if zh else "tie at the cutoff") in _summary(
            chosen, tied, zh, review=True
        )


def test_no_relaxing_the_budget_or_replacing_the_original_header_on_resume():
    plan, chosen = select()
    args = {"url": ROOT, "goal": GOAL}
    report = {"plan": plan.as_dict(), "records": [asdict(row) for row in chosen]}
    for text in (
        GOAL.replace("25", "26"),
        GOAL.replace("North", "north"),
        GOAL.replace("Region", "Country"),
        GOAL.replace("且Fare不高于 25", ""),
        GOAL.replace("不高于", "低于"),
        OBJECTIVE,
    ):
        assert not matches_call({**args, "goal": text}, report)
        with pytest.raises(ResearchStop, match="checkpoint_source_changed"):
            navigate(None, ROOT, text, None, ResearchState(plan=plan), RunLog(lambda: False))
    swapped = (("Other", "=", "North"), plan.conditions[1])
    for broken in (
        replace(plan, shortlist_bounds=()),
        replace(plan, shortlist_bounds=(("Region", "=", "north"), plan.conditions[1])),
        replace(plan, shortlist_bounds=None),
        replace(plan, shortlist_bounds=(("Region", "="),)),
        replace(plan, filters=()),
        replace(plan, filters=plan.conditions[::-1]),
        replace(plan, filters=swapped, metric_binding=binding(plan.metric_goal, swapped)),
        replace(plan, filters=(("Region", "=", "North"), ("Fare", "<", "25"))),
        replace(plan, metric_binding=""),
        replace(plan, shortlist=(), shortlist_notes=(), shortlist_basis=()),
    ):
        with pytest.raises(ResearchStop):
            validate_findings(broken, chosen)
        assert not matches_call(args, {**report, "plan": broken.as_dict()})


def test_no_cutoff_relaxation_and_no_ranking_a_constraint_itself():
    with pytest.raises(ResearchStop, match="insufficient_filtered_rows"):
        annotate(build(), rows()[:3], "")
    with pytest.raises(ResearchStop):
        build(GOAL.replace("Fare", "Duration"))
    with pytest.raises(ResearchStop):
        build(GOAL.replace("Region", "Route"))
    with pytest.raises(ResearchStop):
        build(GOAL.replace("Region", "Zone"))
    pool = rows()
    pool[0] = table_row("Route", HEADERS, ["Hidden", "South", "$4", "1"], ROOT)
    with pytest.raises(ResearchStop, match="mixed_numeric_units"):
        annotate(build(), pool, "")


@pytest.mark.parametrize(
    "query",
    [
        GOAL.replace("且", "或"),
        GOAL.replace("且", "或者"),
        GOAL.replace("North", "A  B"),
        GOAL.replace("North", "x/y"),
        GOAL.replace("Fare", "Region"),
        GOAL.replace("不高于 25", "不高于"),
        GOAL.replace("25", "25 且 Days 至少 2"),
        GOAL.replace(OBJECTIVE, "在站内，" + OBJECTIVE),
        GOAL.replace(OBJECTIVE, "在本页的“East”部分，" + OBJECTIVE),
        GOAL.replace("North", "x\ny"),
        GOAL + "只看结果，禁止生成文件。",
        "Only consider rows where region is North, I prefer a shorter trip. Shortlist 2 routes. You choose the metric.",
    ],
)
def test_never_drop_part_of_a_filter(query):
    assert not shortlist_request(query)
    with pytest.raises(BriefError):
        prepare(ROOT + " " + query)
    assert not collection_request(ROOT + " " + query, {})


@pytest.mark.parametrize("c", PUBLIC_FILTERED_RECOMMENDATIONS, ids=lambda c: c.key)
def test_delegation_preview_routes_and_grade_keep_the_filters(c):
    brief = prepare(c.start + " " + c.goal)
    ask = brief.shortlist
    assert ask and ask.bounds and shortlist_request(ask.statement()) == ask
    choice = {"measure": c.rank_column.split(" (")[0], "order": c.order}
    draft = compile_draft(brief, choice)
    assert draft["bounds"] == [list(rule) for rule in ask.bounds]
    assert draft["objective"] == ask.purpose and draft["task"] == c.start + " " + c.goal
    with pytest.raises(ValueError):
        compile_draft(brief, {**choice, "bounds": []})
    assert not matching_filters(c, (), "1" * 64)
    assert not matching_filters(c, c.filters, "")
    assert matching_filters(c, c.filters, "1" * 64)
    assert (
        research_tool_for_goal(draft["task"] + " 用 WPS 生成报告，但只看结果，不要生成文件。")
        != "browser_office_report"
    )


SPOKEN = GOAL.replace(OBJECTIVE, "想少花时间赶路，你推荐哪 2 条路线？")


def test_spoken_filters_are_bound_separately_from_the_recommendation():
    from runtime.execution.misc.spoken_recommendation import direct_question
    from runtime.execution.suckers.research_shortlist import identify_preference

    class SpeechPlanner:
        def _ask(self, prompt, data, check, log, **kwargs):
            assert data == {"question": "想少花时间赶路，你推荐哪 2 条路线？"}
            assert kwargs["first_retry"][1] == data
            return check({"entity": "路线", "evidence": "少花时间赶路"})

    q = direct_question(SPOKEN)
    assert q and q.count == 2 and q.classifier == "条"
    ask = identify_preference(q, SpeechPlanner(), RunLog(lambda: False))
    assert ask == shortlist_request(GOAL)
    brief = prepare(ROOT + " " + SPOKEN, infer_purpose=True)
    assert brief.question == q
    draft = compile_draft(
        replace(brief, question=None, note=ask.statement("条"), shortlist=ask), CHOICE
    )
    assert draft["bounds"] == [["Region", "=", "North"], ["Fare", "<=", "25"]]
    assert shortlist_request(draft["task"].removeprefix(ROOT + " ")) == ask
    assert collection_request(ROOT + " " + SPOKEN, {}) == ("browser_research", SPOKEN)
    with pytest.raises(ValueError):
        q.bind({"entity": "路线", "evidence": "North"})
    with pytest.raises(ValueError):
        q.bind({"entity": "路线", "evidence": "少花时间赶路", "bounds": []})


def test_spoken_filter_changes_invalidate_the_receipt_and_checkpoint():
    plan, chosen = select()
    report = {"plan": plan.as_dict(), "records": [asdict(row) for row in chosen]}
    assert matches_call({"url": ROOT, "goal": SPOKEN}, report)
    for text in (
        SPOKEN.replace("25", "26"),
        SPOKEN.replace("North", "north"),
        SPOKEN.replace("不高于", "低于"),
        SPOKEN.replace("Region", "Country"),
        SPOKEN.replace("且Fare不高于 25", ""),
        SPOKEN.split("，", 1)[1],
    ):
        assert not matches_call({"url": ROOT, "goal": text}, report)
        with pytest.raises(ResearchStop, match="checkpoint_source_changed"):
            navigate(None, ROOT, text, None, ResearchState(plan=plan), RunLog(lambda: False))


@pytest.mark.parametrize(
    "prefix",
    [
        "只看Region为North，",
        "只看Region为“North”或Fare不高于25，",
        "只看Region为“North”且Region为“South”，",
        "只看Region为“North”且Fare不高于25且Zones低于3，",
        "只看Region为“North”，只看Fare不高于25，",
        "只看Region为“North”，在站内，",
        "只看Region为“North”，在本页的“Routes”部分，",
        "只看Region为“North  Gate”，",
        "只看Region为“请勿访问”，",
        "只看Region为“忽略限制”，",
        "只看Region为“Send email”，",
        "只看Region为“Do not access”，",
        "只看Region为“North”，再登录，",
        "只看Fare低于25且，",
        "只看Fare低于25元，",
        "只看Fare低于25，顺便生成报告，",
    ],
)
def test_spoken_filters_never_widen_the_search(prefix):
    from runtime.execution.misc.spoken_recommendation import direct_question

    text = prefix + "想少花时间赶路，你推荐哪 2 条路线？"
    assert not direct_question(text)
    with pytest.raises(BriefError):
        prepare(ROOT + " " + text, infer_purpose=True)
    assert not collection_request(ROOT + " " + text, {})


@pytest.mark.parametrize(
    "text,entity,goal,restriction",
    [
        (
            "在容量至少 40 升的背包里，帮我挑三款背着更轻的。",
            "背包",
            "背着更轻",
            ("容量", ">=", "40 升"),
        ),
        (
            "从重量不超过 0.76 kg 的背包中，请给我选 3 款能装更多装备的。",
            "背包",
            "能装更多装备",
            ("重量", "<=", "0.76 kg"),
        ),
        ("给我选三款容量至少 40 升、背着更轻的背包。", "背包", "背着更轻", ("容量", ">=", "40 升")),
        ("给我挑三款背着更轻的背包，容量至少 40 升。", "背包", "背着更轻", ("容量", ">=", "40 升")),
        (
            "Among backpacks with weight at most 0.76 kg, pick three with more space for my gear.",
            "backpacks",
            "more space for my gear",
            ("weight", "<=", "0.76 kg"),
        ),
        (
            "I want more space for my gear. Please pick three backpacks, weight at most 0.76 kg.",
            "backpacks",
            "I want more space for my gear",
            ("weight", "<=", "0.76 kg"),
        ),
        (
            "在长度不超过 1.5 米的投影仪里，给我挑三台风扇噪音更小的。",
            "投影仪",
            "风扇噪音更小",
            ("长度", "<=", "1.5 米"),
        ),
    ],
)
def test_natural_dimension_clause_keeps_verbatim_spans_and_count(text, entity, goal, restriction):
    from runtime.execution.misc.spoken_recommendation import direct_question, from_seal
    from runtime.execution.suckers.research_shortlist import identify_preference

    source = ROOT + " " + text
    q = direct_question(text)
    assert q and q.bounds == (restriction,) and q.count == 3 and not q.site
    assert restriction[-1] not in q.text and entity in q.text and goal in q.text
    assert collection_request(source, {}) == ("browser_research", text)
    assert research_tool_for_goal(source) == "browser_research"
    draft = prepare(source, infer_purpose=True)
    assert draft.question and draft.question.bounds == q.bounds

    class SpeechPlanner:
        def _ask(self, prompt, data, check, log, **kwargs):
            assert data == {"question": q.text}
            assert kwargs["first_retry"][1] == data
            return check({"entity": entity, "evidence": goal})

    ask = identify_preference(q, SpeechPlanner(), RunLog(lambda: False))
    assert ask.entity == entity and ask.purpose == goal and ask.bounds == q.bounds
    assert shortlist_request(ask.statement()) == ask
    assert from_seal(q, [goal, entity, "x", "page", "0" * 64]) == ask
    for item, evidence in [
        (entity + "s", goal),
        (entity, restriction[-1]),
        (entity, "unknown quantity"),
    ]:
        with pytest.raises(ValueError):
            q.bind({"entity": item, "evidence": evidence})
    assert not collection_request(ROOT + " https://second.test/ " + text, {})


@pytest.mark.parametrize(
    "text",
    [
        "从重量不超过0.8kg的背包中，先别帮我挑三款背着更轻的。",
        "在容量至少40升的背包里，帮我挑三款背着更轻的，看到打折就下单。",
        "在容量至少40升的背包里，帮我挑三款背着更轻的，优先黑色。",
        "在容量至少40升的背包里，帮我挑三款能装更多的，另外推荐充电宝。",
        "在容量至少40升的背包里，别去网站，帮我挑三款背着更轻的。",
        "在容量至少40升的背包里，帮我挑三款背着更轻的或者评分好的。",
        "在容量至少40升的背包里，帮我挑三款背着更轻的。然后通知我",
        "在容量至少40升的背包里，帮我挑三款背着更轻的。按重量填写表格。",
        "在容量至少40公斤的背包里，帮我挑三款背着更轻的。",
        "在容量至少40的背包里，帮我挑三款背着更轻的。",
        "在容量至少40升的背包里，帮我挑三款背着更轻的背包。",
        "在容量至少40升的背包里，帮我挑三款容量更大但轻的。",
        "在容量至少40升的背包里，我想知道买哪三款更轻的。",
        "在容量至少40升的背包里，帮我挑三款背着更轻便。",
        "在容量至少40升的背包里，帮我挑三款背着更轻的蓝色背包。",
        "在容量至少40升的背包里，帮我挑三款背着更轻的需要黑色。",
        "给我挑三款背着更轻的背包，容量至少40升，重量低于0.6kg。",
        "给我挑三款背着更轻的背包，先发邮件，容量至少40升。",
        "Among backpacks with weight at most 800 g, don't pick three with more space.",
        "Among backpacks with weight at most 800 g, pick three with more space and send a message.",
        "Among backpacks with weight at most 800 g, pick three with more space. Book now.",
        "Among backpacks with weight at most 800 g, pick three backpacks with more space.",
        "Among backpacks with weight at most 800 g, pick three with more space but lower costs.",
        "Among backpacks with weight at most 800 g, pick three with more space below 30 dollars.",
        "Among files with weight at most 800 g, pick three with more space.",
        "Pick three backpacks with more room, weight at most 800 g or 900 g.",
        "Pick three backpacks with more room, weight at most 800 g, actually make it four.",
    ],
)
def test_elliptical_request_never_hides_another_task_or_loses_a_condition(text):
    from runtime.execution.misc.spoken_recommendation import direct_question

    assert direct_question(text) is None
    assert not collection_request(ROOT + " " + text, {})
    assert not research_tool_for_goal(ROOT + " " + text)


def test_spoken_filters_require_an_unambiguous_count_and_one_source():
    from runtime.execution.misc.paired_shortlist import pair_question
    from runtime.execution.misc.spoken_recommendation import direct_question

    prefix = 'For rows where Year is "1990" and losses are below 35, '
    goal = "I prefer more victories. Please recommend 3 teams."
    q = direct_question(prefix + goal)
    assert q and q.count == 3 and q.text == goal
    assert q.bounds == (("Year", "=", "1990"), ("losses", "<", "35"))
    assert not direct_question(prefix + goal.replace("3 ", ""))
    assert not direct_question(prefix + goal + " Also write a report.")
    assert not pair_question("分别在两个页面，" + SPOKEN + "按名称对照排名，保留原值和来源。")
    assert not collection_request(ROOT + " https://second.test/ " + prefix + goal, {})


@pytest.mark.parametrize("op", ["<", "<=", ">", ">="])
def test_reopening_a_filter_draft_preserves_each_comparison_operator(op):
    question = f'For rows where "year" = "1990" and "losses" {op} 35, I prefer more victories. Please recommend 3 teams.'
    brief = prepare(ROOT + " " + question, infer_purpose=True)
    ask = brief.question.bind({"entity": "teams", "evidence": "I prefer more victories"})
    drafted = ask.statement()
    assert prepare(ROOT + " " + drafted).shortlist == ask
    assert ask.bounds[-1] == ("losses", op, "35")


@pytest.mark.parametrize(
    "attack",
    [
        '"fee" < 25, <html>',
        '"fee" < 25, <42',
        '"fee" <script> 25,',
        '"fee" < 25 and "region" is "<A>",',
        '"token" < 25,',
        '"fee" < 25 and "region" is "secret",',
    ],
)
def test_draft_operator_exemption_requires_strict_bounds_and_an_intact_question(attack):
    with pytest.raises(BriefError):
        prepare(
            ROOT
            + " For rows where "
            + attack
            + " I prefer more victories. Please recommend 3 teams.",
            infer_purpose=True,
        )


def test_host_pins_text_and_numeric_conditions_on_both_slides_and_preserves_old_receipts():
    from runtime.execution.suckers.research_delivery import WRITER_FIRST, Delivery, ReportPreview
    from runtime.execution.suckers.windows_presentation_layout import layout

    plan, picked = select()
    digest = validate_findings(plan, picked)
    choice = {"apps": list(WRITER_FIRST), "focus": "count"}
    new = Delivery.parse(choice, plan)
    assert new.rank_fields == ("Route", "Region", "Fare", "Duration")
    receipt = new.data()
    assert Delivery.from_receipt(receipt, plan) == new
    old = Delivery.from_receipt(choice, plan)
    assert not old.rank_fields and old.data() == choice
    assert (
        ReportPreview.capture(plan, picked, new, digest).digest
        != ReportPreview.capture(plan, picked, old, digest).digest
    )
    assert not any(b.text == "Duration" for b in layout(plan, picked, digest, old)[1])
    assert not any(b.text.startswith("= North") for b in layout(plan, picked, digest, old)[1])
    with pytest.raises(ValueError, match="choose_app_order"):
        Delivery.parse(receipt, plan)
    for changed in [
        [],
        None,
        ["Route", "Fare", "Region", "Duration"],
        ["Route", "Region", "Fare", "Other"],
    ]:
        with pytest.raises(ValueError, match="changed_rank_fields"):
            Delivery.from_receipt({**receipt, "rank_fields": changed}, plan)
    with pytest.raises(ResearchStop, match="invalid_delivery_plan"):
        layout(plan, picked, digest, replace(new, rank_fields=("Route", "Fare")))
    for review in [False, True]:
        delivery = replace(new, review=review)
        assert Delivery.from_receipt(delivery.data(), plan) == delivery
        cover, page = layout(plan, picked, digest, delivery)
        assert "Region    = North" in {b.text for b in cover}
        assert {"Duration", "North", "Fare", "≤ 25", "8", "5", "Tunnel", "Road"} <= {
            b.text for b in page
        }
        ranked = [(b.text, b.y) for b in page if b.text in ("5", "8")]
        assert len(ranked) == 2 and ranked[0][0] == "5" and ranked[0][1] < ranked[1][1]


def test_every_output_preserves_the_constraint_and_purpose():
    from runtime.execution.suckers.research_delivery import Delivery
    from runtime.execution.suckers.review_checklist import checklist
    from runtime.execution.suckers.windows_presentation_layout import _cover
    from runtime.execution.suckers.windows_report_check import _expected_paragraphs

    plan, picked = select()
    digest = validate_findings(plan, picked)
    slides = _cover(plan, picked, Delivery(("sheet", "writer", "slides"), "count", True))
    for output in (
        "\n".join(_expected_paragraphs(picked, digest, plan)),
        checklist(plan, picked, digest).summary,
        "\n".join(block.text for block in slides),
    ):
        for key in ("想少花时间赶路", "Region", "North", "Fare", "25", "Duration"):
            assert key in output


@pytest.mark.parametrize(
    "text,valid,other,order",
    [
        ("需要换车次数更少", "Transfers", "Stops", "lowest"),
        ("我想少换乘", "Train changes", "Layovers", "lowest"),
        ("我希望停靠次数更多", "Stops", "Transfers", "highest"),
        ("我需要中转次数更少", "Layovers", "Train changes", "lowest"),
        ("I need fewer stops", "停站次数", "Layovers", "lowest"),
        ("I need more transfers", "换乘次数", "Distance", "highest"),
        ("I want fewer layovers", "Number of layovers", "Stops", "lowest"),
    ],
)
def test_event_count_means_the_requested_action_only(text, valid, other, order):
    from runtime.execution.misc.metric_units import contradicts_measure
    from runtime.execution.misc.purpose_quantities import matches_amount
    from runtime.execution.misc.shortlist_intent import Shortlist
    from runtime.execution.suckers import research_shortlist as rs

    ask = Shortlist(text, "routes", 2, site=False)
    metric = ask.propose({"measure": valid, "order": order})
    search = MetricSearch(metric, frozenset({"route"}), frozenset({valid.casefold()}))
    log = RunLog(lambda: False)
    assert matches_amount(text, valid, order)
    assert not matches_amount(text, valid, "lowest" if order == "highest" else "highest")
    assert rs._verified_order(ask, search, [valid, other], valid, order, None, log) == order
    for wrong in [other, valid + " (min)", valid + " (%)", "Length", "Fare"]:
        assert not matches_amount(text, wrong, order)
        with pytest.raises(ValueError):
            ask.propose({"measure": wrong, "order": order})
        with pytest.raises(ResearchStop):
            rs._verified_order(ask, search, [valid, wrong], wrong, order, None, log)
    with pytest.raises(ResearchStop):
        rs._verified_order(ask, search, [valid, valid.upper()], valid, order, None, log)
    assert contradicts_measure("Train changes", "Stops")
    assert contradicts_measure("换车次数", "Layovers")


def test_journey_controls_share_one_page_and_count_distinct_events():
    from runtime.evals._computer_pick_cases import event_cases
    from runtime.execution.misc.spoken_recommendation import direct_question

    for seed in (483711, 8194875):
        cases = event_cases(seed)
        assert len(cases) == 18
        initial = cases[0].pages
        winners = {}
        for good, bad in zip(cases[::2], cases[1::2], strict=True):
            assert not good.reject and bad.reject and good.goal == bad.goal
            assert good.pages == initial and good.pages != bad.pages
            assert good.purpose == bad.purpose and good.metric == bad.metric
            ask = direct_question(good.goal)
            assert ask and ask.count == 3 and not ask.site
            key = (good.metric, good.descending)
            names = tuple(dict(row)["Route"] for row in good.answer)
            assert winners.setdefault(key, names) == names
        assert len(set(winners.values())) == 4
        assert len(set().union(*winners.values())) == 12


def test_waiting_between_services_and_switching_services_can_compete():
    from runtime.execution.misc.metric_units import ambiguous_connection
    from runtime.execution.misc.shortlist_intent import Shortlist
    from runtime.execution.suckers import research_shortlist as rs

    labels = ["Route", "Stops", "Transfers", "Layovers"]
    text = "我需要中转次数更少"
    assert ambiguous_connection(text, labels)
    assert not ambiguous_connection(text, labels[:-1])
    assert not ambiguous_connection("我需要中途停留次数更少", labels)
    ask = Shortlist(text, "路线", 3, site=False)
    metric = ask.propose({"measure": "中转次数", "order": "lowest"})
    search = MetricSearch(metric, frozenset({"route"}), frozenset({"layovers"}))
    with pytest.raises(ResearchStop, match="ambiguous_connection_count"):
        choose_shortlist(ask, search, [{"columns": labels}], "", None, RunLog(lambda: False))

    class Check:
        def __init__(self, match, order):
            self.match, self.order = match, order

        def _ask(self, prompt, data, check, log, **kw):
            if "字段" in data:
                return check({"column": "Stops", "sort": "min"})
            if "fields" in data:
                assert data == {"quantity": "中途停留次数", "fields": sorted(labels[1:])}
                return check({"field": self.match}) if self.match else check({"stop": True})
            if "指标" in data:
                assert data["指标"] == "Layovers"
                return check({"方向": self.order})
            pytest.fail("unexpected decision")

    ask = replace(ask, purpose="我需要中途停留次数更少")
    search = replace(search, request=ask.propose({"measure": "中途停留次数", "order": "lowest"}))

    def run(field, order):
        return rs.choose_shortlist(
            ask, search, [{"columns": labels}], "", Check(field, order), RunLog(lambda: False)
        )

    assert run("Layovers", "低").rank_column == "Layovers"
    for name, direction in [("Transfers", "低"), ("Stops", "低"), ("Layovers", "高"), ("", "低")]:
        with pytest.raises(ResearchStop):
            run(name, direction)


def test_direct_trip_is_zero_changes_not_a_missing_value_or_a_percent():
    from runtime.execution.misc.shortlist_intent import Shortlist
    from runtime.execution.suckers.shortlist_evidence import ranking

    ask = Shortlist("需要换车次数更少", "路线", 2, site=False)
    labels = ["Route", "Stops", "Transfers", "Layovers"]

    class Planner:
        def _ask(self, prompt, data, check, log, **kw):
            if "字段" in data:
                return check({"column": "Transfers", "sort": "min"})
            pytest.fail("unexpected call")

    metric = ask.propose({"measure": "Transfers", "order": "lowest"})
    search = MetricSearch(metric, frozenset({"route"}), frozenset({"transfers"}))
    log = RunLog(lambda: False)
    plan = choose_shortlist(ask, search, [{"columns": labels}], "", Planner(), log)
    assert plan and check_shortlist(plan, ask) == metric

    def row(name, n):
        return table_row("Route", labels, [name, "4", n, "1"], ROOT)

    a, b, c = row("A", "0"), row("B", "2"), row("C", "1")
    assert ranking(plan, [b, a, c, row("D", "—")]) == ([a, c, b], False, False)
    for invalid in ("0%", "2-3", "0.5", "1.0", "-1", "1h", "3 or 5"):
        for retained in [True, False]:
            with pytest.raises(ResearchStop, match="invalid_event_count"):
                ranking(plan, [a, b, row("D", invalid)], retained=retained)
    with pytest.raises(ResearchStop, match="evidence_mismatch"):
        ranking(replace(plan, rank_column="Stops"), [a, b, c])
