"""Official stable release discovery, independent of the desktop version."""

from __future__ import annotations

import base64
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
import urllib.request
from dataclasses import replace
from pathlib import Path
from urllib.parse import quote

import httpx

from .acp_catalog import MANAGED_ACP_SPECS as _MANAGED_ACP_SPECS
from .lock import ENGINES, EngineArtifact, platform_key

PACKAGES = {
    "codex": "@openai/codex",
    "opencode": "opencode-ai",
    "codebuddy": "@tencent-ai/codebuddy-code",
    "dsh": "@deepseek-ai/dsh",
    **{
        spec.id: spec.package
        for spec in _MANAGED_ACP_SPECS.values()
        if spec.delivery == "npm" and spec.package
    },
}
_ALLOW_PRERELEASE_ENGINES = frozenset({"dsh"})
REGISTRY = "https://registry.npmjs.org"
ANTIGRAVITY_MANIFEST_BASE = (
    "https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests"
)
ANTIGRAVITY_DOWNLOAD_PREFIX = "https://storage.googleapis.com/antigravity-public/antigravity-cli/"
_ANTIGRAVITY_PLATFORMS = {
    "win32-x64": "windows_amd64",
    "win32-arm64": "windows_arm64",
    "darwin-arm64": "darwin_arm64",
    "darwin-x64": "darwin_amd64",
    "linux-x64": "linux_amd64",
    "linux-arm64": "linux_arm64",
}
_DSH_REQUIRE_BUILTIN_PLATFORM = {
    "win32-x64": "node-addon-require-builtin-win32-x64-msvc",
    "win32-arm64": "node-addon-require-builtin-win32-arm64-msvc",
    "darwin-arm64": "node-addon-require-builtin-darwin-arm64",
    "darwin-x64": "node-addon-require-builtin-darwin-x64",
    "linux-x64": "node-addon-require-builtin-linux-x64-gnu",
    "linux-arm64": "node-addon-require-builtin-linux-arm64-gnu",
}
_DSH_ADDON_SYSTEM_PLATFORM = {
    "darwin-arm64": "@deepseek-ai/node-addon-system-darwin-arm64",
    "darwin-x64": "@deepseek-ai/node-addon-system-darwin-x64",
    "linux-x64": "@deepseek-ai/node-addon-system-linux-x64",
    "linux-arm64": "@deepseek-ai/node-addon-system-linux-arm64",
}
_DSH_KOFFI_PLATFORM = {
    "win32-x64": "@koromix/koffi-win32-x64",
    "win32-arm64": "@koromix/koffi-win32-arm64",
    "darwin-arm64": "@koromix/koffi-darwin-arm64",
    "darwin-x64": "@koromix/koffi-darwin-x64",
    "linux-x64": "@koromix/koffi-linux-x64",
    "linux-arm64": "@koromix/koffi-linux-arm64",
}


def metadata(package, version="latest", *, timeout: float = 30.0, retries: int = 3):
    # Requests never inherit an alternate registry or follow metadata redirects.
    attempts = max(1, retries)
    with httpx.Client(timeout=timeout, follow_redirects=False) as client:
        url = f"{REGISTRY}/{quote(package, safe='@')}/{quote(version, safe='')}"
        for attempt in range(attempts):
            try:
                response = client.get(url)
                break
            except httpx.TransportError:
                if attempt == attempts - 1:
                    raise
                time.sleep(0.5 * (attempt + 1))
        response.raise_for_status()
        if len(response.content) > 2 * 1024 * 1024:
            raise ValueError("release metadata too large")
        data = response.json()
    if data.get("name") != package or not re.fullmatch(
        r"\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?", data.get("version", "")
    ):
        raise ValueError("unexpected official release metadata")
    dist = data.get("dist", {})
    if not str(dist.get("tarball", "")).startswith(REGISTRY + "/") or not str(
        dist.get("integrity", "")
    ).startswith("sha512-"):
        raise ValueError("release has no trusted integrity")
    return data


