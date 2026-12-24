"""Unified proactive event engine with A0-A4 per-rule autonomy and deduplication.

Integrates time, file, mail, project, device, schedule, and environment events
with ``AssistantDutyStore`` (global pause & briefing feed) and
``DurableTaskPipeline`` (approval gating, verified execution & recovery).
"""

from __future__ import annotations

import hashlib
import re
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from uuid import uuid4

from runtime.execution.action_verifier import FileExistsVerifier
from runtime.execution.durable_task_pipeline import DurableTaskPipeline
from runtime.platform.assistant_duties import AssistantDutyStore
from runtime.platform.io import atomic_write_json, read_json_file
from runtime.platform.process.paths import app_paths

PROACTIVE_EVENTS_SCHEMA = "echo.proactive_events.v1"
EVENT_SOURCES: frozenset[str] = frozenset(
    {"time", "file", "mail", "project", "device", "schedule", "environment"}
)
AUTONOMY_LEVELS: tuple[str, ...] = ("A0", "A1", "A2", "A3", "A4")
_SAFE_ID = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")
_MAX_RULES = 100
_MAX_EVENTS = 200
_MAX_FINGERPRINTS = 100
_MAX_HISTORY = 100


def _now_iso() -> str:
    return datetime.now(UTC).isoformat().replace("+00:00", "Z")


def _parse_iso_epoch(raw: str) -> float | None:
    text = str(raw or "").strip()
    if not text:
        return None
    try:
        dt = datetime.fromisoformat(text.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=UTC)
        return dt.timestamp()
    except ValueError:
        return None


def _default_state() -> dict[str, Any]:
    return {
        "schema": PROACTIVE_EVENTS_SCHEMA,
        "rules": [],
        "events": [],
        "updated_at": _now_iso(),
    }


def _validate_state(payload: Any) -> None:
    if not isinstance(payload, dict) or payload.get("schema") != PROACTIVE_EVENTS_SCHEMA:
        raise RuntimeError("proactive events state is invalid")


def _event_fingerprint(source: str, topic: str, title: str, explicit: str = "") -> str:
    clean = str(explicit or "").strip()
    if clean:
        return clean[:128]
    raw = f"{source}\x00{topic.strip().casefold()}\x00{title.strip().casefold()}".encode()
    return hashlib.sha256(raw).hexdigest()[:24]


def _matches_rule(rule: dict[str, Any], event: dict[str, Any]) -> bool:
    if rule.get("paused"):
        return False
    if str(rule.get("source") or "") != str(event.get("source") or ""):
        return False
    rule_space = str(rule.get("space_id") or "").strip()
    event_space = str(event.get("space_id") or "").strip()
    if rule_space and event_space and rule_space != event_space:
        return False
    if rule_space and not event_space:
        return False
    pattern = str(rule.get("topic_pattern") or "*").strip().casefold()
    if not pattern or pattern == "*":
        return True
    haystack = f"{event.get('topic') or ''} {event.get('title') or ''}".casefold()
    return pattern in haystack


def _write_proactive_artifact(
    rule: dict[str, Any],
    event: dict[str, Any],
    task_id: str,
) -> dict[str, Any]:
    out_dir = app_paths().data_dir / "assistant" / "proactive_runs"
    out_dir.mkdir(parents=True, exist_ok=True)
    path = out_dir / f"{rule['id']}_{task_id}.md"
    content = (
        f"# 主动事件处理产物：{rule['title']}\n\n"
        f"- Rule ID: `{rule['id']}`\n"
        f"- Autonomy: `{rule['autonomy_level']}`\n"
        f"- Event Source: `{event['source']}`\n"
        f"- Event Title: `{event['title']}`\n"
        f"- Topic: `{event.get('topic') or '-'}`\n"
        f"- Task ID: `{task_id}`\n"
        f"- Handled At: `{_now_iso()}`\n\n"
        f"## 职责说明\n\n{rule.get('instruction') or event['title']}\n"
    )
    path.write_text(content, encoding="utf-8")
    return {
        "artifact_path": str(path),
        "summary": f"已按 {rule['autonomy_level']} 自动处理「{event['title']}」并落盘验证。",
    }


