"""Per-model capability facts from the bundled models.dev snapshot.

Our OpenAI-compat profiles are per-PROVIDER, which is right for request quirks
a whole vendor shares and wrong for facts that differ between one vendor's own
models. Measured examples:

* ``kimi-k3`` answers HTTP 400 when sent ``temperature``; its siblings on the
  same endpoint accept it. Today that only works because an operator hand-set
  ``omit_sampling_parameters`` on that entry — any unconfigured model on a
  relay gets the wrong default.
* A relay's ``deepseek-v4-flash`` has a 1M input window where the hand-written
  entry claimed 128k, so context budgeting truncated eight times too early.

The snapshot is vendored (``resources/models/capabilities.json``) rather than
fetched, so startup makes no network call and offline installs behave the
same. Refresh it with ``make refresh-model-capabilities``.

Precedence is deliberate: an operator's own ``custom_models.json`` declaration
always wins. This module only fills in what the operator did not say.
"""

from __future__ import annotations

import json
import logging
import re
from functools import lru_cache
from typing import Any

_logger = logging.getLogger(__name__)

_SNAPSHOT_RELATIVE = ("resources", "models", "capabilities.json")


@lru_cache(maxsize=1)
def _snapshot() -> dict[str, dict[str, Any]]:
    """Load and cache the bundled snapshot.

    Every failure mode degrades to an empty mapping: a missing or corrupt
    snapshot must leave the runtime exactly as it behaved before this module
    existed, never break a model call.
    """
    try:
        from runtime.platform.process.paths import resources_root

        path = resources_root().joinpath(*_SNAPSHOT_RELATIVE)
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError, ImportError) as exc:
        _logger.debug("model capability snapshot unavailable: %s", exc)
        return {}
    models = raw.get("models") if isinstance(raw, dict) else None
    if not isinstance(models, dict):
        return {}
    return {k: v for k, v in models.items() if isinstance(v, dict)}


def _record(model: str) -> dict[str, Any]:
    """Capability record for ``model``, tolerating our own id decorations.

    Model names reaching the router may carry the ``::1m`` long-context
    suffix, and relays sometimes namespace ids as ``vendor/model``. Try the
    literal id first, then those two normalizations, before giving up.
    """
    snapshot = _snapshot()
    if not snapshot:
        return {}
    probe = (model or "").strip()
    if not probe:
        return {}
    for candidate in (probe, probe.removesuffix("::1m"), probe.rsplit("/", 1)[-1]):
        record = snapshot.get(candidate)
        if isinstance(record, dict):
            return record
    return {}


_CHATGPT_ROUTE_RE = re.compile(r"^chatgpt[/:]")
_O34_MODEL_RE = re.compile(r"\bo[34]\b")
_O1_MODEL_RE = re.compile(r"\bo1\b")


def heuristic_model_context_window(model: str | None) -> int | None:
    """Infer context window purely from model identifier naming conventions."""
    raw = (model or "").strip()
    if not raw or raw.lower() == "auto":
        return None
    name = raw.lower()
    if _CHATGPT_ROUTE_RE.match(name):
        return 64_000
    if any(
        tok in name
        for tok in ("gemini-1.5", "gemini-2", "gemini-3", "gpt-4.1", "gpt-6", "deepseek-v4")
    ):
        return 1_000_000
    if "gpt-5" in name:
        return 400_000
    if any(tok in name for tok in ("glm-5", "glm-4.5", "glm-4.6")):
        return 256_000
    if "claude" in name or "anthropic" in name or _O34_MODEL_RE.search(name):
        return 200_000
    if any(
        tok in name for tok in ("gpt-4o", "kimi", "moonshot", "deepseek", "qwen")
    ) or _O1_MODEL_RE.search(name):
        return 128_000
    return None


def known_model_context_window(model: str) -> int | None:
    """Upstream-declared input window, or None when unknown."""
    from .official_capabilities import official_model_capabilities

    value = official_model_capabilities(model).get("context_window", _record(model).get("context"))
    return value if isinstance(value, int) and value > 0 else None


def model_rejects_temperature(model: str) -> bool:
    """Whether sending ``temperature`` to this model is an error.

    Only an explicit upstream ``temperature: false`` returns True; an unknown
    model is assumed to accept sampling parameters, as before.
    """
    return _record(model).get("temperature") is False


def model_is_reasoning(model: str) -> bool:
    """Whether the model spends output tokens on reasoning before writing.

    Callers use this to raise an output-token floor: a budget that only covers
    the thinking yields HTTP 200 with empty content.
    """
    return _record(model).get("reasoning") is True


@lru_cache(maxsize=1)
def _free_by_provider() -> dict[str, frozenset[str]]:
    """Zero-cost model ids per upstream provider, from the same snapshot."""
    try:
        from runtime.platform.process.paths import resources_root

        path = resources_root().joinpath(*_SNAPSHOT_RELATIVE)
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError, ImportError) as exc:
        _logger.debug("model capability snapshot unavailable: %s", exc)
        return {}
    section = raw.get("free_by_provider") if isinstance(raw, dict) else None
    if not isinstance(section, dict):
        return {}
    return {
        str(provider): frozenset(str(m) for m in models)
        for provider, models in section.items()
        if isinstance(models, list)
    }


def _probe(model: str) -> str:
    return (model or "").strip().removesuffix("::1m")


def model_is_free(model: str, provider: str | None = None) -> bool:
    """Whether upstream prices this model at zero input cost.

    Pass ``provider`` (a models.dev provider id such as ``opencode``) whenever
    the caller knows which service it will actually bill against. Price is the
    one fact that differs between providers hosting the same model id: on the
    live dump 162 ids are free on one provider and paid on another, so
    ``qwen3.5-plus`` is free on ``alibaba-coding-plan-cn`` and costs 0.2 on
    ``opencode``. This is the lookup the OpenCode CLI performs — by provider,
    never by bare model name.

    Without a provider the flattened flag applies, which the distiller only
    sets when EVERY provider listing the id prices it at zero. Falling back to
    the ``*-free`` suffix is last resort for an id the snapshot never saw; a
    non-suffix id is never guessed free, so a paid Gemini release cannot
    inherit a Free badge the way it did from the old hardcoded list.
    """

    probe = _probe(model)
    if not probe:
        return False
    if provider:
        known = _free_by_provider().get(provider)
        # A hit is decisive. A miss is NOT: the vendored snapshot lags the
        # provider's own catalog, so a model published after the last refresh
        # is simply absent here and still has to reach the suffix check below,
        # or every newly shipped ``*-free`` model would render as paid until
        # someone regenerates the snapshot.
        if known and (probe in known or probe.rsplit("/", 1)[-1] in known):
            return True
    record = _record(model)
    if "free" in record:
        return record.get("free") is True
    return probe.rsplit("/", 1)[-1].endswith("-free")


def reset_capability_cache() -> None:
    """Drop the cached snapshot. For tests that patch the resources root."""
    _snapshot.cache_clear()
    _free_by_provider.cache_clear()


__all__ = [
    "heuristic_model_context_window",
    "known_model_context_window",
    "model_is_free",
    "model_is_reasoning",
    "model_rejects_temperature",
    "reset_capability_cache",
]