def antigravity_latest(*, timeout: float = 30.0, retries: int = 3) -> dict:
    platform_slug = _ANTIGRAVITY_PLATFORMS.get(platform_key())
    if not platform_slug:
        raise ValueError("unsupported platform")
    attempts = max(1, retries)
    url = f"{ANTIGRAVITY_MANIFEST_BASE}/{platform_slug}.json"
    with httpx.Client(timeout=timeout, follow_redirects=False) as client:
        for attempt in range(attempts):
            try:
                response = client.get(url)
                break
            except httpx.TransportError:
                if attempt == attempts - 1:
                    raise
                time.sleep(0.5 * (attempt + 1))
        response.raise_for_status()
        if len(response.content) > 512 * 1024:
            raise ValueError("release metadata too large")
        data = response.json()
    version = str(data.get("version") or "").strip()
    download_url = str(data.get("url") or "").strip()
    sha512_hex = str(data.get("sha512") or "").strip().lower()
    if not re.fullmatch(r"\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?", version):
        raise ValueError("unexpected official release version")
    if not download_url.startswith(ANTIGRAVITY_DOWNLOAD_PREFIX):
        raise ValueError("untrusted antigravity release source")
    if not re.fullmatch(r"[0-9a-f]{128}", sha512_hex):
        raise ValueError("antigravity release has no valid sha512")
    integrity = "sha512-" + base64.b64encode(bytes.fromhex(sha512_hex)).decode("ascii")
    return {
        "version": version,
        "url": download_url,
        "sha512": sha512_hex,
        "integrity": integrity,
    }


OPENCODE_V2_RELEASES_API = "https://api.github.com/repos/anomalyco/opencode/releases?per_page=15"
OPENCODE_V2_DOWNLOAD_PREFIX = "https://github.com/anomalyco/opencode/releases/download/"
_OPENCODE_V2_ASSETS = {
    "win32-x64": "opencode-windows-x64.zip",
    "darwin-arm64": "opencode-darwin-arm64.zip",
    "darwin-x64": "opencode-darwin-x64.zip",
    "linux-x64": "opencode-linux-x64.tar.gz",
    "linux-arm64": "opencode-linux-arm64.tar.gz",
}


def opencode_v2_latest(*, timeout: float = 30.0, retries: int = 3) -> dict:
    """Discover the latest stable OpenCode v2 CLI release and platform checksum."""
    asset_name = _OPENCODE_V2_ASSETS.get(platform_key())
    if not asset_name:
        raise ValueError("unsupported platform")
    attempts = max(1, retries)
    with httpx.Client(timeout=timeout, follow_redirects=False) as client:
        for attempt in range(attempts):
            try:
                response = client.get(
                    OPENCODE_V2_RELEASES_API,
                    headers={
                        "Accept": "application/vnd.github+json",
                        "User-Agent": "echo-engine-updater",
                    },
                )
                break
            except httpx.TransportError:
                if attempt == attempts - 1:
                    raise
                time.sleep(0.5 * (attempt + 1))
        response.raise_for_status()
        if len(response.content) > 4 * 1024 * 1024:
            raise ValueError("release metadata too large")
        releases_list = response.json()
    if not isinstance(releases_list, list):
        raise ValueError("unexpected opencode-v2 release payload")
    for release in releases_list:
        if not isinstance(release, dict) or release.get("draft") or release.get("prerelease"):
            continue
        tag = str(release.get("tag_name") or "").strip()
        match = re.fullmatch(r"v(2\.\d+\.\d+)", tag)
        if not match:
            continue
        version = match.group(1)
        assets = release.get("assets")
        if not isinstance(assets, list):
            continue
        asset = next(
            (a for a in assets if isinstance(a, dict) and a.get("name") == asset_name),
            None,
        )
        if not asset:
            continue
        download_url = str(asset.get("browser_download_url") or "").strip()
        digest = str(asset.get("digest") or "").strip().lower()
        size = int(asset.get("size") or 0)
        if not download_url.startswith(OPENCODE_V2_DOWNLOAD_PREFIX):
            raise ValueError("untrusted opencode-v2 release source")
        if not re.fullmatch(r"sha256:[0-9a-f]{64}", digest):
            raise ValueError("opencode-v2 release has no valid sha256")
        return {
            "version": version,
            "asset": asset_name,
            "url": download_url,
            "integrity": digest,
            "size": size,
        }
    raise ValueError("no matching stable opencode-v2 release found")


