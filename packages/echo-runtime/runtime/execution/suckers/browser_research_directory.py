"""Bounded directory navigation before a user's explicit first-table request."""

from __future__ import annotations

import re
from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass, field

from runtime.execution.misc.ratio_goal import ratio_goal

from .browser_research_catalogue import (
    Shelf,
    archive_jump,
    collection_overview,
    counted_sections,
    dense_plural,
    english_index,
    newly_visible,
    reference_menu,
    reference_page,
    subject_title,
    tool_neighbours,
)
from .browser_research_listings import listing_options
from .browser_research_model import ARTICLE_GROUP, TOOLS_INDEX, ResearchPlanner
from .browser_research_rank import rank_categories
from .browser_research_reference import (
    archive_articles,
    archive_candidate,
    archive_label,
    blocked_direction,
    catalogue_candidate,
    catalogue_topics,
    chinese_columns,
    different_subject,
    inherited_menu,
    language_menu,
    local_reference,
    only_calculators,
    paired_titles,
    reference_label,
    repeated_field,
    section_links,
    table_choices,
)
from .browser_research_reference import overview as reference_overview
from .research_contract import ResearchStop, RunLog, fingerprint, line


@dataclass(frozen=True)
class DirectoryHop:
    parent: str
    label: str
    target: str
    sections: tuple[str, ...] = ()
    card_sha256: str = ""


@dataclass(frozen=True)
class DirectoryMenu:
    links: dict[str, str]
    cues: dict[str, str]

    indexes: dict[str, str] = field(default_factory=dict)
    joint_cues: frozenset[str] = frozenset()

    @classmethod
    def from_cards(
        cls,
        links: dict[str, str],
        cards: tuple[tuple[str, str, str], ...],
        indexes: tuple[tuple[str, str, str], ...] = (),
        joint_cues: tuple[tuple[str, str, str], ...] = (),
    ) -> DirectoryMenu:
        # Keep only exact bindings that survived scope and ambiguity checks.
        cues: dict[str, str] = {}
        conflicts: set[str] = set()
        for name, href, digest in (*cards, *indexes):
            if links.get(name) != href:
                continue
            if name in cues and cues[name] != digest:
                conflicts.add(name)
            cues[name] = digest
        verified = {k: v for k, v in cues.items() if k not in conflicts}
        groups = {s: h for s, url, h in indexes if verified.get(s) == h and links.get(s) == url}
        approved = {s: h for s, h in verified.items() if s not in groups}
        both = frozenset(
            s for s, url, h in joint_cues if approved.get(s) == h and links.get(s) == url
        )
        return cls(links, approved, groups, both)


_Observe = Callable[[str], dict[str, str] | DirectoryMenu]


def _menu_at(observe: _Observe, parent: str) -> DirectoryMenu:
    value = observe(parent)
    # An observer may reuse its mutable dictionaries. Never let the next
    # read, or a change during a vote, overwrite our original binding.
    if isinstance(value, DirectoryMenu):
        return DirectoryMenu(
            dict(value.links), dict(value.cues), dict(value.indexes), value.joint_cues
        )
    return DirectoryMenu(dict(value), {})


_TABLE_INDEX = re.compile(
    r"reference tables|data tables|lookup tables|table index|"
    r"(?!(?:request|upload|submit|remove|delete|sign|change|apply|manage|download) )"
    r"(?:[a-z]{3,16} ){0,2}conversion (?:tables|charts)|"
    r"数据表目录|表格目录|参考表格|换算表大全",
    re.I | re.ASCII,
)

_PREFERENCES = re.compile(
    r"(?:(?:choose|select|change|switch) (?:your )?)?(?:language|locale)(?: selector)?"
    r"|(?:选择|選擇|切换|切換)?(?:语言|語言)(?:选择|選擇|切换|切換)?",
    re.I,
)

_BROWSE = re.compile(
    r"\b(?:browse|explore|directory|documentation|catalog(?:ue)?|reference|index|sitemap|docs)\b"
    r"|浏览|探索|文档|清单|目录|索引|分类|导航",
    re.I,
)
_UTILITY = re.compile(
    r"^(?:home|about(?: us)?|legal|contact(?: us)?|privacy|terms|support|faq|首页|关于我们|联系我们)$",
    re.I,
)


def _branches(
    links: dict[str, str], seen: set[str], hints: frozenset[str] = frozenset()
) -> list[str]:
    """Show the model one informative label per unvisited destination."""

    def quality(name: str) -> tuple[bool, bool, int]:
        # A directory can link to one table with a heading, a teaser and
        # a range of preview values. Prefer the actual topical label.
        if not hints:
            return False, False, len(name)
        words = set(re.findall(r"[a-z]{3,}", name.casefold()))
        subject = any(w in hints or (w.endswith("s") and w[:-1] in hints) for w in words)
        summary = bool(re.search(r"[\d,，。…;；–]|[.!?。！？]$", name))
        return subject, not summary, len(name)

    names: dict[str, str] = {}
    for name, url in links.items():
        if url in seen:
            continue
        prior = names.get(url)
        if prior is None or quality(name) > quality(prior):
            names[url] = name
    return sorted(names.values(), key=lambda s: (bool(_UTILITY.search(s)), not _BROWSE.search(s)))


def _all_items(links: dict[str, str], seen: set[str], subject: str) -> list[str]:
    """An explicit full-list label can be a second link to a generic category.

    Look at the original visible labels before collapsing destinations. A
    qualified list or article containing the same noun isn't the whole set.
    """
    noun = re.escape(subject)
    if re.fullmatch(r"[a-zA-Z]{3,24}(?: [a-zA-Z]{2,24}){0,2}", subject):
        # A full-list caption can be a separate call to action, with
        # punctuation, a count and a regular plural of the column name.
        plural = noun if subject.lower().endswith("s") else noun + "s"
        form = noun if plural == noun else plural + "?"
        action = r"(?:(?:see|view|browse|explore|show) )?all:? (?:the )?(?:[1-9]\d{0,5} )?"
        pattern = rf"(?:{action}{form}|compare all {plural} in (?:a single|one) table)(?: ?→)?"
    elif re.fullmatch(r"[\u3400-\u9fff]{2,12}", subject):
        pattern = rf"(?:查看|浏览|显示)?(?:全部|所有)(?:\s*[1-9]\d{{0,5}}\s*[个款种项本座部家支名])?{noun}"
    else:
        return []
    visible = re.compile(pattern, re.I | re.ASCII)
    return [k for k, v in links.items() if v not in seen and visible.fullmatch(k)]


