"""Prepare, reserve, stream and recover one native model round."""

from __future__ import annotations

from collections.abc import Generator
from typing import Any

from runtime.execution.model_backoff import RateLimitRetry
from runtime.safety.hooks.runner import dispatch_after_model, dispatch_before_model

from ._collection_choice import (
    complete_proposal,
    projected_choice,
    unchanged,
    valid_proposal,
    voting,
)
from ._tool_bridge_context_budget import NativeContextBudgetError, fit_native_request
from ._tool_bridge_loop_context import _NativeLoopContext, _NativeLoopDirective


def _prepare_model_round(ctx: _NativeLoopContext) -> _NativeLoopDirective:
    from runtime.sensing.gateway import _tool_bridge_loop as bridge

    ctx._desktop_projection = ctx._desktop_blocked = False
    ctx._saved_choice = None
    previous_resume = getattr(ctx, "_desktop_resume_digest", "")
    resume: list[str] = []
    ctx._desktop_resume_complete = False
    ctx._table_start = None
    ctx._desktop_request_digest = ""
    previous_selection = ctx._selection_only
    ctx._selection_only = False
    ctx._capture_steering(force=True)
    ctx._append_pending_steering()
    if ctx.round_i > 0 and ctx.round_i % bridge.REFLECTION_INTERVAL == 0:
        ctx.messages.append(
            bridge.Message(
                role="user",
                content=bridge._reflection_checkpoint_message(ctx.round_i, ctx._tool_round_budget),
            )
        )
    _round_plan_bootstrap_mode = (
        ctx._todo_protocol_required
        and ctx._has_todo_write
        and (not ctx._todo_seen)
        and (ctx._completed_tool_count == 0)
    )
    _round_todo_only_mode = ctx._green_convergence_todo_only
    ctx._round_convergence_mode = ctx._force_convergence_next
    ctx._force_convergence_next = False
    if ctx._turn_orchestrator is not None:
        transition = ctx._turn_orchestrator.prepare_round(
            round_i=ctx.round_i,
            has_pending_steering=bool(ctx._pending_steering),
            force_convergence=bool(ctx._round_convergence_mode),
        )
        ctx.effective_model = transition.model
        ctx._attempted_models.add(transition.model)
        if transition.review_prompt:
            ctx.messages.append(bridge.Message(role="user", content=transition.review_prompt))
        if transition.switched:
            ctx._pending_orchestrator_event = transition.to_event_payload(ctx._turn_orchestrator)
    _round_tool_specs = ctx.evidence_tool_specs if ctx._completed_tool_count > 0 else ctx.tool_specs
    request_messages = ctx.messages
    temperature = 1.0
    from ._form_answer import declared, form_tools, selection_messages

    ctx._form_projection = declared(getattr(ctx, "intent", None))
    ctx._form_complete = False
    if ctx._form_projection:
        ctx._active_tool_specs = form_tools(ctx, _round_tool_specs)
        request_messages = selection_messages()
        temperature = 0.0
        ctx._selection_only = True
    elif _round_plan_bootstrap_mode or _round_todo_only_mode:
        ctx._active_tool_specs = [spec for spec in _round_tool_specs if spec.name == "todo_write"]
    elif ctx._round_convergence_mode:
        ctx._active_tool_specs = []
    elif (
        (
            ctx.round_i == 0
            or (previous_selection and ctx._completed_tool_count == 0)
            or (ctx._rejected_collection and ctx._completed_tool_count == 1)
            or (ctx._desktop_inspected and ctx._completed_tool_count == 1)
        )
        and not ctx._code_change_task
        and not ctx._automation_steered
        and ctx._turn_orchestrator is None
        and not ctx._browser_required_evidence
        and any(
            s.name in {"browser_research", "browser_office_report", "computer_use_loop"}
            for s in _round_tool_specs
        )
    ):
        from ._desktop_answer import first_desktop_tools
        from ._research_answer import first_collection_tools

        ctx._active_tool_specs = first_collection_tools(
            ctx.intent.normalized_goal,
            ctx._intent_user_context,
            _round_tool_specs,
            registry=getattr(getattr(ctx.stack, "executor", None), "registry", None),
        )
        if (
            (ctx._completed_tool_count == 0 or ctx._desktop_inspected)
            and not ctx._todo_protocol_required
            and ctx._active_tool_specs is _round_tool_specs
        ):
            ctx._active_tool_specs = first_desktop_tools(
                ctx.intent.normalized_goal,
                ctx._intent_user_context,
                _round_tool_specs,
                inspected=ctx._desktop_inspected,
                on_resume=resume.append,
                registry=getattr(getattr(ctx.stack, "executor", None), "registry", None),
            )
            ctx._desktop_projection = ctx._active_tool_specs is not _round_tool_specs
        if ctx._active_tool_specs is not _round_tool_specs:
            ctx._selection_only = True
            temperature = 0.0
            # The collection shortlist exposes no memory, delegation, SOUL
            # or learned-template tools. Omit their tool introductions for
            # this request only. All subsequent full-catalog requests retain
            # the original messages and the same safety/turn contracts.
            hints = {id(note) for note in ctx._catalog_hints}
            if not any(s.name == "todo_write" for s in ctx._active_tool_specs):
                hints.update(id(note) for note in ctx._optional_todo_notes)
            if hints:
                request_messages = [msg for msg in ctx.messages if id(msg) not in hints]
    else:
        ctx._active_tool_specs = _round_tool_specs
    # A retry may lose its restricted schema if the session, permission
    # or registry changed. Don't widen to the full catalog or synthesis.
    ctx._selection_lost = (
        previous_selection
        and not ctx._selection_only
        and not ctx._automation_steered
        and (
            (ctx._selection_retry and not ctx._completed_tool_count)
            or (ctx._desktop_inspected and ctx._completed_tool_count == 1)
            or bool(ctx._rejected_collection and ctx._completed_tool_count == 1)
        )
    )
    ctx._desktop_resume_digest = resume[0] if len(resume) == 1 else ""
    if (
        previous_resume
        and ctx._selection_retry
        and not ctx._completed_tool_count
        and previous_resume != ctx._desktop_resume_digest
    ):
        ctx._selection_lost = True
    if ctx._desktop_projection or (ctx._selection_only and ctx._selection_retry):
        from ._tool_bridge_loop_prompt import _insert_volatile_system_message

        # This round selects an action. Do not let a small model treat
        # delivered paths from a prior turn as a new execution receipt.
        bound = ""
        if ctx._desktop_projection:
            spec = next(s for s in ctx._active_tool_specs if s.name == "computer_use_loop")
            fields = spec.input_schema.get("properties", {})
            if "public_update" in fields and "resume" not in fields:
                bound = (
                    " The Windows workflow already has the file list and instructions. "
                    "For a desktop call send just public_update, one short sentence. "
                    "One call covers ALL files and windows, including any remaining work. "
                    "Never call once per file. The workflow plans and verifies the files. "
                    "Do not repeat the request or write a plan in this call."
                )
        if ctx._desktop_resume_digest:
            bound = (
                " To resume, call computer_use_loop once with empty arguments {}. The host rechecks the saved task, authorization, original windows and files."
                if ctx.intent.normalized_goal.isascii()
                else " 如需恢复，仅用空参数 {} 调用一次 computer_use_loop。宿主会核对原任务、权限、窗口和文件，未获授权不会切回窗口。"
            )
        note = bridge.Message(
            role="system",
            content=(
                "Choose a single available tool if appropriate. Tool selection only. "
                "No action is complete in this turn. Do not draft results or file links. "
                "Respect all safety constraints. If you cannot act safely, ask for help."
                + bound
                + (
                    " The prior selection produced no usable action. Return just the tool call."
                    if ctx._selection_retry
                    else ""
                )
            ),
        )
        if ctx._desktop_resume_digest:
            # The decision here is only whether to resume a specific, host-bound
            # checkpoint. The host has already matched the user's literal
            # continuation and retains the full task, permissions and history.
            # Don't send stale delivery claims or a general planning prompt
            # into this one decision. Never replace ctx.messages itself.
            request_messages = [
                note,
                bridge.Message(role="user", content=ctx.intent.normalized_goal),
            ]
        else:
            request_messages = list(request_messages)
            # Preserve identity so only this builder-owned note can be replaced.
            note = note.model_copy(update={"cache_volatile": True})
            _insert_volatile_system_message(request_messages, note)
    _native_wants_thinking = bridge.model_supports_thinking(ctx.effective_model)
    # A projected call contains progress only, never filenames or the work plan.
    max_tokens = (1536 if _native_wants_thinking else 512) if ctx._desktop_projection else 4096
    if ctx._desktop_resume_digest:
        _native_wants_thinking = False
        max_tokens = 384
    ctx.req = bridge.ModelRequest(
        model=ctx.effective_model,
        messages=request_messages,
        max_tokens=max_tokens,
        temperature=temperature,
        enable_thinking=_native_wants_thinking,
        thinking_budget=bridge.thinking_budget_for_effort(
            ctx._intent_user_context.get("reasoning_effort"), max_tokens
        ),
        tools=ctx._active_tool_specs,
        require_tool_use=True
        if _round_plan_bootstrap_mode or _round_todo_only_mode
        else False
        if ctx._round_convergence_mode
        else ctx._code_change_task
        and (
            not ctx._code_mutation_seen
            or ctx._code_verification_state is not True
            or ctx._code_semantic_repair_required
        )
        or (ctx._evidence_task and ctx._completed_tool_count == 0)
        or bool(ctx._browser_required_evidence - ctx._browser_observed_evidence),
    )
    if not ctx._form_projection and (
        ctx._selection_only or getattr(ctx, "_collection_choice", None) is not None
    ):
        from ._collection_choice import prepare_choice

        prepare_choice(ctx)
    if ctx._desktop_resume_digest:
        from ._desktop_answer import request_digest

        ctx.req = ctx.req.model_copy(
            update={"reasoning_effort": "off", "thinking_budget": 0, "require_tool_use": False}
        )
        ctx._desktop_request_digest = request_digest(ctx.req)
        if not ctx._desktop_request_digest:
            ctx._selection_lost = True
    elif ctx._desktop_projection:
        from ._desktop_answer import select_table_start

        ctx._table_start = select_table_start(ctx, note)
    ctx.round_text_chunks = []
    ctx.round_tool_calls = []
    # Public status for a scoped desktop task comes from the live driver.
    ctx._round_commentary_emitted = (
        ctx._desktop_projection
        or ctx._form_projection
        or voting(ctx)
        or ctx._saved_choice is not None
        or projected_choice(ctx) is not None
    )
    ctx._round_timed_out = False
    ctx._round_redirected = False
    ctx._round_text_streamed = 0
    ctx._round_text_len = 0
    ctx._round_marker_tail = ""
    ctx._round_pending_text = ""
    ctx._round_text_stream_suppressed = ctx._selection_only
    ctx._round_prefix_decided = False
    ctx._round_stream_event_seen = False
    ctx._round_timeout_s = ctx._native_model_round_timeout_s()
    if ctx._completed_tool_count > 0:
        ctx._round_timeout_s = bridge._native_post_tool_timeout_s(ctx._round_timeout_s)
    if ctx._round_convergence_mode:
        ctx._round_timeout_s = bridge._native_model_recovery_timeout_s(ctx._round_timeout_s)
    return _NativeLoopDirective.PROCEED