def latest(engine, *, timeout: float = 30.0, retries: int = 3):
    if engine == "antigravity":
        return antigravity_latest(timeout=timeout, retries=retries)
    if engine == "opencode-v2":
        return opencode_v2_latest(timeout=timeout, retries=retries)
    data = metadata(PACKAGES[engine], timeout=timeout, retries=retries)
    if "-" in data["version"] and engine not in _ALLOW_PRERELEASE_ENGINES:
        raise ValueError("stable channel points to a prerelease")
    return data


def native_spec(engine, data):
    key = platform_key()
    if engine == "opencode-v2":
        asset_name = str(data.get("asset") or _OPENCODE_V2_ASSETS.get(key) or "").strip()
        download_url = str(data.get("url") or "").strip()
        integrity = str(data.get("integrity") or "").strip()
        if (
            not asset_name
            or not download_url.startswith(OPENCODE_V2_DOWNLOAD_PREFIX)
            or not re.fullmatch(r"sha256:[0-9a-f]{64}", integrity)
        ):
            raise ValueError("invalid opencode-v2 release metadata")
        windows = key.startswith("win32")
        artifact = EngineArtifact(
            asset=asset_name,
            upstream=download_url,
            integrity=integrity,
            size=int(data.get("size") or 0),
            archive="zip" if asset_name.endswith(".zip") else "tar.gz",
            root="",
            entrypoint="opencode.exe" if windows else "opencode",
            magic=("4d5a" if windows else ("cffaedfe" if key.startswith("darwin") else "7f454c46")),
            members=(),
        )
        return replace(ENGINES[engine], version=data["version"], platforms={key: artifact})
    if engine == "codex":
        template = ENGINES[engine].artifact()
        if template is None:
            raise ValueError("unsupported platform")
        platform_data = metadata(PACKAGES[engine], data["version"] + "-" + key)
        root, entry, excludes = template.root, template.entrypoint, template.exclude
    else:
        package = "opencode-" + key.replace("win32", "windows")
        platform_data = metadata(package, data["version"])
        root, entry, excludes = "package/bin", "opencode.exe" if os.name == "nt" else "opencode", ()
    dist = platform_data["dist"]
    # npm metadata does not promise a compressed archive length; the
    # downloader enforces its hard cap and verifies the official SHA-512.
    size = 0
    artifact = EngineArtifact(
        asset=dist["tarball"].rsplit("/", 1)[1],
        upstream=dist["tarball"],
        integrity=dist["integrity"],
        size=size,
        archive="tar.gz",
        root=root,
        entrypoint=entry,
        magic="4d5a"
        if os.name == "nt"
        else ("cffaedfe" if key.startswith("darwin") else "7f454c46"),
        exclude=excludes,
    )
    return replace(ENGINES[engine], version=data["version"], platforms={key: artifact})


def _inventory_npm_files(
    destination: Path,
    hashed_paths: frozenset[str],
) -> dict[str, dict[str, object]]:
    """Record file sizes with os.scandir and SHA-256 hash only critical entry/manifest files."""
    files: dict[str, dict[str, object]] = {}
    stack: list[tuple[Path, str]] = [(destination, "")]
    while stack:
        current, prefix = stack.pop()
        with os.scandir(current) as entries:
            for item in entries:
                rel = f"{prefix}/{item.name}" if prefix else item.name
                if item.is_symlink():
                    continue
                if item.is_dir(follow_symlinks=False):
                    stack.append((Path(item.path), rel))
                elif item.is_file(follow_symlinks=False):
                    record: dict[str, object] = {"size": item.stat(follow_symlinks=False).st_size}
                    if rel in hashed_paths:
                        with open(item.path, "rb") as source:
                            record["sha256"] = hashlib.file_digest(source, "sha256").hexdigest()
                    files[rel] = record
    return files


def verify_node_entrypoint(node: str, entry: Path) -> None:
    """Validate JS/MJS entrypoint syntax without spawning stdio-blocking ACP agents."""
    result = subprocess.run(
        [node, "--check", str(entry)],
        capture_output=True,
        timeout=15,
        **({"creationflags": subprocess.CREATE_NO_WINDOW} if os.name == "nt" else {}),
    )
    if result.returncode:
        raise ValueError("engine entrypoint syntax check failed")


