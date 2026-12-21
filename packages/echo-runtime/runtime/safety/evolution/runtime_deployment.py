"""Runtime selection for governed evolution candidates.

The candidate registry is the control-plane source of truth. This module is
the data-plane adapter that makes a CANARY/PROMOTED candidate observable by
real turns without mutating baseline prompts, role files, or the skill
catalog. Canary assignment is stable per thread/conversation so one task does
not flip between control and treatment halfway through a run.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

from runtime.safety.evolution.candidate_registry import (
    CandidateRegistry,
    CandidateRegistryError,
    CandidateStatus,
    EvolutionCandidate,
    GeneType,
)
from runtime.safety.evolution.rollout_visibility import (
    RolloutVisibility,
    is_rollout_candidate_visible,
)


class CandidateRuntimeSelector(RolloutVisibility):
    """Resolve the newest active candidate for one runtime scope."""

    def __init__(
        self,
        registry: CandidateRegistry,
        canary_state_dir: str | Path,
        *,
        outcome_inbox_path: str | Path | None = None,
    ) -> None:
        super().__init__(registry, canary_state_dir)
        self.outcome_inbox_path = (
            Path(outcome_inbox_path) if outcome_inbox_path is not None else None
        )

    def select(
        self,
        *,
        gene_type: GeneType | str,
        scope: str,
        routing_key: str | None = None,
    ) -> EvolutionCandidate | None:
        resolved_type = GeneType(str(gene_type))
        rows = [
            row
            for row in self.registry.list(gene_type=resolved_type, limit=10_000)
            if row.scope == scope
            and row.status in {CandidateStatus.CANARY, CandidateStatus.PROMOTED}
        ]
        for row in reversed(rows):
            if self.is_active(row, routing_key=routing_key):
                if row.status == CandidateStatus.CANARY:
                    from runtime.safety.evolution.runtime_outcomes import (
                        _current_turn_id,
                        record_runtime_candidate_activation,
                    )

                    turn_id = _current_turn_id()
                    if not turn_id or not record_runtime_candidate_activation(
                        row.candidate_id,
                        turn_id=turn_id,
                        inbox_path=self.outcome_inbox_path,
                    ):
                        # A canary must not alter a real turn unless its outcome
                        # remains recoverable after a worker crash.
                        return None
                return row
        return None

    def prompt_addendum(
        self,
        scope: str,
        *,
        routing_key: str | None = None,
    ) -> tuple[str | None, str]:
        candidate = self.select(
            gene_type=GeneType.PROMPT,
            scope=scope,
            routing_key=routing_key,
        )
        if candidate is None:
            return None, ""
        patch = candidate.patch
        if patch.get("op") in {"replace", "append_section"} and isinstance(patch.get("value"), str):
            return candidate.candidate_id, str(patch["value"]).strip()
        return None, ""

    def guardrail_addendum(
        self,
        scope: str,
        *,
        routing_key: str | None = None,
    ) -> tuple[str | None, str]:
        candidate = self.select(
            gene_type=GeneType.POLICY,
            scope=scope,
            routing_key=routing_key,
        )
        if candidate is None:
            return None, ""
        patch = candidate.patch
        if patch.get("op") in {"append_guardrail", "replace"} and isinstance(
            patch.get("value"), str
        ):
            return candidate.candidate_id, str(patch["value"]).strip()
        return None, ""

    def tool_guidance_addendum(
        self,
        tool_name: str,
        *,
        routing_key: str | None = None,
    ) -> tuple[str | None, str]:
        candidate = self.select(
            gene_type=GeneType.TOOL_GUIDANCE,
            scope=f"tool.{tool_name}",
            routing_key=routing_key,
        )
        if candidate is None:
            return None, ""
        patch = candidate.patch
        if patch.get("op") in {"append_guidance", "replace"} and isinstance(
            patch.get("value"), str
        ):
            return candidate.candidate_id, str(patch["value"]).strip()
        return None, ""

    def memory_lessons(
        self,
        scope: str = "memory.global",
        *,
        routing_key: str | None = None,
    ) -> list[tuple[str, str]]:
        out: list[tuple[str, str]] = []
        rows = [
            row
            for row in self.registry.list(gene_type=GeneType.MEMORY, limit=10_000)
            if row.scope == scope
            and row.status in {CandidateStatus.CANARY, CandidateStatus.PROMOTED}
        ]
        for row in reversed(rows):
            if not self.is_active(row, routing_key=routing_key):
                continue
            patch = row.patch
            if (
                patch.get("op") in {"inject_lesson", "replace"}
                and str(patch.get("value") or "").strip()
            ):
                out.append((row.candidate_id, str(patch["value"]).strip()))
        return out

    def subagent_routing_hint(
        self,
        domain: str = "general",
        *,
        routing_key: str | None = None,
    ) -> tuple[str | None, str]:
        candidate = self.select(
            gene_type=GeneType.ROUTING,
            scope=f"routing.{domain}",
            routing_key=routing_key,
        )
        if candidate is None:
            return None, ""
        patch = candidate.patch
        if patch.get("op") == "prefer_subagent" and str(patch.get("subagent_id") or "").strip():
            return candidate.candidate_id, str(patch["subagent_id"]).strip()
        return None, ""

    def script_helper_specs(
        self,
        scope: str = "scripts.global",
        *,
        routing_key: str | None = None,
    ) -> list[tuple[str, str, str]]:
        out: list[tuple[str, str, str]] = []
        rows = [
            row
            for row in self.registry.list(gene_type=GeneType.SCRIPT, limit=10_000)
            if row.scope == scope
            and row.status in {CandidateStatus.CANARY, CandidateStatus.PROMOTED}
        ]
        for row in reversed(rows):
            if not self.is_active(row, routing_key=routing_key):
                continue
            patch = row.patch
            name = str(patch.get("name") or "").strip()
            value = str(patch.get("value") or "").strip()
            if patch.get("op") == "register_helper_spec" and name and value:
                out.append((row.candidate_id, name, value))
        return out

    def plugin_hints(
        self,
        scope: str = "plugins.global",
        *,
        routing_key: str | None = None,
    ) -> list[tuple[str, str, str]]:
        out: list[tuple[str, str, str]] = []
        rows = [
            row
            for row in self.registry.list(gene_type=GeneType.PLUGIN, limit=10_000)
            if row.scope == scope
            and row.status in {CandidateStatus.CANARY, CandidateStatus.PROMOTED}
        ]
        for row in reversed(rows):
            if not self.is_active(row, routing_key=routing_key):
                continue
            patch = row.patch
            plugin_id = str(patch.get("plugin_id") or "").strip()
            value = str(patch.get("value") or "").strip()
            if patch.get("op") == "enable_plugin_hint" and plugin_id and value:
                out.append((row.candidate_id, plugin_id, value))
        return out

    def collect_active_harness_overlays(
        self,
        *,
        domain: str = "general",
        tool_names: list[str] | None = None,
        routing_key: str | None = None,
    ) -> dict[str, Any]:
        """Collect all active CANARY/PROMOTED Harness² component overlays for a turn."""
        prompt_id, prompt_text = self.prompt_addendum(f"prompt.{domain}", routing_key=routing_key)
        guard_id, guard_text = self.guardrail_addendum(
            f"guardrails.{domain}", routing_key=routing_key
        )
        if not guard_text and domain != "general":
            guard_id, guard_text = self.guardrail_addendum(
                "guardrails.general", routing_key=routing_key
            )
        route_id, preferred_subagent = self.subagent_routing_hint(domain, routing_key=routing_key)
        lessons = self.memory_lessons(f"memory.{domain}", routing_key=routing_key)
        if domain != "general":
            lessons.extend(self.memory_lessons("memory.general", routing_key=routing_key))
        scripts = self.script_helper_specs(f"scripts.{domain}", routing_key=routing_key)
        if domain != "general":
            scripts.extend(self.script_helper_specs("scripts.global", routing_key=routing_key))
        plugins = self.plugin_hints(f"plugins.{domain}", routing_key=routing_key)
        if domain != "general":
            plugins.extend(self.plugin_hints("plugins.global", routing_key=routing_key))

        tool_guidance: dict[str, str] = {}
        applied_ids: list[str] = []
        for cid in (prompt_id, guard_id, route_id):
            if cid:
                applied_ids.append(cid)
        for cid, _ in lessons:
            applied_ids.append(cid)
        for cid, _, _ in scripts:
            applied_ids.append(cid)
        for cid, _, _ in plugins:
            applied_ids.append(cid)
        for tool_name in tool_names or []:
            tid, ttext = self.tool_guidance_addendum(tool_name, routing_key=routing_key)
            if tid and ttext:
                tool_guidance[tool_name] = ttext
                applied_ids.append(tid)

        return {
            "domain": domain,
            "prompt_addendum": prompt_text,
            "guardrail_addendum": guard_text,
            "memory_lessons": [text for _, text in lessons],
            "tool_guidance": tool_guidance,
            "preferred_subagent": preferred_subagent,
            "script_specs": [{"name": name, "value": value} for _, name, value in scripts],
            "plugin_hints": [{"plugin_id": pid, "value": value} for _, pid, value in plugins],
            "applied_candidate_ids": applied_ids,
        }

    def apply_role(
        self,
        soul: str,
        agent_id: str,
        *,
        routing_key: str | None = None,
    ) -> str:
        candidate = self.select(
            gene_type=GeneType.ROLE,
            scope=f"agent.{agent_id}.soul",
            routing_key=routing_key,
        )
        if candidate is None:
            return soul
        patch = candidate.patch
        if patch.get("op") == "append_lesson" and str(patch.get("value") or "").strip():
            tag = str(patch.get("tag") or "governed evolution").strip()
            lesson = str(patch["value"]).strip()
            return f"{soul.rstrip()}\n\n## Candidate lesson · {tag}\n\n{lesson}".strip()
        if patch.get("op") == "replace" and isinstance(patch.get("value"), str):
            return str(patch["value"]).strip()
        return soul

    @staticmethod
    def validate_materializable(candidate: EvolutionCandidate) -> None:
        patch = candidate.patch
        if candidate.gene_type == GeneType.PROMPT:
            if (
                patch.get("op") in {"replace", "append_section"}
                and str(patch.get("value") or "").strip()
            ):
                return
        elif candidate.gene_type == GeneType.ROLE:
            if (
                patch.get("op") in {"append_lesson", "replace"}
                and str(patch.get("value") or "").strip()
            ):
                return
        elif candidate.gene_type == GeneType.SKILL:
            sequence = patch.get("underlying_sequence")
            if (
                patch.get("op") == "register_forged_skill"
                and str(patch.get("name") or "").strip()
                and isinstance(sequence, list)
                and sequence
            ):
                return
        elif candidate.gene_type == GeneType.POLICY:
            if (
                patch.get("op") in {"append_guardrail", "replace"}
                and str(patch.get("value") or "").strip()
            ):
                return
        elif candidate.gene_type == GeneType.TOOL_GUIDANCE:
            if (
                patch.get("op") in {"append_guidance", "replace"}
                and str(patch.get("value") or "").strip()
            ):
                return
        elif candidate.gene_type == GeneType.MEMORY:
            if (
                patch.get("op") in {"inject_lesson", "replace"}
                and str(patch.get("value") or "").strip()
            ):
                return
        elif candidate.gene_type == GeneType.ROUTING:
            if patch.get("op") == "prefer_subagent" and str(patch.get("subagent_id") or "").strip():
                return
        elif candidate.gene_type == GeneType.SCRIPT:
            if (
                patch.get("op") == "register_helper_spec"
                and str(patch.get("name") or "").strip()
                and str(patch.get("value") or "").strip()
            ):
                return
        elif candidate.gene_type == GeneType.PLUGIN:
            if (
                patch.get("op") == "enable_plugin_hint"
                and str(patch.get("plugin_id") or "").strip()
                and str(patch.get("value") or "").strip()
            ):
                return
        elif (
            candidate.gene_type == GeneType.WORKFLOW
            and patch.get("op") == "append_workflow_step"
            and str(patch.get("value") or "").strip()
        ):
            return
        raise ValueError(
            f"candidate patch has no runtime consumer: {candidate.gene_type.value} {patch.get('op')}"
        )

    def ensure_skill_registered(
        self,
        candidate: EvolutionCandidate,
        runtime_registry: Any,
    ) -> None:
        if candidate.gene_type != GeneType.SKILL:
            return
        self.validate_materializable(candidate)
        if runtime_registry is None:
            raise ValueError("skill candidate rollout requires a live skill registry")
        patch = candidate.patch
        name = str(patch["name"]).strip()
        if runtime_registry.has(name):
            existing = runtime_registry.get(name)
            if getattr(existing, "rollout_candidate_id", None) == candidate.candidate_id:
                return
            raise ValueError(f"skill candidate conflicts with existing skill: {name}")

        from runtime.execution.suckers.forged_persistence import (
            _build_composite_handler_with_templates,
        )
        from runtime.execution.suckers.registry import Skill

        sequence = [str(item) for item in patch["underlying_sequence"]]
        missing = [item for item in sequence if not runtime_registry.has(item)]
        if missing:
            raise ValueError(f"skill candidate dependencies are unavailable: {', '.join(missing)}")
        handler = _build_composite_handler_with_templates(
            sequence,
            runtime_registry,
            step_templates=[
                dict(item) for item in patch.get("step_templates") or [] if isinstance(item, dict)
            ],
        )

        def _governed_handler(**kwargs: Any) -> Any:
            from runtime.safety.evolution.runtime_outcomes import (
                _current_turn_id,
                record_runtime_candidate_activation,
            )

            try:
                current = self.registry.get(candidate.candidate_id)
            except (CandidateRegistryError, OSError, ValueError) as exc:
                raise RuntimeError("governed candidate state could not be verified") from exc
            if current is None:
                raise RuntimeError("governed candidate state could not be verified")
            if current.status == CandidateStatus.CANARY:
                turn_id = _current_turn_id()
                if not turn_id or not record_runtime_candidate_activation(
                    candidate.candidate_id,
                    turn_id=turn_id,
                    inbox_path=self.outcome_inbox_path,
                ):
                    raise RuntimeError("governed candidate activation could not be persisted")
            elif current.status != CandidateStatus.PROMOTED:
                raise RuntimeError("governed candidate is not active")
            return handler(**kwargs)

        runtime_registry.register(
            Skill(
                name=name,
                description=str(patch.get("description") or ""),
                trusted_source=f"skill://evolution/{candidate.candidate_id}",
                affinity=["forged", "governed"],
                handler=_governed_handler,
                rollout_candidate_id=candidate.candidate_id,
            ),
            verify_tests=False,
        )


def default_runtime_selector() -> CandidateRuntimeSelector:
    from runtime.platform.process.paths import app_paths

    paths = app_paths()
    return CandidateRuntimeSelector(
        CandidateRegistry(paths.evolution_candidates_path),
        paths.candidate_canary_state_dir,
        outcome_inbox_path=paths.candidate_runtime_outcomes_path,
    )


def render_active_harness_overlays(overlays: dict[str, Any] | None) -> str:
    """Format active CANARY/PROMOTED Harness² overlays into a planner prompt block."""
    if not overlays or not overlays.get("applied_candidate_ids"):
        return ""
    sections: list[str] = ["## Active Harness² Overlays"]
    prompt_add = str(overlays.get("prompt_addendum") or "").strip()
    if prompt_add:
        sections.append(f"### System Prompt Addendum\n{prompt_add}")
    guard_add = str(overlays.get("guardrail_addendum") or "").strip()
    if guard_add:
        sections.append(f"### Guardrails\n{guard_add}")
    lessons = [
        str(item).strip() for item in overlays.get("memory_lessons") or [] if str(item).strip()
    ]
    if lessons:
        sections.append("### Procedural Lessons\n" + "\n".join(f"- {item}" for item in lessons))
    tool_guidance = overlays.get("tool_guidance")
    if isinstance(tool_guidance, dict) and tool_guidance:
        rows = [
            f"- {name}: {str(text).strip()}"
            for name, text in tool_guidance.items()
            if str(text).strip()
        ]
        if rows:
            sections.append("### Tool Guidance\n" + "\n".join(rows))
    subagent = str(overlays.get("preferred_subagent") or "").strip()
    if subagent:
        sections.append(f"### Preferred Subagent\n{subagent}")
    scripts = overlays.get("script_specs")
    if isinstance(scripts, list) and scripts:
        rows = [
            f"- {item.get('name')}: {item.get('value')}"
            for item in scripts
            if isinstance(item, dict)
            and str(item.get("name") or "").strip()
            and str(item.get("value") or "").strip()
        ]
        if rows:
            sections.append("### Helper Scripts\n" + "\n".join(rows))
    plugins = overlays.get("plugin_hints")
    if isinstance(plugins, list) and plugins:
        rows = [
            f"- {item.get('plugin_id')}: {item.get('value')}"
            for item in plugins
            if isinstance(item, dict)
            and str(item.get("plugin_id") or "").strip()
            and str(item.get("value") or "").strip()
        ]
        if rows:
            sections.append("### Plugin Hints\n" + "\n".join(rows))
    return "\n\n".join(sections) if len(sections) > 1 else ""


def load_governed_candidate_skills(runtime_registry: Any) -> list[str]:
    selector = default_runtime_selector()
    loaded: list[str] = []
    for candidate in selector.registry.list(gene_type=GeneType.SKILL, limit=10_000):
        if candidate.status not in {CandidateStatus.CANARY, CandidateStatus.PROMOTED}:
            continue
        selector.ensure_skill_registered(candidate, runtime_registry)
        loaded.append(str(candidate.patch.get("name") or candidate.scope))
    return loaded


__all__ = [
    "CandidateRuntimeSelector",
    "default_runtime_selector",
    "is_rollout_candidate_visible",
    "load_governed_candidate_skills",
    "render_active_harness_overlays",
]
