"""Contract tests for monorepo-native desktop & Python packaging."""

from __future__ import annotations

import ast
import hashlib
import io
import json
import runpy
import shutil
import subprocess
import tarfile
from pathlib import Path

import pytest
import yaml

REPO_ROOT = Path(__file__).resolve().parents[2]
BUILD_TIME_RESOURCE_PREFIXES = ("extras/desktop/build/",)


def _load_yaml(rel_path: str) -> dict:
    return yaml.safe_load((REPO_ROOT / rel_path).read_text(encoding="utf-8"))


def test_desktop_builder_configs_and_extra_resources() -> None:
    base = _load_yaml("packaging/desktop/build.yml")
    assert base["publish"]["repo"] == "echo-monorepo"

    ai_cfg = _load_yaml("packaging/desktop/build-ai.yml")
    os_cfg = _load_yaml("packaging/desktop/build-os.yml")
    offline_cfg = _load_yaml("packaging/desktop/build-offline.yml")
    assert ai_cfg["appId"] == "ai.echo.web"
    assert ai_cfg["productName"] == "Echo AI"
    assert os_cfg["appId"] == "ai.echo.desktop"
    assert os_cfg["productName"] == "Echo OS"
    assert ai_cfg["win"]["artifactName"] != os_cfg["win"]["artifactName"]
    assert offline_cfg["extends"] == "../../packaging/desktop/build.yml"

    app_base = REPO_ROOT / "apps" / "echo-ai-web"
    for entry in base.get("extraResources", []):
        src = (app_base / entry["from"]).resolve()
        rel = src.relative_to(REPO_ROOT).as_posix()
        if any(rel.startswith(prefix) for prefix in BUILD_TIME_RESOURCE_PREFIXES):
            continue
        assert src.exists(), f"Missing extraResources source {rel}"


def test_backend_specs_compile_and_include_monorepo_packages() -> None:
    for platform_name in ("windows", "linux", "macos"):
        spec_path = REPO_ROOT / "packaging" / platform_name / "echo-backend.spec"
        source = spec_path.read_text(encoding="utf-8")
        ast.parse(source, filename=str(spec_path))
        assert "packages" in source
        assert "echo-runtime" in source
        assert "echo-appliance" in source


def test_windows_release_includes_browser_and_com_automation() -> None:
    workflow = yaml.safe_load(
        (REPO_ROOT / ".github/workflows/build-desktop.yml").read_text(encoding="utf-8")
    )
    install = next(
        step["run"] for step in workflow["jobs"]["build"]["steps"]
        if step.get("name") == "Install locked dependencies"
    )
    assert 'if [[ "$TARGET" == "win" ]]' in install
    assert "--extra browser --extra desktop" in install
    assert '"${automation[@]}"' in install
    spec = (REPO_ROOT / "packaging/windows/echo-backend.spec").read_text(encoding="utf-8")
    assert "playwright.sync_api" in spec and "win32com.client.dynamic" in spec
    assert 'collect_dynamic_libs("uiautomation")' in spec
    assert '"win32job"' in spec and '"win32service"' in spec
    for app in ("echo-os-desktop", "echo-ai-web"):
        loader = (REPO_ROOT / "apps" / app / "electron/backend-runtime.cjs").read_text(
            encoding="utf-8"
        )
        optional = loader.split("const OPTIONAL_GROUPS", 1)[1].split("};", 1)[0]
        assert "playwright>=" in optional and "pywin32>=" in optional


