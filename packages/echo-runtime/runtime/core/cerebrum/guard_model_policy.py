"""Model-aware guard routing — apply code-smell guards only to cheap models.

The insight: Opus/Sonnet rarely make basic coding mistakes (async-without-await,
broad-except, hardcoded paths), but Haiku/Flash/glm-4-flash do. Code-smell guards
were accumulating 0 hits because the main loop runs on premium models, but they're
still valuable for sub-agents running on cheap models.

This module decides which guard categories to apply based on the model tier.
"""

from __future__ import annotations

import hashlib
import os
import re
from typing import Literal

GuardProfile = Literal["lean", "standard", "strict"]
_VALID_GUARD_PROFILES: frozenset[str] = frozenset({"lean", "standard", "strict"})
_BOUNDARY_CHEAP_RE = re.compile(
    r"(?<![a-z])(?:mini|lite|nano|flash|haiku)(?![a-z])"
)


def resolve_guard_profile(profile: str | None = None) -> GuardProfile:
    """Resolve the guard strictness profile (`lean`, `standard`, or `strict`).

    Explicit argument wins, then ``ECHO_GUARD_PROFILE``; invalid or unset
    values default to ``standard``.
    """
    raw = (
        profile
        if profile is not None
        else os.environ.get("ECHO_GUARD_PROFILE", "")
    )
    normalized = str(raw).strip().lower()
    if normalized in _VALID_GUARD_PROFILES:
        return normalized  # type: ignore[return-value]
    return "standard"


def resolve_effective_guard_profile(
    model: str | None = None,
    profile: str | None = None,
) -> GuardProfile:
    """Resolve the production guard profile for a turn.

    Priority: explicit ``profile`` arg -> valid ``ECHO_GUARD_PROFILE`` env
    override -> ``"lean"`` when ``model`` is classified as a frontier
    ``"premium"`` tier -> ``"standard"``.
    """
    if profile is not None:
        normalized = str(profile).strip().lower()
        if normalized in _VALID_GUARD_PROFILES:
            return normalized  # type: ignore[return-value]
    env_raw = os.environ.get("ECHO_GUARD_PROFILE", "").strip().lower()
    if env_raw in _VALID_GUARD_PROFILES:
        return env_raw  # type: ignore[return-value]
    if classify_model_tier(model) == "premium":
        return "lean"
    return "standard"


def should_record_guard_telemetry(
    profile: GuardProfile,
    *,
    dedupe_key: str = "",
) -> bool:
    """Whether to attach the telemetry recorder for a turn's guard pass.

    ``ECHO_GUARD_TELEMETRY=1/0`` forces on/off. Otherwise non-``lean``
    profiles always record, while ``lean`` stays zero-overhead unless
    ``ECHO_GUARD_TELEMETRY_SAMPLE_RATE`` samples a deterministic bucket.
    """
    forced = os.environ.get("ECHO_GUARD_TELEMETRY", "").strip().lower()
    if forced in {"1", "true", "yes", "on"}:
        return True
    if forced in {"0", "false", "no", "off"}:
        return False
    if profile != "lean":
        return True
    rate_raw = os.environ.get("ECHO_GUARD_TELEMETRY_SAMPLE_RATE", "").strip()
    if not rate_raw:
        return False
    try:
        rate = float(rate_raw)
    except ValueError:
        return False
    if rate <= 0.0:
        return False
    if rate >= 1.0:
        return True
    bucket = int(hashlib.sha256(dedupe_key.encode("utf-8", errors="ignore")).hexdigest()[:8], 16)
    return (bucket / 0xFFFFFFFF) < rate


