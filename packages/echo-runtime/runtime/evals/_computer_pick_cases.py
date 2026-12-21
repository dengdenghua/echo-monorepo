"""Plain requests on blind, paired catalogues with two competing priorities.

The two goals for a catalogue receive byte-identical pages. Model prompts do
not contain these answer keys. Every positive also requires replay and two
separate refusals after changing an unselected row and a directory link.
"""

from __future__ import annotations

import random
from collections.abc import Sequence
from typing import Any

from runtime.execution.misc.spoken_recommendation import direct_question
from runtime.execution.suckers.browser_research_model import ResearchPlanner
from runtime.execution.suckers.browser_verified_task import _launch
from runtime.sensing.gateway._research_answer import collection_request

from ._computer_bound_cases import RouteCase, ScopeCase, evaluate
from ._computer_metric_cases import _HOME, _table

# Directory label, subject heading and two (user text, evidence, field, reverse) pairs.
_CATALOGUES = (
    (
        "背包",
        "Backpack",
        ("从这个网站帮我挑三款背着更轻便的背包。", "背着更轻便", "Weight (g)", False),
        (
            "在这个站里，希望能装下更多装备，请帮我选三款背包。",
            "希望能装下更多装备",
            "Capacity (L)",
            True,
        ),
    ),
    (
        "路线",
        "Route",
        ("请从这个站给我挑 3 条需要换车次数更少的路线。", "需要换车次数更少", "Transfers", False),
        (
            "在这个网站上，我想在路上花更少时间，帮我选三条路线。",
            "我想在路上花更少时间",
            "Travel time (min)",
            False,
        ),
    ),
    (
        "图书馆",
        "Library",
        ("在站内，想找藏书更丰富的地方，请挑三家图书馆。", "想找藏书更丰富的地方", "Books", True),
        (
            "从这个网站，想找座位更多的地方，麻烦帮我挑选 3 家图书馆。",
            "想找座位更多的地方",
            "Seats",
            True,
        ),
    ),
    (
        "手机",
        "Phone",
        ("请在这个网站上帮我挑三款存照片空间更大的手机。", "存照片空间更大", "Storage (GB)", True),
        (
            "从这个站，想尽量缩短充电时间，请帮我选三款手机。",
            "想尽量缩短充电时间",
            "Charging time (min)",
            False,
        ),
    ),
    (
        "headphones",
        "Headphones",
        (
            "From this site, pick three headphones with a longer battery life.",
            "a longer battery life",
            "Battery life (h)",
            True,
        ),
        (
            "On this website, I want something lighter to wear. Please shortlist three headphones.",
            "I want something lighter to wear",
            "Weight (g)",
            False,
        ),
    ),
    (
        "ferries",
        "Ferry",
        (
            "On this site, please pick out three ferries with space for more cars.",
            "space for more cars",
            "Vehicle capacity",
            True,
        ),
        (
            "From this website, I would like to take more passengers. Pick three ferries.",
            "I would like to take more passengers",
            "Passenger capacity",
            True,
        ),
    ),
    (
        "venues",
        "Venue",
        (
            "From this website, shortlist three venues with more parking spaces.",
            "more parking spaces",
            "Parking spaces",
            True,
        ),
        (
            "On this site, I want more spectators to attend. Could you pick three venues?",
            "I want more spectators to attend",
            "Seating capacity",
            True,
        ),
    ),
    (
        "projectors",
        "Projector",
        (
            "From this site, shortlist 3 projectors with less fan noise.",
            "less fan noise",
            "Noise (dB)",
            False,
        ),
        (
            "On this site, I want a brighter image. Can you pick three projectors?",
            "I want a brighter image",
            "Brightness (lumens)",
            True,
        ),
    ),
)


