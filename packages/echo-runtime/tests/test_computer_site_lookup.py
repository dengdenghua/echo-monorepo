"""Discover a page by its actual table header, with no supplied destination."""

from __future__ import annotations

import pytest

from runtime.execution.misc.computer_evidence import has_verified_outcome
from runtime.execution.suckers import browser_research as nav
from runtime.execution.suckers.research_contract import ResearchStop, site_table_request
from runtime.sensing.gateway._research_answer import collection_request
from tests import test_computer_research as research
from tests.test_computer_paged_tables import _PICK, _body
from tests.test_computer_research import _URL, Answers, service

pages = research.pages
_HUB = _URL + "sports/"
_LANDING = _HUB + "results/"
_DECOY = _URL + "weather"
_GOAL = "在站内找到一张包含“Wins”列的数据表，按“Wins”降序取前 2 行，保留全部列。"
_FILTER = "在站内找到一张包含“Wins”列的数据表，筛选“Year”等于“1991”的行，按“Wins”降序取前 1 行，保留全部列。"
_ROWS = 'On this site, find a data table with a "Wins" column. Take the first 2 rows and keep all columns.'
_CAPTION = 'Search this site for a table titled "Annual statistics". Take the first 2 rows and keep all columns.'
_SPORT = {"link": "Sports"}
_LEAGUE = {"link": "Final standings"}
_WRONG = {"link": "Forecast"}
_SELECT = {"table": 1}
_RANK = {**_SELECT, "rank_column": "Wins"}


def _menu(html):
    records = [("A", 1991, 19), ("B", 1990, 40), ("C", 1991, 28)]
    misleading = _body([("Not relevant", 1990, 100)]).replace("Wins", "Winning")
    html[_URL] = '<a href="sports/">Sports</a><a href="weather">Forecast</a>' + misleading
    html[_DECOY] = '<h1>Wins</h1><a href="daily">Daily</a>' + misleading
    html[_HUB] = '<a href="results/">Final standings</a><p>Wins</p>'
    html[_LANDING] = _body(records).replace(
        "<table>", "<table><caption>Annual statistics</caption>"
    )


@pytest.mark.parametrize(
    "goal,plan,names",
    [
        (_GOAL, _RANK, ["B", "C"]),
        (_FILTER, {**_RANK, "filter_column": "Year"}, ["C"]),
        (_ROWS, _SELECT, ["A", "B"]),
        (_CAPTION, _SELECT, ["A", "B"]),
    ],
)
def test_model_discovers_unnamed_landing_and_plans_the_matching_table(pages, goal, plan, names):
    html, visits = pages
    _menu(html)
    assert collection_request(_URL + " " + goal, {}) == ("browser_research", goal)
    model = Answers(_WRONG, {"back": True}, _SPORT, _LEAGUE, plan, _PICK)
    result = service(model).run(_URL, goal)
    assert result["ok"] and not model.answers, result
    assert visits == [_URL, _DECOY, _URL, _HUB, _LANDING]
    assert [r["name"] for r in result["records"]] == names
    assert all(r["source"] == _LANDING for r in result["records"])
    assert has_verified_outcome("browser_research", result)
    assert "Forecast" in model.messages[0] and "Forecast" not in model.messages[2]
    assert "Not relevant" not in str(model.messages)
    assert "Final standings" not in goal and "Final standings" not in model.messages[0]
    assert not any(_URL in m for m in model.messages)


def test_directory_search_receives_the_user_requested_headers_without_filter_values(pages):
    from runtime.execution.suckers.research_contract import site_columns, table_target

    html, visits = pages
    _menu(html)
    goal = _FILTER.replace("Wins”列", "City”列")
    for request, columns in (
        (goal, ("City", "Year", "Wins")),
        (_GOAL, ("Wins",)),
        (_CAPTION, ()),
    ):
        target = table_target(request)
        assert target is not None
        assert site_columns(request, target) == columns
    html[_URL] = '<a href="sports/">Sports</a><a href="weather">Forecast</a>'
    model = Answers(_SPORT, _LEAGUE, {**_RANK, "filter_column": "Year"}, _PICK)
    result = service(model).run(_URL, goal)
    assert result["ok"] and visits == [_URL, _HUB, _LANDING] and not model.answers
    assert all(word in model.messages[0] for word in ("City", "Year", "Wins"))
    assert "1991" not in model.messages[0] and "1991" not in model.messages[1]
    assert result["plan"]["topics"] == ("City",) and result["records"][0]["name"] == "C"


def test_invalid_combined_search_refocuses_on_primary_without_relaxing_constraints(pages):
    html, visits = pages
    _menu(html)
    html[_URL] = html[_URL].replace("City", "District")
    goal = _FILTER.replace("Wins”列", "City”列")
    model = Answers(
        {"link": "Annual wins"}, _SPORT, _LEAGUE, {**_RANK, "filter_column": "Year"}, _PICK
    )
    result = service(model).run(_URL, goal)
    assert result["ok"] and visits == [_URL, _HUB, _LANDING] and not model.answers, result
    assert all(k in model.messages[0] for k in ("Year", "Wins"))
    assert all(k not in model.messages[1] for k in ("Year", "Wins", "1991", "Annual wins"))
    assert all(k in model.messages[1] for k in ("City", "Sports", "Forecast"))
    assert sum(e["action"] == "directory_refocus" for e in result["events"]) == 1
    assert result["plan"]["filter_column"] == "Year" and result["plan"]["rank_column"] == "Wins"
    assert [r["name"] for r in result["records"]] == ["C"]


