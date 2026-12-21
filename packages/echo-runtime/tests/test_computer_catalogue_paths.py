"""Checks for grounded model decisions about large catalogues and article archives."""

from __future__ import annotations

import json

import pytest

from runtime.execution.suckers.browser_research_directory import DirectoryMenu, directory_path
from runtime.execution.suckers.browser_research_model import ResearchPlanner
from runtime.execution.suckers.research_contract import ResearchStop, RunLog
from tests.test_computer_joint_lookup import SITE, grid
from tests.test_computer_paged_tables import _PICK
from tests.test_computer_research import _URL, Answers, service
from tests.test_computer_research import pages as pages


def _path(model, pages, fields, visits, *, success="end", saved=(), disclosures=()):
    return directory_path(
        "root",
        fields[0],
        ResearchPlanner(model, "test", ""),
        RunLog(lambda: False),
        observe=pages if callable(pages) else lambda page: pages[page],
        visit=lambda dest, final: visits.append(dest),
        menu=lambda page: (
            disclosures.get(page, [])
            if isinstance(disclosures, dict)
            else list(disclosures)
            if page == "root"
            else []
        ),
        expand=lambda *args: pytest.fail("no hidden menu should be touched"),
        leave=lambda *args: None,
        title=lambda: "Reference materials",
        columns=fields,
        joint=True,
        table_here=lambda page: page == success,
        saved=saved,
    )


def _extras(n=57):
    return {f"Display {i}": str(i) for i in range(n)}


def test_alias_does_not_hide_a_verified_heading_in_a_live_catalogue(pages):
    html, visits = pages
    html[_URL] = "".join(
        f'<h2><a href="{s}">{s}</a></h2><a href="{s}">See the entire {s} collection →</a>'
        for s in ("History", "Geography", "Equipment")
    ) + "".join(f'<a href="entry{i}">Entry {i}</a> ' for i in range(56))
    html[_URL + "Geography"] = grid()
    model = Answers({"link": "Geography"}, {"table": 1}, _PICK)
    result = service(model).run(_URL, SITE)
    assert result["ok"] and not model.answers, result
    assert visits == [_URL, _URL + "Geography"]
    assert json.loads(model.messages[0])["links"] == ["History", "Geography", "Equipment"]
    assert next(e for e in result["events"] if e["action"] == "directory_link")["card_evidence"]


def _catalogue():
    names = {"History": "past", "Geography": "end", "Equipment": "gear"}
    aliases = {f"Explore our {s} collection": url for s, url in names.items()}
    return DirectoryMenu({**_extras(), **aliases, **names}, {}, {s: "proof" for s in names})


@pytest.mark.parametrize("failure", ["renamed", "moved", "evidence", "missing", "ambiguous"])
def test_heading_alias_survives_neither_rebinding_nor_new_evidence(failure):
    visits = []
    fields = ("Sample", "Weight")
    menu = _catalogue()
    model = Answers({"link": "Geography"})
    path = _path(model, {"root": menu}, fields, visits, disclosures=["News", "Languages"])
    assert visits == ["end"] and path[0].card_sha256 == "proof"
    assert "Explore" not in model.messages[0]
    if failure == "renamed":
        menu.links["Other"] = menu.links.pop("Geography")
    elif failure == "moved":
        menu.links["Geography"] = "elsewhere"
    elif failure == "evidence":
        menu.indexes["Geography"] = "new"
    elif failure == "missing":
        del menu.indexes["Geography"]
    else:
        menu.links["GEOGRAPHY"] = "other"
    reason = "ambiguous_target" if failure == "ambiguous" else "checkpoint_source_changed"
    with pytest.raises(ResearchStop, match=reason):
        _path(Answers(), {"root": menu}, fields, visits, saved=path)
    assert visits == ["end"]


def test_covered_headings_do_not_outrank_a_unique_column_in_a_visible_teaser():
    menu = _catalogue()
    menu.links["Measurements for all regions"] = "end"
    visits = []
    path = _path(Answers({"visit": True}), {"root": menu}, ("Measurements", "Depth"), visits)
    assert path[0].label == "Measurements for all regions"
    assert visits == ["end"] and not path[0].card_sha256