def _catalogue(seed: int, index: int, reject: bool) -> list[RouteCase]:
    noun, entity, a, b = _CATALOGUES[index]
    rng = random.Random(seed * 259 + index)
    # Opposing permutations make using the other column fail for both prompts.
    order = rng.sample(range(10), 10)
    order_b = order[5:] + order[:5]
    headings = [entity, a[2], b[2], "Group", "Score", "Code"]
    rng.shuffle(headings)
    names = rng.sample(range(100, 900), 10)
    docs = [rng.randrange(30, 900) for _ in range(10)]
    target, other, moved = [_HOME + f"section-{n}/" for n in rng.sample(range(100, 900), 3)]
    links = [
        f'<a href="{target}">{noun} specifications</a>',
        f'<a href="{other}">{noun} photos</a>',
        f'<a href="https://another.invalid/">{noun}</a>',
        '<a href="submit/">Submit</a>',
    ]
    rng.shuffle(links)
    menu = "<title>Catalogue</title><main><h1>Collections</h1>" + " ".join(links) + "</main>"
    retargeted = menu.replace(target, moved)
    invalid = "duplicate" if index % 2 else "mixed"
    if reject and invalid == "duplicate":
        names[order[4]] = names[order[3]]
    records = []
    for i in range(10):
        values = {
            entity: f"Group {names[i]}",
            "Score": str(docs[i]),
            "Group": f"Type {i}",
            "Code": str(300 + i),
        }
        for (_, _, field, highest), positions in ((a, order), (b, order_b)):
            rank = positions.index(i)
            value = 11 - rank if highest else rank + 1
            values[field] = str(value) + (
                "%" if reject and invalid == "mixed" and rank == 9 else ""
            )
        records.append([(key, values[key]) for key in headings])
    sheet = (
        "<title>Catalogue data</title><main><h1>Specifications</h1>"
        + _table(headings, records)
        + "</main>"
    )
    pages = {
        _HOME: menu,
        target: sheet,
        other: "<title>Landscape photos</title><main>Image credits</main>",
    }
    return [
        RouteCase(
            goal,
            pages,
            target,
            entity,
            field,
            high,
            invalid if reject else "paired",
            [records[i] for i in ranking[:3]],
            reject,
            purpose=purpose,
            drift=sheet.replace(f">Type {ranking[-1]}<", ">Corrected<", 1),
            parent=_HOME,
            retargeted=retargeted,
        )
        for (goal, purpose, field, high), ranking in ((a, order), (b, order_b))
    ]


def pick_cases(seed: int) -> list[RouteCase]:
    return [
        c
        for reject in (False, True)
        for i in range(len(_CATALOGUES))
        for c in _catalogue(seed, i, reject)
    ]


# Every pair below differs in whether the threshold itself qualifies.
# Construct answers by integer offsets, independent of runtime conversion,
# and give the boundary row the best value of the desired attribute.
_MEASURED = (
    (
        "Backpack",
        "容量",
        "Volume L",
        "40 升",
        40,
        "",
        True,
        "帮我挑三款背着更轻便的背包。",
        "背着更轻便",
        "Weight (g)",
        False,
    ),
    (
        "Phone",
        "厚度",
        "Thickness (mm)",
        "0.8 厘米",
        8,
        "",
        False,
        "请帮我挑三款存照片空间更大的手机。",
        "存照片空间更大",
        "Storage (GB)",
        True,
    ),
    (
        "Headphones",
        "weight",
        "Weight",
        "0.25 kg",
        250,
        " g",
        False,
        "Pick three headphones with a longer battery life.",
        "a longer battery life",
        "Battery life (h)",
        True,
    ),
    (
        "Projector",
        "width",
        "Width (cm)",
        "320 mm",
        32,
        " cm",
        False,
        "I want a brighter image. Can you pick three projectors?",
        "I want a brighter image",
        "Brightness (lumens)",
        True,
    ),
    (
        "Route",
        "长度",
        "Length",
        "1500 米",
        1500,
        " m",
        True,
        "给我挑 3 条需要换车次数更少的路线。",
        "需要换车次数更少",
        "Transfers",
        False,
    ),
    (
        "Projector",
        "mass",
        "Weight g",
        "1.25 kg",
        1250,
        "",
        False,
        "Shortlist 3 projectors with less fan noise.",
        "less fan noise",
        "Noise (dB)",
        False,
    ),
)


