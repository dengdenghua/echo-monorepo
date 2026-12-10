"""Shared role, mode, memory and explicit Skill instructions for execution engines.

An external engine is not a second persona registry. The functions
here translate an ordinary ``Agent`` (soul, memory, modes and Echo skills)
into server-owned engine inputs while keeping every path supplied by the
browser or model out of the trusted skill-instruction resolver.
"""

from __future__ import annotations

import logging
import re
from collections.abc import Mapping
from pathlib import Path
from typing import Any

_log = logging.getLogger(__name__)

_MAX_DEVELOPER_INSTRUCTIONS = 160_000
_MAX_EXPLICIT_SKILLS = 8
_MAX_SKILL_INSTRUCTIONS = 48_000
_SKILL_MENTION = re.compile(
    r"(?<![\w-])\$([A-Za-z0-9][A-Za-z0-9_-]{0,127})|"
    r"@skill:([A-Za-z0-9][A-Za-z0-9_-]{0,127})"
)


def _bounded(value: Any, *, limit: int) -> str:
    text = str(value or "").strip()
    if len(text) <= limit:
        return text
    return text[: max(0, limit - 28)].rstrip() + "\n\n…[server-side truncation]"


def _prompt_skill_roots() -> tuple[Path, ...]:
    roots: list[Path] = []
    try:
        from runtime.platform.process.paths import (
            bundled_market_skills_dir,
            resources_root,
        )

        roots.extend(
            (
                resources_root() / "skills" / "public",
                bundled_market_skills_dir(),
            )
        )
    except (ImportError, OSError, ValueError):  # best-effort: use the local bundled fallback
        pass
    roots.append(Path(__file__).resolve().parents[1] / "all_skills")
    from runtime.execution.suckers.market_skills import immutable_prompt_catalog_required
    from runtime.platform.process.paths import app_paths

    if not immutable_prompt_catalog_required():
        roots.append(app_paths().data_dir / "skills")
    resolved: list[Path] = []
    for root in roots:
        try:
            candidate = root.expanduser().resolve(strict=False)
        except OSError:
            continue
        if candidate not in resolved:
            resolved.append(candidate)
    return tuple(resolved)


def _trusted_prompt_skill_file(skill: Any) -> Path | None:
    """Resolve a registry-owned prompt skill; never accept a caller path."""

    source = str(getattr(skill, "trusted_source", "") or "")
    if not source.startswith("skill://"):
        # Plugin prompt actions remain executable through the controlled
        # dynamic-tool broker. Their install roots are policy-owned but may be
        # mutable, so they are not copied into the role prompt here.
        return None
    identifier = source.removeprefix("skill://").split("#", 1)[0].strip("/")
    parts = [part for part in identifier.split("/") if part]
    if not parts:
        return None
    slug = parts[-1]
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{0,127}", slug):
        return None
    for root in _prompt_skill_roots():
        candidate = (root / slug / "SKILL.md").resolve(strict=False)
        try:
            candidate.relative_to(root)
        except ValueError:
            continue
        if candidate.is_file() and not candidate.is_symlink():
            return candidate
    return None


def resolve_explicit_skill_instructions(
    text: str,
    *,
    registry: Any,
    agent: Any,
) -> str:
    """Resolve explicit ``$skill``/``@skill:name`` mentions from the registry.

    Only the current agent allowlist, current tenant view, enabled state and
    trusted Echo prompt-skill roots participate. Unknown or action/plugin
    skills stay available through dynamic tools but never turn into a host
    filesystem path supplied to App Server.
    """

    names: list[str] = []
    for match in _SKILL_MENTION.finditer(text or ""):
        name = str(match.group(1) or match.group(2) or "").strip()
        if name and name not in names:
            names.append(name)
        if len(names) >= _MAX_EXPLICIT_SKILLS:
            break
    if not names:
        return ""

    try:
        policy = agent.skill_policy()
    except (AttributeError, TypeError, ValueError):
        return ""
    sections: list[str] = []
    for name in names:
        if not policy.allows(name):
            continue
        try:
            if not registry.has(name) or not registry.is_enabled(name):
                continue
            skill = registry.get(name)
        except (AttributeError, KeyError, TypeError, ValueError):
            continue
        path = _trusted_prompt_skill_file(skill)
        if path is None:
            continue
        try:
            raw = path.read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError):
            continue
        try:
            from runtime.execution.suckers.market_skills import _parse_frontmatter

            _metadata, body = _parse_frontmatter(raw)
        except (ImportError, TypeError, ValueError):
            body = raw
        body = _bounded(body, limit=_MAX_SKILL_INSTRUCTIONS)
        if body:
            sections.append(f"<explicit-echo-skill name={name!r}>\n{body}\n</explicit-echo-skill>")
    if not sections:
        return ""
    return (
        "The user explicitly selected the following Echo prompt skill(s). "
        "Their content was resolved from the current trusted registry; follow "
        "it for this turn. Supporting actions remain available only through "
        "the advertised Echo dynamic tools.\n\n" + "\n\n".join(sections)
    )


