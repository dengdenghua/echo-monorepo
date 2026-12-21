"""Lifecycle status builders extracted from `cloud_catalog.py`."""

from __future__ import annotations

from typing import Any


def _trust_summary_from_record(trust_record: dict[str, Any]) -> dict[str, Any]:
    """Normalize a verified trust record into the public status trust payload."""
    publisher_verified = trust_record.get("publisher_verified") is True
    trust: dict[str, Any] = {
        "level": "publisher" if publisher_verified else "local_integrity",
        "integrity_verified": True,
        "publisher_verified": publisher_verified,
    }
    publisher_id = str(trust_record.get("publisher_id") or "").strip()
    if publisher_id:
        trust["publisher_id"] = publisher_id
    return trust


def build_factory_seed_status(
    *,
    package_id: str,
    catalog_id: str,
    kind: str,
    item: dict[str, Any],
    activation_store: Any,
) -> dict[str, Any]:
    """Build lifecycle status payload for a factory-seeded workbench plugin."""
    state = activation_store.state(package_id)
    if state.get("error"):
        lifecycle_state = "broken"
    elif not state["installed"]:
        lifecycle_state = "available"
    elif not state["enabled"]:
        lifecycle_state = "disabled"
    else:
        lifecycle_state = "enabled"
    return {
        "plugin_id": package_id,
        "catalog_id": catalog_id,
        "kind": kind,
        "source": "factory",
        "installed": bool(state["installed"]),
        "enabled": bool(state["enabled"]),
        "lifecycle_state": lifecycle_state,
        "version": state.get("version") or item.get("version"),
        "path": state.get("factory_path"),
        "data_path": state.get("data_path"),
        "recoveries": state.get("recoveries", []),
        "error": state.get("error"),
        "trust": {
            "level": "system",
            "integrity_verified": False,
            "publisher_verified": False,
        },
        "compatibility": {"status": "compatible", "host_api": None},
        "permissions_granted": [],
        "permission_review_required": False,
        "permission_active": bool(state["enabled"]),
        "release_summary": str(item.get("release_summary") or "").strip(),
    }


def _inspect_installed_workbench_status(
    catalog: Any,
    *,
    package_id: str,
    item: dict[str, Any],
    enabled: bool,
    lifecycle_state: str,
    release_summary: str,
    workbench_package_store_cls: Any,
) -> dict[str, Any]:
    """Verify integrity and host compatibility for an installed workbench plugin."""
    install_root = catalog.PLUGIN_INSTALL_ROOT / "workbench"
    error: str | None = None
    installed_version: str | None = None
    trust = {
        "level": "unverified",
        "integrity_verified": False,
        "publisher_verified": False,
    }
    compatibility: dict[str, Any] = {"status": "not_checked", "host_api": None}
    try:
        package_store = workbench_package_store_cls(install_root)
        manifest = package_store.load_manifest(package_id)
        trust_record = package_store.verify_installed_integrity(package_id)
        installed_version = manifest.version
        release_summary = manifest.release_summary
    except (FileNotFoundError, ValueError) as exc:
        return {
            "lifecycle_state": "broken",
            "enabled": False,
            "error": str(exc),
            "installed_version": installed_version,
            "release_summary": release_summary,
            "trust": trust,
            "compatibility": compatibility,
        }

    trust = _trust_summary_from_record(trust_record)
    try:
        catalog._validate_workbench_compatibility(
            manifest,
            install_root=install_root,
            installed=True,
        )
    except (FileNotFoundError, ValueError) as exc:
        lifecycle_state = "broken"
        enabled = False
        error = str(exc)
        compatibility = {"status": "incompatible", "host_api": manifest.host_api}
    else:
        compatibility = {"status": "compatible", "host_api": manifest.host_api}
        catalog_version = str(item.get("version") or "").strip()
        if (
            enabled
            and catalog_version
            and catalog._version_is_newer(catalog_version, installed_version)
        ):
            lifecycle_state = "update_available"

    return {
        "lifecycle_state": lifecycle_state,
        "enabled": enabled,
        "error": error,
        "installed_version": installed_version,
        "release_summary": release_summary,
        "trust": trust,
        "compatibility": compatibility,
    }


