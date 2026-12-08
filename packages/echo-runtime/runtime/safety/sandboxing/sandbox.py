"""Sandboxed shell command execution.

The "let the agent run shell" axis is the place where the gap between
a toy agent and a production agent is widest. ``exec_shell`` is **not**
raw ``subprocess.Popen``. Optional macOS Seatbelt and Linux bwrap /
Landlock backends add platform-specific confinement. The direct backend,
including the current Windows implementation, enforces only soft constraints;
its network environment hints and cwd do not prevent arbitrary host access.

This module does **not** ship a turnkey kernel sandbox — that's a deep
platform integration each user has to install. Instead it provides:

  1. A common ``SandboxPolicy`` data class.
  2. ``SandboxRunner`` — a process executor that always enforces the
     soft constraints (cwd lock, env allow-list, deny-network env hints,
     output size cap, wall-clock timeout, kill-tree on cancel).
  3. A pluggable ``Backend`` interface so a real bwrap/Seatbelt/Job
     Object backend can be wired in by the caller without touching
     the runner itself.
  4. A no-op ``DirectBackend`` that runs subprocess directly. This remains
     the local-development default — soft constraints still apply. Shared /
     commercial mode selects a hard backend and fails closed when none exists.

The contract: even with the no-op backend, **a sandbox-aware caller
gets observable behavior** (timeout, output cap, env scrubbing,
blocked-network hints). Switching to a real backend later is a
configuration change, not an API change.
"""

from __future__ import annotations

import logging
import os
import shlex
import shutil
import subprocess
import sys
import threading
import time
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal

from runtime.safety.sandboxing.sandbox_backends import (
    Backend,
    BackendChoice,
    BubblewrapBackend,
    DirectBackend,
    LandlockBackend,
    SandboxViolation,
    SeatbeltBackend,
    _protected_system_paths,
)
from runtime.safety.sandboxing.windows_appcontainer import WindowsAppContainerBackend
from runtime.safety.sandboxing.windows_mxc import WindowsMXCBackend
from runtime.safety.sandboxing.windows_restricted import WindowsRestrictedBackend
from runtime.safety.sandboxing.wsl2_sandbox import Wsl2SandboxBackend

HARD_SANDBOX_BACKENDS = (
    BubblewrapBackend,
    LandlockBackend,
    SeatbeltBackend,
    WindowsMXCBackend,
    WindowsAppContainerBackend,
    WindowsRestrictedBackend,
    Wsl2SandboxBackend,
)

_logger = logging.getLogger(__name__)


def inference_domains() -> tuple[str, ...]:
    """Hostnames of the LLM inference endpoints the agent must always reach.

    Mirrors Claude Desktop's "allowed egress hosts" default: a network-denied
    sandbox still lets the agent talk to the model API. Sources, in order:

      1. ``custom_models.json`` — every entry's ``base_url`` host (the
         operator-declared model endpoints).
      2. ``ANTHROPIC_BASE_URL`` / ``ANTHROPIC_API_URL`` env override host.

    Hosts are lowercased and deduplicated. A network-*allowed* sandbox ignores
    this list entirely (everything is reachable); it only matters when
    ``allow_network=False``.
    """
    from urllib.parse import urlparse

    hosts: list[str] = []
    try:
        from runtime.platform.models.custom_model_flags import read_custom_models

        models = read_custom_models()
        if isinstance(models, dict):
            for entry in models.values():
                if not isinstance(entry, dict):
                    continue
                base = entry.get("base_url")
                if isinstance(base, str) and base.strip():
                    host = (urlparse(base.strip()).hostname or "").strip().lower()
                    if host and host not in hosts:
                        hosts.append(host)
    except Exception:  # noqa: BLE001 - inference-domain discovery is best-effort
        pass
    for env_key in ("ANTHROPIC_BASE_URL", "ANTHROPIC_API_URL"):
        raw = os.environ.get(env_key)
        if isinstance(raw, str) and raw.strip():
            host = (urlparse(raw.strip()).hostname or "").strip().lower()
            if host and host not in hosts:
                hosts.append(host)
    return tuple(hosts)