@pytest.mark.parametrize("stop", [False, True])
def test_refocus_respects_stop_and_never_increases_the_attempt_budget(pages, stop):
    html, visits = pages
    _menu(html)
    model = Answers(*([{"stop": True}] if stop else [{"link": "Unseen"}] * 3))
    result = service(model).run(_URL, _FILTER)
    assert result["reason"] == ("no_grounded_action" if stop else "invalid_model_plan")
    assert visits == [_URL] and not model.answers and not result["ok"]
    assert len(model.messages) == (1 if stop else 3)


@pytest.mark.parametrize("header", ["ISO Code", "Country Code", "File Format", "SQL", "报告格式"])
def test_literal_column_is_not_a_second_deliverable(header):
    for template in (_ROWS, _GOAL.replace("按“Wins”降序取前", "取前")):
        goal = template.replace("Wins", header)
        request = f"{_URL} {goal}"
        assert collection_request(request, {}) == ("browser_research", goal)
        for extra in (" Explain the table.", " As JSON.", " 导出 XLSX。", " 再给趋势图。"):
            assert collection_request(request + extra, {}) is None
        assert not collection_request(request + ' Then analyze "Code".', {})


def test_column_does_not_request_additional_authority():
    goal = _ROWS.replace("Wins", "ISO Code")
    for prompt in (
        goal.replace("find", "explain and find"),
        goal.replace("Take", "Send an email. Take"),
        goal.replace('"ISO Code"', '"ISO Code" and "Report"'),
        goal.replace("column", "format"),
        goal.replace('"ISO Code"', "ISO Code"),
        goal + " Download a copy.",
        goal.replace("ISO Code", "password") + " Login.",
    ):
        assert collection_request(f"{_URL} {prompt}", {}) is None


def test_quoted_heading_is_not_an_action_and_does_not_authorize_account_links(pages):
    html, visits = pages
    _menu(html)
    html[_URL] += (
        '<a href="manage">Manage account</a>'
        '<a href="account/overview">Private data</a>'
        '<a href="auth">Sign in</a>'
    )
    html[_LANDING] = html[_LANDING].replace("Wins", "Account Check")
    model = Answers(_SPORT, _LEAGUE, _SELECT, _PICK)
    result = service(model).run(_URL, _ROWS.replace("Wins", "Account Check"))
    assert result["ok"] and visits == [_URL, _HUB, _LANDING], result
    assert [r["name"] for r in result["records"]] == ["A", "B"]
    assert all(x not in model.messages[0] for x in ["Manage account", "Private data", "Sign in"])


@pytest.mark.parametrize("label", ["Account Check", "Sign in", "Log out", "Delete", "结算"])
def test_site_table_target_cannot_be_reused_as_a_sensitive_navigation_label(pages, label):
    html, visits = pages
    _menu(html)
    html[_URL] += f'<a href="other">{label}</a>'
    model = Answers()
    result = service(model).run(_URL, _ROWS.replace("Wins", label))
    assert not result["ok"] and visits == [_URL] and not model.messages
    assert result["reason"] == "directory_target_missing"
    from tests.test_computer_directory import _ZH

    visits.clear()
    result = service(model).run(_URL, _ZH.replace("League results", label))
    assert not result["ok"] and not visits and not model.messages
    assert result["reason"] == "url_not_allowed"


def test_chinese_directory_shortlist_copies_visible_names_without_title_bias(pages):
    html, visits = pages
    _menu(html)
    html[_URL] = (
        "<title>综合日报</title>"
        + "".join(f'<a href="item-{i}">栏目{i}</a>' for i in range(71))
        + '<a href="sports/results/">联赛积分榜</a>'
    )
    html[_LANDING] = html[_LANDING].replace("Wins", "胜场")
    model = Answers(
        {"categories": []},
        {"category": "栏目1"},
        {"visit": True},
        {"category": "栏目26"},
        {"visit": True},
        {"category": "联赛积分榜"},
        {"visit": True},
        {"category": "联赛积分榜"},
        {**_RANK, "rank_column": "胜场"},
        _PICK,
    )
    result = service(model).run(_URL, _GOAL.replace("Wins", "胜场"))
    assert result["ok"] and visits == [_URL, _LANDING] and not model.answers, result
    assert "综合日报" not in model.messages[0] and "胜场" in model.messages[0]
    assert all("综合日报" in msg for msg in model.messages[1:7:2])
    final = model.messages[7]
    assert all(word in final for word in ("栏目1", "栏目26", "联赛积分榜", "胜场"))
    assert "综合日报" not in final and "栏目47" not in final and "item-" not in str(model.messages)
    assert [r["name"] for r in result["records"]] == ["B", "C"]


@pytest.mark.parametrize("match", [False, True])
def test_empty_chinese_votes_do_not_end_search_or_force_navigation(pages, match):
    html, visits = pages
    _menu(html)
    html[_URL] = (
        "<title>综合日报</title>"
        + "".join(f'<a href="item-{i}">栏目{i}</a>' for i in range(65))
        + '<a href="sports/results/">联赛积分榜</a>'
    )
    html[_LANDING] = html[_LANDING].replace("Wins", "胜场")
    model = Answers(
        {"categories": []},
        {"category": ""},
        {"category": ""},
        {"category": "联赛积分榜" if match else ""},
        *([{"visit": True}, {**_RANK, "rank_column": "胜场"}, _PICK] if match else []),
    )
    result = service(model).run(_URL, _GOAL.replace("Wins", "胜场"))
    assert not model.answers and result["ok"] is match, result
    assert visits == ([_URL, _LANDING] if match else [_URL])
    assert "联赛积分榜" in model.messages[3]
    if not match:
        assert result["reason"] == "directory_target_missing"


