"""The source guard must cover desktop main-process and browser regression files."""

import subprocess

from tools.lint import untracked_source_check as check


def test_untracked_desktop_sources_fail_until_added(tmp_path, monkeypatch, capsys):
    subprocess.run(["git", "init", "-q", str(tmp_path)], check=True)
    paths = ["frontend/electron/backend.cjs", "frontend/e2e/startup.spec.ts"]
    for name in paths:
        target = tmp_path / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text("// regression fixture\n", encoding="utf-8")
    monkeypatch.setattr(check, "REPO_ROOT", tmp_path)
    assert check.main([]) == 1
    output = capsys.readouterr().err
    assert all(name in output for name in paths)
    subprocess.run(["git", "-C", str(tmp_path), "add", "--", *paths], check=True)
    assert check.main([]) == 0


def test_monorepo_covers_runtime_sdk_appliance_and_shared_clients(tmp_path, monkeypatch, capsys):
    subprocess.run(["git", "init", "-q", str(tmp_path)], check=True)
    paths = [
        "packages/echo-runtime/echo_runtime/sdk.py",
        "packages/echo-appliance/appliance/service.py",
        "packages/echo-appliance/deploy/apps/installer",
        "packages/web-shared/src/branch.ts",
        "packages/electron-shared/desktop.mjs",
        "apps/echo-ai-web/electron/main.cjs",
        "apps/echo-os-desktop/src/tv.tsx",
    ]
    for name in [*paths, "scratch.md"]:
        target = tmp_path / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text("fixture\n", encoding="utf-8")
    monkeypatch.setattr(check, "REPO_ROOT", tmp_path / "packages/echo-runtime")
    assert check.main([]) == 1
    output = capsys.readouterr().err
    assert all(name in output for name in paths)
    assert "scratch.md" not in output
    subprocess.run(["git", "-C", str(tmp_path), "add", "--", *paths], check=True)
    assert check.main([]) == 0
