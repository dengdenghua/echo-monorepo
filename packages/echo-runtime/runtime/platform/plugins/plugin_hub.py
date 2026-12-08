"""PluginHub — pluggable module center manager.

Responsibilites
~~~~~~~~~~~~~~~
- Scan ``~/.echo/plugins/`` for ``plugin.yaml`` manifests
- Load plugins (parse manifest, import Python module, instantiate ModulePlugin)
- Manage lifecycle: load → start → stop → unload
- Automatically mount webhook routes declared in ``plugin.yaml``
- Persist plugin configuration back to ``plugin.yaml``
- Provide query APIs for the frontend management router

Relationship with ``PluginLoader``
~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~
``PluginLoader`` (in ``plugin_loader.py``) manages low-level Python
import and lifecycle for ``EchoPlugin`` instances.  ``PluginHub``
is a higher-level wrapper that adds SkillRegistry / ChannelManager /
FastAPI integration.  ``PluginHub`` is the entry point for the new
pluggable module architecture; ``PluginLoader`` remains for backwards
compatibility with legacy ``EchoPlugin``-based plugins.
"""

from __future__ import annotations

import importlib
import importlib.util
import logging
import sys
import threading
from contextlib import suppress
from pathlib import Path
from typing import Any

from runtime.platform.plugins._plugin_hub_helpers import (
    _ACTIVATION_STARTUP,
    _manifest_activation_mode,
    build_plugin_manifest_and_context,
)
from runtime.platform.plugins._plugin_hub_lifecycle_mixin import (
    _EXTERNAL_STATE_SCHEMA as _EXTERNAL_STATE_SCHEMA,
)
from runtime.platform.plugins._plugin_hub_lifecycle_mixin import (
    _PluginHubLifecycleMixin,
)
from runtime.platform.plugins._plugin_hub_surface_mixin import (
    _PluginHubSurfaceMixin,
)
from runtime.platform.plugins.contribution_registry import ContributionRegistry
from runtime.platform.plugins.plugin_base import ModuleContext, ModulePlugin
from runtime.platform.plugins.reversibility import PluginEffectScope
from runtime.platform.plugins.workbench_activation import WorkbenchActivationStore

_LOG = logging.getLogger("echo.platform.plugin_hub")

# Default plugin directory
_DEFAULT_PLUGIN_DIR = Path.home() / ".echo" / "plugins"
_DEFAULT_BUNDLED_PLUGIN_DIR = Path(__file__).resolve().parent / "bundled"


