"""Install a pinned engine from the store: download, verify, unpack, swap in.

A download tries ai.echo-age.com first and the official source second; a
mirror slower than ``MIRROR_MIN_RATE`` gives way to the official source and is
used at any speed only when that fails. Either way the bytes must be exactly
the pinned archive (size and digest) before any of them is unpacked, so a
mirror can only be slow or missing, never wrong.
Unpacking keeps regular files only, inside the engine directory, and the new
directory replaces the old one with a rename, so a failed or interrupted
install leaves the previous engine working.
"""

from __future__ import annotations

import base64
import contextlib
import hashlib
import json
import logging
import os
import re
import shutil
import stat
import tarfile
import threading
import time
import uuid
import zipfile
from collections.abc import Callable, Iterator
from dataclasses import asdict, dataclass
from pathlib import Path, PurePosixPath
from typing import IO, Any
from urllib.parse import urljoin, urlsplit

from . import versions
from .lock import ENGINES, EngineArtifact, EngineSpec, platform_key
from .store import MANIFEST_NAME, MANIFEST_SCHEMA, engines_root, read_installed

_logger = logging.getLogger(__name__)

# Every hop of a download, redirects included, must stay on these hosts.
ALLOWED_HOSTS = frozenset(
    {
        "ai.echo-age.com",
        "registry.npmjs.org",
        "nodejs.org",
        "github.com",
        "objects.githubusercontent.com",
        "release-assets.githubusercontent.com",
        "storage.googleapis.com",
        "antigravity-cli-auto-updater-974169037036.us-central1.run.app",
    }
)
_REDIRECTS = frozenset({301, 302, 303, 307, 308})
_MAX_HOPS = 6
_CHUNK = 1024 * 1024
_MAX_UNPACKED = 1024**3
# The mirror is tried first but runs on a small server link: when it averages
# under this rate after the window, the official source is tried instead, and
# the mirror is used at any speed only when that fails too.
MIRROR_MIN_RATE = 1_000_000
_RATE_WINDOW = 15.0


class EngineInstallError(RuntimeError):
    """An install failure with a code the UI can explain."""

    def __init__(self, code: str, detail: str = "") -> None:
        super().__init__(detail or code)
        self.code = code


class _SourceFailed(Exception):
    """This source did not deliver the pinned archive; try the next one."""


class _SourceTooSlow(_SourceFailed):
    """This source works but is slower than ``min_rate``; try a faster one first."""


@dataclass
class InstallJob:
    engine: str
    version: str
    state: str = "downloading"
    """``downloading`` → ``installing`` → ``done``, or ``failed``."""
    received: int = 0
    total: int = 0
    source: str | None = None
    error: str | None = None
    error_detail: str | None = None
    finished_at: float | None = None

    @property
    def running(self) -> bool:
        return self.state in {"checking", "downloading", "installing"}

    def snapshot(self) -> dict[str, Any]:
        return asdict(self)


def _expected_digest(integrity: str) -> tuple[Any, str]:
    if integrity.startswith("sha512-"):
        return hashlib.sha512(), base64.b64decode(integrity.removeprefix("sha512-")).hex()
    if integrity.startswith("sha256:"):
        return hashlib.sha256(), integrity.removeprefix("sha256:").lower()
    raise ValueError(f"unsupported integrity: {integrity}")


def _check_hop(url: str) -> None:
    parts = urlsplit(url)
    if (
        parts.scheme != "https"
        or parts.hostname not in ALLOWED_HOSTS
        or parts.username is not None
        or parts.password is not None
    ):
        raise _SourceFailed(f"refusing to download from {parts.scheme}://{parts.hostname}")


