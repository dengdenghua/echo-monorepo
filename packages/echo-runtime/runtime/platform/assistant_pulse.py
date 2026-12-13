"""Echo Pulse synthesis engine: briefings, subscribed research topics, and cron schedules."""

from __future__ import annotations

import contextlib
import re
import threading
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from uuid import uuid4

from runtime.execution.cron_store import _mutate_cron_jobs, bind_cron_job_scope, cron_job_identity
from runtime.memory.semantics import normalize_origin
from runtime.memory.users._memory_intelligence import fact_is_current, redact_sensitive_memory_text
from runtime.memory.users._user_memory_schema import MemoryViewer, fact_visible_to
from runtime.memory.users.user_store import read_config, read_memory
from runtime.platform.assistant_duties import AssistantDutyStore, _active_scope
from runtime.platform.assistant_patrol import PATROL_ID, is_patrol_item, patrol_card_fields
from runtime.platform.assistant_push import AssistantPushStore
from runtime.platform.io import atomic_write_json, path_transaction, read_json_file
from runtime.platform.process.paths import app_paths
from runtime.safety.auth.scope import TenantScope, tenant_scoped_path

PULSE_SCHEMA = "echo.assistant_pulse.v1"
PULSE_TOPICS_SCHEMA = "echo.assistant_pulse_topics.v1"
PULSE_CRON_JOB_NAME = "assistant_pulse:nightly_research"

_GOAL_PATTERN = re.compile(
    r"\b(?:goal|project|todo|deadline|target)\b|目标|待办|计划|里程碑|项目|截止",
    re.IGNORECASE,
)
_GOAL_CATEGORIES = frozenset({"goal", "project", "todo"})
_SAFE_TOPIC_ID = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")
_TOPICS_LOCK = threading.RLock()
_MAX_TOPICS = 20

_PERIOD_TITLES = {
    "morning": "晨间主动简报",
    "afternoon": "午间巡检简报",
    "evening": "晚间复盘简报",
}


def _trusted_scope(explicit: TenantScope | None) -> TenantScope | None:
    resolved = _active_scope(explicit)
    if resolved is not None and resolved.allow_cross_tenant:
        return TenantScope(resolved.tenant_id, resolved.actor_id)
    return resolved


def _resolve_period(now: datetime | None = None) -> str:
    current = now if now is not None else datetime.now().astimezone()
    hour = current.hour
    if hour < 12:
        return "morning"
    if hour < 18:
        return "afternoon"
    return "evening"


def _now_iso(now: datetime | None = None) -> str:
    return _utc_now(now).isoformat().replace("+00:00", "Z")


def _utc_now(now: datetime | None = None) -> datetime:
    if now is None:
        return datetime.now(UTC)
    return now.astimezone(UTC) if now.tzinfo is not None else now.replace(tzinfo=UTC)


def _parse_iso(raw: Any) -> datetime | None:
    if not isinstance(raw, str) or not raw.strip():
        return None
    text = raw.strip()
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    with contextlib.suppress(ValueError):
        parsed = datetime.fromisoformat(text)
        return parsed if parsed.tzinfo is not None else parsed.replace(tzinfo=UTC)
    return None


def _default_topics_state() -> dict[str, Any]:
    return {
        "schema": PULSE_TOPICS_SCHEMA,
        "nightly_research_enabled": False,
        "schedule": "0 7 * * *",
        "topics": [],
        "updated_at": _now_iso(),
    }


def _validate_topics_state(payload: Any) -> None:
    if not isinstance(payload, dict) or payload.get("schema") != PULSE_TOPICS_SCHEMA:
        raise RuntimeError("pulse topics state is invalid")
    if not isinstance(payload.get("topics"), list):
        raise RuntimeError("pulse topics list is invalid")


