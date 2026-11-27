"""Manifest normalization and context assembly helpers for :mod:`plugin_hub`."""

from __future__ import annotations

import logging
from pathlib import Path
from typing import TYPE_CHECKING, Any

from runtime.platform.plugins.plugin_base import ModuleContext, ModulePlugin

if TYPE_CHECKING:
    from runtime.platform.plugins.plugin_loader import PluginManifest

_ACTIVATION_STARTUP = "startup"
_ACTIVATION_ON_DEMAND = "on_demand"


def _manifest_activation_mode(data: dict[str, Any]) -> str:
    """Normalize when executable plugin code may enter the host process.

    Existing manifests keep their startup behaviour. An invalid explicit
    value fails closed to on-demand activation so a typo cannot cause an
    optional plugin to be imported automatically during host startup.
    """

    raw = str(data.get("activation") or "").strip().lower().replace("-", "_")
    if not raw:
        return _ACTIVATION_STARTUP
    if raw in {_ACTIVATION_STARTUP, _ACTIVATION_ON_DEMAND}:
        return raw
    return _ACTIVATION_ON_DEMAND


def _normalize_manifest_identity(data: dict[str, Any]) -> dict[str, Any]:
    """Return a public manifest using current Echo contribution names.

    Early plugin builds used ``contributes.dsh``. Accept that key as an input
    alias so installed plugins remain loadable, but never expose it through the
    current PluginHub API. When both keys exist, the explicit current
    ``echo`` declaration wins.
    """

    normalized = dict(data)
    contributes = normalized.get("contributes")
    if isinstance(contributes, dict) and "dsh" in contributes:
        current = dict(contributes)
        legacy = current.pop("dsh")
        current.setdefault("echo", legacy)
        normalized["contributes"] = current
    return normalized


def build_plugin_manifest_and_context(
    name: str,
    plugin_dir: Path,
    manifest_data: dict[str, Any],
    instance: ModulePlugin,
    *,
    hub_logger: logging.Logger,
    skill_registry: Any,
    channel_manager: Any,
    fastapi_app: Any,
    event_bus: Any,
    service_bus: Any,
    tool_registry: Any,
    prompt_registry: Any,
    hook_registry: Any,
    jobs_registry: Any,
    contribution_registry: Any,
    activation_store: Any,
) -> tuple[PluginManifest, ModuleContext, Any | None] | None:
    """Build manifest, validate service bus dependencies, and construct ``ModuleContext``.

    Returns ``None`` if declared ``consumes`` cannot be satisfied on ``service_bus``.
    """
    from runtime.platform.plugins.plugin_loader import PluginManifest

    effective_config = dict(manifest_data.get("config", {}))
    manifest = PluginManifest(
        name=manifest_data.get("name", name),
        version=manifest_data.get("version", instance.version),
        description=manifest_data.get("description", instance.description),
        author=manifest_data.get("author", instance.author),
        config_schema=manifest_data.get("config_schema", {}),
        subscribes=manifest_data.get("subscribes", []),
        provides=manifest_data.get("provides", []),
        contributes=manifest_data.get("contributes", {}),
        permissions=manifest_data.get("permissions", []),
        host_api=manifest_data.get("host_api"),
        # Composition layer: a plugin may declare the services it
        # consumes. ``consumes`` is the canonical new key; legacy
        # ``requires`` is accepted for compatibility.
        requires=manifest_data.get("consumes", manifest_data.get("requires", [])),
    )

    block_manifest = None
    if service_bus is not None:
        from runtime.platform.process.block_manifest import BlockManifest

        block_manifest = BlockManifest.from_plugin_manifest(manifest)
        ok, missing = service_bus.can_bind(block_manifest)
        if not ok:
            hub_logger.warning(
                "Plugin %s blocked: missing services %s (declared consumes)",
                name,
                sorted(missing),
            )
            return None

    ctx = ModuleContext(
        plugin_name=name,
        plugin_dir=str(plugin_dir),
        manifest=manifest,
        logger=hub_logger.getChild(name),
        skill_registry=skill_registry,
        channel_manager=channel_manager,
        fastapi_app=fastapi_app,
        event_bus=event_bus,
        service_bus=service_bus,
        tool_registry=tool_registry,
        prompt_registry=prompt_registry,
        hook_registry=hook_registry,
        jobs_registry=jobs_registry,
        contribution_registry=contribution_registry,
        config=effective_config,
        data_dir=str(activation_store.data_path(name))
        if activation_store.is_factory(name)
        else None,
    )
    return manifest, ctx, block_manifest
