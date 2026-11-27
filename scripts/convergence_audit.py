"""Convergence auditor and boundary CI gate for Echo Monorepo.

Supports two modes:
1. --audit-sources <echo_ai> <echo_os> [--md <path>] [--json <path>]
   Compares tracked files across the legacy dual repositories, classifies every
   runtime/ AST divergence, identifies redundant all_skills duplicates, and probes
   the appliance/agent_api compatibility contract.
2. --verify-monorepo
   Enforces hard Monorepo convergence invariants inside E:/AGENT/echo-monorepo:
   - Single runtime/ source tree under packages/echo-runtime/runtime
   - 51/51 appliance/agent_api/contract.py symbols compatible against it
   - 0 direct `runtime` imports in packages/echo-appliance/appliance outside agent_api/
   - 0 duplicated shared frontend core/ or components/workspace/ subtrees inside apps/
"""

from __future__ import annotations

import argparse
import ast
import importlib
import json
import re
import subprocess
import sys
from collections import Counter
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

MONOREPO_ROOT = Path(__file__).resolve().parent.parent
CUTOFF_DAYS_BOTH = 14 * 86400


def _git_ls_blobs(repo: Path, prefix: str | None = None) -> dict[str, str]:
    cmd = ["git", "-C", str(repo), "ls-files", "-s"]
    if prefix:
        cmd.extend(["--", prefix])
    out = subprocess.check_output(cmd, text=True, encoding="utf-8")
    blobs: dict[str, str] = {}
    for line in out.splitlines():
        parts = line.split("\t", 1)
        if len(parts) == 2:
            blobs[parts[1]] = parts[0].split()[1]
    return blobs


