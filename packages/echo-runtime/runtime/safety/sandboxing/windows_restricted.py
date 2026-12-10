"""Native Windows hard sandbox backend using Restricted Tokens + Low Integrity.

Provides kernel-enforced filesystem write isolation (Mandatory Integrity
Control ``S-1-16-4096``), privilege stripping (``CreateRestrictedToken``),
UI restrictions, and strict Job Object process-tree / memory containment
without requiring external binaries or third-party runtimes.
"""

from __future__ import annotations

import os
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING

from runtime.safety.sandboxing._win_restricted_wrapper import (
    SPEC_ENV,
    RestrictedSpec,
    encode_spec,
    win_restricted_primitives_ready,
)
from runtime.safety.sandboxing.sandbox_backends import SandboxViolation

if TYPE_CHECKING:
    from runtime.safety.sandboxing.sandbox import SandboxEnforcement, SandboxPolicy

_DISABLE_ENV = "ECHO_WINDOWS_RESTRICTED_SANDBOX"
_DISABLED_VALUES = frozenset({"0", "false", "off", "no"})
_WRAPPER_FILE = str(Path(__file__).with_name("_win_restricted_wrapper.py").resolve())
_ECHO_RUNTIME_ROOT = str(Path(__file__).resolve().parents[3])


@dataclass(frozen=True)
class WindowsRestrictedBackend:
    """Windows kernel isolation backend (Restricted Token + Low IL + Job Object)."""

    def enforcement(self, policy: SandboxPolicy) -> SandboxEnforcement:
        return "partial"

    @staticmethod
    def available() -> bool:
        if sys.platform != "win32":
            return False
        if os.environ.get(_DISABLE_ENV, "").strip().lower() in _DISABLED_VALUES:
            return False
        return win_restricted_primitives_ready()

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
            str(path.resolve(strict=False)) for path in policy.additional_write_roots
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

        existing_pp = wrapped_env.get("PYTHONPATH", "")
        if _ECHO_RUNTIME_ROOT not in existing_pp.split(os.pathsep):
            wrapped_env["PYTHONPATH"] = (
                f"{_ECHO_RUNTIME_ROOT}{os.pathsep}{existing_pp}"
                if existing_pp
                else _ECHO_RUNTIME_ROOT
            )

        spec = RestrictedSpec(
            write_paths=tuple(write_paths),
            cwd=str(run_cwd),
            mode=policy.mode,
            max_memory_bytes=policy.max_memory_bytes,
            active_processes=int(policy.max_active_processes or 64),
            restrict_ui=policy.restrict_ui,
        )
        wrapped_env[SPEC_ENV] = encode_spec(spec)
        return [sys.executable, _WRAPPER_FILE, "--", *argv], wrapped_env, run_cwd


__all__ = ["WindowsRestrictedBackend"]
