"""Commit native tool results, result handoff and code convergence nudges."""

from __future__ import annotations

from collections.abc import Generator
from typing import Any

from ._tool_bridge_loop_context import _NativeLoopContext, _NativeLoopDirective


def _commit_tool_results(ctx: _NativeLoopContext) -> _NativeLoopDirective:
    from runtime.sensing.gateway import _tool_bridge_loop as bridge

    ctx._tool_batch_source.cancel(reason="tool batch closed")
    ctx._completed_tool_count += len(ctx.round_tool_calls)
    if (
        ctx._completed_tool_count == 1
        and len(ctx.round_tool_calls) == 1
        and ctx.round_tool_calls[0].name == "computer_list_windows"
        and len(ctx.tool_result_blocks) == 1
        and not ctx.tool_result_blocks[0].get("is_error")
        and any(
            spec.name == "computer_use_loop"
            and "goal" not in spec.input_schema.get("properties", {})
            for spec in ctx._active_tool_specs
        )
    ):
        ctx._desktop_inspected = True
    if ctx._current_native_batch_fingerprint:
        batch_failed = bool(ctx.tool_result_blocks) and all(
            bool(block.get("is_error")) for block in ctx.tool_result_blocks
        )
        if batch_failed:
            previous_count, previous_definitive = ctx._failed_native_batches.get(
                ctx._current_native_batch_fingerprint, (0, False)
            )
            ctx._failed_native_batches[ctx._current_native_batch_fingerprint] = (
                previous_count + 1,
                previous_definitive
                or bridge._native_failure_is_definitive(
                    ctx.round_tool_calls, ctx.tool_result_blocks
                ),
            )
            for call, block in zip(ctx.round_tool_calls, ctx.tool_result_blocks, strict=True):
                if bridge._native_call_failure_is_definitive(call, block):
                    target = bridge._native_definitive_failure_target(call)
                    if target:
                        ctx._definitive_failed_native_targets.add(target)
        else:
            ctx._failed_native_batches.pop(ctx._current_native_batch_fingerprint, None)
            ctx._repeated_failure_guard_hits = 0
            repeatable_read_names = {
                "read_file",
                "read_text_file",
                "list_cwd",
                "glob_files",
                "grep_text",
            }
            for call, block in zip(ctx.round_tool_calls, ctx.tool_result_blocks, strict=True):
                if call.name in repeatable_read_names and (not block.get("is_error")):
                    ctx._successful_native_read_calls.add(
                        bridge._native_tool_call_fingerprint(call)
                    )
    from runtime.execution.tool_engine.native_visual_results import visual_tool_results

    ctx.messages.append(
        bridge.Message(
            role="user", content=visual_tool_results(ctx.tool_result_blocks, ctx._session_obj)
        )
    )
    _plan_milestones = bridge._native_plan_reconciliation_milestones(
        ctx.round_tool_calls, ctx.tool_result_blocks
    )
    if ctx._turn_orchestrator is not None:
        ctx._turn_orchestrator.observe_round_outcome(
            round_text=str(ctx.round_text or ""),
            tool_calls=ctx.round_tool_calls,
            tool_result_blocks=ctx.tool_result_blocks,
        )
    if ctx._tool_batch_redirected:
        ctx._append_pending_steering()
        return _NativeLoopDirective.NEXT
    return _NativeLoopDirective.PROCEED


