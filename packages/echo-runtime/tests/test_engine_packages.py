"""Engines installed from the store: pins, downloads, unpacking, resolution, API."""

from __future__ import annotations

import base64
import hashlib
import io
import json
import os
import subprocess
import tarfile
import zipfile
from dataclasses import replace
from pathlib import Path

import httpx
import pytest

from runtime.execution.codex_backend.command import resolve_codex_app_server_command
from runtime.execution.codex_backend.types import ConfigurationError
from runtime.execution.engine_packages import installer as installer_module
from runtime.execution.engine_packages import lock, store
from runtime.execution.engine_packages import status as status_module
from runtime.execution.engine_packages.installer import (
    EngineInstaller,
    EngineInstallError,
    _SourceFailed,
    download,
    unpack,
)
from runtime.execution.engine_packages.lock import ENGINES, EngineArtifact, EngineSpec
from runtime.execution.engine_packages.status import engine_status
from runtime.execution.engine_packages.versions import release_folder

ROOT = Path(__file__).resolve().parents[1]
ELF = bytes.fromhex("7f454c46") + b"\x02\x01\x01" + b"\x00" * 64


def test_pins_match_the_desktop_bundle():
    """The store installs exactly what the full offline installer bundles."""
    from tests._repo_paths import repo_path

    package = json.loads(repo_path("frontend", "package.json").read_text(encoding="utf-8"))
    codex = ENGINES["codex"]
    assert package["devDependencies"]["@openai/codex"] == codex.version
    pnpm_lock = repo_path("frontend", "pnpm-lock.yaml").read_text(encoding="utf-8")
    for key, artifact in codex.platforms.items():
        entry = f"  '@openai/codex@{codex.version}-{key}':\n    resolution: {{integrity: "
        assert f"{entry}{artifact.integrity}}}" in pnpm_lock, key
        assert artifact.upstream.endswith(f"/codex-{codex.version}-{key}.tgz")
        assert artifact.exclude == ("codex-resources/voice",)

    opencode_lock = json.loads(
        repo_path("frontend", "electron", "opencode-runtime-lock.json").read_text(encoding="utf-8")
    )
    opencode = ENGINES["opencode"]
    assert opencode.version == opencode_lock["version"]
    assert set(opencode.platforms) == set(opencode_lock["platforms"])
    for key, artifact in opencode.platforms.items():
        pinned = opencode_lock["platforms"][key]
        assert artifact.upstream == pinned["url"]
        assert artifact.integrity == f"sha256:{pinned['sha256']}"
        assert artifact.members == (pinned["executable"],)
        assert artifact.magic == pinned["executableMagic"]


def _codex_tarball(*, extra: dict[str, bytes] | None = None) -> bytes:
    root = "package/vendor/x86_64-unknown-linux-musl"
    files = {
        f"{root}/bin/codex": ELF,
        f"{root}/codex-path/rg": ELF,
        f"{root}/codex-package.json": b"{}",
        f"{root}/codex-resources/voice/bin/codex-voice-host": ELF,
        "package/package.json": b"{}",
        **(extra or {}),
    }
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode="w:gz") as bundle:
        for name, data in files.items():
            info = tarfile.TarInfo(name)
            info.size = len(data)
            info.mode = 0o755
            bundle.addfile(info, io.BytesIO(data))
    return buffer.getvalue()


def _sri(data: bytes) -> str:
    return "sha512-" + base64.b64encode(hashlib.sha512(data).digest()).decode()


def _fake_codex(monkeypatch, data: bytes) -> EngineArtifact:
    artifact = replace(
        ENGINES["codex"].platforms["linux-x64"], integrity=_sri(data), size=len(data)
    )
    spec = replace(ENGINES["codex"], platforms={"linux-x64": artifact})
    monkeypatch.setitem(lock.ENGINES, "codex", spec)
    monkeypatch.setattr(lock, "platform_key", lambda: "linux-x64")
    monkeypatch.setattr(store, "platform_key", lambda: "linux-x64")
    monkeypatch.setattr(installer_module, "platform_key", lambda: "linux-x64")
    monkeypatch.setattr(status_module, "platform_key", lambda: "linux-x64")
    return artifact


