"""Bidirectional converter between ``echo.app.v1``, Mobile ``mini-app`` manifests, and ``echo.package.v1``."""

from __future__ import annotations

import re
from pathlib import PurePosixPath
from typing import Any

from runtime.platform.personal_apps import APP_PERMISSIONS
from runtime.platform.personal_apps import SCHEMA as SCHEMA_PERSONAL_APP

SCHEMA_PACKAGE = "echo.package.v1"
PACKAGE_KINDS = frozenset({"app", "mini-app", "plugin", "skill", "engine"})
PLATFORM_TARGETS = frozenset({"desktop", "web", "tv", "mobile"})

_SLUG_RE = re.compile(r"^[a-z][a-z0-9_-]{0,63}$")
_SEMVER_RE = re.compile(r"^\d+\.\d+\.\d+$")


def _validate_slug(value: Any, label: str = "package id") -> str:
    if not isinstance(value, str) or not _SLUG_RE.fullmatch(value.strip()):
        raise ValueError(f"{label} must be a lowercase slug (^[a-z][a-z0-9_-]{{0,63}}$)")
    return value.strip()


def _validate_name(value: Any) -> str:
    if not isinstance(value, str) or not value.strip() or len(value.strip()) > 120:
        raise ValueError("package name is required (max 120 characters)")
    return value.strip()


def _validate_version(value: Any) -> str:
    ver = str(value or "0.1.0").strip()
    if not _SEMVER_RE.fullmatch(ver):
        raise ValueError("package version must have major.minor.patch format")
    return ver


def _validate_description(value: Any) -> str:
    if value is None:
        return ""
    if not isinstance(value, str) or len(value) > 1000:
        raise ValueError("package description must be text (max 1000 characters)")
    return value


def validate_safe_entry(entry: Any, *, default: str = "index.html") -> str:
    """Ensure ``entry``/``page`` is a safe relative bundle path with no traversal or URI scheme."""
    if entry is None or (isinstance(entry, str) and not entry.strip()):
        return default
    if not isinstance(entry, str):
        raise ValueError("package entry must be a string")
    raw = entry.strip()
    if len(raw) > 256:
        raise ValueError("package entry is too long")
    if "\\" in raw or raw.startswith("/") or "://" in raw or ":" in raw.split("/", 1)[0]:
        raise ValueError("package entry must be a relative file path inside the bundle")
    parts = PurePosixPath(raw).parts
    if not parts or any(part in {".", "..", ""} for part in parts):
        raise ValueError("package entry cannot traverse directories")
    return "/".join(parts)


def _normalize_app_permissions(raw: Any) -> list[str]:
    if raw is None:
        return []
    if not isinstance(raw, list) or any(
        not isinstance(item, str) or item not in APP_PERMISSIONS for item in raw
    ):
        raise ValueError("supported app permissions: app.storage, task.request")
    return list(dict.fromkeys(raw))


def _capabilities_for_app_permissions(permissions: list[str]) -> dict[str, Any]:
    allow_device = ["storage"] if "app.storage" in permissions else []
    allow_tools = ["task.request"] if "task.request" in permissions else []
    return {
        "allow_hosts": [],
        "allow_tools": allow_tools,
        "allow_device": allow_device,
        "allow_pay": False,
    }


def personal_app_to_package(
    app_manifest: dict[str, Any],
    *,
    entry_url: str | None = None,
    icon: dict[str, str] | None = None,
) -> dict[str, Any]:
    """Lift a validated ``echo.app.v1`` manifest into a cross-platform ``echo.package.v1`` envelope."""
    if not isinstance(app_manifest, dict) or app_manifest.get("schema") != SCHEMA_PERSONAL_APP:
        raise ValueError("expected an echo.app.v1 manifest")
    app_id = _validate_slug(app_manifest.get("id"), "app id")
    name = _validate_name(app_manifest.get("name"))
    version = _validate_version(app_manifest.get("version", "0.1.0"))
    description = _validate_description(app_manifest.get("description", ""))
    entry = validate_safe_entry(app_manifest.get("entry"), default="index.html")
    if entry != "index.html":
        raise ValueError("personal app entry must be index.html")
    permissions = _normalize_app_permissions(app_manifest.get("permissions", []))

    pkg: dict[str, Any] = {
        "schema": SCHEMA_PACKAGE,
        "source_schema": SCHEMA_PERSONAL_APP,
        "id": app_id,
        "name": name,
        "version": version,
        "description": description,
        "kind": "app",
        "platforms": ["desktop", "web", "tv", "mobile"],
        "entry": entry,
        "permissions": permissions,
        "capabilities": _capabilities_for_app_permissions(permissions),
    }
    if entry_url:
        pkg["entry_url"] = entry_url
    if icon and isinstance(icon.get("icon"), str) and isinstance(icon.get("tone"), str):
        pkg["icon"] = {"icon": icon["icon"], "tone": icon["tone"]}
    return pkg


