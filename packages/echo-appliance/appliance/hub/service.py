"""Read-only ECHO Hub catalog projection and deterministic install plans."""

from __future__ import annotations

import platform
from collections.abc import Callable
from pathlib import Path
from typing import Any

from appliance.hub.catalog import HubApp, HubCatalog
from appliance.hub.service_plans import (
    build_control_plan,
    build_install_plan,
    build_uninstall_plan,
    build_update_plan,
    control_runtime_identity,
)
from appliance.hub.service_snapshot import (
    _ARCHITECTURE_ALIASES,
    _HUB_APP_LABELS,
    _LEGACY_LABEL_NAMESPACE,
    _PROVIDER_LABELS,
    _VERSION,
    CATALOG_RESPONSE_SCHEMA,
    DIAGNOSTICS_SCHEMA,
    IMAGE_STORAGE_EXPANSION_MULTIPLIER,
    IMAGE_STORAGE_MIN_RESERVE_BYTES,
    PLAN_SCHEMA,
    RESOURCE_PREFLIGHT_SCHEMA,
    RESTART_PLAN_SCHEMA,
    START_PLAN_SCHEMA,
    STOP_PLAN_SCHEMA,
    UNINSTALL_PLAN_SCHEMA,
    UPDATE_PLAN_SCHEMA,
    DockerInventory,
    HubRuntimeSnapshot,
    artifact_ports,
    artifact_providers,
    blocker_message,
    build_app_view,
    build_diagnostics,
    build_resource_preflight,
    build_runtime_snapshot,
    container_app_id,
    image_storage_preflight,
    inspect_app_runtime,
    install_artifact,
    managed_installation,
    nas_capacity,
    public_installation,
    read_docker_capacity,
    unavailable_docker_capacity,
    update_available,
)