@pytest.fixture()
def engines_dir(tmp_path, monkeypatch):
    root = tmp_path / "engines"
    monkeypatch.setenv("ECHO_ENGINES_DIR", str(root))
    monkeypatch.delenv("ECHO_ENGINES_STRICT", raising=False)
    monkeypatch.delenv("ECHO_CODEX_EXECUTABLE", raising=False)
    monkeypatch.delenv("ECHO_OPENCODE_BIN", raising=False)
    return root


def _serving(data: bytes, failing: set[str] = frozenset()):
    seen: list[str] = []

    def fetch(url, destination, artifact, progress, *, min_rate=None):
        seen.append(url)
        if any(part in url for part in failing):
            raise _SourceFailed("unreachable")
        destination.write_bytes(data)
        progress(len(data))

    return fetch, seen


def test_install_falls_back_to_upstream_and_becomes_the_codex_used(engines_dir, monkeypatch):
    data = _codex_tarball()
    _fake_codex(monkeypatch, data)
    fetch, seen = _serving(data, failing={"ai.echo-age.com"})
    job = EngineInstaller(fetch=fetch).install_now("codex")

    assert (job.state, job.source, job.error) == ("done", "upstream", None)
    assert "ai.echo-age.com/marketplace/engines/codex/0.162.0/" in seen[0]
    assert seen[1].startswith("https://registry.npmjs.org/")
    installed = release_folder(engines_dir, "codex")
    assert (installed / "bin" / "codex").read_bytes() == ELF
    assert not (installed / "codex-resources" / "voice").exists()
    manifest = json.loads((installed / "echo-engine.json").read_text(encoding="utf-8"))
    assert manifest["source"] == "upstream"
    assert manifest["files"]["bin/codex"]["sha256"] == hashlib.sha256(ELF).hexdigest()
    assert not (engines_dir / ".staging").exists() or not any((engines_dir / ".staging").iterdir())

    command = resolve_codex_app_server_command()
    assert Path(command[0]) == installed / "bin" / "codex"
    status = engine_status("codex", EngineInstaller(fetch=fetch))
    assert (status["state"], status["source"], status["can_uninstall"]) == (
        "ready",
        "installed",
        True,
    )


def test_a_failed_update_keeps_the_previous_engine(engines_dir, monkeypatch):
    data = _codex_tarball()
    _fake_codex(monkeypatch, data)
    good, _ = _serving(data)
    EngineInstaller(fetch=good).install_now("codex")
    before = (release_folder(engines_dir, "codex") / "echo-engine.json").read_bytes()

    broken, seen = _serving(b"", failing={"https://"})
    job = EngineInstaller(fetch=broken).install_now("codex")
    assert (job.state, job.error) == ("failed", "download_failed")
    assert len(seen) == 2
    assert (release_folder(engines_dir, "codex") / "echo-engine.json").read_bytes() == before


def test_incompatible_codex_update_fails_before_publish_and_keeps_previous(
    engines_dir, monkeypatch
):
    from runtime.execution.codex_backend import feature_support
    from runtime.execution.codex_backend.security import CodexSecurityError
    from runtime.execution.engine_packages import installer as installer_module
    from runtime.execution.engine_packages import releases

    data = _codex_tarball()
    artifact = _fake_codex(monkeypatch, data)
    good, _ = _serving(data)
    installer = EngineInstaller(fetch=good)
    installer.install_now("codex")
    before = (release_folder(engines_dir, "codex") / "echo-engine.json").read_bytes()

    monkeypatch.setattr(releases, "verify", lambda *_args: None)
    checked: list[str] = []

    def fail_compat(exe: str) -> None:
        checked.append(exe)
        raise CodexSecurityError("unsafe effective Codex configuration: unknown feature")

    monkeypatch.setattr(feature_support, "verify_codex_sidecar_compatibility", fail_compat)
    spec = replace(ENGINES["codex"], version="0.999.0")
    job = installer_module.InstallJob(engine="codex", version=spec.version)
    installer._run(job, spec, artifact, verify=True)

    assert len(checked) == 1
    assert (job.state, job.error) == ("failed", "install_failed")
    assert (release_folder(engines_dir, "codex") / "echo-engine.json").read_bytes() == before
    assert not (engines_dir / ".staging").exists() or not any((engines_dir / ".staging").iterdir())


