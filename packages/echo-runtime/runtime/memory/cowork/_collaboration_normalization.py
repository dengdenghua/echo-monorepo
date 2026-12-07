"""Payload normalization and message metadata helpers for CollaborationStore."""

from __future__ import annotations

import json
from datetime import UTC, datetime
from typing import Any

from runtime.memory.cowork.ids import (
    normalize_display_name,
    optional_cowork_id,
    require_message_text,
)

_MAX_JSON_BYTES = 512 * 1024
_MAX_LIST_ITEMS = 512
_TASK_KINDS = frozenset({"async", "team", "project"})
_TASK_STATUSES = frozenset(
    {
        "pending",
        "ready",
        "running",
        "blocked",
        "done",
        "failed",
        "cancelled",
        "rejected",
    }
)


def _now() -> str:
    return datetime.now(UTC).isoformat()


def _normalize_json_dict(data: Any, *, label: str) -> dict[str, Any]:
    if not isinstance(data, dict):
        return {}
    try:
        blob = json.dumps(data, ensure_ascii=False, default=str)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"invalid {label}: not JSON serializable") from exc
    if len(blob.encode("utf-8")) > _MAX_JSON_BYTES:
        raise ValueError(f"invalid {label}: JSON payload exceeds {_MAX_JSON_BYTES} bytes")
    normalized = json.loads(blob)
    return normalized if isinstance(normalized, dict) else {}


def _dump(data: dict[str, Any], *, label: str = "payload") -> str:
    return json.dumps(_normalize_json_dict(data, label=label), ensure_ascii=False)


def _load(text: str) -> dict[str, Any] | None:
    if len(str(text).encode("utf-8")) > _MAX_JSON_BYTES:
        return None
    try:
        data = json.loads(text)
    except (TypeError, json.JSONDecodeError):
        return None
    return data if isinstance(data, dict) else None


def _compact_dict_list(value: Any) -> list[dict[str, Any]]:
    if not isinstance(value, list):
        return []
    out: list[dict[str, Any]] = []
    for item in value[:_MAX_LIST_ITEMS]:
        if isinstance(item, dict):
            out.append(_normalize_json_dict(item, label="list item"))
    return out


def _normalize_entity_refs(value: Any) -> list[dict[str, Any]]:
    """Normalize structured links carried by a room message.

    Entity references intentionally stay small and generic: the frontend can
    open a project, milestone, task, artifact, or decision without the
    collaboration store becoming another source of truth for those entities.
    """

    if not isinstance(value, list):
        return []
    out: list[dict[str, Any]] = []
    seen: set[tuple[str, str]] = set()
    for item in value[:_MAX_LIST_ITEMS]:
        if not isinstance(item, dict):
            continue
        ref = _normalize_json_dict(item, label="message entity reference")
        kind = optional_cowork_id(ref.get("kind"), label="entity kind").lower()
        entity_id = optional_cowork_id(ref.get("id"), label="entity id")
        if not kind or not entity_id or (kind, entity_id) in seen:
            continue
        ref["kind"] = kind
        ref["id"] = entity_id
        for key in ("project_id", "milestone_id", "task_id"):
            if key in ref:
                ref[key] = optional_cowork_id(ref.get(key), label=key)
        if "label" in ref:
            ref["label"] = normalize_display_name(ref.get("label"), label="entity label")
        seen.add((kind, entity_id))
        out.append(ref)
    return out


# Message-side sender attribution values (see ``runtime.memory.cowork.group``).
# "unknown" is a real state: never collapse it into "agent" — that would fake an
# attribution in what is meant to be an audit trail.
SENDER_KINDS = frozenset({"agent", "role", "human", "unknown"})
SENDER_DRIVERS = frozenset({"ai", "human", "unknown"})


