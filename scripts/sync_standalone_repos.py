"""Single Source of Truth (SSOT) sync & parity manager for standalone Echo repos.

Keeps canonical protocol and Super Device / desktop modules in ``echo-monorepo``
synchronized into standalone sibling repositories (``echo-os`` and ``echo-ai``)
with explicit adapter transforms where standalone boundaries differ (for example
``@/core/tv/tv-os`` -> ``@/core/tv/cast-bridge`` in ``echo-os``).
"""

from __future__ import annotations

import argparse
import json
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable

MONOREPO_ROOT = Path(__file__).resolve().parent.parent

TransformFn = Callable[[str], str]


def _rewrite_tv_cast_bridge(content: str) -> str:
    """Adapt monorepo TV OS import to standalone echo-os cast-bridge."""
    return content.replace('"@/core/tv/tv-os"', '"@/core/tv/cast-bridge"').replace(
        "'@/core/tv/tv-os'", "'@/core/tv/cast-bridge'"
    )


TRANSFORMS: dict[str, TransformFn] = {
    "tv_cast_bridge": _rewrite_tv_cast_bridge,
}


@dataclass(frozen=True)
class SyncTarget:
    """Target path and optional adapter transforms within a standalone repo."""

    repo: str  # "os" | "ai"
    path: str
    transforms: tuple[str, ...] = ()


@dataclass(frozen=True)
class SyncEntry:
    """One canonical SSOT file and its standalone repository targets."""

    id: str
    category: str
    source: str
    targets: tuple[SyncTarget, ...] = field(default_factory=tuple)