class PulseTopicStore:
    """Thread-safe store for subscribed Echo Pulse web research topics and nightly schedule."""

    def __init__(self, scope: TenantScope | None = None, *, path: str | Path | None = None) -> None:
        self._scope = scope
        self._base_path = Path(path) if path is not None else None

    def _effective_path(self) -> Path:
        base = self._base_path or (app_paths().data_dir / "assistant" / "pulse_topics.json")
        if self._base_path is not None and self._scope is None:
            return base
        return tenant_scoped_path(base, _trusted_scope(self._scope))

    def _read(self) -> dict[str, Any]:
        target = self._effective_path()
        with path_transaction(target):
            data = read_json_file(
                target,
                default_factory=_default_topics_state,
                validate=_validate_topics_state,
            )
            return dict(data)

    def _write(self, state: dict[str, Any]) -> dict[str, Any]:
        target = self._effective_path()
        state["schema"] = PULSE_TOPICS_SCHEMA
        state["updated_at"] = _now_iso()
        with path_transaction(target):
            atomic_write_json(target, state)
        return state

    def get_state(self) -> dict[str, Any]:
        state = self._read()
        return {
            "schema": PULSE_TOPICS_SCHEMA,
            "nightly_research_enabled": bool(state.get("nightly_research_enabled", False)),
            "schedule": str(state.get("schedule") or "0 7 * * *"),
            "topics": [dict(t) for t in (state.get("topics") or []) if isinstance(t, dict)],
            "updated_at": str(state.get("updated_at") or ""),
        }

    def add_topic(
        self,
        *,
        label: str,
        query: str | None = None,
        enabled: bool = True,
    ) -> dict[str, Any]:
        clean_label = (label or "").strip()[:80]
        if not clean_label:
            raise ValueError("topic label must not be empty")
        clean_query = (query or clean_label).strip()[:200] or clean_label
        now = _now_iso()
        with _TOPICS_LOCK:
            state = self._read()
            topics = [dict(t) for t in (state.get("topics") or []) if isinstance(t, dict)]
            for idx, existing in enumerate(topics):
                if str(existing.get("label") or "").strip().lower() == clean_label.lower():
                    updated = {
                        **existing,
                        "label": clean_label,
                        "query": clean_query,
                        "enabled": bool(enabled),
                    }
                    topics[idx] = updated
                    state["topics"] = topics
                    self._write(state)
                    return updated
            if len(topics) >= _MAX_TOPICS:
                raise ValueError("pulse topics limit reached")
            record = {
                "id": f"top_{uuid4().hex[:10]}",
                "label": clean_label,
                "query": clean_query,
                "enabled": bool(enabled),
                "created_at": now,
                "last_run_at": None,
            }
            topics.insert(0, record)
            state["topics"] = topics
            self._write(state)
            return record

    def delete_topic(self, topic_id: str) -> bool:
        clean_id = (topic_id or "").strip().lower()
        if not _SAFE_TOPIC_ID.fullmatch(clean_id):
            return False
        with _TOPICS_LOCK:
            state = self._read()
            topics = list(state.get("topics") or [])
            kept = [t for t in topics if str(t.get("id") or "") != clean_id]
            if len(kept) == len(topics):
                return False
            state["topics"] = kept
            self._write(state)
            return True

    def set_nightly_schedule(self, *, enabled: bool, schedule: str | None = None) -> dict[str, Any]:
        clean_sched = (schedule or "").strip()[:64]
        with _TOPICS_LOCK:
            state = self._read()
            state["nightly_research_enabled"] = bool(enabled)
            if clean_sched:
                state["schedule"] = clean_sched
            return self._write(state)

    def mark_topic_run(self, topic_id: str, *, now: datetime | None = None) -> None:
        clean_id = (topic_id or "").strip().lower()
        if not clean_id:
            return
        with _TOPICS_LOCK:
            state = self._read()
            topics = list(state.get("topics") or [])
            for idx, item in enumerate(topics):
                if isinstance(item, dict) and item.get("id") == clean_id:
                    topics[idx] = {**item, "last_run_at": _now_iso(now)}
                    state["topics"] = topics
                    self._write(state)
                    break


