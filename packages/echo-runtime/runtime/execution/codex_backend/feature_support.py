"""Which feature flags one Codex executable defines.

Echo locks some Codex features off in the generated ``config.toml``. Newer
Codex builds add default-on features that must be locked too, but older
builds reject an unknown ``features.<name>`` key under ``--strict-config``.
Asking the executable lets one policy serve the pinned build and its
successor during an upgrade. Detection failure is safe: the extra key is
simply not written, and the post-start ``config/read`` check still rejects
any enabled feature Echo has not approved.
"""

from __future__ import annotations

import contextlib
import json
import os
import re
import subprocess
import tempfile
import threading
from collections.abc import Mapping
from pathlib import Path

_PROBE_TIMEOUT_S = 20
_PASSTHROUGH_ENV = ("PATH", "SYSTEMROOT", "TEMP", "TMP", "HOME", "USERPROFILE")
_FEATURE_NAME_RE = re.compile(r"^[A-Za-z0-9_]+$")

_cache: dict[tuple[str, int, int], frozenset[str] | None] = {}
_default_enabled_cache: dict[tuple[str, int, int], frozenset[str] | None] = {}
_lock = threading.Lock()


def supported_codex_features(executable: str | None) -> frozenset[str] | None:
    """Return the feature names ``executable`` knows, or ``None`` if unknown."""
    if not executable:
        return None
    path = Path(executable)
    try:
        stat = path.stat()
    except OSError:
        return None
    # A Codex update replaces the file in place; size and mtime catch that.
    key = (str(path), stat.st_mtime_ns, stat.st_size)
    with _lock:
        if key in _cache:
            return _cache[key]
    result = _probe(path)
    with _lock:
        _cache[key] = result
    return result


