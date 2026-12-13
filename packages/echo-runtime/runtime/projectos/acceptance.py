"""Human acceptance is tied to the exact delivered task outputs."""

import hashlib
import json
import sys

DELIVERY_ACCEPTED = "project.delivery_accepted"


class DeliveryChangedError(ValueError):
    """The reviewed delivery no longer matches the durable project state."""


def has_delivery_content(output):
    if output is None:
        return False
    if isinstance(output, str):
        return bool(output.strip())
    if isinstance(output, dict):
        return any(has_delivery_content(value) for value in output.values())
    if isinstance(output, (list, tuple)):
        return any(has_delivery_content(value) for value in output)
    return True


def delivery_fingerprint(milestone, tasks):
    payload = {
        "milestone_id": milestone.id,
        "name": milestone.name,
        "goal": milestone.goal,
        "approved_brief": milestone.spec.get("approved_brief"),
        "criteria": milestone.success_criteria,
        "tasks": [
            {
                "id": t.id,
                "status": t.status,
                "goal": t.goal,
                "criteria": t.acceptance_criteria,
                "output": t.output,
                "review_mode": t.review_mode,
                "reviewed_by": t.reviewed_by,
            }
            for t in sorted(tasks, key=lambda t: t.id)
        ],
    }
    return hashlib.sha256(
        json.dumps(payload, ensure_ascii=False, sort_keys=True, default=str).encode()
    ).hexdigest()


def _recorded(store, project_id, milestone_id, fingerprint):
    lookup = getattr(store, "has_delivery_acceptance", None)
    if callable(lookup):
        return lookup(project_id, milestone_id, fingerprint)
    # Lightweight in-memory stores predate the indexed decision lookup.
    events = getattr(store, "events_for_project", None)
    if not callable(events):
        return False
    return any(
        e.get("kind") == DELIVERY_ACCEPTED
        and e.get("payload", {}).get("milestone_id") == milestone_id
        and e.get("payload", {}).get("fingerprint") == fingerprint
        for e in events(project_id, limit=sys.maxsize)
    )


def delivery_accepted(store, project_id, milestone, tasks):
    if not tasks or any(t.status != "done" or not has_delivery_content(t.output) for t in tasks):
        return False
    return _recorded(store, project_id, milestone.id, delivery_fingerprint(milestone, tasks))


def record_delivery_acceptance(store, project_id, payload, **binding):
    """Return whether this call recorded the decision, preserving the first actor."""
    if not callable(getattr(store, "has_delivery_acceptance", None)) and _recorded(
        store, project_id, payload["milestone_id"], payload["fingerprint"]
    ):
        return False
    event = store.append_event(project_id, kind=DELIVERY_ACCEPTED, payload=payload, **binding)
    return not (isinstance(event, dict) and event.get("already_accepted"))