def compose_role_instructions(
    agent: Any,
    *,
    context: Mapping[str, Any] | None,
    goal: str,
    registry: Any = None,
) -> str:
    """Render the same role/mode contract used by Echo' native engine."""

    ctx = dict(context or {})
    nested = ctx.get("metadata")
    metadata = dict(nested) if isinstance(nested, Mapping) else {}
    metadata.update(ctx)
    from runtime.platform.models.sizing_policy import PROJECT_SIZING_POLICY

    from .visual_review import VISUAL_REVIEW_CONTRACT

    sections: list[str] = [PROJECT_SIZING_POLICY, VISUAL_REVIEW_CONTRACT]
    try:
        from runtime.execution.agents.loader import compose_runtime_soul

        soul = compose_runtime_soul(agent, metadata=metadata)
    except (ImportError, AttributeError, TypeError, ValueError, OSError):
        soul = str(getattr(agent, "soul", "") or "")
    if soul:
        sections.append(soul)

    try:
        from runtime.core.cerebrum._react_context_code import (
            _build_code_agent_mode_prompt,
            _build_personal_agent_mode_prompt,
            _build_workflow_preset_prompt,
        )

        workflow = _build_workflow_preset_prompt(str(metadata.get("workflow_preset") or ""))
        if workflow:
            sections.append(workflow)
        agent_mode = str(metadata.get("agent_mode") or "").strip()
        if agent_mode:
            sections.append(_build_code_agent_mode_prompt(agent_mode))
        personal_mode = _build_personal_agent_mode_prompt(str(metadata.get("personal_mode") or ""))
        if personal_mode:
            sections.append(personal_mode)
    except (ImportError, AttributeError, TypeError, ValueError):  # best-effort: optional modes
        pass

    for key, label, limit in (
        ("personal_instructions", "personal-instructions", 8_000),
        ("mode_contract", "mode-contract", 8_000),
        ("system_addendum", "system-addendum", 16_000),
    ):
        value = _bounded(metadata.get(key), limit=limit)
        if value:
            sections.append(f"<{label}>\n{value}\n</{label}>")

    wp = str(metadata.get("workspace_path") or "").strip()
    if wp:
        try:
            from runtime.core.cerebrum._react_context_project import _load_project_rules

            project_rules = _bounded(_load_project_rules(wp), limit=8_192)
            if project_rules:
                sections.append(f"<project-rules>\n{project_rules}\n</project-rules>")
        except (ImportError, OSError, TypeError, ValueError):
            _log.debug("project rules lookup skipped for %r", wp, exc_info=True)

    if registry is not None:
        if {"show_ui", "show_visual"}.intersection(registry.all_names()):
            from runtime.core.cerebrum.react_prompt_contracts import VISUAL_EXPRESSION_CONTRACT

            sections.append(VISUAL_EXPRESSION_CONTRACT)
        if "collaboration" in registry.all_names():
            from runtime.memory.cowork.coordination_service import GUIDANCE

            sections.append("<group-coordination>" + GUIDANCE + "</group-coordination>")
        from runtime.core.cerebrum.design_capabilities import design_instructions

        design = design_instructions(
            goal, context=metadata, registry=registry, agent=agent, goal_skills_loaded=True
        )
        if design:
            sections.append(design)
        explicit = resolve_explicit_skill_instructions(
            goal,
            registry=registry,
            agent=agent,
        )
        if explicit:
            sections.append(explicit)

    sections.append(
        "<clarification-interaction>For several related fields, use an advertised show_ui form after reading "
        "visual_guidelines(module=ui), then await its reply; do not also emit a questionnaire for those fields. "
        "When missing user preferences or requirements prevent useful progress, "
        "use ask_user_question only when show_ui is unavailable or a required multi-select is unsupported, "
        "with questions=[{title,options,multiple}] (1-3 questions). "
        "Ask only missing information; allow free text and uncertainty, and never invent answers. "
        "If the tool is unavailable, render the same questionnaire as a JSON fenced block with "
        'type="clarification_questionnaire" and questions containing title, options, multiple. '
        "Do not replace a questionnaire with a long numbered interrogation. User answers do not authorize "
        "project creation or adding members. End the turn to await the answer.</clarification-interaction>"
    )
    if ".csv" in goal.lower() or ".tsv" in goal.lower():
        sections.append(
            "<tabular-files>For full-table reconciliation, ranking or aggregation, use one "
            "workspace computation (for example, Python csv or sqlite3 via the advertised exec_shell). "
            "Resolve uploaded files with the workspace listing first. Use absolute input and output paths: "
            "the command working directory may already be output/final. Use range reads for "
            "headers or spot checks. If execution needs approval, surface that request. If it is denied "
            "or times out, report the blocker instead of paging through the entire dataset. Reopen "
            "the resulting files and verify counts and totals before reporting success.</tabular-files>"
        )
    sections.append(
        "<tool-error-recovery>工具失败时依据本轮返回的 error_type 和具体操作判断原因。"
        "read_before_write_required 表示需先读取当前文件：调用 recovery 指定的读取工具，"
        "核对最新内容、调整修改后重试，不要为此要求用户恢复终端权限。"
        "只有终端工具实际返回权限拒绝，才能报告终端执行受限；引用具体命令和错误。"
        "exec_shell 优先传入 argv 数组，尤其在 Windows 上执行带引号的 python -c。"
        "退出码为 0 只说明进程退出成功，仍需检查预期输出、文件差异或测试结果，"
        "再报告任务完成。</tool-error-recovery>"
        "<attachment-paths>Preserve attachment paths and filenames exactly, including Unicode spaces. "
        "If a file is missing, inspect the current upload directory before guessing a replacement path. "
        "A failed read is not evidence that uploading failed.</attachment-paths>"
    )
    sections.append(
        "<search-policy>使用当前引擎实际可用且获授权的搜索工具。原生搜索失败或不可用时，"
        "若本轮工具目录提供 web_search，则调用该宿主搜索工具；不得把记忆当作搜索结果。"
        "不要为检索自行启动另一套引擎或借用其他账号。引用返回的真实 URL，"
        "区分搜索失败与没有匹配结果。</search-policy>"
    )
    return _bounded(
        "\n\n".join(section for section in sections if section), limit=_MAX_DEVELOPER_INSTRUCTIONS
    )


__all__ = [
    "compose_role_instructions",
    "resolve_explicit_skill_instructions",
]