def _shopping():
    families = {"Coatings", "Gauges", "Boxes", "Lenses", "Magnets", "Cables", "Mounts"}
    return {
        **{f"{s} 12 products": s for s in sorted(families)},
        "New 55 products": "promotions",
        "Accessories 0 products": "empty",
        **_extras(),
    }


def test_counted_catalogue_delegates_choice_and_preserves_both_visible_labels():
    visits = []
    home = _shopping()
    product = {"Lens cross reference": "end", **{f"Title {i}": f"t{i}" for i in range(12)}}
    model = Answers({"subject": "Optics", "section": "Lenses"}, {"visit": True})
    path = _path(model, {"root": home, "Lenses": product}, ("SKU", "Ref / ID"), visits)
    assert [x.label for x in path] == ["Lenses 12 products", "Lens cross reference"]
    assert visits == ["Lenses", "end"] and not model.answers
    assert json.loads(model.messages[0]) == {
        "categories": ["Boxes", "Cables", "Coatings", "Gauges", "Lenses", "Magnets", "Mounts"],
        "headings": ["SKU", "Ref / ID"],
    }
    assert json.loads(model.messages[1])["links"] == ["Lens cross reference"]
    assert not any("http" in s or "promotions" in s or "Optics" in s for s in model.messages)


@pytest.mark.parametrize(
    "answer",
    [
        {"stop": True},
        {"subject": "Optics", "section": "New"},
        {"subject": "Optics", "section": "https://example.com/"},
        {"subject": "Optics", "section": "Mounts", "visit": True},
        {"number": True},
        {"number": 0},
        {"number": 8},
    ],
)
def test_family_ballot_rejects_unlisted_answers_or_extra_commands(answer):
    visits = []
    model = Answers(answer, answer, answer)
    reason = "no_grounded_action" if "stop" in answer else "invalid_model_plan"
    with pytest.raises(ResearchStop, match=reason):
        _path(model, {"root": _shopping()}, ("SKU", "Ref / ID"), visits)
    assert not visits
    assert len(model.messages) == (1 if "stop" in answer else 3)


def test_counted_section_must_still_match_on_a_second_observation():
    visits = []
    original = _shopping()
    two = iter((original, {**original, "Lenses 12 products": "wrong"}))
    model = Answers({}, {}, {"number": 5})
    with pytest.raises(ResearchStop, match="page_changed"):
        _path(model, lambda _: next(two), ("SKU", "Ref / ID"), visits)
    assert not visits
    assert json.loads(model.messages[-1])["categories"]["5"] == "Lenses"


@pytest.mark.parametrize(
    "invalid",
    [
        "Lenses",
        "LENSES 14 products",
        "Lenses 4 items",
        "Random 20 calculators",
        "Gauges 999 products",
    ],
)
def test_conflicting_category_prefixes_or_units_disable_abbreviation(invalid):
    from runtime.execution.suckers.browser_research_catalogue import counted_sections

    home = {**_shopping(), invalid: "other"}
    assert not counted_sections(("SKU", "Ref / ID"), list(home), home)


def _locale():
    return {**{f"Édition {i}": str(i) for i in range(12)}, "EN": "https://docs.test/en/"}


@pytest.mark.parametrize("visit", [False, True])
def test_english_edition_needs_a_vote_followed_by_a_separate_collection_vote(visit):
    visits = []
    model = Answers({"visit": visit}, {"visit": True})
    english = "https://docs.test/en/"
    child = {**_extras(), "Atlas All 352 flight codes and their region.": "end"}
    paths = {"root": _locale(), english: child}
    menus = {page: ["Accessories", "Cameras", "More"] for page in paths}
    if visit:
        path = _path(model, paths, ("Area", "Abbreviation"), visits, disclosures=menus)
        assert [s.label for s in path] == ["EN", "Atlas All 352 flight codes and their region."]
        assert visits == [english, "end"]
        assert len(model.messages) == 2
    else:
        with pytest.raises(ResearchStop, match="no_grounded_action"):
            _path(model, paths, ("Area", "Abbreviation"), visits, disclosures=menus)
        assert not visits and len(model.messages) == 1
    assert json.loads(model.messages[0])["title"] == "EN" and "://" not in model.messages[0]


