"""Execution and finalization helpers extracted from group_fanout.py."""

from __future__ import annotations

import concurrent.futures as _cf
import contextvars as _ctxvars
import logging
from collections.abc import Callable
from typing import Any

from runtime.execution.agents.collaboration_quality import (
    apply_semantic_review,
    assess_collaboration_quality,
    build_collaboration_delivery,
    build_semantic_review_prompt,
    parse_semantic_review,
)
from runtime.execution.agents.team_patterns import pattern_member_role

_LOG = logging.getLogger(__name__)


def make_cancelled_reply(
    *,
    index: int,
    member: dict[str, Any],
    round_no: int,
    clean_count: int,
    turn_id: str | None,
    pattern_id: str,
    response_id_fn: Callable[[str | None, int, str], str],
    attempts: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Build a standardized cancelled reply record for a fan-out member."""
    agent_id = str(member.get("name") or member.get("agent_id"))
    attempt_list = list(attempts or [])
    return {
        "response_id": response_id_fn(
            turn_id,
            (round_no - 1) * clean_count + index,
            agent_id,
        ),
        "agent_id": agent_id,
        "display_name": str(member.get("display_name") or agent_id),
        "reply": "",
        "ok": False,
        "cancelled": True,
        "error": "collaboration cancelled",
        "round": round_no,
        "pattern_role": pattern_member_role(pattern_id, index),
        "validation": {
            "status": "cancelled",
            "reason": "collaboration cancelled",
            "attempt_count": len(attempt_list),
            "attempts": attempt_list,
        },
    }


def emit_fanout_reply(
    reply: dict[str, Any],
    on_reply: Callable[[dict[str, Any]], None] | None,
) -> None:
    """Invoke ``on_reply`` safely so observer failures never break fan-out."""
    if on_reply is None:
        return
    try:
        on_reply(dict(reply))
    except Exception as exc:  # noqa: BLE001 - observability must not fail work
        _LOG.warning("group fanout reply collector failed: %s", exc, exc_info=True)


def _apply_member_attempt_result(
    rec: dict[str, Any],
    res: dict[str, Any],
    attempts: list[dict[str, Any]],
    *,
    output: str,
    output_error: str | None,
    rejection: str | None,
    transport_ok: bool,
    result_committer: Callable[[dict[str, Any]], bool] | None,
    steering_restart: int,
) -> bool:
    """Populate ``rec`` from one call attempt; return True when committed."""
    rec["ok"] = transport_ok and output_error is None
    rec["reply"] = output if rec["ok"] else ""
    rec["error"] = rejection
    rec["validation"] = {
        "status": "accepted" if rec["ok"] else "rejected",
        "reason": rec["error"],
        "attempt_count": len(attempts),
        "attempts": attempts,
    }
    for audit_key in (
        "context_delivery",
        "context_engine_lifecycle",
        "session_compaction",
        "steering_count",
        "steering_generation",
        "steering_seq",
    ):
        if audit_key in res:
            rec[audit_key] = res[audit_key]
    committed = True
    if result_committer is not None:
        try:
            committed = bool(result_committer(dict(rec)))
        except Exception as exc:  # noqa: BLE001 - isolate callback faults
            _LOG.warning(
                "group fanout result committer failed: %s",
                exc,
                exc_info=True,
            )
    if committed:
        return True
    attempts[-1]["status"] = "superseded_by_steering"
    attempts[-1]["reason"] = "newer member steering arrived"
    if steering_restart == 2:
        rec["ok"] = False
        rec["reply"] = ""
        rec["error"] = "member steering did not stabilize; retry the member"
        rec["validation"] = {
            "status": "rejected",
            "reason": rec["error"],
            "attempt_count": len(attempts),
            "attempts": attempts,
        }
    return False


def _execute_fanout_member(
    index: int,
    member: dict[str, Any],
    *,
    round_no: int,
    transcript: list[dict[str, Any]],
    ctx: dict[str, Any],
) -> dict[str, Any]:
    """Execute one member's turn (with quality retry and steering restarts)."""
    clean = ctx["clean"]
    msg = ctx["msg"]
    speaker = ctx["speaker"]
    roster = ctx["roster"]
    pattern_id = ctx["pattern_id"]
    turn_id = ctx["turn_id"]
    mentioned = ctx["mentioned"]
    quality_retries = ctx["quality_retries"]
    response_id_fn = ctx["response_id_fn"]
    agent_caller = ctx["agent_caller"]
    result_committer = ctx["result_committer"]
    member_cancelled = ctx["member_cancelled"]
    error_output_fn = ctx["error_output_fn"]

    agent_id = str(member.get("name") or member.get("agent_id"))
    display = str(member.get("display_name") or agent_id)
    pattern_role = pattern_member_role(pattern_id, index)
    if round_no == 1:
        angle = ctx["member_angle_fn"](index, len(clean), member, pattern_id)
        prompt = ctx["build_fanout_prompt_fn"](
            msg, speaker, roster, pattern_role=pattern_role, member_angle=angle
        )
    else:
        prompt = ctx["build_debate_prompt_fn"](
            msg,
            speaker,
            roster,
            transcript,
            round_no=round_no,
            mentioned=mentioned,
            pattern_role=pattern_role,
        )
    rec: dict[str, Any] = {
        "response_id": response_id_fn(
            turn_id,
            (round_no - 1) * len(clean) + index,
            agent_id,
        ),
        "agent_id": agent_id,
        "display_name": display,
        "reply": "",
        "ok": False,
        "error": None,
        "round": round_no,
        "pattern_role": pattern_role,
        "validation": {
            "status": "pending",
            "reason": None,
            "attempt_count": 0,
            "attempts": [],
        },
    }
    attempts: list[dict[str, Any]] = []

    def _cancelled_now() -> dict[str, Any]:
        return make_cancelled_reply(
            index=index,
            member=member,
            round_no=round_no,
            clean_count=len(clean),
            turn_id=turn_id,
            pattern_id=pattern_id,
            response_id_fn=response_id_fn,
            attempts=attempts,
        )

    try:
        attempt_prompt = prompt
        for attempt_index in range(quality_retries + 1):
            retry_quality = False
            for steering_restart in range(3):
                if member_cancelled(agent_id):
                    return _cancelled_now()
                res = agent_caller(agent_id=agent_id, prompt=attempt_prompt, timeout_s=90)
                if member_cancelled(agent_id):
                    return _cancelled_now()
                output = str(res.get("output") or "").strip()
                output_error = error_output_fn(output)
                transport_ok = bool(res.get("success"))
                rejection = str(res.get("error") or output_error or "").strip() or None
                attempts.append(
                    {
                        "attempt": len(attempts) + 1,
                        "status": (
                            "accepted" if transport_ok and output_error is None else "rejected"
                        ),
                        "reason": rejection,
                    }
                )
                if transport_ok and output_error is not None and attempt_index < quality_retries:
                    attempt_prompt = (
                        prompt
                        + "\n\n<quality-retry>上一版回复未通过验收："
                        + output_error
                        + "。请直接重写并在本轮给出与原问题相关的具体判断、依据或明确阻塞；"
                        + "不要解释返工过程。</quality-retry>"
                    )
                    retry_quality = True
                    break
                if _apply_member_attempt_result(
                    rec,
                    res,
                    attempts,
                    output=output,
                    output_error=output_error,
                    rejection=rejection,
                    transport_ok=transport_ok,
                    result_committer=result_committer,
                    steering_restart=steering_restart,
                ):
                    break
            if retry_quality:
                continue
            break
    except Exception as exc:  # noqa: BLE001 — one member's failure is isolated
        rec["error"] = f"{type(exc).__name__}: {exc}"
        rec["validation"] = {
            "status": "rejected",
            "reason": rec["error"],
            "attempt_count": len(attempts) + 1,
            "attempts": [
                *attempts,
                {
                    "attempt": len(attempts) + 1,
                    "status": "rejected",
                    "reason": rec["error"],
                },
            ],
        }
    return rec


def run_fanout_round(
    round_no: int,
    transcript: list[dict[str, Any]],
    ctx: dict[str, Any],
) -> list[dict[str, Any]]:
    """Run one parallel fan-out or debate round across all clean members."""
    clean = ctx["clean"]
    cancelled_fn = ctx["cancelled"]
    on_reply = ctx["on_reply"]

    def _cancelled_reply(index: int, member: dict[str, Any]) -> dict[str, Any]:
        return make_cancelled_reply(
            index=index,
            member=member,
            round_no=round_no,
            clean_count=len(clean),
            turn_id=ctx["turn_id"],
            pattern_id=ctx["pattern_id"],
            response_id_fn=ctx["response_id_fn"],
        )

    def _emit(reply: dict[str, Any]) -> None:
        emit_fanout_reply(reply, on_reply)

    if cancelled_fn():
        results = [_cancelled_reply(index, member) for index, member in enumerate(clean)]
        for reply in results:
            _emit(reply)
        return results

    pool = _cf.ThreadPoolExecutor(max_workers=ctx["workers"], thread_name_prefix="group-fanout")
    run_ctx = _ctxvars.copy_context
    futures = {
        pool.submit(
            run_ctx().run,
            _execute_fanout_member,
            i,
            m,
            round_no=round_no,
            transcript=transcript,
            ctx=ctx,
        ): (i, m)
        for i, m in enumerate(clean)
    }
    results = ctx["drain_round_futures_fn"](
        pool,
        futures,
        cancelled=cancelled_fn,
        cancelled_reply=_cancelled_reply,
        emit=_emit,
    )
    order = {str(m.get("name") or m.get("agent_id")): i for i, m in enumerate(clean)}
    results.sort(key=lambda r: order.get(r["agent_id"], len(order)))
    return results


def finalize_fanout_result(
    *,
    msg: str,
    all_replies: list[dict[str, Any]],
    transcript: list[dict[str, Any]],
    rounds: int,
    mentioned: list[str] | None,
    pattern_payload: dict[str, Any],
    capacity: dict[str, Any],
    turn_id: str | None,
    semantic_reviewer: Callable[..., dict[str, Any]] | None,
    semantic_reviewer_agent_id: str | None,
    cancelled: bool,
    arbitrate_fn: Callable[..., dict[str, Any]],
    synthesize_fn: Callable[..., dict[str, Any]],
) -> dict[str, Any]:
    """Compute collaboration quality, arbitration, optional semantic review, and response."""
    spoke = sum(1 for r in all_replies if r["ok"] and r["reply"].strip())
    attempt_count = sum(
        max(1, int((reply.get("validation") or {}).get("attempt_count") or 1))
        for reply in all_replies
    )
    quality_retry_count = max(0, attempt_count - len(all_replies))
    recovered_after_retry_count = sum(
        1
        for reply in all_replies
        if reply.get("ok") and int((reply.get("validation") or {}).get("attempt_count") or 1) > 1
    )
    quality = assess_collaboration_quality(msg, all_replies, pattern=pattern_payload)
    for reply, outcome in zip(all_replies, quality.get("outcomes") or [], strict=False):
        reply["quality"] = outcome if isinstance(outcome, dict) else None
    arbitration = arbitrate_fn(all_replies, turn_id=turn_id)
    synthesis = synthesize_fn(all_replies, arbitration)
    delivery = build_collaboration_delivery(all_replies, quality)
    if semantic_reviewer is not None and not cancelled and bool(quality.get("evidence_required")):
        valid_response_ids = {
            str(item.get("response_id") or "")
            for item in delivery.get("contributions") or []
            if isinstance(item, dict) and str(item.get("response_id") or "")
        }
        try:
            review_result = semantic_reviewer(
                prompt=build_semantic_review_prompt(msg, delivery),
                timeout_s=120,
            )
            if not review_result.get("success"):
                raise RuntimeError(str(review_result.get("error") or "semantic reviewer failed"))
            semantic_review = parse_semantic_review(
                str(review_result.get("output") or ""),
                valid_response_ids=valid_response_ids,
                reviewer_agent_id=semantic_reviewer_agent_id,
            )
        except Exception as exc:  # noqa: BLE001 — fail closed, keep contributions visible
            semantic_review = {
                "schema": "echo.collaboration_semantic_review.v1",
                "verdict": "review_failed",
                "confidence": 0.0,
                "accepted_response_ids": [],
                "issues": [
                    {
                        "code": "reviewer_error",
                        "message": f"{type(exc).__name__}: {exc}"[:1000],
                    }
                ],
                "summary": "语义验证执行失败",
                "reviewer_agent_id": semantic_reviewer_agent_id,
            }
        quality, delivery = apply_semantic_review(quality, delivery, semantic_review)
    debate = (
        {
            "rounds": max([int(r.get("round") or 1) for r in all_replies], default=1),
            "transcript": transcript,
            "mentioned": mentioned or [],
        }
        if rounds > 1
        else None
    )
    return {
        "ok": spoke > 0,
        "cancelled": cancelled,
        "replies": all_replies,
        "count": len(all_replies),
        "spoke": spoke,
        "attempt_count": attempt_count,
        "quality_retry_count": quality_retry_count,
        "recovered_after_retry_count": recovered_after_retry_count,
        "dropped": capacity["dropped_members"],
        "capacity": capacity,
        "arbitration": arbitration,
        "synthesis": synthesis,
        "quality": quality,
        "delivery": delivery,
        "debate": debate,
        "pattern": pattern_payload or None,
    }
