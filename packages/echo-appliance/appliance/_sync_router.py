"""FastAPI router for Device Sync control-plane and upload endpoints."""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response
from starlette.concurrency import run_in_threadpool
from starlette.requests import ClientDisconnect

from appliance._sync_common import (
    SYNC_PROTOCOL_VERSION,
    SYNC_SCOPES,
    SYNC_VERSION_HEADER,
    SyncError,
    _AssetBody,
    _scope_action,
)
from appliance.approval import HighRiskApprovalService, consume_request_approval
from appliance.audit import ApplianceAudit, AuditIntegrityError
from appliance.files.manager import (
    DEFAULT_UPLOAD_CHUNK_BYTES,
    InsufficientStorage,
    PathEscape,
    ShareQuotaExceeded,
    UploadHashMismatch,
    UploadSessionLimit,
    UploadTooLarge,
)
from appliance.security import ApplianceAuthenticator, resolve_authenticator

if TYPE_CHECKING:
    from appliance.sync import DeviceSyncService


def create_device_sync_router(
    service: DeviceSyncService,
    *,
    jwt_secret: str | None = None,
    approval: HighRiskApprovalService,
    audit: ApplianceAudit,
    authenticator: ApplianceAuthenticator | None = None,
) -> APIRouter:
    router = APIRouter(tags=["appliance", "device-sync"])
    # Sync grants are device control plane: operator-only like device-link,
    # so a family account that knows the review password cannot change them.
    require_operator = resolve_authenticator(
        jwt_secret=jwt_secret, authenticator=authenticator
    ).operator_dependency()

    def _audit(actor: str, action: str, target: str, outcome: str) -> None:
        try:
            audit.record(actor=actor, action=action, target=target, outcome=outcome)
        except (OSError, AuditIntegrityError) as exc:
            raise HTTPException(status_code=503, detail="appliance audit unavailable") from exc

    def _device_actor(request: Request, response: Response) -> str:
        device_id = request.headers.get("X-Echo-Device-ID", "")
        authorization = request.headers.get("Authorization", "")
        parts = authorization.split(" ", 1)
        if (
            len(parts) != 2
            or parts[0] != "EchoDevice"
            or not service.device_link.authenticate_device(device_id, parts[1])
        ):
            raise HTTPException(
                status_code=401,
                detail="valid managed device credential required",
                headers={"WWW-Authenticate": "EchoDevice"},
            )
        requested_version = request.headers.get(SYNC_VERSION_HEADER, "")
        if requested_version != str(SYNC_PROTOCOL_VERSION):
            raise HTTPException(
                status_code=426,
                detail={
                    "message": "unsupported Echo device sync protocol",
                    "supportedProtocolVersion": SYNC_PROTOCOL_VERSION,
                },
                headers={
                    SYNC_VERSION_HEADER: str(SYNC_PROTOCOL_VERSION),
                    "Upgrade": f"EchoDeviceSync/{SYNC_PROTOCOL_VERSION}",
                },
            )
        response.headers[SYNC_VERSION_HEADER] = str(SYNC_PROTOCOL_VERSION)
        request.state.appliance_actor = f"device:{device_id}"
        return device_id

    def _guard(callable_, *args, **kwargs):
        try:
            return callable_(*args, **kwargs)
        except SyncError as exc:
            raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc
        except PathEscape as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail="upload session not found") from exc
        except FileExistsError as exc:
            raise HTTPException(status_code=409, detail=f"file already exists: {exc}") from exc
        except UploadTooLarge as exc:
            raise HTTPException(status_code=413, detail=str(exc)) from exc
        except UploadHashMismatch as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        except UploadSessionLimit as exc:
            raise HTTPException(status_code=429, detail=str(exc)) from exc
        except ShareQuotaExceeded as exc:
            raise HTTPException(
                status_code=507, detail={"message": str(exc), **exc.report}
            ) from exc
        except InsufficientStorage as exc:
            raise HTTPException(status_code=507, detail=str(exc)) from exc
        except (NotADirectoryError, ValueError) as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @router.get("/api/appliance/sync")
    async def admin_status(_actor: str = Depends(require_operator)) -> dict[str, Any]:
        return await run_in_threadpool(service.admin_status)

    @router.post("/api/appliance/sync/devices/{device_id}/{scope}/{operation}")
    async def set_scope(
        device_id: str,
        scope: str,
        operation: str,
        request: Request,
        actor: str = Depends(require_operator),
    ) -> dict[str, Any]:
        if scope not in SYNC_SCOPES or operation not in {"enable", "disable"}:
            raise HTTPException(status_code=404, detail="sync setting not found")
        enabled = operation == "enable"
        action = _scope_action(scope, enabled)
        consume_request_approval(request, approval, actor=actor, action=action, target=device_id)
        _audit(actor, action, device_id, "attempted")
        try:
            result = await run_in_threadpool(
                _guard, service.set_scope, device_id, scope, enabled=enabled
            )
        except HTTPException:
            _audit(actor, action, device_id, "failed")
            raise
        _audit(actor, action, device_id, "succeeded")
        return result

    @router.get("/api/appliance/device-sync")
    async def device_status(device_id: str = Depends(_device_actor)) -> dict[str, Any]:
        return await run_in_threadpool(_guard, service.device_status, device_id)

    @router.get("/api/appliance/device-sync/changes")
    async def changes(
        cursor: int = 0,
        limit: int = 100,
        device_id: str = Depends(_device_actor),
    ) -> dict[str, Any]:
        return await run_in_threadpool(
            _guard, service.changes, device_id, cursor=cursor, limit=limit
        )

    @router.post("/api/appliance/device-sync/assets/preflight")
    async def preflight(
        body: _AssetBody,
        device_id: str = Depends(_device_actor),
    ) -> dict[str, Any]:
        actor = f"device:{device_id}"
        _audit(actor, "device-sync.asset.preflight", body.asset_id, "attempted")
        try:
            result = await run_in_threadpool(
                _guard,
                service.preflight,
                device_id,
                asset_id=body.asset_id,
                scope=body.scope,
                path=body.path,
                size=body.size,
                sha256=body.sha256,
                modified_at=body.modified_at,
            )
        except HTTPException:
            _audit(actor, "device-sync.asset.preflight", body.asset_id, "failed")
            raise
        _audit(actor, "device-sync.asset.preflight", body.asset_id, "succeeded")
        return result

    @router.get("/api/appliance/device-sync/upload-sessions/{session_id}")
    async def upload_status(
        session_id: str, device_id: str = Depends(_device_actor)
    ) -> dict[str, Any]:
        return await run_in_threadpool(_guard, service.upload_status, device_id, session_id)

    @router.put("/api/appliance/device-sync/upload-sessions/{session_id}/chunk")
    async def append_chunk(
        session_id: str,
        request: Request,
        offset: int = Header(alias="X-Echo-Upload-Offset", ge=0),
        device_id: str = Depends(_device_actor),
    ) -> dict[str, Any]:
        data = bytearray()
        try:
            async for chunk in request.stream():
                data.extend(chunk)
                if len(data) > DEFAULT_UPLOAD_CHUNK_BYTES:
                    raise HTTPException(status_code=413, detail="upload chunk is too large")
        except ClientDisconnect:
            raise HTTPException(status_code=499, detail="upload client disconnected") from None
        return await run_in_threadpool(
            _guard, service.append_chunk, device_id, session_id, offset, bytes(data)
        )

    @router.post("/api/appliance/device-sync/upload-sessions/{session_id}/complete")
    async def complete(session_id: str, device_id: str = Depends(_device_actor)) -> dict[str, Any]:
        actor = f"device:{device_id}"
        _audit(actor, "device-sync.asset.complete", session_id, "attempted")
        try:
            result = await run_in_threadpool(_guard, service.complete, device_id, session_id)
        except HTTPException:
            _audit(actor, "device-sync.asset.complete", session_id, "failed")
            raise
        _audit(actor, "device-sync.asset.complete", session_id, "succeeded")
        return result

    @router.delete("/api/appliance/device-sync/upload-sessions/{session_id}")
    async def cancel(session_id: str, device_id: str = Depends(_device_actor)) -> dict[str, Any]:
        actor = f"device:{device_id}"
        _audit(actor, "device-sync.asset.cancel", session_id, "attempted")
        try:
            result = await run_in_threadpool(_guard, service.cancel, device_id, session_id)
        except HTTPException:
            _audit(actor, "device-sync.asset.cancel", session_id, "failed")
            raise
        _audit(actor, "device-sync.asset.cancel", session_id, "succeeded")
        return result

    return router
