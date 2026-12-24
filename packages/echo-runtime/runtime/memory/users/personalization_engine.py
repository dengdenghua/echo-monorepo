"""Model-independent continuous personalization & feedback learning engine.

Learns per-person topic affinity, muted topics (auto-muting after repeated
dismissals), quiet hours, and style preferences outside any specific LLM,
so Echo gets noticeably better over a year while remaining fully reversible.
"""

from __future__ import annotations

from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from runtime.platform.io import atomic_write_json, read_json_file
from runtime.platform.process.paths import app_paths

PERSONALIZATION_SCHEMA = "echo.personalization.v1"
FEEDBACK_SIGNALS: frozenset[str] = frozenset(
    {"accepted", "dismissed", "corrected", "muted_topic", "preferred_style"}
)
MUTE_DISMISS_THRESHOLD = 3
_SCORE_MIN = -5.0
_SCORE_MAX = 10.0
_MAX_SIGNALS = 50


def _now_iso() -> str:
    return datetime.now(UTC).isoformat().replace("+00:00", "Z")


def _norm_topic(value: str) -> str:
    return " ".join(str(value or "").split()).strip().casefold()[:80]


def _default_state() -> dict[str, Any]:
    return {"schema": PERSONALIZATION_SCHEMA, "profiles": {}, "updated_at": _now_iso()}


def _validate_state(payload: Any) -> None:
    if not isinstance(payload, dict) or payload.get("schema") != PERSONALIZATION_SCHEMA:
        raise RuntimeError("personalization state is invalid")


def _empty_profile(person_id: str) -> dict[str, Any]:
    return {
        "person_id": person_id,
        "topic_scores": {},
        "dismiss_counts": {},
        "muted_topics": [],
        "style_preferences": {},
        "hour_accepts": {},
        "hour_dismisses": {},
        "feedback_count": 0,
        "recent_signals": [],
        "updated_at": _now_iso(),
    }


def _clamp_score(value: float) -> float:
    return round(max(_SCORE_MIN, min(_SCORE_MAX, value)), 3)


def _learned_quiet_hours(profile: dict[str, Any]) -> list[int]:
    accepts = profile.get("hour_accepts") or {}
    dismisses = profile.get("hour_dismisses") or {}
    quiet: list[int] = []
    for hour_str, raw_d in dismisses.items():
        try:
            hour_int = int(hour_str)
            d_cnt = int(raw_d)
            a_cnt = int(accepts.get(hour_str, 0))
        except (TypeError, ValueError):
            continue
        if 0 <= hour_int <= 23 and d_cnt >= 3 and d_cnt >= 3 * a_cnt:
            quiet.append(hour_int)
    return sorted(quiet)


