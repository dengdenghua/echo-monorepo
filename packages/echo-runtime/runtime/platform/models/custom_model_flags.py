"""Operator-declared capability flags from ``custom_models.json``.

This is the layer-neutral source of truth used by both the core context
budgeting path and sensing adapters.
"""

from __future__ import annotations

import json
from typing import Any

from runtime.platform.models.custom_model_selection import (
    LONG_CONTEXT_PROFILE,
    entry_matches_model,
    find_custom_model_entry,
    resolve_custom_model_selection,
)
from runtime.platform.models.model_capabilities import heuristic_model_context_window


def read_custom_models() -> dict[str, Any] | None:
    try:
        from runtime.platform.process.paths import app_paths

        path = app_paths().custom_models_path
        if not path.exists():
            return None
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else None
    except (OSError, ValueError, ImportError, TypeError):
        return None


def custom_model_entry_for(model: str, base_url: str | None = None) -> dict[str, Any] | None:
    """Resolve the operator entry behind ``model``.

    ``base_url`` is the endpoint the caller is actually about to hit. Passing
    it keeps a relay from lending one vendor's entry flags to a same-named
    model served by another vendor; omitting it preserves the historical
    model-only lookup for callers that have no endpoint context.
    """

    data = read_custom_models()
    if not isinstance(data, dict):
        return None
    selection = resolve_custom_model_selection(data, model)
    if selection is not None:
        return selection.entry
    return find_custom_model_entry(data, model, base_url)


def model_supports_tool_use(model: str, base_url: str | None = None) -> bool:
    """Return whether the operator permits native function calling.

    ``base_url`` anchors the lookup on the endpoint actually being called,
    so a relay cannot lend one vendor's declaration to a same-named model
    served by another.
    """

    entry = custom_model_entry_for(model, base_url)
    return not (isinstance(entry, dict) and entry.get("supports_tool_use") is False)


def model_omits_sampling_parameters(model: str, base_url: str | None = None) -> bool:
    """Return whether sampling knobs must be omitted for this model."""

    entry = custom_model_entry_for(model, base_url)
    return bool(entry.get("omit_sampling_parameters")) if isinstance(entry, dict) else False


def model_is_openai_compat_endpoint(model: str, base_url: str | None = None) -> bool:
    """Whether ``model`` maps to an operator-added OpenAI-compatible endpoint.

    Operator endpoints are the ones declared in ``custom_models.json`` that
    talk the OpenAI chat/responses wire format (``provider: "openai"`` plus a
    custom ``base_url``). Reasoning models across this family (Kimi, DeepSeek,
    Qwen, GLM, Moonshot, …) all honour the extended-thinking envelope and
    silently ignore it when unsupported — so it is safe to probe.
    """
    entry = custom_model_entry_for(model, base_url)
    if not isinstance(entry, dict):
        return False
    provider = str(entry.get("provider", "")).lower()
    return provider in ("openai", "") and bool(entry.get("base_url"))


def model_supports_vision(model: str) -> bool | None:
    """Operator-declared vision capability for a model id.

    Mirrors ``model_supports_tool_use`` / ``custom_model_supports_thinking``:
    the ``supports_vision`` field on the ``custom_models.json`` entry wins
    when declared. Unlike the tool-use helper (which defaults True), this
    returns ``None`` when undeclared so the caller can distinguish "known
    non-vision" from "don't know" — the runtime vision guard feeds images
    to unknown models and recovers on a 4xx, but never to a model that is
    explicitly marked ``supports_vision: false``.
    """
    entry = custom_model_entry_for(model)
    if isinstance(entry, dict):
        declared = entry.get("supports_vision")
        if isinstance(declared, bool):
            return declared
    return None


def custom_model_supports_thinking(model: str, base_url: str | None = None) -> bool:
    """Operator-declared thinking capability for a custom model.

    This is the single source of truth for the thinking channel on custom
    endpoints, applied uniformly by the cerebrum loop, gateway, and router:

      - ``supports_thinking: true``  -> always on
      - ``supports_thinking: false`` -> always off (opt-out for strict models
        that reject the thinking envelope with a hard 400)
      - absent                       -> forward-compat probe: OpenAI-compatible
        endpoints default to ON, because the upstream ignores the param when
        it does not think. New models therefore "just work" with no code or
        config change — the failure mode the allowlist approach kept hitting.
        Non-compat / first-party models stay conservative (off) and fall
        through to the built-in name allowlist instead.

    Strict models that break on the probe can be pinned off with
    ``supports_thinking: false`` (or ``unsupported_request_fields: ["thinking"]``).
    """
    entry = custom_model_entry_for(model, base_url)
    if isinstance(entry, dict):
        declared = entry.get("supports_thinking")
        if declared is True:
            return True
        if declared is False:
            return False
        # absent -> forward-compat default for OpenAI-compatible endpoints
        return model_is_openai_compat_endpoint(model, base_url)
    return False