def _probe(path: Path) -> frozenset[str] | None:
    # An empty CODEX_HOME keeps the user's own config out of the answer.
    with tempfile.TemporaryDirectory(prefix="echo-codex-features-") as home:
        env = {name: value for name in _PASSTHROUGH_ENV if (value := os.environ.get(name))}
        env["CODEX_HOME"] = home
        try:
            completed = subprocess.run(
                [str(path), "features", "list"],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=_PROBE_TIMEOUT_S,
                env=env,
                check=False,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
        except (OSError, subprocess.SubprocessError):
            return None
    if completed.returncode != 0:
        return None
    names = {line.split()[0] for line in completed.stdout.splitlines() if line.split()}
    return frozenset(names) or None


_override_cache: dict[tuple[str, int, int, tuple[str, ...]], bool] = {}


def accepts_config_overrides(
    executable: str | None, overrides: tuple[str, ...], *, cache_path: Path | None = None
) -> bool:
    """Whether ``executable`` starts its App Server with ``-c`` ``overrides``.

    ``--strict-config`` refuses unknown keys and wrong types at startup, so an
    App Server that reads its (empty) stdin and exits cleanly knows them all.
    Any failure answers ``False``: the caller then keeps the older config.
    That start takes ~1.7 s, so a positive answer is also kept in
    ``cache_path`` for the same executable file (path, mtime, size).
    """
    if not executable or not overrides:
        return False
    path = Path(executable)
    try:
        stat = path.stat()
    except OSError:
        return False
    key = (str(path), stat.st_mtime_ns, stat.st_size, overrides)
    with _lock:
        if key in _override_cache:
            return _override_cache[key]
    stored = _stored_answers(cache_path)
    if stored.get(repr(key)) is True:
        with _lock:
            _override_cache[key] = True
        return True
    flags = [part for override in overrides for part in ("-c", override)]
    with tempfile.TemporaryDirectory(prefix="echo-codex-config-") as home:
        env = {name: value for name in _PASSTHROUGH_ENV if (value := os.environ.get(name))}
        env["CODEX_HOME"] = home
        try:
            completed = subprocess.run(
                [str(path), *flags, "app-server", "--strict-config", "--listen", "stdio://"],
                input="",
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=_PROBE_TIMEOUT_S,
                env=env,
                check=False,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            accepted = completed.returncode == 0 and "configuration field" not in completed.stderr
        except (OSError, subprocess.SubprocessError):
            accepted = False
    with _lock:
        _override_cache[key] = accepted
    if accepted and cache_path is not None:
        _store_answer(cache_path, repr(key), True)
    return accepted


def _store_answer(cache_path: Path, cache_key: str, value: object) -> None:
    with _lock:
        stored = _stored_answers(cache_path)
        with contextlib.suppress(OSError):
            cache_path.write_text(json.dumps({**stored, cache_key: value}), encoding="utf-8")


def _probe_app_server_config_read(
    path: Path, env: Mapping[str, str]
) -> Mapping[str, object] | None:
    try:
        proc = subprocess.Popen(
            [str(path), "app-server", "--strict-config", "--listen", "stdio://"],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
            env=dict(env),
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
    except OSError:
        return None
    if proc.stdin is None or proc.stdout is None:
        with contextlib.suppress(OSError, subprocess.SubprocessError):
            proc.kill()
            proc.wait(timeout=2)
        return None

    timer = threading.Timer(_PROBE_TIMEOUT_S, proc.kill)
    timer.daemon = True
    timer.start()
    try:
        proc.stdin.write(
            json.dumps(
                {
                    "jsonrpc": "2.0",
                    "id": 1,
                    "method": "initialize",
                    "params": {"clientInfo": {"name": "echo-probe", "version": "1.0"}},
                }
            )
            + "\n"
        )
        proc.stdin.flush()
        init_ok = False
        for line in proc.stdout:
            try:
                msg = json.loads(line)
            except ValueError:
                continue
            if not isinstance(msg, dict) or msg.get("id") != 1:
                continue
            init_ok = "error" not in msg
            break
        if not init_ok:
            return None

        proc.stdin.write(
            json.dumps({"jsonrpc": "2.0", "method": "initialized", "params": {}})
            + "\n"
            + json.dumps({"jsonrpc": "2.0", "id": 2, "method": "config/read", "params": {}})
            + "\n"
        )
        proc.stdin.flush()
        for line in proc.stdout:
            try:
                msg = json.loads(line)
            except ValueError:
                continue
            if not isinstance(msg, dict) or msg.get("id") != 2:
                continue
            if "error" in msg:
                return None
            result = msg.get("result")
            return result if isinstance(result, Mapping) else None
        return None
    except (OSError, ValueError, TypeError):
        return None
    finally:
        timer.cancel()
        with contextlib.suppress(OSError):
            proc.stdin.close()
        with contextlib.suppress(OSError, subprocess.SubprocessError):
            proc.wait(timeout=2)
        if proc.poll() is None:
            with contextlib.suppress(OSError, subprocess.SubprocessError):
                proc.terminate()
                proc.wait(timeout=2)
        if proc.poll() is None:
            with contextlib.suppress(OSError, subprocess.SubprocessError):
                proc.kill()
                proc.wait(timeout=2)
        for stream in (proc.stdout, proc.stderr):
            if stream is not None:
                with contextlib.suppress(OSError):
                    stream.close()


def _probe_default_enabled_features(path: Path) -> frozenset[str] | None:
    # An empty CODEX_HOME isolates the executable's built-in defaults.
    with tempfile.TemporaryDirectory(
        prefix="echo-codex-default-features-", ignore_cleanup_errors=True
    ) as home:
        with contextlib.suppress(OSError):
            (Path(home) / "config.toml").write_text("", encoding="utf-8")
        env = {name: value for name in _PASSTHROUGH_ENV if (value := os.environ.get(name))}
        env["CODEX_HOME"] = home
        env["HOME"] = home
        env["USERPROFILE"] = home
        result = _probe_app_server_config_read(path, env)
    if result is None:
        return None
    raw_config = result.get("config", result)
    if not isinstance(raw_config, Mapping):
        return None
    features = raw_config.get("features")
    if not isinstance(features, Mapping):
        return frozenset()
    return frozenset(
        name
        for name, enabled in features.items()
        if enabled not in (None, False)
        and isinstance(name, str)
        and _FEATURE_NAME_RE.fullmatch(name)
    )


def default_enabled_codex_features(
    executable: str | None, *, cache_path: Path | None = None
) -> frozenset[str]:
    """Return feature names enabled by default in ``executable`` under an empty home."""

    if not executable:
        return frozenset()
    path = Path(executable)
    try:
        stat = path.stat()
    except OSError:
        return frozenset()
    key = (str(path), stat.st_mtime_ns, stat.st_size)
    disk_key = f"default_enabled:{key!r}"
    with _lock:
        if key in _default_enabled_cache:
            return _default_enabled_cache[key] or frozenset()
        stored_value = _stored_answers(cache_path).get(disk_key)
        if isinstance(stored_value, list) and all(
            isinstance(item, str) and _FEATURE_NAME_RE.fullmatch(item) for item in stored_value
        ):
            cached = frozenset(stored_value)
            _default_enabled_cache[key] = cached
            return cached
    probed = _probe_default_enabled_features(path)
    with _lock:
        _default_enabled_cache[key] = probed
    if probed is not None and cache_path is not None:
        _store_answer(cache_path, disk_key, sorted(probed))
    return probed or frozenset()


def verify_codex_sidecar_compatibility(executable: str) -> None:
    """Verify ``executable`` starts with Echo's strict sidecar config and passes validation."""

    from .security import CodexSecurityPolicy, CodexSidecarSecurity

    with tempfile.TemporaryDirectory(
        prefix="echo-codex-compat-", ignore_cleanup_errors=True
    ) as home:
        root = Path(home)
        workspace = root / "ws"
        state = root / "state"
        workspace.mkdir()
        security = CodexSidecarSecurity(
            CodexSecurityPolicy(state_root=state, allowed_workspace_roots=(workspace,))
        )
        context = security.prepare(
            realm_id="compat-probe",
            tenant_id="compat-probe",
            thread_id="compat-probe",
            task_id="compat-probe",
            workspace=workspace,
            codex_executable=executable,
        )
        result = _probe_app_server_config_read(Path(executable), context.launch_env())
    if result is None:
        raise ValueError("Codex app-server compatibility probe failed")
    context.validate_effective_config(result)


def _stored_answers(cache_path: Path | None) -> dict[str, object]:
    if cache_path is None:
        return {}
    try:
        value = json.loads(cache_path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return value if isinstance(value, dict) else {}


def clear_feature_support_cache() -> None:
    """Test seam."""
    with _lock:
        _cache.clear()
        _default_enabled_cache.clear()
        _override_cache.clear()


__all__ = [
    "accepts_config_overrides",
    "clear_feature_support_cache",
    "default_enabled_codex_features",
    "supported_codex_features",
    "verify_codex_sidecar_compatibility",
]
