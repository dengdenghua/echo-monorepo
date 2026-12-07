"""Claude-style subagent registry.

Subagent definitions live in Markdown files with YAML-ish frontmatter:

    ---
    name: code-reviewer
    description: Reviews risky changes.
    tools: Read, Grep, Bash
    model: sonnet
    ---

    You are a senior code reviewer...

Project definitions are loaded from ``<project>/.claude/agents/*.md`` and
user definitions from ``~/.claude/agents/*.md``. Project definitions override
user definitions with the same name.
"""

from __future__ import annotations

import os
import re
import tempfile
from collections.abc import Iterable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

_SUBAGENT_NAME_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,47}$")
_RESERVED_SUBAGENT_NAMES = frozenset({"sessions", "governance", "dispatch", "stream"})


@dataclass(frozen=True)
class SubagentDefinition:
    name: str
    description: str
    system_prompt: str
    tools: tuple[str, ...] = ()
    model: str | None = None
    backend: str | None = None
    source_path: str = ""
    scope: str = "project"
    capabilities: tuple[str, ...] = ()
    # 展示身份（职位 + 头像）。市场角色桥（market_bridge）会自动填上：
    # 已安装角色是子 agent 展示身份的唯一来源，避免两套身份各造各的。
    display_name: str = ""
    avatar_url: str = ""

    def to_wire(self, *, include_prompt: bool = False) -> dict[str, Any]:
        out: dict[str, Any] = {
            "name": self.name,
            "description": self.description,
            "tools": list(self.tools),
            "model": self.model,
            "backend": self.backend,
            "source_path": self.source_path,
            "scope": self.scope,
            "capabilities": list(self.capabilities),
            "display_name": self.display_name,
            "avatar_url": self.avatar_url,
        }
        if include_prompt:
            out["system_prompt"] = self.system_prompt
        return out


class SubagentRegistry:
    def __init__(self, definitions: Iterable[SubagentDefinition] = ()) -> None:
        self._defs: dict[str, SubagentDefinition] = {}
        for definition in definitions:
            self.register(definition)

    def register(self, definition: SubagentDefinition) -> None:
        self._defs[definition.name] = definition

    def unregister(self, name: str) -> bool:
        return self._defs.pop(name, None) is not None

    def has(self, name: str) -> bool:
        return name in self._defs

    def get(self, name: str) -> SubagentDefinition:
        return self._defs[name]

    def all(self) -> list[SubagentDefinition]:
        return [self._defs[name] for name in sorted(self._defs)]

    def all_names(self) -> list[str]:
        return sorted(self._defs)

    def supports(self, name: str, capability: str) -> bool:
        """Whether a registered definition declares ``capability``.
        Unknown names report False (fail closed)."""
        definition = self._defs.get(name)
        if definition is None:
            return False
        return capability in definition.capabilities

    def capabilities_of(self, name: str) -> tuple[str, ...]:
        """Declared capabilities of a registered definition."""
        definition = self._defs.get(name)
        return definition.capabilities if definition is not None else ()


def _strip_quotes(value: str) -> str:
    value = value.strip()
    if len(value) >= 2 and value[0] == value[-1] and value[0] in {'"', "'"}:
        return value[1:-1]
    return value


def _parse_scalar(value: str) -> Any:
    value = value.strip()
    if not value:
        return ""
    if value.startswith("[") and value.endswith("]"):
        inner = value[1:-1].strip()
        if not inner:
            return []
        return [_strip_quotes(part) for part in inner.split(",")]
    lowered = value.lower()
    if lowered in {"true", "false"}:
        return lowered == "true"
    return _strip_quotes(value)


def _parse_frontmatter(text: str) -> tuple[dict[str, Any], str]:
    lines = text.splitlines()
    if not lines or lines[0].strip() != "---":
        return {}, text.strip()

    end_idx: int | None = None
    for idx, line in enumerate(lines[1:], start=1):
        if line.strip() == "---":
            end_idx = idx
            break
    if end_idx is None:
        return {}, text.strip()

    meta: dict[str, Any] = {}
    for raw in lines[1:end_idx]:
        if not raw.strip() or raw.lstrip().startswith("#"):
            continue
        if ":" not in raw:
            continue
        key, value = raw.split(":", 1)
        meta[key.strip()] = _parse_scalar(value)
    body = "\n".join(lines[end_idx + 1 :]).strip()
    return meta, body


