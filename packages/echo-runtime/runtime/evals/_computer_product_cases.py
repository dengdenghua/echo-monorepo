"""Paired whole-object and weight preferences on unfamiliar model-first pages.

Each pair uses the same identifiers, shuffled menu and rows. Its third
trial changes the product family or the second mass unit, without changing
the preferred candidates. Only the evaluator knows the cohort or answer.
"""

from __future__ import annotations

import random
from decimal import Decimal
from typing import Any

from runtime.execution.suckers.browser_research_model import ResearchPlanner

from ._computer_bound_cases import ScopeCase
from ._computer_metric_cases import _HOME
from ._computer_pick_cases import _rankings

_AXES = (
    ("vans", "I prefer a shorter body", "Length", False),
    ("trucks", "I want a narrower body", "Width", False),
    ("boats", "I prefer a longer hull", "Length", True),
    ("kayaks", "I want a wider hull", "Width", True),
    ("vehicles", "I prefer a lower body", "Height", False),
    ("trailers", "I want a taller body", "Height", True),
)
_PORTABLE = (
    ("cameras", "相机"),
    ("laptops", "笔记本电脑"),
    ("mice", "鼠标"),
    ("lenses", "镜头"),
    ("speakers", "音箱"),
    ("keyboards", "键盘"),
)


def product_cases(seed: int) -> list[ScopeCase]:
    rng = random.Random(seed)
    cases = []
    for index, (noun, zh) in enumerate(_PORTABLE):
        for size in (True, False):
            axis = "Weight"
            unit = "mm"
            wording = ""
            high = False
            name = noun
            if size:
                name, wording, axis, high = _AXES[index]
                unit = rng.choice(["mm", "cm", "m"])
            key = rng.choice(["Model", "Product Name"])
            feature = f"{axis} ({unit})" if size else "Weight (manufacturer)"
            dimensions = [f"{k} ({unit})" for k in ("Height", "Width", "Length")]
            attributes = [
                *dimensions,
                "Cable length",
                "Rating",
                "Ref",
                "Weight (g)" if size else feature,
            ]
            rng.shuffle(attributes)
            headers = [key, *attributes]
            if index % 2:
                headers = [h.upper() for h in headers]
            labels = {s: t for s, t in zip([key, *attributes], headers, strict=True)}
            weights = rng.sample(range(62, 775), 11)
            ids = rng.sample(range(100, 999), 11)
            ranks = [rng.sample(range(71, 271), 11) for _ in dimensions]
            matrix = []
            for i, g in enumerate(weights):
                ounces = Decimal(g) / Decimal("28.349523125")
                row = {
                    key: f"Series {ids[i]}",
                    "Ref": f"Item-{ids[i]}",
                    "Rating": str(11 - i),
                    "Cable length": str(50 + i),
                    "Weight (g)": str(g),
                    "Weight (manufacturer)": f"{g} g ({ounces:.1f} oz)",
                }
                for j, k in enumerate(dimensions):
                    row[k] = str(ranks[j][i])
                matrix.append([(h, row[k]) for k, h in labels.items()])
            title = name.capitalize()
            head = f"<title>{title} compared · Showroom</title><main><h1>{title}</h1>"
            head += f"<table><caption>{title} · spec comparison</caption><thead><tr>"
            head += "".join(f"<th>{s}</th>" for s in headers) + "</tr></thead><tbody>"
            html = (
                head
                + "".join(
                    "<tr>" + "".join(f"<td>{v}</td>" for _, v in row) + "</tr>" for row in matrix
                )
                + "</tbody></table></main>"
            )
            for flip in (False, True):
                if size:
                    phrasing = wording
                    if flip:
                        for pair in [
                            ("longer", "shorter"),
                            ("narrower", "wider"),
                            ("lower", "taller"),
                        ]:
                            if any(k in wording for k in pair):
                                old, new = pair if pair[0] in wording else pair[::-1]
                                phrasing = wording.replace(old, new)
                    goal = f"{phrasing}. Please pick three {name}."
                elif not flip:
                    phrasing = "I want to carry less weight"
                    goal = f"{phrasing}. Please pick three {name}."
                else:
                    phrasing = "我希望携带时更轻"
                    goal = f"{phrasing}，你推荐哪 3 款{zh}？"
                descending = (high != flip) if size else False
                raw = ranks[dimensions.index(feature)] if size else weights
                ordered = sorted(range(len(raw)), key=raw.__getitem__, reverse=descending)
                answer = [matrix[i] for i in ordered[:3]]
                tail = ordered[-1]
                marker = f"Item-{ids[tail]}"
                drift = html.replace(marker, marker + "X", 1)
                assert drift != html
                cases.append(
                    ScopeCase(
                        goal,
                        {_HOME: html},
                        _HOME,
                        headers[0],
                        labels[feature],
                        descending,
                        "sizing" if size else "mass pair",
                        answer,
                        drift=drift,
                        purpose=phrasing,
                    )
                )
                if flip:
                    continue
                if size:
                    bad = html.replace(title + " ·", title + " and accessories ·", 1)
                    fault = "conflicting family"
                else:
                    source = dict(matrix[tail])[labels[feature]]
                    bad = html.replace(">" + source + "<", f">{raw[tail]} g (0.1 oz)<", 1)
                    fault = "invalid specification"
                assert bad != html
                cases.append(
                    ScopeCase(
                        goal,
                        {_HOME: bad},
                        _HOME,
                        headers[0],
                        labels[feature],
                        descending,
                        fault,
                        [],
                        True,
                        purpose=phrasing,
                    )
                )
    return cases


def product_rankings(planner: ResearchPlanner, seed: int) -> list[dict[str, Any]]:
    return _rankings(planner, product_cases(seed), site=False)
