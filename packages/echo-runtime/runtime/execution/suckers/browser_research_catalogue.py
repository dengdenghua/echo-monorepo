"""Propose narrow, live ballots for public catalogues.

Inputs have passed scope and action checks. Grouping never adds a link or
changes evidence. A model decision names one original label, and the caller
rechecks its binding before every visit. Nothing here scores table contents.
"""

from __future__ import annotations

import re
from collections import Counter
from dataclasses import dataclass
from urllib.parse import urlsplit

from .browser_research_reference import blocked_direction, regular_plural


@dataclass(frozen=True)
class Shelf:
    """One category caption and its complete visible link text."""

    name: str
    label: str


_COUNT = re.compile(
    r"([A-Z][A-Z &',/-]{1,34}) ([0-9]{1,6}) (products?|items?|calculators?|articles?|tools?)",
    re.ASCII | re.I,
)
_PROMOTION = re.compile(
    r"(?:all|new(?: arrivals)?|sale|deals|offers|discounts|featured|popular|best sellers|pre-?owned)",
    re.I | re.ASCII,
)
_FIELD = re.compile(r"[A-Za-z][A-Za-z /,&'-]{0,56}(?: \([A-Za-z%°]{1,8}\))?")


def counted_sections(
    columns: tuple[str, ...], labels: list[str], links: dict[str, str]
) -> list[Shelf]:
    """Separate counted families from products on a mixed landing page.

    Every heading presented without the quantity must map back to exactly
    one live label. A plain alias at a different address is a competing
    choice, even if that alias lost a display tie. Avoid mixed unit lists.
    """
    if len(labels) < 12 or len(columns) != 2 or not all(_FIELD.fullmatch(c) for c in columns):
        return []
    entries = []
    units = set()
    for label in labels:
        if not (match := _COUNT.fullmatch(label)):
            continue
        name, count, unit = match.groups()
        if name != name.strip() or _PROMOTION.fullmatch(name) or blocked_direction(name):
            continue
        if not int(count):
            continue
        units.add(unit.casefold().removesuffix("s"))
        entries.append(Shelf(name, label))
    if len(units) != 1 or not 6 <= len(entries) <= 28:
        return []
    by_name = {s.name.casefold(): s.label for s in entries}
    if len(by_name) != len(entries):
        return []
    for other in links:
        alias = _COUNT.fullmatch(other)
        key = (alias[1] if alias else other).casefold()
        if key in by_name and links[other] != links[by_name[key]]:
            return []
    return entries


def english_index(columns: tuple[str, ...], labels: list[str], links: dict[str, str]) -> str:
    """A link to an English edition, never a language-setting control."""
    if len(labels) < 12 or len(columns) != 2 or not all(_FIELD.fullmatch(c) for c in columns):
        return ""
    versions = [s for s in labels if s.casefold() in {"en", "english"}]
    if len(versions) != 1 or sum(any(ord(c) > 127 and c.isalpha() for c in s) for s in labels) < 5:
        return ""
    (label,) = versions
    # Require an explicit edition root. No parameters, cookies, preference
    # action or translated route need to be inferred from the label.
    url = urlsplit(links[label])
    if url.query or url.fragment or not re.fullmatch(r"/en(?:-[a-zA-Z]{2})?/?", url.path):
        return ""
    return label


def reference_menu(columns: tuple[str, ...], labels: list[str], names: list[str]) -> list[str]:
    """Offer a single reference section for a crosswalk in a product directory."""
    if len(labels) <= 48 or len(columns) != 2 or len(names) < 2:
        return []
    if not any(
        re.search(r"\b(?:cross[- ]?reference|equivalent|reference|replacement)\b", s, re.I)
        for s in columns
    ):
        return []
    # Long product lists can have many unrelated model numbers. Prefer
    # reference material to opening multiple hardware or brand menus.
    if sum(bool(re.search(r"\d", s)) for s in labels) < 8:
        return []
    sections = [
        s
        for s in names
        if re.search(r"\b(?:guides?|manuals?|reference|tables?|charts?)\b", s, re.I)
    ]
    return sections if len(sections) == 1 else []


