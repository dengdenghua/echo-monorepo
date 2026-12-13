"""Frozen skills must retain helpers that their instructions execute as files."""

import runpy
import sys
from pathlib import Path
from unittest.mock import Mock

import pytest


@pytest.mark.parametrize("platform", ["windows", "macos", "linux"])
def test_skill_helpers_are_distributed_as_executable_source(monkeypatch, platform):
    hooks = pytest.importorskip("PyInstaller.utils.hooks")
    root = Path(__file__).resolve().parents[1]
    repo = root.parents[1] if root.parent.name == "packages" else root
    spec_dir = repo / "packaging" / platform
    # The specs prepend their own import roots. Do not leak those into later tests.
    monkeypatch.setattr(sys, "path", sys.path.copy())
    monkeypatch.setattr(hooks, "collect_submodules", lambda *_: [])
    monkeypatch.setattr(hooks, "collect_dynamic_libs", lambda *_: [])
    analysis = Mock(return_value=Mock(pure=[], scripts=[], binaries=[], datas=[]))
    scope = runpy.run_path(
        str(spec_dir / "echo-backend.spec"),
        init_globals={
            "SPECPATH": str(spec_dir),
            "Analysis": analysis,
            "PYZ": Mock(),
            "EXE": Mock(),
            "COLLECT": Mock(),
        },
    )
    packaged = {
        (Path(dest) / Path(source).name).as_posix(): Path(source) for source, dest in scope["datas"]
    }
    for folder in (
        "runtime/execution/all_skills",
        "runtime/sensing/gateway/agent_market_sources",
    ):
        for script in (root / folder).rglob("*.py"):
            relative = script.relative_to(root).as_posix()
            assert packaged.get(relative) == script
    assert "runtime/safety/sandboxing/execution_mode.py" not in packaged