class HubService:
    def __init__(
        self,
        catalog: HubCatalog,
        *,
        docker: DockerInventory | None = None,
        architecture: str | None = None,
        nas_root: str | Path | None = None,
        docker_capacity_provider: Callable[[], dict[str, Any]] | None = None,
    ) -> None:
        self.catalog = catalog
        self._docker = docker
        machine = (architecture or platform.machine()).strip().lower()
        self.architecture = _ARCHITECTURE_ALIASES.get(machine, machine or "unknown")
        self._nas_root = Path(nas_root) if nas_root is not None else None
        self._docker_capacity_provider = docker_capacity_provider

    @staticmethod
    def _unavailable_docker_capacity(status: str = "unavailable") -> dict[str, Any]:
        return unavailable_docker_capacity(status)

    def _docker_capacity(self) -> dict[str, Any]:
        return read_docker_capacity(self._docker, self._docker_capacity_provider)

    @staticmethod
    def _app_id(container: dict[str, Any]) -> str | None:
        return container_app_id(container)

    def runtime_snapshot(self) -> HubRuntimeSnapshot:
        return build_runtime_snapshot(self._docker, self._docker_capacity_provider)

    @staticmethod
    def _public_installation(installed: dict[str, Any] | None) -> dict[str, Any]:
        return public_installation(installed)

    @staticmethod
    def _managed_installation(installed: dict[str, Any] | None) -> bool:
        return managed_installation(installed)

    def _app_runtime(
        self,
        app: HubApp,
        installed: dict[str, Any] | None,
    ) -> dict[str, Any]:
        return inspect_app_runtime(self.catalog, self._docker, app, installed)

    @staticmethod
    def _diagnostics(runtime: dict[str, Any]) -> dict[str, Any]:
        return build_diagnostics(runtime)

    @staticmethod
    def _update_available(app: HubApp, installed: dict[str, Any] | None) -> bool:
        return update_available(app, installed)

    @staticmethod
    def _install_artifact(app: HubApp) -> Any | None:
        return install_artifact(app)

    @staticmethod
    def _artifact_ports(app: HubApp) -> tuple[Any, ...]:
        return artifact_ports(app)

    @staticmethod
    def _artifact_providers(app: HubApp) -> tuple[str, ...]:
        return artifact_providers(app)

    def _app_view(self, app: HubApp, snapshot: HubRuntimeSnapshot) -> dict[str, Any]:
        return build_app_view(self.architecture, app, snapshot)

    def _image_storage_preflight(
        self,
        app: HubApp,
        snapshot: HubRuntimeSnapshot,
    ) -> dict[str, Any]:
        return image_storage_preflight(self.architecture, app, snapshot)

    def _nas_capacity(self, *, requested: bool) -> dict[str, Any]:
        return nas_capacity(self._nas_root, requested=requested)

    def _resource_preflight(
        self,
        app: HubApp,
        snapshot: HubRuntimeSnapshot,
        app_view: dict[str, Any],
    ) -> dict[str, Any]:
        return build_resource_preflight(
            self.architecture, self._nas_root, app, snapshot, app_view
        )

    def list_catalog(
        self,
        *,
        search: str | None = None,
        category: str | None = None,
    ) -> dict[str, Any]:
        snapshot = self.runtime_snapshot()
        apps = [self._app_view(app, snapshot) for app in self.catalog.apps]
        if category:
            apps = [item for item in apps if item["category"] == category]
        if search:
            needle = search.strip().casefold()
            apps = [
                item
                for item in apps
                if needle
                in " ".join(
                    str(item[key]) for key in ("id", "name", "nameZh", "summary", "category")
                ).casefold()
            ]
        return {
            "schema": CATALOG_RESPONSE_SCHEMA,
            "version": self.catalog.version,
            "digest": self.catalog.digest,
            "publisher": {
                "id": self.catalog.publisher_id,
                "name": self.catalog.publisher_name,
            },
            "architecture": self.architecture,
            "runtime": {"available": snapshot.available, "error": snapshot.error},
            "total": len(apps),
            "apps": apps,
        }

    def app_detail(self, app_id: str) -> dict[str, Any]:
        app = self.catalog.get(app_id)
        if app is None:
            raise KeyError(app_id)
        snapshot = self.runtime_snapshot()
        app_view = self._app_view(app, snapshot)
        installed = snapshot.by_app_id.get(app.id)
        app_runtime = self._app_runtime(app, installed)
        return {
            "schema": "echo.hub.app-detail.v1",
            "catalogDigest": self.catalog.digest,
            "architecture": self.architecture,
            "runtime": {"available": snapshot.available, "error": snapshot.error},
            "appRuntime": app_runtime,
            "diagnostics": self._diagnostics(app_runtime),
            "app": app_view,
            "resourcePreflight": self._resource_preflight(app, snapshot, app_view),
        }

    def plan_install(self, app_id: str) -> dict[str, Any]:
        return build_install_plan(self, app_id)

    def plan_uninstall(self, app_id: str) -> dict[str, Any]:
        return build_uninstall_plan(self, app_id)

    def plan_update(self, app_id: str) -> dict[str, Any]:
        return build_update_plan(self, app_id)

    @staticmethod
    def _control_runtime_identity(runtime: dict[str, Any]) -> dict[str, Any]:
        return control_runtime_identity(runtime)

    def _plan_control(self, app_id: str, operation: str) -> dict[str, Any]:
        return build_control_plan(self, app_id, operation)

    def plan_start(self, app_id: str) -> dict[str, Any]:
        return self._plan_control(app_id, "start")

    def plan_stop(self, app_id: str) -> dict[str, Any]:
        return self._plan_control(app_id, "stop")

    def plan_restart(self, app_id: str) -> dict[str, Any]:
        return self._plan_control(app_id, "restart")

    @staticmethod
    def _blocker_message(code: str, app: HubApp) -> str:
        return blocker_message(code, app)


__all__ = [
    "CATALOG_RESPONSE_SCHEMA",
    "PLAN_SCHEMA",
    "RESOURCE_PREFLIGHT_SCHEMA",
    "RESTART_PLAN_SCHEMA",
    "START_PLAN_SCHEMA",
    "STOP_PLAN_SCHEMA",
    "UNINSTALL_PLAN_SCHEMA",
    "UPDATE_PLAN_SCHEMA",
    "HubService",
]