@pytest.mark.parametrize("bad", ["/en/?set=1", "/setLanguage/en/", "/en/#dialog", "/en/save"])
def test_edition_suggestion_does_not_change_a_setting(bad):
    from runtime.execution.suckers.browser_research_catalogue import english_index

    links = {**_locale(), "EN": "https://docs.test" + bad}
    assert not english_index(("Weight", "Height"), list(links), links)


def _magazine():
    url = "https://docs.test/aviation/"
    return {
        **{f"Title {i} about the latest regional fares": url + f"reports/{i}" for i in range(8)},
        "Next →": url + "page/2/",
        "18": url + "page/18/",
    }


def test_archive_requires_independent_votes_for_the_jump_and_topic():
    url = "https://docs.test/aviation/"
    visits = []
    model = Answers({"link": "Archives"}, {"page": 18}, {"visit": True})
    topic = "Passenger planes by fuel and engine design"
    paths = {
        "root": {"Archives": url, "Shop": "unused"},
        url: _magazine(),
        url + "page/18/": {
            topic: "end",
            "Fuel glossary": "glossary",
            "Airports by size": "airports",
        },
    }
    path = _path(model, paths, ("Engine", "Fuel weight (kg)"), visits)
    assert visits == [url, url + "page/18/", "end"]
    assert [s.label for s in path] == ["Archives", "18", topic]
    assert json.loads(model.messages[1])["available"] == [18]
    assert json.loads(model.messages[1])["catalogue"] == "Archives"
    assert json.loads(model.messages[2])["links"] == [topic]
    assert all("https" not in m for m in model.messages)


@pytest.mark.parametrize(
    "bad",
    [
        {"18": "https://docs.test/aviation/seat/18/"},
        {"18": "https://docs.test/flights/page/18/"},
        {"18": "https://docs.test/aviation/page/18/?track=1"},
        {"18": "https://other.test/aviation/page/18/"},
        {"18": "https://docs.test/aviation/page/19/"},
        {"9": "https://docs.test/aviation/page/9/"},
        {"Next →": "https://docs.test/aviation/page/3/"},
        {"Read about an engine blueprint": "somewhere"},
    ],
)
def test_unrelated_numbers_and_relevant_articles_are_never_pagers(bad):
    from runtime.execution.suckers.browser_research_catalogue import archive_jump

    labels = {**_magazine(), **bad}
    assert not archive_jump("https://docs.test/aviation/", ("Engine", "Fuel"), list(labels), labels)


def test_subject_overlap_is_only_a_unique_suggestion():
    from runtime.execution.suckers.browser_research_catalogue import subject_title

    one = "Seasonal heating fuel price"
    two = "Seasonal heating fuel origin"
    assert not subject_title(("Heating", "Fuel weight"), [one, two])
    assert not subject_title(("Heating", "Heating fuel"), [one])
    assert not subject_title(("Heating", "Pricing"), [one])
    assert not subject_title(("Heat", "Price"), [one])
    assert subject_title(("Heating", "Fuel weight"), [one]) == one


@pytest.mark.parametrize("choice", ["Documentation", "Updates"])
def test_resolved_disclosure_preserves_its_own_visible_ballot(pages, choice):
    html, visits = pages
    html[_URL] = (
        "<title>Reference library</title>"
        + "".join(f'<a href="part{i}">Unrelated part {i}</a> ' for i in range(55))
        + '<details><summary>Resources</summary><a href="Updates">Updates</a>'
        + ' <a href="Documentation">Documentation</a></details>'
        + '<details><summary>Events</summary><a href="elsewhere">Else</a></details>'
    )
    html[_URL + choice] = grid()
    model = Answers({"section": "Resources"}, {"link": choice}, {"table": 1}, _PICK)
    result = service(model).run(_URL, SITE)
    assert result["ok"] and visits == [_URL, _URL + choice], result
    assert len(model.messages) == 4
    assert set(json.loads(model.messages[1])["links"]) == {"Documentation", "Updates"}
    assert "Unrelated part" not in model.messages[1]