def sync_pulse_schedule_to_cron(
    topic_state: dict[str, Any],
    *,
    scope: TenantScope | None = None,
    jobs_path: Path | str | None = None,
) -> dict[str, Any]:
    """Sync Echo Pulse nightly web research state into cron_jobs.json."""
    target_path = Path(jobs_path) if jobs_path is not None else app_paths().cron_jobs_path
    enabled = bool(topic_state.get("nightly_research_enabled", False))
    schedule = str(topic_state.get("schedule") or "0 7 * * *")
    topic_labels = [
        str(t.get("label") or "").strip()
        for t in (topic_state.get("topics") or [])
        if isinstance(t, dict) and t.get("enabled", True) and str(t.get("label") or "").strip()
    ]

    owner: dict[str, Any] = {"name": PULSE_CRON_JOB_NAME}
    bind_cron_job_scope(owner, _trusted_scope(scope))
    key = cron_job_identity(owner)

    def _mutate(jobs: list[dict[str, Any]]) -> str:
        if any(cron_job_identity(j) == key and j.get("source") != "assistant_pulse" for j in jobs):
            raise ValueError("schedule name already in use")
        jobs[:] = [j for j in jobs if cron_job_identity(j) != key]
        if not enabled or not topic_labels:
            return "removed"
        focus = "、".join(topic_labels[:4])
        job_row: dict[str, Any] = {
            **owner,
            "command": "echo_pulse:nightly_research",
            "cron_expression": schedule,
            "prompt": f"[Echo Pulse 定时联网研报] 针对 {focus} 检索最新进展并生成附来源引用的简报。",
            "source": "assistant_pulse",
        }
        jobs.append(job_row)
        return "synced"

    action = _mutate_cron_jobs(target_path, _mutate)
    return {"job_name": PULSE_CRON_JOB_NAME, "action": action, "path": str(target_path)}


def is_pulse_research_job(job: dict[str, Any]) -> bool:
    """Whether a cron row is the Echo Pulse nightly research schedule."""
    return (
        job.get("source") == "assistant_pulse"
        and job.get("command") == "echo_pulse:nightly_research"
    )


def _is_visible_fact(
    fact: dict[str, Any],
    *,
    now_utc: datetime,
    min_confidence: float,
    viewer: MemoryViewer,
) -> bool:
    content = str(fact.get("content") or "").strip()
    if not content:
        return False
    _, has_secret = redact_sensitive_memory_text(content)
    if has_secret:
        return False
    if not fact_is_current(fact, now=now_utc) or not fact_visible_to(fact, viewer):
        return False
    if str(fact.get("scope") or "global") != "global":
        return False
    try:
        conf = float(fact.get("confidence", 0.85))
    except (TypeError, ValueError):
        conf = 0.0
    return conf >= min_confidence


def _is_goal_fact(fact: dict[str, Any]) -> bool:
    category = str(fact.get("category") or "").strip().lower()
    if category in _GOAL_CATEGORIES:
        return True
    if category in {"preference", "preferences"}:
        return False
    content = str(fact.get("content") or "")
    return bool(_GOAL_PATTERN.search(content))


def _filter_top_of_mind(
    user_section: dict[str, Any],
    visible_contents: set[str],
) -> str:
    top_obj = user_section.get("topOfMind")
    if not isinstance(top_obj, dict):
        return ""
    raw_summary = str(top_obj.get("summary") or "").strip()
    if not raw_summary:
        return ""
    _, has_secret = redact_sensitive_memory_text(raw_summary)
    if has_secret:
        return ""
    origin = normalize_origin(top_obj.get("origin"))
    if origin.get("author") in {"derived", "model"}:
        kept = [
            seg.strip()
            for seg in re.split(r"[；;\n]+", raw_summary)
            if seg.strip() and seg.strip().casefold() in visible_contents
        ]
        return "；".join(kept)
    return raw_summary