def test_chinese_blank_group_does_not_accept_extra_keys_or_blank_final_choice():
    from runtime.execution.suckers.browser_research_model import ResearchPlanner
    from runtime.execution.suckers.research_contract import RunLog

    for final in (False, True):
        model = Answers(*([{"category": ""} if final else {"category": "", "link": "体育"}] * 3))
        planner = ResearchPlanner(model, "unit")
        log = RunLog(lambda: False)
        with pytest.raises(ResearchStop, match="invalid_model_plan"):
            if final:
                planner.directory_link(
                    "胜场", ["天气", "体育"], log, can_back=False, context="日报"
                )
            else:
                planner.directory_candidates("日报", "胜场", ["天气", "体育"], log)


_DENSE_MENU = [
    "综合工具查询",
    "气象月报",
    "最新公告",
    "交通时刻表",
    "用户中心",
    "杯赛积分榜",
    "历史数据",
    "旅行指南",
    "图书目录",
    "常见问题",
]


def test_dense_chinese_group_reconsiders_generic_vote_without_mutating_visible_names():
    import json

    from runtime.execution.suckers.browser_research_model import ResearchPlanner
    from runtime.execution.suckers.research_contract import RunLog

    model = Answers({"category": "综合工具查询"}, {"category": "杯赛积分榜"}, {"visit": True})
    log = RunLog(lambda: False)
    planner = ResearchPlanner(model, "unit")
    names = _DENSE_MENU.copy()
    assert planner.directory_candidates("日报", "胜场", names, log) == ["杯赛积分榜"]
    first, second, verify = map(json.loads, model.messages)
    assert first["备选栏目"] == names == _DENSE_MENU
    assert second == {
        **first,
        "备选栏目": [
            "气象月报",
            "交通时刻表",
            "杯赛积分榜",
            "历史数据",
            "旅行指南",
            "图书目录",
        ],
    }
    assert verify == {"字段": "胜场", "栏目": "杯赛积分榜"}
    assert log.model_calls == 3


@pytest.mark.parametrize(
    "bad",
    [
        {"category": "用户中心"},
        {"category": "虚构的专题"},
        {"category": "杯赛积分榜", "link": "其他"},
    ],
)
def test_dense_revote_remains_grounded_and_bounded(bad):
    from runtime.execution.suckers.browser_research_model import ResearchPlanner
    from runtime.execution.suckers.research_contract import RunLog

    model = Answers({"category": "常见问题"}, bad, bad)
    log = RunLog(lambda: False)
    with pytest.raises(ResearchStop, match="invalid_model_plan"):
        ResearchPlanner(model, "unit").directory_candidates("日报", "胜场", _DENSE_MENU, log)
    assert log.model_calls == 3


def test_dense_revote_honors_stop_and_abstention():
    from runtime.execution.suckers.browser_research_model import ResearchPlanner
    from runtime.execution.suckers.research_contract import RunLog

    model = Answers({"category": "最新公告"}, {"category": ""}, {"stop": True})
    planner = ResearchPlanner(model, "unit")
    log = RunLog(lambda: False)
    assert planner.directory_candidates("日报", "胜场", _DENSE_MENU, log) == []
    with pytest.raises(ResearchStop, match="no_grounded_action"):
        planner.directory_candidates("日报", "胜场", _DENSE_MENU, log)
    assert log.model_calls == 3


def test_requested_control_small_groups_and_final_comparison_stay_reachable():
    from runtime.execution.suckers.browser_research_model import ResearchPlanner
    from runtime.execution.suckers.research_contract import RunLog

    model = Answers(
        {"category": "用户中心"},
        {"category": "综合工具查询"},
        {"visit": True},
        {"category": "综合工具查询"},
        {"visit": True},
        {"category": "常见问题"},
    )
    log = RunLog(lambda: False)
    planner = ResearchPlanner(model, "unit")
    assert planner.directory_candidates("日报", "用户数", _DENSE_MENU, log) == ["用户中心"]
    for menu in (_DENSE_MENU[:9], [*_DENSE_MENU[:8], "帮助中心", "首页"]):
        assert planner.directory_candidates("日报", "单价", menu, log) == ["综合工具查询"]
    assert (
        planner.directory_link("胜场", _DENSE_MENU, log, can_back=False, context="日报")
        == "常见问题"
    )
    assert log.model_calls == 6


def test_chinese_weak_match_can_be_rejected_before_navigation():
    from runtime.execution.suckers.browser_research_model import ResearchPlanner
    from runtime.execution.suckers.research_contract import RunLog

    model = Answers({"category": "逛逛"}, {"visit": False}, {"category": "联赛胜场榜"})
    log = RunLog(lambda: False)
    planner = ResearchPlanner(model, "unit")
    assert planner.directory_candidates("日报", "胜场", ["文化", "逛逛"], log) == []
    assert "文化" not in model.messages[1] and "日报" not in model.messages[1]
    assert planner.directory_candidates("日报", "胜场", ["联赛胜场榜", "杯赛"], log) == [
        "联赛胜场榜"
    ]
    assert not model.answers and log.model_calls == 3