# Common dev-tool egress domains, pre-bundled so a network-"common" sandbox
# lets the agent install packages / clone repos without the user having to
# hand-maintain a host allowlist (Claude Desktop ships a similar preset in its
# "Allowed egress hosts"). Mirrors (npmmirror / tuna / aliyun) are included so
# CN users get the same zero-config experience. Everything outside
# inference + this preset stays blocked by the dead proxy.
DEFAULT_EGRESS_DOMAINS: tuple[str, ...] = (
    # npm / frontend tooling
    "registry.npmjs.org",
    "registry.npmmirror.com",
    "yarnpkg.com",
    "registry.yarnpkg.com",
    "cdn.jsdelivr.net",
    "unpkg.com",
    # pip / python
    "pypi.org",
    "files.pythonhosted.org",
    "pypi.tuna.tsinghua.edu.cn",
    "mirrors.aliyun.com",
    # git
    "github.com",
    "codeload.github.com",
    "raw.githubusercontent.com",
    "gitee.com",
    # apt / system packages
    "archive.ubuntu.com",
    "security.ubuntu.com",
    # rust
    "crates.io",
    "index.crates.io",
    "static.crates.io",
    # go
    "proxy.golang.org",
    "goproxy.cn",
    # other dev tools
    "playwright.download.prss.microsoft.com",
    "cdn.playwright.dev",
    "repo1.maven.org",
    "central.sonatype.com",
)


def default_egress_domains() -> tuple[str, ...]:
    """The pre-bundled dev-tool host allowlist for the "common domains"
    network tier (see ``SandboxPolicy.egress_allow_common``)."""
    return DEFAULT_EGRESS_DOMAINS


SandboxMode = Literal["read-only", "workspace-write", "danger-full-access"]
"""File-effect tier for a confined process (dsh vocabulary)."""

SandboxEnforcement = Literal["full", "partial", "none"]
"""How completely a backend governs the promised file effects.

* ``full`` — every file effect in the tier is governed (Landlock/bwrap on
  a current ABI, or a backend that fails closed on gaps).
* ``partial`` — only a subset is governed (macOS Seatbelt scopes reads
  loosely; older Landlock ABIs).
* ``none`` — no kernel-level file-effect confinement (DirectBackend).
"""


_COMMERCIAL_DEPLOYMENT_MODES = frozenset(
    {
        "commercial",
        "production",
        "shared",
        "server",
    }
)


# Default env keys allowed through to the child. Anything else is
# stripped — keeps the tested model from accidentally inheriting a
# user's API keys / OAuth tokens. If you need more, override via
# ``SandboxPolicy.allowed_env``.
_BASE_ALLOWED_ENV = (
    "PATH",
    "HOME",
    "USERPROFILE",
    "LANG",
    "LC_ALL",
    "TZ",
    "TEMP",
    "TMP",
    "TMPDIR",
    "SystemRoot",
    "WINDIR",
    "ComSpec",
    "PATHEXT",
)
_EXTRA_ENV_ALLOWED_EXACT = frozenset(
    {
        "PYTHONPATH",
        "PYTHONHOME",
        "VIRTUAL_ENV",
        "NODE_PATH",
        "RUST_LOG",
        "TERM",
        "COLORTERM",
    }
)
_EXTRA_ENV_ALLOWED_PREFIXES = ("OCT_", "ECHO_", "PYTEST_")
_SENSITIVE_ENV_MARKERS = (
    "API_KEY",
    "ACCESS_KEY",
    "SECRET",
    "TOKEN",
    "PASSWORD",
    "PASSWD",
    "CREDENTIAL",
    "PRIVATE_KEY",
)


