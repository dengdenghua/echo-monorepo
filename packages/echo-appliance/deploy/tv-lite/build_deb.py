# Provenance: echo-tv, scripts/build_deb.py
"""Reproducible Linux package assembly for Echo OS TV-Lite and optional computer session.

Never bundles user accounts, credentials, or third-party AI engine binaries.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import tempfile
import tomllib
from pathlib import Path

TV_LITE_DEPENDS = (
    "python3 (>= 3.11), python3-gi, python3-httpx, gir1.2-gtk-3.0, "
    "gir1.2-webkit2-4.1, gstreamer1.0-gl, gstreamer1.0-plugins-good, "
    "gstreamer1.0-plugins-bad, gstreamer1.0-libav, fonts-noto-cjk"
)

COMPUTER_DEPENDS = (
    "xvfb, xauth, python3-gi-cairo, openbox, xdotool, x11-utils, "
    "xclip, dbus-daemon, util-linux, konsole, dolphin"
)


def render_tv_lite_control(version: str) -> str:
    return (
        f"Package: echo-os-tv-lite\n"
        f"Version: {version}\n"
        f"Architecture: all\n"
        f"Maintainer: Echo Team <dev@localhost>\n"
        f"Depends: {TV_LITE_DEPENDS}\n"
        f"Suggests: echo-os-computer (= {version})\n"
        f"Section: video\n"
        f"Priority: optional\n"
        f"Description: Echo OS lightweight TV-first shell\n"
        f" TV launcher, media player, and on-demand component installer.\n"
    )


def render_computer_control(version: str) -> str:
    return (
        f"Package: echo-os-computer\n"
        f"Version: {version}\n"
        f"Architecture: all\n"
        f"Maintainer: Echo Team <dev@localhost>\n"
        f"Depends: echo-os-tv-lite (= {version}), {COMPUTER_DEPENDS}\n"
        f"Section: x11\n"
        f"Priority: optional\n"
        f"Description: Echo OS on-demand private Linux work desktop\n"
        f" Optional isolated desktop session with browser, notes, terminal, and file manager.\n"
    )


def build_packages(source: Path, out: Path) -> dict[str, dict[str, object]]:
    out.mkdir(parents=True, exist_ok=True)
    version = tomllib.loads((source / "pyproject.toml").read_text(encoding="utf-8"))["project"][
        "version"
    ]
    dist = source / "frontend" / "dist"
    if not (dist / "index.html").is_file():
        raise SystemExit("Build frontend first (`cd frontend && corepack pnpm build`).")

    epoch = int(os.environ.get("SOURCE_DATE_EPOCH", "1794096000"))
    results: dict[str, dict[str, object]] = {}

    with tempfile.TemporaryDirectory(prefix="echo-os-tv-lite-deb-") as temp:
        stage = Path(temp)
        app = stage / "usr/lib/echo-os-tv-lite"
        app.mkdir(parents=True)
        shutil.copytree(
            source / "appliance",
            app / "appliance",
            ignore=shutil.ignore_patterns("__pycache__", "*.pyc", "computer_session"),
        )
        shutil.copytree(dist, app / "frontend/dist")
        docs = stage / "usr/share/doc/echo-os-tv-lite"
        docs.mkdir(parents=True)
        for name in ("README.md", "LICENSE"):
            if (source / name).is_file():
                shutil.copy2(source / name, docs / name)
        (stage / "DEBIAN").mkdir()
        (stage / "DEBIAN/control").write_text(render_tv_lite_control(version), encoding="utf-8")
        bin_dir = stage / "usr/bin"
        bin_dir.mkdir(parents=True)
        launcher = bin_dir / "echo-os-tv-lite"
        launcher.write_text(
            "#!/bin/sh\n"
            "export ECHO_APPLIANCE=1\n"
            "export ECHO_OS_PROFILE=tv-lite\n"
            "export PYTHONPATH=/usr/lib/echo-os-tv-lite\n"
            'exec /usr/bin/python3 -m runtime serve "$@"\n',
            encoding="utf-8",
        )
        launcher.chmod(0o755)
        entries = stage / "usr/share/applications"
        entries.mkdir(parents=True)
        (entries / "echo-os-tv-lite.desktop").write_text(
            "[Desktop Entry]\n"
            "Type=Application\n"
            "Name=Echo OS TV\n"
            "Name[zh_CN]=Echo OS 娱乐大屏\n"
            "Exec=echo-os-tv-lite\n"
            "Icon=video-display\n"
            "Terminal=false\n"
            "Categories=AudioVideo;\n",
            encoding="utf-8",
        )
        package = out / f"echo-os-tv-lite_{version}_all.deb"
        for path in [*stage.rglob("*"), stage]:
            path.chmod(0o755 if path.is_dir() or path == launcher else 0o644)
            os.utime(path, (epoch, epoch))
        subprocess.run(
            ["dpkg-deb", "--root-owner-group", "-Zxz", "--build", str(stage), str(package)],
            check=True,
            env=dict(os.environ, SOURCE_DATE_EPOCH=str(epoch)),
        )
        sha = hashlib.sha256(package.read_bytes()).hexdigest()
        (out / "SHA256SUMS").write_text(f"{sha}  {package.name}\n", encoding="utf-8")
        results["tv_lite"] = {"file": str(package), "bytes": package.stat().st_size, "sha256": sha}

    with tempfile.TemporaryDirectory(prefix="echo-os-computer-deb-") as temp:
        stage = Path(temp)
        destination = stage / "usr/lib/echo-os-tv-lite/appliance/computer_session"
        destination.parent.mkdir(parents=True)
        shutil.copytree(
            source / "appliance/computer_session",
            destination,
            ignore=shutil.ignore_patterns("__pycache__", "*.pyc"),
        )
        (stage / "DEBIAN").mkdir()
        (stage / "DEBIAN/control").write_text(render_computer_control(version), encoding="utf-8")
        for path in [*stage.rglob("*"), stage]:
            path.chmod(0o755 if path.is_dir() else 0o644)
            os.utime(path, (epoch, epoch))
        component = out / f"echo-os-computer_{version}_all.deb"
        subprocess.run(
            ["dpkg-deb", "--root-owner-group", "-Zxz", "--build", str(stage), str(component)],
            check=True,
            env=dict(os.environ, SOURCE_DATE_EPOCH=str(epoch)),
        )
        comp_sha = hashlib.sha256(component.read_bytes()).hexdigest()
        with (out / "SHA256SUMS").open("a", encoding="utf-8") as sums:
            sums.write(f"{comp_sha}  {component.name}\n")
        results["computer"] = {
            "file": str(component),
            "bytes": component.stat().st_size,
            "sha256": comp_sha,
        }

    return results


def main() -> None:
    parser = argparse.ArgumentParser(description="Build Echo OS TV-Lite .deb packages.")
    parser.add_argument("--out", required=True, help="Output directory for .deb artifacts")
    args = parser.parse_args()
    source = Path(__file__).resolve().parents[2]
    results = build_packages(source, Path(args.out).resolve())
    print(json.dumps(results, indent=2))


if __name__ == "__main__":
    main()
