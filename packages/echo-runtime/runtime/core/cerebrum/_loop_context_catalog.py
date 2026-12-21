"""Skill catalog formatting helpers for ReAct prompt assembly.

Extracted from ``_react_context_helpers.py`` to keep context modules under the
1000-line ceiling without altering behavior or public exports.
"""

from __future__ import annotations

import re
from collections.abc import Collection
from typing import Any

from runtime.core.cerebrum._visibility_trace import (
    active_trace,
    record_visibility,
    reset_active_trace,
    set_active_trace,
)
from runtime.core.cerebrum.capability_router import (
    activate_capabilities,
    order_skill_names,
)

_CODE_TEXT_EXTENDED_INTENT_RE = re.compile(
    r"\b(?:browser|playwright|chrome|screenshot|pdf|docx|pptx|xlsx|excel|word|"
    r"slide|chart|diagram|mermaid|visual|image|video|audio|voice|email|mail|"
    r"calendar|dingtalk|feishu|slack|swarm|subagent|research|web\s+search|"
    r"monorepo|multi[- ]?module|worktree|across\s+(?:all\s+)?packages|parallel\s+refactor)\b|"
    r"浏览器|截图|网页|画图|图表|可视化|流程图|生成图片|视频|音频|邮件|日程|"
    r"钉钉|飞书|深度研究|联网|搜索资料|调研|跨模块|多模块|多包|并行重构|分治",
    re.IGNORECASE,
)


def _filter_visible_skills(
    registry: Any,
    *,
    user_context: dict | None,
    agent: Any,
    goal: str,
    include_names: Collection[str] | None,
) -> list[str]:
    """Filter registry skills by enablement, surface, include list, and agent policy."""
    try:
        names = list(registry.all_names())
    except (AttributeError, TypeError, ValueError):  # noqa: BLE001
        return []

    hidden_in_react: set[str] = {
        "exit_plan_mode",
        "call_agent",
    }

    def _enabled(name: str) -> bool:
        try:
            return bool(registry.is_enabled(name))
        except (AttributeError, TypeError, ValueError):  # noqa: BLE001
            return True

    names = [n for n in names if n not in hidden_in_react and _enabled(n)]
    if include_names is not None:
        allowed_names = frozenset(include_names)
        names = [name for name in names if name in allowed_names]

    from runtime.core.cerebrum.capability_router import filter_surface_compatible_skills

    names = filter_surface_compatible_skills(
        names,
        user_context=user_context,
        goal=goal,
    )

    if agent is not None:
        allowed: set[str] | None
        try:
            allowed = set(agent.allowed_skill_union())
            agent_aff = {str(a).lower() for a in agent.affinity()}
        except (AttributeError, TypeError, ValueError):  # noqa: BLE001 - fail open to old behavior
            allowed = None
            agent_aff = set()

        if allowed is not None:
            allow_all = "*" in allowed
            try:
                from runtime.execution.all_skills import skill_kind as _classify
            except ImportError:
                _classify = lambda skill_id: "domain"  # noqa: E731

            def _visible(name: str) -> bool:
                if allow_all:
                    return True
                if name in allowed:
                    return True
                kind = _classify(name)
                if kind == "domain":
                    try:
                        skill = registry.get(name)
                        skill_aff = {
                            str(a).lower() for a in (getattr(skill, "affinity", None) or [])
                        }
                    except (AttributeError, TypeError, ValueError):  # noqa: BLE001
                        return True
                    if not skill_aff:
                        return False
                    if not agent_aff:
                        return True
                    return bool(skill_aff & agent_aff)
                return False

            names = [n for n in names if _visible(n)]

    return names


def _build_priority_skills(
    *,
    media_cap: bool,
    slim_code_text_catalog: bool,
    git_cap: bool,
    delegation_cap: bool,
    is_deep_mode: bool,
    browser_cap: bool,
    research_cap: bool,
) -> list[str]:
    """Return the ordered priority skill list for the current capability flags."""
    return [
        *(["generate_image", "generate_video"] if media_cap else []),
        "todo_write",
        "search_capabilities",
        "find_capability",
        *([] if slim_code_text_catalog else ["visual_guidelines", "show_visual", "visual_status"]),
        "query_capability",
        "use_capability",
        "search_skills",
        "query_skill",
        "execute_skill",
        "list_cwd",
        "read_file",
        *(["read_file_range", "read_files"] if slim_code_text_catalog else []),
        "glob_files",
        "grep_text",
        "lsp_definition",
        "lsp_references",
        "lsp_document_symbols",
        "file_stats",
        "code_search",
        "code_find_symbol",
        "code_analyze",
        "write_text_file",
        "edit_file",
        "multi_edit_file",
        "apply_patch",
        "append_text_file",
        "edit_text_file",
        *([] if slim_code_text_catalog else ["web_search", "web_fetch", "fetch_url"]),
        "exec_shell",
        *(["run_tests", "run_checks", "lint_check"] if slim_code_text_catalog else []),
        "ipython",
        "background_exec",
        "read_background_output",
        "kill_background_exec",
        *(
            [
                "git_status",
                "git_diff",
                "git_log",
                "git_add",
                "git_commit",
                "git_branch",
            ]
            if git_cap
            else []
        ),
        *(
            [
                "call_agent_parallel",
                "bb_write",
                "bb_read",
                "bb_keys",
                *(["run_orchestration"] if is_deep_mode else []),
            ]
            if (delegation_cap and not slim_code_text_catalog)
            else []
        ),
        *(
            [
                "browser_navigate",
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
                "browser_get",
                "browser_extract",
                "browser_screenshot",
                "browser_click",
                "browser_type",
                "browser_upload",
                "screen_capture",
                "screen_info",
            ]
            if browser_cap
            else []
        ),
        *(["deep-research", "report-writing", "docx"] if research_cap else []),
    ]


