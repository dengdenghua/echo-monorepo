"""Standalone-compatible repository root helpers for echo-runtime tests.

When running inside ``echo-monorepo``, ``packages/echo-runtime/`` is the Python
package root while frontend, desktop, extension, workflow, and benchmark assets
live at the monorepo root or under ``apps/echo-ai-web/``.  When exported to the
standalone ``echo-ai`` repository, all of those paths sit directly under the
package root.  Resolving through this module keeps tests green in both layouts.
"""

from __future__ import annotations

from pathlib import Path

from runtime.platform.process.paths import extensions_root

RUNTIME_ROOT = Path(__file__).resolve().parents[1]
_CANDIDATE_MONOREPO_ROOT = RUNTIME_ROOT.parents[1]
MONOREPO_ROOT = (
    _CANDIDATE_MONOREPO_ROOT
    if (_CANDIDATE_MONOREPO_ROOT / "pnpm-workspace.yaml").is_file()
    else RUNTIME_ROOT
)
FRONTEND_ROOT = (
    MONOREPO_ROOT / "apps" / "echo-ai-web"
    if (MONOREPO_ROOT / "apps" / "echo-ai-web").is_dir()
    else RUNTIME_ROOT / "frontend"
)
WEB_SHARED_ROOT = (
    MONOREPO_ROOT / "packages" / "web-shared"
    if (MONOREPO_ROOT / "packages" / "web-shared").is_dir()
    else FRONTEND_ROOT
)
ELECTRON_SHARED_ROOT = (
    MONOREPO_ROOT / "packages" / "electron-shared"
    if (MONOREPO_ROOT / "packages" / "electron-shared").is_dir()
    else FRONTEND_ROOT / "electron"
)
EXTENSIONS_ROOT = extensions_root() / "extensions"


def repo_path(*parts: str) -> Path:
    """Resolve a repository-relative path across monorepo and standalone layouts."""
    if not parts:
        return MONOREPO_ROOT
    runtime_candidate = RUNTIME_ROOT.joinpath(*parts)
    if runtime_candidate.exists():
        return runtime_candidate
    if parts[:2] == ("frontend", "electron"):
        for root in (FRONTEND_ROOT / "electron", ELECTRON_SHARED_ROOT):
            candidate = root.joinpath(*parts[2:])
            if candidate.exists():
                return candidate
        return (FRONTEND_ROOT / "electron").joinpath(*parts[2:])
    if parts[0] == "frontend":
        for root in (FRONTEND_ROOT, WEB_SHARED_ROOT):
            candidate = root.joinpath(*parts[1:])
            if candidate.exists():
                return candidate
        return FRONTEND_ROOT.joinpath(*parts[1:])
    if parts[0] == "extensions":
        ext_candidate = EXTENSIONS_ROOT.joinpath(*parts[1:])
        if ext_candidate.exists():
            return ext_candidate
    monorepo_candidate = MONOREPO_ROOT.joinpath(*parts)
    if monorepo_candidate.exists():
        return monorepo_candidate
    return monorepo_candidate
