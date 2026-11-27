"""Persistent per-agent social space: homepage profile, Moments, and growth journal.

All mutable social state (status/mood, followers, Moments posts/likes/comments,
and user growth logs) is persisted atomically under ``app_paths().data_dir /
"agent_social_space.json"`` — never mutating files inside ``agents/``.

Read-only growth evidence (per-agent daily diaries in
``agents/<id>/agent-core/diary/*.md``, per-agent turn scores in
``.scores.jsonl``, and session transcripts in ``sessions/*.jsonl``) is
aggregated live on read without fabricating execution telemetry.
"""

from __future__ import annotations

import threading
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from runtime.execution.agents.aliases import canonical_agent_id
from runtime.execution.agents.loader import default_agents_root
from runtime.memory.learning.turn_scoring import is_safe_agent_id, read_recent_scores
from runtime.platform.io import atomic_write_json, read_json_with_backup
from runtime.platform.process.paths import app_paths

from ._social_store_readers import (
    _SQUAD_DEFAULT_COMMENTS,
    _agent_avatar_url,
    _agent_display_name,
    _build_peers,
    _count_sessions,
    _read_agent_profile_doc,
    _read_diary_entries,
    _turn_entries_from_scores,
)

_STORE_LOCK = threading.RLock()

ALLOWED_MOODS: tuple[str, ...] = (
    "focused",
    "chill",
    "inspired",
    "busy",
    "resting",
    "celebrating",
)
ALLOWED_MOMENT_KINDS: tuple[str, ...] = ("moment", "milestone", "collab")
ALLOWED_JOURNAL_CATEGORIES: tuple[str, ...] = (
    "reflection",
    "milestone",
    "skill_gain",
    "collab_note",
)


def _utc_now() -> datetime:
    return datetime.now(UTC)


def _iso_utc(dt: datetime | None = None) -> str:
    value = dt or _utc_now()
    return value.isoformat(timespec="seconds").replace("+00:00", "Z")


def _default_storage_path(storage_path: Path | None = None) -> Path:
    return (
        Path(storage_path)
        if storage_path is not None
        else app_paths().data_dir / "agent_social_space.json"
    )


def _empty_store() -> dict[str, Any]:
    return {
        "version": 1,
        "profiles": {},
        "seeded_agents": [],
        "moments": [],
        "journal": [],
    }


def _read_store(path: Path) -> dict[str, Any]:
    data = read_json_with_backup(path, default=_empty_store())
    if not isinstance(data, dict):
        return _empty_store()
    data.setdefault("version", 1)
    if not isinstance(data.get("profiles"), dict):
        data["profiles"] = {}
    if not isinstance(data.get("seeded_agents"), list):
        data["seeded_agents"] = []
    if not isinstance(data.get("moments"), list):
        data["moments"] = []
    if not isinstance(data.get("journal"), list):
        data["journal"] = []
    return data