@pytest.mark.parametrize("mutation", ["missing", "changed", "alias", "another_title", "many"])
def test_shuffled_controls_and_replaced_links_cannot_be_a_disclosure(mutation):
    from runtime.execution.suckers.browser_research_catalogue import newly_visible

    old = _extras()
    new = {**old, "Documentation": "docs", "Updates": "news"}
    assert newly_visible(old, list(new), new) == ["Documentation", "Updates"]
    if mutation == "missing":
        del new["Display 3"]
    elif mutation == "changed":
        new["Display 1"] = "replaced"
    elif mutation == "alias":
        new["Documentation"] = "4"
    elif mutation == "another_title":
        new["Other"] = "docs"
    else:
        new.update(_extras(80))
    assert not newly_visible(old, list(new), new)
    assert not newly_visible(old, list(reversed(old)), old)


@pytest.mark.parametrize("kind", ["language", "archive"])
def test_stop_cannot_be_reinterpreted_as_a_request_to_try_again(kind):
    model = Answers({"stop": True}, {"visit": True})
    planner = ResearchPlanner(model, "test")
    log = RunLog(lambda: False)
    fields = ("Region", "Depth")
    with pytest.raises(ResearchStop, match="no_grounded_action"):
        if kind == "archive":
            planner.archive_page(fields, "7", ["Regional statistics"], log, catalogue="Topics")
        else:
            planner.reference_language("English", log, menu=False, columns=fields)
    assert log.model_calls == 1 and model.answers == [{"visit": True}]


def test_a_wider_counted_catalogue_is_not_reduced_to_a_few_header_links():
    links = _shopping()
    nav = {f"Menu {i}": f"page{i}" for i in range(3)}
    menu = DirectoryMenu({**links, **nav}, {}, dict.fromkeys(nav, "proof"))
    visits = []
    model = Answers({"subject": "Photography", "section": "Lenses"})
    path = _path(model, {"root": menu}, ("Stock", "Code"), visits, success="Lenses")
    assert visits == ["Lenses"] and path[0].label == "Lenses 12 products"
    assert "Menu" not in model.messages[0]


def test_reference_disclosure_proposal_requires_one_visible_clear_option():
    from runtime.execution.suckers.browser_research_catalogue import reference_menu

    fields = ("Part number", "Equivalent")
    names = ["Installation Guides", "New parts"]
    assert reference_menu(fields, list(_extras()), names) == names[:1]
    assert not reference_menu(fields, list(_extras()), names + ["Technical reference"])
    assert not reference_menu(fields, list(_extras(5)), names)
    assert not reference_menu(("Name", "Weight"), list(_extras()), names)
    assert not reference_menu(fields, ["Product"] * 50, names)


@pytest.mark.parametrize("bad", [True, -1, 1, "7", 8, 7.0, None])
def test_pager_cannot_invent_pages_or_coerce_types(bad):
    planner = ResearchPlanner(Answers(*[{"page": bad}] * 3), "test")
    with pytest.raises(ResearchStop, match="invalid_model_plan"):
        planner.archive_page(
            ("Corner", "Depth"),
            "7",
            ["Popular articles"],
            RunLog(lambda: False),
            catalogue="Topics",
        )


def test_declining_a_pager_has_no_alternate_attempt():
    planner = ResearchPlanner(Answers({"page": 0}, {"page": 7}), "test")
    log = RunLog(lambda: False)
    assert not planner.archive_page(("Name", "Depth"), "7", [], log, catalogue="Topics")
    assert log.model_calls == 1


def test_inferred_title_must_point_back_to_a_complete_visible_group():
    labels = {
        name: str(i) + "section"
        for i, name in enumerate(("Tides", "Fishing", "Ships", "Ports", "Rail", "Weather"))
    }
    aliases = {"See all " + k: v for k, v in labels.items()}
    menu = DirectoryMenu({**_extras(), **labels, **aliases}, {}, dict.fromkeys(labels, "verified"))
    visits = []
    model = Answers({"title": "List of harbours", "section": "Ports"})
    path = _path(model, {"root": menu}, ("Harbour", "Depth"), visits, success=labels["Ports"])
    assert path[0].card_sha256 == "verified" and visits == [labels["Ports"]]
    assert not any("See all" in s for s in model.messages)