class PluginHub(_PluginHubLifecycleMixin, _PluginHubSurfaceMixin):
    """Singleton plugin hub — manages plugin discovery, loading, and lifecycle."""

    _instance: PluginHub | None = None
    _lock = threading.Lock()

    @classmethod
    def get(cls) -> PluginHub:
        if cls._instance is None:
            with cls._lock:
                if cls._instance is None:
                    cls._instance = cls()
        return cls._instance

    @classmethod
    def reset(cls) -> None:
        """Reset singleton (for testing)."""
        with cls._lock:
            if cls._instance is not None:
                cls._instance.stop_all()
                cls._instance.unload_all()
            cls._instance = None

    def __init__(
        self,
        plugin_dir: str | Path | None = None,
        *,
        bundled_plugin_dir: str | Path | None = None,
        skill_registry: Any = None,
        channel_manager: Any = None,
        fastapi_app: Any = None,
        event_bus: Any = None,
        service_bus: Any = None,
        tool_registry: Any = None,
        prompt_registry: Any = None,
        hook_registry: Any = None,
        jobs_registry: Any = None,
        contribution_registry: ContributionRegistry | None = None,
        activation_root: str | Path | None = None,
        data_root: str | Path | None = None,
    ) -> None:
        """Create the hub.

        ``service_bus`` (a :class:`~runtime.platform.process.service_bus.ServiceBus`)
        is the composition-layer socket. When provided, ``load_all`` resolves a
        topological load order from each plugin's ``provides``/``consumes`` and
        every loaded plugin's provided services become queryable through the
        bus. When omitted (the default), the hub keeps today's behaviour
        exactly — existing plugins are unaffected.
        """
        self._dir = Path(plugin_dir) if plugin_dir else _DEFAULT_PLUGIN_DIR
        self._bundled_dir = (
            Path(bundled_plugin_dir)
            if bundled_plugin_dir is not None
            else (_DEFAULT_BUNDLED_PLUGIN_DIR if plugin_dir is None else None)
        )
        self._skill_registry = skill_registry
        self._channel_manager = channel_manager
        self._fastapi_app = fastapi_app
        self._event_bus = event_bus
        self._service_bus = service_bus
        self._tool_registry = tool_registry
        self._prompt_registry = prompt_registry
        self._hook_registry = hook_registry
        self._jobs_registry = jobs_registry
        self._contribution_registry = contribution_registry or ContributionRegistry()
        self._activation_store = WorkbenchActivationStore(
            root=activation_root,
            data_root=data_root,
            factory_root=self._bundled_dir or _DEFAULT_BUNDLED_PLUGIN_DIR,
        )
        self._external_state_path = self._dir / "workbench" / ".runtime-state.json"

        # Loaded plugin instances: name -> ModulePlugin
        self._plugins: dict[str, ModulePlugin] = {}
        # Runtime contexts: name -> ModuleContext
        self._contexts: dict[str, ModuleContext] = {}
        # Mounted webhook routers: name -> APIRouter
        self._routers: dict[str, Any] = {}
        # Exact FastAPI route objects registered while each plugin loaded.
        # Removing by identity avoids touching routes owned by the host app.
        self._plugin_routes: dict[str, list[Any]] = {}
        # Cordis-style LIFO reversible side-effect scopes per loaded plugin.
        self._effect_scopes: dict[str, PluginEffectScope] = {}
        # Plugins whose on_start hook completed.
        self._started: set[str] = set()
        # External plugins use top-level import names for backward
        # compatibility. Track them so disable/reload never reuses stale code
        # from ``sys.modules`` (or a same-named plugin from another root).
        self._external_module_names: set[str] = set()
        # Internal lock for thread safety
        self._lock_internal = threading.RLock()

    # ── Discovery ──────────────────────────────────────────────

    def discover(self) -> list[dict[str, Any]]:
        """Scan the plugin directory and return metadata for all manifests.

        This only reads ``plugin.yaml`` files — it does not load any code.
        """
        results: list[dict[str, Any]] = []
        seen: set[str] = set()
        for base, bundled in self._plugin_roots():
            if not base.exists():
                continue
            for item in sorted(base.iterdir()):
                if not item.is_dir():
                    continue
                manifest_data = self._read_manifest_file(item)
                if manifest_data is None:
                    continue
                # Remote-only source trees remain available to the content-pack
                # builder but must never execute from the immutable host build.
                # Once installed under plugins/workbench they are ordinary
                # external plugins and are discovered normally.
                if bundled and manifest_data.get("delivery") == "remote":
                    continue
                pname = manifest_data.get("name", item.name)
                if pname in seen:
                    continue
                seen.add(pname)
                # ``display_name``(可选,中文/本地化名)折进 ``name`` 供前端展示;
                # ``id`` 永远是 ASCII 模块名(import 与生命周期 API 用它)。
                display = str(manifest_data.get("display_name") or "").strip()
                if bundled and self._activation_store.is_factory(pname):
                    activation = self._activation_store.state(pname)
                elif not bundled:
                    activation = self._external_activation(pname)
                else:
                    activation = {
                        "installed": True,
                        "enabled": True,
                        "source": "bundled",
                        "activation_path": None,
                        "data_path": None,
                        "recoveries": [],
                        "error": None,
                    }
                results.append(
                    {
                        "id": pname,
                        "name": display or pname,
                        "display_name": display,
                        "version": manifest_data.get("version", "0.1.0"),
                        "description": manifest_data.get("description", ""),
                        "author": manifest_data.get("author", ""),
                        "tags": manifest_data.get("tags", []),
                        "activation": _manifest_activation_mode(manifest_data),
                        "dir": str(item),
                        "bundled": bundled,
                        "optional": bundled and self._activation_store.is_optional(pname),
                        "loaded": pname in self._plugins,
                        "started": pname in self._started,
                        "installed": bool(activation["installed"]),
                        "enabled": bool(activation["enabled"]),
                        "source": activation["source"],
                        "activation_path": activation.get("activation_path"),
                        "data_path": activation.get("data_path"),
                        "installed_version": activation.get("installed_version"),
                        "recoveries": activation.get("recoveries", []),
                        "activation_error": activation.get("error"),
                    }
                )
        return results

    # ── Load ───────────────────────────────────────────────────

    def load(self, name: str) -> ModulePlugin | None:
        """Load a single plugin by name.

        1. Parse ``plugin.yaml``
        2. Import ``__init__.py`` and find ``ModulePlugin`` subclass
        3. Instantiate, build ``ModuleContext``, call ``on_load()``
        """
        with self._lock_internal:
            # PluginHub imports arbitrary third-party Python into the API
            # process and gives it SkillRegistry, ChannelManager, FastAPI and
            # EventBus handles.  There is no worker boundary today, so a
            # shared/commercial deployment must fail closed instead of
            # treating operator-only lifecycle routes as process isolation.
            from runtime.safety.sandboxing.sandbox import commercial_execution_mode

            if commercial_execution_mode():
                _LOG.error(
                    "Plugin %s rejected: in-process plugin loading is disabled "
                    "in shared/commercial mode until an isolated worker runtime "
                    "is configured",
                    name,
                )
                return None

            if name in self._plugins:
                return self._plugins[name]

            candidate = next((item for item in self.discover() if item["id"] == name), None)
            if candidate is None:
                _LOG.warning("Plugin directory not found: %s", name)
                return None
            if not candidate["installed"]:
                _LOG.warning("Plugin %s is not installed", name)
                return None
            if not candidate["enabled"]:
                _LOG.warning("Plugin %s is disabled", name)
                return None
            plugin_dir = Path(candidate["dir"])
            if not plugin_dir.is_dir():
                _LOG.warning("Plugin directory not found: %s", plugin_dir)
                return None

            # 1. Parse manifest
            manifest_data = self._read_manifest_file(plugin_dir)
            if manifest_data is None:
                _LOG.warning("No plugin.yaml found in %s", plugin_dir)
                return None

            # 2. Import module. Bundled plugins live inside the canonical
            # ``runtime.platform.plugins.bundled`` package, which matters in a
            # frozen desktop build: PyInstaller keeps Python modules in its
            # PYZ archive while materialising plugin.yaml/page assets on disk.
            # Requiring a physical __init__.py or importing the plugin as a
            # top-level package therefore makes a discoverable bundled plugin
            # impossible to load after packaging. Third-party plugin folders
            # keep the legacy file-based import path.
            init_file = plugin_dir / "__init__.py"
            try:
                bundled = bool(
                    self._bundled_dir is not None
                    and plugin_dir.resolve().parent == self._bundled_dir.resolve()
                )
                canonical_name = f"runtime.platform.plugins.bundled.{name}"
                try:
                    canonical_spec = importlib.util.find_spec(canonical_name) if bundled else None
                except (ImportError, ModuleNotFoundError, ValueError):
                    canonical_spec = None

                if canonical_spec is not None:
                    mod = importlib.import_module(canonical_name)
                else:
                    if not init_file.exists():
                        _LOG.warning("Plugin %s missing __init__.py", name)
                        return None
                    self._evict_external_module(name)
                    # Package ids are user-facing archive/directory names and
                    # may legitimately contain a dash (for example
                    # ``paper-trading``), while Python runtime ids cannot.
                    # Load the package from its validated manifest path under
                    # the runtime id instead of assuming both ids are equal.
                    external_spec = importlib.util.spec_from_file_location(
                        name,
                        init_file,
                        submodule_search_locations=[str(plugin_dir)],
                    )
                    if external_spec is None or external_spec.loader is None:
                        raise ImportError(f"cannot create import spec for plugin: {name}")
                    mod = importlib.util.module_from_spec(external_spec)
                    sys.modules[name] = mod
                    self._external_module_names.add(name)
                    try:
                        external_spec.loader.exec_module(mod)
                    except Exception:
                        self._evict_external_module(name)
                        raise
            except Exception as exc:
                _LOG.error("Failed to import plugin %s: %s", name, exc)
                return None

            # 3. Find ModulePlugin subclass
            plugin_cls = self._find_plugin_class(mod)
            if plugin_cls is None:
                _LOG.warning(
                    "No ModulePlugin subclass found in %s "
                    "(expected a class inheriting from ModulePlugin)",
                    name,
                )
                return None

            # 4. Build manifest, validate consumed services, and assemble context
            instance = plugin_cls()
            built = build_plugin_manifest_and_context(
                name,
                plugin_dir,
                manifest_data,
                instance,
                hub_logger=_LOG,
                skill_registry=self._skill_registry,
                channel_manager=self._channel_manager,
                fastapi_app=self._fastapi_app,
                event_bus=self._event_bus,
                service_bus=self._service_bus,
                tool_registry=self._tool_registry,
                prompt_registry=self._prompt_registry,
                hook_registry=self._hook_registry,
                jobs_registry=self._jobs_registry,
                contribution_registry=self._contribution_registry,
                activation_store=self._activation_store,
            )
            if built is None:
                return None
            manifest, ctx, block_manifest = built
            effect_scope = PluginEffectScope(name)
            ctx.effect_scope = effect_scope
            self._effect_scopes[name] = effect_scope

            # 5. Call on_load (which triggers register_skills/channels/routes).
            # Snapshot routes first because a plugin may call include_router
            # directly rather than returning a router to the hub.
            route_snapshot = self._route_snapshot()
            try:
                instance.on_load(ctx)
                # 5.5 Composition layer: bind the plugin's provided services
                # so later consumers can resolve them through the ServiceBus.
                if self._service_bus is not None and block_manifest is not None:
                    for service in block_manifest.provides:
                        self._service_bus.register(service, name, instance=instance)

                # 6. Auto-mount webhook routes from manifest
                self._mount_webhooks(name, manifest_data, plugin_dir)

                # 7. Surface manifest/capability drift without rejecting load.
                self._validate_manifest_provides(name, instance, manifest)
            except Exception as exc:
                _LOG.error("Plugin %s load failed: %s", name, exc, exc_info=True)
                self._rollback_failed_load(name, instance, ctx, route_snapshot)
                return None

            with self._lock_internal:
                self._plugins[name] = instance
                self._contexts[name] = ctx
                self._plugin_routes[name] = self._routes_added_since(route_snapshot)
                if self._plugin_routes[name]:
                    self._invalidate_openapi_schema()

            _LOG.info(
                "Plugin loaded: %s v%s (%d capabilities)",
                name,
                manifest.version,
                len(instance.capabilities),
            )
            return instance

    @staticmethod
    def _validate_manifest_provides(
        name: str,
        instance: Any,
        manifest: Any,
    ) -> None:
        """Warn when ``manifest.provides`` doesn't match the instance's actual
        registered capabilities. An empty ``provides`` is fine (auto-detection
        is the design intent) and is skipped."""
        declared = {str(p) for p in (getattr(manifest, "provides", None) or [])}
        if not declared:
            return
        actual = {
            str(getattr(c, "name", c)) for c in (getattr(instance, "capabilities", None) or [])
        }
        missing = declared - actual
        extra = actual - declared
        if missing or extra:
            parts = []
            if missing:
                parts.append(f"declared but not provided: {sorted(missing)}")
            if extra:
                parts.append(f"provided but not declared: {sorted(extra)}")
            _LOG.warning(
                "Plugin %s manifest.provides mismatch — %s",
                name,
                "; ".join(parts),
            )

    def bind_host_services(self, **services: Any) -> None:
        """Attach web host services to a hub already owning startup skills.

        Existing service identities cannot be replaced. Loaded contexts see
        the same services as plugins loaded later by the web composition.
        """
        allowed = {
            "channel_manager",
            "fastapi_app",
            "event_bus",
            "service_bus",
            "tool_registry",
            "prompt_registry",
            "hook_registry",
            "jobs_registry",
        }
        unknown = services.keys() - allowed
        if unknown:
            raise ValueError(f"unknown plugin host services: {sorted(unknown)}")
        with self._lock_internal:
            for name, value in services.items():
                current = getattr(self, f"_{name}")
                if current is not None and value is not None and current is not value:
                    raise ValueError(f"plugin host service already bound: {name}")
            for name, value in services.items():
                if value is None:
                    continue
                setattr(self, f"_{name}", value)
                for ctx in self._contexts.values():
                    setattr(ctx, name, value)

    def load_all(self) -> list[str]:
        """Discover and load startup plugins in the plugin directory.

        With a ServiceBus injected, load order follows each plugin's declared
        ``provides``/``consumes`` (topological); plugins whose dependencies are
        missing are logged as blocked and skipped, and a dependency cycle is a
        logged error — neither crashes the hub. Plugins declaring
        ``activation: on_demand`` remain discoverable and require an explicit
        :meth:`activate_plugin` call before their code is imported.
        """
        if self._service_bus is None:
            loaded: list[str] = []
            for item in self.discover():
                if (
                    not item["installed"]
                    or not item["enabled"]
                    or item["activation"] != _ACTIVATION_STARTUP
                ):
                    continue
                pname = item["id"]
                if self.load(pname):
                    loaded.append(pname)
            return loaded

        from runtime.platform.plugins.plugin_loader import PluginManifest
        from runtime.platform.process.block_manifest import BlockManifest
        from runtime.platform.process.service_bus import (
            BlockDependencyCycleError,
            resolve_load_order,
        )

        discovered = [
            item
            for item in self.discover()
            if item["installed"] and item["enabled"] and item["activation"] == _ACTIVATION_STARTUP
        ]
        manifests: list[BlockManifest] = []
        for item in discovered:
            manifest_data = self._read_manifest_file(Path(item["dir"]))
            if not manifest_data:
                continue
            pm = PluginManifest(
                name=manifest_data.get("name", item["id"]),
                version=manifest_data.get("version", "0.1.0"),
                description=manifest_data.get("description", ""),
                author=manifest_data.get("author", ""),
                config_schema=manifest_data.get("config_schema", {}),
                subscribes=manifest_data.get("subscribes", []),
                provides=manifest_data.get("provides", []),
                contributes=manifest_data.get("contributes", {}),
                permissions=manifest_data.get("permissions", []),
                host_api=manifest_data.get("host_api"),
                requires=manifest_data.get("consumes", manifest_data.get("requires", [])),
            )
            try:
                manifests.append(
                    BlockManifest.from_plugin_manifest(pm, kind=manifest_data.get("kind"))
                )
            except ValueError as exc:
                _LOG.warning("Plugin %s skipped (invalid manifest): %s", item["id"], exc)

        try:
            ordered, blocked = resolve_load_order(
                manifests,
                available_services=self._service_bus.provided_services(),
            )
        except BlockDependencyCycleError as exc:
            _LOG.error("Plugin dependency cycle — skipping affected plugins: %s", exc)
            return []

        for manifest in blocked:
            missing = sorted(set(manifest.consumes))
            _LOG.warning(
                "Plugin %s blocked: missing services %s (declared consumes)",
                manifest.name,
                missing,
            )

        # Load in topological order, not discovery order: a consumer must
        # load only after every service it consumes is bound.
        loaded = []
        for manifest in ordered:
            if self.load(manifest.name):
                loaded.append(manifest.name)
        return loaded

    def unload(self, name: str) -> bool:
        """Unload a plugin — calls on_unload and removes it."""
        with self._lock_internal:
            if name in self._started:
                self.stop(name)
            instance = self._plugins.pop(name, None)
            ctx = self._contexts.pop(name, None)
            if instance is None:
                return False

            # Composition layer: remove every service this block provided,
            # so a reload binds them fresh and no consumer keeps a stale ref.
            if self._service_bus is not None:
                try:
                    self._service_bus.unbind(name)
                except Exception as exc:  # noqa: BLE001 — teardown is best-effort
                    _LOG.debug("Plugin %s service unbind error: %s", name, exc)

            if ctx:
                unload_route_snapshot = self._route_snapshot()
                try:
                    instance.on_unload(ctx)
                except Exception as exc:
                    _LOG.warning("Plugin %s on_unload error: %s", name, exc)
                finally:
                    self._plugin_routes.setdefault(name, []).extend(
                        self._routes_added_since(unload_route_snapshot)
                    )

                # Clean up skill/channel registrations so the plugin can be reloaded
                try:
                    ctx.cleanup_registrations()
                except Exception as exc:
                    _LOG.debug("Plugin %s cleanup_registrations error: %s", name, exc)

            effect_scope = self._effect_scopes.pop(name, None) or getattr(
                ctx, "effect_scope", None
            )
            if effect_scope is not None:
                with suppress(Exception):
                    effect_scope.dispose_all()

            self._routers.pop(name, None)
            self._remove_plugin_routes(name)
            self._started.discard(name)
            self._evict_external_module(name)

        _LOG.info("Plugin unloaded: %s", name)
        return True

    def unload_all(self) -> list[str]:
        unloaded: list[str] = []
        for name in list(self._plugins):
            if self.unload(name):
                unloaded.append(name)
        return unloaded

    # ── Start / Stop ───────────────────────────────────────────

    def start(self, name: str) -> bool:
        """Start a loaded plugin (calls on_start)."""
        from runtime.safety.sandboxing.sandbox import commercial_execution_mode

        if commercial_execution_mode():
            _LOG.error(
                "Plugin %s rejected: in-process plugin start is disabled in shared/commercial mode",
                name,
            )
            return False
        with self._lock_internal:
            if name in self._started:
                return True
            instance = self._plugins.get(name)
            ctx = self._contexts.get(name)
            if instance is None or ctx is None:
                _LOG.warning("Cannot start plugin %s: not loaded", name)
                return False
            route_snapshot = self._route_snapshot()
            try:
                instance.on_start(ctx)
                self._plugin_routes.setdefault(name, []).extend(
                    self._routes_added_since(route_snapshot)
                )
                self._invalidate_openapi_schema()
                self._started.add(name)
                _LOG.info("Plugin started: %s", name)
                return True
            except Exception as exc:
                self._remove_route_objects(self._routes_added_since(route_snapshot))
                _LOG.error("Plugin %s on_start failed: %s", name, exc, exc_info=True)
                return False

    def start_all(self) -> list[str]:
        started: list[str] = []
        for name in list(self._plugins):
            if self.start(name):
                started.append(name)
        return started

    def activate_plugin(self, name: str) -> dict[str, Any]:
        """Load and start one discovered plugin as a single host operation.

        This is the runtime entry point for on-demand plugins. If startup of a
        newly loaded plugin fails, its registrations and imported external
        module are removed so callers never observe a half-active capability.
        """

        with self._lock_internal:
            was_loaded = name in self._plugins
            if self.load(name) is None:
                raise RuntimeError(f"failed to load plugin: {name}")
            if not self.start(name):
                if not was_loaded:
                    self.unload(name)
                raise RuntimeError(f"failed to start plugin: {name}")
            detail = self.get_plugin_detail(name)
            if detail is None:  # Defensive: load succeeded from discovery.
                raise RuntimeError(f"activated plugin disappeared: {name}")
            return {"ok": True, **detail}

    def stop(self, name: str) -> bool:
        """Stop a started plugin (calls on_stop)."""
        with self._lock_internal:
            if name not in self._started:
                return name in self._plugins
            instance = self._plugins.get(name)
            ctx = self._contexts.get(name)
            if instance is None or ctx is None:
                self._started.discard(name)
                _LOG.warning("Cannot stop plugin %s: not loaded", name)
                return False
            route_snapshot = self._route_snapshot()
            try:
                instance.on_stop(ctx)
                _LOG.info("Plugin stopped: %s", name)
                return True
            except Exception as exc:
                _LOG.error("Plugin %s on_stop failed: %s", name, exc)
                return False
            finally:
                self._plugin_routes.setdefault(name, []).extend(
                    self._routes_added_since(route_snapshot)
                )
                self._started.discard(name)

    def stop_all(self) -> list[str]:
        stopped: list[str] = []
        for name in list(self._plugins):
            if self.stop(name):
                stopped.append(name)
        return stopped


def get_plugin_hub() -> PluginHub:
    """Get the global PluginHub singleton."""
    return PluginHub.get()


__all__ = [
    "PluginHub",
    "get_plugin_hub",
]
