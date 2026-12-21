"""Authenticated FastAPI router for Echo OS containerized Debian (.deb) apps."""

from __future__ import annotations

import base64
import binascii
import re
from typing import Any
from urllib.parse import unquote

from fastapi import APIRouter, Depends, HTTPException, Request
from starlette.concurrency import run_in_threadpool

from appliance.audit import ApplianceAudit, AuditIntegrityError
from appliance.deb_subsystem.inspector import (
    MAX_DEB_PACKAGE_BYTES,
    DebInspectionError,
)
from appliance.deb_subsystem.service import (
    DebSubsystemError,
    DebSubsystemService,
    DebSubsystemUnavailable,
)
from appliance.security import ApplianceAuthenticator, resolve_authenticator

_PACKAGE_ID_RE = re.compile(r"^[a-z0-9][a-z0-9+.-]{0,127}$")


async def _read_deb_upload(request: Request) -> tuple[bytes, str, bool]:
    """Read either a raw binary .deb stream or a bounded JSON base64 payload."""
    content_type = (request.headers.get("content-type") or "").lower()
    header_filename = unquote((request.headers.get("x-filename") or "").strip())[:256]
    allow_incompatible = (
        request.headers.get("x-allow-incompatible-arch") or ""
    ).strip().lower() == "true"

    if "application/json" in content_type:
        body = await request.json()
        if not isinstance(body, dict):
            raise HTTPException(status_code=400, detail="请求体必须为 JSON 对象")
        raw_b64 = str(body.get("content_base64") or "").strip()
        if not raw_b64:
            raise HTTPException(status_code=400, detail="缺少 content_base64 字段")
        max_b64_chars = ((MAX_DEB_PACKAGE_BYTES + 2) // 3) * 4 + 1024
        if len(raw_b64) > max_b64_chars:
            raise HTTPException(status_code=413, detail="Debian (.deb) 文件超过 256 MiB 上限")
        try:
            raw = base64.b64decode(raw_b64, validate=True)
        except (binascii.Error, ValueError) as exc:
            raise HTTPException(status_code=400, detail="content_base64 编码无效") from exc
        filename = str(body.get("filename") or header_filename).strip()[:256]
        allow_incompatible = bool(body.get("allow_incompatible_arch")) or allow_incompatible
        return raw, filename, allow_incompatible

    chunks: list[bytes] = []
    total = 0
    async for chunk in request.stream():
        if not chunk:
            continue
        total += len(chunk)
        if total > MAX_DEB_PACKAGE_BYTES:
            raise HTTPException(
                status_code=413,
                detail=f"Debian (.deb) 文件超过最大限制 ({MAX_DEB_PACKAGE_BYTES // (1024 * 1024)} MiB)",
            )
        chunks.append(chunk)
    return b"".join(chunks), header_filename, allow_incompatible


def create_deb_subsystem_router(
    service: DebSubsystemService,
    *,
    jwt_secret: str | None = None,
    audit: ApplianceAudit | None = None,
    authenticator: ApplianceAuthenticator | None = None,
) -> APIRouter:
    auth = resolve_authenticator(jwt_secret=jwt_secret, authenticator=authenticator)
    require_auth = auth.dependency()
    require_operator = auth.operator_dependency()
    router = APIRouter(
        prefix="/api/appliance/deb-apps",
        tags=["appliance", "deb-apps"],
        dependencies=[Depends(require_auth)],
    )

    def _record_audit(
        *,
        actor: str,
        action: str,
        target: str,
        outcome: str,
        metadata: dict[str, Any] | None = None,
    ) -> None:
        if audit is None:
            return
        try:
            audit.record(
                actor=actor,
                action=action,
                target=target,
                outcome=outcome,
                metadata=metadata or {},
            )
        except (OSError, AuditIntegrityError) as exc:
            raise HTTPException(status_code=503, detail="审计日志服务暂不可用") from exc

    @router.get("/status")
    async def subsystem_status() -> dict[str, Any]:
        try:
            return await run_in_threadpool(service.status)
        except DebSubsystemError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc

    @router.get("")
    async def list_installed_deb_apps() -> dict[str, Any]:
        try:
            apps = await run_in_threadpool(service.list_apps)
        except DebSubsystemError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc
        return {"apps": apps, "total": len(apps)}

    @router.post("/inspect")
    async def inspect_deb_upload(request: Request) -> dict[str, Any]:
        raw, filename, _ = await _read_deb_upload(request)
        try:
            metadata = await run_in_threadpool(service.inspect_bytes, raw, filename=filename)
        except DebInspectionError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        return {"ok": True, "metadata": metadata.to_dict()}

    @router.post("/install")
    async def install_deb_upload(
        request: Request,
        actor: str = Depends(require_operator),
    ) -> dict[str, Any]:
        raw, filename, allow_incompatible = await _read_deb_upload(request)
        try:
            installed = await run_in_threadpool(
                service.install_bytes,
                raw,
                filename=filename,
                allow_incompatible_arch=allow_incompatible,
            )
        except DebInspectionError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except DebSubsystemUnavailable as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc
        except DebSubsystemError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

        _record_audit(
            actor=actor,
            action="deb_subsystem.install",
            target=str(installed["package"]),
            outcome="succeeded",
            metadata={
                "version": installed["version"],
                "architecture": installed["architecture"],
                "sha256": installed["sha256"],
                "installMode": installed["installMode"],
            },
        )
        return {"ok": True, "app": installed}

    @router.post("/{package}/launch")
    async def launch_deb_app(
        package: str,
        actor: str = Depends(require_operator),
    ) -> dict[str, Any]:
        if _PACKAGE_ID_RE.fullmatch(package) is None:
            raise HTTPException(status_code=422, detail="非法的 Debian 包名")
        try:
            result = await run_in_threadpool(service.launch, package)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail="未找到对应的已装 Debian 容器应用") from exc
        except DebSubsystemUnavailable as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc
        except (DebInspectionError, DebSubsystemError) as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

        _record_audit(
            actor=actor,
            action="deb_subsystem.launch",
            target=package,
            outcome="succeeded",
        )
        return {"ok": True, **result}

    @router.delete("/{package}")
    async def uninstall_deb_app(
        package: str,
        actor: str = Depends(require_operator),
    ) -> dict[str, Any]:
        if _PACKAGE_ID_RE.fullmatch(package) is None:
            raise HTTPException(status_code=422, detail="非法的 Debian 包名")
        try:
            result = await run_in_threadpool(service.uninstall, package)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail="未找到对应的已装 Debian 容器应用") from exc
        except DebSubsystemUnavailable as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc
        except (DebInspectionError, DebSubsystemError) as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

        _record_audit(
            actor=actor,
            action="deb_subsystem.uninstall",
            target=package,
            outcome="succeeded",
        )
        return {"ok": True, **result}

    return router