@dataclass(frozen=True)
class SandboxPolicy:
    """Knobs the runner enforces for every command."""

    workspace: Path
    """Allowed cwd. The runner refuses cwd= outside this tree."""

    allow_network: bool = False
    """If False, set ``no_proxy=*`` etc. so common HTTP libs short-circuit."""

    inference_domains: tuple[str, ...] = ()
    """Hostnames that stay reachable even when ``allow_network`` is False.

    Mirrors Claude Desktop's "allowed egress hosts" behaviour: a network-
    denied sandbox still lets the agent reach the LLM inference endpoint(s)
    (the model API), otherwise a sandboxed embedded engine would be unable to
    call the model at all. When non-empty and network is
    denied, ``no_proxy`` is set to these domains (direct connect) while the
    HTTP(S) proxy still points at the dead short-circuit address, so every
    other host is blocked.
    """

    egress_allow_common: bool = False
    """When network is denied, additionally allow the pre-bundled dev-tool
    domains (``DEFAULT_EGRESS_DOMAINS`` — npm / pip / git / apt / rust / go
    registries and CN mirrors). This is the "common domains" tier of the
    network setting: the agent can install packages and clone repos, but
    everything outside inference + the preset stays blocked. Users never
    hand-maintain this list.
    """

    timeout_s: float = 60.0
    """Wall-clock cap. 0 disables (don't do that with untrusted models)."""

    max_output_bytes: int = 256 * 1024
    """Truncate stdout+stderr beyond this. Avoids OOM on chatty commands."""

    allowed_env: tuple[str, ...] = field(default_factory=lambda: _BASE_ALLOWED_ENV)

    extra_env: Mapping[str, str] = field(default_factory=dict)
    """Extra entries to inject (e.g. project-specific PYTHONPATH)."""

    mode: SandboxMode = "workspace-write"
    """File-effect tier, dsh-style:

    * ``read-only`` — deny writes outside the required sinks (``/dev/null``
      plus backend temp areas). The agent can read and execute but cannot
      change the host.
    * ``workspace-write`` — allow writes under the workspace and the
      backend-defined temp area (the historical default).
    * ``danger-full-access`` — no file-effect confinement (soft constraints
      still apply).
    """

    additional_write_roots: tuple[Path, ...] = ()
    """Exact non-workspace directories a persistent sandboxed service may write.

    Most command executions need only ``workspace`` and must leave this empty.
    Long-lived sidecars can require private state outside the checked-out tree;
    each such directory is validated and mounted/rule-scoped independently so
    callers never widen authority to a common parent merely for convenience.
    """

    max_memory_bytes: int | None = 2 * 1024**3
    """Committed job-object memory cap (bytes) enforced on Windows Job Objects."""

    max_active_processes: int | None = 64
    """Concurrent active process cap inside a sandboxed Windows Job Object."""

    restrict_ui: bool = True
    """Apply basic Windows Job UI restrictions (clipboard/desktop/exitwindows)."""

    def __post_init__(self) -> None:
        workspace = self.workspace.expanduser().resolve(strict=False)
        system_paths = _protected_system_paths()
        protected_roots = tuple(
            path.resolve(strict=False) for path in system_paths if path.exists()
        )
        normalized: list[Path] = []
        for raw_root in self.additional_write_roots:
            candidate = Path(raw_root).expanduser()
            if not candidate.is_absolute():
                raise SandboxViolation("additional write roots must be absolute")
            if candidate.is_symlink():
                raise SandboxViolation(f"additional write root cannot be a symlink: {candidate}")
            try:
                root = candidate.resolve(strict=True)
            except OSError as exc:
                raise SandboxViolation(
                    f"additional write root does not exist: {candidate}"
                ) from exc
            if not root.is_dir():
                raise SandboxViolation(f"additional write root is not a directory: {root}")
            if root.parent == root:
                raise SandboxViolation("filesystem root cannot be an additional write root")
            if root == workspace or root in workspace.parents or workspace in root.parents:
                raise SandboxViolation(
                    f"additional write roots must not overlap the workspace: {root}"
                )
            if any(
                root == protected or root in protected.parents or protected in root.parents
                for protected in protected_roots
            ):
                raise SandboxViolation(
                    f"additional write root must not overlap a system directory: {root}"
                )
            if any(root in existing.parents or existing in root.parents for existing in normalized):
                raise SandboxViolation(
                    f"additional write roots must be exact non-overlapping directories: {root}"
                )
            if root not in normalized:
                normalized.append(root)
        object.__setattr__(self, "additional_write_roots", tuple(normalized))

    def env_for(self) -> dict[str, str]:
        env = {k: os.environ[k] for k in self.allowed_env if k in os.environ}
        allowed = set(self.allowed_env)
        for key, value in self.extra_env.items():
            key_s = str(key)
            if _sandbox_extra_env_key_allowed(key_s, allowed):
                env[key_s] = str(value)
        # Captured streams are decoded as UTF-8; Python children must use the
        # same encoding even on a Windows locale with a legacy code page.
        env["PYTHONUTF8"] = "1"
        env["PYTHONIOENCODING"] = "utf-8"
        workspace = self.workspace.expanduser().resolve(strict=False)
        home_dir = _ensure_workspace_env_dir(workspace, ".echo-home")
        tmp_dir = _ensure_workspace_env_dir(workspace, ".echo-tmp")
        cache_dir = _ensure_workspace_env_dir(workspace, ".echo-cache")
        config_dir = _ensure_workspace_env_dir(workspace, ".echo-config")
        data_dir = _ensure_workspace_env_dir(workspace, ".echo-data")
        env.update(
            {
                "HOME": str(home_dir),
                "USERPROFILE": str(home_dir),
                "TMPDIR": str(tmp_dir),
                "TMP": str(tmp_dir),
                "TEMP": str(tmp_dir),
                "XDG_CACHE_HOME": str(cache_dir),
                "XDG_CONFIG_HOME": str(config_dir),
                "XDG_DATA_HOME": str(data_dir),
            }
        )
        if not self.allow_network:
            # Hint to popular HTTP libs to give up immediately. This is
            # not a substitute for kernel-level network namespace, but
            # it covers casual ``urllib.request.urlopen`` and pip
            # without backend support.
            env["no_proxy"] = "*"
            env["NO_PROXY"] = "*"
            env["http_proxy"] = "http://127.0.0.1:1"
            env["https_proxy"] = "http://127.0.0.1:1"
            # Model inference endpoints stay reachable even when the
            # sandbox is network-denied (Claude Desktop parity), and the
            # "common domains" tier additionally pre-allows dev-tool hosts.
            # ``no_proxy`` enumerates them so HTTP libs connect directly;
            # everything else still goes through the dead proxy and fails.
            allowed = [d.strip() for d in self.inference_domains if d.strip()]
            if self.egress_allow_common:
                allowed.extend(d.strip() for d in DEFAULT_EGRESS_DOMAINS if d.strip())
            unique: list[str] = []
            seen: set[str] = set()
            for domain in allowed:
                if domain and domain not in seen:
                    seen.add(domain)
                    unique.append(domain)
            if unique:
                joined = ",".join(unique)
                env["no_proxy"] = joined
                env["NO_PROXY"] = joined
        return env


