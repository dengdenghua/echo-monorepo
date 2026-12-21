"""Skill registration helpers extracted from browser_act_skills.py."""

from __future__ import annotations

from typing import Any

from .registry import Skill, SkillRegistry


def _live_interaction_skills(mod: Any) -> list[Skill]:
    """Return interactive live-browser action skills."""
    return [
        Skill(
            name="live_browser_click",
            description=(
                "Click an element on the **current active browser tab** by "
                "CSS selector. Echo prefers its desktop webview and uses "
                "the signed-in Chrome relay when no desktop webview is active.\n"
                "Args: {selector: CSS selector, e.g. 'button[type=submit]' "
                "or '#login'}.\n"
                "For Chrome relay screenshots, alternatively pass {x, y, image_width, "
                "image_height, snapshot_id} with NO selector. x/y are pixels in the "
                "returned image; use visual_observation.image_width/image_height and "
                "the screenshot's snapshot_id. Coordinates are scaled to the viewport. "
                "A snapshot permits one click and expires after 120 seconds; take a new "
                "screenshot after navigation, scroll, resize, or a rejected click.\n"
                "Returns {ok, tag, text, error?}. Use `browser_extract` "
                "after click to read the resulting page."
            ),
            affinity=["browser", "automation", "web"],
            cost_profile="low",
            trusted_source="skill://browser_act/click",
            handler=mod._h_click,
        ),
        Skill(
            name="live_browser_type",
            description=(
                "Type text into an input/textarea on the current active "
                "browser tab.\nArgs: {selector: CSS, text: string to type, "
                "clear?: bool (default false; true clears existing first)}.\n"
                "Triggers `input` and `change` events so React/Vue forms see "
                "the change. Returns {ok, value, error?}."
            ),
            affinity=["browser", "automation", "form"],
            cost_profile="low",
            trusted_source="skill://browser_act/type",
            handler=mod._h_type,
        ),
        Skill(
            name="live_browser_wait",
            description=(
                "Poll for a CSS selector to appear (and be visible) on the "
                "current page. Use after navigation or click when the next "
                "step needs an element that loads async.\n"
                "Args: {selector: CSS, timeout?: ms (default 10000)}.\n"
                "Returns {ok, elapsed, error?}."
            ),
            affinity=["browser", "automation", "wait"],
            cost_profile="low",
            trusted_source="skill://browser_act/wait",
            handler=mod._h_wait,
        ),
        Skill(
            name="live_browser_scroll",
            description=(
                "Scroll the current page. Two modes:\n"
                "- {selector: CSS} · scroll the element into view (smooth)\n"
                "- {delta_y: pixels} · scroll the page by N pixels (positive=down)\n"
                "Returns {ok, y?, error?}."
            ),
            affinity=["browser", "automation"],
            cost_profile="low",
            trusted_source="skill://browser_act/scroll",
            handler=mod._h_scroll,
        ),
        Skill(
            name="live_browser_navigate",
            description=(
                "Load a new URL in the current active tab.\n"
                "Args: {url: full https://... URL}.\n"
                "Returns {ok, url, error?}. Follow with `browser_extract` "
                "or `browser_wait` to confirm load."
            ),
            affinity=["browser", "navigation"],
            cost_profile="low",
            trusted_source="skill://browser_act/navigate",
            handler=mod._h_navigate,
        ),
    ]


