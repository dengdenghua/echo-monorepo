"""A reviewed delivery can be accepted once across stores and approval surfaces."""

import asyncio
import threading
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from runtime.projectos._store_event_write import insert_sealed_event
from runtime.projectos.acceptance import DELIVERY_ACCEPTED, delivery_accepted, delivery_fingerprint
from runtime.projectos.model import Milestone, Project, Task
from runtime.projectos.owner_decisions import OwnerDecisionError, accept_delivery
from runtime.projectos.store import ProjectStore
from runtime.safety.auth.scope import TenantScope
from runtime.sensing.gateway.realtime_project_acceptance import accept_delivery as chat_accept


def _seed(tmp_path):
    store = ProjectStore(tmp_path)
    store.save_project(
        Project(
            id="P",
            name="project",
            goal="release",
            milestone_ids=["M"],
            current_ms="M",
            tenant_id="team",
            owner_id="owner",
        )
    )
    store.save_milestone(
        "P",
        Milestone(
            id="M",
            name="phase",
            goal="deliver",
            task_ids=["T"],
            status="in_progress",
            spec={"requires_owner_acceptance": True},
        ),
    )
    store.save_task(
        Task(id="T", milestone_id="M", type="code", goal="work", status="done", output="v1")
    )
    store.bind_thread("thread", "P")
    return store


def _fingerprint(store):
    return delivery_fingerprint(store.get_milestone("M"), store.tasks_for_milestone("M"))


def _page(store, fingerprint):
    return accept_delivery(store, "P", "M", actor="owner", expected_fingerprint=fingerprint)


def _chat(store, *, approval=None, owner=""):
    runtime = SimpleNamespace(
        _emit_agent_message=AsyncMock(),
        _thread_store=None,
        _cowork_group_store=None,
        _collaboration_store=None,
    )
    emitter = SimpleNamespace(
        request_approval=AsyncMock(return_value={"action": "accept"}, side_effect=approval),
        is_turn_interrupted=lambda _: False,
    )
    asyncio.run(
        chat_accept(
            runtime,
            SimpleNamespace(id="turn"),
            None,
            emitter,
            project_store=store,
            thread_id="thread",
            milestone_id="M",
            owner_id=owner,
            tenant_id="team",
        )
    )
    return emitter.request_approval.await_count, runtime._emit_agent_message.call_args.args[-1]


@pytest.mark.parametrize("other", ["page", "chat"])
def test_simultaneous_decisions_commit_one_sealed_event(tmp_path, monkeypatch, other):
    first, second = _seed(tmp_path), ProjectStore(tmp_path)
    fingerprint = _fingerprint(first)
    barrier = threading.Barrier(2, timeout=10)

    def synchronize(store):
        append = store.append_event

        def commit(*args, **kwargs):
            barrier.wait()
            return append(*args, **kwargs)

        monkeypatch.setattr(store, "append_event", commit)

    synchronize(first)
    synchronize(second)
    with ThreadPoolExecutor(max_workers=2) as pool:
        left = pool.submit(_page, first, fingerprint)
        right = (
            pool.submit(_page, second, fingerprint)
            if other == "page"
            else pool.submit(_chat, second)
        )
        a, b = left.result(), right.result()
    if other == "page":
        assert sum(bool(result.get("already_accepted")) for result in (a, b)) == 1
    else:
        assert b[0] == 1
    events = first.events_for_project("P")
    assert len(events) == 1 and events[0]["kind"] == DELIVERY_ACCEPTED
    assert first.verify_event_chain("P")["ok"]
    assert first.verify_event_chain("P")["sealed_rows"] == 1
    reopened = ProjectStore(tmp_path)
    assert _page(reopened, fingerprint)["already_accepted"] is True
    assert _chat(reopened)[0] == 0
    assert reopened.events_for_project("P") == events


def test_legacy_acceptance_survives_more_than_a_thousand_later_events(tmp_path):
    store = _seed(tmp_path)
    fingerprint = _fingerprint(store)
    with store._lock, store._conn() as conn:
        conn.execute("BEGIN IMMEDIATE")
        for i in range(1002):
            insert_sealed_event(
                conn,
                {
                    "id": f"legacy-{i}",
                    "project_id": "P",
                    "created_at": float(i + 1),
                    "kind": "other" if i else DELIVERY_ACCEPTED,
                    "payload": {}
                    if i
                    else {"milestone_id": "M", "fingerprint": fingerprint, "actor": "original"},
                },
            )
    reopened = ProjectStore(tmp_path)
    assert not any(
        e["kind"] == DELIVERY_ACCEPTED for e in reopened.events_for_project("P", limit=1000)
    )
    assert delivery_accepted(
        reopened, "P", reopened.get_milestone("M"), reopened.tasks_for_milestone("M")
    )
    assert _page(reopened, fingerprint)["already_accepted"] is True
    assert _chat(reopened)[0] == 0
    chain = reopened.verify_event_chain("P")
    assert chain["ok"] and chain["sealed_rows"] == 1002
    task = reopened.get_task("T")
    task.output = "v2"
    reopened.save_task(task, allow_terminal_rewrite=True)
    latest = _fingerprint(reopened)
    assert latest != fingerprint
    assert _page(reopened, latest)["actor"] == "owner"
    assert reopened.verify_event_chain("P")["sealed_rows"] == 1003