SYNC_MANIFEST: tuple[SyncEntry, ...] = (
    # Shared Tentacle runtime modules (SSOT: packages/echo-runtime/runtime/tentacle/)
    SyncEntry(
        id="tentacle-discovery",
        category="tentacle-runtime",
        source="packages/echo-runtime/runtime/tentacle/discovery.py",
        targets=(
            SyncTarget("os", "runtime/tentacle/discovery.py"),
            SyncTarget("ai", "runtime/tentacle/discovery.py"),
        ),
    ),
    SyncEntry(
        id="tentacle-mirror-frames",
        category="tentacle-runtime",
        source="packages/echo-runtime/runtime/tentacle/mirror_frames.py",
        targets=(
            SyncTarget("os", "runtime/tentacle/mirror_frames.py"),
            SyncTarget("ai", "runtime/tentacle/mirror_frames.py"),
        ),
    ),
    SyncEntry(
        id="tentacle-mirror-api",
        category="tentacle-runtime",
        source="packages/echo-runtime/runtime/tentacle/mirror_api.py",
        targets=(
            SyncTarget("os", "runtime/tentacle/mirror_api.py"),
            SyncTarget("ai", "runtime/tentacle/mirror_api.py"),
        ),
    ),
    SyncEntry(
        id="tentacle-mobile-screen-relay",
        category="tentacle-runtime",
        source="packages/echo-runtime/runtime/tentacle/mobile/screen_relay.py",
        targets=(
            SyncTarget("os", "runtime/tentacle/mobile/screen_relay.py"),
            SyncTarget("ai", "runtime/tentacle/mobile/screen_relay.py"),
        ),
    ),
    # Desktop / Super Device frontend modules (SSOT: apps/echo-os-desktop/src/appliance/)
    SyncEntry(
        id="os-agent-workspace",
        category="os-appliance-ui",
        source="apps/echo-os-desktop/src/appliance/agent-workspace.ts",
        targets=(SyncTarget("os", "frontend/src/appliance/agent-workspace.ts"),),
    ),
    SyncEntry(
        id="os-app-window",
        category="os-appliance-ui",
        source="apps/echo-os-desktop/src/appliance/app-window.tsx",
        targets=(SyncTarget("os", "frontend/src/appliance/app-window.tsx"),),
    ),
    SyncEntry(
        id="os-super-device-clipboard",
        category="os-appliance-ui",
        source="apps/echo-os-desktop/src/appliance/super-device-clipboard.ts",
        targets=(SyncTarget("os", "frontend/src/appliance/super-device-clipboard.ts"),),
    ),
    SyncEntry(
        id="os-universal-edge-control",
        category="os-appliance-ui",
        source="apps/echo-os-desktop/src/appliance/universal-edge-control.tsx",
        targets=(SyncTarget("os", "frontend/src/appliance/universal-edge-control.tsx"),),
    ),
    SyncEntry(
        id="os-desktop-start-guide",
        category="os-appliance-ui",
        source="apps/echo-os-desktop/src/appliance/desktop-start-guide.tsx",
        targets=(SyncTarget("os", "frontend/src/appliance/desktop-start-guide.tsx"),),
    ),
    SyncEntry(
        id="os-desktop-audio-feedback",
        category="os-appliance-ui",
        source="apps/echo-os-desktop/src/appliance/desktop-audio-feedback.ts",
        targets=(SyncTarget("os", "frontend/src/appliance/desktop-audio-feedback.ts"),),
    ),
    SyncEntry(
        id="os-desktop-screen-bounds",
        category="os-appliance-ui",
        source="apps/echo-os-desktop/src/appliance/desktop-screen-bounds.ts",
        targets=(SyncTarget("os", "frontend/src/appliance/desktop-screen-bounds.ts"),),
    ),
    SyncEntry(
        id="os-phone-live-av",
        category="os-appliance-ui",
        source="apps/echo-os-desktop/src/appliance/phone-live-av.ts",
        targets=(SyncTarget("os", "frontend/src/appliance/phone-live-av.ts"),),
    ),
    SyncEntry(
        id="os-phone-mirror-app",
        category="os-appliance-ui",
        source="apps/echo-os-desktop/src/appliance/phone-mirror-app.tsx",
        targets=(
            SyncTarget(
                "os",
                "frontend/src/appliance/phone-mirror-app.tsx",
                transforms=("tv_cast_bridge",),
            ),
        ),
    ),
    SyncEntry(
        id="os-super-device-popover",
        category="os-appliance-ui",
        source="apps/echo-os-desktop/src/appliance/super-device-popover.tsx",
        targets=(
            SyncTarget(
                "os",
                "frontend/src/appliance/super-device-popover.tsx",
                transforms=("tv_cast_bridge",),
            ),
        ),
    ),
    SyncEntry(
        id="os-edge-superhub-drawer",
        category="os-appliance-ui",
        source="apps/echo-os-desktop/src/appliance/edge-superhub-drawer.tsx",
        targets=(
            SyncTarget(
                "os",
                "frontend/src/appliance/edge-superhub-drawer.tsx",
                transforms=("tv_cast_bridge",),
            ),
        ),
    ),
    SyncEntry(
        id="os-super-device-handoff-banner",
        category="os-appliance-ui",
        source="apps/echo-os-desktop/src/appliance/super-device-handoff-banner.tsx",
        targets=(
            SyncTarget(
                "os",
                "frontend/src/appliance/super-device-handoff-banner.tsx",
                transforms=("tv_cast_bridge",),
            ),
        ),
    ),
    SyncEntry(
        id="os-mission-control",
        category="os-appliance-ui",
        source="apps/echo-os-desktop/src/appliance/mission-control.tsx",
        targets=(SyncTarget("os", "frontend/src/appliance/mission-control.tsx"),),
    ),
    SyncEntry(
        id="os-file-manager",
        category="os-appliance-ui",
        source="apps/echo-os-desktop/src/appliance/file-manager.tsx",
        targets=(SyncTarget("os", "frontend/src/appliance/file-manager.tsx"),),
    ),
    SyncEntry(
        id="os-intent-actions",
        category="os-appliance-ui",
        source="apps/echo-os-desktop/src/appliance/intent-actions.ts",
        targets=(SyncTarget("os", "frontend/src/appliance/intent-actions.ts"),),
    ),
    SyncEntry(
        id="os-macos-shell",
        category="os-appliance-shell",
        source="apps/echo-os-desktop/src/appliance/macos-shell.tsx",
        targets=(SyncTarget("os", "frontend/src/appliance/macos-shell.tsx"),),
    ),
    SyncEntry(
        id="os-mac-shell-types",
        category="os-appliance-shell",
        source="apps/echo-os-desktop/src/appliance/shell/mac-shell-types.ts",
        targets=(SyncTarget("os", "frontend/src/appliance/shell/mac-shell-types.ts"),),
    ),
    SyncEntry(
        id="os-mac-app-icon",
        category="os-appliance-shell",
        source="apps/echo-os-desktop/src/appliance/shell/mac-app-icon.tsx",
        targets=(SyncTarget("os", "frontend/src/appliance/shell/mac-app-icon.tsx"),),
    ),
    SyncEntry(
        id="os-mac-shell-core",
        category="os-appliance-shell",
        source="apps/echo-os-desktop/src/appliance/shell/mac-shell-core.tsx",
        targets=(SyncTarget("os", "frontend/src/appliance/shell/mac-shell-core.tsx"),),
    ),
    SyncEntry(
        id="os-mac-workspace-dropdown",
        category="os-appliance-shell",
        source="apps/echo-os-desktop/src/appliance/shell/mac-workspace-dropdown.tsx",
        targets=(SyncTarget("os", "frontend/src/appliance/shell/mac-workspace-dropdown.tsx"),),
    ),
    SyncEntry(
        id="os-mac-spotlight",
        category="os-appliance-shell",
        source="apps/echo-os-desktop/src/appliance/shell/mac-spotlight.tsx",
        targets=(SyncTarget("os", "frontend/src/appliance/shell/mac-spotlight.tsx"),),
    ),
    SyncEntry(
        id="os-mac-launchpad",
        category="os-appliance-shell",
        source="apps/echo-os-desktop/src/appliance/shell/mac-launchpad.tsx",
        targets=(SyncTarget("os", "frontend/src/appliance/shell/mac-launchpad.tsx"),),
    ),
    SyncEntry(
        id="os-mac-control-center",
        category="os-appliance-shell",
        source="apps/echo-os-desktop/src/appliance/shell/mac-control-center.tsx",
        targets=(SyncTarget("os", "frontend/src/appliance/shell/mac-control-center.tsx"),),
    ),
    SyncEntry(
        id="os-mac-system-dialogs",
        category="os-appliance-shell",
        source="apps/echo-os-desktop/src/appliance/shell/mac-system-dialogs.tsx",
        targets=(SyncTarget("os", "frontend/src/appliance/shell/mac-system-dialogs.tsx"),),
    ),
    SyncEntry(
        id="os-mac-system-action-dialog",
        category="os-appliance-shell",
        source="apps/echo-os-desktop/src/appliance/shell/mac-system-action-dialog.tsx",
        targets=(SyncTarget("os", "frontend/src/appliance/shell/mac-system-action-dialog.tsx"),),
    ),
    SyncEntry(
        id="os-macos-desktop-css",
        category="os-appliance-styles",
        source="apps/echo-os-desktop/src/styles/macos-desktop.css",
        targets=(SyncTarget("os", "frontend/src/styles/macos-desktop.css"),),
    ),
    SyncEntry(
        id="os-macos-css-base-and-menubar",
        category="os-appliance-styles",
        source="apps/echo-os-desktop/src/styles/macos/base-and-menubar.css",
        targets=(SyncTarget("os", "frontend/src/styles/macos/base-and-menubar.css"),),
    ),
    SyncEntry(
        id="os-macos-css-overlays-and-dock",
        category="os-appliance-styles",
        source="apps/echo-os-desktop/src/styles/macos/overlays-and-dock.css",
        targets=(SyncTarget("os", "frontend/src/styles/macos/overlays-and-dock.css"),),
    ),
    SyncEntry(
        id="os-macos-css-windows-and-materials",
        category="os-appliance-styles",
        source="apps/echo-os-desktop/src/styles/macos/windows-and-materials.css",
        targets=(SyncTarget("os", "frontend/src/styles/macos/windows-and-materials.css"),),
    ),
    SyncEntry(
        id="os-macos-css-optical-and-icons",
        category="os-appliance-styles",
        source="apps/echo-os-desktop/src/styles/macos/optical-and-icons.css",
        targets=(SyncTarget("os", "frontend/src/styles/macos/optical-and-icons.css"),),
    ),
    SyncEntry(
        id="os-macos-css-themes-and-polish",
        category="os-appliance-styles",
        source="apps/echo-os-desktop/src/styles/macos/themes-and-polish.css",
        targets=(SyncTarget("os", "frontend/src/styles/macos/themes-and-polish.css"),),
    ),
    # Co-located unit tests for synced OS appliance modules
    SyncEntry(
        id="os-test-macos-shell",
        category="os-appliance-tests",
        source="apps/echo-os-desktop/src/appliance/macos-shell.test.tsx",
        targets=(SyncTarget("os", "frontend/src/appliance/macos-shell.test.tsx"),),
    ),
    SyncEntry(
        id="os-test-macos-desktop-css",
        category="os-appliance-tests",
        source="apps/echo-os-desktop/src/styles/macos-desktop.test.ts",
        targets=(SyncTarget("os", "frontend/src/styles/macos-desktop.test.ts"),),
    ),
    SyncEntry(
        id="os-test-app-window",
        category="os-appliance-tests",
        source="apps/echo-os-desktop/src/appliance/app-window.test.tsx",
        targets=(SyncTarget("os", "frontend/src/appliance/app-window.test.tsx"),),
    ),
    SyncEntry(
        id="os-test-mission-control",
        category="os-appliance-tests",
        source="apps/echo-os-desktop/src/appliance/mission-control.test.tsx",
        targets=(SyncTarget("os", "frontend/src/appliance/mission-control.test.tsx"),),
    ),
    SyncEntry(
        id="os-test-finder-quicklook",
        category="os-appliance-tests",
        source="apps/echo-os-desktop/src/appliance/finder-quicklook.test.tsx",
        targets=(SyncTarget("os", "frontend/src/appliance/finder-quicklook.test.tsx"),),
    ),
    SyncEntry(
        id="os-test-super-device-popover",
        category="os-appliance-tests",
        source="apps/echo-os-desktop/src/appliance/super-device-popover.test.tsx",
        targets=(
            SyncTarget(
                "os",
                "frontend/src/appliance/super-device-popover.test.tsx",
                transforms=("tv_cast_bridge",),
            ),
        ),
    ),
    SyncEntry(
        id="os-test-edge-superhub-drawer",
        category="os-appliance-tests",
        source="apps/echo-os-desktop/src/appliance/edge-superhub-drawer.test.tsx",
        targets=(
            SyncTarget(
                "os",
                "frontend/src/appliance/edge-superhub-drawer.test.tsx",
                transforms=("tv_cast_bridge",),
            ),
        ),
    ),
    SyncEntry(
        id="os-test-super-device-handoff-banner",
        category="os-appliance-tests",
        source="apps/echo-os-desktop/src/appliance/super-device-handoff-banner.test.tsx",
        targets=(
            SyncTarget(
                "os",
                "frontend/src/appliance/super-device-handoff-banner.test.tsx",
                transforms=("tv_cast_bridge",),
            ),
        ),
    ),
    SyncEntry(
        id="os-test-phone-live-av",
        category="os-appliance-tests",
        source="apps/echo-os-desktop/src/appliance/phone-live-av.test.ts",
        targets=(SyncTarget("os", "frontend/src/appliance/phone-live-av.test.ts"),),
    ),
    SyncEntry(
        id="os-test-phone-mirror-app",
        category="os-appliance-tests",
        source="apps/echo-os-desktop/src/appliance/phone-mirror-app.test.tsx",
        targets=(
            SyncTarget(
                "os",
                "frontend/src/appliance/phone-mirror-app.test.tsx",
                transforms=("tv_cast_bridge",),
            ),
        ),
    ),
)


