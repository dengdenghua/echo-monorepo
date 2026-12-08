"""Broker transport dispatch and approval/audit helpers for native storage routes."""

from __future__ import annotations

import os
from collections.abc import Awaitable, Callable
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from starlette.concurrency import run_in_threadpool


def _read_native_storage(
    read_fn: Any,
    desired: dict[str, Any],
) -> Any:
    """Read root-owned native storage state through the broker when configured."""
    socket_path = os.environ.get("ECHO_NATIVE_STORAGE_BROKER_SOCKET", "").strip()
    if not socket_path:
        return read_fn(desired["shareUuid"]) if desired else read_fn()
    from appliance.native_storage_broker import (
        NativeStorageBrokerClient,
        operation_for_callable,
    )

    return NativeStorageBrokerClient(socket_path).read(operation_for_callable(read_fn), desired)


def _plan_native_write(
    plan_fn: Any,
    desired: dict[str, Any],
) -> dict[str, Any]:
    """Calculate a write plan in the same authority domain as its apply."""
    socket_path = os.environ.get("ECHO_NATIVE_STORAGE_BROKER_SOCKET", "").strip()
    if not socket_path:
        return plan_fn(desired)
    from appliance.native_storage_broker import (
        NativeStorageBrokerClient,
        operation_for_callable,
    )

    return NativeStorageBrokerClient(socket_path).plan(operation_for_callable(plan_fn), desired)


def _apply_native_write(
    apply_fn: Any,
    desired: dict[str, Any],
    plan_id: str,
) -> dict[str, Any]:
    """Execute locally, or cross the native image's narrow root boundary."""
    socket_path = os.environ.get("ECHO_NATIVE_STORAGE_BROKER_SOCKET", "").strip()
    if not socket_path:
        return apply_fn(desired, plan_id)
    from appliance.native_storage_broker import (
        NativeStorageBrokerClient,
        operation_for_callable,
    )

    return NativeStorageBrokerClient(socket_path).call(
        operation_for_callable(apply_fn), desired, plan_id
    )


async def exec_plan(
    call_fn: Callable[[], Awaitable[dict[str, Any]]],
    unavailable_detail: str = "原生存储面暂不可用",
) -> dict[str, Any]:
    """Run a plan call and map validation/host errors to FastAPI HTTP responses."""
    try:
        return await call_fn()
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except OSError as exc:
        raise HTTPException(status_code=503, detail=unavailable_detail) from exc