def test_uninstall_removes_only_the_store_install(engines_dir, monkeypatch):
    data = _codex_tarball()
    _fake_codex(monkeypatch, data)
    fetch, _ = _serving(data)
    installer = EngineInstaller(fetch=fetch)
    installer.install_now("codex")
    assert installer.uninstall("codex") is True
    assert not (release_folder(engines_dir, "codex")).exists()
    assert installer.uninstall("codex") is False
    with pytest.raises(EngineInstallError):
        installer.uninstall("not-an-engine")


def test_strict_desktop_never_uses_the_host_path(engines_dir, monkeypatch):
    from runtime.execution import opencode_backend
    from runtime.execution.codex_backend import command as command_module

    monkeypatch.setattr(command_module, "_resolve_codex_command", lambda name: "/usr/bin/codex")
    monkeypatch.setattr(opencode_backend.shutil, "which", lambda name: "/usr/bin/opencode")
    assert resolve_codex_app_server_command()[0] == "/usr/bin/codex"

    monkeypatch.setenv("ECHO_ENGINES_STRICT", "1")
    with pytest.raises(ConfigurationError):
        resolve_codex_app_server_command()
    assert opencode_backend.executable() is None
    readiness = opencode_backend.inspect_readiness(None)
    assert readiness["available"] is False
    assert readiness["reason_code"] in {"not_installed", "executable_unavailable"}


def test_unpack_refuses_links_and_escapes(tmp_path):
    artifact = replace(ENGINES["codex"].platforms["linux-x64"])
    for name in ("package/vendor/x86_64-unknown-linux-musl/../../../evil",):
        data = _codex_tarball(extra={name: b"x"})
        archive = tmp_path / "escape.tgz"
        archive.write_bytes(data)
        with pytest.raises(EngineInstallError):
            unpack(archive, artifact, tmp_path / "out-escape")

    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode="w:gz") as bundle:
        info = tarfile.TarInfo("package/vendor/x86_64-unknown-linux-musl/bin/codex")
        info.type = tarfile.SYMTYPE
        info.linkname = "/bin/sh"
        bundle.addfile(info)
    archive = tmp_path / "link.tgz"
    archive.write_bytes(buffer.getvalue())
    with pytest.raises(EngineInstallError):
        unpack(archive, artifact, tmp_path / "out-link")


def test_unpack_checks_the_executable_format(tmp_path):
    artifact = ENGINES["opencode"].platforms["win32-x64"]
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as bundle:
        bundle.writestr("opencode.exe", b"not a program")
        bundle.writestr("README.md", b"skipped")
    archive = tmp_path / "opencode.zip"
    archive.write_bytes(buffer.getvalue())
    with pytest.raises(EngineInstallError):
        unpack(archive, artifact, tmp_path / "bad")

    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as bundle:
        bundle.writestr("opencode.exe", b"MZ" + b"\x00" * 64)
        bundle.writestr("README.md", b"skipped")
    archive.write_bytes(buffer.getvalue())
    files = unpack(archive, artifact, tmp_path / "good")
    assert set(files) == {"opencode.exe"}


def _client(routes: dict[str, httpx.Response]) -> httpx.Client:
    def handler(request: httpx.Request) -> httpx.Response:
        return routes.get(str(request.url), httpx.Response(404))

    return httpx.Client(transport=httpx.MockTransport(handler), follow_redirects=False)


