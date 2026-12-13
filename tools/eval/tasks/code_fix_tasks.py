"""10 real multi-step Python code-fix tasks graded by running real tests."""

from __future__ import annotations

import subprocess
import tempfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from runtime.safety.sandboxing.sandbox import SandboxViolation

from benchmarks.eval_harness import Verdict
from tools.eval.tasks.base import MultiStepTask
from tools.eval.tasks.toolbox import TaskToolbox


@dataclass(frozen=True)
class _CodeFixSpec:
    id: str
    title: str
    difficulty: str
    prompt: str
    buggy_code: str
    fixed_code: str
    test_code: str


_SPECS: tuple[_CodeFixSpec, ...] = (
    _CodeFixSpec(
        id="cf_01_off_by_one_pagination",
        title="Fix off-by-one slice in paginate()",
        difficulty="easy",
        prompt="Inspect solution.py and test_suite.py, fix the 1-based page slice bug in paginate(), and run test_suite.py.",
        buggy_code=(
            "def paginate(items: list[int], page: int, size: int) -> list[int]:\n"
            "    if page < 1 or size <= 0:\n"
            "        raise ValueError('invalid page or size')\n"
            "    start = page * size\n"
            "    return items[start : start + size]\n"
        ),
        fixed_code=(
            "def paginate(items: list[int], page: int, size: int) -> list[int]:\n"
            "    if page < 1 or size <= 0:\n"
            "        raise ValueError('invalid page or size')\n"
            "    start = (page - 1) * size\n"
            "    return items[start : start + size]\n"
        ),
        test_code=(
            "from solution import paginate\n"
            "assert paginate([1, 2, 3, 4, 5], 1, 2) == [1, 2]\n"
            "assert paginate([1, 2, 3, 4, 5], 2, 2) == [3, 4]\n"
            "assert paginate([1, 2, 3, 4, 5], 3, 2) == [5]\n"
            "print('OK')\n"
        ),
    ),
    _CodeFixSpec(
        id="cf_02_async_race_lock",
        title="Serialize concurrent async counter increments",
        difficulty="medium",
        prompt="Fix the race condition in solution.py Counter.inc() so concurrent tasks never lose updates, then verify with test_suite.py.",
        buggy_code=(
            "import asyncio\n\n"
            "class Counter:\n"
            "    def __init__(self) -> None:\n"
            "        self.value = 0\n\n"
            "    async def inc(self) -> None:\n"
            "        cur = self.value\n"
            "        await asyncio.sleep(0)\n"
            "        self.value = cur + 1\n"
        ),
        fixed_code=(
            "import asyncio\n\n"
            "class Counter:\n"
            "    def __init__(self) -> None:\n"
            "        self.value = 0\n"
            "        self._lock = asyncio.Lock()\n\n"
            "    async def inc(self) -> None:\n"
            "        async with self._lock:\n"
            "            cur = self.value\n"
            "            await asyncio.sleep(0)\n"
            "            self.value = cur + 1\n"
        ),
        test_code=(
            "import asyncio\nfrom solution import Counter\n\n"
            "async def main():\n"
            "    c = Counter()\n"
            "    await asyncio.gather(*(c.inc() for _ in range(50)))\n"
            "    assert c.value == 50, f'got {c.value}'\n"
            "asyncio.run(main())\nprint('OK')\n"
        ),
    ),
    _CodeFixSpec(
        id="cf_03_json_schema_null_guard",
        title="Guard None nested profile fields during normalization",
        difficulty="easy",
        prompt="Fix normalize_user() in solution.py when profile is None or missing email, and run test_suite.py.",
        buggy_code=(
            "def normalize_user(payload: dict) -> dict:\n"
            "    email = payload['profile']['email'].strip().lower()\n"
            "    return {'id': payload['id'], 'email': email}\n"
        ),
        fixed_code=(
            "def normalize_user(payload: dict) -> dict:\n"
            "    profile = payload.get('profile') or {}\n"
            "    raw_email = profile.get('email') or ''\n"
            "    return {'id': payload['id'], 'email': str(raw_email).strip().lower()}\n"
        ),
        test_code=(
            "from solution import normalize_user\n"
            "assert normalize_user({'id': 1, 'profile': None}) == {'id': 1, 'email': ''}\n"
            "assert normalize_user({'id': 2, 'profile': {'email': ' Ada@EX.com '}}) == {'id': 2, 'email': 'ada@ex.com'}\n"
            "print('OK')\n"
        ),
    ),
    _CodeFixSpec(
        id="cf_04_path_traversal_sanitizer",
        title="Block parent-directory escape in safe_join()",
        difficulty="medium",
        prompt="Patch safe_join() in solution.py to block '..' path traversal escapes outside base_dir, then run test_suite.py.",
        buggy_code=(
            "from pathlib import Path\n\n"
            "def safe_join(base_dir: Path, rel: str) -> Path:\n"
            "    return base_dir / rel\n"
        ),
        fixed_code=(
            "from pathlib import Path\n\n"
            "def safe_join(base_dir: Path, rel: str) -> Path:\n"
            "    base = base_dir.resolve()\n"
            "    target = (base / rel).resolve()\n"
            "    target.relative_to(base)\n"
            "    return target\n"
        ),
        test_code=(
            "from pathlib import Path\nfrom solution import safe_join\n"
            "base = Path('.').resolve()\n"
            "assert safe_join(base, 'a/b.txt') == (base / 'a/b.txt').resolve()\n"
            "blocked = False\n"
            "try:\n    safe_join(base, '../../etc/passwd')\n"
            "except ValueError:\n    blocked = True\n"
            "assert blocked\nprint('OK')\n"
        ),
    ),
    _CodeFixSpec(
        id="cf_05_retry_backoff_cap",
        title="Enforce exponential backoff ceiling",
        difficulty="easy",
        prompt="Fix compute_delay() in solution.py so exponential backoff respects max_delay_s and attempt>=0, then verify.",
        buggy_code=(
            "def compute_delay(attempt: int, base_s: float = 0.5, max_s: float = 10.0) -> float:\n"
            "    return base_s * (2 ** attempt)\n"
        ),
        fixed_code=(
            "def compute_delay(attempt: int, base_s: float = 0.5, max_s: float = 10.0) -> float:\n"
            "    exp = max(0, int(attempt))\n"
            "    return float(min(max_s, base_s * (2 ** exp)))\n"
        ),
        test_code=(
            "from solution import compute_delay\n"
            "assert compute_delay(0) == 0.5\n"
            "assert compute_delay(3) == 4.0\n"
            "assert compute_delay(10, 0.5, 10.0) == 10.0\n"
            "assert compute_delay(-2) == 0.5\n"
            "print('OK')\n"
        ),
    ),
    _CodeFixSpec(
        id="cf_06_utf8_bom_csv_parser",
        title="Strip UTF-8 BOM from CSV header keys",
        difficulty="easy",
        prompt="Fix parse_csv_rows() in solution.py so UTF-8 BOM-prefixed CSV headers decode cleanly without '\\ufeff'.",
        buggy_code=(
            "import csv, io\n\n"
            "def parse_csv_rows(raw_bytes: bytes) -> list[dict[str, str]]:\n"
            "    text = raw_bytes.decode('utf-8')\n"
            "    return list(csv.DictReader(io.StringIO(text)))\n"
        ),
        fixed_code=(
            "import csv, io\n\n"
            "def parse_csv_rows(raw_bytes: bytes) -> list[dict[str, str]]:\n"
            "    text = raw_bytes.decode('utf-8-sig')\n"
            "    return list(csv.DictReader(io.StringIO(text)))\n"
        ),
        test_code=(
            "from solution import parse_csv_rows\n"
            "rows = parse_csv_rows('\\ufeffname,qty\\nwidget,4\\n'.encode('utf-8'))\n"
            "assert rows == [{'name': 'widget', 'qty': '4'}], rows\n"
            "print('OK')\n"
        ),
    ),
    _CodeFixSpec(
        id="cf_07_lru_cache_eviction",
        title="Fix LRU recency update on cache hits",
        difficulty="medium",
        prompt="Fix MiniLRU.get() in solution.py so accessing an existing key marks it most-recently-used before eviction.",
        buggy_code=(
            "from collections import OrderedDict\n\n"
            "class MiniLRU:\n"
            "    def __init__(self, cap: int) -> None:\n"
            "        self.cap = cap\n"
            "        self._d: OrderedDict[str, int] = OrderedDict()\n\n"
            "    def get(self, key: str) -> int | None:\n"
            "        return self._d.get(key)\n\n"
            "    def put(self, key: str, val: int) -> None:\n"
            "        self._d[key] = val\n"
            "        self._d.move_to_end(key)\n"
            "        if len(self._d) > self.cap:\n"
            "            self._d.popitem(last=False)\n"
        ),
        fixed_code=(
            "from collections import OrderedDict\n\n"
            "class MiniLRU:\n"
            "    def __init__(self, cap: int) -> None:\n"
            "        self.cap = cap\n"
            "        self._d: OrderedDict[str, int] = OrderedDict()\n\n"
            "    def get(self, key: str) -> int | None:\n"
            "        if key not in self._d:\n"
            "            return None\n"
            "        self._d.move_to_end(key)\n"
            "        return self._d[key]\n\n"
            "    def put(self, key: str, val: int) -> None:\n"
            "        self._d[key] = val\n"
            "        self._d.move_to_end(key)\n"
            "        if len(self._d) > self.cap:\n"
            "            self._d.popitem(last=False)\n"
        ),
        test_code=(
            "from solution import MiniLRU\n"
            "c = MiniLRU(2)\n"
            "c.put('a', 1); c.put('b', 2); assert c.get('a') == 1\n"
            "c.put('c', 3)\n"
            "assert c.get('a') == 1 and c.get('b') is None and c.get('c') == 3\n"
            "print('OK')\n"
        ),
    ),
    _CodeFixSpec(
        id="cf_08_semver_prerelease_sort",
        title="Order SemVer final release after prerelease",
        difficulty="hard",
        prompt="Fix semver_key() in solution.py so 1.2.0-rc.1 sorts BEFORE 1.2.0 and test_suite.py passes.",
        buggy_code=(
            "def semver_key(ver: str):\n"
            "    core, _, pre = ver.lstrip('v').partition('-')\n"
            "    nums = tuple(int(p) for p in core.split('.'))\n"
            "    return (nums, pre)\n"
        ),
        fixed_code=(
            "def semver_key(ver: str):\n"
            "    core, _, pre = ver.lstrip('v').partition('-')\n"
            "    nums = tuple(int(p) for p in core.split('.'))\n"
            "    is_final = 1 if not pre else 0\n"
            "    parts = tuple((0, int(x)) if x.isdigit() else (1, x) for x in pre.split('.')) if pre else ()\n"
            "    return (nums, is_final, parts)\n"
        ),
        test_code=(
            "from solution import semver_key\n"
            "vers = ['1.2.0', '1.2.0-rc.2', '1.2.0-alpha.1', '1.2.0-rc.10', '1.1.9']\n"
            "assert sorted(vers, key=semver_key) == ['1.1.9', '1.2.0-alpha.1', '1.2.0-rc.2', '1.2.0-rc.10', '1.2.0']\n"
            "print('OK')\n"
        ),
    ),
    _CodeFixSpec(
        id="cf_09_sql_param_binding",
        title="Replace string SQL interpolation with bound parameters",
        difficulty="medium",
        prompt="Fix find_user_balance() in solution.py to use parameterized SQLite bindings instead of f-string SQL.",
        buggy_code=(
            "import sqlite3\n\n"
            "def find_user_balance(conn: sqlite3.Connection, username: str) -> float | None:\n"
            "    row = conn.execute(f\"SELECT balance FROM users WHERE name = '{username}'\").fetchone()\n"
            "    return float(row[0]) if row else None\n"
        ),
        fixed_code=(
            "import sqlite3\n\n"
            "def find_user_balance(conn: sqlite3.Connection, username: str) -> float | None:\n"
            "    row = conn.execute('SELECT balance FROM users WHERE name = ?', (username,)).fetchone()\n"
            "    return float(row[0]) if row else None\n"
        ),
        test_code=(
            "import sqlite3\nfrom solution import find_user_balance\n"
            "c = sqlite3.connect(':memory:')\n"
            "c.execute('CREATE TABLE users (name TEXT, balance REAL)')\n"
            "c.execute(\"INSERT INTO users VALUES ('alice', 42.5)\")\n"
            "assert find_user_balance(c, 'alice') == 42.5\n"
            "assert find_user_balance(c, \"' OR '1'='1\") is None\n"
            "print('OK')\n"
        ),
    ),
    _CodeFixSpec(
        id="cf_10_circuit_breaker_half_open",
        title="Transition open circuit breaker to half-open after cooldown",
        difficulty="hard",
        prompt="Fix CircuitBreaker in solution.py to transition from open -> half-open once cooldown expires and close on probe success.",
        buggy_code=(
            "class CircuitBreaker:\n"
            "    def __init__(self, threshold: int = 2, cooldown_s: float = 5.0) -> None:\n"
            "        self.threshold = threshold\n"
            "        self.cooldown_s = cooldown_s\n"
            "        self.state = 'closed'\n"
            "        self.failures = 0\n"
            "        self.opened_at = 0.0\n\n"
            "    def allow(self, now: float) -> bool:\n"
            "        return self.state != 'open'\n\n"
            "    def record_failure(self, now: float) -> None:\n"
            "        self.failures += 1\n"
            "        if self.failures >= self.threshold:\n"
            "            self.state = 'open'\n"
            "            self.opened_at = now\n\n"
            "    def record_success(self) -> None:\n"
            "        self.failures = 0\n"
            "        self.state = 'closed'\n"
        ),
        fixed_code=(
            "class CircuitBreaker:\n"
            "    def __init__(self, threshold: int = 2, cooldown_s: float = 5.0) -> None:\n"
            "        self.threshold = threshold\n"
            "        self.cooldown_s = cooldown_s\n"
            "        self.state = 'closed'\n"
            "        self.failures = 0\n"
            "        self.opened_at = 0.0\n\n"
            "    def allow(self, now: float) -> bool:\n"
            "        if self.state == 'open':\n"
            "            if (now - self.opened_at) >= self.cooldown_s:\n"
            "                self.state = 'half_open'\n"
            "                return True\n"
            "            return False\n"
            "        return True\n\n"
            "    def record_failure(self, now: float) -> None:\n"
            "        self.failures += 1\n"
            "        if self.state == 'half_open' or self.failures >= self.threshold:\n"
            "            self.state = 'open'\n"
            "            self.opened_at = now\n\n"
            "    def record_success(self) -> None:\n"
            "        self.failures = 0\n"
            "        self.state = 'closed'\n"
        ),
        test_code=(
            "from solution import CircuitBreaker\n"
            "cb = CircuitBreaker(threshold=2, cooldown_s=5.0)\n"
            "cb.record_failure(10.0); cb.record_failure(11.0)\n"
            "assert cb.state == 'open' and cb.allow(15.0) is False\n"
            "assert cb.allow(16.0) is True and cb.state == 'half_open'\n"
            "cb.record_success(); assert cb.state == 'closed'\n"
            "print('OK')\n"
        ),
    ),
)


