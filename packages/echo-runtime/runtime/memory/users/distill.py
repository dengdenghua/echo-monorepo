"""distill · roll raw memory facts up into the six summary buckets.

``user_store.add_fact`` accumulates raw facts and ``memory_router``
exposes them to the UI, but nothing ever wrote the bucket summaries
(``user.workContext`` / ``personalContext`` / ``topOfMind`` and
``history.recentMonths`` / ``earlierContext`` / ``longTermBackground``)
— the buckets shipped empty. This module is that missing writer.

Two paths:

* **Heuristic** (default, zero deps, deterministic): classify facts by
  category + keyword and by age, render compact joined summaries.
* **LLM** (optional): when a ``ModelRouter`` is supplied, each
  non-empty bucket's facts are compressed into one short paragraph.
  Any LLM failure falls back to the heuristic rendering for that
  bucket — distillation must never lose the baseline.

Honesty contract: buckets with no supporting facts keep their existing
summary untouched. We never invent user context.
"""

from __future__ import annotations

import logging
from datetime import UTC, datetime
from typing import Any

from runtime.memory.semantics import MemoryAuthor, fact_origin

from . import user_store
from ._memory_intelligence import fact_is_current

_log = logging.getLogger(__name__)

_RECENT_MONTHS_DAYS = 90
_EARLIER_CONTEXT_DAYS = 365
_TOP_OF_MIND_FACTS = 5
_BUCKET_FACTS = 8
_LLM_SUMMARY_MAX_TOKENS = 220

_WORK_KEYWORDS = (
    "工作",
    "项目",
    "代码",
    "部署",
    "仓库",
    "上线",
    "需求",
    "客户",
    "团队",
    "work",
    "project",
    "repo",
    "deploy",
    "code",
    "bug",
    "release",
    "client",
)
_PERSONAL_KEYWORDS = (
    "喜欢",
    "偏好",
    "习惯",
    "生日",
    "家庭",
    "不吃",
    "过敏",
    "称呼",
    "prefer",
    "favorite",
    "like",
    "dislike",
    "birthday",
    "family",
    "personal",
)
_WORK_CATEGORIES = {"work", "project", "task", "code", "job", "architecture", "ops", "rule"}
_PERSONAL_CATEGORIES = {"personal", "preference", "profile"}


def consolidate_facts(
    facts: list[dict[str, Any]], *, now_dt: datetime, stale_days: int
) -> tuple[int, int]:
    """Mark conflicts and stale notes before distillation, without touching storage."""
    now = now_dt.isoformat()

    superseded_count = 0
    archived_count = 0
    kept_active_so_far: list[dict[str, Any]] = []

    # An unverified note may never displace an explicit correction.
    for fact in sorted(
        reversed(facts), key=lambda f: f["origin"]["author"] == "user", reverse=True
    ):
        if not isinstance(fact, dict):
            continue
        if not user_store.fact_is_current(fact, now=now_dt):
            continue
        conflict_ids = set(
            user_store.find_conflicting_fact_ids(
                str(fact.get("content") or ""),
                [
                    f
                    for f in kept_active_so_far
                    if f["owner"] == fact["owner"] and f["tenant_id"] == fact["tenant_id"]
                ],
                scope=str(fact.get("scope") or "global"),
                agent_id=str(fact.get("agent_id") or ""),
                project=str(fact.get("project") or ""),
                new_slot_key=str(fact.get("slot_key") or ""),
            )
        )
        if conflict_ids:
            # A newer fact in kept_active_so_far supersedes this older fact
            newer_id = str(kept_active_so_far[0].get("id") or "")
            for candidate in kept_active_so_far:
                if str(candidate.get("id") or "") in conflict_ids:
                    newer_id = str(candidate.get("id") or "")
                    break
            fact["status"] = "superseded"
            fact["valid_until"] = now
            fact["superseded_by"] = newer_id
            fact["updatedAt"] = now
            superseded_count += 1
            continue

        is_pinned = bool(fact.get("pinned")) or str(fact.get("layer") or "L1").upper() == "L0"
        if (
            not is_pinned
            and user_store._coerce_int(fact.get("hit_count"), 0) == 0
            and user_store._coerce_float(fact.get("confidence"), 0.85) < 0.45
        ):
            raw_ts = str(fact.get("updatedAt") or fact.get("createdAt") or "").replace(
                "Z", "+00:00"
            )
            try:
                fact_dt = datetime.fromisoformat(raw_ts).astimezone(UTC)
            except ValueError:
                # An unreadable date cannot establish that the fact is stale.
                fact_dt = None
            if fact_dt is not None and (now_dt - fact_dt).total_seconds() >= stale_days * 86_400:
                fact["status"] = "archived"
                fact["valid_until"] = now
                fact["updatedAt"] = now
                archived_count += 1
                continue

        kept_active_so_far.append(fact)

    return superseded_count, archived_count


