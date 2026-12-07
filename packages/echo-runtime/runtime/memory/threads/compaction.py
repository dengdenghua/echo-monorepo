"""Context compaction policy.

As a thread accrues turns, replay cost + prompt context grow linearly.
This module supplies the periodic summarise-and-fold mechanic: at
regular intervals, older turns collapse into a single condensed item
so the active window stays bounded.

Design choices:

* **Mechanical summary, pluggable LLM hook.** The default summariser
  is deterministic: it concatenates item headlines (``agentMessage``
  first lines, ``commandExecution`` commands, ``fileChange`` paths)
  into a single ``agentMessage`` item. Callers can supply a
  ``summarise`` callback that takes the list of superseded turns and
  returns the summary text — that's where an LLM-backed rewriter
  plugs in.
* **Append-only, not rewrite.** The compactor never rewrites the
  thread log. It appends a ``turn_compacted`` event that replay
  treats as a splice operation. The original lines stay on disk for
  audits.
* **Dual trigger: turn count OR token volume.** The turn-count path is
  simple and model-independent; the token path catches the case the
  count path misses — few turns, huge content (a single 50k-token tool
  dump would otherwise blow the window long before 20 turns accrue).
  Token counts are a chars//3 estimate (same heuristic as
  ``runtime.memory.hemolymph.estimate_tokens``; kept local so this
  leaf module doesn't pull composer's heavier imports). Callers that
  prefer exact counts can pre-check with their tokenizer and compact
  manually via :func:`compact`.

Call sites:

* After ``turn_completed`` in the runtime: check ``should_compact``
  on the replayed state; if true, build a summary via ``compact``
  and write it with :meth:`EventLog.turn_compacted`.
"""

from __future__ import annotations

import contextlib
import re
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field, replace
from datetime import datetime
from typing import Any, cast

from runtime.platform.models.primitives import new_id
from runtime.protocol.items import (
    AgentMessageItem,
    CommandExecutionItem,
    ErrorItem,
    FileChangeItem,
    ItemStatus,
    McpToolCallItem,
    PlanItem,
    TodoListItem,
    Turn,
    TurnStatus,
    UserMessageItem,
)

Summariser = Callable[[Sequence[Turn]], str]


@dataclass(frozen=True, slots=True)
class CompactionPolicy:
    """Knobs for when and how much to compact.

    ``keep_recent`` turns stay visible verbatim. Compaction fires when
    EITHER the turn count reaches ``trigger_at`` OR (when
    ``trigger_tokens`` is set) the estimated token volume of the whole
    thread reaches it — whichever comes first. Must satisfy
    ``trigger_at > keep_recent`` for the count path (enforced at use
    time). ``trigger_tokens`` should sit well above the typical token
    volume of the ``keep_recent`` window itself, else the thread
    re-triggers every turn.
    """

    trigger_at: int = 20
    keep_recent: int = 10
    # Token-volume trigger (estimated, chars//3). ``None`` disables the
    # volume path — the historical behaviour. Set by the realtime
    # runtime wiring; sized against the active model's context window
    # minus system prompt / tool output / completion reserves.
    trigger_tokens: int | None = None
    max_summary_chars: int = 4_000
    # Tag that goes into the summary turn's id so callers can recognise
    # compaction artefacts in logs. Appears in the turn id like
    # ``trn_<tag>_<hex>``.
    summary_tag: str = "summary"
    custom_summariser: Summariser | None = field(default=None)


@dataclass(frozen=True, slots=True)
class CompactionResult:
    summary_turn: Turn
    superseded_ids: list[str]


@dataclass(frozen=True, slots=True)
class CompactionThresholds:
    context_window: int | None
    trigger_tokens: int
    keep_recent: int
    keep_recent_min: int
    trigger_at: int
    keep_recent_token_budget: int


_CHATGPT_ROUTE_RE = re.compile(r"^chatgpt[/:]")
_O34_MODEL_RE = re.compile(r"\bo[34]\b")
_O1_MODEL_RE = re.compile(r"\bo1\b")