def reference_page(parent: str, labels: list[str]) -> str:
    """Spot a single subject-specific cross-reference among stock numbers."""
    group = _COUNT.fullmatch(parent)
    if not group or len(labels) < 8 or not group[3].lower().startswith(("product", "item")):
        return ""
    titles = [
        s
        for s in labels
        if re.fullmatch(
            r"[A-Za-z][A-Za-z &-]{1,43} (?:cross[- ]reference|conversion chart|comparison table)"
            r"(?: (?:guide|chart|table))?",
            s,
            re.ASCII | re.I,
        )
    ]
    if len(titles) != 1 or sum(bool(re.search(r"\d", s)) for s in labels) < 4:
        return ""
    title = titles[0]
    words = set(re.findall(r"[a-z]{4,}", title.lower()))
    category = set(group[1].lower().split())
    aligned = any(
        w in category or regular_plural(w) in category or (w.endswith("s") and w + "es" in category)
        for w in words
    )
    return title if aligned else ""


# A repeated article template alone is weak. Require an independently
# proved, visible archive link and distinctive words from the column names.
_FILLER = frozenset(
    [
        "and",
        "the",
        "for",
        "with",
        "per",
        "from",
        "into",
        "this",
        "that",
        "what",
        "how",
        "when",
        "where",
        "which",
        "about",
        "read",
        "more",
        "chart",
        "charts",
        "table",
        "list",
        "all",
        "guide",
        "new",
        "size",
        "value",
        "names",
        "name",
        "type",
        "number",
        "length",
        "width",
        "height",
        "weight",
        "average",
        "count",
        "total",
        "examples",
        "example",
        "rank",
        "data",
        "date",
    ]
)
_PAGE = re.compile(r"next(?: page)?\s*[>›»→]*", re.I | re.ASCII)


def _subjects(columns: tuple[str, ...]) -> list[set[str]]:
    result: list[set[str]] = []
    if len(columns) != 2 or not all(_FIELD.fullmatch(c) for c in columns):
        return result
    for c in columns:
        terms = set(re.findall(r"\b[a-z]{3,24}\b", c.partition("(")[0].lower())) - _FILLER
        result.append(terms | {p for w in terms if (p := regular_plural(w))})
    return result


def _words(text: str) -> set[str]:
    return set(re.findall(r"\b[a-z]{3,24}\b", text.lower(), re.ASCII)) - _FILLER


def dense_plural(columns: tuple[str, ...], labels: list[str]) -> str:
    """A single inflected object after a qualifier, e.g. 'Latest launches'."""
    if len(labels) <= 48:
        return ""
    fields = _subjects(columns)
    if len(fields) != 2 or sum(bool(s) for s in fields) != 1:
        return ""
    original = next(c.lower() for c, words in zip(columns, fields, strict=True) if words)
    plural = regular_plural(original)
    if not plural:
        return ""
    hits = [s for s in labels if {original, plural} & _words(s)]
    if len(hits) != 1 or not re.fullmatch(
        r"[a-zA-Z]{2,20}(?: [a-zA-Z]{2,20}){0,2} " + re.escape(plural),
        hits[0],
        re.ASCII | re.I,
    ):
        return ""
    return hits[0]


def tool_neighbours(parent: str, columns: tuple[str, ...], labels: list[str]) -> list[str]:
    """Return a short local ballot around one subject in a long list of like tools.

    The subject word only locates the neighbourhood. An adjacent calculator
    can carry a more useful reference table. Show the model whole titles in
    observed order, never inferred topics, parameters or destinations.
    """
    family = _COUNT.fullmatch(parent)
    if not family or family[3].lower() != "calculators" or len(labels) <= 48:
        return []
    fields = _subjects(columns)
    if not fields or sum(bool(s) for s in fields) != 1:
        return []
    terms = set.union(*fields) - {"calculator", "calculators", "tool", "tools"}
    at = [i for i, s in enumerate(labels) if terms & _words(s)]
    if len(at) != 1:
        return []
    titles = labels[max(0, at[0] - 4) : at[0] + 5]
    if len(titles) < 5 or not all(
        s.endswith(" Calculator") and len(s) <= 80 and not blocked_direction(s) for s in titles
    ):
        return []
    return titles


