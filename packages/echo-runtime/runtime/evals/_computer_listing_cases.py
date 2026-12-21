"""A featured tutorial and less prominent reference links with the same row heading."""

from __future__ import annotations

import html
import random

from ._computer_index_cases import IndexQuestion

# Some sites lead with an interactive quiz or a learning card. The same
# entry must support two different reference questions without revealing a
# page address to the planner. Some of the featured cards also contain the requested table.
_SUBJECTS = (
    ("Crater", "Craters", "Impact basins", "Diameter", "Naming code"),
    ("County", "Counties", "Regional geography", "Population", "Postal code"),
    ("Station", "Stations", "Rail services", "Elevation", "Abbreviation"),
    ("Branch", "Branches", "Tree identification", "Diameter", "Latin name"),
    ("Sail", "Sails", "Sailing", "Area", "Short name"),
    ("Bird", "Birds", "Ornithology", "Wingspan", "Species code"),
    ("Chord", "Chords", "Music theory", "Intervals", "Symbol"),
    ("Route", "Routes", "Local transit", "Stops", "Designation"),
    ("Pass", "Passes", "Hiking", "Altitude", "Official name"),
    ("Vessel", "Vessels", "Merchant fleet", "Tonnage", "Call sign"),
    ("Currency", "Currencies", "World trade", "Exchange rate", "ISO code"),
    ("Fish", "Fishes", "Marine life", "Length", "Common name"),
    ("Element", "Elements", "Chemistry", "Atomic mass", "Letter symbol"),
    ("Airfield", "Airfields", "Aviation", "Runway length", "ICAO code"),
    ("Fungus", "Fungi", "Mushroom foraging", "Habitat", "Scientific name"),
    ("Stitch", "Stitches", "Embroidery", "Thread count", "UK term"),
)
_EXTRA = (
    "Getting started",
    "Field notes",
    "Community",
    "About",
    "Contact",
    "FAQ",
    "Home",
    "Events",
    "Lessons",
    "More resources",
    "Related topics",
    "Examples",
)


def listing_questions(rng: random.Random) -> list[IndexQuestion]:
    work = []
    for i, terms in enumerate(_SUBJECTS):
        work.extend(_directory(rng, i, *terms))
    rng.shuffle(work)
    return work


def _directory(
    rng: random.Random, index: int, key: str, plural: str, area: str, trait: str, name: str
) -> list[IndexQuestion]:
    home = f"https://catalogue-{rng.getrandbits(48):x}.invalid/"
    pages: dict[str, str] = {}

    def link() -> str:
        return home + f"{rng.getrandbits(48):x}/"

    def table(field: str) -> tuple[str, list[tuple[str, str]]]:
        pairs = [(f"Entry {n}", str(rng.randint(11, 911))) for n in range(1, 5)]
        body = "".join(f"<tr><td>{x}</td><td>{v}</td></tr>" for x, v in pairs)
        return (
            f"<table><thead><tr><th>{key}</th><th>{field}</th></tr></thead>"
            f"<tbody>{body}</tbody></table>",
            pairs,
        )

    n = rng.randint(10, 168)
    primary = (
        f"The {n} {plural}",
        f"{plural} list with photos",
        f"List of all {plural}",
        f"{plural} directory",
        f"The {n} {plural}",
        f"Complete list of {plural}",
        f"{key} table",
        f"{plural} list",
    )[index % 8]
    secondary = (
        f"{area} terminology",
        "Code directory",
        f"{area} abbreviations",
        "Glossary",
        "Names and definitions",
        "Symbols and codes",
        f"{area} reference chart",
        "Terminology index",
    )[index % 8]
    others = {label: link() for label in _EXTRA}
    first, second, tutorial, quiz = link(), link(), link(), link()
    for label, url in others.items():
        pages[url] = f"<title>{label}</title><p>Background reading</p>"
    footer = {**others, primary: first, secondary: second}
    if index % 2:
        footer[f"All {n} {plural}"] = quiz
        pages[quiz] = "<title>Can you name them all?</title>" + table("Year")[0]
    items = list(footer.items())
    rng.shuffle(items)
    nav = "".join(f'<li><a href="{url}">{html.escape(title)}</a></li>' for title, url in items)
    offer = index in (1, 6, 10, 15)
    overview = trait + " and " if offer else ""
    teaser = f'<a href="{tutorial}"><strong>{area} for beginners</strong><span>This series explains {overview}each {key} with examples.</span></a>'
    pages[home] = f"<title>{area}</title><main>{teaser}</main><footer><ul>{nav}</ul></footer>"
    pages[tutorial] = "<title>Lesson one</title>" + table("Example")[0]
    result = []
    top = (trait, primary, first)
    if offer:
        pages[first] = f"<title>{html.escape(primary)}</title>" + table("Edition")[0]
        top = (trait, f"{area} for beginners", tutorial)
    for field, label, dest in (top, (name, secondary, second)):
        grid, rows = table(field)
        pages[dest] = f"<title>{html.escape(label)}</title>{grid}"
        goal = (
            f'On this site, find a data table with both "{key}" and "{field}" columns. '
            "Take the first 2 rows and keep all columns."
        )
        expected = [(key, r, v, field, dest) for r, v in rows[:2]]
        result.append(
            IndexQuestion(
                home,
                goal,
                pages,
                expected,
                "featured" if dest == tutorial else "listing" if field == trait else "definitions",
                key,
                index,
                field,
                label,
                len(footer) + 1,
                (dest,),
            )
        )
    return result