def _decode_npm_output(raw: bytes | str | None) -> str:
    if raw is None:
        return ""
    if isinstance(raw, bytes):
        return raw.decode("utf-8", errors="replace")
    return str(raw)


_TRANSIENT_NPM_CACHE_MARKERS = (
    "EPERM",
    "EBUSY",
    "EINTEGRITY",
    "ENOTEMPTY",
    "TAR_BAD_ARCHIVE",
)


def _exec_npm(
    command: list[str],
    args: list[str],
    destination: Path,
    env: dict[str, str],
) -> tuple[int, str, str]:
    kwargs: dict[str, object] = {
        "cwd": destination,
        "env": env,
        "capture_output": True,
        "timeout": 1200,
    }
    if os.name == "nt":
        kwargs["creationflags"] = subprocess.CREATE_NO_WINDOW
    result = subprocess.run(command + args, **kwargs)  # noqa: S603
    return (
        int(result.returncode),
        _decode_npm_output(getattr(result, "stdout", None)),
        _decode_npm_output(getattr(result, "stderr", None)),
    )


def _run_npm_install(
    command: list[str],
    install_args: list[str],
    destination: Path,
    env: dict[str, str],
) -> None:
    effective_args = list(install_args)
    rc, stdout, stderr = _exec_npm(command, effective_args, destination, env)
    if rc and "ETARGET" in stderr and "--prefer-online" not in effective_args:
        effective_args = [*effective_args, "--prefer-online"]
        rc, stdout, stderr = _exec_npm(command, effective_args, destination, env)
    combined_upper = f"{stderr}\n{stdout}".upper()
    if rc and any(marker in combined_upper for marker in _TRANSIENT_NPM_CACHE_MARKERS):
        retry_args = (
            effective_args
            if "--prefer-online" in effective_args
            else [*effective_args, "--prefer-online"]
        )
        cache_parent = destination.parent if destination.parent.exists() else destination
        with tempfile.TemporaryDirectory(dir=cache_parent, prefix=".npm-cache-retry-") as isolated:
            retry_env = dict(env)
            retry_env["npm_config_cache"] = isolated
            retry_env["NPM_CONFIG_CACHE"] = isolated
            rc, stdout, stderr = _exec_npm(command, retry_args, destination, retry_env)
    if rc:
        detail = (stderr.strip() or stdout.strip())[-400:]
        msg = f"official npm installation failed (exit {rc})"
        raise RuntimeError(f"{msg}: {detail}" if detail else msg)