def _inspect_installed_marketplace_status(
    catalog: Any,
    *,
    package_id: str,
    install_kind: str,
    item: dict[str, Any],
    enabled: bool,
    lifecycle_state: str,
    release_summary: str,
    requirements: dict[str, Any],
    require_trusted: bool,
    verify_marketplace_package_trust_fn: Any,
) -> dict[str, Any]:
    """Verify integrity, skill projection, and compatibility for an installed codex/connector."""
    error: str | None = None
    installed_version: str | None = None
    trust = {
        "level": "unverified",
        "integrity_verified": False,
        "publisher_verified": False,
    }
    compatibility: dict[str, Any] = {"status": "not_checked", "host_api": None}
    try:
        package_path = catalog.PLUGIN_INSTALL_ROOT / install_kind / package_id
        if install_kind == "codex" and not package_path.is_dir():
            package_path = catalog.CODEX_CACHE_ROOT / package_id
        trust_record = verify_marketplace_package_trust_fn(
            package_path,
            package_kind=install_kind,
            plugin_id=package_id,
            require_trusted=require_trusted,
        )
        installed_version = str(trust_record["version"])
        release_summary = str(trust_record.get("release_summary") or "").strip()
        catalog._verify_marketplace_skill_projection(package_path, plugin_id=package_id)
    except (FileNotFoundError, ValueError) as exc:
        return {
            "lifecycle_state": "broken",
            "enabled": False,
            "error": str(exc),
            "installed_version": installed_version,
            "release_summary": release_summary,
            "trust": trust,
            "compatibility": compatibility,
            "requirements": requirements,
        }

    trust = _trust_summary_from_record(trust_record)
    requirements = {
        "permissions": list(trust_record.get("permissions") or []),
        "auth_modes": list(trust_record.get("auth_modes") or []),
        "dependencies": list(trust_record.get("dependencies") or []),
        "runtime_dependencies": list(trust_record.get("runtime_dependencies") or []),
        "connectors": list(item.get("connectors") or []),
    }
    try:
        catalog._validate_marketplace_compatibility(trust_record, plugin_id=package_id)
    except ValueError as exc:
        lifecycle_state = "broken"
        enabled = False
        error = str(exc)
        compatibility = {"status": "incompatible", "host_api": trust_record.get("host_api")}
    else:
        compatibility = {"status": "compatible", "host_api": trust_record.get("host_api")}

    catalog_version = str(item.get("version") or "").strip()
    if (
        lifecycle_state != "broken"
        and enabled
        and catalog_version
        and catalog._version_is_newer(catalog_version, installed_version)
    ):
        lifecycle_state = "update_available"

    return {
        "lifecycle_state": lifecycle_state,
        "enabled": enabled,
        "error": error,
        "installed_version": installed_version,
        "release_summary": release_summary,
        "trust": trust,
        "compatibility": compatibility,
        "requirements": requirements,
    }


def _resolve_marketplace_permission_status(
    permission_store: Any,
    *,
    package_id: str,
    required_permissions: list[str],
) -> tuple[list[str], bool, bool]:
    """Read granted marketplace permissions and whether review is still required."""
    try:
        permission_record = permission_store.get(package_id)
        permission_generation_current = permission_store.generation_current(package_id)
    except RuntimeError:
        return [], False, True
    if isinstance(permission_record, dict) and permission_generation_current:
        permission_granted = list(permission_record.get("granted") or [])
        permission_active = permission_record.get("active") is True
        review_required = set(required_permissions) != set(permission_granted)
        return permission_granted, permission_active, review_required
    return [], False, True