def test_download_accepts_only_the_pinned_archive_from_known_hosts(tmp_path):
    data = b"pinned engine archive"
    artifact = EngineArtifact(
        asset="engine.tgz",
        upstream="https://github.com/example/engine.tgz",
        integrity="sha256:" + hashlib.sha256(data).hexdigest(),
        size=len(data),
        archive="tar.gz",
        root="",
        entrypoint="engine",
        magic="7f454c46",
    )
    start = "https://github.com/example/engine.tgz"
    cdn = "https://release-assets.githubusercontent.com/engine.tgz"
    target = tmp_path / "engine.tgz"
    received: list[int] = []

    redirect = httpx.Response(302, headers={"location": cdn})
    download(
        start,
        target,
        artifact,
        received.append,
        client=_client({start: redirect, cdn: httpx.Response(200, content=data)}),
    )
    assert target.read_bytes() == data and received[-1] == len(data)

    elsewhere = httpx.Response(302, headers={"location": "https://evil.example/engine.tgz"})
    with pytest.raises(_SourceFailed):
        download(start, target, artifact, received.append, client=_client({start: elsewhere}))
    with pytest.raises(_SourceFailed):
        download(
            start,
            target,
            artifact,
            received.append,
            client=_client({start: httpx.Response(200, content=b"x" * len(data))}),
        )
    with pytest.raises(_SourceFailed):
        download(
            start,
            target,
            artifact,
            received.append,
            client=_client({start: httpx.Response(200, content=data + b"!")}),
        )
    with pytest.raises(_SourceFailed):
        download(
            "http://github.com/example/engine.tgz",
            target,
            artifact,
            received.append,
            client=_client({}),
        )


def test_engines_api_lists_installs_and_requires_admin(engines_dir, monkeypatch):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from runtime.sensing.gateway.engine_packages_router import create_engine_packages_router

    data = _codex_tarball()
    _fake_codex(monkeypatch, data)
    fetch, _ = _serving(data)
    installer = EngineInstaller(fetch=fetch)
    monkeypatch.setattr(installer, "start", lambda engine_id: installer.install_now(engine_id))
    app = FastAPI()
    app.include_router(create_engine_packages_router(installer=installer))
    client = TestClient(app)

    listed = client.get("/api/engines").json()["engines"]
    codex = next(item for item in listed if item["id"] == "codex")
    assert codex["state"] in {"not_installed", "ready"}
    assert codex["download_size"] == len(data)

    installed = client.post("/api/engines/codex/install").json()
    assert (installed["state"], installed["source"]) == ("ready", "installed")
    assert installed["job"]["state"] == "done"
    assert client.post("/api/engines/nope/install").status_code == 404
    removed = client.delete("/api/engines/codex").json()
    assert removed["installed_version"] is None

    locked = FastAPI()
    locked.include_router(create_engine_packages_router(require_auth=True, installer=installer))
    assert TestClient(locked).post("/api/engines/codex/install").status_code == 401


def test_installed_engine_version_is_independent_of_desktop_pin(engines_dir, monkeypatch):
    data = _codex_tarball()
    _fake_codex(monkeypatch, data)
    fetch, _ = _serving(data)
    EngineInstaller(fetch=fetch).install_now("codex")
    manifest_path = release_folder(engines_dir, "codex") / "echo-engine.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    manifest["version"] = "0.100.0"
    manifest_path.write_text(json.dumps(manifest), encoding="utf-8")

    assert store.installed_executable("codex") is not None
    status = engine_status("codex", EngineInstaller(fetch=fetch))
    assert status["update_available"] is False
    assert status["installed_version"] == "0.100.0"


def test_engine_spec_mirror_layout():
    spec = EngineSpec(id="codex", name="Codex", version="1.2.3", license="x", homepage="h")
    artifact = ENGINES["codex"].platforms["win32-x64"]
    assert spec.mirror_url(artifact) == (
        "https://ai.echo-age.com/marketplace/engines/codex/1.2.3/codex-0.162.0-win32-x64.tgz"
    )


def test_a_slow_mirror_gives_way_to_the_official_source(engines_dir, monkeypatch):
    """The mirror sits on a 1 Mbps link: never make people wait on it."""

    data = _codex_tarball()
    _fake_codex(monkeypatch, data)
    calls: list[tuple[str, float | None]] = []

    def fetch(url, destination, artifact, progress, *, min_rate=None):
        calls.append((url.split("/")[2], min_rate))
        if "ai.echo-age.com" in url and min_rate is not None:
            raise installer_module._SourceTooSlow("0.13 MB/s")
        if "registry.npmjs.org" in url and fail_upstream:
            raise _SourceFailed("blocked")
        destination.write_bytes(data)

    fail_upstream = False
    job = EngineInstaller(fetch=fetch).install_now("codex")
    assert (job.state, job.source) == ("done", "upstream")
    assert calls == [
        ("ai.echo-age.com", installer_module.MIRROR_MIN_RATE),
        ("registry.npmjs.org", None),
    ]

    # Without the official source, the slow mirror still finishes the job.
    calls.clear()
    fail_upstream = True
    job = EngineInstaller(fetch=fetch).install_now("codex")
    assert (job.state, job.source) == ("done", "mirror")
    assert calls[-1] == ("ai.echo-age.com", None)


