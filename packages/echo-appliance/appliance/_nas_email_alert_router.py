"""FastAPI router for NAS email alert delivery."""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from fastapi import APIRouter, Depends, HTTPException, Request

from appliance._nas_email_alert_state import (
    EMAIL_ALERT_CONFIGURE_ACTION,
    EMAIL_ALERT_TEST_ACTION,
    EmailApplyRequest,
    EmailDesiredState,
)
from appliance.approval import HighRiskApprovalService, consume_request_approval
from appliance.audit import ApplianceAudit, AuditIntegrityError
from appliance.nas_alert_delivery import NasAlertDeliveryError
from appliance.security import ApplianceAuthenticator, resolve_authenticator

if TYPE_CHECKING:
    from appliance.nas_email_alert_delivery import NasEmailAlertDeliveryService


def create_nas_email_alert_delivery_router(
    service: NasEmailAlertDeliveryService,
    *,
    approval: HighRiskApprovalService,
    audit: ApplianceAudit,
    jwt_secret: str | None = None,
    authenticator: ApplianceAuthenticator | None = None,
) -> APIRouter:
    auth = resolve_authenticator(jwt_secret=jwt_secret, authenticator=authenticator)
    require_operator = auth.operator_dependency()
    router = APIRouter(prefix="/api/appliance/notifications", tags=["appliance", "notifications"])

    def record(*, actor: str, action: str, target: str, outcome: str) -> None:
        try:
            audit.record(
                actor=actor,
                action=action,
                target=target,
                outcome=outcome,
                metadata={"channel": "email", "secretsRedacted": True},
            )
        except (OSError, AuditIntegrityError) as exc:
            raise HTTPException(503, "appliance audit integrity check failed") from exc

    @router.get("/email")
    def status(_actor: str = Depends(require_operator)) -> dict[str, Any]:
        return service.status()

    @router.post("/email/plan")
    def plan(
        body: EmailDesiredState,
        _actor: str = Depends(require_operator),
    ) -> dict[str, Any]:
        try:
            return service.plan(body)
        except NasAlertDeliveryError as exc:
            raise HTTPException(exc.status_code, exc.detail) from exc

    @router.post("/email/apply")
    def apply(
        body: EmailApplyRequest,
        request: Request,
        actor: str = Depends(require_operator),
    ) -> dict[str, Any]:
        plan_id = body.plan_id
        consume_request_approval(
            request,
            approval,
            actor=actor,
            action=EMAIL_ALERT_CONFIGURE_ACTION,
            target=plan_id,
        )
        record(
            actor=actor,
            action=EMAIL_ALERT_CONFIGURE_ACTION,
            target=plan_id,
            outcome="attempted",
        )
        try:
            result = service.apply(plan_id)
        except NasAlertDeliveryError as exc:
            record(
                actor=actor,
                action=EMAIL_ALERT_CONFIGURE_ACTION,
                target=plan_id,
                outcome="failed",
            )
            raise HTTPException(exc.status_code, exc.detail) from exc
        record(
            actor=actor,
            action=EMAIL_ALERT_CONFIGURE_ACTION,
            target=plan_id,
            outcome="succeeded",
        )
        return result

    @router.post("/email/test")
    def send_test(
        request: Request,
        actor: str = Depends(require_operator),
    ) -> dict[str, Any]:
        target = service.status()["revision"]
        consume_request_approval(
            request,
            approval,
            actor=actor,
            action=EMAIL_ALERT_TEST_ACTION,
            target=target,
        )
        record(
            actor=actor,
            action=EMAIL_ALERT_TEST_ACTION,
            target=target,
            outcome="attempted",
        )
        try:
            result = service.send_test()
        except NasAlertDeliveryError as exc:
            record(
                actor=actor,
                action=EMAIL_ALERT_TEST_ACTION,
                target=target,
                outcome="failed",
            )
            raise HTTPException(exc.status_code, exc.detail) from exc
        record(
            actor=actor,
            action=EMAIL_ALERT_TEST_ACTION,
            target=target,
            outcome="succeeded",
        )
        return result

    return router
