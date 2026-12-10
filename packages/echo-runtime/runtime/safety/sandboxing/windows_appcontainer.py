"""Native Windows AppContainer full-isolation backend (read + write + network)."""

from __future__ import annotations

import os
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING

from runtime.safety.sandboxing._win_appcontainer_wrapper import (
    SPEC_ENV,
    AppContainerSpec,
    encode_spec,
    win_appcontainer_primitives_ready,
)
from runtime.safety.sandboxing.sandbox_backends import SandboxViolation

if TYPE_CHECKING:
    from runtime.safety.sandboxing.sandbox import SandboxEnforcement, SandboxPolicy

_DISABLE_ENV = "ECHO_WINDOWS_APPCONTAINER_SANDBOX"
_DISABLED_VALUES = frozenset({"0", "false", "off", "no"})
_WRAPPER_FILE = str(Path(__file__).with_name("_win_appcontainer_wrapper.py").resolve())
_ECHO_RUNTIME_ROOT = str(Path(__file__).resolve().parents[3])


def _collect_read_roots(argv: list[str]) -> tuple[str, ...]:
    roots: list[str] = []
    candidates = [
        Path(sys.executable).resolve().parent,
        Path(sys.prefix).resolve(),
        Path(sys.base_prefix).resolve(),
        Path(_ECHO_RUNTIME_ROOT).resolve(),
    ]
    if argv:
        exe = Path(argv[0])
        if exe.is_file():
            candidates.append(exe.resolve().parent)
    for item in candidates:
        s = str(item)
        if s not in roots:
            roots.append(s)
    return tuple(roots)


@dataclass(frozen=True)
class WindowsAppContainerBackend:
    """Windows kernel isolation via AppContainer + Job Object (``enforcement='full'``)."""

    def enforcement(self, policy: SandboxPolicy) -> SandboxEnforcement:
        return "full"

    @staticmethod
    def available() -> bool:
        if sys.platform != "win32":
            return False
        if os.environ.get(_DISABLE_ENV, "").strip().lower() in _DISABLED_VALUES:
            return False
        return win_appcontainer_primitives_ready()

    def transform(
        self,
        argv: list[str],
        env: dict[str, str],
        cwd: Path,
        policy: SandboxPolicy,
    ) -> tuple[list[str], dict[str, str], Path]:
        workspace = policy.workspace.expanduser().resolve(strict=False)
        run_cwd = cwd.expanduser().resolve(strict=False)
        try:
            run_cwd.relative_to(workspace)
        except ValueError as exc:
            raise SandboxViolation(f"cwd {run_cwd} escapes workspace {workspace}") from exc

        write_paths: list[str] = [
            str(p.resolve(strict=False)) for p in policy.additional_write_roots
        ]
        wrapped_env = dict(env)
        if policy.mode != "read-only":
            write_paths.append(str(workspace))
            tmp_dir = workspace / ".echo-tmp"
            tmp_dir.mkdir(parents=True, exist_ok=True)
            wrapped_env.setdefault("TMPDIR", str(tmp_dir))
            wrapped_env.setdefault("TMP", str(tmp_dir))
            wrapped_env.setdefault("TEMP", str(tmp_dir))
            if str(tmp_dir) not in write_paths:
                write_paths.append(str(tmp_dir))
        if not wrapped_env.get("LOCALAPPDATA"):
            wrapped_env["LOCALAPPDATA"] = wrapped_env.get("XDG_DATA_HOME") or str(workspace)

        existing_pp = wrapped_env.get("PYTHONPATH", "")
        if _ECHO_RUNTIME_ROOT not in existing_pp.split(os.pathsep):
            wrapped_env["PYTHONPATH"] = (
                f"{_ECHO_RUNTIME_ROOT}{os.pathsep}{existing_pp}"
                if existing_pp
                else _ECHO_RUNTIME_ROOT
            )

        spec = AppContainerSpec(
            workspace=str(workspace),
            write_paths=tuple(write_paths),
            read_paths=_collect_read_roots(argv),
            cwd=str(run_cwd),
            mode=policy.mode,
            allow_network=policy.allow_network,
            max_memory_bytes=policy.max_memory_bytes,
            active_processes=int(policy.max_active_processes or 64),
            restrict_ui=policy.restrict_ui,
        )
        wrapped_env[SPEC_ENV] = encode_spec(spec)
        return [sys.executable, _WRAPPER_FILE, "--", *argv], wrapped_env, run_cwd


__all__ = ["WindowsAppContainerBackend"]
