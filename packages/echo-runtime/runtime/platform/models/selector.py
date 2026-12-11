"""Model selection contract and default implementation — the "model-router" block.

Design doc: ``docs/architecture/blocks.md`` §2 (``model-router`` block).

Distinction from the execution router
-------------------------------------
``runtime.platform.models.llm.ModelRouter`` is the *execution* interface:
it takes a fully-formed ``ModelRequest`` and performs the upstream call.
This module is the *selection* interface: given the task/role/budget, decide
WHICH model (+ parameters) to run. A swappable ``ModelSelector`` is what lets
operators change "cheap roles use the cheap model" policy, add a local model
tier, or route by budget — without touching cerebrum.

Like ``ModelRouter``, the protocol and its default implementation
(``DefaultModelSelector``) live in ``platform.models`` so lower layers
(kernel/safety/memory/platform.process) can depend on them without importing
``sensing``.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Protocol, runtime_checkable

__all__ = ["DefaultModelSelector", "ModelSelection", "ModelSelector"]


@dataclass(frozen=True)
class ModelSelection:
    """The decision: which model, with which reasoning profile."""

    model: str
    reasoning_effort: str | None = None


@runtime_checkable
class ModelSelector(Protocol):
    """Narrow, implementation-agnostic model-selection contract."""

    def select(
        self,
        *,
        role: str,
        default_model: str,
        context: dict[str, Any] | None = None,
        declared_model: str | None = None,
        use_cheap_model: bool = False,
        cheap_model: str | None = None,
    ) -> ModelSelection:
        """Return the model choice for one run.

        Parameters mirror today's precedence chain exactly:
          explicit ``context["model_name"]`` > ``declared_model`` (agent
          definition) > ``cheap_model`` (when ``use_cheap_model``) >
          ``default_model``. Implementations may change the policy, but the
          inputs stay stable so consumers don't need to know the policy.
        """
        ...


class DefaultModelSelector:
    """Reproduce the runtime's established model-selection precedence."""

    name = "default"

    def select(
        self,
        *,
        role: str,
        default_model: str,
        context: dict[str, Any] | None = None,
        declared_model: str | None = None,
        use_cheap_model: bool = False,
        cheap_model: str | None = None,
    ) -> ModelSelection:
        # 1. Explicit per-call override wins (bridge injects it for both
        #    explicit overrides and resolved cheap routing).
        if isinstance(context, dict):
            override = context.get("model_name")
            if isinstance(override, str) and override.strip():
                return ModelSelection(model=override.strip())

        # 2. Agent definition pins a model.
        if isinstance(declared_model, str) and declared_model.strip():
            return ModelSelection(model=declared_model.strip())

        # 3. Cheap routing for cheap-eligible roles.
        if use_cheap_model and isinstance(cheap_model, str) and cheap_model.strip():
            return ModelSelection(model=cheap_model.strip())

        # 4. Planner/stack default.
        return ModelSelection(
            model=default_model.strip() if isinstance(default_model, str) else default_model
        )