def _pulse_memory(
    scope: TenantScope | None,
    now: datetime | None = None,
) -> tuple[list[dict[str, Any]], str]:
    """Return filtered, ranked goal facts and corroborated topOfMind for Echo Pulse & patrol."""
    effective_scope = _trusted_scope(scope)
    try:
        cfg = read_config(effective_scope)
        if not cfg["enabled"] or not cfg["injection_enabled"]:
            return [], ""
        memory_doc = read_memory(effective_scope)
    except (OSError, ValueError, TypeError):
        return [], ""

    now_utc = _utc_now(now)
    min_conf = float(cfg.get("fact_confidence_threshold", 0.5) if cfg else 0.5)
    viewer = (
        MemoryViewer(effective_scope.actor_id, effective_scope.tenant_id)
        if effective_scope
        else MemoryViewer("local-user")
    )

    visible_facts = [
        fact
        for fact in (memory_doc.get("facts") or [])
        if isinstance(fact, dict)
        and _is_visible_fact(
            fact,
            now_utc=now_utc,
            min_confidence=min_conf,
            viewer=viewer,
        )
    ]
    visible_contents = {str(f.get("content") or "").strip().casefold() for f in visible_facts}

    deduped_goals: dict[str, dict[str, Any]] = {}
    for fact in visible_facts:
        if not _is_goal_fact(fact):
            continue
        key = str(fact.get("content") or "").strip().casefold()
        rank = (
            1 if fact.get("pinned") else 0,
            float(fact.get("confidence", 0.85)),
            str(fact.get("updatedAt") or fact.get("createdAt") or ""),
        )
        prev = deduped_goals.get(key)
        if prev is None or rank > prev["_rank"]:
            deduped_goals[key] = {**fact, "_rank": rank}

    ranked_goals = sorted(
        deduped_goals.values(),
        key=lambda item: item["_rank"],
        reverse=True,
    )
    clean_goals = [{k: v for k, v in item.items() if k != "_rank"} for item in ranked_goals]
    top_of_mind = _filter_top_of_mind(memory_doc.get("user") or {}, visible_contents)
    return clean_goals, top_of_mind


def _read_enabled_push_targets(scope: TenantScope | None) -> list[dict[str, Any]]:
    with contextlib.suppress(Exception):
        targets = AssistantPushStore(scope=scope).list_targets(redact=True)
        return [t for t in targets if t.get("enabled")]
    return []


def _extract_citations(item: dict[str, Any]) -> list[dict[str, str]]:
    payload = item.get("action_payload")
    if not isinstance(payload, dict):
        return []
    raw_list = payload.get("citations")
    if not isinstance(raw_list, list):
        return []
    citations: list[dict[str, str]] = []
    for entry in raw_list[:4]:
        if not isinstance(entry, dict):
            continue
        url = str(entry.get("url") or "").strip()
        title = str(entry.get("title") or url).strip()
        if not url:
            continue
        citations.append(
            {
                "title": title[:120],
                "url": url,
                "snippet": str(entry.get("snippet") or "").strip()[:180],
            }
        )
    return citations


def _default_web_search(query: str, max_results: int = 3) -> list[dict[str, str]]:
    with contextlib.suppress(Exception):
        import httpx

        from runtime.execution.suckers.web_skills_catalog import (
            _ddg_search,
            _ddgs_text_search,
        )

        ddgs_results = _ddgs_text_search(query, max_results)
        if ddgs_results:
            return ddgs_results
        with httpx.Client(timeout=8.0, follow_redirects=True) as client:
            payload = _ddg_search(client, query, max_results)
        raw = payload.get("results") if isinstance(payload, dict) else []
        if isinstance(raw, list):
            return [r for r in raw if isinstance(r, dict) and r.get("url")]
    return []


