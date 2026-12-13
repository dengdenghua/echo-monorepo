"""Compatibility entry point for the shared monorepo evaluation CLI."""

from __future__ import annotations

import sys
from pathlib import Path

# This package and the monorepo both expose the tools.eval namespace.
# Resolve the canonical script directly to avoid importing this shim twice.
_SHARED_EVAL = str(Path(__file__).resolve().parents[4] / "tools" / "eval")
sys.path.insert(0, _SHARED_EVAL)
try:
    from readiness_gate import (
        CORE_RATCHETS,
        PY,
        REPO_ROOT,
        RUNTIME_ROOT,
        GateCheck,
        GateOutcome,
        main,
        run_readiness_gate,
    )
finally:
    sys.path.remove(_SHARED_EVAL)

__all__ = [
    "CORE_RATCHETS",
    "PY",
    "REPO_ROOT",
    "RUNTIME_ROOT",
    "GateCheck",
    "GateOutcome",
    "main",
    "run_readiness_gate",
]

if __name__ == "__main__":
    raise SystemExit(main())
