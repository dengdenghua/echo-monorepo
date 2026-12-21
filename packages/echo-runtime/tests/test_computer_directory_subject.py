"""The last subject comparison is still bound by the original four-page policy."""

from __future__ import annotations

import json

import pytest

from runtime.execution.suckers.browser_research_directory import directory_path
from runtime.execution.suckers.browser_research_model import ResearchPlanner
from runtime.execution.suckers.research_contract import ResearchStop, RunLog
from tests.test_computer_research import Answers


def _search(model, log, menu, visits, *, found=True):
    return directory_path(
        "root",
        "Height",
        ResearchPlanner(model, "unit"),
        log,
        observe=lambda url: dict(menu) if url == "root" else {},
        visit=lambda url, landing: visits.append(url),
        menu=lambda url: [],
        expand=lambda *a: pytest.fail("no menu expansions"),
        leave=lambda p: None,
        title=lambda: "Catalog",
        columns=("Height",),
        table_here=lambda url: found and url == "p56",
    )


@pytest.mark.parametrize("change", ["same", "different", "miss", "stop"])
def test_last_branch_uses_unseen_names_only_and_does_not_extend_search(change):
    menu = {f"Page {k}": f"p{k}" for k in range(61)}
    visits: list[str] = []
    log = RunLog(lambda: False)

    def update(turn):
        if turn == 2 and change == "different":
            menu["Page 56"] = "moved"

    model = Answers(
        {"categories": ["Page 5", "Page 8", "Page 11"]},
        {"stop": True} if change == "stop" else {"subject": "arbitrary topic", "tab": "Page 56"},
        after_call=update,
    )

    def run():
        return _search(model, log, menu, visits, found=change != "miss")

    if change == "same":
        saved = run()
        assert [(s.label, s.target) for s in saved] == [("Page 56", "p56")]
    else:
        code = {
            "different": "page_changed",
            "miss": "off_topic_limit",
            "stop": "no_grounded_action",
        }[change]
        with pytest.raises(ResearchStop, match=code):
            run()
    assert len(model.messages) == log.model_calls == 2
    payload = json.loads(model.messages[-1])
    assert set(payload) == {"tables", "column"} and payload["column"] == "Height"
    assert set(payload["tables"]) == set(menu) - {"Page 5", "Page 8", "Page 11"}
    assert "p56" not in str(payload) and "arbitrary topic" not in str(log.events)
    assert [url for url in visits if url != "root"] == ["p5", "p8", "p11"] + (
        ["p56"] if change in {"same", "miss"} else []
    )


@pytest.mark.parametrize(
    "response",
    [
        {"subject": "company", "tab": "Unseen"},
        {"subject": "Recent", "tab": "recent"},
        {"subject": "Recent", "url": "https://invalid.test"},
        {"subject": "", "tab": "Recent"},
        {"subject": "x\ncaption", "tab": "Recent"},
        {"subject": 1, "tab": "Recent"},
        {"subject": "ok", "tab": "Recent", "click": 1},
        {"subject": "ok", "tab": ["Recent"]},
        {"tab": "Recent"},
    ],
)
def test_subject_is_only_a_hint_and_the_name_must_be_exact(response):
    model = Answers(response)
    log = RunLog(lambda: False)
    assert not ResearchPlanner(model, "unit").table_subject("列", ["Recent"], log)
    assert json.loads(model.messages[0]) == {"表名": ["Recent"], "列名": "列"}


def test_subject_check_skips_large_or_ambiguous_payloads_and_leaves_budget_for_verification():
    model = Answers()
    planner = ResearchPlanner(model, "unit")
    log = RunLog(lambda: False)
    for names in (
        [],
        ["ABC", "ABC"],
        [str(i) for i in range(121)],
        ["z" * 80 + str(i) for i in range(40)],
    ):
        assert not planner.table_subject("Record", names, log)
    log.model_calls = 31
    assert not planner.table_subject("Record", ["one", "two"], log)
    assert not model.messages