def _make_code_fix_task(spec: _CodeFixSpec) -> MultiStepTask:
    def _setup(root: Path, _tb: TaskToolbox) -> dict[str, Any]:
        (root / "solution.py").write_text(spec.buggy_code, encoding="utf-8")
        (root / "test_suite.py").write_text(spec.test_code, encoding="utf-8")
        return {"spec": spec}

    def _reference(_root: Path, _state: dict[str, Any], tb: TaskToolbox) -> str:
        tb.list_files(".")
        _ = tb.read_text("solution.py")
        _ = tb.read_text("test_suite.py")
        tb.write_text("solution.py", spec.fixed_code)
        check = tb.run_python_check("test_suite.py")
        return f"patched {spec.id}: exit={check['exit_code']}"

    def _grade(root: Path, _state: dict[str, Any], tb: TaskToolbox, _text: str) -> Verdict:
        # Re-grade only the submitted solution against the original tests, without
        # any cached bytecode, helper modules or replacement tests from the trial.
        try:
            solution = root / "solution.py"
            if not solution.resolve().is_relative_to(root.resolve()):
                return Verdict(passed=False, score=0.0, reason="invalid solution path")
            source = solution.read_text(encoding="utf-8")
            if source == spec.buggy_code:
                return Verdict(passed=False, score=0.0, reason="solution untouched")
            with tempfile.TemporaryDirectory(prefix="echo-grade-") as td:
                clean = Path(td)
                (clean / "solution.py").write_text(source, encoding="utf-8")
                (clean / "test_suite.py").write_text(spec.test_code, encoding="utf-8")
                result = TaskToolbox(clean, live=tb.live).run_python_check()
        except (OSError, UnicodeError, SandboxViolation, subprocess.TimeoutExpired) as exc:
            return Verdict(passed=False, score=0.0, reason=f"verification failed: {exc}")
        passed = result["exit_code"] == 0 and "OK" in result["stdout"].splitlines()
        reason = (
            "tests passed"
            if passed
            else f"rc={result['exit_code']} err={result['stderr'].strip()[:120]}"
        )
        return Verdict(passed=passed, score=1.0 if passed else 0.0, reason=reason)

    return MultiStepTask(
        id=spec.id,
        category="code_fix",
        title=spec.title,
        prompt=spec.prompt,
        difficulty=spec.difficulty,  # type: ignore[arg-type]
        expected_tools=("list_files", "read_text", "write_text", "run_python_check"),
        setup_fn=_setup,
        reference_fn=_reference,
        grade_fn=_grade,
    )


CODE_FIX_TASKS: tuple[MultiStepTask, ...] = tuple(_make_code_fix_task(s) for s in _SPECS)