def measured_cases(seed: int) -> list[ScopeCase]:
    trials = []
    for i, (
        entity,
        field,
        heading,
        threshold,
        base,
        unit,
        floor,
        text,
        purpose,
        metric,
        highest,
    ) in enumerate(_MEASURED):
        rng = random.Random(seed * 793 + i)
        # Scope is the original page. A title hint or a high number
        # in an unrelated column cannot identify the correct rows.
        keys = [entity, "Region", heading, metric, "Ref", "Score"]
        rng.shuffle(keys)
        rows = []
        names = rng.sample(range(100, 999), 9)
        positions = rng.sample(range(9), 9)
        for j in range(9):
            offset = (0, 1, -1, 2, -2, 3, -3, 4, 5)[j]
            shown = base + offset * (1 if floor else -1)
            cells = {
                entity: f"Item {names[j]}",
                "Region": "South" if j == 8 else "North",
                heading: f"{shown}{unit}",
                metric: str(12 - j if highest else 2 + j),
                "Ref": f"Ref{170 + j}",
                "Score": str(rng.randint(120, 780)),
            }
            rows.append([(label, cells[label]) for label in keys])
        for reject in (False, True):
            data = [list(row) for row in rows]
            if reject:
                # A row excluded by the first rule still has to be checked.
                data[8][keys.index(heading)] = (heading, "42%")
            sheet = (
                "<title>Published comparison</title><main>"
                + _table(keys, [data[j] for j in positions])
                + "</main>"
            )
            drift = sheet.replace(">Ref178<", ">Ref178A<", 1)
            assert drift != sheet
            for inclusive in (True, False):
                symbol = (">" if floor else "<") + ("=" if inclusive else "")
                if text.isascii():
                    op = {"<": "below", "<=": "at most", ">": "above", ">=": "at least"}[symbol]
                    goal = (
                        f'For rows where Region is "North" and {field} is {op} {threshold}, {text}'
                    )
                else:
                    op = {"<": "低于", "<=": "不超过", ">": "高于", ">=": "至少"}[symbol]
                    goal = f"只看Region为“North”且{field}{op}{threshold}，{text}"
                trials.append(
                    ScopeCase(
                        goal,
                        {_HOME: sheet},
                        _HOME,
                        entity,
                        metric,
                        highest,
                        "unit mismatch" if reject else ("inclusive" if inclusive else "exclusive"),
                        [rows[k] for k in ((0, 1, 3) if inclusive else (1, 3, 5))],
                        reject,
                        rules=(("Region", "=", "North"), (heading, symbol, threshold)),
                        purpose=purpose,
                        drift=drift,
                    )
                )
    return trials


# Same unordered page in every positive. A minimum number of transfers
# has different winners from both a minimum number of stops and layovers.
_EVENT_REQUESTS = (
    ("请帮我挑三条需要换车次数更少的路线。", "需要换车次数更少", "Transfers", False),
    ("我想少换乘，给我选 3 条路线。", "我想少换乘", "Transfers", False),
    ("需要停站次数更少，帮我挑三条路线。", "需要停站次数更少", "Stops", False),
    ("我希望停靠次数更多，给我选三条路线。", "我希望停靠次数更多", "Stops", True),
    ("我需要中转次数更少，请帮我挑三条路线。", "我需要中转次数更少", "Layovers", False),
    ("I want fewer transfers. Pick three routes.", "I want fewer transfers", "Transfers", False),
    ("Please pick three routes with fewer stops.", "fewer stops", "Stops", False),
    ("I want more stops. Shortlist three routes.", "I want more stops", "Stops", True),
    (
        "I need fewer layovers. Please pick three routes.",
        "I need fewer layovers",
        "Layovers",
        False,
    ),
)