def _ensure_windows_medium_integrity(path: Path) -> None:
    """Ensure ``path`` and newly created children inherit Medium Integrity on Windows.

    Sandboxed dev runs can stamp ``(OI)(CI)Low`` onto workspace-adjacent data
    directories; an unpacked native binary (such as ``codex.exe``) that inherits
    Low Mandatory Level fails Windows process initialization (``0xC0000142``).
    """

    if os.name != "nt" or not path.exists():
        return
    try:
        import ctypes
        from ctypes import wintypes

        adv = ctypes.WinDLL("advapi32", use_last_error=True)
        k32 = ctypes.WinDLL("kernel32", use_last_error=True)
        k32.LocalFree.argtypes = [ctypes.c_void_p]
        adv.ConvertStringSecurityDescriptorToSecurityDescriptorW.argtypes = [
            wintypes.LPCWSTR,
            wintypes.DWORD,
            ctypes.POINTER(ctypes.c_void_p),
            ctypes.POINTER(wintypes.DWORD),
        ]
        adv.ConvertStringSecurityDescriptorToSecurityDescriptorW.restype = wintypes.BOOL
        adv.GetSecurityDescriptorSacl.argtypes = [
            ctypes.c_void_p,
            ctypes.POINTER(wintypes.BOOL),
            ctypes.POINTER(ctypes.c_void_p),
            ctypes.POINTER(wintypes.BOOL),
        ]
        adv.GetSecurityDescriptorSacl.restype = wintypes.BOOL
        adv.SetNamedSecurityInfoW.argtypes = [
            wintypes.LPWSTR,
            ctypes.c_int,
            wintypes.DWORD,
            ctypes.c_void_p,
            ctypes.c_void_p,
            ctypes.c_void_p,
            ctypes.c_void_p,
        ]
        adv.SetNamedSecurityInfoW.restype = wintypes.DWORD

        is_dir = path.is_dir()
        sddl = "S:(ML;OICI;NW;;;ME)" if is_dir else "S:(ML;;NW;;;ME)"
        sd = ctypes.c_void_p()
        sd_size = wintypes.DWORD()
        if adv.ConvertStringSecurityDescriptorToSecurityDescriptorW(
            sddl, 1, ctypes.byref(sd), ctypes.byref(sd_size)
        ):
            try:
                present = wintypes.BOOL()
                defaulted = wintypes.BOOL()
                sacl = ctypes.c_void_p()
                if (
                    adv.GetSecurityDescriptorSacl(
                        sd, ctypes.byref(present), ctypes.byref(sacl), ctypes.byref(defaulted)
                    )
                    and present.value
                ):
                    err = adv.SetNamedSecurityInfoW(
                        str(path), 1, 0x00000010, None, None, None, sacl
                    )
                    if err == 0:
                        return
            finally:
                if sd.value:
                    k32.LocalFree(sd)
    except Exception as exc:  # noqa: BLE001 — fall back to icacls below
        _logger.debug("win32 medium integrity setup failed for %s: %s", path, exc)

    icacls = shutil.which("icacls")
    if not icacls:
        return
    try:
        import subprocess

        icacls_level = "(OI)(CI)M" if path.is_dir() else "M"
        subprocess.run(  # noqa: S603
            [icacls, str(path), "/setintegritylevel", icacls_level],
            capture_output=True,
            stdin=subprocess.DEVNULL,
            timeout=15,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            check=False,
        )
    except Exception as exc:  # noqa: BLE001 — best-effort ACL normalization only
        _logger.debug("icacls medium integrity fallback failed for %s: %s", path, exc)


