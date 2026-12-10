"""Cache-stable prompt builder shared by native ReAct and external engines.

The goal is to keep the system prompt **prefix-cacheable**: the same turn shape
(mode, workspace, agent) produces a byte-equal system prompt across turns, so
the LLM provider's prompt cache hits on every turn after the first.
"""

from __future__ import annotations

import hashlib
from dataclasses import dataclass, field


@dataclass
class StablePromptBuilder:
    """Compose a system prompt with explicit cache-stability separation."""

    _stable: list[tuple[str, str]] = field(default_factory=list)
    _volatile: list[tuple[str, str]] = field(default_factory=list)

    def add_stable(self, label: str, text: str) -> None:
        """Append a section that is byte-equal across turns of the same shape."""
        if not isinstance(text, str) or not text.strip():
            return
        self._stable.append((label, text))

    def add_volatile(self, label: str, text: str) -> None:
        """Append a per-turn section routed outside the cached prefix."""
        if not isinstance(text, str) or not text.strip():
            return
        self._volatile.append((label, text))

    def insert_stable_first(self, label: str, text: str) -> None:
        """Insert at the front of the stable section explicitly."""
        if not isinstance(text, str) or not text.strip():
            return
        self._stable.insert(0, (label, text))

    def stable_labels(self) -> list[str]:
        return [label for label, _ in self._stable]

    def volatile_labels(self) -> list[str]:
        return [label for label, _ in self._volatile]

    def compose(self) -> tuple[str, str]:
        """Return ``(system_text, volatile_text)``."""
        system_text = "\n\n".join(text for _, text in self._stable)
        volatile_text = "\n\n".join(text for _, text in self._volatile)
        return system_text, volatile_text

    def compute_stable_hash(self) -> str:
        """SHA-256 of the stable section's UTF-8 bytes."""
        system_text, _ = self.compose()
        return hashlib.sha256(system_text.encode("utf-8")).hexdigest()

    def audit_sections(self, *, max_stable_chars: int = 32_000) -> list[str]:
        """Audit assembled prompt sections for bloat, duplication, or conflicts."""
        findings: list[str] = []
        seen_labels: set[str] = set()
        for label, _text in self._stable:
            if label in seen_labels:
                findings.append(f"duplicate_label:{label}")
            seen_labels.add(label)
        system_text, _ = self.compose()
        if len(system_text) > max_stable_chars:
            findings.append(f"stable_budget_exceeded:{len(system_text)}>{max_stable_chars}")
        has_single = "Current mode is single-agent" in system_text
        has_multi = (
            "NOT a single agent" in system_text
            or "orchestrate by default" in system_text
        )
        if has_single and has_multi:
            findings.append("conflicting_delegation_guidance")
        return findings


def render_volatile_as_user_message(volatile_text: str) -> str:
    """Wrap volatile content for injection as a synthetic user message."""
    if not volatile_text or not volatile_text.strip():
        return ""
    return (
        "<turn-context>\n"
        "These are per-turn signals (date, user preferences, recall, "
        "etc.). They are NOT part of your stable system prompt; they "
        "change between turns. Use them as additional context for "
        "this turn only.\n\n"
        f"{volatile_text}\n"
        "</turn-context>"
    )


__all__ = [
    "StablePromptBuilder",
    "render_volatile_as_user_message",
]
