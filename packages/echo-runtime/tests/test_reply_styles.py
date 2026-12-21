"""Tests for the reply-style registry and the system-overview anchor.

Both are prompt-content mechanisms lifted from the WorkBuddy template
post-mortem:
- reply styles are a selectable content dimension (style/ template set);
- the system-overview anchor is a tiny byte-stable "north star" paragraph
  placed at the very top of the system prompt (system-reminder pattern).

The default style must keep the long-standing emoji decoration byte-for-byte
so existing turns behave identically.
"""

from __future__ import annotations

from runtime.core.cerebrum.reply_styles import (
    DEFAULT_REPLY_STYLE,
    REPLY_STYLE_NAMES,
    is_reply_style,
    reply_style_prompt,
)


def test_default_style_preserves_emoji_decoration() -> None:
    default = reply_style_prompt(None)
    assert default is not None
    assert default.startswith("\n<reply-style>\n")
    assert default.endswith("</reply-style>")
    # The classic emoji markers must survive: existing turns depend on them.
    for marker in ("✅", "📌", "🎯", "⚠️"):
        assert marker in default


def test_unset_and_unknown_styles_fall_back_to_default() -> None:
    default = reply_style_prompt(None)
    assert reply_style_prompt("") == default
    assert reply_style_prompt("not-a-style") == default
    assert reply_style_prompt("default") == default


def test_professional_style_drops_decorative_emoji() -> None:
    professional = reply_style_prompt("professional")
    assert professional is not None
    assert "专业克制" in professional
    for marker in ("📌", "🎯", "📋", "🛠"):
        assert marker not in professional


def test_all_registered_styles_return_nonempty_sections() -> None:
    for name in REPLY_STYLE_NAMES:
        section = reply_style_prompt(name)
        assert section is not None and len(section) > 30, name
    assert DEFAULT_REPLY_STYLE == "default"
    assert is_reply_style("friendly")
    assert not is_reply_style("nope")