def _ensure_workspace_env_dir(workspace: Path, name: str) -> Path:
    if not workspace.is_dir():
        return workspace
    path = workspace / name
    try:
        path.mkdir(parents=True, exist_ok=True)
        return path
    except OSError:
        return workspace


def _sandbox_extra_env_key_allowed(key: str, base_allowed: set[str]) -> bool:
    clean = str(key or "").strip()
    if not clean:
        return False
    upper = clean.upper()
    if upper in base_allowed:
        return True
    if any(marker in upper for marker in _SENSITIVE_ENV_MARKERS):
        return False
    if upper in _EXTRA_ENV_ALLOWED_EXACT:
        return True
    return any(upper.startswith(prefix) for prefix in _EXTRA_ENV_ALLOWED_PREFIXES)


def _append_capped_utf8_output(
    sink: list[str],
    chunk: str,
    *,
    cap_bytes: int,
    size: list[int],
) -> tuple[str, bool]:
    if size[0] >= cap_bytes:
        return "", True
    chunk_bytes = chunk.encode("utf-8", errors="replace")
    remaining = cap_bytes - size[0]
    if len(chunk_bytes) <= remaining:
        size[0] += len(chunk_bytes)
        sink.append(chunk)
        return chunk, False
    if remaining <= 0:
        size[0] = cap_bytes
        return "", True
    truncated = chunk_bytes[:remaining].decode("utf-8", errors="ignore")
    size[0] = cap_bytes
    if truncated:
        sink.append(truncated)
    return truncated, True


@dataclass(frozen=True)
class SandboxResult:
    exit_code: int
    stdout: str
    stderr: str
    duration_ms: int
    truncated: bool
    timed_out: bool
    killed: bool = False


def commercial_execution_mode() -> bool:
    """Return whether the process is running in a shared/commercial mode.

    This is deliberately an explicit deployment switch.  Local desktop and
    test callers keep the historical soft fallback unless they opt into a
    strict process sandbox themselves.  A commercial deployment must opt in
    with ``ECHO_DEPLOYMENT_MODE=commercial`` (``production``/``shared``
    are accepted aliases) so an operator cannot accidentally expose a
    network-facing service with the local development execution contract.
    """

    raw = os.environ.get("ECHO_DEPLOYMENT_MODE", "").strip().lower()
    return raw in _COMMERCIAL_DEPLOYMENT_MODES


def process_sandbox_required() -> bool:
    """Whether a high-risk process caller must provide a hard sandbox."""
    raw = os.environ.get("ECHO_PROCESS_SANDBOX", "").strip().lower()
    return commercial_execution_mode() or raw in (_HARD_PROCESS_SANDBOX_MODES - {"auto"})


def effective_process_sandbox_mode() -> str:
    """Resolve the backend mode with a commercial fail-closed override."""
    raw = os.environ.get("ECHO_PROCESS_SANDBOX", "").strip().lower()
    if commercial_execution_mode():
        if raw in (_HARD_PROCESS_SANDBOX_MODES - {"auto"}):
            return raw
        return "strict"
    return raw or "auto"


