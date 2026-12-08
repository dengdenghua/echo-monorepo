"""Runtime snapshot, diagnostics, and resource preflight helpers for HubService."""

from __future__ import annotations

import re
import shutil
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Protocol

from appliance.app_registry.docker_client import DOCKER_STORAGE_SCHEMA, DockerUnavailable
from appliance.hub.catalog import HubApp, HubCatalog
from appliance.hub.runtime import (
    HubRuntimeInspector,
    empty_hub_runtime,
    validate_hub_runtime,
)

PLAN_SCHEMA = "echo.hub.install-plan.v1"
UPDATE_PLAN_SCHEMA = "echo.hub.update-plan.v1"
UNINSTALL_PLAN_SCHEMA = "echo.hub.uninstall-plan.v1"
START_PLAN_SCHEMA = "echo.hub.start-plan.v1"
STOP_PLAN_SCHEMA = "echo.hub.stop-plan.v1"
RESTART_PLAN_SCHEMA = "echo.hub.restart-plan.v1"
DIAGNOSTICS_SCHEMA = "echo.hub.diagnostics.v1"
CATALOG_RESPONSE_SCHEMA = "echo.hub.catalog-response.v1"
RESOURCE_PREFLIGHT_SCHEMA = "echo.hub.resource-preflight.v1"
IMAGE_STORAGE_MIN_RESERVE_BYTES = 512 * 1024 * 1024
IMAGE_STORAGE_EXPANSION_MULTIPLIER = 3
_LEGACY_LABEL_NAMESPACE = "sh.octo" + "pus"
_HUB_APP_LABELS = (
    "sh.echo.hub.app-id",
    f"{_LEGACY_LABEL_NAMESPACE}.hub.app-id",
)
_VERSION = re.compile(r"^[0-9][0-9A-Za-z.+-]{0,31}$")
_PROVIDER_LABELS = {"sh.echo.hub.lan-discovery-provider": "lan-discovery"}
_ARCHITECTURE_ALIASES = {
    "x86_64": "amd64",
    "amd64": "amd64",
    "aarch64": "arm64",
    "arm64": "arm64",
}


class DockerInventory(Protocol):
    def list_containers(self, include_stopped: bool = True) -> list[dict[str, Any]]: ...


@dataclass(frozen=True)
class HubRuntimeSnapshot:
    available: bool
    error: str | None
    by_app_id: dict[str, dict[str, Any]]
    occupied_ports: frozenset[tuple[int, str]]
    port_counts: dict[tuple[int, str], int] = field(default_factory=dict)
    providers: frozenset[str] = frozenset()
    docker_capacity: dict[str, Any] = field(default_factory=dict)


def unavailable_docker_capacity(status: str = "unavailable") -> dict[str, Any]:
    return {
        "schema": DOCKER_STORAGE_SCHEMA,
        "status": status,
        "totalBytes": None,
        "freeBytes": None,
        "usedPercent": None,
    }


def read_docker_capacity(
    docker: DockerInventory | None,
    docker_capacity_provider: Callable[[], dict[str, Any]] | None,
) -> dict[str, Any]:
    provider = docker_capacity_provider
    if provider is None and docker is not None:
        candidate = getattr(docker, "hub_storage_capacity", None)
        if callable(candidate):
            provider = candidate
    if provider is None:
        return unavailable_docker_capacity()
    try:
        value = provider()
    except (DockerUnavailable, OSError):
        return unavailable_docker_capacity()
    if not isinstance(value, dict) or set(value) != {
        "schema",
        "status",
        "totalBytes",
        "freeBytes",
        "usedPercent",
    }:
        return unavailable_docker_capacity()
    status = value.get("status")
    total = value.get("totalBytes")
    free = value.get("freeBytes")
    used_percent = value.get("usedPercent")
    if value.get("schema") != DOCKER_STORAGE_SCHEMA or status not in {
        "observed",
        "unavailable",
        "mismatch",
    }:
        return unavailable_docker_capacity()
    if status == "observed":
        if (
            not isinstance(total, int)
            or isinstance(total, bool)
            or total <= 0
            or not isinstance(free, int)
            or isinstance(free, bool)
            or not 0 <= free <= total
            or not isinstance(used_percent, (int, float))
            or isinstance(used_percent, bool)
            or not 0 <= used_percent <= 100
        ):
            return unavailable_docker_capacity()
    elif total is not None or free is not None or used_percent is not None:
        return unavailable_docker_capacity()
    return value


