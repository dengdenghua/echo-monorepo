from __future__ import annotations

import sys
from pathlib import Path

MONOREPO_ROOT = Path(__file__).resolve().parents[2]
SCRIPTS_DIR = MONOREPO_ROOT / "scripts"
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

import sync_standalone_repos as sync_mod  # noqa: E402


def test_sync_detects_drift_and_applies_adapter_transforms(tmp_path: Path) -> None:
    mono = tmp_path / "echo-monorepo"
    os_repo = tmp_path / "echo-os"
    ai_repo = tmp_path / "echo-ai"

    src_shared = mono / "packages/echo-runtime/runtime/tentacle/discovery.py"
    src_shared.parent.mkdir(parents=True)
    src_shared.write_text("BEACON_VERSION = 1\n", encoding="utf-8")

    src_tv = mono / "apps/echo-os-desktop/src/appliance/super-device-popover.tsx"
    src_tv.parent.mkdir(parents=True)
    src_tv.write_text(
        'import { dispatchTVCommand } from "@/core/tv/tv-os";\nexport const X = 1;\n',
        encoding="utf-8",
    )

    os_repo.mkdir()
    ai_repo.mkdir()
    (ai_repo / "runtime/tentacle").mkdir(parents=True)
    (ai_repo / "runtime/tentacle/discovery.py").write_text("BEACON_VERSION = 0\n", encoding="utf-8")

    manifest = (
        sync_mod.SyncEntry(
            id="disc",
            category="tentacle",
            source="packages/echo-runtime/runtime/tentacle/discovery.py",
            targets=(
                sync_mod.SyncTarget("os", "runtime/tentacle/discovery.py"),
                sync_mod.SyncTarget("ai", "runtime/tentacle/discovery.py"),
            ),
        ),
        sync_mod.SyncEntry(
            id="popover",
            category="ui",
            source="apps/echo-os-desktop/src/appliance/super-device-popover.tsx",
            targets=(
                sync_mod.SyncTarget(
                    "os",
                    "frontend/src/appliance/super-device-popover.tsx",
                    transforms=("tv_cast_bridge",),
                ),
            ),
        ),
    )

    before = sync_mod.evaluate_sync(
        mono, apply=False, os_root=os_repo, ai_root=ai_repo, manifest=manifest
    )
    assert not before["ok"]
    assert before["counts"]["drifted"] == 1
    assert before["counts"]["missing_target"] == 2

    applied = sync_mod.evaluate_sync(
        mono, apply=True, os_root=os_repo, ai_root=ai_repo, manifest=manifest
    )
    assert applied["ok"]
    assert applied["counts"]["updated"] == 3

    popover_text = (os_repo / "frontend/src/appliance/super-device-popover.tsx").read_text(
        encoding="utf-8"
    )
    assert '@/core/tv/cast-bridge' in popover_text
    assert '@/core/tv/tv-os' not in popover_text
    assert (ai_repo / "runtime/tentacle/discovery.py").read_text(encoding="utf-8") == "BEACON_VERSION = 1\n"

    after = sync_mod.evaluate_sync(
        mono, apply=False, os_root=os_repo, ai_root=ai_repo, manifest=manifest
    )
    assert after["ok"]
    assert after["counts"]["in_sync"] == 3
    assert after["counts"]["drifted"] == 0
    assert after["counts"]["missing_target"] == 0
