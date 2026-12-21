"""Explicit, independent site searches and their replay/evidence contracts."""

import json
from copy import deepcopy
from types import SimpleNamespace
from typing import Any

import pytest

from runtime.execution.misc.computer_evidence import has_verified_outcome, model_receipt
from runtime.execution.misc.paired_shortlist import (
    comparison_request,
    pair_question,
    paired_preference,
)
from runtime.execution.suckers.research_comparison import in_site, matches_call
from runtime.execution.suckers.research_contract import (
    Finding,
    Inquiry,
    ResearchStop,
    RunLog,
    record_index,
    validate_findings,
)
from runtime.execution.suckers.research_draft import compile_draft, prepare
from runtime.execution.suckers.research_intent import comparison_entries
from runtime.sensing.gateway._research_answer import collection_request, verified_answer
from tests.test_computer_comparison import (
    _A,
    _B,
    _C,
    _OFFICE,
    _TOOL,
    _args,
    _prompt,
)
from tests.test_computer_comparison import pair as pair
from tests.test_computer_metrics import _ACTION, _TERMS
from tests.test_computer_paired_shortlist import CN, EN, PROPOSAL, SCOPED
from tests.test_computer_research import Answers, service

ZH = CN.replace("分别在两个页面，", "分别在两个站内找表，")
SITE_EN = EN.replace("On each page, ", "Explore both sites. ")
SPOKEN = "在两个站内分别找表对比，我想让宣传覆盖更多居民，每站推荐 2 个城市。"
CHECK = "补查入选项在另一张完整表中的名次和原值。"
DEST = (_A + "records/", _B + "tables/live/")


@pytest.mark.parametrize("goal", [ZH, SITE_EN, ZH + CHECK])
def test_site_permission_is_preserved_for_both_deliveries(goal):
    r = paired_preference(goal)
    assert r and all(r.on(i).site for i in (0, 1))
    assert r.peer_lookup == goal.endswith(CHECK)
    for extension, tool in (("", _TOOL), (_OFFICE, "browser_office_report")):
        text = _prompt(goal) + extension
        assert comparison_entries(text) == (_A, _B)
        assert collection_request(text, {})[0] == tool
    draft = compile_draft(prepare(_prompt(goal)), PROPOSAL)
    assert draft["area"] == "pair" and draft["explore_sites"] is True
    assert draft["task"].endswith(goal)


def test_question_requires_its_own_explicit_scope():
    q = pair_question(SPOKEN)
    assert q and q.question.site
    a = q.question.bind(dict(entity="城市", evidence="我想让宣传覆盖更多居民"))
    assert q.bind(a) == paired_preference(ZH) and q.statement(a) == ZH
    assert prepare(_prompt(SPOKEN), infer_purpose=True).site
    for normal in (CN, EN, "比较两个网站，我想让宣传覆盖更多居民，每站推荐 2 个城市。"):
        request = comparison_request(normal)
        query = getattr(request, "question", getattr(request, "preference", None))
        assert query and not query.site
    for bad in (
        ZH.replace("两个站内", "一个站内"),
        ZH.replace("我想", "在站内，我想"),
        SCOPED.replace("分别在两个页面", "分别在两个站内找表"),
        SPOKEN + "再登录网站。",
        "Explore both sites. I want more visitors. Recommend 2 cities from each.",
    ):
        assert not comparison_request(bad)
    with pytest.raises(ValueError):
        q.bind(paired_preference(CN).preference)


def test_entry_boundary_has_no_ambiguous_paths_or_alternate_authorities():
    assert in_site(_A, DEST[0])
    for target in (
        _C,
        _B,
        "https://catalog.test/shops/",
        "https://catalog.test:123/shop/",
        _A + "%2e./",
        _A + "%252f",
        _A + "x%5c..",
        _A + "../other/",
        _A + "x?token=oops",
        _A + "x#link",
        _A.replace("https://", "https://name@"),
    ):
        assert not in_site(_A, target)


def setup_sites(html):
    for home, target in zip((_A, _B), DEST, strict=True):
        html[target] = html[home]
        html[home] = f"""<title>Directory</title><a href="{_C}">External</a>
        <a href="{home}irrelevant/">Archives</a>
        <a href="{target}"><small>2026 city census</small><strong>City rankings</strong>
        <span>Descriptions and long summaries are never a destination. See the list of places.</span></a>
        <a href="{target}">January, February, March, April and September.</a>"""


