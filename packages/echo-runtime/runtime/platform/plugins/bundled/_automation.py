"""Revocable ownership for existing automation skill implementations."""

from __future__ import annotations

from functools import wraps
from threading import Event, RLock
from typing import Any

from runtime.execution.suckers.registry import Skill, SkillRegistry
from runtime.platform.plugins.automation import AUTOMATION_GROUPS
from runtime.platform.plugins.plugin_base import ModuleContext, ModulePlugin


class AutomationPlugin(ModulePlugin):
    groups: frozenset[str] = frozenset()

    def __init__(self) -> None:
        super().__init__()
        self._generation = Event()
        self._registration_lock = RLock()
        self._owned: dict[str, Skill] = {}

    @property
    def active(self) -> bool:
        return self._generation.is_set()

    def cancellation_check(self):
        """Capture this activation; reenabling never revives an old operation."""
        generation = self._generation
        return lambda: not generation.is_set() or not self.permitted_groups()

    @property
    def host_registry(self) -> SkillRegistry | None:
        """Do not expose automation before the host has attached a context."""
        context = self.ctx
        return context.skill_registry if context is not None else None

    def permitted_groups(self) -> frozenset[str]:
        from runtime.platform.runtime_policy.capabilities import load

        registry = self.host_registry
        if registry is None:
            return frozenset()
        runtime = getattr(registry, "automation_runtime", None)
        allowed = runtime.allowed_groups if runtime is not None else AUTOMATION_GROUPS
        return self.groups & allowed - load().disabled_skill_groups()

    def register_skills(self) -> None:
        with self._registration_lock:
            self._register_skills()

    def _register_skills(self) -> None:
        if self.active:
            return
        ctx = self.ctx
        if ctx is None or ctx.skill_registry is None:
            raise RuntimeError("automation requires a host SkillRegistry")
        groups = self.permitted_groups()
        if not groups:
            raise RuntimeError(f"{self.name} is disabled by host automation settings")
        self._generation = Event()
        staging = SkillRegistry()
        self.collect_skills(staging, groups)
        try:
            for name in staging.all_names():
                self.add_skill(staging.get(name))
            self._generation.set()
        except Exception:
            self.on_stop(ctx)
            raise

    def collect_skills(self, registry: SkillRegistry, groups: frozenset[str]) -> None:
        raise NotImplementedError

    def preview_skills(self) -> tuple[Skill, ...]:
        """Only expose enabled, still-owned built-ins from a current activation."""
        with self._registration_lock:
            if not self.active:
                return ()
            registry = self.host_registry
            if registry is None:
                return ()
            groups = self.permitted_groups()
            skills = []
            for name, skill in self._owned.items():
                group = "computer"
                if self.name == "browser_control":
                    group = "browser_act" if name.startswith("live_browser_") else "browser"
                if group not in groups:
                    continue
                try:
                    if registry.get(name) is skill and registry.is_enabled(name):
                        skills.append(skill)
                except KeyError:
                    continue
            return tuple(skills)

    def add_skill(self, skill: Skill) -> None:
        if skill.name in self._owned:
            return
        generation = self._generation

        @wraps(skill.handler)
        def guarded(*args: Any, **kwargs: Any) -> Any:
            if not generation.is_set() or not self.permitted_groups():
                raise RuntimeError(f"{self.name} is disabled; this tool invocation was revoked")
            return skill.handler(*args, **kwargs)

        owned = skill.model_copy(update={"handler": guarded})
        ctx = self.ctx
        if ctx is None or ctx.skill_registry is None:
            raise RuntimeError("automation requires a host SkillRegistry")
        registry = ctx.skill_registry
        registry.register(owned, verify_tests=False)
        self._owned[owned.name] = owned

        def dispose() -> None:
            # Do not delete a replacement installed by another owner.
            if registry.has(owned.name) and registry.get(owned.name) is owned:
                registry.unregister(owned.name)

        ctx.register_cleanup(dispose, capability_type="skill", name=owned.name)

    def on_start(self, ctx: ModuleContext) -> None:
        self.register_skills()

    def on_stop(self, ctx: ModuleContext) -> None:
        with self._registration_lock:
            self._generation.clear()
            ctx.cleanup_registrations()
            self._owned.clear()

    def on_unload(self, ctx: ModuleContext) -> None:
        self.on_stop(ctx)