def resolve_repo_roots(
    monorepo_root: Path,
    os_root: Path | None = None,
    ai_root: Path | None = None,
) -> dict[str, Path]:
    """Return mapping from target repo key ('os' / 'ai') to local repo path."""
    parent = monorepo_root.resolve().parent
    return {
        "os": os_root.resolve() if os_root is not None else parent / "echo-os",
        "ai": ai_root.resolve() if ai_root is not None else parent / "echo-ai",
    }


def render_target_bytes(src_path: Path, transforms: tuple[str, ...]) -> bytes:
    """Read SSOT file and apply any ordered adapter transforms."""
    raw = src_path.read_bytes()
    if not transforms:
        return raw
    text = raw.decode("utf-8")
    for name in transforms:
        fn = TRANSFORMS.get(name)
        if fn is None:
            raise KeyError(f"Unknown sync transform: {name}")
        text = fn(text)
    return text.encode("utf-8")


def evaluate_sync(
    monorepo_root: Path,
    *,
    repo_filter: str = "all",
    apply: bool = False,
    dry_run: bool = False,
    os_root: Path | None = None,
    ai_root: Path | None = None,
    manifest: tuple[SyncEntry, ...] = SYNC_MANIFEST,
) -> dict[str, Any]:
    """Check or synchronize all manifest entries against standalone sibling repos."""
    repos = resolve_repo_roots(monorepo_root, os_root=os_root, ai_root=ai_root)
    selected_repos = {"os", "ai"} if repo_filter == "all" else {repo_filter}

    results: list[dict[str, Any]] = []
    counts = {"in_sync": 0, "drifted": 0, "missing_target": 0, "updated": 0, "skipped_repo": 0, "missing_source": 0}

    for entry in manifest:
        src_path = monorepo_root / entry.source
        if not src_path.is_file():
            counts["missing_source"] += 1
            results.append(
                {
                    "id": entry.id,
                    "category": entry.category,
                    "source": entry.source,
                    "status": "MISSING_SOURCE",
                }
            )
            continue

        for target in entry.targets:
            if target.repo not in selected_repos:
                continue
            repo_dir = repos[target.repo]
            if not repo_dir.is_dir():
                counts["skipped_repo"] += 1
                results.append(
                    {
                        "id": entry.id,
                        "repo": target.repo,
                        "target": target.path,
                        "status": "SKIPPED_REPO_ABSENT",
                    }
                )
                continue

            expected_bytes = render_target_bytes(src_path, target.transforms)
            dst_path = repo_dir / target.path
            if not dst_path.is_file():
                status = "MISSING"
            elif dst_path.read_bytes() == expected_bytes:
                status = "IN_SYNC"
            else:
                status = "DRIFTED"

            if status == "IN_SYNC":
                counts["in_sync"] += 1
            elif apply and not dry_run:
                dst_path.parent.mkdir(parents=True, exist_ok=True)
                dst_path.write_bytes(expected_bytes)
                status = "UPDATED"
                counts["updated"] += 1
            elif status == "MISSING":
                counts["missing_target"] += 1
            else:
                counts["drifted"] += 1

            results.append(
                {
                    "id": entry.id,
                    "category": entry.category,
                    "repo": target.repo,
                    "source": entry.source,
                    "target": target.path,
                    "transforms": list(target.transforms),
                    "status": status,
                }
            )

    ok = (
        counts["missing_source"] == 0
        and counts["drifted"] == 0
        and counts["missing_target"] == 0
    )
    return {"ok": ok, "counts": counts, "items": results}