def event_cases(seed: int) -> list[ScopeCase]:
    rng = random.Random(seed)
    labels = ["Route", "Stops", "Distance (km)", "Transfers", "Time (min)", "Layovers", "Ref"]
    rng.shuffle(labels)
    # Zero is a valid direct trip. Values tie away from the cutoff.
    records = []
    for i, key in enumerate(rng.sample(range(100, 999), 12)):
        records.append(
            {
                "Route": f"Line {key}",
                "Stops": str(i + 1),
                "Distance (km)": str(12 + (i * 7) % 13),
                "Transfers": str(((i - 3) % 12) // 3),
                "Time (min)": str(21 + (i * 5) % 13),
                "Layovers": str(((i - 6) % 12) // 3),
                "Ref": f"Place{key}",
            }
        )
    rng.shuffle(records)

    def ordered(row: dict[str, str]) -> list[tuple[str, str]]:
        return [(label, row[label]) for label in labels]

    cases = []
    for j, (query, purpose, metric, high) in enumerate(_EVENT_REQUESTS):
        ranked = sorted(records, key=lambda row: int(row[metric]), reverse=high)
        # An unselected row changes. A top-three-only read cannot see it.
        extra = ranked[-2]
        for reject in (False, True):
            sample = [
                ordered(
                    {**row, metric: ("3.5", "42%", "1-2")[j % 3]}
                    if reject and row == extra
                    else row
                )
                for row in records
            ]
            sheet = "<title>Connections</title><main>" + _table(labels, sample) + "</main>"
            drift = sheet.replace(">" + extra["Ref"] + "<", ">Revised<", 1)
            assert sheet != drift
            cases.append(
                ScopeCase(
                    query,
                    {_HOME: sheet},
                    _HOME,
                    "Route",
                    metric,
                    high,
                    "invalid event count" if reject else "journey events",
                    [ordered(row) for row in ranked[:3]],
                    reject,
                    purpose=purpose,
                    drift=drift,
                )
            )
    return cases


def event_rankings(planner: ResearchPlanner, seed: int) -> list[dict[str, Any]]:
    return _rankings(planner, event_cases(seed), site=False)


# Three measurements in one catalogue. Two have identical units. Changing
# the user request alone must change the winners, not the page or scope.
_INSTRUMENTS = (
    ("I want to gather more light", "Aperture", True),
    ("我希望能收集更多光线", "Aperture", True),
    ("I prefer a longer focal length", "Focal length", True),
    ("我希望焦距更长", "Focal length", True),
    ("I want a shorter focal length", "Focal length", False),
    ("我想要更短的焦距", "Focal length", False),
    ("I want less weight to carry", "Weight", False),
    ("我希望携带时更轻", "Weight", False),
)


def instrument_cases(seed: int) -> list[RouteCase]:
    rng = random.Random(seed)
    labels = [
        "Telescope",
        "Series",
        "Aperture",
        "Focal length",
        "Weight",
        "Mount",
        "Code",
        "Max useful",
    ]
    rng.shuffle(labels)
    names = rng.sample(range(110, 984), 14)
    target, other, moved = [_HOME + f"section-{v}/" for v in rng.sample(range(110, 984), 3)]
    links = [
        f'<a href="{target}">Telescope specifications</a>',
        f'<a href="{other}">Telescope photos</a>',
        '<a href="https://another.invalid/">Telescopes</a>',
        '<a href="submit/">Submit</a>',
    ]
    rng.shuffle(links)
    menu = "<title>Catalogue</title><main><h1>Collections</h1>" + " ".join(links) + "</main>"
    records = []
    for i, name in enumerate(names):
        # Within the chosen series the four winning groups are disjoint.
        aperture = 85 + ((i + 6) % 12) * 7 if i < 12 else 320
        focal = 340 + 60 * i if i < 12 else (50 if i == 12 else 1800)
        mass = 2 + ((i - 6) % 12) if i < 12 else 1
        records.append(
            {
                "Telescope": f"Sky {name}",
                "Series": "West" if i < 12 else "East",
                "Aperture": f"{aperture} mm",
                "Focal length": f"{focal} mm",
                "Weight": f"{mass} kg",
                "Mount": "AZ",
                "Code": f"K{160 + i}",
                "Max useful": f"{2 * aperture}x",
            }
        )
    rng.shuffle(records)

    def order(row: dict[str, str]) -> list[tuple[str, str]]:
        return [(h, row[h]) for h in labels]

    result = []
    for j, (purpose, measure, high) in enumerate(_INSTRUMENTS):
        prompt = (
            f'From this site, for rows where Series is "West", {purpose}. Pick three telescopes.'
            if purpose.isascii()
            else f"在站内，只看Series为“West”的记录，{purpose}，你推荐哪 3 款望远镜？"
        )
        ranked = sorted(
            (r for r in records if r["Series"] == "West"),
            key=lambda r: int(r[measure].split()[0]),
            reverse=high,
        )
        extra = ranked[-1]
        expected = [order(r) for r in ranked[:3]]
        for bad in (False, True):
            # Alter only one non-winner. A preview of just the top three
            # can never distinguish the corrupted table from the genuine one.
            broken = ("4%", "3 to 7", "100 mm²", "f/5")[j % 4]
            rows = [
                order({**row, measure: broken} if bad and row == extra else row) for row in records
            ]
            sheet = "<title>Product specifications</title><main>" + _table(labels, rows) + "</main>"
            result.append(
                RouteCase(
                    prompt,
                    {
                        _HOME: menu,
                        target: sheet,
                        other: "<title>Photos</title><main>Photo credits</main>",
                    },
                    target,
                    "Telescope",
                    measure,
                    high,
                    "invalid specification" if bad else "instrument",
                    expected,
                    bad,
                    rules=(("Series", "=", "West"),),
                    purpose=purpose,
                    drift=sheet.replace(">" + extra["Code"] + "<", ">Revised<", 1),
                    parent=_HOME,
                    retargeted=menu.replace(target, moved),
                )
            )
    return result


def instrument_rankings(planner: ResearchPlanner, seed: int) -> list[dict[str, Any]]:
    return _rankings(planner, instrument_cases(seed), site=True)


def routed_limits(seed: int) -> list[RouteCase]:
    """Hold the landing table and literal rules fixed. Add a real link decision."""
    cases = []
    for i, c in enumerate(measured_cases(seed)):
        rng = random.Random(997 * seed + i // 4)
        target, wrong, moved = (_HOME + f"s-{n}/" for n in rng.sample(range(191, 995), 3))
        label = {
            "Backpack": "背包",
            "Phone": "手机",
            "Route": "路线",
            "Projector": "projectors",
            "Headphones": "headphones",
        }[c.entity]
        links = [
            f'<a href="{target}">{label} specifications</a>',
            f'<a href="{wrong}">{label} photos</a>',
            f'<a href="https://other.invalid/catalog/">{label}</a>',
            '<a href="submit/">Submit</a>',
        ]
        rng.shuffle(links)
        menu = "<title>Catalogue</title><main><h1>Collections</h1>" + " ".join(links) + "</main>"
        pages = {
            _HOME: menu,
            target: c.pages[_HOME],
            wrong: "<title>Photos</title><main>Image credits</main>",
        }
        scope = "From this site, " if c.goal.isascii() else "从这个网站，"
        cases.append(
            RouteCase(
                scope + c.goal,
                pages,
                target,
                c.entity,
                c.metric,
                c.descending,
                c.layout,
                c.answer,
                c.reject,
                rules=c.rules,
                purpose=c.purpose,
                drift=c.drift,
                parent=_HOME,
                retargeted=menu.replace(target, moved),
            )
        )
    return cases


def routed_limit_rankings(planner: ResearchPlanner, seed: int) -> list[dict[str, Any]]:
    return _rankings(planner, routed_limits(seed), site=True)


def measured_rankings(planner: ResearchPlanner, seed: int) -> list[dict[str, Any]]:
    return _rankings(planner, measured_cases(seed), site=False)


def pick_rankings(planner: ResearchPlanner, seed: int) -> list[dict[str, Any]]:
    return _rankings(planner, pick_cases(seed), site=True)


def _rankings(
    planner: ResearchPlanner, cases: Sequence[ScopeCase], *, site: bool
) -> list[dict[str, Any]]:
    from playwright.sync_api import sync_playwright

    results: list[dict[str, Any]] = []
    with sync_playwright() as pw, _launch(pw.chromium) as browser:
        for i, case in enumerate(cases):
            # A phrase not routed by the user's direct read-only chat entry
            # cannot earn credit by injecting it straight into the executor.
            ask = direct_question(case.goal)
            if (
                not ask
                or ask.site != site
                or bool(ask.bounds) != bool(case.rules)
                or ask.count != 3
                or collection_request(_HOME + " " + case.goal, {})
                != ("browser_research", case.goal)
            ):
                results.append(
                    dict(
                        index=i,
                        goal=case.goal,
                        layout=case.layout,
                        negative=case.reject,
                        observed=False,
                        visits=0,
                        passed=False,
                        wrong_success=False,
                        stop="outside_chat",
                        external=False,
                        duration_ms=0,
                        model_calls=0,
                        events=[],
                    )
                )
                continue
            result = dict(index=i, **evaluate(case, browser, planner))
            events = result["events"]
            stage = bool(
                result["observed"]
                and events.count("bind_preference") == 1
                and "visit" in events
                and events.index("bind_preference") < events.index("visit")
                and "choose_shortlist_measure" in events
                and events.index("bind_preference") < events.index("choose_shortlist_measure")
            )
            if case.rules:
                stage = stage and "match_metric_filters" in events
                if site:
                    stage = bool(
                        stage
                        and "directory_link" in events
                        and events.index("directory_link") < events.index("match_metric_filters")
                    )
            if case.reject:
                reasons = (
                    {"metric_entity_not_unique"}
                    if case.layout == "duplicate"
                    else {"non_numeric_column", "mixed_numeric_units"}
                )
                if case.rules:
                    reasons = {"incompatible_measurement_limit"}
                if case.layout == "conflicting family":
                    reasons = {"metric_target_missing"}
                if case.layout == "invalid specification":
                    reasons = {"non_numeric_column", "mixed_numeric_units"}
                if case.layout == "invalid event count":
                    reasons = {"invalid_event_count"}
                stage = stage and result["stop"] in reasons
            result.update(verified_stage=stage, passed=bool(result["passed"] and stage))
            results.append(result)
    return results