def heuristic_model_context_window(model: str | None) -> int | None:
    """Infer context window purely from model identifier naming conventions."""
    raw = (model or "").strip()
    if not raw or raw.lower() == "auto":
        return None
    name = raw.lower()
    if _CHATGPT_ROUTE_RE.match(name):
        return 64_000
    if any(
        tok in name
        for tok in ("gemini-1.5", "gemini-2", "gemini-3", "gpt-4.1", "gpt-6", "deepseek-v4")
    ):
        return 1_000_000
    if "gpt-5" in name:
        return 400_000
    if any(tok in name for tok in ("glm-5", "glm-4.5", "glm-4.6")):
        return 256_000
    if "claude" in name or "anthropic" in name or _O34_MODEL_RE.search(name):
        return 200_000
    if (
        any(tok in name for tok in ("gpt-4o", "kimi", "moonshot", "deepseek", "qwen"))
        or _O1_MODEL_RE.search(name)
    ):
        return 128_000
    return None


def resolve_model_context_window(model: str | None) -> int | None:
    """Resolve the advertised context window (in tokens) for ``model``.

    Returns ``None`` for empty / ``auto`` or unrecognised identifiers. Checks
    explicit operator / models.dev configuration first, then falls back to
    current family heuristics so 64k, 128k, 200k, 256k, 400k, and 1M models
    get appropriately scaled compaction thresholds.
    """
    raw = (model or "").strip()
    if not raw or raw.lower() == "auto":
        return None
    try:
        from runtime.platform.models.custom_model_flags import model_context_window

        configured = model_context_window(raw)
        if configured is not None and configured > 0:
            return int(configured)
    except Exception:  # noqa: BLE001 — never block on capability lookup
        pass
    return heuristic_model_context_window(raw)


def compaction_thresholds_for_window(
    context_window: int | None,
    *,
    trigger_tokens: int | None = None,
) -> CompactionThresholds:
    """Compute window-scaled turn and token thresholds for thread compaction."""
    effective_window = (
        context_window if (context_window is not None and context_window > 0) else 256_000
    )
    effective_trigger = (
        trigger_tokens
        if (trigger_tokens is not None and trigger_tokens > 0)
        else int(effective_window * 0.9)
    )
    if effective_window <= 64_000:
        keep_recent, keep_recent_min, trigger_at = 6, 3, 20
    elif effective_window <= 160_000:
        keep_recent, keep_recent_min, trigger_at = 8, 4, 30
    elif effective_window <= 300_000:
        keep_recent, keep_recent_min, trigger_at = 12, 6, 40
    else:
        keep_recent, keep_recent_min, trigger_at = 16, 8, 64
    keep_recent_token_budget = max(8_000, int(effective_window * 0.25))
    return CompactionThresholds(
        context_window=context_window,
        trigger_tokens=effective_trigger,
        keep_recent=keep_recent,
        keep_recent_min=keep_recent_min,
        trigger_at=trigger_at,
        keep_recent_token_budget=keep_recent_token_budget,
    )


def compaction_thresholds_for_model(model: str | None) -> CompactionThresholds:
    """Resolve full compaction thresholds for ``model``."""
    window = resolve_model_context_window(model)
    trigger = compaction_trigger_tokens(model)
    return compaction_thresholds_for_window(window, trigger_tokens=trigger)


def policy_for_model(policy: CompactionPolicy, model: str | None) -> CompactionPolicy:
    """Adapt ``policy`` to ``model``'s window, leaving unknown models untouched."""
    window = resolve_model_context_window(model)
    if window is None:
        return policy
    th = compaction_thresholds_for_model(model)
    return replace(
        policy,
        trigger_at=th.trigger_at,
        keep_recent=th.keep_recent,
        trigger_tokens=th.trigger_tokens if policy.trigger_tokens is not None else None,
    )


def is_summary_turn(turn: Turn) -> bool:
    """Return True if ``turn`` is a prior compaction summary artifact."""
    tid = getattr(turn, "id", "") or ""
    return (
        tid.startswith("trn_summary_")
        or tid.startswith("trn_compacted_")
        or "_compacted_" in tid
    )