def container_app_id(container: dict[str, Any]) -> str | None:
    labels = container.get("Labels") or {}
    if not isinstance(labels, dict):
        return None
    for label in _HUB_APP_LABELS:
        value = str(labels.get(label) or "").strip()
        if value:
            return value
    return None


def build_runtime_snapshot(
    docker: DockerInventory | None,
    docker_capacity_provider: Callable[[], dict[str, Any]] | None,
) -> HubRuntimeSnapshot:
    if docker is None:
        return HubRuntimeSnapshot(
            False,
            "docker inventory unavailable",
            {},
            frozenset(),
            docker_capacity=unavailable_docker_capacity(),
        )
    try:
        containers = docker.list_containers(include_stopped=True)
    except DockerUnavailable as exc:
        return HubRuntimeSnapshot(
            False,
            str(exc),
            {},
            frozenset(),
            docker_capacity=unavailable_docker_capacity(),
        )
    by_app_id: dict[str, dict[str, Any]] = {}
    occupied_ports: set[tuple[int, str]] = set()
    port_counts: dict[tuple[int, str], int] = {}
    providers: set[str] = set()
    for container in containers:
        labels = container.get("Labels") or {}
        if not isinstance(labels, dict):
            labels = {}
        state = str(container.get("State") or "").strip().lower()
        status = str(container.get("Status") or "").strip().lower()
        if state == "running" and "(healthy)" in status:
            providers.update(
                provider
                for label, provider in _PROVIDER_LABELS.items()
                if labels.get(label) == "true"
            )
        container_ports: set[tuple[int, str]] = set()
        for port in container.get("Ports") or []:
            if not isinstance(port, dict):
                continue
            public_port = port.get("PublicPort")
            protocol = str(port.get("Type") or "").lower()
            if (
                isinstance(public_port, int)
                and not isinstance(public_port, bool)
                and 1 <= public_port <= 65535
                and protocol in {"tcp", "udp"}
            ):
                key = (public_port, protocol)
                occupied_ports.add(key)
                port_counts[key] = port_counts.get(key, 0) + 1
                container_ports.add(key)
        app_id = container_app_id(container)
        if app_id is None:
            continue
        if app_id in by_app_id:
            by_app_id[app_id]["ambiguous"] = True
            continue
        container_id = str(container.get("Id") or "")
        names = container.get("Names") or []
        if not isinstance(names, list):
            names = []
        by_app_id[app_id] = {
            "installed": True,
            "containerId": container_id[:12] if len(container_id) >= 12 else None,
            "state": str(container.get("State") or "unknown"),
            "status": str(container.get("Status") or ""),
            "image": str(container.get("Image") or ""),
            "ambiguous": False,
            "_managed": labels.get("sh.echo.hub.managed") == "true",
            "_canonicalName": any(str(name) == f"/echo-hub-{app_id}" for name in names),
            "_catalogDigest": str(labels.get("sh.echo.hub.catalog-digest") or ""),
            "_planId": str(labels.get("sh.echo.hub.plan-id") or ""),
            "_packageDigest": str(labels.get("sh.echo.hub.package-digest") or ""),
            "_bundleVersion": str(labels.get("sh.echo.hub.bundle-version") or ""),
            "_version": str(
                labels.get("sh.echo.hub.version")
                or labels.get("sh.echo.hub.bundle-version")
                or ""
            ),
            "_ports": frozenset(container_ports),
        }
    return HubRuntimeSnapshot(
        True,
        None,
        by_app_id,
        frozenset(occupied_ports),
        port_counts,
        frozenset(providers),
        read_docker_capacity(docker, docker_capacity_provider),
    )