def _joint_overview(links: dict[str, str], seen: set[str], subject: str) -> list[str]:
    """Retain evidence from aliases before reducing a menu to one name per URL.

    The actual selection is still a visible caption, checked again at
    navigation and on replay. Neither a noun nor a count can supply a URL.
    """
    titles = _all_items(links, seen, subject)
    if not titles and re.fullmatch(r"[\u3400-\u9fff]{2,9}", subject):
        # An abbreviated Chinese section name can end with the first field.
        # Accept a longer table title only when the shorter visible title
        # independently points at exactly the same destination.
        caption = re.compile(
            r"([\u3400-\u9fff]{1,6}" + re.escape(subject) + r")"
            r"[\u3400-\u9fff]{0,6}(?:对照|一览|换算|统计|时间|数据|对比)表(?: ?→)?"
        )
        titles = [
            name
            for name, href in links.items()
            if href not in seen
            and (match := caption.fullmatch(name))
            and links.get(match[1]) == href
        ]
    # Multiple aliases for one page agree. Competing destinations require
    # the normal comparison, even when both say they include everything.
    return titles[:1] if len({links[name] for name in titles}) == 1 else []


def _same_entry(menu: DirectoryMenu, name: str, alias: str) -> bool:
    """A casing-only alias must agree on both the destination and every cue."""
    return (
        name.isascii()
        and alias.isascii()
        and name.casefold() == alias.casefold()
        and menu.links[name] == menu.links[alias]
        and menu.cues.get(name) == menu.cues.get(alias)
        and menu.indexes.get(name) == menu.indexes.get(alias)
    )


def _visible_branches(
    menu: DirectoryMenu,
    seen: set[str],
    hints: frozenset[str],
    fields: tuple[str, ...],
) -> list[str]:
    """Keep a direct heading clue when a longer alias would otherwise hide it."""
    labels = _branches(menu.links, seen, hints)
    if not fields or len(labels) <= 48 or len(menu.links) == len(labels):
        return labels
    originals = [name for name, url in menu.links.items() if url not in seen]
    if len(originals) == len(labels):
        return labels
    choices = _column_titles(originals, fields)
    if len(choices) == 1 and (choice := choices[0]) not in labels:
        url = menu.links[choice]
        return [choice if menu.links[name] == url else name for name in labels]
    return labels


def _propose_listing(
    menu: DirectoryMenu,
    labels: list[str],
    columns: tuple[str, ...],
    planner: ResearchPlanner,
    log: RunLog,
    *,
    preview: bool,
) -> str:
    """Keep a visible table index in play beside a one-field article teaser."""
    if paired_titles(labels, columns):
        return ""
    if preview and menu.joint_cues.intersection(labels):
        return ""
    options = listing_options(labels, columns)
    if not options.register and not (preview and options.glossary and menu.cues):
        return ""
    # Preserve a stronger subject match, even when its title is longer than
    # the register. A neutral heading can occur in an unrelated directory.
    primary = _column_titles(labels, columns)
    if set(primary) - {options.register, options.glossary}:
        return ""
    choice = planner.choose_listing(columns, options, log)
    if choice and (choice not in labels or choice not in (options.register, options.glossary)):
        raise ResearchStop("ambiguous_target", "needs_user_takeover")
    return choice


def _index_titles(menu: DirectoryMenu, labels: list[str]) -> list[str]:
    """Retain a verified section title even when a longer teaser shares its href.

    Only a single indexed spelling can replace a plain alias. A named
    destination or a specific field match is considered before this ballot.
    """
    by_url: dict[str, list[str]] = {}
    for name in menu.indexes:
        if name in menu.links:
            by_url.setdefault(menu.links[name], []).append(name)
    groups = []
    for label in labels:
        names = by_url.get(menu.links[label], [])
        if len(names) == 1:
            groups.append(names[0])
        elif label in names:
            groups.append(label)
    return groups


def _table_index(menu: DirectoryMenu, seen: set[str]) -> str:
    """Nominate a single visible index, preserving the original link spelling."""
    candidates = [
        s for s, href in menu.links.items() if href not in seen and _TABLE_INDEX.fullmatch(s)
    ]
    if not candidates:
        return ""
    # Navigation bars often shorten a descriptive catalogue title. Only
    # combine whole trailing words in a single chain. Different qualifiers
    # ("length", "weight") still compete even on the same destination.
    ordered = sorted(candidates, key=len, reverse=True)
    for full, short in zip(ordered, ordered[1:], strict=False):
        if _same_entry(menu, full, short):
            continue
        if not (
            full.isascii()
            and short.isascii()
            and full.casefold().endswith(" " + short.casefold())
            and menu.links[full] == menu.links[short]
            and not any(name in menu.cues or name in menu.indexes for name in (full, short))
        ):
            return ""
    return ordered[0]


def _unique(links: dict[str, str], wanted: str) -> str:
    found = [k for k in links if k.casefold() == wanted.casefold()]
    if len(found) > 1:
        raise ResearchStop("ambiguous_target", "needs_user_takeover")
    return found[0] if found else ""


def _selected_link(menu: DirectoryMenu, label: str, target: str, *, joint: bool) -> bool:
    """Only a selected visible spelling can survive a casing-only alias.

    A requested title still goes through _unique. In a two-heading lookup
    another rendering of the same caption must agree on URL and any card
    evidence. Never replace a missing caption by its case-folded alias.
    """
    if menu.links.get(label) != target:
        return False
    if joint and label.isascii():
        variants = [s for s in menu.links if s.casefold() == label.casefold()]
        if all(_same_entry(menu, label, s) for s in variants):
            return True
    return _unique(menu.links, label) == label


def _verify_link(
    parent: str,
    observed: _Observe,
    label: str,
    target: str,
    *,
    resume: bool,
    card_sha256: str = "",
    joint: bool = False,
) -> None:
    snapshot = _menu_at(observed, parent)
    if not _selected_link(snapshot, label, target, joint=joint) or (
        card_sha256 and (snapshot.indexes.get(label) or snapshot.cues.get(label)) != card_sha256
    ):
        raise ResearchStop(
            "checkpoint_source_changed" if resume else "page_changed", "needs_user_takeover"
        )


def _page_title(title: Callable[[], str]) -> str:
    value = line(title(), 100)
    return (
        "" if blocked_direction(value) or re.search(r"[:/\\](/|\\)|@|www\.", value, re.I) else value
    )


def _related(labels: list[str], terms: list[str]) -> list[str]:
    """Bind predictions to unique visible names. Never invent paths or branch on a URL."""

    def key(name: str) -> str:
        return re.sub(r"[\s_-]+", "", name.casefold())

    def related(label: str, term: str) -> bool:
        # A suggestion is a search hint, never the destination. Allow a
        # whole Chinese keyword or a final English noun ("Results" in
        # "Local Results"), never a partial Latin word or a numeric suffix.
        if re.fullmatch(r"[\u4e00-\u9fff]{2,12}", term):
            return term in label
        if not re.fullmatch("[a-z]{5,}", term):
            return False
        final = re.split(r"[\s_-]+", label.casefold())[-1]
        return final == term or final == term + "s"

    matches = []
    for term in terms:
        found = [label for label in labels if key(label) == key(term)]
        if not found:
            found = [label for label in labels if related(label, term.casefold())]
        if len(found) == 1 and found[0] not in matches:
            matches.append(found[0])
    return matches