@pytest.mark.parametrize(
    "bad", [{"visit": 1}, {"visit": "true"}, {"visit": True, "category": "新链接"}]
)
def test_chinese_group_confirmation_is_a_strict_veto(bad):
    from runtime.execution.suckers.browser_research_model import ResearchPlanner
    from runtime.execution.suckers.research_contract import RunLog

    model = Answers({"category": "体育"}, bad, bad, bad)
    with pytest.raises(ResearchStop, match="invalid_model_plan"):
        ResearchPlanner(model, "unit").directory_candidates(
            "日报", "场次", ["体育", "天气"], RunLog(lambda: False)
        )


def test_chinese_directory_rejects_a_guessed_label():
    from runtime.execution.suckers.browser_research_model import ResearchPlanner
    from runtime.execution.suckers.research_contract import RunLog

    model = Answers(*[{"category": "虚构"}] * 3)
    with pytest.raises(ResearchStop, match="invalid_model_plan"):
        ResearchPlanner(model, "unit").directory_candidates(
            "日报", "胜场", ["天气", "体育"], RunLog(lambda: False)
        )


@pytest.mark.parametrize("count", [48, 60, 299])
def test_large_directory_keeps_late_candidates_without_reading_hrefs_to_the_model(pages, count):
    html, visits = pages
    _menu(html)
    html[_URL] = (
        "<title>Sports Reference</title>"
        + "".join(f'<a href="item-{i}">Misc {i}</a>' for i in range(count - 1))
        + '<a href="sports/results/">Standings</a>'
    )
    batches = (count + 23) // 24 if count > 48 else 0
    votes: list[dict[str, list[str]]] = [{"categories": []}] if batches else []
    votes.extend({"links": [f"Misc {i * 24}"]} for i in range(batches - 1))
    if batches:
        votes.append({"links": ["Standings"]})
    final = {"category": "Standings"} if batches else {"link": "Standings"}
    model = Answers(*votes, final, _RANK, _PICK)
    result = service(model).run(_URL, _GOAL)
    assert result["ok"] and visits == [_URL, _LANDING] and not model.answers, result
    assert all("item-" not in m and "sports/results/" not in m for m in model.messages)
    if batches:
        assert "Standings" not in model.messages[0]
        assert all("Standings" not in m for m in model.messages[:batches])
        assert "Standings" in model.messages[batches]
        assert "Sports Reference" in model.messages[batches + 1]
        event = next(e for e in result["events"] if e["action"] == "directory_shortlist")
        assert event["links"] == count and event["candidates"] == batches


@pytest.mark.parametrize("changed", ["", "address", "section", "topic"])
def test_predicted_topics_are_rebound_on_the_live_page_after_a_dead_end(
    pages, monkeypatch, changed
):
    html, visits = pages
    _menu(html)
    html[_URL] = (
        "<title>School Sports</title><details><summary>Annual reports</summary>"
        + "".join(f'<a href="item-{i}">Other {i}</a>' for i in range(52))
        + '<a href="weather">Results archive</a>'
        + '<a href="sports/results/">AllStandings</a></details>'
    )
    original = nav._visit

    def get(page, url, *args, **kwargs):
        if url == _DECOY and changed:
            old, new = {
                "address": ("sports/results/", "elsewhere/"),
                "section": ("Annual reports", "Changed reports"),
                "topic": ("AllStandings", "All forecasts"),
            }[changed]
            html[_URL] = html[_URL].replace(old, new)
        return original(page, url, *args, **kwargs)

    monkeypatch.setattr(nav, "_visit", get)
    model = Answers(
        {"section": "Annual reports"},
        {"categories": ["results archive", "All Standings", "Not present"]},
        _RANK,
        _PICK,
    )
    result = service(model).run(_URL, _GOAL)
    assert "School Sports" in model.messages[0] and "AllStandings" not in model.messages[0]
    assert "AllStandings" not in model.messages[1]
    assert "item-" not in str(model.messages)
    topic = next(e for e in result["events"] if e["action"] == "directory_topics")
    assert topic["links"] == 54 and topic["candidates"] == 2
    if changed:
        assert not result["ok"] and result["reason"] == "page_changed", result
        assert visits == [_URL, _DECOY, _URL]
    else:
        assert result["ok"] and not model.answers, result
        assert visits == [_URL, _DECOY, _URL, _LANDING]


def test_a_predicted_term_cannot_disambiguate_colliding_names():
    from runtime.execution.suckers.browser_research_directory import _related

    assert _related(["Daily Report", "Daily-Report"], ["DailyReport"]) == []
    assert _related(["Daily_Report"], ["daily report", "Daily Report"]) == ["Daily_Report"]
    names = [
        "Regional Elections",
        "Languages",
        "World Events",
        "图书馆目录",
        "铁路建设",
        "铁路时刻表",
    ]
    assert _related(names, ["Elections", "Language", "图书馆"]) == [
        "Regional Elections",
        "Languages",
        "图书馆目录",
    ]
    assert _related(names, ["ctions", "Eventual", "铁路", "图", "World", "12345"]) == []
    assert _related(names + ["General Elections"], ["Elections"]) == []
    assert _related(names + ["Elections"], ["Elections"]) == ["Elections"]
    assert _related(names + ["图书馆服务"], ["图书馆"]) == []


