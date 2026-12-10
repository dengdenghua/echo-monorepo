"""Run local commands through Echo's pinned Windows MXC sandbox launcher.

No model session is started. Explicit MXC selection fails closed rather than
falling back to legacy tokens or host execution on an unsupported computer.
"""

from __future__ import annotations

import contextlib
import json
import os
import secrets
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING

from .sandbox_backends import SandboxViolation

if TYPE_CHECKING:
    from .sandbox import SandboxEnforcement, SandboxPolicy


def mxc_executable() -> str | None:
    from runtime.execution.engine_packages.store import engines_root, read_installed

    if sys.platform != "win32":
        return None
    roots = [engines_root()]
    appdata = os.environ.get("APPDATA")
    if appdata:
        roots.append(Path(appdata) / "echo-frontend" / "engines")
    for root in roots:
        installed = read_installed("codex", root=root)
        if installed is not None:
            return str(installed.executable)
    return None


def _toml_table(values: dict[str, str | bool]) -> str:
    return "{" + ",".join(json.dumps(k) + "=" + json.dumps(v) for k, v in values.items()) + "}"


def _authorized_thread_upload(workspace: Path) -> Path | None:
    from runtime.execution.request import ExecutionTask, current_execution_request
    from runtime.platform.process.scope import resolve_execution_scope
    from runtime.platform.process.session import current_session
    from runtime.safety.auth.path_guard import check_path

    session = current_session()
    if session is None or workspace.name != "final" or workspace.parent.name != "output":
        return None
    thread_root = workspace.parent.parent
    upload = thread_root / "upload"
    # The directory must belong to the same host-bound thread. Model-provided
    # paths never select an MXC mount. Intersect with both effective scopes.
    host_root = session.metadata.get("_host_workspace_read_root")
    if (
        not isinstance(host_root, Path)
        or host_root.resolve() != thread_root
        or not upload.is_dir()
        or upload.resolve() != upload
    ):
        return None
    # External-engine callbacks reconstruct Session from the host's metadata,
    # while realtime and background entrypoints may bind the request directly.
    request = current_execution_request() or session.execution_request
    task = request.task if request else session.metadata.get("_execution_task")
    if (
        not isinstance(task, ExecutionTask)
        or task.thread_id != session.thread_id
        or not task.permissions.allows_read(upload)
    ):
        return None
    return (
        upload
        if resolve_execution_scope(session).allows_read(upload) and check_path(upload).allow
        else None
    )


_MXC_PYTHON_NAMES: frozenset[str] = frozenset({"python", "python.exe", "python3", "python3.exe"})
_MXC_PYTHON_MODULE_CLIS: dict[str, str] = {
    "pytest": "pytest",
    "pytest.exe": "pytest",
    "ruff": "ruff",
    "ruff.exe": "ruff",
    "mypy": "mypy",
    "mypy.exe": "mypy",
    "pip": "pip",
    "pip.exe": "pip",
}
_UV_RUN_SKIP_FLAGS: frozenset[str] = frozenset(
    {"--quiet", "-q", "--no-sync", "--frozen", "--offline"}
)


def _resolve_mxc_python(argv: list[str]) -> tuple[list[str], Path | None]:
    """Unwrap bare python, venv trampolines, and Python CLIs to the base CPython binary."""
    if not argv:
        return argv, None
    if (
        len(argv) >= 3
        and Path(argv[0]).name.lower() in {"uv", "uv.exe"}
        and argv[1].lower() == "run"
    ):
        j = 2
        while j < len(argv) and argv[j].lower() in _UV_RUN_SKIP_FLAGS:
            j += 1
        if j < len(argv):
            head_name = Path(argv[j]).name.lower()
            if head_name in _MXC_PYTHON_NAMES or head_name in _MXC_PYTHON_MODULE_CLIS:
                argv = argv[j:]

    orig = argv[0]
    lower_orig = orig.lower()
    base_name = Path(orig).name.lower()
    module_name: str | None = _MXC_PYTHON_MODULE_CLIS.get(lower_orig)
    is_bare = lower_orig in _MXC_PYTHON_NAMES
    is_cur_venv = False
    has_pyvenv = False
    cand_root: Path | None = None

    if not is_bare and (
        base_name in {"python.exe", "python3.exe"} or base_name in _MXC_PYTHON_MODULE_CLIS
    ):
        with contextlib.suppress(OSError):
            resolved_orig = Path(orig).resolve()
            if (
                base_name in {"python.exe", "python3.exe"}
                and sys.prefix != sys.base_prefix
                and resolved_orig == Path(sys.executable).resolve()
            ):
                is_cur_venv = True
            cand_root = resolved_orig.parent.parent
            if (cand_root / "pyvenv.cfg").is_file():
                has_pyvenv = True
                if base_name in _MXC_PYTHON_MODULE_CLIS:
                    module_name = _MXC_PYTHON_MODULE_CLIS[base_name]

    if not (is_bare or module_name is not None or is_cur_venv or has_pyvenv):
        return argv, None

    interpreter = Path(sys.base_prefix) / "python.exe"
    if interpreter.is_file():
        exe = str(interpreter.resolve())
        rewritten = [exe, "-m", module_name, *argv[1:]] if module_name else [exe, *argv[1:]]
    else:
        rewritten = argv

    if (is_cur_venv or has_pyvenv) and cand_root is not None:
        venv_root: Path | None = cand_root
    elif sys.prefix != sys.base_prefix:
        venv_root = Path(sys.prefix).resolve()
    else:
        venv_root = None
    return rewritten, venv_root