def resolve_dynamic_keep_recent(
    turns: Sequence[Turn],
    policy: CompactionPolicy,
    *,
    force: bool = False,
    keep_recent_budget_tokens: int | None = None,
    min_keep_override: int | None = None,
) -> int:
    """Compute effective ``keep_recent`` from token budget and short-thread pressure.

    Preserves ``policy.keep_recent`` in normal threads unless the kept tail
    exceeds ``keep_recent_budget_tokens`` (walking backward from the latest turn)
    or ``policy.trigger_tokens``. When ``len(turns) <= policy.keep_recent`` and
    either ``force`` is set or token volume reaches ``policy.trigger_tokens``,
    shrinks the kept tail so older turns can be folded.
    """
    n = len(turns)
    if n <= 1:
        return policy.keep_recent
    floor_cap = n // 2 if n >= 4 else n - 1
    if min_keep_override is not None:
        min_keep = max(1, min(min_keep_override, floor_cap))
    else:
        min_keep = 2 if n >= 4 else 1
    over_budget = (
        policy.trigger_tokens is not None
        and estimate_turns_tokens(turns) >= policy.trigger_tokens
    )
    if n <= policy.keep_recent:
        if not (force or over_budget):
            return policy.keep_recent
        return max(min_keep, n // 2) if n >= 4 else n - 1
    keep = policy.keep_recent
    if keep_recent_budget_tokens is not None and keep > min_keep:
        acc = 0
        fit = 0
        for idx in range(n - 1, max(-1, n - keep - 1), -1):
            turn_tokens = estimate_turns_tokens([turns[idx]])
            if fit >= min_keep and acc + turn_tokens > keep_recent_budget_tokens:
                break
            acc += turn_tokens
            fit += 1
        keep = max(min_keep, min(keep, fit))
    if policy.trigger_tokens is not None:
        while (
            keep > min_keep
            and estimate_turns_tokens(turns[-keep:]) >= policy.trigger_tokens
        ):
            keep = max(min_keep, keep - 2)
    return keep


def should_compact(turns: Sequence[Turn], policy: CompactionPolicy) -> bool:
    """Cheap trigger check — safe to call after every turn.

    Fires on turn count OR estimated token volume (when
    ``policy.trigger_tokens`` is set). Both paths share the
    ``len(turns) > keep_recent`` floor: with nothing older than the
    keep window there is nothing to fold, and triggering would burn a
    summariser round-trip for a guaranteed no-op (or oscillate every
    turn if the kept window alone is over budget).
    """
    if len(turns) <= policy.keep_recent:
        return False
    if policy.trigger_at > policy.keep_recent and len(turns) >= policy.trigger_at:
        return True
    if policy.trigger_tokens is not None:
        return estimate_turns_tokens(turns) >= policy.trigger_tokens
    return False


def _estimate_text_tokens(text: str) -> int:
    """Same heuristic as the ReAct loop's ``_estimate_tokens``.

    MUST stay in the same token units as
    ``context_budget_tokens_for_model`` (Chinese ≈ 1.5 chars/token,
    English ≈ 4 chars/token) so the volume trigger compares against a
    budget derived from the same scale. A plain ``chars // 3`` would
    halve CJK-heavy threads and delay compaction past the window.
    """
    cn = sum(1 for c in text if "\u4e00" <= c <= "\u9fff")
    en = len(text) - cn
    return int(cn / 1.5 + en / 4)


def estimate_turns_tokens(turns: Sequence[Turn]) -> int:
    """Estimate the token volume of ``turns`` (whole-thread context cost).

    Walks every item and accumulates the token estimates of the fields
    that actually ride the context: message texts, reasoning content,
    command + aggregated output, MCP tool results/errors, file diffs,
    plan/todo text, error messages. One pass, no regex, no slicing —
    safe to call after every turn. Never raises on malformed items.
    """
    tokens = 0
    try:
        for turn in turns:
            for item in getattr(turn, "items", None) or ():
                tokens += _estimate_item_tokens(item)
    except Exception:  # noqa: BLE001 — best-effort estimate
        return 0
    return tokens


def _estimate_item_tokens(item: Any) -> int:
    """Token estimate of one item's context-bearing fields.

    Flat accumulation rather than isinstance dispatch: item kinds share
    no common text field (``text`` / ``content`` / ``command`` / ...),
    and ``getattr`` misses on undeclared pydantic fields return
    ``None`` harmlessly, so each probe is a no-op for unrelated kinds.
    """
    tokens = 0
    # UserMessageItem / AgentMessageItem / PlanItem.
    text = getattr(item, "text", None)
    if isinstance(text, str):
        tokens += _estimate_text_tokens(text)
    # ReasoningItem: content + summary lines live in the thread log
    # and inflate replayed context even though the LLM summariser
    # skips them when rendering its transcript.
    content = getattr(item, "content", None)
    if isinstance(content, str):
        tokens += _estimate_text_tokens(content)
    for line in getattr(item, "summary", None) or ():
        if isinstance(line, str):
            tokens += _estimate_text_tokens(line)
    # CommandExecutionItem: command + aggregated_output.
    command = getattr(item, "command", None)
    if isinstance(command, str):
        tokens += _estimate_text_tokens(command)
        output = getattr(item, "aggregated_output", None)
        if isinstance(output, str):
            tokens += _estimate_text_tokens(output)
    # McpToolCallItem: server/tool + error, else the result payload.
    server = getattr(item, "server", None)
    if isinstance(server, str):
        tool = getattr(item, "tool", None)
        tokens += _estimate_text_tokens(server) + (
            _estimate_text_tokens(tool) if isinstance(tool, str) else 0
        )
        error = getattr(item, "error", None)
        if isinstance(error, str):
            tokens += _estimate_text_tokens(error)
        else:
            result = getattr(item, "result", None)
            if result is not None:
                with contextlib.suppress(Exception):  # noqa: BLE001 — exotic payloads
                    tokens += _estimate_text_tokens(str(result))
    # FileChangeItem: diffs dominate — the raw unified diff rides the
    # context for audit/revert even when the UI renders hunks.
    for change in getattr(item, "changes", None) or ():
        path = getattr(change, "path", None)
        if isinstance(path, str):
            tokens += _estimate_text_tokens(path)
        diff = getattr(change, "diff", None)
        if isinstance(diff, str):
            tokens += _estimate_text_tokens(diff)
    # ErrorItem.
    message = getattr(item, "message", None)
    if isinstance(message, str):
        tokens += _estimate_text_tokens(message)
    # TodoListItem: explanation + entry titles.
    explanation = getattr(item, "explanation", None)
    if isinstance(explanation, str):
        tokens += _estimate_text_tokens(explanation)
    for entry in getattr(item, "plan", None) or ():
        title = getattr(entry, "title", None)
        if isinstance(title, str):
            tokens += _estimate_text_tokens(title)
    return tokens


# Fallback trigger when the model can't be resolved (``auto`` routing,
# empty planner, unknown id). Matches ``custom_model_flags``'s
# documented 256k guess for unknown models: compacting early wastes a
# summariser round-trip, compacting late overflows the window.
_UNKNOWN_MODEL_TRIGGER_TOKENS = 230_400  # 256_000 * 0.9


def compaction_trigger_tokens(model: str | None) -> int:
    """Derive ``trigger_tokens`` from ``model``'s advertised context window.

    Reuses the ReAct loop's ``context_budget_tokens_for_model`` so the
    durable thread-log trigger and the hot-path message compression
    share one scale: operator-configured window → models.dev snapshot
    → name heuristics, each already reserving 10% for the next
    response / tool schemas. Models the resolver can't place (``auto``,
    blank, exotic relay ids) fall back to the 256k convention rather
    than the resolver's 25k floor — 25k would fire the summariser on
    nearly every thread.
    """
    try:
        from runtime.core.cerebrum._react_context_helpers import (
            context_budget_tokens_for_model,
        )

        budget = context_budget_tokens_for_model(model)
    except Exception:  # noqa: BLE001 — never block wiring on a probe
        return _UNKNOWN_MODEL_TRIGGER_TOKENS
    if budget <= 25_000:
        return _UNKNOWN_MODEL_TRIGGER_TOKENS
    return budget


def compact(
    thread_id: str,
    turns: Sequence[Turn],
    policy: CompactionPolicy,
) -> CompactionResult | None:
    """Compute the summary turn for ``turns`` under ``policy``.

    Returns ``None`` when no compaction should happen (policy disabled
    or too few turns). Caller persists via
    :meth:`EventLog.turn_compacted`.
    """
    if not should_compact(turns, policy):
        return None
    cutoff = len(turns) - policy.keep_recent
    if cutoff <= 0:
        return None
    stale = list(turns[:cutoff])
    if not stale:
        return None

    summariser = policy.custom_summariser or _default_summariser
    text = summariser(stale)

    # Sticky-facts preservation (echo optimisation §28).
    # Compaction otherwise smushes user-stated constraints into a
    # single "Previously..." paragraph and the model can lose them.
    # Extract a short bullet list of explicit constraints / prefs /
    # decisions and prepend them as a never-summarised block.
    sticky = extract_sticky_facts(stale)
    if sticky:
        sticky_block = (
            "<sticky-facts>\n"
            + "\n".join(f"- {fact}" for fact in sticky)
            + "\n</sticky-facts>\n\n<summary>\n"
            + text
            + "\n</summary>"
        )
        text = sticky_block

    if len(text) > policy.max_summary_chars:
        text = text[: policy.max_summary_chars - 1].rstrip() + "…"

    summary_id = f"trn_{policy.summary_tag}_{new_id().hex[:12]}"
    summary_item = AgentMessageItem(
        text=text,
        status=ItemStatus.COMPLETED,
    )
    started_at = _earliest_started_at(stale) or stale[0].started_at
    completed_at = _latest_completed_at(stale) or stale[-1].started_at
    summary_turn = Turn(
        id=summary_id,
        threadId=thread_id,
        status=TurnStatus.COMPLETED,
        startedAt=started_at,
        completedAt=completed_at,
        items=[summary_item],
    )
    return CompactionResult(
        summary_turn=summary_turn,
        superseded_ids=[t.id for t in stale],
    )


# ── Default mechanical summariser ─────────────────────────────


# Heuristic patterns for "sticky" user-stated constraints / prefs /
# decisions that survive compaction. The detector is intentionally
# conservative: false negatives (missing a real constraint) are
# tolerable because the LLM summary still captures most context;
# false positives (treating a question as a fact) are NOT tolerable
# because they teach the agent the wrong constraint.
_STICKY_FACT_PATTERNS: tuple[tuple[str, str], ...] = (
    # (label, regex) — label is what we tag the fact with, regex must
    # match the trigger phrase verbatim within the message
    ("constraint", r"(?:必须|一定要|强制|要求|must|always|please always)"),
    ("ban", r"(?:不要|别|禁止|don'?t|never|please never|do not)"),
    ("preference", r"(?:我喜欢|我习惯|我偏好|i prefer|by convention)"),
    ("usage", r"(?:用 [A-Za-z][\w\-]+|使用 [A-Za-z][\w\-]+|we use|we are using)"),
    ("identity", r"(?:项目名|项目叫|project (?:is|name)|我们(?:的)?项目)"),
)
_STICKY_QUESTION_RE = re.compile(r"[?？]\s*$|是否|应该|可以.*吗|能否")
_STICKY_FACTS_MAX = 12
_STICKY_BLOCK_RE = re.compile(r"<sticky-facts>\s*(.*?)\s*</sticky-facts>", re.DOTALL)
_STICKY_TAG_RE = re.compile(r"^\[[^\]]+\]\s*(.+)$")


def _extract_existing_sticky_facts(text: str) -> list[str]:
    """Extract preserved bullet lines from an existing ``<sticky-facts>`` block."""
    if not isinstance(text, str) or "<sticky-facts>" not in text:
        return []
    match = _STICKY_BLOCK_RE.search(text)
    if not match:
        return []
    facts: list[str] = []
    for raw_line in match.group(1).splitlines():
        line = raw_line.strip()
        if line.startswith("- "):
            line = line[2:].strip()
        if line:
            facts.append(line)
    return facts


def extract_sticky_facts(turns: Sequence[Turn] | Sequence[Mapping[str, Any]]) -> list[str]:
    """Extract user-stated sticky facts from old turns / messages.

    Accepts either a sequence of ``Turn`` objects (compaction's normal
    input) OR a sequence of dict-shaped messages (testing convenience):
    ``[{"role": "user", "content": "..."}, ...]``. Other types are
    ignored gracefully. Prior summary turns (via :func:`is_summary_turn`)
    carry forward existing ``<sticky-facts>`` blocks while ordinary assistant
    turns remain ignored.

    Returns at most ``_STICKY_FACTS_MAX`` deduplicated short strings.
    Best-effort — never raises, returns ``[]`` on any internal error.
    """
    out: list[str] = []
    seen: set[str] = set()

    def _add_fact(formatted: str) -> None:
        if len(out) >= _STICKY_FACTS_MAX:
            return
        match = _STICKY_TAG_RE.match(formatted)
        key = (match.group(1) if match else formatted).strip().lower()
        if not key or key in seen:
            return
        seen.add(key)
        out.append(formatted)

    def _consider(text: str) -> None:
        if not isinstance(text, str):
            return
        for raw_line in text.splitlines():
            line = raw_line.strip()
            if len(line) < 8:
                continue
            if _STICKY_QUESTION_RE.search(line):
                continue
            for label, pat in _STICKY_FACT_PATTERNS:
                if re.search(pat, line, re.IGNORECASE):
                    _add_fact(f"[{label}] {line[:120]}")
                    break
            if len(out) >= _STICKY_FACTS_MAX:
                return

    try:
        for entry in turns:
            # dict-shaped message
            if isinstance(entry, Mapping):
                if entry.get("role") != "user":
                    continue
                _consider(str(entry.get("content") or ""))
                if len(out) >= _STICKY_FACTS_MAX:
                    break
                continue
            # Turn-shaped (compaction's real input)
            try:
                items = getattr(entry, "items", None)
                if not items:
                    continue
                summary_turn = is_summary_turn(entry)
                for it in items:
                    if isinstance(it, UserMessageItem):
                        _consider(it.text or "")
                    elif summary_turn and isinstance(it, AgentMessageItem):
                        for preserved in _extract_existing_sticky_facts(it.text or ""):
                            _add_fact(preserved)
                    if len(out) >= _STICKY_FACTS_MAX:
                        break
            except Exception:  # noqa: BLE001 — best-effort
                continue
            if len(out) >= _STICKY_FACTS_MAX:
                break
    except Exception:  # noqa: BLE001 — best-effort
        return out

    return out


def _default_summariser(turns: Sequence[Turn]) -> str:
    """Build a single-paragraph summary per turn, then concatenate.

    Format::

        [turn 1/3 · completed] user: build the login page
          assistant: added ... · 2 file change(s) [a.py, b.py] · 1 command(s) [pytest]
        [turn 2/3 · completed] ...

    No LLM. Purely a structural overview preserving file paths, key
    commands, and participant attribution without hauling full command
    output into the next turn.
    """
    lines: list[str] = []
    for idx, turn in enumerate(turns, start=1):
        header = f"[turn {idx}/{len(turns)} · {turn.status.value}]"
        user_item = _first_user_item(turn)
        if user_item is not None:
            speaker = (getattr(user_item, "sender_display_name", None) or "").strip()
            label = f"user({speaker})" if speaker else "user"
            header = f"{header} {label}: {_clip(user_item.text, 160)}"
        lines.append(header)
        agent_line = _first_agent_text(turn)
        commands = [
            it.command for it in turn.items if isinstance(it, CommandExecutionItem) and it.command
        ]
        command_count = sum(1 for it in turn.items if isinstance(it, CommandExecutionItem))
        mcp_count = sum(1 for it in turn.items if isinstance(it, McpToolCallItem))
        file_items = [it for it in turn.items if isinstance(it, FileChangeItem)]
        file_count = len(file_items)
        file_paths = _collect_file_paths(file_items)
        plan_count = sum(1 for it in turn.items if isinstance(it, PlanItem))
        todo_count = sum(1 for it in turn.items if isinstance(it, TodoListItem))
        error_line = _first_error_text(turn)
        summary_bits: list[str] = []
        if agent_line:
            summary_bits.append(_clip(agent_line, 200))
        if error_line:
            summary_bits.append(f"error: {_clip(error_line, 160)}")
        if command_count:
            cmd_note = f"{command_count} command(s)"
            if commands:
                cmd_note += " [" + ", ".join(_clip(c, 50) for c in commands[:2]) + "]"
            summary_bits.append(cmd_note)
        if mcp_count:
            summary_bits.append(f"{mcp_count} MCP tool call(s)")
        if file_count:
            file_note = f"{file_count} file change(s)"
            if file_paths:
                extra = f" +{len(file_paths) - 4}" if len(file_paths) > 4 else ""
                file_note += " [" + ", ".join(file_paths[:4]) + extra + "]"
            summary_bits.append(file_note)
        if plan_count:
            summary_bits.append(f"{plan_count} plan item(s)")
        if todo_count:
            summary_bits.append(f"{todo_count} todo list(s)")
        if summary_bits:
            lines.append("  assistant: " + " · ".join(summary_bits))
    return "\n".join(lines)


def _first_user_item(turn: Turn) -> UserMessageItem | None:
    for it in turn.items:
        if isinstance(it, UserMessageItem):
            return it
    return None


def _collect_file_paths(file_items: Sequence[FileChangeItem]) -> list[str]:
    paths: list[str] = []
    seen: set[str] = set()
    for item in file_items:
        for ch in getattr(item, "changes", None) or ():
            path = getattr(ch, "path", None)
            if path and path not in seen:
                seen.add(path)
                paths.append(str(path))
    return paths


def _first_user_text(turn: Turn) -> str | None:
    for it in turn.items:
        if isinstance(it, UserMessageItem):
            return it.text
    return None


def _first_agent_text(turn: Turn) -> str | None:
    for it in turn.items:
        if isinstance(it, AgentMessageItem) and it.text:
            return it.text
    return None


def _first_error_text(turn: Turn) -> str | None:
    for it in turn.items:
        if isinstance(it, ErrorItem) and it.message:
            return it.message
    return None


def _clip(text: str, n: int) -> str:
    t = " ".join(text.split())
    return t if len(t) <= n else t[: n - 1].rstrip() + "…"


def _earliest_started_at(turns: Sequence[Turn]) -> datetime | None:
    stamps = [t.started_at for t in turns if t.started_at is not None]
    return min(stamps) if stamps else None


def _latest_completed_at(turns: Sequence[Turn]) -> datetime | None:
    stamps = [t.completed_at for t in turns if t.completed_at is not None]
    if not stamps:
        stamps = [t.started_at for t in turns if t.started_at is not None]
    return max(stamps) if stamps else None


__all__ = [
    "CompactionPolicy",
    "CompactionResult",
    "CompactionThresholds",
    "Summariser",
    "compact",
    "compaction_thresholds_for_model",
    "compaction_thresholds_for_window",
    "compaction_trigger_tokens",
    "estimate_turns_tokens",
    "extract_sticky_facts",
    "heuristic_model_context_window",
    "is_summary_turn",
    "policy_for_model",
    "resolve_dynamic_keep_recent",
    "resolve_model_context_window",
    "should_compact",
]


# mypy helper: keep ``cast`` import used in case future variants need it.
_ = cast  # noqa: F841