def download(
    url: str,
    destination: Path,
    artifact: EngineArtifact,
    progress: Callable[[int], None],
    *,
    client: Any = None,
    min_rate: float | None = None,
    clock: Callable[[], float] = time.monotonic,
    on_total: Callable[[int], None] | None = None,
) -> None:
    """Stream ``url`` to ``destination``; fail unless it is the pinned archive.

    ``httpx`` honours the system proxy settings, which is how many desktops
    reach GitHub and npm at all. With ``min_rate`` (bytes per second) a
    download that averages less after the first seconds stops early.
    """

    import httpx

    hasher, expected = _expected_digest(artifact.integrity)
    owned = client is None
    if client is None:
        client = httpx.Client(
            timeout=httpx.Timeout(30.0, read=120.0),
            follow_redirects=False,
            headers={"User-Agent": "echo-ai/1.0"},
        )
    try:
        current = url
        for _hop in range(_MAX_HOPS):
            _check_hop(current)
            with client.stream("GET", current) as response:
                if response.status_code in _REDIRECTS:
                    location = response.headers.get("location")
                    if not location:
                        raise _SourceFailed("redirect without a location")
                    current = urljoin(current, location)
                    continue
                if response.status_code != 200:
                    raise _SourceFailed(f"HTTP {response.status_code}")
                if on_total is not None and not artifact.size:
                    raw_length = response.headers.get("content-length")
                    if raw_length is not None:
                        with contextlib.suppress(TypeError, ValueError):
                            content_length = int(raw_length)
                            if 0 < content_length <= _MAX_UNPACKED:
                                on_total(content_length)
                received = 0
                started = clock()
                with destination.open("wb") as handle:
                    for chunk in response.iter_bytes(_CHUNK):
                        received += len(chunk)
                        if received > (artifact.size or _MAX_UNPACKED):
                            raise _SourceFailed("larger than the pinned archive")
                        elapsed = clock() - started
                        if (
                            min_rate is not None
                            and elapsed >= _RATE_WINDOW
                            and received < min_rate * elapsed
                        ):
                            raise _SourceTooSlow(f"{received / elapsed / 1e6:.2f} MB/s")
                        hasher.update(chunk)
                        handle.write(chunk)
                        progress(received)
            if artifact.size and received != artifact.size:
                raise _SourceFailed(f"incomplete download ({received} of {artifact.size} bytes)")
            if hasher.hexdigest() != expected:
                raise _SourceFailed("archive digest does not match the pinned release")
            return
        raise _SourceFailed("too many redirects")
    except httpx.HTTPError as exc:
        raise _SourceFailed(f"{type(exc).__name__}: {exc}") from exc
    finally:
        if owned:
            client.close()


def _engine_path(artifact: EngineArtifact, name: str) -> str | None:
    """Where an archive member goes inside the engine directory, or None to skip it."""

    name = name.replace("\\", "/")
    while name.startswith("./"):
        name = name[2:]
    prefix = artifact.root.strip("/")
    if prefix:
        if not name.startswith(prefix + "/"):
            return None
        name = name[len(prefix) + 1 :]
    relative = name.strip("/")
    if not relative:
        return None
    path = PurePosixPath(relative)
    if path.is_absolute() or ".." in path.parts or ":" in path.parts[0]:
        raise EngineInstallError("install_failed", f"unsafe archive member: {name}")
    if artifact.members and relative not in artifact.members:
        return None
    if any(relative == skip or relative.startswith(skip + "/") for skip in artifact.exclude):
        return None
    return relative


def _archive_files(
    archive: Path, artifact: EngineArtifact
) -> Iterator[tuple[str, int, int, IO[bytes]]]:
    """Each regular file to install: (engine path, size, mode, readable stream)."""

    if artifact.archive == "zip":
        with zipfile.ZipFile(archive) as bundle:
            for info in bundle.infolist():
                relative = _engine_path(artifact, info.filename)
                if relative is None or info.is_dir():
                    continue
                mode = info.external_attr >> 16
                # Zips made on Windows carry no file type at all.
                if stat.S_IFMT(mode) not in (0, stat.S_IFREG):
                    raise EngineInstallError("install_failed", f"not a regular file: {relative}")
                with bundle.open(info) as stream:
                    yield relative, info.file_size, mode, stream
        return
    with tarfile.open(archive, "r:gz") as bundle:
        for member in bundle:
            relative = _engine_path(artifact, member.name)
            if relative is None or member.isdir():
                continue
            if not member.isfile():
                raise EngineInstallError("install_failed", f"not a regular file: {relative}")
            stream = bundle.extractfile(member)
            if stream is None:
                raise EngineInstallError("install_failed", f"unreadable member: {relative}")
            with stream:
                yield relative, member.size, member.mode, stream