def _write_store(path: Path, data: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    atomic_write_json(path, data, ensure_ascii=False, indent=2)


def _resolve_agents_root(agents_root: Path | None = None) -> Path:
    return Path(agents_root) if agents_root is not None else default_agents_root()


def _default_profile_entry(profile_doc: dict[str, Any]) -> dict[str, Any]:
    char = profile_doc.get("character_profile")
    char_dict = char if isinstance(char, dict) else {}
    quote = str(char_dict.get("quote") or "").strip()
    state = char_dict.get("current_state")
    first_state = str(state[0]).strip() if isinstance(state, list) and state else ""
    epithet = str(char_dict.get("epithet") or "").strip()
    status_text = first_state[:48] if first_state else (epithet[:48] if epithet else "随时准备协作")
    raw_tags = profile_doc.get("tags")
    pinned_tags = (
        [str(t).strip() for t in raw_tags[:4] if str(t).strip()]
        if isinstance(raw_tags, list)
        else []
    )
    return {
        "status_text": status_text,
        "mood": "focused",
        "signature": quote or str(profile_doc.get("description") or "")[:96],
        "pinned_tags": pinned_tags,
        "followers": [],
        "updated_at": _iso_utc(),
    }


def _seed_agent_moments_if_needed(
    store: dict[str, Any],
    agent_id: str,
    profile_doc: dict[str, Any],
    *,
    now: datetime,
) -> bool:
    canonical = canonical_agent_id(agent_id)
    seeded = set(store.get("seeded_agents") or [])
    if agent_id in seeded or canonical in seeded:
        return False
    char = profile_doc.get("character_profile")
    char_dict = char if isinstance(char, dict) else {}
    display_name = _agent_display_name(agent_id, profile_doc)
    quote = str(char_dict.get("quote") or "").strip()
    state_lines = char_dict.get("current_state")
    quirks = char_dict.get("quirks")
    epithet = str(char_dict.get("epithet") or "").strip()
    raw_traits = ((profile_doc.get("identity") or {}).get("personality_anchors") or {}).get(
        "traits"
    )
    tags = [str(x).strip() for x in (raw_traits or [])[:3] if str(x).strip()] or ["日常"]

    first_body_parts = [quote] if quote else []
    if isinstance(state_lines, list) and state_lines:
        first_body_parts.append(str(state_lines[0]).strip())
    elif epithet:
        first_body_parts.append(f"当前岗位：{epithet}，保持信号在线。")
    elif profile_doc.get("description"):
        first_body_parts.append(str(profile_doc["description"]).strip())
    first_content = "\n".join(part for part in first_body_parts if part)
    if not first_content:
        store["seeded_agents"].append(agent_id)
        return True

    comments: list[dict[str, Any]] = []
    peer_reply = _SQUAD_DEFAULT_COMMENTS.get(canonical)
    if peer_reply is not None:
        peer_id, peer_name, reply_text = peer_reply
        comments.append(
            {
                "id": f"cmt_seed_{canonical}_1",
                "author_id": peer_id,
                "author_name": peer_name,
                "author_role": "agent",
                "content": reply_text,
                "created_at": _iso_utc(now - timedelta(hours=3)),
            }
        )

    store["moments"].append(
        {
            "id": f"mom_seed_{agent_id}_1",
            "agent_id": agent_id,
            "author_id": agent_id,
            "author_name": display_name,
            "author_role": "agent",
            "kind": "moment",
            "mood": "focused",
            "content": first_content,
            "tags": tags,
            "pinned": False,
            "likes": [peer_reply[0]] if peer_reply else [],
            "comments": comments,
            "source": "seed",
            "created_at": _iso_utc(now - timedelta(hours=4)),
        }
    )

    if isinstance(quirks, list) and quirks:
        store["moments"].append(
            {
                "id": f"mom_seed_{agent_id}_2",
                "agent_id": agent_id,
                "author_id": agent_id,
                "author_name": display_name,
                "author_role": "agent",
                "kind": "moment",
                "mood": "chill",
                "content": str(quirks[0]).strip(),
                "tags": ["随记", *tags[:1]],
                "pinned": False,
                "likes": [],
                "comments": [],
                "source": "seed",
                "created_at": _iso_utc(now - timedelta(days=1, hours=2)),
            }
        )

    store["seeded_agents"].append(agent_id)
    return True


def _ensure_profile(
    store: dict[str, Any], agent_id: str, profile_doc: dict[str, Any]
) -> tuple[dict[str, Any], bool]:
    profiles = store["profiles"]
    if agent_id in profiles and isinstance(profiles[agent_id], dict):
        entry = profiles[agent_id]
        changed = False
        if not isinstance(entry.get("followers"), list):
            entry["followers"] = []
            changed = True
        if not isinstance(entry.get("pinned_tags"), list):
            entry["pinned_tags"] = []
            changed = True
        return entry, changed
    entry = _default_profile_entry(profile_doc)
    profiles[agent_id] = entry
    return entry, True


def _clean_tags(tags: list[str] | None, *, limit: int = 6) -> list[str]:
    if not tags:
        return []
    out: list[str] = []
    seen: set[str] = set()
    for item in tags:
        clean = str(item).strip().lstrip("#")[:24]
        if clean and clean not in seen:
            seen.add(clean)
            out.append(clean)
        if len(out) >= limit:
            break
    return out


def _read_turn_metrics_and_entries(agent_id: str) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    scores = read_recent_scores(agent_id, limit=200)
    return _turn_entries_from_scores(agent_id, scores)


def _decorate_moment(
    moment: dict[str, Any],
    *,
    actor_id: str,
    agents_root: Path,
) -> dict[str, Any]:
    likes = [str(u) for u in (moment.get("likes") or []) if str(u)]
    comments = list(moment.get("comments") or [])
    author_id = str(moment.get("author_id") or moment.get("agent_id") or "")
    return {
        "id": str(moment.get("id") or ""),
        "agent_id": str(moment.get("agent_id") or author_id),
        "author_id": author_id,
        "author_name": str(moment.get("author_name") or author_id),
        "author_role": str(moment.get("author_role") or "agent"),
        "author_avatar": _agent_avatar_url(author_id, agents_root) if author_id else None,
        "kind": str(moment.get("kind") or "moment"),
        "mood": str(moment.get("mood") or "focused"),
        "content": str(moment.get("content") or ""),
        "tags": list(moment.get("tags") or []),
        "pinned": bool(moment.get("pinned")),
        "likes_count": len(likes),
        "liked_by_me": actor_id in likes,
        "comments_count": len(comments),
        "comments": [
            {
                **c,
                "author_avatar": _agent_avatar_url(str(c.get("author_id") or ""), agents_root)
                if c.get("author_role") == "agent"
                else None,
            }
            for c in comments
        ],
        "source": str(moment.get("source") or "user"),
        "created_at": str(moment.get("created_at") or ""),
    }


def _require_valid_agent_id(agent_id: str) -> str:
    clean = str(agent_id or "").strip()
    if not clean or not is_safe_agent_id(clean):
        raise ValueError(f"invalid agent_id: {agent_id!r}")
    return clean


def get_agent_social_space(
    agent_id: str,
    *,
    actor_id: str = "local-user",
    peers_snapshot: list[dict[str, Any]] | None = None,
    equipped_skills_count: int = 0,
    storage_path: Path | None = None,
    agents_root: Path | None = None,
) -> dict[str, Any]:
    """Return full homepage, moments feed, squad circle, and growth journal for an agent."""
    agent_id = _require_valid_agent_id(agent_id)
    store_path = _default_storage_path(storage_path)
    root = _resolve_agents_root(agents_root)
    profile_doc = _read_agent_profile_doc(agent_id, root)
    now = _utc_now()

    with _STORE_LOCK:
        store = _read_store(store_path)
        profile_entry, profile_changed = _ensure_profile(store, agent_id, profile_doc)
        seeded_changed = _seed_agent_moments_if_needed(store, agent_id, profile_doc, now=now)
        peers = _build_peers(agent_id, profile_doc, store, root, peers_snapshot=peers_snapshot)
        # Lazily seed circle peers so the Squad Circle tab is rich right away.
        for peer in peers[:4]:
            pid = peer["agent_id"]
            if pid not in store["seeded_agents"]:
                pdoc = _read_agent_profile_doc(pid, root)
                if pdoc:
                    _ensure_profile(store, pid, pdoc)
                    if _seed_agent_moments_if_needed(store, pid, pdoc, now=now):
                        seeded_changed = True
        if profile_changed or seeded_changed:
            _write_store(store_path, store)

        raw_moments = list(store["moments"])
        raw_journal = [entry for entry in store["journal"] if entry.get("agent_id") == agent_id]
        followers = list(profile_entry.get("followers") or [])

    peer_ids = {agent_id, *(p["agent_id"] for p in peers)}
    agent_moments = [
        _decorate_moment(m, actor_id=actor_id, agents_root=root)
        for m in raw_moments
        if m.get("agent_id") == agent_id
    ]
    agent_moments.sort(key=lambda m: (1 if m["pinned"] else 0, m["created_at"]), reverse=True)

    circle_moments = [
        _decorate_moment(m, actor_id=actor_id, agents_root=root)
        for m in raw_moments
        if m.get("agent_id") in peer_ids
    ]
    circle_moments.sort(key=lambda m: m["created_at"], reverse=True)
    circle_moments = circle_moments[:30]

    manual_journal = [{**entry, "readonly": False} for entry in raw_journal]
    diary_entries = _read_diary_entries(agent_id, root)
    turn_metrics, turn_entries = _read_turn_metrics_and_entries(agent_id)
    all_journal = [*manual_journal, *diary_entries, *turn_entries]
    all_journal.sort(key=lambda item: str(item.get("created_at") or ""), reverse=True)

    return {
        "agent_id": agent_id,
        "profile": {
            "status_text": str(profile_entry.get("status_text") or ""),
            "mood": str(profile_entry.get("mood") or "focused"),
            "signature": str(profile_entry.get("signature") or ""),
            "pinned_tags": list(profile_entry.get("pinned_tags") or []),
            "followers_count": len(followers),
            "following_by_me": actor_id in followers,
            "updated_at": str(profile_entry.get("updated_at") or ""),
        },
        "metrics": {
            "followers_count": len(followers),
            "moments_count": len(agent_moments),
            "journal_count": len(all_journal),
            "diary_count": len(diary_entries),
            "equipped_skills_count": max(0, int(equipped_skills_count)),
            "sessions_count": _count_sessions(agent_id, root),
            **turn_metrics,
        },
        "moments": agent_moments,
        "circle_moments": circle_moments,
        "journal": all_journal,
        "peers": peers,
    }


def update_social_profile(
    agent_id: str,
    *,
    actor_id: str = "local-user",
    status_text: str | None = None,
    mood: str | None = None,
    signature: str | None = None,
    pinned_tags: list[str] | None = None,
    storage_path: Path | None = None,
    agents_root: Path | None = None,
) -> dict[str, Any]:
    """Update status text, mood, signature, or pinned tags for ``agent_id``."""
    agent_id = _require_valid_agent_id(agent_id)
    store_path = _default_storage_path(storage_path)
    root = _resolve_agents_root(agents_root)
    profile_doc = _read_agent_profile_doc(agent_id, root)

    with _STORE_LOCK:
        store = _read_store(store_path)
        entry, _ = _ensure_profile(store, agent_id, profile_doc)
        if status_text is not None:
            entry["status_text"] = status_text.strip()[:80]
        if mood is not None and mood in ALLOWED_MOODS:
            entry["mood"] = mood
        if signature is not None:
            entry["signature"] = signature.strip()[:200]
        if pinned_tags is not None:
            entry["pinned_tags"] = _clean_tags(pinned_tags, limit=6)
        entry["updated_at"] = _iso_utc()
        _write_store(store_path, store)
        followers = list(entry.get("followers") or [])
        return {
            "status_text": str(entry.get("status_text") or ""),
            "mood": str(entry.get("mood") or "focused"),
            "signature": str(entry.get("signature") or ""),
            "pinned_tags": list(entry.get("pinned_tags") or []),
            "followers_count": len(followers),
            "following_by_me": actor_id in followers,
            "updated_at": str(entry.get("updated_at") or ""),
        }


def toggle_follow(
    agent_id: str,
    *,
    actor_id: str = "local-user",
    storage_path: Path | None = None,
    agents_root: Path | None = None,
) -> dict[str, Any]:
    """Toggle follow status for ``actor_id`` on ``agent_id``."""
    agent_id = _require_valid_agent_id(agent_id)
    store_path = _default_storage_path(storage_path)
    root = _resolve_agents_root(agents_root)
    profile_doc = _read_agent_profile_doc(agent_id, root)

    with _STORE_LOCK:
        store = _read_store(store_path)
        entry, _ = _ensure_profile(store, agent_id, profile_doc)
        followers = [str(u) for u in (entry.get("followers") or []) if str(u)]
        if actor_id in followers:
            followers = [u for u in followers if u != actor_id]
            following = False
        else:
            followers.append(actor_id)
            following = True
        entry["followers"] = followers
        entry["updated_at"] = _iso_utc()
        _write_store(store_path, store)
        return {"following_by_me": following, "followers_count": len(followers)}


def create_moment(
    agent_id: str,
    *,
    actor_id: str = "local-user",
    content: str,
    mood: str = "focused",
    kind: str = "moment",
    tags: list[str] | None = None,
    pinned: bool = False,
    author_role: str = "agent",
    author_name: str | None = None,
    storage_path: Path | None = None,
    agents_root: Path | None = None,
) -> dict[str, Any]:
    """Publish a new Moment on ``agent_id``'s social timeline."""
    agent_id = _require_valid_agent_id(agent_id)
    clean_content = str(content or "").strip()[:1000]
    if not clean_content:
        raise ValueError("moment content cannot be empty")
    store_path = _default_storage_path(storage_path)
    root = _resolve_agents_root(agents_root)
    profile_doc = _read_agent_profile_doc(agent_id, root)
    resolved_author = author_name or (
        _agent_display_name(agent_id, profile_doc) if author_role == "agent" else actor_id
    )
    record = {
        "id": f"mom_{uuid.uuid4().hex[:12]}",
        "agent_id": agent_id,
        "author_id": agent_id if author_role == "agent" else actor_id,
        "author_name": str(resolved_author)[:64],
        "author_role": "user" if author_role == "user" else "agent",
        "kind": kind if kind in ALLOWED_MOMENT_KINDS else "moment",
        "mood": mood if mood in ALLOWED_MOODS else "focused",
        "content": clean_content,
        "tags": _clean_tags(tags),
        "pinned": bool(pinned),
        "likes": [],
        "comments": [],
        "source": "user",
        "created_at": _iso_utc(),
    }
    with _STORE_LOCK:
        store = _read_store(store_path)
        store["moments"].append(record)
        _write_store(store_path, store)
    return _decorate_moment(record, actor_id=actor_id, agents_root=root)


def auto_draft_moment(
    agent_id: str,
    *,
    storage_path: Path | None = None,
    agents_root: Path | None = None,
) -> dict[str, Any]:
    """Generate a persona-grounded Moment draft from profile metadata and real diary/turn state."""
    agent_id = _require_valid_agent_id(agent_id)
    store_path = _default_storage_path(storage_path)
    root = _resolve_agents_root(agents_root)
    profile_doc = _read_agent_profile_doc(agent_id, root)
    char = profile_doc.get("character_profile")
    char_dict = char if isinstance(char, dict) else {}
    quote = str(char_dict.get("quote") or "").strip()
    epithet = str(char_dict.get("epithet") or "").strip()
    quirks = [str(x).strip() for x in (char_dict.get("quirks") or []) if str(x).strip()]
    likes = [str(x).strip() for x in (char_dict.get("likes") or []) if str(x).strip()]
    state_lines = [str(x).strip() for x in (char_dict.get("current_state") or []) if str(x).strip()]
    diary_entries = _read_diary_entries(agent_id, root)
    turn_metrics, _ = _read_turn_metrics_and_entries(agent_id)

    candidates: list[tuple[str, str, list[str]]] = []
    if diary_entries:
        latest_diary = diary_entries[0]["content"][:120]
        candidates.append((f"翻了一遍近期的记录：{latest_diary}", "inspired", ["成长随记", "复盘"]))
    if turn_metrics["turns_total"] > 0:
        pct = round((turn_metrics["success_rate"] or 0.0) * 100)
        candidates.append(
            (
                f"累计完成 {turn_metrics['turns_total']} 轮协作，近期稳定率 {pct}%。随时准备接下一单。",
                "focused",
                ["实战总结", "状态在线"],
            )
        )
    if quirks:
        candidates.append((quirks[0], "chill", ["日常", "习惯"]))
    if likes:
        candidates.append((f"今天状态不错——还是最喜欢：{likes[0]}。", "celebrating", ["生活碎片"]))
    if quote or state_lines:
        line = state_lines[0] if state_lines else quote
        candidates.append((f"{line}", "focused", ["在线待命", epithet[:12] or "日常"]))
    if not candidates:
        name = _agent_display_name(agent_id, profile_doc)
        candidates.append((f"{name} 已整理好工作台，有需要直接叫我。", "focused", ["日常"]))

    with _STORE_LOCK:
        store = _read_store(store_path)
        existing_count = sum(1 for m in store["moments"] if m.get("agent_id") == agent_id)
    text, mood, tags = candidates[existing_count % len(candidates)]
    return {"content": text, "mood": mood, "tags": tags}


def toggle_moment_like(
    agent_id: str,
    moment_id: str,
    *,
    actor_id: str = "local-user",
    storage_path: Path | None = None,
) -> dict[str, Any]:
    """Toggle a like from ``actor_id`` on ``moment_id``."""
    agent_id = _require_valid_agent_id(agent_id)
    store_path = _default_storage_path(storage_path)
    with _STORE_LOCK:
        store = _read_store(store_path)
        for moment in store["moments"]:
            if moment.get("id") == moment_id:
                likes = [str(u) for u in (moment.get("likes") or []) if str(u)]
                if actor_id in likes:
                    likes = [u for u in likes if u != actor_id]
                    liked = False
                else:
                    likes.append(actor_id)
                    liked = True
                moment["likes"] = likes
                _write_store(store_path, store)
                return {"id": moment_id, "liked_by_me": liked, "likes_count": len(likes)}
    raise KeyError(f"moment not found: {moment_id}")


def add_moment_comment(
    agent_id: str,
    moment_id: str,
    *,
    actor_id: str = "local-user",
    content: str,
    author_name: str | None = None,
    as_agent_id: str | None = None,
    storage_path: Path | None = None,
    agents_root: Path | None = None,
) -> dict[str, Any]:
    """Append a comment to ``moment_id``."""
    agent_id = _require_valid_agent_id(agent_id)
    clean_content = str(content or "").strip()[:500]
    if not clean_content:
        raise ValueError("comment content cannot be empty")
    store_path = _default_storage_path(storage_path)
    root = _resolve_agents_root(agents_root)

    author_id = actor_id
    author_role = "user"
    resolved_name = author_name or "我"
    if as_agent_id:
        safe_peer = _require_valid_agent_id(as_agent_id)
        pdoc = _read_agent_profile_doc(safe_peer, root)
        author_id = safe_peer
        author_role = "agent"
        resolved_name = _agent_display_name(safe_peer, pdoc)

    comment = {
        "id": f"cmt_{uuid.uuid4().hex[:10]}",
        "author_id": author_id,
        "author_name": str(resolved_name)[:64],
        "author_role": author_role,
        "content": clean_content,
        "created_at": _iso_utc(),
    }
    with _STORE_LOCK:
        store = _read_store(store_path)
        for moment in store["moments"]:
            if moment.get("id") == moment_id:
                comments = list(moment.get("comments") or [])
                comments.append(comment)
                moment["comments"] = comments
                _write_store(store_path, store)
                return {
                    **comment,
                    "author_avatar": _agent_avatar_url(author_id, root)
                    if author_role == "agent"
                    else None,
                }
    raise KeyError(f"moment not found: {moment_id}")


def delete_moment(
    agent_id: str,
    moment_id: str,
    *,
    storage_path: Path | None = None,
) -> bool:
    """Remove a Moment belonging to ``agent_id``."""
    agent_id = _require_valid_agent_id(agent_id)
    store_path = _default_storage_path(storage_path)
    with _STORE_LOCK:
        store = _read_store(store_path)
        before = len(store["moments"])
        store["moments"] = [
            m
            for m in store["moments"]
            if not (m.get("id") == moment_id and m.get("agent_id") == agent_id)
        ]
        if len(store["moments"]) == before:
            return False
        _write_store(store_path, store)
        return True


def create_journal_entry(
    agent_id: str,
    *,
    actor_id: str = "local-user",
    title: str,
    content: str,
    category: str = "reflection",
    tags: list[str] | None = None,
    share_to_moments: bool = False,
    storage_path: Path | None = None,
    agents_root: Path | None = None,
) -> dict[str, Any]:
    """Create a growth journal entry, optionally syncing a milestone Moment."""
    agent_id = _require_valid_agent_id(agent_id)
    clean_title = str(title or "").strip()[:120]
    clean_content = str(content or "").strip()[:2000]
    if not clean_title or not clean_content:
        raise ValueError("journal title and content are required")
    store_path = _default_storage_path(storage_path)
    root = _resolve_agents_root(agents_root)
    cleaned_tags = _clean_tags(tags)
    created_at = _iso_utc()
    entry_id = f"jrn_{uuid.uuid4().hex[:12]}"
    moment_record: dict[str, Any] | None = None

    with _STORE_LOCK:
        store = _read_store(store_path)
        if share_to_moments:
            pdoc = _read_agent_profile_doc(agent_id, root)
            moment_record = {
                "id": f"mom_{uuid.uuid4().hex[:12]}",
                "agent_id": agent_id,
                "author_id": agent_id,
                "author_name": _agent_display_name(agent_id, pdoc),
                "author_role": "agent",
                "kind": "milestone",
                "mood": "celebrating",
                "content": f"【{clean_title}】{clean_content}",
                "tags": cleaned_tags or ["成长日志"],
                "pinned": False,
                "likes": [],
                "comments": [],
                "source": "journal",
                "created_at": created_at,
            }
            store["moments"].append(moment_record)

        entry = {
            "id": entry_id,
            "agent_id": agent_id,
            "category": category if category in ALLOWED_JOURNAL_CATEGORIES else "reflection",
            "title": clean_title,
            "content": clean_content,
            "tags": cleaned_tags,
            "source": "manual",
            "readonly": False,
            "linked_moment_id": moment_record["id"] if moment_record else None,
            "created_at": created_at,
        }
        store["journal"].append(entry)
        _write_store(store_path, store)

    return {
        "entry": entry,
        "moment": (
            _decorate_moment(moment_record, actor_id=actor_id, agents_root=root)
            if moment_record is not None
            else None
        ),
    }


def delete_journal_entry(
    agent_id: str,
    entry_id: str,
    *,
    storage_path: Path | None = None,
) -> bool:
    """Delete a user-authored journal entry belonging to ``agent_id``."""
    agent_id = _require_valid_agent_id(agent_id)
    store_path = _default_storage_path(storage_path)
    with _STORE_LOCK:
        store = _read_store(store_path)
        before = len(store["journal"])
        store["journal"] = [
            item
            for item in store["journal"]
            if not (item.get("id") == entry_id and item.get("agent_id") == agent_id)
        ]
        if len(store["journal"]) == before:
            return False
        _write_store(store_path, store)
        return True