def custom_model_default_reasoning_effort(model: str) -> str | None:
    """Operator-declared default reasoning effort for a custom model.

    ``default_reasoning_effort`` on the ``custom_models.json`` entry:

      - ``"off"`` | ``"high"`` | ``"max"`` — injected when the caller does
        not specify an effort (DeepSeek-native vocabulary).
      - ``"none"`` — disable injection for this model, even the built-in
        name-pattern default.
      - absent — leave to the built-in name patterns.

    Returns ``None`` when absent or malformed, so callers fall through to
    the built-in default rather than dropping the request.
    """

    entry = custom_model_entry_for(model)
    if not isinstance(entry, dict):
        return None
    value = entry.get("default_reasoning_effort")
    if value is None:
        return None
    normalized = str(value).strip().lower()
    if normalized in {"off", "high", "max", "none"}:
        return normalized
    return None


def _is_multi_model_entry(entry: dict[str, Any]) -> bool:
    if entry.get("managed_by_plugin"):
        return True
    raw_models = entry.get("models")
    if isinstance(raw_models, list):
        variants = [str(m).strip() for m in raw_models if str(m or "").strip()]
        return len(variants) > 1
    return False


def model_context_window(model: str) -> int | None:
    """Return the input window for a custom model.

    For single-model entries an operator's ``context_window`` wins immediately.
    For multi-model relay entries (e.g. ``opencode-zen``, ``deepseek``), resolve
    per-variant capability from models.dev / family heuristics first so a
    provider-level fallback never crushes 1M / 400K / 200K models to 128K/64K.
    """

    data = read_custom_models()
    selection = resolve_custom_model_selection(data, model) if isinstance(data, dict) else None
    entry = selection.entry if selection is not None else custom_model_entry_for(model)
    if not isinstance(entry, dict):
        return None
    if (
        selection is not None and selection.context_profile == LONG_CONTEXT_PROFILE
    ) or model.strip().endswith("::1m"):
        return 1_000_000
    capability_model = selection.model if selection is not None else model
    raw_context_window = entry.get("context_window")
    explicit: int | None = None
    if raw_context_window is not None:
        try:
            parsed = int(raw_context_window)
            if 8_192 <= parsed <= 2_000_000:
                explicit = parsed
        except (TypeError, ValueError):
            explicit = None

    if explicit is not None and not _is_multi_model_entry(entry):
        return explicit

    upstream = _upstream_context_window(capability_model)
    if upstream is not None:
        return upstream

    inferred = heuristic_model_context_window(capability_model)
    if inferred is not None:
        return inferred
    if explicit is not None:
        return explicit
    return 256_000 if raw_context_window is not None else None


def _upstream_context_window(model: str) -> int | None:
    """models.dev's window for ``model``, clamped to the range we accept."""
    from runtime.platform.models.model_capabilities import known_model_context_window

    value = known_model_context_window(model)
    if value is None:
        return None
    return value if 8_192 <= value <= 2_000_000 else None


def context_budget_tokens_for_model(model: str | None) -> int:
    """Return the coarse context budget used by pressure + compression.

    The hot path intentionally avoids tokenizer imports.  Budgets are in
    the same approximate token units as the turn token estimator so Chinese
    text no longer gets treated as if one character were one English
    character.
    """
    name = (model or "").lower()
    try:
        configured_window = model_context_window(model or "")
    except ImportError:
        configured_window = None
    if configured_window is not None:
        # Reserve 10% for the next response, tool schemas and provider-side
        # accounting differences instead of filling the advertised window.
        return max(25_000, int(configured_window * 0.9))
    # ChatGPT-login Codex requests currently hit a 64k transport boundary even
    # when the same model family advertises a larger direct-API context window.
    # Keep this route-specific so direct gpt-5.x API models retain 100k here.
    if name.startswith(("chatgpt/", "chatgpt:")):
        return 64_000
    if any(model_id in name for model_id in ("glm-5.2", "deepseek-v4-flash", "deepseek-v4-pro")):
        return 230_400
    if "claude-3-5" in name or "claude-4" in name or "claude-sonnet" in name:
        return 150_000
    if "gpt-4o" in name or "gpt-5" in name:
        return 100_000
    return 25_000


__all__ = [
    "context_budget_tokens_for_model",
    "custom_model_entry_for",
    "custom_model_default_reasoning_effort",
    "custom_model_supports_thinking",
    "entry_matches_model",
    "model_context_window",
    "model_omits_sampling_parameters",
    "model_supports_tool_use",
    "model_supports_vision",
    "read_custom_models",
]
