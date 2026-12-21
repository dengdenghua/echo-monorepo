"""Keep explicit qualifiers attached to the right learning objective."""

from __future__ import annotations

import re


def terms(phrase: str) -> tuple[str, ...]:
    """Inflectional overlap suggests anchors. It never grants a page visit."""
    from .browser_reading_plan import _named_terms

    def root(term: str) -> str:
        if len(term) >= 5:
            term = term.removesuffix("e")
        # Action nouns such as "installation" and "documentation" have
        # already lost -ion. Compare the remaining stem to the base word.
        if len(term) >= 8 and term.endswith("at"):
            term = term[:-2]
        return re.sub(r"([a-z])\1$", r"\1", term)

    # In a coordinated filesystem phrase the two terms have the same
    # meaning. Elsewhere a directory may also be a catalogue of people.
    phrase = re.sub(r"\b(files? and )director(?:y|ies)\b", r"\1folder", phrase, flags=re.I)
    return tuple(root(t) for t in _named_terms(phrase) if len(t) > 1)


def preserve(goal: str, hints: tuple[str, ...]) -> tuple[str, ...]:
    """Recover an explicit English noun lost in decomposition, not a new action."""
    phrases = re.split(r"\s+(?:and(?: then)?|then)\s+|,\s+", goal, flags=re.I)
    if len(phrases) != len(hints) or not goal.isascii():
        return hints
    out = []
    for phrase, hint in zip(phrases, hints, strict=True):
        words, skill = terms(phrase), terms(hint)
        if skill and words[:1] == skill[:1] and set(skill) < set(words):
            hint = phrase
        out.append(hint)
    return tuple(out)


def _align_results(goal: str, hints: tuple[str, ...], titles: list[str]) -> tuple[str, ...]:
    """A pronoun can denote the result of the preceding action.

    Use the observed name of that result (draw -> drawing) only when
    the user did not repeat the object, there is exactly one such name,
    and every other explicit qualifier and action still matches in order.
    Do not silently choose between the source and the result.
    """
    if not goal.isascii() or not re.search(r"\b(?:it|them)\b", goal, re.I):
        return hints
    clauses = re.split(r"\s+(?:and(?: then)?|then)\s+|,\s+", goal, flags=re.I)
    if len(clauses) != len(hints) or len(clauses) < 2:
        return hints
    out = list(hints)
    for i, clause in enumerate(clauses[1:], 1):
        request = terms(clause)
        if len(request) < 2 or request[1] not in {"it", "them"}:
            continue
        original = terms(hints[i])
        if len(original) < 2 or original[0] != request[0]:
            continue
        before = [terms(s) for s in clauses[:i] if terms(s)]
        objects = {w for prev in before for w in prev[1:]}
        if not (set(original[1:]) - set(request) - objects):
            verbs = {prev[0] for prev in before}
            # A qualifying chapter with the original noun is an explicit
            # alternative. Do not choose between two possible antecedents.
            matches = []
            for title in titles:
                shown = terms(title)
                if (
                    len(shown) == len(request)
                    and shown[0] == request[0]
                    and shown[2:] == request[2:]
                    and shown[1] in (verbs | objects)
                ):
                    matches.append(title)
            if len(matches) == 1 and terms(matches[0])[1] in verbs:
                out[i] = matches[0]
    return tuple(out)


def align_literals(goal: str, hints: tuple[str, ...], titles: list[str]) -> tuple[str, ...]:
    """Prefer a complete verbatim path to translations of its chapter names.

    Only accept a full, ordered partition of the learner's own text into
    distinct observed labels, one per planned step. One partial match or
    a different step count leaves the semantic checks intact.
    """
    if goal.isascii() or len(hints) < 2:
        return _align_results(goal, hints, titles)
    pieces = tuple(s.strip() for s in re.split(r"并且|并|然后|再|接着|和|、", goal))
    if (
        len(pieces) == len(hints)
        and len(set(pieces)) == len(pieces)
        and all(s and s in titles for s in pieces)
    ):
        return pieces
    return hints