def _coerce_tools(value: Any) -> tuple[str, ...]:
    if value is None:
        return ()
    if isinstance(value, str):
        if not value.strip():
            return ()
        return tuple(part.strip() for part in value.split(",") if part.strip())
    if isinstance(value, list):
        return tuple(str(part).strip() for part in value if str(part).strip())
    return ()


def _coerce_capabilities(value: Any) -> tuple[str, ...]:
    """Normalize a ``capabilities`` frontmatter value into a tuple of
    canonical capability names (lowercase, deduplicated, order kept)."""
    if value is None:
        return ()
    if isinstance(value, str):
        parts = [p.strip() for p in value.split(",") if p.strip()]
    elif isinstance(value, list):
        parts = [str(p).strip() for p in value if str(p).strip()]
    else:
        return ()
    seen: set[str] = set()
    out: list[str] = []
    for part in parts:
        key = part.lower()
        if key and key not in seen:
            seen.add(key)
            out.append(key)
    return tuple(out)


def load_subagent_file(path: Path, *, scope: str) -> SubagentDefinition:
    text = path.read_text(encoding="utf-8")
    meta, body = _parse_frontmatter(text)
    name = str(meta.get("name") or path.stem).strip()
    if not name:
        raise ValueError(f"subagent file {path} has no name")
    description = str(meta.get("description") or "").strip()
    model = meta.get("model")
    model_str = str(model).strip() if model not in (None, "") else None
    backend = meta.get("backend")
    backend_str = str(backend).strip() if backend not in (None, "") else None
    return SubagentDefinition(
        name=name,
        description=description,
        system_prompt=body,
        tools=_coerce_tools(meta.get("tools")),
        model=model_str,
        backend=backend_str,
        source_path=str(path),
        scope=scope,
        capabilities=_coerce_capabilities(meta.get("capabilities")),
        display_name=str(meta.get("display_name") or "").strip(),
        avatar_url=str(meta.get("avatar_url") or "").strip(),
    )


def _load_dir(path: Path, *, scope: str) -> list[SubagentDefinition]:
    if not path.exists() or not path.is_dir():
        return []
    out: list[SubagentDefinition] = []
    for item in sorted(path.glob("*.md")):
        if item.is_file():
            out.append(load_subagent_file(item, scope=scope))
    return out


def load_subagent_registry(
    *,
    project_root: Path | None = None,
    user_home: Path | None = None,
    agents_root: Path | None = None,
) -> SubagentRegistry:
    if project_root is None:
        from runtime.platform.process.paths import project_root as _project_root

        project_root = _project_root()
    user_home = user_home or Path.home()
    registry = SubagentRegistry()

    # Lowest precedence first: the agent market's installed roles join the
    # dispatchable pool without shadowing explicit user/project definitions
    # of the same name — 市场角色自动成为子 agent，不用再单独造一份。
    from runtime.execution.subagents.market_bridge import market_definitions

    for definition in market_definitions(agents_root):
        registry.register(definition)
    # Lower precedence next; project-level definitions override user-level.
    for definition in _load_dir(user_home / ".claude" / "agents", scope="user"):
        registry.register(definition)
    for definition in _load_dir(project_root / ".claude" / "agents", scope="project"):
        registry.register(definition)
    return registry


def validate_subagent_name(name: str) -> str:
    cleaned = str(name or "").strip()
    if cleaned in _RESERVED_SUBAGENT_NAMES or not _SUBAGENT_NAME_RE.match(cleaned):
        raise ValueError(
            "subagent name must match ^[a-z0-9][a-z0-9_-]{0,47}$ and cannot be reserved"
        )
    return cleaned


