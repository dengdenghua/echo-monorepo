"""One task, three competing instrument specifications, no known entry page."""

from __future__ import annotations

from dataclasses import replace

import pytest

from runtime.execution.misc.shortlist_intent import Shortlist
from runtime.execution.misc.spoken_recommendation import direct_question
from runtime.execution.suckers import research_shortlist as rs
from runtime.execution.suckers import shortlist_optics as optics
from runtime.execution.suckers.browser_research_metrics import MetricSearch
from runtime.execution.suckers.research_contract import (
    ResearchStop,
    RunLog,
    table_row,
    validate_findings,
)
from runtime.execution.suckers.shortlist_evidence import annotate, describe_notes, ranking
from runtime.sensing.gateway._research_answer import _summary, collection_request

URL = "https://example.test/instruments/"
WISH = "I want to collect more light"
HEADINGS = ["Telescope", "Weight", "Aperture", "Focal length", "Price"]


def decision(label="Aperture", *, verify=None, proposal="Aperture", available=None, high=True):
    ask = Shortlist(WISH, "telescopes", 3)
    catalog = available or HEADINGS

    class Planner:
        def _ask(self, prompt, data, check, log, **_):
            if "entity" in data:
                assert data == {"entity": "telescopes", "purpose": WISH}
                return check({"measure": proposal, "order": "highest"})
            if "字段" in data:
                assert set(data) == {"对象", "目标", "字段"}
                assert set(data["字段"]) == set(catalog[1:])
                return check({"column": label, "sort": "max" if high else "min"})
            assert set(data) == {"对象", "用途", "选项"}
            assert set(data["选项"]) == set(catalog[1:])
            return check({"field": verify or label})

    planner = Planner()
    log = RunLog(lambda: False)
    metric = rs.propose(ask, planner, log)
    search = MetricSearch(metric, frozenset({"telescope"}), frozenset({"aperture"}))
    result = rs.choose_shortlist(ask, search, [{"columns": catalog}], "", planner, log)
    assert result and rs.check_shortlist(result, ask) == metric
    return result


def table(column="Aperture", unit=" mm"):
    return [
        table_row(
            "Telescope",
            ["Telescope", "Weight", column, "Focal length", "Price"],
            [f"Sky {i}", f"{i + 1} kg", str(v) + unit, f"{(i + 1) * 20} mm", "70"],
            URL,
        )
        for i, v in enumerate([130, 115, 200, 145, 1000])
    ]


def test_light_collection_is_a_scoped_proxy_not_a_global_diameter():
    from runtime.execution.misc.metric_units import physical_axis

    assert physical_axis("Aperture") == ""
    assert optics.goal(WISH, "binoculars") == ("collecting", "highest")
    assert optics.goal("希望聚光能力更强", "双筒望远镜") == ("collecting", "highest")
    for purpose in (
        "I want to carry less weight",
        "I want a brighter image",
        "I do not want to gather more light",
        "我不想收集更多光线",
        "我想焦距更短同时聚光能力更强",
    ):
        assert optics.goal(purpose, "telescopes") is None
    for other in ("lenses", "cameras", "flashlights", "太阳能电池", "镜头"):
        assert optics.goal(WISH, other) is None
    assert optics.goal("我想要更短的焦距", "望远镜") == ("focal_length", "lowest")
    assert optics.goal("We want a longer focal length", "spotting scopes") == (
        "focal_length",
        "highest",
    )
    for wrong in (
        "Aperture (f/)",
        "Secondary mirror diameter",
        "Exit pupil",
        "Focal length",
        "Aperture (mm²)",
        "Aperture (MM)",
        "口径变化",
    ):
        assert not optics.accepts("collecting", wrong)
    for wrong in ("Lens length", "Aperture", "Equivalent focal length", "焦比", "焦距 (mm²)"):
        assert not optics.accepts("focal_length", wrong)


