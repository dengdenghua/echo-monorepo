"""Resolve short references between user-named files during draft planning.

No application or filename is selected here. Only resolve references to
earlier outputs. Never choose by last occurrence if two titles could fit.
"""

from __future__ import annotations

import re
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from .computer_plan_stages import Mention


def named_sequence(rendered: str, outputs: int) -> bool:
    """A single origin and one explicit output per sentence, all sources named."""
    lines = [line.strip() for line in rendered.splitlines() if line.strip()]
    if not 3 <= outputs <= 12 or len(lines) != outputs:
        return False
    for i, line in enumerate(lines):
        if line.count("【") != 1 or line.count("】") != 1 or f"【{chr(65 + i)}】" not in line:
            return False
        names = re.findall(r"(?<![A-Za-z【])([A-L])(?![A-Za-z】])", line)
        each = re.search(r"\beach\b|每[张份幅个篇]", line, re.I)
        if (i == 0 and (each or names)) or (i and not names):
            return False
        if each and len(names) != 1:
            return False
        if len(names) != len(set(names)) or any(ord(v) - 65 >= i for v in names):
            return False
    return True


def symbolic_goal(notes: list[Mention], titles: list[str], *, separate: bool = False) -> str | None:
    """Compress references to distinct earlier titles for a small local model.

    Only the first draft prompt changes. The original mentions remain the
    only basis for extensions, quantities, corrections and file names.
    Keep wording intact for unnamed groups and unverified separate exports.
    """
    from .computer_plan_terms import _FORMAT

    if len(notes) < 3 or len(notes) != len(titles):
        return None
    fragments = [n.before for n in notes] + [notes[-1].after]
    if any(_FORMAT.search(s) for s in fragments):
        return None
    repeated = bool(re.search(r"\beach\b|每[张份幅个篇]", " ".join(fragments), re.I))
    single_origin = repeated and not listed_inputs(notes, [s.casefold() for s in titles])
    if re.search(r"【|】|(?<![a-zA-Z])[A-L](?![a-zA-Z])|逐份", " ".join(fragments)):
        return None
    # A verified final export can be compressed with the same bindings as
    # ordinary clauses. Never reinterpret a separate request in an earlier clause.
    split = re.compile(r"\bseparately\b|分别(?:导出|另存|转换)", re.I)
    if split.search(" ".join(fragments)):
        if not separate or len(split.findall(notes[-1].before)) != 1:
            return None
        if split.search(" ".join(fragments[:-2] + fragments[-1:])):
            return None
    labels = [t.replace("_", " ").casefold() for t in titles]
    names: dict[str, int] = {}
    for i, name in enumerate(labels):
        if len(name) < 2 or labels.count(name) != 1:
            continue
        names[name] = i
        tail = name.rsplit(" ", 1)[-1] if name.isascii() else name[-2:]
        if len(tail) >= 2 and sum(s.endswith(tail) for s in labels) == 1:
            names[tail] = i
    if repeated:
        # Only use a regular plural when the singular is actually written
        # by the user. Ambiguous or partially named groups stay uncompressed.
        if len(set(labels)) != len(labels) or any(len(name) < 2 for name in labels):
            return None
        for i, label in enumerate(labels):
            if plural := _regular_plural(label.replace(" ", "_")).replace("_", " "):
                if names.get(plural, i) != i:
                    return None
                names[plural] = i
        for term in _each_nouns(" ".join(fragments)):
            plural = _regular_plural(term).replace("_", " ")
            if plural in labels:
                noun = term.replace("_", " ")
                source = labels.index(plural)
                if names.get(noun, source) != source:
                    return None
                names[noun] = source
    if len(set(names.values())) < 2:
        return None
    tokens = sorted(names, key=len, reverse=True)
    pattern = re.compile(
        "|".join(r"\b" + re.escape(s) + r"\b" if s.isascii() else re.escape(s) for s in tokens),
        re.I,
    )
    # Strip only the title adjoining its own output marker.
    for i, title in enumerate(labels):
        if not title:
            continue
        left = fragments[i]
        right = fragments[i + 1]
        fragments[i] = re.sub(re.escape(title) + r"\s*$", "", left, flags=re.I)
        # A label may include words on both sides of a format.
        if title.isascii() and " " in title:
            first, last = title.split(" ", 1)
            if re.search(r"\b" + re.escape(first) + r"\s*$", left, re.I):
                title = last
        fragments[i + 1] = re.sub(
            r"^\s*(?:(?:sheet |record |list |table |files? )?(?:of|for|containing)\s+(?:(?:the|an?)\s+)?)?"
            + re.escape(title)
            + r"(?=[ .;!。，；,、和与!?]|$)",
            "",
            right,
            flags=re.I,
        )
    out = []
    used: set[int] = set()
    for i, fragment in enumerate(fragments):

        def reference(m: re.Match[str], index: int = i) -> str:
            k = names.get(m[0].casefold())
            if k is None or k >= index:
                return m[0]
            used.add(k)
            return chr(65 + k)

        segment = pattern.sub(reference, fragment)
        # Two alias hits with no separator might be a new compound title.
        if re.search(r"[A-L]{2}", segment):
            return None
        out.append(re.sub(r"\b(?:the|original|this|those|that|these)\s+([A-L])\b", r"\1", segment))
        if i < len(notes):
            out.append("【" + chr(65 + i) + "】")
    if len(used) < 2:
        return None
    rendered = re.sub(r"([。；]|[.;](?=\s))", r"\1\n", "".join(out))
    # Keep references in unlabelled or compound instructions untouched.
    # Only the first prompt changes. Counts and edges are still checked
    # against the unmodified original utterance in checked_proposal.
    if single_origin and not named_sequence(rendered, len(notes)):
        return None
    return rendered