_EXPLICIT_BACKEND_ERRORS: dict[str, str] = {
    "bwrap": "bwrap sandbox requested but bwrap is not installed",
    "bubblewrap": "bwrap sandbox requested but bwrap is not installed",
    "seatbelt": "seatbelt sandbox requested but sandbox-exec is not available on this host",
    "sandbox-exec": "seatbelt sandbox requested but sandbox-exec is not available on this host",
    "mxc": "Windows MXC needs Echo's verified Codex engine",
    "windows-mxc": "Windows MXC needs Echo's verified Codex engine",
    "windows-appcontainer": "Windows AppContainer sandbox is unavailable on this host",
    "appcontainer": "Windows AppContainer sandbox is unavailable on this host",
    "windows-restricted": "Windows restricted-token sandbox is unavailable on this host",
    "win-restricted": "Windows restricted-token sandbox is unavailable on this host",
    "wsl2": "wsl2 sandbox requested but wsl.exe is unavailable on this host",
    "wsl": "wsl2 sandbox requested but wsl.exe is unavailable on this host",
    "landlock": "landlock sandbox requested but the kernel does not expose Landlock (>= 5.13)",
}
_HARD_PROCESS_SANDBOX_MODES = frozenset({"auto", "strict", *_EXPLICIT_BACKEND_ERRORS})


def select_process_backend(mode: str | None = None) -> BackendChoice:
    """Resolve the process sandbox backend from env/config without probing."""
    raw = (mode or os.environ.get("ECHO_PROCESS_SANDBOX") or "auto").strip().lower()
    if raw in {"", "soft", "direct", "off", "false", "0"}:
        return BackendChoice(DirectBackend(), "direct", hard=False)
    if raw not in _HARD_PROCESS_SANDBOX_MODES:
        raise SandboxViolation(f"unknown process sandbox mode: {raw}")

    strict = raw == "strict" or raw in _EXPLICIT_BACKEND_ERRORS
    for backend, name in _hard_backend_candidates(raw):
        if backend.available():
            return BackendChoice(backend, name, hard=True, strict=strict)
    if raw in _EXPLICIT_BACKEND_ERRORS:
        raise SandboxViolation(_EXPLICIT_BACKEND_ERRORS[raw])
    if raw == "strict":
        raise SandboxViolation(
            "strict process sandbox requested but no hard backend is available "
            "(enable Windows Restricted Token / WSL2 / MXC, install bwrap on Linux, "
            "rely on Landlock >= 5.13, or use sandbox-exec on macOS)"
        )
    _warn_soft_fallback_once()
    return BackendChoice(DirectBackend(), "direct", hard=False, needs_approval=True)


_soft_fallback_warned = False
_soft_fallback_warn_lock = threading.Lock()


def _warn_soft_fallback_once() -> None:
    """Loudly note the auto→direct soft fallback — exactly once per process.

    Before this existed the fallback was silent: on a Linux host without
    ``bwrap`` every agent command ran with soft constraints only, and
    the only way to notice was reading the execution-policy metadata.
    Windows requires a verified Codex engine and a working MXC runtime.
    """
    global _soft_fallback_warned
    with _soft_fallback_warn_lock:
        if _soft_fallback_warned:
            return
        _soft_fallback_warned = True
    if sys.platform.startswith("linux"):
        hint = "install bubblewrap (bwrap) for kernel-level isolation"
    elif sys.platform == "darwin":
        hint = "sandbox-exec is unavailable on this host"
    elif sys.platform == "win32":
        hint = (
            "enable Windows Restricted Token / Low-IL isolation, WSL2 sandbox, "
            "or install Echo's verified Codex engine for MXC"
        )
    else:
        hint = "no hard sandbox backend exists for this platform yet"
    _logger.warning(
        "process sandbox: no hard backend available — falling back to soft "
        "constraints only (cwd lock + env allowlist + output cap). To get "
        "kernel-level isolation: %s. Set ECHO_PROCESS_SANDBOX=strict to "
        "refuse execution instead.",
        hint,
    )


# Production resolves one verified backend per process. The cheap resolver
# remains available for embedders; a PATH-shadowed CLI must not be the probe.

_PROBE_COMMAND = (
    (
        str(Path(os.environ.get("SYSTEMROOT", r"C:\Windows")) / "System32" / "cmd.exe"),
        "/d",
        "/c",
        "echo",
        "echo-sandbox-probe",
    )
    if os.name == "nt"
    else (shutil.which("echo", path=os.defpath) or "/bin/echo", "echo-sandbox-probe")
)
_probe_cache: dict[tuple[str, str], bool] = {}
_probe_lock = threading.Lock()

