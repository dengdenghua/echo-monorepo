"""Deterministic Hub install, update, uninstall, and control plan builders."""

from __future__ import annotations

import hashlib
import json
import re
from typing import TYPE_CHECKING, Any

from appliance.hub.service_snapshot import (
    PLAN_SCHEMA,
    RESTART_PLAN_SCHEMA,
    START_PLAN_SCHEMA,
    STOP_PLAN_SCHEMA,
    UNINSTALL_PLAN_SCHEMA,
    UPDATE_PLAN_SCHEMA,
    artifact_ports,
    artifact_providers,
    blocker_message,
    install_artifact,
    managed_installation,
    public_installation,
    update_available,
)

if TYPE_CHECKING:
    from appliance.hub.service import HubService


def _plan_digest(identity: dict[str, Any]) -> str:
    canonical = json.dumps(identity, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def build_install_plan(service: HubService, app_id: str) -> dict[str, Any]:
    app = service.catalog.get(app_id)
    if app is None:
        raise KeyError(app_id)
    snapshot = service.runtime_snapshot()
    app_view = service._app_view(app, snapshot)
    blockers = [
        {"code": code, "message": blocker_message(code, app)}
        for code in app_view["installBlockers"]
    ]
    artifact = install_artifact(app)
    desired = {
        "appId": app.id,
        "architecture": service.architecture,
        "catalogDigest": service.catalog.digest,
        "package": app.package.to_dict() if app.package and artifact else None,
        "bundle": app.bundle.to_dict() if app.bundle and artifact else None,
    }
    current = app_view["installation"]
    plan_id = _plan_digest(
        {
            "schema": PLAN_SCHEMA,
            "operation": "install",
            "current": current,
            "desired": desired,
            "blockers": [item["code"] for item in blockers],
        }
    )
    changes: list[dict[str, Any]] = []
    if app.package is not None and artifact is not None:
        changes = [
            {"field": "image", "before": None, "after": app.package.image},
            {
                "field": "ports",
                "before": [],
                "after": [item.to_dict() for item in app.package.ports],
            },
            {
                "field": "volumes",
                "before": [],
                "after": [item.to_dict() for item in app.package.volumes],
            },
        ]
    elif app.bundle is not None and artifact is not None:
        changes = [
            {
                "field": "services",
                "before": [],
                "after": [
                    {"id": svc.id, "role": svc.role, "image": svc.image}
                    for svc in app.bundle.services
                ],
            },
            {
                "field": "ports",
                "before": [],
                "after": [item.to_dict() for item in artifact_ports(app)],
            },
            {
                "field": "networkModes",
                "before": [],
                "after": [
                    {"id": svc.id, "mode": svc.network_mode}
                    for svc in app.bundle.services
                ],
            },
            {
                "field": "volumes",
                "before": [],
                "after": [item.to_dict() for item in app.bundle.volumes],
            },
            {
                "field": "generatedSecrets",
                "before": [],
                "after": [
                    {"name": secret.name, "revealOnce": secret.reveal_once}
                    for secret in app.bundle.secrets
                ],
            },
        ]
    ready = not blockers
    return {
        "schema": PLAN_SCHEMA,
        "planId": plan_id,
        "operation": "install",
        "ready": ready,
        "requiresApproval": ready,
        "approvalAction": "hub.app.install" if ready else None,
        "approvalTarget": plan_id if ready else None,
        "current": current,
        "desired": desired,
        "changes": changes,
        "blockers": blockers,
        "resourcePreflight": service._resource_preflight(app, snapshot, app_view),
    }


def build_uninstall_plan(service: HubService, app_id: str) -> dict[str, Any]:
    app = service.catalog.get(app_id)
    if app is None:
        raise KeyError(app_id)
    snapshot = service.runtime_snapshot()
    installed = snapshot.by_app_id.get(app.id)
    blocker_codes: list[str] = []
    if not snapshot.available:
        blocker_codes.append("DOCKER_RUNTIME_UNAVAILABLE")
    if installed is None:
        blocker_codes.append("NOT_INSTALLED")
    elif installed.get("ambiguous"):
        blocker_codes.append("INSTALLATION_AMBIGUOUS")
    elif not managed_installation(installed):
        blocker_codes.append("INSTALLATION_NOT_MANAGED")
    blockers = [
        {"code": code, "message": blocker_message(code, app)} for code in blocker_codes
    ]
    current = public_installation(installed)
    desired = {
        "appId": app.id,
        "catalogDigest": service.catalog.digest,
        "containerRemoved": True,
        "dataVolumesRetained": True,
        "nasDataRetained": True,
    }
    plan_id = _plan_digest(
        {
            "schema": UNINSTALL_PLAN_SCHEMA,
            "operation": "uninstall",
            "current": current,
            "desired": desired,
            "blockers": blocker_codes,
        }
    )
    ready = not blockers
    return {
        "schema": UNINSTALL_PLAN_SCHEMA,
        "planId": plan_id,
        "operation": "uninstall",
        "ready": ready,
        "requiresApproval": ready,
        "approvalAction": "hub.app.uninstall" if ready else None,
        "approvalTarget": plan_id if ready else None,
        "current": current,
        "desired": desired,
        "changes": [
            {
                "field": "container",
                "before": current.get("containerId"),
                "after": None,
            },
            {
                "field": "appDataVolumes",
                "before": "retained",
                "after": "retained",
            },
            {"field": "nasData", "before": "unchanged", "after": "unchanged"},
        ]
        if installed
        else [],
        "blockers": blockers,
    }


def build_update_plan(service: HubService, app_id: str) -> dict[str, Any]:
    app = service.catalog.get(app_id)
    if app is None:
        raise KeyError(app_id)
    snapshot = service.runtime_snapshot()
    installed = snapshot.by_app_id.get(app.id)
    artifact = install_artifact(app)
    blocker_codes: list[str] = []
    if not snapshot.available:
        blocker_codes.append("DOCKER_RUNTIME_UNAVAILABLE")
    if artifact is None:
        blocker_codes.append("PACKAGE_NOT_PUBLISHED")
    elif service.architecture not in artifact.architectures:
        blocker_codes.append("ARCHITECTURE_UNSUPPORTED")
    if (
        snapshot.available
        and artifact is not None
        and service.architecture in artifact.architectures
    ):
        image_storage = service._image_storage_preflight(app, snapshot)
        if image_storage["status"] in {"unavailable", "mismatch"}:
            blocker_codes.append("DOCKER_STORAGE_UNAVAILABLE")
        elif image_storage["status"] == "insufficient":
            blocker_codes.append("DOCKER_STORAGE_INSUFFICIENT")
    if not set(artifact_providers(app)) <= snapshot.providers:
        blocker_codes.append("REQUIRED_PROVIDER_UNAVAILABLE")
    if installed is None:
        blocker_codes.append("NOT_INSTALLED")
    elif installed.get("ambiguous"):
        blocker_codes.append("INSTALLATION_AMBIGUOUS")
    elif not managed_installation(installed):
        blocker_codes.append("INSTALLATION_NOT_MANAGED")
    elif not update_available(app, installed):
        blocker_codes.append("ALREADY_CURRENT")
    elif app.bundle is not None:
        installed_version = str(installed.get("_bundleVersion") or "")
        if re.fullmatch(r"[0-9]+(?:\.[0-9]+){0,3}", installed_version) is None:
            blocker_codes.append("UPGRADE_PATH_UNSUPPORTED")
        else:
            installed_major = int(installed_version.split(".", 1)[0])
            desired_major = int(app.bundle.upgrade_policy.application_version.split(".", 1)[0])
            if (
                desired_major < installed_major
                or desired_major - installed_major > app.bundle.upgrade_policy.max_major_step
            ):
                blocker_codes.append("UPGRADE_PATH_UNSUPPORTED")
    if artifact is not None:
        current_ports = set(installed.get("_ports") or frozenset()) if installed else set()
        if any(
            snapshot.port_counts.get((port.host, port.protocol), 0)
            > (1 if (port.host, port.protocol) in current_ports else 0)
            for port in artifact_ports(app)
        ):
            blocker_codes.append("PORT_IN_USE")
    blockers = [
        {"code": code, "message": blocker_message(code, app)} for code in blocker_codes
    ]
    current = public_installation(installed)
    desired = {
        "appId": app.id,
        "architecture": service.architecture,
        "catalogDigest": service.catalog.digest,
        "packageDigest": artifact.digest if artifact else None,
        "package": app.package.to_dict() if app.package and artifact else None,
        "bundle": app.bundle.to_dict() if app.bundle and artifact else None,
        "appDataVolumesRetained": True,
        "nasDataRetained": True,
        "runningStatePreserved": True,
    }
    plan_id = _plan_digest(
        {
            "schema": UPDATE_PLAN_SCHEMA,
            "operation": "update",
            "current": current,
            "desired": desired,
            "blockers": blocker_codes,
        }
    )
    changes: list[dict[str, Any]] = []
    if artifact is not None and installed is not None:
        desired_image = (
            app.package.image
            if app.package is not None
            else next(
                svc.image
                for svc in app.bundle.services
                if svc.id == app.bundle.public_service
            )
        )
        changes = [
            {
                "field": "image",
                "before": current.get("image"),
                "after": desired_image,
            },
            {
                "field": "packageDigest",
                "before": installed.get("_packageDigest") or None,
                "after": artifact.digest,
            },
            {
                "field": "appDataVolumes",
                "before": "retained",
                "after": "retained",
            },
            {"field": "nasData", "before": "unchanged", "after": "unchanged"},
        ]
    ready = not blockers
    return {
        "schema": UPDATE_PLAN_SCHEMA,
        "planId": plan_id,
        "operation": "update",
        "ready": ready,
        "requiresApproval": ready,
        "approvalAction": "hub.app.update" if ready else None,
        "approvalTarget": plan_id if ready else None,
        "current": current,
        "desired": desired,
        "changes": changes,
        "blockers": blockers,
    }


def control_runtime_identity(runtime: dict[str, Any]) -> dict[str, Any]:
    return {
        "status": runtime["status"],
        "services": [
            {
                "id": svc["id"],
                "state": svc["state"],
                "health": svc["health"],
                "restartCount": svc["restartCount"],
                "oomKilled": svc["oomKilled"],
                "exitCode": svc["exitCode"],
            }
            for svc in runtime["services"]
        ],
    }


def build_control_plan(service: HubService, app_id: str, operation: str) -> dict[str, Any]:
    app = service.catalog.get(app_id)
    if app is None:
        raise KeyError(app_id)
    schemas = {
        "start": START_PLAN_SCHEMA,
        "stop": STOP_PLAN_SCHEMA,
        "restart": RESTART_PLAN_SCHEMA,
    }
    if operation not in schemas:
        raise ValueError("unsupported Hub control operation")
    snapshot = service.runtime_snapshot()
    installed = snapshot.by_app_id.get(app.id)
    runtime = service._app_runtime(app, installed)
    blocker_codes: list[str] = []
    if not snapshot.available:
        blocker_codes.append("DOCKER_RUNTIME_UNAVAILABLE")
    if installed is None:
        blocker_codes.append("NOT_INSTALLED")
    elif installed.get("ambiguous"):
        blocker_codes.append("INSTALLATION_AMBIGUOUS")
    elif not managed_installation(installed):
        blocker_codes.append("INSTALLATION_NOT_MANAGED")
    if runtime["status"] in {"not-installed", "unavailable"} or any(
        svc["state"] in {"paused", "removing", "unknown"} for svc in runtime["services"]
    ):
        blocker_codes.append("RUNTIME_STATE_UNAVAILABLE")
    elif (
        operation == "start"
        and runtime["summary"]["runningServices"] == runtime["summary"]["serviceCount"]
    ):
        blocker_codes.append("ALREADY_RUNNING")
    elif operation in {"stop", "restart"} and runtime["summary"]["runningServices"] == 0:
        blocker_codes.append("ALREADY_STOPPED")
    blocker_codes = list(dict.fromkeys(blocker_codes))
    blockers = [
        {"code": code, "message": blocker_message(code, app)} for code in blocker_codes
    ]
    order = list(app.bundle.upgrade_policy.service_order) if app.bundle is not None else ["app"]
    current = {
        "installation": {
            key: public_installation(installed).get(key)
            for key in ("installed", "containerId", "state", "image", "version")
        },
        "runtime": control_runtime_identity(runtime),
    }
    desired_state = "stopped" if operation == "stop" else "running"
    desired = {
        "appId": app.id,
        "catalogDigest": service.catalog.digest,
        "state": desired_state,
        "serviceOrder": order,
        "dataVolumesRetained": True,
        "nasDataRetained": True,
    }
    plan_id = _plan_digest(
        {
            "schema": schemas[operation],
            "operation": operation,
            "current": current,
            "desired": desired,
            "blockers": blocker_codes,
        }
    )
    ready = not blockers
    return {
        "schema": schemas[operation],
        "planId": plan_id,
        "operation": operation,
        "ready": ready,
        "requiresApproval": ready,
        "approvalAction": f"hub.app.{operation}" if ready else None,
        "approvalTarget": plan_id if ready else None,
        "current": current,
        "desired": desired,
        "changes": [
            {
                "field": "services",
                "before": [
                    {"id": svc["id"], "state": svc["state"]}
                    for svc in runtime["services"]
                ],
                "after": [{"id": service_id, "state": desired_state} for service_id in order],
            }
        ]
        if runtime["services"]
        else [],
        "blockers": blockers,
    }