def named_sources(
    phrase: str, roles: list[str], *, ordered: bool = False
) -> tuple[int, ...] | None:
    """Resolve all parts of a single subject, or none of it."""
    parts = re.split(r"\s+(?:and|plus)\s+|以及|[和与、]", phrase.casefold().strip())
    # "both" is meaningful only for a pair. Keep a singular or
    # unresolved phrase for the batch-count resolver.
    if parts[0].startswith("both "):
        if len(parts) != 2:
            return None
        parts[0] = parts[0][5:].strip()
    if not 1 <= len(parts) <= 4:
        return None
    indexes: list[int] = []
    for part in parts:
        literal = "_".join(part.split())
        name = (
            literal
            if literal in roles
            else "_".join(
                re.sub(
                    r"^(?:(?:the|that|this|only|original)\s+|(?:最初|原始|最早)的?|这份|这张|所有|全部)+",
                    "",
                    part.strip(),
                ).split()
            )
        )
        if not re.fullmatch(r"[a-z][a-z_-]{1,40}|[\u3400-\u9fff]{2,18}", name):
            return None
        if name in {
            "it",
            "them",
            "both",
            "all",
            "each",
            "that",
            "those",
            "these",
            "this",
            "only",
            "two",
            "两者",
            "两份",
            "它们",
        }:
            return None
        matches = [i for i, r in enumerate(roles) if r == name]
        # A shorthand noun may name a suffix of a compound title.
        if not matches:
            matches = [
                i
                for i, r in enumerate(roles)
                if (r.endswith("_" + name) if name.isascii() else r.endswith(name))
            ]
        if len(matches) != 1 or matches[0] in indexes:
            return None
        indexes.append(matches[0])
    return tuple(indexes if ordered else sorted(indexes))


def subject_sources(gap: str, roles: list[str]) -> tuple[int, ...] | None:
    """'X goes into Y' and 'X and Z jointly make Y' give the sources first."""
    if qualified := re.search(
        r"^合并(?:全部|所有)([\u3400-\u9fff]{2,18}?)成[一1][份个张]"
        r"|以([\u3400-\u9fff、]{2,32}?)为(?:准|基础|依据|来源)"
        r"|(?:仅|只)(?:使用|用|基于)([\u3400-\u9fff、]{2,32})的\s*$",
        gap,
    ):
        return named_sources(qualified[1] or qualified[2] or qualified[3], roles)
    match = re.match(
        r"^\s*(?:再|然后|最后)?(?:请|只)?(?:把|将|拿)?([\u3400-\u9fff、]{2,38}?)"
        r"(?:共同|一起|一同|单独|则?用于|则?用来)?"
        r"(?:组成|合为|生成|制作|导出|另存|做成|做(?=一份)|变成|翻译[为成]|缩写成|转[为成]|合并|合成|汇总[为成]|改写[为成])",
        gap,
    )
    return named_sources(match[1], roles) if match else None


_WRITE = r"(?:make|create|prepare|build|write|generate|produce|export|save|draft)"
_EACH_SUBJECT = re.compile(
    rf"\b(?:for\s+each\s+([a-z][a-z -]{{1,40}}?)\s*(?:,\s*|\s+){_WRITE}\b"
    r"|(?:convert|turn|export|save|render|rewrite|adapt)\s+each\s+([a-z][a-z -]{1,40}?)\s+(?:into|as|to)\b)",
    re.I,
)