def _parse_ts(value: Any) -> datetime | None:
    if not isinstance(value, str) or not value.strip():
        return None
    raw = value.strip()
    if raw.endswith("Z"):
        raw = raw[:-1] + "+00:00"
    try:
        return datetime.fromisoformat(raw).astimezone(UTC)
    except ValueError:
        return None


def _fact_text(fact: dict[str, Any]) -> str:
    return " ".join(str(fact.get("content") or "").split()).strip()


def _matches_any(text: str, keywords: tuple[str, ...]) -> bool:
    haystack = text.casefold()
    return any(k.casefold() in haystack for k in keywords)


def _classify_user_bucket(fact: dict[str, Any]) -> str | None:
    """Route a fact to workContext / personalContext, or None."""
    category = str(fact.get("category") or "").casefold()
    text = _fact_text(fact)
    if category in _WORK_CATEGORIES or _matches_any(text, _WORK_KEYWORDS):
        return "workContext"
    if category in _PERSONAL_CATEGORIES or _matches_any(text, _PERSONAL_KEYWORDS):
        return "personalContext"
    return None


def _age_bucket(fact: dict[str, Any], now: datetime) -> str | None:
    """Route a fact to a history bucket by age; None when undated."""
    ts = _parse_ts(fact.get("createdAt"))
    if ts is None:
        return None
    days = (now - ts).days
    if days <= _RECENT_MONTHS_DAYS:
        return "recentMonths"
    if days <= _EARLIER_CONTEXT_DAYS:
        return "earlierContext"
    return "longTermBackground"


def _heuristic_summary(facts: list[dict[str, Any]], *, limit: int) -> str:
    """Join the newest fact texts into one compact line."""
    texts = [t for t in (_fact_text(f) for f in facts[-limit:]) if t]
    return "；".join(texts)


def _llm_summary(router: Any, bucket: str, facts: list[dict[str, Any]], model: str | None) -> str:
    """Compress one bucket's facts via the LLM; raises on failure."""
    from runtime.platform.models.llm import Message, ModelRequest

    lines = "\n".join(f"- {_fact_text(f)}" for f in facts if _fact_text(f))
    req = ModelRequest(
        model=model or getattr(router, "default_model", None) or "default",
        messages=[
            Message(
                role="system",
                content=(
                    "你是记忆蒸馏器。把用户的原始事实列表压缩成一段不超过 "
                    "120 字的第三人称摘要，保留具体偏好与约束，不要编造，"
                    "不要列表，不要解释。只输出摘要文本。"
                ),
            ),
            Message(role="user", content=f"桶：{bucket}\n事实：\n{lines}"),
        ],
        max_tokens=_LLM_SUMMARY_MAX_TOKENS,
        temperature=0.1,
    )
    resp = router.call(req)
    return (getattr(resp, "text", "") or "").strip()


