"""Thread-scoped checklist handlers and their single shared in-memory store."""

from __future__ import annotations

import hashlib
import json
import threading
from typing import Any

from runtime.platform.process.session import current_session

_VALID_STATUS = {"pending", "in_progress", "completed"}
_TODO_LOCK = threading.Lock()
_TODO_BY_SCOPE: dict[str, list[dict[str, Any]]] = {}
_LATEST_SCOPE = "__latest__"


def _todo_item_id(content: str, occurrence: int) -> str:
    """Return a compact deterministic identity for a checklist item."""

    digest = hashlib.sha1(  # nosec B324 — non-security checklist item ID, only needs determinism
        f"{content.casefold()}\0{occurrence}".encode(), usedforsecurity=False
    ).hexdigest()[:12]
    return f"task-{digest}"


def _todo_scope() -> str:
    session = current_session()
    if session is None:
        return _LATEST_SCOPE
    return (
        session.thread_id
        or session.conversation_id
        or session.turn_id
        or session.agent_id
        or _LATEST_SCOPE
    )


def _coerce_todo_items(value: Any) -> list[Any]:
    if isinstance(value, list):
        return value
    if isinstance(value, str) and value.strip():
        try:
            parsed = json.loads(value)
        except json.JSONDecodeError:
            return []
        return _coerce_todo_items(parsed)
    if isinstance(value, dict):
        nested = value.get("items") or value.get("todos") or value.get("tasks")
        return _coerce_todo_items(nested)
    return []