@pytest.mark.parametrize(
    "change", ["output", "pending", "empty", "extra", "goal", "closed", "project"]
)
def test_change_between_review_and_write_rejects_the_stale_decision(tmp_path, monkeypatch, change):
    store, peer = _seed(tmp_path), ProjectStore(tmp_path)
    reviewed = _fingerprint(store)
    append = store.append_event

    def changed(*args, **kwargs):
        if change in {"output", "pending", "empty"}:
            task = peer.get_task("T")
            if change == "pending":
                task.status = "pending"
            else:
                task.output = "changed" if change == "output" else {}
            peer.save_task(task, allow_terminal_rewrite=True)
        elif change == "extra":
            peer.save_task(Task(id="extra", milestone_id="M", type="code", goal="more"))
        elif change == "project":
            project = peer.get_project("P")
            project.status = "failed"
            peer.save_project(project)
        else:
            phase = peer.get_milestone("M")
            if change == "goal":
                phase.goal = "different"
            else:
                phase.status = "failed"
            peer.save_milestone("P", phase)
        return append(*args, **kwargs)

    monkeypatch.setattr(store, "append_event", changed)
    with pytest.raises(OwnerDecisionError) as error:
        _page(store, reviewed)
    assert error.value.status == 409 and error.value.code == "DELIVERY_CHANGED"
    assert not store.events_for_project("P")
    if change == "project":
        with pytest.raises(OwnerDecisionError) as closed:
            _page(store, reviewed)
        assert closed.value.code == "PROJECT_TERMINAL"
        assert closed.value.to_detail()["status"] == "failed"


def test_chat_rejects_unbound_then_rebound_thread_even_when_project_matches(tmp_path):
    store, peer = _seed(tmp_path), ProjectStore(tmp_path)

    def rebind(*args, **kwargs):
        peer.unbind_thread("thread")
        peer.bind_thread("thread", "P")
        return {"action": "accept"}

    count, message = _chat(store, approval=rebind)
    assert count == 1 and "重新验收" in message
    assert not store.events_for_project("P")


def test_access_is_rechecked_and_foreign_scope_cannot_read_or_replay(tmp_path, monkeypatch):
    from runtime.sensing.gateway.thread_access import ThreadAccessResolver

    store = _seed(tmp_path)
    monkeypatch.setattr(
        ThreadAccessResolver, "resolve", lambda *_: SimpleNamespace(can_manage=False)
    )
    with pytest.raises(PermissionError, match="access changed"):
        _chat(store, owner="owner")
    assert not store.events_for_project("P")
    fingerprint = _fingerprint(store)
    decision = _page(store, fingerprint)
    other = store.with_scope(TenantScope("team", "other"))
    assert not other.has_delivery_acceptance("P", "M", fingerprint)
    with pytest.raises(PermissionError):
        other.append_event("P", kind=DELIVERY_ACCEPTED, payload=decision)
    assert len(store.events_for_project("P")) == 1


def test_failed_sealed_append_rolls_back_and_retry_records_once(tmp_path, monkeypatch):
    store = _seed(tmp_path)
    fingerprint = _fingerprint(store)

    def fail_after_insert(conn, event):
        insert_sealed_event(conn, event)
        raise RuntimeError("failed commit")

    with monkeypatch.context() as patch:
        patch.setattr("runtime.projectos.store.insert_sealed_event", fail_after_insert)
        with pytest.raises(RuntimeError, match="failed commit"):
            _page(store, fingerprint)
    assert not store.events_for_project("P")
    decision = _page(store, fingerprint)
    replay = store.append_event("P", kind=DELIVERY_ACCEPTED, payload={**decision, "actor": "other"})
    assert replay["already_accepted"] and replay["payload"] == decision
    assert store.verify_event_chain("P")["sealed_rows"] == 1


def test_legacy_in_memory_store_needs_no_sqlite_or_versioned_binding(tmp_path):
    store = _seed(tmp_path)
    events = []
    fake = SimpleNamespace(
        get_project=store.get_project,
        project_for_thread=store.project_for_thread,
        get_milestone=store.get_milestone,
        milestones_for=store.milestones_for,
        tasks_for_milestone=store.tasks_for_milestone,
        events_for_project=lambda project, *, limit: events[-limit:],
        append_event=lambda project, *, kind, payload: events.append(
            {"kind": kind, "payload": payload}
        ),
    )
    assert _chat(fake)[0] == 1
    assert _chat(fake)[0] == 0
    assert _page(fake, _fingerprint(store))["already_accepted"] is True
    assert len(events) == 1
