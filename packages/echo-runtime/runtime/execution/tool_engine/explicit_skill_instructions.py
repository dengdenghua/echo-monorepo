"""Resolve explicitly selected prompt skills from trusted registry entries only."""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any

from runtime.execution.prompt_skill_document import (
    immutable_prompt_catalog_required,
    parse_frontmatter,
)

_MAX_EXPLICIT_SKILLS = 8
_MAX_SKILL_INSTRUCTIONS = 48_000
_SKILL_MENTION = re.compile(
    r"(?<![\w-])\$([A-Za-z0-9][A-Za-z0-9_-]{0,127})|"
    r"@skill:([A-Za-z0-9][A-Za-z0-9_-]{0,127})"
)


def bounded_instructions(value: Any, *, limit: int) -> str:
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
            _metadata, body = parse_frontmatter(raw)
        except (TypeError, ValueError):
            body = raw
        body = bounded_instructions(body, limit=_MAX_SKILL_INSTRUCTIONS)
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
