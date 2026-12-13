"""Report explicit Python imports and enforce upper bounds on runtime cycles.

Run ``python scripts/runtime_dependency_graph.py --check [--json]`` from the
checkout. All runtime Python files are parsed without importing the product.
Imports in functions count. Static typing-only branches do not. Relative
imports and package initializers resolve to their module names. Dynamic imports,
implicit parent initializers and execution order are outside this static graph.
The eight-package summary is a projection of the full module graph. Root
entry points such as runtime.cli_* share the runtime package, and their cyclic
module count is tracked separately from the subpackage count.
"""

from __future__ import annotations

import argparse
import ast
import json
import sys
import tokenize
from collections import Counter
from collections.abc import Iterator
from pathlib import Path
from typing import Any

DEFAULT_ROOT = Path(__file__).resolve().parents[1] / "packages" / "echo-runtime" / "runtime"
CORE_PACKAGES = (
    "adapters",
    "core",
    "execution",
    "memory",
    "platform",
    "safety",
    "sensing",
    "tentacle",
)
LIMITS = {
    "largest_scc": 17,
    "cyclic_modules": 173,
    "root_cyclic_modules": 2,
    "cross_package_cycle_edges": 0,
    "direct_cross_package_cycles": 0,
    "core_directions": 45,
}
Graph = dict[str, set[str]]


class Imports(ast.NodeVisitor):
    """Collect distinct internal targets and retain a line for each edge."""

    def __init__(self, package: str, modules: set[str]):
        self.package = package
        self.modules = modules
        self.targets: dict[str, int] = {}
        self.typing_names = {"typing", "typing_extensions"}
        self.type_guards = {"TYPE_CHECKING"}

    def visit_If(self, node: ast.If) -> None:
        condition = node.test
        negative = isinstance(condition, ast.UnaryOp) and isinstance(condition.op, ast.Not)
        if isinstance(condition, ast.UnaryOp) and negative:
            condition = condition.operand
        if (isinstance(condition, ast.Name) and condition.id in self.type_guards) or (
            isinstance(condition, ast.Attribute)
            and condition.attr == "TYPE_CHECKING"
            and isinstance(condition.value, ast.Name)
            and condition.value.id in self.typing_names
        ):
            for statement in node.body if negative else node.orelse:
                self.visit(statement)
        else:
            self.generic_visit(node)

    def visit_Import(self, node: ast.Import) -> None:
        for alias in node.names:
            if alias.name in self.typing_names and alias.asname:
                self.typing_names.add(alias.asname)
            if alias.name in self.modules:
                self.targets.setdefault(alias.name, node.lineno)

    def visit_ImportFrom(self, node: ast.ImportFrom) -> None:
        module = node.module or ""
        if node.level:
            parts = self.package.split(".")
            if node.level > len(parts):
                return
            prefix = parts[: len(parts) - node.level + 1]
            module = ".".join(prefix + ([module] if module else []))
        for alias in node.names:
            if module in self.typing_names and alias.name == "TYPE_CHECKING":
                self.type_guards.add(alias.asname or alias.name)
            child = f"{module}.{alias.name}"
            target = child if child in self.modules else module
            if target in self.modules:
                self.targets.setdefault(target, node.lineno)


def scan(root: Path) -> tuple[Graph, dict[tuple[str, str], int]]:
    """Build a directed graph of modules and source locations."""
    files = {}
    for path in sorted(root.rglob("*.py")):
        name = ".".join(("runtime", *path.relative_to(root).with_suffix("").parts))
        module = name.removesuffix(".__init__")
        if module in files:
            raise ValueError(f"ambiguous module {module}: {files[module]} and {path}")
        files[module] = path
    if not files:
        raise ValueError(f"no Python modules under {root}")
    modules = set(files)
    graph: Graph = {}
    lines = {}
    for name, path in files.items():
        package = name if path.name == "__init__.py" else name.rpartition(".")[0]
        visitor = Imports(package, modules)
        with tokenize.open(path) as source:
            visitor.visit(ast.parse(source.read(), filename=str(path)))
        graph[name] = set(visitor.targets) - {name}
        for target in graph[name]:
            lines[name, target] = visitor.targets[target]
    return graph, lines


