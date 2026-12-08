from __future__ import annotations

from pathlib import Path

from runtime.platform.process.paths import extensions_root


def monorepo_root_for(base: Path) -> Path | None:
    """Return the echo-monorepo root when *base* is the monorepo runtime checkout.

    Synthetic ``tmp_path`` fixtures used by unit tests lack ``pnpm-workspace.yaml``
    and therefore return ``None`` so test isolation stays strict.
    """
    try:
        resolved = base.resolve()
    except OSError:
        resolved = base
    if (resolved / "runtime").is_dir() and len(resolved.parents) >= 2:
        candidate = resolved.parents[1]
        if (candidate / "pnpm-workspace.yaml").is_file():
            return candidate
    if (resolved / "pnpm-workspace.yaml").is_file() and (
        resolved / "packages" / "echo-runtime" / "runtime"
    ).is_dir():
        return resolved
    return None


def resolve_repo_path(base: Path, relative: str | Path) -> Path:
    """Resolve a logical repo-relative path against *base* or its monorepo layout."""
    rel_path = Path(relative)
    direct = base / rel_path
    if direct.exists():
        return direct

    mono = monorepo_root_for(base)
    if mono is None:
        return direct

    rel_posix = rel_path.as_posix()
    candidates: list[Path] = []
    if rel_posix.startswith("extensions/"):
        candidates.append(extensions_root() / rel_path)
        candidates.append(mono / rel_path)
    elif rel_posix.startswith("frontend/"):
        sub = rel_posix.removeprefix("frontend/")
        candidates.extend(
            [
                mono / "apps" / "echo-ai-web" / sub,
                mono / "packages" / "web-shared" / sub,
                mono / "packages" / "electron-shared" / sub,
            ]
        )
        if rel_posix.startswith("frontend/electron/"):
            elec_sub = rel_posix.removeprefix("frontend/electron/")
            candidates.extend(
                [
                    mono / "apps" / "echo-ai-web" / "electron" / elec_sub,
                    mono / "packages" / "electron-shared" / "src" / elec_sub,
                ]
            )
    candidates.append(mono / rel_path)
    candidates.append(mono / "packages" / "echo-runtime" / rel_path)

    for candidate in candidates:
        if candidate.exists():
            return candidate
    return direct


__all__ = ["monorepo_root_for", "resolve_repo_path"]