def _collection_result(ctx: _NativeLoopContext) -> str:
    """Finish a single proven research action. Leave complex turns to the loop."""
    if (
        ctx._automation_stop
        or len(ctx.round_tool_calls) != 1
        or ctx.round_tool_calls[0].name
        not in ("browser_research", "browser_office_report", "computer_use_loop")
        or ctx._completed_tool_count != 1 + bool(ctx._rejected_collection or ctx._desktop_inspected)
        or (ctx._desktop_inspected and ctx.round_tool_calls[0].name != "computer_use_loop")
        or (ctx._rejected_collection and ctx.round_tool_calls[0].name != ctx._rejected_collection)
        or len(ctx.tool_result_blocks) != 1
        or ctx.tool_result_blocks[0].get("is_error")
        or ctx._external_cancellation_seen
        or ctx._automation_steered
        or ctx._code_change_task
        or ctx._turn_orchestrator is not None
        or (ctx._todo_protocol_required and ctx._has_todo_write)
        or ctx._browser_required_evidence - ctx._browser_observed_evidence
    ):
        return ""
    from runtime.execution.suckers.research_contract import ResearchStop
    from runtime.safety.approval.cancellation import current_cancellation_token

    from ._research_answer import verified_answer

    call = ctx.round_tool_calls[0]
    if current_cancellation_token().is_cancelled:
        return ""
    try:
        if call.name == "computer_use_loop":
            from ._desktop_answer import verified_desktop_answer

            return verified_desktop_answer(
                ctx.intent.normalized_goal,
                ctx._intent_user_context,
                call.input,
                ctx.tool_result_blocks[0]["content"],
                ctx._session_obj,
            )
        return verified_answer(
            goal=ctx.intent.normalized_goal,
            context=ctx._intent_user_context,
            name=call.name,
            args=call.input,
            output=ctx.tool_result_blocks[0]["content"],
            session=ctx._session_obj,
        )
    except ResearchStop as exc:
        ctx._automation_stop = (exc.status, exc.code)
        return ""


def stop_automation(
    ctx: _NativeLoopContext,
    status: str,
    reason: str,
) -> Generator[tuple[str, Any, Any], None, _NativeLoopDirective]:
    """Deliver a host-authored stop without asking a model to invent missing evidence."""
    from runtime.execution.misc.computer_evidence import stop_message
    from runtime.sensing.gateway import _tool_bridge_loop as bridge

    # Stop before another model turn can repeat the mutation or convert
    # the failed postcondition into a confident completion message.
    if ctx._capture_steering(force=True):
        ctx._append_pending_steering()
        return _NativeLoopDirective.NEXT
    goal = str(getattr(ctx.intent, "normalized_goal", ""))
    receipt = None
    if (
        reason
        in (
            "insufficient_table_rows",
            "ambiguous_table_target",
            "table_rows_incomplete",
            "shortlist_criterion_unclear",
            "insufficient_document_sections",
            "reading_topic_ambiguous",
            "metric_target_missing",
            "card_list_unclear",
        )
        and len(ctx.round_tool_calls) == len(ctx.tool_result_blocks) == 1
        and ctx.round_tool_calls[0].name in ("browser_research", "browser_office_report")
    ):
        receipt = ctx.tool_result_blocks[0].get("content")
    if (
        reason in ("off_topic_limit", "directory_target_missing", "table_target_missing")
        and status == "needs_user_takeover"
        and len(ctx.round_tool_calls) == len(ctx.tool_result_blocks) == 1
        and ctx.round_tool_calls[0].name in ("browser_research", "browser_office_report")
        and not ctx._external_cancellation_seen
        and not ctx._automation_steered
    ):
        from ._research_answer import heading_guidance

        receipt = heading_guidance(
            goal, ctx.round_tool_calls[0], ctx.tool_result_blocks[0].get("content")
        )
    if (
        reason == "form_changed_before_submit"
        and status == "verification_failed"
        and len(ctx.round_tool_calls) == len(ctx.tool_result_blocks) == 1
        and ctx.round_tool_calls[0].name == "browser_verified_task"
    ):
        receipt = ctx.tool_result_blocks[0].get("content")
    paused = False
    preview = ""
    if (
        receipt
        and status == "needs_user_takeover"
        and not ctx._external_cancellation_seen
        and not ctx._automation_steered
    ):
        from runtime.execution.misc.computer_evidence import automation_receipt, research_menu_key

        menu = automation_receipt(receipt)
        paused = bool(menu.get("reason") == reason and research_menu_key(menu))
    if reason == "report_review_pause" and (
        status == "needs_user_takeover"
        and len(ctx.round_tool_calls) == len(ctx.tool_result_blocks) == 1
        and not ctx._external_cancellation_seen
        and not ctx._automation_steered
    ):
        from ._research_answer import review_before_writing

        preview = review_before_writing(
            goal,
            ctx._intent_user_context,
            ctx.round_tool_calls[0],
            ctx.tool_result_blocks[0].get("content"),
            ctx.tool_specs,
            getattr(getattr(ctx.stack, "executor", None), "registry", None),
        )
        paused = bool(preview)
    if reason == "desktop_review_pause" and (
        status == "needs_user_takeover"
        and len(ctx.round_tool_calls) == len(ctx.tool_result_blocks) == 1
        and ctx.round_tool_calls[0].name == "computer_use_loop"
        and not ctx._external_cancellation_seen
        and not ctx._automation_steered
    ):
        from runtime.execution.misc.computer_evidence import automation_receipt, review_counts

        from ._desktop_answer import _request

        job = _request(goal, ctx._intent_user_context)
        data = automation_receipt(ctx.tool_result_blocks[0].get("content"))
        args = ctx.round_tool_calls[0].input
        counts = review_counts(data)
        if (
            job
            and counts
            and counts[0] in job.review_points
            and ("review_missing" not in data or (job.resume and job.encrypted_review))
            and data.get("review_imported", data.get("review_missing", 0))
            + data.get("review_retained", 0)
            == (job.import_after if counts[0] == len(job.paths) - 1 else 0)
            and counts[1] == len(job.paths)
            and data.get("encrypted_review", False) is job.encrypted_review
            and isinstance(args, dict)
            and args.get("goal") == job.instructions
            and args.get("expected") == job.conditions()
            and args.get("resume") == ("last" if job.resume else None)
        ):
            receipt = data
            paused = True
    text = preview or stop_message(
        status, reason, chinese=any("\u4e00" <= c <= "\u9fff" for c in goal), receipt=receipt
    )
    # A complete Office preview includes its own expiry and explicit approval
    # instructions. Appending a generic resume hint would change the checked
    # body and suggest that a plain continuation can authorize a write.
    if ctx._automation_sections and not preview:
        text += (
            f" 已核对 {ctx._automation_sections} 个栏目。本次会话可在 30 分钟内续跑，届时会重新检查来源。"
            if any("\u4e00" <= c <= "\u9fff" for c in goal)
            else f" Verified {ctx._automation_sections} sections. Resume in this session within 30 minutes to recheck the sources."
        )
    disposition = "paused" if paused else "cancelled" if status == "cancelled" else "failed"
    ctx._finalize_native_trajectory(success=False, disposition=disposition)
    ctx.accumulated_text = text
    yield ("text", text, None)
    yield (
        "stats",
        {
            "input_tokens": ctx._total_in_tokens,
            "output_tokens": ctx._total_out_tokens,
            "duration_ms": int((bridge.time.monotonic() - ctx._started_at) * 1000),
            "rounds": ctx.round_i + 1,
            "disposition": disposition,
            "automation_status": status,
            **({"verified_sections": ctx._automation_sections} if ctx._automation_sections else {}),
        },
        None,
    )
    yield ("done", "", text)
    return _NativeLoopDirective.TERMINAL