def _topical(labels: list[str], hints: frozenset[str]) -> list[str]:
    """Notice a subject in a currently open menu before closing that menu."""
    if not hints:
        return []
    terms = {word for word in hints if re.fullmatch("[a-z]{4,28}", word)}
    if not terms:
        return []
    return [
        name
        for name in labels
        if any(
            word in terms or (word.endswith("s") and word[:-1] in terms)
            for word in re.findall(r"\b[a-z]+\b", name.casefold())
        )
    ]


def _article_options(labels: list[str], columns: tuple[str, ...], parent: str) -> list[str]:
    """Distinguish a tagged article index from the posts in one selected tag."""
    if (
        not 8 <= len(labels) <= 48
        or len(columns) != 2
        or any(not re.fullmatch(r"[a-zA-Z][a-zA-Z ,'-]{1,62}", s) for s in columns)
    ):
        return []
    if not (
        ARTICLE_GROUP.fullmatch(parent)
        or re.search(r"\b(?:blog|articles|tutorials|guides)\b", parent, re.I)
    ):
        return []
    sections = [name for name in labels if ARTICLE_GROUP.fullmatch(name)]
    headlines = [
        name for name in labels if len(name) >= 20 and name.count(" ") >= 3 and name not in sections
    ]
    if not 3 <= len(sections) <= 24 or len(headlines) < 4:
        return []
    if ARTICLE_GROUP.fullmatch(parent):
        return headlines
    # Prefer a heading literally present in one headline to an intermediate
    # category only when the text occurs as a complete phrase.
    return _headline_match(headlines, columns) or sections


def _headline_match(labels: list[str], columns: tuple[str, ...]) -> list[str]:
    possible: set[str] = set()
    for column in columns:
        if not re.fullmatch(r"[A-Za-z]{3,24}(?: [A-Za-z]{2,24}){1,2}", column):
            continue
        rx = re.compile(r"\b" + re.escape(column) + r"\b", re.I | re.ASCII)
        possible.update(s for s in labels if rx.search(s))
    return list(possible) if len(possible) == 1 else []


def _card_title(labels: list[str], columns: tuple[str, ...]) -> list[str]:
    """Break a tie among card descriptions using both complete sets of words.

    A title can reverse the words of a measurement. Only consider plain
    English headings, with independent clues and no setting or number to
    drop. Preserve the whole ballot on ambiguous evidence.
    """
    if len(columns) != 2 or len(labels) < 2:
        return labels
    fields = []
    for heading in columns:
        if not re.fullmatch(r"[A-Za-z]{1,24}(?: [A-Za-z]{1,24}){0,5}", heading):
            return labels
        terms = set(heading.lower().split()) - {"of", "a", "an", "the"}
        if not terms or any(len(t) < 3 for t in terms):
            return labels
        fields.append(terms)
    needed = fields[0] | fields[1]
    if len(needed) < 3 or not fields[0].isdisjoint(fields[1]):
        return labels

    def root(term: str) -> str:
        if len(term) >= 5 and not term.endswith(("ss", "us", "is")):
            return term.removesuffix("s")
        return term

    clues = {root(t) for t in needed}
    if len(clues) != len(needed):
        return labels
    hits = []
    for label in labels:
        words = {root(w) for w in re.findall(r"\b[a-z]{3,25}\b", label.lower(), re.ASCII)}
        if clues <= words:
            hits.append(label)
    return hits if len(hits) == 1 else labels


def _column_titles(labels: list[str], columns: tuple[str, ...]) -> list[str]:
    """Find two distinct field names or a complete leading name.

    These are proposals only. A model must still accept each link and the live
    table must contain both requested headings, exactly once each.
    """
    if paired := paired_titles(labels, columns):
        return paired
    guesses = []
    for term in columns:
        if not re.fullmatch(r"[A-Za-z]{4,24}(?: [A-Za-z]{2,24}){0,2}|[\u3400-\u9fff]{2,9}", term):
            continue
        suffix = (
            (r"(?!\w)" if term.casefold().endswith("s") else r"s?(?!\w)") if term.isascii() else ""
        )
        matcher = re.compile(re.escape(term) + suffix, re.I | re.ASCII)
        hits = [name for name in labels if matcher.match(name)]
        if len(hits) == 1 and hits[0] not in guesses:
            guesses.append(hits[0])
    if guesses or len(columns) != 2:
        return guesses

    if entry := reference_label(labels, columns):
        return [entry]
    if repeated := repeated_field(labels, columns):
        return [repeated]

    # A numbered index can put the count before the name of the table.
    # A multi-word label may also omit a parenthesised qualifier from its
    # heading. These are only navigation clues. Never relax the live column
    # match, infer a destination, or choose among competing qualifiers.
    primary, other = columns
    # Parallel forms such as “春季票价 / 秋季票价” can share a noun
    # with the other heading (“票价说明”). A single labelled index is
    # only a proposed link, never a replacement for either full heading.
    halves = re.split(r"\s*[/／]\s*", primary)
    if (
        len(halves) == 2
        and halves[0] != halves[1]
        and all(re.fullmatch(r"[\u3400-\u9fff]{3,12}", h) for h in halves)
    ):
        common = next(
            (
                halves[0][-n:]
                for n in range(min(map(len, halves)) - 1, 1, -1)
                if halves[1].endswith(halves[0][-n:]) and other.startswith(halves[0][-n:])
            ),
            "",
        )
        hits = [
            label
            for label in labels
            if common and re.search(re.escape(common) + r"(?:一览|对照|查询)?表$", label)
        ]
        if len(hits) == 1:
            return hits
    if re.fullmatch(r"[\u3400-\u9fff]{2,9}", primary):
        title = re.compile(
            r"^[0-9一二三四五六七八九十百千万两〇零]{1,6}"
            + re.escape(primary)
            + r"(?:一览|对照|查询)?表$"
        )
    elif label := re.fullmatch(r"([A-Za-z]{3,24} [A-Za-z]{3,24}) \([A-Z]{2,3}\)", primary):
        stem = label[1]
        title = re.compile(
            r"(?<!\w)"
            + re.escape(stem)
            + (r"(?!\w)" if stem.casefold().endswith("s") else r"s?(?!\w)"),
            re.I | re.ASCII,
        )
    else:
        return []
    hits = [s for s in labels if title.search(s)]
    return hits if len(hits) == 1 and primary.casefold() != other.casefold() else []