def leading_each(note: Mention) -> str:
    """Identify a per-item input even across the comma in 'For each X, make ...'."""
    sentence = re.split(r"[。.;；!?！？\n]", note.before)[-1].strip()
    clause = re.sub(r"^(?:then|next|finally)\s+", "", sentence, flags=re.I)
    match = _EACH_SUBJECT.match(clause)
    if not match:
        return ""
    from .computer_plan_stages import _COUNT

    description = clause[match.end() :].strip()
    count = _COUNT.match(description + " ")
    if not count or not re.fullmatch(
        r"(?:[a-z-]+(?: [a-z-]+){0,2})?", description[count.end() :], re.I
    ):
        return ""
    # The beneficiary of "for each" need not be the source. A further
    # dependency or qualifier prevents this shortcut from choosing one input.
    tail = re.split(r"[。.;；!?！？\n]", note.after)[0]
    if re.search(
        r"\b(?:from|for|and|with|using|based|per|on|plus|each|except|via|including)\b",
        description + " " + tail,
        re.I,
    ):
        return ""
    return match[1] or match[2]


def _each_nouns(text: str) -> list[str]:
    nouns = [
        m[1]
        for m in re.finditer(r"\bfor each ([a-z][a-z -]{1,40}?)(?=\s*(?:[,.!?;]|$))", text, re.I)
    ]
    nouns.extend(m[1] or m[2] for m in _EACH_SUBJECT.finditer(text))
    return ["_".join(noun.casefold().split()) for noun in nouns]


def _regular_plural(role: str) -> str:
    """Only form ordinary count nouns. Never strip a suffix to guess a root."""
    stem = role.rsplit("_", 1)[-1]
    if not re.fullmatch(r"[a-z-]{3,26}", stem) or stem.endswith("s"):
        return ""
    if re.search(r"[^aeiou]y$", stem):
        return role[:-1] + "ies"
    return role + ("es" if stem.endswith(("ch", "sh", "x")) else "s")


def grouped_source(note: Mention, roles: list[str], counts: list[int]) -> tuple[int, ...] | None:
    """A repeated operation names a group even if another one has the same format."""
    if not roles or len(roles) != len(counts):
        return None
    clause = re.split(r"[。.;；,，!?！？\n]", note.before)[-1].strip()
    after = re.split(r"[。.;；,，!?！？\n]", note.after)[0].strip()
    each = re.match(
        r"^(?:再|然后|最后)?(?:为|给|把|将|用|从|根据)?每[份张个篇]([\u3400-\u9fff]{2,18}?)"
        r"(?:各自|各|分别|单独|都)?(?:做|制作|生成|写|改写成|转换[成为]|转[成为]|导出|另存)",
        clause,
    )
    # In "给每份 X 单独写一份 Y", 单独 qualifies the conversion.
    # A second source, including one after the output, prevents this shortcut.
    if each and re.search(
        r"根据|依据|基于|来自|使用|结合|参照|参考|通过|由|源自|并用",
        clause[each.end() :] + after,
    ):
        each = None
    ending = re.fullmatch(r"(?:[a-z-]+\s+){0,5}for each ([a-z][a-z -]{1,40})", after, re.I)
    if ending and not re.fullmatch(
        r"(?:(?:then|next|finally)\s+)?(?:make|create|build|write|prepare|generate|export|produce)\s+(?:one|a|an|1)",
        re.split(r"[。.;；!?！？\n]", note.before)[-1].strip(),
        re.I,
    ):
        # In "from sales, produce ... for each branch" the recipient alone
        # is not evidence that the branch file is the only input.
        ending = None
    merge = re.match(
        r"^(?:then\s+)?(?:combine|merge)\s+all\s+(?:the\s+)?([a-z][a-z -]{1,40}?)\s+into\b",
        clause,
        re.I,
    )
    combined = re.match(
        r"^(?:再|然后|最后)?(?:合并|汇总)(?:所有|全部)([\u3400-\u9fff]{2,24}?)(?:生成|制作|输出|写成|做成|导出|为|成)一[份个张篇]",
        clause,
    )
    leading = leading_each(note)
    if sum(bool(x) for x in (each, ending, merge, combined, leading)) != 1:
        return None
    named = each or ending or merge or combined
    assert named or leading
    key = "_".join((named[1] if named else leading).casefold().split())
    matches = [
        i
        for i, role in enumerate(roles)
        if role
        and (
            role == key
            or ((ending or leading) and role == _regular_plural(key))
            or (merge and key == _regular_plural(role))
        )
    ]
    if len(matches) != 1 or counts[matches[0]] < 2:
        return None
    return (matches[0],)


