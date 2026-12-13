"""Fetch and SHA-256 check the native Echo Shell build inputs for CI."""

from __future__ import annotations

import hashlib
import os
import platform
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
from pathlib import Path
from urllib.request import urlopen

CHROMIUM = "https://github.com/dengdenghua/echo-chromium/releases/download"
SDK = "https://raw.githubusercontent.com/dengdenghua/echo-chromium/8f21e2432b9b0b8fbfd552d9cae54630857b8da9"
SDK_DIGESTS = {
    "packages/echo-sdk/index.mjs": "6e9b7b825e9cc2ff8fa00db476cdeadcc35da993d9309b19e9bd4bc636395f83",
    "packages/echo-sdk/package.json": "50cea11d37054e5c052cb81f638ba0bb4f250002a78dc4d472c98536199ff5be",
    "LICENSE": "3452a0322ffac79ecf76e17d3fa8203e4a511864d16e9571e68a480a2794fa3c",
}


def verify(file: Path, expected: str) -> None:
    with file.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != expected.lower():
            raise ValueError(f"Runtime SHA-256 mismatch for {file.name}")


def download(url: str, digest: str, dest: Path) -> Path:
    if not url.startswith("https://") or not re.fullmatch(r"[0-9a-fA-F]{64}", digest):
        raise ValueError("Set both an HTTPS runtime URL and its SHA-256")
    dest.parent.mkdir(parents=True, exist_ok=True)
    with urlopen(url, timeout=120) as response, dest.open("xb") as out:
        if not response.geturl().startswith("https://"):
            raise ValueError("Runtime download requires HTTPS")
        shutil.copyfileobj(response, out, 1024 * 1024)
    verify(dest, digest)
    return dest


def windows_runtime(base: Path, dest: Path) -> None:
    # Read Chromium's compressed 7z resource as data. Do not run its installer.
    shell = download(
        f"{CHROMIUM}/v0.2.1/echo-runtime-win-x64.7z",
        "94172685af225e363f2eeef067425e92054d72e755050055ffb879752ff759c0",
        base / "shell.7z",
    )
    browser = download(
        f"{CHROMIUM}/v0.2.0/mini_installer.exe",
        "ac46946a341f192791026f26c2ea15a99fba24f2f9b386bbc5e76889982cd02e",
        base / "mini_installer.exe",
    )
    subprocess.run(["7z", "x", str(shell), f"-o{dest / 'echo-runtime'}"], check=True)
    subprocess.run(
        ["7z", "e", "-tPE", str(browser), "-r", "CHROME.PACKED.7Z", f"-o{base}"], check=True
    )
    subprocess.run(["7z", "e", str(base / "CHROME.PACKED.7Z"), f"-o{base}"], check=True)
    subprocess.run(["7z", "x", str(base / "chrome.7z"), f"-o{dest / 'lean-browser'}"], check=True)


def linux_runtime(base: Path, dest: Path) -> None:
    archive = download(
        f"{CHROMIUM}/v0.3.0/echo-runtime-linux-x64.tar.xz",
        "b9b76a3dbc1f241fcec9ff555b41032e7e4e8c277eeae7f7b49a9253a431fb04",
        base / "shell.tar.xz",
    )
    with tarfile.open(archive, "r:xz") as bundle:
        bundle.extractall(dest / "echo-runtime", filter="data")
    download(
        "https://github.com/AppImage/appimagetool/releases/download/1.9.1/appimagetool-x86_64.AppImage",
        "ed4ce84f0d9caff66f50bcca6ff6f35aae54ce8135408b3fa33abfc3cb384eb0",
        dest / "appimagetool",
    )
    download(
        "https://github.com/AppImage/type2-runtime/releases/download/20251108/runtime-x86_64",
        "2fca8b443c92510f1483a883f60061ad09b46b978b2631c807cd873a47ec260d",
        dest / "runtime-x86_64",
    )


def runtime_paths(dest: Path, target: str) -> dict[str, Path]:
    paths = {
        "ECHO_SHELL_EXE": dest
        / "echo-runtime"
        / ("echo_shell.exe" if target == "win32" else "echo_shell"),
        "ECHO_SDK_PATH": dest / "echo-sdk" / "index.mjs",
    }
    if target == "win32":
        paths["EGO_CHROME_EXE"] = dest / "lean-browser" / "Chrome-bin" / "chrome.exe"
    elif target == "linux":
        paths["ECHO_APPIMAGETOOL"] = dest / "appimagetool"
        if (dest / "runtime-x86_64").exists():
            paths["ECHO_APPIMAGE_RUNTIME"] = dest / "runtime-x86_64"
    for name, path in paths.items():
        if not path.is_file() or not path.stat().st_size:
            raise ValueError(f"Required runtime asset missing or empty: {path.name}")
        if target != "win32" and name != "ECHO_SDK_PATH":
            path.chmod(0o755)
    return paths


def extract(archive: Path, digest: str, dest: Path, target: str) -> dict[str, Path]:
    verify(archive, digest)
    with tarfile.open(archive, "r:gz") as bundle:
        bundle.extractall(dest, filter="data")
    return runtime_paths(dest, target)


def prepare(base: Path, target: str, arch: str) -> dict[str, Path]:
    dest = base / "kit"
    url = os.environ.get("ECHO_RUNTIME_URL")
    digest = os.environ.get("ECHO_RUNTIME_SHA256", "")
    with tempfile.TemporaryDirectory(dir=base) as tmp:
        work = Path(tmp)
        if url or digest:
            archive = download(url or "", digest, work / "runtime.tar.gz")
            return extract(archive, digest, dest, target)
        if target == "win32" and arch == "x64":
            windows_runtime(work, dest)
        elif target == "linux" and arch == "x64":
            linux_runtime(work, dest)
        else:
            raise ValueError(
                f"Set ECHO_RUNTIME_{target.upper()}_{arch.upper()}_URL and matching _SHA256 "
                "(see packaging/desktop/RUNTIME.md)"
            )
        for source, checksum in SDK_DIGESTS.items():
            download(f"{SDK}/{source}", checksum, dest / "echo-sdk" / Path(source).name)
        return runtime_paths(dest, target)


def main() -> None:
    arch = {"amd64": "x64", "x86_64": "x64", "arm64": "arm64", "aarch64": "arm64"}[
        platform.machine().lower()
    ]
    dest = Path(tempfile.mkdtemp(prefix="echo-runtime-", dir=os.environ["RUNNER_TEMP"]))
    paths = prepare(dest, sys.platform, arch)
    with Path(os.environ["GITHUB_ENV"]).open("a", encoding="utf-8") as env:
        for name, path in paths.items():
            print(f"{name}={path}", file=env)
    print(f"Verified {sys.platform}-{arch} native inputs")


if __name__ == "__main__":
    main()
