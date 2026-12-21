"""CI ratchet guarding Echo's 3-phase ReAct loop retirement.

Prevents any NEW runtime caller outside the legacy ``core/cerebrum/*react*``
package from importing ``stream_react_loop`` or ``run_react_loop`` directly.
All product surfaces and schedulers must route through
``runtime.execution.agent_loop``.

Only the frozen compatibility bridges listed in
``tools/lint/react_retirement_baseline.txt`` may temporarily import the legacy
functions, and removing a bridge requires removing its baseline entry so the
ratchet monotonically shrinks toward zero.

Run::

    python tools/lint/react_retirement_check.py            # report
    python tools/lint/react_retirement_check.py --strict   # exit 1 on new/stale
    python tools/lint/react_retirement_check.py --write-baseline
"""

from __future__ import annotations

import argparse
import ast
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
_RUNTIME = REPO_ROOT / "runtime"
_BASELINE_PATH = REPO_ROOT / "tools" / "lint" / "react_retirement_baseline.txt"
_EXCLUDE_PARTS: tuple[str, ...] = (
    "all_skills",
    "__pycache__",
    "tools/lint/fixtures",
)
_LEGACY_REACT_MODULE = "runtime.core.cerebrum.react_loop"
_LEGACY_SYMBOLS = frozenset({"stream_react_loop", "run_react_loop"})


def _is_internal_react_module(rel_posix: str) -> bool:
    if not rel_posix.startswith("runtime/core/cerebrum/"):
        return False
    return "react" in Path(rel_posix).name


def _imports_legacy_react_runner(tree: ast.AST) -> bool:
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom) and node.level == 0:
            if node.module == _LEGACY_REACT_MODULE:
                imported = {alias.name for alias in node.names}
                if imported & _LEGACY_SYMBOLS:
                    return True
        elif isinstance(node, ast.Import):
            for alias in node.names:
                if alias.name == _LEGACY_REACT_MODULE:
                    return True
    return False


def scan_react_callers() -> set[str]:
    """Return sorted relative POSIX paths importing legacy ReAct entrypoints."""
    hits: set[str] = set()
    for path in _RUNTIME.rglob("*.py"):
        rel = path.relative_to(REPO_ROOT).as_posix()
        if any(part in rel for part in _EXCLUDE_PARTS):
            continue
        if _is_internal_react_module(rel):
            continue
        try:
            tree = ast.parse(path.read_text(encoding="utf-8"))
        except (OSError, UnicodeDecodeError, SyntaxError):
            continue
        if _imports_legacy_react_runner(tree):
            hits.add(rel)
    return hits


def _load_baseline() -> set[str]:
    if not _BASELINE_PATH.is_file():
        return set()
    out: set[str] = set()
    for raw in _BASELINE_PATH.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if line and not line.startswith("#"):
            out.add(line)
    return out


def _write_baseline(hits: set[str]) -> None:
    lines = [
        "# Frozen compatibility shims allowed to import runtime.core.cerebrum.react_loop",
        "# Regenerate via: python tools/lint/react_retirement_check.py --write-baseline",
        *sorted(hits),
        "",
    ]
    _BASELINE_PATH.write_text("\n".join(lines), encoding="utf-8")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Enforce ReAct loop retirement ratchet.")
    parser.add_argument("--strict", action="store_true", help="Exit 1 on new or stale entries.")
    parser.add_argument(
        "--write-baseline", action="store_true", help="Snapshot current callers to baseline."
    )
    args = parser.parse_args(argv)

    hits = scan_react_callers()
    if args.write_baseline:
        _write_baseline(hits)
        print(f"wrote {len(hits)} baseline ReAct bridge(s) to {_BASELINE_PATH}")
        return 0

    baseline = _load_baseline()
    new_callers = sorted(hits - baseline)
    stale_entries = sorted(baseline - hits)

    if new_callers:
        print("NEW direct ReAct callers (must use runtime.execution.agent_loop):")
        for item in new_callers:
            print(f"  + {item}")
    if stale_entries:
        print("STALE baseline entries (caller migrated; remove from baseline):")
        for item in stale_entries:
            print(f"  - {item}")

    print(
        f"react_retirement_check: {len(hits)} compatibility bridge(s) · "
        f"{len(new_callers)} new · {len(stale_entries)} stale"
    )
    if args.strict and (new_callers or stale_entries):
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