def _install_npm_engine(
    engine: str,
    destination: Path,
    data: dict,
    *,
    entrypoint_candidates: tuple[str, ...],
    omit_optional: bool = False,
    extra_dependencies: dict[str, str] | None = None,
    verify_mode: str = "version",
):
    """Resolve dependencies with npm's integrity lock, with lifecycle scripts disabled."""
    from .node_runtime import ensure_runtime

    node, command = ensure_runtime()
    package = PACKAGES[engine]
    dependencies = {package: data["version"], **(extra_dependencies or {})}
    (destination / "package.json").write_text(
        json.dumps({"private": True, "dependencies": dependencies}), "utf-8"
    )
    env = dict(os.environ)
    env.pop("NODE_OPTIONS", None)
    env.pop("NODE_PATH", None)
    env = {key: value for key, value in env.items() if not key.lower().startswith("npm_config_")}
    if not env.get("HTTP_PROXY") and not env.get("HTTPS_PROXY"):
        sys_proxies = urllib.request.getproxies()
        if sys_proxies.get("http"):
            env["HTTP_PROXY"] = sys_proxies["http"]
        if sys_proxies.get("https"):
            env["HTTPS_PROXY"] = sys_proxies["https"]
        if sys_proxies.get("no") and not env.get("NO_PROXY"):
            env["NO_PROXY"] = sys_proxies["no"]
    for name in (".npmrc", "global.npmrc"):
        (destination / name).write_text("", "utf-8")
    shared_cache = (
        destination.parent.parent / ".npm-cache" if destination.parent.name == ".staging" else None
    )
    npm_cache = shared_cache if shared_cache is not None else (destination / ".npm-cache")
    npm_cache.mkdir(parents=True, exist_ok=True)
    install_args = [
        "install",
        "--ignore-scripts",
        "--no-audit",
        "--no-fund",
        *(("--omit=optional",) if omit_optional else ()),
        "--maxsockets=24",
        "--fetch-retries=2",
        "--fetch-retry-mintimeout=2000",
        "--fetch-retry-maxtimeout=15000",
        "--fetch-timeout=120000",
        "--registry=" + REGISTRY,
        "--userconfig=" + str(destination / ".npmrc"),
        "--globalconfig=" + str(destination / "global.npmrc"),
        "--cache=" + str(npm_cache),
    ]
    _run_npm_install(command, install_args, destination, env)
    lock = json.loads((destination / "package-lock.json").read_text("utf-8"))
    installed = lock["packages"]["node_modules/" + package]
    if (
        installed.get("version") != data["version"]
        or installed.get("integrity") != data["dist"]["integrity"]
    ):
        raise ValueError(f"{engine} release integrity mismatch")
    for name, record in lock["packages"].items():
        if not name:
            continue
        if record.get("optional") and not (destination / name).exists():
            continue
        if not str(record.get("resolved", "")).startswith(REGISTRY + "/") or not str(
            record.get("integrity", "")
        ).startswith("sha512-"):
            raise ValueError("untrusted npm dependency source")
    if shared_cache is None:
        shutil.rmtree(destination / ".npm-cache", ignore_errors=True)
    entry = next(
        (
            f"node_modules/{package}/{rel}"
            for rel in entrypoint_candidates
            if (destination / f"node_modules/{package}/{rel}").is_file()
        ),
        f"node_modules/{package}/{entrypoint_candidates[0]}",
    )
    if verify_mode == "syntax":
        verify_node_entrypoint(node, destination / entry)
    else:
        verify([node, str(destination / entry)], data["version"])
    hashed = frozenset(
        {
            entry,
            "package.json",
            "package-lock.json",
            f"node_modules/{package}/package.json",
        }
    )
    files = _inventory_npm_files(destination, hashed)
    return entry, files


def install_codebuddy(destination: Path, data):
    return _install_npm_engine(
        "codebuddy",
        destination,
        data,
        entrypoint_candidates=("bin/codebuddy",),
    )


def install_dsh(destination: Path, data):
    key = platform_key()
    extra: dict[str, str] = {}
    raw_deps = data.get("dependencies") if isinstance(data, dict) else None
    deps = raw_deps if isinstance(raw_deps, dict) else {}
    if builtin_pkg := _DSH_REQUIRE_BUILTIN_PLATFORM.get(key):
        extra[builtin_pkg] = str(deps.get("node-addon-require-builtin") or "^0.1.9")
    if sys_pkg := _DSH_ADDON_SYSTEM_PLATFORM.get(key):
        extra[sys_pkg] = "0.1.2"
    if koffi_pkg := _DSH_KOFFI_PLATFORM.get(key):
        extra[koffi_pkg] = "3.1.1"
    return _install_npm_engine(
        "dsh",
        destination,
        data,
        entrypoint_candidates=("lib/bin.js",),
        omit_optional=True,
        extra_dependencies=extra,
    )


def install_managed_acp(engine: str, destination: Path, data: dict):
    spec = _MANAGED_ACP_SPECS[engine]
    return _install_npm_engine(
        engine,
        destination,
        data,
        entrypoint_candidates=spec.entrypoints,
        omit_optional=spec.omit_optional,
        extra_dependencies=spec.extra_dependencies or None,
        verify_mode="syntax",
    )