@pytest.mark.parametrize(
    "terms",
    [
        [True],
        ["A", "B", "C", "D"],
        ["x" * 61],
        ["http://my.test/"],
        ["Win", "Win"],
        ["show\nresults"],
        [["report"]],
        {"name": "statistics"},
    ],
)
def test_model_cannot_use_generated_terms_as_urls_or_unbounded_text(terms):
    from runtime.execution.suckers.browser_research_model import ResearchPlanner
    from runtime.execution.suckers.research_contract import RunLog

    planner = ResearchPlanner(Answers({"categories": terms}), "unit")
    assert planner.directory_topics("Demo", "Wins", RunLog(lambda: False)) == []


@pytest.mark.parametrize(
    "vote", [[1, 1], [25], [0], [True], ["1", "1"], ["25"], ["1", "2", "3", "4"], {"bad": 1}]
)
def test_shortlist_rejects_foreign_names_and_duplicate_proposals(vote):
    from runtime.execution.suckers.browser_research_model import ResearchPlanner
    from runtime.execution.suckers.research_contract import RunLog

    router = Answers(*[{"links": vote}] * 3)
    planner = ResearchPlanner(router, "unit")
    with pytest.raises(ResearchStop, match="invalid_model_plan"):
        planner.directory_candidates(
            "Demo", "Wins", [str(i) for i in range(24)], RunLog(lambda: False)
        )


def test_shortlist_cannot_be_used_if_selected_target_changed_during_planning(pages, monkeypatch):
    from dataclasses import replace

    html, visits = pages
    _menu(html)
    html[_URL] = "<title>https://private.test/query</title>" + "".join(
        f'<a href="category-{i}">Entry {i}</a>' for i in range(52)
    )
    original = nav._page_state
    model = Answers({"links": []}, {"links": []}, {"links": ["Entry 48"]}, {"link": "Entry 48"})

    def changed(*args):
        view = original(*args)
        if model.messages:
            return replace(view, links=(("Entry 48", _LANDING),))
        return view

    monkeypatch.setattr(nav, "_page_state", changed)
    result = service(model).run(_URL, _GOAL)
    assert not result["ok"] and result["reason"] == "page_changed" and visits == [_URL]
    assert "private.test" not in str(model.messages)


@pytest.mark.parametrize("column,adjacent", [("Seconds", "Clock in Seconds"), ("分数", "比赛分数")])
def test_one_matching_word_in_a_title_cannot_preempt_the_planner(pages, column, adjacent):
    html, visits = pages
    _menu(html)
    html[_URL] = (
        f'<title>Almanac</title><a href="weather">{adjacent}</a>'
        '<a href="sports/results/">Reference tables</a>'
    )
    html[_LANDING] = html[_LANDING].replace("Wins", column)
    model = Answers({"link": "Reference tables"}, _SELECT, _PICK)
    result = service(model).run(_URL, _ROWS.replace("Wins", column))
    assert result["ok"] and visits == [_URL, _LANDING] and not model.answers, result
    assert all(label in model.messages[0] for label in (adjacent, "Reference tables"))
    assert _LANDING not in model.messages[0]


def test_sole_partial_name_still_needs_a_positive_visit_decision(pages):
    html, visits = pages
    html[_URL] = '<title>Reference</title><a href="weather">Last minute wins</a>'
    model = Answers({"visit": False})
    result = service(model).run(_URL, _ROWS)
    assert result["reason"] == "no_grounded_action" and visits == [_URL] and not model.answers


def _preview_cards(html, column):
    _menu(html)
    html[_URL] = (
        "<title>Data library</title>"
        '<a href="weather"><h2>Conversions</h2><p>Unit conversion between inches and centimetres.</p></a>'
        '<a href="private"><h2>Portal</h2><p>Sign in for inches and centimetres.</p></a>'
        '<a href="other"><h2>Other data</h2><p>Made in Italy.</p></a>'
        '<a href="ghost"><h2>Hidden</h2><p style="opacity:0">Prices in inches.</p></a>'
        '<a href="sports/results/"><h2>Standard sizes</h2><p>Dimensions in millimetres and inches.</p></a>'
    )
    html[_LANDING] = html[_LANDING].replace("Wins", column)
    html[_DECOY] += '<a href="further">More</a>'


def test_only_matched_titles_leave_the_browser_and_the_landing_still_needs_the_column(pages):
    html, visits = pages
    field = "Label width (in)"
    _preview_cards(html, field)
    model = Answers({"link": "Conversions"}, {"visit": True}, _SELECT, _PICK)
    result = service(model).run(_URL, _ROWS.replace("Wins", field))
    assert result["ok"] and visits == [_URL, _DECOY, _URL, _LANDING] and not model.answers, result
    assert "Conversions" in model.messages[0] and "Standard sizes" in model.messages[0]
    assert "Conversions" not in model.messages[1] and "Standard sizes" in model.messages[1]
    assert [e["links"] for e in result["events"] if e["action"] == "directory_preview"] == [2, 1]
    assert [r["name"] for r in result["records"]] == ["A", "B"]
    for part in ("Portal", "Hidden", "Other data", "inches", "private", "further", "https:"):
        assert part not in str(model.messages), part
    assert has_verified_outcome("browser_research", result)