class WriteAuditHelper:
    """Shared stale-plan, approval, and tamper-evident audit envelope for write routes."""

    def __init__(
        self,
        *,
        auth_required: bool,
        approval: Any | None,
        audit: Any | None,
    ) -> None:
        self._auth_required = auth_required
        self._approval = approval
        self._audit = audit

    def consume_approval(self, request: Request, *, actor: str, action: str, target: str) -> None:
        from appliance.approval import consume_request_approval

        if self._approval is None:
            if self._auth_required:
                raise HTTPException(status_code=503, detail="high-risk approval unavailable")
            return
        consume_request_approval(request, self._approval, actor=actor, action=action, target=target)

    def record(
        self,
        request: Request,
        *,
        actor: str,
        action: str,
        target: str,
        outcome: str,
        metadata: dict[str, Any],
    ) -> None:
        from appliance.approval import request_intent_id
        from appliance.audit import AuditIntegrityError

        if self._audit is None:
            if self._auth_required:
                raise HTTPException(status_code=503, detail="appliance audit unavailable")
            return
        details = dict(metadata)
        intent_id = request_intent_id(request)
        if intent_id:
            details["intentId"] = intent_id
        try:
            self._audit.record(
                actor=actor, action=action, target=target, outcome=outcome, metadata=details
            )
        except (OSError, AuditIntegrityError) as exc:
            raise HTTPException(status_code=503, detail="appliance audit unavailable") from exc

    async def apply(
        self,
        request: Request,
        *,
        actor: str,
        action: str | Callable[[dict[str, Any]], str],
        plan_fn: Any,
        apply_fn: Any,
        desired: dict[str, Any],
        plan_id: str,
        metadata: dict[str, Any] | None = None,
        stale_detail: str | None = None,
    ) -> dict[str, Any]:
        """Shared stall/approval/audit envelope for every native write slice."""
        try:
            current_plan = await run_in_threadpool(_plan_native_write, plan_fn, desired)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        except OSError as exc:
            raise HTTPException(status_code=503, detail="原生存储面暂不可用") from exc
        resolved_action = action(current_plan) if callable(action) else action
        if current_plan.get("planId") != plan_id:
            raise HTTPException(
                status_code=409,
                detail=stale_detail or f"{resolved_action} plan is stale; preview again",
            )
        if current_plan.get("operation") in ("none",):
            try:
                return await run_in_threadpool(_apply_native_write, apply_fn, desired, plan_id)
            except ValueError as exc:
                raise HTTPException(status_code=409, detail=str(exc)) from exc
            except OSError as exc:
                raise HTTPException(status_code=503, detail="原生存储面暂不可用") from exc
        self.consume_approval(request, actor=actor, action=resolved_action, target=plan_id)
        audit_metadata = {
            "operation": current_plan.get("operation"),
            "source": "native",
            **(metadata or {}),
        }
        self.record(
            request,
            action=resolved_action,
            actor=actor,
            target=plan_id,
            outcome="attempted",
            metadata=audit_metadata,
        )
        try:
            result = await run_in_threadpool(_apply_native_write, apply_fn, desired, plan_id)
        except ValueError as exc:
            self.record(
                request,
                action=resolved_action,
                actor=actor,
                target=plan_id,
                outcome="failed",
                metadata={**audit_metadata, "errorType": type(exc).__name__},
            )
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        except OSError as exc:
            self.record(
                request,
                action=resolved_action,
                actor=actor,
                target=plan_id,
                outcome="failed",
                metadata={**audit_metadata, "errorType": type(exc).__name__},
            )
            raise HTTPException(status_code=503, detail="原生存储面暂不可用") from exc
        self.record(
            request,
            action=resolved_action,
            actor=actor,
            target=plan_id,
            outcome="succeeded",
            metadata=audit_metadata,
        )
        return result


def register_write_slice(
    router: APIRouter,
    *,
    require_operator: Any,
    writes: WriteAuditHelper,
    path: str,
    desired_model: Any,
    apply_model: Any,
    action: str | Callable[[dict[str, Any]], str],
    plan_call: Callable[[dict[str, Any]], Awaitable[dict[str, Any]]],
    plan_fn: Any,
    apply_fn: Any,
    unavailable_detail: str = "原生存储面暂不可用",
    metadata_fn: Callable[[Any], dict[str, Any]] | None = None,
    serialize_fn: Callable[[Any], dict[str, Any]] | None = None,
    stale_detail: str | None = None,
) -> None:
    """Register paired ``/plan`` and ``/apply`` POST routes for one write slice."""
    to_desired = serialize_fn or (lambda item: item.model_dump(by_alias=True))

    async def plan_endpoint(body: Any) -> dict[str, Any]:
        return await exec_plan(lambda: plan_call(to_desired(body)), unavailable_detail)

    plan_endpoint.__annotations__ = {"body": desired_model, "return": dict[str, Any]}
    router.post(f"{path}/plan")(plan_endpoint)

    async def apply_endpoint(
        body: Any,
        request: Request,
        actor: str = Depends(require_operator),
    ) -> dict[str, Any]:
        try:
            desired = to_desired(body.desired)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        metadata = metadata_fn(body.desired) if metadata_fn is not None else None
        return await writes.apply(
            request,
            actor=actor,
            action=action,
            plan_fn=plan_fn,
            apply_fn=apply_fn,
            desired=desired,
            plan_id=body.plan_id,
            metadata=metadata,
            stale_detail=stale_detail,
        )

    apply_endpoint.__annotations__ = {
        "body": apply_model,
        "request": Request,
        "actor": str,
        "return": dict[str, Any],
    }
    router.post(f"{path}/apply")(apply_endpoint)