def install_antigravity(
    destination: Path,
    data: dict,
    fetch_fn,
    *,
    on_progress=None,
) -> tuple[str, dict[str, dict[str, object]]]:
    url = str(data.get("url") or "").strip()
    integrity = str(data.get("integrity") or "").strip()
    version = str(data.get("version") or "").strip()
    if not url.startswith(ANTIGRAVITY_DOWNLOAD_PREFIX) or not integrity.startswith("sha512-"):
        raise ValueError("invalid antigravity release metadata")
    bin_name = "agy.exe" if os.name == "nt" else "agy"
    clean_url = url.split("?", 1)[0]
    is_tar_gz = clean_url.endswith(".tar.gz")
    magic = "4d5a" if os.name == "nt" else ("cffaedfe" if sys.platform == "darwin" else "7f454c46")
    artifact = EngineArtifact(
        asset=Path(clean_url).name or bin_name,
        upstream=url,
        integrity=integrity,
        size=0,
        archive="tar.gz" if is_tar_gz else "zip",
        root="",
        entrypoint=bin_name,
        magic=magic,
    )
    target_download = destination / ("agy.tar.gz" if is_tar_gz else bin_name)
    fetch_fn(url, target_download, artifact, on_progress or (lambda _n: None))
    binary_path = destination / bin_name
    if is_tar_gz:
        extracted = False
        with tarfile.open(target_download, "r:gz") as bundle:
            for member in bundle:
                if not member.isfile():
                    continue
                if Path(member.name).name in {"antigravity", "agy", bin_name}:
                    stream = bundle.extractfile(member)
                    if stream is None:
                        continue
                    with stream, binary_path.open("xb") as out:
                        shutil.copyfileobj(stream, out)
                    extracted = True
                    break
        target_download.unlink(missing_ok=True)
        if not extracted:
            raise ValueError("antigravity archive missing binary")
    accepted_magic = (
        ("4d5a",)
        if os.name == "nt"
        else (("cffaedfe", "cafebabe", "bebafeca") if sys.platform == "darwin" else ("7f454c46",))
    )
    with binary_path.open("rb") as handle:
        header = handle.read(4).hex()
    if not any(header.startswith(prefix) for prefix in accepted_magic):
        raise ValueError("antigravity entrypoint is not a native executable")
    if os.name != "nt":
        binary_path.chmod(0o755)
    verify([str(binary_path)], version)
    with binary_path.open("rb") as source:
        digest = hashlib.file_digest(source, "sha256").hexdigest()
    files: dict[str, dict[str, object]] = {
        bin_name: {"size": binary_path.stat().st_size, "sha256": digest}
    }
    return bin_name, files


def _repair_windows_binary_acl(command) -> None:
    if os.name != "nt" or not command:
        return
    try:
        from .installer import _ensure_windows_medium_integrity

        exe_path = Path(command[0])
        if exe_path.exists():
            if exe_path.parent.exists():
                _ensure_windows_medium_integrity(exe_path.parent)
            _ensure_windows_medium_integrity(exe_path)
    except Exception:  # noqa: BLE001 — best-effort retry prep only
        pass


def verify(command, version):
    attempts = 2 if os.name == "nt" else 1
    result = None
    for attempt in range(attempts):
        try:
            result = subprocess.run(
                [*command, "--version"],
                capture_output=True,
                stdin=subprocess.DEVNULL,
                timeout=30,
                **({"creationflags": subprocess.CREATE_NO_WINDOW} if os.name == "nt" else {}),
            )
        except PermissionError:
            if attempt + 1 >= attempts:
                raise
            _repair_windows_binary_acl(command)
            time.sleep(0.4)
            continue
        if result.returncode and attempt + 1 < attempts:
            _repair_windows_binary_acl(command)
            time.sleep(0.4)
            continue
        break
    assert result is not None
    text = (result.stdout + result.stderr).decode("utf-8", "replace")
    if result.returncode or not re.search(r"(?<![\d.])" + re.escape(version) + r"(?![\d.])", text):
        details: list[str] = []
        if result.returncode:
            rc = int(result.returncode)
            if os.name == "nt" and (rc > 0xFFFF or rc < 0):
                details.append(f"exit {rc} (0x{rc & 0xFFFFFFFF:08X})")
            else:
                details.append(f"exit {rc}")
        snippet = " ".join(text.split())
        if snippet:
            if len(snippet) > 160:
                snippet = snippet[:159].rstrip() + "…"
            details.append(snippet)
        suffix = f" ({'; '.join(details)})" if details else ""
        raise ValueError(f"engine version smoke test failed{suffix}")