def _normalize_message_metadata(value: Any) -> dict[str, Any]:
    """Validate optional, backwards-compatible room-message metadata.

    The stable envelope is ``echo.room_message.metadata.v1``.  Plain legacy
    messages continue to store/return ``{}``; structured messages may include a
    client/source id, entity references, and a renderable system-card payload.
    Unknown JSON-safe keys are preserved so channel adapters can attach their
    own non-authoritative context.
    """

    metadata = _normalize_json_dict(value, label="message metadata")
    if not metadata:
        return {}
    if "source_message_id" in metadata:
        metadata["source_message_id"] = optional_cowork_id(
            metadata.get("source_message_id"),
            label="source_message_id",
        )
    if "entity_refs" in metadata:
        metadata["entity_refs"] = _normalize_entity_refs(metadata.get("entity_refs"))
    if "system_card" in metadata:
        metadata["system_card"] = _normalize_json_dict(
            metadata.get("system_card"),
            label="system card",
        )
    message_type = str(metadata.get("message_type") or "").strip().lower()
    if metadata.get("system_card"):
        message_type = "system_card"
    if message_type:
        metadata["message_type"] = (
            message_type if message_type in {"message", "system_card"} else "message"
        )
    # Server-resolved sender identity (see ``group.sender_identity``). Absent on
    # legacy rows; a bad value degrades to the explicit "unknown" rather than to
    # any specific attribution.
    if "sender_kind" in metadata:
        metadata["sender_kind"] = (
            metadata.get("sender_kind")
            if metadata.get("sender_kind") in SENDER_KINDS
            else "unknown"
        )
    if "sender_driver" in metadata:
        metadata["sender_driver"] = (
            metadata.get("sender_driver")
            if metadata.get("sender_driver") in SENDER_DRIVERS
            else "unknown"
        )
    if "project_actions" in metadata:
        metadata["project_actions"] = _compact_dict_list(metadata.get("project_actions"))
    metadata["schema"] = "echo.room_message.metadata.v1"
    return metadata


def _merge_message_metadata(current: Any, patch: Any) -> dict[str, Any]:
    """Merge a metadata patch while de-duplicating references/actions."""

    before = _normalize_message_metadata(current)
    incoming = _normalize_message_metadata(patch)
    merged = {**before, **incoming}
    if "entity_refs" in before or "entity_refs" in incoming:
        merged["entity_refs"] = _normalize_entity_refs(
            [*(before.get("entity_refs") or []), *(incoming.get("entity_refs") or [])]
        )
    if "project_actions" in before or "project_actions" in incoming:
        actions: list[dict[str, Any]] = []
        seen: set[str] = set()
        for item in [
            *(before.get("project_actions") or []),
            *(incoming.get("project_actions") or []),
        ]:
            if not isinstance(item, dict):
                continue
            action_id = str(item.get("id") or "").strip()
            if action_id and action_id in seen:
                continue
            if action_id:
                seen.add(action_id)
            actions.append(item)
        merged["project_actions"] = _compact_dict_list(actions)
    return _normalize_message_metadata(merged)


def _message_from_row(row: tuple[Any, ...]) -> dict[str, Any]:
    metadata = _load(str(row[7] or "{}")) or {}
    try:
        metadata = _normalize_message_metadata(metadata)
    except ValueError:
        # A corrupt optional envelope must not hide otherwise valid transcript
        # text during reconnect/catch-up.
        metadata = {}
    return {
        "session_id": row[0] or "",
        "seq": int(row[1]),
        "room_id": row[2] or "",
        "participant_id": row[3] or "",
        "display_name": row[4] or "",
        "text": row[5],
        "ts": row[6],
        "metadata": metadata,
    }


def _normalize_room_payload(payload: dict[str, Any], *, room_id: str) -> dict[str, Any]:
    payload = _normalize_json_dict(payload, label="room")
    payload["id"] = room_id
    if "name" in payload:
        payload["name"] = normalize_display_name(payload.get("name"), label="room name")
    if "members" in payload:
        payload["members"] = _compact_dict_list(payload.get("members"))
    if "participants" in payload:
        payload["participants"] = _compact_dict_list(payload.get("participants"))
    return payload