def _without_examples(labels: list[str], columns: tuple[str, ...]) -> list[str]:
    """Recognize a long series of numeric examples sharing one label pattern.

    Preserve years, model numbers and other explicit numbers in the question.
    If no dominant pattern is present, keep the existing full menu scan.
    """
    if len(labels) <= 48 or any(c.isnumeric() for c in "".join(columns)):
        return []
    sample = re.compile(r"^(?:[0-9]{1,6}(?:[.,][0-9]{1,5})?|[¼½¾⅐-⅞])\s+(\w.{0,60})$")
    tails = {s: m[1].casefold() for s in labels if (m := sample.fullmatch(s))}
    counts = Counter(tails.values())
    if max(counts.values(), default=0) < max(12, len(labels) // 3):
        return []
    keep = [s for s in labels if s not in tails or counts[tails[s]] < 3]
    return keep if 3 <= len(keep) <= 36 and sum(map(len, keep)) <= 1500 else []


def _compare_field_groups(
    planner: ResearchPlanner, heading: str, names: list[str], log: RunLog
) -> list[str]:
    """Keep the prompt small when a menu would need a fifth batch.

    The original group scan is still available after an invalid comparison.
    Only complete selections count. Reserve calls for navigation and reading.
    """
    finalists = []
    try:
        for start in range(0, len(names), 12):
            if log.model_calls > 16:
                return []
            group = names[start : start + 12]
            picked = planner.table_subject(heading, group, log)
            if not picked:
                return []
            if picked not in group:
                raise ResearchStop("ambiguous_target", "needs_user_takeover")
            finalists.append(picked)
        ordered = planner.field_candidates(heading, finalists, log)
        if not ordered:
            return []
        if len(ordered) != 2 or len(set(ordered)) != 2 or not set(ordered).issubset(finalists):
            raise ResearchStop("ambiguous_target", "needs_user_takeover")
        # Use one candidate only. If that page lacks the field, take a fresh
        # vote across the remaining menu instead of following a weak runner-up.
        return ordered[:1]
    except ResearchStop as exc:
        if exc.code != "invalid_model_plan":
            raise
        return []


def directory_path(
    home: str,
    wanted: str,
    planner: ResearchPlanner,
    log: RunLog,
    *,
    observe: _Observe,
    visit: Callable[[str, bool], None],
    menu: Callable[[str], list[str]],
    expand: Callable[[str, str, bool], None],
    leave: Callable[[str], None],
    title: Callable[[], str],
    columns: tuple[str, ...] = (),
    hints: frozenset[str] = frozenset(),
    objective: str = "",
    joint: bool = False,
    selected: Callable[[tuple[DirectoryHop, ...]], None] | None = None,
    table_here: Callable[[str], bool] | None = None,
    saved: tuple[DirectoryHop, ...] = (),
) -> tuple[DirectoryHop, ...]:
    """Walk from the actual directory, never a URL inferred from the question.

    A named destination must match the actual link. In a site-wide lookup
    even an exact link label never substitutes for inspecting the table.
    Re-entry checks each link in that branch before reading the saved data.
    """
    # Other named columns guide exploration only. The original heading
    # remains the condition for selecting and revalidating a table.
    subject = "Data columns " + " and ".join(columns) if len(columns) > 1 else wanted
    # A field is a property, not necessarily the subject of a link. A
    # unique suffix such as "Clock in seconds" should not win over the
    # rest of the directory without asking the planner.
    by_column = table_here is not None and columns == (wanted,) and not objective
    if joint and (not table_here or len(columns) != 2 or wanted != columns[0] or objective):
        raise ResearchStop("unsupported_table_request", "needs_user_takeover")
    pair = ratio_goal(objective) if table_here and objective else None
    if pair:
        subject = "Data for " + " and ".join((wanted, *pair.quantities))
    current = home
    first_event = len(log.events)
    seen = {home}
    expanded: set[tuple[str, str]] = set()
    if saved:
        for n, hop in enumerate(saved, 1):
            log.gate()
            final = n == len(saved)
            if (
                n > 4
                or current != hop.parent
                or hop.target in seen
                or (not table_here and (hop.label.casefold() == wanted.casefold()) != final)
            ):
                raise ResearchStop("checkpoint_source_changed", "needs_user_takeover")
            for section in hop.sections:
                if (current, section) in expanded or len(expanded) >= 4:
                    raise ResearchStop("checkpoint_source_changed", "needs_user_takeover")
                expand(current, section, True)
                expanded.add((current, section))
            try:
                _verify_link(
                    current,
                    observe,
                    hop.label,
                    hop.target,
                    resume=True,
                    card_sha256=hop.card_sha256,
                    joint=joint,
                )
            except ResearchStop as exc:
                if exc.code == "checkpoint_source_changed":
                    log.add("recheck_directory_changed", depth=n)
                raise
            leave(current)
            # A card proves its description, not which title was followed.
            # Keep both witnesses when a column lookup used a labelled card.
            evidence = {}
            if hop.card_sha256:
                evidence["card_evidence"] = hop.card_sha256[:12]
            if joint:
                evidence["link_id"] = fingerprint(hop.label)[:12]
            log.add("recheck_directory_link", depth=n, **evidence)
            # The saved landing is always freshly loaded by _revalidate.
            if not final:
                visit(hop.target, False)
            current = hop.target
            seen.add(current)
        return saved

    path: list[DirectoryHop] = []
    reopen: tuple[str, ...] = ()
    pending: list[tuple[str, str]] = []
    previous_cards: dict[str, dict[str, tuple[str, str]]] = {}
    ancestors: dict[str, dict[str, str]] = {}
    misses: dict[str, list[str]] = {}
    topic_cache: dict[str, list[str]] = {}
    ballots: dict[str, tuple[str, ...]] = {}
    tried_ranking = False
    concepts: list[str] | None = None
    article_terms: frozenset[str] | None = None
    articles: set[str] = set()
    if table_here and table_here(home):
        return ()
    for _ in range(8):
        log.gate()
        if len(seen) > 4:
            break
        # A fresh visit after a dead end collapses any local menus. Only
        # replay this parent's verified disclosures, then read its links
        # again. Preserve the opens in the eventual checkpoint as well.
        opened = list(reopen)
        reopen = ()
        hidden_before: dict[str, str] = {}
        for name in opened:
            log.gate()
            if joint and name == opened[-1]:
                hidden_before = _menu_at(observe, current).links
            expand(current, name, False)
        # A verified directory may have its own catalogue of cards. A
        # caption on a sibling or a previous page never describes this link.
        preview = current == home or (
            joint
            and bool(path and (path[-1].card_sha256 or _TABLE_INDEX.fullmatch(path[-1].label)))
        )
        snapshot = _menu_at(observe, current)
        links = snapshot.links
        exact = _unique(links, wanted)
        exposed: list[str] = []
        if joint and hidden_before:
            exposed = newly_visible(hidden_before, _branches(links, seen, hints), links)
        while not exact and not exposed and len(expanded) < 4:
            visible: list[str] = []
            # Prefer an already visible directory entry with the requested
            # subject. Do not ask the planner to open unrelated menus first.
            if table_here:
                visible = _visible_branches(snapshot, seen, hints, columns if joint else ())
                if (
                    (by_column or joint)
                    and preview
                    and any(label in snapshot.cues for label in visible)
                ):
                    break
                if joint and chinese_columns(columns):
                    if not path and catalogue_candidate(columns, visible):
                        break
                    if path and (
                        local_reference(columns, visible, path[-1].label)
                        or any(re.search(r"[\u3400-\u9fff]", s) for s in visible)
                        and catalogue_topics(columns, path[-1].label, visible)
                    ):
                        break
                if joint and path and _article_options(visible, columns, path[-1].label):
                    break
                # A visible edition, inventory or qualified topic already has a bounded
                # ballot below. Do not open unrelated drawers before that vote.
                # In particular, a drawer can displace a perfectly usable link.
                if joint and (
                    (not path and not snapshot.indexes and english_index(columns, visible, links))
                    or (
                        path
                        and (
                            dense_plural(columns, visible)
                            or (
                                path[-1].label.casefold() in {"en", "english"}
                                and collection_overview(visible)
                            )
                        )
                    )
                ):
                    break
                if joint and (
                    _column_titles(visible, columns) or _joint_overview(links, seen, wanted)
                ):
                    break
                if (not by_column and not joint and _related(visible, [wanted])) or len(
                    _topical(visible, hints)
                ) == 1:
                    break
                # A complete catalogue can already be in view. Opening all
                # auxiliary menus first may displace relevant titles, exceed
                # the link cap, or create a new ambiguous binding.
                if (
                    objective
                    and current == home
                    and len(columns) == 2
                    and not tried_ranking
                    and 49 <= len(visible) <= 100
                    and sum(map(len, visible)) <= 4700
                    and _page_title(title)
                ):
                    log.add("directory_visible", links=len(visible))
                    break
            language = ""
            names = [s for s in menu(current) if (current, s) not in expanded]
            if joint:
                # Language/locale selectors can be the
                # only disclosures on a page. They are not directories.
                names = [
                    s
                    for s in names
                    if not _PREFERENCES.fullmatch(s) or _column_titles([s], columns)
                ]
                if len(primary_sections := _column_titles(names, columns)) == 1:
                    names = primary_sections
                elif not path and (references := reference_menu(columns, visible, names)):
                    names = references
                elif (
                    not path
                    and not pending
                    and len(visible) > 48
                    and 3 <= len(_index_titles(snapshot, visible)) <= 24
                ):
                    break
                elif path:
                    language = language_menu(columns, path[-1].label, visible, names)
                elif chinese_columns(columns) and not any(
                    re.search(r"[\u3400-\u9fff]", s) for s in visible
                ):
                    # Open a resource section before an unrelated global preference menu.
                    indexes = [
                        s for s in names if s.casefold() in {"resources", "reference", "tools"}
                    ]
                    if len(indexes) == 1:
                        names = indexes
            if not names:
                break
            if language:
                section = (
                    language
                    if planner.reference_language(language, log, menu=True, columns=columns)
                    else ""
                )
            else:
                section = planner.directory_section(
                    subject,
                    names,
                    log,
                    context=_page_title(title) if table_here else "",
                    primary=wanted,
                )
            if not section:
                break
            if section not in names:
                raise ResearchStop("ambiguous_target", "needs_user_takeover")
            log.gate()
            expand(current, section, False)
            opened.append(section)
            expanded.add((current, section))
            hidden_before = links
            snapshot = _menu_at(observe, current)
            links = snapshot.links
            exact = _unique(links, wanted)
            if joint:
                exposed = newly_visible(hidden_before, _branches(links, seen, hints), links)
        labels = (
            [key for key, target in links.items() if target not in seen]
            if exact
            else _visible_branches(snapshot, seen, hints, columns if joint else ())
        )
        if table_here and exact not in labels:
            exact = ""
        if exact and exact not in labels:
            raise ResearchStop("ambiguous_target", "needs_user_takeover")
        context = ""
        promoted: dict[str, str] = {}
        listing = ""
        if (
            joint
            and not exact
            and not pending
            and not exposed
            and (current == home or len(labels) > 48)
        ):
            listing = _propose_listing(snapshot, labels, columns, planner, log, preview=preview)
            if listing:
                labels = [listing]
        if (by_column or joint) and preview and not pending:
            cards = {name: (links[name], digest) for name, digest in snapshot.cues.items()}
            if current in previous_cards and previous_cards[current] != cards:
                raise ResearchStop("page_changed", "needs_user_takeover")
            combined = (
                [s for s in labels if s in snapshot.joint_cues]
                if joint and snapshot.joint_cues and not paired_titles(labels, columns)
                else []
            )
            if not exact and (
                listing or combined or not (joint and _column_titles(labels, columns))
            ):
                likely = [name for name in (combined or labels) if name in cards]
                if 0 < len(likely) <= 8:
                    # Let the planner compare eligible titles. A visible
                    # description never supplies an address or a table row.
                    previous_cards[current] = cards
                    if joint:
                        likely = _card_title(likely, columns)
                    promoted = {name: snapshot.cues[name] for name in likely}
                    labels = likely
                    log.add("directory_preview", links=len(likely))
        if (
            exposed
            and not exact
            and not pending
            and not promoted
            and not _column_titles(labels, columns)
            and set(exposed).issubset(labels)
        ):
            labels = exposed
            log.add("directory_disclosed", links=len(labels))
        reading = any(hop.target in articles for hop in path)
        if joint and path and not exact and not pending and not promoted and not listing:
            article_options = _article_options(labels, columns, path[-1].label)
            if not article_options and reading and not _column_titles(labels, columns):
                article_options = _headline_match(labels, columns)
            if article_options and not _column_titles(labels, columns):
                labels = article_options
                articles.update(links[s] for s in labels)
                reading = True
                log.add("directory_articles", candidates=len(labels))
        if (
            joint
            and current == home
            and not exact
            and not pending
            and not promoted
            and 12 <= len(labels) <= 48
            and all(re.fullmatch(r"[A-Za-z]{3,24}(?: [A-Za-z]{2,24}){0,2}", c) for c in columns)
            and sum(len(s) >= 40 and s.count(" ") >= 4 for s in labels) >= 4
            and not _column_titles(labels, columns)
        ):
            # In a feed, a subject can be buried in a headline. Infer
            # keywords from the two headings alone, at most once per run.
            # Re-match against the fresh, unvisited titles on every return.
            if article_terms is None and log.model_calls <= 24:
                try:
                    article_terms = planner.article_topics(columns, log)
                except ResearchStop as exc:
                    if exc.code != "invalid_model_plan":
                        raise
                    article_terms = frozenset()
            matches = _topical(labels, article_terms or frozenset())
            if 1 <= len(matches) <= 4:
                labels = matches
                reading = True
                articles.update(links[s] for s in matches)
                log.add("directory_article_hint", candidates=len(matches))
        collection = joint and any(archive_label(step.label) for step in path)
        catalogue = ""
        reference = False
        recovered_index = False
        if (
            joint
            and not exact
            and not pending
            and not promoted
            and current == home
            and len(labels) > 48
        ):
            groups = _index_titles(snapshot, labels)
            # A few generic navigation headings can sit above a much
            # larger, consistent catalogue of counted families.
            if (
                3 <= len(groups) <= 24
                and not _column_titles(labels, columns)
                and len(counted_sections(columns, labels, links)) <= 2 * len(groups)
            ):
                # The visible navigation is organized into sections, each
                # with a partial preview. Compare the sections first.
                recovered_index = (
                    len(groups) >= 6
                    and sum(name not in labels for name in groups) * 2 >= len(groups)
                    and all(s.isascii() for s in [*columns, *groups])
                )
                labels = groups
                reference = (
                    bool(re.search(r"[\u3400-\u9fff]", "".join(columns)))
                    and sum(bool(re.search(r"[\u3400-\u9fff]", s)) for s in groups)
                    > len(groups) // 2
                )
                log.add("directory_indexes", links=len(labels))
            elif (
                not groups
                and not _column_titles(labels, columns)
                and (options := _without_examples(labels, columns))
            ):
                labels = options
                reference = True
                log.add("directory_examples", links=len(labels))
        if (
            joint
            and preview
            and current != home
            and not exact
            and not pending
            and not promoted
            and len(labels) > 1
            and not _column_titles(labels, columns)
            and all(re.fullmatch(r"[\u3400-\u9fff]{2,12}", c) for c in columns)
        ):
            # At a nested Chinese index the requested headings can share
            # a concept that names both a section and an article inside it.
            # Never feed the model the article text or a URL to generate
            # these keywords. Ground them again at each level.
            indexed = [name for name in labels if name in snapshot.indexes]
            if concepts is None and 2 <= len(indexed) <= 24 and log.model_calls <= 24:
                try:
                    concepts = planner.column_concepts(columns, log)
                except ResearchStop as exc:
                    if exc.code != "invalid_model_plan":
                        raise
                    concepts = []
            if concepts:
                options = indexed if len(indexed) >= 2 else labels
                guesses = _related(options, concepts)
                if len(guesses) == 1:
                    labels = guesses
                    log.add("directory_topic_hint", candidates=1)
        if joint:
            # A fresh page can repeat the global header from its parent.
            # Suppress only identical label/address pairs. A live card,
            # named target or heading clue takes precedence over this hint.
            ancestors[current] = dict(links)
            if (
                path
                and not exact
                and not pending
                and not promoted
                and not listing
                and not reading
                and not snapshot.cues
                and not snapshot.indexes
                and not _column_titles(labels, columns)
                and not _topical(labels, hints)
            ):
                earlier = ancestors[path[-1].parent]
                local = section_links(labels, links, earlier, columns, collection=collection)
                if inherited_menu(labels, links, earlier, columns):
                    # This page did not contain the table. Every remaining
                    # choice was already visible at the parent. Re-read that
                    # parent before considering any of its other branches.
                    log.add("directory_repeated_menu", links=len(labels))
                    labels = []
                elif local:
                    log.add("directory_local_links", links=len(labels), candidates=len(local))
                    labels = local
                if collection and (specific := archive_articles(path[-1].label, labels, columns)):
                    log.add(
                        "directory_archive_articles", links=len(labels), candidates=len(specific)
                    )
                    labels = specific
        if (
            joint
            and not exact
            and not pending
            and not promoted
            and not reading
            and not listing
            and not reference
            and (alternatives := different_subject(labels, misses.get(current, []), columns))
        ):
            labels = alternatives
            log.add("directory_different_subject", candidates=len(labels))

        if table_here and not exact and not pending and not promoted and not listing:
            # In a large menu, don't let a generic category alias or an
            # article win over an explicit inventory of the requested items.
            inventory = _joint_overview(links, seen, wanted) if joint else []
            if pair and len(labels) > 48:
                inventory = _all_items(links, seen, wanted)
            candidates = inventory if len(inventory) == 1 else _related(labels, [wanted])
            leading = _column_titles(labels, columns) if joint else []
            if joint and not leading and len(inventory) == 1:
                leading = inventory
            if (
                joint
                and current == home
                and only_calculators(leading)
                and (index := _table_index(snapshot, seen))
                and any(links[name] == links[index] for name in labels)
            ):
                # Let the model decide on the index before trying the utility.
                # The latter remains a candidate if we come back empty-handed.
                labels = [index]
                log.add("directory_table_index", candidates=1)
            elif len(leading) == 1:
                labels = leading
                log.add("directory_topic_hint", candidates=1)
            elif not by_column and not joint and len(candidates) == 1:
                context = _page_title(title)
                labels = candidates
                log.add("directory_subject", candidates=1)
            elif len(matches := _topical(labels, hints)) == 1:
                # A subject within a longer name is only a suggestion.
                # The model can reject this link before navigation.
                labels = matches
                log.add("directory_topic_hint", candidates=1)
            elif (
                joint
                and current == home
                and not leading
                and not reference
                and not reading
                and not snapshot.indexes
                and not snapshot.cues
                and not _topical(labels, hints)
                and (
                    catalogue := archive_candidate(
                        labels, links, columns, returned=bool(misses.get(current))
                    )
                )
            ):
                labels = [catalogue]
                log.add("directory_archive", candidates=1)
            elif (
                joint
                and current == home
                and not leading
                and not reference
                and not reading
                and not snapshot.indexes
                and len(labels) > 48
            ):
                # On a busy landing page an explicit table directory takes
                # precedence over applications that can compute the same units.
                if index := _table_index(snapshot, seen):
                    labels = [index]
                    log.add("directory_table_index", candidates=1)
                elif choices := table_choices(columns, labels):
                    labels = choices
                    log.add("directory_subjects", candidates=len(labels))
            elif (
                joint
                and current == home
                and not leading
                and not reference
                and not reading
                and 12 <= len(labels) <= 48
                and any(re.search(r"[\u3400-\u9fff]", term) for term in columns)
                and not snapshot.indexes
            ):
                # A site's full tools index can be a second visible link to
                # the same place as a generic menu label. This only proposes
                # a visit, and never substitutes for either column check.
                indexes = [
                    label
                    for label, href in links.items()
                    if href not in seen and TOOLS_INDEX.fullmatch(label)
                ]
                if len(indexes) == 1:
                    labels = indexes
                    log.add("directory_full_index", candidates=1)
        if listing:
            label = listing
            log.add("directory_reference", candidates=1)
        elif pending:
            # We just returned to the same parent. Never reuse a changed
            # destination, including a name that now maps to another URL.
            label, href = pending.pop(0)
            if label not in labels or links.get(label) != href:
                raise ResearchStop("page_changed", "needs_user_takeover")
        else:
            families: list[Shelf] = []
            edition = ""
            jump = None
            check_section = False
            neighbours: list[str] = []
            if (
                joint
                and not exact
                and not reading
                and not reference
                and not promoted
                and len(labels) > 1
                and not _column_titles(labels, columns)
            ):
                # These are still original link texts. Never turn a category
                # name, an article topic or a predicted number into an href.
                if recovered_index and len(labels) >= 6:
                    families = [Shelf(name, name) for name in labels]
                elif current == home:
                    if not snapshot.indexes:
                        edition = english_index(columns, labels, links)
                    if not edition:
                        families = counted_sections(columns, labels, links)
                elif path:
                    parent = path[-1].label
                    if suggestion := reference_page(parent, labels):
                        check_section = True
                        labels = [suggestion]
                        log.add("directory_reference", candidates=1)
                    elif suggestion := subject_title(columns, labels):
                        labels = [suggestion]
                        log.add("directory_article_hint", candidates=1)
                    elif suggestion := dense_plural(columns, labels):
                        check_section = True
                        labels = [suggestion]
                        log.add("directory_topic_hint", candidates=1)
                    elif parent.casefold() in {"en", "english"} and (
                        suggestion := collection_overview(labels)
                    ):
                        labels = [suggestion]
                        log.add("directory_full_index", candidates=1)
                    else:
                        jump = archive_jump(current, columns, labels, links)
                        neighbours = tool_neighbours(parent, columns, labels)
            if edition:
                labels = [edition]
                log.add("directory_language")
            elif families:
                labels = [choice.label for choice in families]
                log.add("directory_families", candidates=len(labels))
            elif jump:
                labels = [jump[0]]
                log.add("directory_pagination", candidates=1)
            elif neighbours:
                labels = neighbours
                log.add("directory_tool_area", candidates=len(labels))
            elif len(labels) > 48 and exact:
                start = min(max(labels.index(exact) - 24, 0), len(labels) - 48)
                labels = labels[start : start + 48]
            elif len(labels) > 48:
                log.add("directory_scan", links=len(labels))
                context = _page_title(title)
                # Only cache predictions made from a title and a fixed field.
                # Re-read the actual menu on every visit and bind again.
                related = []
                if table_here and context and current == home and not tried_ranking:
                    tried_ranking = True
                    related = rank_categories(subject, labels, log)
                    if not related and objective:
                        try:
                            page = planner.directory_by_purpose(
                                objective, columns, context, labels, log
                            )
                        except ResearchStop as exc:
                            if exc.code != "invalid_model_plan":
                                raise
                            # Never salvage a partial name or change the user
                            # goal. The normal group-wise scan stays available.
                            page = ""
                            log.add("directory_goal_unresolved")
                        if page:
                            related = [page]
                            log.add("directory_goal", links=len(labels))
                if (
                    not related
                    and table_here
                    and context
                    and current == home
                    and len(seen) == 4
                    and columns
                ):
                    # The first three pages failed the actual heading check.
                    # Reclassify *only* still-visible, unvisited destinations.
                    # No extra page allowance and no addresses in the prompt.
                    by_subject = planner.table_subject(wanted, labels, log)
                    if by_subject:
                        related = [by_subject]
                        log.add("directory_reconsider", links=len(labels))
                if not related and table_here and context:
                    if context not in topic_cache:
                        try:
                            # Never lose the disambiguating field when
                            # predicting the subject of a two-column table.
                            clue = (
                                ("、" if re.search(r"[\u3400-\u9fff]", subject) else " and ").join(
                                    columns
                                )
                                if joint
                                else wanted
                            )
                            topic_cache[context] = planner.directory_topics(context, clue, log)
                        except ResearchStop as exc:
                            if exc.code != "invalid_model_plan":
                                raise
                            # The optional guess could not be parsed. Start the
                            # ordinary bounded comparison from scratch.
                            topic_cache[context] = []
                            log.add("directory_topics_unresolved")
                    related = _related(labels, topic_cache[context])
                if (
                    not related
                    and by_column
                    and context
                    and current == home
                    and len(seen) == 1
                    and log.model_calls <= 16
                    and 96 < len(labels) <= 120
                    and sum(map(len, labels)) <= 3000
                ):
                    # On the first visit only, name concrete objects before comparing small groups.
                    try:
                        extra = planner.directory_topics("", wanted, log, concrete=True)
                    except ResearchStop as exc:
                        if exc.code != "invalid_model_plan":
                            raise
                        extra = []
                    related = _related(labels, extra) or _compare_field_groups(
                        planner, wanted, labels, log
                    )
                    log.add("directory_field_groups", links=len(labels), candidates=len(related))
                if related:
                    if len(related) != len(set(related)) or not set(related).issubset(labels):
                        raise ResearchStop("ambiguous_target", "needs_user_takeover")
                    # A column can occur on any of the proposed topic pages.
                    # Try the other exact matches before going one level deeper.
                    pending = [(s, links[s]) for s in related[1:]]
                    log.add("directory_topics", links=len(labels), candidates=len(related))
                    labels = related[:1]
                else:
                    # Returning from an unsuccessful page removes at least
                    # one destination. Reuse only complete nominations for
                    # the exact menu and title as currently observed. The
                    # planner must still choose among the remaining links.
                    menu_key = (
                        fingerprint(
                            [
                                current,
                                context,
                                list(links.items()),
                                snapshot.cues,
                                snapshot.indexes,
                                opened,
                            ]
                        )
                        if joint
                        else ""
                    )
                    prior = ballots.get(menu_key, ())
                    short = [name for name in prior if name in labels]
                    reuse = bool(short)
                    if reuse:
                        log.add("directory_reuse", links=len(labels), candidates=len(short))
                        if len(short) == 1:
                            # A previous runner-up never authorizes a visit.
                            context = ""
                    incomplete = False
                    nominations: list[list[str]] = []
                    groups_to_scan = (
                        [] if reuse else [labels[i : i + 24] for i in range(0, len(labels), 24)]
                    )
                    for group in groups_to_scan:
                        try:
                            chosen = planner.directory_candidates(context, subject, group, log)
                        except ResearchStop as exc:
                            if not table_here or exc.code != "invalid_model_plan":
                                raise
                            # Discard the whole invalid vote. Never salvage a
                            # label or retry that group beyond its call budget.
                            incomplete = True
                            log.add("directory_group_unresolved")
                            continue
                        if not set(chosen).issubset(group):
                            raise ResearchStop("ambiguous_target", "needs_user_takeover")
                        nominations.append(chosen)
                        short.extend(chosen)
                    if incomplete and not short:
                        if not (by_column and path):
                            raise ResearchStop("invalid_model_plan", "needs_user_takeover")
                        # No grounded choice on a child page. Reopen the
                        # verified parent with this branch excluded.
                        log.add("directory_branch_unresolved")
                    if len(set(short)) != len(short) or not set(short).issubset(labels):
                        raise ResearchStop("ambiguous_target", "needs_user_takeover")
                    if joint and not incomplete and not reuse and len(short) > 1:
                        ballots[menu_key] = tuple(short)
                        # Two separate groups can nominate different subtypes
                        # while omitting the actual general topic. A new name
                        # always needs a fresh vote, including its negative case.
                        if (
                            current == home
                            and len(seen) == 1
                            and not _column_titles(labels, columns)
                        ):
                            overview = reference_overview(labels, nominations, columns)
                            if overview:
                                short = [overview]
                                context = ""
                                log.add("directory_topic_hint", candidates=1)
                    log.add("directory_shortlist", links=len(labels), candidates=len(short))
                    labels = short
            if catalogue:
                if not planner.browse_collection(catalogue, log):
                    raise ResearchStop("no_grounded_action", "needs_user_takeover")
                label = catalogue
            elif edition:
                if not planner.reference_language(edition, log, menu=False, columns=columns):
                    raise ResearchStop("no_grounded_action", "needs_user_takeover")
                label = edition
            elif families:
                label = planner.catalogue_section(columns, families, log)
            elif jump:
                number, sample = jump
                label = (
                    number
                    if planner.archive_page(columns, number, sample, log, catalogue=path[-1].label)
                    else ""
                )
            elif check_section:
                label = (
                    labels[0]
                    if planner.section_reference(path[-1].label, columns, labels[0], log)
                    else ""
                )
            elif neighbours:
                chosen_tools = planner.nearby_tools(columns, labels, log)
                if any(s not in labels for s in chosen_tools):
                    raise ResearchStop("ambiguous_target", "needs_user_takeover")
                pending = [(s, links[s]) for s in chosen_tools[1:]]
                label = chosen_tools[0] if chosen_tools else ""
            elif reference and len(labels) > 1:
                label = planner.directory_reference(columns, labels, log)
            elif (
                by_column
                and current == home
                and not exact
                and not context
                and not promoted
                and 2 <= len(labels) <= 48
            ):
                choices = planner.column_pages(wanted, labels, log)
                if (
                    not 1 <= len(choices) <= 3
                    or len(set(choices)) != len(choices)
                    or not set(choices).issubset(labels)
                ):
                    raise ResearchStop("ambiguous_target", "needs_user_takeover")
                label = choices[0]
                if len(choices) > 1:
                    pending = [(s, links[s]) for s in choices[1:]]
                    log.add("directory_shortlist", links=len(labels), candidates=len(choices))
            elif pair and labels and not exact:
                label = planner.comparison_link(
                    wanted, pair.quantities, labels, log, can_back=bool(path)
                )
            else:
                parent = path[-1].label if (by_column or joint) and path else ""
                ask = wanted if exact else subject
                if joint and parent and not exact and not context and len(labels) > 1:
                    # The checked parent can already name the table's subject.
                    # Ask about the remaining field within that section. This
                    # changes only the clue for a vote, never the table check.
                    remaining = [name for name in columns if not _column_titles([parent], (name,))]
                    if len(remaining) == 1:
                        ask = remaining[0]
                label = (
                    planner.directory_link(
                        ask,
                        labels,
                        log,
                        can_back=bool(path),
                        context=context,
                        primary=wanted,
                        columns=columns if (objective or joint) and table_here else (),
                        parent=parent,
                        reading=reading,
                        prior_misses=len(misses.get(current, ())) if joint else 0,
                        collection=collection,
                        caption=(
                            ("both" if labels[0] in snapshot.joint_cues else "related")
                            if joint and len(labels) == 1 and labels[0] in promoted
                            else None
                        ),
                    )
                    if labels
                    else ""
                )
        log.gate()
        if not label and not exact:
            if not path:
                if table_here and any(
                    e["action"] == "metric_other_year" for e in log.events[first_event:]
                ):
                    raise ResearchStop("metric_target_missing", "needs_user_takeover")
                raise ResearchStop("directory_target_missing", "needs_user_takeover")
            leave(current)
            previous = path.pop()
            current, reopen = previous.parent, previous.sections
            if joint:
                misses.setdefault(current, []).append(previous.label)
            log.add("directory_back")
            visit(current, False)
            continue
        if label not in labels or (exact and exact != label):
            raise ResearchStop("ambiguous_target", "needs_user_takeover")
        target = links[label]
        card = promoted.get(label) or snapshot.indexes.get(label, "")
        if joint and not card:
            # A wide directory can depend on the caption before the
            # label shortlist is built, including on an ordinary child.
            card = snapshot.cues.get(label, "")
        _verify_link(current, observe, label, target, resume=False, card_sha256=card, joint=joint)
        leave(current)
        step = DirectoryHop(current, label, target, tuple(opened), card)
        log.add(
            "directory_link",
            depth=len(path) + 1,
            link_id=fingerprint(label)[:12],
            matched=bool(exact),
            **({"card_evidence": card[:12]} if card else {}),
        )
        seen.add(target)
        try:
            visit(target, bool(exact) or table_here is not None)
        except ResearchStop as exc:
            # A dead exploratory branch can be abandoned. Never retry a
            # denial, an unsafe transition or the requested destination.
            if exc.code != "source_not_found" or (exact and not table_here):
                raise
            log.gate()
            log.add("directory_back", unavailable=True)
            reopen = step.sections
            visit(current, False)
            continue
        if selected:
            selected((*path, step))
        found = table_here(target) if table_here else bool(exact)
        if not found and (pending or len(promoted) > 1):
            leave(target)
            reopen = step.sections
            log.add("directory_back")
            visit(current, False)
            continue
        path.append(step)
        if found:
            log.add("directory_ready", depth=len(path))
            return tuple(path)
        current = target
    raise ResearchStop("off_topic_limit", "needs_user_takeover")