@pytest.mark.parametrize("when", ["chosen", "return"])
def test_shifted_card_text_invalidates_a_binding_even_if_the_field_is_still_mentioned(
    pages, monkeypatch, when
):
    html, visits = pages
    field = "Diameter (in)"
    _preview_cards(html, field)
    original = nav._page_state
    model = Answers({"link": "Standard sizes" if when == "chosen" else "Conversions"})

    def observe(page, url, log, *args, **kwargs):
        if url == _URL and model.messages and (when == "chosen" or _DECOY in visits):
            page.locator('a[href="sports/results/"] p').evaluate(
                "p=>p.textContent='Length in inches.'"
            )
        return original(page, url, log, *args, **kwargs)

    monkeypatch.setattr(nav, "_page_state", observe)
    result = service(model).run(_URL, _ROWS.replace("Wins", field))
    assert result["reason"] == "page_changed" and not model.answers, result
    assert visits == ([_URL] if when == "chosen" else [_URL, _DECOY, _URL])


def test_preview_words_are_evidence_for_exploration_only():
    from runtime.execution.suckers.browser_research_dom import _card_suggestions

    def match(field, description):
        return bool(
            _card_suggestions(field, [["Result", _LANDING, description]], (("Result", _LANDING),))
        )

    for unit, summary in (
        ("in", "Listed in inches"),
        ("kg", "weights in kilograms"),
        ("mm", "Lengths in millimetres"),
        ("毫秒", "区间以毫秒显示"),
        ("s", "measurements in seconds"),
        ("L", "Capacity in litres"),
    ):
        assert match("Value (" + unit + ")", summary)
    assert match("First printed", "Shows when each was first printed.")
    assert not match("Type (in)", "Made in Paris")
    assert not match("Cost (g)", "How many kilograms")
    assert not match("Area", "Areas")
    assert not match("Colour", "Colour index from https://example.com")
    assert not match("Type (in)", "x" * 355 + " inches")
    assert not _card_suggestions("Field", [["A", _HUB, "Field"]], (("A", _DECOY),))


@pytest.mark.parametrize("metric", ["", "<small>2025</small>"])
def test_two_plain_siblings_can_supply_an_exact_count_hint_but_not_an_action(pages, metric):
    html, visits = pages
    _menu(html)
    html[_URL] = (
        '<title>Reading room</title><a href="sports/results/">Archive</a>'
        f'<a href="sports/results/">{metric}<strong>Branch census</strong><span>Annual visitor counts by location.</span></a>'
        '<a href="weather"><strong>Main office</strong><span>Visitor services.</span></a>'
        '<a href="private"><strong>Export</strong><span>Sign in for visitor counts</span></a>'
        '<a href="hidden"><strong>Login</strong><span style="display:none">Visitor counts</span></a>'
        '<a href="mixed"><strong>Bad data</strong><span>Visitor counts <b>and extras</b></span></a>'
        '<a href="other"><strong>Other</strong><span>Visitor counts</span> loose text</a>'
    )
    html[_LANDING] = html[_LANDING].replace("Wins", "Total visitors")
    model = Answers({"visit": True}, _SELECT, _PICK)
    result = service(model).run(_URL, _ROWS.replace("Wins", "Total visitors"))
    assert result["ok"] and visits == [_URL, _LANDING] and not model.answers, result
    assert [x["links"] for x in result["events"] if x["action"] == "directory_preview"] == [1]
    assert "Branch census" in model.messages[0]
    for secret in (
        "Archive",
        "Annual",
        "2025",
        "Main office",
        "Login",
        "Bad data",
        "Sign in",
        "Other",
        "https:",
    ):
        assert secret not in model.messages[0]


def test_count_hints_do_not_select_just_any_similar_word():
    from runtime.execution.suckers.browser_research_dom import _card_suggestions

    def matched(field, summary):
        return bool(_card_suggestions(field, [["List", _LANDING, summary]], (("List", _LANDING),)))

    for heading in ("Total tickets", "Count of tickets", "Number of tickets"):
        assert matched(heading, "Compare ticket counts.")
        assert matched(heading, "Ticket count by year")
        assert not matched(heading, "Ticket counter")
        assert not matched(heading, "Ticket revenue")
        assert not matched(heading, "SuperTicket counts")
    assert not matched("Total", "Totals and counts")
    assert not matched("Total countries", "Countrie counts")
    assert matched("Distance (mi)", "Distances in miles")
    assert not matched("Distance (mi)", "Travel times in minutes")


def test_two_unbound_copies_can_nominate_visible_ordinals_for_table_lookup(pages):
    html, visits = pages
    _menu(html)
    html[_URL] = '<a href="weather">Forecast</a><a href="sports/results/">Final standings</a>'
    invalid = {"link": "Never offered"}
    model = Answers(invalid, invalid, {"choices": [1, 2]}, _SELECT, _PICK)
    result = service(model).run(_URL, _ROWS)
    assert result["ok"] and visits == [_URL, _DECOY, _URL, _LANDING], result
    assert [r["name"] for r in result["records"]] == ["A", "B"]
    assert all(r["source"] == _LANDING for r in result["records"])
    assert "Never offered" not in str(model.messages)
    assert all(u not in str(model.messages) for u in visits)
    assert has_verified_outcome("browser_research", result)