def build_assistant_pulse(
    scope: TenantScope | None = None,
    *,
    now: datetime | None = None,
) -> dict[str, Any]:
    """Build a prioritized Echo Pulse briefing snapshot from live assistant state."""
    effective_scope = _trusted_scope(scope)
    state = AssistantDutyStore(scope=effective_scope).get_state()
    global_paused = bool(state.get("global_paused", False))
    duties = [d for d in (state.get("duties") or []) if isinstance(d, dict)]
    enabled_duties = [d for d in duties if d.get("enabled") and not d.get("paused")]
    briefing_items = [
        item for item in (state.get("briefing_items") or []) if isinstance(item, dict)
    ]
    unread_briefings = [
        item for item in briefing_items if str(item.get("status") or "unread") == "unread"
    ]
    prioritized_briefings = sorted(
        unread_briefings,
        key=lambda it: 0 if str(it.get("kind") or "") in {"email_draft", "watch_alert"} else 1,
    )

    goal_facts, top_of_mind = _pulse_memory(effective_scope, now=now)
    enabled_push_targets = _read_enabled_push_targets(effective_scope)
    topic_state = PulseTopicStore(scope=effective_scope).get_state()

    cards: list[dict[str, Any]] = []
    covered_duty_ids: set[str] = set()

    # Even a full attention queue should leave the latest patrol accessible.
    visible = prioritized_briefings[:6]
    visible.extend(item for item in prioritized_briefings[6:] if is_patrol_item(item))
    for item in visible:
        item_id = str(item.get("id") or "")
        kind = str(item.get("kind") or "briefing")
        title = str(item.get("title") or "主动简报").strip()
        summary = str(item.get("summary") or "").strip()
        payload = item.get("action_payload")
        if (
            isinstance(payload, dict)
            and payload.get("source") == "echo_pulse"
            and payload.get("digest_version") != 2
        ):
            # Older digests embedded raw memory. It may since have been revoked.
            summary = ""
        duty_id = item.get("source_duty_id")
        if isinstance(duty_id, str) and duty_id.strip():
            covered_duty_ids.add(duty_id.strip())
        category = "attention" if kind in {"email_draft", "watch_alert"} else "briefing"
        priority = "high" if category == "attention" else "normal"
        cards.append(
            {
                "id": f"pulse:{item_id or title}",
                "kind": kind,
                "category": category,
                "priority": priority,
                "title": title,
                "summary": summary or title,
                "created_at": str(item.get("created_at") or ""),
                "source_item_id": item_id or None,
                "duty_id": duty_id,
                "can_resolve": bool(item_id),
                "follow_up_prompt": (
                    f"展开处理这条简报「{title}」：{summary}"
                    if summary
                    else f"展开处理这条简报「{title}」"
                ),
                "action_route": None,
                "citations": _extract_citations(item),
                **patrol_card_fields(item),
            }
        )

    for idx, fact in enumerate(goal_facts[:4]):
        fact_id = str(fact.get("id") or f"goal_{idx}")
        content = str(fact.get("content") or "").strip()
        cards.append(
            {
                "id": f"goal:{fact_id}",
                "kind": "goal",
                "category": "goal",
                "priority": "normal",
                "title": "目标跟进",
                "summary": content,
                "created_at": str(fact.get("createdAt") or ""),
                "source_item_id": None,
                "duty_id": None,
                "can_resolve": False,
                "follow_up_prompt": f"跟进一下记忆中的目标进度：{content}",
                "action_route": None,
                "citations": [],
            }
        )

    if top_of_mind:
        cards.append(
            {
                "id": "context:top_of_mind",
                "kind": "context",
                "category": "context",
                "priority": "normal",
                "title": "近期重点上下文",
                "summary": top_of_mind,
                "created_at": "",
                "source_item_id": None,
                "duty_id": None,
                "can_resolve": False,
                "follow_up_prompt": f"继续我当前最关注的事项：{top_of_mind}",
                "action_route": None,
                "citations": [],
            }
        )

    duty_cards_added = 0
    for duty in enabled_duties:
        if duty_cards_added >= 3:
            break
        duty_id = str(duty.get("id") or "").strip()
        if duty_id == PATROL_ID or (duty_id and duty_id in covered_duty_ids):
            continue
        summary = str(duty.get("last_run_summary") or duty.get("last_summary") or "").strip()
        if not summary:
            continue
        title = str(duty.get("title") or "后台职责").strip()
        cards.append(
            {
                "id": f"duty:{duty_id or duty_cards_added}",
                "kind": "duty_digest",
                "category": "briefing",
                "priority": "low",
                "title": title,
                "summary": summary,
                "created_at": str(duty.get("last_run_at") or duty.get("updated_at") or ""),
                "source_item_id": None,
                "duty_id": duty_id or None,
                "can_resolve": False,
                "follow_up_prompt": f"复盘后台职责「{title}」的最新巡检结果：{summary}",
                "action_route": None,
                "citations": [],
            }
        )
        duty_cards_added += 1

    return {
        "schema": PULSE_SCHEMA,
        "period": _resolve_period(now),
        "generated_at": _now_iso(now),
        "global_paused": global_paused,
        "stats": {
            "unread_briefings": len(unread_briefings),
            "enabled_duties": len(enabled_duties),
            "active_goals": len(goal_facts),
            "connected_channels": len(enabled_push_targets),
        },
        "topics": topic_state["topics"],
        "nightly_research": {
            "enabled": topic_state["nightly_research_enabled"],
            "schedule": topic_state["schedule"],
        },
        "cards": cards,
    }


