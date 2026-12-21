"""Stage verified EchoMobile APKs into ``dist-release/mobile`` for LAN distribution."""

from __future__ import annotations

import argparse
import hashlib
import re
import shutil
import sys
import zipfile
from dataclasses import dataclass
from pathlib import Path

_MONOREPO_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_DEST_DIR = _MONOREPO_ROOT / "dist-release" / "mobile"
DEFAULT_SOURCE_DIR = _MONOREPO_ROOT.parent / "echo-mobile" / "app" / "build" / "outputs" / "apk" / "full" / "slim"

_APK_NAME_RE = re.compile(
    r"^EchoMobile_v([0-9]+\.[0-9]+\.[0-9]+)_vc([0-9]+)(_slim)?_(universal|arm64-v8a|armeabi-v7a|x86_64)\.apk$"
)


@dataclass(frozen=True)
class StagedApk:
    """Metadata describing a verified APK copied into the staging directory."""

    filename: str
    abi: str
    version_name: str
    version_code: int
    is_slim: bool
    size_bytes: int
    sha256: str


def verify_apk_archive(apk_path: Path) -> None:
    """Validate that *apk_path* is a non-corrupt APK archive containing manifest + dex."""
    if not apk_path.is_file():
        raise ValueError(f"APK file does not exist: {apk_path}")
    try:
        with zipfile.ZipFile(apk_path, "r") as zf:
            names = set(zf.namelist())
    except zipfile.BadZipFile as exc:
        raise ValueError(f"Invalid APK ZIP archive: {apk_path.name}") from exc
    if "AndroidManifest.xml" not in names:
        raise ValueError(f"APK missing AndroidManifest.xml: {apk_path.name}")
    if not any(name.endswith(".dex") for name in names):
        raise ValueError(f"APK missing compiled .dex bytecode: {apk_path.name}")


def _sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(256 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def stage_mobile_apks(
    source_dir: Path,
    dest_dir: Path = DEFAULT_DEST_DIR,
) -> list[StagedApk]:
    """Copy verified EchoMobile APKs (preferring ``_slim`` per ABI) into *dest_dir*."""
    if not source_dir.is_dir():
        raise FileNotFoundError(f"Source APK directory not found: {source_dir}")

    chosen: dict[str, tuple[tuple[int, int, int], Path, tuple[str, int, bool, str]]] = {}
    for entry in source_dir.iterdir():
        if not entry.is_file():
            continue
        match = _APK_NAME_RE.fullmatch(entry.name)
        if not match:
            continue
        version_name, vc_raw, slim_tag, abi = match.groups()
        vc = int(vc_raw)
        is_slim = bool(slim_tag)
        rank = (vc, 1 if is_slim else 0, entry.stat().st_mtime_ns)
        current = chosen.get(abi)
        if current is None or rank > current[0]:
            chosen[abi] = (rank, entry, (version_name, vc, is_slim, abi))

    if not chosen:
        raise FileNotFoundError(f"No matching EchoMobile_*.apk files found in {source_dir}")

    dest_dir.mkdir(parents=True, exist_ok=True)
    for stale in dest_dir.glob("EchoMobile_*.apk"):
        stale.unlink()

    staged: list[StagedApk] = []
    for _, (_, src_path, (version_name, vc, is_slim, abi)) in sorted(chosen.items()):
        verify_apk_archive(src_path)
        target_path = dest_dir / src_path.name
        shutil.copy2(src_path, target_path)
        staged.append(
            StagedApk(
                filename=target_path.name,
                abi=abi,
                version_name=version_name,
                version_code=vc,
                is_slim=is_slim,
                size_bytes=target_path.stat().st_size,
                sha256=_sha256_file(target_path),
            )
        )

    checksum_lines = [f"{item.sha256}  {item.filename}" for item in staged]
    (dest_dir / "SHA256SUMS.txt").write_text("\n".join(checksum_lines) + "\n", encoding="utf-8")
    return staged


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=DEFAULT_SOURCE_DIR)
    parser.add_argument("--dest", type=Path, default=DEFAULT_DEST_DIR)
    args = parser.parse_args(argv)

    staged = stage_mobile_apks(args.source, args.dest)
    for item in staged:
        mb = item.size_bytes / (1024 * 1024)
        print(f"{item.filename}  {mb:.2f} MB  sha256={item.sha256[:12]}...")
    return 0


if __name__ == "__main__":
    sys.exit(main())