def test_frozen_check_rejects_arbitrary_locations(monkeypatch: pytest.MonkeyPatch) -> None:
    from types import SimpleNamespace

    entry = runpy.run_path(str(REPO_ROOT / "packaging/windows/echo_backend_entry.py"))
    dispatch = entry["main"]
    for args in (
        ["--wps", "--echo-document-worker"],
        ["--wps", "elsewhere"],
        ["not-a-path"],
        ["--slides"],
        ["--slides", "--wps"],
        ["--wps", "--slides", "elsewhere"],
        ["--wps", "--review"],
        ["--wps", "--slides", "--review", "elsewhere"],
        ["--wps", "--slides", "--echo-markdown-review"],
    ):
        fake = SimpleNamespace(platform="win32", argv=["echo-backend.exe", "--echo-computer-check", *args])
        monkeypatch.setitem(dispatch.__globals__, "sys", fake)
        assert dispatch() == 2


def test_prepare_opencode_resolves_monorepo_lock() -> None:
    ns: dict[str, object] = {}
    script = REPO_ROOT / "extras" / "desktop" / "prepare-opencode.py"
    code = script.read_text(encoding="utf-8").split("\ndef ", 1)[0]
    exec(compile(code, str(script), "exec"), {"__file__": str(script)}, ns)
    lock_path = ns["LOCK"]
    assert isinstance(lock_path, Path)
    assert lock_path.is_file(), f"Missing OpenCode runtime lock at {lock_path}"


def test_app_packages_point_to_monorepo() -> None:
    for app_dir in ("apps/echo-ai-web", "apps/echo-os-desktop"):
        pkg = json.loads((REPO_ROOT / app_dir / "package.json").read_text(encoding="utf-8"))
        assert pkg["repository"]["url"] == "https://github.com/dengdenghua/echo-monorepo.git"
        assert pkg["repository"]["directory"] == app_dir
        app_flag = "ai" if "ai-web" in app_dir else "os"
        source, output = pkg["scripts"]["generate-types"].split(" -o ")
        assert source == "openapi-typescript ../../docs/openapi-snapshot.json"
        assert (REPO_ROOT / app_dir / output).resolve() == (
            REPO_ROOT / "packages/web-shared/src/core/api/openapi-types.ts"
        )
        assert (
            f"package-windows-portable.mjs --app {app_flag}" in pkg["scripts"]["desktop:build:win"]
        )


def test_github_workflows_are_valid_and_free_of_legacy_frontend_paths() -> None:
    workflow_dir = REPO_ROOT / ".github" / "workflows"
    workflows = sorted(workflow_dir.glob("*.yml"))
    assert len(workflows) >= 4
    for wf in workflows:
        text = wf.read_text(encoding="utf-8")
        parsed = yaml.safe_load(text)
        assert isinstance(parsed, dict)
        assert "jobs" in parsed
        assert "frontend/pnpm-lock.yaml" not in text
        assert "working-directory: frontend" not in text


def test_desktop_release_commands_and_ci_use_native_builder() -> None:
    scripts = json.loads((REPO_ROOT / "package.json").read_text(encoding="utf-8"))["scripts"]
    builder = "scripts/package-desktop.mjs"
    assert (REPO_ROOT / builder).is_file()
    for app in ("ai", "os"):
        for platform in ("win", "linux", "mac"):
            assert scripts[f"package:{app}:{platform}"] == (
                f"node {builder} --app {app} --platform {platform}"
            )
        portable = scripts[f"package:portable:win:{app}"]
        assert f"package-windows-portable.mjs --app {app}" in portable
        assert "--check" not in portable

    workflow = _load_yaml(".github/workflows/build-desktop.yml")
    commands = "\n".join(step.get("run", "") for step in workflow["jobs"]["build"]["steps"])
    assert 'pnpm run "package:$APP:$TARGET" --prepare-only' in commands
    assert 'pnpm run "package:$APP:$TARGET" --prepared --out dist/installers' in commands
    assert "electron-builder" not in commands
    upload = workflow["jobs"]["build"]["steps"][-1]["with"]
    assert upload["if-no-files-found"] == "error"
    assert upload["path"] == "dist/installers/*"