def test_the_host_cannot_choose_the_field_or_direction_for_the_model():
    with pytest.raises(ValueError, match="choose_a_matching"):
        decision(proposal="Focal length")
    with pytest.raises(ResearchStop, match="shortlist_criterion_unclear"):
        decision("Weight")
    with pytest.raises(ResearchStop, match="shortlist_criterion_unclear"):
        decision(verify="Focal length")
    with pytest.raises(ResearchStop, match="shortlist_criterion_unclear"):
        decision(high=False)
    with pytest.raises(ResearchStop, match="shortlist_criterion_unclear"):
        decision(available=[*HEADINGS, "Objective diameter (mm)"])


@pytest.mark.parametrize(
    ("heading", "symbol"),
    [("Aperture", " mm"), ("Objective diameter (mm)", ""), ("口径（毫米）", "毫米")],
)
def test_positive_lengths_survive_row_proof_and_receipt_review(heading, symbol):
    plan = decision(label=heading, available=[*HEADINGS[:2], heading, *HEADINGS[3:]])
    rows = table(heading, symbol)
    sealed = annotate(plan, rows, "")
    ordered, _, _ = ranking(sealed, rows)
    picked = ordered[:3]
    assert picked == [rows[4], rows[2], rows[3]]
    assert validate_findings(sealed, picked)
    assert "标称口径" in describe_notes(sealed)
    assert "transmission" in _summary(picked, sealed, False, review=True)
    with pytest.raises(ResearchStop):
        validate_findings(replace(sealed, order="lowest"), picked)
    with pytest.raises(ResearchStop):
        validate_findings(replace(sealed, rank_column="Focal length"), picked)
    with pytest.raises(ResearchStop):
        annotate(plan, table(heading, " cm" if symbol == "毫米" else " kg"), "")


@pytest.mark.parametrize(
    "bad",
    ["0 mm", "130 cm", "130", "f/8", "130 kg", "130 mm²", "-3 mm", "1/2 in", "130–135 mm", "N/A"],
)
def test_one_unranked_row_cannot_misstate_the_physical_scale(bad):
    plan = decision()
    rows = table()
    rows[1] = table_row("Telescope", HEADINGS, ["Sky 1", "2 kg", bad, "40 mm", "70"], URL)
    with pytest.raises(ResearchStop):
        annotate(plan, rows, "")


def test_eight_requests_share_a_site_and_only_the_objective_changes():
    from runtime.evals._computer_metric_cases import _HOME
    from runtime.evals._computer_pick_cases import instrument_cases

    for seed in (160759, 2649411):
        cases = instrument_cases(seed)
        assert len(cases) == 16
        winners = {}
        for good, bad in zip(cases[::2], cases[1::2], strict=True):
            q = direct_question(good.goal)
            assert (
                q
                and q.site
                and collection_request(_HOME + " " + good.goal, {})
                == ("browser_research", good.goal)
            )
            b = q.bind(
                {
                    "entity": "telescopes" if good.goal.isascii() else "望远镜",
                    "evidence": good.purpose,
                }
            )
            assert b.bounds == good.rules
            assert (
                not good.reject
                and bad.reject
                and good.goal == bad.goal
                and good.target == bad.target
            )
            assert good.pages == cases[0].pages != bad.pages and good.answer == bad.answer
            assert good.pages[_HOME] == bad.pages[_HOME] != good.retargeted
            assert good.pages[good.target] != good.drift
            group = tuple(dict(row)["Telescope"] for row in good.answer)
            key = good.metric, good.descending
            assert winners.setdefault(key, group) == group
        assert len(winners) == 4 and len(set().union(*winners.values())) == 12


def test_specification_case_repair_never_normalizes_a_unit_or_a_qualifier():
    ask = Shortlist("I want a shorter focal length", "telescopes", 3)
    assert optics.printed(ask, "focal length", ["Focal length", "Weight"]) == "Focal length"
    assert not optics.printed(ask, "focal length", ["Focal length", "FOCAL LENGTH"])
    assert not optics.printed(ask, "focal length (mm)", ["Focal length (MM)"])
    assert not optics.printed(ask, "focal length", ["Equivalent focal length"])
    assert not optics.printed(ask, "aperture", ["Aperture"])
    assert not optics.printed(Shortlist("I want a shorter trip", "routes", 3), "time", ["Time"])
