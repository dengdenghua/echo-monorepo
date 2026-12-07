"""Dataclass models and copy/delivery normalization for durable subagent sessions."""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from datetime import UTC, datetime
from typing import Any, Literal


def _utc_now_iso() -> str:
    return datetime.now(UTC).replace(tzinfo=None).isoformat() + "Z"


@dataclass
class SubagentSessionTurn:
    prompt: str
    output: str
    success: bool
    rounds: int = 0
    error: str = ""
    timestamp: str = field(default_factory=_utc_now_iso)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> SubagentSessionTurn:
        return cls(
            prompt=str(data.get("prompt") or ""),
            output=str(data.get("output") or ""),
            success=bool(data.get("success", False)),
            rounds=int(data.get("rounds") or 0),
            error=str(data.get("error") or ""),
            timestamp=str(data.get("timestamp") or _utc_now_iso()),
        )


@dataclass
class SubagentSessionCheckpoint:
    """Durable summary of an immutable prefix of a child session."""

    summary: str
    through_turn: int
    source_digest: str
    created_at: str = field(default_factory=_utc_now_iso)
    strategy: str = "deterministic-v1"

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> SubagentSessionCheckpoint | None:
        try:
            through_turn = int(data.get("through_turn") or 0)
        except (TypeError, ValueError):
            return None
        summary = str(data.get("summary") or "").strip()
        source_digest = str(data.get("source_digest") or "").strip()
        if through_turn <= 0 or not summary or not source_digest:
            return None
        return cls(
            summary=summary,
            through_turn=through_turn,
            source_digest=source_digest,
            created_at=str(data.get("created_at") or _utc_now_iso()),
            strategy=str(data.get("strategy") or "deterministic-v1"),
        )


@dataclass
class SubagentReport:
    """One child→parent delivery (dsh ``tool-subagent-report``).

    ``delivery`` mirrors dsh ``reportDelivery``: ``wakeup`` (default)
    schedules a parent turn so the report is not missed, ``quiet`` only
    adds context that the parent sees on its next wake, ``queued`` means
    the parent was busy when the report landed so it was injected into the
    running turn's queue instead of waking a second turn.
    """

    content: str
    delivery: Literal["wakeup", "quiet", "queued"] = "wakeup"
    timestamp: str = field(default_factory=_utc_now_iso)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> SubagentReport:
        return cls(
            content=str(data.get("content") or ""),
            delivery=_normalize_report_delivery(data.get("delivery")),
            timestamp=str(data.get("timestamp") or _utc_now_iso()),
        )

    def to_dict(self) -> dict[str, Any]:
        return {
            "content": self.content,
            "delivery": self.delivery,
            "timestamp": self.timestamp,
        }


@dataclass
class SubagentSession:
    session_id: str
    agent_id: str
    thread_id: str
    created_at: str
    updated_at: str
    owner_actor_id: str = ""
    tenant_id: str = ""
    turns: list[SubagentSessionTurn] = field(default_factory=list)
    reports: list[SubagentReport] = field(default_factory=list)
    reports_delivered_up_to: int = 0
    checkpoint: SubagentSessionCheckpoint | None = None

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> SubagentSession:
        turns = [
            SubagentSessionTurn.from_dict(item)
            for item in data.get("turns") or []
            if isinstance(item, dict)
        ]
        return cls(
            session_id=str(data.get("session_id") or ""),
            agent_id=str(data.get("agent_id") or ""),
            thread_id=str(data.get("thread_id") or ""),
            created_at=str(data.get("created_at") or ""),
            updated_at=str(data.get("updated_at") or ""),
            owner_actor_id=str(data.get("owner_actor_id") or ""),
            tenant_id=str(data.get("tenant_id") or ""),
            turns=turns,
            reports=[
                SubagentReport.from_dict(item)
                for item in data.get("reports") or []
                if isinstance(item, dict)
            ],
            reports_delivered_up_to=int(data.get("reports_delivered_up_to") or 0),
            checkpoint=(
                SubagentSessionCheckpoint.from_dict(data["checkpoint"])
                if isinstance(data.get("checkpoint"), dict)
                else None
            ),
        )

    def to_dict(self) -> dict[str, Any]:
        return {
            "session_id": self.session_id,
            "agent_id": self.agent_id,
            "thread_id": self.thread_id,
            "created_at": self.created_at,
            "updated_at": self.updated_at,
            "owner_actor_id": self.owner_actor_id,
            "tenant_id": self.tenant_id,
            "turns": [asdict(turn) for turn in self.turns],
            "reports": [asdict(report) for report in self.reports],
            "reports_delivered_up_to": self.reports_delivered_up_to,
            "checkpoint": asdict(self.checkpoint) if self.checkpoint is not None else None,
        }


def _copy_session(session: SubagentSession) -> SubagentSession:
    return SubagentSession(
        session_id=session.session_id,
        agent_id=session.agent_id,
        thread_id=session.thread_id,
        created_at=session.created_at,
        updated_at=session.updated_at,
        owner_actor_id=session.owner_actor_id,
        tenant_id=session.tenant_id,
        turns=[SubagentSessionTurn(**asdict(turn)) for turn in session.turns],
        reports=[SubagentReport(**asdict(report)) for report in session.reports],
        reports_delivered_up_to=session.reports_delivered_up_to,
        checkpoint=(
            SubagentSessionCheckpoint(**asdict(session.checkpoint))
            if session.checkpoint is not None
            else None
        ),
    )


def _normalize_report_delivery(value: Any) -> Literal["wakeup", "quiet", "queued"]:
    if value in ("wakeup", "quiet", "queued"):
        return value  # type: ignore[return-value]
    return "wakeup"


def summarize_sessions(
    candidates: list[SubagentSession],
    *,
    scope_thread_id: str | None = None,
    owner_actor_id: str | None = None,
    tenant_id: str | None = None,
    query: str = "",
    limit: int = 50,
) -> list[dict[str, Any]]:
    """Filter, deduplicate, and format compact session summaries."""
    needle = str(query or "").strip().lower()
    capped = max(1, min(int(limit), 200))
    summaries: list[dict[str, Any]] = []
    seen: set[str] = set()
    for session in candidates:
        if session.session_id in seen:
            continue
        if scope_thread_id is not None and session.thread_id != scope_thread_id:
            continue
        if owner_actor_id is not None and session.owner_actor_id != owner_actor_id:
            continue
        if tenant_id is not None and session.tenant_id != tenant_id:
            continue
        seen.add(session.session_id)
        if needle and (
            needle not in session.session_id.lower()
            and needle not in (session.agent_id or "").lower()
        ):
            continue
        last_turn = session.turns[-1] if session.turns else None
        summaries.append(
            {
                "session_id": session.session_id,
                "agent_id": session.agent_id,
                "thread_id": session.thread_id,
                "created_at": session.created_at,
                "updated_at": session.updated_at,
                "turn_count": len(session.turns),
                "report_count": len(session.reports),
                "has_checkpoint": session.checkpoint is not None,
                "last_prompt_preview": (last_turn.prompt[:160] if last_turn else ""),
                "last_output_preview": (last_turn.output[:240] if last_turn else ""),
            }
        )
    summaries.sort(
        key=lambda item: (str(item.get("updated_at") or ""), item["session_id"]),
        reverse=True,
    )
    return summaries[:capped]
