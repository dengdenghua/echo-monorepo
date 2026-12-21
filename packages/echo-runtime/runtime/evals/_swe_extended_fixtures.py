"""Extended 12-repo multi-file SWE fixtures for real-git & Pareto evaluation."""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True, slots=True)
class ExtendedSweFixture:
    name: str
    category: str
    prompt: str
    initial_files: dict[str, str]
    solution_patch: str
    baseline_passes: bool = False


def _patch(*chunks: str) -> str:
    return "\n".join(["*** Begin Patch", *chunks, "*** End Patch"])


EXTENDED_SWE_FIXTURES: tuple[ExtendedSweFixture, ...] = (
    ExtendedSweFixture(
        name="sqlite_tx_rollback_fix",
        category="data_sql",
        prompt="Fix SQL parameterization and transaction rollback on partial batch failures in store/repo.py.",
        initial_files={
            "store/__init__.py": "",
            "store/db.py": (
                "import sqlite3\n\n"
                "def open_db() -> sqlite3.Connection:\n"
                "    conn = sqlite3.connect(':memory:')\n"
                "    conn.execute('CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL)')\n"
                "    conn.commit()\n"
                "    return conn\n"
            ),
            "store/repo.py": (
                "import sqlite3\n\n"
                "class ItemRepo:\n"
                "    def __init__(self, conn: sqlite3.Connection) -> None:\n"
                "        self.conn = conn\n\n"
                "    def insert_batch(self, rows: list[tuple[int, str]]) -> None:\n"
                "        for item_id, name in rows:\n"
                "            # BUG: f-string breaks quotes & partial writes stay committed\n"
                "            self.conn.execute(f\"INSERT INTO items VALUES ({item_id}, '{name}')\")\n"
                "            self.conn.commit()\n\n"
                "    def list_names(self) -> list[str]:\n"
                "        return [r[0] for r in self.conn.execute('SELECT name FROM items ORDER BY id')]\n"
            ),
            "tests/test_repo.py": (
                "import pytest\n"
                "from store.db import open_db\n"
                "from store.repo import ItemRepo\n\n"
                "def test_atomic_batch_and_quotes():\n"
                "    repo = ItemRepo(open_db())\n"
                '    repo.insert_batch([(1, "O\'Reilly")])\n'
                '    assert repo.list_names() == ["O\'Reilly"]\n'
                "    with pytest.raises(Exception):\n"
                "        repo.insert_batch([(2, 'ok'), (3, \"O'Reilly\")])\n"
                '    assert repo.list_names() == ["O\'Reilly"]\n'
            ),
        },
        solution_patch=_patch(
            "*** Update File: store/repo.py",
            "@@",
            "     def insert_batch(self, rows: list[tuple[int, str]]) -> None:",
            "-        for item_id, name in rows:",
            "-            # BUG: f-string breaks quotes & partial writes stay committed",
            "-            self.conn.execute(f\"INSERT INTO items VALUES ({item_id}, '{name}')\")",
            "-            self.conn.commit()",
            "+        try:",
            "+            for item_id, name in rows:",
            "+                self.conn.execute('INSERT INTO items (id, name) VALUES (?, ?)', (item_id, name))",
            "+            self.conn.commit()",
            "+        except Exception:",
            "+            self.conn.rollback()",
            "+            raise",
        ),
    ),
    ExtendedSweFixture(
        name="async_retry_backoff_fix",
        category="concurrency",
        prompt="Fix retry count off-by-one and exception preservation in jobs/runner.py.",
        initial_files={
            "jobs/__init__.py": "",
            "jobs/policy.py": (
                "def compute_delay(attempt: int, base: float = 0.01) -> float:\n"
                "    return base * (2 ** max(0, attempt))\n"
            ),
            "jobs/runner.py": (
                "import asyncio\n"
                "from collections.abc import Awaitable, Callable\n"
                "from jobs.policy import compute_delay\n\n"
                "async def run_with_retries(fn: Callable[[], Awaitable[str]], max_retries: int) -> str:\n"
                "    # BUG: off-by-one gives max_retries instead of max_retries + 1 attempts\n"
                "    for attempt in range(max_retries):\n"
                "        try:\n"
                "            return await fn()\n"
                "        except asyncio.CancelledError:\n"
                "            raise\n"
                "        except RuntimeError:\n"
                "            await asyncio.sleep(compute_delay(attempt, base=0.0))\n"
                "    raise RuntimeError('exhausted')\n"
            ),
            "tests/test_runner.py": (
                "import asyncio\n"
                "from jobs.runner import run_with_retries\n\n"
                "def test_exact_retry_attempts_and_last_error():\n"
                "    calls = {'n': 0}\n"
                "    async def flaky() -> str:\n"
                "        calls['n'] += 1\n"
                "        if calls['n'] < 3:\n"
                "            raise RuntimeError(f'boom-{calls[\"n\"]}')\n"
                "        return 'ok'\n"
                "    assert asyncio.run(run_with_retries(flaky, max_retries=2)) == 'ok'\n"
                "    assert calls['n'] == 3\n"
            ),
        },
        solution_patch=_patch(
            "*** Update File: jobs/runner.py",
            "@@",
            " async def run_with_retries(fn: Callable[[], Awaitable[str]], max_retries: int) -> str:",
            "-    # BUG: off-by-one gives max_retries instead of max_retries + 1 attempts",
            "-    for attempt in range(max_retries):",
            "+    last_exc: RuntimeError | None = None",
            "+    for attempt in range(max_retries + 1):",
            "         try:",
            "             return await fn()",
            "         except asyncio.CancelledError:",
            "             raise",
            "-        except RuntimeError:",
            "-            await asyncio.sleep(compute_delay(attempt, base=0.0))",
            "-    raise RuntimeError('exhausted')",
            "+        except RuntimeError as exc:",
            "+            last_exc = exc",
            "+            if attempt < max_retries:",
            "+                await asyncio.sleep(compute_delay(attempt, base=0.0))",
            "+    assert last_exc is not None",
            "+    raise last_exc",
        ),
    ),
    ExtendedSweFixture(
        name="dag_cycle_topo_sort",
        category="refactor",
        prompt="Add deterministic lexicographical ordering and CycleError detection in graph/topo.py.",
        initial_files={
            "graph/__init__.py": "",
            "graph/errors.py": "class CycleError(ValueError):\n    pass\n",
            "graph/topo.py": (
                "from graph.errors import CycleError\n\n"
                "def topo_sort(deps: dict[str, list[str]]) -> list[str]:\n"
                "    # BUG: non-deterministic set pop and ignores cycles\n"
                "    seen: list[str] = []\n"
                "    for node in deps:\n"
                "        if node not in seen:\n"
                "            seen.append(node)\n"
                "    if False:\n"
                "        raise CycleError('cycle')\n"
                "    return seen\n"
            ),
            "tests/test_topo.py": (
                "import pytest\n"
                "from graph.errors import CycleError\n"
                "from graph.topo import topo_sort\n\n"
                "def test_deterministic_order_and_cycle():\n"
                "    order = topo_sort({'b': ['a'], 'c': ['a'], 'a': []})\n"
                "    assert order == ['a', 'b', 'c']\n"
                "    with pytest.raises(CycleError):\n"
                "        topo_sort({'a': ['b'], 'b': ['a']})\n"
            ),
        },
        solution_patch=_patch(
            "*** Update File: graph/topo.py",
            "@@",
            "+import heapq\n from graph.errors import CycleError",
            "@@",
            " def topo_sort(deps: dict[str, list[str]]) -> list[str]:",
            "-    # BUG: non-deterministic set pop and ignores cycles",
            "-    seen: list[str] = []",
            "-    for node in deps:",
            "-        if node not in seen:",
            "-            seen.append(node)",
            "-    if False:",
            "-        raise CycleError('cycle')",
            "-    return seen",
            "+    nodes = set(deps.keys())",
            "+    for parents in deps.values():",
            "+        nodes.update(parents)",
            "+    indegree = {n: 0 for n in nodes}",
            "+    children: dict[str, list[str]] = {n: [] for n in nodes}",
            "+    for node, parents in deps.items():",
            "+        for parent in parents:",
            "+            children[parent].append(node)",
            "+            indegree[node] += 1",
            "+    heap = [n for n, deg in indegree.items() if deg == 0]",
            "+    heapq.heapify(heap)",
            "+    order: list[str] = []",
            "+    while heap:",
            "+        cur = heapq.heappop(heap)",
            "+        order.append(cur)",
            "+        for nxt in children[cur]:",
            "+            indegree[nxt] -= 1",
            "+            if indegree[nxt] == 0:",
            "+                heapq.heappush(heap, nxt)",
            "+    if len(order) != len(nodes):",
            "+        raise CycleError('cycle detected in DAG')",
            "+    return order",
        ),
    ),
    ExtendedSweFixture(
        name="http_middleware_order_fix",
        category="bugfix",
        prompt="Fix middleware onion wrapping order and path unquoting in web/router.py.",
        initial_files={
            "web/__init__.py": "",
            "web/request.py": (
                "from dataclasses import dataclass\n\n"
                "@dataclass\n"
                "class Request:\n"
                "    path: str\n"
                "    trace: list[str]\n"
            ),
            "web/router.py": (
                "from urllib.parse import unquote\n"
                "from web.request import Request\n\n"
                "def dispatch(req: Request, middlewares: list, handler) -> str:\n"
                "    # BUG: wraps in reverse causing inside-out middleware execution + forgets unquote\n"
                "    chain = handler\n"
                "    for mw in middlewares:\n"
                "        prev = chain\n"
                "        chain = lambda r, m=mw, nxt=prev: m(r, nxt)\n"
                "    _ = unquote\n"
                "    return chain(req)\n"
            ),
            "tests/test_router.py": (
                "from web.request import Request\n"
                "from web.router import dispatch\n\n"
                "def test_onion_order_and_unquote():\n"
                "    def mw1(r, nxt):\n"
                "        r.trace.append('mw1-in')\n"
                "        out = nxt(r)\n"
                "        r.trace.append('mw1-out')\n"
                "        return out\n"
                "    def mw2(r, nxt):\n"
                "        r.trace.append('mw2-in')\n"
                "        return nxt(r)\n"
                "    req = Request(path='/hello%20world', trace=[])\n"
                "    res = dispatch(req, [mw1, mw2], lambda r: r.path)\n"
                "    assert res == '/hello world'\n"
                "    assert req.trace == ['mw1-in', 'mw2-in', 'mw1-out']\n"
            ),
        },
        solution_patch=_patch(
            "*** Update File: web/router.py",
            "@@",
            " def dispatch(req: Request, middlewares: list, handler) -> str:",
            "-    # BUG: wraps in reverse causing inside-out middleware execution + forgets unquote",
            "+    req.path = unquote(req.path)",
            "     chain = handler",
            "-    for mw in middlewares:",
            "+    for mw in reversed(middlewares):",
            "         prev = chain",
            "         chain = lambda r, m=mw, nxt=prev: m(r, nxt)",
            "-    _ = unquote",
            "     return chain(req)",
        ),
    ),
    ExtendedSweFixture(
        name="csv_etl_malformed_recovery",
        category="parser_cli",
        prompt="Handle UTF-8 BOM and dead-letter malformed CSV rows in etl/loader.py.",
        initial_files={
            "etl/__init__.py": "",
            "etl/schema.py": (
                "def parse_row(row: dict[str, str]) -> dict[str, object]:\n"
                "    return {'id': int(row['id']), 'score': float(row['score'])}\n"
            ),
            "etl/loader.py": (
                "import csv\n"
                "import io\n"
                "from etl.schema import parse_row\n\n"
                "def load_csv(raw: str) -> tuple[list[dict[str, object]], list[dict[str, str]]]:\n"
                "    # BUG: BOM stays in first header and ValueError aborts entire batch\n"
                "    reader = csv.DictReader(io.StringIO(raw))\n"
                "    good = [parse_row(r) for r in reader]\n"
                "    return good, []\n"
            ),
            "tests/test_loader.py": (
                "from etl.loader import load_csv\n\n"
                "def test_bom_and_dead_letter():\n"
                "    raw = '\\ufeffid,score\\n1,9.5\\nbad,notnum\\n2,8.0\\n'\n"
                "    good, errors = load_csv(raw)\n"
                "    assert good == [{'id': 1, 'score': 9.5}, {'id': 2, 'score': 8.0}]\n"
                "    assert len(errors) == 1\n"
                "    assert errors[0]['id'] == 'bad'\n"
            ),
        },
        solution_patch=_patch(
            "*** Update File: etl/loader.py",
            "@@",
            " def load_csv(raw: str) -> tuple[list[dict[str, object]], list[dict[str, str]]]:",
            "-    # BUG: BOM stays in first header and ValueError aborts entire batch",
            "-    reader = csv.DictReader(io.StringIO(raw))",
            "-    good = [parse_row(r) for r in reader]",
            "-    return good, []",
            "+    cleaned = raw.lstrip('\\ufeff')",
            "+    reader = csv.DictReader(io.StringIO(cleaned))",
            "+    good: list[dict[str, object]] = []",
            "+    errors: list[dict[str, str]] = []",
            "+    for row in reader:",
            "+        try:",
            "+            good.append(parse_row(row))",
            "+        except (KeyError, TypeError, ValueError):",
            "+            errors.append(dict(row))",
            "+    return good, errors",
        ),
    ),
    ExtendedSweFixture(
        name="semver_range_resolver",
        category="bugfix",
        prompt="Fix SemVer caret upper-bound when major == 0 and prerelease ordering in pkg/semver.py.",
        initial_files={
            "pkg/__init__.py": "",
            "pkg/parse.py": (
                "def parse_ver(text: str) -> tuple[int, int, int, str]:\n"
                "    core, _, pre = text.lstrip('v').partition('-')\n"
                "    maj, min_, pat = (int(p) for p in core.split('.'))\n"
                "    return (maj, min_, pat, pre)\n"
            ),
            "pkg/semver.py": (
                "from pkg.parse import parse_ver\n\n"
                "def _key(v: tuple[int, int, int, str]) -> tuple[int, int, int, int, str]:\n"
                "    # BUG: empty pre sorts BEFORE prerelease string\n"
                "    return (v[0], v[1], v[2], 0, v[3])\n\n"
                "def satisfies_caret(ver_s: str, spec_s: str) -> bool:\n"
                "    ver = parse_ver(ver_s)\n"
                "    spec = parse_ver(spec_s.lstrip('^'))\n"
                "    upper = (spec[0] + 1, 0, 0, '')\n"
                "    return _key(spec) <= _key(ver) < _key(upper)\n"
            ),
            "tests/test_semver.py": (
                "from pkg.semver import satisfies_caret\n\n"
                "def test_caret_zero_major_and_prerelease():\n"
                "    assert satisfies_caret('0.2.5', '^0.2.3') is True\n"
                "    assert satisfies_caret('0.3.0', '^0.2.3') is False\n"
                "    assert satisfies_caret('1.0.0-alpha', '^1.0.0') is False\n"
                "    assert satisfies_caret('1.2.0', '^1.0.0-alpha') is True\n"
            ),
        },
        solution_patch=_patch(
            "*** Update File: pkg/semver.py",
            "@@",
            " def _key(v: tuple[int, int, int, str]) -> tuple[int, int, int, int, str]:",
            "-    # BUG: empty pre sorts BEFORE prerelease string",
            "-    return (v[0], v[1], v[2], 0, v[3])",
            "+    is_release = 1 if v[3] == '' else 0",
            "+    return (v[0], v[1], v[2], is_release, v[3])",
            " ",
            " def satisfies_caret(ver_s: str, spec_s: str) -> bool:",
            "     ver = parse_ver(ver_s)",
            "     spec = parse_ver(spec_s.lstrip('^'))",
            "-    upper = (spec[0] + 1, 0, 0, '')",
            "-    return _key(spec) <= _key(ver) < _key(upper)",
            "+    if spec[0] > 0:",
            "+        upper = (spec[0] + 1, 0, 0, '')",
            "+    elif spec[1] > 0:",
            "+        upper = (0, spec[1] + 1, 0, '')",
            "+    else:",
            "+        upper = (0, 0, spec[2] + 1, '')",
            "+    return _key(spec) <= _key(ver) < (upper[0], upper[1], upper[2], 0, '')",
        ),
    ),
    ExtendedSweFixture(
        name="fs_symlink_escape_guard",
        category="security_fs",
        prompt="Reject workspace path traversal escapes and coalesce duplicate debounced events in fs/guard.py.",
        initial_files={
            "fs/__init__.py": "",
            "fs/events.py": (
                "def coalesce_paths(paths: list[str]) -> list[str]:\n"
                "    # BUG: does not deduplicate consecutive repeats\n"
                "    return list(paths)\n"
            ),
            "fs/guard.py": (
                "from pathlib import Path\n\n"
                "def resolve_safe_path(root: Path, rel: str) -> Path:\n"
                "    # BUG: abspath/join allows '..' escape without boundary check\n"
                "    return root / rel\n"
            ),
            "tests/test_guard.py": (
                "import pytest\n"
                "from pathlib import Path\n"
                "from fs.events import coalesce_paths\n"
                "from fs.guard import resolve_safe_path\n\n"
                "def test_path_escape_blocked_and_coalesce(tmp_path: Path):\n"
                "    assert resolve_safe_path(tmp_path, 'src/a.py') == (tmp_path / 'src' / 'a.py').resolve()\n"
                "    with pytest.raises(ValueError):\n"
                "        resolve_safe_path(tmp_path, '../secret.txt')\n"
                "    assert coalesce_paths(['a.py', 'a.py', 'b.py', 'a.py']) == ['a.py', 'b.py']\n"
            ),
        },
        solution_patch=_patch(
            "*** Update File: fs/events.py",
            "@@",
            " def coalesce_paths(paths: list[str]) -> list[str]:",
            "-    # BUG: does not deduplicate consecutive repeats",
            "-    return list(paths)",
            "+    out: list[str] = []",
            "+    for p in paths:",
            "+        if p not in out:",
            "+            out.append(p)",
            "+    return out",
            "*** Update File: fs/guard.py",
            "@@",
            " def resolve_safe_path(root: Path, rel: str) -> Path:",
            "-    # BUG: abspath/join allows '..' escape without boundary check",
            "-    return root / rel",
            "+    base = root.resolve()",
            "+    target = (base / rel).resolve()",
            "+    try:",
            "+        target.relative_to(base)",
            "+    except ValueError as exc:",
            "+        raise ValueError(f'path escapes root: {rel}') from exc",
            "+    return target",
        ),
    ),
    ExtendedSweFixture(
        name="template_xss_autoescape",
        category="security_fs",
        prompt="Enable HTML auto-escaping by default while honoring SafeHtml values in tmpl/render.py.",
        initial_files={
            "tmpl/__init__.py": "",
            "tmpl/safe.py": ("class SafeHtml(str):\n    pass\n"),
            "tmpl/render.py": (
                "import html\n"
                "import re\n"
                "from tmpl.safe import SafeHtml\n\n"
                "_TOKEN = re.compile(r'\\{\\{\\s*(\\w+)\\s*\\}\\}')\n\n"
                "def render_template(tpl: str, ctx: dict[str, object]) -> str:\n"
                "    # BUG: skips html.escape on untrusted values\n"
                "    _ = (html, SafeHtml)\n"
                "    return _TOKEN.sub(lambda m: str(ctx.get(m.group(1), '')), tpl)\n"
            ),
            "tests/test_render.py": (
                "from tmpl.render import render_template\n"
                "from tmpl.safe import SafeHtml\n\n"
                "def test_autoescape_and_safe_wrapper():\n"
                "    out = render_template('<p>{{ name }}</p>{{ badge }}', {'name': '<script>', 'badge': SafeHtml('<b>ok</b>')})\n"
                "    assert out == '<p>&lt;script&gt;</p><b>ok</b>'\n"
            ),
        },
        solution_patch=_patch(
            "*** Update File: tmpl/render.py",
            "@@",
            " def render_template(tpl: str, ctx: dict[str, object]) -> str:",
            "-    # BUG: skips html.escape on untrusted values",
            "-    _ = (html, SafeHtml)",
            "-    return _TOKEN.sub(lambda m: str(ctx.get(m.group(1), '')), tpl)",
            "+    def _sub(match: re.Match[str]) -> str:",
            "+        val = ctx.get(match.group(1), '')",
            "+        if isinstance(val, SafeHtml):",
            "+            return str(val)",
            "+        return html.escape(str(val), quote=True)",
            "+    return _TOKEN.sub(_sub, tpl)",
        ),
    ),
    ExtendedSweFixture(
        name="lease_fencing_token_fix",
        category="concurrency",
        prompt="Reject stale fencing tokens and verify lease expiry checks in leasing/lease.py.",
        initial_files={
            "leasing/__init__.py": "",
            "leasing/store.py": (
                "class KVStore:\n"
                "    def __init__(self) -> None:\n"
                "        self.data: dict[str, str] = {}\n"
                "        self.highest_token = 0\n"
            ),
            "leasing/lease.py": (
                "from leasing.store import KVStore\n\n"
                "class LeaseManager:\n"
                "    def __init__(self, store: KVStore) -> None:\n"
                "        self.store = store\n"
                "        self.next_token = 0\n"
                "        self.expiry = -1.0\n\n"
                "    def acquire(self, now: float, ttl: float) -> int:\n"
                "        if now <= self.expiry:\n"
                "            return 0\n"
                "        self.next_token += 1\n"
                "        self.expiry = now + ttl\n"
                "        return self.next_token\n\n"
                "    def fenced_write(self, token: int, key: str, value: str) -> bool:\n"
                "        # BUG: ignores stale fencing token\n"
                "        self.store.data[key] = value\n"
                "        return True\n"
            ),
            "tests/test_lease.py": (
                "from leasing.lease import LeaseManager\n"
                "from leasing.store import KVStore\n\n"
                "def test_stale_fencing_token_rejected():\n"
                "    st = KVStore()\n"
                "    mgr = LeaseManager(st)\n"
                "    t1 = mgr.acquire(now=1.0, ttl=5.0)\n"
                "    t2 = mgr.acquire(now=7.0, ttl=5.0)\n"
                "    assert t2 > t1\n"
                "    assert mgr.fenced_write(t2, 'k', 'new') is True\n"
                "    assert mgr.fenced_write(t1, 'k', 'stale') is False\n"
                "    assert st.data['k'] == 'new'\n"
            ),
        },
        solution_patch=_patch(
            "*** Update File: leasing/lease.py",
            "@@",
            "     def fenced_write(self, token: int, key: str, value: str) -> bool:",
            "-        # BUG: ignores stale fencing token",
            "+        if token < self.store.highest_token or token <= 0:",
            "+            return False",
            "+        self.store.highest_token = token",
            "         self.store.data[key] = value",
            "         return True",
        ),
    ),
    ExtendedSweFixture(
        name="cli_atomic_config_write",
        category="parser_cli",
        prompt="Preserve sibling keys and perform atomic temp-file replace in cfg/editor.py.",
        initial_files={
            "cfg/__init__.py": "",
            "cfg/io.py": (
                "import json\n"
                "from pathlib import Path\n\n"
                "def read_json(path: Path) -> dict:\n"
                "    return json.loads(path.read_text(encoding='utf-8')) if path.exists() else {}\n"
            ),
            "cfg/editor.py": (
                "import json\n"
                "from pathlib import Path\n"
                "from cfg.io import read_json\n\n"
                "def set_key(path: Path, key: str, value: object) -> int:\n"
                "    # BUG: overwrites existing keys and ignores read_json\n"
                "    _ = read_json\n"
                "    path.write_text(json.dumps({key: value}), encoding='utf-8')\n"
                "    return 0\n"
            ),
            "tests/test_editor.py": (
                "from pathlib import Path\n"
                "from cfg.editor import set_key\n"
                "from cfg.io import read_json\n\n"
                "def test_preserves_keys_atomically(tmp_path: Path):\n"
                "    p = tmp_path / 'config.json'\n"
                "    set_key(p, 'a', 1)\n"
                "    set_key(p, 'b', 2)\n"
                "    assert read_json(p) == {'a': 1, 'b': 2}\n"
            ),
        },
        solution_patch=_patch(
            "*** Update File: cfg/editor.py",
            "@@",
            "+import os\n def set_key(path: Path, key: str, value: object) -> int:",
            "-    # BUG: overwrites existing keys and ignores read_json",
            "-    _ = read_json",
            "-    path.write_text(json.dumps({key: value}), encoding='utf-8')",
            "+    data = read_json(path)",
            "+    data[key] = value",
            "+    tmp = path.with_suffix(path.suffix + '.tmp')",
            "+    tmp.write_text(json.dumps(data, indent=2), encoding='utf-8')",
            "+    os.replace(tmp, path)",
            "     return 0",
        ),
    ),
    ExtendedSweFixture(
        name="event_bus_unsubscribe_safe",
        category="concurrency",
        prompt="Iterate over listener snapshot so unsubscribing mid-emit skips no handlers in bus/emitter.py.",
        initial_files={
            "bus/__init__.py": "",
            "bus/types.py": "from dataclasses import dataclass\n\n@dataclass\nclass Event:\n    topic: str\n    payload: object\n",
            "bus/emitter.py": (
                "from collections.abc import Callable\n"
                "from bus.types import Event\n\n"
                "class EventBus:\n"
                "    def __init__(self) -> None:\n"
                "        self._subs: dict[str, list[Callable[[Event], None]]] = {}\n\n"
                "    def on(self, topic: str, fn: Callable[[Event], None]) -> Callable[[], None]:\n"
                "        lst = self._subs.setdefault(topic, [])\n"
                "        lst.append(fn)\n"
                "        return lambda: lst.remove(fn) if fn in lst else None\n\n"
                "    def emit(self, topic: str, payload: object) -> None:\n"
                "        ev = Event(topic=topic, payload=payload)\n"
                "        # BUG: mutating list in place skips the next subscriber\n"
                "        for fn in self._subs.get(topic, []):\n"
                "            fn(ev)\n"
            ),
            "tests/test_emitter.py": (
                "from bus.emitter import EventBus\n\n"
                "def test_unsubscribe_during_emit_skips_nobody():\n"
                "    bus = EventBus()\n"
                "    seen = []\n"
                "    unsub1 = None\n"
                "    def h1(ev):\n"
                "        seen.append(('h1', ev.payload))\n"
                "        if unsub1:\n"
                "            unsub1()\n"
                "    unsub1 = bus.on('ping', h1)\n"
                "    bus.on('ping', lambda ev: seen.append(('h2', ev.payload)))\n"
                "    bus.emit('ping', 42)\n"
                "    assert seen == [('h1', 42), ('h2', 42)]\n"
            ),
        },
        solution_patch=_patch(
            "*** Update File: bus/emitter.py",
            "@@",
            "     def emit(self, topic: str, payload: object) -> None:",
            "         ev = Event(topic=topic, payload=payload)",
            "-        # BUG: mutating list in place skips the next subscriber",
            "-        for fn in self._subs.get(topic, []):",
            "+        for fn in list(self._subs.get(topic, ())):",
            "             fn(ev)",
        ),
    ),
    ExtendedSweFixture(
        name="markdown_fence_table_parser",
        category="parser_cli",
        prompt="Ignore markdown table lines inside fenced code blocks in md/parser.py.",
        initial_files={
            "md/__init__.py": "",
            "md/row.py": (
                "def split_cells(line: str) -> list[str]:\n"
                "    return [c.strip() for c in line.strip().strip('|').split('|')]\n"
            ),
            "md/parser.py": (
                "from md.row import split_cells\n\n"
                "def extract_table_rows(doc: str) -> list[list[str]]:\n"
                "    # BUG: extracts pipe lines inside ``` fenced blocks\n"
                "    rows: list[list[str]] = []\n"
                "    for line in doc.splitlines():\n"
                "        if line.strip().startswith('|') and '---' not in line:\n"
                "            rows.append(split_cells(line))\n"
                "    return rows\n"
            ),
            "tests/test_parser.py": (
                "from md.parser import extract_table_rows\n\n"
                "def test_ignores_fenced_code_pipes():\n"
                "    doc = '| a | b |\\n| --- | --- |\\n```txt\\n| fake | row |\\n```\\n| 1 | 2 |\\n'\n"
                "    assert extract_table_rows(doc) == [['a', 'b'], ['1', '2']]\n"
            ),
        },
        solution_patch=_patch(
            "*** Update File: md/parser.py",
            "@@",
            " def extract_table_rows(doc: str) -> list[list[str]]:",
            "-    # BUG: extracts pipe lines inside ``` fenced blocks",
            "     rows: list[list[str]] = []",
            "+    in_fence = False",
            "     for line in doc.splitlines():",
            "+        stripped = line.strip()",
            "+        if stripped.startswith('```'):",
            "+            in_fence = not in_fence",
            "+            continue",
            "+        if in_fence:",
            "+            continue",
            "         if line.strip().startswith('|') and '---' not in line:",
            "             rows.append(split_cells(line))",
            "     return rows",
        ),
    ),
)

__all__ = ["EXTENDED_SWE_FIXTURES", "ExtendedSweFixture"]
