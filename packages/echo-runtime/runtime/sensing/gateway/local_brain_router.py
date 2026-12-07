"""Local-brain setup router · ``/api/local-brain/*``.

Backs the work-mode setup wizard: a single plain-language readiness checklist
the frontend renders so a non-technical user can wire their whole stack to run
locally. Read-only — it probes (Ollama / Storage / embedding backend / index)
and reports; it never installs or restarts anything.
"""

from __future__ import annotations

from typing import Any

try:
    from fastapi import APIRouter, HTTPException, Request

    FASTAPI_AVAILABLE = True
except ImportError:  # pragma: no cover
    FASTAPI_AVAILABLE = False
    APIRouter = None  # type: ignore[assignment, misc]
    HTTPException = None  # type: ignore[assignment, misc]
    Request = None  # type: ignore[assignment, misc]

from runtime.sensing._fastapi_guard import require_fastapi


def create_local_brain_router(
    *,
    identity_store: Any = None,
    require_auth: bool = False,
    jwt_secret: str | None = None,
    jwt_issuer: str | None = None,
    jwt_audience: str | None = None,
) -> Any:
    """Build + return the router. Call site:
    ``app.include_router(create_local_brain_router())``."""
    require_fastapi(__name__)

    router = APIRouter(tags=["local-brain"])

    def _auth(request: Request) -> str | None:
        if require_auth and identity_store is None:
            raise HTTPException(401, "auth required")
        from runtime.sensing.gateway.openai_gateway_router import _resolve_actor

        return _resolve_actor(
            request,
            identity_store,
            require_auth,
            jwt_secret=jwt_secret,
            jwt_issuer=jwt_issuer,
            jwt_audience=jwt_audience,
        )

    def _require_operator(request: Request) -> None:
        from runtime.safety.auth.principal import require_roles

        require_roles(
            request,
            identity_store,
            require_auth,
            ("admin", "operator"),
            jwt_secret=jwt_secret,
            jwt_issuer=jwt_issuer,
            jwt_audience=jwt_audience,
        )

    @router.get("/api/local-brain/status")
    def api_local_brain_status(request: Request) -> dict[str, Any]:
        _auth(request)  # AUTH-OK: actor-agnostic; credential-free local model readiness metadata
        """Return the plain-language readiness checklist (5 items + summary).
        Best-effort: any probe failure surfaces as that item being not-ok with
        a next step, never a 500."""
        from runtime.platform.plugins.knowledge_storage import managed_service
        from runtime.sensing.gateway.local_brain import local_brain_status

        plugin_disabled = False
        try:
            service = managed_service(request)
        except RuntimeError:
            plugin_disabled = True
            service = None

        def _probe_storage() -> dict[str, Any] | None:
            if plugin_disabled:
                return None
            if service is not None:
                if not service.running:
                    return None
                try:
                    manifest = service.request("GET", "/v1/manifest")
                    return manifest if isinstance(manifest, dict) else None
                except (RuntimeError, OSError, ValueError):
                    return None
            from runtime.execution.suckers.storage_skills import storage_manifest

            return storage_manifest()

        return local_brain_status(storage_probe=_probe_storage)

    @router.post("/api/local-brain/storage/start")
    def api_local_brain_storage_start(request: Request) -> dict[str, Any]:
        """Start/probe Storage and return its same-origin gateway path."""
        _require_operator(request)

        hub = getattr(request.app.state, "plugin_hub", None)
        if hub is not None:
            detail = hub.get_plugin_detail("knowledge_storage")
            if not detail or not detail.get("installed") or not detail.get("enabled"):
                raise HTTPException(409, "请先安装并启用知识库插件")
            # Stop/start also recovers an exited service; Hub's started flag alone
            # is not a liveness probe.
            hub.stop("knowledge_storage")
            hub.activate_plugin("knowledge_storage")
            return {"ok": True, "status": "started", "base_url": "/api/storage", "auth_token": None}

        from runtime.execution.suckers.storage_skills import storage_alive
        from runtime.sensing.gateway.storage_supervisor import maybe_start_storage

        status = maybe_start_storage(force=True)
        available = storage_alive(timeout=1.5)
        return {
            "ok": available,
            "status": status,
            "base_url": "/api/storage",
            # Storage credentials stay inside echo-ai.  Keep the field
            # for older clients while deliberately returning no secret.
            "auth_token": None,
        }

    return router
