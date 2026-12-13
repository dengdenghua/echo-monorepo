"""C4 regression: resume-request confirm/consume are atomic (no TOCTOU).

The state transitions used unconditional ``WHERE id = ?`` UPDATEs (and confirm
did its lookup + update in separate lock regions), so two racing callers could
both confirm or both consume the same request → a resume could execute twice.
The UPDATEs are now compare-and-set (``WHERE ... AND status ...``) with a
rowcount check, so the loser of the race gets ``None`` and does not re-act.
"""

from __future__ import annotations

import asyncio
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from types import SimpleNamespace

from runtime.memory.diagnostics.trace_store import AgentTraceStore
from runtime.sensing.gateway._realtime_turn_lifecycle_resume import (
    _consume_confirmed_resume_intent,
    _record_pending_resume_intent,
)


def _store(tmp_path) -> AgentTraceStore:
    return AgentTraceStore(tmp_path / "trace.db")


def test_consume_is_single_shot(tmp_path) -> None:
    store = _store(tmp_path)
    rid = store.record_resume_request(thread_id="t1", checkpoint_id=1, intent={"x": 1})

    first = store.consume_resume_request(rid)
    second = store.consume_resume_request(rid)

    assert first is not None
    assert first["status"] == "consumed"
    assert second is None  # already consumed → no double-resume


def test_consume_unknown_id_returns_none(tmp_path) -> None:
    store = _store(tmp_path)
    assert store.consume_resume_request(999_999) is None


def test_confirm_is_single_shot(tmp_path) -> None:
    store = _store(tmp_path)
    store.record_resume_request(thread_id="t1", checkpoint_id=7, intent={"x": 1})

    first = store.confirm_resume_request(thread_id="t1", checkpoint_id=7)
    second = store.confirm_resume_request(thread_id="t1", checkpoint_id=7)

    assert first is not None
    assert first["status"] == "confirmed"
    assert second is None  # no longer pending → loser gets None


def test_consume_after_confirm_still_single_shot(tmp_path) -> None:
    store = _store(tmp_path)
    rid = store.record_resume_request(thread_id="t1", checkpoint_id=3, intent={"x": 1})
    store.confirm_resume_request(thread_id="t1", checkpoint_id=3)

    first = store.consume_resume_request(rid)
    second = store.consume_resume_request(rid)

    assert first is not None
    assert first["status"] == "consumed"
    assert second is None


def _runtime(store):
    return SimpleNamespace(
        _trace_store=store, _pending_resume_intents={}, _resume_intents_lock=asyncio.Lock()
    )


def test_only_an_explicit_reply_can_consume_a_resume_request(tmp_path) -> None:
    with _store(tmp_path) as store:
        runtime = _runtime(store)
        asyncio.run(_record_pending_resume_intent(runtime, "t", {"checkpoint_id": 7}))
        for message in (
            "不要确认恢复 checkpoint #7",
            "“确认恢复 checkpoint #7”是什么意思？",
            "确认恢复 checkpoint #7？",
            "确认恢复 checkpoint #7.5",
        ):
            assert asyncio.run(_consume_confirmed_resume_intent(runtime, "t", message)) is None
            assert store.latest_pending_resume_request(thread_id="t") is not None
        result = asyncio.run(
            _consume_confirmed_resume_intent(runtime, "t", "  确认恢复 checkpoint #7。 ")
        )
        assert result["checkpoint_id"] == 7
        assert store.latest_pending_resume_request(thread_id="t") is None


def test_worker_with_cached_intent_cannot_repeat_another_workers_resume(tmp_path) -> None:
    with _store(tmp_path) as store_a, _store(tmp_path) as store_b:
        first, second = _runtime(store_a), _runtime(store_b)
        asyncio.run(_record_pending_resume_intent(first, "t", {"checkpoint_id": 7}))
        confirm = "确认恢复 checkpoint #7"
        assert asyncio.run(_consume_confirmed_resume_intent(second, "t", confirm))
        assert asyncio.run(_consume_confirmed_resume_intent(first, "t", confirm)) is None


def test_worker_restart_recovers_only_the_most_recent_proposal(tmp_path) -> None:
    with _store(tmp_path) as store:
        runtime = _runtime(store)
        for checkpoint in (5, 7, 7):
            asyncio.run(_record_pending_resume_intent(runtime, "t", {"checkpoint_id": checkpoint}))
    with _store(tmp_path) as reopened:
        latest = reopened.latest_pending_resume_request(thread_id="t")
        assert latest["checkpoint_id"] == 7
        assert latest["id"] == reopened.resume_requests(thread_id="t")[-1]["id"]
        restarted = _runtime(reopened)
        assert (
            asyncio.run(_consume_confirmed_resume_intent(restarted, "t", "确认恢复 checkpoint #5"))
            is None
        )
        confirmed = asyncio.run(
            _consume_confirmed_resume_intent(restarted, "t", "确认恢复 checkpoint #7")
        )
        assert confirmed["checkpoint_id"] == 7
        assert reopened.latest_pending_resume_request(thread_id="t") is None
        assert (
            asyncio.run(_consume_confirmed_resume_intent(restarted, "t", "确认恢复 checkpoint #7"))
            is None
        )


def test_two_workers_confirming_the_same_request_have_one_winner(tmp_path) -> None:
    with _store(tmp_path) as store_a, _store(tmp_path) as store_b:
        first, second = _runtime(store_a), _runtime(store_b)
        asyncio.run(_record_pending_resume_intent(first, "t", {"checkpoint_id": 7}))
        barrier = Barrier(2)

        def confirm(runtime):
            barrier.wait(timeout=5)
            return asyncio.run(
                _consume_confirmed_resume_intent(runtime, "t", "确认恢复 checkpoint #7")
            )

        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(confirm, [first, second]))
        assert sum(result is not None for result in results) == 1
        receipt = store_a.resume_requests(thread_id="t")[0]
        assert receipt["status"] == "consumed"
        assert receipt["confirmed_at"] and receipt["consumed_at"]
