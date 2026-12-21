"""Host-served LAN distribution & OTA metadata for Echo Mobile APKs."""

from __future__ import annotations

import hashlib
import os
import re
from pathlib import Path
from typing import Any

try:
    from fastapi import APIRouter, HTTPException, Query, Request
    from fastapi.responses import FileResponse

    FASTAPI_AVAILABLE = True
except ImportError:  # pragma: no cover
    FASTAPI_AVAILABLE = False
    APIRouter = None  # type: ignore[assignment,misc]
    HTTPException = None  # type: ignore[assignment,misc]
    Query = None  # type: ignore[assignment,misc]
    Request = None  # type: ignore[assignment,misc]
    FileResponse = None  # type: ignore[assignment,misc]

from runtime.platform.lan import lan_ip as _lan_ip
from runtime.platform.process.paths import app_paths
from runtime.sensing._fastapi_guard import require_fastapi

_APK_NAME_RE = re.compile(
    r"^EchoMobile_v([0-9]+\.[0-9]+\.[0-9]+)_vc([0-9]+)(_slim)?_(universal|arm64-v8a|armeabi-v7a|x86_64)\.apk$"
)
_ALLOWED_ABIS = frozenset({"universal", "arm64-v8a", "armeabi-v7a", "x86_64"})
_ABI_PRIORITY = {"universal": 4, "arm64-v8a": 3, "x86_64": 2, "armeabi-v7a": 1}
_HASH_CACHE: dict[tuple[str, int, int], str] = {}


def _candidate_apk_dirs(explicit_dir: Path | None = None) -> list[Path]:
    """Only discover local builds when the operator has not selected a release directory."""
    if explicit_dir is not None:
        return [explicit_dir]
    env_dir = os.environ.get("ECHO_MOBILE_APK_DIR", "").strip()
    if env_dir:
        return [Path(env_dir)]
    return [
        app_paths().data_dir / "mobile-releases",
        Path(__file__).resolve().parents[5] / "dist-release" / "mobile",
    ]


def _apk_sha256(path: Path) -> str:
    stat = path.stat()
    key = (str(path.resolve()), stat.st_size, stat.st_mtime_ns)
    cached = _HASH_CACHE.get(key)
    if cached is not None:
        return cached
    digest = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 256), b""):
            digest.update(chunk)
    value = digest.hexdigest()
    _HASH_CACHE[key] = value
    return value


def _select_apk(
    apk_dir: Path | None = None,
    preferred_abi: str | None = None,
) -> tuple[Path, dict[str, Any]] | None:
    best: tuple[tuple[int, int, int, int], Path, dict[str, Any]] | None = None
    for directory in _candidate_apk_dirs(apk_dir):
        if not directory.is_dir():
            continue
        for entry in directory.iterdir():
            if not entry.is_file():
                continue
            match = _APK_NAME_RE.fullmatch(entry.name)
            if not match:
                continue
            version_name, vc_raw, slim_tag, abi = match.groups()
            is_slim = bool(slim_tag)
            if preferred_abi and abi != preferred_abi and abi != "universal":
                continue
            vc = int(vc_raw)
            abi_score = (
                10 if (preferred_abi and abi == preferred_abi) else _ABI_PRIORITY.get(abi, 0)
            )
            stat = entry.stat()
            rank = (vc, abi_score, 1 if is_slim else 0, stat.st_mtime_ns)
            if best is None or rank > best[0]:
                meta = {
                    "versionCode": vc,
                    "versionName": version_name,
                    "filename": entry.name,
                    "abi": abi,
                    "isSlim": is_slim,
                    "variant": "slim" if is_slim else "standard",
                    "sizeBytes": stat.st_size,
                    "sha256": _apk_sha256(entry),
                }
                best = (rank, entry, meta)
    if best is None:
        return None
    return best[1], best[2]


def create_mobile_distribution_router(*, apk_dir: Path | None = None) -> Any:
    """Build LAN APK metadata (``/api/mobile/latest``) & download (``/api/mobile/download``)."""
    require_fastapi(__name__)

    router = APIRouter(prefix="/api/mobile", tags=["mobile"])

    @router.get("/latest")
    def mobile_latest(
        request: Request,
        abi: str | None = Query(default=None),
    ) -> dict[str, Any]:
        if abi is not None and abi not in _ALLOWED_ABIS:
            raise HTTPException(400, "unsupported abi filter")
        selected = _select_apk(apk_dir=apk_dir, preferred_abi=abi)
        req_port = getattr(getattr(request, "url", None), "port", None) or 8000
        ip = _lan_ip()
        query = f"?abi={abi}" if abi else ""
        lan_download_url = f"http://{ip}:{req_port}/api/mobile/download{query}"
        if selected is None:
            return {
                "available": False,
                "versionCode": 0,
                "versionName": "",
                "filename": "",
                "abi": abi or "universal",
                "isSlim": False,
                "variant": "standard",
                "sizeBytes": 0,
                "sha256": "",
                "url": "",
                "lanUrl": lan_download_url,
                "notes": "Stage EchoMobile_v*.apk into mobile-releases/ for LAN scan-to-install.",
                "releaseDirHint": "mobile-releases/",
            }
        _, meta = selected
        return {
            "available": True,
            **meta,
            "url": f"/api/mobile/download{query}",
            "lanUrl": lan_download_url,
            "notes": f"Echo Mobile {meta['versionName']} ({meta['abi']}) ready for LAN install",
            "releaseDirHint": "mobile-releases/",
        }

    @router.get("/download")
    def mobile_download(abi: str | None = Query(default=None)) -> Any:
        if abi is not None and abi not in _ALLOWED_ABIS:
            raise HTTPException(400, "unsupported abi filter")
        selected = _select_apk(apk_dir=apk_dir, preferred_abi=abi)
        if selected is None:
            raise HTTPException(404, "no EchoMobile APK is currently staged on this host")
        apk_path, meta = selected
        return FileResponse(
            path=str(apk_path),
            media_type="application/vnd.android.package-archive",
            filename=meta["filename"],
        )

    return router


__all__ = ["create_mobile_distribution_router"]