# A shared subject is particularly misleading when two people take opposite
# roles. Require an action and a matching object on both sides; "taking a
# photo" can be a perfectly good way to create one.
_AUTHOR = re.compile(
    r"^(?:(?:creat(?:e|ing)|mak(?:e|ing)|build(?:ing)?|design(?:ing)?|author(?:ing)?|"
    r"organiz(?:e|ing)|organis(?:e|ing)|schedul(?:e|ing)|host(?:ing)?|publish(?:ing)?|"
    r"launch(?:ing)?|set(?:ting)? up|arrang(?:e|ing))\s+|"
    r"(?:新建|创建|制作|设计|编制|发起|组织|举办|开设|安排|发布))"
)
_PARTICIPANT = re.compile(
    r"^(?:(?:tak(?:e|ing)|answer(?:ing)?|fill(?:ing)?(?: in| out)?|complet(?:e|ing)|"
    r"respond(?:ing)? to|vot(?:e|ing) in|join(?:ing)?|attend(?:ing)?|"
    r"participat(?:e|ing) in|sign(?:ing)? up for|enrol(?:l|ling)? in|"
    r"subscrib(?:e|ing) to)\s+|(?:填写|填报|回答|参与|参加|加入|报名|选修|订阅))"
)
# Opposite roles can be rejected at the category level. An alternative
# wording needs to match a more specific object in the same category.
_ROLE_TARGETS = (
    ("form", re.compile(r"(?:\b(?:polls?|ballots?|voting forms?|voting slips?)\b|投票|选票)$")),
    ("form", re.compile(r"(?:\b(?:surveys?|questionnaires?)\b|问卷)$")),
    ("form", re.compile(r"(?:\b(?:quizzes|quiz|exams?|tests?|assessments?)\b|测验|考试)$")),
    ("form", re.compile(r"(?:\bforms?\b|表单)$")),
    ("event", re.compile(r"(?:\b(?:meetings?|conference calls?)\b|会议)$")),
    ("event", re.compile(r"(?:\b(?:webinars?|seminars?)\b|研讨会)$")),
    ("event", re.compile(r"(?:\b(?:courses?|class|classes)\b|课程)$")),
    ("event", re.compile(r"\bcalls?$")),
    ("event", re.compile(r"\bevents?$")),
    ("event", re.compile(r"(?:\bworkshops?\b|培训班)$")),
    ("event", re.compile(r"讲座$")),
    ("media", re.compile(r"(?:\bnewsletters?\b|简报|通讯)$")),
    ("media", re.compile(r"(?:\bpodcasts?\b|播客)$")),
    ("media", re.compile(r"(?:\bchannels?\b|频道)$")),
    ("media", re.compile(r"(?:\bmailing lists?\b|邮件列表)$")),
)


def _reader_role(text: str) -> tuple[str, int, int] | None:
    text = text.strip().casefold()
    for sign, action in ((1, _AUTHOR), (-1, _PARTICIPANT)):
        match = action.match(text)
        if not match:
            continue
        # Do not assign the action to an object mentioned only in a purpose
        # or context clause ("create a reminder for an upcoming meeting").
        target = re.split(
            r"\s+(?:for|to|at|with|by|from|about|in|on|using|and|or)\s+|[,:：，、。]|并|然后|之后|用来|用于",
            text[match.end() :],
            maxsplit=1,
        )[0]
        target = re.sub(r"\s+(?:online|remotely|by invitation)$", "", target.rstrip(" .!?。！？"))
        if len(target) > 64:
            return None
        for category, (domain, pattern) in enumerate(_ROLE_TARGETS):
            if pattern.search(target):
                return domain, sign, category
    return None


def opposite_roles(skill: str, title: str) -> bool:
    """A lesson for an attendee cannot replace one for the organizer."""
    request, candidate = _reader_role(skill), _reader_role(title)
    return bool(request and candidate and request[0] == candidate[0] and request[1] != candidate[1])


def same_role_and_object(skill: str, title: str) -> bool:
    """Keep a possible synonym for the model, never accept it as proof."""
    left = _reader_role(skill)
    return left is not None and left == _reader_role(title)