def _reserve_model_round(
    ctx: _NativeLoopContext,
) -> Generator[tuple[str, Any, Any], None, _NativeLoopDirective]:
    from runtime.sensing.gateway import _tool_bridge_loop as bridge

    if getattr(ctx, "_form_projection", False) and not ctx._active_tool_specs:
        from ._tool_bridge_loop_results import stop_automation

        return (yield from stop_automation(ctx, "needs_user_takeover", "form_request_mismatch"))

    if getattr(ctx, "_selection_lost", False):
        from ._tool_bridge_loop_results import stop_automation

        return (yield from stop_automation(ctx, "unverified", "selection_unverified"))

    try:
        ctx.req = fit_native_request(ctx.req)
    except NativeContextBudgetError as exc:
        ctx._finalize_native_trajectory(success=False, disposition="failed")
        yield ("error", {"kind": "context_budget_exceeded", "message": str(exc)}, None)
        return _NativeLoopDirective.TERMINAL

    if ctx._pending_orchestrator_event is not None:
        orch_payload = ctx._pending_orchestrator_event
        ctx._pending_orchestrator_event = None
        yield ("orchestrator_phase", orch_payload, None)

    before_decision = dispatch_before_model(
        model=ctx.effective_model,
        round_index=ctx.round_i,
        messages=list(ctx.req.messages),
        tools=list(ctx.req.tools),
        request=ctx.req,
        thread_id=str(getattr(ctx._session_obj, "thread_id", "") or ""),
        session=ctx._session_obj,
    )
    if before_decision.cancelled:
        ctx._finalize_native_trajectory(success=False, disposition="failed")
        yield (
            "error",
            {
                "kind": "hook_cancelled",
                "message": before_decision.reason or "cancelled by BeforeModel hook",
            },
            None,
        )
        return _NativeLoopDirective.TERMINAL
    if before_decision.modified_request is not None:
        ctx.req = before_decision.modified_request
    elif before_decision.modified_messages is not None:
        ctx.req = ctx.req.model_copy(update={"messages": list(before_decision.modified_messages)})

    from ._desktop_answer import request_digest

    sealed = getattr(ctx, "_desktop_request_digest", "")
    if not unchanged(ctx) or (sealed and request_digest(ctx.req) != sealed):
        from ._tool_bridge_loop_results import stop_automation

        return (yield from stop_automation(ctx, "unverified", "selection_unverified"))
    try:
        ctx._round_model_reservation = ctx._reserve_native_model_budget(ctx.req)
    except bridge.InsufficientBudget as exc:
        ctx._finalize_native_trajectory(success=False, disposition="failed")
        yield ("error", {"kind": "budget_exceeded", "message": str(exc)}, None)
        return _NativeLoopDirective.TERMINAL
    ctx._round_model_reservation_settled = False
    ctx._round_model_budget_exceeded = False
    return _NativeLoopDirective.PROCEED