def decisions():
    return [
        PROPOSAL,
        _TERMS,
        {"link": "City rankings"},
        {"column": "Population", "sort": "max"},
        _ACTION,
    ] * 2


@pytest.mark.parametrize("spoken,check", [(False, False), (True, True)])
def test_two_isolated_directories_and_indexed_receipt(pair, spoken, check):
    html, visits = pair
    setup_sites(html)
    goal = (SPOKEN if spoken else ZH) + (CHECK if check else "")
    args = _args(goal)
    model = Answers(
        *([{"entity": "城市", "evidence": "我想让宣传覆盖更多居民"}] if spoken else []),
        *decisions(),
    )
    out = service(model).research(**args)
    assert out["ok"], (out, model.messages[-2:])
    assert visits == [_A, DEST[0], _B, DEST[1]]
    assert not any("https://" in message or "summaries" in message for message in model.messages)
    events = out["events"]
    assert [e["depth"] for e in events if e["action"] == "verify_site_route"] == [1, 1]
    assert has_verified_outcome(_TOOL, out)
    plan = Inquiry(**out["plan"])
    assert tuple(plan.site_entries) == (_A, _B)
    rows = [Finding(**item) for item in out["records"]]
    assert [row.source for row in rows] == [DEST[0]] * 2 + [DEST[1]] * 2
    assert validate_findings(plan, rows) == out["verification"]["details"]["sha256"]
    compact = model_receipt(out)
    compact.pop("records", None)
    compact["record_index"] = record_index(rows)
    assert has_verified_outcome(_TOOL, compact) and matches_call(args, compact)
    assert not matches_call(_args(CN), compact)
    assert not matches_call({**args, "url": "https://catalog.test/"}, compact)
    kw = dict(goal=_prompt(goal), context={}, name=_TOOL, args=args, session=SimpleNamespace())
    reply = verified_answer(**kw, output=compact)
    assert "指定入口" in reply and all(url in reply for url in DEST), reply
    summary = reply.split("\n\n|", 1)[0]
    assert f"**A** [citation:catalog.test]({DEST[0]})" in summary
    assert f"**B** [citation:second.test]({DEST[1]})" in summary
    for roots in ([], [_A], [_B, _A], [_C, _B], [_A, _B, _C]):
        bad = deepcopy(compact)
        bad["plan"]["site_entries"] = roots
        assert not matches_call(args, bad)
        assert not verified_answer(**kw, output=bad)
        with pytest.raises(ResearchStop):
            validate_findings(Inquiry(**bad["plan"]), rows)


@pytest.mark.parametrize("drift", ["", "label", "target"])
def test_replay_follows_only_the_unchanged_directory_path(pair, monkeypatch, drift):
    html, visits = pair
    setup_sites(html)
    task = service(Answers(*decisions()))
    stopped: list[bool] = []
    task.begin = lambda: lambda: bool(stopped)
    original = RunLog.add

    def pause(self, action, **facts):
        original(self, action, **facts)
        if action == "collect":
            stopped.append(True)

    monkeypatch.setattr(RunLog, "add", pause)
    state = task.run(**_args(ZH))
    assert state["status"] == "cancelled" and visits == [_A, DEST[0]], state
    task.begin = lambda: lambda: False
    if drift == "label":
        html[_A] = html[_A].replace("City rankings", "District rankings")
    if drift == "target":
        html[_A] = html[_A].replace(DEST[0], _A + "other/")
    args = {**_args(ZH), "resume": state["resume"]}
    assert not task.run(**{**args, "goal": CN})["ok"]
    assert visits == [_A, DEST[0]]
    out = task.run(**args)
    if drift:
        assert out["reason"] == "checkpoint_source_changed" and visits == [_A, DEST[0], _A], out
    else:
        assert out["ok"] and visits == [_A, DEST[0], _A, DEST[0], _B, DEST[1]], out
        assert any(e["action"] == "recheck_directory_link" for e in out["events"])