@pytest.mark.parametrize("width", [97, 108, 120])
@pytest.mark.parametrize(
    "change", ["none", "url", "stop", "partial", "repeat", "extra", "foreign", "typo"]
)
def test_large_catalogue_only_promotes_a_complete_verified_vote(width, change):
    menu = {f"Page {k}": f"p{k}" for k in range(width)}
    choices = [56 if n == 48 else n for n in range(0, width, 12)]
    first = [{"subject": "do not trust this string", "tab": f"Page {n}"} for n in choices]
    vote: dict[str, object] = {"one": "Page 56", "two": "Page 0"}
    if change == "partial":
        vote.pop("two")
    if change == "repeat":
        vote["two"] = "Page 56"
    if change == "extra":
        vote["url"] = "https://unlisted.test/"
    if change == "foreign":
        vote["one"] = "Page 55"
    if change == "typo":
        vote["one"] = "page 56"
    if change == "stop":
        vote = {"stop": True}

    def update(turn):
        if turn == len(first) + 3 and change == "url":
            menu["Page 56"] = "pMoved"

    # Only the wide scan may use this new, independently selected fallback.
    fallback = [{"links": ["Page 56"] if i == 48 else []} for i in range(0, width, 24)]
    model = Answers(
        {"categories": []}, {"categories": []}, *first, vote, *fallback, after_call=update
    )
    log = RunLog(lambda: False)
    visits: list[str] = []
    if change in ("url", "stop"):
        with pytest.raises(
            ResearchStop, match="page_changed" if change == "url" else "no_grounded_action"
        ):
            _search(model, log, menu, visits)
        assert not visits and len(model.messages) == len(first) + 3
    else:
        path = _search(model, log, menu, visits)
        assert visits == ["p56"] and path[0].target == "p56"
        count = 1 if change == "none" else 0
        assert [e["candidates"] for e in log.events if e["action"] == "directory_field_groups"] == [
            count
        ]
        assert log.model_calls == len(first) + 3 + (0 if count else len(fallback))
    for n, raw in enumerate(model.messages[2 : 2 + len(first)]):
        data = json.loads(raw)
        assert data == {"tables": list(menu)[n * 12 : n * 12 + 12], "column": "Height"}
    assert json.loads(model.messages[len(first) + 2]) == {
        "options": [f"Page {n}" for n in choices],
        "property": "Height",
    }
    assert "do not trust" not in str(model.messages) and "pMoved" not in str(model.messages)
    assert log.model_calls <= 36


@pytest.mark.parametrize("width", [96, 121])
def test_large_catalogue_comparison_stays_within_the_supported_range(width):
    model = Answers(
        {"categories": []},
        *[{"links": ["Page 56"] if i == 48 else []} for i in range(0, width, 24)],
    )
    menu = {f"Page {k}": f"p{k}" for k in range(width)}
    visits: list[str] = []
    log = RunLog(lambda: False)
    result = _search(model, log, menu, visits)
    assert result[0].target == "p56" and visits == ["p56"]
    assert not any(e["action"] == "directory_field_groups" for e in log.events)


def test_group_voting_discards_failures_and_reserves_verification_calls():
    from runtime.execution.suckers.browser_research_directory import _compare_field_groups

    titles = [f"站点 {i}" for i in range(108)]
    log = RunLog(lambda: False)
    model = Answers({"stop": True})
    with pytest.raises(ResearchStop, match="no_grounded_action"):
        _compare_field_groups(ResearchPlanner(model, "unit"), "身高", titles, log)
    assert json.loads(model.messages[0]) == {"表名": titles[:12], "列名": "身高"}
    model = Answers("junk", "junk", "junk")
    assert not _compare_field_groups(ResearchPlanner(model, "unit"), "身高", titles, log)
    assert len(model.messages) == 3
    log.model_calls = 21
    assert not _compare_field_groups(ResearchPlanner(model, "unit"), "身高", titles, log)
    assert log.model_calls == 21


def test_entity_prediction_is_only_a_hint_and_must_be_unique():
    menu = {f"Page {k}": f"p{k}" for k in range(108)}
    model = Answers({"categories": []}, {"categories": ["Unknown", "Page 56"]})
    visits: list[str] = []
    saved = _search(model, RunLog(lambda: False), menu, visits)
    assert visits == ["p56"] and saved[0].label == "Page 56"
    assert len(model.messages) == 2
    assert json.loads(model.messages[-1]) == {"column": "Height"}
    model = Answers({"categories": []}, {"stop": True})
    with pytest.raises(ResearchStop, match="no_grounded_action"):
        _search(model, RunLog(lambda: False), menu, [])


