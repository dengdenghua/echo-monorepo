from __future__ import annotations

from collections.abc import Callable, Mapping
from functools import partial
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request

from runtime.platform.plugins._archive_safety import decode_base64_archive
from runtime.platform.plugins.codex_discovery import (  # re-exported
    discover_codex_capabilities,
    discover_codex_plugin_dirs,
    discover_codex_plugins,
    public_plugin_asset_paths,
)
from runtime.platform.plugins.plugin_lifecycle import (
    install_local_plugin,
    install_plugin_archive,
    plugin_lifecycle_history,
    rollback_plugin_transaction,
)
from runtime.platform.plugins.plugin_registry import (
    discover_plugin_registry_updates,
    install_registry_plugin,
)
from runtime.platform.plugins.publisher_provenance import (
    resolve_publisher_trust_store_path,
)
from runtime.platform.plugins.publisher_trust import (
    inspect_publisher_trust_store,
    revoke_publisher_key,
    rotate_publisher_key,
)
from runtime.platform.process.paths import app_paths
from runtime.safety.evolution.certifications.plugin_migration_readiness import (
    compute_plugin_migration_readiness,
)
from runtime.safety.evolution.governance_audit import append_governance_audit_event
from runtime.safety.evolution.policy_review_rules import (
    build_plugin_permission_rule_drafts,
    install_policy_review_rule_draft,
    verify_policy_review_rule_draft,
)
from runtime.sensing.gateway._plugins_discovery_helpers import (
    plugin_runtime_profile as _plugin_runtime_profile,
)
from runtime.sensing.gateway._plugins_discovery_helpers import (
    read_plugin_json as _read_json,
)
from runtime.sensing.gateway._plugins_discovery_helpers import (
    register_plugin_runtime_routes,
)


def is_public_plugin_asset_request(
    method: str,
    path: str,
    *,
    plugin_dirs: Mapping[str, Path] | Callable[[], Mapping[str, Path]],
) -> bool:
    """Return whether ``path`` is a public asset of a discovered plugin.

    ``plugin_dirs`` maps plugin id to directory. A callable is invoked only for
    asset-shaped GET/HEAD paths, so every other request skips plugin discovery.
    """

    if method.upper() not in {"GET", "HEAD"}:
        return False
    parts = path.split("/", 5)
    if not (
        len(parts) == 6
        and parts[0] == ""
        and parts[1] == "api"
        and parts[2] == "plugins"
        and bool(parts[3])
        and parts[4] == "assets"
        and bool(parts[5])
    ):
        return False
    plugin_id, asset_path = parts[3], parts[5]
    requested = Path(asset_path)
    if requested.is_absolute() or ".." in requested.parts:
        return False
    located = (plugin_dirs() if callable(plugin_dirs) else plugin_dirs).get(plugin_id)
    if located is None:
        return False
    plugin_dir = located.resolve()
    manifest = _read_json(plugin_dir / ".codex-plugin" / "plugin.json") or {}
    return requested.as_posix() in public_plugin_asset_paths(plugin_dir, manifest)