@pytest.mark.parametrize(
    "failure,expect",
    [
        ("disconnect", True),
        ("no_proof", False),
        ("after_visit", False),
        ("source_access_denied", False),
        ("source_rate_limited", False),
        ("source_requires_login", False),
        ("first_entry", False),
    ],
)
def test_only_lost_first_get_on_the_next_site_can_reopen_a_browser(
    pair, monkeypatch, failure, expect
):
    from contextlib import contextmanager

    from runtime.execution.suckers import research_skills as service_entry
    from tests.test_computer_paired_shortlist import planner

    _, visits = pair
    navigate = service_entry.navigate
    page = service_entry.public_page
    reopened = []
    failed: list[str] = []

    @contextmanager
    def visit(home, log, *, reconnect=False):
        if reconnect:
            reopened.append(home)
        with page(home, log) as view:
            yield view

    def run(view, home, goal, model, state, log):
        target = _A if failure == "first_entry" else _B
        if home == target and not failed:
            failed.append(home)
            if failure == "after_visit":
                log.add("visit")
            if failure != "no_proof":
                log.add("retry_document")
                log.add("document_transport_lost", attempts=2)
            raise ResearchStop(
                failure if failure.startswith("source_") else "source_connection_interrupted"
            )
        return navigate(view, home, goal, model, state, log)

    monkeypatch.setattr(service_entry, "navigate", run)
    monkeypatch.setattr(service_entry, "public_page", visit)
    result = service(planner()).research(**_args(CN))
    assert bool(result.get("ok")) == expect, result
    assert reopened == ([_B] if expect else [])
    assert visits == ([_A, _B] if expect else [] if failure == "first_entry" else [_A])


def test_report_reader_requires_two_independent_section_replies_before_approving():
    import hashlib

    from runtime.evals._research_grade import SITE_MENU_TASKS
    from runtime.evals.review_computer_reports import _review_pair_choices

    case = SITE_MENU_TASKS[0]
    a, b = case.pair_sections
    first = f"{case.start} {case.compare_url} {case.goal} 用 WPS 生成文件。"
    one, two = f"继续调研，选表 A「{a}」", f"继续调研，选表 B「{b}」"

    def turn(prompt, source="", reply=""):
        row = dict(
            prompt=prompt,
            calls=1,
            requested_last=prompt != first,
            in_scope=True,
            verified_user_item=True,
            selected="browser_office_report",
            browser_client="os",
            message_checked=True,
        )
        if source:
            row.update(
                stop_code="ambiguous_table_target",
                stop_verified=True,
                table_source=source,
                visible_choices=2,
                choice_click=dict(
                    client="os", count=2, reply_sha256=hashlib.sha256(reply.encode()).hexdigest()
                ),
            )
        return row

    baseline = dict(
        native=dict(
            websocket=True,
            browser_client="os",
            prompt="继续",
            data_review=dict(preview=turn(two)),
            clarification=dict(
                passed=True,
                choice_verified=True,
                no_partial_publish=True,
                first_turn=turn(first, "A", one),
                second_turn=turn(one, "B", two),
            ),
        )
    )
    assert _review_pair_choices(baseline, case) == (a, b)
    for change in (
        "earlier",
        "missing",
        "swapped",
        "other",
        "unsigned",
        "unknown",
        "silent",
        "changed",
        "wrong_source",
        "mixed",
    ):
        item = deepcopy(baseline)
        info = item["native"]
        choice = info["clarification"]
        menu = choice["first_turn"]
        second = choice["second_turn"]
        last = info["data_review"]["preview"]
        if change == "earlier":
            menu["prompt"] = "An earlier request"
        if change == "missing":
            del choice["second_turn"]
        if change == "swapped":
            last["prompt"], second["prompt"] = one, two
        if change == "other":
            second["prompt"] = "继续调研，选表 A「Other venues」"
            menu["choice_click"]["reply_sha256"] = hashlib.sha256(
                second["prompt"].encode()
            ).hexdigest()
        if change == "unsigned":
            del second["choice_click"]
        if change == "unknown":
            second["stop_verified"] = False
        if change == "silent":
            last["verified_user_item"] = False
        if change == "changed":
            menu["choice_click"]["reply_sha256"] = "e" * 64
        if change == "wrong_source":
            second["table_source"] = "A"
        if change == "mixed":
            second["browser_client"] = "ai"
        with pytest.raises(ResearchStop):
            _review_pair_choices(item, case)