@dataclass(frozen=True)
class WindowsMXCBackend:
    @staticmethod
    def available() -> bool:
        return mxc_executable() is not None

    def enforcement(self, policy: SandboxPolicy) -> SandboxEnforcement:
        return "full"

    def transform(
        self, argv: list[str], env: dict[str, str], cwd: Path, policy: SandboxPolicy
    ) -> tuple[list[str], dict[str, str], Path]:
        from runtime.platform.process.paths import app_paths

        executable = mxc_executable()
        if executable is None:
            raise SandboxViolation("Windows MXC needs Echo's verified Codex engine")
        workspace = policy.workspace.expanduser().resolve()
        if workspace == Path(workspace.anchor):
            raise SandboxViolation(
                "Windows MXC needs a task workspace, not a filesystem root; "
                "run from the current task workspace instead of a drive root"
            )
        run_cwd = cwd.expanduser().resolve()
        if not run_cwd.is_relative_to(workspace):
            raise SandboxViolation("Windows MXC cwd escapes the workspace")
        if policy.mode == "danger-full-access":
            raise SandboxViolation("Windows MXC cannot isolate full-access execution")
        home = app_paths().data_dir / "sandbox" / "windows-mxc"
        home.mkdir(parents=True, exist_ok=True)
        argv, venv_root = _resolve_mxc_python(argv)
        filesystem = self._filesystem(workspace, home, executable, policy)
        if (
            venv_root is not None
            and venv_root != workspace
            and not workspace.is_relative_to(venv_root)
        ):
            filesystem.setdefault(str(venv_root), "read")
        # A fresh name prevents workspace configuration from adding inherited
        # permissions to this launcher's profile before CLI overrides merge.
        profile = "echo_" + secrets.token_hex(16)
        overrides = (
            'windows.sandbox="mxc"',
            "analytics.enabled=false",
            f"permissions.{profile}.filesystem=" + _toml_table(filesystem),
            f"permissions.{profile}.workspace_roots=" + _toml_table({str(workspace): True}),
            f"permissions.{profile}.network=" + _toml_table({"enabled": policy.allow_network}),
        )
        wrapped = [executable]
        for value in overrides:
            wrapped.extend(("-c", value))
        wrapped.extend(
            ("sandbox", "--permission-profile", profile, "-C", str(run_cwd), "--", *argv)
        )
        launch_env = {**env, "CODEX_HOME": str(home.resolve())}
        if venv_root is not None:
            site_packages = venv_root / "Lib" / "site-packages"
            if site_packages.is_dir():
                sp_str = str(site_packages)
                existing_pp = [p for p in launch_env.get("PYTHONPATH", "").split(os.pathsep) if p]
                if sp_str not in existing_pp:
                    existing_pp.append(sp_str)
                launch_env["PYTHONPATH"] = os.pathsep.join(existing_pp)
        # MXC's Windows App Runtime loader needs native known-folder values.
        # These are directory names, not credentials; access still follows
        # the kernel filesystem profile, not the environment's path strings.
        for key in (
            "APPDATA",
            "LOCALAPPDATA",
            "ProgramData",
            "ProgramFiles",
            "ProgramFiles(x86)",
            "ProgramW6432",
            "SystemDrive",
            "WINDIR",
            "SystemRoot",
        ):
            if key in os.environ:
                launch_env[key] = os.environ[key]
        return wrapped, launch_env, run_cwd

    @staticmethod
    def _filesystem(
        workspace: Path, home: Path, executable: str, policy: SandboxPolicy
    ) -> dict[str, str]:
        filesystem = {
            ":minimal": "read",
            str(workspace): "write" if policy.mode == "workspace-write" else "read",
            ":tmpdir": "deny",
            ":slash_tmp": "deny",
        }
        # Curated host Python runtimes only, never an arbitrary command's parent.
        for runtime in (sys.prefix, sys.base_prefix):
            directory = Path(runtime).resolve()
            if directory != workspace and not workspace.is_relative_to(directory):
                filesystem.setdefault(str(directory), "read")
        upload = _authorized_thread_upload(workspace)
        if upload is not None:
            filesystem.setdefault(str(upload), "read")
        temporary = workspace / ".echo-tmp"
        if temporary.is_dir() and not temporary.is_symlink():
            filesystem[str(temporary)] = "write"
        for directory in policy.additional_write_roots:
            filesystem[str(directory)] = "write"
        filesystem[str(home.resolve())] = "deny"
        filesystem[str(Path(executable).resolve().parent.parent)] = "read"
        return filesystem