def unpack(archive: Path, artifact: EngineArtifact, destination: Path) -> dict[str, dict[str, Any]]:
    """Unpack the engine into ``destination``; returns its file inventory."""

    files: dict[str, dict[str, Any]] = {}
    total = 0
    for relative, size, mode, stream in _archive_files(archive, artifact):
        total += size
        if total > _MAX_UNPACKED:
            raise EngineInstallError("install_failed", "archive unpacks too large")
        target = destination.joinpath(*PurePosixPath(relative).parts)
        target.parent.mkdir(parents=True, exist_ok=True)
        digest = hashlib.sha256()
        written = 0
        with target.open("xb") as handle:
            while chunk := stream.read(_CHUNK):
                written += len(chunk)
                digest.update(chunk)
                handle.write(chunk)
        if os.name != "nt":
            executable = mode & 0o111 or relative == artifact.entrypoint
            target.chmod(0o755 if executable else 0o644)
        files[relative] = {"sha256": digest.hexdigest(), "size": written}
    missing = [name for name in (*artifact.members, artifact.entrypoint) if name not in files]
    if missing:
        raise EngineInstallError("install_failed", f"archive is missing {', '.join(missing)}")
    with (destination / artifact.entrypoint).open("rb") as handle:
        if handle.read(len(artifact.magic) // 2).hex() != artifact.magic:
            raise EngineInstallError("install_failed", "entrypoint is not a native executable")
    return files


def _remove_quietly(path: Path) -> None:
    shutil.rmtree(path, ignore_errors=True)


_STAGING_MAX_AGE_S = 1800.0
_CREDENTIAL_URL_RE = re.compile(r"(https?://)([^:@/\s]+):([^@/\s]+)@")
_SECRET_KV_RE = re.compile(
    r"(?i)\b(authorization|token|api[-_]?key|secret|password)\b(\s*[:=]\s*)([^\s,;]+)"
)
_BEARER_RE = re.compile(r"(?i)\bBearer\s+[A-Za-z0-9._~+/-]+=*")


def _cleanup_stale_staging(root: Path, *, max_age_s: float = _STAGING_MAX_AGE_S) -> int:
    """Remove leftover engine `.staging` directories older than ``max_age_s``."""
    staging_root = root / ".staging"
    if not staging_root.is_dir():
        return 0
    cutoff = time.time() - max_age_s
    removed = 0
    for child in staging_root.iterdir():
        try:
            if child.stat().st_mtime < cutoff:
                _remove_quietly(child)
                removed += 1
        except OSError:
            continue
    return removed


def _sanitize_install_detail(detail: str | None, *, max_len: int = 220) -> str | None:
    """Normalize whitespace, strip credentials, and cap diagnostic length."""
    if not detail:
        return None
    cleaned = " ".join(str(detail).split())
    if not cleaned:
        return None
    cleaned = _CREDENTIAL_URL_RE.sub(r"\1***:***@", cleaned)
    cleaned = _BEARER_RE.sub("Bearer ***", cleaned)
    cleaned = _SECRET_KV_RE.sub(r"\1\2***", cleaned)
    if len(cleaned) > max_len:
        cleaned = cleaned[: max_len - 1].rstrip() + "…"
    return cleaned


_INSTALL_ERROR_RULES: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("network_timeout", ("timed out", "timeoutexpired", "timeout", "etimedout")),
    ("proxy_error", ("proxyerror", "proxyconnect", "http_proxy", "https_proxy", "proxy")),
    ("registry_etarget", ("etarget", "notarget", "no matching version", "e404")),
    ("integrity_mismatch", ("eintegrity", "tar_bad_archive", "sha512", "checksum", "digest")),
    (
        "verify_failed",
        ("smoke test", "verify_node_entrypoint", "verification failed"),
    ),
    ("permission_denied", ("eacces", "eperm", "permission denied", "access is denied")),
    ("busy", ("ebusy", "resource temporarily unavailable", "being used by another process")),
    ("disk_full", ("enospc", "no space left on device")),
)


def _classify_install_error(
    exc: BaseException,
    *,
    default_code: str = "install_failed",
) -> tuple[str, str | None]:
    """Map an install exception to a structured UI error code and safe detail."""
    raw = str(exc)
    if isinstance(exc, EngineInstallError):
        detail = None if raw == exc.code else _sanitize_install_detail(raw)
        return exc.code, detail
    haystack = f"{type(exc).__name__}: {raw}".lower()
    if isinstance(exc, TimeoutError):
        return "network_timeout", _sanitize_install_detail(raw)
    if isinstance(exc, PermissionError):
        return "permission_denied", _sanitize_install_detail(raw)
    for code, markers in _INSTALL_ERROR_RULES:
        if any(marker in haystack for marker in markers):
            return code, _sanitize_install_detail(raw)
    return default_code, _sanitize_install_detail(raw)