def _announce_tool_results(
    ctx: _NativeLoopContext,
) -> Generator[tuple[str, Any, Any], None, _NativeLoopDirective]:
    from runtime.sensing.gateway import _tool_bridge_loop as bridge

    if getattr(ctx, "_form_projection", False) and not ctx._automation_stop:
        from ._form_answer import form_answer

        answer = form_answer(ctx)
        if not answer:
            ctx._automation_stop = ("unverified", "form_receipt_unverified")
    else:
        answer = _collection_result(ctx)
    if answer:
        # Keep the ordinary steering, evidence guard, metrics and finalizer.
        ctx.round_text = answer
        ctx._round_text_streamed = 0
        directive = bridge._guard_terminal_evidence(ctx)
        if directive is not _NativeLoopDirective.PROCEED:
            return directive
        return (yield from bridge._finish_native_synthesis(ctx))

    if ctx._automation_stop:
        return (yield from stop_automation(ctx, *ctx._automation_stop))
    if (
        ctx._desktop_projection
        and not ctx._automation_steered
        and any(
            c.name in ("computer_list_windows", "computer_use_loop") for c in ctx.round_tool_calls
        )
        and not (
            ctx._desktop_inspected
            and len(ctx.round_tool_calls) == 1
            and ctx.round_tool_calls[0].name == "computer_list_windows"
        )
    ):
        return (yield from stop_automation(ctx, "unverified", "desktop_receipt_mismatch"))

    meaningful_batch = any(
        call.name not in {"todo_write", "write_todos", "exit_plan_mode"}
        for call in ctx.round_tool_calls
    )
    result_handoff_required = bool(
        ctx._ordered_read_handoffs
        and meaningful_batch
        and any(
            call.name in {"read_file", "read_text_file", "read_file_range"}
            for call in ctx.round_tool_calls
        )
    )
    _result_commentary_emitted = False
    if (
        (not ctx._round_commentary_emitted or result_handoff_required)
        and (ctx._realtime_public_narrative or ctx._ordered_read_handoffs)
        and meaningful_batch
        and (
            result_handoff_required
            or bridge.time.monotonic() - ctx._last_public_checkpoint_at
            >= ctx._public_narrative_interval
        )
    ):
        try:
            checkpoint, checkpoint_cost = bridge._generate_native_evidence_checkpoint(
                ctx.router,
                model=ctx.effective_model,
                messages=ctx.messages,
                budget=ctx._native_trajectory_budget,
            )
            ctx._accumulate_native_model_cost(checkpoint_cost)
        except Exception as exc:
            bridge._logger.warning("public progress synthesis failed: %s", exc)
            checkpoint = ""
        if ctx._native_trajectory_budget.status != "active":
            ctx._finalize_native_trajectory(success=False, disposition="failed")
            yield (
                "error",
                {
                    "kind": "budget_exceeded",
                    "message": "public progress synthesis exhausted the native turn budget",
                },
                None,
            )
            return _NativeLoopDirective.TERMINAL
        if checkpoint:
            yield ("commentary", checkpoint, None)
            ctx._round_commentary_emitted = True
            _result_commentary_emitted = True
            if result_handoff_required:
                ctx._result_handoff_ready = True
            ctx._last_public_checkpoint_at = bridge.time.monotonic()
    if not ctx._round_commentary_emitted or (
        result_handoff_required and (not _result_commentary_emitted)
    ):
        checkpoint = bridge._native_result_checkpoint(
            ctx.round_tool_calls, ctx.tool_result_blocks, goal=ctx.intent.normalized_goal
        )
        if checkpoint:
            yield ("commentary_runtime", checkpoint, None)
            ctx._round_commentary_emitted = True
            if result_handoff_required:
                ctx._result_handoff_ready = True
    return _NativeLoopDirective.PROCEED