def _stream_model_round(
    ctx: _NativeLoopContext,
) -> Generator[tuple[str, Any, Any], None, _NativeLoopDirective]:
    from runtime.sensing.gateway import _tool_bridge_loop as bridge

    try:
        for event in bridge._iter_native_model_stream_with_deadline(
            ctx.router,
            ctx.req,
            ctx._round_timeout_s,
            visible_started=lambda chunks=ctx.round_text_chunks: len(chunks),
            redirect_probe=ctx._capture_steering,
        ):
            if event is bridge._NATIVE_STREAM_DEADLINE:
                ctx._round_timed_out = True
                bridge._logger.warning(
                    "agentic round %d exceeded %.1fs; switching to convergence",
                    ctx.round_i + 1,
                    ctx._round_timeout_s,
                )
                break
            if event is bridge._NATIVE_STREAM_REDIRECTED:
                ctx._round_redirected = True
                break
            if isinstance(event, RateLimitRetry):
                if event.waiting:
                    yield ("commentary", event.message, None)
                continue
            ctx._round_stream_event_seen = True
            etype = event.type
            if voting(ctx):
                choice = ctx._collection_choice
                assert choice is not None
                # This is data for an internal decision only. Never interpret
                # XML in this phase, or forward a draft or a tool event.
                if etype == "text_delta":
                    ctx.round_text_chunks.append(event.delta or "")
                    continue
                if etype in ("tool_call_delta", "tool_use"):
                    choice.invalid = True
                    continue
                if etype == "thinking_delta":
                    continue
                if etype == "done":
                    response = getattr(event, "final", None)
                    if (
                        response is not None
                        and getattr(response, "finish_reason", None)
                        in ("stop", "end_turn", "completed")
                        and not getattr(response, "tool_calls", None)
                    ):
                        raw = getattr(response, "text", "") or ""
                        if not ctx.round_text_chunks and isinstance(raw, str):
                            ctx.round_text_chunks.append(raw)
                        choice.complete = not raw or raw == "".join(ctx.round_text_chunks)
            if etype == "text_delta":
                delta_str = event.delta or ""
                ctx.round_text_chunks.append(delta_str)
                ctx._round_text_len += len(delta_str)
                if not ctx._round_prefix_decided:
                    _joined_prefix_probe = "".join(ctx.round_text_chunks)
                    _prefix_match = bridge._NATIVE_ROUND_TEXT_PREFIX_RE.match(_joined_prefix_probe)
                    if _prefix_match:
                        trimmed = _joined_prefix_probe[_prefix_match.end() :]
                        ctx.round_text_chunks[:] = [trimmed]
                        ctx._round_text_len = len(trimmed)
                        ctx._round_pending_text = trimmed
                        candidate_lower = trimmed.lower()
                        if any(
                            m in candidate_lower
                            for m in bridge._NATIVE_TEXT_STREAM_SUPPRESS_MARKERS
                        ):
                            ctx._round_text_stream_suppressed = True
                        ctx._round_marker_tail = candidate_lower[-24:]
                        ctx._round_prefix_decided = True
                    elif len(_joined_prefix_probe) >= len("Progress: "):
                        ctx._round_pending_text = _joined_prefix_probe
                        candidate_lower = _joined_prefix_probe.lower()
                        if any(
                            m in candidate_lower
                            for m in bridge._NATIVE_TEXT_STREAM_SUPPRESS_MARKERS
                        ):
                            ctx._round_text_stream_suppressed = True
                        ctx._round_marker_tail = candidate_lower[-24:]
                        ctx._round_prefix_decided = True
                elif delta_str:
                    ctx._round_pending_text += delta_str
                    _probe = ctx._round_marker_tail + delta_str.lower()
                    if any(
                        marker in _probe for marker in bridge._NATIVE_TEXT_STREAM_SUPPRESS_MARKERS
                    ):
                        ctx._round_text_stream_suppressed = True
                    ctx._round_marker_tail = _probe[-24:]
                if (
                    (
                        ctx._completed_tool_count > bool(ctx._rejected_collection)
                        or not ctx._active_tool_specs
                    )
                    and ctx._round_prefix_decided
                    and (not ctx._round_text_stream_suppressed)
                    and delta_str
                ):
                    _margin = bridge._NATIVE_TEXT_STREAM_TAIL_MARGIN
                    if len(ctx._round_pending_text) > _margin:
                        _emit_len = len(ctx._round_pending_text) - _margin
                        _out = ctx._round_pending_text[:_emit_len]
                        ctx._round_pending_text = ctx._round_pending_text[_emit_len:]
                        ctx._round_text_streamed += _emit_len
                        yield ("text", _out, None)
            elif etype == "thinking_delta":
                if getattr(ctx, "_saved_choice", None) or projected_choice(ctx):
                    continue
                ctx.accumulated_reasoning += event.delta
                yield ("reasoning", event.delta, None)
            elif etype == "tool_call_delta":
                if (
                    getattr(ctx, "_saved_choice", None)
                    or projected_choice(ctx)
                    or getattr(ctx, "_form_projection", False)
                    or getattr(ctx, "_desktop_projection", False)
                ):
                    continue
                yield (
                    "tool-call-delta",
                    {
                        "index": event.index,
                        "id": event.call_id,
                        "name": event.name,
                        "argumentsDelta": event.arguments_delta,
                    },
                    None,
                )
            elif etype == "tool_use":
                if event.tool_call is not None:
                    ctx.round_tool_calls.append(event.tool_call)
                    if ctx._round_text_streamed > 0 and (not ctx._round_commentary_emitted):
                        ctx._round_commentary_emitted = True
                        ctx._last_public_checkpoint_at = bridge.time.monotonic()
                    if not ctx._round_commentary_emitted:
                        checkpoint = bridge._native_public_checkpoint(
                            "".join(ctx.round_text_chunks)
                        )
                        if checkpoint:
                            yield ("commentary", checkpoint, None)
                            ctx._round_commentary_emitted = True
                            ctx._last_public_checkpoint_at = bridge.time.monotonic()
            elif etype == "done":
                fin = getattr(event, "final", None)
                complete_proposal(ctx, fin)
                saved = getattr(ctx, "_saved_choice", None)
                if saved:
                    saved.finish(ctx.round_tool_calls, fin)
                if start := getattr(ctx, "_table_start", None):
                    start.finish(ctx.round_tool_calls, fin)
                if getattr(ctx, "_desktop_resume_digest", ""):
                    reported_calls = getattr(fin, "tool_calls", None)
                    ctx._desktop_resume_complete = getattr(fin, "finish_reason", "") in (
                        "stop",
                        "end_turn",
                        "tool_calls",
                        "tool_use",
                        "completed",
                    ) and (not reported_calls or reported_calls == ctx.round_tool_calls)
                if getattr(ctx, "_form_projection", False):
                    from ._form_answer import complete_selection

                    ctx._form_complete = complete_selection(ctx.round_tool_calls, fin)
                if fin is not None:
                    if getattr(ctx, "_selection_only", False) and getattr(
                        fin, "finish_reason", None
                    ) in (
                        "length",
                        "max_tokens",
                        "max_output_tokens",
                    ):
                        # A complete-looking tool call followed by a clipped
                        # second call is not an executable selection.
                        ctx._round_timed_out = True
                    response_model = str(getattr(fin, "model", "") or "").strip()
                    if response_model and response_model != ctx.effective_model:
                        if ctx._turn_orchestrator is None:
                            ctx.effective_model = response_model
                        ctx._attempted_models.add(response_model)
                ctx._round_model_reservation_settled = True
                ctx._round_model_budget_exceeded = not ctx._settle_native_model_response(
                    ctx._round_model_reservation, fin
                )
                dispatch_after_model(
                    model=ctx.effective_model,
                    round_index=ctx.round_i,
                    text="".join(ctx.round_text_chunks),
                    tool_calls=list(ctx.round_tool_calls),
                    input_tokens=int(getattr(fin, "input_tokens", 0) or 0),
                    output_tokens=int(getattr(fin, "output_tokens", 0) or 0),
                    cache_read_tokens=int(getattr(fin, "cache_read_tokens", 0) or 0),
                    thread_id=str(getattr(ctx._session_obj, "thread_id", "") or ""),
                    session=ctx._session_obj,
                )
                break
    except Exception as exc:
        _rescue_is_unavailable, _rescue_fallback = bridge._rescue_policy_names()
        if (
            ctx._turn_orchestrator is not None
            and not ctx._round_stream_event_seen
            and ctx._turn_orchestrator.phase == "executing"
            and ctx._turn_orchestrator.config.two_tier_active
            and not ctx._turn_orchestrator.executor_fallback
            and _rescue_is_unavailable(exc)
        ):
            planner = ctx._turn_orchestrator.record_executor_provider_failure()
            bridge._logger.warning(
                "orchestrator executor model %s unavailable; falling back to planner %s",
                ctx.effective_model,
                planner,
            )
            ctx.effective_model = planner
            ctx._session_obj.metadata["_orchestrator_executor_model"] = planner
            ctx._pending_orchestrator_event = ctx._turn_orchestrator.fallback_event_payload(
                round_index=ctx.round_i
            )
            return _NativeLoopDirective.NEXT
        if (
            not ctx._round_stream_event_seen
            and ctx._provider_failovers < 2
            and _rescue_is_unavailable(exc)
        ):
            fallback_model = _rescue_fallback(ctx.effective_model, ctx._attempted_models)
            if fallback_model:
                bridge._logger.warning(
                    "agentic provider unavailable for %s; retrying with %s",
                    ctx.effective_model,
                    fallback_model,
                )
                ctx.effective_model = fallback_model
                ctx._attempted_models.add(fallback_model)
                ctx._provider_failovers += 1
                return _NativeLoopDirective.NEXT
        if not isinstance(exc, (ConnectionError, TimeoutError, OSError)):
            ctx._finalize_native_trajectory(success=False, disposition="failed")
            raise
        bridge._logger.warning("agentic round %d stream failed: %s", ctx.round_i, exc)
        return _NativeLoopDirective.EXHAUSTED
    finally:
        if not ctx._round_model_reservation_settled:
            ctx._round_model_reservation_settled = True
            ctx._settle_native_model_response(ctx._round_model_reservation, None)
    return _NativeLoopDirective.PROCEED