def test_section_context_uses_only_live_label_and_checked_submenu(pages):
    import json

    html, visits = pages
    _menu(html)
    html[_HUB] += '<a href="stats/">Other</a>'
    model = Answers(_SPORT, {"link": "Missing"}, {"link": "Sports"}, {"id": 1}, _SELECT, _PICK)
    result = service(model).run(_URL, _ROWS)
    assert result["ok"] and visits == [_URL, _HUB, _LANDING], result
    assert json.loads(model.messages[1]) == {
        "section": "Sports",
        "column": "Wins",
        "titles": ["Final standings", "Other"],
    }
    assert all(url not in str(model.messages) for url in visits)
    assert has_verified_outcome("browser_research", result)


def test_an_exact_link_is_not_a_matching_table(pages):
    html, visits = pages
    _menu(html)
    html[_URL] = html[_URL].replace("Forecast", "Wins")
    model = Answers({"link": 2}, {"back": True}, _SPORT, _LEAGUE, _RANK, _PICK)
    result = service(model).run(_URL, _GOAL)
    assert result["ok"] and [r["name"] for r in result["records"]] == ["B", "C"], result
    assert visits == [_URL, _DECOY, _URL, _HUB, _LANDING]


def test_entry_already_matches_without_following_an_irrelevant_menu(pages):
    html, visits = pages
    _menu(html)
    html[_URL] += html[_LANDING]
    model = Answers({"table": 2}, _PICK)
    result = service(model).run(_URL, _ROWS)
    assert result["ok"] and visits == [_URL] and not model.answers, result


def test_duplicate_target_in_a_single_document_is_not_a_license_to_keep_searching(pages):
    from runtime.execution.misc.computer_evidence import model_receipt, stop_message

    html, visits = pages
    _menu(html)
    html[_HUB] += html[_LANDING] * 2
    result = service(Answers(_SPORT)).run(_URL, _ROWS)
    assert result["reason"] == "ambiguous_table_target" and visits == [_URL, _HUB]
    assert result["events"][-1]["action"] == "ambiguous_table"
    assert result["events"][-1]["tables"] == 2
    thin = model_receipt(result)
    assert thin["matching_tables"] == 2 and "events" not in thin and "Winning" not in str(thin)
    why = (result["status"], result["reason"])
    assert "2 tables match" in stop_message(*why, chinese=False, receipt=result)
    assert "2 张表" in stop_message(*why, chinese=True, receipt=thin)
    for forged in [True, 0, 1, 33, "3", 2.5, {}, [], None]:
        thin["matching_tables"] = forged
        assert "张表" not in stop_message(*why, chinese=True, receipt=thin)
    for events in (None, [], [None], [{"action": "select_table", "tables": 3}]):
        assert "张表" not in stop_message(
            *why, chinese=True, receipt={**thin, "matching_tables": 3, "events": events}
        )


def test_duplicate_columns_do_not_invent_a_second_table(pages):
    from runtime.execution.misc.computer_evidence import model_receipt

    html, visits = pages
    _menu(html)
    html[_URL] = html[_LANDING].replace("Year", "Wins")
    result = service(Answers()).run(_URL, _ROWS)
    assert result["reason"] == "ambiguous_table_target" and visits == [_URL]
    assert "matching_tables" not in model_receipt(result)
    assert not any(e["action"] == "ambiguous_table" for e in result["events"])


@pytest.mark.parametrize(
    "reason",
    ["source_not_found", "source_access_denied", "source_rate_limited", "manual_input_required"],
)
def test_only_a_missing_exploratory_branch_can_be_abandoned(pages, reason, monkeypatch):
    html, visits = pages
    _menu(html)
    original = nav._visit

    def get(page, url, *args, **kwargs):
        if url == _DECOY:
            visits.append(url)
            raise ResearchStop(reason, "needs_user_takeover")
        return original(page, url, *args, **kwargs)

    monkeypatch.setattr(nav, "_visit", get)
    model = Answers(_WRONG, _SPORT, _LEAGUE, _RANK, _PICK)
    result = service(model).run(_URL, _GOAL)
    if reason == "source_not_found":
        assert result["ok"] and visits == [_URL, _DECOY, _URL, _HUB, _LANDING], result
    else:
        assert not result["ok"] and result["reason"] == reason and visits == [_URL, _DECOY]


@pytest.mark.parametrize("dead_end", ["back", "not_found", "renamed"])
def test_backtrack_reopens_only_the_parent_menu_and_keeps_it_in_the_checkpoint(
    pages, monkeypatch, dead_end
):
    from runtime.execution.suckers.research_progress import research_progress_scope
    from runtime.platform.process.session import Session, session_scope
    from runtime.safety.approval.cancellation import CancellationSource, scoped_cancellation

    html, visits = pages
    _menu(html)
    html[_URL] = (
        "<details><summary>Library</summary>"
        '<a href="weather">Forecast</a><a href="sports/">Sports</a></details>'
    )
    original = nav._visit

    def get(page, url, *args, **kwargs):
        if url == _DECOY:
            if dead_end == "not_found":
                visits.append(url)
                raise ResearchStop("source_not_found", "needs_user_takeover")
            if dead_end == "renamed":
                html[_URL] = html[_URL].replace("Library", "Delete")
        return original(page, url, *args, **kwargs)

    monkeypatch.setattr(nav, "_visit", get)
    back = [] if dead_end == "not_found" else [{"back": True}]
    model = Answers({"section": 1}, _WRONG, *back, _SPORT, _LEAGUE, _RANK, _PICK)
    runner = service(model)
    owner = Session(actor="test", thread_id="lookup-back")
    cancel = CancellationSource()

    def pause(action, _at_ms, _counts):
        if action == "collect":
            cancel.cancel(reason="pause after switching branches")

    with session_scope(owner), scoped_cancellation(cancel.token), research_progress_scope(pause):
        first = runner.run(_URL, _GOAL)
    if dead_end == "renamed":
        assert first["reason"] == "page_changed" and visits == [_URL, _DECOY, _URL]
        return
    assert first["status"] == "cancelled" and not model.answers, first
    assert visits == [_URL, _DECOY, _URL, _HUB, _LANDING]
    assert [e["resumed"] for e in first["events"] if e["action"] == "expand_directory"] == [
        False,
        False,
    ]
    visits.clear()
    with session_scope(owner):
        result = runner.run(_URL, _GOAL, resume="last")
    assert result["ok"] and visits == [_URL, _HUB, _LANDING], result
    assert [e["resumed"] for e in result["events"] if e["action"] == "expand_directory"] == [True]