def test_counterfactuals_share_the_same_pages_and_keep_the_reference_local():
    from runtime.evals._computer_site_pair_cases import site_trials

    examples = site_trials(724936)
    assert len(examples) == 24 and examples == site_trials(724936)
    for left, right in zip(examples[:8], examples[8:16], strict=True):
        assert left.pages == right.pages and left.roots == right.roots
        assert left.expected != right.expected and left.field != right.field
        assert left.pages == left.replay
    for case in examples:
        assert comparison_request(case.goal)
        assert all(url not in case.goal for url in case.pages)
        assert all(target in case.pages for target in case.targets)
        assert len(case.expected) >= 4
    assert sum(c.pages != c.replay for c in examples) == 4


def test_site_unit_trials_change_only_the_value_column_and_retain_matching_controls():
    from runtime.evals._computer_site_pair_cases import site_trials, unit_trials

    plain = site_trials(31419)
    changed = unit_trials(31419)
    assert len(changed) == 10
    for trial in changed:
        base = next(item for item in plain if item.mode == "contrast" and item.goal == trial.goal)
        assert trial.targets == base.targets and trial.pages == trial.replay
        edits = {k for k in trial.pages if trial.pages[k] != base.pages[k]}
        assert edits == set(base.targets[1:] if trial.mode != "contrast" else base.targets)
        for address in edits:
            html = trial.pages[address]
            unit = next(mark for mark in "%€$" if mark in html)
            assert html.count(unit) == 10 and html.replace(unit, "") == base.pages[address]
        assert all(row[1][0] in "€$" for row in trial.expected) == (trial.mode == "contrast")


def test_site_discovery_does_not_use_weaker_receipts_for_a_home_table():
    from runtime.evals._research_grade import _DIRECTORY_PAIRS, _sides, matching_purpose
    from runtime.execution.misc.shortlist_intent import shortlist_request

    case = _DIRECTORY_PAIRS[0]
    task = paired_preference(case.goal)
    assert task and case.pages[0][1] == "" and case.pages[1][1]
    sides = []
    for i, c in enumerate(_sides(case)):
        item = shortlist_request(task.on(i).statement())
        metric = item.propose(dict(measure="Rainy days", order=c.order))
        sides.append(
            Inquiry(
                ("Month",),
                c.limit,
                "number",
                c.order,
                table_only=True,
                table_mode="column",
                rank_column=c.rank_column,
                metric_goal=metric.token,
                shortlist=item.seal(metric, "Month", c.rank_column),
            ).as_dict()
        )
    assert matching_purpose(case, (), sides)
    sides[0]["shortlist"] = [*sides[0]["shortlist"][:3], "page", sides[0]["shortlist"][4]]
    assert not matching_purpose(case, (), sides)


def test_subject_hint_only_accepts_a_whole_word_and_an_unambiguous_visible_card(pair):
    from runtime.execution.suckers import research_skills as entry
    from runtime.execution.suckers.browser_research import _choices
    from runtime.execution.suckers.browser_research_directory import _branches, _topical
    from runtime.execution.suckers.browser_research_dom import observe

    html, _ = pair
    label = "Mountains of the World"
    hints = frozenset({"mountains", "mountain"})
    assert _topical([label, "Mountaineers", "mountains2", "Submountains"], hints) == [label]
    template = '<a href="{0}"><small>{1}</small><strong>{2}</strong><span>{3}</span></a>'
    summary = "The original data, precise measurements and other descriptions from many countries around the world."
    card = template.format(DEST[0], "New", label, summary)
    html[_A] = (
        card
        + template.format(_A + "store/", "Purchase", "Pay here", summary)
        + template.format(_A + "old/", "New", "Second", summary).replace(
            "<strong>", "<strong hidden>"
        )
        + template.format(_A + "links/", "Other", "Ignored", summary).replace(
            "</strong>", "</strong><strong>More</strong>"
        )
    )
    with entry.public_page(_A, RunLog(lambda: False)) as page:
        page.goto(_A)
        assert not observe(page).links
        page._echo_shortlist = True
        assert observe(page).links == ((label, DEST[0]),)
        page.set_content(card + card.replace(DEST[0], _A + "b/"))
        assert not _choices(observe(page), "catalog.test", set(), _A)
        assert _branches(
            {"January, February and March.": _A, "Month chart": _A}, set(), frozenset({"month"})
        ) == ["Month chart"]