def classify_model_tier(model: str | None) -> str:
    """Classify model into 'premium', 'cheap', or 'unknown'.

    Premium models (Opus, Sonnet, o1/o3/o4, GPT-5, Codex, Gemini Pro/3/4,
    DeepSeek-R1/V3) handle code quality natively and don't need code-smell
    guards. Cheap models (Haiku, Flash, mini, lite, nano, turbo) benefit from
    explicit code-quality gates.
    """
    if not model:
        return "unknown"

    model_lower = str(model).strip().lower()

    # Check token-bounded cheap suffixes first so variants like
    # o3-mini / gpt-5-mini / gemini-3-flash stay cheap without matching
    # substrings inside unrelated words (such as "mini" inside "gemini").
    if _BOUNDARY_CHEAP_RE.search(model_lower):
        return "cheap"

    cheap_prefixes = (
        "glm-4",
        "qwen-turbo",
        "qwen2",
        "qwen2.5",
        "qwen-plus",
        "llama-3.1-8b",
        "mistral-7b",
        "gemma",
        "phi-",
    )
    frontier_overrides = ("qwen3-coder",)
    premium_markers = [
        "opus",
        "sonnet",
        "o1",
        "o3",
        "o4",
        "gpt-4-turbo",
        "gpt-4o",  # not gpt-4o-mini
        "gpt-5",
        "codex",
        "claude-3-5",
        "claude-3-opus",
        "claude-3-sonnet",
        "claude-4",
        "gemini-2.5-pro",
        "gemini-3",
        "gemini-4",
        "deepseek-r1",
        "deepseek-v3",
        "deepseek-reasoner",
        "kimi-k2",
        "glm-5",
    ]

    if any(override in model_lower for override in frontier_overrides):
        return "premium"

    for marker in cheap_prefixes:
        if marker in model_lower:
            return "cheap"

    for marker in premium_markers:
        if marker in model_lower:
            return "premium"

    # Unknown defaults to cheap (conservative — apply guards)
    return "unknown"


def should_apply_code_smell_guards(model: str | None) -> bool:
    """Return whether code-smell guards should run for this model.

    Premium models: NO (they don't make these mistakes)
    Cheap models: YES (they need the guardrails)
    Unknown: YES (conservative default)
    """
    tier = classify_model_tier(model)
    return tier in ("cheap", "unknown")


def guard_categories_for_model(
    model: str | None,
    *,
    base_categories: frozenset[str] | set[str] | None = None,
) -> frozenset[str]:
    """Return the guard categories that should apply to this model.

    Base categories (if provided) are always included. Code-smell is
    added only for cheap/unknown models.

    Usage:
        categories = guard_categories_for_model(
            model="claude-haiku-4-5-20251001",
            base_categories={"security", "protocol"}
        )
        # Returns: {"security", "protocol", "code-smell"}
    """
    base = set(base_categories) if base_categories else set()

    # Security, protocol, verification apply to all models
    # (These check correctness, not code style)

    # Code-smell only for cheap models
    if should_apply_code_smell_guards(model):
        base.add("code-smell")

    return frozenset(base)


def explain_guard_policy(model: str | None) -> str:
    """Human-readable explanation of guard policy for a model.

    Used in logs and debugging to explain why certain guards did/didn't fire.
    """
    tier = classify_model_tier(model)

    if tier == "premium":
        return (
            f"Model '{model}' classified as PREMIUM tier. "
            "Code-smell guards DISABLED (premium models handle code quality natively). "
            "Security, protocol, and verification guards still active."
        )
    if tier == "cheap":
        return (
            f"Model '{model}' classified as CHEAP tier. "
            "Code-smell guards ENABLED (cheap models need quality guardrails). "
            "All guard categories active."
        )
    return (
        f"Model '{model}' tier UNKNOWN. "
        "Code-smell guards ENABLED (conservative default). "
        "All guard categories active."
    )


__all__ = [
    "GuardProfile",
    "resolve_guard_profile",
    "resolve_effective_guard_profile",
    "should_record_guard_telemetry",
    "classify_model_tier",
    "should_apply_code_smell_guards",
    "guard_categories_for_model",
    "explain_guard_policy",
]