def test_resuming_a_promoted_card_rechecks_the_entire_description_digest():
    from runtime.execution.suckers.browser_research_directory import DirectoryMenu

    digest = "a" * 64
    card = ("Handbooks", "page", digest)
    links = {"Handbooks": "page", "Other": "other"}
    source = DirectoryMenu.from_cards(links, (card,))
    planner = ResearchPlanner(Answers({"visit": True}), "unit")
    visited = []

    def select(log, saved=()):
        return directory_path(
            "home",
            "Size (cm)",
            planner,
            log,
            observe=lambda _: source,
            visit=lambda url, landing: visited.append(url),
            menu=lambda _: [],
            expand=lambda *a: pytest.fail(),
            leave=lambda _: None,
            title=lambda: "Tables",
            columns=("Size (cm)",),
            table_here=lambda url: url == "page",
            saved=saved,
        )

    path = select(RunLog(lambda: False))
    assert visited == ["page"] and path[0].card_sha256 == digest
    log = RunLog(lambda: False)
    assert select(log, path) == path and not log.model_calls
    assert log.events[-1]["card_evidence"] == digest[:12]
    changed = (*card[:2], digest[:-1] + "b")
    for summaries in ((), (changed,), (card, changed), (("Handbooks", "redirected", digest),)):
        source = DirectoryMenu.from_cards(links, summaries)
        with pytest.raises(ResearchStop, match="checkpoint_source_changed"):
            select(RunLog(lambda: False), path)
    assert visited == ["page"]


def test_ordered_column_choice_is_a_last_resort_bound_to_original_labels():
    def run(router, labels=None):
        log = RunLog(lambda: False)
        result = ResearchPlanner(router, "unit").column_pages(
            "Sector", labels or ["Library", "Inventory", "Charts"], log
        )
        return result, log

    unknown = {"link": "https://outside.invalid"}
    model = Answers(unknown, {"link": "charts"}, {"choices": [3, 1]})
    picked, log = run(model)
    assert picked == ["Charts", "Library"] and log.model_calls == 3
    assert "outside.invalid" not in str(model.messages)
    assert json.loads(model.messages[-1]) == {
        "column": "Sector",
        "titles": {"1": "Library", "2": "Inventory", "3": "Charts"},
    }
    assert sum(e["action"] == "alternate_selection" for e in log.events) == 1
    assert run(Answers({"link": "Charts"}))[0] == ["Charts"]
    for position in range(3):
        denied = Answers(*[unknown] * position, {"stop": True})
        with pytest.raises(ResearchStop, match="no_grounded_action"):
            run(denied)
        assert len(denied.messages) == position + 1
    for invalid in (
        [],
        [0],
        [-1],
        [1, 4],
        [2, 2],
        [False],
        [True, 2],
        ["3"],
        [3.0],
        [[1]],
        None,
        {"id": 1},
        [3, 1, 2, 3],
    ):
        with pytest.raises(ResearchStop, match="invalid_model_plan"):
            run(Answers(unknown, unknown, {"choices": invalid}))
    for payload in (
        {"choices": [2], "url": "/new"},
        {"choices": [2], "back": True},
        {"link": "Inventory"},
    ):
        with pytest.raises(ResearchStop, match="invalid_model_plan"):
            run(Answers(unknown, unknown, payload))
    for labels in (["Only"], ["Data", "data"], [str(n) for n in range(49)]):
        with pytest.raises(ResearchStop, match="ambiguous_target"):
            run(Answers(), labels)