@pytest.mark.parametrize("interrupted", [True, False])
def test_reference_grader_does_not_treat_access_controls_as_transport(monkeypatch, interrupted):
    from runtime.evals._research_grade import _fetch_reference
    from runtime.safety.auth import url_guard

    error = pytest.importorskip("playwright.sync_api").Error
    request = SimpleNamespace(method="GET", url=_A, resource_type="document")
    sent = []

    def read(**kwargs):
        sent.append(kwargs)
        if interrupted and len(sent) == 1:
            raise error("Route.fetch: read ECONNRESET")
        return SimpleNamespace(status=403)

    monkeypatch.setattr(url_guard, "check_url", lambda url: SimpleNamespace(allow=url == _A))
    result = _fetch_reference(SimpleNamespace(fetch=read, request=request), True)
    assert result.status == 403
    assert len(sent) == 1 + int(interrupted)
    assert all(x["max_redirects"] == 0 and x["max_retries"] == 0 for x in sent)


def test_menu_cannot_replace_the_page_title_for_an_unfamiliar_object_name():
    from runtime.evals._research_grade import _DIRECTORY_PAIRS
    from runtime.execution.suckers.browser_research_metrics import MetricSearch
    from runtime.execution.suckers.research_shortlist import _ranked_name_alias

    task = paired_preference(_DIRECTORY_PAIRS[-1].goal).preference
    request = task.propose({"measure": "Elevation", "order": "highest"})
    search = MetricSearch(request, frozenset({"mountain"}), frozenset({"elevation"}))
    data = dict(
        page_title="Mountains of the World | Data", columns=["#", "Peak", "Elevation", "Country"]
    )
    examples: list[tuple[str, dict[str, Any]]] = [
        ("", data),
        ("Mountains", {**data, "page_title": "Local"}),
        ("Mountains of the World", {**data, "section": "Counties"}),
        ("Mountains of the World", {**data, "partial": True}),
    ]
    for label, table in examples:
        assert not _ranked_name_alias(
            search, [table], None, RunLog(lambda: False), directory_label=label
        )


def test_large_menu_answer_must_be_a_single_live_title_not_the_model_topic():
    options = [f"Data collection {i}" for i in range(53)]
    planner = service(
        Answers(
            {"page": "https://untrusted.invalid/", "topic": options[1]},
            {"page": "Data collection", "topic": options[1]},
            {"page": options[4], "topic": "an arbitrary topic"},
        )
    ).planner
    log = RunLog(lambda: False)
    assert (
        planner.directory_by_purpose(
            "Compare more residents", ("cities", "Population"), "Directory", options, log
        )
        == options[4]
    )
    assert log.model_calls == 3
    assert not planner.directory_by_purpose("One", ("b", "c"), "Overview", options * 2, log)
    assert not planner.directory_by_purpose("One", ("b", "c"), "Overview", options[:48], log)
    with pytest.raises(ResearchStop, match="no_grounded_action"):
        service(Answers({"stop": True})).planner.directory_by_purpose(
            "One", ("b", "c"), "Overview", options, log
        )


def test_scan_visible_catalogue_before_revealing_auxiliary_menus():
    from runtime.execution.suckers.browser_research_directory import directory_path

    base = "https://directory.test/"
    links = {f"Reference {i}": f"{base}{i}" for i in range(53)}
    chosen = "Reference 34"
    planner = service(Answers({"topic": "Large places", "page": chosen})).planner
    log = RunLog(lambda: False)
    seen = []
    path = directory_path(
        base,
        "Residents",
        planner,
        log,
        observe=lambda page: links,
        visit=lambda target, landing: seen.append((target, landing)),
        menu=lambda page: ["Change neighbourhood", "Get tickets"],
        expand=lambda *_: pytest.fail(
            "opening an unrelated menu would replace the original catalogue"
        ),
        leave=lambda *_: None,
        title=lambda: "Detailed geography",
        columns=("cities", "Population"),
        objective="Reach more residents",
        table_here=lambda page: page == links[chosen],
    )
    assert seen == [(links[chosen], True)] and path[0].sections == ()
    assert [e["links"] for e in log.events if e["action"] == "directory_visible"] == [53]
    assert log.model_calls == 1


