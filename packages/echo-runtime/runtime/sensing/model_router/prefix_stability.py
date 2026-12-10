"""Deterministic KV-cache prefix stabilization and hit-streak tracking."""

from __future__ import annotations

import hashlib
import json
from collections.abc import Sequence
from dataclasses import dataclass, field
from typing import Any


def canonicalize_json_schema(obj: Any) -> Any:
    """Recursively sort mapping keys while keeping sequence order intact."""
    if isinstance(obj, dict):
        return {
            str(k): canonicalize_json_schema(v)
            for k, v in sorted(obj.items(), key=lambda kv: str(kv[0]))
        }
    if isinstance(obj, list):
        return [canonicalize_json_schema(item) for item in obj]
    return obj


def _tool_sort_key(tool: dict[str, Any]) -> str:
    fn = tool.get("function")
    if isinstance(fn, dict) and fn.get("name"):
        return str(fn["name"])
    return str(tool.get("name") or "")


def canonicalize_tool_specs(tools: Sequence[dict[str, Any]]) -> list[dict[str, Any]]:
    """Return stably ordered, schema-canonicalized tool definitions."""
    ordered = sorted((dict(t) for t in tools), key=_tool_sort_key)
    return [canonicalize_json_schema(t) for t in ordered]


def _digest_part(payload: Any) -> str:
    encoded = json.dumps(
        canonicalize_json_schema(payload), sort_keys=True, ensure_ascii=False, separators=(",", ":")
    )
    return hashlib.sha256(encoded.encode("utf-8")).hexdigest()


def compute_prefix_fingerprint(
    system_prompt: str,
    tools: Sequence[dict[str, Any]],
    prefix_messages: Sequence[dict[str, Any]] = (),
) -> str:
    """Compute a deterministic SHA-256 fingerprint over static prompt + tool prefix."""
    bundle = {
        "system": system_prompt,
        "tools": canonicalize_tool_specs(tools),
        "prefix_messages": list(prefix_messages),
    }
    return _digest_part(bundle)


@dataclass
class PrefixStabilityTracker:
    """Track turn-by-turn KV-cache prefix continuity and diagnose cache breaks."""

    _last_system_digest: str | None = None
    _last_tools_digest: str | None = None
    _last_prefix_digest: str | None = None
    turns: int = 0
    hits: int = 0
    current_streak: int = 0
    max_streak: int = 0
    invalidation_counts: dict[str, int] = field(default_factory=dict)

    def observe(
        self,
        *,
        system_prompt: str,
        tools: Sequence[dict[str, Any]],
        prefix_messages: Sequence[dict[str, Any]] = (),
    ) -> dict[str, Any]:
        """Record one inference turn and classify prefix reuse vs invalidation cause."""
        sys_digest = _digest_part(system_prompt)
        tools_digest = _digest_part(canonicalize_tool_specs(tools))
        prefix_digest = _digest_part(list(prefix_messages))
        combined = compute_prefix_fingerprint(system_prompt, tools, prefix_messages)

        self.turns += 1
        if self.turns == 1:
            cause = "cold_start"
            hit = False
        elif sys_digest != self._last_system_digest:
            cause = "system_mutated"
            hit = False
        elif tools_digest != self._last_tools_digest:
            cause = "tools_mutated"
            hit = False
        elif prefix_digest != self._last_prefix_digest:
            cause = "prefix_mutated"
            hit = False
        else:
            cause = "stable"
            hit = True

        if hit:
            self.hits += 1
            self.current_streak += 1
            self.max_streak = max(self.max_streak, self.current_streak)
        else:
            self.current_streak = 0
            if self.turns > 1:
                self.invalidation_counts[cause] = self.invalidation_counts.get(cause, 0) + 1

        self._last_system_digest = sys_digest
        self._last_tools_digest = tools_digest
        self._last_prefix_digest = prefix_digest
        return {
            "turn": self.turns,
            "fingerprint": combined,
            "cache_hit": hit,
            "cause": cause,
            "streak": self.current_streak,
        }

    def summary(self) -> dict[str, Any]:
        """Return aggregated prefix hit rate and invalidation breakdown."""
        warm_turns = max(1, self.turns - 1) if self.turns > 1 else 1
        return {
            "turns": self.turns,
            "hits": self.hits,
            "hit_rate": round(self.hits / warm_turns, 4) if self.turns > 1 else 0.0,
            "max_streak": self.max_streak,
            "invalidations": dict(self.invalidation_counts),
        }


__all__ = [
    "PrefixStabilityTracker",
    "canonicalize_json_schema",
    "canonicalize_tool_specs",
    "compute_prefix_fingerprint",
]