def generate_pulse_snapshot(
    scope: TenantScope | None = None,
    *,
    now: datetime | None = None,
) -> dict[str, Any]:
    """Synthesize an updated Echo Pulse digest briefing when active context exists."""
    effective_scope = _trusted_scope(scope)
    period = _resolve_period(now)
    current_utc = _utc_now(now)
    duty_store = AssistantDutyStore(scope=effective_scope)
    goal_facts, top_of_mind = _pulse_memory(effective_scope, now=current_utc)

    with duty_store.transaction():
        state = duty_store.get_state()
        global_paused = bool(state.get("global_paused", False))
        duties = [d for d in (state.get("duties") or []) if isinstance(d, dict)]
        enabled_duties = [
            d
            for d in duties
            if d.get("id") != PATROL_ID and d.get("enabled") and not d.get("paused")
        ]
        briefing_items = [
            item for item in (state.get("briefing_items") or []) if isinstance(item, dict)
        ]
        unread_briefings = [
            item for item in briefing_items if str(item.get("status") or "unread") == "unread"
        ]

        if not global_paused and (enabled_duties or goal_facts or top_of_mind):
            non_pulse_unread = [
                item
                for item in unread_briefings
                if not (
                    isinstance(item.get("action_payload"), dict)
                    and item["action_payload"].get("source") == "echo_pulse"
                )
            ]
            parts: list[str] = []
            if non_pulse_unread:
                parts.append(f"{len(non_pulse_unread)} 条待处理简报")
            if enabled_duties:
                duty_names = "、".join(
                    str(d.get("title") or "").strip() for d in enabled_duties[:3] if d.get("title")
                )
                parts.append(
                    f"{len(enabled_duties)} 项长期职责运行中"
                    + (f"（{duty_names}）" if duty_names else "")
                )
            if goal_facts:
                parts.append(f"{len(goal_facts)} 个目标待跟进")
            if top_of_mind:
                parts.append("当前有重点关注事项")

            digest_summary = "；".join(parts)
            digest_title = _PERIOD_TITLES.get(period, "主动巡检简报")
            cutoff = current_utc - timedelta(minutes=10)
            duplicate_recent = False
            for item in briefing_items:
                payload = item.get("action_payload")
                if not isinstance(payload, dict) or payload.get("source") != "echo_pulse":
                    continue
                if str(item.get("title") or "").strip() != digest_title:
                    continue
                if str(item.get("summary") or "").strip() != digest_summary:
                    continue
                created = _parse_iso(item.get("created_at"))
                if created is not None and created >= cutoff:
                    duplicate_recent = True
                    break

            if digest_summary and not duplicate_recent:
                duty_store.add_briefing_item(
                    kind="briefing",
                    title=digest_title,
                    summary=digest_summary,
                    action_payload={"source": "echo_pulse", "period": period, "digest_version": 2},
                    created_at=current_utc,
                )

    payload = build_assistant_pulse(scope=effective_scope, now=now)
    payload["refreshed"] = True
    return payload


def _resolve_research_targets(
    topic_store: PulseTopicStore,
    explicit_topics: list[str] | None,
) -> list[dict[str, str]]:
    if explicit_topics:
        return [
            {"id": "", "label": t.strip()[:80], "query": t.strip()[:200]}
            for t in explicit_topics[:3]
            if isinstance(t, str) and t.strip()
        ]
    topic_state = topic_store.get_state()
    enabled_topics = [
        t for t in topic_state.get("topics") or [] if t.get("enabled", True) and t.get("query")
    ]
    if enabled_topics:
        return [
            {
                "id": str(t.get("id") or ""),
                "label": str(t.get("label") or t.get("query") or "")[:80],
                "query": str(t.get("query") or t.get("label") or "")[:200],
            }
            for t in enabled_topics[:3]
        ]
    # Local memory is never an implicit authorization to send a web query.
    return []


