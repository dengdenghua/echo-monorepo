"""Surface-priority and rule activation helpers extracted from capability_router."""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any

_LEADING_CHROME_SKILLS = (
    "browser_state",
    "browser_get",
    "browser_navigate",
    "browser_extract",
    "browser_find",
    "browser_click",
    "browser_type",
    "browser_upload",
    "browser_wait",
    "browser_scroll",
    "browser_screenshot",
    "live_browser_state",
    "live_browser_current_url",
    "live_browser_extract",
    "live_browser_screenshot",
)

_LEADING_BROWSER_SKILLS = (
    "live_browser_state",
    "live_browser_current_url",
    "live_browser_navigate",
    "live_browser_extract",
    "live_browser_find",
    "live_browser_click",
    "live_browser_type",
    "live_browser_wait",
    "live_browser_scroll",
    "live_browser_screenshot",
    "browser_state",
    "browser_navigate",
    "browser_click",
    "browser_type",
    "browser_upload",
    "browser_wait",
    "browser_scroll",
    "browser_extract",
    "browser_screenshot",
)

_LEADING_CODE_UI_SKILLS = (
    "browser_navigate",
    "browser_state",
    "browser_type",
    "browser_click",
    "browser_extract",
    "browser_wait",
    "browser_find",
    "browser_screenshot",
    "browser_get",
)

_FILE_SKILLS = (
    "list_cwd",
    "read_file",
    "write_text_file",
    "edit_file",
    "git_diff",
)

_DISCOVERY_TAILS = (
    "search_capabilities",
    "query_capability",
    "use_capability",
    "search_skills",
    "query_skill",
)


def apply_rule_and_path_activations(
    *,
    rules: Sequence[dict[str, Any]],
    pathish_re: Any,
    text: str,
    mode: str,
    local_trace: Any,
    labels: list[str],
    skills: list[str],
    terms: list[str],
    desktop_capture_requested_fn: Any,
) -> None:
    """Apply keyword/mode rules and path-shape activation onto ``labels``/``skills``."""
    for rule in rules:
        mode_hit = bool(mode and mode in rule["modes"])
        keyword_hits = [kw for kw in rule["keywords"] if str(kw).lower() in text]
        if rule["label"] == "desktop-ui" and desktop_capture_requested_fn(text):
            keyword_hits.append("desktop-capture-action")
        if not mode_hit and not keyword_hits:
            continue
        labels.append(rule["label"])
        if mode_hit and keyword_hits:
            hit_basis = f"mode={mode!r} 且关键词 {keyword_hits} 命中"
        elif mode_hit:
            hit_basis = f"mode={mode!r} 命中"
        else:
            hit_basis = f"关键词 {keyword_hits} 命中"
        local_trace.record_decision(
            "capability_router.activate",
            conclusion=f"激活能力 {rule['label']}",
            basis=hit_basis,
            mode=mode,
            keyword_hits=keyword_hits,
        )
        terms.extend(keyword_hits[:3] or ([mode] if mode_hit else []))
        skills.extend(rule["skills"])

    if pathish_re.search(text):
        labels.append("files")
        local_trace.record_decision(
            "capability_router.activate",
            conclusion="激活能力 files",
            basis="files 能力激活：路径特征命中",
        )
        skills.extend(_FILE_SKILLS)


def apply_surface_and_pinned_activations(
    *,
    goal: str,
    user_context: dict[str, Any] | None,
    registry: Any,
    local_trace: Any,
    pinned_surfaces: tuple[str, ...],
    pinned_skills: tuple[str, ...],
    pack_expanded_skills: list[str],
    labels: list[str],
    skills: list[str],
    terms: list[str],
    isolated_code_ui_regression_fn: Any,
    skill_available_fn: Any,
    dedupe_fn: Any,
    filter_surface_compatible_skills_fn: Any,
) -> list[str]:
    """Promote surface/design/pinned priorities, filter, and append discovery skills."""
    if "chrome" in pinned_surfaces:
        labels.append("external-chrome")
        local_trace.record_decision(
            "capability_router.activate",
            conclusion="激活能力 external-chrome",
            basis="external-chrome 能力激活：@mention 指定",
            pinned_surfaces=pinned_surfaces,
        )
        terms.append("@Chrome")
        skills = [*_LEADING_CHROME_SKILLS, *skills]
    elif "browser" in pinned_surfaces:
        labels.append("browser-ui")
        local_trace.record_decision(
            "capability_router.activate",
            conclusion="激活能力 browser-ui",
            basis="browser-ui 能力激活：@mention 指定",
            pinned_surfaces=pinned_surfaces,
        )
        terms.append("@Browser")
        skills = [*_LEADING_BROWSER_SKILLS, *skills]

    if isolated_code_ui_regression_fn(user_context):
        labels.append("code-ui-regression")
        local_trace.record_decision(
            "capability_router.activate",
            conclusion="激活能力 code-ui-regression",
            basis="code-ui-regression 能力激活：isolated browser regression 配置命中",
        )
        skills = [*_LEADING_CODE_UI_SKILLS, *skills]

    from runtime.core.cerebrum.design_capabilities import design_priority, is_design_context

    if is_design_context(user_context):
        labels.append("design")
        skills = [*design_priority(goal, user_context, registry), *skills]

    leading: list[str] = []
    if pinned_skills:
        leading.extend(name for name in pinned_skills if skill_available_fn(registry, name))
    if pack_expanded_skills:
        leading.extend(name for name in pack_expanded_skills if skill_available_fn(registry, name))
    if leading:
        skills = [*leading, *skills]
        if "pinned" not in labels:
            labels.append("pinned")
            local_trace.record_decision(
                "capability_router.activate",
                conclusion="激活能力 pinned",
                basis="pinned 能力激活：@skill/@pack 显式指定",
                pinned_skills=pinned_skills,
                pack_expanded_skills=pack_expanded_skills,
            )

    filtered = [name for name in dedupe_fn(skills) if skill_available_fn(registry, name)]
    filtered = filter_surface_compatible_skills_fn(
        filtered,
        user_context=user_context,
        goal=goal,
    )
    if filtered:
        for name in _DISCOVERY_TAILS:
            if skill_available_fn(registry, name):
                filtered.append(name)
    return filtered
