"""Persistent install, enable, disable, uninstall, and config mixin for PluginHub."""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import TYPE_CHECKING, Any

from runtime.platform.io import atomic_write_json

if TYPE_CHECKING:
    import threading

    from runtime.platform.plugins.plugin_base import ModuleContext, ModulePlugin
    from runtime.platform.plugins.workbench_activation import WorkbenchActivationStore

_LOG = logging.getLogger("echo.platform.plugin_hub")
_EXTERNAL_STATE_SCHEMA = "echo.external_plugin_runtime_state.v1"


class _PluginHubLifecycleMixin:
    """Persistent installation, enablement, activation, and plugin config persistence."""

    if TYPE_CHECKING:
        _lock_internal: threading.RLock
        _activation_store: WorkbenchActivationStore
        _plugins: dict[str, ModulePlugin]
        _started: set[str]
        _contexts: dict[str, ModuleContext]
        _external_state_path: Path
        _bundled_dir: Path | None

        def discover(self) -> list[dict[str, Any]]: ...
        def load(self, name: str) -> ModulePlugin | None: ...
        def unload(self, name: str) -> bool: ...
        def start(self, name: str) -> bool: ...
        def activate_plugin(self, name: str) -> dict[str, Any]: ...

    def migrate_optional_plugins(self) -> list[str]:
        """Apply the one-time upgrade rule for on-demand seeds before startup loads."""
        return self._activation_store.migrate_optional_plugins()

    def install_plugin(
        self,
        name: str,
        *,
        enabled: bool = True,
        restore_data: bool = False,
        recovery_id: str | None = None,
    ) -> dict[str, Any]:
        """Activate a factory seed and, when enabled, load it immediately."""

        with self._lock_internal:
            self._require_factory_plugin(name)
            previous = self._activation_store.state(name)
            result = self._activation_store.install(
                name,
                enabled=enabled,
                restore_data=restore_data,
                recovery_id=recovery_id,
            )
            try:
                if enabled:
                    self._activate_runtime(name)
            except Exception:
                self.unload(name)
                self._activation_store.restore_state(name, previous)
                raise
            return self._lifecycle_result(name, result)

    def enable_plugin(self, name: str) -> dict[str, Any]:
        """Persist enablement and make the plugin live without a restart."""

        with self._lock_internal:
            # A source checkout may contain a legacy factory activation entry
            # for a workbench whose reviewed package is delivered remotely.
            # Once that package is installed under the external plugin root,
            # its manifest is authoritative and it must use the external
            # lifecycle instead of the immutable factory lifecycle.
            candidate = next((item for item in self.discover() if item["id"] == name), None)
            if candidate is not None and not candidate.get("bundled"):
                return self._enable_external_plugin(name)
            if not self._activation_store.is_factory(name):
                return self._enable_external_plugin(name)
            self._require_factory_plugin(name)
            previous = self._activation_store.state(name)
            result = self._activation_store.enable(name)
            try:
                self._activate_runtime(name)
            except Exception:
                self.unload(name)
                self._activation_store.restore_state(name, previous)
                raise
            return self._lifecycle_result(name, result)

    def upgrade_plugin(self, name: str) -> dict[str, Any]:
        """Refresh a factory implementation without changing enablement or data."""
        with self._lock_internal:
            self._require_factory_plugin(name)
            previous = self._activation_store.state(name)
            if not previous["installed"]:
                raise ValueError(f"plugin is not installed: {name}")
            self.unload(name)
            try:
                return self.install_plugin(name, enabled=previous["enabled"])
            except Exception:
                self._activation_store.restore_state(name, previous)
                if previous["enabled"]:
                    self._activate_runtime(name)
                raise

    def disable_plugin(self, name: str) -> dict[str, Any]:
        """Stop/unload a plugin and persist its disabled state."""

        with self._lock_internal:
            # See ``enable_plugin``: an installed remote package wins over a
            # stale bundled factory registration with the same runtime id.
            candidate = next((item for item in self.discover() if item["id"] == name), None)
            if candidate is not None and not candidate.get("bundled"):
                return self._disable_external_plugin(name)
            if not self._activation_store.is_factory(name):
                return self._disable_external_plugin(name)
            self._require_factory_plugin(name)
            state = self._activation_store.state(name)
            if not state["installed"]:
                raise ValueError(f"workbench is not installed: {name}")
            was_loaded = name in self._plugins
            was_started = name in self._started
            if was_loaded:
                self.unload(name)
            try:
                result = self._activation_store.disable(name)
            except Exception:
                if was_loaded:
                    self.load(name)
                    if was_started:
                        self.start(name)
                raise
            return self._lifecycle_result(name, result)

    def _enable_external_plugin(self, name: str) -> dict[str, Any]:
        candidate = next(
            (item for item in self.discover() if item["id"] == name and not item["bundled"]),
            None,
        )
        if candidate is None:
            raise KeyError(f"external plugin is unavailable: {name}")
        previous = self._external_activation(name)
        self._write_external_enabled(name, True)
        try:
            self._activate_runtime(name)
        except Exception:
            self.unload(name)
            self._write_external_enabled(name, bool(previous["enabled"]))
            raise
        return self._external_lifecycle_result(name)

    def _disable_external_plugin(self, name: str) -> dict[str, Any]:
        candidate = next(
            (item for item in self.discover() if item["id"] == name and not item["bundled"]),
            None,
        )
        if candidate is None:
            raise KeyError(f"external plugin is unavailable: {name}")
        previous = self._external_activation(name)
        was_loaded = name in self._plugins
        was_started = name in self._started
        if was_loaded:
            self.unload(name)
        try:
            self._write_external_enabled(name, False)
        except Exception:
            self._write_external_enabled(name, bool(previous["enabled"]))
            if was_loaded:
                self.load(name)
                if was_started:
                    self.start(name)
            raise
        return self._external_lifecycle_result(name)

    def _external_lifecycle_result(self, name: str) -> dict[str, Any]:
        state = self._external_activation(name)
        return {
            "ok": True,
            "plugin_id": name,
            "installed": True,
            "enabled": bool(state["enabled"]),
            "loaded": name in self._plugins,
            "started": name in self._started,
            "source": "external",
            "activation_path": str(self._external_state_path),
            "recoveries": [],
            "restart_required": False,
        }

    def _external_activation(self, name: str) -> dict[str, Any]:
        enabled = True
        error = None
        if self._external_state_path.exists():
            try:
                payload = json.loads(self._external_state_path.read_text(encoding="utf-8"))
                if (
                    not isinstance(payload, dict)
                    or payload.get("schema") != _EXTERNAL_STATE_SCHEMA
                    or not isinstance(payload.get("plugins"), dict)
                ):
                    raise ValueError("unsupported state schema")
                row = payload["plugins"].get(name)
                if isinstance(row, dict) and "enabled" in row:
                    enabled = row.get("enabled") is True
            except (OSError, UnicodeDecodeError, json.JSONDecodeError, ValueError):
                enabled = False
                error = "invalid_external_runtime_state"
        return {
            "installed": True,
            "enabled": enabled,
            "source": "external",
            "activation_path": str(self._external_state_path),
            "data_path": None,
            "recoveries": [],
            "error": error,
        }

    def _write_external_enabled(self, name: str, enabled: bool) -> None:
        payload: dict[str, Any] = {"schema": _EXTERNAL_STATE_SCHEMA, "plugins": {}}
        if self._external_state_path.exists():
            try:
                current = json.loads(self._external_state_path.read_text(encoding="utf-8"))
            except (OSError, UnicodeDecodeError, json.JSONDecodeError):
                current = None
            if (
                isinstance(current, dict)
                and current.get("schema") == _EXTERNAL_STATE_SCHEMA
                and isinstance(current.get("plugins"), dict)
            ):
                payload = current
        payload["plugins"][name] = {"enabled": bool(enabled)}
        self._external_state_path.parent.mkdir(parents=True, exist_ok=True)
        atomic_write_json(self._external_state_path, payload, sort_keys=True)

    def uninstall_plugin(
        self,
        name: str,
        *,
        data_policy: str = "keep",
        confirm_data_move: bool = False,
    ) -> dict[str, Any]:
        """Deactivate a factory seed; keep works unless trash is explicit."""

        with self._lock_internal:
            self._require_factory_plugin(name)
            state = self._activation_store.state(name)
            if not state["installed"]:
                raise ValueError(f"workbench is not installed: {name}")
            was_loaded = name in self._plugins
            was_started = name in self._started
            if was_loaded:
                self.unload(name)
            try:
                result = self._activation_store.uninstall(
                    name,
                    data_policy=data_policy,
                    confirm_data_move=confirm_data_move,
                )
            except Exception:
                if was_loaded:
                    self.load(name)
                    if was_started:
                        self.start(name)
                raise
            return self._lifecycle_result(name, result)

    def _activate_runtime(self, name: str) -> None:
        self.activate_plugin(name)

    def _require_factory_plugin(self, name: str) -> None:
        if not self._activation_store.is_factory(name):
            raise KeyError(f"plugin does not support persistent lifecycle: {name}")
        candidate = next((item for item in self.discover() if item["id"] == name), None)
        if candidate is None or not candidate.get("bundled"):
            raise KeyError(f"factory plugin is unavailable: {name}")

    def _lifecycle_result(self, name: str, result: dict[str, Any]) -> dict[str, Any]:
        state = self._activation_store.state(name)
        return {
            **result,
            "ok": True,
            "plugin_id": name,
            "installed": state["installed"],
            "enabled": state["enabled"],
            "loaded": name in self._plugins,
            "started": name in self._started,
            "source": "factory",
            "activation_path": state["activation_path"],
            "recoveries": state["recoveries"],
            "restart_required": False,
        }

    # ── Config management ──────────────────────────────────────

    def get_plugin_config(self, name: str) -> dict[str, Any]:
        """Return the current config for a loaded plugin."""
        instance = self._plugins.get(name)
        runtime_getter = getattr(instance, "get_runtime_config", None) if instance else None
        if callable(runtime_getter):
            return dict(runtime_getter())
        ctx = self._contexts.get(name)
        if ctx is None:
            return {}
        return dict(ctx.config)

    def update_plugin_config(self, name: str, config: dict[str, Any]) -> bool:
        """Update plugin config and persist to plugin.yaml."""
        instance = self._plugins.get(name)
        runtime_updater = getattr(instance, "update_runtime_config", None) if instance else None
        if callable(runtime_updater):
            return bool(runtime_updater(config))
        ctx = self._contexts.get(name)
        if ctx is None:
            return False
        if self._bundled_dir is not None and Path(ctx.plugin_dir).is_relative_to(self._bundled_dir):
            _LOG.warning("Bundled plugin config is read-only: %s", name)
            return False
        ctx.config.update(config)

        # Persist to plugin.yaml
        plugin_dir = Path(ctx.plugin_dir)
        manifest_path = plugin_dir / "plugin.yaml"
        if manifest_path.exists():
            try:
                import yaml

                raw = yaml.safe_load(manifest_path.read_text(encoding="utf-8"))
                if isinstance(raw, dict):
                    raw["config"] = ctx.config
                    manifest_path.write_text(
                        yaml.dump(raw, default_flow_style=False, allow_unicode=True),
                        encoding="utf-8",
                    )
            except Exception as exc:
                _LOG.warning("Failed to persist config for %s: %s", name, exc)

        _LOG.info("Config updated for plugin %s", name)
        return True