def public_installation(installed: dict[str, Any] | None) -> dict[str, Any]:
    if installed:
        public = {
            key: value
            for key, value in installed.items()
            if key != "ambiguous" and not key.startswith("_")
        }
        version = str(installed.get("_version") or "")
        public["version"] = version if _VERSION.fullmatch(version) else None
        return public
    return {
        "installed": False,
        "containerId": None,
        "state": "not-installed",
        "status": "",
        "image": None,
        "version": None,
    }


def managed_installation(installed: dict[str, Any] | None) -> bool:
    if not installed:
        return False
    return (
        installed.get("_managed") is True
        and installed.get("_canonicalName") is True
        and re.fullmatch(r"[0-9a-f]{64}", str(installed.get("_catalogDigest") or "")) is not None
        and re.fullmatch(r"[0-9a-f]{64}", str(installed.get("_planId") or "")) is not None
    )


def inspect_app_runtime(
    catalog: HubCatalog,
    docker: DockerInventory | None,
    app: HubApp,
    installed: dict[str, Any] | None,
) -> dict[str, Any]:
    if installed is None:
        return empty_hub_runtime("not-installed")
    if installed.get("ambiguous") or not managed_installation(installed):
        return empty_hub_runtime("unavailable")
    provider = getattr(docker, "hub_app_runtime", None)
    try:
        if callable(provider):
            return validate_hub_runtime(provider(app.id))
        if docker is not None and all(
            callable(getattr(docker, method, None))
            for method in ("list_containers", "inspect_container", "container_stats")
        ):
            return validate_hub_runtime(HubRuntimeInspector(catalog, docker).inspect(app.id))
    except (DockerUnavailable, OSError, RuntimeError, ValueError):
        return empty_hub_runtime("unavailable")
    return empty_hub_runtime("unavailable")


def build_diagnostics(runtime: dict[str, Any]) -> dict[str, Any]:
    runtime_status = runtime["status"]
    incidents: list[dict[str, str]] = []
    if runtime_status not in {"not-installed", "unavailable", "stopped"}:
        for service in runtime["services"]:
            service_id = service["id"]
            if service["oomKilled"]:
                incidents.append(
                    {
                        "code": "OOM_KILLED",
                        "severity": "critical",
                        "serviceId": service_id,
                        "recovery": "restart",
                    }
                )
            if service["health"] == "unhealthy":
                incidents.append(
                    {
                        "code": "HEALTHCHECK_FAILED",
                        "severity": "error",
                        "serviceId": service_id,
                        "recovery": "restart",
                    }
                )
            if service["state"] == "restarting" or service["restartCount"] >= 3:
                incidents.append(
                    {
                        "code": "RESTART_LOOP",
                        "severity": "warning",
                        "serviceId": service_id,
                        "recovery": "restart",
                    }
                )
            if service["state"] == "dead" or (
                service["state"] == "exited" and service["exitCode"] not in {None, 0}
            ):
                incidents.append(
                    {
                        "code": "CRASHED",
                        "severity": "error",
                        "serviceId": service_id,
                        "recovery": "restart",
                    }
                )
            elif runtime_status == "degraded" and service["state"] in {"created", "exited"}:
                incidents.append(
                    {
                        "code": "SERVICE_STOPPED",
                        "severity": "warning",
                        "serviceId": service_id,
                        "recovery": "restart",
                    }
                )
            if service["state"] in {"paused", "removing", "unknown"}:
                incidents.append(
                    {
                        "code": "STATE_UNAVAILABLE",
                        "severity": "error",
                        "serviceId": service_id,
                        "recovery": "inspect",
                    }
                )
    status = {
        "healthy": "ok",
        "stopped": "stopped",
        "not-installed": "not-installed",
        "unavailable": "unavailable",
    }.get(runtime_status, "attention" if incidents else "observing")
    return {
        "schema": DIAGNOSTICS_SCHEMA,
        "status": status,
        "incidents": incidents[:64],
    }