def test_windows_handoff_blocks_packaging_before_upload() -> None:
    steps = _load_yaml(".github/workflows/build-desktop.yml")["jobs"]["build"]["steps"]
    idx = next(
        i for i, step in enumerate(steps) if "verify-installed-handoff.mjs" in step.get("run", "")
    )
    gate = steps[idx]
    assert gate["if"] == "matrix.target == 'win'" and gate["shell"] == "pwsh"
    assert not gate.get("continue-on-error")
    assert idx < next(
        i for i, step in enumerate(steps) if "upload-artifact" in step.get("uses", "")
    )
    command = gate["run"]
    before, after = command.split("node scripts/verify-installed-handoff.mjs")
    assert "Get-FileHash" in before and "verify-installed-desktop.mjs" in before
    assert "--installer $exe --sha256 $sha --app $env:APP --out $report" in after
    assert "if ($LASTEXITCODE -ne 0)" in after and "Get-FileHash" in after
    assert all(
        name in after
        for name in (
            "installerSha256",
            "acknowledged",
            "replayVerified",
            "deletionVerified",
            "legacyAssetHttpStatus",
        )
    )
    assert "SIGNING" not in str(gate) and "secrets." not in str(gate)


def _write(root: Path, name: str, content: str = "fixture") -> Path:
    target = root / name
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(content, encoding="utf-8")
    return target