def _live_observation_skills(mod: Any, registry: SkillRegistry) -> list[Skill]:
    """Return live-browser extraction, inspection, JS execution, and alias skills."""
    find_description = (
        "Find text on the current active browser tab and return match "
        "snippets. Args: {text/query, case_sensitive?, max_results?, "
        "context_chars?}. Returns {ok, url, title, count, matches, error?}."
    )
    state_description = (
        "Return the current active browser tab state: URL, title, viewport, "
        "scroll, and visible links/buttons/inputs/headings. Args: {max_items?}."
    )
    items: list[Skill] = [
        Skill(
            name="live_browser_extract",
            description=(
                "Read the current page's text content (article body or main, "
                "fall back to body). Excludes scripts/styles/iframes. "
                "Truncated to 20K chars.\n"
                "Args: {} (none).\n"
                "Returns {ok, url, title, text, truncated, textLength, error?}.\n"
                "Use this as the agent's primary 'see the page' primitive — "
                "cheap, fast, no LLM-vision cost."
            ),
            affinity=["browser", "read", "extract"],
            cost_profile="low",
            trusted_source="skill://browser_act/extract",
            handler=mod._h_extract,
        ),
        Skill(
            name="live_browser_screenshot",
            description=(
                "Capture a screenshot of the current active tab as a base64 "
                "PNG data URL. EXPENSIVE in context (data URL ~hundreds of "
                "KB chars). Prefer `browser_extract` for text-based reasoning. "
                "Use screenshot only when visual layout / image content "
                "actually matters.\nArgs: {} (none).\n"
                "Returns {ok, dataUrl, width, height, error?}."
            ),
            affinity=["browser", "vision", "screenshot"],
            cost_profile="mid",
            trusted_source="skill://browser_act/screenshot",
            handler=mod._h_screenshot,
        ),
        Skill(
            name="live_browser_execute_js",
            description=(
                "Run arbitrary JavaScript in the current page's main world. "
                "Escape hatch for things not covered by other primitives. "
                "Returns {ok, result, error?} where `result` is the JS "
                "expression's return value (must be JSON-serializable).\n"
                "Args: {code: JavaScript expression or IIFE}.\n"
                "Examples:\n"
                "- code='document.querySelectorAll(\"a\").length' → count links\n"
                "- code='[...document.querySelectorAll(\"h1\")].map(el=>el.innerText)' → all H1 text\n"
                "USE WITH CAUTION · arbitrary JS can break the page."
            ),
            affinity=["browser", "advanced", "automation"],
            cost_profile="low",
            trusted_source="skill://browser_act/execute_js",
            handler=mod._h_execute_js,
        ),
        Skill(
            name="live_browser_current_url",
            description=(
                "Return the URL and title of the current active browser tab. "
                "Cheap probe — use to verify navigation succeeded or to "
                "remember where you are without re-reading content.\n"
                "Args: {} (none).\nReturns {ok, url, title, error?}."
            ),
            affinity=["browser", "probe"],
            cost_profile="low",
            trusted_source="skill://browser_act/current_url",
            handler=mod._h_current_url,
        ),
        Skill(
            name="live_browser_find",
            description=find_description,
            affinity=["browser", "read", "find"],
            cost_profile="low",
            trusted_source="skill://browser_act/find",
            handler=mod._h_find,
        ),
        Skill(
            name="live_browser_state",
            description=state_description,
            affinity=["browser", "read", "observe"],
            cost_profile="low",
            trusted_source="skill://browser_act/state",
            handler=mod._h_state,
        ),
    ]
    if not registry.has("browser_find"):
        items.append(
            Skill(
                name="browser_find",
                description=find_description,
                affinity=["browser", "read", "find"],
                cost_profile="low",
                trusted_source="skill://browser_act/browser_find_alias",
                handler=mod._h_find,
            )
        )
    if not registry.has("browser_state"):
        items.append(
            Skill(
                name="browser_state",
                description=state_description,
                affinity=["browser", "read", "observe"],
                cost_profile="low",
                trusted_source="skill://browser_act/browser_state_alias",
                handler=mod._h_state,
            )
        )
    return items


def register_browser_act_skills_impl(mod: Any, registry: SkillRegistry) -> int:
    """Register all live-browser skills using handlers attached to ``mod``."""
    items = [
        *_live_interaction_skills(mod),
        *_live_observation_skills(mod, registry),
    ]
    for skill in items:
        registry.register(skill)
    return len(items)