def check_parity(
    monorepo_root: Path = MONOREPO_ROOT,
    *,
    os_root: Path | None = None,
    ai_root: Path | None = None,
) -> dict[str, Any]:
    """Importable helper for convergence_audit and tests."""
    return evaluate_sync(monorepo_root, apply=False, os_root=os_root, ai_root=ai_root)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--check", action="store_true", help="Verify standalone repos match SSOT")
    mode.add_argument("--apply", action="store_true", help="Sync SSOT files into standalone repos")
    parser.add_argument("--dry-run", action="store_true", help="Preview --apply changes without writing")
    parser.add_argument(
        "--repo",
        choices=("all", "os", "ai"),
        default="all",
        help="Target repository scope (default: all)",
    )
    parser.add_argument("--os-root", type=Path, default=None, help="Override echo-os path")
    parser.add_argument("--ai-root", type=Path, default=None, help="Override echo-ai path")
    parser.add_argument("--json", action="store_true", help="Output JSON report")
    args = parser.parse_args(argv)

    report = evaluate_sync(
        MONOREPO_ROOT,
        repo_filter=args.repo,
        apply=bool(args.apply),
        dry_run=bool(args.dry_run),
        os_root=args.os_root,
        ai_root=args.ai_root,
    )

    if args.json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        for item in report["items"]:
            repo = item.get("repo", "-")
            target = item.get("target", item.get("source", ""))
            xform = f" [{','.join(item['transforms'])}]" if item.get("transforms") else ""
            print(f"{item['status']:18s} {repo:3s} {target}{xform}")
        c = report["counts"]
        print(
            "SUMMARY: "
            f"in_sync={c['in_sync']} updated={c['updated']} "
            f"drifted={c['drifted']} missing={c['missing_target']} "
            f"skipped={c['skipped_repo']} missing_source={c['missing_source']}"
        )

    return 0 if report["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