def update_available(app: HubApp, installed: dict[str, Any] | None) -> bool:
    if not installed or app.integration_status != "available":
        return False
    artifact = app.package or app.bundle
    if artifact is None:
        return False
    package_digest = str(installed.get("_packageDigest") or "")
    desired_image = (
        app.package.image
        if app.package is not None
        else next(
            service.image
            for service in app.bundle.services
            if service.id == app.bundle.public_service
        )
    )
    return str(installed.get("image") or "") != desired_image or (
        bool(package_digest) and package_digest != artifact.digest
    )


def install_artifact(app: HubApp) -> Any | None:
    if app.integration_status != "available":
        return None
    return app.package or app.bundle


def artifact_ports(app: HubApp) -> tuple[Any, ...]:
    artifact = install_artifact(app)
    if artifact is None:
        return ()
    if app.package is not None:
        return app.package.ports
    return next(
        service.ports
        for service in app.bundle.services
        if service.id == app.bundle.public_service
    )


def artifact_providers(app: HubApp) -> tuple[str, ...]:
    artifact = install_artifact(app)
    if artifact is None or app.bundle is None:
        return ()
    return app.bundle.providers


def image_storage_preflight(
    architecture: str,
    app: HubApp,
    snapshot: HubRuntimeSnapshot,
) -> dict[str, Any]:
    attestation = (
        app.image_storage.for_architecture(architecture)
        if app.image_storage is not None
        else None
    )
    capacity = snapshot.docker_capacity or unavailable_docker_capacity()
    if attestation is None:
        return {
            "status": "unavailable",
            "downloadBytes": None,
            "blobCount": None,
            "requiredFreeBytes": None,
            "reservePolicy": "compressed-times-three-or-plus-512MiB",
            "capacity": capacity,
        }
    required_free_bytes = max(
        attestation.download_bytes * IMAGE_STORAGE_EXPANSION_MULTIPLIER,
        attestation.download_bytes + IMAGE_STORAGE_MIN_RESERVE_BYTES,
    )
    status = str(capacity.get("status") or "unavailable")
    if status == "observed":
        status = (
            "sufficient"
            if int(capacity["freeBytes"]) >= required_free_bytes
            else "insufficient"
        )
    return {
        "status": status,
        "downloadBytes": attestation.download_bytes,
        "blobCount": attestation.blob_count,
        "requiredFreeBytes": required_free_bytes,
        "reservePolicy": "compressed-times-three-or-plus-512MiB",
        "capacity": capacity,
    }


def nas_capacity(nas_root: Path | None, *, requested: bool) -> dict[str, Any]:
    if not requested:
        return {
            "status": "not-requested",
            "totalBytes": None,
            "freeBytes": None,
            "usedPercent": None,
        }
    if nas_root is None:
        return {
            "status": "unavailable",
            "totalBytes": None,
            "freeBytes": None,
            "usedPercent": None,
        }
    try:
        usage = shutil.disk_usage(nas_root)
    except OSError:
        return {
            "status": "unavailable",
            "totalBytes": None,
            "freeBytes": None,
            "usedPercent": None,
        }
    return {
        "status": "observed",
        "totalBytes": usage.total,
        "freeBytes": usage.free,
        "usedPercent": round((usage.used / usage.total) * 100, 1) if usage.total else 0.0,
    }