@pytest.mark.parametrize("change", ["same", "moved", "reordered", "denied", "wrong"])
def test_column_shortlist_rechecks_each_real_label_after_returning_to_the_menu(change):
    labels = {"Journal": "p13", "Data": "p56", "History": "p4"}
    seen = []
    invalid = {"link": "not listed"}
    model = Answers(invalid, invalid, {"choices": [1, 2]})
    log = RunLog(lambda: False)

    def go(url, landing):
        seen.append(url)
        if url == "p13":
            if change == "moved":
                labels["Data"] = "moved"
            if change == "reordered":
                labels.update({"Alternative": "p15"})
                labels["Journal"] = labels.pop("Journal")
            if change == "denied":
                raise ResearchStop("source_access_denied", "needs_user_takeover")

    def run():
        return directory_path(
            "root",
            "Sector",
            ResearchPlanner(model, "unit"),
            log,
            observe=lambda p: (
                dict(labels) if p == "root" else {"More": "another"} if p == "p13" else {}
            ),
            visit=go,
            menu=lambda p: [],
            expand=lambda *a: pytest.fail(),
            leave=lambda p: None,
            title=lambda: "Titles",
            columns=("Sector",),
            table_here=lambda p: p == "p56" and change != "wrong",
        )

    if change in ("moved", "denied"):
        with pytest.raises(
            ResearchStop, match="page_changed" if change == "moved" else "source_access_denied"
        ):
            run()
        assert seen == (["p13", "root"] if change == "moved" else ["p13"])
    elif change == "wrong":
        model.answers.append({"visit": False})
        with pytest.raises(ResearchStop, match="no_grounded_action"):
            run()
        assert seen == ["p13", "root", "p56", "root"]
    else:
        route = run()
        assert [(hop.label, hop.target) for hop in route] == [("Data", "p56")]
        assert seen == ["p13", "root", "p56"]
    assert "another" not in str(model.messages) and all(
        s not in str(model.messages) for s in labels.values()
    )


@pytest.mark.parametrize("stop", [False, True])
def test_unresolved_child_groups_do_not_close_an_unexamined_sibling_or_retry_a_stop(stop):
    names = {f"Overview {n}": f"sub-{n}" for n in range(52)}
    log = RunLog(lambda: False)
    visits = []
    model = Answers(
        {"link": "Groups"},
        {"categories": []},
        *([{"stop": True}] if stop else [{"links": ["invented"]}] * 9 + [{"visit": True}]),
    )

    def run():
        return directory_path(
            "home",
            "Sector",
            ResearchPlanner(model, "unit"),
            log,
            observe=lambda p: {"Groups": "index", "Topics": "target"} if p == "home" else names,
            visit=lambda url, landing: visits.append(url),
            menu=lambda p: [],
            expand=lambda *a: pytest.fail(),
            leave=lambda p: None,
            title=lambda: "Titles",
            columns=("Sector",),
            table_here=lambda p: p == "target",
        )

    if stop:
        with pytest.raises(ResearchStop, match="no_grounded_action"):
            run()
        assert visits == ["index"]
    else:
        assert run()[0].target == "target" and visits == ["index", "home", "target"]
        assert any(e["action"] == "directory_branch_unresolved" for e in log.events)
    assert not model.answers


def test_open_section_is_context_only_and_cannot_add_a_child_link():
    bad = {"link": "https://outside.invalid"}

    def selection(model):
        return ResearchPlanner(model, "unit").directory_link(
            "Office", ["Charts", "Data"], RunLog(lambda: False), can_back=True, parent="Places"
        )

    model = Answers(bad, bad, {"id": 2})
    assert selection(model) == "Data"
    assert json.loads(model.messages[0]) == {
        "section": "Places",
        "column": "Office",
        "titles": ["Charts", "Data"],
    }
    assert json.loads(model.messages[-1])["titles"] == {"1": "Charts", "2": "Data"}
    assert "outside" not in str(model.messages)
    for i in range(3):
        router = Answers(*([bad] * i), {"back": True})
        assert selection(router) == "" and len(router.messages) == i + 1
        with pytest.raises(ResearchStop, match="no_grounded_action"):
            selection(Answers(*([bad] * i), {"stop": True}))
    for row in (
        {"id": 1, "back": True},
        {"id": False},
        {"id": 3},
        {"id": "1"},
        {"link": "Places"},
        {"link": "Data"},
    ):
        with pytest.raises(ResearchStop, match="invalid_model_plan"):
            selection(Answers(bad, bad, row))