def components(graph: Graph) -> Iterator[set[str]]:
    """Kosaraju's two passes, iterative even for deep import chains."""
    reverse: Graph = {name: set() for name in graph}
    for source, targets in graph.items():
        for target in targets:
            reverse[target].add(source)
    order = []
    visited: set[str] = set()
    for root in graph:
        if root in visited:
            continue
        visited.add(root)
        stack = [(root, iter(graph[root]))]
        while stack:
            node, children = stack[-1]
            child = next(children, None)
            if child is None:
                order.append(node)
                stack.pop()
            elif child not in visited:
                visited.add(child)
                stack.append((child, iter(graph[child])))
    while order:
        root = order.pop()
        if root not in visited:
            continue
        visited.remove(root)
        group = {root}
        pending = [root]
        while pending:
            for parent in reverse[pending.pop()]:
                if parent in visited:
                    visited.remove(parent)
                    group.add(parent)
                    pending.append(parent)
        yield group


def analyze(root: Path) -> dict[str, Any]:
    graph, lines = scan(root)
    subpackages = {p.name for p in root.iterdir() if p.is_dir()}
    packages = {}
    for module in graph:
        name = module.removeprefix("runtime.").split(".")[0]
        packages[module] = name if name in subpackages else "runtime"
    groups = [group for group in components(graph) if len(group) > 1]
    membership = {name: i for i, group in enumerate(groups) for name in group}
    largest = max(groups, key=lambda group: (len(group), min(group)), default=set())
    package_counts = Counter(packages[name] for name in largest)
    root_cycles = sum(packages[name] == "runtime" for name in membership)
    directions: Counter[str] = Counter()
    cycle_edges = []
    pairs = []
    for source, target in sorted(lines):
        a, b = packages[source], packages[target]
        if a == b:
            continue
        if a in CORE_PACKAGES and b in CORE_PACKAGES:
            directions[f"{a} -> {b}"] += 1
        if source in membership and membership[source] == membership.get(target):
            cycle_edges.append({"source": source, "line": lines[source, target], "target": target})
        if source < target and source in graph[target]:
            pairs.append([f"{source}:{lines[source, target]}", f"{target}:{lines[target, source]}"])
    return {
        "modules": len(graph),
        "edges": len(lines),
        "largest_scc": len(largest),
        "cyclic_modules": len(membership) - root_cycles,
        "root_cyclic_modules": root_cycles,
        "cross_package_cycle_edges": len(cycle_edges),
        "cross_package_cycle_imports": cycle_edges,
        "largest_scc_members": sorted(largest),
        "direct_cross_package_cycles": len(pairs),
        "direct_pairs": pairs,
        "largest_scc_packages": dict(sorted(package_counts.items())),
        "core_packages": list(CORE_PACKAGES),
        "missing_core_packages": sorted(set(CORE_PACKAGES) - set(packages.values())),
        "core_directions": len(directions),
        "core_edges_by_direction": dict(sorted(directions.items())),
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--runtime-root", type=Path, default=DEFAULT_ROOT)
    parser.add_argument("--json", action="store_true")
    parser.add_argument(
        "--check", action="store_true", help="Fail on missing packages or exceeded limits."
    )
    for key, limit in LIMITS.items():
        parser.add_argument("--max-" + key.replace("_", "-"), type=int, default=limit)
    args = parser.parse_args(argv)
    limits = {key: getattr(args, "max_" + key) for key in LIMITS}
    if any(value < 0 for value in limits.values()):
        parser.error("limits must be non-negative")
    try:
        report = analyze(args.runtime_root)
    except (ValueError, OSError, SyntaxError) as exc:
        print(f"Runtime scan failed: {exc}", file=sys.stderr)
        return 2
    errors = [
        f"{key} {report[key]} > {limit}" for key, limit in limits.items() if report[key] > limit
    ]
    if report["missing_core_packages"]:
        errors.append("Missing core packages: " + ", ".join(report["missing_core_packages"]))
    if args.json:
        print(json.dumps({**report, "limits": limits, "violations": errors}, indent=2))
    else:
        print(f"Full runtime graph: {report['modules']} modules, {report['edges']} directed edges")
        print("Core packages: " + ", ".join(CORE_PACKAGES))
        for key, limit in limits.items():
            print(f"{key}: {report[key]} (limit {limit})")
        for left, right in report["direct_pairs"]:
            print(f"  {left} <-> {right}")
        for edge in report["cross_package_cycle_imports"]:
            print(f"  {edge['source']}:{edge['line']} -> {edge['target']}")
        for message in errors:
            print(message, file=sys.stderr)
    return int(args.check and bool(errors))


if __name__ == "__main__":
    raise SystemExit(main())