def incompatible(goal: str, skill: str, title: str) -> bool:
    """Do not align a shared verb with a replaced object by lexical overlap.

    Check the user text, since a translation can add context. Short manual
    headings can omit a known context, never replace one qualifier with another.
    """
    if opposite_roles(skill, title):
        return True
    words = terms(skill)
    shown = terms(title)
    if len(words) < 2 or len(shown) < 2 or words[0] != shown[0]:
        return False
    # Distinguish an object from the context supplied for a prior
    # step ("in a worksheet"). A format introduced by "as" or "to"
    # remains an explicit requirement.
    if not goal.isascii():
        words = terms(re.split(r"\s+(?:in|using|inside)\s+", skill, maxsplit=1, flags=re.I)[0])
    modifiers = {"up", "your", "my", "it", "its", "their", "our", "new", "first"}
    translated = set(words[1:]) - modifiers
    # "Configure a configuration file" repeats the verb as part of
    # the noun phrase. A one-word title prefix can express both.
    if len(words) > 2 and words[0] == words[1]:
        translated.discard(words[0])
    actual = set(shown[1:]) - modifiers
    if translated & actual and translated - actual and actual - translated:
        return True
    explicit = set(terms(goal))
    requested = translated & explicit
    if not requested:
        return False
    return bool(
        requested - actual and actual - requested and (not actual & requested or len(requested) > 1)
    )


def compare_translation(goal: str, skill: str, title: str) -> bool:
    """Allow a second look at a translated noun, never a changed identifier,
    swapped object and target, direction or explicit destination.
    """
    if goal.isascii() or opposite_roles(skill, title) or not incompatible(goal, skill, title):
        return False
    # A product or foundation can prefix the exact name of a file
    # format. Only compare two explicit read/write actions, never one
    # direction or a different identifier inferred by translation.
    fmt = re.fullmatch(
        r"read(?:ing)? and writ(?:e|ing) ([A-Za-z][A-Za-z0-9]{1,24}) files?", skill, re.I | re.ASCII
    )
    if fmt and re.search(
        r"(?<![A-Za-z0-9])" + re.escape(fmt[1]) + r"(?![A-Za-z0-9])", goal, re.I | re.ASCII
    ):
        return bool(
            re.fullmatch(
                r"(?i:reading and writing (?:the )?)(?:[A-Z][a-z]{2,23} )?(?i:"
                + re.escape(fmt[1])
                + r" format)",
                title,
                re.ASCII,
            )
        )
    a, b = terms(skill), terms(title)
    if len(a) < 3 or len(b) < 3 or not set(a[1:]) & set(b[1:]):
        return False
    if (set(a[1:]) - set(b)) & set(terms(goal)):
        return False
    if a[1] == b[1] and a[-1] != b[-1]:
        return False
    if a[1] == b[-1] and a[-1] == b[1]:
        return False

    def target(s: str) -> tuple[str, ...]:
        parts = re.split(r"\s+(?:to|into|onto|on|as|from)\s+", s, maxsplit=1, flags=re.I)
        return terms(parts[1]) if len(parts) == 2 else ()

    original, actual = target(skill), target(title)
    return not (original and actual and original != actual)


def conflicts(goal: str, hints: tuple[str, ...], titles: list[str]) -> bool:
    """Fail before a model can make up a missing title with the same action."""
    for h in hints:
        words = terms(h)
        if len(words) < 2:
            continue
        same = [s for s in titles if terms(s)[:1] == words[:1]]
        if (
            same
            and all(incompatible(goal, h, s) and not compare_translation(goal, h, s) for s in same)
            and not any(set(words[1:]) <= set(terms(s)) and words[0] in terms(s) for s in titles)
        ):
            return True
    return False


def inherited_options(previous: str, skill: str, titles: list[str]) -> list[str] | None:
    """Resolve an elided object only when the manual distinguishes targets.

    "Export as …" and an adverb alone do not name the object. When an
    index distinguishes multiple such actions, require the previous object
    and current qualifier together, even if the desired article is absent.
    """
    if not re.fullmatch(r"[a-z]+ (?:(?:as|to|into) .+|[a-z]+ly)", skill, re.I | re.ASCII):
        return None
    current = terms(skill)
    if len(current) < 2:
        return None
    relevant = {s: set(terms(s)[1:]) for s in titles if terms(s)[:1] == current[:1]}
    shared = (set(terms(previous)[1:]) - set(current)) & set().union(*relevant.values())
    if not shared or len(relevant) < 2:
        return None
    # Compare each subject under the same explicit output constraint.
    needed = set(current[1:]) - {"as", "into"}
    return [s for s, words in relevant.items() if shared <= words and needed <= words]