def _referenced(role: str, remaining: str, distinct_tail: bool) -> bool:
    if role.isascii():
        noun = role.replace("_", " ")
        if re.search(r"\b" + re.escape(noun) + r"\b", remaining, re.I):
            return True
        # A list can be plural where declared and singular after 'each'.
        return any(_regular_plural(term) == role for term in _each_nouns(remaining))
    return role in remaining or (len(role) >= 4 and distinct_tail and role[-2:] in remaining)


def listed_inputs(notes: list[Mention], roles: list[str]) -> set[int]:
    """New, separately named inputs in a coordinated list of one type.

    Require a later reference to a specific item. Two identical formats
    alone are not evidence of two roots or two different uses.
    """
    from .computer_plan_stages import _SIBLING

    declared: set[int] = set()
    for i in range(1, len(notes) - 1):
        first, second = notes[i - 1 : i + 1]
        left, right = roles[i - 1 : i + 1]
        if first.kind != second.kind or not left or not right or left == right:
            continue
        gap = second.before
        listed = _SIBLING.fullmatch(gap) or re.fullmatch(
            r"(?:\s+[a-z-]+){0,4}[.；;。]\s*(?:make|build|prepare|create|produce|generate|write)\s+(?:another|a second)\s+"
            r"|[\u3400-\u9fff]{0,18}[，。；,;]\s*另(?:做|写|建|生成|创建|制作)一份[\u3400-\u9fff]{0,18}\s*",
            gap,
            re.I,
        )
        if not listed:
            continue
        if (
            i > 1
            and (i - 1) not in declared
            and not re.search(
                r"(?:[。.;；]\s*)(?:再|另)?(?:做|写|建|生成|创建|制作)一份[\u4e00-\u9fff]{2,16}\s*$"
                r"|[.;]\s*(?:make|build|prepare|create|produce|generate|write)\s+(?:a|an|one)\s*$",
                first.before,
                re.I,
            )
        ):
            continue
        if re.search(
            r"\b(?:from|based|using|converted|revised|derived)\b|(?:来自|来源|根据|另存|生成|改写)",
            gap,
            re.I,
        ):
            continue
        # Do not erase a shared trailing source or a transformation.
        tail = re.split(r"[。.;；，,!?！？\n]", second.after, maxsplit=1)[0]
        if re.search(
            r"\b(?:from|based on|using|for each|of the)\b|(?:来自|来源|根据|改写)", tail, re.I
        ):
            continue
        remaining = second.after[len(tail) :] + " " + " ".join(n.after for n in notes[i + 1 :])

        distinct_tail = left[-2:] != right[-2:]
        if any(_referenced(role, remaining, distinct_tail) for role in (left, right)):
            declared.update((i - 1, i))
    return declared


def usage_role(note: Mention) -> tuple[str, str] | None:
    before = re.split(r"[，,。.;；!?！？\n]", note.before)[-1]
    m = re.fullmatch(
        r"(?:只有|只用|只将|将)?([\u4e00-\u9fff]{2,18})(?:用作|作为)([\u4e00-\u9fff]{2,18})\s*",
        before,
    )
    if m and re.match(r"^\s*的(?:唯一)?来源(?:[，,。.;；!?！？\n]|$)", note.after):
        return m[1], m[2]
    return None


def separate_exports(note: Mention, roles: list[str]) -> tuple[int, ...] | None:
    """One unqualified export per named source, not a merged copy."""
    gap = re.split(r"[，,。.;；!?！？\n]", note.before)[-1]
    if not re.fullmatch(r"[\s。.!]*", note.after):
        return None
    match = re.fullmatch(
        r"(?:再|最后)?(?:将|把)([\u3400-\u9fff]{2,16}(?:和|与|以及)[\u3400-\u9fff]{2,16})"
        r"分别(?:导出|另存|转换)(?:成|为)?(?:一份|一个|一张)?"
        r"|(?:export|save|convert)\s+([a-z -]{2,32}\s+and\s+[a-z -]{2,32})"
        r"\s+separately\s+(?:as|to|into)(?:\s+(?:one|an?))?",
        gap.strip(),
        re.I,
    )
    if not match:
        return None
    direct = named_sources(match[1] or match[2], roles, ordered=True)
    if direct is None or len(direct) != 2:
        raise ValueError("ambiguous_groups")
    return direct