def build_app_view(
    architecture: str,
    app: HubApp,
    snapshot: HubRuntimeSnapshot,
) -> dict[str, Any]:
    installed = snapshot.by_app_id.get(app.id)
    artifact = install_artifact(app)
    blockers: list[str] = []
    if artifact is None:
        blockers.append("PACKAGE_NOT_PUBLISHED")
    elif architecture not in artifact.architectures:
        blockers.append("ARCHITECTURE_UNSUPPORTED")
    if not set(artifact_providers(app)) <= snapshot.providers:
        blockers.append("REQUIRED_PROVIDER_UNAVAILABLE")
    if artifact is not None and any(
        (port.host, port.protocol) in snapshot.occupied_ports
        for port in artifact_ports(app)
    ):
        blockers.append("PORT_IN_USE")
    if not snapshot.available:
        blockers.append("DOCKER_RUNTIME_UNAVAILABLE")
    elif artifact is not None and architecture in artifact.architectures:
        image_storage = image_storage_preflight(architecture, app, snapshot)
        if image_storage["status"] in {"unavailable", "mismatch"}:
            blockers.append("DOCKER_STORAGE_UNAVAILABLE")
        elif image_storage["status"] == "insufficient":
            blockers.append("DOCKER_STORAGE_INSUFFICIENT")
    if installed:
        blockers.append("ALREADY_INSTALLED")
        if installed.get("ambiguous"):
            blockers.append("INSTALLATION_AMBIGUOUS")
    public = public_installation(installed)
    can_update = (
        update_available(app, installed)
        and managed_installation(installed)
        and not bool(installed and installed.get("ambiguous"))
    )
    return {
        **app.to_dict(),
        "installation": public,
        "installable": not blockers,
        "installBlockers": blockers,
        "updateAvailable": can_update,
    }


def build_resource_preflight(
    architecture: str,
    nas_root: Path | None,
    app: HubApp,
    snapshot: HubRuntimeSnapshot,
    app_view: dict[str, Any],
) -> dict[str, Any]:
    artifact = install_artifact(app)
    installed = snapshot.by_app_id.get(app.id)
    own_ports = set(installed.get("_ports") or ()) if installed else set()
    ports = []
    for port in artifact_ports(app):
        key = (port.host, port.protocol)
        count = snapshot.port_counts.get(key, 0)
        own_count = 1 if key in own_ports else 0
        status = "conflict" if count > own_count else "owned" if own_count else "available"
        ports.append({**port.to_dict(), "status": status})

    service_count = 0
    memory_limit_mib = 0
    pids_limit = 0
    shm_limit_mib = 0
    healthchecked_services = 0
    app_data_volumes = 0
    nas_volumes = 0
    snapshot_volumes = 0
    nas_access = "none"
    host_network = False
    one_time_credentials = 0
    if artifact is not None and app.package is not None:
        service_count = 1
        memory_limit_mib = app.package.runtime.memory_mib
        pids_limit = app.package.runtime.pids
        shm_limit_mib = app.package.runtime.shm_size_mib
        app_data_volumes = sum(volume.source == "app-data" for volume in app.package.volumes)
        nas_mounts = [volume for volume in app.package.volumes if volume.source == "nas-root"]
        nas_volumes = len(nas_mounts)
        snapshot_volumes = sum(
            volume.source == "app-data" and not volume.read_only
            for volume in app.package.volumes
        )
        if nas_mounts:
            nas_access = (
                "read-write"
                if any(not volume.read_only for volume in nas_mounts)
                else "read-only"
            )
    elif artifact is not None and app.bundle is not None:
        service_count = len(app.bundle.services)
        memory_limit_mib = sum(service.runtime.memory_mib for service in app.bundle.services)
        pids_limit = sum(service.runtime.pids for service in app.bundle.services)
        shm_limit_mib = sum(service.runtime.shm_size_mib for service in app.bundle.services)
        healthchecked_services = sum(
            service.healthcheck is not None for service in app.bundle.services
        )
        app_data_volumes = sum(volume.source == "app-data" for volume in app.bundle.volumes)
        nas_names = {
            volume.name for volume in app.bundle.volumes if volume.source == "nas-data"
        }
        nas_volumes = len(nas_names)
        snapshot_volumes = len(app.bundle.upgrade_policy.snapshot_volumes)
        if nas_names:
            nas_access = (
                "read-write"
                if any(
                    mount.volume in nas_names and not mount.read_only
                    for service in app.bundle.services
                    for mount in service.mounts
                )
                else "read-only"
            )
        host_network = any(service.network_mode == "host" for service in app.bundle.services)
        one_time_credentials = sum(secret.reveal_once for secret in app.bundle.secrets)

    required_providers = list(artifact_providers(app))
    providers_ready = set(required_providers) <= snapshot.providers
    architecture_status = (
        "unavailable"
        if artifact is None
        else "pass"
        if architecture in artifact.architectures
        else "fail"
    )
    port_status = "pass" if all(port["status"] != "conflict" for port in ports) else "fail"
    notices = []
    if host_network:
        notices.append("HOST_LAN")
    if nas_access == "read-write":
        notices.append("NAS_READ_WRITE")
    elif nas_access == "read-only":
        notices.append("NAS_READ_ONLY")
    if service_count > 1:
        notices.append("MULTI_SERVICE")
    if one_time_credentials:
        notices.append("ONE_TIME_CREDENTIALS")
    nas_cap = nas_capacity(nas_root, requested=bool(nas_volumes))
    image_storage = image_storage_preflight(architecture, app, snapshot)

    return {
        "schema": RESOURCE_PREFLIGHT_SCHEMA,
        "readyForInstall": app_view["installable"],
        "blockingIssues": list(app_view["installBlockers"]),
        "checks": [
            {
                "id": "architecture",
                "status": architecture_status,
                "blocking": True,
            },
            {
                "id": "docker-runtime",
                "status": "pass" if snapshot.available else "fail",
                "blocking": True,
            },
            {
                "id": "docker-storage",
                "status": {
                    "sufficient": "pass",
                    "insufficient": "fail",
                }.get(image_storage["status"], image_storage["status"]),
                "blocking": True,
            },
            {"id": "ports", "status": port_status, "blocking": True},
            {
                "id": "providers",
                "status": "pass" if providers_ready else "fail",
                "blocking": True,
            },
            {
                "id": "nas-capacity",
                "status": nas_cap["status"],
                "blocking": False,
            },
        ],
        "runtime": {
            "serviceCount": service_count,
            "memoryLimitMiB": memory_limit_mib,
            "pidsLimit": pids_limit,
            "shmLimitMiB": shm_limit_mib,
            "healthcheckedServices": healthchecked_services,
        },
        "network": {
            "mode": "host" if host_network else "bridge",
            "ports": ports,
            "requiredProviders": required_providers,
            "providersReady": providers_ready,
        },
        "storage": {
            "appDataVolumes": app_data_volumes,
            "nasVolumes": nas_volumes,
            "nasAccess": nas_access,
            "snapshotVolumes": snapshot_volumes,
            "nasCapacity": nas_cap,
            "imageStorage": image_storage,
        },
        "notices": notices,
    }