_resolved_choice: BackendChoice | None = None
_resolved_mode: str | None = None
_resolved_lock = threading.Lock()


@dataclass(frozen=True)
class ProcessSandboxPosture:
    """The isolation posture the process resolved at boot."""

    mode: str
    backend: str
    hard: bool
    enforcement: str


def _hard_backend_candidates(mode: str) -> list[tuple[Backend, str]]:
    """Priority-ordered (backend, name) hard candidates for ``mode``."""
    if mode in {"mxc", "windows-mxc"}:
        return [(WindowsMXCBackend(), "windows-mxc")]
    if mode in {"windows-appcontainer", "appcontainer"}:
        return [(WindowsAppContainerBackend(), "windows-appcontainer")]
    if mode in {"windows-restricted", "win-restricted"}:
        return [(WindowsRestrictedBackend(), "windows-restricted")]
    if mode in {"wsl2", "wsl"}:
        return [(Wsl2SandboxBackend(), "wsl2")]
    if mode in {"bwrap", "bubblewrap"}:
        return [(BubblewrapBackend(), "bwrap")]
    if mode in {"seatbelt", "sandbox-exec"}:
        return [(SeatbeltBackend(), "seatbelt")]
    if mode == "landlock":
        return [(LandlockBackend(), "landlock")]
    # auto / strict
    out: list[tuple[Backend, str]] = []
    if sys.platform == "win32":
        out.append((WindowsMXCBackend(), "windows-mxc"))
        out.append((WindowsAppContainerBackend(), "windows-appcontainer"))
        out.append((WindowsRestrictedBackend(), "windows-restricted"))
        out.append((Wsl2SandboxBackend(), "wsl2"))
    if sys.platform.startswith("linux"):
        out.append((BubblewrapBackend(), "bwrap"))
        out.append((LandlockBackend(), "landlock"))
    out.append((SeatbeltBackend(), "seatbelt"))
    return out


def probe_backend_runs(backend: Backend, *, timeout_s: float = 8.0) -> bool:
    """Run one harmless command through ``backend`` and report whether it runs.

    Unlike ``available()`` — which only checks for the binary — this actually
    applies the isolation primitive and confirms a subprocess survives. A
    backend that is present-but-broken (e.g. a deprecated ``sandbox-exec``
    that no longer applies its profile, or ``bwrap`` on a host where user
    namespaces are blocked) fails here and is treated as unavailable by
    :func:`resolve_process_backend`.

    Results are cached per backend-class + platform, so the probe runs at
    most once per process per backend.
    """
    key = (type(backend).__name__, sys.platform)
    with _probe_lock:
        if key in _probe_cache:
            return _probe_cache[key]
    ok = _probe_uncached(backend, timeout_s=timeout_s)
    with _probe_lock:
        _probe_cache[key] = ok
    return ok


def _probe_uncached(backend: Backend, *, timeout_s: float) -> bool:
    import tempfile

    try:
        with tempfile.TemporaryDirectory(prefix="echo-sandbox-probe-") as td:
            workspace = Path(td)
            policy = SandboxPolicy(workspace=workspace, timeout_s=timeout_s)
            argv, env, cwd = backend.transform(
                list(_PROBE_COMMAND),
                policy.env_for(),
                workspace,
                policy,
            )
            result = subprocess.run(
                argv,
                cwd=str(cwd),
                env=env,
                capture_output=True,
                timeout=timeout_s,
                text=True,
            )
            return result.returncode == 0
    except Exception:
        return False


def _set_resolved(mode: str, choice: BackendChoice) -> BackendChoice:
    global _resolved_choice, _resolved_mode
    with _resolved_lock:
        _resolved_choice = choice
        _resolved_mode = mode
    return choice