def test_download_stops_a_source_slower_than_the_minimum_rate(tmp_path):
    data = b"x" * 3
    artifact = EngineArtifact(
        asset="engine.tgz",
        upstream="https://github.com/example/engine.tgz",
        integrity="sha256:" + hashlib.sha256(data).hexdigest(),
        size=len(data),
        archive="tar.gz",
        root="",
        entrypoint="engine",
        magic="7f454c46",
    )
    url = "https://ai.echo-age.com/marketplace/engines/x/1/engine.tgz"
    ticks = iter([0.0, 20.0, 40.0, 60.0])

    def chunks(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, content=iter([b"x", b"x", b"x"]))

    client = httpx.Client(transport=httpx.MockTransport(chunks))
    with pytest.raises(installer_module._SourceTooSlow):
        download(
            url,
            tmp_path / "a",
            artifact,
            lambda _n: None,
            client=client,
            min_rate=1_000_000,
            clock=lambda: next(ticks),
        )
    # The same source at any speed is accepted when nothing faster worked.
    download(url, tmp_path / "b", artifact, lambda _n: None, client=client)
    assert (tmp_path / "b").read_bytes() == data


def test_npm_engine_install_omits_prefer_offline_and_retries_etarget(
    tmp_path,
    monkeypatch,
):
    from types import SimpleNamespace

    from runtime.execution.engine_packages import node_runtime, releases

    calls: list[list[str]] = []

    def fake_run(cmd, **_kwargs):
        calls.append(list(cmd))
        if len(calls) == 1:
            return SimpleNamespace(
                returncode=1,
                stdout=b"",
                stderr=b"npm error code ETARGET\nnpm error notarget No matching version found",
            )
        dest = tmp_path / "dest"
        (dest / "node_modules" / "@tencent-ai" / "codebuddy-code" / "bin").mkdir(
            parents=True,
            exist_ok=True,
        )
        (dest / "node_modules" / "@tencent-ai" / "codebuddy-code" / "bin" / "codebuddy").write_text(
            "console.log('ok')\n",
            encoding="utf-8",
        )
        (dest / "node_modules" / "@tencent-ai" / "codebuddy-code" / "package.json").write_text(
            '{"name":"@tencent-ai/codebuddy-code","version":"2.188.0"}',
            encoding="utf-8",
        )
        (dest / "package-lock.json").write_text(
            json.dumps(
                {
                    "packages": {
                        "node_modules/@tencent-ai/codebuddy-code": {
                            "version": "2.188.0",
                            "integrity": "sha512-abc",
                            "resolved": f"{releases.REGISTRY}/@tencent-ai/codebuddy-code/-/c.tgz",
                        }
                    }
                }
            ),
            encoding="utf-8",
        )
        return SimpleNamespace(returncode=0, stdout=b"", stderr=b"")

    dest = tmp_path / "dest"
    dest.mkdir()
    monkeypatch.setattr(node_runtime, "ensure_runtime", lambda: ("node", ["npm"]))
    monkeypatch.setattr(releases.subprocess, "run", fake_run)
    monkeypatch.setattr(releases, "verify", lambda *_args, **_kwargs: None)

    entry, _files = releases.install_codebuddy(
        dest,
        {"version": "2.188.0", "dist": {"integrity": "sha512-abc"}},
    )
    assert entry == "node_modules/@tencent-ai/codebuddy-code/bin/codebuddy"
    assert len(calls) == 2
    assert "--prefer-offline" not in calls[0]
    assert "--prefer-online" not in calls[0]
    assert "--prefer-online" in calls[1]

    # When retry still fails, stderr details are surfaced in RuntimeError.
    def always_fail(cmd, **_kwargs):
        return SimpleNamespace(returncode=1, stdout=b"", stderr=b"npm error ETARGET still missing")

    monkeypatch.setattr(releases.subprocess, "run", always_fail)
    with pytest.raises(RuntimeError, match="ETARGET still missing"):
        releases._run_npm_install(["npm"], ["install"], dest, {})


