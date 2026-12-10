"""Engine-neutral context engineering primitives (cache-stable prompts & token juicing)."""

from runtime.platform.context.stable_prompt import (
    StablePromptBuilder,
    render_volatile_as_user_message,
)
from runtime.platform.context.token_juicer import (
    JuiceStats,
    is_enabled,
    juice,
    juice_observation,
)

__all__ = [
    "StablePromptBuilder",
    "render_volatile_as_user_message",
    "JuiceStats",
    "is_enabled",
    "juice",
    "juice_observation",
]