def resolve_process_backend(mode: str | None = None) -> BackendChoice:
    """Resolve the process sandbox backend once, verified by a real probe.

    Single source of truth for the execution contract; :func:`select_process_backend`
    is the cheap, pure resolver, while this adds the once-per-process probe and
    caches the result keyed by the resolved mode.

    Resolution rules:

    * ``soft``/``direct``/``off`` → ``DirectBackend``.
    * explicit hard backend (``bwrap``/``seatbelt``/``landlock``) → must be
      available AND survive a real probe, else :class:`SandboxViolation`.
    * ``strict`` → first available+probed hard backend, else raises.
    * ``auto`` → first available+probed hard backend; if none, falls back to
      ``DirectBackend`` WITH a loud once-per-process consent warning — never a
      silent downgrade.
    """
    raw = (mode or os.environ.get("ECHO_PROCESS_SANDBOX") or "auto").strip().lower()
    if raw in {"", "soft", "direct", "off", "false", "0"}:
        return _set_resolved(raw or "soft", BackendChoice(DirectBackend(), "direct", hard=False))

    with _resolved_lock:
        if _resolved_choice is not None and _resolved_mode == raw:
            return _resolved_choice

    if raw not in _HARD_PROCESS_SANDBOX_MODES:
        raise SandboxViolation(f"unknown process sandbox mode: {raw}")

    for backend, name in _hard_backend_candidates(raw):
        if backend.available() and probe_backend_runs(backend):
            return _set_resolved(
                raw, BackendChoice(backend, name, hard=True, strict=raw == "strict")
            )

    if raw == "auto":
        # Never a silent downgrade: a hard backend is present-but-broken or
        # none exists. Loudly degrade to soft and let the caller/operator see it.
        _warn_soft_fallback_once()
        return _set_resolved(
            raw, BackendChoice(DirectBackend(), "direct", hard=False, needs_approval=True)
        )

    raise SandboxViolation(
        f"process sandbox mode '{raw}' has no usable hard backend "
        "(install Echo's verified Codex engine for Windows MXC, install bwrap "
        "on Linux, rely on Landlock >= 5.13, use sandbox-exec "
        "on macOS, or set ECHO_PROCESS_SANDBOX=auto to allow a soft fallback "
        "with an explicit warning)"
    )


def resolved_process_backend(mode: str | None = None) -> BackendChoice:
    """Return the process-wide resolved backend, resolving on first use.

    Once the startup gate or the first exec path resolves the posture, every
    later call with the same mode returns that cached backend, so no call site
    can silently run weaker than what the process resolved at boot.
    """
    raw = (mode or os.environ.get("ECHO_PROCESS_SANDBOX") or "auto").strip().lower()
    if raw in {"", "soft", "direct", "off", "false", "0"}:
        return BackendChoice(DirectBackend(), "direct", hard=False)
    with _resolved_lock:
        if _resolved_choice is not None and _resolved_mode == raw:
            return _resolved_choice
    return resolve_process_backend(raw)


def resolved_process_sandbox_posture(mode: str | None = None) -> ProcessSandboxPosture:
    """Authoritative isolation posture of this process (resolves on first use)."""
    effective = mode or effective_process_sandbox_mode()
    choice = resolved_process_backend(effective)
    policy = SandboxPolicy(workspace=Path.cwd())
    return ProcessSandboxPosture(
        mode=effective,
        backend=choice.name,
        hard=choice.hard,
        enforcement=choice.backend.enforcement(policy),
    )


def _reset_process_backend_cache() -> None:
    """Drop the resolved posture and probe cache (test isolation / hot reload)."""
    global _resolved_choice, _resolved_mode
    with _resolved_lock:
        _resolved_choice = None
        _resolved_mode = None
    with _probe_lock:
        _probe_cache.clear()