def _apply_round_convergence(
    ctx: _NativeLoopContext,
) -> Generator[tuple[str, Any, Any], None, _NativeLoopDirective]:
    from runtime.sensing.gateway import _tool_bridge_loop as bridge

    (
        ctx._pending_code_semantic_nudge,
        ctx._green_convergence_todo_only,
        ctx._force_convergence_next,
    ) = bridge._apply_code_convergence_nudges(
        _pending_code_semantic_nudge=ctx._pending_code_semantic_nudge,
        messages=ctx.messages,
        _green_verification_convergence_active=ctx._green_verification_convergence_active,
        _code_semantic_repair_required=ctx._code_semantic_repair_required,
        _green_convergence_todo_only=ctx._green_convergence_todo_only,
        _force_convergence_next=ctx._force_convergence_next,
    )
    if ctx.round_i + 1 >= ctx._tool_round_budget and ctx._tool_round_budget < ctx.max_tool_rounds:
        if ctx._selection_only and (ctx._desktop_inspected or ctx._rejected_collection):
            # A read of window titles, or an argument rejection, proves
            # nothing about the requested files or table.
            return (yield from stop_automation(ctx, "unverified", "selection_unverified"))
        yield (
            "commentary_runtime",
            "已达到本轮证据收集预算；现在停止扩展检索，直接用现有结果完成回答。",
            None,
        )
        ctx.messages.append(
            bridge.Message(
                role="user",
                content=f"[SYSTEM CHECK - evidence budget reached]\nThe task used its {ctx._tool_round_budget} tool rounds. Do not call, request, or describe any more tools. Using only the completed observations above, produce the best complete final answer now. Be concise and truthful about any remaining evidence gap.",
            )
        )
        ctx._force_convergence_next = True
    return _NativeLoopDirective.PROCEED