def _guard_model_budget(
    ctx: _NativeLoopContext,
) -> Generator[tuple[str, Any, Any], None, _NativeLoopDirective]:
    from runtime.sensing.gateway import _tool_bridge_loop as bridge

    if ctx._round_model_budget_exceeded:
        budget_attempts = ctx.round_tool_calls
        if not budget_attempts:
            budget_attempts = [
                bridge.ToolCall(
                    id=f"native-model-budget-{ctx.round_i}",
                    name="native_model_response",
                    input={"round": ctx.round_i + 1},
                )
            ]
        ctx._record_unexecuted_native_attempts(budget_attempts, failure_type="budget_exceeded")
        ctx._tool_error_count += len(budget_attempts)
        ctx._finalize_native_trajectory(success=False, disposition="failed")
        yield (
            "error",
            {
                "kind": "budget_exceeded",
                "message": "model response actual cost exceeded the native turn budget; returned tool calls were not executed",
            },
            None,
        )
        return _NativeLoopDirective.TERMINAL
    return _NativeLoopDirective.PROCEED


def _recover_model_round(
    ctx: _NativeLoopContext,
) -> Generator[tuple[str, Any, Any], None, _NativeLoopDirective]:
    from runtime.sensing.gateway import _tool_bridge_loop as bridge

    if voting(ctx):
        from ._collection_choice import accept_choice
        from ._tool_bridge_loop_results import stop_automation

        accepted = accept_choice(ctx)
        ctx.round_text_chunks.clear()
        ctx.round_tool_calls.clear()
        ctx.round_text = ""
        if ctx._round_redirected or ctx._automation_steered:
            ctx._collection_choice = None
            ctx._append_pending_steering()
            return _NativeLoopDirective.NEXT
        if accepted:
            if (
                getattr(ctx, "_realtime_public_narrative", False)
                and ctx._collection_choice is not None
            ):
                from ._collection_choice import selection_notice

                # Announce the completed classification, never its raw text,
                # reasoning or fields. Actual dispatch still has to pass the
                # separate schema, permission, hook and argument checks.
                note = selection_notice(ctx._collection_choice.tool, ctx.intent.normalized_goal)
                if note:
                    ctx._last_public_checkpoint_at = bridge.time.monotonic()
                    yield ("collection_selection", note, None)
            return _NativeLoopDirective.NEXT
        return (yield from stop_automation(ctx, "unverified", "selection_unverified"))
    ctx.round_text = "".join(ctx.round_text_chunks)
    if (projection := projected_choice(ctx)) is not None:
        # A clipped response, a refusal or an XML imitation is never an
        # invitation to try the same decision again with more authority.
        ctx.round_text_chunks.clear()
        ctx.round_text = ""
        if not valid_proposal(ctx, projection):
            from ._tool_bridge_loop_results import stop_automation

            ctx.round_tool_calls.clear()
            return (yield from stop_automation(ctx, "unverified", "selection_unverified"))
    if start := getattr(ctx, "_table_start", None):
        from ._tool_bridge_loop_results import stop_automation

        ctx.round_text_chunks.clear()
        ctx.round_text = ""
        if not start.bind(ctx):
            ctx.round_tool_calls.clear()
            return (yield from stop_automation(ctx, "unverified", "selection_unverified"))
        return _NativeLoopDirective.PROCEED
    if getattr(ctx, "_saved_choice", None):
        from ._collection_resume import bind_saved
        from ._tool_bridge_loop_results import stop_automation

        ctx.round_text_chunks.clear()
        ctx.round_text = ""
        if not bind_saved(ctx):
            ctx.round_tool_calls.clear()
            return (yield from stop_automation(ctx, "unverified", "selection_unverified"))
        return _NativeLoopDirective.PROCEED
    if getattr(ctx, "_form_projection", False):
        from ._form_answer import bind_form
        from ._tool_bridge_loop_results import stop_automation

        ctx.round_text_chunks.clear()
        ctx.round_text = ""
        if not bind_form(ctx):
            ctx.round_tool_calls.clear()
            return (yield from stop_automation(ctx, "needs_user_takeover", "form_request_mismatch"))
        return _NativeLoopDirective.PROCEED
    if getattr(ctx, "_selection_only", False):
        if ctx._round_redirected or ctx._automation_steered:
            ctx.round_text = ""
        elif (
            ctx._round_timed_out
            or (
                bool(getattr(ctx, "_desktop_resume_digest", ""))
                and not ctx._desktop_resume_complete
            )
            or (
                ctx._desktop_projection
                and len(ctx.round_tool_calls) == 1
                and getattr(ctx.round_tool_calls[0], "arguments_error", None)
                and any(s.name == ctx.round_tool_calls[0].name for s in ctx._active_tool_specs)
            )
        ):
            # Discard a clipped round in full. A malformed desktop call
            # must not bind a user's files to an empty placeholder.
            # Research arguments have their own rejection/repair protocol.
            ctx.round_tool_calls = []
        elif not ctx.round_tool_calls and not getattr(ctx, "_desktop_resume_digest", ""):
            ctx.round_tool_calls = bridge._recover_named_xml_tool_calls(
                ctx.round_text, allowed_names={spec.name for spec in ctx._active_tool_specs}
            )
        if (
            ctx._desktop_projection
            and not (ctx._round_redirected or ctx._automation_steered)
            and len(ctx.round_tool_calls) > 1
        ):
            from ._desktop_answer import repeated_desktop_choice

            if repeated_desktop_choice(ctx.round_tool_calls, ctx._active_tool_specs):
                ctx.round_tool_calls = []
        if not ctx.round_tool_calls and not (ctx._round_redirected or ctx._automation_steered):
            # No tool ran. One bounded reselection is safe, a tool-free
            # synthesis from an unverified draft is not. Do not retain that
            # draft as context or advance an existing checkpoint.
            ctx.round_text = ""
            ctx.round_text_chunks.clear()
            if not ctx._selection_retry and ctx.round_i + 1 < ctx.max_tool_rounds:
                ctx._selection_retry = True
                return _NativeLoopDirective.NEXT
            from ._tool_bridge_loop_results import stop_automation

            return (yield from stop_automation(ctx, "unverified", "selection_unverified"))
        ctx.round_text = ""
    if ctx._round_redirected and (not ctx.round_tool_calls):
        if ctx.round_text.strip():
            ctx.messages.append(bridge.Message(role="assistant", content=ctx.round_text))
        ctx._append_pending_steering()
        return _NativeLoopDirective.NEXT
    if ctx._round_timed_out and (not ctx.round_tool_calls):
        ctx._model_timeout_recoveries += 1
        if ctx._model_timeout_recoveries >= 2:
            stall_message = "模型连续两次未能在单轮时限内给出可用的下一步或最终答案。已经完成的工具结果仍保留在过程记录中，但这次无法可靠完成汇总；可以点击继续，从现有进度重新收敛。"
            ctx._finalize_native_trajectory(success=False, disposition="failed")
            yield ("error", {"kind": "model_stall", "message": stall_message}, None)
            return _NativeLoopDirective.TERMINAL
        partial_round_text = ctx.round_text.strip()
        if partial_round_text:
            ctx.messages.append(bridge.Message(role="assistant", content=partial_round_text))
        if ctx._completed_tool_count > 0 and ctx._stall_failovers < 1:
            _, _rescue_fallback = bridge._rescue_policy_names()
            fallback_model = _rescue_fallback(ctx.effective_model, ctx._attempted_models)
            if fallback_model:
                bridge._logger.warning(
                    "agentic model %s stayed silent after evidence; switching final synthesis to %s",
                    ctx.effective_model,
                    fallback_model,
                )
                ctx.effective_model = fallback_model
                ctx._attempted_models.add(fallback_model)
                ctx._stall_failovers += 1
                ctx._model_timeout_recoveries = 0
        recovery_update = "这一轮响应超过单轮时限；已保留前面的有效结果，现在会减少额外操作，直接收拢阶段结论或最终答案。"
        yield ("commentary_runtime", recovery_update, None)
        ctx.messages.append(
            bridge.Message(
                role="user",
                content="[SYSTEM CHECK - model round timeout]\nThe previous native-tool model stream exceeded its wall-clock deadline without a usable tool call or final answer. Preserve every completed tool result. Do not call more tools and do not deliberate at length. Return one complete final answer for the user, incorporating any partial assistant draft immediately above without assuming the user has seen it and without merely continuing mid-sentence. Use only the evidence already present; if evidence is insufficient, name the exact gap truthfully.",
            )
        )
        ctx._force_convergence_next = True
        return _NativeLoopDirective.NEXT
    if ctx.round_tool_calls:
        ctx._model_timeout_recoveries = 0
    if not ctx.round_tool_calls and (not ctx._round_convergence_mode):
        ctx.round_tool_calls = bridge._recover_named_xml_tool_calls(
            ctx.round_text, allowed_names={spec.name for spec in ctx._active_tool_specs}
        )
    if any(
        call.name == "browser_verified_task"
        and isinstance(call.input, dict)
        and isinstance(call.input.get("form"), dict)
        and call.input["form"].get("order") == "adaptive"
        for call in ctx.round_tool_calls
    ):
        # An ordinary model turn cannot invent a linked form, even if its
        # fields are plausible or an earlier round mentioned similar data.
        from ._tool_bridge_loop_results import stop_automation

        ctx.round_tool_calls.clear()
        return (yield from stop_automation(ctx, "needs_user_takeover", "form_request_mismatch"))
    choice = getattr(ctx, "_collection_choice", None)
    if (
        choice
        and choice.selected
        and (
            ctx._automation_steered
            or len(ctx.round_tool_calls) != 1
            or ctx.round_tool_calls[0].name != choice.tool
        )
    ):
        from ._tool_bridge_loop_results import stop_automation

        ctx.round_tool_calls.clear()
        return (yield from stop_automation(ctx, "unverified", "selection_unverified"))
    if choice and choice.recommendation_digest:
        from ._research_answer import bind_recommendation
        from ._tool_bridge_loop_results import stop_automation

        bound_read = (
            bind_recommendation(
                ctx.round_tool_calls[0],
                ctx.tool_specs,
                ctx.intent.normalized_goal,
                choice.recommendation_digest,
            )
            if choice.selected and len(ctx.round_tool_calls) == 1 and not ctx._automation_steered
            else None
        )
        if bound_read is None:
            ctx.round_tool_calls.clear()
            return (yield from stop_automation(ctx, "unverified", "selection_unverified"))
        ctx.round_tool_calls[0] = bound_read
    elif ctx._desktop_projection and ctx.round_tool_calls:
        from ._desktop_answer import projected_desktop_batch, request_digest

        sealed = getattr(ctx, "_desktop_request_digest", "")
        ctx._desktop_blocked = (
            ctx._automation_steered
            or bool(sealed and request_digest(ctx.req) != sealed)
            or not projected_desktop_batch(
                ctx.round_tool_calls,
                ctx._active_tool_specs,
                ctx.intent.normalized_goal,
                ctx._intent_user_context,
                registry=getattr(getattr(ctx.stack, "executor", None), "registry", None),
                resume_digest=getattr(ctx, "_desktop_resume_digest", ""),
            )
        )
    elif (
        len(ctx.round_tool_calls) == 1
        and ctx.round_tool_calls[0].name in {"browser_research", "browser_office_report"}
        and not ctx._automation_steered
    ):
        from ._research_answer import (
            bind_collection_instruction,
            bind_current_pair,
            bind_saved_collection,
        )

        call = ctx.round_tool_calls[0]
        specs = ctx.evidence_tool_specs if ctx._completed_tool_count else ctx.tool_specs
        for spec in ctx._active_tool_specs:
            if spec.name != call.name:
                continue
            required = spec.input_schema.get("required", [])
            if "sources" in required and "url" not in spec.input_schema.get("properties", {}):
                ctx.round_tool_calls[0] = bind_current_pair(call, specs, ctx.intent.normalized_goal)
            elif "resume" in required and "goal" not in spec.input_schema.get("properties", {}):
                ctx.round_tool_calls[0] = bind_saved_collection(
                    call,
                    specs,
                    getattr(getattr(ctx.stack, "executor", None), "registry", None),
                )
            ctx.round_tool_calls[0] = bind_collection_instruction(
                ctx.round_tool_calls[0], specs, ctx.intent.normalized_goal
            )
            break
    return _NativeLoopDirective.PROCEED
