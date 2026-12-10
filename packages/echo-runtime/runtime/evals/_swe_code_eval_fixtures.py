"""Deterministic multi-file repositories for SWE-style evaluation fixtures."""

from __future__ import annotations

from pathlib import Path


def write_tree(root: Path, files: dict[str, str]) -> None:
    for rel, content in files.items():
        target = root / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content, encoding="utf-8")


# ── Fixture 1: cross_file_signature_refactor ──────────────────────────────
FIXTURE_1_INITIAL: dict[str, str] = {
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

FIXTURE_1_TARGET_TEST: str = (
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
FIXTURE_2_INITIAL: dict[str, str] = {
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
FIXTURE_3_INITIAL: dict[str, str] = {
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
