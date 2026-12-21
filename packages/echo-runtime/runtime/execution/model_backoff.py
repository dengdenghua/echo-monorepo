"""Bounded retries before the first streamed event, shared by both model loops."""

from __future__ import annotations

import time
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from typing import TypeVar

from runtime.platform.models.rescue_policy import (
    is_transient_rate_limit_error,
    parse_retry_after_seconds,
)
from runtime.safety.approval.cancellation import OperationCancelled, current_cancellation_token

_DELAYS = (5.0, 12.0)
_T = TypeVar("_T")


@dataclass(frozen=True)
class RateLimitRetry:
    attempt: int
    seconds: float
    waiting: bool

    @property
    def message(self) -> str:
        return f"触发模型速率限制，等待 {self.seconds:g}s 后自动重试…"


def _wait_rate_limit_backoff(seconds: float) -> bool:
    token = current_cancellation_token()
    deadline = time.monotonic() + seconds
    while not token.is_cancelled:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            return True
        time.sleep(min(remaining, 0.25))
    return False


def model_events_with_backoff(
    start: Callable[[], Iterator[_T]],
) -> Iterator[_T | RateLimitRetry]:
    """Never replay a stream after text, reasoning or a tool event has escaped."""
    for attempt in range(len(_DELAYS) + 1):
        current_cancellation_token().throw_if_cancelled()
        try:
            events = iter(start())
            first = next(events)
        except StopIteration:
            return
        except Exception as exc:
            if attempt >= len(_DELAYS) or not is_transient_rate_limit_error(exc):
                raise
            delay = parse_retry_after_seconds(exc, default_s=_DELAYS[attempt], max_s=15.0)
            yield RateLimitRetry(attempt + 1, delay, waiting=True)
            if not _wait_rate_limit_backoff(delay):
                raise OperationCancelled() from None
            yield RateLimitRetry(attempt + 1, delay, waiting=False)
            continue
        yield first
        yield from events
        return