def _register_plugin_archive_import(
    router: APIRouter,
    *,
    admin_dep: Any,
    writable_plugin_root: Callable[[], Path],
    publisher_trust_store_path: str | Path | None,
    promotion_audit_path: str | Path | None,
    actor_from_request: Callable[[Request], str],
) -> None:
    @router.post(
        "/api/plugins/lifecycle/import-archive",
        dependencies=[Depends(admin_dep)],
    )
    def _plugin_lifecycle_import_archive(
        request: Request,
        payload: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        body = payload or {}
        if not isinstance(body, dict):
            raise HTTPException(400, "request body must be a JSON object")
        try:
            archive_bytes = decode_base64_archive(str(body.get("content_base64") or ""))
            result = install_plugin_archive(
                archive_bytes,
                filename=str(body.get("filename") or ""),
                plugin_root=writable_plugin_root(),
                publisher_trust_store_path=publisher_trust_store_path,
                confirm_install=body.get("confirm_install") is True,
                allow_downgrade=body.get("allow_downgrade") is True,
            )
        except (OSError, ValueError) as exc:
            raise HTTPException(400, str(exc)) from None
        append_governance_audit_event(
            event_type="plugin_lifecycle_import_archive",
            target=str(result["plugin_id"]),
            status=str(result["status"]),
            artifact=result,
            decision_context={
                "schema": "echo.plugin_lifecycle_import_archive_context.v1",
                "actor": actor_from_request(request),
                "source": "plugins_router",
            },
            audit_path=promotion_audit_path or app_paths().promotion_audit_path,
        )
        return result


def _register_plugin_diagnostics(router: APIRouter, _discover: Any) -> None:
    @router.get("/api/plugins/smoke-summary")
    def _plugin_smoke_summary() -> dict[str, Any]:
        plugins = _discover()
        migration_readiness = compute_plugin_migration_readiness(plugins=plugins)
        failed: list[dict[str, Any]] = []
        review_required: list[dict[str, Any]] = []
        warnings: list[dict[str, Any]] = []
        publisher_provenance: list[dict[str, Any]] = []
        permission_resolutions: list[dict[str, Any]] = []
        permission_rule_drafts = build_plugin_permission_rule_drafts(
            plugins=plugins,
            limit=500,
        )
        surface_totals = {
            "capabilities": 0,
            "skills": 0,
            "apps": 0,
            "mcp": 0,
            "commands": 0,
        }
        for plugin in plugins:
            smoke = plugin.get("smoke")
            if not isinstance(smoke, dict):
                failed.append(
                    {
                        "plugin_id": plugin.get("id"),
                        "plugin_name": plugin.get("name"),
                        "issues": ["plugin smoke metadata missing"],
                    }
                )
                continue
            raw_surfaces = smoke.get("surfaces")
            surfaces = raw_surfaces if isinstance(raw_surfaces, dict) else {}
            for surface in surface_totals:
                if surfaces.get(surface):
                    surface_totals[surface] += 1
            raw_trust = smoke.get("trust")
            trust = raw_trust if isinstance(raw_trust, dict) else {}
            provenance = (
                smoke.get("publisher_provenance")
                if isinstance(smoke.get("publisher_provenance"), dict)
                else {}
            )
            if provenance:
                publisher_provenance.append(
                    {
                        "plugin_id": plugin.get("id"),
                        "plugin_name": plugin.get("name"),
                        **provenance,
                    }
                )
            permission_resolution = (
                smoke.get("permission_resolution")
                if isinstance(smoke.get("permission_resolution"), dict)
                else {}
            )
            if permission_resolution:
                permission_resolutions.append(
                    {
                        "plugin_id": plugin.get("id"),
                        "plugin_name": plugin.get("name"),
                        **permission_resolution,
                    }
                )
            if not smoke.get("ok"):
                failed.append(
                    {
                        "plugin_id": plugin.get("id"),
                        "plugin_name": plugin.get("name"),
                        "issues": smoke.get("issues")
                        if isinstance(smoke.get("issues"), list)
                        else [],
                    }
                )
            if str(trust.get("level") or "").endswith("review_required"):
                review_required.append(
                    {
                        "plugin_id": plugin.get("id"),
                        "plugin_name": plugin.get("name"),
                        "reason": trust.get("reason") or "plugin requires local review",
                    }
                )
            plugin_warnings = smoke.get("warnings")
            if isinstance(plugin_warnings, list) and plugin_warnings:
                warnings.append(
                    {
                        "plugin_id": plugin.get("id"),
                        "plugin_name": plugin.get("name"),
                        "warnings": plugin_warnings,
                    }
                )
        compatibility = _compatibility_summary(
            total=len(plugins),
            failed_count=len(failed),
            review_required_count=len(review_required),
            warning_count=sum(len(item["warnings"]) for item in warnings),
            surface_totals=surface_totals,
        )
        return {
            "schema": "echo.codex_plugin_smoke_summary.v1",
            "total": len(plugins),
            "ok_count": len(plugins) - len(failed),
            "failed_count": len(failed),
            "review_required_count": len(review_required),
            "warning_count": sum(len(item["warnings"]) for item in warnings),
            "publisher_verified_count": sum(
                1 for item in publisher_provenance if item.get("verified") is True
            ),
            "unsigned_count": sum(
                1 for item in publisher_provenance if item.get("status") == "unsigned"
            ),
            "invalid_signature_count": sum(
                1
                for item in publisher_provenance
                if item.get("present") is True and item.get("verified") is not True
            ),
            "failed": failed,
            "review_required": review_required,
            "warnings": warnings,
            "publisher_provenance": publisher_provenance,
            "permission_resolutions": permission_resolutions,
            "permission_rule_drafts": {
                "schema": permission_rule_drafts["schema"],
                "total": permission_rule_drafts["total"],
                "verified": sum(
                    1
                    for draft in permission_rule_drafts.get("drafts") or []
                    if verify_policy_review_rule_draft(draft).get("ok") is True
                ),
            },
            "compatibility": compatibility,
            "migration_readiness": {
                "schema": migration_readiness["schema"],
                "score": migration_readiness["score"],
                "ready": migration_readiness["ready"],
                "ready_count": migration_readiness["ready_count"],
                "total": migration_readiness["total"],
                "blocked_count": migration_readiness["blocked_count"],
                "review_required_count": migration_readiness["review_required_count"],
            },
        }

    @router.get("/api/plugins/migration-readiness")
    def _plugin_migration_readiness() -> dict[str, Any]:
        return compute_plugin_migration_readiness(
            plugins=_discover(),
        )


def create_plugins_router(
    *,
    plugin_roots: list[Path] | None = None,
    identity_store: Any = None,
    require_auth: bool = False,
    jwt_secret: str | None = None,
    jwt_issuer: str | None = None,
    jwt_audience: str | None = None,
    approval_policy_path: Path | None = None,
    promotion_audit_path: Path | None = None,
    publisher_trust_store_path: Path | None = None,
    plugin_registry_path: Path | None = None,
) -> APIRouter:
    # Locating a plugin needs only manifests; _discover() also smoke-checks.
    plugin_dirs = partial(discover_codex_plugin_dirs, plugin_roots)

    def _discover() -> list[dict[str, Any]]:
        return discover_codex_plugins(
            plugin_roots,
            publisher_trust_store_path=publisher_trust_store_path,
        )

    def _publisher_store_path() -> Path:
        resolved = resolve_publisher_trust_store_path(publisher_trust_store_path)
        if resolved is None:
            raise HTTPException(500, "publisher trust store path is unavailable")
        return resolved

    def _writable_plugin_root() -> Path:
        if plugin_roots:
            return Path(plugin_roots[0])
        from runtime.platform.process.paths import app_paths

        return app_paths().codex_plugins_path

    def _registry_path() -> Path:
        return plugin_registry_path or (_writable_plugin_root().parent / "registry.json")

    def _auth_dep(request: Request) -> None:
        path = str(getattr(getattr(request, "url", None), "path", "") or "")
        if is_public_plugin_asset_request(request.method, path, plugin_dirs=plugin_dirs):
            return

        from runtime.adapters.web_auth import _resolve_actor

        _resolve_actor(
            request,
            identity_store,
            require_auth,
            jwt_secret=jwt_secret,
            jwt_issuer=jwt_issuer,
            jwt_audience=jwt_audience,
        )  # AUTH-OK: actor-agnostic; shared catalog; lifecycle mutations require admin

    def _admin_dep(request: Request) -> None:
        from runtime.safety.auth.principal import require_roles

        require_roles(
            request,
            identity_store,
            require_auth,
            ("admin",),
            jwt_secret=jwt_secret,
            jwt_issuer=jwt_issuer,
            jwt_audience=jwt_audience,
        )

    router = APIRouter(tags=["plugins"], dependencies=[Depends(_auth_dep)])

    @router.get("/api/plugins")
    def _plugins(channel: str | None = None) -> list[dict[str, Any]]:
        plugins = _discover()
        if channel == "standard":
            return [
                plugin
                for plugin in plugins
                if plugin.get("catalog_channel", "standard") == "standard"
            ]
        if channel == "pro_engineering":
            return [
                plugin for plugin in plugins if plugin.get("catalog_channel") == "pro_engineering"
            ]
        return plugins

    @router.get("/api/plugins/capabilities")
    def _plugin_caps(type: str | None = None) -> list[dict[str, Any]]:
        caps = discover_codex_capabilities(plugin_roots)  # manifests only, no smoke checks
        return [cap for cap in caps if type is None or cap.get("type") == type]

    _register_plugin_diagnostics(router, _discover)

    @router.get("/api/plugins/lifecycle/history")
    def _plugin_lifecycle_history(limit: int = 100) -> dict[str, Any]:
        return plugin_lifecycle_history(
            plugin_root=_writable_plugin_root(),
            limit=limit,
        )

    @router.get("/api/plugins/registry/updates")
    def _plugin_registry_updates() -> dict[str, Any]:
        try:
            return discover_plugin_registry_updates(
                registry_path=_registry_path(),
                plugin_root=_writable_plugin_root(),
                publisher_trust_store_path=publisher_trust_store_path,
            )
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from None

    @router.post(
        "/api/plugins/registry/install",
        dependencies=[Depends(_admin_dep)],
    )
    def _plugin_registry_install(
        request: Request,
        payload: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        body = payload or {}
        try:
            result = install_registry_plugin(
                str(body.get("plugin_id") or ""),
                registry_path=_registry_path(),
                plugin_root=_writable_plugin_root(),
                publisher_trust_store_path=publisher_trust_store_path,
                confirm_install=body.get("confirm_install") is True,
            )
        except (OSError, ValueError) as exc:
            raise HTTPException(400, str(exc)) from None
        append_governance_audit_event(
            event_type="plugin_registry_install",
            target=str(result["plugin_id"]),
            status=str(result["status"]),
            artifact=result,
            decision_context={
                "schema": "echo.plugin_registry_install_context.v1",
                "actor": _actor_from_request(request),
                "source": "plugins_router",
            },
            audit_path=promotion_audit_path or app_paths().promotion_audit_path,
        )
        return result

    @router.post(
        "/api/plugins/lifecycle/install",
        dependencies=[Depends(_admin_dep)],
    )
    def _plugin_lifecycle_install(
        request: Request,
        payload: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        body = payload or {}
        try:
            result = install_local_plugin(
                str(body.get("source_path") or ""),
                plugin_root=_writable_plugin_root(),
                publisher_trust_store_path=publisher_trust_store_path,
                confirm_install=body.get("confirm_install") is True,
                allow_downgrade=body.get("allow_downgrade") is True,
            )
        except (OSError, ValueError) as exc:
            raise HTTPException(400, str(exc)) from None
        append_governance_audit_event(
            event_type="plugin_lifecycle_install",
            target=str(result["plugin_id"]),
            status=str(result["status"]),
            artifact=result,
            decision_context={
                "schema": "echo.plugin_lifecycle_install_context.v1",
                "actor": _actor_from_request(request),
                "source": "plugins_router",
            },
            audit_path=promotion_audit_path or app_paths().promotion_audit_path,
        )
        return result

    _register_plugin_archive_import(
        router,
        admin_dep=_admin_dep,
        writable_plugin_root=_writable_plugin_root,
        publisher_trust_store_path=publisher_trust_store_path,
        promotion_audit_path=promotion_audit_path,
        actor_from_request=_actor_from_request,
    )

    @router.post(
        "/api/plugins/lifecycle/rollback",
        dependencies=[Depends(_admin_dep)],
    )
    def _plugin_lifecycle_rollback(
        request: Request,
        payload: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        body = payload or {}
        try:
            result = rollback_plugin_transaction(
                str(body.get("transaction_id") or ""),
                plugin_root=_writable_plugin_root(),
                confirm_rollback=body.get("confirm_rollback") is True,
            )
        except (OSError, ValueError) as exc:
            raise HTTPException(400, str(exc)) from None
        append_governance_audit_event(
            event_type="plugin_lifecycle_rollback",
            target=str(result["plugin_id"]),
            status=str(result["status"]),
            artifact=result,
            decision_context={
                "schema": "echo.plugin_lifecycle_rollback_context.v1",
                "actor": _actor_from_request(request),
                "source": "plugins_router",
            },
            audit_path=promotion_audit_path or app_paths().promotion_audit_path,
        )
        return result

    @router.get("/api/plugins/publisher-trust")
    def _plugin_publisher_trust() -> dict[str, Any]:
        try:
            return inspect_publisher_trust_store(_publisher_store_path())
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from None

    @router.post(
        "/api/plugins/publisher-trust/rotate",
        dependencies=[Depends(_admin_dep)],
    )
    def _plugin_publisher_key_rotate(
        request: Request,
        payload: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        body = payload or {}
        if body.get("confirm_rotation") is not True:
            raise HTTPException(400, "confirm_rotation=true is required")
        try:
            result = rotate_publisher_key(
                _publisher_store_path(),
                publisher_id=str(body.get("publisher_id") or ""),
                new_key_id=str(body.get("new_key_id") or ""),
                new_public_key=str(body.get("new_public_key") or ""),
                previous_key_id=str(body.get("previous_key_id") or "") or None,
                reason=str(body.get("reason") or "scheduled rotation"),
            )
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from None
        append_governance_audit_event(
            event_type="plugin_publisher_key_rotation",
            target=str(result["publisher_id"]),
            status="rotated",
            artifact={key: value for key, value in result.items() if key != "trust"},
            decision_context={
                "schema": "echo.plugin_publisher_key_rotation_context.v1",
                "actor": _actor_from_request(request),
                "source": "plugins_router",
            },
            audit_path=promotion_audit_path or app_paths().promotion_audit_path,
        )
        return result

    @router.post(
        "/api/plugins/publisher-trust/revoke",
        dependencies=[Depends(_admin_dep)],
    )
    def _plugin_publisher_key_revoke(
        request: Request,
        payload: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        body = payload or {}
        if body.get("confirm_revocation") is not True:
            raise HTTPException(400, "confirm_revocation=true is required")
        try:
            result = revoke_publisher_key(
                _publisher_store_path(),
                publisher_id=str(body.get("publisher_id") or ""),
                key_id=str(body.get("key_id") or ""),
                reason=str(body.get("reason") or ""),
            )
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from None
        append_governance_audit_event(
            event_type="plugin_publisher_key_revocation",
            target=str(result["publisher_id"]),
            status="revoked",
            artifact={key: value for key, value in result.items() if key != "trust"},
            decision_context={
                "schema": "echo.plugin_publisher_key_revocation_context.v1",
                "actor": _actor_from_request(request),
                "source": "plugins_router",
            },
            audit_path=promotion_audit_path or app_paths().promotion_audit_path,
        )
        return result

    @router.get("/api/plugins/permission-rule-drafts")
    def _plugin_permission_rule_drafts() -> dict[str, Any]:
        report = build_plugin_permission_rule_drafts(
            plugins=_discover(),
            limit=500,
        )
        report["verified"] = sum(
            1
            for draft in report.get("drafts") or []
            if verify_policy_review_rule_draft(draft).get("ok") is True
        )
        return report

    @router.post(
        "/api/plugins/permission-rule-drafts/install",
        dependencies=[Depends(_admin_dep)],
    )
    def _plugin_permission_rule_draft_install(
        request: Request,
        payload: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        body = payload or {}
        draft_id = str(body.get("draft_id") or "").strip()
        if not draft_id:
            raise HTTPException(400, "draft_id is required")
        report = build_plugin_permission_rule_drafts(
            plugins=_discover(),
            limit=int(body.get("limit") or 500),
        )
        draft = next(
            (
                item
                for item in report.get("drafts") or []
                if isinstance(item, dict) and str(item.get("draft_id") or "") == draft_id
            ),
            None,
        )
        if draft is None:
            raise HTTPException(404, "plugin permission rule draft not found")
        try:
            result = install_policy_review_rule_draft(
                draft,
                policy_path=approval_policy_path or app_paths().permissions_path,
                confirm_install=body.get("confirm_install") is True,
            )
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from None
        append_governance_audit_event(
            event_type="plugin_permission_rule_install",
            target="approval_policy",
            status="installed",
            artifact=result,
            decision_context={
                "schema": "echo.plugin_permission_rule_install_context.v1",
                "actor": _actor_from_request(request),
                "draft_id": draft_id,
                "source": "plugins_router",
            },
            audit_path=promotion_audit_path or app_paths().promotion_audit_path,
        )
        return result

    register_plugin_runtime_routes(
        router,
        discover_fn=_discover,
        plugin_dirs_fn=plugin_dirs,
    )

    @router.get("/api/plugins/{plugin_id}")
    def _plugin_get(plugin_id: str) -> dict[str, Any]:
        for plugin in _discover():
            if plugin["id"] == plugin_id:
                return plugin
        raise HTTPException(status_code=404, detail="plugin not found")

    return router


def _actor_from_request(request: Request) -> str:
    return str(getattr(getattr(request, "state", None), "actor_id", "") or "local_operator")


def _compatibility_summary(
    *,
    total: int,
    failed_count: int,
    review_required_count: int,
    warning_count: int,
    surface_totals: dict[str, int],
) -> dict[str, Any]:
    requirements = [
        {
            "id": "plugins_discovered",
            "passed": total > 0,
            "detail": f"{total} plugin(s) discovered",
        },
        {
            "id": "no_smoke_failures",
            "passed": failed_count == 0,
            "detail": f"{failed_count} plugin smoke failure(s)",
        },
        {
            "id": "capability_surface_present",
            "passed": any(count > 0 for count in surface_totals.values()),
            "detail": "at least one plugin exposes a usable surface",
        },
        {
            "id": "review_state_visible",
            "passed": review_required_count > 0 or warning_count > 0 or failed_count == 0,
            "detail": (
                f"{review_required_count} review-required plugin(s), {warning_count} warning(s)"
            ),
        },
    ]
    passed = sum(1 for item in requirements if item["passed"])
    if failed_count > 0 or total <= 0:
        verdict = "fail"
    elif warning_count > 0 or review_required_count > 0:
        verdict = "review"
    else:
        verdict = "pass"
    return {
        "schema": "echo.codex_plugin_compatibility.v1",
        "verdict": verdict,
        "passed": passed,
        "total": len(requirements),
        "surface_totals": surface_totals,
        "requirements": requirements,
        "next_actions": _compatibility_next_actions(
            verdict=verdict,
            total=total,
            failed_count=failed_count,
            review_required_count=review_required_count,
            warning_count=warning_count,
            has_surface=any(count > 0 for count in surface_totals.values()),
        ),
    }


def _compatibility_next_actions(
    *,
    verdict: str,
    total: int,
    failed_count: int,
    review_required_count: int,
    warning_count: int,
    has_surface: bool,
) -> list[str]:
    if verdict == "pass":
        return []
    actions: list[str] = []
    if total <= 0:
        actions.append("Install or enable at least one local Codex-compatible plugin.")
    if failed_count > 0:
        actions.append("Fix plugins with failed local smoke checks.")
    if not has_surface:
        actions.append("Expose at least one plugin capability, skill, app, MCP server, or command.")
    if review_required_count > 0:
        actions.append("Resolve inferred plugin permission defaults or mark accepted risk.")
    if warning_count > 0:
        actions.append("Resolve plugin warnings or mark accepted risk.")
    return actions


__all__ = [
    "_plugin_runtime_profile",
    "_read_json",
    "create_plugins_router",
    "discover_codex_plugins",
]
