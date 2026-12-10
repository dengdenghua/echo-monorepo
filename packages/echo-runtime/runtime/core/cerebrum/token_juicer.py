"""Backward-compatible re-export facade for :mod:`runtime.platform.context.token_juicer`."""

from __future__ import annotations

from runtime.platform.context.token_juicer import (
    _PROTECTED_RE as _PROTECTED_RE,
)
from runtime.platform.context.token_juicer import (
    JuiceStats as JuiceStats,
)
from runtime.platform.context.token_juicer import (
    _dedup_repeated_lines as _dedup_repeated_lines,
)
from runtime.platform.context.token_juicer import (
    _find_json_array_end as _find_json_array_end,
)
from runtime.platform.context.token_juicer import (
    _hard_cap as _hard_cap,
)
from runtime.platform.context.token_juicer import (
    _hard_cap_parallel_sections as _hard_cap_parallel_sections,
)
from runtime.platform.context.token_juicer import (
    _looks_like_python as _looks_like_python,
)
from runtime.platform.context.token_juicer import (
    _shorten_long_urls as _shorten_long_urls,
)
from runtime.platform.context.token_juicer import (
    _skeletonize_python as _skeletonize_python,
)
from runtime.platform.context.token_juicer import (
    _strip_html as _strip_html,
)
from runtime.platform.context.token_juicer import (
    _trim_oversized_arrays as _trim_oversized_arrays,
)
from runtime.platform.context.token_juicer import (
    is_enabled as is_enabled,
)
from runtime.platform.context.token_juicer import (
    juice as juice,
)
from runtime.platform.context.token_juicer import (
    juice_observation as juice_observation,
)

__all__ = [
    "JuiceStats",
    "is_enabled",
    "juice",
    "juice_observation",
]
