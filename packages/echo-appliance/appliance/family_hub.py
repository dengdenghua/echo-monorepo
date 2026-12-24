"""Family Hub: AI Household Butler (multi-member tasks) & Family Memory Curator.

Scenarios 02 & 04 from the Echo strategic architecture:
- Household Butler: shared tasks with confirm / reschedule / cancel / verified complete.
- Family Memory Curator: 3-layer visibility (private / shared_members / family_public)
  and explicit living-room big-screen consent (``allow_big_screen`` defaults to False).
"""

from __future__ import annotations

import json
import os
import threading
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from uuid import uuid4

FAMILY_HUB_SCHEMA = "echo.family_hub.v1"
HOUSEHOLD_TASK_STATES = (
    "pending_confirmation",
    "confirmed",
    "in_progress",
    "completed",
    "cancelled",
)
MEMORY_VISIBILITY_LAYERS: frozenset[str] = frozenset(
    {"private", "shared_members", "family_public"}
)
_MAX_ITEMS = 500


def _now_iso() -> str:
    return datetime.now(UTC).isoformat().replace("+00:00", "Z")


def _atomic_write_json(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(f"{path.suffix}.tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, path)


def _month_chapter(captured_at: str) -> str:
    text = str(captured_at or "").strip()
    if len(text) >= 7 and text[4] == "-" and text[:4].isdigit() and text[5:7].isdigit():
        return text[:7]
    return "undated"


class FamilyHubService:
    """Persists household collaborative tasks and privacy-governed family albums."""

    def __init__(
        self,
        state_path: Path | str,
        *,
        identity_store: Any = None,
    ) -> None:
        self.state_path = Path(state_path)
        self.identity_store = identity_store
        self._lock = threading.RLock()
        self._tasks: dict[str, dict[str, Any]] = {}
        self._albums: dict[str, dict[str, Any]] = {}
        self._load()

    def _load(self) -> None:
        try:
            if not self.state_path.is_file():
                return
            raw = json.loads(self.state_path.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                if isinstance(raw.get("tasks"), dict):
                    self._tasks = {str(k): dict(v) for k, v in raw["tasks"].items() if isinstance(v, dict)}
                if isinstance(raw.get("albums"), dict):
                    self._albums = {str(k): dict(v) for k, v in raw["albums"].items() if isinstance(v, dict)}
        except (OSError, json.JSONDecodeError, TypeError, ValueError):
            self._tasks = {}
            self._albums = {}

    def _save_locked(self) -> None:
        if len(self._tasks) > _MAX_ITEMS:
            ordered = sorted(self._tasks.items(), key=lambda pair: str(pair[1].get("updated_at") or ""))
            for drop_id, _ in ordered[: len(self._tasks) - _MAX_ITEMS]:
                self._tasks.pop(drop_id, None)
        _atomic_write_json(
            self.state_path,
            {"schema": FAMILY_HUB_SCHEMA, "tasks": self._tasks, "albums": self._albums},
        )

    def _assert_space_member(self, space_id: str, person_id: str) -> None:
        if self.identity_store is None:
            return
        ctx = self.identity_store.resolve_identity_context(person_id=person_id)
        if ctx is None:
            raise ValueError(f"unknown person_id: {person_id}")
        if space_id not in ctx.active_space_ids:
            raise PermissionError(f"person {person_id} is not an active member of space {space_id}")

    # ── Household Butler ─────────────────────────────────────────────────────

    def create_household_task(
        self,
        *,
        space_id: str,
        creator_person_id: str,
        title: str,
        due_at: str = "",
        description: str = "",
        participant_person_ids: list[str] | None = None,
        assignee_person_ids: list[str] | None = None,
    ) -> dict[str, Any]:
        clean_space = str(space_id or "").strip()
        clean_title = str(title or "").strip()[:160]
        if not clean_space or not clean_title:
            raise ValueError("space_id and title are required")
        ordered: list[str] = []
        for pid in [creator_person_id, *(participant_person_ids or [])]:
            clean = str(pid or "").strip()
            if clean and clean not in ordered:
                ordered.append(clean)
        if not ordered:
            raise ValueError("at least one participant is required")
        for pid in ordered:
            self._assert_space_member(clean_space, pid)

        now = _now_iso()
        task_id = f"htask_{uuid4().hex[:12]}"
        task: dict[str, Any] = {
            "task_id": task_id,
            "space_id": clean_space,
            "creator_person_id": creator_person_id.strip(),
            "title": clean_title,
            "description": str(description or "").strip()[:600],
            "due_at": str(due_at or "").strip(),
            "status": "pending_confirmation",
            "verified": False,
            "evidence": "",
            "assignees": [str(a).strip() for a in (assignee_person_ids or ordered) if str(a).strip()],
            "participants": {
                pid: {"status": "confirmed" if pid == creator_person_id else "pending", "updated_at": now}
                for pid in ordered
            },
            "history": [{"action": "created", "by": creator_person_id.strip(), "at": now}],
            "created_at": now,
            "updated_at": now,
        }
        if all(p["status"] == "confirmed" for p in task["participants"].values()):
            task["status"] = "confirmed"
        with self._lock:
            self._tasks[task_id] = task
            self._save_locked()
            return json.loads(json.dumps(task))

    def respond_household_task(
        self,
        task_id: str,
        *,
        person_id: str,
        action: str,
        due_at: str = "",
        note: str = "",
        verified: bool = True,
        evidence: str = "",
    ) -> dict[str, Any]:
        clean_action = str(action or "").strip().lower()
        if clean_action not in {"confirm", "reschedule", "cancel", "complete"}:
            raise ValueError(f"unsupported action: {action!r}")
        if clean_action == "complete" and verified is False:
            raise ValueError("cannot mark household task completed when verified is False")

        with self._lock:
            task = self._tasks.get(task_id)
            if task is None:
                raise KeyError(f"household task not found: {task_id}")
            participants = task["participants"]
            if person_id not in participants:
                raise PermissionError(f"person {person_id} is not a participant of {task_id}")
            now = _now_iso()

            if clean_action == "cancel":
                task["status"] = "cancelled"
                task["verified"] = False
            elif clean_action == "reschedule":
                if not str(due_at or "").strip():
                    raise ValueError("due_at is required for reschedule")
                task["due_at"] = str(due_at).strip()
                task["status"] = "pending_confirmation"
                for pid, entry in participants.items():
                    entry["status"] = "confirmed" if pid == person_id else "pending"
                    entry["updated_at"] = now
            elif clean_action == "confirm":
                participants[person_id] = {"status": "confirmed", "updated_at": now}
                if all(p["status"] == "confirmed" for p in participants.values()):
                    task["status"] = "confirmed"
            elif clean_action == "complete":
                task["status"] = "completed"
                task["verified"] = True
                task["evidence"] = str(evidence or note)[:400]

            history = list(task.get("history") or [])
            history.append({"action": clean_action, "by": person_id, "note": str(note)[:200], "at": now})
            task["history"] = history[-40:]
            task["updated_at"] = now
            self._save_locked()
            return json.loads(json.dumps(task))

    def list_household_tasks(
        self,
        *,
        space_id: str | None = None,
        person_id: str | None = None,
        status: str | None = None,
        limit: int = 50,
    ) -> list[dict[str, Any]]:
        with self._lock:
            items = []
            for task in self._tasks.values():
                if space_id and task.get("space_id") != space_id:
                    continue
                if person_id and person_id not in (task.get("participants") or {}):
                    continue
                if status and task.get("status") != status:
                    continue
                items.append(json.loads(json.dumps(task)))
        items.sort(key=lambda t: str(t.get("updated_at") or ""), reverse=True)
        return items[: max(1, min(200, int(limit or 50)))]

    def get_household_task(self, task_id: str) -> dict[str, Any] | None:
        with self._lock:
            task = self._tasks.get(task_id)
            return json.loads(json.dumps(task)) if task is not None else None

    # ── Family Memory Curator ────────────────────────────────────────────────

    def curate_family_memories(
        self,
        *,
        space_id: str,
        curator_person_id: str,
        items: list[dict[str, Any]],
        album_title: str = "",
    ) -> dict[str, Any]:
        clean_space = str(space_id or "").strip()
        if not clean_space:
            raise ValueError("space_id is required")
        self._assert_space_member(clean_space, curator_person_id)

        included: list[dict[str, Any]] = []
        chapters: dict[str, int] = {}
        excluded_private = 0
        for idx, raw in enumerate(items or [], start=1):
            if not isinstance(raw, dict):
                continue
            vis = str(raw.get("visibility") or "private").strip().lower()
            if vis not in MEMORY_VISIBILITY_LAYERS:
                vis = "private"
            if vis == "private":
                excluded_private += 1
                continue
            captured_at = str(raw.get("captured_at") or "")
            chapter = _month_chapter(captured_at)
            chapters[chapter] = chapters.get(chapter, 0) + 1
            entry = {
                "id": str(raw.get("id") or f"mem_{uuid4().hex[:10]}"),
                "title": str(raw.get("title") or f"家庭回忆 {idx}").strip()[:120],
                "kind": str(raw.get("kind") or "photo").strip()[:32],
                "uri": str(raw.get("uri") or "").strip()[:400],
                "captured_at": captured_at,
                "chapter": chapter,
                "owner_person_id": str(raw.get("owner_person_id") or curator_person_id).strip(),
                "visibility": vis,
                "allowed_person_ids": [
                    str(p).strip() for p in (raw.get("allowed_person_ids") or []) if str(p).strip()
                ],
                "allow_big_screen": bool(raw.get("allow_big_screen", False)),
            }
            included.append(entry)

        now = _now_iso()
        album_id = f"album_{uuid4().hex[:12]}"
        album: dict[str, Any] = {
            "album_id": album_id,
            "space_id": clean_space,
            "title": str(album_title or "家庭记忆精选").strip()[:120],
            "curator_person_id": curator_person_id.strip(),
            "items": included,
            "chapters": chapters,
            "excluded_private": excluded_private,
            "created_at": now,
            "updated_at": now,
        }
        with self._lock:
            self._albums[album_id] = album
            self._save_locked()
            return json.loads(json.dumps(album))

    def list_albums(
        self,
        *,
        space_id: str,
        viewer_person_id: str,
        surface: str = "personal",
    ) -> dict[str, Any]:
        clean_surface = str(surface or "personal").strip().lower()
        visible_albums: list[dict[str, Any]] = []
        hidden_items = 0
        with self._lock:
            for album in self._albums.values():
                if album.get("space_id") != space_id:
                    continue
                allowed_items: list[dict[str, Any]] = []
                for item in album.get("items") or []:
                    vis = str(item.get("visibility") or "private")
                    if clean_surface == "big_screen":
                        if vis == "family_public" and bool(item.get("allow_big_screen")):
                            allowed_items.append(dict(item))
                        else:
                            hidden_items += 1
                    else:
                        if vis == "family_public" or vis == "shared_members" and viewer_person_id in (item.get("allowed_person_ids") or []):
                            allowed_items.append(dict(item))
                        else:
                            hidden_items += 1
                visible_albums.append(
                    {
                        "album_id": album["album_id"],
                        "space_id": album["space_id"],
                        "title": album["title"],
                        "items": allowed_items,
                        "count": len(allowed_items),
                    }
                )
        return {
            "schema": FAMILY_HUB_SCHEMA,
            "space_id": space_id,
            "surface": clean_surface,
            "albums": visible_albums,
            "hidden_items": hidden_items,
        }

    def get_living_room_showcase(self, space_id: str) -> dict[str, Any]:
        data = self.list_albums(space_id=space_id, viewer_person_id="", surface="big_screen")
        items = [it for album in data["albums"] for it in album["items"]]
        return {
            "schema": FAMILY_HUB_SCHEMA,
            "space_id": space_id,
            "surface": "big_screen",
            "items": items,
            "count": len(items),
            "hidden_items": data["hidden_items"],
        }


__all__ = [
    "FAMILY_HUB_SCHEMA",
    "HOUSEHOLD_TASK_STATES",
    "MEMORY_VISIBILITY_LAYERS",
    "FamilyHubService",
]
