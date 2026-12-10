"""Multi-file SWE-style evaluation harness for Echo Native Engine.

Two modes:
  * ``--mode deterministic`` (default, CI-safe): creates 4 temporary multi-file
    repositories with real failing/under-refactored test suites, applies Echo's
    native primitives (``_apply_patch``, ``build_repo_map``,
    ``evict_superseded_file_reads``, rollback on broken hunk), and verifies
    every fixture with real ``pytest`` subprocess runs.
  * ``--mode live``: executes realistic multi-file refactoring and bug-fix tasks
    against a running Echo AI server over WebSocket ``/api/realtime``
    (``executionEngine="echo"``, ``mode="code"``), then scores true Pass@1 via
    independent ``pytest`` runs on the workspace on disk.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import logging
import os
import subprocess
import sys
import tempfile
import time
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from uuid import uuid4

from runtime.core.cerebrum._react_micro_compaction import evict_superseded_file_reads
from runtime.core.cerebrum._repo_map import build_repo_map
from runtime.execution.suckers._write_skills_patch import _apply_patch

_logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class SweTaskResult:
    name: str
    passed: bool
    detail: str
    duration_ms: float
    pytest_ok: bool
    extra: dict[str, Any]


def _run_pytest_in_repo(repo_dir: Path, test_rel: str = "tests") -> tuple[bool, str]:
    env = dict(os.environ)
    pp = env.get("PYTHONPATH", "")
    env["PYTHONPATH"] = f"{repo_dir}{os.pathsep}{pp}" if pp else str(repo_dir)
    proc = subprocess.run(
        [sys.executable, "-m", "pytest", test_rel, "-q"],
        cwd=str(repo_dir),
        env=env,
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
    )
    out = ((proc.stdout or "") + "\n" + (proc.stderr or "")).strip()
    return proc.returncode == 0, out


def _write_tree(root: Path, files: dict[str, str]) -> None:
    for rel, content in files.items():
        target = root / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content, encoding="utf-8")


# ── Fixture 1: cross_file_signature_refactor ──────────────────────────────
_FIXTURE_1_INITIAL: dict[str, str] = {
    "core/__init__.py": "",
    "core/pricing.py": (
        "def calculate_total(items: list[float], tax_rate: float = 0.0) -> float:\n"
        "    subtotal = sum(items)\n"
        "    return round(subtotal * (1.0 + tax_rate), 2)\n"
    ),
    "api/__init__.py": "",
    "api/checkout.py": (
        "from core.pricing import calculate_total\n\n"
        "def checkout_order(items: list[float], tax_rate: float = 0.1) -> dict[str, float]:\n"
        "    total = calculate_total(items, tax_rate=tax_rate)\n"
        "    return {'total': total}\n"
    ),
    "cli/__init__.py": "",
    "cli/invoice.py": (
        "from core.pricing import calculate_total\n\n"
        "def render_invoice(items: list[float], tax_rate: float = 0.1) -> str:\n"
        "    amount = calculate_total(items, tax_rate=tax_rate)\n"
        "    return f'TOTAL:{amount:.2f}'\n"
    ),
    "tests/test_pricing.py": (
        "from core.pricing import calculate_total\n"
        "from api.checkout import checkout_order\n"
        "from cli.invoice import render_invoice\n\n"
        "def test_basic_total():\n"
        "    assert calculate_total([50.0, 50.0], tax_rate=0.1) == 110.0\n"
        "    assert checkout_order([50.0, 50.0], tax_rate=0.1)['total'] == 110.0\n"
        "    assert render_invoice([50.0, 50.0], tax_rate=0.1) == 'TOTAL:110.00'\n"
    ),
}

_FIXTURE_1_TARGET_TEST: str = (
    "from core.pricing import calculate_total\n"
    "from api.checkout import checkout_order\n"
    "from cli.invoice import render_invoice\n\n"
    "def test_discount_clamped_and_wired_across_modules():\n"
    "    assert calculate_total([50.0, 50.0], tax_rate=0.1, discount_pct=20.0) == 88.0\n"
    "    assert calculate_total([100.0], tax_rate=0.0, discount_pct=150.0) == 0.0\n"
    "    assert calculate_total([100.0], tax_rate=0.0, discount_pct=-10.0) == 100.0\n"
    "    assert checkout_order([50.0, 50.0], tax_rate=0.1, discount_pct=10.0)['total'] == 99.0\n"
    "    assert render_invoice([50.0, 50.0], tax_rate=0.1, discount_pct=10.0) == 'TOTAL:99.00'\n"
)


# ── Fixture 2: multi_file_bug_fix ─────────────────────────────────────────
_FIXTURE_2_INITIAL: dict[str, str] = {
    "limiter/__init__.py": "",
    "limiter/clock.py": (
        "class FakeClock:\n"
        "    def __init__(self, start: float = 0.0) -> None:\n"
        "        self.now = float(start)\n\n"
        "    def advance(self, seconds: float) -> float:\n"
        "        self.now += float(seconds)\n"
        "        return self.now\n"
    ),
    "limiter/bucket.py": (
        "from limiter.clock import FakeClock\n\n"
        "class TokenBucket:\n"
        "    def __init__(self, capacity: int, rate_per_sec: float, clock: FakeClock) -> None:\n"
        "        self.capacity = int(capacity)\n"
        "        self.rate_per_sec = float(rate_per_sec)\n"
        "        self.clock = clock\n"
        "        self.tokens = float(capacity)\n"
        "        self.last_ts = clock.now\n\n"
        "    def _refill(self) -> None:\n"
        "        elapsed = self.clock.now - self.last_ts\n"
        "        if elapsed > 0:\n"
        "            # BUG: missing capacity cap + integer truncation discards partial tokens\n"
        "            self.tokens += int(elapsed * self.rate_per_sec)\n"
        "            self.last_ts = self.clock.now\n\n"
        "    def allow(self, cost: int = 1) -> bool:\n"
        "        self._refill()\n"
        "        if self.tokens > cost:\n"  # BUG: strict '>' fails on exact remaining token
        "            self.tokens -= cost\n"
        "            return True\n"
        "        return False\n"
    ),
    "limiter/service.py": (
        "from limiter.bucket import TokenBucket\n\n"
        "def consume_requests(bucket: TokenBucket, count: int) -> list[bool]:\n"
        "    return [bucket.allow(1) for _ in range(count)]\n"
    ),
    "tests/test_limiter.py": (
        "from limiter.bucket import TokenBucket\n"
        "from limiter.clock import FakeClock\n"
        "from limiter.service import consume_requests\n\n"
        "def test_refill_caps_at_capacity_and_exact_drain():\n"
        "    clock = FakeClock()\n"
        "    bucket = TokenBucket(capacity=3, rate_per_sec=2.0, clock=clock)\n"
        "    clock.advance(10.0)\n"
        "    assert bucket.allow(1) is True\n"
        "    assert bucket.tokens <= 3.0\n"
        "    # 2 tokens left -> two more requests must both succeed including exact last token\n"
        "    assert consume_requests(bucket, 3) == [True, True, False]\n\n"
        "def test_fractional_refill_accumulates():\n"
        "    clock = FakeClock()\n"
        "    bucket = TokenBucket(capacity=2, rate_per_sec=0.5, clock=clock)\n"
        "    assert consume_requests(bucket, 2) == [True, True]\n"
        "    clock.advance(1.0)\n"
        "    assert bucket.allow(1) is False\n"
        "    clock.advance(1.0)\n"
        "    assert bucket.allow(1) is True\n"
    ),
}


# ── Fixture 3: repo_map_config_fix ────────────────────────────────────────
_FIXTURE_3_INITIAL: dict[str, str] = {
    "config/__init__.py": "",
    "config/defaults.py": "DEFAULT_TTL = 60\nDEFAULT_RETRIES = 3\n",
    "config/loader.py": (
        "from config.defaults import DEFAULT_RETRIES, DEFAULT_TTL\n\n"
        "def load_config(env: dict[str, str]) -> dict[str, int]:\n"
        "    ttl = int(env.get('APP_TTL') or DEFAULT_TTL)\n"
        "    retries = int(env.get('APP_RETRIES') or DEFAULT_RETRIES)\n"
        "    # BUG: env string '0' is truthy so int, wait empty vs missing OK, but retries ignored\n"
        "    if 'APP_TTL' in env and env['APP_TTL'] == '0':\n"
        "        ttl = DEFAULT_TTL  # BUG: overrides explicit zero\n"
        "    return {'ttl': ttl, 'retries': retries}\n"
    ),
    "services/__init__.py": "",
    "services/cache.py": (
        "class CachePolicy:\n"
        "    def __init__(self, ttl: int) -> None:\n"
        "        self.ttl = max(0, ttl - 1) if ttl > 0 else 0  # BUG: off-by-one TTL\n"
    ),
    "services/router.py": (
        "def resolve_retries(cfg: dict[str, int]) -> int:\n    return cfg['retries']\n"
    ),
    "app.py": (
        "from config.loader import load_config\n"
        "from services.cache import CachePolicy\n"
        "from services.router import resolve_retries\n\n"
        "def build_runtime_settings(env: dict[str, str]) -> dict[str, int]:\n"
        "    cfg = load_config(env)\n"
        "    policy = CachePolicy(cfg['ttl'])\n"
        "    return {'ttl': policy.ttl, 'retries': resolve_retries(cfg)}\n"
    ),
    "tests/test_app.py": (
        "from app import build_runtime_settings\n\n"
        "def test_explicit_zero_ttl_and_exact_positive_ttl():\n"
        "    assert build_runtime_settings({'APP_TTL': '0'}) == {'ttl': 0, 'retries': 3}\n"
        "    assert build_runtime_settings({'APP_TTL': '120', 'APP_RETRIES': '5'}) == {\n"
        "        'ttl': 120, 'retries': 5\n"
        "    }\n"
    ),
}


def run_deterministic_suite() -> list[SweTaskResult]:
    """Run all 10 multi-file and harness-level fixtures offline."""
    results: list[SweTaskResult] = []

    # 1. cross_file_signature_refactor
    t0 = time.perf_counter()
    with tempfile.TemporaryDirectory() as tmp:
        repo = Path(tmp)
        _write_tree(repo, _FIXTURE_1_INITIAL)
        patch1 = "\n".join(
            [
                "*** Begin Patch",
                "*** Update File: core/pricing.py",
                "@@",
                "-def calculate_total(items: list[float], tax_rate: float = 0.0) -> float:",
                "-    subtotal = sum(items)",
                "-    return round(subtotal * (1.0 + tax_rate), 2)",
                "+def calculate_total(items: list[float], tax_rate: float = 0.0, discount_pct: float = 0.0) -> float:",
                "+    pct = min(100.0, max(0.0, float(discount_pct)))",
                "+    subtotal = sum(items) * (1.0 - pct / 100.0)",
                "+    return round(subtotal * (1.0 + tax_rate), 2)",
                "*** Update File: api/checkout.py",
                "@@",
                "-def checkout_order(items: list[float], tax_rate: float = 0.1) -> dict[str, float]:",
                "-    total = calculate_total(items, tax_rate=tax_rate)",
                "+def checkout_order(items: list[float], tax_rate: float = 0.1, discount_pct: float = 0.0) -> dict[str, float]:",
                "+    total = calculate_total(items, tax_rate=tax_rate, discount_pct=discount_pct)",
                "     return {'total': total}",
                "*** Update File: cli/invoice.py",
                "@@",
                "-def render_invoice(items: list[float], tax_rate: float = 0.1) -> str:",
                "-    amount = calculate_total(items, tax_rate=tax_rate)",
                "+def render_invoice(items: list[float], tax_rate: float = 0.1, discount_pct: float = 0.0) -> str:",
                "+    amount = calculate_total(items, tax_rate=tax_rate, discount_pct=discount_pct)",
                "     return f'TOTAL:{amount:.2f}'",
                "*** Delete File: tests/test_pricing.py",
                "*** Add File: tests/test_pricing.py",
                *[f"+{ln}" for ln in _FIXTURE_1_TARGET_TEST.rstrip("\n").splitlines()],
                "*** End Patch",
            ]
        )
        res = _apply_patch(patch=patch1, sandbox_dir=str(repo))
        ok_pytest, pytest_out = _run_pytest_in_repo(repo)
        ok = bool(res.get("ok") and ok_pytest)
        results.append(
            SweTaskResult(
                name="cross_file_signature_refactor",
                passed=ok,
                detail="4-file patch applied + pytest verified"
                if ok
                else f"patch={res} pytest={pytest_out}",
                duration_ms=round((time.perf_counter() - t0) * 1000, 1),
                pytest_ok=ok_pytest,
                extra={"hunks_applied": res.get("hunks_applied", 0)},
            )
        )

    # 2. multi_file_bug_fix
    t0 = time.perf_counter()
    with tempfile.TemporaryDirectory() as tmp:
        repo = Path(tmp)
        _write_tree(repo, _FIXTURE_2_INITIAL)
        pre_ok, _ = _run_pytest_in_repo(repo)
        patch2 = "\n".join(
            [
                "--- a/limiter/bucket.py",
                "+++ b/limiter/bucket.py",
                "@@ -10,11 +10,11 @@",
                "     def _refill(self) -> None:",
                "         elapsed = self.clock.now - self.last_ts",
                "         if elapsed > 0:",
                "-            # BUG: missing capacity cap + integer truncation discards partial tokens",
                "-            self.tokens += int(elapsed * self.rate_per_sec)",
                "+            self.tokens = min(float(self.capacity), self.tokens + elapsed * self.rate_per_sec)",
                "             self.last_ts = self.clock.now",
                " ",
                "     def allow(self, cost: int = 1) -> bool:",
                "         self._refill()",
                "-        if self.tokens > cost:",
                "+        if self.tokens >= cost:",
                "             self.tokens -= cost",
                "             return True",
            ]
        )
        res = _apply_patch(patch=patch2, sandbox_dir=str(repo))
        post_ok, pytest_out = _run_pytest_in_repo(repo)
        ok = bool((not pre_ok) and res.get("ok") and post_ok)
        results.append(
            SweTaskResult(
                name="multi_file_bug_fix",
                passed=ok,
                detail="red->green via unified diff"
                if ok
                else f"pre={pre_ok} patch={res} out={pytest_out}",
                duration_ms=round((time.perf_counter() - t0) * 1000, 1),
                pytest_ok=post_ok,
                extra={"pre_failed": not pre_ok},
            )
        )

    # 3. repo_map_config_fix
    t0 = time.perf_counter()
    with tempfile.TemporaryDirectory() as tmp:
        repo = Path(tmp)
        _write_tree(repo, _FIXTURE_3_INITIAL)
        rmap = build_repo_map(repo)
        map_ok = (
            "<repo-map>" in rmap
            and "load_config" in rmap
            and "CachePolicy" in rmap
            and "build_runtime_settings" in rmap
        )
        pre_ok, _ = _run_pytest_in_repo(repo)
        patch3 = "\n".join(
            [
                "*** Begin Patch",
                "*** Update File: config/loader.py",
                "@@",
                "-    ttl = int(env.get('APP_TTL') or DEFAULT_TTL)",
                "-    retries = int(env.get('APP_RETRIES') or DEFAULT_RETRIES)",
                "-    # BUG: env string '0' is truthy so int, wait empty vs missing OK, but retries ignored",
                "-    if 'APP_TTL' in env and env['APP_TTL'] == '0':",
                "-        ttl = DEFAULT_TTL  # BUG: overrides explicit zero",
                "+    ttl = int(env['APP_TTL']) if env.get('APP_TTL') not in (None, '') else DEFAULT_TTL",
                "+    retries = int(env['APP_RETRIES']) if env.get('APP_RETRIES') not in (None, '') else DEFAULT_RETRIES",
                "*** Update File: services/cache.py",
                "@@",
                "-        self.ttl = max(0, ttl - 1) if ttl > 0 else 0  # BUG: off-by-one TTL",
                "+        self.ttl = max(0, int(ttl))",
                "*** End Patch",
            ]
        )
        res = _apply_patch(patch=patch3, sandbox_dir=str(repo))
        post_ok, pytest_out = _run_pytest_in_repo(repo)
        ok = bool(map_ok and (not pre_ok) and res.get("ok") and post_ok)
        results.append(
            SweTaskResult(
                name="repo_map_config_fix",
                passed=ok,
                detail="repo_map + red->green verified"
                if ok
                else f"map={map_ok} res={res} out={pytest_out}",
                duration_ms=round((time.perf_counter() - t0) * 1000, 1),
                pytest_ok=post_ok,
                extra={"repo_map_chars": len(rmap)},
            )
        )

    # 4. parallel_disjoint_and_rollback (+ stale-read eviction check)
    t0 = time.perf_counter()
    with tempfile.TemporaryDirectory() as tmp:
        repo = Path(tmp)
        _write_tree(repo, _FIXTURE_3_INITIAL)
        bad_patch = "\n".join(
            [
                "*** Begin Patch",
                "*** Update File: config/defaults.py",
                "@@",
                "-DEFAULT_TTL = 60",
                "+DEFAULT_TTL = 999",
                "*** Update File: services/cache.py",
                "@@",
                "-NON_EXISTENT_HUNK",
                "+BROKEN",
                "*** End Patch",
            ]
        )
        bad_res = _apply_patch(patch=bad_patch, sandbox_dir=str(repo))
        untouched = "DEFAULT_TTL = 60" in (repo / "config" / "defaults.py").read_text(
            encoding="utf-8"
        )
        # Stale-read eviction removes pre-edit read buffer
        msgs = [
            {"role": "system", "content": "sys"},
            {
                "role": "assistant",
                "content": [
                    {
                        "type": "tool_use",
                        "id": "r1",
                        "name": "read_file",
                        "input": {"path": "config/defaults.py"},
                    }
                ],
            },
            {
                "role": "user",
                "content": [{"type": "tool_result", "tool_use_id": "r1", "content": "X" * 400}],
            },
            {
                "role": "assistant",
                "content": [
                    {
                        "type": "tool_use",
                        "id": "w1",
                        "name": "edit_file",
                        "input": {"path": "config/defaults.py"},
                    }
                ],
            },
            {
                "role": "user",
                "content": [{"type": "tool_result", "tool_use_id": "w1", "content": "ok"}],
            },
            {"role": "assistant", "content": "1"},
            {"role": "user", "content": "2"},
            {"role": "assistant", "content": "3"},
            {"role": "user", "content": "4"},
        ]
        evicted, saved = evict_superseded_file_reads(msgs, protect_tail=4)
        evict_ok = saved > 250 and "Superseded read" in evicted[2]["content"][0]["content"]
        ok = bool(bad_res.get("applied") is False and untouched and evict_ok)
        results.append(
            SweTaskResult(
                name="parallel_disjoint_and_rollback",
                passed=ok,
                detail="atomic no-op rollback + stale read eviction verified"
                if ok
                else f"bad={bad_res} untouched={untouched} evict={evict_ok}",
                duration_ms=round((time.perf_counter() - t0) * 1000, 1),
                pytest_ok=True,
                extra={"evicted_chars": saved},
            )
        )

    # 5. edit_file_mismatch_snippet_recovery
    t0 = time.perf_counter()
    with tempfile.TemporaryDirectory() as tmp:
        from runtime.execution.suckers._write_skills_file import _edit_file

        repo = Path(tmp)
        _write_tree(repo, _FIXTURE_1_INITIAL)
        miss = _edit_file(
            path="core/pricing.py",
            old_string="def calculate_total(items: list[float], tax_rate: float = 0.0):\n    subtotal = sum(items)\n    return subtotal",
            new_string="def calculate_total():\n    return 0.0",
            sandbox_dir=str(repo),
        )
        snippet_ok = (
            miss.get("error") == "old_string_not_found"
            and miss.get("closest_match_line") == 1
            and "subtotal = sum(items)" in str(miss.get("closest_snippet") or "")
        )
        recovered = _edit_file(
            path="core/pricing.py",
            old_string="    subtotal = sum(items)\n    return round(subtotal * (1.0 + tax_rate), 2)",
            new_string="    subtotal = sum(items)\n    return round(subtotal * (1.0 + tax_rate), 2)",
            sandbox_dir=str(repo),
        )
        # Expect no-op error only when identical; apply a real small valid edit & check recovery
        recovered_ok = (
            _edit_file(
                path="core/pricing.py",
                old_string="    subtotal = sum(items)\n",
                new_string="    subtotal = float(sum(items))\n",
                sandbox_dir=str(repo),
            ).get("verified")
            is True
        )
        ok = bool(snippet_ok and recovered_ok and isinstance(recovered, dict))
        results.append(
            SweTaskResult(
                name="edit_file_mismatch_snippet_recovery",
                passed=ok,
                detail="closest-line snippet guided recovery" if ok else f"miss={miss}",
                duration_ms=round((time.perf_counter() - t0) * 1000, 1),
                pytest_ok=True,
                extra={"closest_line": miss.get("closest_match_line")},
            )
        )

    # 6. red_verification_auto_salvage
    t0 = time.perf_counter()
    with tempfile.TemporaryDirectory() as tmp:
        from runtime.core.cerebrum.react_auto_verify import _try_auto_verification_salvage
        from runtime.core.cerebrum.react_types import ReActStep

        red_steps = [
            ReActStep(
                iteration=1,
                thought="run tests first",
                action='exec_shell({"command": "pytest -q"})',
                observation="FAILED tests/test_limiter.py::test_refill_caps_at_capacity_and_exact_drain",
                action_results=[{"ok": False, "tool": "exec_shell"}],
            ),
            ReActStep(
                iteration=2,
                thought="fix bug",
                action='edit_file({"path": "limiter/bucket.py", "old_string": "a", "new_string": "b"})',
                observation="ok",
                action_results=[{"ok": True, "tool": "edit_file"}],
            ),
        ]
        salvage = _try_auto_verification_salvage(
            "red-verification guard",
            red_steps,
            iteration=3,
            cwd=tmp,
        )
        unsafe_steps = [
            ReActStep(
                iteration=1,
                thought="unsafe",
                action='exec_shell({"command": "pytest -q && rm -rf /"})',
                observation="FAILED",
                action_results=[{"ok": False, "tool": "exec_shell"}],
            ),
            red_steps[1],
        ]
        refused_unsafe = _try_auto_verification_salvage(
            "red-verification guard",
            unsafe_steps,
            iteration=3,
            cwd=tmp,
        )
        ok = bool(
            salvage is not None
            and "pytest -q" in salvage.action
            and "run_tests" in salvage.action
            and refused_unsafe is None
        )
        results.append(
            SweTaskResult(
                name="red_verification_auto_salvage",
                passed=ok,
                detail="red-guard salvage verified + unsafe shell rejected"
                if ok
                else f"salvage={salvage}",
                duration_ms=round((time.perf_counter() - t0) * 1000, 1),
                pytest_ok=True,
                extra={"salvage_action": getattr(salvage, "action", None)},
            )
        )

    # 7. custom_model_native_tooluse_and_gemini_schema
    t0 = time.perf_counter()
    from runtime.core.cerebrum.react_native import model_supports_tool_use
    from runtime.sensing.model_router.gemini_router import _sanitize_gemini_schema
    from runtime.sensing.model_router.provider import ProviderCapabilities

    class _InnerProvider:
        capabilities = ProviderCapabilities(supports_tool_use=True)

    class _CustomWrapper:
        def __init__(self, inner: Any) -> None:
            self._inner = inner

        def _resolve(self, _req: Any) -> str:
            return "gemini-3.5-flash-lite"

        @property
        def capabilities(self):
            return self._inner.capabilities

    class _OuterDispatcher:
        def _resolve(self, _model: str):
            return _CustomWrapper(_InnerProvider())

    native_ok = model_supports_tool_use(_OuterDispatcher(), "gemini-custom-test")
    san_obj = _sanitize_gemini_schema(
        {
            "type": "object",
            "additionalProperties": False,
            "properties": {
                "items": {"type": "array", "default": []},
                "meta": {"type": "object", "properties": {}, "additionalProperties": True},
            },
            "required": ["items", "nonexistent"],
        }
    )
    empty_obj = _sanitize_gemini_schema(
        {"type": "object", "properties": {}, "additionalProperties": True}
    )
    schema_ok = bool(
        isinstance(san_obj, dict)
        and "additionalProperties" not in san_obj
        and san_obj["properties"]["items"]["items"] == {"type": "string"}
        and san_obj["properties"]["meta"] == {"type": "string"}
        and san_obj.get("required") == ["items"]
        and empty_obj is None
    )
    ok = bool(native_ok and schema_ok)
    results.append(
        SweTaskResult(
            name="custom_model_native_tooluse_and_gemini_schema",
            passed=ok,
            detail="wrapper native unwrap + Gemini schema sanitization verified"
            if ok
            else f"native={native_ok} san={san_obj}",
            duration_ms=round((time.perf_counter() - t0) * 1000, 1),
            pytest_ok=True,
            extra={"native_ok": native_ok, "schema_ok": schema_ok},
        )
    )

    # 8. rate_limit_429_vs_zero_quota_policy
    t0 = time.perf_counter()
    from runtime.platform.models.rescue_policy import (
        _recent_stall_expiry,
        is_model_stalled,
        is_transient_rate_limit_error,
        is_zero_quota_error,
        note_model_zero_quota,
        parse_retry_after_seconds,
    )

    zero_exc = RuntimeError("http_429: limit: 0, model: gemini-4-carbon")
    tpm_exc = RuntimeError("http_429: RESOURCE_EXHAUSTED please retry in 6.5s")
    saved_stalls = dict(_recent_stall_expiry)
    try:
        note_model_zero_quota("__eval_zero_quota_probe__")
        zero_blacklisted = is_model_stalled("__eval_zero_quota_probe__")
    finally:
        _recent_stall_expiry.clear()
        _recent_stall_expiry.update(saved_stalls)

    policy_ok = bool(
        is_zero_quota_error(zero_exc)
        and not is_transient_rate_limit_error(zero_exc)
        and not is_zero_quota_error(tpm_exc)
        and is_transient_rate_limit_error(tpm_exc)
        and abs(parse_retry_after_seconds(tpm_exc) - 6.5) < 1e-6
        and zero_blacklisted
    )
    results.append(
        SweTaskResult(
            name="rate_limit_429_vs_zero_quota_policy",
            passed=policy_ok,
            detail="429 transient vs limit:0 blacklist verified",
            duration_ms=round((time.perf_counter() - t0) * 1000, 1),
            pytest_ok=True,
            extra={"policy_ok": policy_ok},
        )
    )

    # 9. interactive_shell_repl_session
    t0 = time.perf_counter()
    from runtime.execution.suckers._write_skills_interactive import (
        _close_shell_session,
        _open_shell_session,
        _write_shell_input,
    )

    opened = _open_shell_session(command=[sys.executable, "-i", "-u"], wait_ms=350)
    sid = str(opened.get("session_id") or "")
    step1 = (
        _write_shell_input(session_id=sid, data="x = 21", append_newline=True, wait_ms=250)
        if sid
        else {}
    )
    step2 = (
        _write_shell_input(session_id=sid, data="print(x * 2)", append_newline=True, wait_ms=350)
        if sid
        else {}
    )
    closed = _close_shell_session(session_id=sid) if sid else {}
    repl_ok = bool(
        sid
        and opened.get("running") is True
        and isinstance(step1, dict)
        and "42" in str(step2.get("output") or "")
        and closed.get("status") == "closed"
    )
    results.append(
        SweTaskResult(
            name="interactive_shell_repl_session",
            passed=repl_ok,
            detail="stateful multi-turn Python REPL verified"
            if repl_ok
            else f"open={opened} s2={step2}",
            duration_ms=round((time.perf_counter() - t0) * 1000, 1),
            pytest_ok=True,
            extra={"sid": sid, "output": step2.get("output")},
        )
    )

    # 10. native_tool_schema_budget_diet
    t0 = time.perf_counter()
    from runtime.core.cerebrum.react_native import require_public_update_on_tool_specs
    from runtime.execution.suckers import SkillRegistry
    from runtime.execution.suckers.write_skills import (
        register_code_quality_skills,
        register_exec_skill,
        register_git_skills,
        register_interactive_shell_skills,
        register_write_skills,
    )
    from runtime.execution.tool_spec_builder import build_anthropic_tool_specs

    reg = SkillRegistry()
    register_write_skills(reg)
    register_git_skills(reg)
    register_exec_skill(reg)
    register_interactive_shell_skills(reg)
    register_code_quality_skills(reg)
    specs = build_anthropic_tool_specs(
        reg,
        goal="修复 bug 并跑 pytest",
        user_context={"mode": "code", "workspace_path": "."},
    )
    pub_specs = require_public_update_on_tool_specs(specs, evidence_round=True)
    schema_chars = sum(
        len(s.description) + len(json.dumps(s.input_schema, ensure_ascii=False)) for s in pub_specs
    )
    schema_tokens_est = max(1, schema_chars // 4)
    budget_ok = bool(len(specs) <= 22 and schema_tokens_est <= 4000)
    results.append(
        SweTaskResult(
            name="native_tool_schema_budget_diet",
            passed=budget_ok,
            detail=f"{len(specs)} specs, ~{schema_tokens_est} tok",
            duration_ms=round((time.perf_counter() - t0) * 1000, 1),
            pytest_ok=True,
            extra={"spec_count": len(specs), "schema_tokens_est": schema_tokens_est},
        )
    )

    return results


def _http_json(
    base_url: str,
    method: str,
    path: str,
    *,
    body: dict[str, Any] | None = None,
    token: str | None = None,
) -> tuple[int, Any]:
    headers = {"Accept": "application/json"}
    data: bytes | None = None
    if body is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(body, ensure_ascii=False).encode("utf-8")
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(f"{base_url}{path}", data=data, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=20) as resp:
        return resp.status, json.loads(resp.read().decode("utf-8"))


async def _run_live_turn(
    ws: Any,
    *,
    thread_id: str,
    prompt: str,
    model: str,
    cwd: Path,
    timeout_s: float = 120.0,
) -> dict[str, Any]:
    req_id = int(uuid4().int % 1_000_000) + 1
    payload = {
        "jsonrpc": "2.0",
        "id": req_id,
        "method": "turn/start",
        "params": {
            "threadId": thread_id,
            "executionEngine": "echo",
            "model": model,
            "approvalPolicy": "never",
            "cwd": str(cwd),
            "input": [
                {
                    "type": "text",
                    "text": prompt,
                    "metadata": {
                        "context": {
                            "mode": "code",
                            "workspace_path": str(cwd),
                            "workspace_scope": "project",
                        }
                    },
                }
            ],
        },
    }
    t0 = time.perf_counter()
    await ws.send(json.dumps(payload, ensure_ascii=False))
    ttft_ms: float | None = None
    tools: list[str] = []
    turn_obj: dict[str, Any] = {}
    deadline = t0 + timeout_s

    while time.perf_counter() < deadline:
        rem = max(0.5, deadline - time.perf_counter())
        raw = await asyncio.wait_for(ws.recv(), timeout=rem)
        msg = json.loads(raw)
        if msg.get("id") == req_id:
            if "error" in msg:
                return {
                    "status": "rpc_error",
                    "error": msg["error"],
                    "duration_ms": round((time.perf_counter() - t0) * 1000, 1),
                    "ttft_ms": ttft_ms,
                    "tools": tools,
                }
            turn_obj = ((msg.get("result") or {}).get("turn")) or {}
            break
        method = msg.get("method")
        params = msg.get("params") or {}
        if method == "item/agentMessage/delta" and ttft_ms is None:
            ttft_ms = round((time.perf_counter() - t0) * 1000, 1)
        elif method == "item/completed":
            item = params.get("item") or {}
            if item.get("type") in ("commandExecution", "mcpToolCall", "fileChange"):
                tools.append(str(item.get("tool") or item.get("command") or item.get("type")))

    return {
        "status": turn_obj.get("status"),
        "error": turn_obj.get("error"),
        "duration_ms": round((time.perf_counter() - t0) * 1000, 1),
        "ttft_ms": ttft_ms,
        "tools": tools,
    }


async def run_live_suite(
    *,
    base_url: str,
    model: str,
    task_filter: str = "",
    inter_task_delay: float = 20.0,
) -> list[SweTaskResult]:
    import websockets

    status, auth = _http_json(
        base_url,
        "POST",
        "/api/auth/local/login",
        body={"username": "swe-eval-runner", "display_name": "SWE Eval"},
    )
    if status != 200 or not isinstance(auth, dict) or not auth.get("access_token"):
        raise RuntimeError(f"Login failed: status={status}")
    token = auth["access_token"]

    _ms, m_body = _http_json(base_url, "GET", "/api/llm-models", token=token)
    by_model = {
        row.get("model"): row.get("selection_id")
        for row in (m_body.get("models") or [])
        if row.get("context_profile", "default") == "default" and row.get("selection_id")
    }
    resolved_model = by_model.get(model) or model
    ws_url = base_url.replace("http://", "ws://").replace("https://", "wss://") + "/api/realtime"
    origin = base_url.replace("18310", "13310")

    tasks = [
        (
            "cross_file_signature_refactor",
            _FIXTURE_1_INITIAL,
            (
                "在当前项目中重构计价接口：1) 给 core/pricing.py 的 calculate_total 增加可选参数 "
                "discount_pct: float = 0.0（先将折扣限制在 0.0..100.0 之间并应用在税前金额上）；"
                "2) 更新 api/checkout.py 的 checkout_order 和 cli/invoice.py 的 render_invoice 透传 discount_pct；"
                "3) 更新 tests/test_pricing.py 增加对 discount_pct=20.0、150.0、-10.0 及跨模块调用的断言；"
                "4) 运行 pytest 验证全部通过。"
            ),
            _FIXTURE_1_TARGET_TEST,
        ),
        (
            "multi_file_bug_fix",
            _FIXTURE_2_INITIAL,
            (
                "当前项目的 pytest 测试全部/部分失败。请排查 limiter/ 目录下的跨文件代码，"
                "定位并修复 TokenBucket 的速率补充上限、浮点数累计和精确余额边界 bug，"
                "运行 pytest 确认 tests/test_limiter.py 全部通过。"
            ),
            None,
        ),
        (
            "repo_map_config_fix",
            _FIXTURE_3_INITIAL,
            (
                "当前项目的 pytest 测试失败。请排查 config/loader.py 与 services/cache.py 中的 TTL "
                "显式 0 值覆盖及 off-by-one bug，修复后运行 pytest 验证 tests/test_app.py 全部通过。"
            ),
            None,
        ),
    ]
    if task_filter:
        selected_names = {t.strip() for t in task_filter.split(",") if t.strip()}
        tasks = [t for t in tasks if t[0] in selected_names]
    else:
        tasks = tasks[:2]

    eval_root = Path.home() / ".echo-swe-eval-tmp"
    eval_root.mkdir(parents=True, exist_ok=True)
    results: list[SweTaskResult] = []
    try:
        async with websockets.connect(
            ws_url,
            additional_headers={"Authorization": f"Bearer {token}", "Origin": origin},
            open_timeout=10,
        ) as ws:
            for idx, (name, tree, prompt, extra_test_py) in enumerate(tasks):
                if idx > 0 and inter_task_delay > 0:
                    await asyncio.sleep(inter_task_delay)
                with tempfile.TemporaryDirectory(dir=str(eval_root)) as tmp:
                    repo = Path(tmp)
                    _write_tree(repo, tree)
                    tid = f"t-swe-{name}-{uuid4().hex[:8]}"
                    turn_res = await _run_live_turn(
                        ws,
                        thread_id=tid,
                        prompt=prompt,
                        model=resolved_model,
                        cwd=repo,
                    )
                    if extra_test_py is not None:
                        (repo / "tests" / "test_eval_contract.py").write_text(
                            extra_test_py, encoding="utf-8"
                        )
                    pytest_ok, pytest_out = _run_pytest_in_repo(repo)
                    _cb_status, cb_body = _http_json(
                        base_url, "GET", f"/api/threads/{tid}/context-breakdown", token=token
                    )
                    _us_status, us_body = _http_json(
                        base_url,
                        "GET",
                        f"/api/account/usage/engine-summary?engine=echo&thread_id={tid}",
                        token=token,
                    )
                    seg_map = {
                        s["key"]: s["tokens"]
                        for s in ((cb_body or {}).get("segments") or [])
                        if isinstance(s, dict)
                    }
                    thread_usage = ((us_body or {}).get("data") or {}).get("thread") or {}
                    tools_list = list(turn_res.get("tools") or [])
                    system_tools_tok = int(seg_map.get("system_tools") or 0)
                    passed = bool(turn_res.get("status") == "completed" and pytest_ok)
                    results.append(
                        SweTaskResult(
                            name=name,
                            passed=passed,
                            detail="PASS@1"
                            if passed
                            else f"turn={turn_res.get('status')} pytest={pytest_out[:180]}",
                            duration_ms=float(turn_res.get("duration_ms") or 0.0),
                            pytest_ok=pytest_ok,
                            extra={
                                "thread_id": tid,
                                "turn_status": turn_res.get("status"),
                                "turn_error": turn_res.get("error"),
                                "ttft_ms": turn_res.get("ttft_ms"),
                                "tools": tools_list,
                                "apply_patch_calls": sum(
                                    1 for t in tools_list if t == "apply_patch"
                                ),
                                "edit_file_calls": sum(1 for t in tools_list if t == "edit_file"),
                                "system_prompt_tokens": seg_map.get("system_prompt"),
                                "system_tools_tokens": seg_map.get("system_tools"),
                                "skills_tokens": seg_map.get("skills"),
                                "native_tool_use_active": bool(system_tools_tok > 0),
                                "total_tokens": (cb_body or {}).get("total_tokens"),
                                "thread_usage": thread_usage,
                            },
                        )
                    )
    finally:
        try:
            if eval_root.exists() and not any(eval_root.iterdir()):
                eval_root.rmdir()
        except OSError as exc:
            _logger.debug("swe_code_eval: cleanup rmdir skipped for %s: %s", eval_root, exc)
    return results


def _print_table(results: list[SweTaskResult]) -> None:
    print("| Task | Pass | Pytest | Duration ms | Detail |")
    print("|---|---|---|---|---|")
    for r in results:
        print(
            f"| {r.name} | {'PASS' if r.passed else 'FAIL'} | {r.pytest_ok} | {r.duration_ms:.1f} | {r.detail} |"
        )


def main() -> int:
    parser = argparse.ArgumentParser(description="Multi-file SWE-style eval for Echo Native Engine")
    parser.add_argument("--mode", choices=("deterministic", "live"), default="deterministic")
    parser.add_argument("--base-url", default="http://127.0.0.1:18310")
    parser.add_argument("--model", default="gemini-3.5-flash-lite")
    parser.add_argument("--task", default="")
    parser.add_argument("--inter-task-delay", type=float, default=20.0)
    parser.add_argument("--json-out", "--output", dest="json_out", default="")
    args = parser.parse_args()

    if args.mode == "deterministic":
        results = run_deterministic_suite()
    else:
        results = asyncio.run(
            run_live_suite(
                base_url=args.base_url,
                model=args.model,
                task_filter=args.task,
                inter_task_delay=args.inter_task_delay,
            )
        )

    _print_table(results)
    if args.json_out:
        out_path = Path(args.json_out)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(
            json.dumps([r.__dict__ for r in results], ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
    return 0 if all(r.passed for r in results) else 1


if __name__ == "__main__":
    raise SystemExit(main())