def _resolve_agents_dir(
    *,
    scope: str,
    project_root: Path | None = None,
    user_home: Path | None = None,
) -> Path:
    if scope == "project":
        if project_root is None:
            from runtime.platform.process.paths import project_root as _project_root

            project_root = _project_root()
        return Path(project_root).resolve() / ".claude" / "agents"
    if scope == "user":
        home = Path(user_home).resolve() if user_home is not None else Path.home().resolve()
        return home / ".claude" / "agents"
    raise ValueError(f"unsupported persistent subagent scope: {scope!r}")


def _yaml_scalar(value: str) -> str:
    cleaned = str(value or "").replace("\r", " ").replace("\n", " ").strip()
    if not cleaned or any(ch in cleaned for ch in (":", "#", '"', "'", "[", "]", ",")):
        return f'"{cleaned.replace(chr(92), chr(92) * 2).replace(chr(34), chr(92) + chr(34))}"'
    return cleaned


def render_subagent_markdown(definition: SubagentDefinition) -> str:
    lines = ["---", f"name: {_yaml_scalar(definition.name)}"]
    if definition.description:
        lines.append(f"description: {_yaml_scalar(definition.description)}")
    if definition.tools:
        lines.append(f"tools: {', '.join(definition.tools)}")
    if definition.model:
        lines.append(f"model: {_yaml_scalar(definition.model)}")
    if definition.backend:
        lines.append(f"backend: {_yaml_scalar(definition.backend)}")
    if definition.capabilities:
        lines.append(f"capabilities: {', '.join(definition.capabilities)}")
    if definition.display_name:
        lines.append(f"display_name: {_yaml_scalar(definition.display_name)}")
    lines.extend(["---", "", definition.system_prompt.strip(), ""])
    return "\n".join(lines)


def save_subagent_file(
    definition: SubagentDefinition,
    *,
    project_root: Path | None = None,
    user_home: Path | None = None,
) -> SubagentDefinition:
    safe_name = validate_subagent_name(definition.name)
    scope = definition.scope if definition.scope in {"project", "user"} else "project"
    target_dir = _resolve_agents_dir(scope=scope, project_root=project_root, user_home=user_home)
    target_dir.mkdir(parents=True, exist_ok=True)
    target_path = (target_dir / f"{safe_name}.md").resolve()
    if target_path.parent != target_dir:
        raise ValueError("subagent file path escapes agents directory")
    canonical = SubagentDefinition(
        name=safe_name,
        description=definition.description.strip(),
        system_prompt=definition.system_prompt.strip(),
        tools=tuple(t.strip() for t in definition.tools if t.strip()),
        model=definition.model.strip() if definition.model else None,
        backend=definition.backend.strip() if definition.backend else None,
        source_path=str(target_path),
        scope=scope,
        capabilities=tuple(c.strip().lower() for c in definition.capabilities if c.strip()),
        display_name=definition.display_name.strip(),
        avatar_url=definition.avatar_url.strip(),
    )
    rendered = render_subagent_markdown(canonical)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{safe_name}-", suffix=".tmp", dir=str(target_dir))
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as fh:
            fh.write(rendered)
        os.replace(tmp_name, target_path)
    except OSError:
        Path(tmp_name).unlink(missing_ok=True)
        raise
    return load_subagent_file(target_path, scope=scope)


def delete_subagent_file(
    name: str,
    *,
    scope: str = "project",
    project_root: Path | None = None,
    user_home: Path | None = None,
) -> bool:
    safe_name = validate_subagent_name(name)
    target_dir = _resolve_agents_dir(scope=scope, project_root=project_root, user_home=user_home)
    target_path = (target_dir / f"{safe_name}.md").resolve()
    if target_path.parent != target_dir or not target_path.exists():
        return False
    target_path.unlink()
    return True


__all__ = [
    "SubagentDefinition",
    "SubagentRegistry",
    "delete_subagent_file",
    "load_subagent_file",
    "load_subagent_registry",
    "render_subagent_markdown",
    "save_subagent_file",
    "validate_subagent_name",
]
