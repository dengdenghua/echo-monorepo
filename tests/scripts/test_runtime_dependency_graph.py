"""Small static graphs with known cycle and cross-package counts."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from scripts import runtime_dependency_graph as deps


def _source(root: Path, relative: str, code: str = "") -> None:
    target = root / relative
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(code, encoding="utf-8")


@pytest.fixture
def runtime(tmp_path: Path) -> Path:
    root = tmp_path / "runtime"
    for package in deps.CORE_PACKAGES:
        _source(root, f"{package}/__init__.py")
    _source(
        root,
        "core/a.py",
        "from typing import TYPE_CHECKING as static\n"
        "if static:\n    from ..memory import c\n"
        "def plan():\n    from ..execution import b\n    import runtime.execution.b\n"
        "raise AssertionError('source files must never execute')\n",
    )
    _source(root, "execution/b.py", "from runtime.memory.c import run\n")
    _source(
        root,
        "memory/c.py",
        "import typing as t\nif t.TYPE_CHECKING:\n    import runtime.execution.b\n"
        "else:\n    import runtime.core.a\n"
        "from ..workspace import d\n",
    )
    _source(root, "workspace/d.py", "from ..memory import c\n")
    _source(root, "cli_a.py", "from . import cli_b\n")
    _source(root, "cli_b.py", "import runtime.cli_a\n")
    return root


def test_module_cycles_count_local_relative_imports_without_counting_guards(runtime: Path):
    report = deps.analyze(runtime)
    assert report["modules"] == 14
    assert report["edges"] == 7
    assert report["root_cyclic_modules"] == 2
    assert report["largest_scc"] == report["cyclic_modules"] == 4
    assert report["cross_package_cycle_edges"] == 5
    assert len(report["cross_package_cycle_imports"]) == 5
    assert report["cross_package_cycle_imports"][1] == {
        "source": "runtime.execution.b",
        "line": 1,
        "target": "runtime.memory.c",
    }
    assert report["largest_scc_members"] == [
        "runtime.core.a",
        "runtime.execution.b",
        "runtime.memory.c",
        "runtime.workspace.d",
    ]
    assert report["direct_cross_package_cycles"] == 1
    assert report["direct_pairs"] == [["runtime.memory.c:6", "runtime.workspace.d:1"]]
    assert report["core_directions"] == 3
    assert report["core_edges_by_direction"] == {
        "core -> execution": 1,
        "execution -> memory": 1,
        "memory -> core": 1,
    }
    assert report["missing_core_packages"] == []


def test_package_direction_does_not_imply_module_cycle(tmp_path: Path):
    _source(tmp_path, "core/__init__.py", "from . import local")
    _source(tmp_path, "core/local.py", "from ..memory import record")
    _source(tmp_path, "memory/record.py")
    _source(tmp_path, "memory/reader.py", "from runtime.core import local")
    report = deps.analyze(tmp_path)
    assert report["core_directions"] == 2
    assert report["edges"] == 3
    assert report["largest_scc"] == report["cyclic_modules"] == 0
    assert report["cross_package_cycle_edges"] == 0
    assert report["cross_package_cycle_imports"] == report["largest_scc_members"] == []


@pytest.mark.parametrize("metric", list(deps.LIMITS))
def test_upper_bounds_are_inclusive_and_report_mode_does_not_block(runtime, metric, capsys):
    option = "--max-" + metric.replace("_", "-")
    report = deps.analyze(runtime)
    measured = report[metric]
    # Set the other limits to the fixture's values to isolate each boundary.
    args = ["--runtime-root", str(runtime), "--json"]
    for other in deps.LIMITS:
        if other != metric:
            args.extend(["--max-" + other.replace("_", "-"), str(report[other])])
    args.append(option)
    assert deps.main([*args, str(measured), "--check"]) == 0
    assert json.loads(capsys.readouterr().out)["violations"] == []
    assert deps.main([*args, str(measured - 1)]) == 0
    capsys.readouterr()
    assert deps.main([*args, str(measured - 1), "--check"]) == 1
    assert json.loads(capsys.readouterr().out)["violations"] == [
        f"{metric} {measured} > {measured - 1}"
    ]


def test_default_policy_rejects_direct_and_indirect_cross_package_cycles(runtime, capsys):
    assert deps.main(["--runtime-root", str(runtime), "--check", "--json"]) == 1
    report = json.loads(capsys.readouterr().out)
    assert report["violations"] == [
        "cross_package_cycle_edges 5 > 0",
        "direct_cross_package_cycles 1 > 0",
    ]
    assert report["direct_pairs"] == [["runtime.memory.c:6", "runtime.workspace.d:1"]]


def test_check_fails_on_missing_packages_empty_and_invalid_trees(tmp_path: Path, capsys):
    args = ["--runtime-root", str(tmp_path), "--check"]
    assert deps.main(args) == 2
    _source(tmp_path, "core/sample.py", "not valid python!")
    assert deps.main(args) == 2
    _source(tmp_path, "core/sample.py")
    assert deps.main(args) == 1
    assert "Missing core packages" in capsys.readouterr().err


def test_deep_chains_and_disjoint_cycles():
    graph = {str(i): {str(i + 1)} for i in range(2000)}
    graph.update({"2000": {"1999"}, "a": {"b"}, "b": {"a", "0"}})
    assert [group for group in deps.components(graph) if len(group) > 1] == [
        {"a", "b"},
        {"1999", "2000"},
    ]
