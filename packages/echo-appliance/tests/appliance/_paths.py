"""Shared monorepo/package root path helpers for appliance tests."""

from __future__ import annotations

from pathlib import Path

APPLIANCE_ROOT = Path(__file__).resolve().parents[2]
MONOREPO_ROOT = Path(__file__).resolve().parents[4]
FRONTEND_ROOT = MONOREPO_ROOT / "apps" / "echo-os-desktop"
RUNTIME_ROOT = MONOREPO_ROOT / "packages" / "echo-runtime"