def test_qualified_plural_deep_in_a_directory_remains_only_a_candidate():
    from runtime.execution.suckers.browser_research_catalogue import dense_plural

    fields = ("Rank", "Faculty")
    labels = [*_extras(), "Most popular faculties"]
    assert dense_plural(fields, labels) == labels[-1]
    assert not dense_plural(("Rank", "Fact"), labels)
    assert not dense_plural(("Rank", "Status"), labels + ["Active statuss"])
    assert not dense_plural(("Rank", "Faculty"), labels + ["Faculty information"])
    assert not dense_plural(("Faculty", "Campus"), labels)
    assert not dense_plural(fields, ["Popular faculties"])


@pytest.mark.parametrize("vote", [True, False])
def test_visible_topic_does_not_need_an_unrelated_drawer(vote):
    model = Answers({"link": "Universities"}, {"visit": vote}, {"link": "Bookshops"})
    paths = {
        "root": {"Universities": "college", "Bookshops": "stores"},
        "college": {**_extras(), "Most popular faculties": "end"},
    }
    visits = []
    fields = ("Rank", "Faculty")
    options = {"disclosures": {"college": ["Departments"]}}
    if vote:
        saved = _path(model, paths, fields, visits, **options)
        assert visits == ["college", "end"]
        assert all(not hop.sections for hop in saved)
        visits.clear()
        assert _path(Answers(), paths, fields, visits, saved=saved, **options) == saved
        # The caller freshly reads the landing after directory revalidation.
        assert visits == ["college"]
        paths["college"]["Most popular faculties"] = "renamed"
        with pytest.raises(ResearchStop, match="checkpoint_source_changed"):
            _path(Answers(), paths, fields, [], saved=saved, **options)
    else:
        saved = _path(model, paths, fields, visits, success="stores", **options)
        assert visits == ["college", "root", "stores"]
        assert [hop.label for hop in saved] == ["Bookshops"]
    assert len(model.messages) == (2 if vote else 3)


def _collection():
    labels = [f"Topic {i} Calculator" for i in range(56)]
    labels[31] = "Ocean Tide Calculator"
    labels[34] = "Wave Period Calculator"
    root = {"Marine 80 calculators": "shelf", "Sports": "elsewhere"}
    other = {s: "page" + str(i) for i, s in enumerate(labels)}
    return {"root": root, "shelf": other}


@pytest.mark.parametrize("changed", [True, False])
def test_only_explicitly_selected_neighbours_may_survive_a_return(changed):
    records = _collection()
    visits = []

    def see(page):
        links = records[page]
        if page == "shelf" and "page31" in visits and changed:
            return {**links, "Wave Period Calculator": "else"}
        return links

    model = Answers(
        {"link": "Marine 80 calculators"},
        {"titles": ["Ocean Tide Calculator", "Wave Period Calculator"]},
    )

    def run():
        return _path(model, see, ("Name and tide type", "Height (m)"), visits, success="page34")

    if changed:
        with pytest.raises(ResearchStop, match="page_changed"):
            run()
        assert visits == ["shelf", "page31", "shelf"]
    else:
        path = run()
        assert visits == ["shelf", "page31", "shelf", "page34"]
        assert [s.target for s in path] == ["shelf", "page34"]
    window = json.loads(model.messages[1])["calculators"]
    assert window[4] == "Ocean Tide Calculator" and len(window) == 9


@pytest.mark.parametrize("item", ["Ocean Tide Calculator", "Wrong", "https://docs.test/other", 3])
def test_invalid_neighbour_vote_discards_valid_prefix(item):
    records = _collection()
    visits = []
    model = Answers(
        {"link": "Marine 80 calculators"}, *[{"titles": ["Ocean Tide Calculator", item]}] * 3
    )
    with pytest.raises(ResearchStop, match="invalid_model_plan"):
        _path(model, records, ("Name and tide type", "Height (m)"), visits)
    assert visits == ["shelf"]
