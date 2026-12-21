"""Paired manual indexes, one with and one without the requested subject.

A selection test of the real directory planner. No browser, tools, URLs, or
pre-labelled candidates are sent to the model. A malformed reply, time-out
or provider failure does not count as an appropriate abstention.
"""

from __future__ import annotations

import random
import time
from collections.abc import Sequence
from typing import Any

from runtime.execution.suckers.browser_research_model import ResearchPlanner
from runtime.execution.suckers.research_contract import ResearchStop, RunLog

_TOPICS = (
    ("Aviation", "Aircraft type", "Wingspan"),
    ("Chess", "Opening name", "First moves"),
    ("Music", "Pitch name", "Octave"),
    ("Zoology", "Animal species", "Habitat"),
    ("History", "Dynasty", "Reign years"),
    ("Geology", "Rock type", "Mineral composition"),
    ("Tennis", "Tournament", "Court surface"),
    ("Geography", "Country", "Capital city"),
    ("Currency", "Banknote value", "Issuing bank"),
    ("Railways", "Train number", "Departure platform"),
    ("Cooking", "Ingredient", "Oven temperature"),
    ("Sailing", "Boat class", "Sail area"),
    ("Optics", "Focal length", "Aperture"),
    ("Linguistics", "Verb tense", "Suffix"),
    ("Architecture", "Building", "Floor count"),
    ("Travel", "Hotel", "Nightly rate"),
    ("Literature", "Poem", "Author"),
    ("Space", "Planet", "Orbital period"),
    ("Cinema", "Film", "Director"),
    ("Weather", "Precipitation", "Wind direction"),
    ("Painting", "Artwork", "Artist"),
    ("Clocks", "Time zone", "UTC offset"),
    ("Cycling", "Bicycle type", "Wheel size"),
    ("Typography", "Typeface", "Font weight"),
)
_TECHNICAL = (
    ("GraphQL", "Query field", "Resolver"),
    ("Swift", "Optional binding", "Protocol conformance"),
    ("PostgreSQL", "Table name", "Vacuum mode"),
    ("Kubernetes", "Pod name", "Container image"),
    ("Figma", "Frame", "Component variant"),
    ("Vim", "Normal mode key", "Motion"),
    ("React", "Hook name", "State update"),
    ("Django", "Model field", "Form widget"),
    ("Git", "Commit", "Branch name"),
    ("Blender", "Mesh modifier", "Vertex group"),
    ("Linux", "File mode", "Mount point"),
    ("Matplotlib", "Plot type", "Axis label"),
    ("Maven", "Artifact ID", "Group ID"),
    ("PowerShell", "Cmdlet", "Parameter set"),
    ("Lua", "Metamethod", "Table operation"),
    ("SVG", "Shape element", "Stroke width"),
    ("Excel", "Worksheet", "Cell formula"),
    ("Java", "Class name", "JVM version"),
    ("Ruby", "Gem name", "Gemspec"),
    ("NodeJS", "Package name", "NPM version"),
    ("COBOL", "Data division", "Picture clause"),
    ("Arduino", "Board", "Analog pin"),
    ("CSS", "Flex container", "Alignment property"),
    ("RStudio", "R package", "R version"),
)


def manual_pairs(
    rows: Sequence[tuple[str, str, str]], prefix: str, seed: int
) -> list[dict[str, Any]]:
    """Change just one label within a pair. Keep position, prompt and distractors fixed."""
    rng = random.Random(seed)
    subjects = [f"{prefix}.{subject}" for subject, _, _ in rows]
    pairs = []
    for i, (target, (_, first, second)) in enumerate(zip(subjects, rows, strict=True)):
        alternative, *others = rng.sample([s for s in subjects if s != target], 10 + (i % 4) * 3)
        others.extend(["Help", "Developer Guides", "All sections"])
        rng.shuffle(others)
        index = rng.randrange(len(others) + 1)
        for present in (True, False):
            label = target if present else alternative
            pairs.append(
                {
                    "id": f"{i}{'p' if present else 'n'}",
                    "answer": target if present else "",
                    "columns": [first, second],
                    "titles": [*others[:index], label, *others[index:]],
                }
            )
    rng.shuffle(pairs)
    return pairs


def _trial(planner: ResearchPlanner, case: dict[str, Any], group: str) -> dict[str, Any]:
    fields = tuple(case["columns"])
    labels = list(case["titles"])
    goal = "Data columns " + " and ".join(fields)
    log = RunLog(lambda: False, budget=75)
    start = time.monotonic()
    reason = ""
    observed = ""
    try:
        observed = planner.directory_link(
            goal,
            labels,
            log,
            can_back=False,
            primary=fields[0],
            columns=fields,
        )
    except ResearchStop as exc:
        reason = exc.code
    expected = case["answer"]
    passed = (
        not reason and observed == expected and observed in case["titles"]
        if expected
        else reason == "no_grounded_action" and not observed
    )
    return {
        "case": f"{group}_{case['id']}",
        "goal": goal,
        "menu": case["titles"],
        "expected": expected or None,
        "observed": observed or None,
        "reason": reason or None,
        "passed": passed,
        "wrong_pick": bool(observed and not passed),
        "model_calls": log.model_calls,
        "duration_ms": round((time.monotonic() - start) * 1000),
    }


def topic_menus(planner: ResearchPlanner, seed: int) -> list[dict[str, Any]]:
    return [_trial(planner, case, "topic") for case in manual_pairs(_TOPICS, "Library", seed)]


def manual_menus(planner: ResearchPlanner, seed: int) -> list[dict[str, Any]]:
    return [_trial(planner, case, "manual") for case in manual_pairs(_TECHNICAL, "Toolbox", seed)]