def blocker_message(code: str, app: HubApp) -> str:
    return {
        "PACKAGE_NOT_PUBLISHED": f"{app.name_zh} 的受信安装包尚未发布",
        "ARCHITECTURE_UNSUPPORTED": "当前设备架构不在此应用的支持范围内",
        "DOCKER_RUNTIME_UNAVAILABLE": "Docker 受限控制服务当前不可用",
        "DOCKER_STORAGE_UNAVAILABLE": "无法核对 Docker 数据盘余量，请先检查受限控制服务的数据根挂载",
        "DOCKER_STORAGE_INSUFFICIENT": "Docker 数据盘余量不足，无法安全拉取和展开应用镜像",
        "PORT_IN_USE": "应用所需端口已被其他服务占用",
        "ALREADY_INSTALLED": "应用已经安装",
        "NOT_INSTALLED": "应用尚未安装",
        "INSTALLATION_AMBIGUOUS": "检测到多个同名受管容器，需要先在 Docker 管理页处理",
        "INSTALLATION_NOT_MANAGED": "当前容器不是由 ECHO Hub 完整管理，不能自动变更",
        "ALREADY_CURRENT": "应用已经是目录中的当前版本",
        "UPGRADE_PATH_UNSUPPORTED": "当前版本不能直接升级到目录版本，需要逐个大版本迁移",
        "REQUIRED_PROVIDER_UNAVAILABLE": "当前设备的局域网发现服务尚未就绪",
        "RUNTIME_STATE_UNAVAILABLE": "无法安全确认全部受管服务，已停止自动控制",
        "ALREADY_RUNNING": "全部受管服务已经在运行",
        "ALREADY_STOPPED": "全部受管服务已经停止",
    }.get(code, code)