def _merge_room_payload(
    existing: dict[str, Any] | None,
    incoming: dict[str, Any],
    *,
    room_id: str,
) -> dict[str, Any]:
    """Merge independent room projections without erasing richer state.

    Team Room owns participants/members while Project OS contributes project
    metadata.  Both project into this read model, so a sparse Project OS
    update must not make already-joined humans disappear.  Explicit incoming
    fields still win (including an intentionally empty participant list).
    """

    if not existing:
        return _normalize_room_payload(incoming, room_id=room_id)
    merged = {**existing, **incoming}
    existing_metadata = existing.get("metadata")
    incoming_metadata = incoming.get("metadata")
    if isinstance(existing_metadata, dict) or isinstance(incoming_metadata, dict):
        merged["metadata"] = {
            **(existing_metadata if isinstance(existing_metadata, dict) else {}),
            **(incoming_metadata if isinstance(incoming_metadata, dict) else {}),
        }
    return _normalize_room_payload(merged, room_id=room_id)


def _fence_project_room_merge(
    _existing: dict[str, Any] | None,
    incoming: dict[str, Any],
) -> dict[str, Any]:
    """Strip project binding fields from the generic room merge path."""

    candidate = dict(incoming)
    incoming_metadata = candidate.get("metadata")
    incoming_metadata = dict(incoming_metadata) if isinstance(incoming_metadata, dict) else {}
    candidate.pop("project_id", None)
    candidate.pop("is_project_group", None)
    incoming_metadata.pop("project_id", None)
    incoming_metadata.pop("project_binding_generation", None)
    incoming_metadata.pop("binding_generation", None)
    if incoming_metadata.get("source") == "projectos":
        incoming_metadata.pop("source", None)
    candidate["metadata"] = incoming_metadata
    return candidate


def _normalize_task_payload(
    payload: dict[str, Any],
    *,
    task_id: str,
    room_id: str,
    session_id: str,
) -> dict[str, Any]:
    payload = _normalize_json_dict(payload, label="task")
    payload["id"] = task_id
    payload["room_id"] = room_id
    kind = str(payload.get("kind") or "").strip().lower()
    if not kind:
        source = str(
            (payload.get("metadata") or {}).get("source")
            if isinstance(payload.get("metadata"), dict)
            else ""
        )
        kind = "project" if source.startswith("projectos") else "team"
    payload["kind"] = kind if kind in _TASK_KINDS else "team"
    status = str(payload.get("status") or "pending").strip().lower()
    payload["status"] = status if status in _TASK_STATUSES else "pending"
    if "title" in payload:
        payload["title"] = require_message_text(payload.get("title"), label="task title")
    if "description" in payload and str(payload.get("description") or "").strip():
        payload["description"] = require_message_text(
            payload.get("description"),
            label="task description",
        )
    elif "description" in payload:
        payload["description"] = ""
    if "assignees" in payload:
        payload["assignees"] = _compact_dict_list(payload.get("assignees"))
    if "produced_artifacts" in payload:
        payload["produced_artifacts"] = _compact_dict_list(payload.get("produced_artifacts"))
    if "artifacts" in payload:
        payload["artifacts"] = _compact_dict_list(payload.get("artifacts"))
    elif payload.get("produced_artifacts"):
        payload["artifacts"] = _compact_dict_list(payload.get("produced_artifacts"))
    if "lease" in payload:
        payload["lease"] = _normalize_json_dict(payload.get("lease"), label="task lease")
    for key in ("project_id", "milestone_id", "parent_task_id"):
        if key in payload:
            payload[key] = optional_cowork_id(payload.get(key), label=key) or ""
    metadata = payload.get("metadata")
    if not isinstance(metadata, dict):
        metadata = {}
    metadata = _normalize_json_dict(metadata, label="task metadata")
    metadata.setdefault("collab_session_id", session_id)
    metadata.setdefault("source", "collab_session")
    payload["metadata"] = metadata
    return payload