def test_one_live_option_still_requires_a_valid_model_choice():
    log = RunLog(lambda: False)
    model = Answers({"link": "agriculture"}, {"link": "数据分类"})
    result = ResearchPlanner(model, "unit").directory_link(
        "列标题", ["数据分类"], log, can_back=False
    )
    assert result == "数据分类" and log.model_calls == 2
    first, last = map(json.loads, model.messages)
    assert first == {"target": "列标题", "links": ["数据分类"]}
    assert last["visible_label"] == "数据分类" and last["target"] == "列标题"
    assert "agriculture" not in str(last)
    model = Answers({"link": "bad"}, {"stop": True})
    with pytest.raises(ResearchStop, match="no_grounded_action"):
        ResearchPlanner(model, "unit").directory_link("heading", ["only"], log, can_back=False)


def test_last_menu_attempt_selects_only_a_live_id_and_never_replays_an_invented_address():
    def pick(model):
        return ResearchPlanner(model, "unit").directory_link(
            "Data columns tracks and distance",
            ["Facts", "Views"],
            RunLog(lambda: False),
            can_back=False,
            primary="tracks",
            columns=("tracks", "distance"),
        )

    unknown = {"link": "https://outside.invalid/"}
    model = Answers(unknown, {"link": "tracks"}, {"id": 1})
    assert pick(model) == "Facts"
    assert len(model.messages) == 3
    assert json.loads(model.messages[2]) == {
        "subject": "tracks",
        "measure": "distance",
        "sections": {"1": "Facts", "2": "Views"},
    }
    for bad in (True, 0, -1, 3, 1.0, "1", [1]):
        with pytest.raises(ResearchStop, match="invalid_model_plan"):
            pick(Answers(unknown, unknown, {"id": bad}))
    for bad_reply in ({"id": 1, "url": "/"}, {"link": "Facts"}):
        with pytest.raises(ResearchStop, match="invalid_model_plan"):
            pick(Answers(unknown, unknown, bad_reply))
    for n in range(3):
        model = Answers(*([unknown] * n), {"stop": True})
        with pytest.raises(ResearchStop, match="no_grounded_action"):
            pick(model)
        assert len(model.messages) == n + 1


def test_boolean_choice_only_authorizes_one_eligible_entry_at_the_root():
    def choose(model, names=None, back=False):
        return ResearchPlanner(model, "unit").directory_link(
            "heading", names or ["only"], RunLog(lambda: False), can_back=back
        )

    assert choose(Answers({"visit": True})) == "only"
    with pytest.raises(ResearchStop, match="no_grounded_action"):
        choose(Answers({"visit": False}))
    for invalid in ({"visit": 1}, {"visit": "yes"}, {"visit": True, "href": "/other"}):
        with pytest.raises(ResearchStop, match="invalid_model_plan"):
            choose(Answers(*([invalid] * 3)))
    with pytest.raises(ResearchStop, match="invalid_model_plan"):
        choose(Answers(*([{"visit": True}] * 3)), ["one", "two"])
    with pytest.raises(ResearchStop, match="invalid_model_plan"):
        choose(Answers(*([{"visit": True}] * 3)), back=True)


def test_bad_optional_classification_is_discarded_before_group_comparison():
    menu = {f"Page {k}": f"p{k}" for k in range(61)}
    log = RunLog(lambda: False)
    model = Answers("junk", "junk", "junk", {"links": []}, {"links": []}, {"links": ["Page 56"]})
    saved = _search(model, log, menu, [])
    assert saved[-1].target == "p56"
    assert [e["action"] for e in log.events].count("directory_topics_unresolved") == 1
    assert len(model.messages) == 6 and "junk" not in model.messages[3]