@pytest.fixture
def package_tree(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    monkeypatch.delenv("ECHO_APP_DIST", raising=False)
    checkout = tmp_path / "sample checkout"
    for script in (
        "scripts/package-common.mjs",
        "scripts/package-desktop.mjs",
        "scripts/package-windows-portable.mjs",
        "scripts/package-linux-portable.mjs",
        "scripts/package-macos-portable.mjs",
        "scripts/build-windows-installer.mjs",
        "scripts/windows-renderer-root.mjs",
        "packages/electron-shared/echo-shell-launcher.cjs",
        "packages/electron-shared/backend-process.cjs",
        "packages/electron-shared/desktop-assets.cjs",
        "packages/electron-shared/zero-config-bootstrap.mjs",
    ):
        (checkout / script).parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(REPO_ROOT / script, checkout / script)
    _write(
        checkout,
        "packages/electron-shared/echo-shell-host.mjs",
        "export function launchEchoShellApp(){}",
    )
    for key, relative in {
        "ECHO_SHELL_EXE": "shell/echo_shell.exe",
        "EGO_CHROME_EXE": "chrome/chrome.exe",
        "ECHO_SDK_PATH": "sdk/index.mjs",
        "ECHO_NODE_EXE": "node/node.exe",
    }.items():
        monkeypatch.setenv(key, str(_write(tmp_path, relative)))
    monkeypatch.setenv("ECHO_DATA_DIR", str(tmp_path / "data"))
    return checkout


def _node(checkout: Path, *args: str, failure: str | None = None) -> str:
    result = subprocess.run(
        ["node", *args], cwd=checkout, text=True, capture_output=True, timeout=25, check=False
    )
    if failure:
        assert result.returncode != 0
        assert failure in result.stderr + result.stdout
    else:
        assert result.returncode == 0, result.stderr
    return result.stdout


@pytest.mark.parametrize("app,folder", [("ai", "echo-ai-web"), ("os", "echo-os-desktop")])
def test_windows_package_creates_selected_app_and_verifies_integrity(
    package_tree: Path, app: str, folder: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    root = package_tree
    _write(root, f"apps/{folder}/package.json", '{"version":"7.5.3"}')
    _write(root, f"apps/{folder}/dist/index.html")
    portable = ["scripts/package-windows-portable.mjs", "--app", app]
    dest = root / "dist-portable" / f"echo-{app}-win-x64"
    _node(root, *portable, "--check")
    assert not dest.exists()
    report = json.loads(_node(root, *portable))
    assert report["packaged"]["ok"] and Path(report["packaged"]["outputDir"]) == dest
    manifest = json.loads((dest / "manifest.json").read_text(encoding="utf-8"))
    assert manifest["app"] == app and manifest["version"] == "7.5.3"
    assert manifest["sourceShellSha256"] == hashlib.sha256(b"fixture").hexdigest()
    assert manifest["runtimeVersion"] is None
    assert (dest / "runtime/node.exe").is_file()
    assert (dest / "runtime/desktop-assets.cjs").is_file()
    assert r"%DIR%runtime\node.exe" in (dest / f"launch-echo-{app}.cmd").read_text(encoding="utf-8")
    entry = dest / f"start-echo-{app}.mjs"
    assert 'appVersion: "7.5.3"' in entry.read_text(encoding="utf-8")
    _node(root, "--check", str(entry))
    installer = ["scripts/build-windows-installer.mjs", "--app", app, "--out", "inno assets"]
    monkeypatch.delenv("ECHO_FAST_INSTALLER", raising=False)
    monkeypatch.delenv("ECHO_SIGN_RELEASE", raising=False)
    data = json.loads(_node(root, *installer))
    assert data["feed"]["version"] == "7.5.3" and data["verifiedFiles"] > 0
    iss = (root / "inno assets" / data["feed"]["innoScript"]).read_text(encoding="utf-8")
    assert "Compression=lzma2\nSolidCompression=yes" in iss
    monkeypatch.setenv("ECHO_FAST_INSTALLER", "1")
    for signed, expected in (
        ("0", "zip/1\nSolidCompression=no"),
        ("1", "lzma2\nSolidCompression=yes"),
    ):
        monkeypatch.setenv("ECHO_SIGN_RELEASE", signed)
        alt = f"preview-{signed}"
        _node(root, *installer[:-1], alt)
        script = (root / alt / data["feed"]["innoScript"]).read_text(encoding="utf-8")
        assert f"Compression={expected}" in script
    assert "Uninstallable=not IsIsolated" in iss
    assert "CreateUninstallRegKey=not IsIsolated" in iss
    assert "{param:ECHOISOLATED|0}" in iss
    assert "WizardSilent and (IsolatedDir <> '')" in iss
    assert "CompareText(GetShortName(ParentDir), GetShortName(TempRoot))" in iss
    assert "DirExists(Requested) or FileExists(Requested)" in iss
    assert "CompareText(Expected, Selected)" in iss
    assert "[Run]" not in iss
    icons = iss.split("[Icons]\n", 1)[1].split("\n\n", 1)[0].splitlines()
    assert icons and all("Check: not IsIsolated" in line for line in icons)
    assert "[Registry]" not in iss and "uninsdeletekey" not in iss
    ps = (root / "inno assets" / data["feed"]["installerScript"]).read_text(encoding="utf-8")
    assert "HKCU:" not in ps
    policy = f"Check-Echo{app.upper()}.ps1"
    assert f'Source: "{policy}"; Flags: dontcopy' in iss
    assert f"ExtractTemporaryFile('{policy}')" in iss
    assert "if not IsIsolated then begin" in iss and "ExitCode <> 0" in iss
    assert ps.index(policy) < ps.index("Copy-Item")
    assert (root / "inno assets" / policy).is_file()
    _node(root, *installer, "--verify-only")
    _write(dest, "app-dist/index.html", "changed")
    _node(root, *installer, "--verify-only", failure="SHA-256 mismatch")
    _write(dest, "lean-browser/Chrome-bin/chrome.exe", "")
    _node(root, str(entry), "--doctor", failure="Missing or empty bundle file")


@pytest.mark.skipif(not shutil.which("powershell.exe"), reason="Windows PowerShell only")
def test_windows_existing_target_is_checked_before_any_write(package_tree: Path) -> None:
    root = package_tree
    _write(root, "apps/echo-ai-web/package.json", '{"version":"7.5.3"}')
    _write(root, "apps/echo-ai-web/dist/index.html")
    _node(root, "scripts/package-windows-portable.mjs", "--app", "ai")
    _node(root, "scripts/build-windows-installer.mjs", "--app", "ai", "--out", "test assets")
    policy = root / "test assets" / "Check-EchoAI.ps1"
    target = root / "new folder" / "Echo AI"

    def preflight(allowed: bool) -> None:
        result = subprocess.run(
            [
                "powershell.exe",
                "-NoProfile",
                "-NonInteractive",
                "-ExecutionPolicy",
                "RemoteSigned",
                "-File",
                str(policy),
                "-InstallDir",
                str(target),
            ],
            capture_output=True,
            timeout=20,
            check=False,
        )
        assert (result.returncode == 0) is allowed, result.stderr

    preflight(True)
    assert not target.exists()
    target.mkdir(parents=True)
    preflight(True)
    sentinel = _write(target, "preserve.txt", "original")
    preflight(False)
    installed = _write(target, "manifest.json", "{not json")
    preflight(False)
    previous = json.loads(
        (root / "dist-portable/echo-ai-win-x64/manifest.json").read_text(encoding="utf-8")
    )
    for changes, allowed in [
        ({"version": "7.4.99"}, True),
        ({"version": "7.10.0"}, False),
        ({"version": "bogus"}, False),
        ({"name": "echo-os-desktop"}, False),
        ({"app": "os"}, False),
        ({"arch": "arm64"}, False),
        ({"platform": "linux"}, False),
        ({"zeroElectron": False}, False),
        ({"rendererSha256": None}, False),
        ({"rendererSha256": "A" * 64}, False),
        ({"rendererSha256": "a" * 64}, True),
        ({}, True),
    ]:
        installed.write_text(json.dumps({**previous, **changes}), encoding="utf-8")
        preflight(allowed)
    # Pre-monorepo Windows builds had a product name but no short app identifier.
    previous.pop("app")
    installed.write_text(json.dumps(previous), encoding="utf-8")
    preflight(True)
    outside = _write(root, "unrelated/keep", "unrelated")
    _node(
        root,
        "-e",
        "require('node:fs').symlinkSync(process.argv[1], process.argv[2], 'junction')",
        str(outside.parent),
        str(target / "runtime"),
    )
    preflight(False)
    assert sentinel.read_text(encoding="utf-8") == "original"
    assert outside.read_text(encoding="utf-8") == "unrelated"


def test_windows_package_refuses_missing_assets_and_unrelated_output(package_tree: Path) -> None:
    root = package_tree
    _write(root, "apps/echo-ai-web/package.json", '{"version":"1.0.0"}')
    args = ["scripts/package-windows-portable.mjs", "--app", "ai", "--out", "output"]
    _node(root, *args, failure="missing artifacts")
    assert not (root / "output").exists()
    _write(root, "apps/echo-ai-web/dist/index.html")
    marker = _write(root, "output/original.txt")
    _node(root, *args, failure="Refusing to overwrite")
    assert marker.read_text(encoding="utf-8") == "fixture"
    _node(root, "scripts/package-windows-portable.mjs", "--app", "typo", failure="Expected --app")


def test_override_uses_isolated_frontend_build(
    package_tree: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    root = package_tree
    _write(root, "apps/echo-ai-web/package.json", '{"version":"1.2.3"}')
    _write(root, "apps/echo-ai-web/dist/index.html", "old")
    override = _write(root, "isolated dist/index.html", "new")
    monkeypatch.setenv("ECHO_APP_DIST", str(override.parent))
    args = ["scripts/package-windows-portable.mjs", "--app", "ai", "--out", "output"]
    _node(root, *args)
    assert (root / "output/app-dist/index.html").read_text(encoding="utf-8") == "new"
    override.write_bytes(b"")
    _node(root, *args, failure="missing artifacts")


def test_installer_preflight_rejects_missing_backend_or_wrong_engine(
    package_tree: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    root = package_tree
    platform, arch = _node(root, "-p", "process.platform+' '+process.arch").split()
    target = {"win32": "win", "darwin": "mac", "linux": "linux"}[platform]
    exe = ".exe" if target == "win" else ""
    tools = _write(root, "tools/build-tool")
    monkeypatch.setenv("ECHO_ISCC", str(tools))
    monkeypatch.setenv("ECHO_APPIMAGETOOL", str(tools))
    monkeypatch.setenv("ECHO_SHELL_EXE", str(_write(root, "shell/echo_shell" + exe)))
    _write(
        root,
        "apps/echo-ai-web/package.json",
        '{"version":"8.4.6","devDependencies":{"@openai/codex":"1.2.3"}}',
    )
    _write(root, "apps/echo-ai-web/dist/index.html")
    engine = _write(root, "codex/echo-codex-bundle.json", "{}")
    _write(root, "codex/bin/codex" + exe)
    monkeypatch.setenv("ECHO_CODEX_BUNDLE_DIR", str(engine.parent))
    backend = root / ("echo-backend" + exe)
    monkeypatch.setenv("ECHO_BACKEND_EXE", str(backend))
    command = ["scripts/package-desktop.mjs", "--app", "ai", "--platform", target, "--check"]
    _node(root, *command, failure="Missing or empty package inputs")
    backend.write_bytes(b"backend")
    _node(root, *command, failure="Codex target/version mismatch")
    engine.write_text(
        json.dumps({"version": "1.2.3", "platformPackage": f"@openai/codex-{platform}-{arch}"}),
        encoding="utf-8",
    )
    _node(root, *command)
    assert not (root / "apps/echo-ai-web/release").exists()


@pytest.mark.parametrize("app,folder", [("ai", "echo-ai-web"), ("os", "echo-os-desktop")])
def test_installed_entry_owns_only_local_backend(
    package_tree: Path, app: str, folder: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    root = package_tree
    platform, arch = _node(root, "-p", "process.platform+' '+process.arch").split()
    suffix = ".exe" if platform == "win32" else ""
    if platform == "win32":
        root = package_tree / ".stage-abc123/bundle"
        root.mkdir(parents=True)
    shutil.copyfile(REPO_ROOT / "scripts/package-installed-entry.mjs", root / "entry.mjs")
    _write(
        root,
        "manifest.json",
        json.dumps(dict(app=app, version="1.2.3", platform=platform, arch=arch)),
    )
    _write(
        root,
        "runtime/echo-shell-host.mjs",
        """
      import fs from "node:fs";
      export function launchEchoShellApp(opts) {
        console.log(JSON.stringify(opts));
        return {ok:true};
      }
    """,
    )
    for relative in (
        "backend/echo-backend" + suffix,
        "codex/bin/codex" + suffix,
        "runtime/node" + suffix,
        "echo-runtime/echo_shell" + suffix,
        "echo-sdk/index.mjs",
        "app-dist/index.html",
        "lean-browser/Chrome-bin/chrome.exe",
        "skills.lock.json",
        "agents/default.md",
        "prompts/example",
        "protocols/example",
        "resources/assets",
        "extensions/example",
        ".echo/plugins/.keep",
    ):
        _write(root, relative)
    _write(root, "codex/echo-codex-bundle.json", '{"version":"1.2.3"}')
    shutil.copyfile(
        REPO_ROOT / f"apps/{folder}/electron/desktop-config.cjs",
        root / "runtime/desktop-config.cjs",
    )
    shutil.copyfile(
        package_tree / "packages/electron-shared/zero-config-bootstrap.mjs",
        root / "runtime/zero-config-bootstrap.mjs",
    )
    shutil.copyfile(
        REPO_ROOT / "packaging/desktop/config.desktop.yaml", root / "config.desktop.yaml"
    )
    renderer = root / "app-dist"
    if platform == "win32":
        _node(
            package_tree,
            "--input-type=module",
            "-e",
            "import { stageWindowsRenderer } from './scripts/windows-renderer-root.mjs'; "
            "stageWindowsRenderer(process.argv[1]);",
            str(root),
        )
        assert not renderer.exists()
        manifest = json.loads((root / "manifest.json").read_text(encoding="utf-8"))
        renderer = root / ("ui-" + manifest["rendererSha256"])
        _write(root, "app-dist/index.html", "legacy")
        _write(root, "ui-" + "0" * 64 + "/index.html", "other")
    monkeypatch.delenv("ECHO_BACKEND_URL", raising=False)
    local = json.loads(_node(root, "entry.mjs"))
    assert Path(local["distDir"]) == renderer
    assert local["autoStartBackend"] is True
    assert local["backendArgs"][0:2] == ["serve", "--config"]
    assert local["backendArgs"][-4:] == [
        "--host",
        "127.0.0.1",
        "--port",
        "8310" if app == "ai" else "8000",
    ]
    config = Path(local["backendArgs"][2])
    assert "__ECHO_DESKTOP_ACCOUNT_JWT_SECRET__" not in config.read_text(encoding="utf-8")
    monkeypatch.setenv("ECHO_BACKEND_URL", "http://127.0.0.1:9283")
    external = json.loads(_node(root, "entry.mjs"))
    assert external["autoStartBackend"] is False
    assert external["backendBaseURL"] == "http://127.0.0.1:9283"
    _node(root, "entry.mjs", "--smoke", failure="handoff check")
    if platform == "win32":
        _write(renderer, "index.html", "changed")
        _node(root, "entry.mjs", "--doctor", failure="renderer SHA-256 mismatch")


@pytest.mark.parametrize("platform", ["macos", "linux"])
def test_unix_package_versions_and_missing_shell(
    package_tree: Path, monkeypatch: pytest.MonkeyPatch, platform: str
) -> None:
    root = package_tree
    _write(root, "apps/echo-ai-web/package.json", '{"version":"8.4.6"}')
    _write(root, "apps/echo-ai-web/dist/index.html")
    shell = _write(root, "shell/echo_shell")
    monkeypatch.setenv("ECHO_SHELL_EXE", str(shell))
    command = [f"scripts/package-{platform}-portable.mjs", "--app=ai", "--arch=x64", "--out", "out"]
    _node(root, *command)
    dest = root / "out"
    if platform == "macos":
        contents = dest / "Echo AI.app/Contents"
        assert "8.4.6" in (contents / "Info.plist").read_text(encoding="utf-8")
        dest = contents / "Resources"
    assert json.loads((dest / "manifest.json").read_text(encoding="utf-8"))["version"] == "8.4.6"
    assert 'appVersion: "8.4.6"' in (dest / "start-echo-ai.mjs").read_text(encoding="utf-8")
    shell.write_bytes(b"")
    _node(root, *command, "--check", failure='"echoShellExecutable": false')


def test_native_kit_digest_and_required_files(tmp_path: Path) -> None:
    extract = runpy.run_path(str(REPO_ROOT / "packaging/desktop/prepare_runtime.py"))["extract"]
    archive = tmp_path / "kit.tar.gz"
    with tarfile.open(archive, "w:gz") as out:
        for name in ("echo-runtime/echo_shell", "echo-sdk/index.mjs", "appimagetool"):
            info = tarfile.TarInfo(name)
            info.size = 1
            out.addfile(info, io.BytesIO(b"x"))
    digest = hashlib.sha256(archive.read_bytes()).hexdigest()
    with pytest.raises(ValueError, match="SHA-256 mismatch"):
        extract(archive, "0" * 64, tmp_path / "bad", "linux")
    assert not (tmp_path / "bad").exists()
    paths = extract(archive, digest, tmp_path / "good", "linux")
    assert paths["ECHO_APPIMAGETOOL"].read_bytes() == b"x"
    with pytest.raises(ValueError, match="missing or empty"):
        extract(archive, digest, tmp_path / "missing", "win32")