def run_pulse_web_research(
    scope: TenantScope | None = None,
    *,
    topics: list[str] | None = None,
    search_fn: Callable[[str, int], list[dict[str, str]]] | None = None,
    now: datetime | None = None,
    notify: bool = False,
) -> dict[str, Any]:
    """Search only explicit or subscribed topics and emit deduplicated citation-backed Pulse cards."""
    effective_scope = _trusted_scope(scope)
    current_utc = _utc_now(now)
    cutoff = current_utc - timedelta(minutes=10)
    topic_store = PulseTopicStore(scope=effective_scope)
    duty_store = AssistantDutyStore(scope=effective_scope)
    targets = (
        [] if duty_store.is_globally_paused() else _resolve_research_targets(topic_store, topics)
    )
    runner = search_fn or _default_web_search

    created_cards = 0
    deduped_cards = 0
    created_titles: list[str] = []
    for target in targets:
        query = target["query"]
        label = target["label"]
        results: list[dict[str, str]] = []
        with contextlib.suppress(Exception):
            results = list(runner(query, 3) or [])
        citations = [
            {
                "title": str(r.get("title") or r.get("url") or "")[:120],
                "url": str(r.get("url") or "").strip(),
                "snippet": str(r.get("snippet") or r.get("body") or "").strip()[:180],
            }
            for r in results[:3]
            if isinstance(r, dict) and str(r.get("url") or "").strip()
        ]
        if not citations:
            continue
        bullets = [
            f"• {c['title']}" + (f"：{c['snippet'][:70]}" if c["snippet"] else "")
            for c in citations[:2]
        ]
        card_title = f"联网研报 · {label[:56]}"
        card_summary = " ".join(bullets)[:600]
        citation_urls = tuple(c["url"] for c in citations)

        added = False
        with duty_store.transaction():
            state = duty_store.get_state()
            existing_items = [
                item for item in (state.get("briefing_items") or []) if isinstance(item, dict)
            ]
            duplicate_recent = False
            for item in existing_items:
                item_payload = item.get("action_payload")
                if not isinstance(item_payload, dict):
                    continue
                if item_payload.get("source") != "echo_pulse_research":
                    continue
                created = _parse_iso(item.get("created_at"))
                if created is None or created < cutoff:
                    continue
                same_title = str(item.get("title") or "").strip() == card_title
                same_summary = str(item.get("summary") or "").strip() == card_summary
                existing_urls = tuple(
                    str(c.get("url") or "").strip()
                    for c in (item_payload.get("citations") or [])
                    if isinstance(c, dict) and str(c.get("url") or "").strip()
                )
                if same_title and (
                    same_summary or (citation_urls and existing_urls == citation_urls)
                ):
                    duplicate_recent = True
                    break

            if duplicate_recent:
                deduped_cards += 1
            else:
                duty_store.add_briefing_item(
                    kind="briefing",
                    title=card_title,
                    summary=card_summary,
                    action_payload={
                        "source": "echo_pulse_research",
                        "topic_id": target["id"] or None,
                        "query": query,
                        "citations": citations,
                    },
                    created_at=current_utc,
                )
                created_cards += 1
                created_titles.append(card_title)
                added = True
        if added and target["id"]:
            topic_store.mark_topic_run(target["id"], now=now)

    push_notified = False
    if notify and created_cards > 0 and not duty_store.is_globally_paused():
        with contextlib.suppress(Exception):
            from runtime.platform.assistant_push import dispatch_assistant_push

            push_result = dispatch_assistant_push(
                "briefing",
                f"Echo Pulse · {created_cards} 条联网研报已就绪",
                "；".join(created_titles[:3])[:400],
                scope=effective_scope,
            )
            push_notified = bool(int(push_result.get("sent") or 0) > 0)

    payload = build_assistant_pulse(scope=effective_scope, now=now)
    payload["researched_topics"] = len(targets)
    payload["created_cards"] = created_cards
    payload["deduped_cards"] = deduped_cards
    payload["push_notified"] = push_notified
    return payload


__all__ = [
    "PULSE_CRON_JOB_NAME",
    "PULSE_SCHEMA",
    "PULSE_TOPICS_SCHEMA",
    "PulseTopicStore",
    "_pulse_memory",
    "build_assistant_pulse",
    "generate_pulse_snapshot",
    "is_pulse_research_job",
    "run_pulse_web_research",
    "sync_pulse_schedule_to_cron",
]
