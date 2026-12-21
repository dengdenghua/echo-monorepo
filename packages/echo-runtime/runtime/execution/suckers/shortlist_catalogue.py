"""Check the product family of a single, model-first comparison table.

A generic identifier such as "Model" does not name the subject. A page
title alone cannot supply that information. Check the visible table scope,
independently corroborate it in the title and require a complete set of keys.
"""

from __future__ import annotations

import re
from typing import Any

from .browser_research_metrics import _normal, _variants
from .research_contract import MAX_SHORTLIST_ROWS, MAX_TABLE_COLUMNS, ResearchStop, line

# The family must be the head noun, not a modifier (camera bags, mouse pads)
# or just one option (bikes and scooters). Treat the byline after a separator
# only as attribution. Do not infer a different noun from an example row.
_QUALIFIER = r"(?:(?:[a-z]{2,18} ){0,2})"
_BLOCKED = re.compile(
    r"\b(?:and|or|vs|versus|with|from|including|plus|other|excluding|except|without|mixed|accessories|parts|various|not|for|of)\b"
)
_CATALOGUE = r"(?:spec(?:ification)?s? )?(?:comparison(?: (?:tool|table|chart))?|database|list|catalog(?:ue)?|guide|compared|specifications|models)"
_ALTERNATIVE = re.compile(
    r"(?:product |model )?(?:type|family|name|kind|id|class|category|series|sku|number)|model|product|item|title|manufacturer|brand|make|variant|version"
)
_MEASUREMENT = re.compile(
    r"(?:overall )?(?:length|width|height|depth|diameter|weight|mass) \((?:mm|cm|m|in|ft|g|kg|oz|lb|lbs)\)"
)


def model_menu(table: dict[str, Any]) -> bool:
    fields = table.get("columns")
    if (
        not isinstance(fields, list)
        or not 3 <= len(fields) <= MAX_TABLE_COLUMNS
        or any(not isinstance(f, str) or not f or f != line(f, 100) for f in fields)
        or not table.get("section")
        or not table.get("page_title")
        or len(str(table["page_title"])) >= 140
    ):
        return False
    names = [_normal(field) for field in fields]
    return (
        names[0] in {"model", "product name"}
        and not any(_ALTERNATIVE.fullmatch(h) for h in names[1:])
        and len(names) == len(set(names))
        and any(_MEASUREMENT.fullmatch(h) for h in names[1:])
    )


def _catalogue(
    words: frozenset[str], section: str, caption: str, title: str, labels: list[str]
) -> tuple[bool, int]:
    """Require a self-contained noun phrase on both sides, never a substring."""
    if not words or _BLOCKED.search(section.split(" for ", 1)[0]):
        return False, 0
    noun = "(?:" + "|".join(re.escape(w) for w in sorted(words)) + ")"
    family = _QUALIFIER + noun
    simple = re.fullmatch(r"(" + family + r")(?: " + _CATALOGUE + ")?", section)
    if simple:
        family_text = re.escape(simple[1])
        return bool(
            re.fullmatch(family_text + r"(?: " + _CATALOGUE + r")?", title)
            and (
                not caption
                or re.fullmatch(family_text + r"(?:(?: · |: | )" + _CATALOGUE + r")?", caption)
            )
        ), 0
    if caption:
        return False, 0
    # A size database with an explicit count and a qualified audience.
    # Keep the count and require an unambiguous family on *both* sides of
    # the colon. Never infer a total from the currently rendered page.
    database = re.fullmatch(
        r"(" + family + r" (?:size|weight|specification) (?:database|comparison|list))"
        r"(?: for [a-z]{2,18}(?: [a-z]{2,18}){0,2})?",
        section,
    )
    if database:
        declared = re.fullmatch(
            re.escape(database[1]) + r": ([1-9][0-9]{0,3}) (" + family + r")"
            r"(?: by [a-z ,&]{2,60})?",
            title,
        )
        if declared and not _BLOCKED.search(declared[2]):
            return True, int(declared[1])
    # An index can use its masthead for the section. In that case demand
    # the same leading noun in title and section, an explicit sizing
    # subject and a separate product-specific feature in the table.
    if (
        labels[0] == "product name"
        and re.fullmatch(noun + r" [a-z]{2,16}", section)
        and re.fullmatch(
            noun + r" (?:shape and size|size and shape|size|dimensions)"
            r" (?:[a-z]{3,16} )?(?:tool|chart|table|database)",
            title,
        )
        and not _BLOCKED.search(
            title.replace("shape and size", "size").replace("size and shape", "size")
        )
        and len({s.split(" (")[0] for s in labels if _MEASUREMENT.fullmatch(s)}) >= 2
        and any(
            re.fullmatch(
                r"(?:preferred |recommended )?"
                + noun
                + r" (?:grip|size|length|width|height|weight|mass|shape|dimensions)(?: \([a-z]{1,3}\))?",
                h,
            )
            for h in labels[1:]
        )
    ):
        return True, 0
    return False, 0


def family_in_scope(table: dict[str, Any], subject: str) -> bool:
    """The caller has independently checked a cross-language subject, if any."""
    if not re.fullmatch("[a-z]{3,24}", subject) or not model_menu(table):
        return False
    title = re.split(r" [|·—–-] ", str(table["page_title"]).casefold(), maxsplit=1)[0]
    words = _variants(subject)
    # A subject-only translation may return a singular while the visible
    # description uses both forms. Parse attested spellings in either direction.
    observed = re.findall("[a-z]{3,24}", title + " " + _normal(table["section"]))
    forms = words | {w for w in observed if subject in _variants(w)}
    match, total = _catalogue(
        frozenset(forms),
        _normal(table["section"]),
        _normal(table.get("caption") or ""),
        _normal(title),
        [_normal(h) for h in table["columns"]],
    )
    if not match:
        return False
    counts = table.get("product_keys")
    if (
        not isinstance(counts, list)
        or len(counts) != 2
        or any(type(c) is not int for c in counts)
        or not 1 <= counts[1] <= counts[0] <= MAX_SHORTLIST_ROWS
        or (total and counts[0] != total)
    ):
        raise ResearchStop("table_rows_incomplete", "needs_user_takeover")
    if counts[0] != counts[1]:
        raise ResearchStop("product_model_repeated", "needs_user_takeover")
    return True