def test_verify_includes_stdin_devnull_and_ntstatus_detail(monkeypatch):
    from types import SimpleNamespace

    from runtime.execution.engine_packages import releases

    seen_kwargs: list[dict[str, object]] = []

    def fake_run(_cmd, **kwargs):
        seen_kwargs.append(kwargs)
        return SimpleNamespace(
            returncode=3221225794,
            stdout=b"",
            stderr=b"dll init failed\n",
        )

    monkeypatch.setattr(releases.os, "name", "nt")
    monkeypatch.setattr(releases.subprocess, "CREATE_NO_WINDOW", 0x08000000, raising=False)
    monkeypatch.setattr(releases.subprocess, "run", fake_run)

    with pytest.raises(ValueError) as exc_info:
        releases.verify(["codex.exe"], "0.174.0")

    assert seen_kwargs and seen_kwargs[0]["stdin"] is subprocess.DEVNULL
    message = str(exc_info.value)
    assert message.startswith("engine version smoke test failed")
    assert "3221225794 (0xC0000142)" in message
    assert "dll init failed" in message

    code, detail = installer_module._classify_install_error(
        exc_info.value, default_code="update_failed"
    )
    assert code == "verify_failed"
    assert detail is not None and "0xC0000142" in detail


def test_download_transitions_state_and_reports_content_length(engines_dir, monkeypatch):
    data = _codex_tarball()
    pinned = _fake_codex(monkeypatch, data)
    artifact = replace(pinned, size=0)
    spec = replace(ENGINES["codex"], version="0.174.0", platforms={"linux-x64": artifact})
    job = installer_module.InstallJob(engine="codex", version=spec.version, state="checking")
    observed: list[tuple[str, str | None, int]] = []

    class _FakeResponse:
        def __init__(self, url: str):
            self._url = url
            self.status_code = 404 if "ai.echo-age.com" in url else 200
            self.headers = {"content-length": str(len(data))} if self.status_code == 200 else {}

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

        def iter_bytes(self, _chunk_size: int):
            observed.append((job.state, job.source, job.total))
            mid = len(data) // 2
            yield data[:mid]
            yield data[mid:]

    class _FakeClient:
        def __init__(self, **_kwargs):
            pass

        def stream(self, _method: str, url: str):
            return _FakeResponse(url)

        def close(self):
            pass

    monkeypatch.setattr(httpx, "Client", _FakeClient)

    EngineInstaller()._run(job, spec, artifact, verify=False)

    assert observed == [("downloading", "upstream", len(data))]
    assert (job.state, job.source, job.received, job.total, job.error) == (
        "done",
        "upstream",
        len(data),
        len(data),
        None,
    )


@pytest.mark.skipif(os.name != "nt", reason="Windows MIC test")
def test_ensure_windows_medium_integrity_clears_inherited_low_il(tmp_path):
    low_parent = tmp_path / "low_parent"
    low_parent.mkdir()
    # icacls localizes its output, so on a non-UTF-8 Windows (e.g. zh-CN, GBK)
    # `text=True` raises UnicodeDecodeError before any assertion can run.
    # Production callers keep bytes mode for exactly this reason; read bytes
    # here and decode leniently so the integrity-level check stays locale-proof.
    icacls_res = subprocess.run(
        ["icacls", str(low_parent), "/setintegritylevel", "(OI)(CI)L"],
        capture_output=True,
        check=True,
    )
    assert icacls_res.returncode == 0

    subdir = low_parent / "staging"
    subdir.mkdir()
    installer_module._ensure_windows_medium_integrity(subdir)

    probe = subdir / "probe.exe"
    probe.write_bytes(b"MZ")
    acl_out = subprocess.check_output(["icacls", str(probe)]).decode(
        "utf-8", errors="replace"
    )
    assert "Medium Mandatory Level" in acl_out
    assert "Low Mandatory Level" not in acl_out