@pytest.mark.parametrize("shape", ["linked", "root", "mixed"])
def test_site_table_choice_revalidates_both_routes_then_shows_real_sources(pair, shape):
    from tests.test_computer_pair_reply import _LOOK, _ONE, _SELECT, _TWO, call, menu, sections

    html, visits = pair
    setup_sites(html)
    links = [shape != "root", shape == "linked"]
    sources = []
    paths = []
    for i, home in enumerate((_A, _B)):
        source = DEST[i] if links[i] else home
        html[source] = sections(html[DEST[i]])
        sources.append(source)
        paths.append([home, source] if links[i] else [home])

    def inspect(i):
        return _LOOK + ([{"link": "City rankings"}] if links[i] else [])

    goal = ZH + CHECK
    text = _prompt(goal)
    model = Answers(*(inspect(0) + _SELECT + inspect(1) + _SELECT + _SELECT))
    tool = service(model)

    def run(reply):
        return call(tool, reply=reply, goal=goal, handle="last" if reply != text else None)

    menu(run(text), "A")
    assert not run(_TWO)["ok"]
    assert visits == paths[0]
    menu(run(_ONE), "B")
    assert visits == paths[0] * 2 + paths[1]
    result = run(_TWO)
    assert result["ok"], (result, model.messages[-2:])
    assert visits == paths[0] * 2 + paths[1] + paths[0] + paths[1]
    assert [e["depth"] for e in result["events"] if e["action"] == "verify_site_route"] == list(
        map(int, links)
    )
    assert sum(e["action"] == "recheck_directory_link" for e in result["events"]) == sum(links)
    assert sum(e["action"] == "confirm_table_section" for e in result["events"]) == 2
    assert tuple(result["plan"]["site_entries"]) == (_A, _B)
    assert [p["metric_section"] for p in result["plan"]["comparison_basis"]] == [
        "Main cities",
        "Other cities",
    ]
    assert result["plan"]["peer_digest"]
    args = dict(_args(goal), resume="last")
    for item in (result, model_receipt(result)):
        assert matches_call(args, item) and has_verified_outcome(_TOOL, item)
        history = {"conversation_messages": [{"role": "user", "content": s} for s in (text, _ONE)]}
        kw = dict(goal=_TWO, context=history, name=_TOOL, args=args, output=item, session=None)
        reply = verified_answer(**kw)
        assert reply and all(s in reply for s in [*sources, "Main cities", "Other cities"]), reply
        assert not verified_answer(
            **{**kw, "context": {"conversation_messages": history["conversation_messages"][:1]}}
        )
        assert not matches_call(_args(goal), item)
        assert not matches_call(dict(_args(CN + CHECK), resume="last"), item)
        bad = deepcopy(item)
        del bad["verification"]["details"]["confirmed_table_sha256"]
        assert not matches_call(args, bad)
    assert not run(_TWO)["ok"]


@pytest.mark.parametrize("change", ["title", "url", "header", "advisor", "first_rows"])
def test_site_table_reply_stops_on_changed_evidence_without_switching_sources(pair, change):
    from tests.test_computer_pair_reply import _LOOK, _ONE, _SELECT, _TWO, call, menu, sections

    html, visits = pair
    setup_sites(html)
    for target in DEST:
        html[target] = sections(html[target])
    scan = [*_LOOK, {"link": "City rankings"}]
    # The proposal used for the second menu must stay fixed even if
    # another measure would plausibly fit the previously seen table.
    other = [{"measure": "Area", "order": "highest"}, _TERMS] if change == "advisor" else _SELECT
    tool = service(Answers(*(scan + _SELECT + scan + _SELECT + other)))
    menu(call(tool, reply=_prompt(ZH), goal=ZH, handle=None), "A")
    menu(call(tool, reply=_ONE, goal=ZH), "B")
    visits.clear()
    if change == "title":
        html[_B] = html[_B].replace("City rankings", "Old city rankings")
    elif change == "url":
        html[_B] = html[_B].replace(DEST[1], _B + "different/")
    elif change == "header":
        html[DEST[1]] = html[DEST[1]].replace("Other cities", "A different table")
    elif change == "first_rows":
        html[DEST[0]] = html[DEST[0]].replace("893", "894")
    out = call(tool, reply=_TWO, goal=ZH)
    assert not out["ok"] and out["reason"] == "checkpoint_source_changed", out
    assert not ({"records", "resume", "table_reply_available"} & out.keys())
    assert visits == [_A, DEST[0]] + (
        [] if change == "first_rows" else [_B] + ([] if change in ("title", "url") else [DEST[1]])
    )