def personal_app_to_mobile_manifest(
    app_manifest: dict[str, Any],
    *,
    page: str | None = None,
) -> dict[str, Any]:
    """Project an ``echo.app.v1`` app into an Android ``PluginManifest`` (``type='mini-app'``)."""
    pkg = personal_app_to_package(app_manifest)
    resolved_page = validate_safe_entry(page if page is not None else pkg["entry"])
    caps = pkg["capabilities"]
    return {
        "id": pkg["id"],
        "name": pkg["name"],
        "version": pkg["version"],
        "type": "mini-app",
        "description": pkg["description"],
        "page": resolved_page,
        "permissions": list(pkg["permissions"]),
        "allow_hosts": [],
        "allow_tools": list(caps["allow_tools"]),
        "allow_device": list(caps["allow_device"]),
        "allow_pay": False,
    }


def mobile_manifest_to_personal_app(
    manifest: dict[str, Any],
    *,
    strict: bool = False,
) -> dict[str, Any]:
    """Convert an Android ``PluginManifest`` (``type='mini-app'``) to ``echo.app.v1``.

    With ``strict=False`` (default), mobile-only authority grants such as external
    ``allow_hosts`` or ``allow_pay`` are clamped out; with ``strict=True`` they raise
    ``ValueError``.
    """
    if not isinstance(manifest, dict):
        raise ValueError("manifest must be an object")
    if manifest.get("type") != "mini-app":
        raise ValueError("only type='mini-app' manifests can convert to echo.app.v1")

    app_id = _validate_slug(manifest.get("id"), "manifest id")
    name = _validate_name(manifest.get("name"))
    version = _validate_version(manifest.get("version", "0.1.0"))
    description = _validate_description(manifest.get("description", ""))
    entry = validate_safe_entry(manifest.get("page"), default="index.html")
    if strict and entry != "index.html":
        raise ValueError("echo.app.v1 strictly requires entry='index.html'")

    raw_perms = manifest.get("permissions", [])
    if not isinstance(raw_perms, list):
        raise ValueError("permissions must be a list")
    raw_tools = manifest.get("allow_tools", [])
    raw_device = manifest.get("allow_device", [])
    raw_hosts = manifest.get("allow_hosts", [])
    allow_pay = bool(manifest.get("allow_pay", False))

    if strict:
        if allow_pay:
            raise ValueError("echo.app.v1 does not permit allow_pay=true")
        if raw_hosts:
            raise ValueError("echo.app.v1 does not permit allow_hosts")
        if any(p not in APP_PERMISSIONS for p in raw_perms):
            raise ValueError("unsupported app permissions for echo.app.v1")
        if any(t != "task.request" for t in raw_tools):
            raise ValueError("unsupported allow_tools for echo.app.v1")
        if any(d != "storage" for d in raw_device):
            raise ValueError("unsupported allow_device for echo.app.v1")

    mapped_perms: list[str] = []
    if "app.storage" in raw_perms or "storage" in raw_device:
        mapped_perms.append("app.storage")
    if "task.request" in raw_perms or "task.request" in raw_tools:
        mapped_perms.append("task.request")

    return {
        "schema": SCHEMA_PERSONAL_APP,
        "id": app_id,
        "name": name,
        "description": description,
        "version": version,
        "entry": "index.html",
        "permissions": mapped_perms,
    }