def _select_ranked_skills(
    registry: Any,
    names: list[str],
    *,
    max_skills: int,
    user_context: dict | None,
    goal: str,
    include_names: Collection[str] | None,
    activation: Any,
) -> tuple[list[str], int, int]:
    """Rank, slim, and budget visible skills for catalog rendering."""
    _labels = set(activation.labels)
    _uc = user_context if isinstance(user_context, dict) else {}
    _browser_surface = str(_uc.get("browser_surface") or "").strip().lower()
    _browser_cap = bool(_labels & {"browser-ui", "external-chrome", "code-ui-regression"}) or (
        _browser_surface in {"browser", "chrome"}
    )
    _git_cap = bool(_labels & {"code", "files"})

    _delegation_mode = str(_uc.get("mode") or "").strip().lower()
    _delegation_agent_mode = str(_uc.get("agent_mode") or "").strip().lower()
    _workflow_preset = str(_uc.get("workflow_preset") or "").strip().lower()
    _personal_mode = str(_uc.get("personal_mode") or "").strip().lower()
    _is_deep_mode = _workflow_preset in ("audit.deep", "audit.ultracode", "ultracode")
    _delegation_cap = bool(
        (_labels & {"delegation", "swarm"})
        or _delegation_mode in {"code"}
        or _delegation_agent_mode in {"audit"}
    )
    _delegation_bits: list[str] = []
    if _labels & {"delegation", "swarm"}:
        _delegation_bits.append("标签 delegation/swarm 命中")
    if _delegation_mode in {"code"}:
        _delegation_bits.append("mode=code")
    if _delegation_agent_mode in {"audit"}:
        _delegation_bits.append("agent_mode=audit")
    record_visibility(
        "context.delegation_cap",
        conclusion=f"委派工具{'暴露' if _delegation_cap else '隐藏'}",
        basis="; ".join(_delegation_bits)
        if _delegation_bits
        else "未命中委派条件（标签/mode/agent_mode 均未匹配）",
        mode=_delegation_mode,
        agent_mode=_delegation_agent_mode,
        labels=sorted(_labels),
    )
    _research_cap = bool(
        (_labels & {"research"})
        or _personal_mode == "research"
        or _delegation_mode in {"deep", "deep_research", "research"}
    )
    _media_cap = "media-generation" in _labels
    _slim_code_text_catalog = bool(
        include_names is None
        and _delegation_mode == "code"
        and not _workflow_preset
        and not _personal_mode
        and not _browser_cap
        and not _research_cap
        and not _media_cap
        and not (_labels & {"delegation", "swarm"})
        and not _CODE_TEXT_EXTENDED_INTENT_RE.search(goal or "")
    )
    if _slim_code_text_catalog:
        _omit_non_code = frozenset(
            {
                "visual_guidelines",
                "show_visual",
                "visual_status",
                "web_search",
                "web_fetch",
                "fetch_url",
                "call_agent_parallel",
                "bb_write",
                "bb_read",
                "bb_keys",
                "run_orchestration",
            }
        )
        names = [n for n in names if n not in _omit_non_code]
    effective_max_skills = (
        min(max_skills, 36) if (_slim_code_text_catalog and max_skills >= 50) else max_skills
    )

    priority = _build_priority_skills(
        media_cap=_media_cap,
        slim_code_text_catalog=_slim_code_text_catalog,
        git_cap=_git_cap,
        delegation_cap=_delegation_cap,
        is_deep_mode=_is_deep_mode,
        browser_cap=_browser_cap,
        research_cap=_research_cap,
    )
    priority_set = set(priority)
    priority_set.update(activation.priority_skills)
    names = [n for n in priority if n in names] + [n for n in names if n not in priority_set]
    names = order_skill_names(
        names,
        activation=activation,
        registry=registry,
    )
    _catalog_total = len(names)
    if goal and len(names) > effective_max_skills:
        try:
            from runtime.execution.suckers.search import TfIdfSkillSearcher

            pinned = [n for n in names if n in priority_set]
            rest = [n for n in names if n not in priority_set]
            budget = max(0, effective_max_skills - len(pinned))
            relevant_order = TfIdfSkillSearcher(registry).search(goal, k=budget)
            relevant = [n for n in relevant_order if n in rest]
            relevant_set = set(relevant)
            fallback = [n for n in rest if n not in relevant_set]
            names = pinned + (relevant + fallback)[:budget]
        except Exception:  # noqa: BLE001 — selection is an optimization, never fatal
            pass
    record_visibility(
        "context.skill_catalog",
        conclusion=(
            f"技能目录 {_catalog_total} -> {min(len(names), effective_max_skills)} 保留"
            if _catalog_total > min(len(names), effective_max_skills)
            else f"技能目录 {min(len(names), effective_max_skills)} 条（未截断）"
        ),
        basis=(
            "pinned 优先 + TF-IDF 选择"
            if goal and _catalog_total > effective_max_skills
            else "总数未超过 max_skills"
        ),
        total=_catalog_total,
        kept=min(len(names), effective_max_skills),
        truncated=max(0, _catalog_total - min(len(names), effective_max_skills)),
        max_skills=effective_max_skills,
    )
    return names, _catalog_total, effective_max_skills