def _git_last_commit_timestamps(repo: Path, prefix: str) -> dict[str, int]:
    out = subprocess.check_output(
        ["git", "-C", str(repo), "log", "--format=COMMIT %ct", "--name-only", "--", prefix],
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    dates: dict[str, int] = {}
    cur_ts = 0
    for line in out.splitlines():
        if line.startswith("COMMIT "):
            cur_ts = int(line.split()[1])
        elif line and line not in dates:
            dates[line] = cur_ts
    return dates


def _probe_contract(contract_file: Path, runtime_pkg_root: Path) -> dict[str, Any]:
    src = contract_file.read_text(encoding="utf-8")
    ns: dict[str, Any] = {}
    exec(compile(src, str(contract_file), "exec"), ns)
    domains = ns["_DOMAINS"]

    saved_sys_path = list(sys.path)
    saved_runtime_mods = {
        k: sys.modules.pop(k)
        for k in list(sys.modules)
        if k == "runtime" or k.startswith("runtime.")
    }
    try:
        sys.path.insert(0, str(runtime_pkg_root))
        expected_root = str((runtime_pkg_root / "runtime").resolve()).lower()
        total = 0
        ok = 0
        gaps: list[dict[str, str]] = []
        for domain, syms in domains.items():
            for s in syms:
                total += 1
                try:
                    mod = importlib.import_module(s.module)
                    mod_file = getattr(mod, "__file__", "") or ""
                    resolved = str(Path(mod_file).resolve()).lower() if mod_file else ""
                    if not resolved.startswith(expected_root):
                        gaps.append(
                            {
                                "domain": domain,
                                "label": s.label,
                                "module": s.module,
                                "name": s.name,
                                "reason": f"wrong_origin:{mod_file}",
                            }
                        )
                        continue
                    obj = getattr(mod, s.name)
                    missing_members = [m for m in s.members if not hasattr(obj, m)]
                    if missing_members:
                        gaps.append(
                            {
                                "domain": domain,
                                "label": s.label,
                                "module": s.module,
                                "name": s.name,
                                "reason": f"missing_members:{missing_members}",
                            }
                        )
                    else:
                        ok += 1
                except Exception as exc:
                    gaps.append(
                        {
                            "domain": domain,
                            "label": s.label,
                            "module": s.module,
                            "name": s.name,
                            "reason": f"{type(exc).__name__}: {exc}",
                        }
                    )
        return {"total": total, "ok": ok, "gaps": gaps}
    finally:
        for k in list(sys.modules):
            if k == "runtime" or k.startswith("runtime."):
                sys.modules.pop(k, None)
        sys.modules.update(saved_runtime_mods)
        sys.path[:] = saved_sys_path


def _top_counts(paths: list[str], depth: int = 3, limit: int = 15) -> list[tuple[str, int]]:
    counter = Counter("/".join(p.split("/")[:depth]) for p in paths)
    return counter.most_common(limit)


def audit_sources(
    ai_repo: Path, os_repo: Path, md_out: Path | None, json_out: Path | None
) -> int:
    ai_all = _git_ls_blobs(ai_repo)
    os_all = _git_ls_blobs(os_repo)

    common_all = set(ai_all) & set(os_all)
    same_all = {p for p in common_all if ai_all[p] == os_all[p]}
    diff_all = common_all - same_all

    os_dates = _git_last_commit_timestamps(os_repo, "runtime/")
    ai_dates = _git_last_commit_timestamps(ai_repo, "runtime/")

    common_rt = sorted(p for p in common_all if p.startswith("runtime/"))
    os_only_rt = sorted(p for p in (set(os_all) - set(ai_all)) if p.startswith("runtime/"))
    ai_only_rt = sorted(p for p in (set(ai_all) - set(os_all)) if p.startswith("runtime/"))

    rt_identical: list[str] = []
    rt_format_only: list[str] = []
    rt_non_py_diff: list[str] = []
    rt_ai_newer: list[str] = []
    rt_os_newer: list[str] = []
    rt_both_recent: list[str] = []

    for p in common_rt:
        if os_all[p] == ai_all[p]:
            rt_identical.append(p)
            continue
        if not p.endswith(".py"):
            rt_non_py_diff.append(p)
            continue
        b1 = (os_repo / p).read_bytes()
        b2 = (ai_repo / p).read_bytes()
        try:
            if ast.dump(ast.parse(b1.decode("utf-8"))) == ast.dump(ast.parse(b2.decode("utf-8"))):
                rt_format_only.append(p)
                continue
        except Exception:
            pass
        delta = ai_dates.get(p, 0) - os_dates.get(p, 0)
        if abs(delta) <= CUTOFF_DAYS_BOTH:
            rt_both_recent.append(p)
        elif delta > 0:
            rt_ai_newer.append(p)
        else:
            rt_os_newer.append(p)

    os_only_skills = [p for p in os_only_rt if p.startswith("runtime/execution/all_skills/")]
    os_only_core = [p for p in os_only_rt if not p.startswith("runtime/execution/all_skills/")]

    fe_ai = {p for p in ai_all if p.startswith("frontend/src/")}
    fe_os = {p for p in os_all if p.startswith("frontend/src/")}
    fe_common = fe_ai & fe_os
    fe_same = {p for p in fe_common if ai_all[p] == os_all[p]}
    fe_diff = fe_common - fe_same

    tests_common = {p for p in common_all if p.startswith("tests/")}
    tests_diff = {p for p in diff_all if p.startswith("tests/")}

    contract_probe = _probe_contract(os_repo / "appliance" / "agent_api" / "contract.py", ai_repo)

    summary = {
        "generated_at": datetime.now(UTC).isoformat(),
        "sources": {"echo_ai": str(ai_repo), "echo_os": str(os_repo)},
        "totals": {
            "echo_os_tracked": len(os_all),
            "echo_ai_tracked": len(ai_all),
            "shared_paths": len(common_all),
            "shared_identical": len(same_all),
            "shared_diverged": len(diff_all),
            "echo_os_only": len(os_all) - len(common_all),
            "echo_ai_only": len(ai_all) - len(common_all),
        },
        "runtime": {
            "common": len(common_rt),
            "identical": len(rt_identical),
            "format_only": len(rt_format_only),
            "non_py_diff": len(rt_non_py_diff),
            "ast_ai_newer": len(rt_ai_newer),
            "ast_os_newer": len(rt_os_newer),
            "ast_both_recent": len(rt_both_recent),
            "os_only_total": len(os_only_rt),
            "os_only_all_skills_redundant": len(os_only_skills),
            "os_only_core_additions": len(os_only_core),
            "ai_only_total": len(ai_only_rt),
            "os_only_core_files": os_only_core,
            "os_newer_files": rt_os_newer,
            "both_recent_top_subpkgs": _top_counts(rt_both_recent, 3, 15),
            "ai_newer_top_subpkgs": _top_counts(rt_ai_newer, 3, 15),
        },
        "frontend_src": {
            "echo_os_total": len(fe_os),
            "echo_ai_total": len(fe_ai),
            "common": len(fe_common),
            "identical": len(fe_same),
            "diverged": len(fe_diff),
            "os_only": len(fe_os - fe_ai),
            "ai_only": len(fe_ai - fe_os),
            "top_diverged_buckets": _top_counts(sorted(fe_diff), 4, 20),
        },
        "tests": {
            "common": len(tests_common),
            "diverged": len(tests_diff),
        },
        "legacy_contract_probe_against_echo_ai": contract_probe,
    }

    if json_out:
        json_out.parent.mkdir(parents=True, exist_ok=True)
        json_out.write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")

    if md_out:
        md_out.parent.mkdir(parents=True, exist_ok=True)
        lines = [
            "# Echo AI × Echo OS Monorepo Convergence Audit",
            "",
            f"- Generated at: `{summary['generated_at']}`",
            f"- Source `echo-ai`: `{ai_repo}` ({len(ai_all)} tracked files)",
            f"- Source `echo-os`: `{os_repo}` ({len(os_all)} tracked files)",
            "",
            "## 1. Dual-Repo Baseline Summary",
            "",
            f"- Shared paths: **{len(common_all)}** (`{len(same_all)}` identical, **{len(diff_all)}** diverged)",
            f"- `runtime/`: {len(common_rt)} shared (`{len(rt_identical)}` identical, `{len(rt_format_only)}` format/comment-only, `{len(rt_non_py_diff)}` non-py, **{len(rt_ai_newer)}** ai-newer, **{len(rt_os_newer)}** os-newer, **{len(rt_both_recent)}** both-recent <=14d)",
            f"- `echo-os` only `runtime/`: **{len(os_only_rt)}** (`{len(os_only_skills)}` redundant `all_skills`, **{len(os_only_core)}** core modules migrated into Monorepo `packages/echo-runtime/runtime`)",
            f"- `echo-ai` only `runtime/`: **{len(ai_only_rt)}**",
            f"- `frontend/src/`: {len(fe_common)} shared (`{len(fe_same)}` identical, **{len(fe_diff)}** diverged; `{len(fe_os - fe_ai)}` os-only, `{len(fe_ai - fe_os)}` ai-only)",
            f"- `tests/`: {len(tests_common)} shared (**{len(tests_diff)}** diverged)",
            "",
            "## 2. Pre-Convergence `appliance/agent_api/contract.py` Probe Against `echo-ai/runtime`",
            "",
            f"- Result before convergence: **{contract_probe['ok']} / {contract_probe['total']}** symbols compatible (**{len(contract_probe['gaps'])}** gaps)",
            "",
            "| Domain | Label | Module.Symbol | Gap Reason |",
            "|---|---|---|---|",
        ]
        for g in contract_probe["gaps"]:
            lines.append(
                f"| `{g['domain']}` | `{g['label']}` | `{g['module']}.{g['name']}` | `{g['reason']}` |"
            )
        lines.extend(
            [
                "",
                f"## 3. All {len(os_only_core)} Non-Skill `echo-os`-Only `runtime/` Additions",
                "",
            ]
        )
        for p in os_only_core:
            lines.append(f"- `{p}`")
        lines.extend(["", f"## 4. All {len(rt_os_newer)} `os-newer` Semantic Diffs (>14d)", ""])
        for p in rt_os_newer:
            lines.append(f"- `{p}`")
        lines.extend(["", "## 5. Top `both-recent` Hotspots (Requiring Reconciliation)", ""])
        for pkg, cnt in summary["runtime"]["both_recent_top_subpkgs"]:
            lines.append(f"- `{pkg}`: {cnt} files")
        lines.extend(["", "## 6. Top Frontend Diverged Buckets", ""])
        for pkg, cnt in summary["frontend_src"]["top_diverged_buckets"]:
            lines.append(f"- `{pkg}`: {cnt} diverged files")
        md_out.write_text("\n".join(lines) + "\n", encoding="utf-8")

    print(
        f"Audit complete: shared={len(common_all)} diverged={len(diff_all)} "
        f"| runtime os_core_only={len(os_only_core)} os_newer={len(rt_os_newer)} "
        f"| pre-convergence contract={contract_probe['ok']}/{contract_probe['total']}"
    )
    return 0


def verify_monorepo(root: Path) -> int:
    failures: list[str] = []

    runtime_pkg = root / "packages" / "echo-runtime"
    appliance_pkg = root / "packages" / "echo-appliance"
    web_shared_pkg = root / "packages" / "web-shared"
    os_app = root / "apps" / "echo-os-desktop"
    ai_app = root / "apps" / "echo-ai-web"

    # 1. Single runtime/ tree check
    runtime_dirs = [
        p.relative_to(root).as_posix()
        for p in [
            root / "runtime",
            runtime_pkg / "runtime",
            appliance_pkg / "runtime",
            os_app / "runtime",
            ai_app / "runtime",
        ]
        if p.is_dir()
    ]
    if runtime_dirs != ["packages/echo-runtime/runtime"]:
        failures.append(f"Expected single runtime/ dir at packages/echo-runtime/runtime, found: {runtime_dirs}")

    # 2. Dynamic agent_api contract probe
    contract_file = appliance_pkg / "appliance" / "agent_api" / "contract.py"
    if not contract_file.is_file():
        failures.append(f"Missing contract file: {contract_file}")
    else:
        probe = _probe_contract(contract_file, runtime_pkg)
        print(f"agent_api contract probe: {probe['ok']}/{probe['total']} symbols OK")
        if probe["ok"] != probe["total"] or probe["gaps"]:
            for g in probe["gaps"]:
                failures.append(
                    f"Contract gap [{g['domain']}] {g['module']}.{g['name']}: {g['reason']}"
                )

    # 3. AST boundary check: zero direct runtime/echo_runtime imports outside appliance/agent_api/
    # and zero top-level appliance imports inside packages/echo-runtime/runtime/
    appliance_dir = appliance_pkg / "appliance"
    agent_api_dir = appliance_dir / "agent_api"
    ast_violations: list[str] = []
    for py_file in sorted(appliance_dir.rglob("*.py")):
        if agent_api_dir in py_file.parents or py_file.parent == agent_api_dir:
            continue
        tree = ast.parse(py_file.read_text(encoding="utf-8"), filename=str(py_file))
        for node in ast.walk(tree):
            modules: list[str] = []
            if isinstance(node, ast.ImportFrom) and node.module is not None:
                modules.append(node.module)
            elif isinstance(node, ast.Import):
                modules.extend(alias.name for alias in node.names)
            for mod in modules:
                if (
                    mod == "runtime"
                    or mod.startswith("runtime.")
                    or mod == "echo_runtime"
                    or mod.startswith("echo_runtime.")
                ):
                    rel = py_file.relative_to(root).as_posix()
                    ast_violations.append(f"{rel}:{node.lineno}:{mod}")
    print(f"appliance AST boundary scan: {len(ast_violations)} illegal runtime import(s)")
    if ast_violations:
        failures.extend(f"Illegal runtime import: {v}" for v in ast_violations[:20])

    runtime_root = runtime_pkg / "runtime"
    reverse_violations: list[str] = []
    bridge_rel = "packages/echo-runtime/runtime/storage/_appliance_bridge.py"
    for py_file in sorted(runtime_root.rglob("*.py")):
        rel = py_file.relative_to(root).as_posix()
        tree = ast.parse(py_file.read_text(encoding="utf-8"), filename=str(py_file))
        nodes = tree.body if rel == bridge_rel else ast.walk(tree)
        for node in nodes:
            modules = []
            if isinstance(node, ast.ImportFrom) and node.module is not None:
                modules.append(node.module)
            elif isinstance(node, ast.Import):
                modules.extend(alias.name for alias in node.names)
            for mod in modules:
                if mod == "appliance" or mod.startswith("appliance."):
                    reverse_violations.append(f"{rel}:{node.lineno}:{mod}")
    print(f"runtime reverse-boundary scan: {len(reverse_violations)} illegal appliance import(s)")
    if reverse_violations:
        failures.extend(f"Illegal appliance import in runtime: {v}" for v in reverse_violations[:20])

    # 4. Zero duplicated shared files anywhere in apps/*/src identical to packages/web-shared/src
    shared_src = web_shared_pkg / "src"
    if not (shared_src / "core").is_dir() or not (shared_src / "components").is_dir():
        failures.append(f"Missing canonical web-shared src dirs under {shared_src}")

    dup_shared_files: list[str] = []
    for app_dir in (os_app, ai_app):
        app_src = app_dir / "src"
        if not app_src.is_dir():
            continue
        for p in sorted(app_src.rglob("*")):
            if not p.is_file():
                continue
            rel_under_src = p.relative_to(app_src).as_posix()
            counterpart = shared_src / rel_under_src
            if counterpart.is_file() and counterpart.read_bytes() == p.read_bytes():
                dup_shared_files.append(p.relative_to(root).as_posix())
    if dup_shared_files:
        failures.extend(
            f"Duplicate shared file found in app (identical to web-shared): {item}"
            for item in dup_shared_files[:20]
        )

    # 5. Frontend shared-layer boundary check: zero @/appliance/ or @/app/tv/ in packages/web-shared/src/
    boundary_pat = re.compile(r"""["'](@/(?:appliance|app/tv)/[^"']+)["']""")
    os_boundary_violations: list[str] = []
    for fe_file in sorted(shared_src.rglob("*")):
        if fe_file.suffix not in {".ts", ".tsx", ".js", ".mjs"}:
            continue
        text = fe_file.read_text(encoding="utf-8", errors="ignore")
        for match in boundary_pat.findall(text):
            os_boundary_violations.append(f"{fe_file.relative_to(root).as_posix()}:{match}")
    print(f"web-shared OS-boundary scan: {len(os_boundary_violations)} illegal @/appliance or @/app/tv import(s)")
    if os_boundary_violations:
        failures.extend(f"Illegal OS import in web-shared: {v}" for v in os_boundary_violations[:20])

    # 6. Zero identical duplicate files between apps/echo-os-desktop/electron/ and apps/echo-ai-web/electron/
    os_electron_dir = os_app / "electron"
    ai_electron_dir = ai_app / "electron"
    dup_electron_files: list[str] = []
    if os_electron_dir.is_dir() and ai_electron_dir.is_dir():
        for p in sorted(os_electron_dir.rglob("*")):
            if not p.is_file():
                continue
            rel = p.relative_to(os_electron_dir).as_posix()
            counterpart = ai_electron_dir / rel
            if counterpart.is_file() and counterpart.read_bytes() == p.read_bytes():
                dup_electron_files.append(rel)
    print(f"electron shared-boundary scan: {len(dup_electron_files)} duplicate file(s)")
    if dup_electron_files:
        failures.extend(
            f"Duplicate identical Electron file (move to packages/electron-shared): {item}"
            for item in dup_electron_files[:20]
        )

    # 6b. Canonical pet-sidecar lives in packages/electron-shared and preloads align
    canonical_pet_sidecar = root / "packages" / "electron-shared" / "pet-sidecar.cjs"
    if not canonical_pet_sidecar.is_file():
        failures.append("Missing canonical packages/electron-shared/pet-sidecar.cjs")
    for app_electron_dir, label in ((os_electron_dir, "echo-os-desktop"), (ai_electron_dir, "echo-ai-web")):
        local_pet = app_electron_dir / "pet-sidecar.cjs"
        if local_pet.exists():
            failures.append(
                f"Duplicate local pet-sidecar.cjs in {label}/electron (use @echo/electron-shared/pet-sidecar.cjs)"
            )
        preload_path = app_electron_dir / "preload.cjs"
        if not preload_path.is_file():
            failures.append(f"Missing Electron preload in {label}: {preload_path.relative_to(root).as_posix()}")
        else:
            preload_text = preload_path.read_text(encoding="utf-8", errors="ignore")
            for bridge_key in ("desktopCompanion:", "pet:", "setTVHomeRegion"):
                if bridge_key not in preload_text:
                    failures.append(
                        f"Missing `{bridge_key}` bridge parity in {preload_path.relative_to(root).as_posix()}"
                    )

    # 6c. Electron major/exact version parity across desktop shells
    electron_versions: dict[str, str] = {}
    for app_dir, label in ((os_app, "echo-os-desktop"), (ai_app, "echo-ai-web")):
        pkg_path = app_dir / "package.json"
        pkg_data = json.loads(pkg_path.read_text(encoding="utf-8"))
        electron_versions[label] = str(
            pkg_data.get("devDependencies", {}).get("electron", "")
        )
    if (
        not electron_versions.get("echo-os-desktop")
        or electron_versions["echo-os-desktop"] != electron_versions.get("echo-ai-web")
    ):
        failures.append(
            f"Electron version drift between apps: {electron_versions}"
        )

    # 7. Forbid full-file giant overlays that must stay unified via host-extensions slots
    forbidden_overlays = [
        os_app / "src" / "app" / "workspace" / "layout.tsx",
        os_app / "src" / "components" / "workspace" / "agent-workbench-panel.tsx",
        os_app / "src" / "app" / "workspace" / "realtime" / "[thread_id]" / "page.tsx",
    ]
    for overlay in forbidden_overlays:
        if overlay.exists():
            failures.append(
                f"Forbidden giant overlay exists (use web-shared + host-extensions slot): {overlay.relative_to(root).as_posix()}"
            )

    # 8. App copies of dev-instance.mjs must stay byte-identical to scripts/dev-instance.mjs
    canonical_dev_instance = root / "scripts" / "dev-instance.mjs"
    if not canonical_dev_instance.is_file():
        failures.append("Missing canonical scripts/dev-instance.mjs")
    else:
        canonical_bytes = canonical_dev_instance.read_bytes()
        for app_dir in (os_app, ai_app):
            app_dev_instance = app_dir / "scripts" / "dev-instance.mjs"
            if not app_dev_instance.is_file() or app_dev_instance.read_bytes() != canonical_bytes:
                failures.append(
                    f"Drifted dev-instance.mjs (sync from scripts/dev-instance.mjs): {app_dev_instance.relative_to(root).as_posix()}"
                )

    # 9. Bundled runtime assets under packages/echo-runtime (agents, meta_skills, model capabilities)
    required_runtime_files = [
        runtime_pkg / "agents" / "eve" / "profile.jsonc",
        runtime_pkg / "resources" / "models" / "capabilities.json",
    ]
    required_runtime_dirs = [
        runtime_pkg / "agents" / "_shared",
        runtime_pkg / "meta_skills",
    ]
    for asset_file in required_runtime_files:
        if not asset_file.is_file():
            failures.append(
                f"Missing bundled runtime asset file: {asset_file.relative_to(root).as_posix()}"
            )
    for asset_dir in required_runtime_dirs:
        if not asset_dir.is_dir():
            failures.append(
                f"Missing bundled runtime asset dir: {asset_dir.relative_to(root).as_posix()}"
            )

    if failures:
        print("MONOREPO VERIFICATION FAILED:", file=sys.stderr)
        for item in failures:
            print(f"  - {item}", file=sys.stderr)
        return 1

    print(
        "MONOREPO VERIFICATION PASSED: 1 canonical runtime/ tree, "
        f"{probe['ok']}/{probe['total']} contract symbols OK, "
        "0 illegal runtime imports in appliance/, "
        "0 duplicate shared core/workspace files in apps/, "
        "0 illegal @/appliance or @/app/tv imports in web-shared, "
        "0 duplicate electron files in apps/, "
        "0 forbidden giant page overlays, "
        "dev-instance.mjs synced."
    )
    return 0


def verify_ecosystem(root: Path) -> int:
    """Verify cross-repo design tokens, protocol artifacts, and read-only echo-ai drift."""
    failures: list[str] = []

    scripts_dir = str((root / "scripts").resolve())
    if scripts_dir not in sys.path:
        sys.path.insert(0, scripts_dir)
    import sync_echo_icons  # noqa: E402

    rc = sync_echo_icons.run(generate=False, check=True, include_siblings=True)
    if rc != 0:
        failures.append("Icon spec out of sync (run sync_echo_icons.py --generate)")

    required_files = [
        root / "design-tokens" / "echo-icons.json",
        root / "packages" / "echo-runtime" / "protocols" / "echo_package_v1.md",
        root / "packages" / "echo-runtime" / "runtime" / "platform" / "echo_package.py",
        root / "packages" / "echo-runtime" / "runtime" / "tentacle" / "continuity_bus.py",
        root / "packages" / "echo-runtime" / "runtime" / "execution" / "sync_catalog.py",
        root / "packages" / "web-shared" / "src" / "core" / "engines" / "catalog.ts",
    ]
    for path in required_files:
        if not path.is_file():
            failures.append(f"Missing canonical ecosystem file: {path.relative_to(root).as_posix()}")

    # Cross-platform schema constant alignment for Engine + Role Sync Catalog
    expected_schemas = {
        "SCHEMA_ECOSYSTEM_CATALOG": "echo.ecosystem_catalog.v1",
        "SCHEMA_ROLE_CATALOG": "echo.role_catalog.v1",
        "SCHEMA_SYNC_BOOTSTRAP": "echo.sync_bootstrap.v1",
    }
    schema_targets = [
        root / "packages" / "echo-runtime" / "runtime" / "execution" / "sync_catalog.py",
        root / "packages" / "web-shared" / "src" / "core" / "engines" / "catalog.ts",
    ]
    mobile_sync_file = (
        root.parent
        / "echo-mobile"
        / "app"
        / "src"
        / "main"
        / "java"
        / "com"
        / "apk"
        / "claw"
        / "android"
        / "tentacle"
        / "EcosystemSyncCatalog.kt"
    )
    if mobile_sync_file.is_file():
        schema_targets.append(mobile_sync_file)
    for target in schema_targets:
        if not target.is_file():
            continue
        text = target.read_text(encoding="utf-8", errors="ignore")
        for sym, val in expected_schemas.items():
            if sym not in text or val not in text:
                failures.append(f"Missing or mismatched {sym}={val} in {target}")

    ai_fe_src = root.parent / "echo-ai" / "frontend" / "src"
    shared_src = root / "packages" / "web-shared" / "src"
    if ai_fe_src.is_dir():
        in_sync = 0
        diverged: list[str] = []
        missing_in_ai: list[str] = []
        for subtree in ("core/icons", "components/store", "components/workspace/agents"):
            src_dir = shared_src / subtree
            if not src_dir.is_dir():
                continue
            for fp in sorted(src_dir.rglob("*")):
                if not fp.is_file() or fp.suffix not in {".ts", ".tsx"}:
                    continue
                rel = fp.relative_to(shared_src).as_posix()
                ai_fp = ai_fe_src / rel
                if not ai_fp.is_file():
                    missing_in_ai.append(rel)
                elif ai_fp.read_bytes() == fp.read_bytes():
                    in_sync += 1
                else:
                    diverged.append(rel)
        print(
            f"echo-ai frontend hub/icons parity (read-only): "
            f"{in_sync} byte-identical, {len(diverged)} diverged, {len(missing_in_ai)} monorepo-only"
        )
    else:
        print("echo-ai sibling repo not present; skipped read-only parity summary")

    if failures:
        print("ECOSYSTEM VERIFICATION FAILED:", file=sys.stderr)
        for item in failures:
            print(f"  - {item}", file=sys.stderr)
        return 1

    print("ECOSYSTEM VERIFICATION PASSED.")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--audit-sources",
        nargs=2,
        metavar=("ECHO_AI_REPO", "ECHO_OS_REPO"),
        help="Audit dual-repo divergence and generate Markdown/JSON convergence report",
    )
    parser.add_argument("--md", type=Path, default=None, help="Markdown audit report path")
    parser.add_argument("--json", type=Path, default=None, help="JSON audit report path")
    parser.add_argument(
        "--verify-monorepo",
        action="store_true",
        help="Verify converged Monorepo single-source invariants and agent_api contract",
    )
    parser.add_argument(
        "--verify-ecosystem",
        action="store_true",
        help="Verify 3-platform icon codegen parity, ecosystem protocols, and read-only echo-ai drift summary",
    )
    args = parser.parse_args(argv)

    if args.audit_sources:
        return audit_sources(
            Path(args.audit_sources[0]),
            Path(args.audit_sources[1]),
            args.md,
            args.json,
        )
    if args.verify_monorepo or args.verify_ecosystem:
        rc = 0
        if args.verify_monorepo:
            rc = max(rc, verify_monorepo(MONOREPO_ROOT))
        if args.verify_ecosystem:
            rc = max(rc, verify_ecosystem(MONOREPO_ROOT))
        return rc
    parser.print_help()
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
