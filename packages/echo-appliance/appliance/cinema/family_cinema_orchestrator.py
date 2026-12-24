"""Flagship Scene 01: Family Space Collaboration & AI Private Cinema Orchestrator.

Unites Echo Identity space memberships, privacy-preserving 3D memory consent
(redacted private watch-history filtering), CinemaLibraryService catalog &
HDR/playback planning, and TVOSService scene readback + cross-screen handoff.
"""

from __future__ import annotations

import contextlib
import json
import os
import threading
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from uuid import uuid4

from appliance.cinema.media_capabilities import probe_full_media_pipeline
from appliance.cinema.playback_plan import plan_playback_strategy
from appliance.tv_os.service import WorkspaceHandoff

FAMILY_CINEMA_SCHEMA = "echo.family_cinema.v1"
SESSION_STATES = ("voting", "confirmed", "preflight_ready", "playing", "finished", "cancelled")
_MATURE_RATINGS = frozenset({"R", "NC-17", "18+", "TV-MA", "X", "AO"})
_WATCHED_MARKERS = ("看过", "已看", "看完", "watched", "seen")
_MAX_SESSIONS = 200


def _now_iso() -> str:
    return datetime.now(UTC).isoformat().replace("+00:00", "Z")


def _atomic_write_json(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(f"{path.suffix}.tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, path)


def _evaluate_member_fact(fact: dict[str, Any], *, person_id: str, space_id: str) -> dict[str, Any]:
    """Evaluate a fact as the shared family agent in ``space_id`` (fail-closed)."""
    _ = person_id
    try:
        from runtime.memory.users._user_memory_schema import MemoryViewer
        from runtime.memory.users.personal_memory_model import evaluate_fact_access

        viewer = MemoryViewer(
            actor_id=f"family_cinema:{space_id}",
            person_id=f"family_cinema:{space_id}",
            space_ids=frozenset({space_id}),
            surface="personal",
            purpose="ai_reasoning",
        )
        return evaluate_fact_access(fact, viewer, purpose="ai_reasoning", surface="personal")
    except Exception:  # noqa: BLE001 - fail closed so private memories never leak
        return {"allowed": False, "redact_raw_text": False, "reason": "policy_unavailable"}


def _item_genres(item: dict[str, Any]) -> list[str]:
    raw = item.get("genres") or item.get("genre") or []
    if isinstance(raw, str):
        return [g.strip() for g in raw.replace("、", ",").replace("/", ",").split(",") if g.strip()]
    if isinstance(raw, list):
        return [str(g).strip() for g in raw if str(g).strip()]
    return []


def _is_mature_item(item: dict[str, Any]) -> bool:
    if bool(item.get("adult")):
        return True
    rating = str(item.get("rating") or item.get("content_rating") or "").strip().upper()
    return rating in _MATURE_RATINGS


def _is_hdr_item(item: dict[str, Any]) -> bool:
    if bool(item.get("is_hdr")):
        return True
    text = " ".join(str(item.get(k) or "") for k in ("title", "video_path", "quality", "dynamic_range")).upper()
    return any(tag in text for tag in ("HDR", "DOLBY VISION", "DV", "BT2020"))


class FamilyCinemaOrchestrator:
    """Coordinates privacy-safe group movie nights from selection to verified playback."""

    def __init__(
        self,
        state_path: Path | str,
        *,
        cinema_service: Any = None,
        tv_os_service: Any = None,
        identity_store: Any = None,
    ) -> None:
        self.state_path = Path(state_path)
        self.cinema_service = cinema_service
        self.tv_os_service = tv_os_service
        self.identity_store = identity_store
        self._lock = threading.RLock()
        self._sessions: dict[str, dict[str, Any]] = {}
        self._load()

    def _load(self) -> None:
        try:
            if not self.state_path.is_file():
                return
            raw = json.loads(self.state_path.read_text(encoding="utf-8"))
            if isinstance(raw, dict) and isinstance(raw.get("sessions"), dict):
                self._sessions = {str(k): dict(v) for k, v in raw["sessions"].items() if isinstance(v, dict)}
        except (OSError, json.JSONDecodeError, TypeError, ValueError):
            self._sessions = {}

    def _save_locked(self) -> None:
        if len(self._sessions) > _MAX_SESSIONS:
            ordered = sorted(self._sessions.items(), key=lambda pair: str(pair[1].get("updated_at") or ""))
            for drop_id, _ in ordered[: len(self._sessions) - _MAX_SESSIONS]:
                self._sessions.pop(drop_id, None)
        _atomic_write_json(self.state_path, {"schema": FAMILY_CINEMA_SCHEMA, "sessions": self._sessions})

    def create_movie_night(
        self,
        *,
        space_id: str,
        host_person_id: str,
        participant_person_ids: list[str],
        genre: str = "",
        scheduled_for: str = "",
        prompt: str = "",
        catalog_items: list[dict[str, Any]] | None = None,
        member_memories: dict[str, list[dict[str, Any]]] | None = None,
        scene_id: str = "cinema",
        restore_scene_id: str = "home",
    ) -> dict[str, Any]:
        clean_space = str(space_id or "").strip()
        if not clean_space:
            raise ValueError("space_id is required")
        ordered_participants: list[str] = []
        for pid in [host_person_id, *(participant_person_ids or [])]:
            clean = str(pid or "").strip()
            if clean and clean not in ordered_participants:
                ordered_participants.append(clean)
        if not ordered_participants:
            raise ValueError("at least one participant is required")

        kids_filter_applied = False
        if self.identity_store is not None:
            for pid in ordered_participants:
                ctx = self.identity_store.resolve_identity_context(person_id=pid)
                if ctx is None:
                    raise ValueError(f"unknown participant person_id: {pid}")
                if clean_space not in ctx.active_space_ids:
                    raise PermissionError(f"person {pid} is not an active member of space {clean_space}")
                if ctx.person.role_type == "child":
                    kids_filter_applied = True

        # Internal-only privacy-safe signals (never serialized into session JSON).
        watched_texts: list[str] = []
        preference_texts: list[str] = []
        facts_consulted = 0
        facts_denied = 0
        redacted_private_facts = 0
        for pid, facts in (member_memories or {}).items():
            if pid not in ordered_participants or not isinstance(facts, list):
                continue
            for fact in facts:
                if not isinstance(fact, dict):
                    continue
                decision = _evaluate_member_fact(fact, person_id=pid, space_id=clean_space)
                if not decision.get("allowed"):
                    facts_denied += 1
                    continue
                facts_consulted += 1
                if decision.get("redact_raw_text"):
                    redacted_private_facts += 1
                content = str(fact.get("content") or "").strip().casefold()
                if not content:
                    continue
                if any(marker in content for marker in _WATCHED_MARKERS):
                    watched_texts.append(content)
                else:
                    preference_texts.append(content)

        source_items = list(catalog_items) if catalog_items is not None else []
        if not source_items and self.cinema_service is not None:
            source_items = list(self.cinema_service.scan_local_items() or [])

        genre_token = str(genre or "").strip().casefold()
        ranked: list[tuple[float, dict[str, Any]]] = []
        for item in source_items:
            if not isinstance(item, dict):
                continue
            title = str(item.get("title") or item.get("name") or "").strip()
            if not title:
                continue
            if kids_filter_applied and _is_mature_item(item):
                continue
            title_cf = title.casefold()
            if any(title_cf in watched for watched in watched_texts):
                continue
            genres = _item_genres(item)
            genre_cf = " ".join(genres).casefold()
            score = 0.0
            if genre_token and (genre_token in genre_cf or genre_token in title_cf):
                score += 3.0
            for pref in preference_texts:
                if any(g.casefold() in pref for g in genres if g):
                    score += 1.2
                elif title_cf in pref:
                    score += 0.8
            with contextlib.suppress(TypeError, ValueError):
                score += float(item.get("score") or item.get("vote_average") or 0.0) * 0.2
            if _is_hdr_item(item):
                score += 0.4
            ranked.append((round(score, 3), item))

        ranked.sort(key=lambda pair: pair[0], reverse=True)
        candidates: list[dict[str, Any]] = []
        for idx, (_score, item) in enumerate(ranked[:3], start=1):
            reason = "符合家庭共选类型与画质偏好，且未命中参与成员已看清单"
            if kids_filter_applied:
                reason += "（已自动启用儿童内容分级过滤）"
            candidates.append(
                {
                    "id": str(item.get("id") or f"cand_{idx}"),
                    "title": str(item.get("title") or item.get("name") or "").strip(),
                    "year": item.get("year") or "",
                    "genres": _item_genres(item),
                    "rating": str(item.get("rating") or item.get("content_rating") or ""),
                    "video_path": str(item.get("video_path") or item.get("path") or ""),
                    "subtitle_tracks": list(item.get("subtitle_tracks") or []),
                    "audio_tracks": list(item.get("audio_tracks") or []),
                    "is_hdr": _is_hdr_item(item),
                    "reason": reason,
                }
            )

        now = _now_iso()
        session_id = f"movie_{uuid4().hex[:12]}"
        session: dict[str, Any] = {
            "schema": FAMILY_CINEMA_SCHEMA,
            "session_id": session_id,
            "space_id": clean_space,
            "host_person_id": str(host_person_id or ordered_participants[0]).strip(),
            "status": "voting",
            "prompt": str(prompt or "").strip(),
            "genre": str(genre or "").strip(),
            "scheduled_for": str(scheduled_for or "").strip(),
            "scene_id": str(scene_id or "cinema").strip(),
            "restore_scene_id": str(restore_scene_id or "home").strip(),
            "candidates": candidates,
            "selected_candidate": None,
            "participants": {
                pid: {"status": "pending", "voted_candidate_id": "", "updated_at": now}
                for pid in ordered_participants
            },
            "privacy_audit": {
                "facts_consulted": facts_consulted,
                "facts_denied": facts_denied,
                "redacted_private_facts": redacted_private_facts,
                "kids_filter_applied": kids_filter_applied,
            },
            "preflight_report": None,
            "showtime_result": None,
            "restore_result": None,
            "created_at": now,
            "updated_at": now,
        }
        with self._lock:
            self._sessions[session_id] = session
            self._save_locked()
            return json.loads(json.dumps(session))

    def respond_to_session(
        self,
        session_id: str,
        *,
        person_id: str,
        action: str,
        candidate_id: str = "",
        scheduled_for: str = "",
        note: str = "",
    ) -> dict[str, Any]:
        clean_action = str(action or "").strip().lower()
        if clean_action not in {"confirm", "reschedule", "cancel"}:
            raise ValueError(f"unsupported action: {action!r}")
        with self._lock:
            session = self._sessions.get(session_id)
            if session is None:
                raise KeyError(f"movie night session not found: {session_id}")
            participants = session["participants"]
            if person_id not in participants:
                raise PermissionError(f"person {person_id} is not a participant of {session_id}")
            now = _now_iso()

            if clean_action == "cancel":
                session["status"] = "cancelled"
                session["cancelled_by"] = person_id
                session["cancel_note"] = str(note or "")[:240]
                session["updated_at"] = now
                self._save_locked()
                return json.loads(json.dumps(session))

            if clean_action == "reschedule":
                if not str(scheduled_for or "").strip():
                    raise ValueError("scheduled_for is required for reschedule")
                session["scheduled_for"] = str(scheduled_for).strip()
                session["status"] = "voting"
                session["selected_candidate"] = None
                for pid, entry in participants.items():
                    entry["status"] = "confirmed" if pid == person_id else "pending"
                    entry["updated_at"] = now
                session["updated_at"] = now
                self._save_locked()
                return json.loads(json.dumps(session))

            # confirm
            chosen = str(candidate_id or "").strip()
            valid_ids = [c["id"] for c in session["candidates"]]
            if not chosen and valid_ids:
                chosen = valid_ids[0]
            if valid_ids and chosen not in valid_ids:
                raise ValueError(f"unknown candidate_id: {chosen}")
            participants[person_id] = {
                "status": "confirmed",
                "voted_candidate_id": chosen,
                "updated_at": now,
            }
            if all(p["status"] == "confirmed" for p in participants.values()):
                tally: dict[str, int] = {}
                for p in participants.values():
                    vid = str(p.get("voted_candidate_id") or "")
                    if vid:
                        tally[vid] = tally.get(vid, 0) + 1
                if session["candidates"]:
                    winner = max(
                        session["candidates"],
                        key=lambda c: (tally.get(c["id"], 0), -valid_ids.index(c["id"])),
                    )
                    session["selected_candidate"] = winner
                session["status"] = "confirmed"
            session["updated_at"] = now
            self._save_locked()
            return json.loads(json.dumps(session))

    def run_preflight_check(
        self,
        session_id: str,
        *,
        capabilities: dict[str, Any] | None = None,
        media_streams: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        with self._lock:
            session = self._sessions.get(session_id)
            if session is None:
                raise KeyError(f"movie night session not found: {session_id}")
            if session["status"] not in {"confirmed", "preflight_ready"}:
                raise ValueError(f"session must be confirmed before preflight ({session['status']})")
            selected = session.get("selected_candidate") or (
                session["candidates"][0] if session["candidates"] else None
            )
            if selected is None:
                raise ValueError("no candidate movie selected")

        caps = dict(capabilities) if capabilities is not None else probe_full_media_pipeline()
        stream_info = dict(media_streams) if media_streams is not None else {
            "probed": bool(selected.get("video_path")),
            "container": Path(str(selected.get("video_path") or "movie.mkv")).suffix.lstrip(".").lower() or "mkv",
            "video_codec": "hevc" if selected.get("is_hdr") else "h264",
            "pix_fmt": "yuv420p10le" if selected.get("is_hdr") else "yuv420p",
            "audio_codec": "eac3" if selected.get("is_hdr") else "aac",
            "audio_channels": 6 if selected.get("is_hdr") else 2,
            "is_hdr": bool(selected.get("is_hdr")),
        }
        plan = plan_playback_strategy(
            stream_info,
            client="mpv" if caps.get("mpv_available") else "browser",
            pipeline_caps=caps,
        )
        hdr_ready = bool(stream_info.get("is_hdr") and caps.get("hdr_passthrough_supported"))
        picture_profile = "cinema_hdr_laser" if hdr_ready else "cinema_sdr_reference"
        report = {
            "checked_at": _now_iso(),
            "movie_title": selected["title"],
            "subtitles_ready": bool(selected.get("subtitle_tracks")),
            "audio_tracks_ready": bool(selected.get("audio_tracks")),
            "picture_profile": picture_profile,
            "playback_plan": plan,
            "hdr_passthrough_ready": hdr_ready,
            "audio_passthrough_ready": bool(caps.get("audio_passthrough_supported")),
        }
        with self._lock:
            session = self._sessions[session_id]
            session["preflight_report"] = report
            session["status"] = "preflight_ready"
            session["updated_at"] = _now_iso()
            self._save_locked()
            return json.loads(json.dumps(session))

    async def start_showtime(
        self,
        session_id: str,
        *,
        actor: str = "local-user",
        scene_executor: Any = None,
        playback_verifier: Any = None,
    ) -> dict[str, Any]:
        with self._lock:
            session = self._sessions.get(session_id)
            if session is None:
                raise KeyError(f"movie night session not found: {session_id}")
            if session["status"] not in {"confirmed", "preflight_ready"}:
                raise ValueError(f"session cannot start from state {session['status']}")
            status_now = session["status"]
            scene_id = session["scene_id"]
            selected = session.get("selected_candidate")
        if status_now == "confirmed":
            self.run_preflight_check(session_id)
            with self._lock:
                selected = self._sessions[session_id].get("selected_candidate")

        scene_result: dict[str, Any]
        if scene_executor is not None:
            scene_result = dict(await scene_executor(scene_id) if callable(scene_executor) else {})
        elif self.tv_os_service is not None:
            try:
                scene_result = await self.tv_os_service.trigger_scene(scene_id)
            except KeyError:
                scene_result = {"ok": False, "verified": False, "error": f"scene not found: {scene_id}"}
        else:
            scene_result = {"ok": True, "verified": True, "skipped": "no_tv_os_service"}

        handoff_id = ""
        if self.tv_os_service is not None and selected is not None:
            cmd = self.tv_os_service.enqueue_handoff(
                actor=actor,
                handoff=WorkspaceHandoff(
                    handoffId=f"cinema-{session_id}",
                    title=str(selected["title"]),
                    threadId=None,
                    prompt=f"开始播放：{selected['title']}",
                ),
            )
            handoff_id = str(cmd.get("id") or "")

        scene_ok = bool(scene_result.get("ok", False))
        playback_verified = scene_ok
        playback_detail: dict[str, Any] = {}
        if playback_verifier is not None:
            v_res = playback_verifier(self.get_session(session_id))
            if isinstance(v_res, dict):
                playback_verified = bool(scene_ok and v_res.get("verified", False))
                playback_detail = dict(v_res)
            else:
                playback_verified = bool(scene_ok and v_res)

        if self.tv_os_service is not None and handoff_id:
            self.tv_os_service.update_command_status(
                actor=actor,
                command_id=handoff_id,
                status="completed" if playback_verified else "failed",
                verified=playback_verified,
                result={"movie_title": selected["title"] if selected else "", **playback_detail},
                error="" if playback_verified else "showtime_verification_failed",
            )

        with self._lock:
            session = self._sessions[session_id]
            session["showtime_result"] = {
                "started_at": _now_iso(),
                "scene_result": scene_result,
                "handoff_command_id": handoff_id,
                "verified": playback_verified,
                "playback_detail": playback_detail,
            }
            if playback_verified:
                session["status"] = "playing"
            session["updated_at"] = _now_iso()
            self._save_locked()
            return json.loads(json.dumps(session))

    async def finish_and_restore(
        self,
        session_id: str,
        *,
        scene_executor: Any = None,
    ) -> dict[str, Any]:
        with self._lock:
            session = self._sessions.get(session_id)
            if session is None:
                raise KeyError(f"movie night session not found: {session_id}")
            restore_scene_id = session["restore_scene_id"]

        if scene_executor is not None:
            restore_result = dict(await scene_executor(restore_scene_id))
        elif self.tv_os_service is not None:
            try:
                restore_result = await self.tv_os_service.trigger_scene(restore_scene_id)
            except KeyError:
                restore_result = {"ok": False, "verified": False, "error": f"scene not found: {restore_scene_id}"}
        else:
            restore_result = {"ok": True, "verified": True, "skipped": "no_tv_os_service"}

        with self._lock:
            session = self._sessions[session_id]
            session["restore_result"] = {"restored_at": _now_iso(), **restore_result}
            session["status"] = "finished"
            session["updated_at"] = _now_iso()
            self._save_locked()
            return json.loads(json.dumps(session))

    def get_session(self, session_id: str) -> dict[str, Any] | None:
        with self._lock:
            session = self._sessions.get(session_id)
            return json.loads(json.dumps(session)) if session is not None else None

    def list_sessions(self, *, space_id: str | None = None, limit: int = 50) -> list[dict[str, Any]]:
        with self._lock:
            items = [
                json.loads(json.dumps(s))
                for s in self._sessions.values()
                if not space_id or s.get("space_id") == space_id
            ]
        items.sort(key=lambda s: str(s.get("updated_at") or ""), reverse=True)
        return items[: max(1, min(200, int(limit or 50)))]


__all__ = ["FAMILY_CINEMA_SCHEMA", "SESSION_STATES", "FamilyCinemaOrchestrator"]