def _short_skill_description(registry: Any, name: str) -> str:
    """Return a compact one-line summary for a catalog entry."""
    try:
        skill = registry.get(name)
        short = (getattr(skill, "summary", "") or "").strip() or (
            getattr(skill, "effective_summary", "") or ""
        ).strip()
        if not short:
            full = (getattr(skill, "description", "") or "").strip()
            if full:
                cut = len(full)
                for sep in ("。", ".", "\n", "·", ";", "；"):
                    idx = full.find(sep)
                    if 0 < idx < cut:
                        cut = idx
                short = full[: min(cut, 30)].strip()
        return short or "(无描述)"
    except (AttributeError, TypeError, KeyError, ValueError):  # noqa: BLE001
        return "(无描述)"


def _render_catalog_lines(
    registry: Any,
    names: list[str],
    *,
    total: int,
    effective_max_skills: int,
    activation: Any,
    include_names: Collection[str] | None,
) -> list[str]:
    """Render catalog lines, usage hints, and optional capability index."""
    lines: list[str] = ["可用工具 (skill):"]
    for name in names[:effective_max_skills]:
        lines.append(f"  - {name}: {_short_skill_description(registry, name)}")
    _catalog_omitted = max(0, total - min(len(names), effective_max_skills))
    if _catalog_omitted:
        lines.append(f"  ... (还有 {_catalog_omitted} 个,可搜索发现)")
    lines.append(
        "提示: 上面只列名+短描述; 调用前若需完整参数 schema 请用 "
        '`query_skill(name="<skill_name>")`。',
    )
    lines.append(
        "被目录省略的只读 skill 可在 search_skills/query_skill 后通过 "
        '`execute_skill(name="<skill_name>", args={...})` 调用；写入/执行类仍走正常工具入口。'
    )
    lines.append(
        "Capability-first: prefer `search_capabilities`, "
        "`query_capability`, and `use_capability` before low-level child skills.",
    )
    if not activation.active and include_names is None:
        try:
            from runtime.core.cerebrum.capability_router import capability_index

            _idx = capability_index()
            if _idx:
                lines.append("")
                lines.append("<capability-index>")
                lines.append("可用能力与代表工具(未激活具体路由, 供参考):")
                lines.append(_idx)
                lines.append("不确定用哪个工具时先用 search_capabilities 查询完整工具集。")
                lines.append("</capability-index>")
        except (ImportError, AttributeError):  # noqa: BLE001 — best-effort hint
            pass
    return lines


def _format_skill_catalog(
    registry: Any,
    *,
    max_skills: int = 100,
    user_context: dict | None = None,
    agent: Any = None,
    goal: str = "",
    include_names: Collection[str] | None = None,
) -> str:
    names = _filter_visible_skills(
        registry,
        user_context=user_context,
        agent=agent,
        goal=goal,
        include_names=include_names,
    )
    if not names:
        return ""
    activation = activate_capabilities(
        goal,
        user_context=user_context,
        registry=registry,
    )
    _visibility_token = None
    if active_trace() is None and getattr(activation, "trace", None) is not None:
        _visibility_token = set_active_trace(activation.trace)

    names, _catalog_total, effective_max_skills = _select_ranked_skills(
        registry,
        names,
        max_skills=max_skills,
        user_context=user_context,
        goal=goal,
        include_names=include_names,
        activation=activation,
    )
    lines = _render_catalog_lines(
        registry,
        names,
        total=_catalog_total,
        effective_max_skills=effective_max_skills,
        activation=activation,
        include_names=include_names,
    )
    if _visibility_token is not None:
        reset_active_trace(_visibility_token)
    return "\n".join(lines)
