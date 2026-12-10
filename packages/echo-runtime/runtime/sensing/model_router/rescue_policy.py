"""Compatibility exports for the canonical platform model-rescue policy."""

from __future__ import annotations

from runtime.platform.models.rescue_policy import (
    is_model_stalled,
    is_retryable_model_error,
    is_transient_rate_limit_error,
    is_zero_quota_error,
    model_rescue_quality,
    next_custom_model_fallback,
    note_model_stall,
    note_model_zero_quota,
    parse_retry_after_seconds,
)

__all__: list[str] = [
    "is_model_stalled",
    "is_retryable_model_error",
    "is_transient_rate_limit_error",
    "is_zero_quota_error",
    "model_rescue_quality",
    "next_custom_model_fallback",
    "note_model_stall",
    "note_model_zero_quota",
    "parse_retry_after_seconds",
]