class PersonalizationEngine:
    """Persists and applies long-term feedback weights per ``person_id``."""

    def __init__(self, state_path: Path | str | None = None) -> None:
        self.state_path = (
            Path(state_path)
            if state_path is not None
            else (app_paths().data_dir / "assistant" / "personalization.json")
        )

    def _read(self) -> dict[str, Any]:
        return dict(
            read_json_file(
                self.state_path,
                default_factory=_default_state,
                validate=_validate_state,
            )
        )

    def _write(self, state: dict[str, Any]) -> dict[str, Any]:
        state["schema"] = PERSONALIZATION_SCHEMA
        state["updated_at"] = _now_iso()
        atomic_write_json(self.state_path, state)
        return state

    def _get_or_init(self, state: dict[str, Any], person_id: str) -> dict[str, Any]:
        clean_pid = str(person_id or "local-user").strip() or "local-user"
        profiles = state.setdefault("profiles", {})
        profile = profiles.get(clean_pid)
        if not isinstance(profile, dict):
            profile = _empty_profile(clean_pid)
            profiles[clean_pid] = profile
        return profile

    def record_feedback(
        self,
        *,
        person_id: str,
        signal: str,
        topic: str = "",
        category: str = "",
        value: str = "",
        hour: int | None = None,
    ) -> dict[str, Any]:
        clean_signal = str(signal or "").strip().lower()
        if clean_signal not in FEEDBACK_SIGNALS:
            raise ValueError(f"unsupported feedback signal: {signal!r}")
        clean_topic = _norm_topic(topic)
        clean_cat = str(category or "").strip()[:64]
        clean_val = str(value or "").strip()[:160]
        valid_hour = int(hour) if hour is not None and 0 <= int(hour) <= 23 else None

        state = self._read()
        profile = self._get_or_init(state, person_id)
        scores = dict(profile.get("topic_scores") or {})
        dismisses = dict(profile.get("dismiss_counts") or {})
        muted = list(profile.get("muted_topics") or [])
        styles = dict(profile.get("style_preferences") or {})
        h_acc = dict(profile.get("hour_accepts") or {})
        h_dis = dict(profile.get("hour_dismisses") or {})

        if clean_signal == "accepted":
            if clean_topic:
                scores[clean_topic] = _clamp_score(float(scores.get(clean_topic, 0.0)) + 1.0)
            if valid_hour is not None:
                key = str(valid_hour)
                h_acc[key] = int(h_acc.get(key, 0)) + 1
        elif clean_signal == "dismissed":
            if clean_topic:
                scores[clean_topic] = _clamp_score(float(scores.get(clean_topic, 0.0)) - 0.8)
                new_cnt = int(dismisses.get(clean_topic, 0)) + 1
                dismisses[clean_topic] = new_cnt
                if new_cnt >= MUTE_DISMISS_THRESHOLD and clean_topic not in muted:
                    muted.append(clean_topic)
            if valid_hour is not None:
                key = str(valid_hour)
                h_dis[key] = int(h_dis.get(key, 0)) + 1
        elif clean_signal == "corrected":
            if clean_topic:
                scores[clean_topic] = _clamp_score(float(scores.get(clean_topic, 0.0)) - 0.3)
            if clean_cat and clean_val:
                styles[clean_cat] = clean_val
        elif clean_signal == "muted_topic":
            if clean_topic:
                if clean_topic not in muted:
                    muted.append(clean_topic)
                scores[clean_topic] = _clamp_score(min(float(scores.get(clean_topic, 0.0)), -2.0))
        elif clean_signal == "preferred_style":
            style_key = clean_cat or clean_topic
            if style_key and clean_val:
                styles[style_key] = clean_val

        recent = list(profile.get("recent_signals") or [])
        recent.append(
            {
                "signal": clean_signal,
                "topic": clean_topic,
                "category": clean_cat,
                "value": clean_val,
                "hour": valid_hour,
                "at": _now_iso(),
            }
        )
        profile.update(
            {
                "topic_scores": scores,
                "dismiss_counts": dismisses,
                "muted_topics": muted,
                "style_preferences": styles,
                "hour_accepts": h_acc,
                "hour_dismisses": h_dis,
                "feedback_count": int(profile.get("feedback_count", 0)) + 1,
                "recent_signals": recent[-_MAX_SIGNALS:],
                "updated_at": _now_iso(),
            }
        )
        self._write(state)
        return self._format_profile(profile)

    def unmute_topic(self, person_id: str, topic: str) -> dict[str, Any]:
        clean_topic = _norm_topic(topic)
        state = self._read()
        profile = self._get_or_init(state, person_id)
        profile["muted_topics"] = [t for t in (profile.get("muted_topics") or []) if t != clean_topic]
        dismisses = dict(profile.get("dismiss_counts") or {})
        if clean_topic in dismisses:
            dismisses[clean_topic] = 0
        profile["dismiss_counts"] = dismisses
        scores = dict(profile.get("topic_scores") or {})
        if clean_topic in scores and float(scores[clean_topic]) < 0.0:
            scores[clean_topic] = 0.0
        profile["topic_scores"] = scores
        profile["updated_at"] = _now_iso()
        self._write(state)
        return self._format_profile(profile)

    def should_interrupt(
        self,
        person_id: str,
        *,
        topic: str = "",
        hour: int | None = None,
    ) -> dict[str, Any]:
        state = self._read()
        clean_pid = str(person_id or "local-user").strip() or "local-user"
        profile = (state.get("profiles") or {}).get(clean_pid)
        if not isinstance(profile, dict):
            return {"allow": True, "score": 0.0, "reason": "allowed"}

        clean_topic = _norm_topic(topic)
        muted = [_norm_topic(m) for m in (profile.get("muted_topics") or []) if _norm_topic(m)]
        if clean_topic and any(m == clean_topic or m in clean_topic for m in muted):
            return {"allow": False, "score": -1.0, "reason": "muted_topic"}

        if hour is not None and 0 <= int(hour) <= 23 and int(hour) in _learned_quiet_hours(profile):
            return {"allow": False, "score": -0.5, "reason": "learned_quiet_hour"}

        score = float((profile.get("topic_scores") or {}).get(clean_topic, 0.0))
        return {"allow": True, "score": round(score, 2), "reason": "allowed"}

    def get_profile(self, person_id: str) -> dict[str, Any]:
        state = self._read()
        clean_pid = str(person_id or "local-user").strip() or "local-user"
        profile = (state.get("profiles") or {}).get(clean_pid)
        if not isinstance(profile, dict):
            profile = _empty_profile(clean_pid)
        return self._format_profile(profile)

    def build_personalization_prompt_hints(
        self,
        person_id: str,
        *,
        max_items: int = 8,
    ) -> list[str]:
        profile = self.get_profile(person_id)
        hints: list[str] = []
        for cat, val in (profile.get("style_preferences") or {}).items():
            hints.append(f"偏好 {cat}: {val}")
        for entry in (profile.get("top_affinities") or [])[:3]:
            if float(entry.get("score", 0.0)) > 0:
                hints.append(f"高关注主题: {entry['topic']}")
        for topic in (profile.get("muted_topics") or [])[:3]:
            hints.append(f"避免主动打扰主题: {topic}")
        if profile.get("learned_quiet_hours"):
            hours = ", ".join(f"{h}:00" for h in profile["learned_quiet_hours"])
            hints.append(f"免打扰时段: {hours}")
        return hints[: max(1, int(max_items))]

    def reset_profile(self, person_id: str) -> dict[str, Any]:
        clean_pid = str(person_id or "local-user").strip() or "local-user"
        state = self._read()
        fresh = _empty_profile(clean_pid)
        state.setdefault("profiles", {})[clean_pid] = fresh
        self._write(state)
        return self._format_profile(fresh)

    def _format_profile(self, profile: dict[str, Any]) -> dict[str, Any]:
        scores = profile.get("topic_scores") or {}
        top_affinities = [
            {"topic": k, "score": round(float(v), 2)}
            for k, v in sorted(scores.items(), key=lambda pair: float(pair[1]), reverse=True)
        ][:10]
        quiet_hours = _learned_quiet_hours(profile)
        formatted = {
            "schema": PERSONALIZATION_SCHEMA,
            "person_id": str(profile.get("person_id") or ""),
            "top_affinities": top_affinities,
            "muted_topics": list(profile.get("muted_topics") or []),
            "style_preferences": dict(profile.get("style_preferences") or {}),
            "learned_quiet_hours": quiet_hours,
            "feedback_count": int(profile.get("feedback_count", 0)),
            "updated_at": str(profile.get("updated_at") or ""),
        }
        hints: list[str] = []
        for cat, val in formatted["style_preferences"].items():
            hints.append(f"偏好 {cat}: {val}")
        for entry in top_affinities[:3]:
            if float(entry["score"]) > 0:
                hints.append(f"高关注主题: {entry['topic']}")
        for topic in formatted["muted_topics"][:3]:
            hints.append(f"避免主动打扰主题: {topic}")
        if quiet_hours:
            hints.append("免打扰时段: " + ", ".join(f"{h}:00" for h in quiet_hours))
        formatted["prompt_hints"] = hints[:8]
        return formatted


__all__ = [
    "FEEDBACK_SIGNALS",
    "MUTE_DISMISS_THRESHOLD",
    "PERSONALIZATION_SCHEMA",
    "PersonalizationEngine",
]