_PERSISTED_ERROR_TTL_S = 24 * 3600


def _last_error_path(root: Path, engine_id: str) -> Path:
    return versions._base(root, engine_id) / "last-error.json"


def _clear_persisted_error(root: Path, engine_id: str) -> None:
    with contextlib.suppress(OSError, ValueError):
        _last_error_path(root, engine_id).unlink(missing_ok=True)


def _write_persisted_error(root: Path, job: InstallJob) -> None:
    if job.state != "failed":
        return
    with contextlib.suppress(OSError, ValueError):
        path = _last_error_path(root, job.engine)
        path.parent.mkdir(parents=True, exist_ok=True)
        payload = job.snapshot()
        if payload.get("finished_at") is None:
            payload["finished_at"] = time.time()
        temp = path.with_name(f".last-error-{uuid.uuid4().hex}.tmp")
        try:
            temp.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
            os.replace(temp, path)
        finally:
            temp.unlink(missing_ok=True)


def _read_persisted_error(root: Path, engine_id: str) -> InstallJob | None:
    try:
        path = _last_error_path(root, engine_id)
    except ValueError:
        return None
    if not path.is_file():
        return None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(data, dict):
            raise ValueError("invalid error record")
        if data.get("state") != "failed" or data.get("engine") != engine_id:
            raise ValueError("mismatched error record")
        finished_at = data.get("finished_at")
        if (
            not isinstance(finished_at, (int, float))
            or isinstance(finished_at, bool)
            or time.time() - float(finished_at) > _PERSISTED_ERROR_TTL_S
        ):
            _clear_persisted_error(root, engine_id)
            return None
        return InstallJob(
            engine=engine_id,
            version=str(data.get("version") or ""),
            state="failed",
            received=int(data.get("received") or 0),
            total=int(data.get("total") or 0),
            source=data.get("source") if isinstance(data.get("source"), str) else None,
            error=data.get("error") if isinstance(data.get("error"), str) else None,
            error_detail=(
                data.get("error_detail") if isinstance(data.get("error_detail"), str) else None
            ),
            finished_at=float(finished_at),
        )
    except (OSError, ValueError, TypeError):
        _clear_persisted_error(root, engine_id)
        return None


def _swap_in(staged: Path, target: Path) -> None:
    """Replace ``target`` with ``staged`` by renames on the same volume."""

    trash = target.parent / ".trash" / f"{target.name}-{uuid.uuid4().hex[:8]}"
    if target.exists():
        trash.parent.mkdir(parents=True, exist_ok=True)
        try:
            os.replace(target, trash)
        except PermissionError as exc:
            # Windows refuses to move a folder whose program is running.
            raise EngineInstallError("busy", str(exc)) from exc
    os.replace(staged, target)
    _remove_quietly(trash)