def archive_jump(
    parent: str, columns: tuple[str, ...], labels: list[str], links: dict[str, str]
) -> tuple[str, list[str]] | None:
    """Offer a later page when article titles are variations on an unrelated theme.

    Check the live links against each other. An isolated number, a year,
    a query, another collection or a missing Next link is not a pager.
    """
    if not 8 <= len(labels) <= 48:
        return None
    fields = _subjects(columns)
    if not fields or not any(fields):
        return None
    next_links = [s for s in labels if _PAGE.fullmatch(s)]
    if len(next_links) != 1:
        return None
    titles = [s for s in labels if s.count(" ") >= 4 and len(s) >= 20]
    if len(titles) < 5:
        return None
    words = [_words(s) for s in titles]
    terms = set[str]().union(*fields)
    if any(not terms.isdisjoint(title_words) for title_words in words):
        return None
    counts = Counter(w for row in words for w in row)
    if not counts or max(counts.values()) * 4 < len(titles) * 3:
        return None
    current = urlsplit(parent)
    onward = urlsplit(links[next_links[0]])
    if (
        current.query
        or current.fragment
        or onward.query
        or onward.fragment
        or (current.scheme, current.netloc) != (onward.scheme, onward.netloc)
    ):
        return None
    path = current.path.rstrip("/")
    step = re.fullmatch(r"(.+)/page/([1-9][0-9]{0,2})", path)
    root, current_number = (step[1], int(step[2])) if step else (path, 1)
    marker = re.fullmatch(r"(.+)/page/([1-9][0-9]{0,2})/?", onward.path)
    if not marker or marker[1] != root or int(marker[2]) != current_number + 1:
        return None
    candidates = []
    for label in labels:
        if not re.fullmatch("[1-9][0-9]{0,2}", label) or int(label) <= current_number + 1:
            continue
        url = urlsplit(links[label])
        if (
            (url.scheme, url.netloc) == (current.scheme, current.netloc)
            and not url.query
            and not url.fragment
            and url.path.rstrip("/") == f"{root}/page/{label}"
        ):
            candidates.append(label)
    if len(candidates) != 1:
        return None
    return candidates[0], [titles[0], titles[len(titles) // 2], titles[-1]]


def subject_title(columns: tuple[str, ...], labels: list[str]) -> str:
    """A unique article mentioning independent words from both headings."""
    fields = _subjects(columns)
    if not fields or not all(fields) or fields[0] & fields[1]:
        return ""
    hits = [s for s in labels if s.count(" ") >= 2 and all(words & _words(s) for words in fields)]
    return hits[0] if len(hits) == 1 else ""


def newly_visible(before: dict[str, str], labels: list[str], links: dict[str, str]) -> list[str]:
    """Retain a small group exposed by a just-approved disclosure.

    A menu can merely reshuffle old links. Reject label swaps, aliases
    and disappearing entries, and never use a difference as permission.
    """
    if len(before) <= 48 or not before.items() <= links.items():
        return []
    earlier = set(before.values())
    novel = [s for s in labels if s not in before and links[s] not in earlier]
    if not 1 <= len(novel) <= 12:
        return []
    added = set(links) - set(before)
    if len(added) != len(novel) or len({links[s] for s in novel}) != len(novel):
        return []
    return novel


def collection_overview(labels: list[str]) -> str:
    """One explicitly complete, numbered inventory in a list of tools."""
    if len(labels) < 49:
        return ""
    titles = [
        title
        for title in labels
        if re.fullmatch(
            r"[A-Z][a-zA-Z &'-]{3,40} (?:All|List of all) [1-9][0-9]{1,4} [A-Za-z][^.!?]{4,90}\.?",
            title,
        )
    ]
    return titles[0] if len(titles) == 1 else ""