class SandboxRunner:
    def __init__(self, policy: SandboxPolicy, *, backend: Backend | None = None) -> None:
        self.policy = policy
        self.backend = backend or DirectBackend()
        if isinstance(self.backend, DirectBackend):
            _logger.warning(
                "SandboxRunner is using DirectBackend — no kernel-level isolation "
                "is applied. A misbehaving process can still damage the host "
                "(e.g. rm -rf, exfiltration). Install bwrap (Linux), sandbox-exec "
                "(macOS), or configure ContainerSandbox for real isolation."
            )

    def run(
        self,
        argv: Iterable[str] | str,
        *,
        cwd: Path | str | None = None,
        stdin_text: str | None = None,
        on_output: Callable[[str], None] | None = None,
    ) -> SandboxResult:
        """Run a command under the policy. Returns a :class:`SandboxResult`.

        ``argv`` may be a list (preferred) or a string — strings are
        split with :func:`shlex.split` so users get the obvious behaviour.
        ``on_output`` is called with each chunk of decoded stdout/stderr
        as it arrives; the runner *also* keeps the aggregated text for
        the result. Use ``on_output`` for streaming UIs.
        """
        cmd_list = list(_normalise_argv(argv))
        if not cmd_list:
            raise SandboxViolation("empty command")

        run_cwd = self._resolve_cwd(cwd)
        env = self.policy.env_for()
        cmd_list, env, run_cwd = self.backend.transform(cmd_list, env, run_cwd, self.policy)

        started_at = time.monotonic()
        from runtime.platform.process import tree

        try:
            proc = tree.spawn_in_job(
                cmd_list,
                limits=_job_limits_for(self.policy),
                cwd=str(run_cwd),
                env=env,
                stdin=subprocess.PIPE if stdin_text else subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                encoding="utf-8",
                errors="replace",
            )
        except FileNotFoundError as exc:
            raise SandboxViolation(f"executable not found: {exc.filename}") from exc
        except OSError as exc:
            raise SandboxViolation(f"failed to start process: {exc}") from exc

        out_chunks: list[str] = []
        err_chunks: list[str] = []
        truncated = False
        size_lock = threading.Lock()
        cap_bytes = max(0, int(self.policy.max_output_bytes))
        size = [0]

        def reader(stream: object, sink: list[str], tag: str) -> None:
            nonlocal truncated
            for raw_line in iter(stream.readline, ""):
                if not raw_line:
                    break
                with size_lock:
                    raw_line, was_truncated = _append_capped_utf8_output(
                        sink,
                        raw_line,
                        cap_bytes=cap_bytes,
                        size=size,
                    )
                    truncated = truncated or was_truncated
                if raw_line and on_output is not None:
                    try:
                        on_output(raw_line)
                    except Exception as cb_err:  # noqa: BLE001
                        _logger.debug("sandbox on_output raised: %s", cb_err)

        out_thread = threading.Thread(
            target=reader, args=(proc.stdout, out_chunks, "out"), daemon=True
        )
        err_thread = threading.Thread(
            target=reader, args=(proc.stderr, err_chunks, "err"), daemon=True
        )
        out_thread.start()
        err_thread.start()

        if stdin_text is not None and proc.stdin is not None:
            try:
                proc.stdin.write(stdin_text)
                proc.stdin.close()
            except OSError:  # noqa: BLE001 — stdin write best-effort
                pass

        timed_out = False
        killed = False
        timeout = self.policy.timeout_s if self.policy.timeout_s > 0 else None
        try:
            exit_code = proc.wait(timeout=timeout)
        except subprocess.TimeoutExpired:
            timed_out = True
            killed = True
            tree.terminate_process_tree(proc)
            exit_code = proc.returncode if proc.returncode is not None else -1

        out_thread.join(timeout=1.0)
        err_thread.join(timeout=1.0)
        # Normal completion keeps intentional daemons; timeout has already
        # killed the entire job before releasing its handle.
        tree.detach_process_job(proc)

        return SandboxResult(
            exit_code=exit_code,
            stdout="".join(out_chunks),
            stderr="".join(err_chunks),
            duration_ms=int((time.monotonic() - started_at) * 1000),
            truncated=truncated,
            timed_out=timed_out,
            killed=killed,
        )

    def _resolve_cwd(self, cwd: Path | str | None) -> Path:
        ws = self.policy.workspace.expanduser().resolve(strict=False)
        if not ws.is_dir():
            raise SandboxViolation(f"workspace is not a directory: {ws}")
        if cwd is None:
            return ws
        candidate = Path(cwd).expanduser().resolve(strict=False)
        try:
            candidate.relative_to(ws)
        except ValueError as exc:
            raise SandboxViolation(f"cwd {candidate} escapes workspace {ws}") from exc
        if not candidate.is_dir():
            raise SandboxViolation(f"cwd is not a directory: {candidate}")
        return candidate


def _job_limits_for(policy: SandboxPolicy) -> Any:
    """Translate ``SandboxPolicy`` resource bounds into Windows ``JobLimits``."""
    from runtime.platform.process.win_job import JobLimits

    return JobLimits(
        kill_on_close=True,
        job_memory_bytes=policy.max_memory_bytes,
        active_processes=policy.max_active_processes,
        restrict_ui=policy.restrict_ui,
    )


def _normalise_argv(argv: Iterable[str] | str) -> list[str]:
    if isinstance(argv, str):
        return shlex.split(argv, posix=(sys.platform != "win32"))
    return [str(a) for a in argv]


__all__ = [
    "Backend",
    "BackendChoice",
    "BubblewrapBackend",
    "DirectBackend",
    "HARD_SANDBOX_BACKENDS",
    "LandlockBackend",
    "SandboxEnforcement",
    "SandboxMode",
    "SandboxPolicy",
    "SandboxResult",
    "SandboxRunner",
    "SandboxViolation",
    "SeatbeltBackend",
    "WindowsAppContainerBackend",
    "WindowsMXCBackend",
    "WindowsRestrictedBackend",
    "Wsl2SandboxBackend",
    "select_process_backend",
]