@pytest.mark.parametrize("changed", ["", "column", "link", "row", "extra_table"])
def test_recovery_rechecks_exact_path_and_data_not_a_new_matching_branch(pages, changed):
    from runtime.execution.suckers.research_progress import research_progress_scope
    from runtime.platform.process.session import Session, session_scope
    from runtime.safety.approval.cancellation import CancellationSource, scoped_cancellation

    html, visits = pages
    _menu(html)
    model = Answers(_SPORT, _LEAGUE, _RANK, _PICK)
    service_instance = service(model)
    owner = Session(actor="test", thread_id="lookup")
    cancel = CancellationSource()

    def pause(action, _at_ms, _counts):
        if action == "collect":
            cancel.cancel(reason="pause before writing results")

    with session_scope(owner), scoped_cancellation(cancel.token), research_progress_scope(pause):
        first = service_instance.run(_URL, _GOAL)
    assert first["status"] == "cancelled" and not model.answers
    visits.clear()
    if changed == "link":
        html[_HUB] = html[_HUB].replace("results/", "elsewhere/")
        html[_HUB + "elsewhere/"] = html[_LANDING]
    elif changed == "column":
        html[_LANDING] = html[_LANDING].replace("Wins", "Winnings")
    elif changed == "row":
        html[_LANDING] = html[_LANDING].replace("19</td>", "18</td>")
    elif changed == "extra_table":
        html[_LANDING] *= 2
    with session_scope(owner):
        second = service_instance.run(_URL, _GOAL, resume="last")
    assert visits == ([_URL, _HUB] if changed == "link" else [_URL, _HUB, _LANDING])
    assert bool(second["ok"]) == (not changed), second
    if changed:
        assert "records" not in second and "resume" not in second
    else:
        assert second["revalidated_pages"] == 1


@pytest.mark.parametrize(
    "goal",
    [
        _GOAL.replace("包含“Wins”列的", "第一张"),
        _GOAL.replace("找到", "找到本页"),
        _GOAL.replace("包含", "不含"),
        _GOAL.replace("保留全部列", "保留部分列"),
        _GOAL.replace("按", "再打开主页，按"),
        _ROWS.replace("a data table", "all pages containing a table"),
        _ROWS.replace("first 2 rows", "first 2 pages"),
    ],
)
def test_discovery_does_not_imply_an_unbounded_crawl_or_a_generic_page_selection(goal):
    with pytest.raises(ResearchStop):
        site_table_request(goal)


@pytest.mark.parametrize("group,breadth", [(0, 72), (1, 72), (2, 96), (3, 108), (4, 120)])
def test_menu_transfer_trials_separate_shuffled_addresses_and_the_answer_key(group, breadth):
    import random

    from runtime.evals.computer_transfer import (
        _DECOYS,
        _EXPANDED,
        _TOPICS,
        _TRANSFER,
        _UNSEEN,
        _WIDE,
        _ZH_DECOYS,
        _menu_puzzle,
    )

    batches = (_TOPICS, _UNSEEN, _TRANSFER, _EXPANDED, _WIDE)
    topics = batches[group]
    prior = {s for batch in batches[:group] for row in batch[0] + batch[1] for s in row}
    prior.update(_DECOYS)
    prior.update(_ZH_DECOYS)
    if group:
        assert prior.isdisjoint(s for row in topics[0] + topics[1] for s in row)
    assert len(topics[0]) == len(topics[1]) == 12

    rng, repeat, fresh = random.Random(9035), random.Random(9035), random.Random(125)
    for n, (column, label) in enumerate(topics[0] + topics[1]):
        case = _menu_puzzle(rng, n, topics)
        assert case == _menu_puzzle(repeat, n, topics)
        assert case != _menu_puzzle(fresh, n, topics)
        assert site_table_request(case.goal) == ("column", column) and label not in case.goal
        assert len(case.pages) == breadth + 1 and len(case.expected) == 2
        home = case.pages[case.start]
        assert home.count("<a href") == breadth and column not in home
        target = case.expected[0][-1]
        assert f'href="{target}">{label}</a>' in home
        assert all(
            (f"<th>{column}</th>" in body) == (url == target) for url, body in case.pages.items()
        )
        for subject, code, value, title, source in case.expected:
            assert subject == title == column and target == source
            assert f"<td>{code}</td><td>{value}</td>" in case.pages[source]


def test_local_table_queries_do_not_trigger_discovery():
    assert not site_table_request(_GOAL.replace("在站内找到一张", "本页中"))
    assert not site_table_request("取本页第一张表的前 3 行，保留每一列。")
