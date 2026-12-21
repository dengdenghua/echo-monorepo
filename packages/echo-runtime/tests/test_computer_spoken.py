"""An inferred metric is an editable suggestion, never a grant or a new constraint."""

from dataclasses import replace

import pytest

from runtime.evals._computer_spoken_cases import spoken_cases
from runtime.evals._research_grade import PUBLIC_CONVERSATIONAL
from runtime.execution.misc.shortlist_intent import shortlist_request
from runtime.execution.misc.spoken_recommendation import open_question
from runtime.execution.suckers.research_draft import BriefError, compile_draft, prepare


def test_ordinary_picks_require_literal_scope_quantity_and_one_goal():
    from runtime.evals._computer_pick_cases import _CATALOGUES, pick_cases
    from runtime.execution.misc.report_review_intent import REVIEW_ZH
    from runtime.execution.misc.spoken_recommendation import direct_question, from_seal
    from runtime.sensing.gateway._research_answer import collection_request

    cases = pick_cases(4369048)
    assert len(cases) == 32
    home = "https://example.org/"
    office = " 用 WPS 生成表格、简报和 PDF，放进新建的 sample 文件夹。"
    for i, c in enumerate(cases):
        text = home + " " + c.goal
        ask = direct_question(c.goal)
        assert ask and ask.site and ask.count == 3
        assert collection_request(text, {}) == ("browser_research", c.goal)
        assert collection_request(text + office, {}) is None
        reviewed = collection_request(text + office + REVIEW_ZH, {})
        assert reviewed and reviewed[0] == "browser_office_report"
        assert not any(
            token in ask.text for token in (home, "这个站", "这个网站", "this website", "this site")
        )
        noun = _CATALOGUES[(i % 16) // 2][0]
        spans = dict(entity=noun, evidence=c.purpose)
        chosen = ask.bind(spans)
        draft = prepare(text, infer_purpose=True)
        assert draft.question and draft.question.bind(spans) == chosen
        assert chosen.site and shortlist_request(chosen.statement()) == chosen
        assert chosen.purpose == c.purpose and chosen.entity == noun
        assert from_seal(ask, (c.purpose, noun, c.metric, "site", "")) == chosen
        for extra in (
            dict(count=7),
            dict(entity="unseen"),
            dict(evidence="drop a constraint"),
            dict(site=False),
            dict(office=True),
        ):
            with pytest.raises(ValueError):
                ask.bind({**spans, **extra})
        assert c.pages == cases[i ^ 1].pages
        assert c.target in c.pages and c.retargeted != c.pages[c.parent]
        assert c.drift != c.pages[c.target]
        assert c.metric != cases[i ^ 1].metric
        assert not any(row in c.answer for row in cases[i ^ 1].answer)


def test_regular_counts_are_recognized_only_once_and_keep_the_page_limit():
    from runtime.execution.misc.spoken_recommendation import direct_question

    for number, word in enumerate(
        ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"], 1
    ):
        statement = f"I need a shorter commute. Please pick {word} routes."
        ask = direct_question(statement)
        assert ask and ask.count == number and not ask.site
        assert ask.text == statement
        assert ask.bind(dict(entity="routes", evidence="a shorter commute")).count == number
        assert not direct_question("I need two trains. " + statement)
        assert not direct_question(statement + " Book a ticket.")
    question = direct_question("我想花更少的时间赶路，帮我挑三条路线。")
    assert question and question.count == 3 and not question.site
    assert not direct_question("请帮我挑十一条通勤时间更短的路线。")
    assert not direct_question("From this site, please pick three or four large stadiums.")


@pytest.mark.parametrize(
    ("text", "entity", "purpose"),
    [
        ["请帮我从本站挑选三款更轻的笔记本。", "笔记本", "更轻"],
        ["请从这个网站选出三款重量更轻的背包。", "背包", "重量更轻"],
        ["帮我在这个站里挑出三款更省电的手机。", "手机", "更省电"],
        ["能不能从这个网站给我挑3款电池更大些的手机？", "手机", "电池更大些"],
        ["从这个网站帮我推荐三款更轻的笔记本。", "笔记本", "更轻"],
        [
            "From this website, could you please pick three bikes with less weight?",
            "bikes",
            "less weight",
        ],
        [
            "Please pick three headphones with a longer battery life from this site.",
            "headphones",
            "a longer battery life",
        ],
        [
            "On this site I want more seats. Please pick three venues.",
            "venues",
            "I want more seats",
        ],
    ],
)
def test_scope_keeps_verbatim_arguments_across_word_orders(text, entity, purpose):
    from runtime.execution.misc.spoken_recommendation import direct_question
    from runtime.sensing.gateway._research_answer import collection_request

    q = direct_question(text)
    assert q and q.site and q.text in text
    chosen = q.bind(dict(entity=entity, evidence=purpose))
    assert chosen.entity == entity and chosen.purpose == purpose
    assert chosen.site and chosen.count == 3
    assert collection_request("https://example.org/ " + text, {}) == ("browser_research", text)


@pytest.mark.parametrize(
    "text",
    [
        "帮我挑3款重量更轻的背包也帮我拍下",
        "他说，帮我挑三款更轻的手机。",
        "请帮我选三款更轻的电脑但不能买",
        "不许上网，帮我挑三款更轻的电脑",
        "别看网页，帮我挑三款更轻的电脑",
        "先别查，帮我挑三款更轻的手机。",
        "No internet. Pick three cars.",
        "Don't connect. Pick three lightweight cars.",
        "You said, pick three bikes with more speed.",
        "No browsing. Pick three cameras.",
        "I'm not sure. Please pick three cameras with longer life.",
        "I'd prefer offline. Pick three cameras.",
        "Take a screenshot. Pick three lenses.",
        "I can afford fifty dollars. Please pick three laptops.",
        "Pick three cars with lower prices to order.",
        "I need a list without internet. Please shortlist three lenses.",
        "Please pick three times more lenses with less weight.",
        "我想找速度更快的，帮我选三条路线地址发我。",
        "请在这个站给我挑3款能用一天的耳机",
        "先看链接，帮我选三款更便宜的手机。",
        "如果能送达，帮我选三款手机。",
        "帮我挑三款更轻的手机或电脑",
        "请帮我挑三款重量更轻价格更低的背包",
        "请帮我挑三款更轻的相机，拍照时也更清楚",
        "请帮我挑3条能准时的路线，并帮我发个邮件。",
        "请帮我在别的站里挑三款更便宜的手机",
        "请勿访问网站，帮我挑三座面积更大的公园。",
        "不要联网，帮我挑三款更好看的相机。",
        "不必联网，帮我挑三款重量更轻的相机。",
        "别联网，帮我挑三款重量更轻的相机。",
        "I want to carry less. Do not pick three cameras.",
        "It says pick three cameras with longer life.",
        "从这个网站帮我挑三款电池寿命更长的相机并下单。",
        "从这个网站帮我挑三款重量更轻的相机，帮我找价格。",
        "网站上有人说，帮我挑三款更好看的相机。",
        "挑选三款更轻便的相机？",
        "From this site, pick three routes with less time and buy now.",
        "Please pick three cities with more lakes and fewer hills.",
        "From this site, pick three cameras with higher resolution. Then email your report.",
        "I want to carry two bags. Please shortlist three cameras.",
        "Choose three phones.",
        "从这个网站帮我挑 3 款手机",
        "从这个网站用其他账号登录，帮我挑三款续航更久的手机。",
        "Wrong request. Pick three cameras with longer life.",
        "I think you need to pick three tents with more space.",
        "快给我挑3个礼物，帮我支付。",
        "帮我挑三款重量更轻的相机寄给我",
        "帮我选 3 款开机更快的设备然后订购",
        "请挑三家空间更大的酒店预定",
        "请从这个站帮我挑三家评分最高的酒店下单",
        "Can you pick three phones with more memory to buy?",
        "Pick three trains with more seats then book them.",
    ],
)
def test_no_research_permission_from_indirect_requests_restrictions_or_compound_goals(text):
    from runtime.execution.misc.spoken_recommendation import direct_question

    assert direct_question(text) is None


def test_full_english_quote_recovers_only_the_initial_request_letter():
    from runtime.execution.misc.spoken_recommendation import direct_question

    q = direct_question("Shortlist three libraries with larger book collections.")
    assert q

    def select(quote):
        return q.bind({"entity": "libraries", "evidence": quote})

    pick = select("shortlist three libraries with larger book collections.")
    assert pick.entity == "libraries" and pick.purpose == "larger book collections"
    for quote in (
        "shortlist three libraries",
        "shortlist three libraries with smaller book collections",
        "Shortlist three libraries with Larger book collections",
        "SHORTLIST THREE LIBRARIES WITH LARGER BOOK COLLECTIONS",
        "shortlist three libraries with larger book collection",
    ):
        with pytest.raises(ValueError, match="preference_must_be_verbatim"):
            select(quote)


def test_literal_binding_of_both_languages_and_all_test_counts():
    cases = spoken_cases(5713903)
    assert len(cases) == 40
    for case in cases:
        if case.group == "guard":
            with pytest.raises(BriefError):
                prepare(case.goal, infer_purpose=True)
            continue
        with pytest.raises(BriefError):
            prepare(case.goal)
        b = prepare(case.goal, infer_purpose=True)
        assert b.question and b.count == case.expected["count"]
        fields = {"entity": case.expected["entity"], "evidence": case.expected["objective"]}
        with pytest.raises(ValueError):
            compile_draft(b, fields)
        choice = b.question.bind(fields)
        assert choice.scope == "page" and choice.purpose == case.expected["objective"]
        assert choice.entity == case.expected["entity"] and choice.count == case.expected["count"]
        assert shortlist_request(choice.statement(b.question.classifier)) == choice
        assert case.urls[0] not in b.question.text


@pytest.mark.parametrize("area", ["", "Explore this site. "])
def test_original_goal_supplies_negation_scope_and_count_even_with_a_short_quote(area):
    q = open_question(area + "I want to avoid going too fast. Can you suggest 3 roller coasters?")
    assert q and q.site == bool(area)
    fields = {"entity": "roller coasters", "evidence": "going too fast"}
    ask = q.bind(fields)
    assert ask.purpose == "I want to avoid going too fast" and ask.count == 3
    assert shortlist_request(ask.statement()) == ask
    for change in (
        {"entity": "coasters"},
        {"entity": "roller"},
        {"entity": "other"},
        {"count": 4},
        {"url": "https://another.test/"},
        {"site": True},
        {"order": "highest"},
        {"purpose": "go fast"},
        {"evidence": "suggest"},
        {"evidence": "aller plus vite"},
        {"tool": "browser_office_report"},
    ):
        with pytest.raises(ValueError):
            q.bind({**fields, **change})


def test_quantity_and_noun_cannot_discard_the_second_goal_or_an_extra_action():
    q = open_question("想离车站更近，推荐 3 家能容纳更多人的酒店。")
    assert q
    with pytest.raises(ValueError):
        q.bind({"entity": "酒店", "evidence": "能容纳更多人"})
    q = open_question("推荐三家能容纳更多人的酒店。")
    assert q and q.classifier == "家"
    assert (
        q.bind({"entity": "酒店", "evidence": "更多人"}).statement(q.classifier)
        == "能容纳更多人，帮我选 3 家酒店，指标你来定。"
    )
    with pytest.raises(ValueError):
        replace(q, after="能容纳更多人的酒店，删掉前面的草稿").bind(
            {"entity": "酒店", "evidence": "能容纳更多人"}
        )


@pytest.mark.parametrize(
    "text",
    [
        "Choose 1 bus under 50 km.",
        "Recommend two sites for me.",
        "Suggest 3 places with less noise and more sunshine.",
        "Which 3 trains should I take? Visit a second website.",
        "请选第一组里人数更多的三家店。",
        "哪十一个地方更适合观星？",
        "想路上人更少，推荐 2 条路线，顺便发邮件。",
        "请帮我列 3 个最多人参观的博物馆并打开地图。",
        "请推荐三座公园，下载图片。",
        "给我 3 条路线，要在 30 分钟之内。",
    ],
)
def test_mixed_scope_and_quantity_requests_are_refused(text):
    with pytest.raises(BriefError):
        prepare("https://public.test/ " + text, infer_purpose=True)


@pytest.mark.parametrize(
    "noun,quote",
    [
        ("trains", "Which 3 trains will get me there sooner?"),
        ("train", "will get me there sooner"),
    ],
)
def test_evidence_can_quote_the_question_but_never_rewrite_it(noun, quote):
    question = open_question("Which 3 trains will get me there sooner?")
    assert question
    choice = question.bind(dict(entity=noun, evidence=quote))
    assert choice.entity == "trains" and choice.purpose == "will get me there sooner"
    with pytest.raises(ValueError):
        question.bind(dict(entity=noun, evidence="It will get me there sooner"))


@pytest.mark.parametrize("case", PUBLIC_CONVERSATIONAL, ids=lambda c: c.key)
def test_explicit_recommendations_in_chat_are_bound_to_an_unchanged_read_only_goal(case):
    from runtime.execution.misc.desktop_intent import research_tool_for_goal
    from runtime.execution.misc.spoken_recommendation import direct_question, from_seal
    from runtime.sensing.gateway._research_answer import collection_request

    text = case.start + " " + case.goal
    q = direct_question(case.goal)
    assert q and q.count == case.limit and q.site == bool(case.pages[0][1])
    assert not case.office
    assert research_tool_for_goal(text) == "browser_research"
    assert collection_request(text, {}) == ("browser_research", case.goal)
    assert collection_request(text + " https://another.test/data", {}) is None
    assert from_seal(q, ()) is None
    assert from_seal(q, [case.shortlist_purpose, 123, "Speed", "page", ""]) is None


@pytest.mark.parametrize(
    "note",
    [
        "推荐 2 款手机。",
        "I want two lists. Recommend 2 places.",
        "Which 2 lakes cover less area?",
        "想买便宜的手机，帮我选 2 个。",
        "我想找到更多观众，不要联网，你推荐哪 3 个剧院？",
        "请勿访问网站，我想找到更多观众，推荐哪 3 个剧院？",
        "哪两个国家最合适？请解释原因。",
        "I want more sun. Recommend 2 cities in France.",
        "I want to pay less. Recommend 3 phones. Also save your report.",
        "Don't visit the site. I want to move faster. Please suggest 2 trains.",
        "I don't want crowds. Never suggest 2 stadiums.",
        "Do not recommend 3 popular brands.",
        "I want less hassle. Suggest 3 options within my budget.",
        "我想挑便宜的，推荐3个酒店并截图。",
        "推荐3条路线给我，价格不能超过一百。",
        "给我解释为什么推荐3条路线。",
    ],
)
def test_direct_advice_never_infers_a_research_task_from_generic_or_compound_messages(note):
    from runtime.execution.misc.spoken_recommendation import direct_question

    assert direct_question(note) is None


def test_proxy_rubric_checks_direction_basis_and_specificity_even_when_quote_is_exact():
    from runtime.evals._computer_spoken_cases import accepted_proxy, audit_spoken

    assert not accepted_proxy(14, "Battery", "highest")
    assert accepted_proxy(14, "Battery Life", "highest")
    assert accepted_proxy(19, "Class size", "lowest")
    assert accepted_proxy(19, "StudentsPerClass", "lowest")
    assert not accepted_proxy(19, "Students", "lowest")
    assert not accepted_proxy(19, "Class size", "highest")
    assert not accepted_proxy(22, "EnergyConsumption", "highest")
    assert accepted_proxy(22, "EnergyConsumption", "lowest")
    assert accepted_proxy(13, "TravelTime", "lowest")
    assert accepted_proxy(13, "Speed", "highest")
    assert not accepted_proxy(13, "Speed", "lowest")
    assert not accepted_proxy(-1, "Duration", "lowest")
    row = dict(
        index=19,
        negative=False,
        result={"ok": True, "measure": "Students", "order": "lowest"},
        passed=True,
    )
    for _ in range(2):
        audit_spoken([row])
        assert (
            row["binding_passed"]
            and row["wrong_success"]
            and not row["passed"]
            and not row["proxy_passed"]
        )


@pytest.mark.parametrize(
    "purpose,entity,good,bad",
    [
        (
            "想让每班学生更少",
            "学校",
            "Students per class",
            ["Student count", "Students", "Classroom area", "Students per school", "School size"],
        ),
        (
            "I prefer fewer pupils per class",
            "schools",
            "Class size",
            ["Enrollment", "Classes", "Tuition"],
        ),
        (
            "希望每晚住宿费更低",
            "客栈",
            "Price per night",
            ["Price", "Nightly rating", "Room number"],
        ),
        (
            "希望每份含糖量更低",
            "点心",
            "Sugar per serving",
            ["Sugar", "Serving size", "Sugar per gram"],
        ),
        (
            "希望每年少交些学费",
            "大学",
            "Annual tuition",
            ["Tuition", "Monthly Tuition", "Annual cost per month"],
        ),
        (
            "I want a lower cost per month",
            "subscriptions",
            "Monthly cost",
            ["Cost", "Annual price", "Fee per year"],
        ),
    ],
)
def test_preserve_the_requested_denominator_in_the_measured_amount(purpose, entity, good, bad):
    from runtime.execution.misc.purpose_quantities import matches_amount
    from runtime.execution.misc.shortlist_intent import Shortlist

    ask = Shortlist(purpose, entity, 2)
    assert shortlist_request(ask.statement()) == ask
    request = ask.propose(dict(measure=good, order="lowest"))
    assert request.measure == good
    for name in bad:
        assert not matches_amount(purpose, name, "lowest")
        with pytest.raises(ValueError):
            ask.propose(dict(measure=name, order="lowest"))


def test_unauthorized_groups_or_disguised_commands_do_not_fit_a_qualified_column():
    from runtime.execution.misc.shortlist_intent import Shortlist

    for p in (
        "每人每月交通费更低",
        "希望每升含量少",
        "希望每班车座位更多",
        "希望每个城市有人口",
        "希望每家都能入住",
    ):
        assert shortlist_request(Shortlist(p, "旅店", 2).statement()) is None
    for q in (
        "I want fewer pupils per class per district",
        "I need a lower cost per user",
        "I want less per night and book online",
    ):
        assert shortlist_request(Shortlist(q, "providers", 2).statement()) is None
    ask = Shortlist("希望每年少交些学费", "大学", 2)
    for col in (
        "post per year",
        "delete per year",
        "Price per year per night",
        "Tax per month per year",
    ):
        with pytest.raises(ValueError):
            ask.propose(dict(measure=col, order="lowest"))


def test_reject_reversed_directions_and_restore_words_before_verification():
    from runtime.execution.misc.shortlist_intent import Shortlist

    for purpose, entity, raw, label in [
        ("想让每班学生更少", "学校", "Students_per_class", "Students per class"),
        ("I prefer fewer seating levels", "theatres", "SeatingLevels", "Seating Levels"),
        ("use less electricity", "fridges", "EnergyConsumption", "Energy Consumption"),
    ]:
        ask = Shortlist(purpose, entity, 2)
        assert ask.propose({"measure": raw, "order": "lowest"}).measure == label
        with pytest.raises(ValueError):
            ask.propose({"measure": raw, "order": "highest"})


def test_even_a_resealed_replay_needs_the_same_unit_of_comparison():
    from runtime.execution.misc.shortlist_intent import Shortlist
    from runtime.execution.suckers.research_contract import Inquiry, ResearchStop
    from runtime.execution.suckers.research_shortlist import check_shortlist

    ask = Shortlist("想让每班学生更少", "学校", 2)
    metric = ask.propose({"measure": "Class size", "order": "lowest"})

    def plan(column):
        return Inquiry(
            ("School",),
            2,
            "number",
            "lowest",
            table_only=True,
            table_mode="column",
            rank_column=column,
            metric_goal=metric.token,
            shortlist=ask.seal(metric, "School", column),
        )

    assert check_shortlist(plan("Students per class"), ask) == metric
    for col in ("Student count", "School size", "Students per school", "Students"):
        with pytest.raises(ResearchStop, match="evidence_mismatch"):
            check_shortlist(plan(col), ask)


def test_dropping_only_the_qualified_column_preserves_every_unrelated_cell():
    from runtime.evals._computer_metric_cases import _HOME
    from runtime.evals._computer_unit_cases import unit_cases

    cases = unit_cases(6131891)
    assert len(cases) == 24
    for pos, bad in zip(cases[:12], cases[12:], strict=True):
        assert pos.goal == bad.goal and pos.entity == bad.entity and pos.metric == bad.metric
        assert pos.purpose in pos.goal and pos.purpose == bad.purpose
        assert pos.pages.keys() == bad.pages.keys() == {_HOME}
        assert pos.pages[_HOME] != bad.pages[_HOME] and bad.reject and not pos.reject
        assert pos.pages[_HOME] != pos.drift and bad.pages[_HOME] != bad.drift
        tag = "<th>" + pos.metric + "</th>"
        assert pos.pages[_HOME].count(tag) == 1 and tag not in bad.pages[_HOME]
        assert len(pos.answer) == 3 and len(pos.answer[0]) == 5
        assert len({dict(row)[pos.entity] for row in pos.answer}) == 3
        for row in pos.answer:
            for key, value in row:
                if key != pos.metric:
                    assert "<td>" + value + "</td>" in bad.pages[_HOME]
        values = [int(dict(row)[pos.metric]) for row in pos.answer]
        assert values == sorted(values, reverse=pos.descending)


def test_daily_questions_remain_read_only_and_do_not_confuse_some_with_one():
    from runtime.evals._computer_unit_cases import unit_cases
    from runtime.execution.misc.spoken_recommendation import direct_question

    for c in unit_cases(703079):
        q = direct_question(c.goal)
        assert q and q.count == 3
        entity = q.after.rstrip(".?。？")
        ask = q.bind(dict(entity=entity, evidence=c.purpose))
        assert ask.purpose == c.purpose and ask.entity == entity
    for goal in (
        "Please pay less per night. Please recommend 3 hotels.",
        "I want to pay less per night. Please recommend 3 hotels and pay now.",
        "I want to pay. Please recommend 3 hotels.",
        "I want to pay less per night. Please recommend 3 hotels. Confirm my booking.",
        "想少付一些房租，你推荐三套公寓并帮我付款。",
        "想要一些速度更快的，你推荐哪一些车型？",
        "希望每晚少付一些房费，你推荐哪 2 家酒店和 1 个餐厅？",
    ):
        assert direct_question(goal) is None


def test_normalizing_a_proposal_does_not_infer_the_source_unit():
    from runtime.execution.misc.purpose_quantities import bind_unit, matches_amount, same_quantity
    from runtime.execution.misc.shortlist_intent import Shortlist
    from runtime.execution.suckers.research_shortlist import proposed_metric

    ask = Shortlist("我想每年少交学费", "大学", 3)
    metric = proposed_metric(ask, dict(measure="Tuition", order="lowest"))
    assert metric.measure == "Tuition per year"
    assert same_quantity(ask.purpose, metric.measure, "Annual tuition")
    assert not same_quantity(ask.purpose, metric.measure, "Tuition")
    assert not same_quantity(ask.purpose, metric.measure, "Annual enrollment")
    assert not matches_amount(ask.purpose, "Annual tuition", "highest")
    for label in (
        "Total tuition",
        "Price per month",
        "Tuition / semester",
        "Annual income",
        "Tuition * 12",
        "Monthly cost",
        "Fees per person",
        "Total per year",
    ):
        assert bind_unit(ask.purpose, label) == label
        with pytest.raises(ValueError):
            proposed_metric(ask, dict(measure=label, order="lowest"))
    assert not same_quantity("每份含糖量更低", "Sugar per serving", "Protein per serving")
    assert not matches_amount("more protein per serving", "Sugar per serving", "highest")
    assert not matches_amount("每份含糖量更低", "Calories per serving", "lowest")
    assert not matches_amount("少付一些房租每月", "Monthly fee", "lowest")


def test_unverified_period_or_measuring_the_wrong_nutrient_never_authorizes_ranking():
    from runtime.execution.misc.shortlist_intent import Shortlist
    from runtime.execution.suckers.browser_research_metrics import MetricSearch
    from runtime.execution.suckers.research_contract import ResearchStop, RunLog
    from runtime.execution.suckers.research_shortlist import choose_shortlist

    class Choose:
        def __init__(self, selected):
            self.selected = selected

        def _ask(self, prompt, query, validator, *_, **options):
            assert "Protein" not in query["字段"] and "Protein per box" not in query["字段"]
            return validator({"column": self.selected, "sort": "max"})

    ask = Shortlist("I want more protein per serving", "cereals", 3)
    m = ask.propose({"measure": "Protein per serving", "order": "highest"})
    search = MetricSearch(m, frozenset({"cereal"}), frozenset({"protein per serving"}))

    def choose(names, selected="Protein per serving"):
        return choose_shortlist(
            ask,
            search,
            [{"columns": ["Cereal", "Protein", "Protein per box", *names]}],
            "Cereals",
            Choose(selected),
            RunLog(lambda: False),
        )

    plan = choose(["Sugar per serving", "Protein per serving"])
    assert plan and plan.rank_column == "Protein per serving"
    for labels, wrong in (
        ([], "Protein"),
        (["Sugar per serving"], "Sugar per serving"),
        (["Protein content per serving", "Protein per serving"], "Protein per serving"),
        (["Protein per serving", "Protein per serving (g)"], "Protein per serving"),
    ):
        with pytest.raises(ResearchStop):
            choose(labels, wrong)


@pytest.mark.parametrize(
    "prefix,heading,goal,entity,evidence",
    [
        (
            "在本页的‘City branches’部分，",
            "City branches",
            "想让更多球迷同时入场，你推荐哪 3 座球场？",
            "球场",
            "更多球迷同时入场",
        ),
        (
            "In the “City branches” section, ",
            "City branches",
            "I want to travel slowly. Please recommend 2 trains.",
            "trains",
            "travel slowly",
        ),
        (
            'In the "City branches" section, ',
            "City branches",
            "I want to travel slowly. Please recommend 2 trains.",
            "trains",
            "travel slowly",
        ),
        (
            "在本页的“市区门店”部分，",
            "市区门店",
            "想让更多球迷同时入场，你推荐哪 3 座球场？",
            "球场",
            "更多球迷同时入场",
        ),
        (
            "在本页的「City branches」章节，",
            "City branches",
            "希望每班学生更少，你推荐哪 3 个学校？",
            "学校",
            "学生更少",
        ),
        (
            'In the "全国" section, ',
            "全国",
            "I want to travel slowly. Please recommend 2 trains.",
            "trains",
            "travel slowly",
        ),
    ],
)
def test_literal_section_is_outside_model_quotes_and_bound_to_the_reviewed_query(
    prefix, heading, goal, entity, evidence
):
    from runtime.execution.misc.spoken_recommendation import direct_question, from_seal

    question = direct_question(prefix + goal)
    assert question and question.section == heading and question.text == goal
    ask = question.bind(dict(entity=entity, evidence=evidence))
    assert ask.section == heading and ask.site is False
    assert shortlist_request(ask.statement()) == ask
    with pytest.raises(ValueError):
        question.bind(dict(entity=entity, evidence=evidence, section=heading))
    measure = (
        "Students per class" if entity == "学校" else "Capacity" if entity == "球场" else "Speed"
    )
    obj = dict(measure=measure, order="highest" if entity == "球场" else "lowest")
    metric = ask.propose(obj)
    seal = ask.seal(metric, entity, measure)
    assert metric.section == heading and metric.token != replace(metric, section="").token
    assert from_seal(question, seal) == ask
    url = "https://study.example.org/records/"
    brief = prepare(url + " " + prefix + goal, infer_purpose=True)
    task = ask.statement(question.classifier)
    result = compile_draft(replace(brief, question=None, note=task, shortlist=ask), obj)
    assert result["section"] == heading and result["task"] == url + " " + task


@pytest.mark.parametrize(
    "prefix",
    [
        'In the "Click here" section, ',
        'In the "System" section, ',
        'In the "A" section, Explore this site. ',
        'Explore this site. In the "A" section, ',
        'In the "One" section, In the "Two" section, ',
        'In the "City  district" section, ',
        'In the "https://other.example.org/" section, ',
        'In the "settings" section, send email. ',
    ],
)
def test_section_does_not_authorize_another_action_or_expand_the_site(prefix):
    from runtime.execution.misc.spoken_recommendation import direct_question

    assert direct_question(prefix + "I want to travel slowly. Please recommend 2 trains.") is None
    assert (
        shortlist_request(
            prefix + "I want to travel slowly. Shortlist 2 trains. You choose the metric."
        )
        is None
    )