class EngineInstaller:
    """Runs at most one install per engine, in a background thread."""

    def __init__(self, *, root: Callable[[], Path] = engines_root, fetch=download) -> None:
        self._root = root
        self._fetch = fetch
        self._jobs: dict[str, InstallJob] = {}
        self._lock = threading.Lock()

    def job(self, engine_id: str) -> InstallJob | None:
        with self._lock:
            current = self._jobs.get(engine_id)
        if current is not None:
            return current
        return _read_persisted_error(self._root(), engine_id)

    def start(self, engine_id: str, *, update: bool = False) -> InstallJob:
        spec = ENGINES.get(engine_id)
        if spec is None:
            raise EngineInstallError("unknown_engine", engine_id)
        root = self._root()
        if versions.snapshot(root, engine_id).get("pending"):
            raise EngineInstallError("busy", "activation pending")
        with self._lock:
            current = self._jobs.get(engine_id)
            if current is not None and current.running:
                return current
            job = InstallJob(engine=engine_id, version=spec.version, state="checking")
            self._jobs[engine_id] = job
        _clear_persisted_error(root, engine_id)
        threading.Thread(
            target=self._prepare,
            args=(job, update),
            name=f"engine-install-{engine_id}",
            daemon=True,
        ).start()
        return job

    def _prepare(self, job: InstallJob, update: bool):
        from dataclasses import replace

        from .releases import latest, native_spec

        root = self._root()
        root.mkdir(parents=True, exist_ok=True)
        _ensure_windows_medium_integrity(root)
        try:
            with (root / (job.engine + ".install.lock")).open("a+b") as handle:
                handle.write(b"0")
                handle.flush()
                versions._lock(handle, False)
                from .acp_catalog import MANAGED_ACP_SPECS
                from .baseline import capture

                capture(root, job.engine)
                spec = ENGINES[job.engine]
                data = None
                npm_engine = job.engine in {"codebuddy", "dsh"} or (
                    job.engine in MANAGED_ACP_SPECS
                    and MANAGED_ACP_SPECS[job.engine].delivery == "npm"
                )
                antigravity_engine = job.engine == "antigravity"
                if update or npm_engine or antigravity_engine:
                    from .updates import update_cache

                    data = latest(job.engine)
                    with contextlib.suppress(OSError):
                        update_cache().record_latest(root, job.engine, data["version"])
                    spec = (
                        replace(spec, version=data["version"])
                        if (npm_engine or antigravity_engine)
                        else native_spec(job.engine, data)
                    )
                job.version = spec.version
                current = read_installed(job.engine, root)
                if current and current.version == spec.version:
                    job.state = "done"
                    return
                if npm_engine:
                    self._run_npm_engine(job, data)
                elif antigravity_engine:
                    self._run_antigravity_engine(job, data)
                else:
                    artifact = spec.artifact()
                    if artifact is None:
                        raise EngineInstallError("unsupported_platform")
                    job.total = artifact.size
                    self._run(job, spec, artifact, verify=True)
        except EngineInstallError as exc:
            _logger.warning("engine %s install failed: %s", job.engine, exc)
            job.state = "failed"
            job.error, job.error_detail = _classify_install_error(exc, default_code="update_failed")
        except Exception as exc:  # noqa: BLE001 — background update must always record failure state
            _logger.exception("engine release preparation failed: %s", job.engine)
            job.state = "failed"
            job.error, job.error_detail = _classify_install_error(exc, default_code="update_failed")
        finally:
            job.finished_at = time.time()
            if job.state == "done":
                _clear_persisted_error(root, job.engine)
            elif job.state == "failed":
                _write_persisted_error(root, job)

    def _run_antigravity_engine(self, job, data):
        from .releases import install_antigravity

        root = self._root()
        _cleanup_stale_staging(root)
        staging = root / ".staging" / (job.engine + "-" + uuid.uuid4().hex)
        staging.mkdir(parents=True)
        _ensure_windows_medium_integrity(staging)
        try:
            if shutil.disk_usage(staging).free < 512 * 1024**2:
                raise EngineInstallError("disk_full")
            job.state, job.source = "downloading", "upstream"

            def progress(received: int) -> None:
                job.received = received

            entry, files = install_antigravity(
                staging,
                data,
                self._fetch,
                on_progress=progress,
            )
            job.state = "installing"
            (staging / MANIFEST_NAME).write_text(
                json.dumps(
                    {
                        "schema": MANIFEST_SCHEMA,
                        "engine": job.engine,
                        "version": data["version"],
                        "platform": platform_key(),
                        "source": "upstream",
                        "integrity": data["integrity"],
                        "entrypoint": entry,
                        "files": files,
                        "installed_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                    },
                    separators=(",", ":"),
                ),
                "utf-8",
            )
            _ensure_windows_medium_integrity(root / ".versions" / job.engine)
            versions.publish(root, job.engine, staging)
            job.state = "done"
        finally:
            _remove_quietly(staging)

    def _run_npm_engine(self, job, data):
        from .releases import install_codebuddy, install_dsh, install_managed_acp

        root = self._root()
        _cleanup_stale_staging(root)
        staging = root / ".staging" / (job.engine + "-" + uuid.uuid4().hex)
        staging.mkdir(parents=True)
        _ensure_windows_medium_integrity(staging)
        try:
            if shutil.disk_usage(staging).free < 700 * 1024**2:
                raise EngineInstallError("disk_full")
            job.state, job.source = "installing", "upstream"
            if job.engine == "dsh":
                entry, files = install_dsh(staging, data)
            elif job.engine == "codebuddy":
                entry, files = install_codebuddy(staging, data)
            else:
                entry, files = install_managed_acp(job.engine, staging, data)
            (staging / MANIFEST_NAME).write_text(
                json.dumps(
                    {
                        "schema": MANIFEST_SCHEMA,
                        "engine": job.engine,
                        "version": data["version"],
                        "platform": platform_key(),
                        "source": "upstream",
                        "integrity": data["dist"]["integrity"],
                        "entrypoint": entry,
                        "files": files,
                        "installed_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                    },
                    separators=(",", ":"),
                ),
                "utf-8",
            )
            _ensure_windows_medium_integrity(root / ".versions" / job.engine)
            versions.publish(root, job.engine, staging)
            job.state = "done"
        finally:
            _remove_quietly(staging)

    def rollback(self, engine_id):
        job = self.job(engine_id)
        if job and job.running:
            raise EngineInstallError("busy")
        root = self._root()
        try:
            result = versions.rollback(root, engine_id)
        except RuntimeError as exc:
            raise EngineInstallError("busy") from exc
        except ValueError as exc:
            raise EngineInstallError("no_rollback") from exc
        with self._lock:
            current = self._jobs.get(engine_id)
            if current is not None and not current.running:
                self._jobs.pop(engine_id, None)
        _clear_persisted_error(root, engine_id)
        return result

    def install_now(self, engine_id: str) -> InstallJob:
        """Install in the calling thread (tests and the command line)."""

        spec = ENGINES[engine_id]
        artifact = spec.artifact()
        if artifact is None:
            raise EngineInstallError("unsupported_platform", platform_key())
        job = InstallJob(engine=engine_id, version=spec.version, total=artifact.size)
        with self._lock:
            self._jobs[engine_id] = job
        self._run(job, spec, artifact)
        return job

    def _run(
        self, job: InstallJob, spec: EngineSpec, artifact: EngineArtifact, *, verify: bool = False
    ) -> None:
        root = self._root()
        _cleanup_stale_staging(root)
        staging = root / ".staging" / f"{spec.id}-{uuid.uuid4().hex[:8]}"
        try:
            staging.mkdir(parents=True)
            _ensure_windows_medium_integrity(staging)
            if shutil.disk_usage(staging).free < max(artifact.size * 4, 512 * 1024**2):
                raise EngineInstallError("disk_full")
            archive = staging / artifact.asset
            source_url = self._download(job, spec, artifact, archive)
            job.state = "installing"
            content = staging / "engine"
            content.mkdir()
            _ensure_windows_medium_integrity(content)
            files = unpack(archive, artifact, content)
            _ensure_windows_medium_integrity(content / artifact.entrypoint)
            manifest = {
                "schema": MANIFEST_SCHEMA,
                "engine": spec.id,
                "version": spec.version,
                "platform": platform_key(),
                "asset": artifact.asset,
                "integrity": artifact.integrity,
                "source": job.source,
                "source_url": source_url,
                "installed_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                "entrypoint": artifact.entrypoint,
                "files": files,
            }
            (content / MANIFEST_NAME).write_text(
                json.dumps(manifest, indent=2, sort_keys=True) + "\n", encoding="utf-8"
            )
            archive.unlink()
            if verify:
                from .releases import verify as verify_engine

                verify_engine([str(content / artifact.entrypoint)], spec.version)
                if spec.id == "codex":
                    from runtime.execution.codex_backend.feature_support import (
                        verify_codex_sidecar_compatibility,
                    )

                    verify_codex_sidecar_compatibility(str(content / artifact.entrypoint))
            _ensure_windows_medium_integrity(root / ".versions" / spec.id)
            versions.publish(root, spec.id, content)
            job.state = "done"
        except EngineInstallError as exc:
            _logger.warning("engine %s install failed: %s", spec.id, exc)
            job.state = "failed"
            job.error, job.error_detail = _classify_install_error(
                exc, default_code="install_failed"
            )
        except Exception as exc:  # noqa: BLE001 — a background install must always end in a state
            _logger.exception("engine %s install failed", spec.id)
            job.state = "failed"
            job.error, job.error_detail = _classify_install_error(
                exc, default_code="install_failed"
            )
        finally:
            job.finished_at = time.time()
            if job.state == "done":
                _clear_persisted_error(root, spec.id)
            elif job.state == "failed":
                _write_persisted_error(root, job)
            _remove_quietly(staging)

    def _download(
        self, job: InstallJob, spec: EngineSpec, artifact: EngineArtifact, archive: Path
    ) -> str:
        mirror = spec.mirror_url(artifact)
        attempts: list[tuple[str, str, float | None]] = [
            ("mirror", mirror, MIRROR_MIN_RATE),
            ("upstream", artifact.upstream, None),
        ]
        for index, (source, url, min_rate) in enumerate(attempts):
            job.state = "downloading"
            job.source, job.received = source, 0
            if not artifact.size:
                job.total = 0

            def progress(received: int) -> None:
                job.received = received

            try:
                if self._fetch is download:
                    self._fetch(
                        url,
                        archive,
                        artifact,
                        progress,
                        min_rate=min_rate,
                        on_total=lambda total: setattr(job, "total", total),
                    )
                else:
                    self._fetch(url, archive, artifact, progress, min_rate=min_rate)
                return url
            except _SourceTooSlow as exc:
                _logger.info("engine %s: %s source too slow (%s)", spec.id, source, exc)
                # A slow mirror still beats no download: last resort, any speed.
                if index == 0:
                    attempts.append(("mirror", mirror, None))
            except _SourceFailed as exc:
                _logger.info("engine %s: %s source failed: %s", spec.id, source, exc)
            with contextlib.suppress(OSError):
                archive.unlink()
        raise EngineInstallError("download_failed")

    def uninstall(self, engine_id: str) -> bool:
        if engine_id not in ENGINES:
            raise EngineInstallError("unknown_engine", engine_id)
        root = self._root()
        root.mkdir(parents=True, exist_ok=True)
        _ensure_windows_medium_integrity(root)
        with (root / (engine_id + ".install.lock")).open("a+b") as handle:
            handle.write(b"0")
            handle.flush()
            try:
                versions._lock(handle, False)
            except OSError as exc:
                raise EngineInstallError("busy") from exc
            return self._uninstall(engine_id)

    def _uninstall(self, engine_id: str) -> bool:
        """Remove a store-installed engine; False when there was none."""

        if engine_id not in ENGINES:
            raise EngineInstallError("unknown_engine", engine_id)
        current = self.job(engine_id)
        if current is not None and current.running:
            raise EngineInstallError("busy", "an install is running")
        root = self._root()
        with versions.locked(root, engine_id) as base:
            state = versions._read(base)
            if versions._busy(base) or state.get("pending"):
                raise EngineInstallError("busy")
            targets = [root / engine_id] + [
                p
                for p in base.iterdir()
                if p.is_dir() and len(p.name) == 32 and all(c in "0123456789abcdef" for c in p.name)
            ]
            targets = [p for p in targets if p.exists()]
            if not targets:
                return False
            moved = []
            trash = root / ".trash"
            trash.mkdir(exist_ok=True)
            try:
                for target in targets:
                    destination = trash / (engine_id + "-" + uuid.uuid4().hex)
                    os.replace(target, destination)
                    moved.append((target, destination))
                versions._write(base, {"revision": int(state.get("revision", 0)) + 1})
            except OSError as exc:
                for target, destination in reversed(moved):
                    os.replace(destination, target)
                raise EngineInstallError("busy") from exc
        for _, destination in moved:
            _remove_quietly(destination)
        with self._lock:
            self._jobs.pop(engine_id, None)
        _clear_persisted_error(root, engine_id)
        return True


_installer: EngineInstaller | None = None
_installer_lock = threading.Lock()


def engine_installer() -> EngineInstaller:
    global _installer
    with _installer_lock:
        if _installer is None:
            _installer = EngineInstaller()
        return _installer


__all__ = [
    "ALLOWED_HOSTS",
    "EngineInstallError",
    "EngineInstaller",
    "InstallJob",
    "download",
    "engine_installer",
    "unpack",
]