def normalize_to_package(raw: dict[str, Any]) -> dict[str, Any]:
    """Normalize ``echo.package.v1``, ``echo.app.v1``, or Mobile ``PluginManifest`` into ``echo.package.v1``."""
    if not isinstance(raw, dict):
        raise ValueError("package payload must be an object")

    schema = raw.get("schema")
    if schema == SCHEMA_PERSONAL_APP:
        return personal_app_to_package(raw)

    if schema == SCHEMA_PACKAGE:
        pkg_id = _validate_slug(raw.get("id"))
        name = _validate_name(raw.get("name"))
        version = _validate_version(raw.get("version", "0.1.0"))
        description = _validate_description(raw.get("description", ""))
        kind = str(raw.get("kind") or "plugin").strip()
        if kind not in PACKAGE_KINDS:
            raise ValueError(f"unsupported package kind: {kind!r}")
        raw_platforms = raw.get("platforms") or ["desktop", "web", "mobile"]
        if not isinstance(raw_platforms, list) or not raw_platforms:
            raise ValueError("platforms must be a non-empty list")
        platforms = [
            p for p in dict.fromkeys(str(x).strip() for x in raw_platforms) if p in PLATFORM_TARGETS
        ]
        if not platforms:
            raise ValueError("platforms contained no supported targets")
        entry = validate_safe_entry(raw.get("entry"), default="index.html")
        perms = [str(p) for p in raw.get("permissions", []) if isinstance(p, str)]
        caps = raw.get("capabilities")
        if not isinstance(caps, dict):
            caps = _capabilities_for_app_permissions([p for p in perms if p in APP_PERMISSIONS])
        result: dict[str, Any] = {
            "schema": SCHEMA_PACKAGE,
            "source_schema": str(raw.get("source_schema") or SCHEMA_PACKAGE),
            "id": pkg_id,
            "name": name,
            "version": version,
            "description": description,
            "kind": kind,
            "platforms": platforms,
            "entry": entry,
            "permissions": list(dict.fromkeys(perms)),
            "capabilities": caps,
        }
        if isinstance(raw.get("entry_url"), str) and raw["entry_url"].strip():
            result["entry_url"] = raw["entry_url"].strip()
        if isinstance(raw.get("icon"), dict):
            result["icon"] = raw["icon"]
        return result

    # Mobile PluginManifest fallback
    manifest_type = str(raw.get("type") or "dex").strip()
    if manifest_type == "mini-app":
        pkg_id = _validate_slug(raw.get("id"), "manifest id")
        name = _validate_name(raw.get("name"))
        version = _validate_version(raw.get("version", "0.1.0"))
        description = _validate_description(raw.get("description", ""))
        entry = validate_safe_entry(raw.get("page"), default="index.html")
        perms = [str(p) for p in raw.get("permissions", []) if isinstance(p, str)]
        if "storage" in (raw.get("allow_device") or []) and "app.storage" not in perms:
            perms.append("app.storage")
        if "task.request" in (raw.get("allow_tools") or []) and "task.request" not in perms:
            perms.append("task.request")
        return {
            "schema": SCHEMA_PACKAGE,
            "source_schema": "echo.mobile.plugin.mini-app.v1",
            "id": pkg_id,
            "name": name,
            "version": version,
            "description": description,
            "kind": "mini-app",
            "platforms": ["mobile", "desktop", "web"],
            "entry": entry,
            "permissions": list(dict.fromkeys(perms)),
            "capabilities": {
                "allow_hosts": list(raw.get("allow_hosts") or []),
                "allow_tools": list(raw.get("allow_tools") or []),
                "allow_device": list(raw.get("allow_device") or []),
                "allow_pay": bool(raw.get("allow_pay", False)),
            },
        }

    if raw.get("id") and raw.get("name"):
        pkg_id = _validate_slug(raw.get("id"), "manifest id")
        name = _validate_name(raw.get("name"))
        version = _validate_version(raw.get("version", "0.1.0"))
        description = _validate_description(raw.get("description", ""))
        return {
            "schema": SCHEMA_PACKAGE,
            "source_schema": f"echo.mobile.plugin.{manifest_type}.v1",
            "id": pkg_id,
            "name": name,
            "version": version,
            "description": description,
            "kind": "plugin",
            "platforms": ["mobile"],
            "entry": validate_safe_entry(
                raw.get("page") or raw.get("dex_file"), default="index.html"
            ),
            "permissions": [str(p) for p in raw.get("permissions", []) if isinstance(p, str)],
            "capabilities": {
                "allow_hosts": list(raw.get("allow_hosts") or []),
                "allow_tools": list(raw.get("allow_tools") or []),
                "allow_device": list(raw.get("allow_device") or []),
                "allow_pay": bool(raw.get("allow_pay", False)),
            },
        }

    raise ValueError("unrecognized package or app manifest format")


__all__ = [
    "PACKAGE_KINDS",
    "PLATFORM_TARGETS",
    "SCHEMA_PACKAGE",
    "SCHEMA_PERSONAL_APP",
    "mobile_manifest_to_personal_app",
    "normalize_to_package",
    "personal_app_to_mobile_manifest",
    "personal_app_to_package",
    "validate_safe_entry",
]