class ProactiveEventEngine:
    """Stores event-driven rules and dispatches incoming events under A0-A4 autonomy."""

    def __init__(
        self,
        state_path: Path | str | None = None,
        *,
        duty_store: AssistantDutyStore | None = None,
        pipeline: DurableTaskPipeline | None = None,
        echo_identity_store: Any = None,
        personalization_engine: Any = None,
    ) -> None:
        self.state_path = (
            Path(state_path)
            if state_path is not None
            else (app_paths().data_dir / "assistant" / "proactive_events.json")
        )
        self.duty_store = duty_store or AssistantDutyStore()
        self.pipeline = pipeline or DurableTaskPipeline(echo_identity_store=echo_identity_store)
        self._echo_identity_store = echo_identity_store
        self._personalization_engine = personalization_engine

    def _read(self) -> dict[str, Any]:
        return dict(
            read_json_file(
                self.state_path,
                default_factory=_default_state,
                validate=_validate_state,
            )
        )

    def _write(self, state: dict[str, Any]) -> dict[str, Any]:
        state["schema"] = PROACTIVE_EVENTS_SCHEMA
        state["updated_at"] = _now_iso()
        atomic_write_json(self.state_path, state)
        return state

    # ── Rule Management ──────────────────────────────────────────────────────

    def upsert_rule(
        self,
        *,
        title: str,
        source: str,
        autonomy_level: str = "A1",
        instruction: str = "",
        topic_pattern: str = "*",
        owner_id: str = "local-user",
        owner_person_id: str = "",
        space_id: str = "",
        paused: bool = False,
        cooldown_seconds: int = 300,
        rule_id: str | None = None,
        metadata: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        clean_title = str(title or "").strip()[:120]
        if not clean_title:
            raise ValueError("rule title is required")
        clean_source = str(source or "").strip().lower()
        if clean_source not in EVENT_SOURCES:
            raise ValueError(f"unsupported event source: {source!r}")
        clean_level = str(autonomy_level or "A1").strip().upper()
        if clean_level not in AUTONOMY_LEVELS:
            raise ValueError(f"unsupported autonomy_level: {autonomy_level!r}")
        clean_cooldown = max(0, min(86_400 * 30, int(cooldown_seconds)))

        if rule_id is not None:
            resolved_id = str(rule_id).strip().lower()
            if not _SAFE_ID.fullmatch(resolved_id):
                raise ValueError("invalid rule_id")
        else:
            resolved_id = f"rule_{uuid4().hex[:12]}"

        state = self._read()
        rules = list(state.get("rules") or [])
        now = _now_iso()
        existing = next((r for r in rules if r.get("id") == resolved_id), None)
        if existing is None and len(rules) >= _MAX_RULES:
            raise ValueError("maximum proactive rule count reached")

        record: dict[str, Any] = {
            "id": resolved_id,
            "title": clean_title,
            "source": clean_source,
            "autonomy_level": clean_level,
            "instruction": str(instruction or "").strip()[:2000],
            "topic_pattern": str(topic_pattern or "*").strip()[:120] or "*",
            "owner_id": str(owner_id or "local-user").strip(),
            "owner_person_id": str(owner_person_id or "").strip(),
            "space_id": str(space_id or "").strip(),
            "paused": bool(paused),
            "cooldown_seconds": clean_cooldown,
            "seen_fingerprints": list(existing.get("seen_fingerprints") or []) if existing else [],
            "handled_history": list(existing.get("handled_history") or []) if existing else [],
            "last_triggered_at": str(existing.get("last_triggered_at") or "") if existing else "",
            "created_at": str(existing.get("created_at") or now) if existing else now,
            "updated_at": now,
            "metadata": dict(metadata or (existing.get("metadata") if existing else {}) or {}),
        }
        rules = [r for r in rules if r.get("id") != resolved_id]
        rules.append(record)
        state["rules"] = rules
        self._write(state)
        return record

    def list_rules(
        self,
        *,
        owner_id: str | None = None,
        source: str | None = None,
        include_paused: bool = True,
    ) -> list[dict[str, Any]]:
        rules = list(self._read().get("rules") or [])
        out: list[dict[str, Any]] = []
        for rule in rules:
            if owner_id and rule.get("owner_id") != owner_id:
                continue
            if source and rule.get("source") != source.strip().lower():
                continue
            if not include_paused and rule.get("paused"):
                continue
            out.append(rule)
        return out

    def get_rule(self, rule_id: str) -> dict[str, Any] | None:
        return next((r for r in self._read().get("rules") or [] if r.get("id") == rule_id), None)

    def patch_rule(self, rule_id: str, **updates: Any) -> dict[str, Any] | None:
        state = self._read()
        rules = list(state.get("rules") or [])
        target = next((r for r in rules if r.get("id") == rule_id), None)
        if target is None:
            return None
        if "autonomy_level" in updates and updates["autonomy_level"] is not None:
            lvl = str(updates["autonomy_level"]).strip().upper()
            if lvl not in AUTONOMY_LEVELS:
                raise ValueError(f"unsupported autonomy_level: {lvl!r}")
            target["autonomy_level"] = lvl
        if "paused" in updates and updates["paused"] is not None:
            target["paused"] = bool(updates["paused"])
        if "cooldown_seconds" in updates and updates["cooldown_seconds"] is not None:
            target["cooldown_seconds"] = max(0, min(86_400 * 30, int(updates["cooldown_seconds"])))
        for field in ("title", "instruction", "topic_pattern"):
            if field in updates and updates[field] is not None:
                target[field] = str(updates[field]).strip()
        target["updated_at"] = _now_iso()
        state["rules"] = rules
        self._write(state)
        return dict(target)

    def delete_rule(self, rule_id: str) -> bool:
        state = self._read()
        rules = list(state.get("rules") or [])
        next_rules = [r for r in rules if r.get("id") != rule_id]
        if len(next_rules) == len(rules):
            return False
        state["rules"] = next_rules
        self._write(state)
        return True

    # ── Event Dispatch ───────────────────────────────────────────────────────

    def emit_event(
        self,
        *,
        source: str,
        title: str,
        topic: str = "",
        payload: dict[str, Any] | None = None,
        space_id: str = "",
        person_id: str = "",
        fingerprint: str = "",
        executor: Callable[..., dict[str, Any]] | None = None,
        verifier: Any = None,
    ) -> dict[str, Any]:
        clean_source = str(source or "").strip().lower()
        if clean_source not in EVENT_SOURCES:
            raise ValueError(f"unsupported event source: {source!r}")
        clean_title = str(title or "").strip()[:200]
        if not clean_title:
            raise ValueError("event title is required")

        now_iso = _now_iso()
        now_epoch = _parse_iso_epoch(now_iso) or 0.0
        eff_fp = _event_fingerprint(clean_source, topic, clean_title, fingerprint)
        event_record: dict[str, Any] = {
            "id": f"evt_{uuid4().hex[:14]}",
            "source": clean_source,
            "title": clean_title,
            "topic": str(topic or "").strip()[:120],
            "space_id": str(space_id or "").strip(),
            "person_id": str(person_id or "").strip(),
            "fingerprint": eff_fp,
            "payload": dict(payload or {}),
            "occurred_at": now_iso,
        }

        state = self._read()
        events = list(state.get("events") or [])
        actions: list[dict[str, Any]] = []
        suppressed: list[dict[str, Any]] = []

        if self.duty_store.is_globally_paused():
            suppressed.append({"reason": "global_pause"})
            event_record["matched_rules"] = 0
            event_record["actions"] = []
            event_record["suppressed"] = suppressed
            events.append(event_record)
            state["events"] = events[-_MAX_EVENTS:]
            self._write(state)
            return {
                "schema": PROACTIVE_EVENTS_SCHEMA,
                "event": event_record,
                "matched_rules": 0,
                "actions": [],
                "suppressed": suppressed,
            }

        rules = list(state.get("rules") or [])
        matched_count = 0
        for rule in rules:
            if not _matches_rule(rule, event_record):
                continue
            matched_count += 1
            seen = list(rule.get("seen_fingerprints") or [])
            if eff_fp in seen:
                suppressed.append({"rule_id": rule["id"], "reason": "duplicate_fingerprint"})
                continue
            last_ts = _parse_iso_epoch(str(rule.get("last_triggered_at") or ""))
            cooldown = int(rule.get("cooldown_seconds") or 0)
            if last_ts is not None and cooldown > 0 and (now_epoch - last_ts) < cooldown:
                suppressed.append({"rule_id": rule["id"], "reason": "cooldown_active"})
                continue

            level = str(rule.get("autonomy_level") or "A1").upper()
            if level == "A0":
                suppressed.append({"rule_id": rule["id"], "reason": "autonomy_A0_passive"})
                continue

            if self._personalization_engine is not None:
                target_person = (
                    event_record["person_id"]
                    or str(rule.get("owner_person_id") or "")
                    or str(rule.get("owner_id") or "local-user")
                )
                p_decision = self._personalization_engine.should_interrupt(
                    target_person,
                    topic=event_record["topic"] or event_record["title"],
                )
                if not p_decision.get("allow", True):
                    suppressed.append(
                        {
                            "rule_id": rule["id"],
                            "reason": f"personalization_{p_decision.get('reason', 'suppressed')}",
                        }
                    )
                    continue

            action_res = self._execute_rule_action(
                rule,
                event_record,
                level=level,
                fingerprint=eff_fp,
                executor=executor,
                verifier=verifier,
            )
            actions.append(action_res)
            seen.append(eff_fp)
            rule["seen_fingerprints"] = seen[-_MAX_FINGERPRINTS:]
            rule["last_triggered_at"] = now_iso
            rule["updated_at"] = now_iso
            if level == "A4":
                history = list(rule.get("handled_history") or [])
                history.append(
                    {
                        "event_id": event_record["id"],
                        "topic": event_record["topic"],
                        "title": event_record["title"],
                        "fingerprint": eff_fp,
                        "verified": bool(action_res.get("verified", False)),
                        "at": now_iso,
                    }
                )
                rule["handled_history"] = history[-_MAX_HISTORY:]

        event_record["matched_rules"] = matched_count
        event_record["actions"] = actions
        event_record["suppressed"] = suppressed
        events.append(event_record)
        state["rules"] = rules
        state["events"] = events[-_MAX_EVENTS:]
        self._write(state)
        return {
            "schema": PROACTIVE_EVENTS_SCHEMA,
            "event": event_record,
            "matched_rules": matched_count,
            "actions": actions,
            "suppressed": suppressed,
        }

    def _execute_rule_action(
        self,
        rule: dict[str, Any],
        event: dict[str, Any],
        *,
        level: str,
        fingerprint: str,
        executor: Callable[..., dict[str, Any]] | None,
        verifier: Any,
    ) -> dict[str, Any]:
        if level == "A1":
            kind = "watch_alert" if event["source"] in {"device", "project"} else "briefing"
            briefing = self.duty_store.add_briefing_item(
                kind=kind,
                title=f"主动提醒：{event['title']}",
                summary=rule.get("instruction") or f"事件源 {event['source']}：{event['title']}",
                source_duty_id=None,
                action_payload={"rule_id": rule["id"], "event_id": event["id"], "level": "A1"},
            )
            return {
                "rule_id": rule["id"],
                "autonomy_level": "A1",
                "action": "notified",
                "briefing_id": briefing["id"],
                "verified": False,
                "escalated": False,
            }

        approval_policy = "ask_before_action" if level == "A2" else "auto_readonly"
        run_exec = executor or (lambda rec, _r=rule, _e=event: _write_proactive_artifact(_r, _e, rec.task_id))
        run_ver = verifier
        if run_ver is None and executor is None:
            run_ver = lambda res: FileExistsVerifier(  # noqa: E731
                Path(str(res.get("artifact_path") or "")), min_bytes=10
            ).verify(tool_reported_ok=True)

        dispatched = self.pipeline.dispatch_task(
            title=f"[{level}] {rule['title']}：{event['title']}",
            goal=rule.get("instruction") or event["title"],
            kind="proactive_event",
            owner_id=rule.get("owner_id") or "local-user",
            space_id=event.get("space_id") or rule.get("space_id") or "",
            source_device="proactive_engine",
            idempotency_key=f"evt:{rule['id']}:{fingerprint}",
            approval_policy=approval_policy,
            metadata={"rule_id": rule["id"], "event_id": event["id"], "autonomy_level": level},
            executor=run_exec,
            verifier=run_ver,
        )
        task = dispatched["task"]
        if level == "A2":
            briefing = self.duty_store.add_briefing_item(
                kind="suggestion",
                title=f"已准备方案待确认：{event['title']}",
                summary=f"任务 {task['task_id']} 已就绪，请审批后执行。",
                source_duty_id=None,
                action_payload={
                    "rule_id": rule["id"],
                    "event_id": event["id"],
                    "task_id": task["task_id"],
                    "level": "A2",
                },
            )
            return {
                "rule_id": rule["id"],
                "autonomy_level": "A2",
                "action": "prepared_for_approval",
                "task_id": task["task_id"],
                "briefing_id": briefing["id"],
                "status": task["status"],
                "verified": False,
                "escalated": False,
            }

        verified = bool(task.get("verified", False))
        escalated = False
        briefing_id = ""
        if level == "A4" and not verified:
            escalated = True
            alert = self.duty_store.add_briefing_item(
                kind="watch_alert",
                title=f"长期职责异常请求协助：{rule['title']}",
                summary=f"事件「{event['title']}」核验未通过：{task.get('error') or task['status']}",
                source_duty_id=None,
                action_payload={
                    "rule_id": rule["id"],
                    "event_id": event["id"],
                    "task_id": task["task_id"],
                    "level": "A4",
                    "escalated": True,
                },
            )
            briefing_id = alert["id"]
        return {
            "rule_id": rule["id"],
            "autonomy_level": level,
            "action": "executed_verified" if verified else "execution_failed",
            "task_id": task["task_id"],
            "status": task["status"],
            "verified": verified,
            "escalated": escalated,
            "briefing_id": briefing_id,
        }

    def list_events(self, *, limit: int = 50) -> list[dict[str, Any]]:
        events = list(self._read().get("events") or [])
        events.reverse()
        return events[: max(1, min(200, int(limit or 50)))]


__all__ = [
    "AUTONOMY_LEVELS",
    "EVENT_SOURCES",
    "PROACTIVE_EVENTS_SCHEMA",
    "ProactiveEventEngine",
]