def test_small_directory_uses_distinct_hypotheses_without_granting_more_actions():
    names = ["Coach photos", "Coach specifications"]
    answers = Answers({"link": "https://external.test/"}, {"link": "Coach"}, {"link": names[1]})
    planner = service(answers).planner
    log = RunLog(lambda: False)
    assert (
        planner.directory_link(
            "Data columns 客车 and Seats", names, log, can_back=False, columns=("客车", "Seats")
        )
        == names[1]
    )
    assert log.model_calls == 3
    first = json.loads(answers.messages[0])
    assert first == {"rows": "客车", "measure": "Seats", "choices": names}
    with pytest.raises(ResearchStop, match="no_grounded_action"):
        service(Answers({"stop": True})).planner.directory_link(
            "Data columns 客车 and Seats", names, log, can_back=False, columns=("客车", "Seats")
        )


@pytest.mark.parametrize(
    "first,back,extra",
    [
        ("Sailboat", "帆船", ""),
        ("Yacht", "帆船", ""),
        ("Sailboat", "游艇", ""),
        ("Sailboat", "帆船", "Yacht"),
    ],
)
def test_linked_row_checks_both_first_translations_and_all_columns(first, back, extra):
    from runtime.execution.suckers import research_shortlist as rs
    from runtime.execution.suckers.browser_research_metrics import MetricRequest, MetricSearch

    request = MetricRequest("帆船", "Speed", 2, True, True, purpose="希望更快抵达")
    search = MetricSearch(request, frozenset({"boat", "帆船"}), frozenset({"speed"}))
    options = ["Region", "Sailboat", "Max speed"] + ([extra] if extra else [])
    log = RunLog(lambda: False)

    class Votes:
        def _ask(self, prompt, data, check, log, **kwargs):
            if data == {"Chinese": "帆船"}:
                return check({"terms": ["Boat"]})
            if prompt == rs._ROW_NOUN:
                assert data == {"item": "帆船"}
                return check({"names": [first, "Yacht", "Sailboat"]})
            if prompt == rs._ROW_TRANSLATION:
                assert data == {"English": "Sailboat"}
                return check({"terms": [back, "帆船"]})
            if data == {"English": "Region"}:
                return check({"terms": ["地区"]})
            assert prompt == rs._ENTITY_ONLY
            return check({"label": "Region"})

    def run():
        return rs._subject(
            search, [{"columns": options}], "", Votes(), log, directory_label="Sailboats compared"
        )

    if back != "帆船" or extra:
        with pytest.raises(ResearchStop, match="shortlist_criterion_unclear"):
            run()
    elif first == "Yacht":
        # The other name in the proposal does not rescue a failed first vote.
        assert run() is None
    else:
        result = run()
        assert result and result[0] == "Sailboat"
        assert [e["action"] for e in log.events] == ["verify_directory_noun"]


@pytest.mark.parametrize("label", ["", "Sailboating", "Sailboat and Region", "Speed table"])
def test_directory_noun_requires_one_complete_object_token(label):
    from runtime.execution.suckers import research_shortlist as rs
    from runtime.execution.suckers.browser_research_metrics import MetricRequest

    request = MetricRequest("帆船", "Speed", 2, True, True, purpose="希望更快抵达")
    names = ["Sailboat", "Region"]
    assert not rs._linked_noun(request, names, names, label, None, RunLog(lambda: False))
