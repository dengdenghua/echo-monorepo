"""Backwards-compatible re-exports of the composition model-selection block.

The canonical contract (:class:`ModelSelection`, :class:`ModelSelector`) and
default implementation (:class:`DefaultModelSelector`) now live in
``runtime.platform.models.selector`` so lower layers (such as
``platform.process``) can depend on them without importing ``sensing``.
"""

from __future__ import annotations

from runtime.platform.models.selector import (
    DefaultModelSelector,
    ModelSelection,
    ModelSelector,
)

__all__ = ["DefaultModelSelector", "ModelSelection", "ModelSelector"]