def context_name(manual: str) -> str:
    # An editorial label like "Manual" is no evidence for an omitted object.
    name = re.sub(
        r"\b(?:welcome|to|guide|manual|documentation|reference|handbook|the|docs)\b|\b[\d.]+\b",
        "",
        manual,
        flags=re.I,
    )
    return " ".join(name.split())


def anchors(
    hints: tuple[str, ...], candidates: list[str], *, goal: str = "", manual: str = ""
) -> dict[int, str]:
    words = {s: set(terms(s)) for s in candidates}
    matched: dict[int, str] = {}
    context = set(terms(context_name(manual)))
    for i, hint in enumerate(hints):
        skill = terms(hint)
        if (
            hint in goal
            and hint in candidates
            and hint not in matched.values()
            and not hint.isascii()
        ):
            matched[i] = hint
            continue
        if not skill or not hint.isascii():
            continue
        verb, *rest = skill
        precise = [s for s in candidates if terms(s) == skill]
        if len(precise) == 1 and precise[0] not in matched.values():
            matched[i] = precise[0]
            continue
        subject = set(rest) - context
        # An overview of the named product takes priority over a
        # specialist subchapter whose title happens to repeat its name.
        if context and rest and not subject and verb in {"understand", "learn", "explor"}:
            overview = [
                s
                for s, w in words.items()
                if context <= w and re.search(r"^what\b|^how\b.*\bworks?\b|\boverview\b", s, re.I)
            ]
            if len(overview) == 1 and overview[0] not in matched.values():
                matched[i] = overview[0]
            continue
        matches = {
            s: len(set(rest) & w)
            for s, w in words.items()
            if verb in w
            and (not rest or len(w) == 1 or set(rest) & w)
            and not incompatible(goal, hint, s)
        }
        if not matches and context:
            # A dedicated noun chapter in a product manual may omit the
            # product name and a broad introductory verb.
            remaining = set(skill) - context
            if verb in {"configur", "control", "learn", "understand", "manag", "explor"}:
                remaining.discard(verb)
            primary = [s for s, w in words.items() if len(w) == 1 and w <= remaining]
            if len(primary) == 1 and (
                verb in context
                or verb in {"configur", "control", "learn", "understand", "manag", "explor"}
            ):
                matches[primary[0]] = 1
        if not matches:
            continue
        best = max(matches.values())
        winners = [s for s, v in matches.items() if v == best]
        if len(winners) > 1 and not re.search(r"\breference\b|参考", goal, re.I):
            introductory = [s for s in winners if re.search(r"\boverview\b|概述|入门", s, re.I)]
            if len(introductory) == 1:
                winners = introductory
        if len(winners) == 1 and winners[0] not in matched.values():
            matched[i] = winners[0]
    return matched


def ordered_clauses(goal: str, count: int) -> list[str]:
    """Return only distinct, nonempty clauses with an explicit sequence."""
    pieces = re.split(
        r"\s*(?:[，,、;；]?\s*(?:然后|接着|随后|最后)|[,;]?\s+\b(?:and\s+)?then\b\s+)\s*",
        goal,
        flags=re.I,
    )
    parts = [p.strip("，,；; ") for p in pieces]
    if (
        count < 2
        or len(parts) != count
        or len(set(parts)) != count
        or any(len(p) < 2 for p in parts)
    ):
        return []
    return parts


def grouped_clauses(goal: str, count: int) -> list[str]:
    """Keep a user-specified order when translated hints over-split a clause."""
    parts = ordered_clauses(goal, count)
    if parts:
        return parts
    if "、" in goal:
        chunks = [p.strip() for p in re.split(r"、|并且|并", goal)]
        if len(chunks) == count and all(len(p) >= 2 for p in chunks):
            return chunks
    return []
