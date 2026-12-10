"""Pure consensus / vote helpers shared by parallel delegation skills.

Extracted from ``_delegation_skills_common.py`` to keep both modules concise and
well below the god-file limit.
"""

from __future__ import annotations

from typing import Any

# The aggregation (``_extract_verdict`` / ``_tally_votes``) is a pure
# function · unit tested in isolation; the spawn reuses
# ``_call_agent_parallel`` so the concurrency cap, injection taint,
# budget, retry and timeout are all the same already-tested machinery.

_VOTE_MIN = 2
_VOTE_MAX = 5  # aligns with the per-turn delegation cap


def _coerce_vote_choices(choices: Any) -> list[str] | None:
    """Normalise a ballot into distinct labels, or None for a free verdict."""
    if choices is None:
        return None
    if isinstance(choices, str):
        parts = [c.strip() for c in choices.replace("|", ",").split(",")]
    elif isinstance(choices, (list, tuple)):
        parts = [str(c).strip() for c in choices]
    else:
        return None
    out: list[str] = []
    seen: set[str] = set()
    for p in parts:
        if p and p.lower() not in seen:
            seen.add(p.lower())
            out.append(p)
    return out or None


def _build_ballot_prompt(question: str, choices: list[str] | None) -> str:
    if choices:
        opts = " / ".join(choices)
        decide = f"Your `verdict` MUST be exactly one of: {opts}."
    else:
        decide = "Your `verdict` is a short answer / label."
    return (
        "You are ONE independent voter on a panel. Judge the question "
        "below on your own merits — do not assume other voters agree.\n\n"
        f"QUESTION:\n{question}\n\n"
        f"{decide}\n"
        "Also give a one-sentence `reason` (<=30 words)."
    )


def _normalize_verdict(raw: str, choices: list[str] | None) -> str:
    v = (raw or "").strip()
    if not v:
        return ""
    if not choices:
        return v[:48]
    vl = v.lower()
    for c in choices:  # exact (casefold)
        if vl == c.lower():
            return c
    for c in choices:  # verdict line may be a sentence containing the choice
        cl = c.lower()
        if vl.startswith(cl) or cl in vl:
            return c
    return ""  # could not map to a ballot choice -> abstention


def _extract_verdict(output: str, choices: list[str] | None) -> tuple[str, str]:
    """Parse (verdict, reason) from a voter's free text."""
    text = (output or "").strip()
    verdict_raw = ""
    reason = ""
    for line in text.splitlines():
        s = line.strip().lstrip("-*# ").strip()
        low = s.lower()
        if not verdict_raw and low.startswith("verdict"):
            verdict_raw = s.split(":", 1)[-1].strip() if ":" in s else s[7:].strip()
        elif not reason and low.startswith("reason"):
            reason = s.split(":", 1)[-1].strip() if ":" in s else s[6:].strip()
    if not verdict_raw:
        for line in text.splitlines():
            if line.strip():
                verdict_raw = line.strip()
                break
    verdict = _normalize_verdict(verdict_raw, choices)
    if not reason:
        reason = " ".join(text.split())[:200]
    return verdict, reason


def _tally_votes(
    votes: list[dict[str, Any]],
    choices: list[str] | None,
) -> dict[str, Any]:
    """Pure majority aggregation over parsed votes."""
    del choices
    abstentions = sum(1 for v in votes if not v.get("verdict"))
    tally: dict[str, int] = {}
    for v in votes:
        key = v.get("verdict")
        if key:
            tally[key] = tally.get(key, 0) + 1
    votes_cast = sum(tally.values())
    if votes_cast == 0:
        return {
            "verdict": None,
            "confidence": 0.0,
            "unanimous": False,
            "tie": False,
            "tie_between": [],
            "tally": {},
            "voter_count": len(votes),
            "votes_cast": 0,
            "abstentions": abstentions,
        }
    top = max(tally.values())
    winners = sorted(k for k, c in tally.items() if c == top)
    tie = len(winners) > 1
    return {
        "verdict": None if tie else winners[0],
        "confidence": round(top / votes_cast, 3),
        "unanimous": len(tally) == 1 and abstentions == 0,
        "tie": tie,
        "tie_between": winners if tie else [],
        "tally": dict(sorted(tally.items(), key=lambda kv: (-kv[1], kv[0]))),
        "voter_count": len(votes),
        "votes_cast": votes_cast,
        "abstentions": abstentions,
    }


def _vote_note(tally: dict[str, Any]) -> str:
    if tally["votes_cast"] == 0:
        return (
            "[no-verdict] no voter produced a parseable VERDICT; treat as "
            "inconclusive and decide yourself."
        )
    if tally["tie"]:
        return (
            f"[no-consensus] split {tally['tally']} between "
            f"{', '.join(tally['tie_between'])} — no majority. Do NOT claim a "
            "decision; break the tie yourself or escalate."
        )
    if tally["unanimous"]:
        return f"[unanimous] all {tally['votes_cast']} voters agree: {tally['verdict']}."
    return (
        f"[majority] {tally['verdict']} at {tally['confidence']:.0%} "
        f"({tally['tally']}); minority dissent present — weigh it before acting."
    )