def build_cloud_plugin_status(
    catalog: Any,
    *,
    package_id: str,
    catalog_id: str,
    kind: str,
    item: dict[str, Any],
    is_installed: bool,
    data_store: Any,
    permission_store: Any,
    require_trusted: bool,
    workbench_package_store_cls: Any,
    verify_marketplace_package_trust_fn: Any,
) -> dict[str, Any]:
    """Build the full lifecycle status dictionary for a single cloud catalog plugin entry."""
    install_kind = (
        "codex" if kind == "plugin" else "workbench" if kind == "workbench" else "connector"
    )
    lifecycle_state = "enabled" if is_installed else "available"
    enabled = (
        catalog._workbench_package_enabled(package_id)
        if is_installed and install_kind == "workbench"
        else catalog._marketplace_package_enabled(package_id, plugin_kind=install_kind)
        if is_installed and install_kind in {"codex", "connector"}
        else is_installed
    )
    if is_installed and not enabled:
        lifecycle_state = "disabled"

    error: str | None = None
    installed_version: str | None = None
    release_summary = str(item.get("release_summary") or "").strip()
    trust: dict[str, Any] = {
        "level": "unverified" if is_installed else "catalog",
        "integrity_verified": False,
        "publisher_verified": False,
    }
    compatibility: dict[str, Any] = {"status": "not_checked", "host_api": None}
    requirements: dict[str, Any] = {
        "permissions": list(item.get("permissions") or []),
        "auth_modes": list(item.get("auth_modes") or []),
        "dependencies": list(item.get("dependencies") or []),
        "runtime_dependencies": list(item.get("runtime_dependencies") or []),
        "connectors": list(item.get("connectors") or []),
    }

    if is_installed and install_kind == "workbench":
        inspected = _inspect_installed_workbench_status(
            catalog,
            package_id=package_id,
            item=item,
            enabled=enabled,
            lifecycle_state=lifecycle_state,
            release_summary=release_summary,
            workbench_package_store_cls=workbench_package_store_cls,
        )
        lifecycle_state = inspected["lifecycle_state"]
        enabled = inspected["enabled"]
        error = inspected["error"]
        installed_version = inspected["installed_version"]
        release_summary = inspected["release_summary"]
        trust = inspected["trust"]
        compatibility = inspected["compatibility"]
    elif is_installed and install_kind in {"codex", "connector"}:
        inspected = _inspect_installed_marketplace_status(
            catalog,
            package_id=package_id,
            install_kind=install_kind,
            item=item,
            enabled=enabled,
            lifecycle_state=lifecycle_state,
            release_summary=release_summary,
            requirements=requirements,
            require_trusted=require_trusted,
            verify_marketplace_package_trust_fn=verify_marketplace_package_trust_fn,
        )
        lifecycle_state = inspected["lifecycle_state"]
        enabled = inspected["enabled"]
        error = inspected["error"]
        installed_version = inspected["installed_version"]
        release_summary = inspected["release_summary"]
        trust = inspected["trust"]
        compatibility = inspected["compatibility"]
        requirements = inspected["requirements"]

    rollback = None
    if is_installed:
        if install_kind == "workbench":
            rollback = catalog._latest_workbench_transaction(package_id)
        elif install_kind in {"codex", "connector"}:
            rollback = catalog._latest_marketplace_transaction(
                package_id,
                plugin_kind=install_kind,
            )

    permission_granted: list[str] = []
    permission_active = False
    permission_review_required = False
    if is_installed and install_kind in {"codex", "connector"}:
        permission_granted, permission_active, permission_review_required = (
            _resolve_marketplace_permission_status(
                permission_store,
                package_id=package_id,
                required_permissions=requirements["permissions"],
            )
        )

    return {
        "plugin_id": package_id,
        "catalog_id": catalog_id,
        "kind": kind,
        "source": "cloud",
        "installed": is_installed,
        "enabled": enabled,
        "lifecycle_state": lifecycle_state,
        "version": installed_version or item.get("version"),
        "available_version": item.get("version"),
        "path": str(catalog.PLUGIN_INSTALL_ROOT / install_kind / package_id)
        if is_installed
        else None,
        "data_path": None,
        "recoveries": data_store.recoveries(package_id) if install_kind == "workbench" else [],
        "error": error,
        "runtime_plugin": item.get("runtime_plugin"),
        "rollback_available": rollback is not None,
        "transaction_id": rollback.get("transaction_id") if rollback else None,
        "rollback_operation": rollback.get("operation") if rollback else None,
        "trust": trust,
        "compatibility": compatibility,
        **requirements,
        "permissions_granted": permission_granted,
        "permission_review_required": permission_review_required,
        "permission_active": permission_active,
        "release_summary": release_summary,
    }