def _todo_write(
    items: list = None,  # type: ignore[assignment]  # None default = optional in schema, but array when present
    todos: list = None,  # type: ignore[assignment]  # alias
    tasks: list = None,  # type: ignore[assignment]  # alias
    **extra: Any,
) -> dict[str, Any]:
    """Validate and normalize the agent's task list.

    Args:
        items · the COMPLETE list (not a diff). ``todos`` and ``tasks`` are accepted
          as a compatibility alias. Each item dict:
            - ``content`` · imperative phrase, e.g. "Run tests".
              ``text`` / ``title`` / ``task`` / ``name`` / ``description`` are accepted as aliases.
            - ``status`` · one of ``pending`` / ``in_progress`` /
              ``completed``. Unknown values silently coerce to
              ``pending`` so a sloppy call doesn't fail-hard.
            - ``activeForm`` · present-continuous phrase shown
              while status is ``in_progress``, e.g. "Running
              tests". ``active_form`` is accepted as an alias.
              Defaults to ``content`` when missing.
            - ``id`` · stable task identity. Optional on the first call; keep
              the returned value on later updates. ``taskId`` / ``task_id``
              are accepted aliases.

    Returns:
        ``{"ok": True, "count": <n>, "todos": [...]}`` · the
        normalized list. The UI watches for ``tool_use`` events
        with ``name="todo_write"`` and extracts ``input.items``
        directly, but we also echo the cleaned list in the result
        so the model gets confirmation of what was
        accepted.

    Design choices:
        * Empty list is a valid call (clears the plan).
        * Items with empty content/text/title/task are dropped silently ·
          models sometimes stub a placeholder and fill in later.
        * No uniqueness check on ``content`` · the agent can
          legitimately have two "Read file" steps in a plan.
        * No max-length cap on item count · practical limit is
          context budget on the model side.
    """
    out: list[dict[str, Any]] = []
    warnings: list[str] = []
    saw_in_progress = False
    raw = _coerce_todo_items(items)
    if not raw:
        raw = _coerce_todo_items(todos)
    if not raw:
        raw = _coerce_todo_items(tasks)
    # Surface a hard error when the model passed the checklist under an
    # unrecognized key (e.g. ``list``, ``todo_list``, ``plan``, or
    # serialized as a string under ``params``).  Without this the tool
    # silently returns count=0 / ok=True, the model thinks the call
    # succeeded, retries the same wrong shape, and the turn three-
    # strikes into an interrupt.  Returning ok=False with the accepted
    # key names lets the model self-correct on the next round.
    #
    # The check covers three value shapes the model has been observed
    # producing:
    #   1. a bare list under a wrong key (``list=[...]``)
    #   2. a dict under a wrong key (``params={...}``)
    #   3. a JSON-serialized string under a wrong key
    #      (``params='{"todo_list": [...]}'``) — the model wraps the
    #      entire payload as a string, so we parse it to see whether
    #      it carries a todo-shaped list.
    if not raw and extra:

        def _looks_like_todos(v: Any) -> bool:
            if isinstance(v, list) and v:
                return True
            if isinstance(v, dict) and v:
                # dict carrying a list under any key (e.g. {"todo_list": [...]})
                return any(isinstance(iv, list) and iv for iv in v.values())
            if isinstance(v, str) and v.strip():
                # serialized JSON: try to parse and look for a list inside
                try:
                    parsed = json.loads(v)
                except json.JSONDecodeError:
                    return True  # non-empty string that isn't JSON — still suspicious
                return _looks_like_todos(parsed)
            return False

        misplaced = sorted(k for k, v in extra.items() if _looks_like_todos(v))
        if misplaced:
            return {
                "ok": False,
                "count": 0,
                "todos": [],
                "normalized": False,
                "warnings": [],
                "error": (
                    f"todo_write received a checklist under unrecognized "
                    f"key(s) {misplaced}, but none under the accepted keys "
                    f"'items' / 'todos' / 'tasks'. Re-issue the call as "
                    f"todo_write(items=[...]) so the checklist is recorded."
                ),
            }
    scope = _todo_scope()
    with _TODO_LOCK:
        previous = [dict(item) for item in _TODO_BY_SCOPE.get(scope, [])]
    previous_ids_by_content: dict[str, list[str]] = {}
    for item in previous:
        previous_content = str(item.get("content") or "").strip().casefold()
        previous_id = str(item.get("id") or "").strip()
        if previous_content and previous_id:
            previous_ids_by_content.setdefault(previous_content, []).append(previous_id)
    content_occurrences: dict[str, int] = {}

    for t in raw:
        if not isinstance(t, dict):
            continue
        content = str(
            t.get("content")
            or t.get("text")
            or t.get("title")
            or t.get("task")
            or t.get("name")
            or t.get("description")
            or ""
        ).strip()
        if not content:
            continue
        content_key = content.casefold()
        occurrence = content_occurrences.get(content_key, 0)
        content_occurrences[content_key] = occurrence + 1
        explicit_id = str(t.get("id") or t.get("taskId") or t.get("task_id") or "").strip()
        matching_previous_ids = previous_ids_by_content.get(content_key, [])
        item_id = (
            explicit_id
            or (
                matching_previous_ids[occurrence] if occurrence < len(matching_previous_ids) else ""
            )
            or _todo_item_id(content, occurrence)
        )
        status = t.get("status", "pending")
        if status not in _VALID_STATUS:
            status = "pending"
        if status == "in_progress":
            if saw_in_progress:
                status = "pending"
                if not warnings:
                    warnings.append(
                        "Only one todo can be in_progress; later items were reset to pending."
                    )
            else:
                saw_in_progress = True
        active = str(t.get("activeForm") or t.get("active_form") or content).strip()
        out.append(
            {
                "id": item_id,
                "content": content,
                "status": status,
                "activeForm": active,
            }
        )
    with _TODO_LOCK:
        _TODO_BY_SCOPE[scope] = [dict(item) for item in out]
        _TODO_BY_SCOPE[_LATEST_SCOPE] = [dict(item) for item in out]
    return {
        "ok": True,
        "count": len(out),
        "todos": out,
        "normalized": bool(warnings),
        "warnings": warnings,
    }


def _todo_read(**_: Any) -> dict[str, Any]:
    """Return the current turn/thread task list, if any."""
    scope = _todo_scope()
    with _TODO_LOCK:
        todos = _TODO_BY_SCOPE.get(scope)
        if todos is None and scope != _LATEST_SCOPE:
            todos = _TODO_BY_SCOPE.get(_LATEST_SCOPE)
        out = [dict(item) for item in (todos or [])]
    return {
        "ok": True,
        "count": len(out),
        "todos": out,
        "scope": None if scope == _LATEST_SCOPE else scope,
    }