def _articles(model, log, visits, *, mixed=False):
    headlines = {f"Why the community is celebrating this winter {i}": f"news{i}" for i in range(12)}
    headlines.update({"How tall are our mountains?": "hills", "An atlas of mountain paths": "walk"})
    if mixed:
        headlines.update({f"Regulations on mountain {i}": f"policy{i}" for i in range(3)})
    pages = {"home": headlines, "walk": {"Details": "target", "Advertisements": "misc"}}
    return directory_path(
        "home",
        "Altitude",
        ResearchPlanner(model, "unit"),
        log,
        observe=lambda url: pages.get(url, {}),
        visit=lambda url, landing: visits.append(url),
        menu=lambda url: [],
        expand=lambda *a: pytest.fail("no disclosures"),
        leave=lambda p: None,
        title=lambda: "Journal",
        columns=("Altitude", "Location"),
        joint=True,
        table_here=lambda url: url == "target",
    )


def test_article_noun_only_narrows_live_titles_and_both_fields_follow_the_choice():
    visits: list[str] = []
    log = RunLog(lambda: False)
    model = Answers(
        {"categories": ["Mountain"]}, {"link": "An atlas of mountain paths"}, {"link": "Details"}
    )
    result = _articles(model, log, visits)
    assert visits == ["walk", "target"] and result[-1].label == "Details"
    headings = ["Altitude", "Location"]
    terms, first, second = map(json.loads, model.messages)
    assert terms == {"headings": headings}
    assert first == {
        "columns": headings,
        "titles": ["How tall are our mountains?", "An atlas of mountain paths"],
    }
    assert second == {"columns": headings, "titles": ["Details", "Advertisements"]}
    assert log.model_calls == 3


@pytest.mark.parametrize(
    "hint",
    [
        {"categories": ["Mountain", "http://outside.invalid/"]},
        {"categories": [17]},
        {"categories": ["Mountain"], "link": "Details"},
        {"categories": ["Other"]},
        {"categories": []},
        {"categories": ["Mountain"]},
    ],
)
def test_bad_or_broad_terms_preserve_full_directory_and_stop(hint):
    visits: list[str] = []
    model = Answers(hint, {"stop": True})
    with pytest.raises(ResearchStop, match="no_grounded_action"):
        _articles(model, RunLog(lambda: False), visits, mixed=hint == {"categories": ["Mountain"]})
    assert not visits and len(json.loads(model.messages[1])["links"]) >= 14
    assert "outside" not in str(model.messages)


def test_rejected_article_and_excluded_title_never_create_an_action():
    visits: list[str] = []
    cases: list[list[dict[str, object]]] = [
        [{"stop": True}],
        [{"categories": ["Mountain"]}, {"stop": True}],
    ]
    for hints in cases:
        with pytest.raises(ResearchStop, match="no_grounded_action"):
            _articles(Answers(*hints), RunLog(lambda: False), visits)
        assert not visits
    invalid = {"link": "Why the community is celebrating this winter 2"}
    model = Answers({"categories": ["Mountain"]}, invalid, invalid, {"id": 3})
    with pytest.raises(ResearchStop, match="invalid_model_plan"):
        _articles(model, RunLog(lambda: False), visits)
    assert not visits and len(model.messages) == 4


def test_bad_joint_entry_preserves_both_headings_when_rephrased():
    model = Answers({"link": "Unknown"}, {"link": "Study guide"})
    result = ResearchPlanner(model, "unit").directory_link(
        "Data columns Size and Moon",
        ["About", "Study guide"],
        RunLog(lambda: False),
        can_back=False,
        primary="Size",
        columns=("Size", "Moon"),
    )
    assert result == "Study guide"
    assert json.loads(model.messages[1]) == {
        "columns": ["Size", "Moon"],
        "titles": ["About", "Study guide"],
    }


@pytest.mark.parametrize("visit", [True, False])
def test_short_article_cue_retains_parent_but_never_forces_a_visit(visit):
    model = Answers({"visit": visit})
    page = ResearchPlanner(model, "unit").directory_link(
        "Data columns Altitude and Location",
        ["Altitude glossary"],
        RunLog(lambda: False),
        columns=("Altitude", "Location"),
        can_back=True,
        reading=True,
        parent="Mountain paths",
    )
    assert page == ("Altitude glossary" if visit else "")
    assert list(map(json.loads, model.messages)) == [
        {
            "section": "Mountain paths",
            "columns": ["Altitude", "Location"],
            "links": ["Altitude glossary"],
        }
    ]
