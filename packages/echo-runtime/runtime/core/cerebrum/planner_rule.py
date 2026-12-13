"""Static rule definitions shared by planning and workflow rewriting."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from runtime.platform.models import ParsedIntent, SkillId


@dataclass(frozen=True)
class Rule:
    name: str
    intent_types: list[str] = field(default_factory=list)
    keywords: list[str] = field(default_factory=list)
    skill_sequence: list[SkillId] = field(default_factory=list)
    node_args_templates: list[dict | None] = field(default_factory=list)
    priority: int = 0

    def matches(self, intent: ParsedIntent) -> bool:
        if self.intent_types and intent.intent_type not in self.intent_types:
            return False
        if self.keywords:
            goal_lower = intent.normalized_goal.lower()
            if not any(kw.lower() in goal_lower for kw in self.keywords):
                return False
        return True

    def args_for(self, index: int, intent: ParsedIntent) -> dict:
        default = {"intent_goal": intent.normalized_goal}
        if index < len(self.node_args_templates):
            override = self.node_args_templates[index]
            if override is not None:
                return {
                    **default,
                    **_render_intent_placeholders(override, intent),
                }
        return default


def _render_intent_placeholders(value: Any, intent: ParsedIntent) -> Any:
    """Replace intent-level placeholders in static rule templates."""
    if isinstance(value, str):
        return value.replace("{intent_goal}", intent.normalized_goal).replace("{raw}", intent.raw)
    if isinstance(value, list):
        return [_render_intent_placeholders(v, intent) for v in value]
    if isinstance(value, dict):
        return {k: _render_intent_placeholders(v, intent) for k, v in value.items()}
    return value