def _bucket_facts(
    facts: list[dict[str, Any]],
    now: datetime,
) -> dict[str, dict[str, Any]]:
    """Group active facts into the six buckets (skipping superseded/archived ones)."""
    active_facts = [f for f in facts if fact_is_current(f, now=now)]
    work = [f for f in active_facts if _classify_user_bucket(f) == "workContext"]
    personal = [f for f in active_facts if _classify_user_bucket(f) == "personalContext"]
    top = active_facts[-_TOP_OF_MIND_FACTS:]
    recent, earlier, longterm = [], [], []
    for fact in active_facts:
        bucket = _age_bucket(fact, now)
        if bucket == "recentMonths":
            recent.append(fact)
        elif bucket == "earlierContext":
            earlier.append(fact)
        elif bucket == "longTermBackground":
            longterm.append(fact)

    out: dict[str, dict[str, Any]] = {}
    for name, group, bucket_facts, limit in (
        ("workContext", "user", work, _BUCKET_FACTS),
        ("personalContext", "user", personal, _BUCKET_FACTS),
        ("topOfMind", "user", top, _TOP_OF_MIND_FACTS),
        ("recentMonths", "history", recent, _BUCKET_FACTS),
        ("earlierContext", "history", earlier, _BUCKET_FACTS),
        ("longTermBackground", "history", longterm, _BUCKET_FACTS),
    ):
        if bucket_facts:
            out[name] = {"group": group, "facts": bucket_facts, "limit": limit}
    return out


def distill_user_memory(
    router: Any | None = None,
    *,
    model: str | None = None,
    now: datetime | None = None,
) -> dict[str, Any]:
    """Rewrite the six summary buckets from the current fact list.

    Returns ``{ok, buckets_written, buckets, used_llm}``. Never raises:
    a distillation failure must not take down the caller's scheduler.
    """
    try:
        now_dt = (now or datetime.now(UTC)).astimezone(UTC)
        memory = user_store.read_memory()
        facts = [f for f in memory.get("facts") or [] if isinstance(f, dict)]
        grouped = _bucket_facts(facts, now_dt)

        written: list[str] = []
        used_llm = False
        for name, info in grouped.items():
            bucket_facts = info["facts"]
            summary = _heuristic_summary(bucket_facts, limit=info["limit"])
            author = MemoryAuthor.DERIVED
            if router is not None:
                try:
                    llm_text = _llm_summary(router, name, bucket_facts, model)
                    if llm_text:
                        summary = llm_text
                        used_llm = True
                        author = MemoryAuthor.MODEL
                except Exception:  # noqa: BLE001 — heuristic fallback per bucket
                    _log.debug("memory distill: LLM failed for %s, using heuristic", name)
            if not summary:
                continue
            memory[info["group"]][name] = {
                "summary": summary,
                "updatedAt": now_dt.isoformat(),
                "origin": fact_origin(author),
            }
            written.append(name)

        if not written:
            return {"ok": True, "buckets_written": 0, "buckets": [], "used_llm": False}

        # Never hold the writer lock while running the optional model. A concurrent
        # edit, deletion, import or clear invalidates every summary from this snapshot.
        with user_store.memory_transaction():
            current = user_store.read_memory()
            if current["lastUpdated"] != memory["lastUpdated"] or current["facts"] != facts:
                return {
                    "ok": False,
                    "error": "memory changed during distillation",
                    "buckets_written": 0,
                    "buckets": [],
                    "used_llm": used_llm,
                }
            user_store.write_memory(memory)
        return {
            "ok": True,
            "buckets_written": len(written),
            "buckets": written,
            "used_llm": used_llm,
        }
    except Exception as exc:  # noqa: BLE001 — scheduler-safe contract
        _log.exception("memory distill failed")
        return {
            "ok": False,
            "error": f"{type(exc).__name__}: {exc}",
            "buckets_written": 0,
            "buckets": [],
            "used_llm": False,
        }


__all__ = ["distill_user_memory"]
